// Connect session state, collection data and page controls across themes.
// Legacy browser storage remains available for migration or recovery.
const $ = id => document.getElementById(id);
const LEGACY_KEY = 'savepoint-library-v1';
let games = [];
let toastTimer;
let aiImportController = null;
let duplicatesController = null;

const xmbBackground = initializeXmbBackground();

// Validate the URL scheme before loading a cover. Escape values separately
// when inserting them into an HTML template, including attribute values.
const safeImageUrl = value => {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

const LANGUAGE_KEY = 'savepoint-language-v1';
let uiLanguage = 'pl';
try {
  if (localStorage.getItem(LANGUAGE_KEY) === 'en') uiLanguage = 'en';
} catch {}
const uiBindings = new Map();

function uiText(polish, english) {
  return uiLanguage === 'en' ? english ?? polish : polish;
}

function applyUiText(node, field, value) {
  if (field === 'textContent' || field === 'innerHTML' || field === 'alt') {
    if (node[field] !== value) node[field] = value;
  } else if (node.getAttribute(field) !== value) {
    if (value === null) node.removeAttribute(field);
    else node.setAttribute(field, value);
  }
}

// Keep both versions of text on persistent controls so changes to the language
// can update an existing view without replaying the action that produced it.
function bindUiText(node, field, polish, english) {
  if (!node) return;
  let fields = uiBindings.get(node);
  if (!fields) {
    fields = new Map();
    uiBindings.set(node, fields);
  }
  fields.set(field, [polish, english]);
  applyUiText(node, field, uiText(polish, english));
}

function setUiText(node, polish, english) {
  bindUiText(node, 'textContent', polish, english);
}

function uiError(polish, english) {
  const error = new Error(polish);
  error.englishMessage = english;
  return error;
}

// The API sends the other language alongside its primary error. Errors created
// in the browser instead carry an optional English message on the Error object.
function uiErrorText(error) {
  if (error instanceof TypeError && !error?.payload && !error?.englishMessage) {
    return [
      'Nie udało się połączyć z serwerem. Sprawdź połączenie i spróbuj ponownie.',
      'Could not connect to the server. Check your connection and try again.'
    ];
  }
  const polish = error?.payload?.errorDefault || error?.message || '';
  const english = error?.payload?.errorEnglish
    || (error?.payload?.errorDefault ? error.message : error?.englishMessage)
    || polish;
  return [polish, english];
}

// Translate labels within their own field. A custom platform can share a name
// with a status or edition. The saved values and form selections stay unchanged.
const englishGameLabels = {
  status: new Map([
    ['Do ogrania', 'To play'],
    ['W trakcie', 'In progress'],
    ['Ograna', 'Completed']
  ]),
  edition: new Map([
    ['Fizyczne', 'Physical'],
    ['Cyfrowe', 'Digital'],
    ['Fizyczne i cyfrowe', 'Physical and digital']
  ]),
  platform: new Map([['Inna', 'Other']])
};
function gameLabel(field, value) {
  return uiText(value, englishGameLabels[field].get(value));
}

// Use the accusative singular after verbs such as "import" and "add".
function polishGameUnit(count, accusative = false) {
  if (count === 1) return accusative ? 'grę' : 'gra';
  const ones = count % 10, tens = count % 100;
  return ones >= 2 && ones <= 4 && (tens < 12 || tens > 14) ? 'gry' : 'gier';
}

function gameUnit(count) {
  return uiText(polishGameUnit(count), count === 1 ? 'game' : 'games');
}

// Read records from versions that saved the collection in browser storage.
function readLegacyArchive() {
  try { return localStorage.getItem(LEGACY_KEY); } catch { return null; }
}
function showLegacyArchiveControls(visible) {
  for (const id of ['downloadLegacyBtn', 'removeLegacyBtn']) {
    const button = $(id);
    if (button) button.hidden = !visible;
  }
}
function readLegacyGames() {
  try {
    const stored = JSON.parse(readLegacyArchive() || '[]');
    return Array.isArray(stored) ? stored : [];
  } catch { return []; }
}
// These indicators report connection state and transient collection actions.
function setConnectionStatus(text, failed, english) {
  const status = $('connectionStatus');
  bindUiText(status, 'innerHTML', `<i class="dot"></i> ${esc(text)}`, `<i class="dot"></i> ${esc(english)}`);
  status.style.borderColor = failed ? '#bd665a' : '';
  status.style.color = failed ? '#9b342a' : '';
}
function notify(message, english) {
  setUiText($('toast'), message, english);
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2600);
}
// Start lazy image requests independently of the background backup queue.
const COVER_LOAD_TIMEOUT = 10000;
let collectionActions = null;
let coverBackupCollection = null;
let coverBackupQueue = [];
let coverBackupTimer = null;
let coverBackupWorker = null;
const coverBackupAttempted = new Set();
const coverBackupBusyRetries = new Map();
const coverBackupOriginRetries = new Map();
const coverBackupStatusChecked = new Set();
const coverBackupReady = new Set();
const coverQuotaSkipped = new Set();
function updateCoverQuotaWarning() {
  const warning = $('coverQuotaWarning');
  if (warning) warning.hidden = !coverQuotaSkipped.size;
}
let coverBackupStatusAvailable = true;
let coverStatusRetryAt = 0;
let coverSavedById = new Map();
const coverImageStates = new Map();
let coverImageHistory = new WeakMap();
let coverVisibilityObserver = null;
function coverRevision(game) {
  return typeof game.revision === 'string' && /^[a-f0-9]{64}$/.test(game.revision) ? game.revision : '';
}
function localCoverUrl(id, revision = '') {
  if (!/^[a-zA-Z0-9-]{1,36}$/.test(String(id))) return '';
  return API_URL + '?cover=' + encodeURIComponent(id) + (revision ? '&v=' + revision : '');
}
function clearCoverImageTracking() {
  coverVisibilityObserver?.disconnect();
  coverVisibilityObserver = null;
  for (const [image, state] of coverImageStates) {
    clearTimeout(state.timer);
    image.removeAttribute('src');
  }
  coverImageStates.clear();
  coverImageHistory = new WeakMap();
}
function clearCoverBackups() {
  clearTimeout(coverBackupTimer);
  coverBackupTimer = null;
  coverBackupCollection = null;
  coverBackupQueue = [];
  coverBackupAttempted.clear();
  coverBackupBusyRetries.clear();
  coverBackupOriginRetries.clear();
  coverBackupStatusChecked.clear();
  coverBackupReady.clear();
  coverQuotaSkipped.clear();
  updateCoverQuotaWarning();
  coverBackupStatusAvailable = true;
  coverStatusRetryAt = 0;
  coverSavedById.clear();
  clearCoverImageTracking();
}
// A detached card or changed record cannot receive an old image callback.
function currentCoverImage(image) {
  const state = coverImageStates.get(image);
  if (!state || state.generation !== sessionGeneration || !authenticated || logoutPending
      || !$('grid').contains(image)) return null;
  const saved = coverSavedById.get(state.id);
  const matchesSavedCover = saved && String(saved.game.coverUrl) === state.key
    && coverRevision(saved.game) === state.revision;
  return matchesSavedCover ? state : null;
}
function retryCoverImage(image, state) {
  if (!state.failed || state.retried || state.readyAtStart || !coverBackupReady.has(state.key)) return false;
  state.failed = false;
  state.retried = true;
  state.placeholder?.remove();
  state.placeholder = null;
  image.hidden = false;
  image.src = state.requestUrl + '&ready=1';
  scheduleCoverWatchdog(image, state);
  return true;
}
function trackCoverImages(cards = null, prune = true) {
  const grid = $('grid');
  const selector = 'img.cover-image[data-cover-id]';
  const images = cards ? cards.flatMap(card => [...card.querySelectorAll(selector)])
    : new Set(grid.querySelectorAll(selector));
  if (prune) {
    for (const [image, state] of coverImageStates) {
      if (cards ? grid.contains(image) : images.has(image)) continue;
      coverVisibilityObserver?.unobserve(image);
      clearTimeout(state.timer);
      state.timer = null;
      state.visible = false;
      coverImageStates.delete(image);
    }
  }
  // A lazy image has no reliable loadstart event. Start its watchdog only
  // after it has become visible.
  if (!coverVisibilityObserver && typeof IntersectionObserver === 'function') {
    coverVisibilityObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        coverVisibilityObserver?.unobserve(entry.target);
        const state = currentCoverImage(entry.target);
        if (!state) continue;
        state.visible = true;
        scheduleCoverWatchdog(entry.target, state);
      }
    });
  }
  for (const image of images) {
    if (coverImageStates.has(image)) continue;
    const id = image.dataset.coverId;
    const saved = coverSavedById.get(id);
    if (!saved) continue;
    const revision = coverRevision(saved.game);
    const requestUrl = localCoverUrl(id, revision);
    if (!requestUrl) continue;
    const key = String(saved.game.coverUrl);
    let state = coverImageHistory.get(image);
    if (!state || state.generation !== sessionGeneration || state.revision !== revision || state.key !== key) {
      state = {
        id, key, revision, requestUrl,
        generation: sessionGeneration,
        readyAtStart: coverBackupReady.has(key),
        failed: false,
        retried: false,
        visible: false,
        timer: null,
        placeholder: null,
      };
      coverImageHistory.set(image, state);
      image.src = requestUrl;
    }
    coverImageStates.set(image, state);
    if (!retryCoverImage(image, state) && image.complete && !image.naturalWidth && !state.failed) {
      handleCoverImageFailure(image);
    }
    if (!state.failed && !image.complete) coverVisibilityObserver?.observe(image);
  }
}
function scheduleCoverWatchdog(image, state) {
  if (!state.visible || state.timer || image.complete || state.failed) return;
  state.timer = setTimeout(() => {
    if (currentCoverImage(image) !== state || image.complete) return;
    handleCoverImageFailure(image);
  }, COVER_LOAD_TIMEOUT);
}
function markCoverBackupReady(key) {
  coverBackupReady.add(key);
  if (coverQuotaSkipped.delete(key)) updateCoverQuotaWarning();
  for (const [image, state] of coverImageStates) {
    if (state.key === key && currentCoverImage(image)) retryCoverImage(image, state);
  }
}
function currentCoverBackupCandidate(candidate) {
  const entry = coverSavedById.get(candidate.id);
  return entry && String(entry.game.coverUrl) === candidate.key && entry.coverUrl === candidate.url;
}
// Run one backup request at a time. Query existing copies in batches first,
// then request individual backups only for URLs that still need one.
function scheduleCoverBackupWorker(delay = 750) {
  if (coverBackupTimer || coverBackupWorker || !coverBackupQueue.length || !authenticated || logoutPending || privacySuspended
      || typeof importPending !== 'undefined' && importPending?.restoring) return;
  const generation = sessionGeneration;
  coverBackupTimer = setTimeout(async () => {
    coverBackupTimer = null;
    if (generation !== sessionGeneration || !authenticated || logoutPending || coverBackupWorker || privacySuspended
        || typeof importPending !== 'undefined' && importPending?.restoring) return;
    let item;
    let nextRetry = Infinity;
    for (let remaining = coverBackupQueue.length; remaining > 0 && !item; remaining--) {
      const candidate = coverBackupQueue.shift();
      if (coverBackupAttempted.has(candidate.key) || !currentCoverBackupCandidate(candidate)) continue;
      const retryAt = coverBackupOriginRetries.get(candidate.key)?.at;
      if (retryAt > Date.now()) {
        coverBackupQueue.push(candidate);
        nextRetry = Math.min(nextRetry, retryAt);
      } else item = candidate;
    }
    if (!item) {
      if (Number.isFinite(nextRetry)) scheduleCoverBackupWorker(Math.max(1, nextRetry - Date.now()));
      return;
    }
    const worker = {generation};
    coverBackupWorker = worker;
    let nextDelay = 750;
    const checkingStatus = coverBackupStatusAvailable && Date.now() >= coverStatusRetryAt && !coverBackupStatusChecked.has(item.key);
    try {
      if (checkingStatus) {
        // Check existing copies in a single metadata request.
        const batch = [item];
        const ids = new Set([item.id]);
        for (const candidate of coverBackupQueue) {
          if (batch.length === 32) break;
          if (ids.has(candidate.id) || coverBackupAttempted.has(candidate.key)
              || coverBackupStatusChecked.has(candidate.key) || !currentCoverBackupCandidate(candidate)) continue;
          ids.add(candidate.id);
          batch.push(candidate);
        }
        const result = await apiRequest('POST', {action: 'backup-cover-status', ids: batch.map(candidate => candidate.id)}, generation);
        ensureCurrentSession(generation);
        if (!Array.isArray(result.backups) || result.backups.length > 32) throw new Error('Invalid cover backup status response');
        const statuses = new Map();
        for (const status of result.backups) {
          if (!status || typeof status.id !== 'string') continue;
          statuses.set(status.id, statuses.has(status.id) ? null : status);
        }
        for (const candidate of batch) {
          if (!currentCoverBackupCandidate(candidate)) continue;
          coverBackupStatusChecked.add(candidate.key);
          const status = statuses.get(candidate.id);
          if (status?.ready !== true || status.coverUrl !== candidate.key) continue;
          coverBackupAttempted.add(candidate.key);
          markCoverBackupReady(candidate.key);
        }
        const requeueItem = !coverBackupAttempted.has(item.key) && currentCoverBackupCandidate(item);
        coverBackupQueue = coverBackupQueue.filter(candidate =>
          !coverBackupAttempted.has(candidate.key) && (!requeueItem || candidate.key !== item.key));
        if (requeueItem) coverBackupQueue.unshift(item);
      } else {
        coverBackupAttempted.add(item.key);
        const result = await apiRequest('POST', {action: 'backup-cover', id: item.id}, generation);
        ensureCurrentSession(generation);
        if (!currentCoverBackupCandidate(item)) return;
        if (['saved', 'cached'].includes(result.backup?.status)) {
          coverBackupOriginRetries.delete(item.key);
          markCoverBackupReady(item.key);
        } else if (result.backup?.status === 'quota') {
          // A quota response is not a successful backup. Retry on the next
          // collection refresh, without spinning while the store is full.
          coverQuotaSkipped.add(item.key);
          coverBackupAttempted.delete(item.key);
          updateCoverQuotaWarning();
        } else if (result.backup?.status === 'retry') {
          const retries = coverBackupOriginRetries.get(item.key)?.count ?? 0;
          if (retries < 3) {
            const seconds = result.backup.retryAfter;
            const delay = Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86400 ? seconds * 1000 : 30000;
            coverBackupOriginRetries.set(item.key, { at: Date.now() + delay, count: retries + 1 });
            coverBackupAttempted.delete(item.key);
            coverBackupQueue = coverBackupQueue.filter(candidate => candidate.key !== item.key);
            coverBackupQueue.push(item);
          }
        } else if (result.backup?.status === 'busy') {
          const retries = coverBackupBusyRetries.get(item.key) || 0;
          if (retries < 3) {
            coverBackupBusyRetries.set(item.key, retries + 1);
            coverBackupAttempted.delete(item.key);
            coverBackupQueue.push(item);
            nextDelay = 1500 * 2 ** retries;
          }
        }
      }
    } catch (error) {
      // A backup failure must not block a game save, import or usable original.
      if (!ignoredSessionError(error) && generation === sessionGeneration && !logoutPending) {
        // Pause this queue during overload. A failed status check can then
        // resume in a batch, while a failed write keeps its existing lifecycle.
        if (error.status === 503) nextDelay = 15000;
        if (checkingStatus) {
          if ([400, 404, 405, 501].includes(error.status)) coverBackupStatusAvailable = false;
          else if (error.status !== 503) coverStatusRetryAt = Date.now() + 15000;
          if (currentCoverBackupCandidate(item)) {
            coverBackupQueue = coverBackupQueue.filter(candidate => candidate.key !== item.key);
            coverBackupQueue.unshift(item);
          }
        }
      }
    } finally {
      if (coverBackupWorker === worker) coverBackupWorker = null;
      scheduleCoverBackupWorker(nextDelay);
    }
  }, delay);
}
// Rebuild the work list on collection replacement. Deduplicate by the raw
// stored URL because the server uses that string as its backup key.
function scheduleCoverBackups(collection) {
  if (!authenticated || logoutPending || coverBackupCollection === games) return;
  coverBackupCollection = games;
  coverSavedById = new Map(collection.entries.map(entry => [String(entry.game.id), entry]));
  if (coverQuotaSkipped.size) {
    const currentUrls = new Set(games.map(game => game.coverUrl));
    for (const key of coverQuotaSkipped) if (!currentUrls.has(key)) coverQuotaSkipped.delete(key);
    updateCoverQuotaWarning();
  }
  const seen = new Set();
  coverBackupQueue = [];
  for (const {game, coverUrl: url} of collection.entries) {
    const id = String(game.id);
    const key = String(game.coverUrl);
    if (!url || !localCoverUrl(id) || seen.has(key) || coverBackupAttempted.has(key)) continue;
    seen.add(key);
    coverBackupQueue.push({id, url, key});
  }
  scheduleCoverBackupWorker();
}
// Accept both arrays and legacy comma-separated platform strings.
function gamePlatforms(value) {
  const values = Array.isArray(value) ? value : String(value ?? '').split(',');
  return [...new Set(values.map(platform => String(platform).trim()).filter(Boolean))];
}
let collectionMetadataCache = null;
let renderedCollectionMetadata = null;
let renderedEmptyState = '';
let renderedGridEntries = null;
let gridRenderVersion = 0;
let gridRenderPending = false;
let searchFramePending = false;
const LARGE_GRID_SIZE = 320;
const GRID_BATCH_SIZE = 100;
const MAX_DETACHED_GRID_CARDS = 640;
const detachedGridCards = new Set();
let coverflow;
let coverflowModule;
let coverflowLoading = false;
let coverflowUnavailable = false;
let titleCollator;
function compareGameTitles(a, b) {
  if (titleCollator === undefined) {
    try { titleCollator = new Intl.Collator('pl'); }
    catch { titleCollator = false; }
  }
  return titleCollator && typeof a.game.title === 'string'
    ? titleCollator.compare(a.game.title, b.game.title)
    : a.game.title.localeCompare(b.game.title, 'pl');
}
// Cache search text, filters, sort orders and rendered cards by collection
// identity and language. A language change invalidates the translated markup.
function getCollectionMetadata() {
  if (collectionMetadataCache?.games === games && collectionMetadataCache.language === uiLanguage) {
    return collectionMetadataCache;
  }
  if (collectionMetadataCache && collectionMetadataCache.language !== uiLanguage) {
    detachedGridCards.clear();
  }
  const previousEntries = collectionMetadataCache?.language === uiLanguage
    ? new Map(collectionMetadataCache.entries.map(entry => [entry.game, entry])) : new Map();
  const entries = games.map(game => previousEntries.get(game) ?? ({
    game,
    platforms: gamePlatforms(game.platform),
    searchText: [game.title, game.platform,
      ...(uiLanguage === 'en' ? gamePlatforms(game.platform).map(value => gameLabel('platform', value)) : [])
    ].join(' ').trimEnd().toLocaleLowerCase('pl'),
    coverUrl: game.coverUrl ? safeImageUrl(game.coverUrl) : '',
    card: null
  }));
  const titles = [...new Set(games.map(game => game.title).filter(Boolean))];
  const platforms = [...new Set(entries.flatMap(entry => entry.platforms))]
    .sort((a, b) => a.localeCompare(b, 'pl'));
  collectionMetadataCache = {
    games, entries, platforms, language: uiLanguage,
    sortedEntries: new Map(),
    titleOptions: titles.map(title => `<option value="${esc(title)}"></option>`).join(''),
    platformOptions: `<option value="">${uiText('Wszystkie konsole', 'All consoles')}</option>` + platforms
      .map(platform => `<option value="${esc(platform)}">${esc(gameLabel('platform', platform))}</option>`).join(''),
    doneCount: games.filter(game => game.status === 'Ograna').length
  };
  return collectionMetadataCache;
}
// The checkboxes hold the actual form values. Tabs and chips are views over
// the same inputs, so switching groups preserves every selected platform.
function platformCheckboxes() {
  return [...$('platform').querySelectorAll('input[name="platform"]')];
}
let originalPlatforms = [];
function getSelectedPlatforms() {
  // Retain the saved order for platforms that are still checked. Append
  // newly selected platforms in form order, regardless of tab order.
  const selected = new Set(platformCheckboxes().filter(input => input.checked).map(input => input.value));
  return [...originalPlatforms.filter(value => selected.delete(value)), ...selected];
}
function validatePlatformSelection() {
  const inputs = platformCheckboxes();
  const valid = inputs.some(input => input.checked);
  inputs[0].setCustomValidity(valid ? '' : uiText('Zaznacz przynajmniej jedną konsolę.', 'Select at least one platform.'));
  return valid;
}
// Preserve platforms from imported records even if the form has no preset
// checkbox for them. Clear the previous game's extra options first.
function setPlatformSelection(value) {
  $('platform').querySelector('[data-extra-platforms]')?.remove();
  originalPlatforms = gamePlatforms(value);
  const selected = new Set(originalPlatforms);
  const known = new Set(platformCheckboxes().map(input => input.value));
  const extra = [...selected].filter(platform => !known.has(platform));
  if (extra.length) {
    const group = document.createElement('fieldset');
    group.className = 'platform-group';
    group.dataset.extraPlatforms = 'true';
    const legend = document.createElement('legend');
    group.dataset.platformGroup = 'Inne zapisane konsole';
    legend.textContent = uiText('Inne zapisane konsole', 'Other saved platforms');
    const choices = document.createElement('div');
    choices.className = 'platform-choice-grid';
    extra.forEach(platform => {
      const label = document.createElement('label');
      label.className = 'platform-option';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.name = 'platform';
      input.value = platform;
      const name = document.createElement('span');
      name.textContent = platform;
      label.append(input, name);
      choices.append(label);
    });
    group.append(legend, choices);
    $('platformOptions').append(group);
  }
  platformCheckboxes().forEach(input => { input.checked = selected.has(input.value); });
  validatePlatformSelection();
  const groups = getPlatformGroups();
  rebuildPlatformTabs(groups.find(group => group.inputs.some(input => input.checked))?.name || groups[0]?.name);
  updatePlatformSelectionSummary();
}
// Older HTML can use the original form without the tabs and preview.
const gameFormPresentationAvailable = Boolean($('coverPreview') && $('platformTabs'));
let activePlatformGroup = '';
function getPlatformGroups() {
  return [...$('platformOptions').querySelectorAll('.platform-group')].map(element => {
    const label = element.querySelector('legend').textContent.trim();
    return {
      element,
      name: element.dataset.platformGroup || label,
      label,
      inputs: [...element.querySelectorAll('input[name="platform"]')]
    };
  });
}
// Keep the visible group and ARIA selection in sync. Only the active tab is
// in the normal Tab order, with arrow keys available to move between groups.
function activatePlatformGroup(groupName, { focus = false } = {}) {
  if (!gameFormPresentationAvailable) return;
  const groups = getPlatformGroups();
  const active = groups.find(group => group.name === groupName) || groups[0];
  if (!active) return;
  activePlatformGroup = active.name;
  groups.forEach(group => { group.element.hidden = group !== active; });
  $('platformTabs').querySelectorAll('[role="tab"]').forEach(tab => {
    const selected = tab.dataset.platformGroup === active.name;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focus) tab.focus();
  });
}
function rebuildPlatformTabs(preferredGroup = activePlatformGroup) {
  if (!gameFormPresentationAvailable) return;
  const groups = getPlatformGroups();
  $('platformTabs').replaceChildren();
  groups.forEach((group, index) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'platform-tab';
    tab.id = 'platform-tab-' + index;
    tab.dataset.platformGroup = group.name;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', 'platform-panel-' + index);
    const name = document.createElement('span');
    name.textContent = group.label;
    const count = document.createElement('span');
    count.className = 'platform-tab-count';
    tab.append(name, count);
    $('platformTabs').append(tab);
    group.element.id = 'platform-panel-' + index;
    group.element.setAttribute('role', 'tabpanel');
    group.element.setAttribute('aria-labelledby', tab.id);
  });
  $('platformTabs').hidden = groups.length === 0;
  $('platformOptions').classList.add('platform-tabs-ready');
  activatePlatformGroup(preferredGroup);
}
function updatePlatformSelectionSummary() {
  if (!gameFormPresentationAvailable) return;
  const groups = getPlatformGroups();
  const selected = getSelectedPlatforms();
  $('platformSelectionCount').textContent = uiText('Wybrano ' + selected.length, selected.length + ' selected');
  $('platformTabs').querySelectorAll('[role="tab"]').forEach(tab => {
    const group = groups.find(group => group.name === tab.dataset.platformGroup);
    const count = group?.inputs.filter(input => input.checked).length || 0;
    const badge = tab.querySelector('.platform-tab-count');
    badge.textContent = count ? String(count) : '';
    badge.hidden = count === 0;
  });
  $('selectedPlatforms').replaceChildren();
  const label = document.createElement('span');
  label.className = 'selected-platforms-label';
  label.textContent = uiText('Wybrane:', 'Selected:');
  $('selectedPlatforms').append(label);
  if (!selected.length) {
    const empty = document.createElement('span');
    empty.className = 'selected-platforms-empty';
    empty.textContent = uiText('Zaznacz przynajmniej jedną konsolę', 'Select at least one platform');
    $('selectedPlatforms').append(empty);
    return;
  }
  selected.forEach(platform => {
    const chip = document.createElement('span');
    chip.className = 'selected-platform-chip';
    chip.innerHTML = aeroIcon('check');
    const name = document.createElement('span');
    name.textContent = gameLabel('platform', platform);
    chip.append(name);
    $('selectedPlatforms').append(chip);
  });
}
// Preview state belongs to the current draft. Closing or reopening the form
// cancels timers, detaches image callbacks, and invalidates late results.
let coverPreviewGeneration = 0;
let coverPreviewTimer = null;
let coverPreviewWatchdog = null;
let coverPreviewRequest = null;
let coverPreviewObjectUrl = null;
let coverPreviewActiveUrl = '';
function releaseCoverPreview() {
  clearTimeout(coverPreviewWatchdog);
  coverPreviewWatchdog = null;
  coverPreviewRequest?.abort();
  coverPreviewRequest = null;
  if (coverPreviewObjectUrl) URL.revokeObjectURL(coverPreviewObjectUrl);
  coverPreviewObjectUrl = null;
}
function clearCoverPreview() {
  if (!gameFormPresentationAvailable) return;
  coverPreviewGeneration++;
  clearTimeout(coverPreviewTimer);
  coverPreviewTimer = null;
  coverPreviewActiveUrl = '';
  const image = $('coverPreview');
  image.onload = null;
  image.onerror = null;
  image.removeAttribute('src');
  releaseCoverPreview();
  image.hidden = true;
  bindUiText(image, 'alt', '');
  $('coverPreviewPlaceholder').hidden = false;
  setUiText($('coverPreviewTitle'), 'Twoja okładka', 'Your cover');
  setUiText($('coverPreviewStatus'), 'Podgląd okładki', 'Cover preview');
}

