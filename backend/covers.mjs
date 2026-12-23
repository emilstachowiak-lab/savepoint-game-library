import { coverKey } from './cover-key.mjs';
import { ApiError, encoder, fail, isGameId, isRevision, now, randomId, readBounded, rows, securityHeaders, sql } from './http.mjs';
import { findGame, publicGame } from './collection.mjs';
import { COVER_VALIDATION_VERSION, IMPORTED_COVER_DISPOSITION, MAX_COVER_BYTES, validatedCoverInfo } from './images.mjs';

const maxStore = 536870912;
const usageRefreshSeconds = 300;
const kinds = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif'];
const knownHosts = [
  'images.igdb.com', 'cdn.steamgriddb.com', 'cdn2.steamgriddb.com', 'upload.wikimedia.org',
  'thecoverproject.net', 'www.thecoverproject.net',
];
const temporaryRetrySeconds = 30;
const permanentRetrySeconds = 21600;
const workerClientIp = '2a06:98c0:3600::103';
const coverUserAgent = 'SavepointCoverBot/1.0 (+https://github.com/emilstachowiak-lab/savepoint-game-library)';
export { coverKey };
const verified = item => item && item.size > 0 && item.size <= MAX_COVER_BYTES
  && (item.customMetadata?.savepointValidation === COVER_VALIDATION_VERSION
    || item.httpMetadata?.contentDisposition === IMPORTED_COVER_DISPOSITION)
  && kinds.includes(item.httpMetadata?.contentType);

class RetryCover extends Error {
  constructor(seconds = temporaryRetrySeconds) {
    super('Temporary cover download failure');
    this.seconds = seconds;
  }
}

function retrySeconds(response) {
  const hint = response.headers.get('Retry-After')?.trim();
  if (!hint) return temporaryRetrySeconds;
  const seconds = /^\d+$/.test(hint) ? Number(hint) : (Date.parse(hint) - Date.now()) / 1000;
  return Number.isNaN(seconds) ? temporaryRetrySeconds : Math.min(86400, Math.max(5, Math.ceil(seconds)));
}

const temporaryResponse = status => status === 408 || status === 425 || status === 429 || status >= 500;

