import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { backupCover, coverKey, coverStatuses, previewCover, serveCover } from '../backend/covers.mjs';
import { IMPORTED_COVER_DISPOSITION, validatedCoverInfo } from '../backend/images.mjs';

const sqlite = new DatabaseSync(':memory:');
sqlite.exec(await readFile(new URL('../migrations/0001_savepoint.sql', import.meta.url), 'utf8'));
sqlite.exec(await readFile(new URL('../migrations/0005_cover_usage.sql', import.meta.url), 'utf8'));

function statement(query, values = []) {
  const prepared = sqlite.prepare(query);
  return {
    bind: (...next) => statement(query, next),
    first: () => prepared.get(...values),
    all: () => ({ results: prepared.all(...values) }),
    run: () => ({ meta: { changes: prepared.run(...values).changes } }),
    execute() {
      return prepared.columns().length ? this.all() : this.run();
    },
  };
}
const db = {
  prepare: statement,
  async batch(statements) {
    sqlite.exec('BEGIN');
    try {
      const results = statements.map(item => item.execute());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
};

const entries = new Map();
let etag = 0;
let listings = 0;
const bucket = {
  async head(key) { return entries.get(key) ?? null; },
  async get(key) {
    const item = entries.get(key);
    return item ? { ...item, body: new Response(item.bytes).body } : null;
  },
  async list() { listings++; return { objects: [...entries.values()], truncated: false }; },
  async put(key, bytes, { httpMetadata, customMetadata, onlyIf } = {}) {
    if (onlyIf instanceof Headers && onlyIf.get('If-None-Match') === '*' && entries.has(key)) return null;
    if (onlyIf?.etagMatches && onlyIf.etagMatches !== entries.get(key)?.etag) return null;
    const item = { key, bytes, size: bytes.length, httpMetadata, customMetadata,
      etag: String(++etag), uploaded: new Date() };
    entries.set(key, item);
    return item;
  },
};

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAE0lEQVR4nGP8z8DAwMDAxIBMAQAUQAEF3SN5DgAAAABJRU5ErkJggg==', 'base64');
const truncated = png.subarray(0, 24);
const mime = { httpMetadata: { contentType: 'image/png' } };
const id = 'test-cover';
const revision = 'a'.repeat(64);
const nextRevision = 'b'.repeat(64);
const original = 'https://covers.example.org/okładka.png?' + 'x'.repeat(5000);
const key = await coverKey(original);
sqlite.prepare('INSERT INTO games VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  .run(id, 'Synthetic test', 'PC', 'Cyfrowe', original, 'Do ogrania', 1, revision);

assert.deepEqual(validatedCoverInfo(png), { type: 'image/png', width: 2, height: 3 });
assert.equal(validatedCoverInfo(truncated), null);
assert.equal(validatedCoverInfo(png.subarray(0, -1)), null);
const damaged = Buffer.from(png);
damaged[45] ^= 1;
assert.equal(validatedCoverInfo(damaged), null, 'A corrupt PNG chunk is rejected');

const originalFetch = globalThis.fetch;
const originalNow = Date.now;
let clock = originalNow();
let failOrigin = true;
let originCalls = 0;
const another = 'https://covers.example.org/another.png';
const live = 'https://covers.example.org/live.png';
const redirected = 'https://covers.example.org/redirect.png';
let liveCalls = 0;
globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  const headers = new Headers(options.headers);
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'manual');
  assert.equal(headers.get('User-Agent'), 'SavepointCoverBot/1.0 (+https://github.com/emilstachowiak-lab/savepoint-game-library)');
  assert.equal(headers.get('CF-Connecting-IP'), '2a06:98c0:3600::103');
  assert.equal(headers.get('X-Real-IP'), '2a06:98c0:3600::103');
  assert.equal(headers.get('Referer'), null);
  assert.equal(headers.get('Cookie'), null);
  assert.equal(headers.get('Authorization'), null);
  assert.equal(headers.get('X-Forwarded-For'), null);
  assert.equal(headers.get('True-Client-IP'), null);
  if (url.href === another) return new Response(png);
  if (url.href === live) { liveCalls++; return new Response(png); }
  if (url.href === redirected) return new Response(null, { status: 302, headers: { Location: 'https://example.net/another.png' } });
  assert.equal(url.href, new URL(original).href);
  originCalls++;
  return failOrigin ? new Response(null, { status: 503, headers: { 'Retry-After': '35' } }) : new Response(png);
};
Date.now = () => clock;
try {
  await bucket.put(key, png, { httpMetadata: { ...mime.httpMetadata, contentDisposition: IMPORTED_COVER_DISPOSITION } });
  assert.equal((await coverStatuses(db, bucket, [id])).backups[0].ready, true);
  await bucket.put(key, truncated, mime);
  assert.equal((await coverStatuses(db, bucket, [id])).backups[0].ready, false);
  await assert.rejects(serveCover(db, bucket, id), { status: 404, id: 'cover_backup_unavailable' });
  assert.deepEqual(await backupCover(db, bucket, id, 'savepoint.pages.dev'), { backup: { status: 'unavailable' } });
  assert.equal(originCalls, 0, 'Unlisted hosts are not fetched');
  const backup = () => backupCover(db, bucket, id, 'savepoint.pages.dev', 'covers.example.org');

  // Claims made before this update did not distinguish slow providers from invalid images.
  sqlite.prepare("INSERT INTO cover_claims VALUES (?, 'retry', ?)").run(key, Math.floor(clock / 1000) + 21600);
  assert.deepEqual(await backup(),
    { backup: { status: 'retry', retryAfter: 35 } });
  failOrigin = false;
  clock += 34000;
  assert.deepEqual(await backup(),
    { backup: { status: 'retry', retryAfter: 1 } });
  assert.equal(originCalls, 1);
  clock += 1000;
  assert.deepEqual(await backup(), { backup: { status: 'saved' } });
  assert.equal(originCalls, 2);
  const insert = sqlite.prepare('INSERT INTO games VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  insert.run('another', 'Another game', 'PC', 'Cyfrowe', another, 'Do ogrania', 1, revision);
  assert.deepEqual(await backupCover(db, bucket, 'another', 'savepoint.pages.dev', 'covers.example.org'), { backup: { status: 'saved' } });
  assert.equal(listings, 1, 'A subsequent backup can reuse the quota ledger');
  insert.run('redirected', 'Redirected game', 'PC', 'Cyfrowe', redirected, 'Do ogrania', 1, revision);
  assert.deepEqual(await backupCover(db, bucket, 'redirected', 'savepoint.pages.dev', 'covers.example.org'), { backup: { status: 'unavailable' } });
  assert.equal((await coverStatuses(db, bucket, [id])).backups[0].ready, true);
  const response = await serveCover(db, bucket, id, { revision });
  assert.equal(response.headers.get('Content-Type'), 'image/png');
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);

  sqlite.prepare('UPDATE games SET revision = ? WHERE id = ?').run(nextRevision, id);
  await assert.rejects(serveCover(db, bucket, id, { revision }), { status: 404, id: 'cover_not_found' });
  assert.equal((await serveCover(db, bucket, id, { revision: nextRevision })).status, 200);
  assert.equal((await serveCover(db, bucket, id)).status, 200, 'Unversioned clients still work');

  // A real legacy image remains available without contacting its origin.
  await bucket.put(key, png, mime);
  const pending = [];
  const legacy = await serveCover(db, bucket, id, { waitUntil: promise => pending.push(promise) });
  assert.deepEqual(Buffer.from(await legacy.arrayBuffer()), png);
  await Promise.all(pending);
  assert.equal((await coverStatuses(db, bucket, [id])).backups[0].ready, true);
  assert.equal(originCalls, 2);

  const session = { token: 'synthetic-session-for-cover-previews' };
  const liveOptions = { session, local: 'savepoint.pages.dev', configuredHosts: 'covers.example.org', revision };
  insert.run('live-cover', 'Uncached game', 'PC', 'Cyfrowe', live, 'Do ogrania', 1, revision);
  const saved = await serveCover(db, bucket, 'live-cover', liveOptions);
  const preview = await previewCover(db, session, live, liveOptions);
  for (const image of [saved, preview]) {
    assert.equal(image.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
    assert.match(image.headers.get('Cache-Control'), /no-store/);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
  }
  assert.equal(liveCalls, 2);
  assert.equal(entries.has(await coverKey(live)), false, 'Interactive cover reads and previews do not write to R2');
  await assert.rejects(serveCover(db, bucket, 'live-cover', { ...liveOptions, revision: nextRevision }), { status: 404 });
  await assert.rejects(previewCover(db, session, live), { status: 422, id: 'cover_source_not_allowed' });
  await assert.rejects(previewCover(db, session, 'https://user:password@covers.example.org/live.png', liveOptions),
    { status: 422, id: 'cover_source_not_allowed' });
  await assert.rejects(previewCover(db, session, redirected, liveOptions), { status: 502, id: 'cover_source_unavailable' });
  sqlite.prepare("UPDATE rate_limits SET attempts = 24 WHERE bucket LIKE 'cover-preview:%'").run();
  await assert.rejects(previewCover(db, session, live, liveOptions), { status: 429, id: 'cover_source_rate_limited' });
  assert.equal(liveCalls, 2);
} finally {
  globalThis.fetch = originalFetch;
  Date.now = originalNow;
  sqlite.close();
}
console.log('PASS: cover validation, legacy recovery, revisions, private previews and source requests, and quota reconciliation');
