import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configuredPasswordHash } from '../backend/auth.mjs';
import {
  buildLoginEmail,
  describeDevice,
  describeLocation,
  LOGIN_EMAIL_THEMES,
  normalizeEmailLanguage,
  normalizeEmailTheme,
  sanitizeAppUrl,
} from '../backend/login-email-templates.mjs';
import { notifyLogin } from '../backend/login-notification.mjs';
import { sendSmtp } from '../backend/smtp.mjs';
import { onRequest } from '../backend/worker.mjs';
import { d1Fixture } from './sqlite-d1.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

// 1. All 27 theme keys must stay 1:1 synchronized with public/index.html.
const selectMatch = /<select data-ui-theme[^>]*>([\s\S]*?)<\/select>/.exec(indexHtml);
assert.ok(selectMatch, 'Expected <select data-ui-theme> in public/index.html');
const htmlThemes = Array.from(selectMatch[1].matchAll(/<option value="([^"]+)">/g), match => match[1]);
assert.equal(htmlThemes.length, 27);
assert.deepEqual([...LOGIN_EMAIL_THEMES], htmlThemes);

// 2. Normalization and allowlist fallback.
for (const key of LOGIN_EMAIL_THEMES) {
  assert.equal(normalizeEmailTheme(key), key);
}
for (const bad of ['', null, undefined, 42, '__proto__', 'constructor', '<script>', 'saturn2']) {
  assert.equal(normalizeEmailTheme(bad), 'aero');
}
assert.equal(normalizeEmailLanguage('en'), 'en');
assert.equal(normalizeEmailLanguage('pl'), 'pl');
assert.equal(normalizeEmailLanguage('de'), 'pl');
assert.equal(normalizeEmailLanguage(undefined), 'pl');

// 3. Every single one of the 27 themes renders distinct, self-contained, email-client-safe HTML in PL and EN.
const sampleTime = 1798403100;
const renderedPl = new Set();
const renderedEn = new Set();

// Verify every HTML start tag contains strictly well-formed double-quoted attributes
// (prevents unescaped `"` in font-family from truncating style="..." in Gmail/Outlook).
function assertWellFormedStartTags(html, themeKey) {
  const tags = html.match(/<[a-z][a-z0-9]*(?:\s+[^<>]*)?>/gi) || [];
  assert.ok(tags.length > 20, `${themeKey}: expected structured email HTML tags`);
  for (const tag of tags) {
    const inner = tag.replace(/^<[a-z0-9]+/i, '').replace(/\/?>$/, '').trim();
    if (!inner) continue;
    const remainder = inner.replace(/(?:^|\s+)[a-z][a-z0-9:-]*="[^"]*"/gi, '').trim();
    assert.equal(remainder, '', `${themeKey}: malformed HTML attributes in tag: ${tag}`);
  }
}

for (const key of LOGIN_EMAIL_THEMES) {
  const pl = buildLoginEmail({
    username: 'emil',
    ip: '198.51.100.42',
    time: sampleTime,
    theme: key,
    language: 'pl',
    location: 'Warszawa, PL',
    device: 'Chrome · Linux',
    appUrl: 'https://savepoint.example',
  });
  assert.equal(pl.themeKey, key);
  assert.equal(pl.subject, 'Savepoint — udane logowanie');
  assert.ok(pl.html.startsWith('<!doctype html><html lang="pl">'));
  assertWellFormedStartTags(pl.html, key);
  assert.ok(!/<script\b/i.test(pl.html), `${key} must not contain <script>`);
  assert.ok(!/<img\b/i.test(pl.html), `${key} must not contain external <img>`);
  assert.ok(!/javascript:/i.test(pl.html), `${key} must not contain javascript: URLs`);
  assert.ok(!/box-shadow\s*:/i.test(pl.html), `${key} must not rely on box-shadow stripped by Gmail`);
  assert.ok(pl.html.includes('198.51.100.42'));
  assert.ok(pl.html.includes('Warszawa, PL'));
  assert.ok(pl.html.includes('Chrome · Linux'));
  assert.ok(pl.html.includes('https://savepoint.example'));
  assert.ok(pl.text.includes(`Aktywny motyw: ${pl.themeName}`));
  assert.ok(pl.text.includes('https://savepoint.example'));
  renderedPl.add(pl.html);

  const en = buildLoginEmail({
    username: 'emil',
    ip: '198.51.100.42',
    time: sampleTime,
    theme: key,
    language: 'en',
    location: 'Warsaw, PL',
    device: 'Firefox · Windows',
    appUrl: 'https://savepoint.example',
  });
  assert.equal(en.themeKey, key);
  assert.equal(en.subject, 'Savepoint — successful sign-in');
  assert.ok(en.html.startsWith('<!doctype html><html lang="en">'));
  assertWellFormedStartTags(en.html, `${key}:en`);
  assert.ok(en.text.includes(`Active theme: ${en.themeName}`));
  renderedEn.add(en.html);
}
assert.equal(renderedPl.size, 27, 'All 27 PL email templates must have distinct HTML');
assert.equal(renderedEn.size, 27, 'All 27 EN email templates must have distinct HTML');

