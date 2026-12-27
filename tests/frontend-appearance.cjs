'use strict';

// Run the appearance controller alongside the actual frontend. Theme changes
// must preserve authentication, unsaved form input and the current collection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { harness } = require('./frontend-dom.cjs');
const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'appearance.js'), 'utf8');
const THEME_KEY = 'savepoint-theme-v1';
const MOTION_KEY = 'savepoint-background-motion-v1';
const MAZE_BACKGROUND_KEY = 'savepoint-classic-background-v1';
const BACKGROUND_KEY = 'savepoint-classic3-background-v1';
const DOS_BACKGROUND_KEY = 'savepoint-dos-background-v1';

function appearanceHarness(entries = [], reduced = false, storageBlocked = false, pipesMode = 'ready', mazeMode = 'ready', p2Mode = 'ready', matrixMode = 'ready', saturnMode = 'ready') {
  const test = harness({ localStorageEntries: entries });
  const media = { matches: reduced, addEventListener() {} };
  test.context.matchMedia = () => media;
  test.context.Event = class Event { constructor(type) { this.type = type; } };
  test.document.dispatchEvent = event => { test.events[event.type]?.(event); return true; };
  const pipes = { created: 0, destroyed: 0, resized: 0, playing: false };
  if (pipesMode !== 'missing') test.context.window.SavepointPipes = {
    create(canvas, onFailure) {
      assert.equal(canvas, test.nodes.pipesCanvas);
      pipes.created += 1;
      pipes.fail = onFailure;
      if (pipesMode === 'throw') throw new Error('Synthetic factory failure');
      if (pipesMode === 'none') return null;
      if (pipesMode === 'initial-failure') { onFailure(); return null; }
      return {
        resize() { pipes.resized += 1; },
        setPlaying(value) { pipes.playing = value; },
        destroy() { pipes.destroyed += 1; pipes.playing = false; }
      };
    }
  };
  const maze = { created: 0, destroyed: 0, resized: 0, playing: false };
  if (mazeMode !== 'missing') test.context.window.SavepointMaze = {
    create(canvas, onFailure) {
      assert.equal(canvas, test.nodes.mazeCanvas);
      maze.created += 1;
      maze.fail = onFailure;
      if (mazeMode === 'throw') throw new Error('Synthetic maze factory failure');
      if (mazeMode === 'none') return null;
      if (mazeMode === 'initial-failure') { onFailure(); return null; }
      if (mazeMode === 'initial-failure-with-renderer') onFailure();
      return {
        resize() { maze.resized += 1; },
        setPlaying(value) { maze.playing = value; },
        destroy() { maze.destroyed += 1; maze.playing = false; }
      };
    }
  };
  const p2Clock = { created: 0, destroyed: 0, resized: 0, active: false, motion: false, playing: false };
  if (p2Mode !== 'missing') test.context.window.SavepointP2Clock = {
    create(canvas, onFailure) {
      assert.equal(canvas, test.nodes.p2ClockCanvas);
      p2Clock.created += 1;
      p2Clock.fail = onFailure;
      if (p2Mode === 'throw') throw new Error('Synthetic P2 factory failure');
      if (p2Mode === 'none') return null;
      if (p2Mode === 'initial-failure') { onFailure(); return null; }
      if (p2Mode === 'initial-failure-with-renderer') onFailure();
      return {
        resize() { p2Clock.resized += 1; },
        setState({ active, playing }) {
          p2Clock.active = Boolean(active);
          p2Clock.motion = Boolean(playing);
          p2Clock.playing = p2Clock.active && p2Clock.motion;
        },
        destroy() {
          p2Clock.destroyed += 1;
          p2Clock.active = p2Clock.playing = false;
        }
      };
    }
  };
  const saturnOrbit = { created: 0, destroyed: 0, resized: 0, active: false, motion: false, playing: false, variant: 'bios' };
  if (saturnMode !== 'missing') test.context.window.SavepointSaturn = {
    create(canvas, onFailure) {
      assert.equal(canvas, test.nodes.saturnOrbitCanvas);
      saturnOrbit.created += 1;
      saturnOrbit.fail = onFailure;
      if (saturnMode === 'throw') throw new Error('Synthetic Saturn factory failure');
      if (saturnMode === 'none') return null;
      if (saturnMode === 'initial-failure') { onFailure(); return null; }
      if (saturnMode === 'initial-failure-with-renderer') onFailure();
      return {
        resize() { saturnOrbit.resized += 1; },
        setState({ active, playing, variant }) {
          saturnOrbit.active = Boolean(active);
          saturnOrbit.motion = Boolean(playing);
          saturnOrbit.playing = saturnOrbit.active && saturnOrbit.motion;
          saturnOrbit.variant = variant;
        },
        destroy() {
          saturnOrbit.destroyed += 1;
          saturnOrbit.active = saturnOrbit.playing = false;
        }
      };
    }
  };
  const matrix = { created: 0, destroyed: 0, resized: 0, playing: false };
  if (matrixMode !== 'missing') test.context.window.SavepointMatrix = {
    create(canvas, onFailure) {
      assert.equal(canvas, test.nodes.matrixCanvas);
      matrix.created += 1;
      matrix.fail = onFailure;
      if (matrixMode === 'throw') throw new Error('Synthetic Matrix factory failure');
      if (matrixMode === 'none') return null;
      if (matrixMode === 'initial-failure') { onFailure(); return null; }
      if (matrixMode === 'initial-failure-with-renderer') onFailure();
      return {
        resize() { matrix.resized += 1; },
        setPlaying(value) { matrix.playing = Boolean(value); },
        destroy() { matrix.destroyed += 1; matrix.playing = false; }
      };
    }
  };
  if (storageBlocked) {
    test.context.localStorage = {
      getItem() { throw new Error('Synthetic blocked storage'); },
      setItem() { throw new Error('Synthetic blocked storage'); }
    };
  }
  test.document.readyState = 'loading';
  vm.runInContext(source, test.context, { filename: 'appearance.js' });
  const earlyTheme = test.document.documentElement.dataset.theme;
  const earlyThemeFamily = test.document.documentElement.dataset.themeFamily;
  const earlyMazeBackground = test.document.documentElement.dataset.classicBackground;
  const earlyDosBackground = test.document.documentElement.dataset.dosBackground;
  test.events.DOMContentLoaded();
  return {
    ...test, earlyTheme, earlyThemeFamily, earlyMazeBackground, earlyDosBackground,
    root: test.document.documentElement,
    themes: test.queryAll('[data-ui-theme]'),
    motions: test.queryAll('input[data-background-motion]'),
    aquarium: test.query('#aquariumBackground'),
    backgrounds: test.queryAll('select[data-classic3-background]'),
    mazeBackgrounds: test.queryAll('select[data-classic-background]'),
    dosBackgrounds: test.queryAll('select[data-dos-background]'),
    mazeStage: test.query('#mazeBackground'),
    maze,
    pipesStage: test.query('#pipesBackground'),
    pipes,
    p2ClockStage: test.query('#p2ClockBackground'),
    p2Clock,
    saturnOrbitStage: test.query('#saturnOrbitBackground'),
    saturnOrbit,
    matrixStage: test.query('#matrixBackground'),
    matrix,
    chooseDos(value) {
      const control = this.dosBackgrounds[0];
      control.value = value;
      this.fire(control, 'change');
      assert(this.dosBackgrounds.every(select => select.value === this.root.dataset.dosBackground));
    },
    chooseBackground(value) {
      const control = this.backgrounds[0];
      control.value = value;
      this.fire(control, 'change');
      assert(this.backgrounds.every(select => select.value === this.root.dataset.classic3Background));
    },
    chooseMaze(value) {
      const control = this.mazeBackgrounds[0];
      control.value = value;
      this.fire(control, 'change');
      assert(this.mazeBackgrounds.every(select => select.value === this.root.dataset.classicBackground));
    },
    choose(value) {
      const control = this.themes[0];
      control.value = value;
      this.fire(control, 'change');
      assert(this.themes.every(select => select.value === this.root.dataset.theme));
    }
  };
}

{
  const test = appearanceHarness([['savepoint-background-color-v1', '#8b2fcb']]);
  assert.equal(test.earlyTheme, 'aero');
  assert.equal(test.themes.length, 1);
  assert.equal(test.motions.length, 1);
  assert.equal(test.aquarium.hidden, true);
  assert.equal(test.aquarium.querySelector('img').hasAttribute('src'), false);
  assert.equal(test.nodes.backgroundColor.value, '#8b2fcb');
  assert.equal(test.themes[0].querySelector('option[value="luna"]').textContent, 'Luna');
  test.seed([{ id: 'theme-demo', title: 'Synthetic game', platform: 'PS5', status: 'Do ogrania', edition: 'Fizyczne', coverUrl: '', createdAt: 1 }]);
  test.context.render();
  test.nodes.title.value = 'Unsaved title';
  const cards = test.nodes.grid.innerHTML;
  test.choose('luna');
  assert.equal(test.aquarium.hidden, false);
  assert.equal(test.aquarium.dataset.playing, 'true');
  assert.equal(test.query('#backgroundColorControl').hidden, true);
  assert.match(test.aquarium.querySelector('img').src, /^assets\/luna-reef\.webp\?v=/);
  assert.equal(test.nodes.grid.innerHTML, cards);
  assert.equal(test.nodes.title.value, 'Unsaved title');
  assert.equal(test.nodes.appShell.hidden, false);
  assert.equal(test.requests.length, 0);
  assert.equal(test.context.localStorage.getItem(THEME_KEY), 'luna');
  test.choose('aero');
  assert.equal(test.aquarium.hidden, true);
  assert.equal(test.query('#backgroundColorControl').hidden, false);
  assert.equal(test.nodes.backgroundColor.value, '#8b2fcb');
  assert.equal(test.nodes.grid.innerHTML, cards);
  assert.equal(test.requests.length, 0);
  console.log('PASS: Aero/Luna menu control preserves sign-in, forms, collection and the Aero color');
}

