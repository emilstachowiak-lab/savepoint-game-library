// Selection and undo belong to the current signed-in view.
function createCollectionActions() {
  const toggle = $('bulkToggle');
  const editor = $('bulkEditor');
  const deleteButton = $('bulkDelete');
  const form = $('bulkEditForm');
  const feedback = $('bulkFeedback');
  const undoBanner = $('collectionUndo');
  if (!toggle || !editor || !form || !feedback || !undoBanner) return null;

  // Keep the revision the user saw when checking each game, even across filters.
  const selection = new Map();
  let filtered = [];
  let selecting = false;
  let saving = false;
  let undo = null;
  let undoTimer;

  function bulkMessage(polish, english) {
    setUiText(feedback, polish, english);
    feedback.hidden = !polish;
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

    // The 3D carousel shares one checkbox for whichever case is in front.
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

  function hiddenSelectionCount() {
    if (!selection.size || filtered.length === games.length) return 0;
    let count = selection.size;
    for (const { game } of filtered) if (selection.has(game.id)) count--;
    return count;
  }

  function refreshControls() {
    toggle.setAttribute('aria-expanded', String(selecting));
    setUiText(toggle, selecting ? 'Zakończ wybór' : 'Zaznacz gry', selecting ? 'Finish selection' : 'Select games');
    toggle.disabled = saving || (!games.length && !selecting);
    editor.hidden = !selecting;
    $('bulkSelectFiltered').disabled = saving || !filtered.length;
    $('bulkSelectAll').disabled = saving || !games.length;
    $('bulkClear').disabled = saving || !selection.size;
    if (deleteButton) deleteButton.disabled = saving || !selection.size;
    $('bulkFields').disabled = saving || !selection.size;
    $('bulkConfirm').disabled = saving || !selection.size || !($('bulkStatus').value || $('bulkEdition').value);
    const hidden = hiddenSelectionCount();
    setUiText($('bulkSelectionCount'),
      `Zaznaczono ${selection.size}` + (hidden ? ` (poza wynikami: ${hidden})` : ''),
      `${selection.size} selected` + (hidden ? ` (${hidden} outside the results)` : ''));
  }

  function setEntries(entries) {
    filtered = entries;
    if (selection.size) {
      // Only a missing or changed record invalidates a selection. Compare against
      // the full collection so a search cannot silently drop hidden games.
      const revisions = new Map(games.map(game => [game.id, game.revision]));
      let changed = false;
      for (const [id, revision] of selection) {
        if (revisions.get(id) === revision) continue;
        selection.delete(id);
        changed = true;
      }
      if (changed) bulkMessage('');
    }
    refreshControls();
  }

  function selectionChanged() {
    bulkMessage('');
    refreshControls();
    refreshCards();
  }

  function updateSelection(control) {
    const id = control?.dataset?.bulkGame;
    if (!id) return;
    if (!selecting || saving || !privateViewUsable()) {
      control.checked = selection.has(id);
      return;
    }
    if (!control.checked) selection.delete(id);
    else {
      const game = games.find(item => item.id === id);
      if (!game?.revision) {
        control.checked = false;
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

  function selectGames(entries) {
    if (!selecting || saving || !privateViewUsable()) return;
    for (const game of entries) {
      if (game.revision && !selection.has(game.id)) selection.set(game.id, game.revision);
    }
    selectionChanged();
  }

  async function saveBulk(event) {
    event.preventDefault();
    if (!selecting || saving || !selection.size || !privateViewUsable()) return;
    const status = $('bulkStatus').value;
    const edition = $('bulkEdition').value;
    if (!status && !edition) return;

    // Validate every revision, including entries that only appear unchanged
    // in this tab. The server skips redundant writes within the same batch.
    const records = [...selection];

    await applyBulkChange({
      action: 'collection-bulk-edit',
      games: records,
      confirmed: true,
      delta: true,
      ...(status ? { status } : {}),
      ...(edition ? { edition } : {}),
    }, 'Zapisano edycję zbiorczą', 'Bulk changes saved');
  }

  async function deleteBulk() {
    if (!selecting || saving || !selection.size || !privateViewUsable()) return;
    // Confirmation covers exactly these IDs and revisions. The collection
    // or the active session can change while the dialog is open.
    flushPendingSearch();
    const generation = sessionGeneration;
    const records = [...selection];
    const titles = [];
    for (const game of games) {
      if (selection.has(game.id)) titles.push(game.title);
      if (titles.length === 3) break;
    }
    if (!await confirmGameDeletion(null, {
      count: records.length, hidden: hiddenSelectionCount(), titles, focusTarget: deleteButton,
    })) return;
    if (generation !== sessionGeneration || !selecting || saving || !privateViewUsable()) return;
    if (selection.size !== records.length || records.some(([id, revision]) => selection.get(id) !== revision)) {
      bulkMessage('Zaznaczenie się zmieniło. Sprawdź wybór i potwierdź ponownie.',
        'The selection changed. Review it and confirm again.');
      return;
    }
    await applyBulkChange({ action: 'collection-bulk-delete', games: records, confirmed: true, delta: true },
      'Usunięto zaznaczone gry', 'Selected games deleted');
  }

  async function applyBulkChange(change, polish, english) {
    const generation = sessionGeneration;
    saving = true;
    bulkMessage('');
    refreshControls();
    refreshCards();
    try {
      const reply = await apiRequest('POST', change, generation);
      ensureCurrentSession(generation);
      if (change.action === 'collection-bulk-edit'
          && reply.updatedGames.every(game => selection.get(game.id) === game.revision)) {
        bulkMessage('Wybrane wpisy mają już te wartości.', 'The selected entries already have these values.');
        return;
      }
      selection.clear();
      selecting = false;
      form.reset();
      selectionChanged();
      notify(polish, english);
    } catch (error) {
      if (ignoredSessionError(error) || generation !== sessionGeneration) return;
      if (error.status === 409 || uncertainCollectionWrite(error)) {
        // The server may already have applied the change. Reload before retrying.
        await apiRequest('GET', undefined, generation, { reloadCollection: true }).catch(() => {});
      }
      if (generation === sessionGeneration && !logoutPending) bulkMessage(...uiErrorText(error));
    } finally {
      if (generation !== sessionGeneration) return;
      saving = false;
      refreshControls();
      refreshCards();
      if (!selecting) restoreCollectionFocus(toggle.disabled ? $('addBtn') : toggle);
    }
  }

  function clearUndo() {
    const inlineFocused = Boolean(undo?.inline?.contains(document.activeElement));
    const focused = document.activeElement === $('collectionUndoButton') || inlineFocused;
    clearTimeout(undoTimer);
    undo?.inline?.remove();
    undo = null;
    undoBanner.hidden = true;
    setUiText($('collectionUndoText'), '');
    if (focused && !gameDraft && !pendingDeleteConfirmation) {
      if (hasOpenToolDialog()) {
        if (inlineFocused) {
          $('duplicatesBackdrop')?.querySelector('#duplicatesScan, #duplicatesClose')?.focus();
        }
      } else {
        restoreCollectionFocus();
      }
    }
  }

  function offerUndo(result, polish, english, fromDuplicates = false) {
    const grant = result?.undo;
    const serverNow = result?.session?.serverNow;
    // Use the server clock for the initial window, then measure elapsed time
    // locally. The banner and the dialog share one single-use undo token.
    const nowSeconds = Number.isSafeInteger(serverNow) ? serverNow : Date.now() / 1000;
    const ttl = Math.min(30000, (grant?.expiresAt - nowSeconds) * 1000);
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
    if (sessionElapsed(record.clock) >= record.ttl) {
      clearUndo();
      return;
    }
    const generation = sessionGeneration;
    record.pending = true;
    $('collectionUndoButton').disabled = true;
    const inlineButton = record.inline?.querySelector('button');
    if (inlineButton) inlineButton.disabled = true;
    try {
      const result = await apiRequest('POST', { action: 'collection-undo', token: record.token, delta: true }, generation);
      ensureCurrentSession(generation);
      if (record.inline?.isConnected) duplicatesController?.close();
      if (undo === record) clearUndo();
      if (!gameDraft && !pendingDeleteConfirmation && !hasOpenToolDialog()) restoreGameFocus(result.restoredGames?.[0]?.id);
      notify('Cofnięto zmianę w kolekcji', 'Collection change undone');
    } catch (error) {
      if (ignoredSessionError(error) || generation !== sessionGeneration) return;
      if (uncertainCollectionWrite(error) || [404, 409, 410].includes(error.status)) {
        // A missing receipt does not imply the server failed to restore the game.
        await apiRequest('GET', undefined, generation, { reloadCollection: true }).catch(() => {});
        if (generation !== sessionGeneration || logoutPending) return;
      }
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
  $('bulkSelectFiltered').addEventListener('click', () => {
    flushPendingSearch();
    selectGames(filtered.map(({ game }) => game));
  });
  $('bulkSelectAll').addEventListener('click', () => selectGames(games));
  $('bulkClear').addEventListener('click', () => { selection.clear(); selectionChanged(); });
  deleteButton?.addEventListener('click', deleteBulk);
  $('grid').addEventListener('change', event => updateSelection(event.target));
  $('bulkCurrentCheckbox').addEventListener('change', event => updateSelection(event.target));
  form.addEventListener('change', () => { bulkMessage(''); refreshControls(); });
  form.addEventListener('submit', saveBulk);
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