async function requestCoverPreview(url, generation, signal) {
  await ensurePrivateSessionReady(generation);
  if (signal?.aborted) throw staleSessionError();
  const response = await fetch(API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': uiLanguage,
      'X-Savepoint-Upload-Format': 'preview-cover',
    },
    body: JSON.stringify({ action: 'preview-cover', url }),
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
  ensureCurrentSession(generation);
  if (signal?.aborted) throw staleSessionError();
  if (response.status === 401) {
    handleSessionExpired();
    throw staleSessionError();
  }
  if (!response.ok) {
    const payload = await response.json?.().catch(() => null);
    ensureCurrentSession(generation);
    if (payload?.error && (payload.errorDefault || payload.errorEnglish)) {
      throw Object.assign(new Error(payload.error), { payload });
    }
    throw uiError('Nie udało się wczytać okładki', 'Could not load the cover');
  }
  const type = response.headers.get('Content-Type')?.split(';')[0].trim();
  const maxBytes = 5 * 1024 * 1024;
  if (!/^image\/(?:jpeg|png|gif|webp|avif)$/i.test(type ?? '')
      || Number(response.headers.get('Content-Length')) > maxBytes) {
    throw new Error('Cover preview unavailable');
  }
  const blob = await response.blob();
  ensureCurrentSession(generation);
  if (signal?.aborted || privacySuspended) throw staleSessionError();
  if (!blob.size || blob.size > maxBytes) throw new Error('Invalid cover preview');
  return blob;
}
function updateCoverSearchLinks() {
  const query = $('title').value.trim();
  const coverSearch = $('coverSearch');
  if (coverSearch) {
    coverSearch.href = 'https://www.thecoverproject.net/view.php?searchstring=' + encodeURIComponent(query);
    if (coverSearch.style) coverSearch.style.opacity = query ? '1' : '.65';
  }
  const googleSearch = $('googleCoverSearch');
  if (googleSearch) {
    googleSearch.href = 'https://www.google.com/search?udm=2&q=' + encodeURIComponent(query ? query + ' game cover' : 'video game cover');
  }
}