{
  const test = appearanceHarness([[THEME_KEY, 'luna']]);
  assert.equal(test.earlyTheme, 'luna');
  test.document.hidden = true;
  test.events.visibilitychange();
  assert.equal(test.aquarium.dataset.playing, 'false');
  test.document.hidden = false;
  test.events.visibilitychange();
  assert.equal(test.aquarium.dataset.playing, 'true');
  test.windowEvents.pagehide({ persisted: true });
  assert.equal(test.aquarium.dataset.playing, 'false');
  test.windowEvents.pageshow({ persisted: true });
  assert.equal(test.aquarium.dataset.playing, 'true');
  test.motions[0].checked = false;
  test.fire(test.motions[0], 'change');
  assert(test.motions.every(control => !control.checked));
  assert.equal(test.aquarium.dataset.playing, 'false');
  assert.equal(test.context.localStorage.getItem(MOTION_KEY), 'off');
  assert.equal(appearanceHarness([[THEME_KEY, 'luna'], [MOTION_KEY, 'off']]).aquarium.dataset.playing, 'false');
  const reduced = appearanceHarness([[THEME_KEY, 'luna']], true);
  assert.equal(reduced.aquarium.dataset.playing, 'false');
  reduced.motions[0].checked = true;
  reduced.fire(reduced.motions[0], 'change');
  assert.equal(reduced.aquarium.dataset.playing, 'true');
  assert.equal(reduced.root.dataset.backgroundMotion, 'on');
  assert.equal(appearanceHarness([[THEME_KEY, '<invalid>']]).earlyTheme, 'aero');
  const blocked = appearanceHarness([], false, true);
  blocked.choose('luna');
  assert.equal(blocked.aquarium.hidden, false);
  console.log('PASS: restored theme, paused/hidden/BFCache animation, reduced motion and blocked storage');
}

{
  const options = [
    ['aero', 'Aero'], ['luna', 'Luna'], ['classic', 'Classic'],
    ['classic2', 'Classic 2'], ['classic3', 'Classic 3'],
    ['platinum', 'Platinum'], ['aqua', 'Aqua'], ['mountain', 'Mountain Lion'],
    ['liquidglass', 'Liquid Glass'], ['oldlinux', 'Old Linux'], ['ulinux', 'U Linux'],
    ['flinux', 'F Linux'], ['bee', 'Bee'], ['dos', 'DOS'], ['longhorn', 'Longhorn'],
    ['win311', '3.11'],
    ['p1', 'P1'], ['p2', 'P2'], ['dream', 'Dream'], ['gc', 'GC'],
    ['play', 'Like to Play'], ['x', 'X'], ['x360', 'X360'],
    ['saturn', 'Saturn'], ['saturnjp', 'Saturn JP'], ['3d', '3D'], ['grid', 'Grid']
  ];
  for (const name of ['classic', 'classic2', 'classic3']) {
    const test = appearanceHarness([[THEME_KEY, name], [MOTION_KEY, 'on']]);
    assert.equal(test.earlyTheme, name);
    assert(test.themes.every(control => control.value === name));
    for (const select of test.themes) {
      assert.deepEqual(select.querySelectorAll('option').map(option => [option.value, option.textContent]), options);
    }
    assert.equal(test.aquarium.hidden, true);
    assert.equal(test.aquarium.dataset.playing, 'false');
    assert.equal(test.aquarium.querySelector('img').hasAttribute('src'), false);
    assert.equal(test.query('#backgroundColorControl').hidden, true);
    assert(test.motions.every(control => control.closest('.background-motion-control').hidden));
    assert(test.queryAll('.mac-window-caption').every(caption => caption.hidden));
    assert.equal(test.context.localStorage.getItem(MOTION_KEY), 'on');
    test.choose('luna');
    assert.equal(test.aquarium.hidden, false);
    assert.equal(test.aquarium.dataset.playing, 'true');
    assert(test.motions.every(control => !control.closest('.background-motion-control').hidden));
    test.choose(name);
    assert.equal(test.aquarium.hidden, true);
    test.choose('aero');
    assert.equal(test.query('#backgroundColorControl').hidden, false);
    assert(test.motions.every(control => !control.closest('.background-motion-control').hidden));
    assert.equal(test.context.localStorage.getItem(MOTION_KEY), 'on');
  }
  console.log('PASS: all theme names, restored Classic variants and return to unchanged Aero/Luna preferences');
}

{
  const test = appearanceHarness([['savepoint-background-color-v1', '#8b2fcb']]);
  test.seed([{ id: 'classic-demo', title: 'Synthetic game', platform: 'PS5', status: 'Do ogrania', edition: 'Fizyczne', coverUrl: '', createdAt: 1 }]);
  test.context.render();
  test.nodes.title.value = 'Unsaved draft';
  const cards = test.nodes.grid.innerHTML;
  for (const name of ['classic', 'classic2', 'classic3', 'platinum', 'aqua', 'mountain', 'luna', 'aero']) {
    test.choose(name);
    assert.equal(test.nodes.title.value, 'Unsaved draft');
    assert.equal(test.nodes.grid.innerHTML, cards);
    assert.equal(test.nodes.appShell.hidden, false);
    assert.equal(test.requests.length, 0);
    assert.equal(test.nodes.backgroundColor.value, '#8b2fcb');
  }
  test.choose('classic2');
  const language = test.queryAll('select[data-ui-language]')[0];
  language.value = 'en';
  test.fire(language, 'change');
  assert.equal(test.document.documentElement.getAttribute('lang'), 'en');
  assert.equal(test.root.dataset.theme, 'classic2');
  assert(test.themes.every(select => select.querySelector('option[value="classic2"]').textContent === 'Classic 2'));
  assert.equal(test.nodes.title.value, 'Unsaved draft');
  assert.equal(test.requests.length, 0);
  console.log('PASS: switching every theme preserves collection, authentication, draft, color and language');
}

{
  const names = [['platinum', 'Platinum'], ['aqua', 'Aqua'], ['mountain', 'Mountain Lion']];
  for (const [name, label] of names) {
    const test = appearanceHarness([
      [THEME_KEY, name], [MOTION_KEY, 'on'],
      [MAZE_BACKGROUND_KEY, 'maze'], [BACKGROUND_KEY, 'pipes']
    ]);
    assert.equal(test.earlyTheme, name, 'A saved Mac theme must be restored before the page paints');
    assert(test.themes.every(control => control.value === name));
    assert(test.themes.every(control => control.querySelector(`option[value="${name}"]`).textContent === label));
    assert.equal(test.queryAll('.mac-window-caption').length, 2);
    assert(test.queryAll('.mac-window-caption').every(caption => !caption.hidden));
    assert.equal(test.aquarium.hidden, true);
    assert.equal(test.aquarium.querySelector('img').hasAttribute('src'), false);
    assert.equal(test.mazeStage.hidden, true);
    assert.equal(test.pipesStage.hidden, true);
    assert.equal(test.maze.created, 0);
    assert.equal(test.pipes.created, 0);
    assert(test.mazeBackgrounds.every(control => control.closest('.classic-background-control').hidden));
    assert(test.backgrounds.every(control => control.closest('.classic3-background-control').hidden));
    assert(test.motions.every(control => control.closest('.background-motion-control').hidden === (name !== 'mountain')));
    assert.equal(test.query('#backgroundColorControl').hidden, true);
    assert.equal(test.context.localStorage.getItem(MAZE_BACKGROUND_KEY), 'maze');
    assert.equal(test.context.localStorage.getItem(BACKGROUND_KEY), 'pipes');
    assert.equal(test.context.localStorage.getItem(MOTION_KEY), 'on');
    test.choose('luna');
    assert(test.queryAll('.mac-window-caption').every(caption => caption.hidden));
    assert.equal(test.aquarium.dataset.playing, 'true');
    test.choose(name);
    assert(test.queryAll('.mac-window-caption').every(caption => !caption.hidden));
    assert.equal(test.aquarium.dataset.playing, 'false');
    assert.equal(test.maze.created, 0);
    assert.equal(test.pipes.created, 0);
    assert.equal(test.context.localStorage.getItem(THEME_KEY), name);
    assert.equal(test.requests.length, 0);
  }
  console.log('PASS: restored Platinum/Aqua/Mountain Lion, synchronized captions and inactive optional backgrounds');
}

{
  for (const name of ['platinum', 'aqua', 'mountain']) {
    const test = appearanceHarness([
      [THEME_KEY, name], [MOTION_KEY, 'off'],
      [MAZE_BACKGROUND_KEY, 'maze'], [BACKGROUND_KEY, 'pipes'],
      ['savepoint-background-color-v1', '#8b2fcb']
    ]);
    test.seed([{ id: 'mac-demo', title: 'Synthetic Mac game', platform: 'PS5', status: 'Do ogrania', edition: 'Fizyczne', coverUrl: '', createdAt: 1 }]);
    test.context.render();
    test.nodes.title.value = 'Unsaved Mac draft';
    const polishCards = test.nodes.grid.innerHTML;
    const language = test.queryAll('select[data-ui-language]')[0];
    language.value = 'en';
    test.fire(language, 'change');
    assert.equal(test.root.getAttribute('lang'), 'en');
    assert.equal(test.root.dataset.theme, name);
    assert(test.themes.every(control => control.querySelector('option[value="platinum"]').textContent === 'Platinum'));
    assert(test.themes.every(control => control.querySelector('option[value="aqua"]').textContent === 'Aqua'));
    assert(test.themes.every(control => control.querySelector('option[value="mountain"]').textContent === 'Mountain Lion'));
    const englishCards = test.nodes.grid.innerHTML;
    for (const target of ['aero', 'luna', 'classic', 'classic2', 'classic3', name]) {
      test.choose(target);
      assert.equal(test.nodes.appShell.hidden, false);
      assert.equal(test.nodes.title.value, 'Unsaved Mac draft');
      assert.equal(test.nodes.grid.innerHTML, englishCards);
      assert.equal(test.root.getAttribute('lang'), 'en');
      assert.equal(test.nodes.backgroundColor.value, '#8b2fcb');
      assert.equal(test.context.localStorage.getItem(MOTION_KEY), 'off');
      assert.equal(test.context.localStorage.getItem(MAZE_BACKGROUND_KEY), 'maze');
      assert.equal(test.context.localStorage.getItem(BACKGROUND_KEY), 'pipes');
      assert(test.motions.every(control => !control.checked));
      assert(test.queryAll('.mac-window-caption').every(caption => caption.hidden === (target !== name)));
      assert.equal(test.maze.playing, false);
      assert.equal(test.pipes.playing, false);
      assert.equal(test.aquarium.dataset.playing, 'false');
      assert.equal(test.requests.length, 0);
    }
    assert.equal(test.maze.created, 1, 'Returning to Classic must still restore its saved maze');
    assert.equal(test.pipes.created, 1, 'Returning to Classic 3 must still restore its saved pipes');
    language.value = 'pl';
    test.fire(language, 'change');
    assert.equal(test.root.getAttribute('lang'), 'pl');
    assert.equal(test.nodes.grid.innerHTML, polishCards);
    assert.equal(test.nodes.title.value, 'Unsaved Mac draft');
    assert.equal(test.root.dataset.theme, name);
    assert.equal(test.requests.length, 0);
  }
  console.log('PASS: all Mac themes preserve PL/EN, authentication, collection, draft and existing appearance preferences');
}

