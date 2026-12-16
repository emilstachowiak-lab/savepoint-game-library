import assert from 'node:assert/strict';
import { collectionAction, importRows, listGamePage, listGames, saveGame } from '../backend/collection.mjs';
import { now, sha256 } from '../backend/http.mjs';
import { collectionStageBytes } from '../backend/uploads.mjs';
import { onRequest } from '../backend/worker.mjs';
import { d1Fixture } from './sqlite-d1.mjs';

const { db, sqlite } = d1Fixture();
const session = { token: 'synthetic-collection-session' };
sqlite.prepare('INSERT INTO sessions(token, authenticated_at, activity_at) VALUES (?, ?, ?)')
  .run(session.token, now(), now());
const original = { id: 'original', title: 'Original game', platform: 'PC', createdAt: 1 };
await saveGame(db, session, { game: original, delta: true });

const call = (action, body) => collectionAction(db, session, action, body, () => listGamePage(db));

{
  // Two sessions share the collection, but only the owner may redeem an undo token.
  const { db: editsDb, sqlite: edits } = d1Fixture();
  const owner = { token: 'synthetic-undo-owner' };
  const otherSession = { token: 'synthetic-other-owner' };
  const prepareSession = edits.prepare('INSERT INTO sessions(token, authenticated_at, activity_at) VALUES (?, ?, ?)');
  for (const active of [owner, otherSession]) prepareSession.run(active.token, now(), now());
  const edit = (action, body, active = owner) => collectionAction(editsDb, active, action, { ...body, delta: true });
  const saved = await Promise.all(['first', 'second', 'third'].map(async (id, index) => {
    const coverUrl = index === 0 ? 'https://images.example.org/cover.png' : '';
    const platform = index === 1 ? 'Xbox One' : original.platform;
    const { game } = await edit('save', { game: { ...original, id, coverUrl, platform } });
    return game;
  }));
  const selected = saved.slice(0, 2).map(game => [game.id, game.revision]);
  await assert.rejects(edit('collection-bulk-edit', { games: selected, status: 'Ograna' }),
    { status: 422, id: 'collection_bulk_invalid' });
  await assert.rejects(edit('collection-bulk-edit', { confirmed: true, games: [selected[0], ['second', 'a'.repeat(64)]], status: 'Ograna' }),
    { status: 409, id: 'collection_conflict' });
  for (const mode of ['add', 'replace']) {
    await assert.rejects(edit('collection-bulk-edit', { confirmed: true, games: selected,
      status: 'Ograna', edition: 'Cyfrowe', platform: { mode, value: 'Nintendo Switch' } }),
      { status: 422, id: 'collection_bulk_invalid' });
  }
  assert.equal(edits.prepare("SELECT count(*) AS n FROM games WHERE status = 'Ograna'").get().n, 0);
  assert.deepEqual(new Map((await listGames(editsDb)).map(game => [game.id, game])),
    new Map(saved.map(game => [game.id, game])));
  const { updatedGames } = await edit('collection-bulk-edit', { confirmed: true, games: selected,
    status: 'Ograna', edition: 'Cyfrowe' });
  assert.deepEqual(updatedGames.map(({ id, platform, status, edition }) => [id, platform, status, edition]),
    [['first', 'PC', 'Ograna', 'Cyfrowe'], ['second', 'Xbox One', 'Ograna', 'Cyfrowe']]);
  assert(updatedGames.every((game, index) => game.revision !== selected[index][1]));
  assert.equal(edits.prepare("SELECT cover_url FROM games WHERE id = 'first'").get().cover_url, saved[0].coverUrl);
  assert.equal(edits.prepare("SELECT status FROM games WHERE id = 'third'").get().status, 'Do ogrania');
  const currentRefs = updatedGames.map(game => [game.id, game.revision]);
  const unchanged = await edit('collection-bulk-edit', { confirmed: true, games: currentRefs, status: 'Ograna' });
  assert.deepEqual(unchanged.updatedGames, updatedGames);
  const statusOnly = await edit('collection-bulk-edit', { confirmed: true, games: [currentRefs[1]], status: 'W trakcie' });
  const [second] = statusOnly.updatedGames;
  assert.deepEqual({ ...second }, { ...updatedGames[1], status: 'W trakcie', revision: second.revision });
  assert.notEqual(second.revision, currentRefs[1][1]);
  const editionOnly = await edit('collection-bulk-edit', { confirmed: true,
    games: [[second.id, second.revision]], edition: 'Fizyczne' });
  const [secondEdited] = editionOnly.updatedGames;
  assert.deepEqual({ ...secondEdited }, { ...second, edition: 'Fizyczne', revision: secondEdited.revision });
  assert.notEqual(secondEdited.revision, second.revision);
  console.log('PASS: confirmed bulk edits apply atomically to the selected revisions and preserve other fields.');

  const deletion = { id: 'first', revision: updatedGames[0].revision };
  const removed = await edit('delete', deletion);
  assert.deepEqual(await edit('delete', deletion), removed, 'Retrying a lost delete reply returns the same undo handle');
  assert.equal((await listGames(editsDb)).length, 2);
  await assert.rejects(edit('collection-undo', { token: removed.undo.token }, otherSession), { status: 409, id: 'collection_undo_stale' });
  const restored = await edit('collection-undo', { token: removed.undo.token });
  assert.deepEqual(await edit('collection-undo', { token: removed.undo.token }), restored, 'Undo is replay safe');
  assert.equal(restored.restoredGames[0].coverUrl, saved[0].coverUrl);
  assert.equal(restored.restoredGames[0].status, 'Ograna');
  assert.notEqual(restored.restoredGames[0].revision, deletion.revision);
  const laterDeletion = await edit('delete', { id: 'first', revision: restored.restoredGames[0].revision });
  edits.prepare('UPDATE collection_undo SET expires = 0 WHERE token = ?').run(laterDeletion.undo.token);
  await assert.rejects(edit('collection-undo', { token: laterDeletion.undo.token }), { status: 409, id: 'collection_undo_stale' });
  assert.equal((await listGames(editsDb)).length, 2);
  const replacementUndo = await edit('delete', { id: 'third', revision: saved[2].revision });
  await edit('replace', { games: [original] });
  await assert.rejects(edit('collection-undo', { token: replacementUndo.undo.token }), { status: 409, id: 'collection_undo_stale' });
  assert.deepEqual((await listGames(editsDb)).map(game => game.id), ['original']);
  edits.close();
  console.log('PASS: deletion can be undone briefly, with session isolation and safe retries.');
}

