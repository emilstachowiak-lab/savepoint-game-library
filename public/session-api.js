// Own the API request lifecycle, transport deadlines and current session.
// Imported collections and the page's controls use this shared transport.
const API_URL = 'api/games.php';
const MAX_REQUEST_BYTES = 65536;
const MAX_UPLOAD_REQUEST_BYTES = 196608;
const MAX_BULK_REQUEST_BYTES = 2000000;
const SNAPSHOT_TIMEOUT_MS = 45000;
const MAX_SNAPSHOT_RANGES = 4;
const COLLECTION_WRITES = new Set([
  'save', 'delete', 'replace', 'migrate', 'collection-upload-finish', 'collection-upload-commit',
  'ai-add', 'ai-duplicates-apply', 'collection-bulk-edit', 'collection-bulk-delete', 'collection-undo'
]);
const PENDING_LOGOUT_KEY = 'savepoint-logout-pending-v1';
const FRESH_LOGIN_REQUIRED_KEY = 'savepoint-login-required-v1';
const LOGOUT_TARGET_KEY = 'savepoint-logout-target-v1';
const BROWSER_LOGIN_KEY = 'savepoint-browser-login-v1';
// Each generation identifies the sign-in that owns pending UI work.
let sessionGeneration = 0;
let authenticated = false;
let logoutRequest = null;
const activeApiRequests = new Set();
let collectionWriteTail = null;
let sessionPolicy = null;
let sessionWarningTimer = null;
let sessionExpiryTimer = null;
let privacySuspended = false;
let privacyVisibility = null;
let sessionValidationRequest = null;
let sessionValidationToken = 0;
let lastLoginReply = null;

// Validate the server's idle and absolute deadlines against the same
// durations used by sessionMetadata in backend/auth.mjs.
const SESSION_IDLE_SECONDS = 1800;
const SESSION_ABSOLUTE_SECONDS = 28800;

