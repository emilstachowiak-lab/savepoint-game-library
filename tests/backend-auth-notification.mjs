import assert from 'node:assert/strict';
import { configuredPasswordHash, getSession, logout, sessionMetadata } from '../backend/auth.mjs';
import { now, sha256 } from '../backend/http.mjs';
import { notifyLogin } from '../backend/login-notification.mjs';
import { SmtpError } from '../backend/smtp.mjs';
import { onRequest } from '../backend/worker.mjs';
import { d1Fixture } from './sqlite-d1.mjs';

const { db, sqlite } = d1Fixture();
// Use the same IP for both cookies to prove that exhausting the passive
// check quota of one session leaves the other session usable.
const insert = sqlite.prepare('INSERT INTO sessions(token, authenticated_at, activity_at) VALUES (?, ?, ?)');
const existingCookies = ['a'.repeat(64), 'b'.repeat(64)];
for (const cookie of existingCookies) insert.run(await sha256(cookie), now(), now());
const requestFor = cookie => new Request('https://savepoint.example/api/games.php?session=1', {
  headers: { Cookie: 'savepoint_cf_session_v1=' + cookie, 'CF-Connecting-IP': '192.0.2.10' },
});
for (let count = 0; count < 35; count++) {
  assert.equal(await getSession(db, requestFor('c'.repeat(64)), { passive: true }), null);
}
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM rate_limits').get().n, 0);
for (let count = 0; count < 31; count++) {
  assert.ok(await getSession(db, requestFor(existingCookies[0]), { passive: true }));
}
await assert.rejects(getSession(db, requestFor(existingCookies[0]), { passive: true }), { status: 429 });
assert.ok(await getSession(db, requestFor(existingCookies[1]), { passive: true }));

const salt = '1'.repeat(48);
const legacy = { APP_USERNAME: 'example-user', APP_PASSWORD_SALT: salt, APP_PASSWORD_HASH: 'a'.repeat(64) };
const existing = await getSession(db, requestFor(existingCookies[1]), { env: legacy });
assert.ok(existing, 'A pre-migration session can be adopted by the current account');
const { logoutId: oldLogoutId } = await sessionMetadata(existing);
const password = 'isolated test password';
const current = { ...legacy, DB: db, APP_PASSWORD_HASH: await configuredPasswordHash(password, salt),
  TURNSTILE_SITE_KEY: 'synthetic-site', TURNSTILE_SECRET_KEY: 'synthetic-secret' };
assert.equal(await getSession(db, requestFor(existingCookies[1]), { env: current }), null);
assert.equal(await getSession(db, requestFor(existingCookies[1]), { env: legacy }), null, 'Older code configuration stays retired');

const captchaFetch = globalThis.fetch;
const site = 'https://savepoint.example';
const callWorkerLogin = username => onRequest({
  request: new Request(site + '/api/games.php', { method: 'POST', headers: {
    Origin: site, 'Content-Type': 'application/json', 'X-Savepoint-Collection': 'paged',
  }, body: JSON.stringify({ action: 'login', username, password, captcha: { token: 'fixture' } }) }),
  env: current,
  waitUntil: promise => { void promise; },
});
try {
  globalThis.fetch = async () => Response.json({ success: true, hostname: 'savepoint.example', action: 'login' });
  assert.equal((await callWorkerLogin('different-user')).status, 401);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM rate_limits WHERE bucket LIKE 'account:%'").get().n, 0);
  const result = await callWorkerLogin(current.APP_USERNAME);
  assert.equal(result.status, 200);
  const { session } = await result.json();
  assert.ok(session.serverNow >= session.requestReceivedAt);
  const newCookie = /^[^=]+=([a-f0-9]+);/.exec(result.headers.get('Set-Cookie'))[1];
  const newRequest = requestFor(newCookie);
  assert.ok(await getSession(db, newRequest, { env: current }));
  assert.deepEqual(await logout(db, newRequest, { logoutId: oldLogoutId }), { revoked: false });
  assert.deepEqual(await logout(db, newRequest, { logoutId: session.logoutId }), { revoked: true });
  assert.equal(await getSession(db, newRequest, { env: current }), null);
} finally {
  globalThis.fetch = captchaFetch;
}
sqlite.close();

const mail = { MAIL_FROM: 'from@example.org', MAIL_TO: 'to@example.org' };
const mailOptions = { delay: async () => {} };
const smtp = { ...mail, SMTP_HOST: 'mail.example.org', SMTP_PASSWORD: 'synthetic-password' };
// A transient SMTP failure should retry the same message with its original ID.
const deliveryIds = [];
assert.equal(await notifyLogin(smtp, 'example-user', '192.0.2.10', now(), {
  ...mailOptions,
  smtp: async (_message, _host, _password, id) => {
    deliveryIds.push(id);
    if (deliveryIds.length === 1) throw new SmtpError('message acceptance', 451);
  },
}), 'accepted');
assert.equal(deliveryIds.length, 2);
assert.equal(deliveryIds[0], deliveryIds[1]);

// An HTTP success can still report a permanent bounce for the recipient.
const rest = { ...mail, CF_EMAIL_ACCOUNT_ID: '0'.repeat(32), CF_EMAIL_TOKEN: 'synthetic-token' };
const report = result => Response.json({ success: true, result });
let attempts = 0;
assert.equal(await notifyLogin(rest, 'example-user', '192.0.2.10', now(), {
  ...mailOptions,
  fetchResponse: async (_url, { body }) => {
    assert.deepEqual(JSON.parse(body).to, ['to@example.org']);
    return ++attempts === 1 ? new Response('', { status: 503 }) : report({ queued: ['to@example.org'] });
  },
}), 'accepted');
assert.equal(attempts, 2);
attempts = 0;
assert.equal(await notifyLogin(rest, 'example-user', '192.0.2.10', now(), {
  ...mailOptions,
  fetchResponse: async () => {
    attempts++;
    return report({ permanent_bounces: ['to@example.org'] });
  },
}), 'rejected');
assert.equal(attempts, 1);
console.log('PASS: legitimate sessions have independent limits and login notifications handle transient failures and delivery results.');