{
  // Go through the worker to exercise the request size limit and format
  // header. Keep one unselected row to catch writes outside the selection.
  const { db: bulkDb, sqlite: bulkSqlite } = d1Fixture();
  const origin = 'https://savepoint.example';
  const cookie = 'b'.repeat(64);
  bulkSqlite.prepare('INSERT INTO sessions(token, authenticated_at, activity_at) VALUES (?, ?, ?)')
    .run(await sha256(cookie), now(), now());
  const revision = 'a'.repeat(64);
  const selection = Array.from({ length: 10_000 }, (_, index) => [
    'bulk-' + String(index).padStart(31, '0'), revision,
  ]);
  const insert = bulkSqlite.prepare(`INSERT INTO games(id, title, platform, edition, status, created_at, revision)
    VALUES (?, 'Example game', 'PC', 'Fizyczne', 'Do ogrania', 1, ?)`);
  bulkSqlite.exec('BEGIN');
  for (const reference of selection) insert.run(...reference);
  insert.run('unselected', revision);
  bulkSqlite.exec('COMMIT');

  const confirmedEdit = {
    action: 'collection-bulk-edit', games: selection, confirmed: true, delta: true, edition: 'Cyfrowe', status: 'Ograna',
  };
  const post = (body, format = 'bulk-edit') => onRequest({
    request: new Request(origin + '/api/games.php', { method: 'POST', headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      Cookie: 'savepoint_cf_session_v1=' + cookie,
      ...(format ? { 'X-Savepoint-Upload-Format': format } : {}),
    }, body: JSON.stringify(body) }),
    env: {
      DB: bulkDb, APP_USERNAME: 'fixture-user', APP_PASSWORD_SALT: 'c'.repeat(48), APP_PASSWORD_HASH: 'd'.repeat(64),
    },
  });
  assert(Buffer.byteLength(JSON.stringify(confirmedEdit)) > 1_000_000);
  assert.equal((await post(confirmedEdit, null)).status, 413, 'The usual JSON request limit still applies without the format');
  const oversizedSave = { action: 'save', delta: true, game: original, padding: 'x'.repeat(65_536) };
  assert.equal((await post(oversizedSave)).status, 413, 'The bulk format cannot raise another action’s limit');

  const [lastId] = selection.at(-1);
  for (const mismatched of [[lastId, 'f'.repeat(64)], [lastId.toUpperCase(), revision]]) {
    const response = await post({ ...confirmedEdit, games: [...selection.slice(0, -1), mismatched] });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'collection_conflict');
    const { count } = bulkSqlite.prepare(`SELECT count(*) AS count FROM games
      WHERE status <> 'Do ogrania' OR edition <> 'Fizyczne' OR revision <> ?`).get(revision);
    assert.equal(count, 0, 'One mismatched reference must roll back the entire edit');
  }

  const response = await post(confirmedEdit);
  assert.equal(response.status, 200);
  const { updatedGames } = await response.json();
  assert.deepEqual(updatedGames.map(game => game.id), selection.map(([id]) => id));
  assert(updatedGames.every(game => game.edition === 'Cyfrowe' && game.status === 'Ograna' &&
    game.platform === 'PC' && game.revision !== revision));
  assert.equal(bulkSqlite.prepare("SELECT count(*) AS count FROM games WHERE status = 'Ograna'").get().count, selection.length);
  assert.equal(bulkSqlite.prepare("SELECT revision FROM games WHERE id = 'unselected'").get().revision, revision);
  console.log('PASS: 10,000 selected games can be edited atomically through the authenticated API.');

  const removedCover = 'https://images.example.org/removed.png';
  const sharedCover = 'https://images.example.org/shared.png';
  const setCover = bulkSqlite.prepare('UPDATE games SET cover_url = ? WHERE id = ?');
  setCover.run(removedCover, updatedGames[0].id);
  setCover.run(sharedCover, updatedGames[1].id);
  setCover.run(sharedCover, 'unselected');
  const deleteRefs = updatedGames.map(game => [game.id, game.revision]);
  const confirmedDelete = { action: 'collection-bulk-delete', games: deleteRefs, confirmed: true, delta: true };
  const deleteSelected = body => post(body, 'bulk-delete');
  assert.equal((await post(confirmedDelete, null)).status, 413);
  assert.equal((await post(confirmedDelete, 'bulk-edit')).status, 413);
  for (const invalidBody of [
    { ...confirmedDelete, confirmed: undefined },
    { ...confirmedDelete, confirmed: 'true' },
    { ...confirmedDelete, games: [deleteRefs[0], deleteRefs[0]] },
  ]) {
    const invalid = await deleteSelected(invalidBody);
    assert.equal(invalid.status, 422);
    assert.equal((await invalid.json()).code, 'collection_bulk_delete_invalid');
  }
  const [lastDeleteId, lastDeleteRevision] = deleteRefs.at(-1);
  for (const invalidRef of [[lastDeleteId, revision], [lastDeleteId.toUpperCase(), lastDeleteRevision]]) {
    const conflict = await deleteSelected({ ...confirmedDelete, games: [...deleteRefs.slice(0, -1), invalidRef] });
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).code, 'collection_conflict');
    assert.equal(bulkSqlite.prepare('SELECT count(*) AS count FROM games').get().count, deleteRefs.length + 1);
    assert.equal(bulkSqlite.prepare('SELECT count(*) AS count FROM cover_gc').get().count, 0);
  }
  const deleted = await deleteSelected(confirmedDelete);
  assert.equal(deleted.status, 200);
  assert.deepEqual((await deleted.json()).deletedIds, deleteRefs.map(([id]) => id));
  const remaining = await listGames(bulkDb);
  assert.deepEqual(remaining.map(({ id, coverUrl }) => [id, coverUrl]), [['unselected', sharedCover]]);
  assert.deepEqual(bulkSqlite.prepare('SELECT cover_url FROM cover_gc').all().map(row => row.cover_url), [removedCover]);
  bulkSqlite.close();
  console.log('PASS: bulk deletion requires explicit confirmation, rejects stale selections atomically, and deletes only the selected 10,000 games.');
}

