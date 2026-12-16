// Connect the real browser backup code to the Worker, SQLite transactions
// and an in-memory object store. No external source or deployment is used.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { onRequest } from '../backend/worker.mjs';
import { now, sha256 } from '../backend/http.mjs';
import { coverKey } from '../backend/covers.mjs';
import { COVER_VALIDATION_VERSION } from '../backend/images.mjs';
import { collectionAction, saveGame } from '../backend/collection.mjs';
import { d1Fixture } from './sqlite-d1.mjs';
import fixture from './frontend-dom.cjs';

const { db, sqlite } = d1Fixture();
const cookie = 'f'.repeat(64);
const session = { token: await sha256(cookie) };
sqlite.prepare('INSERT INTO sessions(token, authenticated_at, activity_at) VALUES (?, ?, ?)')
  .run(session.token, now(), now());
const origin = 'https://savepoint.example';
const objects = new Map();
const bucket = {
  async head(key) { return objects.get(key); },
  async list() { return { objects: [...objects.values()] }; },
  async get(key) {
    const item = objects.get(key);
    return item && { ...item, body: new Response(item.bytes).body };
  },
  async put(key, bytes, options) {
    assert(!objects.has(key), 'Never overwrite a good private copy on restore');
    assert.equal(options.onlyIf.get('If-None-Match'), '*');
    const item = { ...options, key, size: bytes.length, bytes };
    objects.set(key, item);
    return item;
  },
};
const env = { DB: db, COVERS: bucket, APP_USERNAME: 'fixture-user', APP_PASSWORD_SALT: '2'.repeat(48),
  APP_PASSWORD_HASH: '3'.repeat(64) };
const browser = fixture.harness();
browser.seed([]);
const alerts = [];
const confirms = [];
const downloads = [];
const actions = [];
let intercept;
const send = async (path, options) => {
  const request = new Request(new URL(path, origin), {
    ...options, headers: { ...options.headers, Origin: origin, Cookie: 'savepoint_cf_session_v1=' + cookie },
  });
  const action = options.method === 'POST'
    ? options.headers['X-Savepoint-Upload-Format'] === 'cover' ? 'binary' : JSON.parse(options.body).action
    : path.includes('cover=') ? 'cover' : 'GET';
  actions.push(action);
  const override = await intercept?.(action, request);
  return override ?? onRequest({ request, env, waitUntil: promise => promise.catch(assert.fail) });
};
Object.assign(browser.context, {
  crypto, fetch: send, alert: message => alerts.push(message),
  confirm: message => { confirms.push(message); return true; },
  capture: file => downloads.push(new Blob([file])),
});
// Layout is covered separately. A very large snapshot should not construct
// tens of thousands of synthetic DOM nodes in this transport test.
vm.runInContext('downloadCollectionJson = capture; render = () => {};', browser.context);
const run = code => vm.runInContext(code, browser.context);
const download = () => browser.nodes.exportBtn.onclick();
const restore = file => browser.nodes.importFile.onchange({ target: { files: [file], value: 'file' } });
const insert = game => saveGame(db, session, { game, delta: true });
const call = (action, body) => collectionAction(db, session, action, body);
const revision = () => sqlite.prepare('SELECT version FROM collection_revision').get().version;
const count = () => sqlite.prepare('SELECT count(*) AS n FROM games').get().n;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAE0lEQVR4nGP8z8DAwMDAxIBMAQAUQAEF3SN5DgAAAABJRU5ErkJggg==', 'base64');
const coverUrl = 'https://offline.example/archiwalna.png';
const key = await coverKey(coverUrl);
const record = { id: 'alpha', title: 'Żółć 🕹️', platform: 'PC, Xbox One', coverUrl, createdAt: 0 };
const { game: first } = await insert(record);
const { game: second } = await insert({ ...record, id: 'beta' });
sqlite.prepare('INSERT INTO dismissed_duplicates VALUES (?,?,?,?)').run(first.id, first.revision, second.id, second.revision);
objects.set(key, { key, bytes: png, size: png.length, httpMetadata: { contentType: 'image/png' },
  customMetadata: { savepointValidation: COVER_VALIDATION_VERSION } });
