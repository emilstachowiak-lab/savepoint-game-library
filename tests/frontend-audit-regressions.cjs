'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { harness, flush, sessionMetadata } = require('./frontend-dom.cjs');

async function main() {
  // 1. Core app.js & session-api.js regressions
  {
    const test = harness();
    const base = 1700000000;
    const game = { id: 'reg-1', title: 'Regression Quest', platform: 'PC', edition: 'Fizyczne', status: 'Do ogrania', coverUrl: '', revision: 'a'.repeat(64), createdAt: 1 };
    const meta = () => ({ ...sessionMetadata({ serverNow: base }), logoutId: 'a'.repeat(64) });
    test.seed([game], meta());

    // uiErrorText localizes raw TypeError
    const localized = vm.runInContext("uiErrorText(new TypeError('Failed to fetch'))", test.context);
    assert.match(localized[0], /połączyć z serwerem/i);
    assert.match(localized[1], /connect to the server/i);

    // modalBackdrop & deleteModalBackdrop start hidden and toggle hidden properly
    assert.equal(test.nodes.modalBackdrop.hidden, true);
    assert.equal(test.nodes.deleteModalBackdrop.hidden, true);
    test.context.openModal(game);
    assert.equal(test.nodes.modalBackdrop.hidden, false);

    // Double preview-cover request avoided on change after input, and preview-cover header sent
    test.nodes.coverUrl.value = 'https://images.example.invalid/cover.jpg';
    test.fire(test.nodes.coverUrl, 'input');
    test.runTimers(200);
    await flush();
    assert.equal(test.requests.length, 1);
    assert.equal(test.requests[0].options.headers['X-Savepoint-Upload-Format'], 'preview-cover');
    test.fire(test.nodes.coverUrl, 'change');
    await flush();
    assert.equal(test.requests.length, 1, 'Blur/change after debounced preview must not send a second preview-cover request');

    // Escape does not close modal while privacySuspended
    test.context.suspendPrivateView();
    assert.equal(test.nodes.modalBackdrop.hidden, true);
    test.events.keydown({ key: 'Escape', preventDefault() {} });
    assert.equal(test.nodes.modalBackdrop.classList.contains('open'), true, 'Escape must be ignored during privacySuspended');

    // Bulk checkbox reverts when !privateViewUsable()
    vm.runInContext('privacySuspended = false; authenticated = true;', test.context);
    test.context.closeModal();
    assert.equal(test.nodes.modalBackdrop.hidden, true);
    test.context.render();
    test.fire(test.nodes.bulkToggle, 'click');
    const checkbox = test.query('#grid input[data-bulk-game]');
    test.context.suspendPrivateView();
    checkbox.checked = true;
    test.fire(checkbox, 'change');
    assert.equal(checkbox.checked, false, 'Blocked bulk toggle must revert checkbox state');
    console.log('PASS: core frontend regressions (TypeError localization, hidden modals, preview deduplication, suspend guards, bulk checkbox revert)');
  }

  // 2. submitLogin preserves Verifying label when Turnstile resets on 401
  {
    const test = harness();
    test.context.window.turnstile = { render() { return 1; }, remove() {}, reset() {} };
    const init = test.context.initialize();
    test.respond(0, 401, { ok: false, authRequired: true, captcha: { provider: 'turnstile', siteKey: 'k' } });
    await init;
    vm.runInContext("captchaSolution = 'tok'; $('loginButton').disabled = false;", test.context);
    test.nodes.loginUsername.value = 'u';
    test.nodes.loginPassword.value = 'p';
    const submit = test.context.submitLogin({ preventDefault() {} });
    await flush();
    test.respond(1, 401, { ok: false, error: 'Błędne dane', errorEnglish: 'Bad credentials', captcha: { provider: 'turnstile', siteKey: 'k' } });
    await submit;
    assert.equal(test.nodes.loginButton.disabled, true);
    assert.match(test.nodes.loginButton.textContent, /Sprawdzam zabezpieczenie/);
    console.log('PASS: submitLogin does not overwrite Verifying label when refreshing CAPTCHA');
  }

  // 3. duplicates.js inert + Tab trap + page-0 mode toggle
  {
    const test = harness();
    test.seed([{ id: 'd1', title: 'Same', platform: 'PC', revision: 'a'.repeat(64) }]);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'duplicates.js'), 'utf8'), test.context);
    const controller = test.context.window.SavepointDuplicates.create({
      button: test.nodes.findDuplicatesBtn,
      backdrop: test.nodes.duplicatesBackdrop,
      request: () => Promise.reject(Object.assign(new Error('Offline'), { status: 503 })),
      ensureReady: async () => {},
      getGeneration: () => 0,
      isCurrent: () => true,
      getLanguage: () => 'pl',
      getGames: () => [{ id: 'd1', title: 'Same', platform: 'PC', revision: 'a'.repeat(64) }],
      notify() {},
      onSaved() {},
    });
    controller.open();
    assert.equal(test.nodes.appShell.inert, true, 'Duplicates modal marks appShell inert');
    // Focus non-tabbable status notice and press Tab -> focus stays inside modal
    const status = test.query('#duplicatesStatus');
    status.focus();
    let prevented = false;
    test.events.keydown({ key: 'Tab', shiftKey: false, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert(test.nodes.duplicatesBackdrop.contains(test.document.activeElement));
    controller.close();
    assert.equal(test.nodes.appShell.inert, false, 'Closing duplicates modal restores appShell.inert');
    console.log('PASS: duplicates modal manages appShell.inert and traps Tab from status element');
  }

  // 4. Canvas renderers react to contextlost and clean up listener on destroy
  {
    const { canvasFixture } = require('./frontend-canvas.cjs');
    const files = [
      ['matrix.js', 'SavepointMatrix'],
      ['maze.js', 'SavepointMaze'],
      ['p2-clock.js', 'SavepointP2Clock'],
      ['pipes.js', 'SavepointPipes'],
      ['saturn-orbit.js', 'SavepointSaturn'],
    ];
    for (const [file, factoryName] of files) {
      const listeners = new Map();
      const fixture = canvasFixture({ width: 320, height: 240, record: false });
      const canvas = fixture.main;
      const origGetContext = canvas.getContext.bind(canvas);
      canvas.getContext = type => {
        const context = origGetContext(type);
        if (context) {
          context.fillText ??= () => {};
          context.drawImage ??= () => {};
          context.lineCap = 'butt';
          context.lineJoin = 'miter';
        }
        return context;
      };
      canvas.addEventListener = (type, fn) => { listeners.set(type, fn); };
      canvas.removeEventListener = (type, fn) => { if (listeners.get(type) === fn) listeners.delete(type); };
      const ctx = {
        window: {},
        document: { createElement: () => fixture.canvas('offscreen') },
        devicePixelRatio: 1,
        requestAnimationFrame: () => 1,
        cancelAnimationFrame() {},
        setTimeout, clearTimeout,
        Math, Number, String, Array, Uint8Array, Uint8ClampedArray, Float32Array, Uint32Array, Int32Array, Object, Date, Error, Boolean,
      };
      ctx.window = ctx;
      vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8'), ctx);
      let failed = 0;
      const renderer = ctx.window[factoryName].create(canvas, () => { failed++; });
      assert(renderer, `${file} renderer must initialize`);
      assert.equal(typeof listeners.get('contextlost'), 'function', `${file} must listen for contextlost`);
      listeners.get('contextlost')();
      assert.equal(failed, 1, `${file} must report failure on contextlost`);
      renderer.destroy();
      assert.equal(listeners.has('contextlost'), false, `${file} must remove contextlost listener on destroy`);
    }
    console.log('PASS: all four canvas background renderers handle contextlost and clean up listeners');
  }

  // 5. 3D Carousel forward wrap keeps DOM churn minimal
  {
    const { createCoverflow } = await import('../public/theme-3d.mjs');
    const test = harness();
    const games = ['A', 'B', 'C'].map(name => ({
      game: { id: 'g-' + name, title: 'Game ' + name, platform: 'PC', edition: 'Fizyczne', status: 'Do ogrania', coverUrl: '' },
      platforms: ['PC'],
      coverUrl: '',
    }));
    const prevDoc = globalThis.document;
    globalThis.document = test.document;
    try {
      const coverflow = createCoverflow({
        grid: test.nodes.grid,
        renderCover: ({ game }) => `<div class="cover-title">${game.title}</div>`,
        uiText: pl => pl,
        gameLabel: (_f, v) => v,
        icon: () => '',
        getPlatformGroups: () => [],
        privateViewUsable: () => true,
        trackCoverImages() {},
        setPlatformFilter() {},
      });
      coverflow.update(games, '', ['PC']);
      const shelf = test.nodes.grid.querySelector('.theme3d-shelf');
      let moves = 0;
      const origInsert = shelf.insertBefore.bind(shelf);
      const origAppend = shelf.append.bind(shelf);
      shelf.insertBefore = (...args) => { moves++; return origInsert(...args); };
      shelf.append = (...args) => { moves++; return origAppend(...args); };
      const nextButton = test.nodes.grid.querySelector('[data-step="1"]');
      assert(nextButton, 'Next carousel button must exist');
      test.fire(nextButton, 'click');
      assert.equal(moves, 1, 'Forward wrap moves only the single wrapping case instead of reshuffling all cases');
      assert.deepEqual([...shelf.children].map(node => node.dataset.gameId), ['g-A', 'g-B', 'g-C']);
      coverflow.destroy();
    } finally {
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
    }
    console.log('PASS: 3D carousel single-step forward wrap performs one DOM move');
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
