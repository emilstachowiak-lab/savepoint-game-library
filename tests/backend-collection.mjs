import assert from 'node:assert/strict';
import { collectionAction, importRows, listGamePage, listGames, saveGame } from '../backend/collection.mjs';
import { now } from '../backend/http.mjs';
import { collectionStageBytes } from '../backend/uploads.mjs';
import { d1Fixture } from './sqlite-d1.mjs';

const { db, sqlite } = d1Fixture();
const session = { token: 'synthetic-collection-session' };
sqlite.prepare('INSERT INTO sessions(token, authenticated_at, activity_at) VALUES (?, ?, ?)')
  .run(session.token, now(), now());
const original = { id: 'original', title: 'Original game', platform: 'PC', createdAt: 1 };
await saveGame(db, session, { game: original, delta: true });

const call = (action, body) => collectionAction(db, session, action, body, () => listGamePage(db));
const start = (uploadId, size, extra = {}) => call('collection-upload-start', { format: 'rows', mode: 'replace', uploadId, size, ...extra });
const stage = (uploadId, offset, games) => call('collection-upload-group', { uploadId, offset, games });
const finish = uploadId => call('collection-upload-finish', { uploadId });

const upload = 'a'.repeat(32);
const longCover = 'https://images.example.org/' + 'x'.repeat(63900);
const source = Array.from({ length: 5001 }, (_, index) => ({ ...original, id: 'test-' + String(index).padStart(4, '0'),
  coverUrl: index < 275 ? longCover : '' }));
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
  const length = offset < 275 ? 1 : 100;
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
await assert.rejects(start(large, 10001), { status: 413, id: 'collection_import_too_large' });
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
