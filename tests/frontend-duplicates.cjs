'use strict';

// Exercise review and explicit writes without a Gemini key or real game data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { harness, deferred, flush } = require('./frontend-dom.cjs');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'duplicates.js'), 'utf8');
const game = (id, fields) => ({ id, title: `Synthetic ${id}`, platform: 'PC', edition: 'Fizyczne',
  coverUrl: '', status: 'W trakcie', createdAt: 1200000000000, ...fields });
const left = game('left', { title: '<img src=x>', coverUrl: 'https://covers.example.test/left.jpg', revision: 'a'.repeat(64) });
const right = game('right', { platform: 'PlayStation 2, PC', edition: 'Cyfrowe',
  coverUrl: 'https://covers.example.test/right.jpg', revision: 'b'.repeat(64) });
const alternate = game('alternate');
const pair = (first, second, ticket, recommendation = 'merge') => ({ left: first, right: second, ticket, recommendation });

function setup({ games, candidates } = {}) {
  const test = harness();
  const calls = [], saved = [], reloads = [];
  let language = 'pl';
  let generation = 0;
  let currentGames = games;
  const button = test.document.createElement('button');
  const backdrop = test.document.createElement('div');
  test.document.tree.append(button, backdrop);
  test.context.AbortController = AbortController;
  const workers = [];
  if (candidates) {
    test.document.baseURI = 'https://example.test/';
    test.context.Worker = class {
      constructor(url, settings) {
        assert.equal(url.origin, 'https://example.test');
        assert.match(url.pathname, /duplicate-candidates\.mjs$/);
        assert.equal(settings.type, 'module');
        workers.push(this);
      }
      postMessage(message) {
        if (message.games) {
          this.input = message.games;
          this.scan = candidates.createCandidateScan(message.games, undefined, { groupExact: message.groupExact });
        }
        else Promise.resolve().then(() => {
          if (!this.stopped) this.onmessage({ data: candidates.nextCandidatePage(this.scan, message.position) });
        });
      }
      terminate() { this.stopped = true; }
    };
  }
  vm.runInContext(source, test.context, { filename: 'duplicates.js' });
  const controller = test.context.window.SavepointDuplicates.create({
    button, backdrop, ensureReady: async () => {},
    ...(games ? { getGames: () => currentGames } : {}),
    getGeneration: () => generation,
    isCurrent: owner => owner === generation,
    getLanguage: () => language,
    reloadCollection: async owner => { reloads.push(owner); },
    gameLabel: (field, value) => language === 'en' && field === 'edition' && value === 'Fizyczne i cyfrowe'
      ? 'Physical and digital' : value,
    errorText: error => [error.payload.error, error.payload.errorEnglish],
    request(body, owner, signal) {
      const call = { body: JSON.parse(JSON.stringify(body)), owner, signal, ...deferred() };
      calls.push(call);
      return call.promise;
    },
    onSaved: (result, mode) => saved.push({ result, mode })
  });
  const query = selector => backdrop.querySelector(selector);
  const click = node => test.fire(node, 'click');
  const status = () => query('#duplicatesStatus').textContent;
  const rows = () => backdrop.querySelectorAll('.duplicates-pair');
  async function scan(pairs) {
    click(query('#duplicatesScan'));
    await flush();
    assert.deepEqual(calls.at(-1).body, { action: 'ai-duplicates-scan' });
    calls.at(-1).resolve({ pairs, limited: false });
    await flush();
  }
  function choose(row, side, action) {
    const radio = row.querySelectorAll('input[type="radio"]')[side];
    radio.checked = true;
    test.fire(radio, 'change');
    click(row.querySelectorAll('.duplicates-actions > button')[action]);
  }
  return { test, backdrop, button, calls, saved, reloads, workers, controller, query, click, status, rows, scan, choose,
    replaceGames(value) { currentGames = value; },
    switchLanguage() { language = 'en'; controller.refreshLanguage(); },
    logout() { generation++; controller.clearPrivateData(); } };
}

