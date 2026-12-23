import {
  ApiError, check, encoder, fail, failedCheck, isGameId, isRevision, now, object, parseJson,
  rows, sha256, sql, validText,
} from './http.mjs';
import { sessionGuard } from './auth.mjs';
import { makeUndo, previousDeleteUndo, undoMutation } from './collection-undo.mjs';
import {
  collectionBytes, collectionReceiptSeconds, collectionRowLimit, collectionStageBytes, isRowUpload,
  uploadAppend, uploadCancel, uploadRowGroup, uploadStart, uploadState,
} from './uploads.mjs';

const columns = ['id', 'title', 'platform', 'edition', 'cover_url', 'status', 'created_at'];
const gameFields = columns.slice(1, -1);
const trim = value => typeof value === 'string' ? value.replace(/^ +| +$/g, '') : '';

function coverUrl(value) {
  if (typeof value !== 'string' || /[\s\x00-\x1f\x7f\\]/u.test(value) || !/^https?:\/\/[^/]/i.test(value)) return null;
  try {
    const url = new URL(value);
    const authority = value.split(/[/?#]/)[2];
    return !authority?.includes('@') && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function normalizePlatform(value) {
  if (typeof value !== 'string' || encoder.encode(value).length > 1649) {
    fail(422, 'game_title_and_platform_required');
  }
  const list = [...new Set(value.split(',').map(trim).filter(Boolean))];
  const spaced = list.join(', ');
  const result = validText(spaced, 400) ? spaced : list.join(',');
  if (list.length > 50 || !validText(result, 400)) fail(422, 'game_title_and_platform_required');
  return result;
}

export function normalizeGame(game) {
  if (!object(game)) fail(422, 'invalid_game_data');
  const title = trim(game.title);
  if (!validText(title, 255)) fail(422, 'game_title_and_platform_required');
  const platform = normalizePlatform(game.platform);
  const id = game.id;
  if (!isGameId(id)) fail(422, 'invalid_game_data');
  const defaults = { edition: 'Fizyczne', status: 'Do ogrania' };
  const details = {};
  for (const [field, fallback] of Object.entries(defaults)) {
    const candidate = game[field] ?? fallback;
    if (typeof candidate !== 'string') fail(422, 'invalid_game_data');
    details[field] = trim(candidate) || fallback;
    if (!validText(details[field], 50)) fail(422, 'invalid_game_data');
  }
  const cover = game.coverUrl ?? '';
  if (typeof cover !== 'string' || encoder.encode(cover).length > 65535) fail(422, 'invalid_game_data');
  const cover_url = trim(cover);
  if (cover_url && !coverUrl(cover_url)) fail(422, 'invalid_game_data');
  const input = game.createdAt ?? Date.now();
  const created_at = typeof input === 'string' && /^[+-]?(?:0|[1-9][0-9]*)$/.test(input.trim()) ? Number(input) : input;
  if (!Number.isSafeInteger(created_at) || created_at < 0) fail(422, 'invalid_game_data');
  return { id, title, platform, cover_url, created_at, ...details };
}

export function publicGame(row) {
  return {
    id: row.id, title: row.title, platform: row.platform, edition: row.edition,
    coverUrl: coverUrl(row.cover_url) ? row.cover_url : '',
    status: row.status, createdAt: row.created_at, revision: row.revision,
  };
}

const readVersion = 'SELECT version FROM collection_revision WHERE key = 1';
const collectionVersion = async db => (await db.prepare(readVersion).first()).version;
const versionMatches = version => Number.isSafeInteger(version) && version >= 0;
const guardVersion = (db, version) => check(db, `EXISTS(${readVersion} AND version = ?)`, version);
const textBytes = ['title', 'platform', 'cover_url', 'edition', 'status']
  .map(field => `length(CAST(${field} AS BLOB))`).join(' + ');
const rowBytes = `256 + ${textBytes}`;
const maxLegacyRows = 10000;
const maxLegacyBytes = 20 * 1024 * 1024;
const publicColumns = [...columns, 'revision'];
const fullCollectionQuery = `WITH collection_size AS (
    SELECT count(*) AS game_count, COALESCE(sum(${rowBytes}), 0) AS bytes FROM games
  )
  SELECT ${publicColumns.join(',')} FROM games
    WHERE (SELECT game_count <= ?1 AND bytes <= ?2 FROM collection_size)
  UNION ALL
  SELECT ${publicColumns.map(() => 'NULL').join(',')} FROM collection_size WHERE game_count > ?1 OR bytes > ?2`;

export async function listGames(db) {
  const games = await rows(sql(db, fullCollectionQuery, maxLegacyRows, maxLegacyBytes));
  if (games[0]?.id === null) fail(409, 'collection_refresh_required');
  return games.map(publicGame);
}
const pageSize = 256;
const pageBytes = 512 * 1024;
const rangeCount = 4;

// Limit both row count and content bytes before reading the query response.
// The first row beyond a limit is a continuation marker, not part of the page.
const pageQuery = ranged => `WITH candidates AS (
    SELECT *, ${rowBytes} AS bytes
    FROM games WHERE id > ? COLLATE NOCASE${ranged ? ' AND id <= ? COLLATE NOCASE' : ''}
    ORDER BY id COLLATE NOCASE LIMIT ?
  ), cumulative AS (
    SELECT *, sum(bytes) OVER (ORDER BY id COLLATE NOCASE ROWS UNBOUNDED PRECEDING) AS page_bytes
    FROM candidates
  )
  SELECT * FROM cumulative WHERE page_bytes - bytes <= ? ORDER BY id COLLATE NOCASE`;

// Estimate the work from both page limits, so a cluster of large covers does
// not leave a single range responsible for nearly all the page requests.
// Evaluate the gate first to skip weighted ranges when one page is enough.
const rangeQuery = `WITH has_more AS (
    SELECT 1 WHERE CASE
      WHEN EXISTS (SELECT 1 FROM games WHERE id > '' COLLATE NOCASE LIMIT 1 OFFSET ${pageSize}) THEN 1
      ELSE (SELECT total(${rowBytes}) > ${pageBytes} FROM games WHERE id > '' COLLATE NOCASE)
    END
  ), weights AS (
    SELECT id, max(${pageBytes / pageSize}, ${rowBytes}) AS weight
    FROM has_more CROSS JOIN games WHERE id > '' COLLATE NOCASE
  ), progress AS (
    SELECT id, sum(weight) OVER (ORDER BY id COLLATE NOCASE ROWS UNBOUNDED PRECEDING) AS used,
      sum(weight) OVER () AS total FROM weights
  )
  SELECT max(id COLLATE NOCASE) AS range_end FROM progress
  GROUP BY min(${rangeCount - 1}, (used - 1) * ${rangeCount} / total) ORDER BY range_end COLLATE NOCASE`;

export async function listGamePage(db, after = '', expectedVersion = null, { through = null, manifest = false } = {}) {
  if (after && (!isGameId(after) || !versionMatches(expectedVersion))) {
    fail(400, 'collection_invalid_page');
  }
  const ranged = through !== null;
  if (ranged && (!after || !isGameId(through) || through.toLowerCase() <= after.toLowerCase())) {
    fail(400, 'collection_invalid_page');
  }
  const [state, page, ranges] = await db.batch([
    db.prepare(readVersion),
    sql(db, pageQuery(ranged), after, ...(ranged ? [through] : []), pageSize + 1, pageBytes),
    ...(manifest && !after ? [db.prepare(rangeQuery)] : []),
  ]);
  const collectionVersion = state.results[0].version;
  if (after && collectionVersion !== expectedVersion) fail(409, 'collection_changed');
  const games = page.results.slice(0, pageSize).filter(row => row.page_bytes <= pageBytes).map(publicGame);
  const nextGameId = page.results.length > games.length ? games.at(-1)?.id : null;
  if (nextGameId === undefined) fail(409, 'collection_invalid_page');
  const rangeEnds = nextGameId && ranges?.results.map(row => row.range_end)
    .filter(id => id.toLowerCase() > nextGameId.toLowerCase());
  return { games, collectionVersion, nextGameId,
    ...(rangeEnds?.length > 1 ? { rangeEnds } : {}),
    ...(ranged ? { throughGameId: through } : {}),
  };
}
export const findGame = (db, id) => sql(db, 'SELECT * FROM games WHERE id = ?', id).first();
const sameGame = (a, b) => columns.every(key => a[key] === b[key]);

export async function saveGame(db, session, body, snapshot = () => readFullCollection(db)) {
  if (!object(body.game)) fail(422, 'game_data_missing');
  const mode = body.mode ?? 'create';
  if (!['edit', 'create'].includes(mode)) fail(422, 'invalid_game_data');
  if (mode === 'edit' && !isRevision(body.revision)) fail(409, 'collection_conflict');
  const game = normalizeGame(body.game);
  const command = mode === 'create'
    ? sql(db, `INSERT INTO games(${columns.join(',')}) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,
      ...columns.map(key => game[key]))
    : sql(db, `UPDATE games SET ${gameFields.map(key => key + ' = ?').join(',')}, revision = lower(hex(randomblob(32)))
         WHERE id = ? COLLATE BINARY AND revision = ?
           AND NOT (${gameFields.map(key => key + ' = ?').join(' AND ')})`,
      ...gameFields.map(key => game[key]), game.id, body.revision, ...gameFields.map(key => game[key]));
  const result = await db.batch([
    sessionGuard(db, session), command, sql(db, 'SELECT * FROM games WHERE id = ?', game.id),
  ]);
  const current = result[2].results[0];
  if (mode === 'edit' && current) game.created_at = current.created_at;
  if (!current || !sameGame(current, game)) fail(409, 'collection_conflict');
  return body.delta === true ? { game: publicGame(current) } : snapshot();
}

async function deleteGame(db, session, body, snapshot) {
  if (!isGameId(body.id)) fail(422, 'invalid_game_data');
  if (!isRevision(body.revision)) fail(409, 'collection_conflict');
  const { id, revision } = body;
  const reply = async undo => ({ ...(body.delta === true ? { deletedId: id } : await snapshot()), ...(undo ? { undo } : {}) });
  const retry = async () => {
    await sessionGuard(db, session).run();
    if (await findGame(db, id)) fail(409, 'collection_conflict');
    return reply(await previousDeleteUndo(db, session, id, revision));
  };
  const removed = await findGame(db, id);
  if (!removed) return retry();
  if (removed.id !== id || removed.revision !== revision) fail(409, 'collection_conflict');
  const { undo, statement } = makeUndo(db, session, { removed });
  try {
    await db.batch([
      sessionGuard(db, session),
      check(db, 'EXISTS(SELECT 1 FROM games WHERE id = ? COLLATE BINARY AND revision = ?)', id, revision),
      statement,
      sql(db, 'DELETE FROM games WHERE id = ? COLLATE BINARY', id),
    ]);
  } catch (error) {
    if (!failedCheck(error)) throw error;
    return retry();
  }
  return reply(undo);
}

const bulkStatuses = new Set(['Do ogrania', 'W trakcie', 'Ograna']);
const bulkEditions = new Set(['Fizyczne', 'Cyfrowe', 'Fizyczne i cyfrowe']);
const bulkFields = 'games.id, games.platform, games.edition, games.status, games.revision';
const bulkId = "json_extract(refs.value, '$[0]')";
// Match the primary key index before checking that the submitted ID has exactly the stored case.
const bulkRefs = `FROM json_each(?) AS refs JOIN games
  ON games.id = ${bulkId} COLLATE NOCASE AND games.id = ${bulkId} COLLATE BINARY`;
const bulkRev = "games.revision = json_extract(refs.value, '$[1]')";

function validateBulkSelection({ confirmed, games }, invalid) {
  if (confirmed !== true || !Array.isArray(games) || !games.length) invalid();
  const ids = new Set();
  for (const ref of games) {
    if (!Array.isArray(ref) || ref.length !== 2 || !isGameId(ref[0]) || !isRevision(ref[1])) invalid();
    const id = ref[0].toLowerCase();
    if (ids.has(id)) invalid();
    ids.add(id);
  }
}

// Each selected ID is unique. Checking every revision in the write batch makes
// one stale or missing game cancel the entire edit or deletion.
async function applyBulkChange(db, session, refs, count, commands) {
  try {
    return await db.batch([
      sessionGuard(db, session),
      check(db, `(SELECT count(*) ${bulkRefs} WHERE ${bulkRev}) = ?`, refs, count),
      ...commands,
    ]);
  } catch (error) {
    if (!failedCheck(error)) throw error;
    await sessionGuard(db, session).run();
    fail(409, 'collection_conflict');
  }
}

async function bulkEditGames(db, session, body, snapshot) {
  const invalid = () => fail(422, 'collection_bulk_invalid');
  const { games, status, edition } = body;
  validateBulkSelection(body, invalid);
  if (status !== undefined && !bulkStatuses.has(status) || edition !== undefined && !bulkEditions.has(edition)
    || Object.hasOwn(body, 'platform')) invalid();
  if (status === undefined && edition === undefined) invalid();
  const refs = JSON.stringify(games);
  const update = sql(db, `WITH selected AS (
      SELECT json_extract(value, '$[0]') AS id FROM json_each(?1)
    )
    UPDATE games SET edition = COALESCE(?2, games.edition), status = COALESCE(?3, games.status),
      revision = lower(hex(randomblob(32))) FROM selected
    WHERE games.id = selected.id COLLATE NOCASE
      AND (games.edition <> COALESCE(?2, games.edition) OR games.status <> COALESCE(?3, games.status))`,
  refs, edition ?? null, status ?? null);
  const result = await applyBulkChange(db, session, refs, games.length, [
    update,
    sql(db, `SELECT ${bulkFields} ${bulkRefs} ORDER BY refs.key`, refs),
  ]);
  return body.delta === true ? { updatedGames: result.at(-1).results } : snapshot();
}

async function bulkDeleteGames(db, session, body, snapshot) {
  validateBulkSelection(body, () => fail(422, 'collection_bulk_delete_invalid'));
  const { games } = body;
  const refs = JSON.stringify(games);
  await applyBulkChange(db, session, refs, games.length, [
    sql(db, `DELETE FROM games WHERE id COLLATE NOCASE IN (
      SELECT ${bulkId} FROM json_each(?) AS refs
    )`, refs),
  ]);
  return body.delta === true ? { deletedIds: games.map(([id]) => id) } : snapshot();
}

// Preserve legacy import IDs by hashing PHP's byte-counted strings and the
// original row index, even when the file is split into groups of rows.
function phpSerialize(value) {
  if (value === null) return 'N;';
  if (typeof value === 'boolean') return value ? 'b:1;' : 'b:0;';
  if (typeof value === 'number') return `${Number.isSafeInteger(value) ? 'i' : 'd'}:${value};`;
  if (typeof value === 'string') return `s:${encoder.encode(value).length}:"${value}";`;
  const entries = Object.entries(value);
  const items = entries.map(([key, item]) => {
    const integerKey = /^-?(?:0|[1-9][0-9]*)$/.test(key) && Number.isSafeInteger(Number(key));
    return phpSerialize(integerKey ? Number(key) : key) + phpSerialize(item);
  });
  return `a:${entries.length}:{${items.join('')}}`;
}

export async function importRows(items, startIndex = 0) {
  if (!Array.isArray(items) || items.length > 5000) fail(422, 'invalid_game_collection');
  const seen = new Set();
  const result = [];
  for (const [index, item] of items.entries()) {
    if (!object(item)) fail(422, 'invalid_game_data');
    const id = item.id == null || item.id === ''
      ? 'legacy-' + (await sha256(phpSerialize([startIndex + index, item]))).slice(0, 29)
      : item.id;
    const platform = item.platform;
    if (Array.isArray(platform) && !platform.every(item => typeof item === 'string')) fail(422, 'invalid_game_data');
    const game = normalizeGame({ ...item, id, platform: Array.isArray(platform) ? platform.join(',') : platform,
      createdAt: item.createdAt ?? 0 });
    const key = id.toLowerCase();
    if (seen.has(key)) fail(409, 'collection_import_conflict');
    seen.add(key);
    result.push(game);
  }
  return result;
}

function groups(games) {
  const result = [];
  let group = [];
  let size = 0;
  for (const game of games) {
    const row = JSON.stringify(columns.map(key => game[key]));
    const bytes = encoder.encode(row).length + 1;
    if (size + bytes > 240000) {
      result.push('[' + group.join(',') + ']');
      group = [];
      size = 0;
    }
    group.push(row);
    size += bytes;
  }
  if (group.length) result.push('[' + group.join(',') + ']');
  return result;
}

const fields = columns.map((_, index) => `json_extract(value, '$[${index}]')`).join(',');
const matches = columns.map(key => `games.${key} = excluded.${key} COLLATE BINARY`).join(' AND ');
// Identical rows are safe to replay. Different data for the same ID triggers
// the revision column's NOT NULL constraint to roll back the entire import.
const importConflictClause = `ON CONFLICT(id) DO UPDATE SET revision = NULL WHERE NOT (${matches})`;
const readFullCollection = async db => ({ games: await listGames(db) });

export async function insertGames(db, session, games, mode, {
  uploadId = null, conflict = 'collection_import_conflict', expectedVersion = null, delta = false,
} = {}) {
  const commands = [sessionGuard(db, session)];
  const inserts = [];
  if (uploadId) {
    commands.push(check(db, `EXISTS(SELECT 1 FROM uploads WHERE id = ? AND owner = ?
        AND kind = 'collection' AND state = 'uploading' AND offset = size AND expires > ?)`, uploadId, session.token, now()));
    commands.push(sql(db, 'UPDATE uploads SET inserted = 0 WHERE id = ?', uploadId));
  }
  if (mode === 'replace') commands.push(guardVersion(db, expectedVersion),
    db.prepare('DELETE FROM collection_undo'), db.prepare('DELETE FROM dismissed_duplicates'),
    db.prepare('DELETE FROM games'));

  for (const data of groups(games)) {
    commands.push(sql(db, `INSERT INTO games(${columns.join(',')})
      SELECT ${fields} FROM json_each(?) WHERE true
      ${importConflictClause}`, data));
    inserts.push(commands.length);
    commands.push(db.prepare('SELECT changes() AS inserted'));
    if (uploadId) commands.push(sql(db, 'UPDATE uploads SET inserted = inserted + changes() WHERE id = ?', uploadId));
  }
  if (uploadId) {
    commands.push(sql(db, "UPDATE uploads SET state = 'done', expires = ? WHERE id = ?", now() + collectionReceiptSeconds, uploadId),
      sql(db, 'DELETE FROM upload_chunks WHERE upload_id = ?', uploadId));
  }
  if (delta) commands.push(sql(db, 'SELECT * FROM games WHERE id IN (SELECT value FROM json_each(?))',
    JSON.stringify(games.map(game => game.id))));
  try {
    const result = await db.batch(commands);
    const inserted = inserts.reduce((count, index) => count + result[index].results[0].inserted, 0);
    return { inserted, ...(delta ? { addedGames: result.at(-1).results.map(publicGame) } : {}) };
  } catch (error) {
    if (String(error?.message).includes('NOT NULL constraint failed: games.revision')) fail(409, conflict);
    if (!uploadId && mode === 'replace' && failedCheck(error)) {
      await sessionGuard(db, session).run();
      fail(409, 'collection_changed');
    }
    throw error;
  }
}

async function finishRowUpload(db, session, state) {
  const conflict = 'collection_import_conflict';
  if (state.offset !== state.size) fail(409, 'collection_upload_offset');
  if (state.size > collectionRowLimit || state.total_staged_bytes > collectionStageBytes) {
    fail(413, 'collection_import_too_large');
  }
  // Backup uploads can contain two shapes. Games have seven columns and
  // review decisions are ID pairs. Both must commit in the same transaction.
  const backup = state.mode === 'rows:backup';
  const selected = 'FROM upload_chunks, json_each(upload_chunks.data) WHERE upload_id = ?'
    + (backup ? ' AND json_array_length(value) = 7' : '');
  const mode = backup ? 'replace' : state.mode.slice(5);
  const commands = [
    sessionGuard(db, session),
    check(db, `EXISTS(SELECT 1 FROM uploads WHERE id = ? AND owner = ?
      AND kind = 'collection' AND state = 'uploading' AND offset = size AND expires > ?)`, state.id, session.token, now()),
  ];
  if (mode === 'replace') commands.push(guardVersion(db, state.expected_collection_version));
  commands.push(check(db, `NOT EXISTS(SELECT 1 ${selected} GROUP BY json_extract(value, '$[0]') COLLATE NOCASE HAVING count(*) > 1)`, state.id));
  if (mode === 'replace') commands.push(db.prepare('DELETE FROM collection_undo'),
    db.prepare('DELETE FROM dismissed_duplicates'), db.prepare('DELETE FROM games'));
  commands.push(sql(db, `INSERT INTO games(${columns.join(',')}) SELECT ${fields} ${selected}
    ${importConflictClause}`, state.id),
  sql(db, "UPDATE uploads SET inserted = changes(), state = 'done', expires = ? WHERE id = ?",
    now() + collectionReceiptSeconds, state.id));
  if (backup) {
    // Match the index first, then require exact ID casing. Imported games get
    // fresh revisions, so never reuse revision strings from the backup.
    commands.push(sql(db, `INSERT INTO dismissed_duplicates(left_id, left_revision, right_id, right_revision)
      SELECT l.id, l.revision, r.id, r.revision
      FROM upload_chunks c CROSS JOIN json_each(c.data) p
      JOIN games l ON l.id = json_extract(p.value, '$[0]') COLLATE NOCASE
      JOIN games r ON r.id = json_extract(p.value, '$[1]') COLLATE NOCASE
      WHERE c.upload_id = ? AND json_array_length(p.value) = 2
        AND l.id = json_extract(p.value, '$[0]') COLLATE BINARY
        AND r.id = json_extract(p.value, '$[1]') COLLATE BINARY`, state.id),
    check(db, 'changes() = (SELECT size - inserted FROM uploads WHERE id = ?)', state.id));
  }
  commands.push(sql(db, 'DELETE FROM upload_chunks WHERE upload_id = ?', state.id),
  sql(db, 'SELECT inserted FROM uploads WHERE id = ?', state.id));
  try {
    return (await db.batch(commands)).at(-1).results[0].inserted;
  } catch (error) {
    if (String(error?.message).includes('NOT NULL constraint failed: games.revision')
      || String(error?.message).includes('UNIQUE constraint failed: dismissed_duplicates.')) fail(409, conflict);
    throw error;
  }
}

async function finishCollectionUpload(db, session, state) {
  const expectedVersion = state.expected_collection_version;
  const replacing = state.mode === 'replace' || state.mode === 'rows:replace' || state.mode === 'rows:backup';
  try {
    // Older in-progress replacements have no trustworthy starting revision.
    if (replacing && !versionMatches(expectedVersion)) fail(409, 'collection_changed');
    if (isRowUpload(state.mode)) return await finishRowUpload(db, session, state);
    const bytes = await collectionBytes(db, state);
    const games = await importRows(parseJson(bytes, 'invalid_game_collection', Array.isArray, 422));
    const { inserted } = await insertGames(db, session, games, state.mode, { uploadId: state.id, expectedVersion });
    return inserted;
  } catch (failure) {
    const latest = await uploadState(db, session, 'collection', state.id).catch(() => null);
    if (latest?.state === 'done') return latest.inserted;

    let error = failure;
    if (failedCheck(error)) {
      await sessionGuard(db, session).run();
      if (!latest) fail(409, 'collection_upload_missing');
      const changed = replacing && await collectionVersion(db) !== expectedVersion;
      error = new ApiError(409, changed ? 'collection_changed' : 'collection_import_conflict');
    }
    if ([413, 422].includes(error?.status) || ['collection_changed', 'collection_import_conflict'].includes(error?.id)) {
      await uploadCancel(db, session, 'collection', state.id).catch(() => {});
    }
    throw error;
  }
}

const decisionPair = pair => Array.isArray(pair) && pair.length === 2 && pair.every(isGameId)
  && pair[0] < pair[1] && pair[0].toLowerCase() !== pair[1].toLowerCase();

// Continue in primary-key order. Reject a mixed snapshot if any game or
// decision changed between the collection read and this page.
async function backupDecisions(db, { collectionVersion, after }) {
  if (!versionMatches(collectionVersion) || after != null && !decisionPair(after)) fail(400, 'collection_invalid_page');
  const [version, page] = await db.batch([
    db.prepare(readVersion),
    sql(db, `SELECT left_id, right_id FROM dismissed_duplicates
      WHERE (left_id, right_id) > (?, ?) ORDER BY left_id, right_id LIMIT 512`, ...(after ?? ['', ''])),
  ]);
  if (version.results[0].version !== collectionVersion) fail(409, 'collection_changed');
  return { decisions: page.results.map(row => [row.left_id, row.right_id]) };
}

export async function collectionAction(db, session, action, body, snapshot = () => readFullCollection(db)) {
  switch (action) {
    case 'save': return saveGame(db, session, body, snapshot);
    case 'delete': return deleteGame(db, session, body, snapshot);
    case 'collection-bulk-edit': return bulkEditGames(db, session, body, snapshot);
    case 'collection-bulk-delete': return bulkDeleteGames(db, session, body, snapshot);
    case 'collection-undo': {
      const restoredGames = (await undoMutation(db, session, body.token)).map(publicGame);
      return body.delta === true ? { restoredGames } : snapshot();
    }
    case 'migrate':
    case 'replace': {
      let expectedVersion = null;
      if (action === 'replace') {
        expectedVersion = body.expectedCollectionVersion === undefined ? await collectionVersion(db) : body.expectedCollectionVersion;
        if (!versionMatches(expectedVersion)) fail(422, 'invalid_game_collection');
      }
      const { inserted } = await insertGames(db, session, await importRows(body.games), action, { expectedVersion });
      return { inserted, ...await snapshot() };
    }
    case 'collection-version':
      if (body.details) return db.prepare(`SELECT version AS collectionVersion,
        (SELECT count(*) FROM games) AS gameCount, (SELECT count(*) FROM dismissed_duplicates) AS decisionCount
        FROM collection_revision WHERE key = 1`).first();
      return { collectionVersion: await collectionVersion(db) };
    case 'collection-backup-decisions': return backupDecisions(db, body);
    case 'collection-upload-start': return uploadStart(db, session, 'collection', body);
    case 'collection-upload-chunk': return uploadAppend(db, session, 'collection', body);
    case 'collection-upload-group': {
      const decisions = Object.hasOwn(body, 'decisions');
      const group = decisions ? body.decisions : body.games;
      if (!Array.isArray(group) || group.length < 1 || group.length > 128
        || !Number.isSafeInteger(body.offset) || body.offset < 0) fail(422, 'invalid_game_collection');
      if (decisions) {
        if (body.games !== undefined || !group.every(decisionPair)) fail(422, 'invalid_game_collection');
        return uploadRowGroup(db, session, body.uploadId, body.offset, group.length, JSON.stringify(group), true);
      }
      const games = await importRows(body.games, body.offset);
      return uploadRowGroup(db, session, body.uploadId, body.offset, games.length,
        JSON.stringify(games.map(game => columns.map(key => game[key]))));
    }
    case 'collection-upload-cancel': return uploadCancel(db, session, 'collection', body.uploadId);
    case 'collection-upload-result': {
      const state = await uploadState(db, session, 'collection', body.uploadId);
      return state.state === 'done' ? { committed: true, inserted: state.inserted } : { committed: false };
    }
    case 'collection-upload-finish':
    case 'collection-upload-commit': {
      const state = await uploadState(db, session, 'collection', body.uploadId, { countStagedBytes: true });
      const inserted = state.state === 'done' ? state.inserted : await finishCollectionUpload(db, session, state);
      return action === 'collection-upload-commit' || body.commitOnly === true
        ? { committed: true, inserted } : { inserted, ...await snapshot() };
    }
    default: return fail(400, 'unknown_action');
  }
}
