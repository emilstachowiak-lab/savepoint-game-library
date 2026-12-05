// Selection and undo belong to the current signed-in view.
function createCollectionActions() {
  const toggle = $('bulkToggle');
  const editor = $('bulkEditor');
  const form = $('bulkEditForm');
  const undoBanner = $('collectionUndo');
  if (!toggle || !editor || !form || !undoBanner) return null;

  const limit = 100;
  const selection = new Map();
  let filtered = [];
  let selecting = false;
  let preview = null;
  let saving = false;
  let undo = null;
  let undoTimer;

  function bulkMessage(polish, english) {
    setUiText($('bulkPreview'), polish, english);
    $('bulkPreview').hidden = !polish;
  }

  function resetPreview() {
    preview = null;
    $('bulkConfirm').hidden = true;
    bulkMessage('');
  }

  function refreshCards(cards = null) {
    const selector = 'input[data-bulk-game]';
    const controls = cards
      ? cards.flatMap(card => [...card.querySelectorAll(selector)])
      : $('grid').querySelectorAll(selector);
    for (const control of controls) {
      control.parentElement.hidden = !selecting;
      control.checked = selection.has(control.dataset.bulkGame);
      control.disabled = saving;
    }

    const active = selecting && $('grid').querySelector('.theme3d-case[aria-current="true"]');
    const current = $('bulkCurrentGame');
    const checkbox = $('bulkCurrentCheckbox');
    current.hidden = !active;
    if (active) {
      const id = active.dataset.gameId;
      checkbox.dataset.bulkGame = id;
      checkbox.checked = selection.has(id);
      checkbox.disabled = saving;
      $('bulkCurrentTitle').textContent = filtered.find(entry => entry.game.id === id)?.game.title ?? '';
    } else {
      delete checkbox.dataset.bulkGame;
      $('bulkCurrentTitle').textContent = '';
    }
  }

  function refreshControls() {
    toggle.setAttribute('aria-expanded', String(selecting));
    setUiText(toggle, selecting ? 'Zakończ wybór' : 'Zaznacz gry', selecting ? 'Finish selection' : 'Select games');
    toggle.disabled = saving || (!games.length && !selecting);
    editor.hidden = !selecting;
    $('bulkSelectFiltered').disabled = saving || !filtered.length;
    $('bulkClear').disabled = saving || !selection.size;
    $('bulkFields').disabled = saving || !selection.size;
    $('bulkPlatforms').disabled = !$('bulkPlatformMode').value;
    $('bulkConfirm').disabled = saving;
    setUiText($('bulkSelectionCount'), `Zaznaczono ${selection.size} z maks. ${limit} gier`,
      `${selection.size} selected, up to ${limit} games`);
  }

  function setEntries(entries) {
    filtered = entries;
    if (selection.size) {
      const revisions = new Map(games.map(game => [game.id, game.revision]));
      let changed = false;
      for (const [id, revision] of selection) {
        if (revisions.get(id) === revision) continue;
        selection.delete(id);
        changed = true;
      }
      if (changed) resetPreview();
    }
    refreshControls();
  }

  function selectionChanged() {
    resetPreview();
    refreshControls();
    refreshCards();
  }

  function updateSelection(control) {
    if (!selecting || saving || !privateViewUsable()) return;
    const id = control.dataset.bulkGame;
    if (!id) return;
    if (!control.checked) selection.delete(id);
    else {
      const game = games.find(item => item.id === id);
      if (selection.size >= limit || !game?.revision) {
        control.checked = false;
        bulkMessage('Możesz zaznaczyć najwyżej 100 aktualnych wpisów.', 'You can select up to 100 current entries.');
        return;
      }
      selection.set(id, game.revision);
    }
    selectionChanged();
  }

  function enterOrLeave() {
    if (saving || !privateViewUsable()) return;
    selecting = !selecting;
    if (!selecting) {
      selection.clear();
      form.reset();
    }
    selectionChanged();
  }

  function selectFiltered() {
    if (!selecting || saving || !privateViewUsable()) return;
    const additions = filtered.map(({ game }) => game)
      .filter(game => game.revision && !selection.has(game.id));
    if (selection.size + additions.length > limit) {
      bulkMessage('Zawęź filtry lub zaznacz gry pojedynczo. Limit to 100 wpisów.',
        'Narrow the filters or select games individually. The limit is 100 entries.');
      return;
    }
    for (const game of additions) selection.set(game.id, game.revision);
    selectionChanged();
  }

  function makePreview(event) {
    event.preventDefault();
    if (!selecting || saving || !selection.size || !privateViewUsable()) return;
    const status = $('bulkStatus').value;
    const edition = $('bulkEdition').value;
    const mode = $('bulkPlatformMode').value;
    const platformNames = mode ? gamePlatforms($('bulkPlatforms').value) : [];
    const platformValue = platformListForStorage(platformNames);
    if (mode && (!platformNames.length || platformNames.length > 50 || Array.from(platformValue).length > 400)) {
      bulkMessage('Wpisz od 1 do 50 platform. Cała lista może mieć do 400 znaków.',
        'Enter 1 to 50 platforms. The full list can contain up to 400 characters.');
      $('bulkPlatforms').focus();
      return;
    }

    const records = [];
    let changesStatus = false, changesEdition = false, changesPlatform = false;
    for (const game of games) {
      if (!selection.has(game.id) || selection.get(game.id) !== game.revision) continue;
      const changeStatus = Boolean(status && status !== game.status);
      const changeEdition = Boolean(edition && edition !== game.edition);
      const existing = gamePlatforms(game.platform);
      const platforms = mode === 'add' ? [...new Set([...existing, ...platformNames])] : platformNames;
      const platformResult = platformListForStorage(platforms);
      if (mode && (platforms.length > 50 || Array.from(platformResult).length > 400)) {
        bulkMessage(`Lista platform gry „${game.title}” przekroczyłaby limit.`,
          `The platform list for “${game.title}” would exceed the limit.`);
        return;
      }
      const changePlatform = Boolean(mode && platformResult !== platformListForStorage(existing));
      if (!changeStatus && !changeEdition && !changePlatform) continue;
      records.push([game.id, game.revision]);
      changesStatus ||= changeStatus;
      changesEdition ||= changeEdition;
      changesPlatform ||= changePlatform;
    }
    if (!records.length) {
      bulkMessage('Wybrane wpisy mają już te wartości.', 'The selected entries already have these values.');
      return;
    }

    const platform = changesPlatform ? { mode, value: platformValue } : null;
    preview = { action: 'collection-bulk-edit', games: records, confirmed: true, delta: true,
      ...(changesStatus ? { status } : {}), ...(changesEdition ? { edition } : {}), ...(platform ? { platform } : {}) };
    const details = [
      changesStatus ? [`Status – ${status}`, `Status – ${englishGameLabels.status.get(status)}`] : null,
      changesEdition ? [`Wydanie – ${edition}`, `Edition – ${englishGameLabels.edition.get(edition)}`] : null,
      platform ? [`${mode === 'add' ? 'Dodaj platformy' : 'Zastąp platformy'} – ${platformValue}`,
        `${mode === 'add' ? 'Add platforms' : 'Replace platforms'} – ${platformValue}`] : null,
    ].filter(Boolean);
    bulkMessage(`Wpisy do zmiany (${records.length} z ${selection.size}). ${details.map(item => item[0]).join('. ')}.`,
      `Entries to update (${records.length} of ${selection.size}). ${details.map(item => item[1]).join('. ')}.`);
    $('bulkConfirm').hidden = false;
    $('bulkConfirm').focus();
  }

  async function saveBulk() {
    if (!preview || saving || !privateViewUsable()) return;
    const generation = sessionGeneration;
    const change = preview;
    saving = true;
    refreshControls();
    refreshCards();
    try {
      await apiRequest('POST', change, generation);
      ensureCurrentSession(generation);
      selection.clear();
      selecting = false;
      form.reset();
      selectionChanged();
      notify('Zapisano edycję zbiorczą', 'Bulk changes saved');
    } catch (error) {
      if (ignoredSessionError(error) || generation !== sessionGeneration) return;
      if (error.status === 409 || uncertainCollectionWrite(error)) {
        resetPreview();
        await apiRequest('GET', undefined, generation, { reloadCollection: true }).catch(() => {});
      }
      if (generation === sessionGeneration && !logoutPending) bulkMessage(...uiErrorText(error));
    } finally {
      if (generation !== sessionGeneration) return;
      saving = false;
      refreshControls();
      refreshCards();
      if (!selecting) toggle.focus();
    }
  }

  function clearUndo() {
    clearTimeout(undoTimer);
    undo?.inline?.remove();
    undo = null;
    undoBanner.hidden = true;
    setUiText($('collectionUndoText'), '');
  }

  function offerUndo(result, polish, english, fromDuplicates = false) {
    const grant = result?.undo;
    const serverNow = result?.session?.serverNow;
    const ttl = Math.min(30000, (grant?.expiresAt - (Number.isSafeInteger(serverNow) ? serverNow : Date.now() / 1000)) * 1000);
    if (typeof grant?.token !== 'string' || !grant.token || !Number.isSafeInteger(grant.expiresAt) || ttl <= 0) {
      notify(polish, english);
      return;
    }
    clearUndo();
    undo = { token: grant.token, clock: sessionClock(), ttl, pending: false, inline: null };
    setUiText($('collectionUndoText'), polish, english);
    $('collectionUndoButton').disabled = false;
    undoBanner.hidden = false;
    if (fromDuplicates) {
      const notice = $('duplicatesBackdrop')?.querySelector('#duplicatesStatus');
      if (notice?.parentElement) {
        const row = document.createElement('div');
        row.className = 'duplicates-undo';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary';
        button.textContent = uiText('Cofnij zmianę', 'Undo change');
        button.addEventListener('click', useUndo);
        row.append(button);
        notice.parentElement.insertBefore(row, notice.nextElementSibling ?? null);
        undo.inline = row;
      }
    }
    undoTimer = setTimeout(clearUndo, ttl);
  }

  async function useUndo() {
    const record = undo;
    if (!record || record.pending || !privateViewUsable()) return;
    if (sessionElapsed(record.clock) >= record.ttl) { clearUndo(); return; }
    const generation = sessionGeneration;
    record.pending = true;
    $('collectionUndoButton').disabled = true;
    const inlineButton = record.inline?.querySelector('button');
    if (inlineButton) inlineButton.disabled = true;
    try {
      await apiRequest('POST', { action: 'collection-undo', token: record.token, delta: true }, generation);
      ensureCurrentSession(generation);
      if (record.inline?.isConnected) duplicatesController?.close();
      if (undo === record) clearUndo();
      notify('Cofnięto zmianę w kolekcji', 'Collection change undone');
    } catch (error) {
      if (ignoredSessionError(error) || generation !== sessionGeneration) return;
      if (undo === record && [404, 409, 410].includes(error.status)) clearUndo();
      notify(...uiErrorText(error));
    } finally {
      if (undo === record) {
        record.pending = false;
        $('collectionUndoButton').disabled = false;
        if (inlineButton) inlineButton.disabled = false;
      }
    }
  }

  toggle.addEventListener('click', enterOrLeave);
  $('bulkSelectFiltered').addEventListener('click', selectFiltered);
  $('bulkClear').addEventListener('click', () => { selection.clear(); selectionChanged(); });
  $('grid').addEventListener('change', event => updateSelection(event.target));
  $('bulkCurrentCheckbox').addEventListener('change', event => updateSelection(event.target));
  form.addEventListener('input', resetPreview);
  form.addEventListener('change', () => { resetPreview(); refreshControls(); });
  form.addEventListener('submit', makePreview);
  $('bulkConfirm').addEventListener('click', saveBulk);
  $('collectionUndoButton').addEventListener('click', useUndo);
  return {
    setEntries, refreshCards, offerUndo,
    refreshLanguage() {
      const inlineButton = undo?.inline?.querySelector('button');
      if (inlineButton) inlineButton.textContent = uiText('Cofnij zmianę', 'Undo change');
    },
    clear() {
      filtered = [];
      selection.clear();
      selecting = saving = false;
      form.reset();
      selectionChanged();
      clearUndo();
    },
  };
}