// Verify iconic chrome details for distinct themes.
assert.ok(buildLoginEmail({ username: 'u', ip: '1.1.1.1', time: sampleTime, theme: 'win311' }).html.includes('&#9660;'));
assert.ok(buildLoginEmail({ username: 'u', ip: '1.1.1.1', time: sampleTime, theme: 'bee' }).html.includes('#f5c83c'));
assert.ok(buildLoginEmail({ username: 'u', ip: '1.1.1.1', time: sampleTime, theme: 'p1' }).html.includes('SAVEPOINT // MEMORY CARD'));
assert.ok(buildLoginEmail({ username: 'u', ip: '1.1.1.1', time: sampleTime, theme: 'saturn' }).html.includes('BIOS AUTH'));
assert.ok(buildLoginEmail({ username: 'u', ip: '1.1.1.1', time: sampleTime, theme: 'saturnjp' }).html.includes('BIOS AUTH'));
assert.ok(buildLoginEmail({ username: 'u', ip: '1.1.1.1', time: sampleTime, theme: 'dos' }).html.includes('C:\\SAVEPOINT\\AUTH_LOG.EXE'));
assert.ok(buildLoginEmail({ username: 'u', ip: '1.1.1.1', time: sampleTime, theme: 'grid' }).html.includes('// SAVEPOINT GRID ACCESS'));
assert.ok(buildLoginEmail({ username: 'u', ip: '1.1.1.1', time: sampleTime, theme: 'x360' }).html.includes('#7caa3b'));