let aiCoverSearchRequest = null;
function clearAiCoverSearch() {
  const request = aiCoverSearchRequest;
  aiCoverSearchRequest = null;
  request?.controller?.abort();
  const button = $('aiCoverSearch');
  if (button) button.disabled = false;
  setUiText($('aiCoverSearchStatus'), '');
}
function setAiCoverSearchVisible(visible) {
  clearAiCoverSearch();
  const controls = $('aiCoverSearchControls');
  if (controls) controls.hidden = !visible;
}
async function searchGameCover() {
  const button = $('aiCoverSearch');
  const status = $('aiCoverSearchStatus');
  const backdrop = $('modalBackdrop');
  if (!button || button.disabled || !backdrop.classList.contains('open') || !privateViewUsable()) return;

  const draftId = $('gameId').value;
  const titleInput = $('title');
  const coverInput = $('coverUrl');
  const titleValue = titleInput.value;
  const title = titleValue.trim();
  const selectedPlatforms = getSelectedPlatforms();
  const coverValue = coverInput.value;
  if (!title) {
    setUiText(status, 'Wpisz tytuł gry, aby wyszukać okładkę.', 'Enter a game title to search for a cover.');
    titleInput.focus();
    return;
  }
  if (!selectedPlatforms.length) {
    setUiText(status, 'Wybierz przynajmniej jedną konsolę.', 'Select at least one platform.');
    getPlatformGroups().find(group => !group.element.hidden)?.inputs[0]?.focus();
    return;
  }
  // Imported platform labels remain on the game. The cover endpoint accepts
  // only preset platforms that its providers can use for matching.
  const platforms = platformCheckboxes().filter(input =>
    input.checked && input.value !== 'Inna' && !input.closest('[data-extra-platforms]')
  ).map(input => input.value);
  if (!platforms.length) {
    setUiText(status, 'Wybierz platformę obsługiwaną przez wyszukiwanie okładek.',
      'Select a platform supported by cover search.');
    return;
  }

  const generation = sessionGeneration;
  const request = { controller: typeof AbortController === 'function' ? new AbortController() : null };
  aiCoverSearchRequest = request;
  button.disabled = true;
  setUiText(status, 'Szukam okładki…', 'Searching for a cover…');
  const discardStaleReply = () => {
    if (aiCoverSearchRequest !== request) return true;
    if (generation === sessionGeneration && authenticated && !logoutPending && !privacySuspended
        && backdrop.classList.contains('open') && $('gameId').value === draftId
        && titleInput.value === titleValue && coverInput.value === coverValue
        && getSelectedPlatforms().join('\n') === selectedPlatforms.join('\n')) return false;
    clearAiCoverSearch();
    return true;
  };
  try {
    const result = await apiRequest('POST', { action: 'ai-cover-search', title, platforms }, generation,
      { abortableAiRequest: true, signal: request.controller?.signal });
    if (discardStaleReply()) return;
    const coverUrl = typeof result.coverUrl === 'string' ? result.coverUrl.trim() : '';
    if (!coverUrl) {
      if (result.coverSearch === 'unavailable') {
        setUiText(status, 'Wyszukiwanie okładek jest chwilowo niedostępne.', 'Cover search is temporarily unavailable.');
      } else {
        setUiText(status, 'Nie znaleziono pasującej okładki.', 'No matching cover was found.');
      }
      return;
    }
    const url = new URL(coverUrl);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid cover URL');
    coverInput.value = url.href;
    coverInput.setCustomValidity('');
    updateCoverPreview(true);
    setUiText(status, 'Znaleziono okładkę.', 'Cover found.');
  } catch (error) {
    if (discardStaleReply() || ignoredSessionError(error)) return;
    const messages = error?.payload?.errorDefault || error?.payload?.errorEnglish
      ? uiErrorText(error)
      : ['Nie udało się wyszukać okładki. Spróbuj ponownie.', 'Could not search for a cover. Try again.'];
    if (error.retrySeconds) {
      messages[0] += ` Spróbuj ponownie za ${error.retrySeconds} s.`;
      messages[1] += ` Try again in ${error.retrySeconds} s.`;
    }
    setUiText(status, ...messages);
  } finally {
    if (aiCoverSearchRequest === request) {
      aiCoverSearchRequest = null;
      button.disabled = false;
    }
  }
}

function updateCoverPreviewTitle() {
  if (!gameFormPresentationAvailable) return;
  const title = $('title').value.trim();
  setUiText($('coverPreviewTitle'), title || 'Twoja okładka', title || 'Your cover');
  if (!$('coverPreview').hidden) {
    bindUiText($('coverPreview'), 'alt',
      title ? 'Okładka gry ' + title : 'Podgląd okładki',
      title ? 'Game cover for ' + title : 'Cover preview');
  }
}
// Debounce typing. Reuse the saved endpoint for an unchanged cover and use
// the authenticated preview endpoint to load a draft into a local blob.
function updateCoverPreview(immediate = false) {
  if (!gameFormPresentationAvailable) return;
  const open = !logoutPending && $('modalBackdrop').classList.contains('open');
  const value = $('coverUrl').value.trim();
  const url = value ? safeImageUrl(value) : '';
  if (immediate && open && url && !coverPreviewTimer && coverPreviewActiveUrl === url) {
    updateCoverPreviewTitle();
    return;
  }
  clearCoverPreview();
  if (!open) return;
  updateCoverPreviewTitle();
  if (!value) {
    setUiText($('coverPreviewStatus'), 'Wklej adres okładki', 'Paste a cover URL');
    return;
  }
  if (!url) {
    setUiText($('coverPreviewStatus'), 'Wpisz poprawny adres okładki', 'Enter a valid cover URL');
    return;
  }
  coverPreviewActiveUrl = url;
  const generation = coverPreviewGeneration;
  const session = sessionGeneration;
  const isCurrent = () => generation === coverPreviewGeneration && session === sessionGeneration &&
    !logoutPending && !privacySuspended && $('modalBackdrop').classList.contains('open') &&
    safeImageUrl($('coverUrl').value.trim()) === url;
  const image = $('coverPreview');
  const placeholder = $('coverPreviewPlaceholder');
  let failed = false;
  const showFailure = error => {
    if (!isCurrent() || failed) return;
    failed = true;
    coverPreviewActiveUrl = '';
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    releaseCoverPreview();
    image.hidden = true;
    placeholder.hidden = false;
    const message = error?.payload || error?.englishMessage ? uiErrorText(error)
      : ['Nie udało się wczytać okładki', 'Could not load the cover'];
    setUiText($('coverPreviewStatus'), ...message);
  };
  const saved = games.find(game => String(game.id) === $('gameId').value && safeImageUrl(game.coverUrl) === url);
  const savedSource = saved ? localCoverUrl(saved.id, coverRevision(saved)) : '';
  const load = async (useSaved = true) => {
    coverPreviewTimer = null;
    if (!isCurrent()) return;
    coverPreviewWatchdog = setTimeout(showFailure, COVER_LOAD_TIMEOUT);
    try {
      let source = useSaved && savedSource;
      if (!source) {
        coverPreviewRequest = typeof AbortController === 'function' ? new AbortController() : null;
        const blob = await requestCoverPreview(url, session, coverPreviewRequest?.signal);
        if (!isCurrent() || failed) return;
        source = coverPreviewObjectUrl = URL.createObjectURL(blob);
        coverPreviewRequest = null;
      }
      image.onload = () => {
        if (!isCurrent() || failed) return;
        clearTimeout(coverPreviewWatchdog);
        coverPreviewWatchdog = null;
        image.onload = null;
        image.hidden = false;
        placeholder.hidden = true;
        setUiText($('coverPreviewStatus'), 'Podgląd okładki', 'Cover preview');
        updateCoverPreviewTitle();
      };
      // An image element hides the HTTP error. Ask the authenticated preview
      // endpoint once for the specific reason if a saved source fails.
      image.onerror = source === savedSource ? () => {
        if (!isCurrent() || failed) return;
        image.onerror = image.onload = null;
        image.hidden = true;
        placeholder.hidden = false;
        image.removeAttribute('src');
        clearTimeout(coverPreviewWatchdog);
        coverPreviewTimer = setTimeout(() => load(false), 200);
      } : showFailure;
      image.referrerPolicy = 'no-referrer';
      image.src = source;
    } catch (error) { showFailure(error); }
  };
  setUiText($('coverPreviewStatus'), 'Wczytuję okładkę…', 'Loading cover…');
  if (immediate) load();
  else coverPreviewTimer = setTimeout(() => load(), 200);
}
// Wire the optional controls. Reveal a hidden platform group when native form
// validation needs to focus one of its checkboxes.
function initializeGameFormPresentation() {
  if (!gameFormPresentationAvailable) return;
  $('platformTabs').addEventListener('click', event => {
    const tab = event.target.closest('[role="tab"]');
    if (!tab || !$('platformTabs').contains(tab)) return;
    activatePlatformGroup(tab.dataset.platformGroup);
  });
  $('platformTabs').addEventListener('keydown', event => {
    const tabs = [...$('platformTabs').querySelectorAll('[role="tab"]')];
    const current = event.target.closest('[role="tab"]');
    if (!current || !tabs.includes(current)) return;
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const index = tabs.indexOf(current);
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 :
      (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    activatePlatformGroup(tabs[target].dataset.platformGroup, { focus: true });
  });
  $('platform').addEventListener('change', () => {
    validatePlatformSelection();
    updatePlatformSelectionSummary();
  });
  $('gameForm').addEventListener('invalid', event => {
    if (event.target.name !== 'platform') return;
    const group = getPlatformGroups().find(group => group.inputs.includes(event.target));
    if (group) activatePlatformGroup(group.name);
  }, true);
  $('coverUrl').addEventListener('input', () => updateCoverPreview());
  $('coverUrl').addEventListener('change', () => updateCoverPreview(true));
}
// Both layouts send saved cover requests to the authenticated image endpoint.
function renderGameCover({ game, coverUrl }, title = esc(game.title), id = esc(game.id)) {
  return coverUrl && localCoverUrl(game.id)
    ? `<img class="cover-image" data-cover-id="${id}"` +
      ` alt="${uiText('Okładka gry', 'Game cover for')} ${title}" loading="lazy" referrerpolicy="no-referrer">`
    : `<div class="cover-title">${title}</div>`;
}

// Escape record values in both text and attributes. Card actions use data
// attributes so the grid can handle them after replacing its contents.
function renderGameCard(entry) {
  const { game, platforms } = entry;
  const title = esc(game.title);
  const id = esc(game.id);
  const editionIcon = game.edition === 'Fizyczne i cyfrowe'
    ? `<span class="edition-icons" aria-hidden="true">${aeroIcon('disc-3')}${aeroIcon('download')}</span>`
    : aeroIcon(game.edition === 'Cyfrowe' ? 'download' : 'disc-3');
  const cover = renderGameCover(entry, title, id);
  const completed = game.status === 'Ograna';
  const inProgress = game.status === 'W trakcie';
  const statusClass = completed ? 'ograna' : inProgress ? 'w-trakcie' : '';
  const statusIcon = aeroIcon(completed ? 'check' : inProgress ? 'play' : 'circle');
  const statusLabel = esc(gameLabel('status', game.status || 'Do ogrania'));
  const platformChips = platforms
    .map(platform => `<span class="platform platform-chip">${esc(gameLabel('platform', platform))}</span>`)
    .join('');
  const editLabel = uiText('Edytuj', 'Edit') + ' ' + title;
  const deleteLabel = uiText('Usuń', 'Delete') + ' ' + title;
  const editButton = `<button type="button" class="icon-btn" title="${editLabel}" aria-label="${editLabel}"` +
    ` data-game-action="edit" data-game-id="${id}">${aeroIcon('pencil')}</button>`;
  const deleteButton = `<button type="button" class="icon-btn" title="${deleteLabel}" aria-label="${deleteLabel}"` +
    ` data-game-action="delete" data-game-id="${id}">${aeroIcon('trash-2')}</button>`;

  return '<article class="game-card">' +
    `<h3 class="game-title" title="${title}">${title}</h3>` +
    `<div class="cover">
    ${cover}
    <label class="bulk-card-select" hidden><input type="checkbox" data-bulk-game="${id}" aria-label="${uiText('Zaznacz', 'Select')} ${title}"></label>
    </div>
    <div class="card-body">
    <div class="edition-meta">${editionIcon}<span>${esc(gameLabel('edition', game.edition || 'Fizyczne'))}</span></div>
    <div class="game-meta">${platformChips}</div>
    <div class="card-bottom"><span class="status ${statusClass}">${statusIcon}${statusLabel}</span>
    <div class="card-menu">${editButton}
    ${deleteButton}</div></div></div></article>`;
}
function is3dTheme() {
  return document.documentElement.dataset.theme === '3d';
}

function destroyCoverflow() {
  coverflow?.destroy();
  coverflow = null;
}

function refreshCoverflowTheme() {
  if (!$('appShell').hidden && privateViewUsable()) render();
}

// Return true while the 3D view owns the grid, including during module load.
// A failed import lets render() fall back to ordinary cards.
function renderCoverflow(grid, list, platform, platforms) {
  if (!list.length || coverflowUnavailable) {
    destroyCoverflow();
    return false;
  }
  if (!coverflowModule) {
    if (!coverflowLoading) {
      coverflowLoading = true;
      import('./theme-3d.mjs?v=20261223-audit-fixes').then(module => {
        coverflowModule = module;
      }, () => {
        coverflowUnavailable = true;
      }).finally(() => {
        coverflowLoading = false;
        if (is3dTheme()) refreshCoverflowTheme();
      });
    }
    if (!grid.firstElementChild) {
      grid.innerHTML = `<div class="empty" role="status">${uiText('Wczytuję widok 3D…', 'Loading 3D view…')}</div>`;
    }
    return true;
  }
  coverflow ??= coverflowModule.createCoverflow({
    grid, renderCover: renderGameCover, uiText, gameLabel, icon: aeroIcon,
    getPlatformGroups, privateViewUsable,
    trackCoverImages() {
      trackCoverImages();
      collectionActions?.refreshCards([]);
    },
    setPlatformFilter(platform) {
      $('platformFilter').value = platform;
      render();
    }
  });
  coverflow.update(list, platform, platforms);
  return true;
}

// Preserve the built-in options and add exact filters for imported values.
function updateCustomFilters(records) {
  for (const field of ['status', 'edition']) {
    const select = $(field + 'Filter');
    const previous = select.value;
    const known = new Set();
    for (const option of select.querySelectorAll('option')) {
      if (option.dataset.importFilter) option.remove();
      else known.add(option.value);
    }
    const extra = new Set();
    for (const game of records) {
      if (game[field] && !known.has(game[field])) extra.add(game[field]);
    }
    for (const value of [...extra].sort((a, b) => a.localeCompare(b, 'pl'))) {
      const option = document.createElement('option');
      option.dataset.importFilter = 'true';
      option.value = value;
      option.textContent = value;
      select.append(option);
    }
    select.value = known.has(previous) || extra.has(previous) ? previous : '';
  }
}

// Refresh summaries and filter options when the collection or language
// changes. Build the visible grid from the current query and cached cards.
function render() {
  const version = ++gridRenderVersion;
  const wasRendering = gridRenderPending;
  gridRenderPending = false;
  const query = $('search').value.toLocaleLowerCase('pl');
  const platformSelect = $('platformFilter');
  const sort = $('sort').value;
  const collection = getCollectionMetadata();
  const largeGrid = collection.entries.length > LARGE_GRID_SIZE && typeof requestAnimationFrame === 'function';
  scheduleCoverBackups(collection);
  if (renderedCollectionMetadata !== collection) {
    $('gameTitleSuggestions').innerHTML = collection.titleOptions;
    const oldPlatform = platformSelect.value;
    platformSelect.innerHTML = collection.platformOptions;
    platformSelect.value = collection.platforms.includes(oldPlatform) ? oldPlatform : '';
    updateCustomFilters(games);
    const total = games.length;
    $('statTotal').innerHTML = `${total} <small>${gameUnit(total)}</small>`;
    $('statPlatforms').textContent = collection.platforms.length;
    $('statDone').innerHTML = `${collection.doneCount} <small>${gameUnit(collection.doneCount)}</small>`;
    renderedCollectionMetadata = collection;
  }
  const platformFilter = platformSelect.value;
  const editionFilter = $('editionFilter').value;
  const statusFilter = $('statusFilter').value;
  const sortedEntries = collection.sortedEntries.get(sort);
  const list = (sortedEntries ?? collection.entries).filter(entry =>
    (!query || entry.searchText.includes(query)) &&
    (!platformFilter || entry.platforms.includes(platformFilter)) &&
    (!editionFilter || (entry.game.edition || 'Fizyczne') === editionFilter ||
      (entry.game.edition === 'Fizyczne i cyfrowe' && ['Fizyczne', 'Cyfrowe'].includes(editionFilter))) &&
    (!statusFilter || entry.game.status === statusFilter));
  if (!sortedEntries && (sort === 'title' || sort === 'newest')) {
    if (sort === 'title') list.sort(compareGameTitles);
    else list.sort((a, b) => (b.game.createdAt || 0) - (a.game.createdAt || 0));

    // Reuse the complete order without sorting hidden games on a narrow search.
    if (list.length === collection.entries.length) collection.sortedEntries.set(sort, list);
  }
  const resultUnit = gameUnit(list.length).toUpperCase();
  $('count').textContent = `${list.length} ${resultUnit}`;
  collectionActions?.setEntries(list);
  const grid = $('grid');

  // Keep a bounded cache of cards hidden by filters. Set iteration evicts
  // the oldest detached cards first when the collection is large.
  function retainDetachedCards(visibleEntries) {
    const visible = new Set(visibleEntries);
    if (!largeGrid) {
      if (detachedGridCards.size) {
        for (const entry of detachedGridCards) {
          if (!visible.has(entry)) entry.card = null;
        }
        detachedGridCards.clear();
      }
      return;
    }
    for (const entry of visible) detachedGridCards.delete(entry);
    const previous = renderedGridEntries ?? [];
    for (let index = previous.length - 1; index >= 0; index--) {
      const entry = previous[index];
      if (entry.card && !visible.has(entry)) detachedGridCards.add(entry);
    }
    for (const entry of detachedGridCards) {
      if (detachedGridCards.size <= MAX_DETACHED_GRID_CARDS) break;
      entry.card = null;
      detachedGridCards.delete(entry);
    }
  }
  if (is3dTheme() && renderCoverflow(grid, list, platformFilter, collection.platforms)) {
    retainDetachedCards([]);
    renderedEmptyState = '';
    renderedGridEntries = null;
    return;
  }
  if (!list.length) {
    retainDetachedCards([]);
    renderedGridEntries = null;
    const isEmpty = !games.length;
    const emptyState = `${uiLanguage}:${isEmpty}`;
    if (renderedEmptyState === emptyState) return;
    renderedEmptyState = emptyState;
    const title = isEmpty ? uiText('Twoja kolekcja zaczyna się tutaj', 'Your collection starts here')
      : uiText('Nie znaleziono gier', 'No games found');
    const message = isEmpty
      ? uiText('Dodaj pierwszą grę i miej wszystkie swoje zakupy na konsole pod ręką.',
        'Add your first game and keep your console collection in one place.')
      : uiText('Zmień wyszukiwanie lub filtry, aby zobaczyć więcej wyników.',
        'Change your search or filters to see more results.');
    const addFirstGame = isEmpty
      ? `<button type="button" class="primary" data-action="add-first">${aeroIcon('plus')}${uiText('Dodaj pierwszą grę', 'Add your first game')}</button>`
      : '';
    grid.innerHTML = `<div class="empty"><div class="empty-icon">${aeroIcon(isEmpty ? 'library-big' : 'search-x')}</div>
      <h2>${title}</h2>
      <p>${message}</p>
      ${addFirstGame}</div>`;
    trackCoverImages();
    collectionActions?.refreshCards([]);
    return;
  }
  renderedEmptyState = '';
  const previous = renderedGridEntries;
  if (!wasRendering && previous?.length === list.length && list.every((entry, index) => entry === previous[index])) return;
  retainDetachedCards(list);
  renderedGridEntries = list;
  const wanted = new Set(list.map(entry => entry.card).filter(Boolean));
  for (const child of [...grid.children]) if (!wanted.has(child)) child.remove();

  // A new render or a session lock invalidates any queued animation frame.
  function mountCards(start) {
    if (version !== gridRenderVersion || logoutPending) return;
    if (privacySuspended) {
      gridRenderPending = true;
      return;
    }
    const end = largeGrid ? Math.min(start + GRID_BATCH_SIZE, list.length) : list.length;
    const changed = [];
    for (let index = start; index < end; index++) {
      const entry = list[index];
      if (!entry.card) {
        const container = document.createElement('div');
        container.innerHTML = renderGameCard(entry);
        entry.card = container.firstElementChild;
      }
      const current = grid.children[index] ?? null;
      if (current !== entry.card) {
        if (entry.card.parentElement !== grid) changed.push(entry.card);
        grid.insertBefore(entry.card, current);
      }
    }
    if (largeGrid) trackCoverImages(changed, start === 0);
    else trackCoverImages();
    collectionActions?.refreshCards(changed);
    gridRenderPending = end < list.length;
    if (gridRenderPending) requestAnimationFrame(() => mountCards(end));
  }
  mountCards(0);
}
// Reference only known SVG symbols from the page's icon sprite.
const AERO_ICON_NAMES = new Set([
  'library-big', 'gamepad-2', 'circle-check', 'plus', 'search', 'pencil', 'trash-2',
  'disc-3', 'download', 'upload', 'log-out', 'external-link', 'x', 'check',
  'triangle-alert', 'search-x', 'circle', 'play', 'eye', 'eye-off', 'menu', 'chevron-down'
]);
function aeroIcon(name) {
  if (!AERO_ICON_NAMES.has(name)) return '';
  return '<svg class="ui-icon" aria-hidden="true" focusable="false"><use href="#ui-icon-' + name + '"></use></svg>';
}
// The configured API supplies the active challenge. A separate generation
// invalidates old widget callbacks each time the login screen is reset.
let captchaChallenge = null;
let captchaSolution = null;
let captchaSolvePromise = null;
let captchaGeneration = 0;
let turnstileScriptPromise = null;
let turnstileWidgetId = null;
let turnstileWaitTimer = null;

function stopTurnstileWait() {
  if (turnstileWaitTimer !== null) clearTimeout(turnstileWaitTimer);
  turnstileWaitTimer = null;
}

function clearCaptchaWidget() {
  stopTurnstileWait();
  if (turnstileWidgetId !== null && window.turnstile) {
    try { window.turnstile.remove(turnstileWidgetId); } catch {}
  }
  turnstileWidgetId = null;
  $('captchaWidget').replaceChildren();
}

// Share the script load between callers and release failed loads for retry.
function loadTurnstileApi() {
  if (window.turnstile) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;
  turnstileScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.dataset.turnstileApi = 'true';
    const finish = error => {
      clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
      if (error) {
        turnstileScriptPromise = null;
        script.remove();
        reject(error);
      } else resolve();
    };
    const timer = setTimeout(() => finish(uiError(
      'Weryfikacja nie załadowała się na czas. Spróbuj ponownie.',
      'Verification did not load in time. Try again.')), 15000);
    script.onload = () => {
      finish(window.turnstile ? null : uiError('Nie udało się uruchomić weryfikacji Turnstile.',
        'Could not start Turnstile verification.'));
    };
    script.onerror = () => finish(uiError('Nie udało się załadować weryfikacji. Sprawdź połączenie i spróbuj ponownie.',
      'Could not load verification. Check your connection and try again.'));
    document.head.append(script);
  });
  return turnstileScriptPromise;
}

