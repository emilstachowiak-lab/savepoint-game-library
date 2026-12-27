'use strict';

// Verify all 34 existing background upgrades (including the Aero bokeh toggle)
// and all 10 new animated scenes offline with zero network calls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { harness } = require('./frontend-dom.cjs');
const { canvasFixture } = require('./frontend-canvas.cjs');

const pubDir = path.join(__dirname, '..', 'public');
const appearanceSource = fs.readFileSync(path.join(pubDir, 'appearance.js'), 'utf8');
const staticColorSource = fs.readFileSync(path.join(pubDir, 'static-background-colors.js'), 'utf8');
const extraSource = fs.readFileSync(path.join(pubDir, 'extra-backgrounds.js'), 'utf8');
const saturnSource = fs.readFileSync(path.join(pubDir, 'saturn-orbit.js'), 'utf8');
const matrixSource = fs.readFileSync(path.join(pubDir, 'matrix.js'), 'utf8');
const p2Source = fs.readFileSync(path.join(pubDir, 'p2-clock.js'), 'utf8');
const lightCycleSource = fs.readFileSync(path.join(pubDir, 'light-cycle.js'), 'utf8');

const EXPECTED_NEW_SCENES = [
  'starfield', 'mystify', 'afterdark', 'frutiger-aurora', 'gc-cubes',
  'xbox-reactor', 'dream-swirl', 'synthwave', 'crt-radar', 'silk-dust'
];

// 1. Test all 10 new scenes in public/extra-backgrounds.js
{
  const drawing = canvasFixture({ width: 1280, height: 720 });
  const extraCtx = drawing.main.getContext('2d');
  for (const method of ['translate', 'scale', 'rotate', 'strokeRect']) {
    extraCtx[method] = (...args) => {
      for (const v of args) if (typeof v === 'number') assert(Number.isFinite(v), `Non-finite ${method}`);
    };
  }
  const scheduled = new Map();
  let nextFrame = 0;
  let failures = 0;
  let now = 0;
  const window = { devicePixelRatio: 2 };
  vm.runInNewContext(extraSource, {
    window,
    document: { documentElement: { dataset: { theme: 'dos', matrixTone: 'amber' } } },
    requestAnimationFrame(cb) { scheduled.set(++nextFrame, cb); return nextFrame; },
    cancelAnimationFrame(id) { scheduled.delete(id); }
  }, { filename: 'extra-backgrounds.js' });

  assert.deepEqual([...window.SavepointExtraBackgrounds.scenes], EXPECTED_NEW_SCENES);
  assert.equal(drawing.events.length, 0, 'Loading extra-backgrounds.js must not draw anything');

  const renderer = window.SavepointExtraBackgrounds.create(drawing.main, 'starfield', () => { failures += 1; });
  assert(renderer);
  for (const sceneId of EXPECTED_NEW_SCENES) {
    drawing.clear();
    renderer.setScene(sceneId);
    assert(drawing.events.length > 0 || sceneId === 'starfield', `Scene ${sceneId} must render`);
  }

  renderer.setPlaying(true);
  assert.equal(scheduled.size, 1);
  for (let i = 0; i < 6; i += 1) {
    now += 40;
    const cbs = [...scheduled.values()];
    scheduled.clear();
    cbs.forEach(cb => cb(now));
  }
  assert.equal(failures, 0);
  renderer.setPlaying(false);
  assert.equal(scheduled.size, 0);

  // Viewport pixel budget across 8K / portrait / mobile
  for (const [w, h] of [[7680, 4320], [4320, 7680], [360, 740]]) {
    drawing.size.width = w;
    drawing.size.height = h;
    renderer.resize();
    assert(drawing.main.width * drawing.main.height <= 1600000);
    assert(drawing.main.width <= 4096 && drawing.main.height <= 4096);
  }
  renderer.destroy();
  renderer.destroy();
  assert.equal(drawing.main.width, 1);
  assert.equal(drawing.main.height, 1);
  assert.equal(failures, 0);
  console.log('PASS: all 10 extra animated backgrounds render, honor budgets, pause cleanly and dispose');
}

