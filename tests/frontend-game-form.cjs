'use strict';

// Execute the production form code against a deterministic DOM and image loader.
// Images, timers, requests and game records are synthetic. No network or DB.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {harness,flush,html,parseMarkup,descendants} = require('./frontend-dom.cjs');
const all = descendants(parseMarkup(html));
const productionPlatforms = all.filter(node=>node.tag==='input'&&node.attrs.name==='platform').map(node=>node.attrs.value);
const game = {id:'synthetic-form-id',title:'Synthetic game',platform:'Xbox 360, PlayStation 5',edition:'Fizyczne i cyfrowe',status:'W trakcie',coverUrl:'',createdAt:1};
const foundCover = 'https://images.igdb.com/igdb/image/upload/t_cover_big/cofixture.jpg';
const checkboxes = test => test.nodes.platform.querySelectorAll('input[name="platform"]');
const tabs = test => test.nodes.platformTabs.querySelectorAll('[role="tab"]');
const groups = test => test.nodes.platformOptions.querySelectorAll('.platform-group');
const selectedTab = test => tabs(test).find(tab=>tab.getAttribute('aria-selected')==='true');
const visibleGroups = test => groups(test).filter(group=>!group.hidden);
const tabName = tab => tab?.dataset.platformGroup ?? tab?.textContent.replace(/\d+\s*$/,'').trim();
function pick(test,name,checked=true){const input=checkboxes(test).find(input=>input.value===name);assert(input,'Expected console '+name);input.checked=checked;test.fire(input,'change');return input;}
function clickTab(test,name){const tab=tabs(test).find(tab=>tabName(tab)===name);assert(tab,'Expected producer '+name);test.fire(tab,'click');return tab;}
function load(image){image.complete=true;image.naturalWidth=320;const callback=image.onload;assert.equal(typeof callback,'function','Image loader must have a load callback');callback.call(image,{target:image});}
async function previewRequest(test,url,index){
 await flush();
 const request=test.requests[index??test.requests.length-1];
 assert.equal(request.url,'api/games.php');
 assert.equal(request.options.credentials,'same-origin');
 assert.equal(request.options.redirect,'error');
 assert.deepEqual(JSON.parse(request.options.body),{action:'preview-cover',url});
 return test.requests.indexOf(request);
}
async function previewImage(test,url,index){
 test.respondImage(await previewRequest(test,url,index));
 await flush();
 const image=test.nodes.coverPreview;
 assert.match(image.src,/^blob:/);
 return image;
}
function isVisible(node){for(let current=node;current;current=current.parentElement)if(current.hidden)return false;return true;}
function assertGoogleCoverQuery(test,title=''){
 const link=test.nodes.googleCoverSearch;
 assert(link,'The cover field must contain a Google Images search link');
 const url=new URL(link.href);
 assert.equal(url.origin,'https://www.google.com');assert.equal(url.pathname,'/search');
 assert.equal(url.searchParams.get('udm'),'2','Search must open image results');
 assert.equal(url.searchParams.get('q'),title?title+' game cover':'video game cover');
 assert.deepEqual([...url.searchParams.keys()].sort(),['q','udm'],'A title cannot inject additional search parameters');
}
function assertPrivatePreviewCleared(test){
 assert.equal(test.nodes.coverPreview.getAttribute('src'),null,'Closed form must release its visible cover URL');
 assert.equal(test.nodes.coverPreview.hidden,true);assert.equal(test.nodes.coverPreviewPlaceholder.hidden,false);
 assert(!test.nodes.coverPreviewTitle.textContent.includes('Synthetic'),'Closed form must clear private cover title');
 assert.equal(test.nodes.selectedPlatforms.querySelectorAll('.selected-platform-chip').length,0,'Closed form must clear selected console names');
 for(const value of ['Xbox 360','PlayStation 5','Synthetic'])assert(!test.nodes.selectedPlatforms.textContent.includes(value),'Closed summary must not retain '+value);
 assert.equal(test.nodes.title.value,'');assert.equal(test.nodes.coverUrl.value,'');
 if(test.nodes.googleCoverSearch)assertGoogleCoverQuery(test);
}
function urlInput(test,value){test.nodes.coverUrl.value=value;test.fire(test.nodes.coverUrl,'input');test.runTimers(200);}
function titleInput(test,value){test.nodes.title.value=value;test.fire(test.nodes.title,'input');}
function manualCoverDraft(){
 const test=harness();test.seed([]);test.context.AbortController=AbortController;test.context.openModal();
 titleInput(test,game.title);pick(test,'PC');return test;
}
function classicFormDocument(document){
 // Keep the original inputs, native fieldsets and all existing application IDs,
 // but remove the optional gallery UI, reproducing the old form DOM contract.
 const field = id => document.getElementById(id).closest('.field');
 const title=field('title'),cover=field('coverUrl'),edition=field('edition'),status=field('status');
 document.getElementById('aiCoverSearchControls')?.remove();
 const platform=document.getElementById('platform'),options=document.getElementById('platformOptions'),help=document.getElementById('platformHelp');
 document.getElementById('platformSelectionCount').remove();
 const legend=platform.querySelector('legend');
 platform.replaceChildren(legend,options,help);
 document.querySelector('#gameForm .form-grid').replaceChildren(title,cover,platform,edition,status);
 document.querySelector('#modalBackdrop .modal').classList.remove('game-modal');
 for(const id of ['coverPreview','coverPreviewPlaceholder','coverPreviewTitle','coverPreviewStatus','platformTabs','platformSelectionCount','selectedPlatforms'])
  assert.equal(document.getElementById(id),null,'Classic fixture must not expose #'+id);
}
async function main(){
 {
  const test=harness();test.seed([game]);
  const link=test.nodes.googleCoverSearch;
  assert(link.closest('.field').contains(test.nodes.coverUrl),'Google Images belongs to the existing cover field');
  assert.equal(link.getAttribute('target'),'_blank');
  const rel=(link.getAttribute('rel')??'').split(/\s+/);
  assert(rel.includes('noopener')&&rel.includes('noreferrer'),'External search must isolate the new tab and omit referrer');
  assert.equal(link.getAttribute('onclick'),null,'Use a native link, preserving browser tab behavior');
  test.context.openModal();assertGoogleCoverQuery(test);
  const title='  Źródło & #1? cover=<img src=x onerror=alert(1)> / 日本語  ';
  test.nodes.title.value=title;test.fire(test.nodes.title,'input');assertGoogleCoverQuery(test,title.trim());
  assert.equal(new URL(test.nodes.coverSearch.href).searchParams.get('searchstring'),title.trim(),'The existing Cover Project search must remain available');
  assert.equal(link.querySelector('img'),null,'A title must never become link markup');
  test.context.closeModal();assertGoogleCoverQuery(test);
  test.context.openModal(game);assertGoogleCoverQuery(test,game.title);
  test.nodes.title.value='   ';test.fire(test.nodes.title,'input');assertGoogleCoverQuery(test);
  test.context.closeModal();test.context.openModal();assertGoogleCoverQuery(test);
  test.context.openModal({...game,title:'Synthetic private Google search'});assertGoogleCoverQuery(test,'Synthetic private Google search');
  test.context.clearPrivateData();assertGoogleCoverQuery(test);
  assert.equal(test.requests.length,0,'Preparing links must never send the title or game data to an API');
  console.log('PASS: Google Images search is an isolated native link, safely encodes titles, preserves Cover Project and clears private queries on reset');
 }
 {
  const test=harness({prepareDocument(document){document.getElementById('googleCoverSearch')?.remove();}});test.seed([game]);
  test.context.openModal();test.nodes.title.value='Synthetic title in the previous HTML';test.fire(test.nodes.title,'input');
  assert.equal(new URL(test.nodes.coverSearch.href).searchParams.get('searchstring'),test.nodes.title.value);
  test.context.closeModal();test.context.openModal(game);test.context.clearPrivateData();
  assert.equal(test.requests.length,0,'The optional search link must not break the previous HTML during deployment');
  console.log('PASS: previous HTML without the Google search link still opens, updates and clears the form safely');
 }
 {
  const test=harness();test.seed([game]);test.context.AbortController=AbortController;
  const {aiCoverSearch: button,aiCoverSearchStatus: status}=test.nodes;
  assert.equal(button.type,'button','AI cover lookup must not submit the form');
  assert.equal(status.getAttribute('role'),'status');assert.equal(isVisible(button),false);
  test.context.openModal();assert.equal(isVisible(button),true);
  test.fire(button,'click');assert.match(status.textContent,/Wpisz tytuł/);
  assert.equal(test.document.activeElement,test.nodes.title);
  const newTitle=game.title+' sequel';
  titleInput(test,'  '+newTitle+'  ');test.fire(button,'click');assert.match(status.textContent,/Wybierz/);
  assert.equal(test.document.activeElement.name,'platform');assert.equal(isVisible(test.document.activeElement),true);
  assert.equal(test.requests.length,0,'Title and at least one platform are required before lookup');
  pick(test,'Xbox 360');pick(test,'PlayStation 5');test.fire(button,'click');test.fire(button,'click');
  assert.equal(button.disabled,true);assert.match(status.textContent,/Szukam/);
  assert.equal(test.requests.length,1,'One pending lookup suppresses repeated clicks');
  const search=test.requests[0];
  assert.equal(search.options.method,'POST');assert.equal(search.options.credentials,'same-origin');assert(search.options.signal);
  assert.deepEqual(JSON.parse(search.options.body),{action:'ai-cover-search',title:newTitle,platforms:['Xbox 360','PlayStation 5']});
  test.respond(0,200,{ok:true,coverUrl:foundCover,coverSource:'igdb'});await flush();
  assert.equal(button.disabled,false);assert.match(status.textContent,/Znaleziono okładkę/);
  assert.equal(test.nodes.coverUrl.value,foundCover);load(await previewImage(test,foundCover,1));
  assert.equal(test.nodes.coverPreview.hidden,false);
  assert.equal(test.requests.length,2,'A matching result requests a preview without saving it');
  const save=test.nodes.gameForm.onsubmit({preventDefault(){}});
  const body=JSON.parse(test.requests[2].options.body);assert.equal(body.action,'save');assert.equal(body.game.coverUrl,foundCover);
  test.respond(2,200,{ok:true,games:[body.game]});await save;
  assertPrivatePreviewCleared(test);assert.equal(status.textContent,'');assert.equal(isVisible(button),false);
  console.log('PASS: manually adding a game supports authenticated, editable AI cover lookup with a preview and an explicit save');
 }
 {
  const test=harness();test.seed([game]);
  test.context.duplicateFixture=(await import('../public/duplicate-candidates.mjs')).exactDuplicateKey;
  vm.runInContext('manualDuplicateMatcher=duplicateFixture',test.context);
  test.context.openModal();titleInput(test,'  SYNTHETIC   GAME  ');
  pick(test,'Xbox 360');assert.equal(test.nodes.manualDuplicateWarning.hidden,true);
  pick(test,'PlayStation 5');assert.equal(test.nodes.manualDuplicateWarning.hidden,false);
  assert.match(test.nodes.manualDuplicateText.textContent,/Synthetic game/);
  await test.nodes.gameForm.onsubmit({preventDefault(){}});
  assert.equal(test.requests.length,0,'The ordinary submit must wait for an explicit add anyway');
  assert.equal(test.document.activeElement,test.nodes.manualDuplicateProceed);
  let pending;
  test.nodes.gameForm.requestSubmit=()=>{pending=test.nodes.gameForm.onsubmit({preventDefault(){}});};
  test.fire(test.nodes.manualDuplicateProceed,'click');
  const create=JSON.parse(test.requests[0].options.body);
  assert.equal(create.mode,'create');assert.equal(create.game.title,'SYNTHETIC   GAME');
  test.respond(0,200,{ok:true,game:create.game});await pending;
  assert.equal(test.nodes.manualDuplicateWarning.hidden,true);
  test.seed([game]);test.context.openModal();titleInput(test,game.title);
  pick(test,'Xbox 360');pick(test,'PlayStation 5');
  test.context.confirm=()=>true;
  test.fire(test.nodes.manualDuplicateOpen,'click');
  assert.equal(test.nodes.gameId.value,game.id);assert.equal(test.nodes.manualDuplicateWarning.hidden,true);
  pending=test.nodes.gameForm.onsubmit({preventDefault(){}});
  assert.equal(JSON.parse(test.requests[1].options.body).mode,'edit');
  test.respond(1,200,{ok:true,game});await pending;
  console.log('PASS: exact title and platform warning offers the existing entry and requires explicit confirmation for another copy');
 }
 {
  const test=harness();
  const first={...game,id:'bulk-first',revision:'a'.repeat(64),title:'Bulk first',platform:'PC'};
  const second={...first,id:'bulk-second',revision:'b'.repeat(64),title:'Bulk second'};
  const other={...first,id:'bulk-other',revision:'c'.repeat(64),title:'Different game'};
  test.seed([first,second,other]);test.context.render();
  const {bulkToggle,bulkStatus,bulkEdition,bulkEditForm,bulkEditor,bulkFeedback,bulkConfirm,bulkSelectFiltered}=test.nodes;
  assert.equal(bulkSelectFiltered.textContent,'Zaznacz wyszukiwane');
  assert.equal(bulkSelectFiltered.getAttribute('data-en'),'Select matching games');
  assert.deepEqual(Array.from(bulkEditForm.querySelectorAll('select, input'),field=>field.id),['bulkStatus','bulkEdition']);
  assert.deepEqual(Array.from(bulkEditForm.querySelectorAll('button')), [bulkConfirm]);
  assert.equal(bulkConfirm.getAttribute('type'),'submit');
  assert.equal(bulkConfirm.textContent,'Potwierdź i zapisz');
  assert.equal(bulkConfirm.disabled,true);
  test.fire(bulkToggle,'click');assert.equal(bulkEditor.hidden,false);
  test.nodes.search.value='Bulk ';test.fire(test.nodes.search,'input');
  test.fire(bulkSelectFiltered,'click');
  test.nodes.search.value='';test.fire(test.nodes.search,'input');
  const choices=test.queryAll('#grid input[data-bulk-game]');
  assert.deepEqual(choices.filter(input=>input.checked).map(input=>input.dataset.bulkGame),[first.id,second.id]);
  choices[1].checked=false;test.fire(choices[1],'change');
  assert.equal(bulkConfirm.disabled,true);
  bulkStatus.value=first.status;test.fire(bulkStatus,'change');
  test.fire(bulkEditForm,'submit');
  assert.equal(test.requests.length,1,'An apparently unchanged selection still requires a server revision check');
  assert.deepEqual(JSON.parse(test.requests[0].options.body).games,[[first.id,first.revision]]);
  test.respond(0,200,{ok:true,updatedGames:[first]});await flush();
  assert.match(bulkFeedback.textContent,/mają już te wartości/);
  bulkStatus.value='Ograna';bulkEdition.value='Cyfrowe';test.fire(bulkEdition,'change');
  assert.equal(bulkConfirm.disabled,false);
  test.fire(bulkEditForm,'submit');
  test.fire(bulkEditForm,'submit');await flush();
  assert.equal(test.requests.length,2);
  assert.equal(bulkConfirm.disabled,true);
  assert.deepEqual(JSON.parse(test.requests[1].options.body),{action:'collection-bulk-edit',games:[[first.id,first.revision]],
   confirmed:true,delta:true,status:'Ograna',edition:'Cyfrowe'});
  const updated={id:first.id,revision:'d'.repeat(64),status:'Ograna',edition:'Cyfrowe',platform:first.platform};
  test.respond(1,200,{ok:true,updatedGames:[updated]});await flush();
  assert.equal(bulkEditor.hidden,true);
  const stored=vm.runInContext('games',test.context);
  assert.equal(stored[0].title,first.title);assert.equal(stored[0].status,'Ograna');assert.equal(stored[1].status,second.status);
  assert.equal(stored[0].edition,'Cyfrowe');assert.equal(stored[1].edition,second.edition);
  assert.equal(stored[0].platform,first.platform);assert.equal(stored[1].platform,second.platform);
  assert.equal(test.queryAll('#grid input[data-bulk-game]').some(input=>!input.parentElement.hidden),false);
  console.log('PASS: selecting matching games respects search and bulk edits preserve unselected games and fields');
 }
 {
  const test=harness();
  const collection=Array.from({length:101},(_,index)=>({...game,id:`bulk-game-${index}`,revision:'a'.repeat(64)}));
  const {search,bulkToggle,bulkSelectFiltered,bulkSelectAll,bulkClear,bulkSelectionCount,bulkStatus,bulkEditForm}=test.nodes;
  test.seed(collection);test.context.render();
  assert.equal(bulkSelectAll.getAttribute('type'),'button');
  assert.equal(bulkSelectAll.textContent,'Zaznacz wszystkie gry');
  assert.equal(bulkSelectAll.getAttribute('data-en'),'Select all games');
  test.fire(bulkToggle,'click');
  search.value='No matching titles';test.fire(search,'input');
  assert.equal(bulkSelectFiltered.disabled,true);
  assert.equal(bulkSelectAll.disabled,false);
  test.fire(bulkSelectAll,'click');
  assert.match(bulkSelectionCount.textContent,/Zaznaczono 101/);
  test.fire(bulkClear,'click');
  assert.match(bulkSelectionCount.textContent,/Zaznaczono 0/);

  search.value='';test.fire(search,'input');
  test.fire(bulkSelectFiltered,'click');
  const choices=test.queryAll('#grid input[data-bulk-game]');
  assert.equal(choices.filter(input=>input.checked).length,101);
  const last=choices.at(-1);
  last.checked=false;test.fire(last,'change');
  last.checked=true;test.fire(last,'change');
  assert.equal(last.checked,true);
  assert.equal(test.requests.length,0);

  bulkStatus.value='Ograna';test.fire(bulkStatus,'change');
  test.fire(bulkEditForm,'submit');await flush();
  assert.equal(test.requests.length,1);
  assert.equal(test.requests[0].options.headers['X-Savepoint-Upload-Format'],'bulk-edit');
  assert.deepEqual(JSON.parse(test.requests[0].options.body),{action:'collection-bulk-edit',
   games:collection.map(({id,revision})=>[id,revision]),confirmed:true,delta:true,status:'Ograna'});
  const updatedGames=collection.map(({id,platform,edition})=>({id,platform,edition,revision:'b'.repeat(64),status:'Ograna'}));
  test.respond(0,200,{ok:true,updatedGames});
  await flush();
  assert.equal(test.nodes.bulkEditor.hidden,true);
  assert.equal(vm.runInContext("games.filter(game=>game.status==='Ograna').length",test.context),101);
  console.log('PASS: all games can be selected despite empty search results and over 100 games can be saved in one operation');
 }
 {
  const test = harness();
  const first = {...game,id:'bulk-delete-first',title:'Alpha visible',revision:'a'.repeat(64)};
  const second = {...game,id:'bulk-delete-second',title:'Alpha filtered out',revision:'b'.repeat(64)};
  const kept = {...game,id:'bulk-delete-kept',title:'Beta visible',revision:'c'.repeat(64)};
  const keptHidden = {...game,id:'bulk-delete-kept-hidden',title:'Beta filtered out',revision:'d'.repeat(64)};
  const {search,bulkToggle,bulkSelectFiltered,bulkDelete,bulkSelectionCount,deleteModalBackdrop,
   deleteCancelButton,deleteConfirmButton,bulkDeleteDialogDescription,bulkDeleteDialogCount} = test.nodes;
  const savedIds = () => Array.from(vm.runInContext('games',test.context),item=>item.id);
  const initialIds = [first.id,second.id,kept.id,keptHidden.id];
  test.seed([first,second,kept,keptHidden]);test.context.render();
  test.fire(bulkToggle,'click');
  assert.equal(bulkDelete.getAttribute('type'),'button');
  assert.equal(bulkDelete.disabled,true);
  search.value='Alpha';test.fire(search,'input');test.fire(bulkSelectFiltered,'click');
  search.value='visible';test.fire(search,'input');
  assert.equal(bulkDelete.disabled,false);
  assert.deepEqual(test.queryAll('#grid input[data-bulk-game]').map(input=>[input.dataset.bulkGame,input.checked]),
   [[first.id,true],[kept.id,false]]);

  bulkDelete.focus();test.fire(bulkDelete,'click');
  assert(deleteModalBackdrop.classList.contains('open'));
  assert.equal(isVisible(bulkDeleteDialogDescription),true);
  assert.match(deleteModalBackdrop.querySelector('[role="alertdialog"]').getAttribute('aria-describedby'),/\bbulkDeleteDialogDescription\b/);
  assert.match(bulkDeleteDialogCount.textContent,/\b2\b/,'Confirmation counts selected games outside the current filter');
  assert.equal(test.document.activeElement,deleteCancelButton);
  assert.match(test.nodes.bulkDeleteScope.textContent,/filtrów: 1/);
  assert(test.nodes.bulkDeleteScope.textContent.includes(second.title));
  assert.equal(test.requests.length,0,'Opening the confirmation must not delete games');
  test.fire(deleteCancelButton,'click');await flush();
  assert.equal(deleteModalBackdrop.classList.contains('open'),false);
  assert.equal(test.document.activeElement,bulkDelete);
  assert.match(bulkSelectionCount.textContent,/Zaznaczono 2/);
  assert.deepEqual(savedIds(),initialIds);

  test.fire(bulkDelete,'click');
  test.events.keydown({key:'Escape',preventDefault(){}});await flush();
  assert.equal(deleteModalBackdrop.classList.contains('open'),false);
  assert.equal(test.requests.length,0,'Cancel and Escape must send no deletion request');
  assert.deepEqual(savedIds(),initialIds);

  test.fire(bulkDelete,'click');
  test.fire(deleteConfirmButton,'click');test.fire(deleteConfirmButton,'click');await flush();
  assert.equal(test.requests.length,1);
  const request = test.requests[0];
  assert.equal(request.options.method,'POST');
  assert.equal(request.options.headers['X-Savepoint-Upload-Format'],'bulk-delete');
  assert.deepEqual(JSON.parse(request.options.body),{action:'collection-bulk-delete',
   games:[[first.id,first.revision],[second.id,second.revision]],confirmed:true,delta:true});
  assert.deepEqual(savedIds(),initialIds,'Local games change only after a successful response');
  test.respond(0,200,{ok:true,deletedIds:[first.id,second.id]});await flush();
  assert.equal(deleteModalBackdrop.classList.contains('open'),false);
  assert.equal(bulkDelete.disabled,true);
  assert.deepEqual(savedIds(),[kept.id,keptHidden.id]);
  assert.match(test.nodes.grid.textContent,/Beta visible/);
  assert.doesNotMatch(test.nodes.grid.textContent,/Alpha visible/);
  console.log('PASS: bulk deletion counts hidden selections, requires explicit confirmation, and removes only selected games');
 }
 {
  const clock={wall:1_800_000_000_000,mono:0};
  const test=harness({clock});const deleted={...game,revision:'e'.repeat(64)};
  test.seed([deleted]);test.context.render();
  const pending=test.context.window.deleteGame(deleted.id);
  test.fire(test.nodes.deleteConfirmButton,'click');await flush();
  const grant={token:'f'.repeat(48),expiresAt:test.metadata().serverNow+30};
  test.respond(0,200,{ok:true,deletedId:deleted.id,undo:grant});await pending;
  assert.equal(test.nodes.collectionUndo.hidden,false);
  const button=test.nodes.collectionUndoButton;
  test.fire(button,'click');test.fire(button,'click');await flush();
  assert.equal(test.requests.length,2);
  assert.deepEqual(JSON.parse(test.requests[1].options.body),{action:'collection-undo',token:grant.token,delta:true});
  test.respond(1,200,{ok:true,restoredGames:[deleted]});await flush();
  assert.equal(test.nodes.collectionUndo.hidden,true);
  assert.match(test.nodes.grid.textContent,/Synthetic game/);
  const second=test.context.window.deleteGame(deleted.id);
  test.fire(test.nodes.deleteConfirmButton,'click');await flush();
  test.respond(2,200,{ok:true,deletedId:deleted.id,undo:grant});await second;
  test.runTimers(30000);
  test.fire(button,'click');assert.equal(test.requests.length,3);assert.equal(test.nodes.collectionUndo.hidden,true);
  console.log('PASS: confirmed deletion offers a single short-lived, authenticated undo and restores the returned record');
 }
 {
  const originalCover = 'https://images.example.invalid/existing-cover.jpg';
  const edited = {...game, coverUrl: originalCover, platform: `${game.platform}, Inna, Legacy console`};
  const test = harness();
  test.seed([edited]);
  const {aiCoverSearch: button, aiCoverSearchStatus: status} = test.nodes;
  test.context.openModal(edited);
  assert.equal(isVisible(button), true, 'Editing exposes the same AI cover lookup as adding');
  assert.equal(test.nodes.title.value, edited.title);
  assert.equal(test.nodes.coverUrl.value, originalCover);
  assert.equal(test.nodes.coverPreview.src, 'api/games.php?cover='+edited.id);
  load(test.nodes.coverPreview);

  test.fire(button, 'click');
  assert.equal(test.requests.length, 1);
  assert.deepEqual(JSON.parse(test.requests[0].options.body), {
   action: 'ai-cover-search', title: edited.title, platforms: ['Xbox 360', 'PlayStation 5']
  }, 'Lookup sends the supported platforms from the edited game');
  test.respond(0, 200, {ok: true, coverUrl: foundCover, coverSource: 'igdb'});
  await flush();
  assert.match(status.textContent, /Znaleziono okładkę/);
  assert.equal(test.nodes.coverUrl.value, foundCover);
  load(await previewImage(test,foundCover,1));
  assert.equal(test.requests.length, 2, 'Finding an edit cover must not automatically save it');

  const pending = test.nodes.gameForm.onsubmit({preventDefault(){}});
  assert.equal(test.requests.length, 3);
  const saved = {...edited, coverUrl: foundCover};
  assert.deepEqual(JSON.parse(test.requests[2].options.body), {action: 'save', mode: 'edit', game: saved, delta: true},
   'Explicit save updates the cover while preserving ID, creation time, and all selected platforms');
  test.respond(2, 200, {ok: true, game: saved});
  await pending;
  assertPrivatePreviewCleared(test);
  assert.equal(isVisible(button), false);
  console.log('PASS: edit looks up and previews a replacement cover, and saves it only on explicit submission');
 }
 {
  const edited = {...game, coverUrl: 'https://images.example.invalid/first-edit-cover.jpg'};
  const next = {...edited, id: 'different-synthetic-id'};
  const test = harness();
  test.seed([edited, next]);
  test.context.AbortController = AbortController;
  const {aiCoverSearch: button, aiCoverSearchStatus: status} = test.nodes;
  test.context.openModal(edited);
  test.fire(button, 'click');
  test.context.openModal(next);
  assert.equal(test.requests[0].options.signal.aborted, true, 'Switching games must cancel the previous draft lookup');
  test.fire(button, 'click');
  test.respond(0, 200, {ok: true, coverUrl: foundCover});
  await flush();
  assert.equal(test.nodes.gameId.value, next.id);
  assert.equal(test.nodes.coverUrl.value, next.coverUrl, 'An identical title, platforms, and old cover do not make the old reply current');
  assert.equal(button.disabled, true, 'The late reply must leave the new lookup in progress');
  assert.match(status.textContent, /Szukam/);
  test.respond(1, 200, {ok: true, coverUrl: foundCover});
  await flush();
  assert.equal(test.nodes.coverUrl.value, foundCover);
  test.context.closeModal();
  assertPrivatePreviewCleared(test);
  assert.equal(test.requests.length, 3, 'Cancelling a draft with a suggested cover must not save it');
  assert.equal(test.requests[2].options.signal.aborted,true,'Closing cancels the unsaved cover request');
  console.log('PASS: lookup replies stay with the correct edit draft even when two games share the same form values');
 }
 {
  const test=manualCoverDraft();const {aiCoverSearch: button,aiCoverSearchStatus: status}=test.nodes;
  const typedCover='https://images.example.invalid/user-supplied-cover.jpg';urlInput(test,typedCover);
  load(await previewImage(test,typedCover,0));
  for(const [code,result,message] of [
   [200,{ok:true,coverUrl:''},/Nie znaleziono/],
   [200,{ok:true,coverUrl:'',coverSearch:'unavailable'},/chwilowo niedostępne/],
   [200,{ok:true,coverUrl:'javascript:alert(1)'},/Nie udało się/],
   [200,{ok:true,coverUrl:'https://user@images.example.invalid/cover.jpg'},/Nie udało się/],
   [429,{ok:false,error:'Synthetic cover quota exhausted.',errorDefault:'Osiągnięto limit okładek.'},/limit okładek/],
   [503,{ok:false},/Nie udało się/],
  ]){
   const index=test.requests.length;test.fire(button,'click');test.respond(index,code,result);await flush();
   assert.match(status.textContent,message);assert.equal(button.disabled,false);
   assert.equal(test.nodes.coverUrl.value,typedCover,'A failed lookup must preserve an existing cover URL');
  }
  assert.equal(test.requests.filter(request=>JSON.parse(request.options.body).action==='preview-cover').length,1,
   'Neither a miss nor an unsafe response starts a new image preview');
  console.log('PASS: empty, unavailable, invalid and failed searches preserve the user’s cover URL and report status');
 }
 {
  for(const [label,change] of [
   ['title',test=>titleInput(test,'A newer synthetic title')],
   ['platforms',test=>pick(test,'PlayStation 5')],
   ['manual cover',test=>urlInput(test,'https://images.example.invalid/new-manual-cover.jpg')],
   ['reopened form',test=>{test.context.closeModal();test.context.openModal();titleInput(test,game.title);pick(test,'PC');}],
  ]){
   const test=manualCoverDraft();const {aiCoverSearch: button,aiCoverSearchStatus: status}=test.nodes;
   test.fire(button,'click');change(test);
   assert.equal(test.requests[0].options.signal.aborted,true,label+' must cancel the prior search');
   const expected=test.nodes.coverUrl.value;
   test.fire(button,'click');
   test.respond(0,200,{ok:true,coverUrl:foundCover});await flush();
   assert.equal(test.nodes.coverUrl.value,expected,label+' must reject late results from a previous draft');
   assert.equal(button.disabled,true,'A late reply must not re-enable the button during another lookup');
   assert.match(status.textContent,/Szukam/);
   test.respond(1,200,{ok:true,coverUrl:''});await flush();
   assert.equal(test.nodes.coverUrl.value,expected);assert.equal(button.disabled,false);
  }
  const test=manualCoverDraft();const {aiCoverSearch: button,aiCoverSearchStatus: status}=test.nodes;
  test.fire(button,'click');const logout=test.context.performLogout();await flush();
  assert.equal(test.requests[0].options.signal.aborted,true);assert.equal(test.requests.length,2,'Cookie-free lookup must not delay logout');
  assert.equal(JSON.parse(test.requests[1].options.body).action,'logout');
  test.respond(0,200,{ok:true,coverUrl:foundCover});await flush();
  assertPrivatePreviewCleared(test);assert.equal(status.textContent,'');
  test.respond(1,200,{ok:true});await flush();test.respond(2,401,{ok:false,authRequired:true});await logout;
  assertPrivatePreviewCleared(test);assert.equal(status.textContent,'');
  console.log('PASS: aborted searches cannot cross draft changes, close/reopen, or logout even when a stale reply arrives');
 }
 {
  const test=harness();test.seed([]);test.context.openModal();
  assert.equal(productionPlatforms.length,35);assert.equal(new Set(productionPlatforms).size,35);
  assert.deepEqual(checkboxes(test).map(input=>input.value),productionPlatforms,'All existing native console values must remain available');
  assert.equal(tabs(test).length,5);assert.equal(tabName(selectedTab(test)),'Microsoft');assert.equal(visibleGroups(test).length,1);
  for(const tab of tabs(test)){const panel=test.document.getElementById(tab.getAttribute('aria-controls'));assert(panel,'Tab must reference an existing producer panel');assert.equal(panel.getAttribute('aria-labelledby'),tab.id);assert.equal(panel.getAttribute('role'),'tabpanel');}
  assert.equal(tabs(test).filter(tab=>tab.tabIndex===0).length,1,'Only the selected producer belongs to the tab sequence');
  clickTab(test,'Sony');test.fire(checkboxes(test)[0],'invalid');
  assert.equal(isVisible(checkboxes(test)[0]),true,'Non-bubbling native invalid must reveal its producer through a capturing listener');
  assert.equal(tabName(selectedTab(test)),'Microsoft');clickTab(test,'Sony');
  await test.nodes.gameForm.onsubmit({preventDefault(){}});
  assert.equal(test.requests.length,0,'Missing a console must not send an API write');
  const invalid=test.reportedValidity.at(-1);assert(invalid,'Missing console must report validity');
  assert.equal(isVisible(invalid),true,'Native validation must reveal its panel before focusing a checkbox');
  assert.equal(visibleGroups(test).length,1);
  console.log('PASS: add form retains all 35 consoles, accessible producer tabs and visible native validation');
 }
 {
  const test=harness();test.seed([]);test.context.openModal();
  pick(test,'Xbox One');clickTab(test,'Sony');pick(test,'PlayStation 5');clickTab(test,'Nintendo');pick(test,'Nintendo Switch');
  clickTab(test,'Microsoft');clickTab(test,'Sony');
  assert.deepEqual(Array.from(test.context.getSelectedPlatforms()),['Xbox One','PlayStation 5','Nintendo Switch']);
  assert.match(test.nodes.platformSelectionCount.textContent,/\b3\b/);
  for(const value of ['Xbox One','PlayStation 5','Nintendo Switch'])assert(test.nodes.selectedPlatforms.textContent.includes(value),'Selection summary must retain '+value);
  assert.equal(test.requests.length,0,'Switching tabs and checking consoles must remain local');
  console.log('PASS: selections and selected-console summary persist across producer tabs');
 }
 {
  const test=harness();test.seed([]);test.context.openModal();
  const first=tabs(test)[0],last=tabs(test).at(-1);
  test.fire(first,'keydown',{key:'ArrowRight'});
  assert.equal(selectedTab(test),tabs(test)[1]);assert.equal(test.document.activeElement,tabs(test)[1]);
  test.fire(selectedTab(test),'keydown',{key:'End'});assert.equal(selectedTab(test),last);assert.equal(test.document.activeElement,last);
  test.fire(last,'keydown',{key:'ArrowRight'});assert.equal(selectedTab(test),first);
  test.fire(first,'keydown',{key:'ArrowLeft'});assert.equal(selectedTab(test),last);
  test.fire(last,'keydown',{key:'Home'});assert.equal(selectedTab(test),first);
  assert.equal(tabs(test).filter(tab=>tab.tabIndex===0).length,1);assert.equal(visibleGroups(test).length,1);
  console.log('PASS: producer tabs support arrow keys, wrapping, Home/End and roving focus');
 }
 {
  const test=harness(),unknown='Synthetic <img src=x onerror=alert(1)> console';test.seed([game]);
  test.context.openModal({...game,platform:'PlayStation 5, '+unknown});
  assert.equal(tabName(selectedTab(test)),'Sony','Editing reveals the first producer with a selection');
  assert.equal(tabs(test).length,6);assert.equal(checkboxes(test).length,36);
  const extra=groups(test).find(group=>group.hasAttribute('data-extra-platforms'));assert(extra);
  assert(extra.textContent.includes(unknown));assert.equal(extra.querySelector('img'),null,'Unknown console labels must stay text');
  assert.equal(test.nodes.selectedPlatforms.querySelector('img'),null,'Selected chips must not parse console names as HTML');
  clickTab(test,'Inne zapisane konsole');assert.equal(extra.hidden,false);
  assert.equal(checkboxes(test).find(input=>input.value===unknown).checked,true);
  test.context.closeModal();assertPrivatePreviewCleared(test);
  test.context.openModal();assert.equal(checkboxes(test).length,35);assert.equal(tabs(test).length,5);assert.equal(test.nodes.selectedPlatforms.querySelectorAll('.selected-platform-chip').length,0);
  console.log('PASS: edit preserves imported consoles safely; closing and reopening removes private/extra values');
 }
 {
  const test=harness();test.seed([game]);test.context.openModal(game);
  test.nodes.title.value='Synthetic updated game';test.nodes.coverUrl.value='https://images.example.invalid/synthetic.jpg';
  const pending=test.nodes.gameForm.onsubmit({preventDefault(){}});
  assert.equal(test.requests.length,1);const body=JSON.parse(test.requests[0].options.body);
  assert.equal(body.action,'save');assert.equal(body.game.id,game.id);assert.equal(body.game.platform,game.platform);
  assert.equal(body.game.edition,game.edition);assert.equal(body.game.status,game.status);assert.equal(body.game.title,'Synthetic updated game');
  test.respond(0,200,{ok:true,games:[body.game]});await pending;
  assert.equal(test.nodes.modalBackdrop.classList.contains('open'),false);assertPrivatePreviewCleared(test);
  console.log('PASS: edit submits exactly one normal save preserving multiple consoles, both editions and status');
 }
 {
  const test=harness();test.seed([]);
  test.nodes.addBtn.focus();
  test.context.openModal();test.runTimers(40);
  assert.equal(test.document.activeElement,test.nodes.title);
  assert.equal(test.nodes.appShell.inert,true);
  const submit=test.nodes.gameForm.querySelector('button[type="submit"]');
  submit.focus();
  let tabTrapped=false;
  test.events.keydown({key:'Tab',preventDefault(){tabTrapped=true;}});
  assert.equal(tabTrapped,true);
  assert.equal(test.document.activeElement,test.nodes.closeModal);
  test.nodes.title.value='Retryable draft';
  checkboxes(test).find(input=>input.value==='PC').checked=true;
  let dismissed=0;
  test.context.confirm=()=>{dismissed++;return false;};
  test.events.keydown({key:'Escape',preventDefault(){}});
  assert.equal(dismissed,1);assert.equal(test.nodes.title.value,'Retryable draft');

  const before=test.nodes.gameForm.onsubmit({preventDefault(){}});
  await test.nodes.gameForm.onsubmit({preventDefault(){}});
  assert.equal(test.requests.length,1,'A double submission sends one request');
  const original=JSON.parse(test.requests[0].options.body);
  test.respond(0,503,{ok:false,error:'Synthetic temporary failure'});await flush();
  assert.equal(test.requests[1].options.method,'GET','Check whether the first save reached the database');
  test.respond(1,200,{ok:true,games:[]});await before;
  const retry=test.nodes.gameForm.onsubmit({preventDefault(){}});
  assert.deepEqual(JSON.parse(test.requests[2].options.body),original,'Retry retains ID, timestamp and data');
  test.respond(2,200,{ok:true,game:{...original.game,revision:'a'.repeat(64)}});await retry;
  assert.equal(test.nodes.appShell.inert,false);assert.equal(test.document.activeElement,test.nodes.addBtn);
  console.log('PASS: keyboard confinement and dirty dismissal, one in-flight save, stable retry ID and focus restoration');
 }
 {
  const test=manualCoverDraft();
  const pending=test.nodes.gameForm.onsubmit({preventDefault(){}});
  const {game:saved}=JSON.parse(test.requests[0].options.body);
  test.requests[0].reject(vm.runInContext('new TypeError("Synthetic lost write response")',test.context));
  await flush();
  assert.equal(test.requests[1].options.method,'GET');
  test.respond(1,200,{ok:true,games:[{...saved,revision:'a'.repeat(64)}]});await pending;
  assert.equal(test.nodes.modalBackdrop.classList.contains('open'),false,'A confirmed saved draft should close normally');
  assert.equal(test.requests.length,2,'Reconciliation must not replay the write');
  console.log('PASS: a lost save response is reconciled without creating another game');
 }
 {
  const test=harness();test.seed([{...game,revision:'b'.repeat(64)}]);test.context.render();
  const pending=test.context.window.deleteGame(game.id);
  test.nodes.deleteConfirmButton.onclick();await flush();
  const deletion=JSON.parse(test.requests[0].options.body);
  test.requests[0].reject(vm.runInContext('new TypeError("Synthetic lost delete response")',test.context));
  await flush();
  assert.equal(test.requests[1].options.method,'GET');
  test.respond(1,200,{ok:true,games:[]});await flush();
  assert.equal(test.nodes.grid.querySelectorAll('.game-card').length,0);
  assert.equal(test.requests.length,3,'One bounded replay can recover the original undo receipt');
  assert.deepEqual(JSON.parse(test.requests[2].options.body),deletion,'Recovery must use the exact same ID and revision');
  test.respond(2,200,{ok:true,deletedId:game.id,undo:{token:'f'.repeat(48),expiresAt:test.metadata().serverNow+30}});
  await pending;
  assert.equal(test.nodes.collectionUndo.hidden,false);
  console.log('PASS: a lost delete response refreshes the collection and recovers the original undo receipt');
 }
 {
  const previous={...game,revision:'a'.repeat(64),edition:'Imported custom edition',status:'Imported custom status'};
  const reviewed={...previous,revision:'b'.repeat(64)};
  const test=harness();test.seed([previous]);test.context.openModal(previous);
  test.seed([reviewed]);
  test.nodes.title.value='My draft still matters';
  const pending=test.nodes.gameForm.onsubmit({preventDefault(){}});
  const request=JSON.parse(test.requests[0].options.body);
  assert.equal(request.revision,previous.revision,'Revision belongs to the record originally opened');
  assert.equal(request.game.edition,previous.edition);assert.equal(request.game.status,previous.status);
  test.respond(0,409,{ok:false,code:'collection_conflict',error:'Synthetic edit conflict'});await flush();
  assert.equal(test.requests[1].options.method,'GET');
  test.respond(1,200,{ok:true,games:[reviewed]});await pending;
  assert.equal(test.nodes.title.value,'My draft still matters');assert.equal(test.nodes.modalBackdrop.classList.contains('open'),true);
  assert.equal(test.nodes.editConflict.hidden,false);
  test.fire(test.nodes.keepDraftChanges,'click');
  assert.equal(test.nodes.title.value,'My draft still matters');
  assert.equal(test.requests.length,2,'Rebasing a draft cannot write anything by itself');
  const retry=test.nodes.gameForm.onsubmit({preventDefault(){}});
  assert.equal(JSON.parse(test.requests[2].options.body).revision,reviewed.revision);
  test.respond(2,200,{ok:true,game:{...reviewed,title:'My draft still matters'}});await retry;
  assert.equal(test.nodes.editConflict.hidden,true);
  console.log('PASS: an older edit sends its original revision, preserves imported options and retains the draft during conflict recovery');
 }
 {
  const test=harness();test.seed([]);test.context.openModal();
  for(const unsafe of ['javascript:alert(1)','data:image/svg+xml,synthetic','blob:synthetic']){
   urlInput(test,unsafe);assert.equal(test.requests.length,0,'Unsafe image schemes must not start a request');
   assert.equal(test.nodes.coverPreview.hidden,true);assert.equal(test.nodes.coverPreview.getAttribute('src'),null);
  }
  test.nodes.title.value='<img src=x onerror=alert(1)> Synthetic private title';test.fire(test.nodes.title,'input');
  assert.equal(test.nodes.coverPreviewTitle.textContent,test.nodes.title.value);assert.equal(test.nodes.coverPreviewTitle.querySelector('img'),null);
  const url='https://images.example.invalid/synthetic-first.jpg';
  urlInput(test,url);const image=await previewImage(test,url);
  assert.equal(test.nodes.coverPreview.hidden,true,'Loading an image must not show a stale previous cover');
  load(image);assert.equal(test.nodes.coverPreview.hidden,false);assert.equal(test.nodes.coverPreviewPlaceholder.hidden,true);
  assert.match(test.nodes.coverPreview.src,/^blob:/);
  const fail=test.nodes.coverPreview.onerror;assert.equal(typeof fail,'function');fail({target:test.nodes.coverPreview});
  assert.equal(test.nodes.coverPreview.hidden,true);assert.equal(test.nodes.coverPreviewPlaceholder.hidden,false);
  assert.match(test.nodes.coverPreviewStatus.textContent,/Nie udało się/);
  urlInput(test,'');assert.equal(test.nodes.coverPreview.getAttribute('src'),null);assert.equal(test.nodes.coverPreview.hidden,true);
  assert.equal(test.requests.length,1,'Cover previews use only the authorized same-origin image API');
  console.log('PASS: cover preview rejects unsafe schemes, handles loading/error/empty states and escapes titles');
 }
 {
  const test=harness();test.seed([]);test.context.openModal();
  test.nodes.coverUrl.value='https://images.example.invalid/synthetic-debounced-old.jpg';test.fire(test.nodes.coverUrl,'input');
  test.nodes.coverUrl.value='https://images.example.invalid/synthetic-debounced-new.jpg';test.fire(test.nodes.coverUrl,'input');
  assert.equal(test.requests.length,0,'Typing must wait for the debounce before starting image work');
  test.runTimers(200);
  const image=await previewImage(test,'https://images.example.invalid/synthetic-debounced-new.jpg');
  assert.equal(test.requests.length,1,'Rapid edits must coalesce to one image request');
  assert.equal(image.referrerPolicy,'no-referrer','Image preview must not transmit the application URL as a referrer');
  const failed=image.onerror;failed.call(image,{target:image});
  assert.equal(test.nodes.coverPreview.getAttribute('src'),null);assert.equal(test.nodes.coverPreviewPlaceholder.hidden,false);
  assert.match(test.nodes.coverPreviewStatus.textContent,/Nie udało się/);
  test.nodes.coverUrl.value='https://images.example.invalid/synthetic-cancelled.jpg';test.fire(test.nodes.coverUrl,'input');
  test.context.closeModal();test.runTimers(200);await flush();
  assert.equal(test.requests.length,1,'Closing cancels pending debounce work');
  assertPrivatePreviewCleared(test);
  console.log('PASS: debounce coalesces edits, loader failures fall back, and closing cancels pending image work');
 }
 {
  const test=harness();test.seed([]);test.context.openModal();
  const oldUrl='https://images.example.invalid/synthetic-old.jpg';
  const newUrl='https://images.example.invalid/synthetic-new.jpg';
  urlInput(test,oldUrl);const oldImage=await previewImage(test,oldUrl),oldLoad=oldImage.onload,oldError=oldImage.onerror;
  urlInput(test,newUrl);const current=await previewImage(test,newUrl),currentLoad=current.onload;load(current);
  const currentSource=current.src;
  oldImage.naturalWidth=100;oldLoad.call(oldImage,{target:oldImage});oldError.call(oldImage,{target:oldImage});
  assert.equal(test.nodes.coverPreview.src,currentSource);assert.equal(test.nodes.coverPreview.hidden,false);
  test.context.closeModal();assertPrivatePreviewCleared(test);
  currentLoad.call(current,{target:current});assertPrivatePreviewCleared(test);
  const laterUrl='https://images.example.invalid/synthetic-later.jpg';
  test.context.openModal({...game,title:'Synthetic later game',coverUrl:laterUrl});
  const later=await previewImage(test,laterUrl),laterSource=later.src;
  load(later);oldLoad.call(oldImage,{target:oldImage});
  assert.equal(test.nodes.coverPreview.src,laterSource);
  console.log('PASS: stale image load/error events cannot replace a newer cover or revive a closed form');
 }
 {
  const privateGame={...game,title:'Synthetic private title',coverUrl:'https://images.example.invalid/synthetic-private.jpg'};
  const test=harness();test.seed([privateGame]);test.context.openModal(privateGame);
  const image=test.nodes.coverPreview,staleLoad=image.onload,staleError=image.onerror;
  const logout=test.context.performLogout();assertPrivatePreviewCleared(test);
  staleLoad.call(image,{target:image});staleError.call(image,{target:image});assertPrivatePreviewCleared(test);
  await flush();assert.equal(test.requests.length,1);assert.equal(JSON.parse(test.requests[0].options.body).action,'logout');
  test.respond(0,200,{ok:true});await flush();test.respond(1,401,{ok:false,authRequired:true});await logout;
  assertPrivatePreviewCleared(test);assert.equal(test.requests.length,2,'Logout must not cause a save or image API request');
  console.log('PASS: logout cancels cover work and clears private preview/selection data despite late events');
 }
 {
  const archivedMarkup=process.argv[2]?fs.readFileSync(process.argv[2],'utf8'):null;
  const test=harness(archivedMarkup?{markup:archivedMarkup}:{prepareDocument:classicFormDocument});
  test.seed([game]);
  assert.equal(test.document.getElementById('coverPreview'),null);assert.equal(test.document.getElementById('platformTabs'),null);
  assert.equal(test.document.getElementById('aiCoverSearch'),null);
  assert.equal(checkboxes(test).length,35);
  test.context.openModal();assert.equal(test.nodes.modalBackdrop.classList.contains('open'),true);assert.equal(test.nodes.title.value,'');
  assert.equal(visibleGroups(test).length,5,'Old HTML must retain all five visible producer groups');
  test.context.closeModal();assert.equal(test.nodes.modalBackdrop.classList.contains('open'),false);
  const legacyGame={...game,coverUrl:'https://images.example.invalid/synthetic-classic.jpg'};
  test.context.openModal(legacyGame);assert.equal(test.nodes.title.value,legacyGame.title);
  assert.deepEqual(Array.from(test.context.getSelectedPlatforms()),['Xbox 360','PlayStation 5']);
  test.runTimers(200);assert.equal(test.images.length,0,'An older document must not start optional gallery image work');
  test.nodes.title.value='Synthetic old HTML edit';test.fire(test.nodes.title,'input');
  const save=test.nodes.gameForm.onsubmit({preventDefault(){}});assert.equal(test.requests.length,1);
  const body=JSON.parse(test.requests[0].options.body);assert.equal(body.action,'save');
  assert.equal(body.game.platform,legacyGame.platform);assert.equal(body.game.edition,legacyGame.edition);assert.equal(body.game.status,legacyGame.status);assert.equal(body.game.coverUrl,legacyGame.coverUrl);
  test.respond(0,200,{ok:true,games:[body.game]});await save;
  assert.equal(test.nodes.modalBackdrop.classList.contains('open'),false);assert.equal(test.nodes.title.value,'');
  assert.equal(checkboxes(test).filter(input=>input.checked).length,0);
  console.log('PASS: new JavaScript also initializes, opens, edits, saves and closes safely with '+(archivedMarkup?'archived classic HTML':'the classic HTML DOM contract'));
 }
 console.log('All offline gallery game-form checks passed.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
