// Read and write collection backups using the same game shape as the API.
let importPending = null;
let exportPending = null;
let collectionUpload = null;
let previousCollectionUpload = null;
const MAX_COLLECTION_FILE_BYTES = 40 * 1024 * 1024;
const MAX_COLLECTION_IMPORT_ROWS = 100000;
const MAX_DIRECT_MIGRATION_ROWS = 5000;
const MAX_UPLOAD_GROUP_ROWS = 128;
const UPLOAD_GROUP_TARGET_BYTES = 48000;
const WORKER_IMPORT_THRESHOLD = 512 * 1024;

function clearCollectionImport() {
  $('importFile').value = '';
  importPending?.cancelRead?.();
  importPending = null;
  exportPending?.controller?.abort();
  exportPending = null;
  updateTransferControls();
  collectionUpload = null;
  previousCollectionUpload = null;
}

// Export portable fields only. The server assigns revisions when importing.
function backupGame({ id, title, platform, edition, coverUrl, status, createdAt }) {
  return { id, title, platform, edition, coverUrl, status, createdAt };
}

function platformListForStorage(platforms) {
  const spaced = platforms.join(', ');
  return Array.from(spaced).length <= 400 ? spaced : platforms.join(',');
}

function tooManyImportedGames() {
  return uiError('Kopia może zawierać łącznie do 100 000 gier i decyzji o powtórzeniach.',
    'A backup can contain up to 100,000 games and duplicate decisions in total.');
}

function collectionSizeError() {
  return uiError('Dane kolekcji bez plików okładek nie mogą przekraczać 40 MiB.',
    'Collection data excluding cover files cannot exceed 40 MiB.');
}

function invalidCollection() {
  return uiError('Plik JSON nie zawiera poprawnej kolekcji gier.', 'The JSON file does not contain a valid game collection.');
}

// Match the API's ASCII-space trimming without scanning long padded fields
// repeatedly. Other whitespace inside a stored field keeps its original meaning.
function trimImportSpaces(value) {
  let start = 0, end = value.length;
  while (value[start] === ' ') start++;
  while (end > start && value[end - 1] === ' ') end--;
  return value.slice(start, end);
}

