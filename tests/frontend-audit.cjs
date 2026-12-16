'use strict';

// Regression scenarios that exercise controls and asynchronous API replies
// together, including changes made between user input and the next frame.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { harness, flush } = require('./frontend-dom.cjs');
const first = { id: 'one', title: 'First', platform: 'PC, Xbox One', status: 'Ograna', edition: 'Fizyczne',
  coverUrl: '', createdAt: 1, revision: 'a'.repeat(64) };
const second = { ...first, id: 'two', title: 'Second', status: 'W trakcie', revision: 'b'.repeat(64) };
const formSubmit = { preventDefault() {} };
const request = (test, index) => JSON.parse(test.requests[index].options.body);
const read = (test, code) => vm.runInContext(code, test.context);
function library(records = [first, second]) {
  const test = harness();
  test.seed(records);
  test.context.render();
  return test;
}

async function main() {
  {
    const test = library(Array.from({ length: 3600 }, (_, i) =>
      ({ ...first, id: 'row-' + i, title: i < 100 ? 'Match ' + i : 'Different ' + i })));
    const n = test.nodes;
    test.fire(n.bulkToggle, 'click');
    n.search.value = 'match';
    test.fire(n.search, 'input');
    assert.equal(read(test, 'searchFramePending'), true);
    test.fire(n.bulkSelectFiltered, 'click');
    assert.equal(n.bulkSelectionCount.textContent, 'Zaznaczono 100');
    assert.equal(n.count.textContent, '100 GIER');
    test.fire(n.bulkDelete, 'click');
    assert.equal(n.bulkDeleteDialogCount.textContent, '100');
    test.fire(n.deleteCancelButton, 'click');
    assert.equal(test.requests.length, 0);
    console.log('PASS: an immediate matching selection uses the pending query on 3,600 games');
  }
  for (const failure of ['conflict', 'partial', 'duplicate', 'malformed']) {
    const test = library();
    const n = test.nodes;
    test.fire(n.bulkToggle, 'click');
    test.fire(n.bulkSelectAll, 'click');
    n.bulkStatus.value = 'Ograna';
    test.fire(n.bulkStatus, 'change');
    test.fire(n.bulkEditForm, 'submit');
    await flush();
    assert.deepEqual(request(test, 0).games, [[first.id, first.revision], [second.id, second.revision]]);
    const changed = { ...second, status: 'Ograna', revision: 'e'.repeat(64) };
    if (failure === 'conflict') test.respond(0, 409, { ok: false, code: 'collection_conflict', error: 'Wpis zmieniony' });
    else test.respond(0, 200, { ok: true, updatedGames: failure === 'partial' ? [changed]
      : failure === 'duplicate' ? [changed, changed] : [first, { ...changed, revision: '' }] });
    await flush();
    assert.equal(test.requests[1].options.method, 'GET');
    assert.equal(read(test, 'games[1].status'), second.status, 'Do not apply a partial delta');
    test.respond(1, 200, { ok: true, games: [{ ...first, status: 'W trakcie', revision: 'd'.repeat(64) }, second] });
    await flush();
    assert.equal(n.bulkEditor.hidden, false);
    assert.equal(n.bulkFeedback.hidden, false);
    assert.equal(read(test, 'games[0].status'), 'W trakcie');
    assert.doesNotMatch(n.toast.textContent, /Zapisano/);
  }
  console.log('PASS: unchanged-looking games participate in revision checks and incomplete bulk receipts reload the collection');
  {
    const test = library();
    const n = test.nodes;
    const token = 'e'.repeat(32);
    test.context.syntheticGrant = { undo: { token, expiresAt: Math.floor(Date.now() / 1000) + 30 } };
    read(test, "collectionActions.offerUndo(syntheticGrant,'Usunięto','Deleted')");
    test.fire(n.collectionUndoButton, 'click');
    test.respond(0, 502, { ok: false, error: 'Lost response' });
    await flush();
    assert.equal(test.requests[1].options.method, 'GET');
    const recovered = { ...first, id: 'recovered' };
    test.respond(1, 200, { ok: true, games: [first, second, recovered] });
    await flush();
    assert.equal(read(test, 'games[2].id'), 'recovered');
    console.log('PASS: a lost undo acknowledgement automatically reloads restored games');
  }
  {
    const test = library();
    const n = test.nodes;
    test.context.duplicateFixture = (await import('../public/duplicate-candidates.mjs')).exactDuplicateKey;
    read(test, 'manualDuplicateMatcher=duplicateFixture');
    test.context.openModal(first);
    const pending = n.gameForm.onsubmit(formSubmit);
    assert.equal(request(test, 0).game.platform, first.platform);
    test.respond(0, 200, { ok: true, game: first });
    await pending;
    test.context.openModal(second);
    n.title.value = first.title;
    test.fire(n.title, 'input');
    await n.gameForm.onsubmit(formSubmit);
    assert.equal(test.requests.length, 1, 'An edited duplicate needs explicit confirmation');
    assert.equal(n.manualDuplicateWarning.hidden, false);
    assert.equal(n.manualDuplicateProceed.textContent, 'Zapisz mimo to');
    assert.equal(n.manualDuplicateText.textContent.includes(first.title), true);
    console.log('PASS: an unchanged edit preserves platform order and an edited duplicate requires a decision');
  }
  {
    const test = library();
    const n = test.nodes;
    test.context.openModal(first);
    n.coverUrl.value = 'ftp://invalid.example/file.jpg';
    await n.gameForm.onsubmit(formSubmit);
    assert(n.coverUrl.validationMessage);
    test.fire(n.aiCoverSearch, 'click');
    test.respond(0, 200, { ok: true, coverUrl: 'https://images.example/file.jpg' });
    await flush();
    assert.equal(n.coverUrl.validationMessage, '');
    test.respond(1, 422, { ok: false, error: 'Nieobsługiwane źródło', errorEnglish: 'Unsupported source' });
    await flush();
    assert.match(n.coverPreviewStatus.textContent, /Nieobsługiwane/);
    test.fire(n.aiCoverSearch, 'click');
    test.requests[2].resolve({ status: 429, ok: false, headers: new Headers({ 'Retry-After': '17' }),
      json: async () => ({ ok: false, error: 'Limit okładek.', errorEnglish: 'Cover quota reached.' }) });
    await flush();
    assert.match(n.aiCoverSearchStatus.textContent, /Limit okładek.*17 s/);
    console.log('PASS: AI clears obsolete URL validation, preview explains rejection and search shows retry time');
  }
  {
    const test = library([...Array.from({ length: 20 }, (_, i) => ({ ...second, id: 'row-' + i })),
      { ...first, platform: 'Inna', edition: 'Edycja specjalna', status: 'Odłożona' },
      { ...second, status: 'Ograna', edition: 'Fizyczne i cyfrowe' }]);
    const n = test.nodes;
    assert.equal(n.count.textContent, '22 GRY');
    assert.match(n.statDone.innerHTML, /1 <small>gra/);
    for (const [count, unit] of [[1, 'gra'], [2, 'gry'], [12, 'gier'], [14, 'gier'], [21, 'gier'], [24, 'gry'], [112, 'gier']]) {
      assert.equal(test.context.polishGameUnit(count), unit);
    }
    assert.equal(test.context.polishGameUnit(1, true), 'grę');
    assert([...n.statusFilter.querySelectorAll('option')].some(item => item.value === 'Odłożona'));
    n.statusFilter.value = 'Odłożona';
    n.editionFilter.value = 'Edycja specjalna';
    test.context.render();
    assert.equal(n.count.textContent, '1 GRA');
    n.statusFilter.value = '';
    n.editionFilter.value = 'Fizyczne i cyfrowe';
    test.context.render();
    assert.equal(n.count.textContent, '1 GRA');
    assert(n.grid.textContent.includes(second.title));
    n.editionFilter.value = '';
    const language = test.queryAll('select[data-ui-language]')[1];
    language.value = 'en';
    test.fire(language, 'change');
    for (const word of ['Other', 'Inna']) {
      n.search.value = word;
      test.fire(n.search, 'input');
      assert.equal(n.count.textContent, '1 GAME');
      assert(n.grid.textContent.includes(first.title));
    }
    console.log('PASS: Polish plurals, custom status and edition, hybrid-only filtering and translated platform search');
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