function hasCaptchaChallenge(challenge) {
  return challenge?.provider === 'turnstile'
    ? typeof challenge.siteKey === 'string' && challenge.siteKey.length > 0
    : typeof challenge?.nonce === 'string' && challenge.nonce.length > 0;
}

// Older API responses can carry a proof-of-work nonce. Yield between bounded
// batches of hashes to keep the form responsive while solving the challenge.
async function solveAutomaticCaptcha(challenge) {
  if (!globalThis.crypto?.subtle || !globalThis.TextEncoder) {
    throw uiError('Automatyczna weryfikacja wymaga aktualnej przeglądarki i połączenia HTTPS.',
      'Automatic verification requires an up-to-date browser and an HTTPS connection.');
  }
  const difficulty = Math.max(1, Math.min(4, Number(challenge.difficulty) || 3));
  const encoder = new TextEncoder();
  const maxAttempts = 2000000;
  const batchSize = 128;
  const fullZeroBytes = Math.floor(difficulty / 2);
  const needsZeroNibble = difficulty % 2 === 1;
  for (let batchStart = 0; batchStart < maxAttempts; batchStart += batchSize) {
    const batchLength = Math.min(batchSize, maxAttempts - batchStart);
    const candidates = Array.from({ length: batchLength }, (_, index) => {
      const counter = batchStart + index;
      return { counter, data: encoder.encode(`${challenge.nonce}:${counter}`) };
    });
    const digests = await Promise.all(candidates.map(candidate =>
      crypto.subtle.digest('SHA-256', candidate.data)
    ));
    for (let index = 0; index < digests.length; index++) {
      const digest = new Uint8Array(digests[index]);
      let matches = true;
      for (let byte = 0; byte < fullZeroBytes; byte++) {
        if (digest[byte] !== 0) { matches = false; break; }
      }
      if (matches && needsZeroNibble && (digest[fullZeroBytes] & 0xf0) !== 0) matches = false;
      if (matches) return String(candidates[index].counter);
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  throw uiError('Nie udało się przygotować automatycznej weryfikacji. Odśwież stronę.',
    'Could not prepare automatic verification. Reload the page.');
}
// Keep submit disabled until the current challenge produces a usable answer.
// Turnstile expiry clears the token so it cannot be reused by a later attempt.
function prepareCaptcha(challenge) {
  const isTurnstile = challenge?.provider === 'turnstile';
  if (!hasCaptchaChallenge(challenge)) {
    $('loginButton').disabled = true;
    setUiText($('captchaStatus'), 'Brak danych weryfikacji. Odśwież stronę.',
      'Verification details are missing. Reload the page.');
    $('retryConnection').hidden = false;
    return;
  }
  const generation = ++captchaGeneration;
  clearCaptchaWidget();
  captchaChallenge = challenge;
  captchaSolution = null;
  setUiText($('authIntro'),
    isTurnstile ? 'Wpisz dane konta i potwierdź weryfikację, jeśli zostaniesz o to poproszony.'
      : 'Wpisz dane konta. Automatyczna kontrola antybotowa działa w tle.',
    isTurnstile ? 'Enter your account details and complete verification if prompted.'
      : 'Enter your account details. Bot verification runs in the background.');
  $('loginButton').disabled = true;
  setUiText($('loginButton'), 'Sprawdzam zabezpieczenie…', 'Verifying…');
  $('retryConnection').hidden = true;
  setUiText($('captchaStatus'), 'Trwa automatyczna weryfikacja zabezpieczenia…', 'Running automatic verification…');
  if (isTurnstile) {
    captchaSolvePromise = null;
    loadTurnstileApi().then(() => {
      if (generation !== captchaGeneration) return;
      // A stalled widget must offer a retry. Leave any ongoing or manual
      // verification available until the user actually chooses to retry.
      const showRetry = () => {
        if (generation !== captchaGeneration) return;
        stopTurnstileWait();
        setUiText($('captchaStatus'), 'Weryfikacja trwa dłużej niż zwykle. Możesz zaczekać lub spróbować ponownie.',
          'Verification is taking longer than usual. You can wait or try again.');
        $('retryConnection').hidden = false;
      };
      const startWaitTimer = () => {
        stopTurnstileWait();
        turnstileWaitTimer = setTimeout(showRetry, 25000);
      };
      setUiText($('captchaStatus'), 'Potwierdź weryfikację zabezpieczenia.', 'Complete the security check.');
      startWaitTimer();
      turnstileWidgetId = window.turnstile.render('#captchaWidget', {
        sitekey: challenge.siteKey,
        action: 'login',
        theme: is3dTheme() || document.documentElement.dataset.theme === 'grid' ? 'dark' : 'auto',
        language: uiLanguage,
        callback: token => {
          if (generation !== captchaGeneration) return;
          stopTurnstileWait();
          captchaSolution = token;
          setUiText($('captchaStatus'), 'Weryfikacja gotowa.', 'Verification complete.');
          $('loginButton').disabled = false;
          setUiText($('loginButton'), 'Zaloguj się', 'Sign in');
          $('retryConnection').hidden = true;
        },
        'expired-callback': () => {
          if (generation !== captchaGeneration) return;
          captchaSolution = null;
          setUiText($('captchaStatus'), 'Weryfikacja wygasła. Rozwiąż ją ponownie.',
            'Verification expired. Complete it again.');
          $('loginButton').disabled = true;
          setUiText($('loginButton'), 'Sprawdzam zabezpieczenie…', 'Verifying…');
          startWaitTimer();
          try { window.turnstile.reset(turnstileWidgetId); } catch {}
        },
        'error-callback': () => {
          if (generation !== captchaGeneration) return;
          stopTurnstileWait();
          captchaSolution = null;
          setUiText($('captchaStatus'), 'Weryfikacja jest chwilowo niedostępna.', 'Verification is temporarily unavailable.');
          $('loginButton').disabled = true;
          $('retryConnection').hidden = false;
        },
        'timeout-callback': showRetry
      });
    }).catch(error => {
      if (generation !== captchaGeneration) return;
      stopTurnstileWait();
      setUiText($('captchaStatus'), ...uiErrorText(error));
      $('retryConnection').hidden = false;
    });
    return;
  }
  captchaSolvePromise = solveAutomaticCaptcha(challenge).then(solution => {
    if (generation === captchaGeneration) {
      captchaSolution = solution;
      setUiText($('captchaStatus'), 'Automatyczna weryfikacja gotowa.', 'Automatic verification complete.');
      $('loginButton').disabled = false;
      setUiText($('loginButton'), 'Zaloguj się', 'Sign in');
      $('retryConnection').hidden = true;
    }
    return solution;
  }).catch(error => {
    if (generation === captchaGeneration) {
      setUiText($('captchaStatus'), ...uiErrorText(error));
      $('loginButton').disabled = true;
      setUiText($('loginButton'), 'Zaloguj się', 'Sign in');
      $('retryConnection').hidden = false;
    }
    return null;
  });
}
// Keep the optional visibility control and its accessible state in sync.
function setLoginPasswordVisibility(visible) {
  $('loginPassword').type = visible ? 'text' : 'password';
  const button = $('toggleLoginPassword');
  if (!button) return;
  button.setAttribute('aria-pressed', String(visible));
  bindUiText(button, 'aria-label', visible ? 'Ukryj hasło' : 'Pokaż hasło',
    visible ? 'Hide password' : 'Show password');
  const icon = button.querySelector('use');
  if (icon) icon.setAttribute('href', visible ? '#ui-icon-eye-off' : '#ui-icon-eye');
  else setUiText(button, visible ? 'Ukryj' : 'Pokaż', visible ? 'Hide' : 'Show');
}
function clearLoginPassword() {
  $('loginPassword').value = '';
  setLoginPasswordVisibility(false);
}
function initializeLoginPresentation() {
  const button = $('toggleLoginPassword');
  if (!button) return;
  setLoginPasswordVisibility(false);
  button.addEventListener('click', () => setLoginPasswordVisibility($('loginPassword').type === 'password'));
}
// The action menu is a keyboard-accessible disclosure over existing buttons.
// Restore focus only while the user can still interact with the collection.
function closeAppMenu(restoreFocus = false) {
  const menu = $('appMenu'), toggle = $('appMenuToggle');
  if (!menu || !toggle) return;
  const wasOpen = !menu.hidden;
  menu.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');
  if (restoreFocus && wasOpen && !$('appShell').hidden && !logoutPending) toggle.focus();
}
function setAppMenuOpen(open) {
  const menu = $('appMenu'), toggle = $('appMenuToggle');
  if (!menu || !toggle) return;
  if (!open || $('appShell').hidden || logoutPending || !authenticated) { closeAppMenu(); return; }
  menu.hidden = false;
  toggle.setAttribute('aria-expanded', 'true');
}
// Arrow navigation visits menu actions and category summaries. Native fields
// inside a category retain their own arrow, Home and End behavior.
function appMenuNavigationItems(menu) {
  return Array.from(menu.querySelectorAll('button.app-menu-item, summary'))
    .filter(item => !item.disabled && !item.closest('[hidden]'));
}
function handleAppMenuKeydown(event) {
  const container = $('appMenuContainer'), menu = $('appMenu'), toggle = $('appMenuToggle');
  if (!container || !menu || !toggle || privacySuspended || $('appShell')?.hidden) return false;
  const target = document.activeElement;
  if (event.key === 'Escape' && !menu.hidden) {
    event.preventDefault();
    closeAppMenu(true);
    return true;
  }
  if (target === toggle && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault();
    setAppMenuOpen(true);
    const items = appMenuNavigationItems(menu);
    if (!menu.hidden && items.length) items[event.key === 'ArrowDown' ? 0 : items.length - 1].focus();
    return true;
  }
  if (!menu.hidden && menu.contains(target) && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    if (target?.closest?.('input, select, textarea, .theme-menu-settings')) return false;
    const items = appMenuNavigationItems(menu);
    if (!items.length) return false;
    event.preventDefault();
    const current = items.indexOf(target);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next].focus();
    return true;
  }
  return false;
}
function initializeAppMenu() {
  const container = $('appMenuContainer'), menu = $('appMenu'), toggle = $('appMenuToggle');
  if (!container || !menu || !toggle || container.dataset.menuInitialized === 'true') return;
  container.dataset.menuInitialized = 'true';
  closeAppMenu();
  toggle.addEventListener('click', () => setAppMenuOpen(menu.hidden));
  // Capture closes the disclosure before the unchanged import/export/logout
  // handlers run. In particular the file picker keeps the original user gesture.
  menu.addEventListener('click', event => {
    if (event.target?.closest?.('button.app-menu-item')) closeAppMenu(true);
  }, true);
  // Clicking labels or other non-focusable areas inside the menu blurs the
  // currently focused control before click can activate the target input.
  let pointerInside = false;
  const trackPointer = event => {
    const node = event?.target?.nodeType === 1 ? event.target : event?.target?.parentElement;
    pointerInside = Boolean(node && container.contains(node));
  };
  const clearPointer = event => {
    if (event?.type === 'pointerup' && event.pointerType === 'touch') return;
    pointerInside = false;
  };
  document.addEventListener('pointerdown', trackPointer, true);
  document.addEventListener('mousedown', trackPointer, true);
  document.addEventListener('touchstart', trackPointer, true);
  document.addEventListener('pointerup', clearPointer, true);
  document.addEventListener('mouseup', clearPointer, true);
  document.addEventListener('pointercancel', clearPointer, true);
  addEventListener('blur', clearPointer);
  container.addEventListener('focusout', event => {
    // Native color/select popups and pointer presses inside the menu can blur
    // the active element temporarily with no relatedTarget. An outside click or
    // Tab to another element still closes the menu.
    if (!event.relatedTarget && (pointerInside || event.target?.matches?.('input, select, textarea'))) return;
    if (!container.contains(event.relatedTarget)) closeAppMenu();
  });
  document.addEventListener('click', event => {
    pointerInside = false;
    if (!container.contains(event.target)) closeAppMenu();
  });
}
// A fresh login screen starts with its previous challenge discarded.
function showLogin() {
  closeAppMenu();
  setLoginPasswordVisibility(false);
  clearSessionCaptcha();
  $('appShell').hidden = true;
  $('authScreen').hidden = false;
  setUiText($('authTitle'), 'Zaloguj się', 'Sign in');
  setUiText($('authIntro'), 'Wpisz dane konta. Automatyczna kontrola antybotowa działa w tle.',
    'Enter your account details. Bot verification runs in the background.');
  $('loginForm').hidden = false;
  $('websiteField').value = '';
  setUiText($('authMessage'), '');
  $('retryConnection').hidden = true;
  $('loginButton').disabled = true;
  setUiText($('loginButton'), 'Sprawdzam zabezpieczenie…', 'Verifying…');
  setUiText($('captchaStatus'), 'Przygotowuję automatyczną weryfikację…', 'Preparing automatic verification…');
  $('loginUsername').focus();
}
function showConnectionError(message, english) {
  closeAppMenu();
  setLoginPasswordVisibility(false);
  clearSessionCaptcha();
  $('loginButton').disabled = true;
  $('appShell').hidden = true;
  $('authScreen').hidden = false;
  setUiText($('authTitle'), 'Brak połączenia z aplikacją', 'Could not connect to the application');
  setUiText($('authIntro'), '');
  $('loginForm').hidden = true;
  setUiText($('authMessage'), message, english);
  $('retryConnection').hidden = false;
}
// Logout and expiry clear collection records, rendered cards, form drafts,
// search options, and previews. Cancel view timers and image work as well.
function clearPrivateData() {
  aiImportController?.clearPrivateData();
  duplicatesController?.clearPrivateData();
  destroyCoverflow();
  clearSessionPolicy();
  closeAppMenu();
  showLegacyArchiveControls(false);
  clearCoverBackups();
  pendingGameDeletes.clear();
  games = [];
  collectionActions?.clear();
  gridRenderVersion++;
  gridRenderPending = false;
  renderedGridEntries = null;
  detachedGridCards.clear();
  collectionMetadataCache = null;
  renderedCollectionMetadata = null;
  renderedEmptyState = '';
  $('appShell').hidden = true;
  $('grid').replaceChildren();
  $('gameTitleSuggestions').replaceChildren();
  updateCustomFilters([]);
  searchFramePending = false;
  $('platformFilter').innerHTML = `<option value="">${uiText('Wszystkie konsole', 'All consoles')}</option>`;
  ['search', 'platformFilter', 'editionFilter', 'statusFilter'].forEach(id => { $(id).value = ''; });
  $('sort').value = 'newest';
  $('count').textContent = uiText('0 GIER', '0 GAMES');
  $('statTotal').innerHTML = uiText('0 <small>gier</small>', '0 <small>games</small>');
  $('statPlatforms').textContent = '0';
  $('statDone').innerHTML = uiText('0 <small>gier</small>', '0 <small>games</small>');
  clearTimeout(toastTimer);
  setUiText($('toast'), '');
  $('toast').classList.remove('show');
  $('gameForm').reset();
  setPlatformSelection();
  $('gameId').value = '';
  clearCollectionImport();
  updateCoverSearchLinks();
  closeModal();
  $('loginUsername').value = '';
  clearLoginPassword();
  $('websiteField').value = '';
}
// Invalidate callbacks before removing the widget so stale verification cannot
// enable sign-in or hide Retry after the form has been replaced by an error.
function clearSessionCaptcha() {
  captchaGeneration++;
  clearCaptchaWidget();
  captchaChallenge = null;
  captchaSolution = null;
  captchaSolvePromise = null;
}
function handleSessionExpired(payload) {
  sessionGeneration++;
  authenticated = false;
  clearPrivateData();
  showLogin();
  if (hasCaptchaChallenge(payload?.captcha)) prepareCaptcha(payload.captcha);
  else showConnectionError('Sesja wygasła. Połącz się ponownie, aby się zalogować.',
    'Your session expired. Reconnect to sign in.');
}
function showLogoutStatus(error = null) {
  $('appShell').hidden = true;
  $('authScreen').hidden = false;
  setUiText($('authTitle'), error ? 'Wylogowanie niepotwierdzone' : 'Wylogowywanie…',
    error ? 'Sign-out could not be confirmed' : 'Signing out…');
  setUiText($('authIntro'),
    error ? 'Dane kolekcji są ukryte. Ponów wylogowanie po odzyskaniu połączenia.'
      : 'Dane kolekcji są ukryte. Czekam na potwierdzenie wylogowania z serwera.',
    error ? 'Your collection is hidden. Try signing out again when you reconnect.'
      : 'Your collection is hidden while the server confirms sign-out.');
  $('loginForm').hidden = true;
  setUiText($('captchaStatus'), '');
  setUiText($('authMessage'), ...uiErrorText(error));
  $('retryConnection').hidden = !error;
}
// A restored cookie must not bypass the fresh-login marker. Keep the screen
// locked until the server confirms logout and the user logs in again.
function lockUnexpectedSession() {
  storeLogoutId(sessionPolicy?.logoutId ?? pendingLogoutId());
  sessionGeneration++;
  authenticated = false;
  logoutPending = true;
  freshLoginRequired = true;
  storePendingLogout(true);
  storeFlag(FRESH_LOGIN_REQUIRED_KEY, true);
  clearPrivateData();
  clearSessionCaptcha();
  showLogoutStatus(uiError('Serwer nadal zwraca aktywną sesję. Ponów wylogowanie przed nowym logowaniem.',
    'The server still reports an active session. Sign out again before signing in.'));
}
async function settlePendingRequests(requests) {
  if (!requests.length) return;
  let timer;
  try {
    await Promise.race([
      Promise.allSettled(requests),
      new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          reject(uiError('Wcześniejsze żądania jeszcze się nie zakończyły. Spróbuj ponownie wylogować aplikację.',
            'Earlier requests are still running. Try signing out again.'));
        }, 15000);
      })
    ]);
  } finally { clearTimeout(timer); }
}
// Hide and clear local data before contacting the server. Leave the pending
// marker set until confirmation so reloading or retrying cannot reveal it.
async function performLogout(fromOtherTab = false) {
  if (logoutRequest) return logoutRequest;
  const previousGeneration = sessionGeneration;
  const observedLogin = browserLoginId();
  const resumingLogout = fromOtherTab || logoutPending;
  const target = resumingLogout ? pendingLogoutId() ?? sessionPolicy?.logoutId
    : validLogoutId(observedLogin) ? observedLogin : sessionPolicy?.logoutId;
  function newerLoginExists() {
    const latest = browserLoginId();
    return validLogoutId(latest) && (latest !== observedLogin || (resumingLogout && target && latest !== target));
  }
  logoutPending = true;
  freshLoginRequired = true;
  if (!newerLoginExists()) {
    if (target) storeLogoutId(target);
    storePendingLogout(true);
    storeFlag(FRESH_LOGIN_REQUIRED_KEY, true);
  }
  const generation = ++sessionGeneration;
  authenticated = false;
  clearPrivateData();
  clearSessionCaptcha();
  showLogoutStatus();
  const outstanding = [...activeApiRequests];
  async function completeLogout() {
    ensureCurrentSession(generation, true);
    logoutPending = false;
    if (newerLoginExists()) {
      freshLoginRequired = false;
      setStorageValue('sessionStorage', FRESH_LOGIN_REQUIRED_KEY, null);
      setStorageValue('sessionStorage', PENDING_LOGOUT_KEY, null);
      setStorageValue('sessionStorage', LOGOUT_TARGET_KEY, null);
    } else {
      storePendingLogout(false);
      storeLogoutId(null);
    }
    logoutRequest = null;
    await initialize();
  }
  const attempt = (async () => {
    try {
      // Wait for older login responses (including Set-Cookie) before the final
      // logout. Aborting a browser fetch alone does not cancel server work.
      await settlePendingRequests(outstanding);
      await withBrowserAuthLock(async () => {
        ensureCurrentSession(generation, true);
        if (newerLoginExists()) return;
        const logoutId = lastLoginReply?.generation === previousGeneration ? lastLoginReply.id
          : target ?? (validLogoutId(observedLogin) ? observedLogin : null);
        await apiRequest('POST', { action: 'logout', ...(logoutId ? { logoutId } : {}) }, generation);
      });
      await completeLogout();
    } catch (error) {
      if (generation !== sessionGeneration || ignoredSessionError(error)) return;
      if (newerLoginExists()) await completeLogout();
      else showLogoutStatus(error);
    } finally {
      if (logoutRequest === attempt) logoutRequest = null;
    }
  })();
  logoutRequest = attempt;
  return attempt;
}
// Move legacy records only inside a confirmed session. Preserve the browser
// copy if migration fails so the user can retry without losing it.
async function acceptAuthenticated(initialGames, generation = sessionGeneration) {
  ensureCurrentSession(generation);
  authenticated = true;
  clearLoginPassword();
  captchaGeneration++;
  clearCaptchaWidget();
  captchaChallenge = null;
  captchaSolution = null;
  captchaSolvePromise = null;
  const legacyGames = readLegacyGames();
  let migrationNotice;
  games = initialGames;
  if (legacyGames.length) {
    try {
      const migration = await submitCollectionTransfer('migrate', legacyGames, generation);
      ensureCurrentSession(generation);
      try { localStorage.removeItem(LEGACY_KEY); } catch {}
      if (migration.inserted > 0) {
        const unit = migration.inserted === 1 ? 'game' : 'games';
        migrationNotice = [
          `Przeniesiono ${migration.inserted} ${polishGameUnit(migration.inserted, true)} do bazy danych`,
          `Moved ${migration.inserted} ${unit} to the database`
        ];
      }
    } catch (error) {
      if (ignoredSessionError(error) || generation !== sessionGeneration) throw error;
      const [polish, english] = uiErrorText(error);
      migrationNotice = [
        `Nie udało się przenieść starszej kolekcji. Kopia w przeglądarce została zachowana. ${polish}`,
        `Could not move the older collection. The copy in your browser was kept. ${english}`
      ];
    }
  }
  ensureCurrentSession(generation);
  setConnectionStatus('zapis w bazie danych', false, 'saved in the database');
  if (!sessionPolicy) { void performLogout(); throw staleSessionError(); }
  $('appShell').hidden = privacySuspended;
  $('authScreen').hidden = !privacySuspended;
  showLegacyArchiveControls(readLegacyArchive() !== null);
  armSessionTimers();
  if (!privacySuspended) render();
  loadCollectionTools();
  if (migrationNotice) notify(...migrationNotice);
}
let initialSessionRequest = null;