const start = (uploadId, size, extra = {}) => call('collection-upload-start', { format: 'rows', mode: 'replace', uploadId, size, ...extra });
const stage = (uploadId, offset, games) => call('collection-upload-group', { uploadId, offset, games });
const finish = uploadId => call('collection-upload-finish', { uploadId });

const upload = 'a'.repeat(32);
// Concentrate long URLs at the beginning to exercise byte limits and row
// limits on different pages of the same snapshot.
const largeRowCount = 275;
const longCover = 'https://images.example.org/' + 'x'.repeat(63900);
const source = Array.from({ length: 5001 }, (_, index) => ({
  ...original,
  id: 'test-' + String(index).padStart(4, '0'),
  coverUrl: index < largeRowCount ? longCover : '',
}));
assert(Buffer.byteLength(JSON.stringify(source)) > 16 * 1024 * 1024);
const reply = await start(upload, source.length);
assert.deepEqual(await start(upload, source.length), reply, 'The same start request allocates only one upload');
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM uploads').get().n, 1);
await assert.rejects(finish(upload), { id: 'collection_upload_offset' });
const first = await stage(upload, 0, source.slice(0, 1));
assert.deepEqual(await stage(upload, 0, source.slice(0, 1)), first, 'A repeated group keeps the same offset');
await assert.rejects(stage(upload, 0, [{ ...source[0], title: 'Changed retry' }]), { id: 'collection_upload_offset' });
let offset = first.offset;
while (offset < source.length) {
  const length = offset < largeRowCount ? 1 : 100;
  const response = await stage(upload, offset, source.slice(offset, offset + length));
  offset = response.offset;
}
assert.deepEqual((await listGamePage(db)).games.map(game => game.id), [original.id]);
const receipt = await collectionAction(db, session, 'collection-upload-commit', { uploadId: upload },
  () => { throw new Error('Commit receipt must not read the collection'); });
