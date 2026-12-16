// Version 2 stays valid JSON. A fixed-width UTF-8 byte count lets us read
// the small manifest first, then one base64 image at a time with Blob.slice.
// Exported games have no session data or internal revision tokens.
const collectionArchive = (() => {
  const prefix = '{"savepoint":2,"bytes":"';
  const hashField = '","sha256":"';
  const headerEnd = '","snapshot":';
  const imageStart = ',"covers":[';
  const maxImageBytes = 5 * 1024 * 1024;
  const maxImageTotal = 512 * 1024 * 1024;
  const invalid = () => uiError('Kopia jest uszkodzona lub niekompletna. Sprawdź plik i spróbuj ponownie.',
    'The backup is damaged or incomplete. Check the file and try again.');
  const changed = () => Object.assign(uiError('Kolekcja zmieniła się podczas eksportu. Pobierz kopię ponownie.',
    'The collection changed during export. Download a new backup.'), { collectionChanged: true });

  async function checksum(bytes) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function encode(bytes) {
    if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    }
    return btoa(binary);
  }

  async function decode({ data, size, sha256 }) {
    const base64 = await data.text();
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw invalid();
    const bytes = typeof Uint8Array.fromBase64 === 'function'
      ? Uint8Array.fromBase64(base64) : Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    if (bytes.length !== size || await checksum(bytes) !== sha256) throw invalid();
    return bytes;
  }

  function verifyDecisions(collection, decisions) {
    if (!Array.isArray(decisions)) throw invalid();
    if (collection.length + decisions.length > MAX_COLLECTION_IMPORT_ROWS) throw tooManyImportedGames();
    const ids = new Set(collection.map(game => game.id));
    const seen = new Set();
    for (const pair of decisions) {
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(id => typeof id === 'string' && id && ids.has(id))
          || pair[0] >= pair[1] || seen.has(pair.join('/'))) throw invalid();
      seen.add(pair.join('/'));
    }
  }

  async function readDecisions(collection, version, count, generation) {
    if (collection.length + count > MAX_COLLECTION_IMPORT_ROWS) throw tooManyImportedGames();
    const decisions = [];
    while (decisions.length < count) {
      const page = await apiRequest('POST', { action: 'collection-backup-decisions',
        collectionVersion: version, after: decisions.at(-1) }, generation);
      if (!Array.isArray(page.decisions) || !page.decisions.length || page.decisions.length > 512) throw changed();
      decisions.push(...page.decisions);
    }
    if (decisions.length !== count) throw changed();
    verifyDecisions(collection, decisions);
    return decisions;
  }

  async function readCover(game, generation, pending) {
    await ensurePrivateSessionReady(generation);
    const revision = coverRevision(game);
    if (!revision) throw changed();
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, 30000);
    const signal = pending.controller.signal;
    if (signal.aborted) abort();
    signal.addEventListener('abort', abort, { once: true });
    try {
      const response = await fetch(localCoverUrl(game.id, revision) + '&backup=1', {
        credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
      });
      ensureCurrentSession(generation);
      if (response.status === 401) {
        handleSessionExpired();
        throw staleSessionError();
      }
      if (response.status === 204) return null;
      if (response.status === 404) throw changed();
      if (response.status !== 200 || !response.headers.get('Content-Type')?.startsWith('image/')
          || Number(response.headers.get('Content-Length')) > maxImageBytes) throw invalid();
      const bytes = new Uint8Array(await response.arrayBuffer());
      ensureCurrentSession(generation);
      const expected = response.headers.get('Content-Length');
      if (!bytes.length || bytes.length > maxImageBytes || expected && bytes.length !== Number(expected)) throw invalid();
      return bytes;
    } catch (error) {
      if (ignoredSessionError(error) || error?.collectionChanged) throw error;
      throw uiError('Nie udało się pobrać prywatnej okładki. Spróbuj ponownie lub wyłącz dołączanie okładek i decyzji.',
        'Could not download a private cover. Retry or turn off including covers and decisions.');
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }

  async function write(snapshot, collection, details, includeExtras, generation, pending) {
    const version = snapshot.collectionVersion;
    if (!Number.isSafeInteger(version) || version !== details.collectionVersion || details.gameCount !== collection.length
        || !Number.isSafeInteger(details.decisionCount) || details.decisionCount < 0) throw changed();
    const decisions = includeExtras ? await readDecisions(collection, version, details.decisionCount, generation) : [];
    validateTransferSize(collection, decisions);
    const images = [];
    const parts = [];
    let total = 0;
    let missing = 0;
    if (includeExtras) {
      // Only fetch each distinct URL once. Do not retry a missing private copy
      // against its public origin, which may have changed or disappeared.
      const unique = new Map();
      for (const game of snapshot.games) if (game.coverUrl) unique.set(game.coverUrl, game);
      const queue = unique.values();
      let done = 0;
      const worker = async () => {
        for (const game of queue) {
          if (pending.controller.signal.aborted) throw staleSessionError();
          const bytes = await readCover(game, generation, pending);
          if (bytes) {
            total += bytes.length;
            if (total > maxImageTotal) throw invalid();
            const sha256 = await checksum(bytes);
            ensureCurrentSession(generation);
            images.push({ id: game.id, size: bytes.length, sha256 });
            parts.push(new Blob([parts.length ? ',"' : '"', encode(bytes), '"']));
          } else missing++;
          if (pending.controller.signal.aborted) return;
          done++;
          transferStatus(`Pobieranie okładek · ${done} / ${unique.size}`, `Downloading covers · ${done} / ${unique.size}`);
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, unique.size) }, worker));
    }
    let contents;
    if (!images.length && !decisions.length) {
      contents = JSON.stringify(collection);
      if (new TextEncoder().encode(contents).length > MAX_COLLECTION_FILE_BYTES) throw collectionSizeError();
    } else {
      const manifest = new Blob([JSON.stringify({ collectionVersion: version, games: collection, decisions, images })]);
      if (manifest.size > MAX_COLLECTION_FILE_BYTES) throw collectionSizeError();
      // Protect the game-to-cover links and review decisions as well as each
      // image. Compute the checksum over the exact stored UTF-8 bytes.
      const hash = await checksum(await manifest.arrayBuffer());
      contents = new Blob([prefix, String(manifest.size).padStart(8, '0'), hashField, hash, headerEnd,
        manifest, imageStart, ...parts, ']}'], { type: 'application/json' });
    }
    // A long download can span changes made by another tab. Never present
    // mixed or stale data as a successful backup.
    if (images.length || missing || decisions.length) {
      const current = await apiRequest('POST', { action: 'collection-version' }, generation);
      if (current.collectionVersion !== version) throw changed();
    }
    return { contents, missing };
  }

  async function read(file, pending, generation) {
    if (!file.slice || await file.slice(0, prefix.length).text() !== prefix) {
      if (file.size > MAX_COLLECTION_FILE_BYTES) throw collectionSizeError();
      return { collection: normalizeImportedGames(await readCollectionFile(file, pending)), decisions: [], images: [] };
    }
    const start = prefix.length + 8 + hashField.length + 64 + headerEnd.length;
    const header = await file.slice(prefix.length, start).text();
    const match = /^(\d{8})","sha256":"([0-9a-f]{64})","snapshot":$/.exec(header);
    if (!match || !Number(match[1])) throw invalid();
    const size = Number(match[1]);
    if (size > MAX_COLLECTION_FILE_BYTES) throw collectionSizeError();
    let offset = start + size;
    const manifest = file.slice(start, offset);
    if (manifest.size !== size || await checksum(await manifest.arrayBuffer()) !== match[2]) throw invalid();
    ensureCurrentSession(generation);
    const content = JSON.parse(await manifest.text());
    const collection = normalizeImportedGames(content?.games);
    if (collection.some(game => !game.id)) throw invalid();
    const { decisions, images, collectionVersion } = content;
    verifyDecisions(collection, decisions);
    const urls = new Map(collection.map(game => [game.id, game.coverUrl]));
    if (!Array.isArray(images) || images.length > collection.length || !Number.isSafeInteger(collectionVersion)
        || collectionVersion < 0) throw invalid();
    const expect = async text => {
      if (await file.slice(offset, offset + text.length).text() !== text) throw invalid();
      offset += text.length;
    };
    await expect(imageStart);
    const seen = new Set();
    let total = 0;
    // Verify every image before confirmation. Retain file slices instead of
    // the decoded content, which can be much larger than the game data.
    for (const [index, image] of images.entries()) {
      ensureCurrentSession(generation);
      const url = urls.get(image?.id);
      if (typeof image?.id !== 'string' || !url || seen.has(url) || !Number.isSafeInteger(image.size) || image.size < 1 || image.size > maxImageBytes
          || !/^[a-f0-9]{64}$/.test(image.sha256)) throw invalid();
      total += image.size;
      if (total > maxImageTotal) throw invalid();
      seen.add(url);
      await expect(index ? ',"' : '"');
      const end = offset + 4 * Math.ceil(image.size / 3);
      image.data = file.slice(offset, end);
      image.url = url;
      await decode(image);
      offset = end;
      await expect('"');
      ensureCurrentSession(generation);
      transferStatus(`Sprawdzanie okładek · ${index + 1} / ${images.length}`, `Checking covers · ${index + 1} / ${images.length}`);
    }
    await expect(']}');
    if (offset !== file.size) throw invalid();
    return { collection, decisions, images, collectionVersion };
  }

  async function restoreOne(image, game, generation) {
    if (!game || game.coverUrl !== image.url || !coverRevision(game)) return false;
    const coverBytes = await decode(image);
    const body = { action: 'restore-cover', id: game.id, revision: coverRevision(game) };
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 500 * attempt));
      let backup;
      try {
        ({ backup } = await apiRequest('POST', body, generation, { coverBytes, timeoutMs: 30000 }));
      } catch (error) {
        if (attempt === 0 && !ignoredSessionError(error) && uncertainCollectionTransfer(error)) continue;
        throw error;
      }
      if (backup?.status === 'busy') continue;
      if (backup?.status === 'quota') {
        coverQuotaSkipped.add(image.url);
        updateCoverQuotaWarning();
      }
      if (!['cached', 'saved'].includes(backup?.status)) return false;
      markCoverBackupReady(image.url);
      coverBackupAttempted.add(image.url);
      return true;
    }
    return false;
  }

  async function restore(images, generation) {
    const saved = new Map(games.map(game => [game.id, game]));
    let failed = 0;
    // R2 has a separate storage quota and serializes reservations. A failed
    // image write must not be reported as a failed game import or a full success.
    for (const [index, image] of images.entries()) {
      ensureCurrentSession(generation);
      transferStatus(`Przywracanie okładek · ${index + 1} / ${images.length}`, `Restoring covers · ${index + 1} / ${images.length}`);
      try {
        if (!await restoreOne(image, saved.get(image.id), generation)) failed++;
      } catch (error) {
        if (ignoredSessionError(error)) throw error;
        failed++;
      }
    }
    return failed;
  }

  return { write, read, restore };
})();