// 4. Escaping and URL / header injection hardening.
const hostile = buildLoginEmail({
  username: '<script>alert("xss")</script>\'&',
  ip: '198.51.100.1\r\nBcc: attacker@example.com',
  time: sampleTime,
  theme: 'saturn',
  language: 'pl',
  location: '<img src=x onerror=alert(1)>',
  device: '<b>Bad</b>',
  appUrl: 'javascript:alert(1)',
});
assert.ok(!hostile.html.includes('<script>'));
assert.ok(!hostile.html.includes('<img '));
assert.ok(!hostile.html.includes('<b>Bad</b>'));
assert.ok(!hostile.html.includes('javascript:'));
assert.ok(!hostile.html.includes('<a href='));
assert.ok(hostile.html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;&#39;&amp;'));
assert.ok(!hostile.text.includes('\nBcc:'));
assert.equal(sanitizeAppUrl('http://insecure.example'), '');
assert.equal(sanitizeAppUrl('https://user:pass@savepoint.example'), '');
assert.equal(sanitizeAppUrl('https://savepoint.example/'), 'https://savepoint.example');

// 5. Request metadata helpers and omitted optional rows.
assert.equal(describeLocation({ city: 'Gdańsk', country: 'pl' }), 'Gdańsk, PL');
assert.equal(describeLocation({ country: 'pl' }), 'PL');
assert.equal(describeLocation(null), '');
assert.equal(describeDevice('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'), 'Chrome · Linux');
assert.equal(describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'), 'Edge · Windows');
assert.equal(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'), 'Safari · iOS');
assert.equal(describeDevice(''), '');

const minimal = buildLoginEmail({ username: 'emil', ip: '192.0.2.5', time: sampleTime, theme: 'aero' });
assert.ok(!minimal.text.includes('Przybliżona lokalizacja'));
assert.ok(!minimal.text.includes('Przeglądarka / System'));
assert.ok(!minimal.html.includes('<a href='));

// 6. SMTP multipart/alternative framing + large HTML base64 encoding (no stack overflow).
function createMockSmtpConnect() {
  const sentChunks = [];
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const replies = [
    '220 mail.example.org ESMTP\r\n',
    '250-mail.example.org\r\n250 AUTH PLAIN LOGIN\r\n',
    '235 Authentication successful\r\n',
    '250 Sender OK\r\n',
    '250 Recipient OK\r\n',
    '354 Start mail input\r\n',
    '250 Queued\r\n',
  ];
  let replyIndex = 0;
  let pendingRead = null;
  let inboundBuffer = '';

  const readable = new ReadableStream({
    pull(controller) {
      if (replyIndex === 0) {
        controller.enqueue(encoder.encode(replies[replyIndex++]));
        return;
      }
      return new Promise(resolve => {
        pendingRead = () => {
          if (replyIndex < replies.length) {
            controller.enqueue(encoder.encode(replies[replyIndex++]));
          } else {
            controller.close();
          }
          resolve();
        };
      });
    },
  });

  const writable = new WritableStream({
    write(chunk) {
      const str = decoder.decode(chunk);
      sentChunks.push(str);
      inboundBuffer += str;
      if (pendingRead) {
        const trigger = pendingRead;
        pendingRead = null;
        trigger();
      }
    },
  });

  const connect = () => ({
    opened: Promise.resolve(),
    closed: Promise.resolve(),
    readable,
    writable,
    close: async () => {},
  });
  return { connect, getTranscript: () => sentChunks.join('') };
}

{
  const rendered = buildLoginEmail({
    username: 'Żółć',
    ip: '198.51.100.77',
    time: sampleTime,
    theme: 'saturn',
    language: 'pl',
    location: 'Łódź, PL',
    device: 'Firefox · Linux',
    appUrl: 'https://savepoint.example',
  });
  // Append > 70 KB comment padding to prove chunked base64 handles large HTML without RangeError.
  const largeHtml = rendered.html + `<!-- ${'x'.repeat(75000)} -->`;
  const mock = createMockSmtpConnect();
  await sendSmtp(mock.connect, {
    host: 'mail.example.org',
    from: 'from@example.org',
    to: 'to@example.org',
    password: 'synthetic-password',
    subject: rendered.subject,
    text: rendered.text,
    html: largeHtml,
    messageId: 'test-msg-id-123',
    date: new Date(sampleTime * 1000),
  });
  const transcript = mock.getTranscript();
  const boundaryMatch = /Content-Type: multipart\/alternative; boundary="([^"]+)"/.exec(transcript);
  assert.ok(boundaryMatch, 'SMTP message with html must use multipart/alternative');
  const boundary = boundaryMatch[1];
  const parts = transcript.split(`--${boundary}`);
  assert.ok(parts.length >= 4, 'Expected plain and HTML MIME parts plus closing delimiter');
  const plainPart = parts[1];
  const htmlPart = parts[2];
  assert.ok(plainPart.includes('Content-Type: text/plain; charset=UTF-8'));
  assert.ok(htmlPart.includes('Content-Type: text/html; charset=UTF-8'));
  const decodePart = part => {
    const body = part.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\s+/g, '');
    return Buffer.from(body, 'base64').toString('utf8');
  };
  assert.equal(decodePart(plainPart), rendered.text);
  assert.equal(decodePart(htmlPart), largeHtml);
}

// Legacy plain-text-only sendSmtp call remains single-part text/plain.
{
  const mock = createMockSmtpConnect();
  await sendSmtp(mock.connect, {
    host: 'mail.example.org',
    from: 'from@example.org',
    to: 'to@example.org',
    password: 'synthetic-password',
    subject: 'Plain test',
    text: 'Hello plain world',
    messageId: 'plain-id',
    date: new Date(sampleTime * 1000),
  });
  const transcript = mock.getTranscript();
  assert.ok(transcript.includes('Content-Type: text/plain; charset=UTF-8'));
  assert.ok(!transcript.includes('multipart/alternative'));
}

