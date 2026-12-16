import { check, encoder, fail, failedCheck, isGameId, isRevision, now, randomId, rows, sha256, sql } from './http.mjs';
import { sessionGuard } from './auth.mjs';
import { findGame, listGames, normalizePlatform, publicGame } from './collection.mjs';
import { makeUndo } from './collection-undo.mjs';
import { createCandidateScan, exactDuplicateKey } from '../public/duplicate-candidates.mjs';
import { chooseDuplicates, enabled } from './gemini.mjs';

const editions = ['Fizyczne', 'Cyfrowe', 'Fizyczne i cyfrowe'];
const stale = () => fail(409, 'ai_duplicates_stale');
const invalid = () => fail(422, 'ai_duplicates_invalid');
const base64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=+$/g, '').replaceAll('+', '-').replaceAll('/', '_');
const fromBase64url = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), ch => ch.charCodeAt(0));

// Sign cursors and review tickets for one session. Writes still check both revisions in D1.
const secret = session => crypto.subtle.importKey('raw', encoder.encode(session.token), { name: 'HMAC', hash: 'SHA-256' },
  false, ['sign', 'verify']);

async function sign(key, payload) {
  const text = base64url(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(text));
  return text + '.' + base64url(signature);
}

async function verify(key, token) {
  if (typeof token !== 'string' || token.length > 750 || !/^[\w-]+\.[\w-]{43}$/.test(token)) return null;
  try {
    const [text, signature] = token.split('.');
    if (!await crypto.subtle.verify('HMAC', key, fromBase64url(signature), encoder.encode(text))) return null;
    return JSON.parse(new TextDecoder().decode(fromBase64url(text)));
  } catch { return null; }
}

const fingerprint = games => sha256(JSON.stringify(games.map(game => [game.id, game.revision])
  .sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));

const platformList = game => game.platform.split(',').map(part => part.trim()).filter(Boolean);
function sameDetails(a, b, coversMatch) {
  return coversMatch && ['title', 'edition', 'status'].every(key => a[key] === b[key])
    && JSON.stringify([...new Set(platformList(a))].sort()) === JSON.stringify([...new Set(platformList(b))].sort());
}

const maxPairs = 32;
const fields = ['id', 'title', 'platform', 'edition', 'status', 'created_at', 'revision'];
const selectPairFields = ['a', 'b'].flatMap(side => fields.map(field => `${side}.${field} AS ${side}_${field}`)).join(', ');
const reference = game => [game.id, game.revision];
const currentPair = `EXISTS(SELECT 1 FROM games WHERE id = ? COLLATE BINARY AND revision = ?)
  AND EXISTS(SELECT 1 FROM games WHERE id = ? COLLATE BINARY AND revision = ?)`;
const dismissedPair = `EXISTS(SELECT 1 FROM dismissed_duplicates
  WHERE left_id = ? AND left_revision = ? AND right_id = ? AND right_revision = ?)`;

function pairGame(row, side, legacy) {
  const game = Object.fromEntries(fields.map(field => [field === 'created_at' ? 'createdAt' : field, row[side + '_' + field]]));
  game.hasCover = row[side + '_has_cover'] === 1;
  if (legacy) game.coverUrl = row[side + '_cover_url'];
  return game;
}