{
  const test = appearanceHarness([[THEME_KEY, 'classic3']]);
  assert.equal(test.root.dataset.classic3Background, 'classic');
  assert.equal(test.pipes.created, 0);
  assert.equal(test.backgrounds.length, 1);
  assert(test.backgrounds.every(control => !control.closest('.classic3-background-control').hidden));
  assert.equal(test.pipesStage.hidden, true);
  test.chooseBackground('pipes');
  assert.equal(test.pipes.created, 1);
  assert.equal(test.pipesStage.hidden, false);
  assert.equal(test.pipes.playing, true);
  assert(test.motions.every(control => !control.closest('.background-motion-control').hidden));
  assert.equal(test.context.localStorage.getItem(BACKGROUND_KEY), 'pipes');
  test.chooseBackground('classic');
  assert.equal(test.pipesStage.hidden, true);
  assert.equal(test.pipes.playing, false);
  assert.equal(test.pipes.destroyed, 0);
  test.chooseBackground('pipes');
  test.choose('luna');
  assert.equal(test.pipesStage.hidden, true);
  assert.equal(test.pipes.playing, false);
  assert.equal(test.aquarium.dataset.playing, 'true');
  test.choose('classic3');
  assert.equal(test.pipes.playing, true);
  assert.equal(test.pipes.created, 1, 'Returning to pipes reuses the paused scene');
  test.document.hidden = true;
  test.events.visibilitychange();
  assert.equal(test.pipes.playing, false);
  test.document.hidden = false;
  test.events.visibilitychange();
  assert.equal(test.pipes.playing, true);
  test.windowEvents.pagehide({ persisted: true });
  assert.equal(test.pipes.playing, false);
  assert.equal(test.pipes.destroyed, 0);
  test.windowEvents.pageshow({ persisted: true });
  assert.equal(test.pipes.playing, true);
  test.motions[0].checked = false;
  test.fire(test.motions[0], 'change');
  assert.equal(test.pipes.playing, false);
  test.windowEvents.pagehide({ persisted: false });
  assert.equal(test.pipes.destroyed, 1);
  test.windowEvents.pageshow({ persisted: true });
  assert.equal(test.pipes.destroyed, 1);
  assert.equal(test.pipes.playing, false);
  assert.equal(test.requests.length, 0);
  console.log('PASS: Classic/Pipes selectors, lazy scene reuse, theme changes, pause, visibility, BFCache and cleanup');
}

{
  const entries = [[THEME_KEY, 'classic3'], [BACKGROUND_KEY, 'pipes']];
  const restored = appearanceHarness(entries, true);
  assert.equal(restored.root.dataset.classic3Background, 'pipes');
  assert.equal(restored.pipes.created, 1);
  assert.equal(restored.pipes.playing, false);
  const invalid = appearanceHarness([[THEME_KEY, 'classic3'], [BACKGROUND_KEY, '<invalid>']]);
  assert.equal(invalid.root.dataset.classic3Background, 'classic');
  assert.equal(invalid.pipes.created, 0);
  for (const mode of ['none', 'missing', 'throw', 'initial-failure']) {
    const failed = appearanceHarness(entries, false, false, mode);
    assert.equal(failed.root.dataset.classic3Background, 'classic');
    assert.equal(failed.pipesStage.hidden, true);
    assert(failed.backgrounds.every(control => control.querySelector('option[value="pipes"]').disabled));
    assert(failed.queryAll('[data-pipes-status]').every(status => !status.hidden));
    failed.chooseBackground('classic');
    assert(failed.queryAll('[data-pipes-status]').every(status => status.hidden));
    assert.equal(failed.requests.length, 0);
  }
  const failedLater = appearanceHarness(entries);
  failedLater.pipes.fail();
  failedLater.events.visibilitychange();
  assert.equal(failedLater.root.dataset.classic3Background, 'classic');
  assert.equal(failedLater.pipesStage.hidden, true);
  assert.equal(failedLater.pipes.destroyed, 1);
  const language = restored.queryAll('select[data-ui-language]')[0];
  language.value = 'en';
  restored.fire(language, 'change');
  assert(restored.backgrounds.every(control => control.querySelector('option[value="classic"]').textContent === 'Classic'));
  assert(restored.backgrounds.every(control => control.querySelector('option[value="pipes"]').textContent === '3D Pipes'));
  assert.equal(restored.root.dataset.classic3Background, 'pipes');
  console.log('PASS: saved background, reduced motion, translated names and safe fallback for unavailable/failed pipes');
}

{
  const test = appearanceHarness([[THEME_KEY, 'classic']]);
  assert.equal(test.earlyMazeBackground, 'classic');
  assert.equal(test.mazeBackgrounds.length, 1);
  assert.equal(test.maze.created, 0, 'The original Classic desktop must not allocate a maze');
  assert.equal(test.mazeStage.hidden, true);
  assert(test.mazeBackgrounds.every(control => !control.closest('.classic-background-control').hidden));
  assert(test.mazeBackgrounds.every(control => control.querySelector('option[value="maze"]').textContent === 'Labirynt 3D'));
  test.chooseMaze('maze');
  assert.equal(test.root.dataset.classicBackground, 'maze');
  assert.equal(test.maze.created, 1);
  assert.equal(test.mazeStage.hidden, false);
  assert.equal(test.maze.playing, true);
  assert(test.motions.every(control => !control.closest('.background-motion-control').hidden));
  assert.equal(test.context.localStorage.getItem(MAZE_BACKGROUND_KEY), 'maze');
  test.chooseMaze('classic');
  assert.equal(test.mazeStage.hidden, true);
  assert.equal(test.maze.playing, false);
  assert(test.motions.every(control => control.closest('.background-motion-control').hidden));
  test.chooseMaze('maze');
  test.choose('classic2');
  assert.equal(test.mazeStage.hidden, true);
  assert.equal(test.maze.playing, false);
  assert(test.mazeBackgrounds.every(control => control.closest('.classic-background-control').hidden));
  test.choose('classic');
  assert.equal(test.maze.playing, true);
  assert.equal(test.maze.created, 1, 'Returning to the maze reuses the paused scene');
  assert.equal(test.requests.length, 0);
  console.log('PASS: Classic keeps its original desktop by default, synchronizes both maze selectors and lazily reuses the scene');
}

{
  const entries = [[THEME_KEY, 'classic'], [MAZE_BACKGROUND_KEY, 'maze'], [BACKGROUND_KEY, 'pipes']];
  const test = appearanceHarness(entries);
  assert.equal(test.earlyMazeBackground, 'maze');
  assert.equal(test.maze.created, 1);
  assert.equal(test.pipes.created, 0, 'A saved Classic 3 choice must stay inactive in Classic');
  test.choose('classic3');
  assert.equal(test.pipes.playing, true);
  assert.equal(test.pipesStage.hidden, false);
  assert.equal(test.maze.playing, false);
  assert.equal(test.mazeStage.hidden, true);
  test.chooseBackground('classic');
  assert.equal(test.context.localStorage.getItem(MAZE_BACKGROUND_KEY), 'maze');
  test.choose('classic');
  assert.equal(test.maze.playing, true);
  assert.equal(test.pipes.playing, false);
  test.chooseMaze('classic');
  test.choose('classic3');
  test.chooseBackground('pipes');
  assert.equal(test.context.localStorage.getItem(MAZE_BACKGROUND_KEY), 'classic');
  assert.equal(test.context.localStorage.getItem(BACKGROUND_KEY), 'pipes');
  test.choose('classic');
  assert.equal(test.mazeStage.hidden, true);
  assert.equal(test.root.dataset.classicBackground, 'classic');
  assert.equal(test.root.dataset.classic3Background, 'pipes');
  assert.equal(test.pipesStage.hidden, true);
  assert.equal(test.requests.length, 0);
  console.log('PASS: Classic maze and Classic 3 pipes preferences remain independent and never animate together');
}

{
  const entries = [[THEME_KEY, 'classic'], [MAZE_BACKGROUND_KEY, 'maze']];
  const test = appearanceHarness(entries, true);
  assert.equal(test.mazeStage.hidden, false, 'Reduced motion still shows a static maze');
  assert.equal(test.maze.playing, false);
  test.motions[0].checked = true;
  test.fire(test.motions[0], 'change');
  assert.equal(test.maze.playing, true);
  assert(test.motions.every(control => control.checked));
  test.document.hidden = true;
  test.events.visibilitychange();
  assert.equal(test.maze.playing, false);
  test.document.hidden = false;
  test.events.visibilitychange();
  assert.equal(test.maze.playing, true);
  test.windowEvents.pagehide({ persisted: true });
  assert.equal(test.maze.playing, false);
  assert.equal(test.maze.destroyed, 0);
  test.windowEvents.pageshow({ persisted: true });
  assert.equal(test.maze.playing, true);
  const resized = test.maze.resized;
  test.windowEvents.resize();
  assert(test.maze.resized > resized);
  test.motions[0].checked = false;
  test.fire(test.motions[0], 'change');
  assert.equal(test.maze.playing, false);
  assert.equal(test.context.localStorage.getItem(MOTION_KEY), 'off');
  const restored = appearanceHarness([...entries, [MOTION_KEY, 'off']]);
  assert.equal(restored.mazeStage.hidden, false);
  assert.equal(restored.maze.playing, false);
  test.windowEvents.pagehide({ persisted: false });
  assert.equal(test.maze.destroyed, 1);
  test.windowEvents.pageshow({ persisted: true });
  test.windowEvents.pagehide({ persisted: false });
  assert.equal(test.maze.destroyed, 1);
  assert.equal(test.maze.playing, false);
  const invalid = appearanceHarness([[THEME_KEY, 'classic'], [MAZE_BACKGROUND_KEY, '<invalid>']]);
  assert.equal(invalid.earlyMazeBackground, 'classic');
  assert.equal(invalid.maze.created, 0);
  const blocked = appearanceHarness([], false, true);
  blocked.choose('classic');
  blocked.chooseMaze('maze');
  assert.equal(blocked.mazeStage.hidden, false);
  assert.equal(blocked.maze.playing, true);
  console.log('PASS: maze restore, reduced motion, manual pause, resize, visibility, BFCache, cleanup and unavailable storage');
}