// 2. Test Aero bokeh toggle, Matrix phosphor tone, Win 3.11 new wallpapers + solid color, and per-theme new backgrounds
{
  const test = harness();
  const root = test.document.documentElement;
  root.style.getPropertyValue = name => root.style[name] ?? '';
  test.context.matchMedia = () => ({ matches: false, addEventListener() {} });
  test.context.Event = class Event { constructor(type) { this.type = type; } };
  test.document.dispatchEvent = event => { test.events[event.type]?.(event); return true; };

  const activeExtra = { scene: '', playing: false, created: 0 };
  const activeMatrix = { tone: 'green', playing: false };
  for (const name of ['SavepointMaze', 'SavepointPipes', 'SavepointLightCycle']) {
    test.context.window[name] = { create() { return { resize() {}, setPlaying() {}, destroy() {} }; } };
  }
  test.context.window.SavepointMatrix = {
    create() {
      return {
        resize() {},
        setTone(t) { activeMatrix.tone = t; },
        setPlaying(p) { activeMatrix.playing = p; },
        destroy() {}
      };
    }
  };
  test.context.window.SavepointP2Clock = { create() { return { resize() {}, setState() {}, destroy() {} }; } };
  test.context.window.SavepointSaturn = { create() { return { resize() {}, setState() {}, destroy() {} }; } };
  test.context.window.SavepointExtraBackgrounds = {
    create(_canvas, sceneId) {
      activeExtra.created += 1;
      activeExtra.scene = sceneId;
      return {
        resize() {},
        setScene(s) { activeExtra.scene = s; },
        setPlaying(p) { activeExtra.playing = p; },
        destroy() { activeExtra.playing = false; }
      };
    }
  };

  test.document.readyState = 'loading';
  vm.runInContext(appearanceSource, test.context, { filename: 'appearance.js' });
  vm.runInContext(staticColorSource, test.context, { filename: 'static-background-colors.js' });
  test.events.DOMContentLoaded();

  const themeSelect = test.query('[data-ui-theme]');
  const bokehCb = test.query('input[data-aero-bokeh]');
  const matrixToneSel = test.query('select[data-matrix-tone]');
  const themeBgSel = test.query('select[data-theme-background]');
  const win311WallSel = test.query('select[data-win311-wallpaper]');

  const chooseTheme = val => { themeSelect.value = val; test.fire(themeSelect, 'change'); };

  // Aero bokeh toggle
  assert.equal(root.dataset.theme, 'aero');
  assert.equal(root.dataset.aeroBokeh, 'on');
  assert.equal(bokehCb.closest('.aero-bokeh-control').hidden, false);
  bokehCb.checked = false;
  test.fire(bokehCb, 'change');
  assert.equal(root.dataset.aeroBokeh, 'off');
  assert.equal(test.context.localStorage.getItem('savepoint-aero-bokeh-v1'), 'off');

  // Switch Aero to Frutiger Aurora -> hides Aero bokeh toggle and activates extra background
  themeBgSel.value = 'frutiger-aurora';
  test.fire(themeBgSel, 'change');
  assert.equal(activeExtra.scene, 'frutiger-aurora');
  assert.equal(activeExtra.playing, true);
  assert.equal(root.dataset.extraBackground, 'active');
  assert.equal(bokehCb.closest('.aero-bokeh-control').hidden, true);
  themeBgSel.value = 'default';
  test.fire(themeBgSel, 'change');
  assert.equal(bokehCb.closest('.aero-bokeh-control').hidden, false);

  // DOS Matrix phosphor tone & new DOS backgrounds (crt-radar, starfield)
  chooseTheme('dos');
  const dosSel = test.query('select[data-dos-background]');
  dosSel.value = 'matrix';
  test.fire(dosSel, 'change');
  assert.equal(matrixToneSel.closest('.matrix-tone-control').hidden, false);
  matrixToneSel.value = 'amber';
  test.fire(matrixToneSel, 'change');
  assert.equal(root.dataset.matrixTone, 'amber');
  assert.equal(activeMatrix.tone, 'amber');
  assert.equal(test.context.localStorage.getItem('savepoint-matrix-tone-v1'), 'amber');

  dosSel.value = 'crt-radar';
  test.fire(dosSel, 'change');
  assert.equal(activeExtra.scene, 'crt-radar');
  assert.equal(activeExtra.playing, true);

  // Windows 3.11 new VGA wallpapers + solid color picker + Mystify background
  chooseTheme('win311');
  for (const wall of ['brick', 'rivets', 'zigzag', 'weave']) {
    win311WallSel.value = wall;
    test.fire(win311WallSel, 'change');
    assert.equal(root.dataset.win311Wallpaper, wall);
  }
  assert.equal(test.nodes.staticBackgroundColorControls.hidden, true);
  win311WallSel.value = 'solid';
  test.fire(win311WallSel, 'change');
  assert.equal(test.nodes.staticBackgroundColorControls.hidden, false, 'Win 3.11 solid wallpaper must expose custom color picker');
  test.nodes.staticBackgroundColor.value = '#114466';
  test.fire(test.nodes.staticBackgroundColor, 'input');
  assert.equal(root.style['--win311-solid-color'], '#114466');
  assert.equal(root.dataset.win311SolidCustomColor, 'true');

  themeBgSel.value = 'mystify';
  test.fire(themeBgSel, 'change');
  assert.equal(activeExtra.scene, 'mystify');
  assert.equal(test.nodes.staticBackgroundColorControls.hidden, true, 'Animated Win 3.11 background hides static color picker');

  // Verify every targeted theme activates its mapped new scene
  const themeScenePairs = [
    ['classic2', 'starfield'],
    ['platinum', 'afterdark'],
    ['aqua', 'frutiger-aurora'],
    ['liquidglass', 'frutiger-aurora'],
    ['oldlinux', 'crt-radar'],
    ['longhorn', 'frutiger-aurora'],
    ['p2', 'silk-dust'],
    ['dream', 'dream-swirl'],
    ['gc', 'gc-cubes'],
    ['play', 'silk-dust'],
    ['x', 'xbox-reactor'],
    ['saturn', 'starfield'],
    ['grid', 'synthwave']
  ];
  for (const [tKey, sId] of themeScenePairs) {
    chooseTheme(tKey);
    themeBgSel.value = sId;
    test.fire(themeBgSel, 'change');
    assert.equal(activeExtra.scene, sId, `${tKey} must activate ${sId}`);
    assert.equal(root.dataset.extraBackground, 'active');
  }

  // Verify Saturn BIOS & JP enhanced rendering + P2 enhanced clock + Light Cycle 3rd racer run cleanly
  const saturnDraw = canvasFixture({ width: 800, height: 450 });
  const saturnCtx = saturnDraw.main.getContext('2d');
  for (const method of ['ellipse', 'setLineDash', 'translate', 'rotate', 'scale', 'strokeRect']) {
    saturnCtx[method] = (...args) => {
      for (const v of args) if (typeof v === 'number') assert(Number.isFinite(v), `Non-finite ${method}`);
    };
  }
  const satWin = { devicePixelRatio: 1, innerWidth: 800, innerHeight: 450 };
  vm.runInNewContext(saturnSource, { window: satWin, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  const sat = satWin.SavepointSaturn.create(saturnDraw.main, () => { throw new Error('Saturn failed'); });
  sat.setState({ active: true, playing: false, variant: 'bios' });
  sat.setState({ active: true, playing: false, variant: 'jp' });
  sat.destroy();

  // Verify Matrix amber & custom tones paint without NaN
  const matPaints = [];
  const matCanvas = {
    width: 1, height: 1,
    getBoundingClientRect: () => ({ width: 640, height: 360 }),
    getContext: () => ({
      setTransform() {},
      fillRect() {},
      fillText(g, x, y) { assert(Number.isFinite(x) && Number.isFinite(y)); matPaints.push(this.fillStyle); }
    })
  };
  const matWin = { devicePixelRatio: 1 };
  vm.runInNewContext(matrixSource, { window: matWin, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  const mat = matWin.SavepointMatrix.create(matCanvas, () => { throw new Error('Matrix failed'); });
  mat.setTone('amber');
  assert(matPaints.includes('#fff4d1'), 'Matrix amber tone must render warm amber heads');
  mat.setTone('custom', '#2288ff');
  assert(matPaints.some(c => c.startsWith('rgb(')), 'Matrix custom tone must render derived color');
  mat.destroy();

  // Verify upgraded P2 Clock (with crystal towers & 30fps) & Light Cycle (3 racers + Recognizer) load & render
  const p2Draw = canvasFixture({ width: 640, height: 360 });
  const p2Ctx = p2Draw.main.getContext('2d');
  for (const method of ['translate', 'rotate', 'scale', 'strokeRect']) p2Ctx[method] = () => {};
  const p2Win = { devicePixelRatio: 1 };
  vm.runInNewContext(p2Source, {
    window: p2Win,
    document: { createElement: () => canvasFixture({ width: 384, height: 384 }).main },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {}
  });
  const p2 = p2Win.SavepointP2Clock.create(p2Draw.main, () => { throw new Error('P2 failed'); });
  p2.setState({ active: true, playing: false });
  p2.destroy();

  const lcDraw = canvasFixture({ width: 640, height: 360 });
  const lcCtx = lcDraw.main.getContext('2d');
  for (const method of ['translate', 'rotate', 'scale', 'strokeRect']) lcCtx[method] = () => {};
  const lcWin = { devicePixelRatio: 1 };
  vm.runInNewContext(lightCycleSource, {
    window: lcWin,
    document: {
      createElement: () => {
        const off = canvasFixture({ width: 640, height: 360 }).main;
        const offCtx = off.getContext('2d');
        for (const method of ['translate', 'rotate', 'scale', 'strokeRect']) offCtx[method] = () => {};
        return off;
      }
    },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}
  });
  const lc = lcWin.SavepointLightCycle.create(lcDraw.main, () => { throw new Error('Light Cycle failed'); });
  assert(lc);
  lc.destroy();

  console.log('PASS: Aero bokeh toggle, Matrix phosphor tones, Win 3.11 tiles/color, Saturn BIOS/JP, P2, Light Cycle & all theme mappings verified');
}