// Measure elapsed time with both clocks when available. Moving the wall clock
// backwards cannot extend a live session while the monotonic clock advances.
function sessionClock() {
  return {
    wall: Date.now(),
    mono: typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : null
  };
}
function sessionElapsed(anchor) {
  const wall = Math.max(0, Date.now() - anchor.wall);
  const hasMonotonicClock = anchor.mono !== null && typeof performance !== 'undefined'
    && typeof performance.now === 'function';
  const mono = hasMonotonicClock ? Math.max(0, performance.now() - anchor.mono) : 0;
  return Math.max(wall, mono);
}
function sessionRemaining(policy = sessionPolicy) {
  return policy ? Math.min(policy.idleMs, policy.absoluteMs) - sessionElapsed(policy.anchor) : 0;
}
function setSessionWarning(visible) {
  const warning = $('sessionWarning');
  if (!warning) return;
  warning.hidden = !visible || privacySuspended || !authenticated || logoutPending;
  setUiText($('sessionWarningText'), 'Sesja wkrótce wygaśnie. Zapisz otwarty formularz.',
    'Your session will expire soon. Save any open form.');
}
function clearSessionPolicy() {
  clearTimeout(sessionWarningTimer);
  clearTimeout(sessionExpiryTimer);
  sessionWarningTimer = sessionExpiryTimer = null;
  sessionPolicy = null;
  sessionValidationToken++;
  sessionValidationRequest = null;
  privacySuspended = false;
  for (const [node, hidden] of privacyVisibility || []) {
    if (node !== $('appShell')) node.hidden = hidden;
  }
  privacyVisibility = null;
  document.documentElement?.classList.remove('privacy-suspended');
  setSessionWarning(false);
}
// The warning and expiry timers share the earlier of the idle and absolute
// deadlines. Recheck on firing because browser timers can be delayed.
function armSessionTimers() {
  clearTimeout(sessionWarningTimer);
  clearTimeout(sessionExpiryTimer);
  sessionWarningTimer = sessionExpiryTimer = null;
  if (!authenticated || logoutPending || !sessionPolicy) {
    setSessionWarning(false);
    return;
  }
  const remaining = sessionRemaining();
  if (remaining <= 0) {
    setSessionWarning(false);
    void revalidatePrivateSession(true);
    return;
  }
  if (remaining <= 60000) setSessionWarning(true);
  else {
    setSessionWarning(false);
    sessionWarningTimer = setTimeout(() => {
      if (authenticated && !logoutPending) {
        if (sessionRemaining() <= 0) void revalidatePrivateSession(true);
        else if (sessionRemaining() <= 60000) setSessionWarning(true);
        else armSessionTimers();
      }
    }, remaining - 60000);
  }
  sessionExpiryTimer = setTimeout(() => {
    if (authenticated && !logoutPending) {
      if (sessionRemaining() <= 0) void revalidatePrivateSession(true);
      else armSessionTimers();
    }
  }, remaining);
}
// Match the browser's request start to server receipt, so server processing
// is counted once and transport delay cannot extend the reported lifetime.
function applySessionMetadata(metadata, anchor) {
  const fields = ['authenticatedAt', 'lastActivityAt', 'idleExpiresAt', 'absoluteExpiresAt', 'serverNow'];
  if (!metadata || !fields.every(key => Number.isSafeInteger(metadata[key]) && metadata[key] > 0)
      || metadata.authenticatedAt > metadata.lastActivityAt || metadata.lastActivityAt > metadata.serverNow
      || metadata.idleExpiresAt !== metadata.lastActivityAt + SESSION_IDLE_SECONDS
      || metadata.absoluteExpiresAt !== metadata.authenticatedAt + SESSION_ABSOLUTE_SECONDS) return false;
  const received = Number.isSafeInteger(metadata.requestReceivedAt) && metadata.requestReceivedAt > 0
    && metadata.requestReceivedAt <= metadata.serverNow ? metadata.requestReceivedAt : metadata.serverNow;
  const next = { anchor, authenticatedAt: metadata.authenticatedAt, lastActivityAt: metadata.lastActivityAt,
    logoutId: validLogoutId(metadata.logoutId) ? metadata.logoutId : null,
    idleMs: (metadata.idleExpiresAt - received) * 1000,
    absoluteMs: (metadata.absoluteExpiresAt - received) * 1000 };
  if (sessionPolicy && next.authenticatedAt < sessionPolicy.authenticatedAt) return sessionRemaining() > 0;
  if (sessionPolicy?.authenticatedAt === next.authenticatedAt) {
    if (next.lastActivityAt < sessionPolicy.lastActivityAt) return sessionRemaining() > 0;
    const elapsed = sessionElapsed(anchor);
    const oldElapsed = sessionElapsed(sessionPolicy.anchor);
    // Out-of-order or passive replies cannot move an unchanged deadline later.
    next.absoluteMs = Math.min(next.absoluteMs, sessionPolicy.absoluteMs - oldElapsed + elapsed);
    if (next.lastActivityAt === sessionPolicy.lastActivityAt) next.idleMs = Math.min(next.idleMs, sessionPolicy.idleMs - oldElapsed + elapsed);
  }
  if (sessionRemaining(next) <= 0) return false;
  sessionPolicy = next;
  armSessionTimers();
  return true;
}
// A deadline crossing hides private UI immediately. Keep the current draft
// and prior visibility so a successful passive check can restore them.
function suspendPrivateView() {
  if (!authenticated || logoutPending) return;
  closeAppMenu();
  aiImportController?.suspend?.();
  duplicatesController?.suspend?.();
  clearAiCoverSearch();
  clearCoverPreview();
  if (!privacySuspended) {
    privacySuspended = true;
    privacyVisibility = new Map();
    for (const id of ['appShell', 'modalBackdrop', 'deleteModalBackdrop', 'toast', 'collectionUndo']) {
      const node = $(id);
      if (node) { privacyVisibility.set(node, node.hidden); node.hidden = true; }
    }
  }
  document.documentElement?.classList.add('privacy-suspended');
  clearTimeout(coverBackupTimer);
  coverBackupTimer = null;
  setSessionWarning(false);
}
function showSessionChecking(error = null) {
  $('authScreen').hidden = false;
  setUiText($('authTitle'), error ? 'Widok zablokowany' : 'Sprawdzam sesję…',
    error ? 'View locked' : 'Checking your session…');
  setUiText($('authIntro'),
    error ? 'Dane pozostają ukryte do potwierdzenia ważności sesji.' : 'Potwierdzam ważność sesji kolekcji.',
    error ? 'Your collection stays hidden until your session is verified.' : 'Verifying your collection session.');
  $('loginForm').hidden = true;
  setUiText($('authMessage'), ...uiErrorText(error));
  setUiText($('captchaStatus'), '');
  $('retryConnection').hidden = !error;
}
// Share one passive check between callers. Its generation and token prevent a
// superseded request from reopening the view after a login or logout.
async function revalidatePrivateSession(expiredCandidate = false) {
  if (!authenticated || logoutPending) return false;
  suspendPrivateView();
  if (sessionValidationRequest) return sessionValidationRequest;
  const generation = sessionGeneration;
  const token = ++sessionValidationToken;
  showSessionChecking();
  let timeout;
  const check = (async () => {
    try {
      await Promise.race([
        apiRequest('GET', undefined, generation, { sessionCheck: true }),
        new Promise((resolve, reject) => {
          timeout = setTimeout(() => {
            reject(uiError('Nie udało się potwierdzić sesji. Sprawdź połączenie i ponów próbę.',
              'Could not verify your session. Check your connection and try again.'));
          }, 10000);
        })
      ]);
      ensureCurrentSession(generation);
      if (token !== sessionValidationToken || !authenticated || logoutPending) return false;
      if (!sessionPolicy || sessionRemaining() <= 0) {
        void performLogout();
        return false;
      }
      const visibility = privacyVisibility;
      privacySuspended = false;
      privacyVisibility = null;
      for (const [node, hidden] of visibility || []) node.hidden = hidden;
      document.documentElement?.classList.remove('privacy-suspended');
      aiImportController?.resume?.();
      duplicatesController?.resume?.();
      $('appShell').hidden = false;
      $('authScreen').hidden = true;
      if (searchFramePending) flushPendingSearch();
      else if (!renderedCollectionMetadata || gridRenderPending || renderedCollectionMetadata.language !== uiLanguage
        || renderedCollectionMetadata.games !== games) render();
      if ($('modalBackdrop')?.classList.contains('open') && typeof updateCoverPreview === 'function') {
        updateCoverPreview(true);
      }
      armSessionTimers();
      scheduleCoverBackupWorker();
      return true;
    } catch (error) {
      if (ignoredSessionError(error) || generation !== sessionGeneration || token !== sessionValidationToken) return false;
      if (error.status === 429) {
        showSessionChecking(error);
        return false;
      }
      if (expiredCandidate || !sessionPolicy || sessionRemaining() <= 0) {
        void performLogout();
        return false;
      }
      showSessionChecking(error);
      return false;
    } finally {
      clearTimeout(timeout);
      if (token === sessionValidationToken) sessionValidationRequest = null;
    }
  })();
  sessionValidationRequest = check;
  return check;
}
// Async actions can wait for revalidation. Actions requiring a browser user
// gesture use the synchronous gate below and wait for a fresh click instead.
async function ensurePrivateSessionReady(generation = sessionGeneration) {
  ensureCurrentSession(generation);
  if (!authenticated || logoutPending) throw staleSessionError();
  if (privacySuspended || (sessionPolicy && sessionRemaining() <= 0)) {
    if (!await revalidatePrivateSession(Boolean(sessionPolicy && sessionRemaining() <= 0))) throw staleSessionError();
    ensureCurrentSession(generation);
  }
}
function privateViewUsable() {
  if (!authenticated || logoutPending) return false;
  if (privacySuspended || (sessionPolicy && sessionRemaining() <= 0)) {
    void revalidatePrivateSession(Boolean(sessionPolicy && sessionRemaining() <= 0));
    return false;
  }
  return true;
}
function initializeSessionPrivacy() {
  // Returning to a valid session is local and immediate. Re-arm deadlines in
  // case the browser suspended timers; only an elapsed deadline needs the API.
  const resumeSessionTimers = () => {
    if (!document.hidden && authenticated && !logoutPending && !privacySuspended) armSessionTimers();
  };
  document.addEventListener?.('visibilitychange', () => {
    if (!document.hidden) resumeSessionTimers();
  });
  addEventListener('focus', resumeSessionTimers);
  addEventListener('pageshow', resumeSessionTimers);
}
// Preserve logout state across reloads. Local storage also carries the marker
// to other tabs, and session storage is a fallback for the current tab.
function storageValue(name, key) {
  try { return globalThis[name]?.getItem(key) ?? null; } catch { return null; }
}
function setStorageValue(name, key, value) {
  try {
    if (value === null) globalThis[name]?.removeItem(key);
    else globalThis[name]?.setItem(key, value);
  } catch {}
}
function readStoredFlag(key) {
  return ['localStorage', 'sessionStorage'].some(name => storageValue(name, key) === '1');
}
function storeFlag(key, enabled) {
  for (const name of ['localStorage', 'sessionStorage']) setStorageValue(name, key, enabled ? '1' : null);
}
function readPendingLogout() { return readStoredFlag(PENDING_LOGOUT_KEY); }
function storePendingLogout(pending) { storeFlag(PENDING_LOGOUT_KEY, pending); }
function validLogoutId(value) { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value); }
function browserLoginId() { return storageValue('localStorage', BROWSER_LOGIN_KEY); }
function pendingLogoutId() {
  const id = storageValue('localStorage', LOGOUT_TARGET_KEY) ?? storageValue('sessionStorage', LOGOUT_TARGET_KEY);
  return validLogoutId(id) ? id : null;
}
function storeLogoutId(id) {
  for (const name of ['localStorage', 'sessionStorage']) setStorageValue(name, LOGOUT_TARGET_KEY, id);
}
function withBrowserAuthLock(action) {
  return globalThis.navigator?.locks?.request ? navigator.locks.request('savepoint-session', action) : action();
}
let logoutPending = readPendingLogout();
let freshLoginRequired = readStoredFlag(FRESH_LOGIN_REQUIRED_KEY);
function staleSessionError() {
  const error = uiError('Odpowiedź dotyczy zakończonej sesji.', 'This response belongs to an ended session.');
  error.staleSession = true;
  return error;
}
function ensureCurrentSession(generation, allowLogout = false) {
  if (generation !== sessionGeneration || (logoutPending && !allowLogout)) throw staleSessionError();
}
function ignoredSessionError(error) { return Boolean(error?.staleSession || error?.sessionExpired); }