// Share startup between repeated clicks without blocking a new session.
function initialize() {
  if (logoutPending) return performLogout();
  const generation = sessionGeneration;
  if (initialSessionRequest?.generation === generation) return initialSessionRequest.promise;
  const promise = initializeSession(generation).finally(() => {
    if (initialSessionRequest?.promise === promise) initialSessionRequest = null;
  });
  initialSessionRequest = { generation, promise };
  return promise;
}

// Ask the API whether to resume the session or show the sign-in challenge.
async function initializeSession(generation) {
  if (location.protocol === 'file:') {
    showConnectionError('Aplikacja została otwarta jako plik. Otwórz adres wdrożenia Cloudflare Pages, aby się zalogować.',
      'The application was opened as a file. Open the Cloudflare Pages deployment URL to sign in.');
    return;
  }
  try {
    const initial = await requestInitialSession(generation);
    ensureCurrentSession(generation);
    if (freshLoginRequired || readStoredFlag(FRESH_LOGIN_REQUIRED_KEY)) {
      if (storageValue('localStorage', FRESH_LOGIN_REQUIRED_KEY) !== '1'
          && validLogoutId(browserLoginId()) && sessionPolicy?.logoutId === browserLoginId()) {
        freshLoginRequired = false;
        setStorageValue('sessionStorage', FRESH_LOGIN_REQUIRED_KEY, null);
      } else {
        lockUnexpectedSession();
        return;
      }
    }
    await acceptAuthenticated(initial.games, generation);
  } catch (error) {
    if (ignoredSessionError(error) || generation !== sessionGeneration || logoutPending) return;
    if (error.status === 401 && (error.payload?.authRequired === true || hasCaptchaChallenge(error.payload?.captcha))) {
      if (!hasCaptchaChallenge(error.payload?.captcha)) {
        showConnectionError('Funkcja logowania nie zwróciła weryfikacji Turnstile. Sprawdź konfigurację Turnstile i aktualne wdrożenie Cloudflare Pages.',
          'The sign-in function did not return a Turnstile challenge. Check the Turnstile settings and the current Cloudflare Pages deployment.');
        return;
      }
      showLogin();
      prepareCaptcha(error.payload?.captcha);
      return;
    }
    const [polish, english] = error.hostUnavailable
      ? ['Serwer jest chwilowo niedostępny. Spróbuj ponownie za chwilę.',
        'The server is temporarily unavailable. Try again shortly.']
      : uiErrorText(error);
    setConnectionStatus('błąd połączenia z serwerem', true, 'server connection error');
    showConnectionError(polish, english);
  }
}
// Consume the challenge once. Clear the password field as soon as the request
// captures it, and ignore callbacks from a login that no longer owns the form.
async function submitLogin(event) {
  event.preventDefault();
  if ($('loginButton').disabled) return;
  const generation = sessionGeneration;
  $('loginButton').disabled = true;
  setUiText($('loginButton'), 'Sprawdzam zabezpieczenie…', 'Verifying…');
  setUiText($('authMessage'), '');
  setUiText($('captchaStatus'), 'Trwa automatyczna weryfikacja zabezpieczenia…', 'Running automatic verification…');
  let requestSent = false;
  let captchaReset = false;
  try {
    if (!captchaChallenge) {
      throw uiError('Odśwież stronę, aby uruchomić automatyczną weryfikację.', 'Reload the page to start automatic verification.');
    }
    const challenge = captchaChallenge;
    const solution = challenge.provider === 'turnstile'
      ? captchaSolution
      : captchaSolution || (captchaSolvePromise ? await captchaSolvePromise : null);
    ensureCurrentSession(generation);
    if (!solution) {
      throw uiError('Automatyczna weryfikacja nie powiodła się. Odśwież stronę.', 'Automatic verification failed. Reload the page.');
    }
    captchaChallenge = null;
    captchaSolution = null;
    captchaSolvePromise = null;
    requestSent = true;
    let activeTheme = '';
    if (typeof document !== 'undefined') {
      activeTheme = document.documentElement?.dataset?.theme || '';
    }
    if (!activeTheme && typeof localStorage !== 'undefined') {
      try { activeTheme = localStorage.getItem('savepoint-theme-v1') || ''; } catch {}
    }
    const credentials = {
      action: 'login',
      username: $('loginUsername').value,
      password: $('loginPassword').value,
      website: $('websiteField').value,
      ...(activeTheme ? { theme: activeTheme } : {}),
      captcha: challenge.provider === 'turnstile'
        ? { token: solution }
        : { nonce: challenge.nonce, solution }
    };
    const loginRequest = withBrowserAuthLock(async () => {
      const result = await apiRequest('POST', credentials, generation);
      ensureCurrentSession(generation);
      if (validLogoutId(result.session?.logoutId)) {
        setStorageValue('localStorage', BROWSER_LOGIN_KEY, result.session.logoutId);
      }
      freshLoginRequired = false;
      storeFlag(FRESH_LOGIN_REQUIRED_KEY, false);
      return result;
    });
    clearLoginPassword();
    const result = await loginRequest;
    ensureCurrentSession(generation);
    await acceptAuthenticated(result.games, generation);
  } catch (error) {
    if (ignoredSessionError(error) || generation !== sessionGeneration || logoutPending) return;
    showAuthenticatedError(...uiErrorText(error));
    if (error.payload?.captcha) {
      captchaReset = true;
      prepareCaptcha(error.payload.captcha);
    } else {
      setUiText($('captchaStatus'),
        requestSent ? 'Weryfikacja została zużyta. Uruchom ją ponownie, aby spróbować zalogować się jeszcze raz.'
          : 'Automatyczna weryfikacja nie powiodła się. Uruchom ją ponownie.',
        requestSent ? 'This verification has been used. Complete it again to retry sign-in.'
          : 'Automatic verification failed. Start it again.');
      $('retryConnection').hidden = false;
    }
  } finally {
    if (generation === sessionGeneration) {
      clearLoginPassword();
      if (!logoutPending && !captchaReset) {
        $('loginButton').disabled = !captchaSolution;
        setUiText($('loginButton'), 'Zaloguj się', 'Sign in');
      }
    }
  }
}
function showAuthenticatedError(message, english) {
  setUiText($('authMessage'), message, english);
}
$('loginForm').addEventListener('submit', submitLogin);
$('retryConnection').onclick = () => {
  if (logoutPending) return performLogout();
  if (privacySuspended && authenticated) return revalidatePrivateSession();
  return initialize();
};
$('logoutBtn').onclick = () => performLogout();
// Propagate logout locks to other tabs that share the same session cookie.
addEventListener('storage', event => {
  if (event.key === FRESH_LOGIN_REQUIRED_KEY && event.newValue === null
      && storageValue('localStorage', FRESH_LOGIN_REQUIRED_KEY) !== '1') {
    freshLoginRequired = false;
    setStorageValue('sessionStorage', FRESH_LOGIN_REQUIRED_KEY, null);
    return;
  }
  if (event.newValue !== '1' || (event.storageArea && storageValue('localStorage', event.key) !== '1')) return;
  if (event.key === FRESH_LOGIN_REQUIRED_KEY) freshLoginRequired = true;
  if (event.key === PENDING_LOGOUT_KEY && !logoutPending) performLogout(true);
});
// Use one form for new and existing games. Clear stale previews and selections
// before populating an edit, then focus the title in the current session.
let gameDraft = null;
const gameSaveButton = $('gameForm').querySelector('button[type="submit"]');
function gameDraftValues() {
  return {
    titleInput: $('title').value,
    selection: getSelectedPlatforms(),
    edition: $('edition').value,
    coverInput: $('coverUrl').value,
    status: $('status').value
  };
}
let manualDuplicateMatcher;
let manualDuplicateModule;
function normalizedDuplicateTitle(title) {
  return title.trim().replace(/\s+/gu, ' ').toLowerCase().normalize('NFC');
}
function possibleManualDuplicate(titleInput, selection) {
  const title = normalizedDuplicateTitle(titleInput);
  if (!title || !selection.length) return false;
  const original = gameDraft?.base;
  if (original && normalizedDuplicateTitle(original.title) === title
      && JSON.stringify(gamePlatforms(original.platform).sort()) === JSON.stringify([...selection].sort())) return false;
  return games.some(game => game.id !== gameDraft?.id && normalizedDuplicateTitle(game.title) === title);
}
function loadManualDuplicateMatcher() {
  manualDuplicateModule ??= import('./duplicate-candidates.mjs?v=20261223-audit-fixes').then(module => {
    manualDuplicateMatcher = module.exactDuplicateKey;
  }).catch(error => {
    manualDuplicateModule = null;
    throw error;
  });
  return manualDuplicateModule;
}
function findManualDuplicate({ titleInput, selection }) {
  const key = manualDuplicateMatcher?.({ title: titleInput, platform: selection });
  if (!key) return null;
  const game = games.find(item => item.id !== gameDraft?.id && manualDuplicateMatcher(item) === key);
  return game ? { game, signature: JSON.stringify([key, game.id]) } : null;
}
function showManualDuplicate(match) {
  const warning = $('manualDuplicateWarning');
  if (!warning) return;
  warning.hidden = !match;
  setUiText($('manualDuplicateProceed'), gameDraft?.id ? 'Zapisz mimo to' : 'Dodaj kolejny egzemplarz',
    gameDraft?.id ? 'Save anyway' : 'Add another copy');
  const title = match?.game.title;
  setUiText($('manualDuplicateText'), title ? `„${title}” jest już w kolekcji na tych samych platformach.` : '',
    title ? `“${title}” is already in your collection on the same platforms.` : '');
}
async function updateManualDuplicateWarning() {
  const draft = gameDraft;
  if (!$('manualDuplicateWarning') || !draft || draft.pending || logoutPending) return;
  const values = gameDraftValues();
  if (!possibleManualDuplicate(values.titleInput, values.selection)) { showManualDuplicate(null); return; }
  if (!manualDuplicateMatcher) {
    showManualDuplicate(null);
    try { await loadManualDuplicateMatcher(); } catch { return; }
    if (gameDraft !== draft || logoutPending || JSON.stringify(values) !== JSON.stringify(gameDraftValues())) return;
  }
  showManualDuplicate(findManualDuplicate(values));
}
function setDraftOption(id, value) {
  const select = $(id);
  select.querySelector('[data-legacy-value]')?.remove();
  if (!value) return;
  if (![...select.querySelectorAll('option')].some(option => option.value === value)) {
    const option = document.createElement('option');
    option.dataset.legacyValue = 'true';
    option.value = value;
    option.textContent = value;
    select.append(option);
  }
  select.value = value;
}
function clearEditConflict() {
  if ($('editConflict')) $('editConflict').hidden = true;
  setUiText($('editConflictText'), '');
}