assert.deepEqual(receipt, { committed: true, inserted: source.length });
assert.deepEqual(await call('collection-upload-result', { uploadId: upload }), receipt);
assert(sqlite.prepare('SELECT expires FROM uploads WHERE id = ?').get(upload).expires >= now() + 599);
const restored = await finish(upload);
assert.equal((await finish(upload)).inserted, source.length, 'The committed result is replay-safe');
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM games').get().n, source.length);
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM upload_chunks').get().n, 0);
let page = restored;
const ids = [];
let sequentialPages = 0;
for (;;) {
  sequentialPages++;
  assert(page.games.reduce((bytes, game) => bytes + game.coverUrl.length, 0) <= 512 * 1024);
  ids.push(...page.games.map(game => game.id));
  if (!page.nextGameId) break;
  page = await listGamePage(db, page.nextGameId, page.collectionVersion);
}
assert.deepEqual(ids, source.map(game => game.id));
console.log('PASS: a backup larger than 16 MiB and 5,000 games restores atomically and reads back in bounded pages.');

// Compare parallel ranges against the serial read to catch gaps, overlaps
// and changes in ordering at the boundaries.
const manifest = await listGamePage(db, '', null, { manifest: true });
assert.deepEqual(manifest.games, restored.games);
assert.equal(manifest.collectionVersion, restored.collectionVersion);
assert.equal(manifest.rangeEnds.length, 4);
const ranged = await Promise.all(manifest.rangeEnds.map(async (through, index) => {
  let cursor = index ? manifest.rangeEnds[index - 1] : manifest.nextGameId;
  const gameIds = [];
  let pages = 0;
  while (cursor !== null) {
    const next = await listGamePage(db, cursor, manifest.collectionVersion, { through });
    assert.equal(next.throughGameId, through);
    assert(next.games.length <= 256);
    assert(next.games.reduce((bytes, game) => bytes + game.coverUrl.length, 0) <= 512 * 1024);
    gameIds.push(...next.games.map(game => game.id));
    cursor = next.nextGameId;
    pages++;
  }
  assert.equal(gameIds.at(-1), through);
  return { gameIds, pages };
}));
assert.deepEqual([...manifest.games.map(game => game.id), ...ranged.flatMap(range => range.gameIds)], ids);
assert(Math.max(...ranged.map(range => range.pages)) * 2 < sequentialPages,
  'Weighted ranges distribute batches even when the first IDs contain large covers');
await assert.rejects(listGamePage(db, manifest.nextGameId, manifest.collectionVersion, { through: manifest.nextGameId }),
  { status: 400, id: 'collection_invalid_page' });
await assert.rejects(listGamePage(db, '', null, { through: manifest.rangeEnds[0] }),
  { status: 400, id: 'collection_invalid_page' });
console.log(`PASS: four weighted ranges rebuild the same snapshot in ${1 + Math.max(...ranged.map(range => range.pages))}`
  + ` dependent page reads versus ${sequentialPages} sequentially.`);