function validPageId(id) { return typeof id === 'string' && /^[a-z0-9-]{1,36}$/i.test(id); }
function invalidCollectionPage() {
  return uiError('Serwer zwrócił niepoprawną stronę kolekcji.', 'The server returned an invalid collection page.');
}

function collectionRangeEnds(firstPage) {
  const { rangeEnds, nextGameId } = firstPage;
  if (!Array.isArray(rangeEnds) || rangeEnds.length < 2 || rangeEnds.length > MAX_SNAPSHOT_RANGES
      || !validPageId(nextGameId)) return null;
  let previous = nextGameId.toLowerCase();
  for (const id of rangeEnds) {
    if (!validPageId(id) || id.toLowerCase() <= previous) return null;
    previous = id.toLowerCase();
  }
  return rangeEnds;
}

// Each range excludes the starting cursor and includes its final ID.
// Compare IDs case-insensitively to match the server's pagination order.
async function readCollectionPages(readPage, cursor, collectionVersion, through) {
  const games = [];
  let previous = '';
  const end = through?.toLowerCase();
  while (cursor !== null) {
    if (!validPageId(cursor) || cursor.toLowerCase() <= previous || !Number.isSafeInteger(collectionVersion)) {
      throw invalidCollectionPage();
    }
    previous = cursor.toLowerCase();
    const page = await readPage({ cursor, collectionVersion, through });
    if (!Array.isArray(page.games) || page.collectionVersion !== collectionVersion) throw invalidCollectionPage();
    if (through) {
      if (page.throughGameId !== through) {
        const error = invalidCollectionPage();
        error.unsupportedCollectionRange = true;
        throw error;
      }
      let last = previous;
      for (const game of page.games) {
        if (!validPageId(game?.id) || game.id.toLowerCase() <= last || game.id.toLowerCase() > end) {
          throw invalidCollectionPage();
        }
        last = game.id.toLowerCase();
      }
      if (page.nextGameId === null) {
        if (last !== end) throw invalidCollectionPage();
      } else if (!validPageId(page.nextGameId) || page.nextGameId.toLowerCase() !== last || last >= end) {
        throw invalidCollectionPage();
      }
    }
    games.push(...page.games);
    cursor = page.nextGameId;
  }
  return games;
}