function showEditConflict(draft, latest) {
  if (!$('editConflict')) return;
  draft.conflict = { latest };
  $('editConflict').hidden = false;
  $('loadLatestGame').hidden = !latest;
  setUiText($('editConflictText'), latest
    ? 'Zapisana wersja gry się zmieniła. Możesz przenieść swoje zmiany na aktualną wersję i sprawdzić je przed zapisem.'
    : 'Gra została usunięta. Możesz zachować formularz i zapisać go jako nową grę.',
    latest ? 'The saved game has changed. Apply your edits to the latest version and review before saving.'
      : 'This game was deleted. You can keep the form and save it as a new game.');
  setUiText($('keepDraftChanges'), latest ? 'Przenieś moje zmiany' : 'Przygotuj nowy wpis',
    latest ? 'Apply my edits' : 'Prepare a new entry');
}

// Resolve conflicts only after an explicit choice. Fields untouched in this
// editor follow the latest record. The next Save still checks its revision.
function resolveEditConflict(keepEdits) {
  const draft = gameDraft;
  if (!draft?.conflict || draft.pending || !privateViewUsable()) return;
  const { latest } = draft.conflict;
  if (!latest && !keepEdits) return;
  const local = gameDraftValues();
  const original = JSON.parse(draft.original);
  const keep = field => keepEdits && (!draft.base || JSON.stringify(local[field]) !== JSON.stringify(original[field]));
  draft.conflict = null;
  clearEditConflict();
  clearAiCoverSearch();
  if (latest) {
    draft.base = latest;
    draft.id = latest.id;
    draft.revision = latest.revision;
    draft.createdAt = latest.createdAt;
    draft.savedCover = latest.coverUrl || '';
    const saved = { titleInput: latest.title, selection: gamePlatforms(latest.platform), edition: latest.edition,
      coverInput: draft.savedCover, status: latest.status };
    draft.original = JSON.stringify(saved);
    $('gameId').value = latest.id;
    $('title').value = keep('titleInput') ? local.titleInput : saved.titleInput;
    $('coverUrl').value = keep('coverInput') ? local.coverInput : saved.coverInput;
    setDraftOption('edition', keep('edition') ? local.edition : saved.edition);
    setDraftOption('status', keep('status') ? local.status : saved.status);
    setPlatformSelection(keep('selection') ? local.selection : saved.selection);
  } else {
    draft.id = $('gameId').value = '';
    draft.revision = draft.base = draft.newId = undefined;
    draft.createdAt = Date.now();
    draft.original = JSON.stringify({});
  }
  setUiText($('modalTitle'), latest ? 'Edytuj grę' : 'Dodaj grę do kolekcji',
    latest ? 'Edit game' : 'Add a game to your collection');
  setUiText($('modalBackdrop').querySelector('.modal-sub'),
    latest ? 'Uzupełnij szczegóły swojego egzemplarza.' : 'Nowy tytuł, kolejny zapis w Twojej bibliotece.',
    latest ? 'Update the details of your copy.' : 'Add another title to your library.');
  $('title').setCustomValidity('');
  $('coverUrl').setCustomValidity('');
  updateCoverSearchLinks();
  updateCoverPreview(true);
  updateManualDuplicateWarning();
  $('title').focus();
}
$('keepDraftChanges')?.addEventListener('click', () => resolveEditConflict(true));
$('loadLatestGame')?.addEventListener('click', () => resolveEditConflict(false));