async function run() {
  {
    const candidates = await import('../public/duplicate-candidates.mjs');
    const games = Array.from({ length: 500 }, (_, index) => game('exact-' + index,
      { title: 'Same title', revision: 'a'.repeat(64) }));
    const grouped = candidates.createCandidateScan(games, 32, { groupExact: true });
    let count = 0, position = null;
    do {
      const page = grouped(position);
      count += page.pairs.length;
      position = page.next;
    } while (position);
    assert.equal(count, 499);
    const ui = setup({ games, candidates });
    ui.controller.open(); ui.click(ui.query('#duplicatesScan')); await flush();
    const pairs = games.slice(1, 33).map((right, index) => pair(games[0], right, 'secret-' + index));
    ui.calls[0].resolve({ pairs }); await flush();
    assert.equal(ui.calls.length, 1, 'Do not scan the remaining pages in the background');
    assert.equal(ui.rows().length, 32);
    assert.equal(ui.rows()[0].querySelector('input').disabled, false);
    ui.controller.suspend(); assert.equal(ui.backdrop.hidden, true);
    ui.controller.resume(); assert.equal(ui.rows().length, 32);
    ui.click(ui.rows()[0].querySelectorAll('.duplicates-actions > button')[2]); await flush();
    ui.calls.at(-1).reject(Object.assign(new Error('Expired'), {status:409, payload:{expired:true}})); await flush();
    assert.deepEqual(ui.calls.at(-1).body, {action:'ai-duplicates-scan', renew:'secret-0'});
    ui.calls.at(-1).resolve({ticket:'renewed'}); await flush();
    assert.deepEqual(ui.calls.at(-1).body, {action:'ai-duplicates-dismiss', ticket:'renewed'});
    ui.calls.at(-1).resolve({dismissed:true}); await flush();
    assert.equal(ui.rows().length, 31);
    ui.test.context.confirm = () => true;
    ui.click(ui.query('#duplicatesScan')); await flush();
    assert.equal(ui.calls.at(-1).body.pairs.length, 32);
    assert.equal(ui.rows().length, 0);
    ui.controller.clearPrivateData();
    console.log('PASS: 500 copies yield 499 comparisons, bounded pages and renewable review decisions');
  }
  {
    const candidates = await import('../public/duplicate-candidates.mjs');
    const games = Array.from({ length: 10 }, (_, index) => game('scan-' + index,
      { title: 'Synthetic shared title', revision: 'a'.repeat(64) }));
    const ui = setup({ games, candidates });
    ui.controller.open();
    ui.query('#duplicatesAllPairs').checked = true;
    const scan = () => ui.click(ui.query('#duplicatesScan'));
    scan(); await flush();
    const first = ui.calls.at(-1);
    assert.equal(ui.calls.length, 1, 'Only the current batch can be in flight');
    assert.deepEqual(Object.keys(first.body), ['action', 'pairs']);
    assert.equal(first.body.pairs.length, 32);
    assert(first.body.pairs.every(pair => pair.every(ref => ref.length === 2 && ref[0].startsWith('scan-'))));
    assert.deepEqual(JSON.parse(JSON.stringify(ui.workers[0].input[0])), {
      id: games[0].id, title: games[0].title, revision: games[0].revision, platform: games[0].platform,
    });
    first.reject(Object.assign(new Error('Synthetic unavailable'), { status: 503 })); await flush();
    assert.match(ui.query('#duplicatesScan').textContent, /Wznów/);
    assert.equal(ui.calls.length, 1, 'A temporary error needs an explicit resume');
    scan(); await flush();
    assert.deepEqual(ui.calls.at(-1).body, first.body, 'Retry retains the exact candidate batch');
    ui.calls.at(-1).resolve({ pairs: [pair(games[0], games[1], 'exact')], limited: false, cursor: null }); await flush();
    assert.equal(ui.calls.length, 3, 'A successful batch automatically starts the next page');
    assert.equal(ui.rows().length, 1, 'Show approved pairs while the next page is still running');
    assert.equal(ui.rows()[0].querySelector('input').disabled, true, 'Keep edits disabled while checking the collection');
    const final = ui.calls.at(-1);
    assert.equal(final.body.pairs.length, 13);
    assert.equal(ui.workers.length, 1, 'Continuations reuse the index in one Worker');
    final.reject(Object.assign(new Error('Synthetic quota'), { status: 429, payload: {
      error: 'Wyczerpano limit', errorEnglish: 'Quota exhausted',
    } })); await flush();
    assert.equal(ui.calls.length, 3, 'A quota error cannot trigger a retry loop');
    assert.equal(ui.rows().length, 1, 'Keep already checked results after a recoverable failure');
    assert.equal(ui.query('.duplicates-limit').hidden, false);
    assert.match(ui.status(), /przerwano.*Wyczerpano limit/);
    scan(); await flush();
    assert.deepEqual(ui.calls.at(-1).body, final.body, 'Resume sends the same unconfirmed page');
    ui.calls.at(-1).resolve({ pairs: [pair(games[8], games[9], 'exact-next')], limited: false, cursor: null }); await flush();
    assert.equal(ui.rows().length, 2, 'Resumed pages append to previous results');
    assert.equal(ui.rows()[0].querySelector('input').disabled, false);
    assert.match(ui.status(), /Sprawdzono wszystkie/);
    assert.equal(ui.query('.duplicates-limit').hidden, true);
    assert.equal(ui.workers[0].stopped, true);
    ui.controller.close();
    console.log('PASS: one scan walks bounded pages, displays results progressively and resumes the same batch after a failure');
  }
  {
    const candidates = await import('../public/duplicate-candidates.mjs');
    const games = Array.from({ length: 10 }, (_, index) => game('pending-' + index,
      { title: 'Synthetic shared title', revision: 'a'.repeat(64) }));
    for (const change of ['close', 'collection']) {
      const ui = setup({ games, candidates });
      ui.controller.open();
      ui.query('#duplicatesAllPairs').checked = true;
      ui.click(ui.query('#duplicatesScan')); await flush();
      ui.calls[0].resolve({ pairs: [pair(games[0], games[1], 'before-change')] }); await flush();
      assert.equal(ui.calls.length, 2);
      if (change === 'close') {
        ui.controller.close();
        assert.equal(ui.calls[1].signal.aborted, true);
      } else {
        ui.replaceGames(games.slice(1));
      }
      ui.calls[1].resolve({ pairs: [pair(games[1], games[2], 'stale')] }); await flush();
      assert.equal(ui.calls.length, 2);
      assert.equal(ui.rows().length, 0);
      if (change === 'collection') assert.match(ui.status(), /Kolekcja zmieniła się/);
      assert.equal(ui.workers[0].stopped, true);
    }
    console.log('PASS: closing or changing the collection stops automatic paging and drops stale results');
  }
  {
    const ui = setup();
    ui.click(ui.button);
    assert.equal(ui.calls.length, 0, 'Opening the dialog must not start a scan');
    assert(ui.query('#duplicatesExplanation').textContent.includes('tytułów i platform'));
    assert.equal(ui.test.document.activeElement, ui.query('#duplicatesScan'));
    const independent = pair(game('other'), game('second-other'), 'separate', 'delete');
    await ui.scan([pair(left, right, 'first'), pair(right, alternate, 'overlap'), independent]);
    assert.equal(ui.rows().length, 3);
    assert.equal(ui.query('.duplicates-limit').hidden, true);
    assert(ui.rows()[0].textContent.includes('<img src=x>'));
    assert(ui.rows()[0].textContent.includes('Inna niż w drugim wpisie'));
    const thumbnails = [...ui.rows()[0].querySelectorAll('img')];
    assert.deepEqual(thumbnails.map(image => image.getAttribute('src')), [
      'api/games.php?cover=left&v=' + left.revision, 'api/games.php?cover=right&v=' + right.revision,
    ]);
    assert(thumbnails.every(image => image.className === 'duplicates-thumbnail' && image.loading === 'lazy'
      && image.referrerPolicy === 'no-referrer'));
    assert.equal(ui.rows()[0].querySelectorAll('img').length, 2, 'The untrusted title remains text');
    assert.equal(ui.rows()[0].querySelector('.duplicates-actions > button').disabled, true);

    ui.choose(ui.rows()[0], 1, 0);
    assert.equal(ui.calls.length, 1, 'Selecting merge must not write');
    const result = ui.rows()[0].querySelector('.duplicates-merged-details');
    assert(result.textContent.includes('PlayStation 2, PC'));
    assert(result.textContent.includes('Fizyczne i cyfrowe'));
    ui.switchLanguage();
    assert(result.textContent.includes('Physical and digital'));
    const covers = ui.rows()[0].querySelector('.duplicates-cover-choice');
    const [firstCover, secondCover] = covers.querySelectorAll('input');
    assert.equal(covers.hidden, false);
    assert.equal(secondCover.checked, true);
    assert(covers.textContent.includes('Cover after merge'));
    firstCover.checked = true;
    ui.test.fire(firstCover, 'change');
    assert(ui.rows()[0].querySelector('.duplicates-confirmation > p').textContent.includes(left.title));
    ui.click(ui.rows()[0].querySelectorAll('.duplicates-confirmation button')[1]);
    await flush();
    assert.deepEqual(ui.calls.at(-1).body, { action: 'ai-duplicates-apply', ticket: 'first', mode: 'merge',
      keepId: 'right', coverId: 'left', confirmed: true, delta: true });
    assert.equal(ui.calls.at(-1).signal, undefined, 'Confirmed writes are not aborted on close');
    const undo = { token: 'synthetic-undo' };
    ui.calls.at(-1).resolve({ game: right, deletedId: left.id, undo });
    await flush();
    assert.equal(ui.rows().length, 1, 'Remove all proposals involving either changed record');
    assert(thumbnails.every(image => image.getAttribute('src') === null));
    assert.equal(ui.saved[0].mode, 'merge');
    assert.deepEqual(ui.saved[0].result.undo, undo);
    ui.controller.close();
    assert.equal(ui.test.document.activeElement, ui.button);
    assert.equal(ui.backdrop.textContent, '');
    console.log('PASS: same-origin thumbnails, explicit independent cover choice, localizations and undo receipt');
  }
  {
    const ui = setup();
    ui.controller.open();
    const invalid = game('invalid id', { hasCover: true, revision: 'f'.repeat(64) });
    await ui.scan([pair(left, right, 'dismiss'), pair(invalid, right, 'other')]);
    const [row, other] = ui.rows();
    const dismiss = row.querySelectorAll('.duplicates-actions > button')[2];
    assert.equal(dismiss.textContent, 'To różne gry');
    assert.equal(dismiss.disabled, false, 'Dismissing requires no choice of record to delete');
    const images = [...row.querySelectorAll('img')];
    assert.equal(other.querySelectorAll('img').length, 1, 'Invalid IDs never produce image requests');
    ui.test.fire(images[0], 'error');
    assert.equal(images[0].getAttribute('src'), null);
    assert.equal(images[0].hidden, true);
    ui.click(dismiss);
    await flush();
    assert.deepEqual(ui.calls.at(-1).body, { action: 'ai-duplicates-dismiss', ticket: 'dismiss' });
    ui.calls.at(-1).resolve({ dismissed: true });
    await flush();
    assert.equal(ui.rows().length, 1);
    assert.equal(ui.rows()[0], other);
    assert.equal(ui.saved.length, 0, 'Dismissing performs no collection mutation');
    assert.equal(images[1].getAttribute('src'), null);
    const remaining = other.querySelector('img');
    ui.logout();
    assert.equal(remaining.getAttribute('src'), null);
    assert.equal(ui.backdrop.textContent, '');
    console.log('PASS: dismissing keeps both games and other reviews, and logout clears private thumbnails');
  }
  {
    const ui = setup();
    ui.controller.open();
    ui.click(ui.query('#duplicatesScan'));
    await flush();
    const scan = ui.calls.at(-1);
    ui.logout();
    assert.equal(scan.signal.aborted, true);
    assert.equal(ui.backdrop.hidden, true);
    scan.resolve({ pairs: [pair(left, right, 'stale')], limited: false });
    await flush();
    assert.equal(ui.backdrop.textContent, '');
    ui.controller.open();
    await ui.scan([]);
    assert(ui.status().includes('Nie znaleziono'));
    assert.equal(ui.query('.duplicates-limit').hidden, true);
    console.log('PASS: an aborted scan cannot restore private results after logout');
  }
  {
    const ui = setup();
    ui.controller.open();
    await ui.scan([pair(left, right, 'delete', 'delete')]);
    ui.choose(ui.rows()[0], 0, 1);
    assert.equal(ui.rows()[0].querySelector('.duplicates-cover-choice').hidden, true);
    const buttons = ui.rows()[0].querySelectorAll('.duplicates-confirmation button');
    ui.click(buttons[0]);
    assert.equal(ui.calls.length, 1, 'Cancelling the preview must not write');
    ui.choose(ui.rows()[0], 0, 1);
    ui.click(buttons[1]);
    await flush();
    assert.deepEqual(ui.calls.at(-1).body, { action: 'ai-duplicates-apply', ticket: 'delete', mode: 'delete',
      keepId: 'left', confirmed: true, delta: true });
    const changed = new Error('Conflict');
    changed.status = 409;
    changed.payload = { error: 'Wpis został zmieniony.', errorEnglish: 'The entry changed.' };
    ui.calls.at(-1).reject(changed);
    await flush();
    assert.equal(ui.saved.length, 0);
    assert.equal(ui.reloads.length, 1);
    assert.equal(ui.rows().length, 0);
    assert.equal(ui.status(), 'Wpis został zmieniony.');
    await ui.scan([pair(left, right, 'fresh', 'delete')]);
    ui.choose(ui.rows()[0], 0, 1);
    ui.click(ui.rows()[0].querySelectorAll('.duplicates-confirmation button')[1]);
    await flush();
    ui.controller.close();
    ui.calls.at(-1).resolve({ games: [left] });
    await flush();
    assert.equal(ui.saved[0].mode, 'delete');
    assert.equal(ui.backdrop.textContent, '');
    console.log('PASS: cancelling is read-only, conflicts clear stale proposals and completed removals update the collection');
  }
  {
    const ui = setup();
    ui.controller.open();
    ui.click(ui.query('#duplicatesScan'));
    await flush();
    ui.calls.at(-1).resolve({ pairs: [pair(left, right, 'first')], limited: true, cursor: 'next-page' });
    await flush();
    assert.equal(ui.calls.length, 2, 'An older API cursor also continues automatically');
    assert.match(ui.status(), /kolejne pary/);
    assert.deepEqual(ui.calls.at(-1).body, { action: 'ai-duplicates-scan', cursor: 'next-page' });
    ui.calls.at(-1).resolve({ pairs: [pair(right, alternate, 'second')], limited: false, cursor: null });
    await flush();
    assert.equal(ui.rows().length, 2, 'Earlier suggestions remain available during review');
    ui.choose(ui.rows()[0], 0, 1);
    ui.click(ui.rows()[0].querySelectorAll('.duplicates-confirmation button')[1]);
    await flush();
    ui.calls.at(-1).reject(new Error('Synthetic lost write response'));
    await flush();
    assert.equal(ui.reloads.length, 1);
    assert.equal(ui.rows().length, 0);
    assert.match(ui.status(), /Odświeżono kolekcję/);
    console.log('PASS: continuation sends the opaque cursor and a lost write refreshes the collection');
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