{
  const test = appearanceHarness([['savepoint-background-color-v1', '#8b2fcb']]);
  test.seed([{ id: 'maze-demo', title: 'Synthetic maze game', platform: 'PS5', status: 'Do ogrania', edition: 'Fizyczne', coverUrl: '', createdAt: 1 }]);
  test.context.render();
  test.nodes.title.value = 'Unsaved maze draft';
  const cards = test.nodes.grid.innerHTML;
  const language = test.queryAll('select[data-ui-language]')[0];
  test.choose('classic');
  test.chooseMaze('maze');
  language.value = 'en';
  test.fire(language, 'change');
  assert.equal(test.document.documentElement.getAttribute('lang'), 'en');
  assert(test.mazeBackgrounds.every(control => control.querySelector('option[value="maze"]').textContent === '3D Maze'));
  assert(test.mazeBackgrounds.every(control => control.getAttribute('aria-label') === 'Classic background'));
  assert(test.queryAll('[data-maze-status]').every(status => status.textContent === '3D Maze could not start. The Classic background is displayed.'));
  const englishCards = test.nodes.grid.innerHTML;
  assert.match(englishCards, /Synthetic maze game/);
  assert.match(englishCards, /Physical/);
  for (const name of ['aero', 'luna', 'classic2', 'classic3', 'classic']) {
    test.choose(name);
    assert.equal(test.nodes.appShell.hidden, false);
    assert.equal(test.nodes.title.value, 'Unsaved maze draft');
    assert.equal(test.nodes.grid.innerHTML, englishCards);
    assert.equal(test.nodes.backgroundColor.value, '#8b2fcb');
    assert.equal(test.root.getAttribute('lang'), 'en');
    assert.equal(test.requests.length, 0);
  }
  language.value = 'pl';
  test.fire(language, 'change');
  assert(test.mazeBackgrounds.every(control => control.querySelector('option[value="maze"]').textContent === 'Labirynt 3D'));
  assert(test.mazeBackgrounds.every(control => control.getAttribute('aria-label') === 'Tło motywu Classic'));
  assert.equal(test.nodes.grid.innerHTML, cards);
  assert.equal(test.root.dataset.classicBackground, 'maze');
  assert.equal(test.maze.playing, true);
  assert.equal(test.requests.length, 0);
  console.log('PASS: English/Polish maze labels and accessibility text preserve sign-in, collection, draft and Aero color');
}

// Runtime failures report asynchronously. Let the actual deferred refresh run
// without an extra UI event, so a frozen scene cannot mask a broken fallback.
(async () => {
  const entries = [[THEME_KEY, 'classic'], [MAZE_BACKGROUND_KEY, 'maze']];
  for (const mode of ['none', 'missing', 'throw', 'initial-failure', 'initial-failure-with-renderer']) {
    const failed = appearanceHarness(entries, false, false, 'ready', mode);
    await Promise.resolve();
    assert.equal(failed.root.dataset.classicBackground, 'classic');
    assert.equal(failed.mazeStage.hidden, true);
    assert.equal(failed.maze.playing, false);
    assert(failed.mazeBackgrounds.every(control => control.querySelector('option[value="maze"]').disabled));
    assert(failed.queryAll('[data-maze-status]').every(status => !status.hidden));
    assert.equal(failed.context.localStorage.getItem(MAZE_BACKGROUND_KEY), 'maze', 'Failure must not overwrite the saved choice');
    if (mode === 'initial-failure-with-renderer') assert.equal(failed.maze.destroyed, 1);
    failed.chooseMaze('classic');
    assert(failed.queryAll('[data-maze-status]').every(status => status.hidden));
    failed.choose('classic3');
    failed.chooseBackground('pipes');
    assert.equal(failed.pipes.playing, true, 'A maze failure must not disable the other renderer');
    assert.equal(failed.requests.length, 0);
  }
  const failedLater = appearanceHarness(entries);
  failedLater.maze.fail();
  await Promise.resolve();
  assert.equal(failedLater.root.dataset.classicBackground, 'classic');
  assert.equal(failedLater.mazeStage.hidden, true);
  assert.equal(failedLater.maze.destroyed, 1);
  assert.equal(failedLater.maze.playing, false);
  assert(failedLater.queryAll('[data-maze-status]').every(status => !status.hidden));
  assert.equal(failedLater.context.localStorage.getItem(MAZE_BACKGROUND_KEY), 'maze');
  assert.equal(failedLater.requests.length, 0);
  console.log('PASS: initial and runtime maze failures fall back automatically, preserve preference and leave pipes functional');
})().catch(error => { console.error(error); process.exitCode = 1; });

{
  const test = harness({ localStorageEntries: [[THEME_KEY, 'classic'], [MAZE_BACKGROUND_KEY, 'maze']] });
  test.document.currentScript = { dataset: { maze: 'maze.js?v=fixture' } };
  test.document.readyState = 'loading';
  test.context.Event = class Event { constructor(type) { this.type = type; } };
  test.document.dispatchEvent = event => { test.events[event.type]?.(event); };
  vm.runInContext(source, test.context, { filename: 'appearance.js' });
  test.events.DOMContentLoaded();
  const findScript = () => test.queryAll('script').find(script => script.src === 'maze.js?v=fixture');
  const failedScript = findScript();
  assert.ok(failedScript);
  test.fire(failedScript, 'error');
  assert.equal(findScript(), undefined);
  assert.equal(test.nodes.mazeBackground.hidden, true);
  assert.equal(test.query('option[value="maze"]').disabled, false);
  test.windowEvents.online();
  const restarted = findScript();
  assert.ok(restarted && restarted !== failedScript);
  test.context.window.SavepointMaze = { create: () => ({ resize() {}, setPlaying() {}, destroy() {} }) };
  test.fire(restarted, 'load');
  assert.equal(test.nodes.mazeBackground.hidden, false);

  const style = test.queryAll('link[data-theme-style]').find(link => link.dataset.themes.split(' ').includes('classic'));
  assert.ok(style.hasAttribute('href'));
  test.fire(style, 'error');
  assert.equal(style.hasAttribute('href'), false);
  test.windowEvents.online();
  assert.equal(style.href, style.dataset.themeStyle);
  console.log('PASS: theme assets recover after a transient script or stylesheet error');
}

// DOS preserves its original desktop until Matrix is explicitly selected. The
// saved desktop choice is independent of every other theme's background.
{
  const test = appearanceHarness([[THEME_KEY, 'dos']]);
  assert.equal(test.earlyDosBackground, 'classic');
  assert.equal(test.root.dataset.dosBackground, 'classic');
  assert(test.dosBackgrounds.length > 0);
  assert(test.dosBackgrounds.every(control => control.value === 'classic'));
  assert(test.dosBackgrounds.every(control => !control.closest('.dos-background-control').hidden));
  assert.equal(test.matrixStage.hidden, true);
  assert.equal(test.matrix.created, 0);
  assert(test.motions.every(control => control.closest('.background-motion-control').hidden));
  test.chooseDos('matrix');
  assert.equal(test.context.localStorage.getItem(DOS_BACKGROUND_KEY), 'matrix');
  assert.equal(test.root.dataset.dosBackground, 'matrix');
  assert.equal(test.matrix.created, 1);
  assert.equal(test.matrixStage.hidden, false);
  assert.equal(test.matrix.playing, true);
  assert(test.motions.every(control => !control.closest('.background-motion-control').hidden));
  assert(test.queryAll('[data-matrix-status]').every(status => status.hidden));
  test.chooseDos('classic');
  assert.equal(test.matrixStage.hidden, true);
  assert.equal(test.matrix.playing, false);
  assert.equal(test.context.localStorage.getItem(DOS_BACKGROUND_KEY), 'classic');
  assert(test.motions.every(control => control.closest('.background-motion-control').hidden));
  test.chooseDos('matrix');
  assert.equal(test.matrix.created, 1, 'Returning to Matrix must reuse its paused renderer');
  assert.equal(test.requests.length, 0);
  console.log('PASS: DOS keeps its original desktop by default and lazily switches to a reusable Matrix scene');
}

{
  const entries = [[DOS_BACKGROUND_KEY, 'matrix'], [MAZE_BACKGROUND_KEY, 'maze'], [BACKGROUND_KEY, 'pipes']];
  const test = appearanceHarness(entries);
  assert.equal(test.earlyDosBackground, 'matrix');
  assert.equal(test.matrix.created, 0, 'A saved Matrix preference must not allocate a scene in another theme');
  assert.equal(test.matrixStage.hidden, true);
  for (const option of test.themes[0].querySelectorAll('option')) {
    if (option.value === 'dos') continue;
    test.choose(option.value);
    assert.equal(test.matrix.created, 0);
    assert.equal(test.matrixStage.hidden, true);
    assert(test.dosBackgrounds.every(control => control.closest('.dos-background-control').hidden));
  }
  test.choose('dos');
  assert.equal(test.matrix.created, 1);
  assert.equal(test.matrix.playing, true);
  assert.equal(test.maze.playing, false);
  assert.equal(test.pipes.playing, false);
  assert.equal(test.p2Clock.active, false);
  test.choose('classic');
  assert.equal(test.maze.playing, true);
  assert.equal(test.matrix.playing, false);
  assert.equal(test.matrixStage.hidden, true);
  test.chooseMaze('classic');
  test.choose('classic3');
  assert.equal(test.pipes.playing, true);
  test.chooseBackground('classic');
  test.choose('dos');
  assert.equal(test.matrix.playing, true);
  assert.equal(test.matrix.created, 1);
  assert.equal(test.root.dataset.dosBackground, 'matrix');
  assert.equal(test.context.localStorage.getItem(DOS_BACKGROUND_KEY), 'matrix');
  assert.equal(test.context.localStorage.getItem(MAZE_BACKGROUND_KEY), 'classic');
  assert.equal(test.context.localStorage.getItem(BACKGROUND_KEY), 'classic');
  assert.equal(test.requests.length, 0);
  console.log('PASS: Matrix restoration is isolated from all other themes and independent Classic/Pipes preferences');
}