// All pages must belong to one version. A concurrent write allows one
// restart from the first page within the original time budget.
async function completeCollectionSnapshot(original, generation, deadline) {
  const readPage = options => {
    const remaining = Math.floor(deadline.budget - sessionElapsed(deadline.start));
    if (remaining <= 0) {
      const error = uiError('Serwer nie odpowiedział na czas. Spróbuj ponownie.',
        'The server did not respond in time. Try again.');
      error.timeout = true;
      throw error;
    }
    return apiRequest('GET', undefined, generation, {
      ...options, collectionPage: true, timeoutMs: Math.min(apiTimeout(), remaining),
    });
  };
  let initial = original;
  for (let attempt = 0; ; attempt++) {
    try {
      const { nextGameId, collectionVersion } = initial;
      const rangeEnds = collectionRangeEnds(initial);
      let pages;
      if (rangeEnds) {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        let cancelled = false;
        const readRangePage = async options => {
          if (cancelled) throw staleSessionError();
          return readPage({ ...options, signal: controller?.signal });
        };
        try {
          // Promise.all preserves range order even if later ranges finish first.
          const ranges = await Promise.all(rangeEnds.map((end, index) =>
            readCollectionPages(readRangePage, index ? rangeEnds[index - 1] : nextGameId, collectionVersion, end)));
          pages = ranges.flat();
        } catch (error) {
          // A request can still reach a previous deployment during a rollout.
          if (!error.unsupportedCollectionRange
            && !(error.status === 400 && error.payload?.code === 'collection_invalid_page')) throw error;
        } finally {
          cancelled = true;
          controller?.abort();
        }
      }
      pages ??= await readCollectionPages(readPage, nextGameId, collectionVersion);
      return { ...original, games: [...initial.games, ...pages], collectionVersion, nextGameId: null };
    } catch (error) {
      if (attempt >= 1 || error.payload?.code !== 'collection_changed') throw error;
      initial = await readPage({});
      if (!Array.isArray(initial.games) || !Object.hasOwn(initial, 'nextGameId')) throw error;
    }
  }
}
// A full games array replaces the snapshot. Delta replies patch saved records
// or remove deleted IDs. AI batch additions can include records from a replay.
function applyCollectionReply(result, action, body) {
  // Even HTTP 200 must be reconciled if the receipt is incomplete.
  const invalidDelta = () => Object.assign(uiError('Serwer zwrócił niekompletną odpowiedź. Odśwież kolekcję.',
    'The server returned an incomplete response. Reload the collection.'), { status: 200 });
  if (action === 'collection-bulk-delete') {
    const requested = body.games;
    const deleted = Array.isArray(result.deletedIds) ? new Set(result.deletedIds) : new Set();
    if (deleted.size !== requested.length || result.deletedIds.length !== requested.length
        || requested.some(([id]) => !deleted.has(id))) {
      throw invalidDelta();
    }
    games = games.filter(game => !deleted.has(game.id));
  } else if (action === 'collection-bulk-edit') {
    const patches = result.updatedGames;
    if (!Array.isArray(patches) || patches.length !== body.games.length) throw invalidDelta();
    const updated = new Map(patches.map(game => [game?.id, game]));
    for (const [id] of body.games) {
      const patch = updated.get(id);
      if (!patch || !/^[a-f0-9]{64}$/.test(patch.revision)
          || ![patch.platform, patch.edition, patch.status].every(value => typeof value === 'string' && value)
          || (body.status && patch.status !== body.status) || (body.edition && patch.edition !== body.edition)) {
        throw invalidDelta();
      }
    }
    const next = games.map(game => {
      const patch = updated.get(game.id);
      if (!patch) return game;
      updated.delete(game.id);
      const { platform, edition, status, revision } = patch;
      return { ...game, platform, edition, status, revision };
    });
    if (updated.size) throw invalidDelta();
    games = next;
  } else if (Array.isArray(result.games)) games = result.games;
  else if (action === 'ai-add' && Array.isArray(result.addedGames)
    || action === 'collection-undo' && Array.isArray(result.restoredGames) && result.restoredGames.length) {
    const byId = new Map(games.map(game => [game.id, game]));
    for (const game of action === 'ai-add' ? result.addedGames : result.restoredGames) byId.set(game.id, game);
    games = [...byId.values()];
  } else if ((action === 'save' || action === 'delete' || action === 'ai-duplicates-apply')
      && (result.game || typeof result.deletedId === 'string')) {
    let next = games.filter(game => game.id !== result.deletedId);
    if (result.game) {
      const exists = next.some(game => game.id === result.game.id);
      next = exists ? next.map(game => game.id === result.game.id ? result.game : game) : [...next, result.game];
    }
    games = next;
  } else {
    throw invalidDelta();
  }
  if (authenticated && !privacySuspended && !$('appShell').hidden) render();
}

