import { ApiError, fail, failedCheck, json, now, object, parseJson, readBounded, securityHeaders } from './http.mjs';
import { challenge, getSession, login, logout, sessionMetadata, validateTransport } from './auth.mjs';
import { collectionAction, listGamePage, listGames } from './collection.mjs';
import { backupCover, coverStatuses, previewCover, serveCover } from './covers.mjs';
import { MAX_COVER_BYTES } from './images.mjs';
import { aiAction, aiActions } from './ai.mjs';
import { aiLargeChunkFormat } from './uploads.mjs';

const requestLimit = 65536;
const uploadGroupLimit = 196608;
// Bulk changes bind the game references as a JSON string in D1, which limits strings to 2 MB.
const bulkRequestLimit = 2000000;
const largeRequestsByFormat = new Map([
  // A valid 65,535-byte cover URL plus game fields can exceed the default JSON limit.
  ['game', { action: 'save', limit: uploadGroupLimit }],
  ['preview-cover', { action: 'preview-cover', limit: uploadGroupLimit }],
  ['rows', { action: 'collection-upload-group', limit: uploadGroupLimit }],
  [aiLargeChunkFormat, { action: 'ai-upload-chunk', limit: uploadGroupLimit }],
  ['bulk-edit', { action: 'collection-bulk-edit', limit: bulkRequestLimit }],
  ['bulk-delete', { action: 'collection-bulk-delete', limit: bulkRequestLimit }],
]);
const coverActions = new Set(['backup-cover', 'backup-cover-status']);
const collectionWrites = new Set([
  'save', 'delete', 'migrate', 'replace',
  'collection-upload-start', 'collection-upload-chunk', 'collection-upload-group',
  'collection-upload-cancel', 'collection-upload-finish', 'collection-upload-commit',
  'collection-bulk-edit', 'collection-bulk-delete', 'collection-undo',
]);