browser.nodes.includeBackupExtras.checked = true;
await download();
assert.deepEqual(alerts, []);
assert.equal(downloads.length, 1);
const full = downloads[0];
const archive = JSON.parse(await full.text());
assert.equal(archive.savepoint, 2);
assert.equal(archive.snapshot.games.length, 2, 'The stale empty tab must read the latest games');
assert.deepEqual(archive.snapshot.decisions, [['alpha', 'beta']]);
assert.equal(archive.covers.length, 1, 'Shared private covers are stored once');
assert(!JSON.stringify(archive).includes(first.revision));
assert.equal(archive.covers[0], png.toString('base64'));
assert.equal(actions.filter(action => action === 'cover').length, 1);
objects.clear();
sqlite.exec('DELETE FROM games');
sqlite.prepare('INSERT INTO cover_claims VALUES (?,?,?)').run(key, 'unavailable', now() + 3600);
await restore(full);
assert.deepEqual(alerts, []);
assert.equal(count(), 2);
assert.equal(objects.size, 1);
assert.deepEqual(Buffer.from(objects.get(key).bytes), png);
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM cover_claims WHERE key = ?').get(key).n, 0);
const decision = sqlite.prepare('SELECT * FROM dismissed_duplicates').get();
assert.notEqual(decision.left_revision, first.revision);
assert.equal(decision.left_revision, sqlite.prepare("SELECT revision FROM games WHERE id='alpha'").get().revision);
assert.equal(decision.right_revision, sqlite.prepare("SELECT revision FROM games WHERE id='beta'").get().revision);
await restore(full);
assert.deepEqual(alerts, []);
assert(confirms.at(-1).includes('decyzje (1)'));
assert.equal(objects.size, 1);
console.log('PASS: stale-tab export and restore recover private image bytes and decisions linked to fresh revisions.');

const previous = revision();
const before = actions.length;
for (const corrupt of [
  (await full.text()).replace(png.toString('base64').slice(0, 5), 'xxxxx'),
  (await full.text()).replace('["alpha","beta"]', '["alpha","xxxx"]'),
  (await full.text()).replace('archiwalna.png', 'archiwalna.jpg'),
  (await full.text()).slice(0, -1),
]) {
  await restore(new Blob([corrupt]));
  assert.match(alerts.pop(), /uszkodzona/);
}
const bad = Array.from({ length: 400 }, (_, i) => ({ ...record, id: 'row-' + i }));
bad[333].coverUrl = 'ftp://invalid.example/1.png';
await restore(new Blob([JSON.stringify(bad)]));
assert.match(alerts.pop(), /334.*okładki/);
bad[333].coverUrl = '';
bad[399].id = 'ROW-0';
await restore(new Blob([JSON.stringify(bad)]));
assert.match(alerts.pop(), /400.*identyfikator/);
assert.equal(actions.length, before, 'Damaged archives fail before sending any data or prompting for replacement');
assert.equal(confirms.length, 2);
assert.equal(revision(), previous);

const binary = (revision, bytes) => send('api/games.php', { method: 'POST', headers: {
  'Content-Type': 'application/octet-stream', 'X-Savepoint-Upload-Format': 'cover',
  'X-Savepoint-Game': 'alpha', 'X-Savepoint-Revision': revision,
}, body: bytes });
assert.equal((await binary(first.revision, png)).status, 404);
const currentRevision = sqlite.prepare("SELECT revision FROM games WHERE id = 'alpha'").get().revision;
assert.equal((await binary(currentRevision, png.subarray(0, 24))).status, 422);
assert.equal((await binary(currentRevision, new Uint8Array(5242881))).status, 413);
const { uploadId } = await call('collection-upload-start', { mode: 'replace', format: 'backup', size: 2,
  expectedCollectionVersion: previous });
await call('collection-upload-group', { uploadId, offset: 0, games: [record] });
await call('collection-upload-group', { uploadId, offset: 1, decisions: [['alpha', 'missing']] });
await assert.rejects(call('collection-upload-commit', { uploadId }), { status: 409, id: 'collection_import_conflict' });
assert.equal(revision(), previous, 'A broken decision must roll back a replacement');
assert.equal(count(), 2);
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM dismissed_duplicates').get().n, 1);
console.log('PASS: corrupt images, bad references and incorrect fields cannot silently damage the collection.');

// An unavailable file store must not be confused with a missing copy or
// with an unsuccessful transaction for the games and decisions.
const downloaded = downloads.length;
intercept = action => action === 'cover' ? new Response('Unavailable', { status: 503 }) : undefined;
await download();
assert.equal(downloads.length, downloaded);
assert.match(alerts.pop(), /prywatnej okładki/);
intercept = undefined;
objects.clear();
await download();
assert.match(alerts.pop(), /bez prywatnego pliku/);
assert.equal(JSON.parse(await downloads.at(-1).text()).snapshot.images.length, 0);
sqlite.prepare('UPDATE cover_usage SET bytes = ?, checked_at = ? WHERE id = 1').run(512 * 1024 * 1024, now());
await restore(full);
assert.match(alerts.pop(), /Nie udało się odtworzyć 1 z 1/);
assert.equal(browser.nodes.coverQuotaWarning.hidden, false);
assert.equal(count(), 2);
assert.equal(objects.size, 0);
sqlite.prepare('UPDATE cover_usage SET bytes = 0 WHERE id = 1').run();
await restore(full);
assert.equal(browser.nodes.coverQuotaWarning.hidden, true);
assert.equal(objects.size, 1);
assert.deepEqual(alerts, []);
console.log('PASS: an unavailable store, a missing cover, and a quota failure have distinct recovery paths.');