async function matchPairs(db, proposed, legacy) {
  if (!Array.isArray(proposed) || proposed.length > maxPairs) fail(422, 'ai_duplicates_invalid_scan');
  const seen = new Set();
  for (const pair of proposed) {
    if (!Array.isArray(pair) || pair.length !== 2 || pair.some(ref => !Array.isArray(ref)
      || ref.length !== 2 || !isGameId(ref[0]) || !isRevision(ref[1]))) fail(422, 'ai_duplicates_invalid_scan');
    const ids = pair.map(ref => ref[0].toLowerCase()).sort();
    const joined = ids.join(':');
    if (ids[0] === ids[1] || seen.has(joined)) fail(422, 'ai_duplicates_invalid_scan');
    seen.add(joined);
  }
  if (!proposed.length) return [];

  // Join one small list of references in D1. Check revisions and compare
  // covers there, without loading the entire collection or its cover URLs.
  const matches = await rows(sql(db, `SELECT ${selectPairFields},
    a.cover_url <> '' AS a_has_cover, b.cover_url <> '' AS b_has_cover, a.cover_url = b.cover_url AS covers_match,
    EXISTS(SELECT 1 FROM dismissed_duplicates d
      WHERE d.left_id = min(a.id COLLATE BINARY, b.id) AND d.right_id = max(a.id COLLATE BINARY, b.id)
        AND d.left_revision = CASE WHEN a.id COLLATE BINARY < b.id THEN a.revision ELSE b.revision END
        AND d.right_revision = CASE WHEN a.id COLLATE BINARY < b.id THEN b.revision ELSE a.revision END) AS dismissed
    ${legacy ? ', a.cover_url AS a_cover_url, b.cover_url AS b_cover_url' : ''}
    FROM json_each(?) pair
    JOIN games a ON a.id = json_extract(pair.value, '$[0][0]') AND a.id COLLATE BINARY = json_extract(pair.value, '$[0][0]')
      AND a.revision = json_extract(pair.value, '$[0][1]')
    JOIN games b ON b.id = json_extract(pair.value, '$[1][0]') AND b.id COLLATE BINARY = json_extract(pair.value, '$[1][0]')
      AND b.revision = json_extract(pair.value, '$[1][1]')
    ORDER BY pair.key`, JSON.stringify(proposed)));
  if (matches.length !== proposed.length) fail(409, 'ai_duplicates_scan_changed');
  return matches.filter(row => row.dismissed !== 1).map(row => ({ left: pairGame(row, 'a', legacy), right: pairGame(row, 'b', legacy),
    coversMatch: row.covers_match === 1 }));
}

async function legacyPage(db, key, body) {
  // Older tabs rely on server-side candidate discovery. For larger collections,
  // require a refresh so the current client can supply the candidate pairs.
  const games = await rows(sql(db, 'SELECT id, title, platform, revision FROM games ORDER BY id LIMIT 41'));
  if (games.length > 40) fail(409, 'ai_duplicates_refresh_required');
  const snapshot = await fingerprint(games);
  let position = null;
  if (body.cursor != null) {
    const cursor = await verify(key, body.cursor);
    if (!Array.isArray(cursor) || cursor.length !== 4 || cursor[0] !== 'cursor-v3'
      || cursor[1] <= now() || cursor[2] !== snapshot || !Array.isArray(cursor[3])) {
      fail(409, 'ai_duplicates_scan_changed');
    }
    position = cursor[3];
  }
  const { pairs, next } = createCandidateScan(games, maxPairs)(position);
  return { proposed: pairs.map(pair => pair.map(reference)),
    cursor: next ? await sign(key, ['cursor-v3', now() + 86400, snapshot, next]) : null };
}

export async function scanDuplicates(db, env, session, body) {
  const key = await secret(session);
  // A renewed ticket authorizes exactly the original signed revisions.
  // Never send the pair to the model again just because review took time.
  if (Object.hasOwn(body, 'renew')) {
    const pair = await reviewedPair(session, body.renew, true);
    if (!(await matchPairs(db, [pair], false)).length) stale();
    return issueReview(key, ...pair);
  }
  const legacy = !Object.hasOwn(body, 'pairs');
  const { proposed, cursor } = legacy ? await legacyPage(db, key, body) : { proposed: body.pairs, cursor: null };
  const pairs = await matchPairs(db, proposed, legacy);
  const accepted = new Set();
  // Only ambiguous pairs need a model call. Omit IDs, revisions and cover URLs.
  const options = [];
  for (const [index, { left, right }] of pairs.entries()) {
    const identity = exactDuplicateKey(left);
    if (identity && identity === exactDuplicateKey(right)) {
      accepted.add(index);
    } else {
      options.push({ index,
        left: { title: left.title, platform: left.platform }, right: { title: right.title, platform: right.platform } });
    }
  }
  if (options.length) {
    if (!enabled(env)) fail(503, 'ai_duplicates_not_configured');
    for (const index of await chooseDuplicates(db, env, options)) accepted.add(index);
  }
  const review = await Promise.all(pairs.map(async ({ left, right, coversMatch }, index) => {
    if (!accepted.has(index)) return null;
    return { left, right, coversMatch, recommendation: sameDetails(left, right, coversMatch) ? 'delete' : 'merge',
      ...await issueReview(key, reference(left), reference(right)) };
  }));
  return { pairs: review.filter(Boolean), limited: cursor !== null, cursor };
}

async function issueReview(key, left, right) {
  const expiresAt = now() + 900;
  return { expiresAt, ticket: await sign(key, ['review', expiresAt, left, right]) };
}