function apiTimeout(action, isSessionCheck) {
  if (isSessionCheck) return 10000;
  if (action === 'logout' || action === 'collection-upload-chunk' || action === 'collection-upload-group'
    || action === 'ai-upload-chunk') return 15000;
  if (action === 'collection-upload-finish' || action === 'collection-upload-commit' || action === 'ai-recognize') return 55000;
  if (action === 'ai-cover-search' || action === 'ai-duplicates-scan') return 35000;
  return 25000;
}

// A hosting error page means the initial read can be retried once. Both reads
// and the short delay share the original startup deadline.
async function requestInitialSession(generation) {
  const started = sessionClock();
  const timeout = apiTimeout();
  const snapshotDeadline = { start: started, budget: SNAPSHOT_TIMEOUT_MS };
  try {
    return await apiRequest('GET', undefined, generation, { snapshotDeadline });
  } catch (error) {
    if (!error.hostUnavailable) throw error;
    const delay = 500 + Math.floor(Math.random() * 500);
    const minimumRetryTime = 3000;
    if (timeout - sessionElapsed(started) < delay + minimumRetryTime) throw error;
    await new Promise(resolve => setTimeout(resolve, delay));
    const remaining = Math.floor(timeout - sessionElapsed(started));
    if (remaining < minimumRetryTime) throw error;
    return apiRequest('GET', undefined, generation, { timeoutMs: remaining, snapshotDeadline });
  }
}