let afterCommit = false;
intercept = action => {
  if (action === 'collection-upload-commit') {
    assert(browser.nodes.exportBtn.disabled && browser.nodes.importBtn.disabled);
    afterCommit = true;
  } else if (action === 'GET' && afterCommit) return new Response('Unavailable', { status: 503 });
};
await restore(new Blob([JSON.stringify([{ ...record, id: 'new', coverUrl: '' }])]));
assert.match(alerts.pop(), /została zapisana/);
assert.equal(await run('games.length'), 2);
intercept = undefined;
await download();
assert.deepEqual(JSON.parse(await downloads.at(-1).text()).map(game => game.id), ['new']);
assert.equal(count(), 1);
assert.equal(run('games.length'), 1);
assert(!browser.nodes.exportBtn.disabled && !browser.nodes.importBtn.disabled);
console.log('PASS: a failed post-import reload never turns an outdated visible list into a new backup.');

const padded = { ...record, id: 'legacy', title: ' '.repeat(210000) + 'Legacy', coverUrl: '', createdAt: '   24' };
await restore(new Blob([JSON.stringify([padded])]));
assert.deepEqual(alerts, []);
assert.equal(run('games[0].title'), 'Legacy');
assert.equal(run('games[0].createdAt'), 24);
console.log('PASS: a valid legacy field with excessive padding still fits the transport limit.');

const statement = sqlite.prepare("INSERT INTO games(id,title,platform,edition,status,created_at) VALUES (?,?,'PC','Cyfrowe','Ograna',0)");
sqlite.exec('BEGIN');
for (let i = 0; i < 10_000; i++) statement.run('many-' + i, 'Gra ' + i);
sqlite.exec('COMMIT');
assert.equal(count(), 10_001);
await download();
assert.deepEqual(alerts, []);
const many = downloads.at(-1);
assert.equal(JSON.parse(await many.text()).length, 10_001);
sqlite.exec('DELETE FROM games');
await restore(many);
assert.deepEqual(alerts, []);
assert.equal(count(), 10_001);
assert.equal(run('games.length'), 10_001);
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM upload_chunks').get().n, 0);
console.log('PASS: a real 10,001-game snapshot round-trips through paged reads, JSON and the staged Worker API.');

// Cross both the 512-decision export page and 128-row upload group limits.
sqlite.exec(`INSERT INTO dismissed_duplicates(left_id, left_revision, right_id, right_revision)
  SELECT l.id, l.revision, r.id, r.revision FROM games l, games r
  WHERE l.id = 'legacy' AND r.id LIKE 'many-%' ORDER BY r.id LIMIT 513`);
await download();
const reviewed = downloads.at(-1);
assert.equal(JSON.parse(await reviewed.text()).snapshot.decisions.length, 513);
sqlite.exec('DELETE FROM games');
await restore(reviewed);
assert.deepEqual(alerts, []);
assert.equal(count(), 10_001);
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM dismissed_duplicates').get().n, 513);
console.log('PASS: all duplicate decisions survive pagination and a multi-group restore.');

browser.nodes.includeBackupExtras.checked = false;
const longUrl = 'https://offline.example/'.padEnd(63_600, 'a');
const heavy = Array.from({ length: 530 }, (_, index) => ({ ...record, coverUrl: longUrl, id: 'large-' + index }));
const data = new Blob([JSON.stringify(heavy)]);
assert(data.size > 32 * 1024 * 1024 && data.size < 40 * 1024 * 1024);
await restore(data);
assert.deepEqual(alerts, []);
assert.equal(count(), 530);
const large = run('games[0]');
large.coverUrl = longUrl.padEnd(65_535, 'x');
large.title = 'New title';
const saved = await browser.context.apiRequest('POST', { action: 'save', mode: 'edit', delta: true,
  game: large, revision: large.revision });
assert.equal(saved.game.title, 'New title');
assert.equal(saved.game.coverUrl.length, 65535);
await download();
const bigBackup = downloads.at(-1);
assert(bigBackup.size > 32 * 1024 * 1024 && bigBackup.size < 40 * 1024 * 1024);
await restore(bigBackup);
assert.deepEqual(alerts, []);
assert.equal(count(), 530);
assert.equal(sqlite.prepare("SELECT length(cover_url) AS n FROM games WHERE title='New title'").get().n, 65535);
sqlite.close();
console.log('PASS: a backup above 32 MiB exports and restores, and its longest valid cover URL remains editable.');