async function postBody(request) {
  if ((request.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase() !== 'application/json') {
    fail(415, 'json_required');
  }
  // The header sets the read limit. Oversized bodies must also match the declared action.
  const format = largeRequestsByFormat.get(request.headers.get('X-Savepoint-Upload-Format'));
  const limit = format?.limit ?? requestLimit;
  if (Number(request.headers.get('Content-Length')) > limit) fail(413, 'request_too_large');
  const bytes = await readBounded(request.body, limit);
  const body = parseJson(bytes, 'invalid_request_data', object);
  if (bytes.byteLength > requestLimit && body.action !== format?.action) fail(413, 'request_too_large');
  return body;
}

function protectedError(request, action, error) {
  const ai = aiActions.has(action);
  if (failedCheck(error)) error = new ApiError(401, ai ? 'ai_session_expired' : 'authentication_required', { authRequired: true });
  if (!(error instanceof ApiError) && String(error?.message).includes('savepoint_cover_gc_in_progress')) {
    error = new ApiError(503, 'collection_cover_cleanup_busy', {}, 15);
  }
  if (!(error instanceof ApiError)) {
    const databaseError = /\bD1_(?:ERROR|EXEC_ERROR|COLUMN_NOTFOUND)\b/i.test(String(error?.message));
    const operation = /^[a-z0-9-]{1,48}$/.test(action) ? action : request.method.toLowerCase();
    const requestId = request.headers.get('CF-Ray');
    console.warn(JSON.stringify({ event: 'savepoint_api_error', operation,
      source: databaseError ? 'd1' : 'application',
      ...(/^[a-f0-9]{16}-[A-Z]{3}$/.test(requestId ?? '') ? { requestId } : {}),
    }));
    const id = databaseError ? 'database_unavailable' : action === 'ai-cover-search' ? 'ai_cover_search_unavailable'
      : ai ? 'ai_service_unavailable' : 'server_error';
    error = new ApiError(ai || databaseError ? 503 : 500, id);
  }
  const extra = ai && (error.id.startsWith('ai_') || error.id === 'database_unavailable')
    ? { errorId: error.id, authRequired: error.status === 401, ...error.extra }
    : error.extra;
  return json(request, error.status, { ok: false, error: error.id, ...extra },
    error.retry ? { 'Retry-After': String(error.retry) } : {});
}

export async function onRequest(context) {
  const requestReceivedAt = now();
  const { request, env } = context;
  const url = new URL(request.url);
  if (['/api', '/api/', '/api/index.php'].includes(url.pathname)) {
    return new Response('Dostęp zabroniony.', { status: 403,
      headers: { ...securityHeaders, 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  if (url.pathname !== '/api/games.php') {
    return new Response('Nie znaleziono.', { status: 404,
      headers: { ...securityHeaders, 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  let action = '';
  try {
    validateTransport(request, url, env);
    const { method } = request;
    if (method !== 'GET' && method !== 'POST') {
      return json(request, 405, { ok: false, error: 'method_not_allowed' }, { Allow: 'GET, POST' });
    }
    // Only the explicit binary transport may carry cover data. Authenticate
    // before reading the image body and keep JSON request limits unchanged.
    const restoring = method === 'POST' && request.headers.get('X-Savepoint-Upload-Format') === 'cover';
    const body = restoring ? { action: 'restore-cover' } : method === 'POST' ? await postBody(request) : {};
    action = typeof body.action === 'string' ? body.action : '';
    const cover = method === 'GET' && url.searchParams.has('cover');
    const passive = method === 'GET' && url.searchParams.has('session');
    const paged = request.headers.get('X-Savepoint-Collection') === 'paged';
    const manifest = request.headers.get('X-Savepoint-Collection-Ranges') === '1';
    const after = url.searchParams.get('after');
    const version = url.searchParams.get('version');
    const through = url.searchParams.get('through');
    if (after !== null || version !== null || through !== null) {
      if (!paged || method !== 'GET' || cover || passive || !after || !/^(?:0|[1-9]\d*)$/.test(version ?? '')
        || url.searchParams.getAll('after').length !== 1 || url.searchParams.getAll('version').length !== 1
        || (through !== null && (!through || url.searchParams.getAll('through').length !== 1))) {
        fail(400, 'collection_invalid_page');
      }
    }
    if (passive && (url.searchParams.get('session') !== '1' || url.searchParams.getAll('session').length !== 1 || cover)) {
      fail(400, 'invalid_session_request');
    }
    const db = env.DB;
    if (!db) fail(503, 'configuration_incomplete');
    const snapshot = () => paged ? listGamePage(db, after ?? '', version === null ? null : Number(version),
      { through, manifest })
      : listGames(db).then(games => ({ games }));
    if (action === 'logout') {
      const { cookie, revoked } = await logout(db, request, body);
      return json(request, 200, { ok: true, revoked }, cookie ? { 'Set-Cookie': cookie } : {});
    }
    const ai = aiActions.has(action);
    // Background requests and continuation pages must not extend the idle timeout.
    const touch = method === 'GET' ? !cover && !passive && !after
      : restoring || collectionWrites.has(action) || ['ai-add', 'ai-duplicates-apply', 'ai-duplicates-dismiss'].includes(action);
    const session = await getSession(db, request, { env, touch, passive });
    if (action === 'login') {
      const result = await login({ db, request, url, env, context, body, listGames: snapshot, previous: session });
      return json(request, 200, { ok: true, ...result.games, session: { ...await sessionMetadata(result.session), requestReceivedAt } },
        { 'Set-Cookie': result.cookie });
    }
    if (!session) {
      if (ai) fail(401, 'ai_session_expired', { authRequired: true });
      fail(401, 'authentication_required', { authRequired: true,
        ...(cover || passive || action === 'preview-cover' ? {} : { captcha: challenge(env, url) }) });
    }
    const coverOptions = { local: url.hostname, configuredHosts: env.COVER_BACKUP_ALLOWED_HOSTS };
    if (action === 'preview-cover') return await previewCover(db, session, body.url, coverOptions);
    const bucket = env.COVERS;
    if ((cover || restoring || coverActions.has(action)) && !bucket) fail(503, 'configuration_incomplete');
    if (cover) {
      const id = url.searchParams.getAll('cover').length === 1 ? url.searchParams.get('cover') : null;
      const versions = url.searchParams.getAll('v');
      const revision = versions.length > 1 ? null : versions[0];
      return await serveCover(db, bucket, id, { ...coverOptions, revision, session, backupOnly: url.searchParams.get('backup') === '1',
        waitUntil: promise => context.waitUntil(promise) });
    }
    let result;
    if (passive) result = {};
    else if (method === 'GET') result = await snapshot();
    else if (restoring) {
      if (request.headers.get('Content-Type') !== 'application/octet-stream') fail(415, 'invalid_cover_file');
      if (Number(request.headers.get('Content-Length')) > MAX_COVER_BYTES) fail(413, 'request_too_large');
      result = await backupCover(db, bucket, request.headers.get('X-Savepoint-Game'), url.hostname,
        env.COVER_BACKUP_ALLOWED_HOSTS, {
          revision: request.headers.get('X-Savepoint-Revision'), bytes: await readBounded(request.body, MAX_COVER_BYTES),
        });
    } else if (action === 'backup-cover') result = await backupCover(db, bucket, body.id, url.hostname, env.COVER_BACKUP_ALLOWED_HOSTS);
    else if (action === 'backup-cover-status') result = await coverStatuses(db, bucket, body.ids);
    else if (ai) result = await aiAction(db, env, request, session, action, body);
    else result = await collectionAction(db, session, action, body, snapshot);
    return json(request, 200, { ok: true, ...result, session: { ...await sessionMetadata(session), requestReceivedAt } });
  } catch (error) {
    return protectedError(request, action, error);
  }
}