{
  const entries = [[THEME_KEY, 'dos'], [DOS_BACKGROUND_KEY, 'matrix']];
  const test = appearanceHarness(entries, true);
  assert.equal(test.matrixStage.hidden, false, 'Reduced motion still displays the selected static Matrix scene');
  assert.equal(test.matrix.playing, false);
  test.motions[0].checked = true;
  test.fire(test.motions[0], 'change');
  assert.equal(test.matrix.playing, true);
  const resized = test.matrix.resized;
  test.windowEvents.resize();
  assert(test.matrix.resized > resized);
  test.document.hidden = true;
  test.events.visibilitychange();
  assert.equal(test.matrix.playing, false);
  test.document.hidden = false;
  test.events.visibilitychange();
  assert.equal(test.matrix.playing, true);
  test.windowEvents.pagehide({ persisted: true });
  assert.equal(test.matrix.playing, false);
  assert.equal(test.matrix.destroyed, 0);
  test.windowEvents.pageshow({ persisted: true });
  assert.equal(test.matrix.playing, true);
  assert.equal(test.matrix.created, 1);
  test.motions[0].checked = false;
  test.fire(test.motions[0], 'change');
  assert.equal(test.matrix.playing, false);
  assert.equal(test.context.localStorage.getItem(MOTION_KEY), 'off');
  const restored = appearanceHarness([...entries, [MOTION_KEY, 'off']]);
  assert.equal(restored.matrixStage.hidden, false);
  assert.equal(restored.matrix.playing, false);
  test.windowEvents.pagehide({ persisted: false });
  assert.equal(test.matrix.destroyed, 1);
  test.windowEvents.pageshow({ persisted: true });
  test.windowEvents.pagehide({ persisted: false });
  assert.equal(test.matrix.destroyed, 1);
  assert.equal(test.matrix.playing, false);
  const invalid = appearanceHarness([[THEME_KEY, 'dos'], [DOS_BACKGROUND_KEY, '<invalid>']]);
  assert.equal(invalid.earlyDosBackground, 'classic');
  assert.equal(invalid.matrix.created, 0);
  const blocked = appearanceHarness([], false, true);
  blocked.choose('dos');
  blocked.chooseDos('matrix');
  assert.equal(blocked.matrixStage.hidden, false);
  assert.equal(blocked.matrix.playing, true);
  console.log('PASS: Matrix respects reduced motion, saved pause, visibility, BFCache, resizing, cleanup and blocked storage');
}

{
  const test = appearanceHarness([[THEME_KEY, 'dos'], ['savepoint-background-color-v1', '#8b2fcb']]);
  test.seed([{ id: 'matrix-demo', title: 'Synthetic Matrix game', platform: 'PC', status: 'Do ogrania', edition: 'Fizyczne', coverUrl: '', createdAt: 1 }]);
  test.context.render();
  test.nodes.title.value = 'Unsaved Matrix draft';
  const cards = test.nodes.grid.innerHTML;
  const selectors = test.dosBackgrounds.map(control => ({ control, label: control.getAttribute('aria-label') }));
  const statuses = test.queryAll('[data-matrix-status]').map(control => ({ control, text: control.textContent }));
  assert(statuses.length > 0);
  const language = test.queryAll('select[data-ui-language]')[0];
  test.chooseDos('matrix');
  language.value = 'en';
  test.fire(language, 'change');
  for (const { control } of selectors) {
    assert.equal(control.querySelector('option[value="matrix"]').textContent, 'Matrix');
    assert(control.getAttribute('data-en-aria-label'));
    assert.equal(control.getAttribute('aria-label'), control.getAttribute('data-en-aria-label'));
  }
  for (const { control } of statuses) {
    assert(control.getAttribute('data-en'));
    assert.equal(control.textContent, control.getAttribute('data-en'));
  }
  const englishCards = test.nodes.grid.innerHTML;
  assert.notEqual(englishCards, cards);
  for (const name of ['aero', 'luna', 'classic', 'classic3', 'p2', 'dos']) {
    test.choose(name);
    assert.equal(test.nodes.appShell.hidden, false);
    assert.equal(test.nodes.title.value, 'Unsaved Matrix draft');
    assert.equal(test.nodes.grid.innerHTML, englishCards);
    assert.equal(test.root.getAttribute('lang'), 'en');
    assert.equal(test.nodes.backgroundColor.value, '#8b2fcb');
    assert.equal(test.context.localStorage.getItem(DOS_BACKGROUND_KEY), 'matrix');
    assert.equal(test.requests.length, 0);
  }
  language.value = 'pl';
  test.fire(language, 'change');
  for (const { control, label } of selectors) assert.equal(control.getAttribute('aria-label'), label);
  for (const { control, text } of statuses) assert.equal(control.textContent, text);
  assert.equal(test.nodes.grid.innerHTML, cards);
  assert.equal(test.matrix.playing, true);
  assert.equal(test.root.dataset.dosBackground, 'matrix');
  console.log('PASS: DOS background labels and status translate PL/EN without changing authentication, collection, drafts or other settings');
}

(async () => {
  const entries = [[THEME_KEY, 'dos'], [DOS_BACKGROUND_KEY, 'matrix']];
  for (const mode of ['missing', 'none', 'throw', 'initial-failure', 'initial-failure-with-renderer']) {
    const failed = appearanceHarness(entries, false, false, 'ready', 'ready', 'ready', mode);
    await Promise.resolve();
    assert.equal(failed.root.dataset.theme, 'dos');
    assert.equal(failed.root.dataset.dosBackground, 'classic');
    assert.equal(failed.context.localStorage.getItem(DOS_BACKGROUND_KEY), 'matrix');
    assert.equal(failed.matrixStage.hidden, true);
    assert.equal(failed.matrix.playing, false);
    assert.equal(failed.matrix.destroyed, mode === 'initial-failure-with-renderer' ? 1 : 0);
    assert(failed.dosBackgrounds.every(control => control.value === 'classic' && control.querySelector('option[value="matrix"]').disabled));
    assert(failed.queryAll('[data-matrix-status]').every(status => !status.hidden));
    assert(failed.motions.every(control => control.closest('.background-motion-control').hidden));
    failed.choose('aero');
    assert(failed.queryAll('[data-matrix-status]').every(status => status.hidden));
    failed.choose('dos');
    assert.equal(failed.matrix.created, mode === 'missing' ? 0 : 1, 'Failed Matrix factories must not be retried on each refresh');
    failed.chooseDos('classic');
    assert(failed.queryAll('[data-matrix-status]').every(status => status.hidden));
    assert.equal(failed.context.localStorage.getItem(DOS_BACKGROUND_KEY), 'classic');
    assert.equal(failed.requests.length, 0);
  }
  const failedLater = appearanceHarness(entries);
  failedLater.matrix.fail();
  await Promise.resolve();
  assert.equal(failedLater.matrix.destroyed, 1);
  assert.equal(failedLater.matrix.playing, false);
  assert.equal(failedLater.root.dataset.dosBackground, 'classic');
  assert.equal(failedLater.matrixStage.hidden, true);
  assert.equal(failedLater.context.localStorage.getItem(DOS_BACKGROUND_KEY), 'matrix');
  assert(failedLater.queryAll('[data-matrix-status]').every(status => !status.hidden));
  failedLater.choose('classic');
  failedLater.chooseMaze('maze');
  assert.equal(failedLater.maze.playing, true);
  failedLater.choose('classic3');
  failedLater.chooseBackground('pipes');
  assert.equal(failedLater.pipes.playing, true);
  failedLater.choose('p2');
  assert.equal(failedLater.p2Clock.active, true);
  assert.equal(failedLater.requests.length, 0);
  console.log('PASS: Matrix failures preserve the saved choice, expose the translated fallback and leave existing backgrounds functional');
})().catch(error => { console.error(error); process.exitCode = 1; });

