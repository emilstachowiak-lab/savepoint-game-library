'use strict';

// Execute the actual renderer, queue and form against the offline DOM harness.
// No credentials, collection records or network services are used.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {harness, flush} = require('./frontend-dom.cjs');
const game = {id:'cover-test-1',title:'Synthetic cover',platform:'PC',edition:'Cyfrowe',status:'Do ogrania',coverUrl:'https://images.example.invalid/cover.jpg',createdAt:1};
const local = id => 'api/games.php?cover='+encodeURIComponent(id);
const requestBody = (test, index) => JSON.parse(test.requests[index].options.body);
function image(test) { return test.nodes.grid.querySelector('img.cover-image'); }
function loaded(loader) { loader.complete=true; loader.naturalWidth=200; loader.onload({target:loader}); }
function timedHarness() {
 const clock={wall:1700000000000,mono:0};
 const test=harness({clock});
 async function advance(milliseconds) {
  clock.wall+=milliseconds;
  clock.mono+=milliseconds;
  test.runDueTimers();
  await flush();
 }
 return {test,advance};
}
async function scanMissing(test) {
  const index=test.requests.length;
  test.runTimers(750);await flush();
  const request=requestBody(test,index);
  assert.equal(request.action,'backup-cover-status');
  const games=vm.runInContext('games',test.context);
  test.respond(index,200,{ok:true,backups:request.ids.map(id=>({id,coverUrl:games.find(game=>game.id===id).coverUrl,ready:false}))});
  await flush();test.runTimers(750);await flush();
  return index+1;
}
async function main() {
 {
  const test=harness();
  test.seed([game]);test.context.render();
  const index=await scanMissing(test);
  test.respond(index,200,{ok:true,backup:{status:'quota'}});await flush();
  assert.equal(test.nodes.coverQuotaWarning.hidden,false);
  test.runTimers(750);await flush();
  assert.equal(test.requests.length,index+1,'Do not spin on an exhausted quota');
  test.seed([{...game}]);test.context.render();test.runTimers(750);await flush();
  assert.equal(requestBody(test,index+1).action,'backup-cover');
  test.respond(index+1,200,{ok:true,backup:{status:'saved'}});await flush();
  assert.equal(test.nodes.coverQuotaWarning.hidden,true);
  console.log('PASS: exhausted storage is visible and a later collection refresh can recover the cover');
 }
 {
  const test=harness();
  test.seed([game]);test.context.openModal(game);
  test.nodes.coverPreview.onerror();test.runTimers(200);await flush();
  assert.equal(requestBody(test,0).action,'preview-cover');
  test.respond(0,422,{ok:false,error:'Nieobsługiwane źródło',errorEnglish:'Unsupported source'});
  await flush();
  assert.equal(test.nodes.coverPreviewStatus.textContent,'Nieobsługiwane źródło');
  assert.equal(test.nodes.coverPreviewPlaceholder.hidden,false);
  console.log('PASS: a failed saved preview reports the server reason for rejecting the source');
 }
 {
  const test=harness();
  const {createCoverflow}=await import('../public/theme-3d.mjs');
  test.seed([game]);
  test.context.render();
  const collection=vm.runInContext('getCollectionMetadata()',test.context);
  const previousDocument=globalThis.document;
  globalThis.document=test.document;
  try {
   const flow=createCoverflow({
    grid:test.nodes.grid,renderCover:test.context.renderGameCover,uiText:test.context.uiText,
    gameLabel:test.context.gameLabel,icon:test.context.aeroIcon,getPlatformGroups:test.context.getPlatformGroups,
    trackCoverImages:test.context.trackCoverImages,privateViewUsable:()=>true,setPlatformFilter(){},
   });
   flow.update(collection.entries,'',collection.platforms);
   const cover=image(test);
   assert(cover.classList.contains('theme3d-image'));
   assert.equal(cover.src,local(game.id));
   test.fire(cover,'error');
   assert.equal(cover.getAttribute('src'),null);
   assert.equal(test.query('.theme3d-cover-title').textContent,game.title);
   assert(!test.imageAssignments.some(({url})=>url.startsWith('https://')));
   flow.destroy();
  } finally { globalThis.document=previousDocument; }
  console.log('PASS: 3D covers share the authenticated endpoint and retain their built-in fallback text');
 }
 {
  const test=harness();
  const fixtures=Array.from({length:19},(_,index)=>({...game,id:'cached-'+index,coverUrl:'https://images.example.invalid/cached-'+index+'.jpg'}));
  test.seed(fixtures);test.context.render();
  assert.equal(test.requests.length,0,'Rendering must not wait on background metadata');
  const first=image(test);
  assert.equal(first.src,local(fixtures[0].id),'A private image starts before the background metadata request');
  test.runTimers(750);await flush();
  assert.deepEqual(requestBody(test,0),{action:'backup-cover-status',ids:fixtures.map(game=>game.id)});
  test.context.render();test.runTimers(750);assert.equal(test.requests.length,1,'There can only be one active status worker');
  test.respond(0,200,{ok:true,backups:fixtures.map(game=>({id:game.id,coverUrl:game.coverUrl,ready:true}))});
  await flush();test.runTimers(750);await flush();
  assert.equal(test.requests.length,1,'Nineteen existing copies must require one POST instead of nineteen');
  assert.equal(test.imageAssignments.filter(assignment=>assignment.element===first).length,1,
   'A ready status must not restart an in-flight image request');
  for (const cover of test.nodes.grid.querySelectorAll('img.cover-image')) {
   assert.equal(cover.src,local(cover.dataset.coverId),'A known cached image starts with the private URL');
  }
  assert(!test.imageAssignments.some(assignment=>assignment.url.startsWith('https://')),
   'The original host must not be contacted when metadata finds a ready copy');
  assert.equal(vm.runInContext('coverBackupQueue.length',test.context),0);
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(games)',test.context)),fixtures,'Metadata must not enter games or JSON export');
  console.log('PASS: cached covers start immediately, do not restart on readiness and leave export records untouched');
 }
 {
  const test=harness();
  test.seed([game]);test.context.render();
  const cover=image(test);
  cover.complete=true;
  cover.naturalWidth=200;
  test.fire(cover,'load');
  test.runTimers(750);await flush();
  assert.equal(requestBody(test,0).action,'backup-cover-status','A loaded proxy image might not have a stored copy yet');
  test.respond(0,200,{ok:true,backups:[{id:game.id,coverUrl:game.coverUrl,ready:true}]});await flush();
  test.runTimers(750);
  assert.equal(test.requests.length,1);
  console.log('PASS: loading through the proxy does not skip backup verification');
 }
 {
  const test=harness();
  test.seed([game]);test.context.render();
  const cover=image(test);
  test.runTimers(750);await flush();
  test.respond(0,200,{ok:true,backups:[{id:game.id,coverUrl:game.coverUrl,ready:true}]});
  await flush();
  assert.equal(cover.src,local(game.id),'A ready reply leaves the in-flight image alone');
  test.fire(cover,'error');
  assert.equal(cover.src,local(game.id)+'&ready=1','A late failure can retry a newly confirmed copy once');
  test.fire(cover,'error');
  assert.equal(cover.getAttribute('src'),null,'A failed retry never discloses the original URL');
  assert.equal(cover.hidden,true);
  assert.equal(cover.parentElement.querySelector('.cover-title').textContent,game.title);
  const assignments=test.imageAssignments.length;
  test.fire(cover,'error');
  assert.equal(test.imageAssignments.length,assignments);
  console.log('PASS: ready metadata arriving before the first request fails allows one retry and no loop');
 }
 {
  const test=harness();
  const fixtures=Array.from({length:33},(_,index)=>({...game,id:'batch-'+index,coverUrl:'https://images.example.invalid/batch-'+index+'.jpg'}));
  test.seed(fixtures);test.context.render();
  test.runTimers(750);await flush();assert.equal(requestBody(test,0).ids.length,32);
  test.respond(0,200,{ok:true,backups:fixtures.slice(0,32).map(game=>({id:game.id,coverUrl:game.coverUrl,ready:true}))});
  await flush();test.runTimers(750);await flush();assert.deepEqual(requestBody(test,1),{action:'backup-cover-status',ids:[fixtures[32].id]});
  test.respond(1,200,{ok:true,backups:[{id:fixtures[32].id,coverUrl:fixtures[32].coverUrl,ready:true}]});
  await flush();test.runTimers(750);assert.equal(test.requests.length,2);
  console.log('PASS: metadata batches contain at most thirty-two IDs and ready batches never issue image-download POSTs');
 }
 {
  const test=harness();
  test.seed([game,{...game,id:'cover-test-2'},{...game,id:'cover-test-3',coverUrl:'https://images.example.invalid/other.png'}]);
  test.context.render();
  assert.equal(test.requests.length,0,'Rendering must not block on a backup POST');
  assert.equal(image(test).src,local(game.id),'A valid saved ID starts loading the private copy immediately');
  assert.equal(image(test).getAttribute('loading'),'lazy');
  assert.equal(image(test).getAttribute('referrerpolicy'),'no-referrer');
  test.fire(image(test),'error');
  assert.equal(image(test).getAttribute('src'),null,'Without an available proxy image, keep the title placeholder');
  await scanMissing(test);
  assert.equal(test.requests.length,2);
  assert.deepEqual(requestBody(test,1),{action:'backup-cover',id:game.id},'Only the saved ID is sent, never an arbitrary URL');
  test.context.render();test.runTimers(750);await flush();assert.equal(test.requests.length,2,'One worker only, including during repeated renders');
  test.respond(1,200,{ok:true,backup:{status:'cached'}});await flush();test.runTimers(750);await flush();
  assert.equal(test.requests.length,3);assert.equal(requestBody(test,2).id,'cover-test-3','Identical cover URLs share one backup request');
  test.respond(2,200,{ok:true,backup:{status:'saved'}});await flush();test.context.render();test.runTimers(750);await flush();
  assert.equal(test.requests.length,3,'No repeated work for filtered or unchanged collections');
  assert.equal(JSON.parse(vm.runInContext('JSON.stringify(games)',test.context))[0].coverUrl,game.coverUrl,'Export keeps the original cover URL and record shape');
  console.log('PASS: deferred sequential queue, URL deduplication, stable render and unchanged record/export shape');
 }
 {
  const test=harness();
  const first={...game,coverUrl:'https://IMAGES.EXAMPLE.INVALID:443/a/../cover.jpg'};
  const second={...game,id:'cover-normalized-2',coverUrl:'https://images.example.invalid/cover.jpg'};
  assert.equal(new URL(first.coverUrl).href,new URL(second.coverUrl).href);
  test.seed([first,second]);test.context.render();
  const images=test.nodes.grid.querySelectorAll('img.cover-image');
  for (const cover of images) test.fire(cover,'error');
  await scanMissing(test);test.respond(1,200,{ok:true,backup:{status:'saved'}});await flush();
  assert.equal(images[0].src,local(first.id)+'&ready=1');
  assert.equal(images[1].getAttribute('src'),null,'A normalized-equivalent raw URL must not consume the other backup retry');
  test.runTimers(750);assert.equal(test.requests.length,3,'Every distinct raw database URL needs its own cache key');
  assert.equal(requestBody(test,2).id,second.id);
  test.respond(2,200,{ok:true,backup:{status:'saved'}});await flush();
  assert.equal(images[1].src,local(second.id)+'&ready=1');
  test.context.render();test.runTimers(750);assert.equal(test.requests.length,3,'Both raw keys are deduplicated independently after success');
  console.log('PASS: normalized-equivalent but distinct raw cover URLs retain independent backup keys and ready retries');
 }
 {
  const test=harness();test.seed([game]);test.context.render();
  const cover=image(test);const before=test.imageAssignments.length;
  test.fire(cover,'error');assert.equal(cover.getAttribute('src'),null);
  test.fire(cover,'error');test.fire(cover,'error');assert.equal(test.imageAssignments.length,before,'A failure cannot load an external source or loop');
  await scanMissing(test);test.respond(1,200,{ok:true,backup:{status:'saved'}});await flush();
  assert.equal(test.imageAssignments.length,before+1,'A newly created backup gets one local retry');
  test.fire(cover,'error');test.context.markCoverBackupReady(game.coverUrl);assert.equal(test.imageAssignments.length,before+1);
  assert.equal(cover.getAttribute('onerror'),null,'Image handling must comply with the script CSP');
  console.log('PASS: non-bubbling error shows a title fallback, handles the backup race and never loops');
 }
 {
  const test=harness();let observer;
  test.context.IntersectionObserver=class {
   constructor(callback){this.callback=callback;this.observed=[];this.disconnected=false;observer=this;}
   observe(element){this.observed.push(element);}
   unobserve(element){this.observed=this.observed.filter(item=>item!==element);}
   disconnect(){this.disconnected=true;}
  };
  test.seed([game]);test.context.render();const cover=image(test);
  test.runTimers(10000);assert.equal(cover.src,local(game.id),'Off-screen lazy covers cannot time out before being requested');
  observer.callback([{target:cover,isIntersecting:false}]);test.runTimers(10000);assert.equal(cover.src,local(game.id));
  observer.callback([{target:cover,isIntersecting:true}]);test.runTimers(10000);
  assert.equal(cover.getAttribute('src'),null,'A visibly stalled private source displays an in-place title');
  assert.equal(cover.hidden,true);
  test.context.markCoverBackupReady(game.coverUrl);
  assert.equal(cover.src,local(game.id)+'&ready=1','A newly available copy can retry the same-origin URL');
  test.context.render();assert.equal(image(test),cover,'An unchanged render preserves the loaded fallback');
  test.nodes.search.value='no-match';test.context.render();
  test.nodes.search.value='';test.context.render();assert.equal(image(test),cover,'Returning to a result reuses the card');
  test.seed([{...game,coverUrl:'https://images.example.invalid/new-cover.jpg'}]);test.context.render();
  const count=test.imageAssignments.length;test.fire(cover,'error');assert.equal(test.imageAssignments.length,count,'Detached cards cannot change after a new render');
  console.log('PASS: visibility starts the stalled-image watchdog without defeating lazy loading; successful and detached cards are safe');
 }
 {
  const test=harness();test.seed([game]);test.context.render();await scanMissing(test);
  const old=image(test);const changed={...game,coverUrl:'https://images.example.invalid/new-cover.png'};
  test.seed([changed]);test.context.render();const current=image(test);
  test.fire(current,'error');
  test.respond(1,200,{ok:true,backup:{status:'saved'}});await flush();
  assert.equal(current.getAttribute('src'),null,'Completing the old URL cannot overwrite the new image');
  test.fire(old,'error');assert.equal(current.getAttribute('src'),null);
  test.runTimers(750);assert.equal(test.requests.length,3);assert.deepEqual(requestBody(test,2),{action:'backup-cover-status',ids:[game.id]});
  test.respond(2,200,{ok:true,backups:[{id:game.id,coverUrl:changed.coverUrl,ready:false}]});await flush();test.runTimers(750);await flush();
  assert.equal(requestBody(test,3).id,game.id,'A changed URL receives its own new backup');
  test.respond(3,200,{ok:true,backup:{status:'unavailable'}});await flush();test.runTimers(750);assert.equal(test.requests.length,4,'Unavailable covers do not hot-loop retries');
  console.log('PASS: URL edits isolate old requests, queue a new copy and avoid repeated failures');
 }
 {
  const test=harness();
  test.seed([game]);test.context.render();
  const before=image(test);
  test.nodes.search.value='no match';test.context.render();
  assert.equal(image(test),null);
  before.complete=true;
  before.naturalWidth=0;
  test.fire(before,'error');
  test.nodes.search.value='';test.context.render();
  assert.equal(image(test),before,'Filtering reuses the original card');
  assert.equal(before.getAttribute('src'),null,'Reattaching keeps the failed image in its placeholder');
  before.complete=true;
  test.fire(before,'error');
  const assignments=test.imageAssignments.length;
  test.nodes.search.value='no match';test.context.render();
  test.nodes.search.value='';test.context.render();
  assert.equal(test.imageAssignments.length,assignments,'Reattaching does not retry an already failed source');
  console.log('PASS: filtered images recover from errors while detached without restarting failed sources');
 }
 {
  const test=harness();
  test.seed([game]);test.context.render();
  const cover=image(test);
  test.fire(cover,'error');
  assert.equal(cover.getAttribute('src'),null);
  test.nodes.search.value='no match';test.context.render();
  await scanMissing(test);
  test.respond(1,200,{ok:true,backup:{status:'saved'}});await flush();
  cover.complete=true;
  cover.naturalWidth=0;
  test.fire(cover,'error');
  test.nodes.search.value='';test.context.render();
  assert.equal(cover.src,local(game.id)+'&ready=1','The recovered card must try a backup created while it was filtered out');
  console.log('PASS: reattached cards can use a newly completed backup');
 }
 {
  const test=harness();
  const original={...game,revision:'a'.repeat(64)};
  const changed={...original,coverUrl:'https://images.example.invalid/replacement.png',revision:'b'.repeat(64)};
  test.seed([original]);test.context.render();
  const old=image(test);
  assert.equal(old.src,local(game.id)+'&v='+original.revision);
  test.seed([changed]);test.context.render();
  const current=image(test);
  assert.equal(current.src,local(game.id)+'&v='+changed.revision,'Different cover versions cannot share an in-flight request');
  const assignments=test.imageAssignments.length;
  test.fire(old,'load');test.fire(old,'error');
  assert.equal(test.imageAssignments.length,assignments);
  assert.equal(current.getAttribute('loading'),'lazy');
  assert.equal(current.getAttribute('referrerpolicy'),'no-referrer');
  console.log('PASS: saved cover revisions isolate overlapping private image requests');
 }
 {
  const test=harness();test.seed([game]);test.context.render();test.runTimers(750);await flush();const old=image(test);
  const logout=test.context.performLogout();await flush();
  assert.equal(test.requests.length,1,'Logout waits for the prior POST before clearing the server session');
  test.respond(0,200,{ok:true,backups:[{id:game.id,coverUrl:game.coverUrl,ready:true}]});await flush();
  assert.equal(test.requests.length,2);assert.equal(requestBody(test,1).action,'logout');
  const assignments=test.imageAssignments.length;test.fire(old,'error');test.runTimers(750);test.runTimers(10000);await flush();
  assert.equal(test.imageAssignments.length,assignments);assert.equal(test.nodes.grid.innerHTML,'');
  test.respond(1,200,{ok:true});await flush();test.respond(2,401,{ok:false,authRequired:true});await logout;
  test.runTimers(750);await flush();assert.equal(test.requests.length,3,'No backup POST may follow logout');
  assert.equal(vm.runInContext('coverImageStates.size + coverBackupQueue.length + coverBackupAttempted.size + coverBackupStatusChecked.size',test.context),0);
  console.log('PASS: logout clears private queue/images, settles the active request and rejects stale callbacks');
 }
 {
  const test=harness();test.seed([game]);test.context.openModal(game);test.runTimers(200);
  const preview=test.nodes.coverPreview;
  assert.equal(preview.src,local(game.id));
  loaded(preview);
  assert.equal(preview.hidden,false);
  preview.onerror({target:preview});
  assert.equal(preview.hidden,true,'Saved preview failure returns to the existing placeholder');
  test.nodes.coverUrl.value='https://images.example.invalid/draft.png';test.fire(test.nodes.coverUrl,'input');test.runTimers(200);
  await flush();
  assert.deepEqual(requestBody(test,0),{action:'preview-cover',url:test.nodes.coverUrl.value});
  assert.equal(test.requests[0].url,'api/games.php');
  assert.equal(test.requests[0].options.redirect,'error');
  test.respondImage(0,422);await flush();
  assert.equal(preview.hidden,true,'An unsupported draft must not display the old cover backup');
  assert(!test.imageAssignments.some(({url})=>url.startsWith('https://')));
  test.context.closeModal();assert.equal(test.nodes.coverPreview.getAttribute('src'),null);
  console.log('PASS: saved and edited previews use their respective local routes and preserve the error placeholder');
 }
 {
  const test=harness();test.seed([game]);test.context.openModal(game);test.runTimers(200);
  const preview=test.nodes.coverPreview;
  const stale=preview.onerror;
  test.runTimers(10000);
  assert.equal(preview.getAttribute('src'),null,'A stalled saved preview releases its private image');
  test.context.closeModal();stale({target:preview});test.runTimers(10000);
  assert.equal(test.nodes.coverPreview.getAttribute('src'),null);assert.equal(test.nodes.coverPreview.hidden,true);
  console.log('PASS: preview watchdog and close release saved images and ignore late events');
 }
 {
  const test=harness(), revoked=[];
  test.context.URL=class extends URL {
   static revokeObjectURL(url){revoked.push(url);return URL.revokeObjectURL(url);}
  };
  test.seed([]);test.context.openModal();test.nodes.coverUrl.value=game.coverUrl;
  test.fire(test.nodes.coverUrl,'change');await flush();
  test.respondImage(0);await flush();
  const preview=test.nodes.coverPreview;
  const source=preview.src;
  assert.match(source,/^blob:/);
  loaded(preview);assert.equal(preview.hidden,false);
  test.context.closeModal();
  assert.deepEqual(revoked,[source]);
  assert.equal(preview.getAttribute('src'),null);
  console.log('PASS: authorized unsaved cover bytes become a local blob that is revoked on close');
 }
 {
  const test=harness();
  test.context.AbortController=AbortController;
  test.seed([]);test.context.openModal();
  test.nodes.coverUrl.value=game.coverUrl;
  test.fire(test.nodes.coverUrl,'change');await flush();
  const pending=test.requests[0];
  const check=test.context.revalidatePrivateSession();
  assert.equal(pending.options.signal.aborted,true,'Suspension aborts the current draft request');
  assert.equal(test.nodes.coverPreview.getAttribute('src'),null);
  test.respondImage(0);await flush();
  assert.equal(test.nodes.coverPreview.getAttribute('src'),null);
  assert.equal(test.requests[1].url,'api/games.php?session=1');
  test.respond(1,200,{ok:true});assert.equal(await check,true);await flush();
  assert.deepEqual(requestBody(test,2),{action:'preview-cover',url:game.coverUrl});
  test.respondImage(2);await flush();
  assert.match(test.nodes.coverPreview.src,/^blob:/);
  loaded(test.nodes.coverPreview);
  assert.equal(test.nodes.coverPreview.hidden,false);
  test.context.closeModal();
  console.log('PASS: suspension cancels pending previews and only the validated session restores the same draft');
 }
 {
  const test=harness();test.seed([game]);test.context.render();await scanMissing(test);
  for (const [index, delay] of [[1,1500],[2,3000],[3,6000]]) {
   test.respond(index,200,{ok:true,backup:{status:'busy'}});await flush();
   test.runTimers(delay);await flush();assert.equal(test.requests.length,index+2,'A shared backup lock receives a delayed retry');
  }
  test.respond(4,200,{ok:true,backup:{status:'busy'}});await flush();test.runTimers();await flush();
  assert.equal(test.requests.length,5,'Lock contention has a bounded retry count');
  test.context.clearPrivateData();assert.equal(vm.runInContext('coverBackupBusyRetries.size',test.context),0);
  console.log('PASS: shared-lock contention retries with backoff and stops after three retries');
 }
 {
  const {test,advance}=timedHarness();
  const second={...game,id:'next-cover',coverUrl:'https://images.example.invalid/next.png'};
  test.seed([game,second]);test.context.render();
  await advance(750);
  test.respond(0,200,{ok:true,backups:[]});
  await flush();await advance(750);
  assert.equal(requestBody(test,1).id,game.id);
  test.respond(1,200,{ok:true,backup:{status:'retry',retryAfter:30}});
  await flush();await advance(750);
  assert.equal(requestBody(test,2).id,second.id,'A temporary origin failure cannot delay unrelated covers');
  test.respond(2,200,{ok:true,backup:{status:'saved'}});
  await flush();await advance(750);await advance(28499);
  assert.equal(test.requests.length,3,'The temporarily failed origin is left alone until its retry time');
  await advance(1);
  assert.deepEqual(requestBody(test,3),{action:'backup-cover',id:game.id});
  test.respond(3,200,{ok:true,backup:{status:'saved'}});
  await flush();
  console.log('PASS: transient origin failures retry on their own deadline and do not pause other backups');
 }
 {
  const test=harness();
  const fixtures=[game,{...game,id:'invalid-status-2',coverUrl:'https://images.example.invalid/second.jpg'},{...game,id:'invalid-status-3',coverUrl:'https://images.example.invalid/third.jpg'}];
  test.seed(fixtures);test.context.render();test.runTimers(750);await flush();
  test.respond(0,200,{ok:true,backups:[
   {id:game.id,coverUrl:game.coverUrl+'?old',ready:true},
   {id:fixtures[1].id,coverUrl:fixtures[1].coverUrl,ready:'true'},
   {id:fixtures[2].id,coverUrl:fixtures[2].coverUrl,ready:true},
   {id:fixtures[2].id,coverUrl:fixtures[2].coverUrl,ready:true},
   {id:'not-requested',coverUrl:game.coverUrl,ready:true}
  ]});await flush();
  for(let index=0;index<fixtures.length;index++){
   test.runTimers(750);await flush();assert.deepEqual(requestBody(test,index+1),{action:'backup-cover',id:fixtures[index].id});
   test.respond(index+1,200,{ok:true,backup:{status:'saved'}});await flush();
  }
  test.runTimers(750);assert.equal(test.requests.length,4);
  console.log('PASS: mismatched URLs, nonboolean readiness, duplicate IDs and unknown entries cannot suppress needed backups');
 }
 {
  for(const [status,payload] of [[400,{ok:false,error:'Synthetic unsupported operation'}],[500,{ok:false,error:'Synthetic server failure'}],[200,{ok:true,backups:null}]]){
   const test=harness();const second={...game,id:'fallback-two',coverUrl:'https://images.example.invalid/two.jpg'};
   test.seed([game,second]);test.context.render();test.runTimers(750);await flush();
   test.respond(0,status,payload);await flush();test.runTimers(750);await flush();
   assert.deepEqual(requestBody(test,1),{action:'backup-cover',id:game.id});
   test.respond(1,200,{ok:true,backup:{status:'saved'}});await flush();test.runTimers(750);await flush();
   assert.deepEqual(requestBody(test,2),{action:'backup-cover',id:second.id},'A failed status endpoint must fall back without another metadata request');
   test.respond(2,200,{ok:true,backup:{status:'saved'}});await flush();
   test.context.clearPrivateData();assert.equal(vm.runInContext('coverBackupStatusAvailable',test.context),true,'A later session can try metadata again');
  }
  console.log('PASS: unsupported, failed or malformed metadata falls back to the original sequential backup operation');
 }
 {
  const {test,advance}=timedHarness();
  const fixtures=[game,{...game,id:'cover-overload-2',coverUrl:'https://images.example.invalid/second.jpg'}];
  const statusRequest={action:'backup-cover-status',ids:fixtures.map(fixture=>fixture.id)};
  test.seed(fixtures);
  test.context.render();
  for (const cover of test.nodes.grid.querySelectorAll('img.cover-image')) test.fire(cover,'error');
  await advance(750);
  assert.deepEqual(requestBody(test,0),statusRequest);
  test.respond(0,503,null);
  await flush();

  await advance(750);
  assert.equal(test.requests.length,1,'A hosting 503 must pause individual backup requests');
  assert(test.nodes.grid.querySelectorAll('img.cover-image').every(cover=>cover.hidden&&!cover.hasAttribute('src')),
   'Title placeholders remain visible during the backup cooldown without contacting external hosts');
  await advance(15000-750-1);
  assert.equal(test.requests.length,1,'The backup queue must remain idle until the cooldown ends');
  await advance(1);
  assert.equal(test.requests.length,2);
  assert.deepEqual(requestBody(test,1),statusRequest,'The queue must recheck existing copies when service returns');

  test.respond(1,200,{ok:true,backups:fixtures.map(fixture=>({id:fixture.id,coverUrl:fixture.coverUrl,ready:true}))});
  await flush();
  await advance(750);
  assert.equal(test.requests.length,2,'Ready copies need no individual backup requests after recovery');
  console.log('PASS: hosting 503 pauses backup work, leaves placeholders and resumes batch status checks');
 }
 {
  const {test,advance}=timedHarness();
  const second={...game,id:'cover-overload-individual',coverUrl:'https://images.example.invalid/second.jpg'};
  test.seed([game,second]);
  test.context.render();
  await advance(750);
  assert.deepEqual(requestBody(test,0),{action:'backup-cover-status',ids:[game.id,second.id]});
  test.respond(0,200,{ok:true,backups:[game,second].map(fixture=>({id:fixture.id,coverUrl:fixture.coverUrl,ready:false}))});
  await flush();
  await advance(750);
  assert.deepEqual(requestBody(test,1),{action:'backup-cover',id:game.id});
  test.respond(1,503,null);
  await flush();

  await advance(750);
  assert.equal(test.requests.length,2,'A failed individual backup must pause the rest of the queue');
  await advance(15000-750-1);
  assert.equal(test.requests.length,2,'No other individual backup may start during the cooldown');
  await advance(1);
  assert.equal(test.requests.length,3);
  assert.deepEqual(requestBody(test,2),{action:'backup-cover',id:second.id},'The failed POST must not be replayed');

  test.respond(2,200,{ok:true,backup:{status:'saved'}});
  await flush();
  await advance(750);
  assert.equal(test.requests.length,3);
  console.log('PASS: a 503 from an individual backup pauses the remaining queue without replaying the failed POST');
 }
 {
  const test=harness();test.seed([game]);test.context.render();test.runTimers(750);await flush();
  const changed={...game,coverUrl:'https://images.example.invalid/changed-during-status.jpg'};
  test.seed([changed]);test.context.render();
  test.respond(0,200,{ok:true,backups:[{id:game.id,coverUrl:game.coverUrl,ready:true}]});await flush();
  assert.equal(vm.runInContext('coverBackupAttempted.has(syntheticGames[0].coverUrl)',test.context),false);
  test.runTimers(750);await flush();assert.deepEqual(requestBody(test,1),{action:'backup-cover-status',ids:[game.id]});
  test.respond(1,200,{ok:true,backups:[{id:game.id,coverUrl:game.coverUrl,ready:true}]});await flush();test.runTimers(750);await flush();
  assert.deepEqual(requestBody(test,2),{action:'backup-cover',id:game.id},'An old raw URL reported ready cannot suppress the current URL backup');
  test.fire(image(test),'error');
  assert.equal(image(test).getAttribute('src'),null);
  test.respond(2,200,{ok:true,backup:{status:'saved'}});await flush();
  console.log('PASS: status responses from an old collection or old raw URL cannot mark a changed cover as ready');
 }
 {
  const test=harness();test.seed([game]);test.context.render();test.runTimers(750);await flush();
  test.respond(0,401,{ok:false,authRequired:true,error:'Synthetic expired session'});await flush();test.runTimers(750);await flush();
  assert.equal(test.nodes.grid.innerHTML,'');assert.equal(test.nodes.appShell.hidden,true);assert.equal(test.requests.length,1);
  assert.equal(vm.runInContext('coverImageStates.size + coverBackupQueue.length + coverBackupStatusChecked.size',test.context),0);
  console.log('PASS: a background backup receiving HTTP401 clears expired private data and stops its queue');
 }
 {
  const test=harness();test.seed([{...game,id:'bad" onerror="alert(1)'}]);test.context.render();test.runTimers(750);
  assert.equal(test.requests.length,0,'Invalid IDs cannot become backup routes');
  assert.equal(image(test),null);
  assert.equal(test.nodes.grid.querySelector('.cover-title').textContent,game.title);
  test.context.clearPrivateData();test.seed([game]);vm.runInContext('authenticated=false;',test.context);test.context.render();test.runTimers(750);assert.equal(test.requests.length,0);
  console.log('PASS: invalid IDs and unauthenticated rendering cannot schedule backups or construct local fallback URLs');
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