// 7. notifyLogin passes both text and html for REST API and SMTP.
{
  const restEnv = {
    MAIL_FROM: 'from@example.org',
    MAIL_TO: 'to@example.org',
    CF_EMAIL_ACCOUNT_ID: '0'.repeat(32),
    CF_EMAIL_TOKEN: 'synthetic-token',
  };
  let captured = null;
  const status = await notifyLogin(restEnv, 'emil', '198.51.100.9', sampleTime, {
    theme: 'grid',
    language: 'pl',
    location: 'Kraków, PL',
    device: 'Chrome · Windows',
    appUrl: 'https://savepoint.example',
    delay: async () => {},
    fetchResponse: async (_url, { body }) => {
      captured = JSON.parse(body);
      return Response.json({ success: true, result: { queued: ['to@example.org'] } });
    },
  });
  assert.equal(status, 'accepted');
  assert.equal(captured.subject, 'Savepoint — udane logowanie');
  assert.deepEqual(captured.to, ['to@example.org']);
  assert.ok(captured.text.includes('Aktywny motyw: Grid'));
  assert.ok(captured.html.includes('// SAVEPOINT GRID ACCESS'));
}

// 8. End-to-end worker login passes user's active theme & language to notification email.
{
  const { db, sqlite } = d1Fixture();
  const salt = '2'.repeat(48);
  const password = 'isolated-email-theme-password';
  const env = {
    DB: db,
    APP_USERNAME: 'theme-tester',
    APP_PASSWORD_SALT: salt,
    APP_PASSWORD_HASH: await configuredPasswordHash(password, salt),
    TURNSTILE_SITE_KEY: 'synthetic-site',
    TURNSTILE_SECRET_KEY: 'synthetic-secret',
    MAIL_FROM: 'noreply@savepoint.example',
    MAIL_TO: 'owner@savepoint.example',
    CF_EMAIL_ACCOUNT_ID: 'a'.repeat(32),
    CF_EMAIL_TOKEN: 'synthetic-email-token',
  };
  const site = 'https://savepoint.example';
  const sentEmails = [];
  const origFetch = globalThis.fetch;

  async function loginWithTheme(theme, acceptLanguage) {
    const backgroundTasks = [];
    const req = new Request(`${site}/api/games.php`, {
      method: 'POST',
      headers: {
        Origin: site,
        'Content-Type': 'application/json',
        'Accept-Language': acceptLanguage,
        'X-Savepoint-Collection': 'paged',
        'CF-Connecting-IP': '198.51.100.88',
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
      },
      body: JSON.stringify({
        action: 'login',
        username: env.APP_USERNAME,
        password,
        theme,
        captcha: { token: 'fixture' },
      }),
    });
    const res = await onRequest({
      request: req,
      env,
      waitUntil: promise => { backgroundTasks.push(promise); },
    });
    assert.equal(res.status, 200);
    await Promise.all(backgroundTasks);
  }

  try {
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/email/sending/send')) {
        sentEmails.push(JSON.parse(init.body));
        return Response.json({ success: true, result: { queued: [env.MAIL_TO] } });
      }
      return Response.json({ success: true, hostname: 'savepoint.example', action: 'login' });
    };

    await loginWithTheme('win311', 'en');
    await loginWithTheme('saturn', 'pl');
    await loginWithTheme('nonexistent-theme', 'pl');

    assert.equal(sentEmails.length, 3);

    // Email 1: Windows 3.11 in English
    assert.equal(sentEmails[0].subject, 'Savepoint — successful sign-in');
    assert.ok(sentEmails[0].text.includes('Active theme: 3.11'));
    assert.ok(sentEmails[0].text.includes('Browser / OS: Firefox · Linux'));
    assert.ok(sentEmails[0].html.includes('Savepoint — 3.11'));
    assert.ok(sentEmails[0].html.includes('&#9660;'));
    assert.ok(sentEmails[0].html.includes('https://savepoint.example'));

    // Email 2: Sega Saturn in Polish
    assert.equal(sentEmails[1].subject, 'Savepoint — udane logowanie');
    assert.ok(sentEmails[1].text.includes('Aktywny motyw: Saturn'));
    assert.ok(sentEmails[1].html.includes('BIOS AUTH'));
    assert.ok(sentEmails[1].html.includes('#050814'));

    // Email 3: Unknown theme falls back cleanly to Aero
    assert.ok(sentEmails[2].text.includes('Aktywny motyw: Aero'));
    assert.ok(sentEmails[2].html.includes('Savepoint — Aero'));
  } finally {
    globalThis.fetch = origFetch;
    sqlite.close();
  }
}

console.log('PASS: all 27 login email theme templates, SMTP multipart framing, escaping and worker integration verified.');