function requestCloseModal() {
  if (!gameDraft) return true;
  if (gameDraft.pending) return false;
  if (gameDraft.original !== JSON.stringify(gameDraftValues()) && !confirm(uiText(
    'Odrzucić niezapisane zmiany w grze?', 'Discard the unsaved changes to this game?'))) return false;
  closeModal();
  return true;
}
function updateOrdinaryModalState() {
  $('appShell').inert = Boolean(gameDraft || pendingDeleteConfirmation);
}
function hasOpenToolDialog() {
  return ['aiImportBackdrop', 'duplicatesBackdrop'].some(id => {
    const node = $(id);
    return Boolean(node && !node.hidden && node.classList.contains('open'));
  });
}
function restoreCollectionFocus(target) {
  if (!logoutPending && !$('appShell').hidden) {
    const focusTarget = target?.isConnected && target !== document.body ? target : $('addBtn');
    focusTarget?.focus();
  }
}
// Rendering a saved game replaces its button. Resolve a fresh target by ID
// instead of focusing a detached node or leaving focus on the document body.
function restoreGameFocus(id, action = 'edit') {
  if (gameDraft || pendingDeleteConfirmation || privacySuspended || $('appShell').inert || hasOpenToolDialog()) return;
  const buttons = [...$('grid').querySelectorAll(`[data-game-action="${action}"]`)];
  restoreCollectionFocus(buttons.find(button => button.dataset.gameId === id) || buttons[0]);
}
function openModal(game) {
  if (!privateViewUsable() || !requestCloseModal()) return;
  if (aiImportController?.close() === false) return;
  duplicatesController?.close();
  closeAppMenu();
  clearCoverPreview();
  resolveDeleteConfirmation(false);
  const generation = sessionGeneration;
  const focusTarget = document.activeElement;
  $('gameForm').reset();
  setAiCoverSearchVisible(true);
  setPlatformSelection(game?.platform);
  $('gameId').value = game?.id || '';
  setUiText($('modalTitle'), game ? 'Edytuj grę' : 'Dodaj grę do kolekcji',
    game ? 'Edit game' : 'Add a game to your collection');
  setUiText($('modalBackdrop').querySelector('.modal-sub'),
    game ? 'Uzupełnij szczegóły swojego egzemplarza.' : 'Nowy tytuł, kolejny zapis w Twojej bibliotece.',
    game ? 'Update the details of your copy.' : 'Add another title to your library.');
  if (game) {
    $('title').value = game.title;
    setDraftOption('edition', game.edition || 'Fizyczne');
    $('coverUrl').value = game.coverUrl || '';
    setDraftOption('status', game.status || 'Do ogrania');
  }
  const draft = { id: game?.id || '', revision: game?.revision, createdAt: game?.createdAt ?? Date.now(),
    base: game, savedCover: game?.coverUrl || '',
    focusTarget, original: JSON.stringify(gameDraftValues()), pending: false };
  gameDraft = draft;
  updateOrdinaryModalState();
  updateCoverSearchLinks();
  $('modalBackdrop').hidden = false;
  $('modalBackdrop').classList.add('open');
  $('gameForm').querySelector('.form-grid').scrollTop = 0;
  updateCoverPreview(true);
  setTimeout(() => {
    if (generation === sessionGeneration && !logoutPending && gameDraft === draft) $('title').focus();
  }, 40);
}
// A single pending promise represents the delete dialog. Dismissal, another
// action, and logout resolve it without allowing the old delete to proceed.
let pendingDeleteConfirmation = null;
function showDeleteConfirmationMode(count = 0, hidden = 0, titles = []) {
  const bulkDetails = $('bulkDeleteGameDetails');
  if (!bulkDetails) return;
  const bulk = count > 0;
  $('deleteSingleGameDetails').hidden = bulk;
  bulkDetails.hidden = !bulk;
  $('bulkDeleteDialogCount').textContent = bulk ? String(count) : '';
  const scope = $('bulkDeleteScope');
  if (scope) {
    const preview = titles.map(title => title.length > 60 ? title.slice(0, 60) + '…' : title).join(' · ')
      + (count > titles.length ? ' …' : '');
    scope.hidden = !bulk;
    setUiText(scope, (hidden ? `Poza wynikami wyszukiwania i filtrów: ${hidden}. ` : '') + preview,
      (hidden ? `Outside the current results: ${hidden}. ` : '') + preview);
  }
  $('deleteModalBackdrop').querySelector('[role="alertdialog"]').setAttribute('aria-describedby',
    bulk ? 'bulkDeleteDialogDescription ' + (scope ? 'bulkDeleteScope ' : '') + 'bulkDeleteDialogNote' : 'deleteDialogDescription');
  setUiText($('deleteDialogTitle'), bulk ? 'Usuń zaznaczone gry' : 'Usuń grę',
    bulk ? 'Delete selected games' : 'Delete game');
  setUiText($('deleteConfirmLabel'), bulk ? 'Usuń zaznaczone gry' : 'Usuń grę',
    bulk ? 'Delete selected games' : 'Delete game');
}
function resolveDeleteConfirmation(confirmed) {
  const pending = pendingDeleteConfirmation;
  pendingDeleteConfirmation = null;
  $('deleteModalBackdrop').classList.remove('open');
  $('deleteModalBackdrop').hidden = true;
  setUiText($('deleteGameName'), '');
  setUiText($('deleteGamePlatforms'), '');
  showDeleteConfirmationMode();
  updateOrdinaryModalState();
  if (pending) {
    restoreCollectionFocus(pending.focusTarget);
    pending.resolve(confirmed === true);
  }
}
function confirmGameDeletion(game, { count, hidden, titles, focusTarget = document.activeElement } = {}) {
  // Older markup cannot describe a bulk deletion. It must never authorize one.
  if (count && !$('bulkDeleteGameDetails')) return Promise.resolve(false);
  if (aiImportController?.close() === false) return Promise.resolve(false);
  duplicatesController?.close();
  closeAppMenu();
  resolveDeleteConfirmation(false);
  if (!privateViewUsable() || !requestCloseModal()) return Promise.resolve(false);
  if (game) {
    setUiText($('deleteGameName'), '„' + game.title + '”', '“' + game.title + '”');
    const platforms = gamePlatforms(game.platform);
    setUiText($('deleteGamePlatforms'), platforms.join(' · '),
      platforms.map(platform => englishGameLabels.platform.get(platform) ?? platform).join(' · '));
  }
  showDeleteConfirmationMode(count, hidden, titles);
  const promise = new Promise(resolve => { pendingDeleteConfirmation = { resolve, focusTarget }; });
  updateOrdinaryModalState();
  $('deleteModalBackdrop').hidden = false;
  $('deleteModalBackdrop').classList.add('open');
  $('deleteCancelButton').focus();
  return promise;
}
function closeModal() {
  const closed = gameDraft;
  gameDraft = null;
  clearEditConflict();
  showManualDuplicate(null);
  $('modalBackdrop').classList.remove('open');
  $('modalBackdrop').hidden = true;
  setAiCoverSearchVisible(false);
  clearCoverPreview();
  setDraftOption('edition');
  setDraftOption('status');
  $('gameForm').reset();
  $('gameForm').inert = false;
  $('title').setCustomValidity('');
  $('coverUrl').setCustomValidity('');
  if (gameSaveButton) gameSaveButton.disabled = false;
  updateCoverSearchLinks();
  setPlatformSelection();
  $('gameId').value = '';
  resolveDeleteConfirmation(false);
  if (closed?.id && (!closed.focusTarget?.isConnected || closed.focusTarget === document.body)) restoreGameFocus(closed.id);
  else if (closed) restoreCollectionFocus(closed.focusTarget);
}
// Card actions look up the current record by ID before opening a dialog.
window.openModal = openModal;
window.editGame = id => {
  const game = games.find(item => item.id === id);
  if (game) openModal(game);
};
const pendingGameDeletes = new Set();
// An unreadable success response can leave the outcome as uncertain as a
// timeout. Reload before checking whether the intended change took effect.
function uncertainCollectionWrite(error) {
  return error.timeout || error instanceof TypeError || error.status === 200 || error.status === 408 || error.status >= 500;
}
async function reconcileCollectionWrite(error, generation) {
  const uncertain = uncertainCollectionWrite(error);
  if (!uncertain && error.payload?.code !== 'collection_conflict') return false;
  try {
    await apiRequest('GET', undefined, generation, { reloadCollection: true });
    error.collectionRefreshed = generation === sessionGeneration && !logoutPending;
    return uncertain && error.collectionRefreshed;
  } catch {
    return false;
  }
}
window.deleteGame = async id => {
  const generation = sessionGeneration;
  const game = games.find(item => item.id === id);
  if (!game || pendingGameDeletes.has(game)) return;
  pendingGameDeletes.add(game);
  const deletion = { action: 'delete', id, revision: game.revision, delta: true };
  let result;
  try {
    if (!await confirmGameDeletion(game)) return;
    ensureCurrentSession(generation);
    try {
      result = await apiRequest('POST', deletion, generation);
    } catch (error) {
      if (ignoredSessionError(error) || generation !== sessionGeneration || logoutPending
          || !await reconcileCollectionWrite(error, generation) || games.some(item => item.id === id)) throw error;
      if (collectionActions) {
        // The backend can return the original undo receipt for this exact revision.
        result = await apiRequest('POST', deletion, generation, { timeoutMs: 3000 }).catch(() => undefined);
      }
    }
    ensureCurrentSession(generation);
    if (!document.activeElement?.isConnected || document.activeElement === document.body) {
      restoreGameFocus(id, 'delete');
    }
    if (collectionActions) collectionActions.offerUndo(result, 'Gra usunięta z kolekcji', 'Game removed from your collection');
    else notify('Gra usunięta z kolekcji', 'Game removed from your collection');
  } catch (error) {
    if (!ignoredSessionError(error) && generation === sessionGeneration && !logoutPending) {
      notify(...uiErrorText(error));
    }
  } finally { pendingGameDeletes.delete(game); }
};
function handleCoverImageFailure(image) {
  const state = currentCoverImage(image);
  if (!state || state.failed || !image.hasAttribute('src')) return;
  clearTimeout(state.timer);
  state.timer = null;
  state.failed = true;
  if (retryCoverImage(image, state)) return;
  image.removeAttribute('src');
  image.hidden = true;
  const cover = image.closest('.cover');
  if (cover) {
    state.placeholder = document.createElement('div');
    state.placeholder.className = 'cover-title';
    state.placeholder.textContent = coverSavedById.get(state.id).game.title;
    cover.append(state.placeholder);
  }
}
function finishCoverImageLoad(image) {
  const state = currentCoverImage(image);
  if (!state) return;
  clearTimeout(state.timer);
  state.timer = null;
}
// Delegate events to the stable grid element. Capture is needed for load and
// error events from images, which do not bubble from the replacement cards.
$('grid').addEventListener('error', event => {
  if (event.target.matches?.('img.cover-image')) handleCoverImageFailure(event.target);
}, true);
$('grid').addEventListener('load', event => finishCoverImageLoad(event.target), true);
$('grid').addEventListener('click', event => {
  const button = event.target.closest('[data-action], [data-game-action]');
  if (!button || !$('grid').contains(button)) return;
  if (button.dataset.action === 'add-first') openModal();
  if (button.dataset.gameAction === 'edit') window.editGame(button.dataset.gameId);
  if (button.dataset.gameAction === 'delete') window.deleteGame(button.dataset.gameId);
});
$('addBtn').onclick = () => openModal();
$('aiCoverSearch')?.addEventListener('click', searchGameCover);
for (const eventName of ['input', 'change']) {
  $('gameForm').addEventListener(eventName, event => {
    if (['title', 'coverUrl'].includes(event.target.id) || event.target.name === 'platform') clearAiCoverSearch();
    if (event.target.id === 'title' || event.target.name === 'platform') updateManualDuplicateWarning();
  });
}
$('manualDuplicateOpen')?.addEventListener('click', () => {
  const match = findManualDuplicate(gameDraftValues());
  if (gameDraft && !gameDraft.pending && match) openModal(match.game);
});
$('manualDuplicateProceed')?.addEventListener('click', () => {
  const match = findManualDuplicate(gameDraftValues());
  if (!gameDraft || gameDraft.pending || !match) return;
  gameDraft.duplicateAccepted = match.signature;
  $('gameForm').requestSubmit();
  if (gameDraft) delete gameDraft.duplicateAccepted;
});
$('title').addEventListener('input', () => {
  $('title').setCustomValidity('');
  updateCoverSearchLinks();
  updateCoverPreviewTitle();
});
$('coverUrl').addEventListener('input', () => $('coverUrl').setCustomValidity(''));
$('closeModal').onclick = requestCloseModal;
$('cancelBtn').onclick = requestCloseModal;
$('modalBackdrop').onclick = event => { if (event.target === $('modalBackdrop')) requestCloseModal(); };
$('deleteClose').onclick = () => resolveDeleteConfirmation(false);
$('deleteCancelButton').onclick = () => resolveDeleteConfirmation(false);
$('deleteConfirmButton').onclick = () => resolveDeleteConfirmation(true);
$('deleteModalBackdrop').onclick = event => { if (event.target === $('deleteModalBackdrop')) resolveDeleteConfirmation(false); };
document.addEventListener('keydown', event => {
  if (handleAppMenuKeydown(event)) return;
  if (privacySuspended) return;
  const dialog = pendingDeleteConfirmation ? $('deleteModalBackdrop') : gameDraft ? $('modalBackdrop') : null;
  if (!dialog || dialog.hidden) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    if (pendingDeleteConfirmation) resolveDeleteConfirmation(false);
    else requestCloseModal();
  } else if (event.key === 'Tab') {
    const controls = [...dialog.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')]
      .filter(control => !control.disabled && control.type !== 'hidden' && control.tabIndex >= 0 &&
        !control.closest('[hidden], fieldset[disabled], [inert]'));
    const active = document.activeElement;
    if (!controls.length) return;
    const first = controls[0], last = controls[controls.length - 1];
    if (!controls.includes(active) || (event.shiftKey ? active === first : active === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }
});
initializeGameFormPresentation();
// Capture the draft revision and reuse the same ID across retries. A reply
// that belongs to another session or editor cannot reset the current form.
$('gameForm').onsubmit = async event => {
  event.preventDefault();
  const generation = sessionGeneration;
  const draft = gameDraft;
  if (!draft || draft.pending || logoutPending) return;
  if (draft.conflict) { $('keepDraftChanges').focus(); return; }
  const { titleInput, selection, edition, coverInput, status } = gameDraftValues();
  const title = titleInput.trim();
  const platform = platformListForStorage(selection);
  const coverUrl = safeImageUrl(coverInput);
  if (!title || Array.from(title).length > 255) {
    $('title').setCustomValidity(uiText('Podaj tytuł od 1 do 255 znaków.', 'Enter a title between 1 and 255 characters.'));
    $('title').reportValidity();
    return;
  }
  if (coverInput.trim() && !coverUrl) {
    $('coverUrl').setCustomValidity(uiText('Podaj adres HTTP lub HTTPS bez danych logowania.',
      'Enter an HTTP or HTTPS address without login information.'));
    $('coverUrl').reportValidity();
    return;
  }
  if (!validatePlatformSelection()) {
    const first = platformCheckboxes()[0];
    const group = getPlatformGroups().find(group => group.inputs.includes(first));
    if (group) activatePlatformGroup(group.name);
    first.reportValidity();
    return;
  }
  if (selection.length > 50 || Array.from(platform).length > 400) {
    notify('Lista platform przekracza limit 50 pozycji lub 400 znaków.',
      'The platform list exceeds 50 entries or 400 characters.');
    return;
  }
  if ($('manualDuplicateWarning') && possibleManualDuplicate(titleInput, selection)) {
    if (!manualDuplicateMatcher) {
      const submitted = JSON.stringify(gameDraftValues());
      try { await loadManualDuplicateMatcher(); }
      catch {
        if (draft === gameDraft && generation === sessionGeneration && !logoutPending) {
          notify('Nie udało się sprawdzić powtórzeń. Spróbuj zapisać ponownie.',
            'Could not check for duplicates. Try saving again.');
        }
        return;
      }
      if (draft !== gameDraft || draft.pending || generation !== sessionGeneration || logoutPending ||
          submitted !== JSON.stringify(gameDraftValues())) return;
    }
    const match = findManualDuplicate({ titleInput, selection });
    if (match && draft.duplicateAccepted !== match.signature) {
      showManualDuplicate(match);
      $('manualDuplicateProceed').focus();
      return;
    }
  }
  if (aiCoverSearchRequest) clearAiCoverSearch();
  const mode = draft.id ? 'edit' : 'create';
  const id = draft.id || (draft.newId ??= crypto.randomUUID());
  const game = { id, title, platform, edition, coverUrl: coverInput === draft.savedCover ? draft.savedCover : coverUrl,
    status, createdAt: draft.createdAt };
  draft.pending = true;
  $('gameForm').inert = true;
  if (gameSaveButton) gameSaveButton.disabled = true;
  try {
    try {
      await apiRequest('POST', { action: 'save', mode, game, revision: draft.revision, delta: true }, generation);
    } catch (error) {
      if (ignoredSessionError(error) || generation !== sessionGeneration || logoutPending
          || !await reconcileCollectionWrite(error, generation)) throw error;
      const saved = games.find(item => item.id === id);
      if (!saved || saved.title !== title || saved.coverUrl !== game.coverUrl || saved.edition !== edition
          || saved.status !== status || saved.createdAt !== game.createdAt
          || platformListForStorage(gamePlatforms(saved.platform)) !== platform) throw error;
    }
    ensureCurrentSession(generation);
    if (gameDraft === draft) closeModal();
    notify(mode === 'edit' ? 'Zmiany zapisane' : 'Gra dodana do kolekcji',
      mode === 'edit' ? 'Changes saved' : 'Game added to your collection');
  } catch (error) {
    if (!ignoredSessionError(error) && generation === sessionGeneration && !logoutPending) {
      if (gameDraft === draft && error.collectionRefreshed && error.payload?.code === 'collection_conflict') {
        showEditConflict(draft, games.find(item => item.id === id));
      }
      notify(...uiErrorText(error));
    }
  } finally {
    if (gameDraft === draft) {
      draft.pending = false;
      $('gameForm').inert = false;
      if (draft.conflict) $('keepDraftChanges').focus();
      if (gameSaveButton) gameSaveButton.disabled = false;
    }
  }
};
// A bulk action can run between the input event and the deferred render.
function flushPendingSearch() {
  if (!searchFramePending || privacySuspended || logoutPending) return;
  searchFramePending = false;
  render();
}
['search', 'platformFilter', 'editionFilter', 'statusFilter', 'sort'].forEach(id => {
  $(id).addEventListener(id === 'search' ? 'input' : 'change', () => {
    if (id !== 'search' || games.length <= LARGE_GRID_SIZE || typeof requestAnimationFrame !== 'function') {
      render();
      return;
    }
    if (searchFramePending) return;
    searchFramePending = true;
    const generation = sessionGeneration;
    requestAnimationFrame(() => {
      if (generation === sessionGeneration) flushPendingSearch();
    });
  });
});
initializeCollectionTransfer();

function initializeUiLanguage() {
  // data-en replaces textContent. Use it on text-only elements so translation
  // preserves any icons or controls in their parent elements.
  const translatedFields = [
    ['data-en', 'textContent'],
    ['data-en-aria-label', 'aria-label'],
    ['data-en-placeholder', 'placeholder'],
    ['data-en-title', 'title'],
    ['data-en-alt', 'alt'],
    ['data-en-label', 'label']
  ];
  for (const [attribute, field] of translatedFields) {
    for (const node of document.querySelectorAll(`[${attribute}]`)) {
      const polish = field === 'textContent' ? node.textContent : node.getAttribute(field);
      bindUiText(node, field, polish, node.getAttribute(attribute));
    }
  }

  document.documentElement?.setAttribute('lang', uiLanguage);
  const controls = document.querySelectorAll('[data-ui-language]');
  for (const control of controls) {
    control.value = uiLanguage;
    control.addEventListener('change', () => {
      const language = control.value === 'en' ? 'en' : 'pl';
      if (language === uiLanguage) return;
      uiLanguage = language;
      aiImportController?.refreshLanguage();
      duplicatesController?.refreshLanguage();
      collectionActions?.refreshLanguage();
      try { localStorage.setItem(LANGUAGE_KEY, language); } catch {}
      document.documentElement?.setAttribute('lang', language);
      for (const selector of controls) selector.value = language;
      for (const [node, fields] of uiBindings) {
        if (node.isConnected === false) {
          uiBindings.delete(node);
          continue;
        }
        for (const [field, [polish, english]] of fields) applyUiText(node, field, uiText(polish, english));
      }
      if (gameFormPresentationAvailable) {
        const extra = $('platformOptions').querySelector('[data-extra-platforms] legend');
        if (extra) extra.textContent = uiText('Inne zapisane konsole', 'Other saved platforms');
        rebuildPlatformTabs();
        updatePlatformSelectionSummary();
        validatePlatformSelection();
      }
      if (authenticated && !$('appShell').hidden && !logoutPending && !privacySuspended) render();
      // Turnstile sets its language on creation. Rebuild it only when the
      // login form is visible so an error screen can keep its Retry action.
      if (!authenticated && !logoutPending && !$('loginForm').hidden && captchaChallenge?.provider === 'turnstile') {
        prepareCaptcha(captchaChallenge);
      }
    });
  }
}

// The photo workflow uses only authenticated API hooks. It cannot modify the
// collection until its explicit review sends a separate, tracked batch save.
function initializeAiImport() {
  const button = $('addAiBtn');
  const backdrop = $('aiImportBackdrop');
  // An older cached document can briefly load a newer script during upload.
  // Keep ordinary sign-in and collection controls usable without the new UI.
  if (!button || !backdrop || aiImportController) return;
  if (!window.SavepointAiImport) {
    button.onclick = () => notify('Nie udało się uruchomić funkcji AI. Odśwież stronę.',
      'Could not start the AI feature. Reload the page.');
    return;
  }
  aiImportController = window.SavepointAiImport.create({
    button,
    backdrop,
    requestCoverPreview,
    request: (body, generation, signal, transportOptions) => apiRequest('POST', body, generation, {
      abortableAiRequest: body.action !== 'ai-add', signal, largeAiChunk: transportOptions?.largeAiChunk,
    }),
    ensureReady: generation => ensurePrivateSessionReady(generation),
    getGeneration: () => sessionGeneration,
    // A passive lock hides the dialog while pending work stays with this session.
    isCurrent: generation => authenticated && !logoutPending && generation === sessionGeneration,
    getGames: () => games,
    getLanguage: () => uiLanguage,
    errorText: uiErrorText,
    notify,
    beforeOpen: () => {
      if (!privateViewUsable() || !requestCloseModal()) return false;
      duplicatesController?.close();
      closeAppMenu();
    },
    onSaved: (result, count) => {
      notify(count === 1 ? 'Dodano grę do kolekcji' : `Dodano ${count} ${polishGameUnit(count, true)} do kolekcji`,
        count === 1 ? 'Added a game to your collection' : `Added ${count} games to your collection`);
    },
    // Share the ordinary form's presets without carrying over extra platforms
    // that belong only to a previously edited collection entry.
    platformGroups: getPlatformGroups().filter(group => !group.element.dataset.extraPlatforms).map(group => ({
      name: group.name,
      englishName: group.element.querySelector('legend').getAttribute('data-en') || group.name,
      platforms: group.inputs.map(control => control.value)
    })),
    platforms: platformCheckboxes().map(control => control.value)
  });
}

function initializeDuplicates() {
  const button = $('findDuplicatesBtn');
  const backdrop = $('duplicatesBackdrop');
  if (!button || !backdrop || duplicatesController) return;
  if (!window.SavepointDuplicates) {
    button.onclick = () => notify('Nie udało się otworzyć wyszukiwania powtórzeń. Odśwież stronę.',
      'Could not open duplicate detection. Reload the page.');
    return;
  }
  duplicatesController = window.SavepointDuplicates.create({
    button,
    backdrop,
    request: (body, generation, signal) => apiRequest('POST', body, generation, {
      abortableAiRequest: body.action === 'ai-duplicates-scan', signal
    }),
    reloadCollection: generation => apiRequest('GET', undefined, generation, { reloadCollection: true }),
    ensureReady: generation => ensurePrivateSessionReady(generation),
    getGeneration: () => sessionGeneration,
    // A passive lock hides the dialog while pending work stays with this session.
    isCurrent: generation => authenticated && !logoutPending && generation === sessionGeneration,
    getLanguage: () => uiLanguage,
    getGames: () => games,
    gameLabel,
    errorText: uiErrorText,
    notify,
    beforeOpen: () => {
      if (!privateViewUsable() || !requestCloseModal() || aiImportController?.close() === false) return false;
      closeAppMenu();
    },
    onSaved: result => {
      if (result?.undo) collectionActions?.offerUndo(result, 'Zapisano zmianę powtórzenia', 'Duplicate change saved', true);
    }
  });
}

// The optional controllers are needed only after sign-in. Keep the buttons
// retryable if one script fails, without affecting the ordinary collection.
function loadCollectionTool(id, factory, initializeTool, openAfterLoad = false) {
  const button = $(id);
  if (!button) return;
  if (window[factory] || !button.dataset.moduleSrc) {
    button.onclick = null;
    initializeTool();
    if (openAfterLoad && window[factory] && privateViewUsable()) button.click();
    return;
  }
  if (button.getAttribute('aria-busy') === 'true') return;
  const script = document.createElement('script');
  const retry = () => { if (privateViewUsable()) loadCollectionTool(id, factory, initializeTool, true); };
  const finish = loaded => {
    clearTimeout(timeout);
    script.onload = null;
    script.onerror = null;
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (loaded && window[factory]) {
      button.onclick = null;
      initializeTool();
      if (openAfterLoad && authenticated && !logoutPending && !privacySuspended) button.click();
    } else {
      script.remove();
      button.onclick = retry;
      if (authenticated && !logoutPending && !privacySuspended) {
        notify('Nie udało się wczytać narzędzia. Kliknij przycisk, aby spróbować ponownie.',
          'Could not load the tool. Click its button to try again.');
      }
    }
  };
  const timeout = setTimeout(() => finish(false), 12000);
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  script.src = button.dataset.moduleSrc;
  script.async = true;
  script.onload = () => finish(true);
  script.onerror = () => finish(false);
  document.head.append(script);
}
function loadCollectionTools() {
  loadCollectionTool('addAiBtn', 'SavepointAiImport', initializeAiImport);
  loadCollectionTool('findDuplicatesBtn', 'SavepointDuplicates', initializeDuplicates);
}

// Ignore appearance notifications that do not enter or leave the 3D view.
let coverflowSelected = is3dTheme();
document.addEventListener('savepoint:themechange', () => {
  const selected = is3dTheme();
  if (selected === coverflowSelected) return;
  coverflowSelected = selected;
  if (!selected) destroyCoverflow();
  else coverflowUnavailable = false;
  refreshCoverflowTheme();
});

// Install page controls before the first session request updates the UI.
initializeUiLanguage();
initializeAppMenu();
initializeLoginPresentation();
initializeSessionPrivacy();
if (typeof createCollectionActions === 'function') collectionActions = createCollectionActions();
if (window.SavepointAiImport) initializeAiImport();
if (window.SavepointDuplicates) initializeDuplicates();
initialize();