// New skins must change presentation without restarting authentication, losing
// unsaved edits, loading inactive artwork or changing existing theme settings.
{
  const names = [
    ['liquidglass', 'Liquid Glass'], ['oldlinux', 'Old Linux'], ['ulinux', 'U Linux'],
    ['flinux', 'F Linux'], ['bee', 'Bee'], ['dos', 'DOS'], ['longhorn', 'Longhorn'],
    ['win311', '3.11']
  ];
  for (const [name, label] of names) {
    const test = appearanceHarness([
      [THEME_KEY, name], [MOTION_KEY, 'off'],
      [MAZE_BACKGROUND_KEY, 'maze'], [BACKGROUND_KEY, 'pipes'],
      ['savepoint-background-color-v1', '#8b2fcb']
    ]);
    assert.equal(test.earlyTheme, name);
    assert.equal(test.earlyThemeFamily, 'additional');
    assert(test.themes.every(control => control.value === name));
    assert(test.themes.every(control => control.querySelector(`option[value="${name}"]`).textContent === label));
    assert.equal(test.queryAll('.skin-window-caption').length, 2);
    assert(test.queryAll('.skin-window-caption').every(caption => !caption.hidden));
    assert(test.queryAll('.mac-window-caption').every(caption => caption.hidden));
    assert.equal(test.aquarium.hidden, true);
    assert.equal(test.aquarium.querySelector('img').hasAttribute('src'), false);
    assert.equal(test.maze.created, 0);
    assert.equal(test.pipes.created, 0);
    assert(test.mazeBackgrounds.every(control => control.closest('.classic-background-control').hidden));
    assert(test.backgrounds.every(control => control.closest('.classic3-background-control').hidden));
    assert(test.motions.every(control => control.closest('.background-motion-control').hidden === (name !== 'liquidglass')));
    test.seed([{ id: 'new-theme-demo', title: 'Synthetic game', platform: 'PS5', status: 'Do ogrania', edition: 'Fizyczne', coverUrl: '', createdAt: 1 }]);
    test.context.render();
    test.nodes.title.value = 'Unsaved theme draft';
    const polishCards = test.nodes.grid.innerHTML;
    const language = test.queryAll('select[data-ui-language]')[0];
    language.value = 'en';
    test.fire(language, 'change');
    const englishCards = test.nodes.grid.innerHTML;
    assert.notEqual(englishCards, polishCards);
    for (const target of ['aero', 'luna', 'classic', 'classic2', 'classic3', 'platinum', 'aqua', 'mountain', ...names.map(([key]) => key)]) {
      test.choose(target);
      assert.equal(test.root.dataset.themeFamily, names.some(([key]) => key === target) ? 'additional' : undefined);
      assert.equal(test.nodes.appShell.hidden, false);
      assert.equal(test.nodes.title.value, 'Unsaved theme draft');
      assert.equal(test.nodes.grid.innerHTML, englishCards);
      assert.equal(test.root.getAttribute('lang'), 'en');
      assert.equal(test.nodes.backgroundColor.value, '#8b2fcb');
      assert.equal(test.context.localStorage.getItem(MAZE_BACKGROUND_KEY), 'maze');
      assert.equal(test.context.localStorage.getItem(BACKGROUND_KEY), 'pipes');
      assert.equal(test.context.localStorage.getItem(MOTION_KEY), 'off');
      assert.equal(test.maze.playing, false);
      assert.equal(test.pipes.playing, false);
      assert.equal(test.aquarium.dataset.playing, 'false');
      assert(test.queryAll('.skin-window-caption').every(caption => caption.hidden === !names.some(([key]) => key === target)));
      assert(test.queryAll('.mac-window-caption').every(caption => caption.hidden === !['platinum', 'aqua', 'mountain'].includes(target)));
      assert.equal(test.requests.length, 0);
    }
    assert.equal(test.maze.created, 1);
    assert.equal(test.pipes.created, 1);
    test.choose(name);
    language.value = 'pl';
    test.fire(language, 'change');
    assert.equal(test.root.dataset.theme, name);
    assert.equal(test.nodes.grid.innerHTML, polishCards);
    assert.equal(test.nodes.title.value, 'Unsaved theme draft');
    assert.equal(test.context.localStorage.getItem(THEME_KEY), name);
    const blocked = appearanceHarness([], false, true);
    blocked.choose(name);
    assert.equal(blocked.root.dataset.theme, name);
  }
  console.log('PASS: seven new skins restore before paint, preserve PL/EN/drafts/collection and return to all existing backgrounds');
}

// Console skins keep the original collection and editor mounted while their
// own decoration and navigation remain hidden in all fifteen previous skins.
{
  const names = [
    ['p1', 'P1'], ['p2', 'P2'], ['dream', 'Dream'], ['gc', 'GC'],
    ['play', 'Like to Play'], ['x', 'X'], ['x360', 'X360'],
    ['saturn', 'Saturn'], ['saturnjp', 'Saturn JP']
  ];
  const oldSkins = ['liquidglass', 'oldlinux', 'ulinux', 'flinux', 'bee', 'dos', 'longhorn', 'win311'];
  const oldMac = ['platinum', 'aqua', 'mountain'];
  const previous = ['aero', 'luna', 'classic', 'classic2', 'classic3', ...oldMac, ...oldSkins];
  for (const [name, label] of names) {
    const test = appearanceHarness([
      [THEME_KEY, name], [MOTION_KEY, 'off'],
      [MAZE_BACKGROUND_KEY, 'maze'], [BACKGROUND_KEY, 'pipes'],
      ['savepoint-background-color-v1', '#8b2fcb']
    ]);
    assert.equal(test.earlyTheme, name);
    assert.equal(test.earlyThemeFamily, 'console');
    assert(test.themes.every(control => control.value === name));
    assert(test.themes.every(control => control.querySelector(`option[value="${name}"]`).textContent === label));
    assert(test.queryAll('[data-console-theme-name]').every(caption => caption.textContent === label));
    const decoration = test.queryAll('.console-atmosphere, .console-window-caption, .console-navigation');
    assert.equal(decoration.length, 4);
    assert(decoration.every(element => !element.hidden));
    assert(test.queryAll('.mac-window-caption, .skin-window-caption').every(caption => caption.hidden));
    assert.equal(test.aquarium.hidden, true);
    assert.equal(test.aquarium.querySelector('img').hasAttribute('src'), false);
    assert.equal(test.maze.created, 0);
    assert.equal(test.pipes.created, 0);
    test.seed([{ id: 'console-theme-demo', title: 'Synthetic game', platform: 'PS5', status: 'Do ogrania', edition: 'Fizyczne', coverUrl: '', createdAt: 1 }]);
    test.context.render();
    test.nodes.title.value = 'Unsaved console draft';
    const polishCards = test.nodes.grid.innerHTML;
    const language = test.queryAll('select[data-ui-language]')[0];
    language.value = 'en';
    test.fire(language, 'change');
    const englishCards = test.nodes.grid.innerHTML;
    for (const target of [...previous, ...names.map(([key]) => key)]) {
      test.choose(target);
      const consoleTheme = names.some(([key]) => key === target);
      const expectedFamily = consoleTheme ? 'console' : oldSkins.includes(target) ? 'additional' : undefined;
      assert.equal(test.root.dataset.themeFamily, expectedFamily);
      assert.equal(test.nodes.appShell.hidden, false);
      assert.equal(test.nodes.title.value, 'Unsaved console draft');
      assert.equal(test.nodes.grid.innerHTML, englishCards);
      assert.equal(test.root.lang || test.root.getAttribute('lang'), 'en');
      assert.equal(test.nodes.backgroundColor.value, '#8b2fcb');
      assert.equal(test.context.localStorage.getItem(MAZE_BACKGROUND_KEY), 'maze');
      assert.equal(test.context.localStorage.getItem(BACKGROUND_KEY), 'pipes');
      assert.equal(test.context.localStorage.getItem(MOTION_KEY), 'off');
      assert.equal(test.maze.playing, false);
      assert.equal(test.pipes.playing, false);
      assert.equal(test.aquarium.dataset.playing, 'false');
      assert(decoration.every(element => element.hidden === !names.some(([key]) => key === target)));
      assert(test.queryAll('.mac-window-caption').every(caption => caption.hidden === !oldMac.includes(target)));
      assert(test.queryAll('.skin-window-caption').every(caption => caption.hidden === !oldSkins.includes(target)));
      assert.equal(test.requests.length, 0);
    }
    test.choose(name);
    language.value = 'pl';
    test.fire(language, 'change');
    assert.equal(test.nodes.grid.innerHTML, polishCards);
    assert.equal(test.nodes.title.value, 'Unsaved console draft');
    assert.equal(test.context.localStorage.getItem(THEME_KEY), name);
    const blocked = appearanceHarness([], false, true);
    blocked.choose(name);
    assert.equal(blocked.root.dataset.theme, name);

    // Supply the native click primitive missing from the lightweight DOM model,
    // then exercise the production shortcut against the actual form handler.
    test.nodes.addBtn.click = () => test.fire(test.nodes.addBtn, 'click');
    test.fire(test.nodes.consoleLibrary, 'click');
    assert.equal(test.nodes.grid.scrolledIntoView, true);
    test.fire(test.nodes.consoleSearch, 'click');
    assert.equal(test.document.activeElement, test.nodes.search);
    test.fire(test.nodes.consoleAdd, 'click');
    assert(test.nodes.modalBackdrop.classList.contains('open'));
    assert.equal(test.requests.length, 0);
    test.context.closeModal();
    test.choose('aero');
    test.fire(test.nodes.consoleAdd, 'click');
    assert(!test.nodes.modalBackdrop.classList.contains('open'));
  }
  console.log('PASS: all seven renamed console skins preserve data/PL/EN/old backgrounds, isolate decoration and reuse existing actions');
}