async function reviewedPair(session, value, renewing = false) {
  const ticket = await verify(await secret(session), value);
  if (!Array.isArray(ticket) || ticket.length !== 4 || ticket[0] !== 'review') invalid();
  if (ticket[1] <= now() && !renewing) fail(409, 'ai_duplicates_stale', { expired: true });
  const contenders = ticket.slice(2);
  if (!contenders.every(pair => Array.isArray(pair) && pair.length === 2 && isGameId(pair[0]) && isRevision(pair[1]))
    || contenders[0][0].toLowerCase() === contenders[1][0].toLowerCase()) invalid();
  // Match the BINARY ordering used to look up dismissed pairs in matchPairs.
  return contenders.sort((a, b) => a[0] < b[0] ? -1 : 1);
}

async function writeReviewedPair(db, session, statements) {
  try {
    return await db.batch(statements);
  } catch (error) {
    if (failedCheck(error)) {
      await sessionGuard(db, session).run();
      stale();
    }
    throw error;
  }
}

export async function dismissDuplicate(db, session, body) {
  const pair = (await reviewedPair(session, body.ticket)).flat();
  await writeReviewedPair(db, session, [
    sessionGuard(db, session),
    check(db, currentPair, ...pair),
    sql(db, `INSERT INTO dismissed_duplicates(left_id, left_revision, right_id, right_revision) VALUES (?,?,?,?)
      ON CONFLICT(left_id, right_id) DO UPDATE SET left_revision = excluded.left_revision, right_revision = excluded.right_revision
      WHERE dismissed_duplicates.left_revision <> excluded.left_revision
         OR dismissed_duplicates.right_revision <> excluded.right_revision`, ...pair),
    // A backup or confirmed replacement must also notice a new review decision.
    db.prepare('UPDATE collection_revision SET version = version + 1 WHERE key = 1 AND changes() = 1'),
  ]);
  return { dismissed: true };
}

export async function applyDuplicate(db, session, body) {
  const { keepId, mode } = body;
  const coverId = Object.hasOwn(body, 'coverId') ? body.coverId : keepId;
  if (body.confirmed !== true || !isGameId(keepId) || !['merge', 'delete'].includes(mode)
    || !isGameId(coverId) || mode === 'delete' && Object.hasOwn(body, 'coverId')
    || Object.hasOwn(body, 'coverUrl')) invalid();
  const contenders = await reviewedPair(session, body.ticket);
  const keep = contenders.find(([id]) => id === keepId);
  const remove = contenders.find(([id]) => id !== keepId);
  if (!keep || !remove || coverId !== keep[0] && coverId !== remove[0]) invalid();
  const [chosen, other] = await Promise.all([findGame(db, keepId), findGame(db, remove[0])]);
  if (!chosen || !other || chosen.revision !== keep[1] || other.revision !== remove[1]) stale();
  const pair = contenders.flat();
  const commands = [
    sessionGuard(db, session),
    check(db, `${currentPair} AND NOT ${dismissedPair}`, ...pair, ...pair),
  ];
  let update = null;
  let revision = null;
  if (mode === 'merge') {
    let platform;
    try {
      platform = normalizePlatform([...new Set([...platformList(chosen), ...platformList(other)])].join(','));
    } catch { fail(422, 'ai_duplicates_merge_too_large'); }
    const edition = chosen.edition !== other.edition && editions.includes(chosen.edition) && editions.includes(other.edition)
      ? editions[2] : chosen.edition;
    const coverUrl = coverId === keepId ? chosen.cover_url : other.cover_url;
    if (platform !== chosen.platform || edition !== chosen.edition || coverUrl !== chosen.cover_url) {
      revision = randomId(32);
      update = sql(db, 'UPDATE games SET platform = ?, edition = ?, cover_url = ?, revision = ? WHERE id = ?',
        platform, edition, coverUrl, revision, keepId);
    }
  }
  const { undo, statement } = makeUndo(db, session, {
    removed: other, survivor: update ? chosen : null, expectedRevision: revision,
  });
  commands.push(statement);
  if (update) commands.push(update);
  commands.push(sql(db, 'DELETE FROM games WHERE id = ?', remove[0]), sql(db, 'SELECT * FROM games WHERE id = ?', keepId));
  const result = await writeReviewedPair(db, session, commands);
  return body.delta === true ? { game: publicGame(result.at(-1).results[0]), deletedId: remove[0], undo }
    : { games: await listGames(db), undo };
}
