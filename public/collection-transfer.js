// Read and write collection backups using the same game shape as the API.
let importPending = null;
let collectionUpload = null;
let previousCollectionUpload = null;
const MAX_COLLECTION_FILE_BYTES = 40 * 1024 * 1024;
const MAX_COLLECTION_IMPORT_ROWS = 10000;
const MAX_DIRECT_MIGRATION_ROWS = 5000;
const MAX_UPLOAD_GROUP_ROWS = 128;
const UPLOAD_GROUP_TARGET_BYTES = 48000;
const WORKER_IMPORT_THRESHOLD = 512 * 1024;

function clearCollectionImport() {
  $('importFile').value = '';
  importPending?.cancelRead?.();
  importPending = null;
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
  return uiError('Kopia kolekcji może zawierać najwyżej 10 000 gier.',
    'A collection backup can contain at most 10,000 games.');
}

function validImportRecord(game) {
  if (typeof game?.title !== 'string') return false;
  const title = game.title.trim();
  if (!title || Array.from(title).length > 255) return false;

  // Older exports can store platforms as an array or a comma-separated string.
  const { platform } = game;
  if (typeof platform !== 'string' && !(Array.isArray(platform) && platform.every(item => typeof item === 'string'))) {
    return false;
  }
  return gamePlatforms(platform).length > 0;
}

function normalizeImportedGames(records) {
  if (Array.isArray(records) && records.length > MAX_COLLECTION_IMPORT_ROWS) {
    throw tooManyImportedGames();
  }
  if (!Array.isArray(records) || !records.every(validImportRecord)) {
    throw uiError('Plik JSON nie zawiera poprawnej kolekcji gier.', 'The JSON file does not contain a valid game collection.');
  }
  return records.map(record => ({
    ...backupGame(record),
    platform: Array.isArray(record.platform) ? platformListForStorage(gamePlatforms(record.platform)) : record.platform,
  }));
}

// Large files use this same script as a worker. Cancellation and fallback
// parsing share one cleanup path so a late worker reply cannot finish twice.
async function readCollectionFile(file, pending) {
  const parse = async () => JSON.parse(await file.text());
  if (file.size < WORKER_IMPORT_THRESHOLD || typeof Worker !== 'function') return parse();
  let worker;
  try { worker = new Worker(new URL('collection-transfer.js?v=20261202', document.baseURI)); }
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
async function submitCollectionTransfer(mode, records, generation, normalize = true, expectedCollectionVersion) {
  const collection = normalize ? normalizeImportedGames(records) : records;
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
      size: collection.length, format: 'rows',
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
    for (const games of collectionGroups(collection, encoder)) {
      const group = await sendCollectionPart({ action: 'collection-upload-group', uploadId, offset, games }, generation);
      offset += games.length;
      if (group.offset !== offset) {
        throw uiError('Zapis przesyłanej kolekcji został przerwany.', 'The collection upload was interrupted.');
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
    if (result?.committed !== true || !Number.isSafeInteger(result.inserted)) {
      await apiRequest('GET', undefined, generation, { reloadCollection: true }).catch(() => {});
      throw uiError('Nie udało się potwierdzić importu. Sprawdź aktualną kolekcję przed ponowieniem.',
        'Could not confirm the import. Check your current collection before retrying.');
    }
    if (mode === 'replace' && typeof collectionActions !== 'undefined') collectionActions?.clear();
    try { await apiRequest('GET', undefined, generation, { reloadCollection: true }); }
    catch (error) {
      if (ignoredSessionError(error)) throw error;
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

function initializeCollectionTransfer() {
  addEventListener('pagehide', event => {
    if (event.persisted || !collectionUpload || collectionUpload.finishing
        || collectionUpload.generation !== sessionGeneration) return;
    void fetch(API_URL, { method: 'POST', credentials: 'same-origin', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'collection-upload-cancel', uploadId: collectionUpload.id }),
    }).catch(() => {});
  });
  $('exportBtn').onclick = () => {
    if (!privateViewUsable()) return;
    downloadCollectionJson(JSON.stringify(games.map(backupGame)), 'savepoint-kolekcja.json');
    notify('Kopia kolekcji pobrana', 'Collection backup downloaded');
  };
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
  $('importBtn').onclick = () => { if (!importPending && privateViewUsable()) $('importFile').click(); };
  // Read and validate the JSON file, then require explicit confirmation
  // before asking the server to replace the current collection.
  $('importFile').onchange = async event => {
    const file = event.target.files[0];
    if (!file) {
      event.target.value = '';
      return;
    }
    if (importPending) return;
    const generation = sessionGeneration;
    const pending = {};
    const input = event.target;
    // Clear the picker immediately so the same backup can be retried. A late
    // result must not clear the value of a file picked by a newer session.
    input.value = '';
    importPending = pending;
    try {
      await ensurePrivateSessionReady(generation);
      ensureCurrentSession(generation);
      if (file.size > MAX_COLLECTION_FILE_BYTES) {
        throw uiError('Plik kopii kolekcji nie może przekraczać 40 MiB.',
          'A collection backup file cannot exceed 40 MiB.');
      }
      let imported;
      try { imported = await readCollectionFile(file, pending); }
      catch (error) {
        if (ignoredSessionError(error) || error?.englishMessage) throw error;
        throw uiError('Nie udało się odczytać pliku JSON. Wybierz poprawny eksport Savepoint.',
          'Could not read the JSON file. Choose a valid Savepoint export.');
      }
      ensureCurrentSession(generation);
      await ensurePrivateSessionReady(generation);
      const collection = normalizeImportedGames(imported);
      const { collectionVersion } = await apiRequest('POST', { action: 'collection-version' }, generation);
      if (!Number.isSafeInteger(collectionVersion) || collectionVersion < 0) {
        throw uiError('Nie udało się odczytać bieżącej wersji kolekcji.', 'Could not read the current collection version.');
      }
      const count = collection.length;
      const unit = count === 1 ? 'game' : 'games';
      if (confirm(uiText(`Zaimportować ${count} gier? Obecna kolekcja zostanie zastąpiona.`,
        `Import ${count} ${unit}? This will replace your current collection.`))) {
        ensureCurrentSession(generation);
        await submitCollectionTransfer('replace', collection, generation, false, collectionVersion);
        ensureCurrentSession(generation);
        notify('Kolekcja zaimportowana do bazy danych', 'Collection imported into the database');
      }
    } catch (error) {
      if (!ignoredSessionError(error) && generation === sessionGeneration && !logoutPending) {
        alert(uiText(...uiErrorText(error)) || uiText('Nie udało się zaimportować kolekcji.', 'Could not import the collection.'));
      }
    } finally {
      if (importPending === pending) {
        importPending = null;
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
        records: records.map(record => record && typeof record === 'object' ? backupGame(record) : null),
      });
    } catch { globalThis.postMessage({ invalid: true }); }
  };
}
