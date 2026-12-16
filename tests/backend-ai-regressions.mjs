import assert from 'node:assert/strict';
import { admit } from '../backend/gemini.mjs';
import { aiAction } from '../backend/ai.mjs';
import { applyDuplicate, dismissDuplicate, scanDuplicates } from '../backend/ai-duplicates.mjs';
import { undoMutation } from '../backend/collection-undo.mjs';
import { suggestCovers } from '../backend/catalogues.mjs';
import { now, sha256 } from '../backend/http.mjs';
import { claimPhoto, uploadAppend, uploadStart } from '../backend/uploads.mjs';
import { onRequest } from '../backend/worker.mjs';
import { createCandidateScan, nextCandidatePage } from '../public/duplicate-candidates.mjs';
import { d1Fixture } from './sqlite-d1.mjs';

// All photos, catalogue results, credentials and collection records are synthetic.
const fetchOriginal = globalThis.fetch;
const env = { AI_ENABLED: 'true', GEMINI_API_KEY: 'synthetic-gemini-test-key', GEMINI_MODEL: 'gemini-3.8-flash',
  IGDB_CLIENT_ID: 'synthetic-client', IGDB_CLIENT_SECRET: 'synthetic-secret', STEAMGRIDDB_API_KEY: 'synthetic-steam-key' };
const modelResponse = result => Response.json({ candidates: [{ finishReason: 'STOP',
  content: { role: 'model', parts: [{ text: JSON.stringify(result) }] } }] });
const ref = game => [game.id, game.revision];
const game = (id, title) => ({ id, title, revision: 'a'.repeat(64) });