// Send same-origin JSON and accept private results only for the current
// session. Track requests that must finish before sign-out.
async function apiRequest(method = 'GET', body = undefined, generation = sessionGeneration, options = {}) {
  const action = body?.action;
  const isLogout = action === 'logout';
  const isSessionCheck = options.sessionCheck === true;
  const changesCollection = COLLECTION_WRITES.has(action);
  // All requests still send the same-origin session cookie. These AI routes
  // never set a cookie in their replies and never change the saved collection.
  // Some write temporary upload files. Confirmed collection writes remain
  // tracked through sign-out so their outcome can be reconciled.
  const abortableAiRequest = options.abortableAiRequest === true && [
    'ai-status', 'ai-upload-start', 'ai-upload-chunk', 'ai-recognize', 'ai-upload-cancel', 'ai-cover-search',
    'ai-duplicates-scan'
  ].includes(action);
  ensureCurrentSession(generation, isLogout);
  if (authenticated && !isLogout && !isSessionCheck
      && (privacySuspended || (sessionPolicy && sessionRemaining() <= 0))) {
    await ensurePrivateSessionReady(generation);
  }
  // The format header selects the server's byte limit before it parses JSON.
  // Measure UTF-8 bytes here so non-ASCII titles count the same on both sides.
  const restore = action === 'restore-cover' && options.coverBytes instanceof Uint8Array;
  const requestBody = restore ? options.coverBytes : body ? JSON.stringify(body) : undefined;
  const rowGroup = action === 'collection-upload-group';
  const largeAiChunk = action === 'ai-upload-chunk' && options.largeAiChunk === true;
  const bulkFormat = action === 'collection-bulk-edit' ? 'bulk-edit'
    : action === 'collection-bulk-delete' ? 'bulk-delete' : null;
  const uploadFormat = restore ? 'cover' : rowGroup ? 'rows' : largeAiChunk ? 'ai-large-chunk'
    : action === 'save' && body.game ? 'game' : bulkFormat;
  const requestLimit = bulkFormat ? MAX_BULK_REQUEST_BYTES
    : uploadFormat ? MAX_UPLOAD_REQUEST_BYTES : MAX_REQUEST_BYTES;
  if (!restore && requestBody && new TextEncoder().encode(requestBody).byteLength > requestLimit) {
    if (rowGroup) throw uiError('Wpis kolekcji jest za duży.', 'A collection entry is too large.');
    if (largeAiChunk) throw uiError('Fragment zdjęcia jest za duży.', 'A photo chunk is too large.');
    if (bulkFormat) throw uiError('Zaznaczenie jest zbyt duże do wykonania tej operacji naraz. Wybierz mniej gier.',
      'The selection is too large for one operation. Select fewer games.');
    const limitKiB = Math.round(requestLimit / 1024);
    throw uiError(`Dane żądania przekraczają limit ${limitKiB} KiB.`, `The request exceeds the ${limitKiB} KiB limit.`);
  }

  async function dispatch() {
    ensureCurrentSession(generation, isLogout);
    const anchor = sessionClock();
    const callerSignal = abortableAiRequest || options.collectionPage ? options.signal : null;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const abort = () => controller?.abort();
    if (callerSignal?.aborted) abort();
    else callerSignal?.addEventListener?.('abort', abort, { once: true });
    let timer;
    const deadline = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        const error = uiError('Serwer nie odpowiedział na czas. Spróbuj ponownie.',
          'The server did not respond in time. Try again.');
        error.timeout = true;
        reject(error);
        abort();
      }, options.timeoutMs ?? apiTimeout(action, isSessionCheck));
    });
    const transport = (async () => {
      const signal = controller?.signal || callerSignal;
      const query = isSessionCheck ? '?session=1' : options.cursor
        ? '?after=' + encodeURIComponent(options.cursor) + '&version=' + options.collectionVersion
          + (options.through ? '&through=' + encodeURIComponent(options.through) : '') : '';
      const response = await fetch(API_URL + query, {
        method,
        headers: {
          'Accept-Language': uiLanguage,
          'X-Savepoint-Collection': 'paged',
          ...(!query && (method === 'GET' || action === 'login') ? { 'X-Savepoint-Collection-Ranges': '1' } : {}),
          ...(restore ? {
            'Content-Type': 'application/octet-stream',
            'X-Savepoint-Game': body.id,
            'X-Savepoint-Revision': body.revision,
          } : body ? { 'Content-Type': 'application/json' } : {}),
          ...(uploadFormat ? { 'X-Savepoint-Upload-Format': uploadFormat } : {}),
        },
        body: requestBody,
        credentials: 'same-origin',
        ...(signal ? { signal } : {})
      });
      let result = null;
      try {
        const json = await response.json();
        if (json && typeof json === 'object' && !Array.isArray(json)) result = json;
      } catch {}
      if (action === 'login' && response.ok && result?.ok === true && validLogoutId(result.session?.logoutId)) {
        lastLoginReply = { generation, id: result.session.logoutId };
      }
      return { response, result };
    })();
    if (!isLogout && !abortableAiRequest && !options.collectionPage) {
      activeApiRequests.add(transport);
      // Wait for requests that can set a session cookie or change saved records.
      // A transport may settle later than the application deadline.
      const settled = () => activeApiRequests.delete(transport);
      transport.then(settled, settled);
    }
    try {
      const { response, result } = await Promise.race([transport, deadline]);
      clearTimeout(timer);
      ensureCurrentSession(generation, isLogout);
      if (options.collectionPage && callerSignal?.aborted) throw staleSessionError();
      if (!response.ok || result?.ok !== true) {
        const fallback = response.status === 413
          ? uiError('Żądanie jest zbyt duże.', 'The request is too large.')
          : response.status === 415
            ? uiError('Serwer odrzucił typ danych żądania.', 'The server rejected the request content type.')
            : response.status === 429
            ? uiError('Zbyt wiele żądań. Spróbuj ponownie później.', 'Too many requests. Try again later.')
            : uiError('Serwer nie zwrócił poprawnej odpowiedzi.', 'The server did not return a valid response.');
        const error = typeof result?.error === 'string' && result.error ? new Error(result.error) : fallback;
        error.status = response.status;
        error.payload = result ?? {};
        if (response.status === 429) {
          const retry = Number(response.headers?.get?.('Retry-After'));
          if (Number.isSafeInteger(retry) && retry > 0) error.retrySeconds = retry;
        }
        error.hostUnavailable = response.status === 503 && result === null;
        if (response.status === 401 && authenticated && !isLogout && action !== 'login') {
          if (isSessionCheck) void performLogout();
          else handleSessionExpired(result);
          error.sessionExpired = true;
        }
        throw error;
      }
      if (!isLogout && (authenticated || Array.isArray(result.games) || isSessionCheck) && !applySessionMetadata(result.session, anchor)) {
        void performLogout();
        throw staleSessionError();
      }
      const complete = !options.collectionPage && Array.isArray(result.games) && result.nextGameId != null
        ? await completeCollectionSnapshot(result, generation,
          options.snapshotDeadline ?? { start: anchor, budget: SNAPSHOT_TIMEOUT_MS }) : result;
      ensureCurrentSession(generation, isLogout);
      if ((changesCollection && action !== 'collection-upload-commit') || options.reloadCollection === true) {
        applyCollectionReply(complete, action, body);
      }
      return complete;
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener?.('abort', abort);
    }
  }

  // Serialize writes and reloads from this tab so successful replies apply in
  // submission order. Queued work rechecks the login before transmission.
  if (!changesCollection && options.reloadCollection !== true) return dispatch();
  const operation = collectionWriteTail ? collectionWriteTail.then(dispatch) : dispatch();
  const settled = operation.catch(() => {});
  collectionWriteTail = settled;
  try { return await operation; }
  finally { if (collectionWriteTail === settled) collectionWriteTail = null; }
}
