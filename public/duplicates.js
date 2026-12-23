// Find exact duplicates and ask Gemini about similar pairs. Collection writes
// require a separate, explicit choice.
(() => {
  'use strict';

  const EDITIONS = ['Fizyczne', 'Cyfrowe', 'Fizyczne i cyfrowe'];
  const coverApi = typeof API_URL === 'string' ? API_URL : 'api/games.php';

  function element(parent, tag, className = '') {
    const child = document.createElement(tag);
    child.className = className;
    parent.append(child);
    return child;
  }

  function control(parent, className = 'secondary') {
    const button = element(parent, 'button', className);
    button.type = 'button';
    return button;
  }

  function platforms(game) {
    return game.platform.split(',').map(platform => platform.trim()).filter(Boolean);
  }

  function hasCover(game) {
    return game.hasCover ?? Boolean(game.coverUrl);
  }

  function validPair(pair) {
    const validGame = game => typeof game?.id === 'string' && game.id !== ''
      && typeof game.title === 'string' && typeof game.platform === 'string';
    return typeof pair?.ticket === 'string' && pair.ticket !== ''
      && ['merge', 'delete'].includes(pair.recommendation) && validGame(pair.left)
      && validGame(pair.right) && pair.left.id !== pair.right.id;
  }

  // Scan a snapshot in a worker when possible. The main-thread fallback
  // yields between pages so the dialog can still process a close request.
  async function createScanner(games, groupExact) {
    const input = games.map(({ id, revision, title, platform }) => ({ id, revision, title, platform }));
    const source = './duplicate-candidates.mjs?v=20261223-audit-fixes';
    let worker;
    if (typeof Worker === 'function') {
      try { worker = new Worker(new URL(source, document.baseURI), { type: 'module' }); } catch {}
    }
    if (!worker) {
      const { createCandidateScan, nextCandidatePage } = await import(source);
      const scan = createCandidateScan(input, undefined, { groupExact });
      let closed = false;
      return {
        async next(position) {
          await new Promise(resolve => setTimeout(resolve, 0));
          if (closed) throw new Error('Duplicate scan stopped');
          return nextCandidatePage(scan, position);
        },
        close() { closed = true; }
      };
    }

    let request = null;
    let closed = false;
    function close() {
      if (closed) return;
      closed = true;
      worker.terminate();
      request?.reject(new Error('Duplicate scan stopped'));
      request = null;
    }
    worker.onmessage = ({ data }) => {
      const waiting = request;
      request = null;
      waiting?.resolve(data);
    };
    worker.onerror = close;
    worker.onmessageerror = close;
    try { worker.postMessage({ games: input, groupExact }); }
    catch { close(); }
    return {
      next(position) {
        return new Promise((resolve, reject) => {
          if (closed || request) {
            reject(new Error('Duplicate scan unavailable'));
            return;
          }
          request = { resolve, reject };
          try { worker.postMessage({ position }); } catch { close(); }
        });
      },
      close
    };
  }

  function create(options) {
    const { button, backdrop } = options;
    if (!button || !backdrop) return null;
    const collection = button.closest?.('#appShell') ?? null;

    let opened = null;
    let pendingWrite = false;
    let previousInert = null;
    const language = () => options.getLanguage() === 'en' ? 'en' : 'pl';
    const text = (polish, english) => language() === 'en' ? english : polish;
    const current = view => opened === view && options.isCurrent(view.generation);
    const gameLabel = (field, value) => options.gameLabel?.(field, value) || value;
    const platformLabels = values => values.map(platform => gameLabel('platform', platform)).join(', ');

    function label(bindings, node, polish, english, attribute) {
      const update = () => {
        const value = text(polish, english);
        if (attribute) node.setAttribute(attribute, value);
        else node.textContent = value;
      };
      bindings.push(update);
      update();
      return node;
    }

    function updateStatus(view) {
      const status = view.status;
      view.notice.hidden = status === null;
      view.notice.textContent = status ? text(status.polish, status.english) : '';
      view.notice.classList.toggle('duplicates-error', Boolean(status?.error));
      view.notice.setAttribute('role', status?.error ? 'alert' : 'status');
    }

    function status(view, polish, english, error = false) {
      view.status = { polish, english, error };
      updateStatus(view);
    }

    function showError(view, error, polish, english, partial = false) {
      const translated = error?.payload?.error || error?.englishMessage ? options.errorText?.(error) : null;
      const message = [translated?.[0] || polish, translated?.[1] || english];
      if (partial) {
        message[0] = 'Sprawdzanie przerwano po części kolekcji. ' + message[0];
        message[1] = 'The scan stopped after checking part of the collection. ' + message[1];
      }
      status(view, ...message, true);
    }

    function updatePanelControls(panel, busy) {
      for (const radio of [...panel.radios, ...panel.coverRadios]) radio.disabled = busy;
      panel.merge.disabled = busy || panel.keepId === null;
      panel.remove.disabled = busy || panel.keepId === null;
      panel.dismiss.disabled = busy;
      panel.cancel.disabled = busy;
      panel.apply.disabled = busy;
    }

    function updateControls(view) {
      const busy = Boolean(view.scan || pendingWrite);
      view.scanButton.disabled = busy;
      view.allPairs.disabled = busy || view.completedPages > 0;
      view.scanButton.textContent = view.paused
        ? text('Sprawdź kolejne pary', 'Check the next pairs')
        : view.resume ? text('Wznów sprawdzanie', 'Resume scan')
        : text('Sprawdź powtórzenia', 'Check for duplicates');
      view.limit.hidden = !(view.resume && view.completedPages > 0) || view.paused;
      view.results.setAttribute('aria-busy', String(busy));
      for (const panel of view.panels) updatePanelControls(panel, busy);
    }

    function selectedGames(panel) {
      return panel.keepId === panel.pair.left.id ? [panel.pair.left, panel.pair.right]
        : [panel.pair.right, panel.pair.left];
    }

    function refreshPreview(panel) {
      if (!panel.mode) return;
      const [keep, remove] = selectedGames(panel);
      const merge = panel.mode === 'merge';
      panel.preview.textContent = text(`Po potwierdzeniu wpis „${remove.title}” zostanie usunięty.`,
        `Confirm to remove the entry “${remove.title}”.`);
      panel.mergeDetails.hidden = !merge;
      panel.coverChoice.hidden = !merge || !panel.coverRadios.length;
      if (merge) {
        // Keep the preview in step with the server's edition and platform merge.
        const combineEditions = EDITIONS.includes(keep.edition) && EDITIONS.includes(remove.edition)
          && keep.edition !== remove.edition;
        const edition = combineEditions ? 'Fizyczne i cyfrowe' : keep.edition;
        panel.mergedPlatforms.textContent = platformLabels([...new Set([...platforms(keep), ...platforms(remove)])]);
        panel.mergedEdition.textContent = gameLabel('edition', edition || '') || '—';
        for (const radio of panel.coverRadios) radio.checked = radio.value === (panel.coverId ?? keep.id);
      }
      panel.apply.textContent = merge ? text('Potwierdź połączenie', 'Confirm merge') : text('Potwierdź usunięcie', 'Confirm removal');
    }

    function chooseAction(view, panel, mode) {
      if (!current(view) || pendingWrite || view.scan || panel.keepId === null) return;
      for (const other of view.panels) {
        other.mode = null;
        other.coverId = null;
        other.confirmation.hidden = true;
      }
      panel.mode = mode;
      refreshPreview(panel);
      panel.confirmation.hidden = false;
      panel.cancel.focus();
    }

    function addThumbnail(panel, card, game) {
      if (!hasCover(game) || !/^[a-z0-9-]{1,36}$/i.test(game.id)
        || typeof game.revision !== 'string' || !/^[a-f0-9]{64}$/.test(game.revision)) return;
      const image = element(card, 'img', 'duplicates-thumbnail');
      label(panel.bindings, image, 'Okładka gry ' + game.title, 'Game cover for ' + game.title, 'alt');
      image.loading = 'lazy';
      image.decoding = 'async';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => {
        image.hidden = true;
        image.removeAttribute('src');
      }, { once: true });
      panel.thumbnails.push(image);
      image.src = coverApi + '?cover=' + encodeURIComponent(game.id) + '&v=' + game.revision;
    }

    function addRecord(view, panel, group, game, index) {
      const card = element(group, 'div', 'duplicates-record');
      const choice = element(card, 'label', 'duplicates-keep');
      const radio = element(choice, 'input');
      radio.type = 'radio';
      radio.name = 'duplicates-keep-' + index;
      radio.value = game.id;
      const name = element(choice, 'span');
      element(name, 'strong').textContent = game.title;
      label(panel.bindings, element(name, 'small'), 'Zachowaj ten wpis', 'Keep this entry');
      panel.radios.push(radio);
      radio.addEventListener('change', () => {
        if (!current(view) || !radio.checked) return;
        panel.keepId = game.id;
        panel.mode = null;
        panel.confirmation.hidden = true;
        updateControls(view);
      });

      addThumbnail(panel, card, game);
      const details = element(card, 'dl', 'duplicates-details');
      const other = game === panel.pair.left ? panel.pair.right : panel.pair.left;
      const coverLabel = () => {
        if (!hasCover(game)) return text('Brak', 'None');
        if (hasCover(other) && !(panel.pair.coversMatch ?? game.coverUrl === other.coverUrl)) {
          return text('Inna niż w drugim wpisie', 'Different from the other entry');
        }
        return text('Przypisana', 'Assigned');
      };
      const fields = [
        ['Platformy', 'Platforms', () => platformLabels(platforms(game))],
        ['Wydanie', 'Edition', () => gameLabel('edition', game.edition || '')],
        ['Status', 'Status', () => gameLabel('status', game.status || '')],
        ['Okładka', 'Cover', coverLabel]
      ];
      if (Number.isSafeInteger(game.createdAt) && game.createdAt > 0) {
        const date = new Date(game.createdAt);
        if (Number.isFinite(date.getTime())) fields.push(['Dodano', 'Added', () => date.toLocaleDateString(language())]);
      }
      for (const [polish, english, value] of fields) {
        label(panel.bindings, element(details, 'dt'), polish, english);
        const node = element(details, 'dd');
        const update = () => { node.textContent = value() || '—'; };
        panel.bindings.push(update);
        update();
      }
    }

    function addCoverChoices(view, panel, index) {
      const { left, right, coversMatch } = panel.pair;
      panel.coverChoice = element(panel.confirmation, 'fieldset', 'duplicates-cover-choice');
      panel.coverChoice.hidden = true;
      if ((!hasCover(left) && !hasCover(right)) || coversMatch === true) return;
      label(panel.bindings, element(panel.coverChoice, 'legend'), 'Okładka po połączeniu', 'Cover after merge');
      for (const [position, game] of [left, right].entries()) {
        const choice = element(panel.coverChoice, 'label');
        const radio = element(choice, 'input');
        radio.type = 'radio';
        radio.name = 'duplicates-cover-' + index;
        radio.value = game.id;
        panel.coverRadios.push(radio);
        const polish = position ? 'Drugi wpis' : 'Pierwszy wpis';
        const english = position ? 'Second entry' : 'First entry';
        label(panel.bindings, element(choice, 'span'),
          hasCover(game) ? polish : polish + ' (brak okładki)',
          hasCover(game) ? english : english + ' (no cover)');
        radio.addEventListener('change', () => {
          if (current(view) && !pendingWrite && !view.scan && radio.checked && panel.mode === 'merge') {
            panel.coverId = game.id;
          }
        });
      }
    }

    function addPanel(view, pair, index) {
      const panel = { pair, bindings: [], radios: [], coverRadios: [], thumbnails: [], keepId: null, coverId: null, mode: null };
      const row = element(view.results, 'fieldset', 'duplicates-pair');
      panel.row = row;
      if (pair.recommendation === 'merge') {
        label(panel.bindings, element(row, 'legend'), 'Sugerowane połączenie', 'Suggested merge');
      } else {
        label(panel.bindings, element(row, 'legend'), 'Sugerowane usunięcie powtórzenia', 'Suggested removal');
      }
      const records = element(row, 'div', 'duplicates-records');
      addRecord(view, panel, records, pair.left, index);
      addRecord(view, panel, records, pair.right, index);

      const actions = element(row, 'div', 'duplicates-actions');
      panel.merge = label(panel.bindings, control(actions, pair.recommendation === 'merge' ? 'primary' : 'secondary'),
        'Połącz wpisy', 'Merge entries');
      panel.remove = label(panel.bindings, control(actions, pair.recommendation === 'delete' ? 'primary' : 'secondary'),
        'Usuń drugi wpis', 'Remove the other entry');
      panel.dismiss = label(panel.bindings, control(actions), 'To różne gry', 'These are different games');
      panel.merge.addEventListener('click', () => chooseAction(view, panel, 'merge'));
      panel.remove.addEventListener('click', () => chooseAction(view, panel, 'delete'));
      panel.dismiss.addEventListener('click', () => void dismiss(view, panel));

      panel.confirmation = element(row, 'div', 'duplicates-confirmation');
      panel.confirmation.hidden = true;
      panel.preview = element(panel.confirmation, 'p');
      panel.mergeDetails = element(panel.confirmation, 'dl', 'duplicates-details duplicates-merged-details');
      label(panel.bindings, element(panel.mergeDetails, 'dt'), 'Platformy po połączeniu', 'Merged platforms');
      panel.mergedPlatforms = element(panel.mergeDetails, 'dd');
      label(panel.bindings, element(panel.mergeDetails, 'dt'), 'Wydanie po połączeniu', 'Merged edition');
      panel.mergedEdition = element(panel.mergeDetails, 'dd');
      addCoverChoices(view, panel, index);
      const confirmActions = element(panel.confirmation, 'div', 'duplicates-actions');
      panel.cancel = label(panel.bindings, control(confirmActions), 'Wróć', 'Go back');
      panel.apply = control(confirmActions, 'primary');
      panel.cancel.addEventListener('click', () => {
        const previous = panel.mode === 'merge' ? panel.merge : panel.remove;
        panel.mode = null;
        panel.confirmation.hidden = true;
        previous.focus();
      });
      panel.apply.addEventListener('click', () => void apply(view, panel));
      updatePanelControls(panel, Boolean(view.scan || pendingWrite));
      view.panels.push(panel);
    }

    function clearPanelThumbnails(panel) {
      for (const image of panel.thumbnails) image.removeAttribute('src');
    }

    function removePanel(panel) {
      clearPanelThumbnails(panel);
      panel.row.remove();
    }

    function resetScan(view) {
      view.local?.scanner.close();
      view.local = null;
      view.games = null;
      view.cursor = null;
      view.completedPages = 0;
      view.resume = view.paused = false;
    }

    function clearProposals(view) {
      resetScan(view);
      view.panels.forEach(clearPanelThumbnails);
      view.results.replaceChildren();
      view.panels = [];
      view.nextPanel = 0;
    }

    function collectionChanged(view) {
      clearProposals(view);
      status(view, 'Kolekcja zmieniła się podczas sprawdzania. Uruchom je ponownie.',
        'The collection changed during the scan. Start the scan again.', true);
    }

    // A scan can spend its comparison budget without finding any pairs.
    // Skip empty pages until a pair appears or the cursor reaches the end.
    async function readCandidatePage(view, games) {
      if (!view.local) {
        const scanner = await createScanner(games, !view.allPairs.checked);
        if (!current(view)) {
          scanner.close();
          return null;
        }
        view.local = { scanner, page: null };
      }
      const local = view.local;
      let position = view.cursor;
      while (!local.page) {
        const page = await local.scanner.next(position);
        if (!current(view)) return null;
        if (games !== options.getGames()) { collectionChanged(view); return null; }
        if (page.next && String(page.next) === String(position)) throw new Error('Invalid candidate scan cursor');
        if (page.pairs.length || !page.next) local.page = page;
        position = page.next;
      }
      return local.page;
    }

    async function scan(view) {
      if (!current(view) || view.scan || pendingWrite) return;
      // Keep at most one review page in the DOM. Moving to the next page
      // does not record any decision about suggestions left behind.
      if (view.paused && view.panels.length) {
        if (!confirm(text('Pominąć pozostałe propozycje na tej stronie i sprawdzić kolejne pary?',
          'Skip the remaining suggestions on this page and check the next pairs?'))) return;
        view.panels.forEach(removePanel);
        view.panels = [];
      }
      view.paused = false;
      const controller = new AbortController();
      view.scan = controller;
      const resuming = view.resume;
      if (!resuming) clearProposals(view);
      view.resume = false;
      status(view, resuming ? 'Wznawiam sprawdzanie…' : 'Sprawdzam kolekcję…',
        resuming ? 'Resuming the scan…' : 'Checking the collection…');
      updateControls(view);

      try {
        await options.ensureReady(view.generation);
        if (!current(view)) return;
        const games = options.getGames?.();
        if (resuming && view.games && view.games !== games) { collectionChanged(view); return; }
        view.games = games;
        let batches = 0;
        do {
          const body = { action: 'ai-duplicates-scan' };
          let page;
          if (games) {
            page = await readCandidatePage(view, games);
            if (!page) return;
            if (!page.pairs.length) break;
            body.pairs = page.pairs;
          } else if (view.cursor) body.cursor = view.cursor;
          if (!current(view)) return;
          if (games && games !== options.getGames()) { collectionChanged(view); return; }
          const result = await options.request(body, view.generation, controller.signal);
          if (!current(view)) return;
          if (games && games !== options.getGames()) { collectionChanged(view); return; }
          if (!Array.isArray(result?.pairs) || !result.pairs.every(validPair)) {
            throw new Error('Invalid duplicate scan response');
          }
          // Local scans use a position in the snapshot. Server scans return
          // an opaque cursor that must be sent back unchanged.
          const serverCursor = typeof result.cursor === 'string' && result.cursor ? result.cursor : null;
          const next = page ? page.next : serverCursor;
          const invalidContinuation = !page && ((result.limited === true && !next) || (next && next === view.cursor));
          if (invalidContinuation) throw new Error('Invalid duplicate scan cursor');
          // A failed request must leave its page available for an explicit retry.
          view.cursor = next;
          if (page) view.local.page = null;
          view.completedPages++;
          result.pairs.forEach(pair => addPanel(view, pair, view.nextPanel++));
          // Offer decisions promptly even in a very large group. Limit
          // automatic work when previous dismissals leave a page empty.
          if (view.cursor && (view.panels.length >= 24 || ++batches >= 4)) {
            view.resume = view.paused = true;
            status(view, 'Sprawdzono część kolekcji. Możesz ocenić wyniki lub przejść do kolejnych par.',
              'Part of the collection is checked. Review the results or continue with the next pairs.');
            return;
          }
          if (view.cursor && view.completedPages === 1) {
            status(view, 'Sprawdzam kolejne pary…', 'Checking more pairs…');
          }
        } while (view.cursor);
        resetScan(view);
        if (view.panels.length) {
          status(view, 'Sprawdzono wszystkie wytypowane pary. Wybierz wpisy do zachowania.',
            'All candidate pairs have been checked. Choose which entries to keep.');
        } else {
          status(view, 'Nie znaleziono powtórzeń w sprawdzonych parach.', 'No duplicates were found among the pairs checked.');
        }
      } catch (error) {
        if (!current(view)) return;
        if (error?.status === 409) {
          clearProposals(view);
          if (options.getGames && options.reloadCollection) await options.reloadCollection(view.generation).catch(() => {});
          if (!current(view)) return;
        } else {
          if (view.local && !view.local.page) { view.local.scanner.close(); view.local = null; }
          view.resume = view.completedPages > 0 || Boolean(view.local?.page) || Boolean(view.cursor);
        }
        showError(view, error, 'Nie udało się sprawdzić powtórzeń.', 'Could not check for duplicates.', view.completedPages > 0);
      } finally {
        view.scan = null;
        if (current(view)) updateControls(view);
      }
    }

    async function submitReview(view, panel, action) {
      const send = () => options.request({ ...action, ticket: panel.pair.ticket }, view.generation);
      try {
        return await send();
      } catch (error) {
        // Only a definitive expiry is safe to retry. Network failures and
        // actual revision conflicts still follow normal reconciliation.
        if (!current(view) || error?.status !== 409 || error.payload?.expired !== true) throw error;
        const result = await options.request({ action: 'ai-duplicates-scan', renew: panel.pair.ticket }, view.generation);
        if (!current(view) || !result?.ticket) throw error;
        panel.pair.ticket = result.ticket;
        return send();
      }
    }

    async function dismiss(view, panel) {
      if (!current(view) || pendingWrite || view.scan) return;
      pendingWrite = true;
      status(view, 'Zapisuję decyzję…', 'Saving your decision…');
      updateControls(view);
      try {
        await options.ensureReady(view.generation);
        if (!current(view)) return;
        const result = await submitReview(view, panel, { action: 'ai-duplicates-dismiss' });
        if (!current(view)) return;
        if (result?.dismissed !== true) throw new Error('Invalid duplicate dismissal response');
        removePanel(panel);
        view.panels = view.panels.filter(item => item !== panel);
        status(view, 'Zapamiętano, że to różne gry.', 'Saved as different games.');
        view.notice.focus();
      } catch (error) {
        if (!current(view)) {
          if (options.isCurrent(view.generation) && !error?.staleSession && !error?.sessionExpired) {
            const translated = error?.payload?.error || error?.englishMessage ? options.errorText?.(error) : null;
            options.notify?.(translated?.[0] || 'Nie udało się zapisać decyzji.', translated?.[1] || 'Could not save your decision.');
          }
          return;
        }
        if (error?.status === 409) {
          removePanel(panel);
          view.panels = view.panels.filter(item => item !== panel);
        }
        showError(view, error, 'Nie udało się zapisać decyzji.', 'Could not save your decision.');
        view.notice.focus();
      } finally {
        pendingWrite = false;
        if (opened && current(opened)) {
          if (opened.status?.polish === 'Trwa zapisywanie poprzedniej zmiany…') {
            opened.status = null;
            updateStatus(opened);
          }
          updateControls(opened);
        }
      }
    }

    async function apply(view, panel) {
      if (!current(view) || pendingWrite || view.scan || !panel.mode || panel.keepId === null) return;
      const { mode, keepId } = panel;
      const affected = [panel.pair.left.id, panel.pair.right.id];
      let writeDispatched = false;
      pendingWrite = true;
      status(view, 'Zapisuję potwierdzoną zmianę…', 'Saving the confirmed change…');
      updateControls(view);

      try {
        await options.ensureReady(view.generation);
        if (!current(view)) return;
        // Do not attach a cancellation signal to a collection write. Closing
        // the dialog must not make the result of a confirmed update ambiguous.
        writeDispatched = true;
        const result = await submitReview(view, panel, { action: 'ai-duplicates-apply',
          mode, keepId, ...(mode === 'merge' && panel.coverId ? { coverId: panel.coverId } : {}),
          confirmed: true, delta: true });
        if (!options.isCurrent(view.generation)) return;
        if (!Array.isArray(result?.games)
          && !(result?.game?.id === keepId && affected.includes(result?.deletedId) && result.deletedId !== keepId)) {
          throw new Error('Invalid duplicate update response');
        }
        options.onSaved(result, mode);
        if (!current(view)) {
          if (!result.undo) options.notify?.('Zapisano zmianę w kolekcji.', 'Collection change saved.');
          return;
        }
        // A merge or removal can invalidate other proposals for either record.
        resetScan(view);
        view.panels = view.panels.filter(item => {
          if (!affected.includes(item.pair.left.id) && !affected.includes(item.pair.right.id)) return true;
          removePanel(item);
          return false;
        });
        status(view, 'Zapisano zmianę. Możesz ponownie sprawdzić kolekcję.', 'Change saved. You can check the collection again.');
        view.notice.focus();
      } catch (error) {
        if (!options.isCurrent(view.generation)) return;
        // Once dispatched, a lost or malformed reply can hide a successful
        // commit. Refresh the collection before asking for a new decision.
        const uncertain = writeDispatched && (!error?.status || error.status === 408 || error.status >= 500 || error.status < 300);
        let refreshed = false;
        if ((uncertain || error?.status === 409) && options.reloadCollection) {
          try {
            await options.reloadCollection(view.generation);
            refreshed = true;
          } catch { /* Keep the original error if the refresh also fails. */ }
        }
        if (!current(view)) {
          if (!error?.staleSession && !error?.sessionExpired) {
            if (uncertain && refreshed) {
              options.notify?.('Odświeżono kolekcję po przerwanym zapisie. Sprawdź, które wpisy pozostały.',
                'The collection was refreshed after the interrupted save. Check which entries remain.');
            } else if (uncertain) {
              options.notify?.('Nie udało się potwierdzić zapisu. Sprawdź kolekcję przed ponowieniem zmiany.',
                'The save could not be confirmed. Check the collection before retrying the change.');
            } else {
              const translated = error?.payload?.error || error?.englishMessage ? options.errorText?.(error) : null;
              options.notify?.(translated?.[0] || 'Nie udało się zapisać zmiany. Sprawdź kolekcję ponownie.',
                translated?.[1] || 'Could not save the change. Check the collection again.');
            }
          }
          return;
        }
        if (uncertain || error?.status === 409) {
          resetScan(view);
          view.panels = view.panels.filter(item => {
            if (!affected.includes(item.pair.left.id) && !affected.includes(item.pair.right.id)) return true;
            removePanel(item);
            return false;
          });
        }
        if (uncertain && refreshed) {
          status(view, 'Odświeżono kolekcję po przerwanym zapisie. Sprawdź, które wpisy pozostały.',
            'The collection was refreshed after the interrupted save. Check which entries remain.', true);
        } else if (uncertain) {
          status(view, 'Nie udało się potwierdzić zapisu. Sprawdź kolekcję przed ponowieniem zmiany.',
            'The save could not be confirmed. Check the collection before retrying the change.', true);
        } else {
          showError(view, error, 'Nie udało się zapisać zmiany. Sprawdź kolekcję ponownie.', 'Could not save the change. Check the collection again.');
        }
        view.notice.focus();
      } finally {
        pendingWrite = false;
        if (opened && current(opened)) {
          if (opened.status?.polish === 'Trwa zapisywanie poprzedniej zmiany…') {
            opened.status = null;
            updateStatus(opened);
          }
          updateControls(opened);
        }
      }
    }

    function build(view) {
      const labelNode = (...args) => label(view.bindings, ...args);
      const dialog = element(backdrop, 'section', 'modal duplicates-modal');
      dialog.tabIndex = -1;
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-labelledby', 'duplicatesTitle');
      dialog.setAttribute('aria-describedby', 'duplicatesExplanation');
      view.dialog = dialog;

      const header = element(dialog, 'div', 'modal-head');
      labelNode(element(header, 'h2'), 'Znajdź powtórzenia', 'Find duplicates').id = 'duplicatesTitle';
      const closeButton = labelNode(control(header, 'close'), '×', '×');
      labelNode(closeButton, 'Zamknij', 'Close', 'aria-label');
      closeButton.addEventListener('click', () => close());

      const body = element(dialog, 'div', 'duplicates-body');
      const explanation = labelNode(element(body, 'p'),
        'Najpierw aplikacja sprawdza wpisy o tym samym tytule i zestawie platform. Następnie Google Gemini ocenia podobne pary na podstawie tytułów i platform. Przejrzyj propozycje przed zapisaniem zmian.',
        'The app checks entries with the same title and set of platforms first. Google Gemini then evaluates similar pairs using their titles and platforms. Review the suggestions before saving changes.');
      explanation.id = 'duplicatesExplanation';
      const mode = element(body, 'label', 'duplicates-mode');
      view.allPairs = element(mode, 'input');
      view.allPairs.type = 'checkbox';
      view.allPairs.id = 'duplicatesAllPairs';
      view.allPairs.addEventListener('change', () => {
        if (!current(view) || view.scan || pendingWrite || view.completedPages > 0) return;
        resetScan(view);
        updateControls(view);
      });
      labelNode(element(mode, 'span'),
        'Porównaj każdy egzemplarz z każdym. Domyślnie jeden wpis reprezentuje grupę identycznych tytułów i platform.',
        'Compare every copy with every other copy. By default one entry represents each group of identical titles and platforms.');
      labelNode(element(body, 'p'),
        'Po 15 minutach aplikacja ponownie sprawdzi aktualność pary przed zapisem decyzji.',
        'After 15 minutes the app rechecks the pair before saving your decision.');
      view.scanButton = control(body, 'primary');
      view.scanButton.id = 'duplicatesScan';
      view.scanButton.addEventListener('click', () => void scan(view));
      view.notice = element(body, 'p', 'duplicates-notice');
      view.notice.id = 'duplicatesStatus';
      view.notice.tabIndex = -1;
      view.limit = labelNode(element(body, 'p', 'duplicates-limit'),
        'Wznowienie rozpocznie sprawdzanie od przerwanej partii.',
        'Resuming continues from the interrupted batch.');
      view.limit.hidden = true;
      view.results = element(body, 'div', 'duplicates-results');
      view.results.id = 'duplicatesResults';
      labelNode(element(dialog, 'div', 'form-actions duplicates-help'),
        'Połączenie łączy platformy oraz zapisane wydania fizyczne i cyfrowe. Tytuł i status pochodzą z zachowanego wpisu. Okładkę możesz wybrać osobno.',
        'A merge combines platforms and saved physical and digital editions. The kept entry supplies the title and status. You can choose the cover separately.');
      updateStatus(view);
      updateControls(view);
    }

    function open() {
      if (opened) return;
      const generation = options.getGeneration();
      if (!options.isCurrent(generation)) return;
      if (options.beforeOpen?.() === false) return;
      opened = { generation, bindings: [], panels: [], scan: null, status: null, cursor: null, nextPanel: 0,
        completedPages: 0, resume: false };
      build(opened);
      if (pendingWrite) {
        status(opened, 'Trwa zapisywanie poprzedniej zmiany…', 'Saving the previous change…');
      }
      backdrop.hidden = false;
      backdrop.classList.add('open');
      if (collection) {
        previousInert = collection.inert === true;
        collection.inert = true;
      }
      (opened.scanButton.disabled ? opened.dialog : opened.scanButton).focus();
    }

    function close(restoreFocus = true) {
      if (!opened) return;
      const { scan: controller } = opened;
      opened.panels.forEach(clearPanelThumbnails);
      resetScan(opened);
      opened = null;
      controller?.abort();
      backdrop.classList.remove('open');
      backdrop.hidden = true;
      backdrop.replaceChildren();
      if (collection && previousInert !== null) collection.inert = previousInert;
      previousInert = null;
      if (restoreFocus && button.isConnected) button.focus();
    }

    function refreshLanguage() {
      if (!opened) return;
      for (const update of opened.bindings) update();
      for (const panel of opened.panels) {
        for (const update of panel.bindings) update();
        refreshPreview(panel);
      }
      updateStatus(opened);
      updateControls(opened);
    }

    button.addEventListener('click', open);
    backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); });
    document.addEventListener('keydown', event => {
      if (!opened || backdrop.hidden) return;
      if (event.key === 'Escape') { event.preventDefault(); close(); return; }
      if (event.key !== 'Tab') return;
      const controls = [...opened.dialog.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')]
        .filter(node => node.tabIndex >= 0 && !node.disabled && !node.closest('[hidden], fieldset[disabled], [inert]'));
      if (!controls.length) {
        event.preventDefault();
        opened.dialog.focus();
        return;
      }
      const active = document.activeElement;
      const outside = !controls.includes(active);
      if (event.shiftKey && (outside || active === controls[0])) {
        event.preventDefault();
        controls.at(-1)?.focus();
      } else if (!event.shiftKey && (outside || active === controls.at(-1))) {
        event.preventDefault();
        controls[0]?.focus();
      }
    });
    backdrop.hidden = true;
    return { open, close, clearPrivateData: () => close(false), refreshLanguage,
      suspend() { if (opened) backdrop.hidden = true; },
      resume() { if (opened) backdrop.hidden = false; },
    };
  }

  window.SavepointDuplicates = Object.freeze({ create });
})();
