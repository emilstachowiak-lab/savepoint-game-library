// Restore appearance before the page paints. These preferences belong to the
// browser, independently of sign-in, language and the saved game collection.
(() => {
  'use strict';
  const THEME_KEY = 'savepoint-theme-v1';
  const MOTION_KEY = 'savepoint-background-motion-v1';
  const GRID_MOTION_KEY = 'savepoint-grid-background-motion-v1';
  const THREE_D_BACKGROUND_KEY = 'savepoint-3d-background-v1';
  const THREE_D_MOTION_KEY = 'savepoint-3d-background-motion-v1';
  const CLASSIC_BACKGROUND_KEY = 'savepoint-classic-background-v1';
  const CLASSIC3_BACKGROUND_KEY = 'savepoint-classic3-background-v1';
  const DOS_BACKGROUND_KEY = 'savepoint-dos-background-v1';
  const WIN311_SCHEME_KEY = 'savepoint-win311-scheme-v1';
  const WIN311_WALLPAPER_KEY = 'savepoint-win311-wallpaper-v1';
  const RENDERER_IDLE_TIMEOUT_MS = 30000;
  const root = document.documentElement;
  const macThemes = ['platinum', 'aqua', 'mountain'];
  const additionalThemes = ['liquidglass', 'oldlinux', 'ulinux', 'flinux', 'bee', 'dos', 'longhorn', 'win311'];
  const consoleThemes = {
    p1: 'P1', p2: 'P2', dream: 'Dream', gc: 'GC',
    play: 'Like to Play', x: 'X', x360: 'X360',
    saturn: 'Saturn', saturnjp: 'Saturn JP'
  };
  const consoleThemeKeys = Object.keys(consoleThemes);
  const themes = ['aero', 'luna', 'classic', 'classic2', 'classic3', ...macThemes, ...additionalThemes, ...consoleThemeKeys, '3d', 'grid'];
  const normalizeTheme = value => themes.includes(value) ? value : 'aero';
  const threeDBackgrounds = ['original', 'aero', 'aquarium', 'maze', 'pipes', 'clock', 'matrix', 'light-cycle'];
  const normalizeThreeDBackground = value => threeDBackgrounds.includes(value) ? value : 'original';
  const win311Schemes = ['default', 'azure', 'ocean', 'hotdog'];
  const normalizeWin311Scheme = value => win311Schemes.includes(value) ? value : 'default';
  const win311Wallpapers = ['argyle', 'tartan', 'solid', 'checker'];
  const normalizeWin311Wallpaper = value => win311Wallpapers.includes(value) ? value : 'argyle';
  // Blocked browser storage must not prevent appearance changes in this page.
  function readPreference(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function savePreference(key, value) {
    try { localStorage.setItem(key, value); } catch {}
  }
  let theme = normalizeTheme(readPreference(THEME_KEY));
  let classicBackground = readPreference(CLASSIC_BACKGROUND_KEY) === 'maze' ? 'maze' : 'classic';
  let classic3Background = readPreference(CLASSIC3_BACKGROUND_KEY) === 'pipes' ? 'pipes' : 'classic';
  let dosBackground = readPreference(DOS_BACKGROUND_KEY) === 'matrix' ? 'matrix' : 'classic';
  let win311Scheme = normalizeWin311Scheme(readPreference(WIN311_SCHEME_KEY));
  let win311Wallpaper = normalizeWin311Wallpaper(readPreference(WIN311_WALLPAPER_KEY));
  const savedMotion = readPreference(MOTION_KEY);
  // Follow the system motion setting until the user saves an explicit choice.
  let motionPreference = ['on', 'off'].includes(savedMotion) ? savedMotion : null;
  const savedGridMotion = readPreference(GRID_MOTION_KEY);
  let gridMotionPreference = ['on', 'off'].includes(savedGridMotion) ? savedGridMotion : null;
  let threeDBackground = normalizeThreeDBackground(readPreference(THREE_D_BACKGROUND_KEY));
  const savedThreeDMotion = readPreference(THREE_D_MOTION_KEY);
  let threeDMotionPreference = ['on', 'off'].includes(savedThreeDMotion) ? savedThreeDMotion : null;
  let aquariumStyleFailed = false;
  let reducedMotion = null;
  try { reducedMotion = matchMedia('(prefers-reduced-motion: reduce)'); } catch {}
  const motionEnabled = (preference = motionPreference) => preference === null
    ? reducedMotion?.matches !== true
    : preference === 'on';
  const gridMotionEnabled = () => motionEnabled(gridMotionPreference);
  const usesThreeDBackground = () => theme === '3d' && threeDBackground !== 'original';
  function currentMotionEnabled() {
    if (theme === 'grid') return gridMotionEnabled();
    if (usesThreeDBackground()) return motionEnabled(threeDMotionPreference);
    return motionEnabled();
  }
  function setThemeAttributes(displayedThreeD = threeDBackground) {
    root.dataset.theme = theme;
    root.dataset.threeDBackground = displayedThreeD;
    // The two families share component styles. Their palettes still match
    // individual theme keys and override the common styles in document order.
    if (additionalThemes.includes(theme)) root.dataset.themeFamily = 'additional';
    else if (consoleThemeKeys.includes(theme)) root.dataset.themeFamily = 'console';
    else root.removeAttribute('data-theme-family');
  }

  setThemeAttributes();
  root.dataset.backgroundMotion = currentMotionEnabled() ? 'on' : 'off';
  root.dataset.classicBackground = classicBackground;
  root.dataset.classic3Background = classic3Background;
  root.dataset.dosBackground = dosBackground;
  root.dataset.win311Scheme = win311Scheme;
  root.dataset.win311Wallpaper = win311Wallpaper;
  // The script element supplies the versioned URLs for optional backgrounds.
  const backgroundScripts = document.currentScript?.dataset ?? {};
  const themeStyles = Array.from(document.querySelectorAll('link[data-theme-style]'));
  const aquariumStyle = themeStyles.find(link => link.getAttribute('data-3d-background-style') === 'aquarium');
  const usesThreeDAquarium = () => theme === '3d' && threeDBackground === 'aquarium';

  let failedTheme = '';
  let autoRetried = false;
  let stylesheetRetry;
  let refreshOnFailure;
  let onAquariumStyleLoad;
  let onAquariumStyleError;

  function retryThemeStyle(manual = false) {
    clearTimeout(stylesheetRetry);
    stylesheetRetry = null;
    if (manual) autoRetried = false;
    if (!failedTheme) return;
    theme = failedTheme;
    failedTheme = '';
    if (refreshOnFailure) refreshOnFailure();
    else {
      setThemeAttributes();
      loadThemeStyles();
    }
  }

  function loadThemeStyles(initial = false) {
    // Leave the links in document order so theme overrides use the same cascade.
    for (const link of themeStyles) {
      const neededForThreeD = link === aquariumStyle && usesThreeDAquarium() && !aquariumStyleFailed;
      if (!link.hasAttribute('href') && (link.dataset.themes.split(' ').includes(theme) || neededForThreeD)) {
        if (initial) link.setAttribute('blocking', 'render');
        link.href = link.dataset.themeStyle;
      }
    }
  }

  for (const link of themeStyles) {
    link.addEventListener('error', () => {
      link.removeAttribute('href');
      link.removeAttribute('blocking');
      if (link === aquariumStyle && usesThreeDAquarium()) {
        aquariumStyleFailed = true;
        onAquariumStyleError?.();
        return;
      }
      // Ignore a late failure for another theme or an optional 3D background.
      if (!link.dataset.themes.split(' ').includes(theme)) return;
      failedTheme = theme;
      theme = 'aero';
      setThemeAttributes();
      refreshOnFailure?.();
      // Leave the saved preference intact. A transient failure gets one
      // automatic retry, then the explicit retry button or online event.
      if (!autoRetried && !stylesheetRetry) {
        autoRetried = true;
        stylesheetRetry = setTimeout(() => retryThemeStyle(false), 2000);
      }
    });
  }
  aquariumStyle?.addEventListener('load', () => {
    aquariumStyleFailed = false;
    onAquariumStyleLoad?.();
  });
  loadThemeStyles(true);

  function initializeAppearance() {
    const themeControls = document.querySelectorAll('[data-ui-theme]');
    const macCaptions = document.querySelectorAll('.mac-window-caption');
    const additionalCaptions = document.querySelectorAll('.skin-window-caption');
    const consoleElements = document.querySelectorAll('.console-atmosphere, .console-window-caption, .console-navigation');
    const consoleNames = document.querySelectorAll('[data-console-theme-name]');
    const motionControls = document.querySelectorAll('input[data-background-motion]');
    const threeDControls = document.querySelectorAll('select[data-3d-background]');
    const threeDStatuses = document.querySelectorAll('[data-3d-background-status]');
    const mazeControls = document.querySelectorAll('select[data-classic-background]');
    const mazeStatuses = document.querySelectorAll('[data-maze-status]');
    const pipesControls = document.querySelectorAll('select[data-classic3-background]');
    const pipesStatuses = document.querySelectorAll('[data-pipes-status]');
    const dosControls = document.querySelectorAll('select[data-dos-background]');
    const matrixStatuses = document.querySelectorAll('[data-matrix-status]');
    const win311SchemeControls = document.querySelectorAll('select[data-win311-scheme]');
    const win311WallpaperControls = document.querySelectorAll('select[data-win311-wallpaper]');
    const aquarium = document.getElementById('aquariumBackground');
    const reef = aquarium?.querySelector('.luna-reef');
    const colorControl = document.getElementById('backgroundColorControl');
    const mazeStage = document.getElementById('mazeBackground');
    const mazeCanvas = document.getElementById('mazeCanvas');
    const pipesStage = document.getElementById('pipesBackground');
    const pipesCanvas = document.getElementById('pipesCanvas');
    const p2Stage = document.getElementById('p2ClockBackground');
    const p2Canvas = document.getElementById('p2ClockCanvas');
    const saturnStage = document.getElementById('saturnOrbitBackground');
    const saturnCanvas = document.getElementById('saturnOrbitCanvas');
    const matrixStage = document.getElementById('matrixBackground');
    const matrixCanvas = document.getElementById('matrixCanvas');
    let pageSuspended = false;
    let disposed = false;
    let lightCycleWatchingViewport = false;
    let threeDScene = null;
    let threeDLoading = false;
    let threeDModuleFailed = false;
    let failedThreeDSelection = aquariumStyleFailed && usesThreeDAquarium() ? 'aquarium' : '';

    const maze = createCanvasBackground(mazeStage, mazeCanvas, 'SavepointMaze', backgroundScripts.maze);
    const pipes = createCanvasBackground(pipesStage, pipesCanvas, 'SavepointPipes', backgroundScripts.pipes);
    const p2Clock = createCanvasBackground(
      p2Stage, p2Canvas, 'SavepointP2Clock', backgroundScripts.p2,
      (renderer, active, playing) => {
        // Pausing smooth motion keeps the clock current at one hertz.
        // Hidden pages and other themes stop its work entirely.
        renderer.setState({ active: active && document.hidden !== true && !pageSuspended, playing });
      }
    );
    const saturnOrbit = createCanvasBackground(
      saturnStage, saturnCanvas, 'SavepointSaturn', backgroundScripts.saturn,
      (renderer, active, playing) => {
        renderer.setState({
          active: active && document.hidden !== true && !pageSuspended,
          playing,
          variant: theme === 'saturnjp' ? 'jp' : 'bios'
        });
      }
    );
    const matrix = createCanvasBackground(matrixStage, matrixCanvas, 'SavepointMatrix', backgroundScripts.matrix);
    const lightCycle = createCanvasBackground(
      document.getElementById('lightCycleBackground'),
      document.getElementById('lightCycleCanvas'),
      'SavepointLightCycle', backgroundScripts.lightCycle
    );
    const backgrounds = [maze, pipes, p2Clock, saturnOrbit, matrix, lightCycle];

    function watchLightCycleViewport(active) {
      if (lightCycleWatchingViewport === active) return;
      lightCycleWatchingViewport = active;
      lightCycle.observe(active);
      if (active) addEventListener('resize', lightCycle.resize);
      else removeEventListener('resize', lightCycle.resize);
    }

    function updateThreeDStatus() {
      for (const status of threeDStatuses) {
        status.hidden = !usesThreeDBackground() || failedThreeDSelection !== threeDBackground;
      }
    }

    function reportThreeDFailure(selection) {
      if (!usesThreeDBackground() || selection !== threeDBackground) return;
      const changed = failedThreeDSelection !== selection;
      failedThreeDSelection = selection;
      updateThreeDStatus();
      if (changed) Promise.resolve().then(refresh);
    }

    function retryThreeDBackground() {
      failedThreeDSelection = '';
      threeDModuleFailed = false;
      aquariumStyleFailed = false;
      threeDScene?.retry();
    }

    function updateThreeDBackground(playing) {
      const selection = usesThreeDBackground() && failedThreeDSelection !== threeDBackground ? threeDBackground : 'original';
      if (selection !== 'original' && !threeDScene && !threeDLoading && !threeDModuleFailed) {
        threeDLoading = true;
        import('./theme-3d-backgrounds.mjs?v=20261223-audit-fixes').then(module => {
          if (disposed) return;
          threeDScene = module.createThreeDBackground({
            stage: document.getElementById('threeDBackground'),
            aquarium,
            scripts: backgroundScripts,
            getAeroColor: () => document.getElementById('backgroundColor')?.value,
            onFailure: reportThreeDFailure
          });
        }).catch(() => {
          threeDModuleFailed = true;
          if (!disposed) reportThreeDFailure(threeDBackground);
        }).finally(() => {
          threeDLoading = false;
          if (!disposed && usesThreeDBackground()) refresh();
        });
      }
      threeDScene?.setState({
        selection: selection === 'aquarium' && !aquariumStyle?.sheet ? 'original' : selection,
        visible: document.hidden !== true && !pageSuspended,
        playing
      });
    }

    function updateAnimation(renderer, active, playing) {
      renderer.setPlaying(active && playing && document.hidden !== true && !pageSuspended);
    }

    function createCanvasBackground(stage, canvas, factoryName, scriptUrl, updateRenderer = updateAnimation) {
      let renderer = null;
      let failed = false;
      let observer = null;
      let script = null;
      let downloadFailed = false;
      let idleTimer = null;

      function onFailure() {
        failed = true;
        // A factory or draw can report failure synchronously. Let it return
        // before refreshing the fallback, and keep the saved background choice.
        Promise.resolve().then(refresh);
      }

      function destroyRenderer() {
        clearTimeout(idleTimer);
        idleTimer = null;
        renderer?.destroy();
        renderer = null;
      }

      // While the script loads, keep the chosen background and hide its canvas.
      // Only an actual failure marks the option unavailable and shows a fallback.
      function prepare(requested) {
        if (requested && !failed && !downloadFailed && !window[factoryName] && scriptUrl) {
          if (!script) {
            script = document.createElement('script');
            script.dataset.savepointScriptState = 'loading';
            script.src = scriptUrl;
            script.addEventListener('load', () => {
              if (window[factoryName]) {
                script.dataset.savepointScriptState = 'loaded';
                refresh();
              } else {
                script?.remove();
                script = null;
                onFailure();
              }
            }, { once: true });
            script.addEventListener('error', () => {
              script?.remove();
              script = null;
              downloadFailed = true;
              refresh();
            }, { once: true });
            document.head.append(script);
          }
          return false;
        }
        const available = requested && !failed && !downloadFailed;
        if (stage) stage.hidden = !available;
        if (available && !renderer) {
          try {
            renderer = window[factoryName]?.create(canvas, onFailure) ?? null;
          } catch {
            failed = true;
          }
          if (!renderer) failed = true;
        }
        if (failed && renderer) destroyRenderer();
        return available && !failed;
      }

      function resize() {
        if (!disposed && stage && !stage.hidden) renderer?.resize();
      }

      function update(active, playing) {
        if (stage) stage.hidden = !active;
        resize();
        if (renderer === null) return;
        updateRenderer(renderer, active, playing);
        if (active && idleTimer !== null) {
          clearTimeout(idleTimer);
          idleTimer = null;
        } else if (!active && idleTimer === null) {
          // A quick switch can reuse the scene. Release large inactive bitmaps
          // after a short grace period, regardless of the motion setting.
          idleTimer = setTimeout(destroyRenderer, RENDERER_IDLE_TIMEOUT_MS);
        }
      }

      function observe(active = true) {
        if (!active) {
          observer?.disconnect();
          observer = null;
        } else if (!observer && stage && typeof ResizeObserver === 'function') {
          observer = new ResizeObserver(resize);
          observer.observe(stage);
        }
      }

      function dispose() {
        observe(false);
        destroyRenderer();
      }

      return { prepare, resize, update, observe, dispose,
        retryDownload() { downloadFailed = false; },
        get failed() { return failed || downloadFailed; },
        get rendererFailed() { return failed; },
      };
    }

    function updateThemeControls(playing, displayedClassic, displayedClassic3, displayedDos, displayedThreeD) {
      setThemeAttributes(displayedThreeD);
      root.dataset.backgroundMotion = playing ? 'on' : 'off';
      root.dataset.classicBackground = displayedClassic;
      root.dataset.classic3Background = displayedClassic3;
      root.dataset.dosBackground = displayedDos;
      root.dataset.win311Scheme = win311Scheme;
      root.dataset.win311Wallpaper = win311Wallpaper;
      for (const control of themeControls) control.value = theme;
      const warning = document.getElementById('themeLoadWarning');
      if (warning) warning.hidden = !failedTheme;
      // Decorative Mac captions never participate in the existing theme layouts.
      for (const caption of macCaptions) caption.hidden = !macThemes.includes(theme);
      // Each caption belongs exclusively to its own group of optional skins.
      for (const caption of additionalCaptions) caption.hidden = !additionalThemes.includes(theme);
      // Console decoration and shortcuts stay out of all existing themes.
      const isConsoleTheme = consoleThemeKeys.includes(theme);
      for (const element of consoleElements) element.hidden = !isConsoleTheme;
      for (const name of consoleNames) name.textContent = consoleThemes[theme] || '';
    }

    function updateBackgroundPicker({ controls, statuses, themeKey, option, saved, displayed, background }) {
      const active = theme === themeKey;
      for (const control of controls) {
        control.value = displayed;
        control.querySelector(`option[value="${option}"]`).disabled = background.rendererFailed;
        const label = control.closest(`.${themeKey}-background-control`);
        if (label) label.hidden = !active;
      }
      for (const status of statuses) status.hidden = !(active && saved === option && background.failed);
    }

    function updateMotionControls(playing, hasAnimatedDesktop) {
      for (const control of motionControls) {
        control.checked = playing;
        const label = control.closest('.background-motion-control');
        if (label) label.hidden = theme !== 'aero' && theme !== 'luna' && !hasAnimatedDesktop;
      }
    }

    function updateAquarium(playing) {
      if (!aquarium) return;
      aquarium.hidden = theme !== 'luna';
      aquarium.dataset.playing = String(theme === 'luna' && playing
        && document.hidden !== true && !pageSuspended);
      // Aero never downloads the optional aquarium artwork. The blue water
      // remains visible while the image loads or when it is unavailable.
      if (theme === 'luna' && reef && !reef.hasAttribute('src')) reef.src = reef.dataset.src;
    }

    function refresh() {
      if (disposed) return;
      loadThemeStyles();
      const playing = motionEnabled();

      // Prepare the canvases before publishing a background or its fallback.
      const activeMatrix = matrix.prepare(theme === 'dos' && dosBackground === 'matrix');
      const displayedDos = matrix.failed ? 'classic' : dosBackground;
      const activeP2 = p2Clock.prepare(theme === 'p2');
      const activeSaturn = saturnOrbit.prepare(theme === 'saturn' || theme === 'saturnjp');
      const activeMaze = maze.prepare(theme === 'classic' && classicBackground === 'maze');
      const displayedClassic = maze.failed ? 'classic' : classicBackground;
      const activePipes = pipes.prepare(theme === 'classic3' && classic3Background === 'pipes');
      const displayedClassic3 = pipes.failed ? 'classic' : classic3Background;
      const activeLightCycle = lightCycle.prepare(theme === 'grid');
      const gridPlaying = gridMotionEnabled();
      const currentMotion = currentMotionEnabled();

      const activeThreeDBackground = usesThreeDBackground() && failedThreeDSelection !== threeDBackground;
      const displayedThreeD = activeThreeDBackground ? threeDBackground : 'original';

      updateThemeControls(currentMotion, displayedClassic, displayedClassic3, displayedDos, displayedThreeD);
      updateBackgroundPicker({ controls: mazeControls, statuses: mazeStatuses, themeKey: 'classic',
        option: 'maze', saved: classicBackground, displayed: displayedClassic, background: maze });
      updateBackgroundPicker({ controls: pipesControls, statuses: pipesStatuses, themeKey: 'classic3',
        option: 'pipes', saved: classic3Background, displayed: displayedClassic3, background: pipes });
      updateBackgroundPicker({ controls: dosControls, statuses: matrixStatuses, themeKey: 'dos',
        option: 'matrix', saved: dosBackground, displayed: displayedDos, background: matrix });
      for (const control of win311SchemeControls) {
        control.value = win311Scheme;
        const label = control.closest('.win311-scheme-control');
        if (label) label.hidden = theme !== 'win311';
      }
      for (const control of win311WallpaperControls) {
        control.value = win311Wallpaper;
        const label = control.closest('.win311-wallpaper-control');
        if (label) label.hidden = theme !== 'win311';
      }
      for (const control of threeDControls) {
        control.value = displayedThreeD;
        const label = control.closest('.three-d-background-control');
        if (label) label.hidden = theme !== '3d';
      }
      updateThreeDStatus();
      updateMotionControls(currentMotion,
        activePipes || activeMaze || activeP2 || activeSaturn || activeMatrix || activeLightCycle || activeThreeDBackground);
      // This controller owns only Aero's original picker. The shared static
      // desktop color/reset controls are owned by static-background-colors.js.
      if (colorControl) colorControl.hidden = theme !== 'aero';
      updateAquarium(playing);

      maze.update(activeMaze, playing);
      pipes.update(activePipes, playing);
      p2Clock.update(activeP2, playing);
      saturnOrbit.update(activeSaturn, playing);
      matrix.update(activeMatrix, playing);
      lightCycle.update(activeLightCycle, gridPlaying);
      watchLightCycleViewport(activeLightCycle);
      updateThreeDBackground(currentMotion);
      document.dispatchEvent(new Event('savepoint:themechange'));
    }

    refreshOnFailure = refresh;
    onAquariumStyleLoad = () => {
      if (usesThreeDAquarium()) {
        failedThreeDSelection = '';
        refresh();
      }
    };
    onAquariumStyleError = () => {
      reportThreeDFailure('aquarium');
    };
    document.getElementById('retryThemeStyle')?.addEventListener('click', () => retryThemeStyle(true));
    for (const control of themeControls) {
      control.addEventListener('change', () => {
        clearTimeout(stylesheetRetry);
        stylesheetRetry = null;
        autoRetried = false;
        failedTheme = '';
        theme = normalizeTheme(control.value);
        savePreference(THEME_KEY, theme);
        for (const background of backgrounds) background.retryDownload();
        if (theme === '3d') retryThreeDBackground();
        refresh();
      });
    }
    for (const control of threeDControls) {
      control.addEventListener('change', () => {
        if (theme !== '3d') return;
        threeDBackground = normalizeThreeDBackground(control.value);
        savePreference(THREE_D_BACKGROUND_KEY, threeDBackground);
        retryThreeDBackground();
        refresh();
      });
    }
    // These console-style controls reuse the collection's existing actions.
    // They neither submit data nor change authentication or saved game records.
    for (const control of document.querySelectorAll('[data-console-action]')) {
      control.addEventListener('click', () => {
        if (!consoleThemeKeys.includes(theme)) return;
        if (control.dataset.consoleAction === 'library') {
          document.getElementById('grid')?.scrollIntoView({ block: 'nearest' });
        } else if (control.dataset.consoleAction === 'search') {
          const search = document.getElementById('search');
          search?.scrollIntoView({ block: 'center' });
          search?.focus({ preventScroll: true });
        } else if (control.dataset.consoleAction === 'add') {
          document.getElementById('addBtn')?.click();
        }
      });
    }
    for (const control of motionControls) {
      control.addEventListener('change', () => {
        const selection = control.checked ? 'on' : 'off';
        if (theme === 'grid') {
          gridMotionPreference = selection;
          savePreference(GRID_MOTION_KEY, selection);
        } else if (theme === '3d') {
          threeDMotionPreference = selection;
          savePreference(THREE_D_MOTION_KEY, selection);
        } else {
          motionPreference = selection;
          savePreference(MOTION_KEY, selection);
        }
        refresh();
      });
    }
    for (const control of mazeControls) {
      control.addEventListener('change', () => {
        classicBackground = control.value === 'maze' ? 'maze' : 'classic';
        savePreference(CLASSIC_BACKGROUND_KEY, classicBackground);
        maze.retryDownload();
        refresh();
      });
    }
    for (const control of pipesControls) {
      control.addEventListener('change', () => {
        classic3Background = control.value === 'pipes' ? 'pipes' : 'classic';
        savePreference(CLASSIC3_BACKGROUND_KEY, classic3Background);
        pipes.retryDownload();
        refresh();
      });
    }
    for (const control of dosControls) {
      control.addEventListener('change', () => {
        dosBackground = control.value === 'matrix' ? 'matrix' : 'classic';
        savePreference(DOS_BACKGROUND_KEY, dosBackground);
        matrix.retryDownload();
        refresh();
      });
    }
    for (const control of win311SchemeControls) {
      control.addEventListener('change', () => {
        if (theme !== 'win311') return;
        win311Scheme = normalizeWin311Scheme(control.value);
        savePreference(WIN311_SCHEME_KEY, win311Scheme);
        refresh();
      });
    }
    for (const control of win311WallpaperControls) {
      control.addEventListener('change', () => {
        if (theme !== 'win311') return;
        win311Wallpaper = normalizeWin311Wallpaper(control.value);
        savePreference(WIN311_WALLPAPER_KEY, win311Wallpaper);
        refresh();
      });
    }
    document.addEventListener('visibilitychange', refresh);
    addEventListener('online', () => {
      retryThemeStyle(true);
      for (const background of backgrounds) background.retryDownload();
      if (theme === '3d') retryThreeDBackground();
      refresh();
    });
    // BFCache keeps paused renderers for pageshow; a final departure releases
    // their observers, animation frames and bitmap memory instead.
    addEventListener('pagehide', event => {
      pageSuspended = true;
      refresh();
      if (!event.persisted) {
        disposed = true;
        watchLightCycleViewport(false);
        for (const background of backgrounds) background.dispose();
        threeDScene?.destroy();
      }
    });
    addEventListener('pageshow', () => { pageSuspended = false; refresh(); });
    if (typeof reducedMotion?.addEventListener === 'function') reducedMotion.addEventListener('change', refresh);
    else reducedMotion?.addListener?.(refresh);
    maze.observe();
    pipes.observe();
    addEventListener('resize', maze.resize);
    addEventListener('resize', pipes.resize);
    p2Clock.observe();
    addEventListener('resize', p2Clock.resize);
    saturnOrbit.observe();
    addEventListener('resize', saturnOrbit.resize);
    matrix.observe();
    addEventListener('resize', matrix.resize);
    refresh();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initializeAppearance, { once: true });
  else initializeAppearance();
})();