const duplicate = 'b'.repeat(32);
await start(duplicate, 2);
await stage(duplicate, 0, [{ ...original, id: 'dupe' }]);
await stage(duplicate, 1, [{ ...original, id: 'DUPE' }]);
await assert.rejects(finish(duplicate), { id: 'collection_import_conflict' });
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM games').get().n, source.length);
const pageBeforeMutation = await listGamePage(db);
await saveGame(db, session, { game: original, delta: true });
await assert.rejects(listGamePage(db, pageBeforeMutation.nextGameId, pageBeforeMutation.collectionVersion), { id: 'collection_changed' });
await assert.rejects(listGamePage(db, manifest.nextGameId, manifest.collectionVersion, { through: manifest.rangeEnds[0] }),
  { status: 409, id: 'collection_changed' });
console.log('PASS: cross-group duplicates roll the restore back, and mutations invalidate a subsequent read page.');

const legacy = { title: 'Legacy import', platform: ['PC', 'PlayStation 5'] };
const [firstLegacy] = await importRows([legacy]);
const [retriedLegacy] = await importRows([legacy], 0);
assert.deepEqual(firstLegacy, retriedLegacy);
assert.equal(firstLegacy.created_at, 0);
assert.equal(firstLegacy.platform, 'PC, PlayStation 5');
await assert.rejects(importRows([{ ...legacy, platform: [{}] }]), { id: 'invalid_game_data' });
const abandoned = 'c'.repeat(32);
const replacement = 'd'.repeat(32);
await start(abandoned, 1);
await start(replacement, 1, { supersedes: abandoned });
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM uploads WHERE id = ?').get(abandoned).n, 0);
const leaseExpiry = sqlite.prepare('SELECT expires FROM uploads WHERE id = ?').get(replacement).expires;
assert(leaseExpiry > now() && leaseExpiry <= now() + 120);
console.log('PASS: legacy identities are repeatable, malformed platforms fail, and abandoned uploads can be superseded.');

const conflictUpload = 'e'.repeat(32);
const { collectionVersion } = await call('collection-version', {});
await start(conflictUpload, 1, { expectedCollectionVersion: collectionVersion });
assert.deepEqual(await call('collection-upload-result', { uploadId: conflictUpload }), { committed: false });
await stage(conflictUpload, 0, [{ ...original, id: 'later-import' }]);
await saveGame(db, session, { game: { ...original, id: 'parallel-addition' }, delta: true });
await assert.rejects(finish(conflictUpload), { status: 409, id: 'collection_changed' });
await assert.rejects(start('f'.repeat(32), 0, { expectedCollectionVersion: collectionVersion }),
  { status: 409, id: 'collection_changed' });
assert.equal(sqlite.prepare("SELECT count(*) AS n FROM games WHERE id = 'parallel-addition'").get().n, 1);
assert.equal(sqlite.prepare("SELECT count(*) AS n FROM games WHERE id = 'later-import'").get().n, 0);

const large = '1'.repeat(32);
await assert.rejects(start(large, 100001), { status: 413, id: 'collection_import_too_large' });
await start(large, 1);
sqlite.prepare('UPDATE uploads SET staged_bytes = ? WHERE id = ?').run(collectionStageBytes - 1, large);
await assert.rejects(stage(large, 0, [{ ...original, id: 'too-large' }]), { status: 413, id: 'collection_import_too_large' });
assert.equal(sqlite.prepare('SELECT offset FROM uploads WHERE id = ?').get(large).offset, 0);
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM upload_chunks WHERE upload_id = ?').get(large).n, 0);
assert.equal((await listGames(db)).length, source.length + 2, 'Legacy requests can still load supported collections');
sqlite.prepare("UPDATE games SET cover_url = ? WHERE id LIKE 'test-03%'").run(longCover);
await assert.rejects(listGames(db), { status: 409, id: 'collection_refresh_required' });
assert((await listGamePage(db)).games.length > 0, 'Paged requests remain available for larger collections');
console.log('PASS: replace rejects concurrent writes, import bounds are enforced, and large collections remain readable in pages.');

const binary = Buffer.from(JSON.stringify([{ ...original, id: 'legacy-binary' }]));
const { uploadId: binaryId } = await call('collection-upload-start', { mode: 'replace', size: binary.length });
await call('collection-upload-chunk', { uploadId: binaryId, offset: 0, data: binary.toString('base64') });
const legacyReply = await finish(binaryId);
assert.equal(legacyReply.inserted, 1);
assert.deepEqual(legacyReply.games.map(game => game.id), ['legacy-binary']);
assert.deepEqual(await call('collection-upload-result', { uploadId: binaryId }), { committed: true, inserted: 1 });
console.log('PASS: the pre-existing binary replace protocol still works and records an idempotent result.');