try {
  {
    const {db, sqlite} = d1Fixture();
    const limited = { ...env, AI_HOURLY_LIMIT: 1 };
    await admit(db, limited, 'cover');
    await assert.rejects(admit(db, limited, 'manual-cover'), { status: 429, id: 'ai_cover_search_rate_limited' });
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM rate_limits WHERE bucket = 'ai:manual-cover'").get().n, 0);
    sqlite.close();
    console.log('PASS: a full shared cover quota does not charge a manual search');
  }
  {
    const candidates = [game('quake', 'Quake'), game('typo', 'Quxke'),
      game('original', 'Resident Evil 2'), game('regional', 'Biohazard II'), game('other', 'Biohazard 3')];
    const scan = createCandidateScan(candidates, 1);
    const matched = [];
    let position = null;
    do {
      const page = nextCandidatePage(scan, position);
      matched.push(...page.pairs.map(pair => pair.map(ref => ref[0]).sort().join(':')));
      position = page.next;
    } while (position);
    assert.deepEqual(matched.sort(), ['original:regional', 'quake:typo']);
    console.log('PASS: midpoint typos and numbered regional aliases survive candidate generation and paging');
  }
  {
    const { db } = d1Fixture();
    const requestedHosts = new Set();
    globalThis.fetch = async (value, options) => {
      const url = new URL(value);
      requestedHosts.add(url.hostname);
      if (url.hostname === 'id.twitch.tv') return Response.json({ access_token: 'synthetic-access-token' });
      if (url.hostname === 'api.igdb.com') return Response.json([
        { name: 'Synthetic Game', slug: 'synthetic-game', cover: { image_id: 'abc' }, platforms: [{ name: 'Xbox Series X|S' }] }
      ]);
      if (url.hostname === 'www.steamgriddb.com') {
        if (url.pathname.includes('/search/')) return Response.json({ success: true, data: [{ id: 42, name: 'Synthetic Game' }] });
        return Response.json({ success: true, data: [{ id: 43, url: 'https://cdn.steamgriddb.com/grid/test.png',
          width: 342, height: 482, nsfw: false, humor: false, epilepsy: false, mime: 'image/png' }] });
      }
      assert.equal(url.hostname, 'generativelanguage.googleapis.com');
      const body = JSON.parse(options.body);
      if (url.pathname === '/v1beta/models/gemini-3.8-flash:generateContent') {
        assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'low');
      } else {
        assert.equal(url.pathname, '/v1beta/models/gemini-2.5-flash:generateContent');
        assert.equal(body.generationConfig.thinkingConfig, undefined);
      }
      const catalogue = JSON.parse(body.contents[0].parts[0].text);
      assert.deepEqual(catalogue.map(candidate => candidate.provider), ['steamgriddb']);
      return modelResponse({ matches: [0] });
    };
    for (const model of ['gemini-3.8-flash', 'gemini-2.5-flash']) {
      const state = { candidates: [{ title: 'Synthetic Game', platform: 'PlayStation 5', confidence: 'high' }] };
      await suggestCovers(db, { ...env, GEMINI_MODEL: model }, state, Date.now() + 12000, true);
      assert.equal(state.candidates[0].coverSource, 'steamgriddb');
    }
    assert(requestedHosts.has('api.igdb.com'));
    console.log('PASS: incompatible IGDB platform does not hide a validated SteamGridDB cover, and model options remain compatible');
  }
  {
    const { db, sqlite } = d1Fixture();
    const sessionValue = 'b'.repeat(64);
    const session = { token: await sha256(sessionValue) };
    sqlite.prepare('INSERT INTO sessions(token, authenticated_at, activity_at) VALUES (?, ?, ?)')
      .run(session.token, now(), now());
    const workerEnv = { ...env, DB: db, APP_USERNAME: 'synthetic', APP_PASSWORD_SALT: '01'.repeat(24),
      APP_PASSWORD_HASH: '00'.repeat(32) };
    const post = (body, format) => onRequest({
      env: workerEnv,
      request: new Request('https://example.test/api/games.php', {
        method: 'POST',
        headers: { Origin: 'https://example.test', Cookie: `savepoint_cf_session_v1=${sessionValue}`,
          'Content-Type': 'application/json', ...(format ? { 'X-Savepoint-Upload-Format': format } : {}) },
        body: JSON.stringify(body),
      }),
    });
    const legacy = await post({ action: 'ai-upload-start', mime: 'image/jpeg', size: 45000 });
    assert.equal((await legacy.json()).chunkBytes, 45000);
    const bytes = Buffer.alloc(2 * 1024 * 1024, 17);
    const start = await post({ action: 'ai-upload-start', mime: 'image/jpeg', size: bytes.length, format: 'large-chunks' });
    const { uploadId, chunkBytes } = await start.json();
    assert.equal(chunkBytes, 128 * 1024);
    const segment = (offset, length = chunkBytes) => ({ action: 'ai-upload-chunk', uploadId,
      offset, data: bytes.subarray(offset, offset + length).toString('base64') });
    const format = 'ai-large-chunk';
    assert.equal((await post(segment(0))).status, 413);
    assert.equal((await post(segment(0, chunkBytes + 1), format)).status, 400);
    for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
      const request = segment(offset);
      assert.equal((await (await post(request, format)).json()).offset, offset + chunkBytes);
      if (offset === 0) assert.equal((await (await post(request, format)).json()).offset, chunkBytes);
    }
    assert.equal(sqlite.prepare('SELECT count(*) AS count FROM upload_chunks WHERE upload_id = ?').get(uploadId).count, 16);
    assert.deepEqual(Buffer.from((await claimPhoto(db, session, uploadId)).bytes), bytes);
    sqlite.close();
    console.log('PASS: photo upload negotiates larger chunks, retains legacy support and retries, and transfers 2 MiB in 16 chunks');
  }
  {
    const { db, sqlite } = d1Fixture();
    const sessionValue = 'a'.repeat(64);
    const session = { token: await sha256(sessionValue), authenticated_at: now(), activity_at: now() };
    sqlite.prepare('INSERT INTO sessions(token, authenticated_at, activity_at) VALUES (?, ?, ?)')
      .run(session.token, session.authenticated_at, session.activity_at);
    const request = new Request('https://example.test/api/games.php', {
      headers: { Cookie: `savepoint_cf_session_v1=${sessionValue}` }
    });
    const jpeg = Uint8Array.of(255, 216, 255, 192, 0, 8, 8, 0, 1, 0, 1, 3, 255, 217);
    const { uploadId } = await uploadStart(db, session, 'ai', { size: jpeg.length, mime: 'image/jpeg' });
    await uploadAppend(db, session, 'ai', { uploadId, offset: 0, data: Buffer.from(jpeg).toString('base64') });
    let calls = 0;
    let release, entered;
    const processing = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    globalThis.fetch = async value => {
      assert.equal(new URL(value).hostname, 'generativelanguage.googleapis.com');
      if (++calls === 1) return new Response('Synthetic provider interruption', { status: 503, headers: { 'Retry-After': '60' } });
      entered();
      await processing;
      return modelResponse({ candidates: [], notes: 'Synthetic test' });
    };
    const recognize = () => aiAction(db, env, request, session, 'ai-recognize', { uploadId });
    await assert.rejects(recognize(), { status: 503 });
    assert.equal(sqlite.prepare('SELECT state FROM uploads WHERE id = ?').get(uploadId).state, 'uploading');
    assert.equal(sqlite.prepare('SELECT count(*) AS count FROM upload_chunks WHERE upload_id = ?').get(uploadId).count, 1);
    sqlite.prepare('UPDATE uploads SET expires = ? WHERE id = ?').run(now() + 2, uploadId);
    const pending = recognize();
    await started;
    assert(sqlite.prepare('SELECT expires FROM uploads WHERE id = ?').get(uploadId).expires >= now() + 70,
      'Active recognition survives the original upload expiry');
    await assert.rejects(recognize(), { status: 409, id: 'ai_upload_busy' });
    release();
    assert.deepEqual(await pending, { candidates: [], notes: 'Synthetic test' });
    assert.deepEqual(await recognize(), { candidates: [], notes: 'Synthetic test' });
    assert(sqlite.prepare('SELECT expires FROM uploads WHERE id = ?').get(uploadId).expires >= now() + 119,
      'Completed recognition can replay after the original upload expiry');
    assert.equal(sqlite.prepare('SELECT count(*) AS count FROM upload_chunks WHERE upload_id = ?').get(uploadId).count, 0);
    assert.equal(calls, 2);
    console.log('PASS: recognition retries need no re-upload, concurrent retries are guarded, success discards bytes and can replay');
  }
  {
    const { db, sqlite } = d1Fixture();
    const save = sqlite.prepare(`INSERT INTO games (id,title,platform,edition,cover_url,status,created_at,revision)
      VALUES (?, ?, 'PC', 'Cyfrowe', ?, 'Do ogrania', 1, ?)`);
    for (let index = 0; index < 5000; index++) {
      save.run('game-' + index, 'Synthetic unrelated ' + index, '', 'b'.repeat(64));
    }
    const left = game('same-1', 'Synthetic Twin'), right = game('same-2', 'Synthetic Twin');
    const ambiguous = game('related', 'Synthetic Twin 2');
    const cover = 'https://example.test/' + 'x'.repeat(2048);
    for (const record of [left, right, ambiguous]) save.run(record.id, record.title, cover, record.revision);
    let modelCalls = 0;
    globalThis.fetch = async (_value, options) => {
      modelCalls++;
      const batch = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
      assert.deepEqual(batch, [{ index: 1, left: { title: left.title, platform: 'PC' },
        right: { title: ambiguous.title, platform: 'PC' } }]);
      return modelResponse({ decisions: [{ index: 1, duplicate: false }] });
    };
    const sessionValue = 'c'.repeat(64);
    const session = { token: await sha256(sessionValue) };
    sqlite.prepare('INSERT INTO sessions(token, authenticated_at, activity_at) VALUES (?, ?, ?)')
      .run(session.token, now(), now());
    const request = new Request('https://example.test/api/games.php', {
      headers: { Cookie: `savepoint_cf_session_v1=${sessionValue}` },
    });
    const proposed = [[ref(left), ref(right)]];
    const withoutGemini = { ...env, AI_ENABLED: 'false' };
    const result = await aiAction(db, withoutGemini, request, session, 'ai-duplicates-scan', { pairs: proposed });
    assert.equal(result.pairs[0].recommendation, 'delete');
    assert.equal(result.pairs[0].coversMatch, true);
    assert.equal(result.pairs[0].left.hasCover, true);
    assert(!Object.hasOwn(result.pairs[0].left, 'coverUrl'));
    assert.match(result.pairs[0].ticket, /^[\w-]+\.[\w-]+$/);
    assert.equal(modelCalls, 0, 'Exact pairs can be accepted without Gemini');
    await assert.rejects(aiAction(db, withoutGemini, new Request(request.url), session, 'ai-duplicates-scan', { pairs: proposed }),
      { status: 401, id: 'ai_session_expired' });
    const mixed = { pairs: [...proposed, [ref(left), ref(ambiguous)]] };
    await assert.rejects(aiAction(db, withoutGemini, request, session, 'ai-duplicates-scan', mixed),
      { status: 503, id: 'ai_duplicates_not_configured' });
    const mixedResult = await scanDuplicates(db, env, session, mixed);
    assert.deepEqual(mixedResult.pairs.map(pair => pair.right.id), [right.id]);
    sqlite.prepare('UPDATE games SET revision = ? WHERE id = ?').run('c'.repeat(64), right.id);
    await assert.rejects(scanDuplicates(db, env, session, { pairs: proposed }), { status: 409 });
    await assert.rejects(scanDuplicates(db, env, session, { pairs: Array.from({ length: 33 }, () => proposed[0]) }), { status: 422 });
    assert.equal(modelCalls, 1);
    console.log('PASS: bounded duplicate scans verify exact pairs without Gemini and send only ambiguous pairs to the model');
  }
  {
    const { db, sqlite } = d1Fixture();
    const save = sqlite.prepare(`INSERT INTO games (id,title,platform,edition,status,created_at)
      VALUES (?, 'Synthetic exact title', 'PC', 'Cyfrowe', 'Do ogrania', 1)`);
    for (let index = 0; index < 9; index++) save.run('exact-' + index);
    globalThis.fetch = async () => assert.fail('Exact legacy pages must not contact a model');
    const session = { token: 'd'.repeat(64) };
    const first = await scanDuplicates(db, {}, session, {});
    assert.equal(first.pairs.length, 32);
    assert.equal(first.limited, true);
    const second = await scanDuplicates(db, {}, session, { cursor: first.cursor });
    assert.equal(second.pairs.length, 4);
    if (second.cursor) {
      const last = await scanDuplicates(db, {}, session, { cursor: second.cursor });
      assert.deepEqual(last.pairs, []);
      assert.equal(last.cursor, null);
    }
    const ids = [...first.pairs, ...second.pairs].map(pair => [pair.left.id, pair.right.id].sort().join(':'));
    assert.equal(new Set(ids).size, 36);
    sqlite.close();
    console.log('PASS: the legacy scanner finds exact records without Gemini and continues via a signed cursor');
  }
  {
    const { db, sqlite } = d1Fixture();
    const session = { token: 'fixture-review-session' };
    sqlite.prepare('INSERT INTO sessions(token, authenticated_at, activity_at) VALUES (?, ?, ?)')
      .run(session.token, now(), now());
    const preferred = game('Zulu', 'Ryse: Son of Rome');
    let other = game('alpha', 'Ryse Son of Rome');
    const firstCover = 'https://covers.example.test/first.jpg';
    const secondCover = 'https://covers.example.test/second.jpg';
    const insert = sqlite.prepare(`INSERT INTO games(id,title,platform,edition,cover_url,status,created_at,revision)
      VALUES (?, ?, ?, ?, ?, 'Do ogrania', 1, ?)`);
    insert.run(preferred.id, preferred.title, 'PC', 'Fizyczne', firstCover, preferred.revision);
    insert.run(other.id, other.title, 'Xbox One', 'Cyfrowe', secondCover, other.revision);
    let modelCalls = 0;
    globalThis.fetch = async () => {
      modelCalls++;
      return modelResponse({ decisions: [{ index: 0, duplicate: true }] });
    };
    const scanPair = (model = env, games = [other, preferred]) => scanDuplicates(db, model, session, { pairs: [games.map(ref)] });
    const [review] = (await scanPair()).pairs;
    const clock = Date.now;
    try {
      Date.now = () => clock() + 901000;
      await assert.rejects(dismissDuplicate(db, session, {ticket:review.ticket}), {status:409, extra:{expired:true}});
      const renewed = await scanDuplicates(db, env, session, {renew:review.ticket});
      assert(renewed.expiresAt > review.expiresAt);
      assert.equal(modelCalls, 1);
      await assert.rejects(scanDuplicates(db, env, {token:'different'}, {renew:review.ticket}), {status:422});
    } finally { Date.now = clock; }
    const apply = body => applyDuplicate(db, session, {
      mode: 'merge', keepId: preferred.id, confirmed: true, delta: true, ticket: review.ticket, ...body,
    });
    await assert.rejects(apply({ coverId: 'unrelated' }), { status: 422, id: 'ai_duplicates_invalid' });
    await assert.rejects(apply({ coverUrl: firstCover }), { status: 422, id: 'ai_duplicates_invalid' });
    await assert.rejects(apply({ mode: 'delete', coverId: other.id }), { status: 422, id: 'ai_duplicates_invalid' });
    await assert.rejects(dismissDuplicate(db, session, { ticket: 'invalid' }), { status: 422, id: 'ai_duplicates_invalid' });
    assert.deepEqual(await dismissDuplicate(db, session, { ticket: review.ticket }), { dismissed: true });
    assert.deepEqual(await dismissDuplicate(db, session, { ticket: review.ticket }), { dismissed: true });
    assert.equal(sqlite.prepare('SELECT count(*) AS count FROM games').get().count, 2);
    await assert.rejects(scanDuplicates(db, env, session, {renew:review.ticket}), {status:409});
    assert.deepEqual((await scanPair({}, [preferred, other])).pairs, [], 'Dismissed pairs skip the model in either order');
    await assert.rejects(apply({}), { status: 409, id: 'ai_duplicates_stale' });
    assert.equal(modelCalls, 1);
    other = { ...other, revision: 'c'.repeat(64) };
    sqlite.prepare('UPDATE games SET revision = ? WHERE id = ?').run(other.revision, other.id);
    assert.equal(sqlite.prepare('SELECT count(*) AS count FROM dismissed_duplicates').get().count, 0);
    await assert.rejects(dismissDuplicate(db, session, { ticket: review.ticket }), { status: 409, id: 'ai_duplicates_stale' });
    const [newReview] = (await scanPair()).pairs;
    assert.equal(modelCalls, 2, 'An edited record is eligible for a review again');
    const merged = await apply({ ticket: newReview.ticket, coverId: other.id });
    assert.equal(merged.game.id, preferred.id);
    assert.equal(merged.game.title, preferred.title);
    assert.equal(merged.game.edition, 'Fizyczne i cyfrowe');
    assert.equal(merged.game.coverUrl, secondCover);
    assert.notEqual(merged.game.revision, preferred.revision);
    assert.equal(merged.deletedId, other.id);
    const restored = await undoMutation(db, session, merged.undo.token);
    assert.deepEqual(restored.map(row => [row.id, row.cover_url]), [[other.id, secondCover], [preferred.id, firstCover]]);
    const sameDetails = { id: other.id, revision: 'd'.repeat(64) };
    sqlite.prepare("UPDATE games SET title = ?, platform = 'PC', edition = 'Fizyczne', revision = ? WHERE id = ?")
      .run(preferred.title, sameDetails.revision, sameDetails.id);
    const [defaultReview] = (await scanPair({}, [restored[1], sameDetails])).pairs;
    const defaultMerged = await apply({ ticket: defaultReview.ticket });
    assert.equal(defaultMerged.game.coverUrl, firstCover);
    assert.equal(defaultMerged.game.revision, restored[1].revision, 'Keeping all existing values leaves the survivor revision unchanged');
    assert.equal((await undoMutation(db, session, defaultMerged.undo.token)).length, 1, 'Only the removed entry needs restoring');
    sqlite.close();
    console.log('PASS: signed dismissals skip the model until revision changes, and merge can take either cover and undo both records');
  }
} finally {
  globalThis.fetch = fetchOriginal;
}