function target(value, local, allowed) {
  if (typeof value !== 'string' || value.length > 65535 || !/^https?:\/\/[^/]/i.test(value)
    || /[\s\x00-\x1f\x7f\\]/u.test(value) || encoder.encode(value).length > 65535) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  const host = url.hostname;
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password
    || value.split(/[/?#]/)[2]?.includes('@')
    || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(host)
    || /\.(?:localhost|local|internal|onion|test|invalid|example)$/.test(host)
    || host === local || !allowed.has(host)) return null;
  url.hash = '';
  return url;
}

function coverOrigin(value, local, configuredHosts = '') {
  // Workers cannot pin HTTPS fetches to an arbitrary, pre-resolved IP.
  // Restrict both the initial request and every redirect to trusted hosts.
  const allowed = new Set([...knownHosts, ...configuredHosts.toLowerCase().split(/[\s,]+/)]);
  const url = target(value, local, allowed);
  return url && { url, local, allowed };
}

async function download({ url, local, allowed }) {
  url.protocol = 'https:';
  const signal = AbortSignal.timeout(8000);
  for (let hop = 0; hop <= 3; hop++) {
    const response = await fetch(url, {
      redirect: 'manual', signal,
      credentials: 'omit',
      headers: {
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif',
        // Intentional client identification for sources such as Wikimedia.
        'User-Agent': coverUserAgent,
        // Cloudflare can populate the client-address headers on subrequests.
        // Use the documented Worker address instead of the visitor's address.
        'CF-Connecting-IP': workerClientIp,
        'X-Real-IP': workerClientIp,
      },
    });
    if ([301,302,303,307,308].includes(response.status)) {
      const location = response.headers.get('Location');
      await response.body?.cancel();
      if (!location || location.startsWith('#')) return null;
      let redirected;
      try { redirected = new URL(location, url); } catch { return null; }
      url = target(redirected.href, local, allowed);
      if (!url || url.protocol !== 'https:') return null;
      continue;
    }
    if (!response.ok || Number(response.headers.get('Content-Length')) > MAX_COVER_BYTES) {
      await response.body?.cancel();
      if (temporaryResponse(response.status)) throw new RetryCover(retrySeconds(response));
      return null;
    }
    const bytes = await readBounded(response.body, MAX_COVER_BYTES);
    const info = validatedCoverInfo(bytes);
    return info && { bytes, type: info.type };
  }
  return null;
}

async function savedUrl(db, id, revision) {
  if (!isGameId(id)) fail(404, 'cover_not_found');
  const row = await findGame(db, id);
  if (!row?.cover_url || revision !== undefined && (!isRevision(revision) || row.revision !== revision)) {
    fail(404, 'cover_not_found');
  }
  return row.cover_url;
}

async function legacyCover(item) {
  if (!item?.body || item.size < 1 || item.size > MAX_COVER_BYTES) {
    await item?.body?.cancel();
    return null;
  }
  let bytes;
  try { bytes = await readBounded(item.body, MAX_COVER_BYTES); }
  catch (error) {
    if (error instanceof ApiError && error.status === 413) return null;
    throw error;
  }
  if (bytes.length !== item.size) return null;
  const info = validatedCoverInfo(bytes);
  return info && { bytes, type: info.type };
}

function saveVerifiedCover(bucket, key, image, previous) {
  return bucket.put(key, image.bytes, {
    httpMetadata: { contentType: image.type },
    customMetadata: { ...previous?.customMetadata, savepointValidation: COVER_VALIDATION_VERSION },
    onlyIf: previous?.etag ? { etagMatches: previous.etag } : new Headers({ 'If-None-Match': '*' }),
  });
}

function coverResponse(body, size, type) {
  return new Response(body, { headers: {
    ...securityHeaders, 'Content-Type': type, 'Content-Length': String(size),
    'Content-Disposition': 'inline; filename="cover"', 'Cross-Origin-Resource-Policy': 'same-origin',
  } });
}

async function liveCover(db, session, origin, mode, limit) {
  const time = now();
  const window = time - time % 60;
  const admitted = await sql(db, `INSERT INTO rate_limits(bucket, started_at, attempts, blocked_until)
    VALUES (?, ?2, 1, 0) ON CONFLICT(bucket) DO UPDATE SET started_at = ?2,
      attempts = CASE WHEN started_at < ?2 THEN 1 ELSE attempts + 1 END
    WHERE started_at < ?2 OR (started_at = ?2 AND attempts < ?) RETURNING attempts`,
  `cover-${mode}:${session.token}`, window, limit).first();
  if (!admitted) fail(429, 'cover_source_rate_limited', {}, window + 60 - time);
  try {
    return await download(origin);
  } catch (error) {
    if (error instanceof ApiError && error.status === 413) return null;
    fail(503, 'cover_source_unavailable', {}, error instanceof RetryCover ? error.seconds : temporaryRetrySeconds);
  }
}

export async function previewCover(db, session, value, { local, configuredHosts } = {}) {
  const origin = coverOrigin(value, local, configuredHosts);
  if (!origin) fail(422, 'cover_source_not_allowed');
  const image = await liveCover(db, session, origin, 'preview', 24);
  if (!image) fail(502, 'cover_source_unavailable');
  return coverResponse(image.bytes, image.bytes.length, image.type);
}

export async function serveCover(db, bucket, id, { revision, waitUntil, local, configuredHosts, session, backupOnly = false } = {}) {
  const value = await savedUrl(db, id, revision);
  const key = await coverKey(value);
  const item = await bucket.get(key);
  if (verified(item)) {
    return coverResponse(item.body, item.size, item.httpMetadata.contentType);
  }
  const legacy = await legacyCover(item);
  if (legacy) {
    if (waitUntil && item.etag) {
      // Keep valid pre-existing copies, including those whose originals have disappeared.
      waitUntil(saveVerifiedCover(bucket, key, legacy, item).catch(() => {}));
    }
    return coverResponse(legacy.bytes, legacy.bytes.length, legacy.type);
  }
  // Backups contain only private copies. Never contact an external source just
  // to export a collection, and distinguish a missing copy from a failed read.
  if (backupOnly) return new Response(null, { status: 204, headers: securityHeaders });
  const origin = session && coverOrigin(value, local, configuredHosts);
  if (!origin) fail(404, 'cover_backup_unavailable');
  const live = await liveCover(db, session, origin, 'saved', 120);
  if (!live) fail(404, 'cover_backup_unavailable');
  return coverResponse(live.bytes, live.bytes.length, live.type);
}

export async function coverStatuses(db, bucket, ids) {
  if (!Array.isArray(ids) || ids.length > 32 || !ids.every(isGameId)) fail(400, 'invalid_cover_list');
  if (!ids.length) return { backups: [] };
  const games = await rows(sql(db, `SELECT * FROM games WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids));
  const covers = games.map(publicGame);
  const urls = [...new Set(covers.map(game => game.coverUrl).filter(Boolean))];
  const ready = new Set();
  // Leave two of the Worker's six connection slots available for other work.
  for (let offset = 0; offset < urls.length; offset += 4) {
    await Promise.all(urls.slice(offset, offset + 4).map(async url => {
      if (verified(await bucket.head(await coverKey(url)))) ready.add(url);
    }));
  }
  return { backups: covers.map(({ id, coverUrl }) => ({ id, coverUrl, ready: ready.has(coverUrl) })) };
}

async function reserveSpace(db, bucket, increase, lease) {
  const time = now();
  const saved = await db.prepare('SELECT bytes, checked_at FROM cover_usage WHERE id = 1').first();
  const leaseActive = "EXISTS(SELECT 1 FROM cover_claims WHERE key = 'active' AND token = ? AND expires > ?)";
  if (!saved || saved.checked_at <= time - usageRefreshSeconds) {
    let bytes = 0;
    let page;
    do {
      page = await bucket.list({ prefix: 'covers/', limit: 1000, ...(page?.cursor ? { cursor: page.cursor } : {}) });
      for (const item of page.objects) bytes += item.size;
      if (bytes >= maxStore) break;
    } while (page.truncated);
    await sql(db, `INSERT INTO cover_usage(id, bytes, checked_at) SELECT 1, ?, ? WHERE ${leaseActive}
      ON CONFLICT(id) DO UPDATE SET bytes = excluded.bytes, checked_at = excluded.checked_at`,
    bytes, time, lease, now()).run();
  }
  // Missing acknowledgements are reconciled on the next scan. Reserving
  // before R2 writes keeps that uncertainty on the conservative side.
  const reserved = await sql(db, `UPDATE cover_usage SET bytes = bytes + ? WHERE id = 1 AND bytes + ? <= ?
    AND ${leaseActive} RETURNING bytes`, increase, increase, maxStore, lease, now()).first();
  if (reserved) return 'reserved';
  const active = await sql(db, `SELECT 1 AS ok FROM cover_claims WHERE key = 'active' AND token = ? AND expires > ?`,
    lease, now()).first();
  return active ? 'quota' : 'busy';
}

export async function backupCover(db, bucket, id, local, configuredHosts = '', restore = null) {
  const url = await savedUrl(db, id, restore ? restore.revision ?? null : undefined);
  // A file can be edited outside the app. Validate image bytes on the server
  // and use the URL belonging to the current saved revision as the only key.
  let image;
  if (restore) {
    const info = validatedCoverInfo(restore.bytes);
    if (!info) fail(422, 'invalid_cover_file');
    image = { bytes: restore.bytes, type: info.type };
  }
  const key = await coverKey(url);
  if (verified(await bucket.head(key))) return { backup: { status: 'cached' } };
  const token = randomId();
  const time = now();
  // The global 'active' claim serializes backups while they reserve space.
  // Per-cover claims cache failures so repeated requests respect the retry delay.
  const result = await db.batch([
    sql(db, 'DELETE FROM cover_claims WHERE expires <= ?', time),
    sql(db, "SELECT token, expires FROM cover_claims WHERE key = ? AND token IN ('temporary', 'unavailable')", key),
    sql(db, `INSERT INTO cover_claims(key, token, expires)
      SELECT 'active', ?, ? WHERE EXISTS (SELECT 1 FROM games WHERE cover_url = ? AND cover_url <> '')
      ON CONFLICT(key) DO NOTHING`, token, time + 60, url),
  ]);
  const locked = Boolean(result[2].meta.changes);
  try {
    const claim = !restore && result[1].results[0];
    if (claim?.token === 'temporary') return { backup: { status: 'retry', retryAfter: Math.max(1, claim.expires - time) } };
    if (claim) return { backup: { status: 'unavailable' } };
    if (!locked) return { backup: { status: 'busy' } };
    const previous = await bucket.get(key);
    if (verified(previous)) {
      await previous.body.cancel();
      return { backup: { status: 'cached' } };
    }
    const existing = await legacyCover(previous);
    if (existing) {
      const saved = await saveVerifiedCover(bucket, key, existing, previous);
      return { backup: { status: saved ? 'cached' : 'busy' } };
    }
    let retryAfter = 0;
    if (!restore) {
      const origin = coverOrigin(url, local, configuredHosts);
      if (!origin) return { backup: { status: 'unavailable' } };
      try { image = await download(origin); }
      catch (error) {
        if (error instanceof RetryCover) retryAfter = error.seconds;
        else if (!(error instanceof ApiError && error.status === 413)) retryAfter = temporaryRetrySeconds;
      }
    }
    if (!image) {
      await sql(db, `INSERT INTO cover_claims(key, token, expires) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET token = excluded.token, expires = excluded.expires`,
      key, retryAfter ? 'temporary' : 'unavailable', now() + (retryAfter || permanentRetrySeconds)).run();
      return { backup: retryAfter ? { status: 'retry', retryAfter } : { status: 'unavailable' } };
    }
    const increase = image.bytes.length - (previous?.size ?? 0);
    if (increase > 0) {
      const reservation = await reserveSpace(db, bucket, increase, token);
      if (reservation !== 'reserved') return { backup: { status: reservation } };
    }
    if (!await saveVerifiedCover(bucket, key, image, previous)) return { backup: { status: 'busy' } };
    if (restore) await sql(db, 'DELETE FROM cover_claims WHERE key = ?', key).run();
    return { backup: { status: 'saved' } };
  } finally {
    if (locked) await sql(db, "DELETE FROM cover_claims WHERE key = 'active' AND token = ?", token).run();
  }
}
