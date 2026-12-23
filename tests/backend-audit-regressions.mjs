import assert from 'node:assert/strict';
import { aiAction } from '../backend/ai.mjs';
import { configuredPasswordHash, login } from '../backend/auth.mjs';
import { makeUndo, previousDeleteUndo } from '../backend/collection-undo.mjs';
import { backupCover, coverKey } from '../backend/covers.mjs';
import { admit, enabled } from '../backend/gemini.mjs';
import { language, now, securityHeaders, sha256 } from '../backend/http.mjs';
import { validatedCoverInfo } from '../backend/images.mjs';
import { uploadAppend, uploadStart } from '../backend/uploads.mjs';
import { onRequest } from '../backend/worker.mjs';
import { createCandidateScan, nextCandidatePage } from '../public/duplicate-candidates.mjs';
import { d1Fixture } from './sqlite-d1.mjs';

function box(type, ...parts) {
  const payload = Buffer.concat(parts.map(part => typeof part === 'string' ? Buffer.from(part, 'ascii') : part));
  const out = Buffer.alloc(8 + payload.length);
  out.writeUInt32BE(out.length, 0);
  out.write(type, 4, 'ascii');
  payload.copy(out, 8);
  return out;
}

function fullBox(type, versionAndFlags, ...parts) {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(versionAndFlags, 0);
  return box(type, header, ...parts);
}

function ispeBox(width, height) {
  const dims = Buffer.alloc(8);
  dims.writeUInt32BE(width, 0);
  dims.writeUInt32BE(height, 4);
  return fullBox('ispe', 0, dims);
}