// Keep validation in sync with normalizeGame. Identify the row before asking
// for confirmation or sending the first group, including for legacy arrays.
function normalizeImportedGames(records) {
  if (!Array.isArray(records)) throw invalidCollection();
  if (records.length > MAX_COLLECTION_IMPORT_ROWS) throw tooManyImportedGames();
  const ids = new Set();
  const encoder = new TextEncoder();
  const trim = trimImportSpaces;
  const valid = (value, limit) => value.length > 0 && value.length <= limit * 2 && Array.from(value).length <= limit
    && !/[\x00-\x1f\x7f]/u.test(value) && (value.isWellFormed?.() ?? !/[\ud800-\udfff]/u.test(value));
  return records.map((record, index) => {
    const invalid = (field, english) => {
      const row = index + 1;
      const name = typeof record?.title === 'string' ? ' „' + record.title.slice(0, 60) + '”' : '';
      throw uiError(`Plik JSON nie zawiera poprawnej kolekcji gier. Pozycja ${row}${name} — ${field}.`,
        `The JSON file does not contain a valid game collection. Entry ${row}${name} — ${english}.`);
    };
    if (!record || typeof record !== 'object' || Array.isArray(record)) invalid('nieprawidłowy wpis', 'invalid entry');
    const game = backupGame(record);
    if (game.id != null && game.id !== '') {
      if (typeof game.id !== 'string' || !/^[a-z0-9-]{1,36}$/i.test(game.id)) invalid('nieprawidłowy identyfikator', 'invalid ID');
      const key = game.id.toLowerCase();
      if (ids.has(key)) invalid('powtórzony identyfikator', 'duplicate ID');
      ids.add(key);
    }
    if (typeof game.title !== 'string' || !valid(trim(game.title), 255)) invalid('nieprawidłowy tytuł', 'invalid title');
    const raw = game.platform;
    if (typeof raw !== 'string' && !(Array.isArray(raw) && raw.every(value => typeof value === 'string'))) {
      invalid('nieprawidłowa platforma', 'invalid platform');
    }
    const rawPlatform = Array.isArray(raw) ? platformListForStorage(gamePlatforms(raw)) : raw;
    const platforms = [...new Set(rawPlatform.split(',').map(trim).filter(Boolean))];
    const platform = platformListForStorage(platforms);
    if (platforms.length > 50 || !valid(platform, 400)) invalid('nieprawidłowa lista platform', 'invalid platform list');
    // Preserve the original serialized fields for ID-less legacy migrations.
    // Older versions used them to derive a repeatable ID on the server.
    game.platform = !game.id && encoder.encode(rawPlatform).length <= 1649 ? rawPlatform : platform;
    for (const [field, label] of [['edition', 'wydanie'], ['status', 'status']]) {
      const value = game[field];
      if (value != null && (typeof value !== 'string' || trim(value) && !valid(trim(value), 50))) invalid(label, field);
    }
    const cover = game.coverUrl ?? '';
    if (typeof cover !== 'string' || encoder.encode(cover).length > 65535) invalid('adres okładki', 'cover URL');
    const url = trim(cover);
    if (url && (!safeImageUrl(url) || /[\s\x00-\x1f\x7f\\]/u.test(url) || !/^https?:\/\/[^/]/i.test(url)
        || url.split(/[/?#]/)[2]?.includes('@'))) invalid('nieprawidłowy adres okładki', 'invalid cover URL');
    const time = game.createdAt ?? 0;
    const timestamp = typeof time === 'string' && /^[+-]?(?:0|[1-9]\d*)$/.test(time.trim()) ? Number(time) : time;
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) invalid('data dodania', 'creation date');
    // Padding alone can push an otherwise valid row past the request limit.
    // Compact only oversized rows, leaving space for the upload envelope.
    if (encoder.encode(JSON.stringify(game)).length > MAX_UPLOAD_REQUEST_BYTES - 256) {
      game.title = trim(game.title);
      game.platform = platform;
      if (game.edition != null) game.edition = trim(game.edition);
      if (game.status != null) game.status = trim(game.status);
      if (game.createdAt != null) game.createdAt = timestamp;
    }
    return game;
  });
}

// The file and the normalized staging table have separate size bounds.
// Include generated IDs, defaults, group brackets and UTF-8 bytes in the estimate.
function validateTransferSize(collection, decisions = []) {
  if (collection.length + decisions.length > MAX_COLLECTION_IMPORT_ROWS) throw tooManyImportedGames();
  const encoder = new TextEncoder();
  let total = 0;
  for (const records of [collection, decisions]) {
    for (const group of collectionGroups(records, encoder)) {
      const tuples = records === decisions ? group : group.map(game => [
        game.id || '0'.repeat(36), trimImportSpaces(game.title),
        game.id ? game.platform : platformListForStorage([...new Set(game.platform.split(',').map(trimImportSpaces).filter(Boolean))]),
        trimImportSpaces(game.edition ?? '') || 'Fizyczne', trimImportSpaces(game.coverUrl ?? ''),
        trimImportSpaces(game.status ?? '') || 'Do ogrania', Number(game.createdAt ?? 0),
      ]);
      total += encoder.encode(JSON.stringify(tuples)).length;
      if (total > MAX_COLLECTION_FILE_BYTES) throw collectionSizeError();
    }
  }
}

// Large files use this same script as a worker. Cancellation and fallback
// parsing share one cleanup path so a late worker reply cannot finish twice.
async function readCollectionFile(file, pending) {
  const parse = async () => JSON.parse(await file.text());
  if (file.size < WORKER_IMPORT_THRESHOLD || typeof Worker !== 'function') return parse();
  let worker;
  try { worker = new Worker(new URL('collection-transfer.js?v=20261216-audit', document.baseURI)); }
  catch { return parse(); }
  return new Promise((resolve, reject) => {
    function finish(read) {
      if (!pending.cancelRead) return;
      pending.cancelRead = null;
      worker.terminate();
      read();
    }
    pending.cancelRead = () => finish(() => reject(staleSessionError()));
    worker.onmessage = ({ data }) => finish(() => {
      if (data.tooMany) reject(tooManyImportedGames());
      else if (data.invalid) reject(new Error('Invalid collection JSON'));
      else resolve(data.records);
    });
    worker.onerror = worker.onmessageerror = () => finish(() => parse().then(resolve, reject));
    try { worker.postMessage(file); }
    catch { finish(() => parse().then(resolve, reject)); }
  });
}

function uncertainCollectionTransfer(error) {
  return error.timeout || error instanceof TypeError || error.status === 200
    || error.status === 408 || error.status >= 500 || error.payload?.code === 'collection_upload_uncertain';
}

// Retry only when the response was lost or the server was temporarily
// unavailable. Chunks and the final action support replay with the same ID.
async function sendCollectionPart(body, generation) {
  try { return await apiRequest('POST', body, generation); }
  catch (error) {
    if (ignoredSessionError(error) || !uncertainCollectionTransfer(error)) throw error;
    return apiRequest('POST', body, generation);
  }
}

function fitsCollectionRequest({ action, games }, encoder) {
  if (games.length > MAX_DIRECT_MIGRATION_ROWS) return false;
  let bytes = encoder.encode(JSON.stringify({ action, games: [] })).byteLength;
  for (const [index, game] of games.entries()) {
    bytes += encoder.encode(JSON.stringify(game)).byteLength + (index === 0 ? 0 : 1);
    if (bytes > MAX_REQUEST_BYTES) return false;
  }
  return true;
}

// The byte target is soft. Send a large row by itself and let the transport
// check the hard limit on the complete request, including the JSON envelope.
function* collectionGroups(collection, encoder) {
  let group = [];
  let bytes = 0;
  for (const game of collection) {
    const size = encoder.encode(JSON.stringify(game)).byteLength + 1;
    if (group.length && (group.length === MAX_UPLOAD_GROUP_ROWS || bytes + size > UPLOAD_GROUP_TARGET_BYTES)) {
      yield group;
      group = [];
      bytes = 0;
    }
    group.push(game);
    bytes += size;
  }
  if (group.length) yield group;
}

// A replace always stages against the version presented at confirmation.
async function submitCollectionTransfer(mode, records, generation, normalize = true, expectedCollectionVersion, decisions = []) {
  const collection = normalize ? normalizeImportedGames(records) : records;
  if (normalize) validateTransferSize(collection, decisions);
  const encoder = new TextEncoder();
  const singleRequest = { action: mode, games: collection };
  if (mode === 'migrate' && fitsCollectionRequest(singleRequest, encoder)) {
    return apiRequest('POST', singleRequest, generation);
  }
  const transfer = { id: crypto.randomUUID().replaceAll('-', ''), generation, finishing: false };
  const previous = previousCollectionUpload;
  collectionUpload = transfer;
  try {
    const start = await sendCollectionPart({ action: 'collection-upload-start', uploadId: transfer.id, mode,
      size: collection.length + decisions.length, format: decisions.length ? 'backup' : 'rows',
      ...(mode === 'replace' ? { expectedCollectionVersion } : {}),
      ...(previous?.generation === generation && previous.id !== transfer.id ? { supersedes: previous.id } : {}),
    }, generation);
    if (typeof start.uploadId !== 'string' || !start.uploadId || start.offset !== 0) {
      throw uiError('Nie udało się rozpocząć przesyłania kolekcji.', 'Could not start the collection upload.');
    }
    if (previousCollectionUpload === previous) previousCollectionUpload = null;
    const uploadId = start.uploadId;
    transfer.id = uploadId;
    // Both sides count staged rows, regardless of their encoded byte size.
    let offset = 0;
    for (const [field, rows] of [['games', collection], ['decisions', decisions]]) {
      for (const records of collectionGroups(rows, encoder)) {
        const group = await sendCollectionPart({ action: 'collection-upload-group', uploadId, offset, [field]: records }, generation);
        offset += records.length;
        if (group.offset !== offset) {
          throw uiError('Zapis przesyłanej kolekcji został przerwany.', 'The collection upload was interrupted.');
        }
        if (mode === 'replace') {
          const count = collection.length + decisions.length;
          transferStatus(`Przesyłanie danych · ${offset} / ${count}`, `Uploading data · ${offset} / ${count}`);
        }
      }
    }
    transfer.finishing = true;
    let result;
    try {
      result = await sendCollectionPart({ action: 'collection-upload-commit', uploadId, commitOnly: true }, generation);
    } catch (error) {
      if (ignoredSessionError(error) || !uncertainCollectionTransfer(error)) throw error;
      // The commit may have succeeded even if its response was lost.
      // Look up the receipt for this upload before offering a new import.
      result = await apiRequest('POST', { action: 'collection-upload-result', uploadId }, generation)
        .catch(statusError => {
          if (ignoredSessionError(statusError)) throw statusError;
        });
    }
    if (result?.committed !== true || !Number.isSafeInteger(result.inserted)
        || result.inserted < 0 || result.inserted > collection.length || mode === 'replace' && result.inserted !== collection.length) {
      await apiRequest('GET', undefined, generation, { reloadCollection: true }).catch(() => {});
      throw uiError('Nie udało się potwierdzić importu. Sprawdź aktualną kolekcję przed ponowieniem.',
        'Could not confirm the import. Check your current collection before retrying.');
    }
    if (mode === 'replace') {
      if (typeof collectionActions !== 'undefined') collectionActions?.clear();
      clearCoverBackups();
    }
    try { await apiRequest('GET', undefined, generation, { reloadCollection: true }); }
    catch (error) {
      if (ignoredSessionError(error)) throw error;
      if (importPending?.restoring) {
        throw uiError('Kolekcja została zapisana. Nie udało się jej wczytać, więc nie przywrócono jeszcze okładek. Zachowaj plik kopii.',
          'The collection was saved. It could not be reloaded, so cover files have not been restored yet. Keep the backup file.');
      }
      throw uiError('Kolekcja została zapisana. Odśwież stronę, aby wczytać zapisane dane.',
        'The collection was saved. Reload the page to load the saved data.');
    }
    return result;
  } catch (error) {
    if (!ignoredSessionError(error) && generation === sessionGeneration) {
      previousCollectionUpload = transfer;
      if (!transfer.finishing || error.payload?.code === 'collection_changed') {
        void apiRequest('POST', { action: 'collection-upload-cancel', uploadId: transfer.id }, generation).catch(() => {});
      }
      if (error.payload?.code === 'collection_changed') {
        await apiRequest('GET', undefined, generation, { reloadCollection: true }).catch(() => {});
      }
    }
    throw error;
  } finally {
    if (collectionUpload === transfer) collectionUpload = null;
  }
}

// Release the object URL once the browser has started the download.
function downloadCollectionJson(contents, filename) {
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function transferStatus(polish, english) {
  const node = $('collectionTransferStatus');
  if (!node) return;
  setUiText(node, polish, english);
  node.hidden = !polish;
}

function updateTransferControls() {
  const busy = Boolean(importPending || exportPending);
  $('exportBtn').disabled = busy;
  $('importBtn').disabled = busy;
  if ($('includeBackupExtras')) $('includeBackupExtras').disabled = busy;
  if (!busy) transferStatus('', '');
}

async function exportCollection() {
  if (exportPending || importPending || !privateViewUsable()) return;
  const generation = sessionGeneration;
  const pending = { controller: new AbortController() };
  const includeExtras = $('includeBackupExtras')?.checked !== false;
  exportPending = pending;
  updateTransferControls();
  transferStatus('Przygotowywanie aktualnej kopii…', 'Preparing an up-to-date backup…');
  try {
    // Always use a new, complete server snapshot, including after a failed
    // post-import refresh. The local view can be older than another tab.
    const snapshot = await apiRequest('GET', undefined, generation, { reloadCollection: true });
    const collection = normalizeImportedGames(snapshot.games);
    const details = await apiRequest('POST', { action: 'collection-version', details: true }, generation);
    const { contents, missing } = await collectionArchive.write(snapshot, collection, details, includeExtras, generation, pending);
    await ensurePrivateSessionReady(generation);
    if (pending !== exportPending) return;
    downloadCollectionJson(contents, 'savepoint-kolekcja.json');
    if (missing) {
      alert(uiText(`Kopia pobrana. Liczba okładek zapisanych tylko jako adres, bez prywatnego pliku — ${missing}.`,
        `Backup downloaded. Covers saved as links only, without private files — ${missing}.`));
    } else notify('Kopia kolekcji pobrana', 'Collection backup downloaded');
  } catch (error) {
    if (!ignoredSessionError(error) && generation === sessionGeneration && !logoutPending) {
      alert(error?.englishMessage || error?.payload?.error ? uiText(...uiErrorText(error))
        : uiText('Nie udało się pobrać aktualnej kopii. Spróbuj ponownie.', 'Could not download an up-to-date backup. Try again.'));
    }
  } finally {
    pending.controller.abort();
    if (exportPending === pending) {
      exportPending = null;
      updateTransferControls();
    }
  }
}

function importQuestion(archive, current) {
  const count = archive.collection.length;
  const summary = uiText(
    `Zaimportować ${count} ${polishGameUnit(count, true)}? Obecna kolekcja zostanie zastąpiona.`,
    `Import ${count} ${count === 1 ? 'game' : 'games'}? This will replace your current collection.`);
  const lines = [summary];
  if (Number.isSafeInteger(current.gameCount)) {
    lines.push(uiText(`Obecna liczba gier — ${current.gameCount}.`, `Current game count — ${current.gameCount}.`));
  }
  if (archive.collectionVersion !== undefined && archive.collectionVersion !== current.collectionVersion) {
    lines.push(uiText('Ta kopia pochodzi z innej wersji kolekcji. Możesz utracić późniejsze zmiany.',
      'This backup is from a different collection version. You could lose later changes.'));
  }
  lines.push(uiText(`Prywatne okładki w kopii — ${archive.images.length}. Decyzje o powtórzeniach — ${archive.decisions.length}.`,
    `Private covers in this backup — ${archive.images.length}. Duplicate decisions — ${archive.decisions.length}.`));
  if (current.decisionCount) {
    lines.push(uiText(`Dotychczasowe decyzje (${current.decisionCount}) zostaną zastąpione decyzjami z kopii.`,
      `Existing decisions (${current.decisionCount}) will be replaced by those in the backup.`));
  }
  return lines.join('\n');
}

function initializeCollectionTransfer() {
  addEventListener('pagehide', event => {
    if (event.persisted || !collectionUpload || collectionUpload.finishing
        || collectionUpload.generation !== sessionGeneration) return;
    void fetch(API_URL, { method: 'POST', credentials: 'same-origin', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'collection-upload-cancel', uploadId: collectionUpload.id }),
    }).catch(() => {});
  });
  $('exportBtn').onclick = exportCollection;
  // A failed migration must leave a recovery path. On shared devices the owner
  // can download the original bytes and then clear only the legacy local copy.
  const downloadLegacyButton = $('downloadLegacyBtn');
  if (downloadLegacyButton) downloadLegacyButton.onclick = () => {
    if (!privateViewUsable()) return;
    const original = readLegacyArchive();
    if (original !== null) downloadCollectionJson(original, 'savepoint-stara-kolekcja.json');
  };
  const removeLegacyButton = $('removeLegacyBtn');
  if (removeLegacyButton) removeLegacyButton.onclick = () => {
    if (!privateViewUsable() || readLegacyArchive() === null) return;
    if (!confirm(uiText('Czy zapisałeś plik ze starszą kolekcją? Potwierdź, aby usunąć jej kopię z tej przeglądarki.',
      'Have you saved the older collection file? Confirm to remove its copy from this browser.'))) return;
    try {
      localStorage.removeItem(LEGACY_KEY);
      showLegacyArchiveControls(false);
      notify('Usunięto starszą kopię z przeglądarki', 'Removed the older copy from this browser');
    } catch {
      notify('Nie udało się usunąć starszej kopii', 'Could not remove the older copy');
    }
  };
  $('importBtn').onclick = () => { if (!importPending && !exportPending && privateViewUsable()) $('importFile').click(); };
  // Read and validate the JSON file, then require explicit confirmation
  // before asking the server to replace the current collection.
  $('importFile').onchange = async event => {
    const file = event.target.files[0];
    if (!file) {
      event.target.value = '';
      return;
    }
    if (importPending || exportPending) {
      event.target.value = '';
      return;
    }
    const generation = sessionGeneration;
    const pending = {};
    const input = event.target;
    // Clear the picker immediately so the same backup can be retried. A late
    // result must not clear the value of a file picked by a newer session.
    input.value = '';
    importPending = pending;
    updateTransferControls();
    transferStatus('Sprawdzanie kopii…', 'Checking backup…');
    try {
      await ensurePrivateSessionReady(generation);
      ensureCurrentSession(generation);
      let archive;
      try { archive = await collectionArchive.read(file, pending, generation); }
      catch (error) {
        if (ignoredSessionError(error) || error?.englishMessage) throw error;
        throw uiError('Nie udało się odczytać pliku JSON. Wybierz poprawny eksport Savepoint.',
          'Could not read the JSON file. Choose a valid Savepoint export.');
      }
      ensureCurrentSession(generation);
      await ensurePrivateSessionReady(generation);
      const { collection, decisions, images } = archive;
      validateTransferSize(collection, decisions);
      const current = await apiRequest('POST', { action: 'collection-version', details: true }, generation);
      if (!Number.isSafeInteger(current.collectionVersion) || current.collectionVersion < 0) {
        throw uiError('Nie udało się odczytać bieżącej wersji kolekcji.', 'Could not read the current collection version.');
      }
      await ensurePrivateSessionReady(generation);
      if (confirm(importQuestion(archive, current))) {
        ensureCurrentSession(generation);
        pending.restoring = images.length > 0;
        await submitCollectionTransfer('replace', collection, generation, false, current.collectionVersion, decisions);
        ensureCurrentSession(generation);
        const failed = images.length ? await collectionArchive.restore(images, generation) : 0;
        ensureCurrentSession(generation);
        if (failed) {
          alert(uiText(`Kolekcja została zapisana. Nie udało się odtworzyć ${failed} z ${images.length} okładek. Zachowaj plik kopii.`,
            `The collection was saved. Could not restore ${failed} of ${images.length} covers. Keep the backup file.`));
        } else notify('Kolekcja zaimportowana do bazy danych', 'Collection imported into the database');
      }
    } catch (error) {
      if (!ignoredSessionError(error) && generation === sessionGeneration && !logoutPending) {
        alert(uiText(...uiErrorText(error)) || uiText('Nie udało się zaimportować kolekcji.', 'Could not import the collection.'));
      }
    } finally {
      if (importPending === pending) {
        importPending = null;
        updateTransferControls();
        if (pending.restoring) scheduleCoverBackupWorker();
      }
    }
  };
}

if (typeof WorkerGlobalScope === 'function' && globalThis instanceof WorkerGlobalScope) {
  globalThis.onmessage = async ({ data: file }) => {
    try {
      const records = JSON.parse(await file.text());
      if (!Array.isArray(records)) globalThis.postMessage({ records: null });
      else if (records.length > MAX_COLLECTION_IMPORT_ROWS) globalThis.postMessage({ tooMany: true });
      else globalThis.postMessage({
        records: records.map(record => record && typeof record === 'object' && !Array.isArray(record) ? backupGame(record) : null),
      });
    } catch { globalThis.postMessage({ invalid: true }); }
  };
}