// The P2 desktop shows a clock and falls back to plain violet if rendering
// fails. Pausing smooth motion still lets the clock keep time.
{
  const test = appearanceHarness([
    [MAZE_BACKGROUND_KEY, 'maze'], [BACKGROUND_KEY, 'pipes'],
    ['savepoint-background-color-v1', '#8b2fcb']
  ]);
  assert(test.p2ClockStage);
  assert.equal(test.p2ClockStage.hidden, true);
  assert.equal(test.p2Clock.created, 0, 'The clock must allocate no scene for another theme');
  for (const name of ['p1', 'dream', 'gc', 'play', 'x', 'x360', 'saturn', 'saturnjp', 'mountain']) {
    test.choose(name);
    assert.equal(test.p2Clock.created, 0);
    assert.equal(test.p2ClockStage.hidden, true);
  }
  test.seed([{ id: 'p2-clock-demo', title: 'Synthetic game', platform: 'PS2', status: 'Do ogrania', edition: 'Fizyczne', coverUrl: '', createdAt: 1 }]);
  test.context.render();
  test.nodes.title.value = 'Unsaved P2 draft';
  const cards = test.nodes.grid.innerHTML;
  test.choose('p2');
  assert.equal(test.p2Clock.created, 1);
  assert.equal(test.p2ClockStage.hidden, false);
  assert.equal(test.p2Clock.active, true);
  assert.equal(test.p2Clock.playing, true);
  assert(test.motions.every(control => !control.closest('.background-motion-control').hidden));
  assert(test.mazeBackgrounds.every(control => control.closest('.classic-background-control').hidden));
  assert(test.backgrounds.every(control => control.closest('.classic3-background-control').hidden));
  assert.equal(test.query('#backgroundColorControl').hidden, true);
  assert.equal(test.maze.created, 0);
  assert.equal(test.pipes.created, 0);
  const resized = test.p2Clock.resized;
  test.windowEvents.resize();
  assert(test.p2Clock.resized > resized);

  test.motions[0].checked = false;
  test.fire(test.motions[0], 'change');
  assert.equal(test.p2Clock.active, true, 'Pausing animation must keep the functional clock active');
  assert.equal(test.p2Clock.motion, false);
  assert.equal(test.p2Clock.playing, false);
  assert.equal(test.context.localStorage.getItem(MOTION_KEY), 'off');
  test.choose('aero');
  assert.equal(test.p2ClockStage.hidden, true);
  assert.equal(test.p2Clock.active, false, 'A clock belonging to an inactive theme must schedule no work');
  test.choose('p2');
  assert.equal(test.p2Clock.created, 1, 'Returning to P2 reuses its existing scene');
  assert.equal(test.p2Clock.active, true);
  assert.equal(test.p2Clock.playing, false);
  test.motions[0].checked = true;
  test.fire(test.motions[0], 'change');
  assert.equal(test.p2Clock.playing, true);

  test.document.hidden = true;
  test.events.visibilitychange();
  assert.equal(test.p2Clock.active, false);
  assert.equal(test.p2Clock.playing, false);
  test.document.hidden = false;
  test.events.visibilitychange();
  assert.equal(test.p2Clock.active, true);
  assert.equal(test.p2Clock.playing, true);
  test.windowEvents.pagehide({ persisted: true });
  assert.equal(test.p2Clock.active, false);
  assert.equal(test.p2Clock.destroyed, 0);
  test.windowEvents.pageshow({ persisted: true });
  assert.equal(test.p2Clock.active, true);
  assert.equal(test.p2Clock.created, 1);
  assert.equal(test.nodes.title.value, 'Unsaved P2 draft');
  assert.equal(test.nodes.grid.innerHTML, cards);
  assert.equal(test.nodes.appShell.hidden, false);
  assert.equal(test.context.localStorage.getItem(MAZE_BACKGROUND_KEY), 'maze');
  assert.equal(test.context.localStorage.getItem(BACKGROUND_KEY), 'pipes');
  assert.equal(test.nodes.backgroundColor.value, '#8b2fcb');
  assert.equal(test.requests.length, 0);
  test.windowEvents.pagehide({ persisted: false });
  assert.equal(test.p2Clock.destroyed, 1);
  assert.equal(test.p2Clock.active, false);
  test.windowEvents.pageshow({ persisted: false });
  assert.equal(test.p2Clock.created, 1, 'Final disposal cannot recreate a clock');
  assert.equal(test.p2Clock.destroyed, 1);
  console.log('PASS: P2 clock is lazy, replaces its desktop, preserves data and separates pause from hidden/theme/BFCache suspension');
}

{
  const reduced = appearanceHarness([[THEME_KEY, 'p2']], true);
  assert.equal(reduced.earlyTheme, 'p2');
  assert.equal(reduced.p2ClockStage.hidden, false);
  assert.equal(reduced.p2Clock.active, true);
  assert.equal(reduced.p2Clock.playing, false);
  assert(reduced.motions.every(control => !control.checked));
  reduced.motions[0].checked = true;
  reduced.fire(reduced.motions[0], 'change');
  assert.equal(reduced.p2Clock.playing, true, 'An explicit motion choice overrides the system default');
  const savedPause = appearanceHarness([[THEME_KEY, 'p2'], [MOTION_KEY, 'off']]);
  assert.equal(savedPause.p2Clock.active, true);
  assert.equal(savedPause.p2Clock.playing, false);
  const blocked = appearanceHarness([], false, true);
  blocked.choose('p2');
  assert.equal(blocked.p2Clock.active, true);
  assert.equal(blocked.p2ClockStage.hidden, false);
  assert.equal(blocked.requests.length, 0);
  console.log('PASS: P2 restore, reduced motion, saved pause and blocked storage retain a functional clock');
}

(async () => {
  for (const mode of ['missing', 'none', 'throw', 'initial-failure', 'initial-failure-with-renderer']) {
    const test = appearanceHarness([[THEME_KEY, 'p2']], false, false, 'ready', 'ready', mode);
    await Promise.resolve();
    assert.equal(test.root.dataset.theme, 'p2');
    assert.equal(test.p2ClockStage.hidden, true, 'An unavailable clock leaves the static P2 fallback visible');
    assert.equal(test.p2Clock.active, false);
    assert(test.motions.every(control => control.closest('.background-motion-control').hidden));
    assert.equal(test.context.localStorage.getItem(THEME_KEY), 'p2');
    assert.equal(test.p2Clock.destroyed, mode === 'initial-failure-with-renderer' ? 1 : 0);
    test.choose('aero');
    test.choose('p2');
    assert.equal(test.p2Clock.created, mode === 'missing' ? 0 : 1, 'Failed factories must not be retried on every refresh');
    assert.equal(test.requests.length, 0);
  }
  const failedLater = appearanceHarness([[THEME_KEY, 'p2']]);
  failedLater.p2Clock.fail();
  await Promise.resolve();
  assert.equal(failedLater.p2ClockStage.hidden, true);
  assert.equal(failedLater.p2Clock.destroyed, 1);
  assert.equal(failedLater.p2Clock.active, false);
  assert.equal(failedLater.root.dataset.theme, 'p2');
  assert(failedLater.motions.every(control => control.closest('.background-motion-control').hidden));
  failedLater.choose('classic3');
  failedLater.chooseBackground('pipes');
  assert.equal(failedLater.pipes.playing, true, 'A failed P2 clock must leave existing animated desktops usable');
  assert.equal(failedLater.requests.length, 0);
  console.log('PASS: P2 initial/runtime failures keep the theme and static fallback without affecting other renderers');
})().catch(error => { console.error(error); process.exitCode = 1; });

function attachLightCycleFixture(test) {
  const state = { created: 0, destroyed: 0, playing: false };
  test.context.window.SavepointLightCycle = {
    create(canvas) {
      assert.equal(canvas, test.nodes.lightCycleCanvas);
      state.created++;
      return {
        resize() {},
        setPlaying(value) { state.playing = value; },
        destroy() { state.destroyed++; state.playing = false; }
      };
    }
  };
  return state;
}

{
  const gridMotion = 'savepoint-grid-background-motion-v1';
  const test = appearanceHarness([[MOTION_KEY, 'off']]);
  const state = attachLightCycleFixture(test);
  const stage = test.nodes.lightCycleBackground;
  const control = test.motions[0];
  assert.equal(stage.hidden, true);
  test.choose('luna');
  assert.equal(state.created, 0);
  assert.equal(test.root.dataset.backgroundMotion, 'off');
  test.choose('grid');
  assert.equal(state.created, 1);
  assert.equal(stage.hidden, false);
  assert.equal(state.playing, true);
  assert.equal(control.checked, true);
  assert.equal(control.closest('.background-motion-control').hidden, false);

  control.checked = false;
  test.fire(control, 'change');
  assert.equal(state.playing, false);
  assert.equal(stage.hidden, false);
  assert.equal(test.context.localStorage.getItem(gridMotion), 'off');
  test.choose('aero');
  assert.equal(stage.hidden, true);
  assert.equal(control.checked, false);
  test.choose('grid');
  assert.equal(state.created, 1);
  assert.equal(control.checked, false);

  control.checked = true;
  test.fire(control, 'change');
  assert.equal(state.playing, true);
  assert.equal(test.context.localStorage.getItem(gridMotion), 'on');
  assert.equal(test.context.localStorage.getItem(MOTION_KEY), 'off');
  test.document.hidden = true;
  test.events.visibilitychange();
  assert.equal(state.playing, false);
  test.document.hidden = false;
  test.events.visibilitychange();
  assert.equal(state.playing, true);
  test.windowEvents.pagehide({ persisted: true });
  assert.equal(state.playing, false);
  test.windowEvents.pageshow({ persisted: true });
  assert.equal(state.playing, true);
  test.windowEvents.pagehide({ persisted: false });
  assert.equal(state.destroyed, 1);
  assert.equal(state.playing, false);
  console.log('PASS: Grid motion is isolated, stops in hidden views, and releases the Light Cycle renderer');
}

{
  const test = appearanceHarness([], true);
  const state = attachLightCycleFixture(test);
  test.choose('grid');
  assert.equal(state.created, 1);
  assert.equal(test.nodes.lightCycleBackground.hidden, false);
  assert.equal(state.playing, false);
  assert.equal(test.motions[0].checked, false);
  test.windowEvents.pagehide({ persisted: false });
  console.log('PASS: Grid opens on a still Light Cycle frame when reduced motion is preferred');
}

{
  const backgroundKey = 'savepoint-3d-background-v1';
  const motionKey = 'savepoint-3d-background-motion-v1';
  const gridMotionKey = 'savepoint-grid-background-motion-v1';
  const test = appearanceHarness([
    [THEME_KEY, '3d'], [backgroundKey, '<invalid scene>'], [MOTION_KEY, 'off'],
    [gridMotionKey, 'on'], [MAZE_BACKGROUND_KEY, 'classic'], [DOS_BACKGROUND_KEY, 'classic']
  ]);
  const chooser = test.query('select[data-3d-background]');
  const label = chooser.closest('.three-d-background-control');
  const motion = test.motions[0];
  const lunaStyle = test.queryAll('link[data-theme-style]').find(link => link.dataset.themes === 'luna');
  const stage = test.nodes.threeDBackground;
  assert.deepEqual(chooser.querySelectorAll('option').map(option => option.value),
    ['original', 'aero', 'aquarium', 'maze', 'pipes', 'clock', 'saturn', 'matrix', 'light-cycle',
     'starfield', 'mystify', 'afterdark', 'frutiger-aurora', 'gc-cubes', 'xbox-reactor',
     'dream-swirl', 'synthwave', 'crt-radar', 'silk-dust']);
  assert.equal(chooser.value, 'original');
  assert.equal(label.hidden, false);
  assert.equal(stage.hidden, true);
  assert.equal(motion.closest('.background-motion-control').hidden, true);
  assert.equal(lunaStyle.hasAttribute('href'), false);

  chooser.value = 'aquarium';
  test.fire(chooser, 'change');
  assert.equal(test.context.localStorage.getItem(backgroundKey), 'aquarium');
  assert.equal(lunaStyle.href, lunaStyle.dataset.themeStyle);
  assert.equal(test.aquarium.hidden, true, '3D never opens the Luna-owned aquarium');
  assert.equal(motion.checked, true);
  assert.equal(motion.closest('.background-motion-control').hidden, false);
  motion.checked = false;
  test.fire(motion, 'change');
  assert.equal(test.context.localStorage.getItem(motionKey), 'off');
  assert.equal(test.context.localStorage.getItem(MOTION_KEY), 'off');
  assert.equal(test.context.localStorage.getItem(gridMotionKey), 'on');

  test.choose('classic');
  assert.equal(label.hidden, true);
  chooser.value = 'maze';
  test.fire(chooser, 'change');
  assert.equal(test.context.localStorage.getItem(backgroundKey), 'aquarium', 'Inactive controls cannot switch the 3D background');
  assert.equal(test.root.dataset.classicBackground, 'classic');
  assert.equal(test.root.dataset.dosBackground, 'classic');
  assert.equal(test.context.localStorage.getItem(MAZE_BACKGROUND_KEY), 'classic');
  assert.equal(test.context.localStorage.getItem(DOS_BACKGROUND_KEY), 'classic');

  test.choose('3d');
  assert.equal(chooser.value, 'aquarium');
  assert.equal(motion.checked, false);
  chooser.value = 'original';
  test.fire(chooser, 'change');
  assert.equal(test.context.localStorage.getItem(backgroundKey), 'original');
  assert.equal(stage.hidden, true);
  assert.equal(motion.closest('.background-motion-control').hidden, true);
  test.windowEvents.pagehide({ persisted: false });
  console.log('PASS: 3D defaults to its original background and stores imported scene and motion choices separately');
}