function minimalWebp(width, height, trailing = Buffer.alloc(0)) {
  const vp8l = Buffer.alloc(14);
  vp8l.write('VP8L', 0, 'ascii');
  vp8l.writeUInt32LE(6, 4);
  vp8l[8] = 0x2f;
  vp8l.writeUInt32LE(((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14), 9);
  const riff = Buffer.alloc(12 + vp8l.length);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(4 + vp8l.length, 4);
  riff.write('WEBP', 8, 'ascii');
  vp8l.copy(riff, 12);
  return Buffer.concat([riff, trailing]);
}

function av01Entry(width, height) {
  const payload = Buffer.alloc(78);
  payload.writeUInt16BE(width, 24);
  payload.writeUInt16BE(height, 26);
  return box('av01', payload);
}

function stsdBox(entry) {
  const count = Buffer.alloc(4);
  count.writeUInt32BE(1, 0);
  return fullBox('stsd', 0, count, entry);
}

function stszBox(sampleCount) {
  const body = Buffer.alloc(8);
  body.writeUInt32BE(0, 0);
  body.writeUInt32BE(sampleCount, 4);
  return fullBox('stsz', 0, body);
}

const originalFetch = globalThis.fetch;

try {
  // 1. Migration 0009 eliminates full scans on dismissed_duplicates during DELETE FROM games.
  {
    const { sqlite } = d1Fixture();
    const plan = sqlite.prepare('EXPLAIN QUERY PLAN DELETE FROM games WHERE id = ?').all('x');
    const details = plan.map(row => row.detail);
    assert(details.some(line => /SEARCH dismissed_duplicates USING COVERING INDEX dismissed_duplicates_left_nocase/.test(line)));
    assert(details.some(line => /SEARCH dismissed_duplicates USING COVERING INDEX dismissed_duplicates_right_nocase/.test(line)));
    assert(details.every(line => !/^SCAN dismissed_duplicates/.test(line)));
    sqlite.close();
    console.log('PASS: DELETE FROM games uses NOCASE covering indexes on dismissed_duplicates');
  }

  // 2. WebP trailing payload & AVIF container validation hardening.
  {
    const validWebp = minimalWebp(2, 3);
    assert.deepEqual(validatedCoverInfo(validWebp), { type: 'image/webp', width: 2, height: 3 });
    assert.equal(validatedCoverInfo(minimalWebp(2, 3, Buffer.from('evil'))), null, 'WebP trailing bytes must be rejected');

    const ftypAvif = box('ftyp', 'avif', Buffer.alloc(4), 'mif1', 'avif');
    const ftypAvis = box('ftyp', 'avis', Buffer.alloc(4), 'mif1', 'avis');
    const validMeta = fullBox('meta', 0, box('iprp', box('ipco', ispeBox(2, 3))));
    const mdat = box('mdat', Buffer.from([1, 2, 3, 4]));
    assert.deepEqual(validatedCoverInfo(Buffer.concat([ftypAvif, validMeta, mdat])), { type: 'image/avif', width: 2, height: 3 });

    const fakeIspeMdat = box('mdat', ispeBox(2, 3));
    const junkMoov = box('moov', Buffer.from([0, 0, 0, 1]));
    assert.equal(validatedCoverInfo(Buffer.concat([ftypAvif, junkMoov, fakeIspeMdat])), null, 'Junk moov + fake mdat ispe must fail');
    assert.equal(validatedCoverInfo(Buffer.concat([ftypAvif, box('meta'), fakeIspeMdat])), null, 'Truncated meta FullBox must fail');
    assert.equal(validatedCoverInfo(Buffer.concat([ftypAvif, fullBox('meta', 0), fakeIspeMdat])), null, 'Meta without real ispe must fail');

    const validMoov = box('moov', box('trak', box('mdia', box('minf', box('stbl', stsdBox(av01Entry(2, 3)), stszBox(2))))));
    assert.deepEqual(validatedCoverInfo(Buffer.concat([ftypAvis, validMeta, validMoov, mdat])), { type: 'image/avif', width: 2, height: 3 });
    const tooManyFramesMoov = box('moov', box('trak', box('mdia', box('minf', box('stbl', stsdBox(av01Entry(2, 3)), stszBox(601))))));
    assert.equal(validatedCoverInfo(Buffer.concat([ftypAvis, validMeta, tooManyFramesMoov, mdat])), null, 'Animated AVIF above maxFrames must fail');
    console.log('PASS: WebP trailing bytes and crafted AVIF containers are rejected while valid still/animated AVIF pass');
  }

  // 3. Pre-CAPTCHA account rate-limit does not allow username enumeration.
  {
    const { db, sqlite } = d1Fixture();
    const salt = '01'.repeat(24);
    const hash = await configuredPasswordHash('synthetic-secret-password', salt);
    const env = {
      APP_USERNAME: 'real-owner',
      APP_PASSWORD_SALT: salt,
      APP_PASSWORD_HASH: hash,
      TURNSTILE_SITE_KEY: 'synthetic-site-key',
      TURNSTILE_SECRET_KEY: 'synthetic-secret-key',
    };
    const accountKey = await sha256(`${hash}:account:real-owner`);
    sqlite.prepare('INSERT INTO rate_limits(bucket, started_at, attempts, blocked_until) VALUES (?, ?, ?, ?)')
      .run('account:' + accountKey, now(), 10, now() + 30);
    globalThis.fetch = async () => Response.json({ success: false, 'error-codes': ['invalid-input-response'] });
    const url = new URL('https://example.test/api/games.php');
    const request = new Request(url, { headers: { 'CF-Connecting-IP': '198.51.100.10' } });
    await assert.rejects(
      login({ db, request, url, env, context: { waitUntil() {} }, body: { username: 'real-owner', password: 'x', captcha: { token: 'bad' } }, listGames: async () => [] }),
      { status: 422, id: 'captcha_verification_failed' },
      'Account rate-limit must not leak before CAPTCHA passes'
    );
    sqlite.close();
    console.log('PASS: account rate-limit is enforced only after CAPTCHA verification');
  }

  // 4. AI chunk append in non-uploading state returns ai_upload_expired; previousDeleteUndo ignores merge receipts.
  {
    const { db, sqlite } = d1Fixture();
    const session = { token: 'e'.repeat(64) };
    sqlite.prepare('INSERT INTO sessions(token, authenticated_at, activity_at) VALUES (?, ?, ?)')
      .run(session.token, now(), now());
    const { uploadId } = await uploadStart(db, session, 'ai', { mime: 'image/jpeg', size: 4 });
    sqlite.prepare("UPDATE uploads SET state = 'done' WHERE id = ?").run(uploadId);
    await assert.rejects(
      uploadAppend(db, session, 'ai', { uploadId, offset: 0, data: Buffer.from([1, 2, 3, 4]).toString('base64') }),
      { status: 409, id: 'ai_upload_expired' }
    );
    const removed = { id: 'g1', title: 'G1', platform: 'PC', edition: 'PC', cover_url: '', status: 'Do ogrania', created_at: 1, revision: 'a'.repeat(64) };
    const survivor = { ...removed, id: 'g2', revision: 'b'.repeat(64) };
    const mergeReceipt = makeUndo(db, session, { removed, survivor, expectedRevision: survivor.revision });
    await mergeReceipt.statement.run();
    assert.equal(await previousDeleteUndo(db, session, removed.id, removed.revision), undefined);
    const deleteReceipt = makeUndo(db, session, { removed });
    await deleteReceipt.statement.run();
    assert.equal((await previousDeleteUndo(db, session, removed.id, removed.revision))?.token, deleteReceipt.undo.token);
    sqlite.close();
    console.log('PASS: AI upload 409 uses ai_upload_expired and previousDeleteUndo excludes merge receipts');
  }

  // 5. Empty GEMINI_MODEL / AI_HOURLY_LIMIT fallback, Accept-Language ;q= parsing, CSP cleanup, coverSearch validation.
  {
    const { db, sqlite } = d1Fixture();
    const emptyEnv = { AI_ENABLED: 'true', GEMINI_API_KEY: 'synthetic-gemini-test-key', GEMINI_MODEL: '   ', AI_HOURLY_LIMIT: '   ' };
    assert.equal(enabled(emptyEnv), true);
    await admit(db, emptyEnv, 'cover');
    await admit(db, emptyEnv, 'cover');
    assert.equal(sqlite.prepare("SELECT attempts FROM rate_limits WHERE bucket = 'ai:cover'").get().attempts, 2);

    assert.equal(language(new Request('https://example.test', { headers: { 'Accept-Language': 'en-US;q=0.9, pl;q=0.8' } })).lang, 'en');
    assert(!securityHeaders['Content-Security-Policy'].includes('fonts.googleapis.com'));
    assert(!securityHeaders['Content-Security-Policy'].includes('fonts.gstatic.com'));

    const session = { token: 'f'.repeat(64) };
    const req = new Request('https://example.test/api/games.php');
    await assert.rejects(aiAction(db, emptyEnv, req, session, 'ai-cover-search', { title: 'Halo', platforms: ['Inna'] }), { status: 422, id: 'ai_invalid_cover_search' });
    await assert.rejects(aiAction(db, emptyEnv, req, session, 'ai-cover-search', { title: '---', platforms: ['PC'] }), { status: 422, id: 'ai_invalid_cover_search' });
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM rate_limits WHERE bucket = 'ai:manual-cover'").get().n, 0);
    sqlite.close();
    console.log('PASS: blank AI env vars fall back to defaults, Accept-Language strips ;q=, and invalid cover search preserves quota');
  }

  // 6. preview-cover large JSON format limit (> 64 KiB URL).
  {
    const { db, sqlite } = d1Fixture();
    const sessionValue = 'a'.repeat(64);
    const token = await sha256(sessionValue);
    sqlite.prepare('INSERT INTO sessions(token, authenticated_at, activity_at) VALUES (?, ?, ?)').run(token, now(), now());
    const longUrl = 'https://covers.example.org/p.png?' + 'x'.repeat(65490);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAE0lEQVR4nGP8z8DAwMDAxIBMAQAUQAEF3SN5DgAAAABJRU5ErkJggg==', 'base64');
    globalThis.fetch = async () => new Response(png);
    const res = await onRequest({
      env: { DB: db, COVERS: {}, COVER_BACKUP_ALLOWED_HOSTS: 'covers.example.org',
        APP_USERNAME: 'u', APP_PASSWORD_SALT: '01'.repeat(24), APP_PASSWORD_HASH: '00'.repeat(32) },
      request: new Request('https://example.test/api/games.php', {
        method: 'POST',
        headers: {
          Origin: 'https://example.test',
          Cookie: `savepoint_cf_session_v1=${sessionValue}`,
          'Content-Type': 'application/json',
          'X-Savepoint-Upload-Format': 'preview-cover',
        },
        body: JSON.stringify({ action: 'preview-cover', url: longUrl }),
      }),
    });
    assert.equal(res.status, 200);
    sqlite.close();
    console.log('PASS: preview-cover accepts a 65 KiB cover URL with X-Savepoint-Upload-Format: preview-cover');
  }

  // 7. reserveSpace distinguishes expired lease ('busy') from exceeded storage ('quota').
  {
    const { db, sqlite } = d1Fixture();
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAE0lEQVR4nGP8z8DAwMDAxIBMAQAUQAEF3SN5DgAAAABJRU5ErkJggg==', 'base64');
    const url = 'https://covers.example.org/lease.png';
    sqlite.prepare('INSERT INTO games VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('lease-g', 'Lease', 'PC', 'Cyfrowe', url, 'Do ogrania', 1, 'a'.repeat(64));
    globalThis.fetch = async () => {
      // Simulate lease expiry during download before reserveSpace runs.
      sqlite.prepare("UPDATE cover_claims SET expires = ? WHERE key = 'active'").run(now() - 10);
      return new Response(png);
    };
    const bucket = {
      async head() { return null; },
      async get() { return null; },
      async list() { return { objects: [], truncated: false }; },
      async put() { throw new Error('put must not run when lease expired'); },
    };
    assert.deepEqual(await backupCover(db, bucket, 'lease-g', 'example.test', 'covers.example.org'), { backup: { status: 'busy' } });
    sqlite.close();
    console.log('PASS: reserveSpace reports busy instead of quota when the active lease expired');
  }

  // 8. groupExact deduplicates exact groups before fuzzy phases.
  {
    const rev = 'a'.repeat(64);
    const items = [
      { id: 'a1', title: 'Synthetic Quest', platform: 'PC', revision: rev },
      { id: 'a2', title: 'Synthetic Quest', platform: 'PC', revision: rev },
      { id: 'a3', title: 'Synthetic Quest', platform: 'PC', revision: rev },
      { id: 'b1', title: 'Synthetic Quest', platform: 'PlayStation 5', revision: rev },
      { id: 'b2', title: 'Synthetic Quest', platform: 'PlayStation 5', revision: rev },
      { id: 'b3', title: 'Synthetic Quest', platform: 'PlayStation 5', revision: rev },
    ];
    const scan = createCandidateScan(items, 32, { groupExact: true });
    const allPairs = [];
    let pos = null;
    do {
      const page = nextCandidatePage(scan, pos);
      allPairs.push(...page.pairs.map(pair => pair.map(ref => ref[0]).sort().join(':')));
      pos = page.next;
    } while (pos);
    // Exact pairs: a1:a2, a1:a3, b1:b2, b1:b3 (4 pairs) + Fuzzy cross-group: ONLY a1:b1 (1 pair) = 5 total (not 4 + 9 = 13!).
    assert.deepEqual(allPairs.sort(), ['a1:a2', 'a1:a3', 'a1:b1', 'b1:b2', 'b1:b3']);
    console.log('PASS: groupExact compares only one representative per exact group in fuzzy phases');
  }
} finally {
  globalThis.fetch = originalFetch;
}