{
  const test = appearanceHarness();
  const link = test.query('link[data-themes="3d"]');
  test.choose('3d');
  test.fire(link, 'error');
  assert.equal(test.root.dataset.theme, 'aero');
  assert.equal(test.themes[0].value, 'aero');
  assert.equal(test.nodes.themeLoadWarning.hidden, false);
  assert.equal(test.context.localStorage.getItem(THEME_KEY), '3d');
  test.runTimers(2000);
  assert.equal(test.root.dataset.theme, '3d');
  assert.equal(test.nodes.themeLoadWarning.hidden, true);
  test.fire(link, 'error');
  test.fire(test.nodes.retryThemeStyle, 'click');
  assert.equal(test.root.dataset.theme, '3d');
  test.choose('grid');
  test.fire(link, 'error');
  assert.equal(test.root.dataset.theme, 'grid', 'Late stylesheet failures cannot change the user’s newer choice');
  assert.equal(test.nodes.themeLoadWarning.hidden, true);
  console.log('PASS: stylesheet failure shows the real fallback, retries the selected theme and ignores late errors');
}

// Both Sega Saturn color variants share one isolated orbital backdrop and stylesheet,
// leaving all 24 existing themes untouched and unallocated when inactive.
{
  const test = appearanceHarness([[MAZE_BACKGROUND_KEY, 'maze'], [BACKGROUND_KEY, 'pipes']]);
  const saturnLink = test.queryAll('link[data-theme-style]').find(link => link.dataset.themes === 'saturn saturnjp');
  const consoleLink = test.queryAll('link[data-theme-style]').find(link => link.dataset.themes.startsWith('p1 '));
  assert(saturnLink && consoleLink);
  assert.equal(saturnLink.hasAttribute('href'), false);
  assert.equal(test.saturnOrbitStage.hidden, true);
  assert.equal(test.saturnOrbit.created, 0);
  for (const existing of ['aero', 'luna', 'classic', 'p1', 'p2', 'dream', 'gc', 'play', 'x', 'x360', '3d', 'grid']) {
    test.choose(existing);
    assert.equal(test.saturnOrbit.created, 0, `${existing} must not allocate Saturn renderer`);
    assert.equal(test.saturnOrbitStage.hidden, true);
    assert.equal(saturnLink.hasAttribute('href'), false);
  }

  const fresh = appearanceHarness([[THEME_KEY, 'saturn']]);
  const freshSaturnLink = fresh.queryAll('link[data-theme-style]').find(link => link.dataset.themes === 'saturn saturnjp');
  const freshConsoleLink = fresh.queryAll('link[data-theme-style]').find(link => link.dataset.themes.startsWith('p1 '));
  assert.equal(fresh.earlyTheme, 'saturn');
  assert.equal(fresh.earlyThemeFamily, 'console');
  assert.equal(freshSaturnLink.href, freshSaturnLink.dataset.themeStyle);
  assert.equal(freshConsoleLink.hasAttribute('href'), false, 'Saturn must not load console-themes.css');
  assert.equal(fresh.saturnOrbit.created, 1);
  assert.equal(fresh.saturnOrbit.variant, 'bios');
  assert.equal(fresh.saturnOrbit.active, true);
  assert.equal(fresh.saturnOrbit.playing, true);
  assert.equal(fresh.saturnOrbitStage.hidden, false);
  assert(fresh.motions.every(control => !control.closest('.background-motion-control').hidden));

  fresh.choose('saturnjp');
  assert.equal(fresh.saturnOrbit.created, 1, 'Switching between Saturn and Saturn JP reuses one canvas renderer');
  assert.equal(fresh.saturnOrbit.variant, 'jp');
  assert.equal(fresh.saturnOrbit.active, true);
  assert.equal(fresh.saturnOrbit.playing, true);
  assert(fresh.queryAll('[data-console-theme-name]').every(caption => caption.textContent === 'Saturn JP'));

  fresh.motions[0].checked = false;
  fresh.fire(fresh.motions[0], 'change');
  assert.equal(fresh.saturnOrbit.active, true);
  assert.equal(fresh.saturnOrbit.playing, false);

  fresh.document.hidden = true;
  fresh.events.visibilitychange();
  assert.equal(fresh.saturnOrbit.active, false);
  fresh.document.hidden = false;
  fresh.events.visibilitychange();
  assert.equal(fresh.saturnOrbit.active, true);

  fresh.windowEvents.pagehide({ persisted: false });
  assert.equal(fresh.saturnOrbit.destroyed, 1);

  const failed = appearanceHarness([[THEME_KEY, 'saturn']], false, false, 'ready', 'ready', 'ready', 'ready', 'throw');
  assert.equal(failed.root.dataset.theme, 'saturn');
  assert.equal(failed.saturnOrbitStage.hidden, true);
  assert(failed.motions.every(control => control.closest('.background-motion-control').hidden));
  console.log('PASS: Saturn and Saturn JP isolate styles/canvas, switch variants cleanly and preserve all existing themes');
}

// Windows 3.11 loads its own isolated stylesheet, exposes scheme and wallpaper
// pickers only when active, and leaves every existing theme untouched.
{
  const SCHEME_KEY = 'savepoint-win311-scheme-v1';
  const WALLPAPER_KEY = 'savepoint-win311-wallpaper-v1';
  const test = appearanceHarness([[THEME_KEY, 'win311'], [SCHEME_KEY, '<bad>'], [WALLPAPER_KEY, '<bad>']]);
  const win311Link = test.queryAll('link[data-theme-style]').find(link => link.dataset.themes === 'win311');
  const themeSkinsLink = test.queryAll('link[data-theme-style]').find(link => link.dataset.themeStyle.startsWith('theme-skins.css'));
  const sevenLink = test.queryAll('link[data-theme-style]').find(link => link.dataset.themeStyle.startsWith('seven-themes.css'));
  const retroLink = test.queryAll('link[data-theme-style]').find(link => link.dataset.themes === 'classic classic2 classic3');
  const schemeSelect = test.query('select[data-win311-scheme]');
  const wallSelect = test.query('select[data-win311-wallpaper]');
  assert(win311Link && themeSkinsLink && sevenLink && retroLink && schemeSelect && wallSelect);
  assert.equal(test.earlyTheme, 'win311');
  assert.equal(test.earlyThemeFamily, 'additional');
  assert.equal(themeSkinsLink.href, themeSkinsLink.dataset.themeStyle);
  assert.equal(win311Link.href, win311Link.dataset.themeStyle);
  assert.equal(sevenLink.hasAttribute('href'), false, '3.11 must not load seven-themes.css');
  assert.equal(retroLink.hasAttribute('href'), false, '3.11 must not load retro.css');
  assert.equal(test.root.dataset.win311Scheme, 'default');
  assert.equal(test.root.dataset.win311Wallpaper, 'argyle');
  assert.equal(schemeSelect.closest('.win311-scheme-control').hidden, false);
  assert.equal(wallSelect.closest('.win311-wallpaper-control').hidden, false);

  schemeSelect.value = 'azure';
  test.fire(schemeSelect, 'change');
  wallSelect.value = 'tartan';
  test.fire(wallSelect, 'change');
  assert.equal(test.root.dataset.win311Scheme, 'azure');
  assert.equal(test.root.dataset.win311Wallpaper, 'tartan');
  assert.equal(test.context.localStorage.getItem(SCHEME_KEY), 'azure');
  assert.equal(test.context.localStorage.getItem(WALLPAPER_KEY), 'tartan');

  test.choose('classic');
  assert.equal(schemeSelect.closest('.win311-scheme-control').hidden, true);
  assert.equal(wallSelect.closest('.win311-wallpaper-control').hidden, true);
  schemeSelect.value = 'hotdog';
  test.fire(schemeSelect, 'change');
  assert.equal(test.context.localStorage.getItem(SCHEME_KEY), 'azure', 'Inactive 3.11 controls must not overwrite preferences');

  test.choose('win311');
  assert.equal(schemeSelect.value, 'azure');
  assert.equal(wallSelect.value, 'tartan');

  const restored = appearanceHarness([[THEME_KEY, 'win311'], [SCHEME_KEY, 'ocean'], [WALLPAPER_KEY, 'solid']]);
  assert.equal(restored.root.dataset.win311Scheme, 'ocean');
  assert.equal(restored.root.dataset.win311Wallpaper, 'solid');

  const blocked = appearanceHarness([], false, true);
  blocked.choose('win311');
  const blockedScheme = blocked.query('select[data-win311-scheme]');
  blockedScheme.value = 'hotdog';
  blocked.fire(blockedScheme, 'change');
  assert.equal(blocked.root.dataset.win311Scheme, 'hotdog');
  console.log('PASS: Windows 3.11 isolates its stylesheet, restores schemes/wallpapers and leaves existing themes untouched');
}
