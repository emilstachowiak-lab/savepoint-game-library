// Restore each supported desktop color before paint. These browser preferences are
// independent of the selected theme, animated backgrounds and collection data.
(() => {
  'use strict';
  const root = document.documentElement;
  const configurations = [
    { theme: 'dos', background: 'dosBackground', defaultColor: '#080a0a',
      key: 'savepoint-dos-classic-color-v1', property: '--dos-classic-color' },
    { theme: 'classic', background: 'classicBackground', defaultColor: '#008080',
      key: 'savepoint-classic-desktop-color-v1', property: '--classic-desktop-color' },
    { theme: 'classic2', themeBackgroundDefault: true, defaultColor: '#376f9b',
      key: 'savepoint-classic2-desktop-color-v1', property: '--classic2-desktop-color',
      customFlag: 'classic2DesktopCustomColor', derivedPrefix: 'classic2' },
    { theme: 'classic3', background: 'classic3Background', defaultColor: '#3a6ea5',
      key: 'savepoint-classic3-desktop-color-v1', property: '--classic3-desktop-color' },
    { theme: 'platinum', themeBackgroundDefault: true, defaultColor: '#858da8',
      key: 'savepoint-platinum-desktop-color-v1', property: '--platinum-desktop-color' },
    { theme: 'aqua', themeBackgroundDefault: true, defaultColor: '#198dcd',
      key: 'savepoint-aqua-desktop-color-v1', property: '--aqua-desktop-color',
      customFlag: 'aquaDesktopCustomColor', derivedPrefix: 'aqua' },
    { theme: 'bee', defaultColor: '#07486d',
      key: 'savepoint-bee-desktop-color-v1', property: '--bee-desktop-color',
      customFlag: 'beeDesktopCustomColor', derivedPrefix: 'bee' },
    { theme: 'longhorn', themeBackgroundDefault: true, defaultColor: '#0a2b61',
      key: 'savepoint-longhorn-desktop-color-v1', property: '--longhorn-desktop-color',
      customFlag: 'longhornDesktopCustomColor', derivedPrefix: 'longhorn' },
    { theme: 'win311', themeBackgroundDefault: true, background: 'win311Wallpaper', backgroundValue: 'solid',
      defaultColor: '#008080', key: 'savepoint-win311-solid-color-v1', property: '--win311-solid-color',
      customFlag: 'win311SolidCustomColor' },
    { theme: '3d', background: 'threeDBackground', backgroundValue: 'original', defaultColor: '#2d1b2a',
      key: 'savepoint-3d-background-color-v1', property: '--three-d-background-color',
      customFlag: 'threeDBackgroundCustomColor' }
  ];
  const colors = new Map();

  function normalizeColor(value) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
      ? value.toLowerCase() : null;
  }
  function derivedShade(channels, factor, white = 0) {
    return '#' + channels
      .map(channel => Math.min(255, Math.max(0, Math.round(channel * factor + 255 * white)))
        .toString(16).padStart(2, '0'))
      .join('');
  }
  function applyColor(configuration, color) {
    colors.set(configuration.theme, color);
    root.style.setProperty(configuration.property, color);
    if (configuration.customFlag) {
      root.dataset[configuration.customFlag] = String(color !== configuration.defaultColor);
    }
    if (!configuration.derivedPrefix) return;

    const channels = [1, 3, 5].map(offset => parseInt(color.slice(offset, offset + 2), 16));
    if (configuration.derivedPrefix === 'bee') {
      // Tint Bee's woven desktop without changing its gradient geometry. The
      // default uses the original stylesheet verbatim, including its exact palette.
      root.style.setProperty('--bee-desktop-shadow', derivedShade(channels, 0.86));
      root.style.setProperty('--bee-desktop-highlight', derivedShade(channels, 0.78, 0.22));
      root.style.setProperty('--bee-desktop-sheen', derivedShade(channels, 0.70, 0.30) + '22');
    } else if (configuration.derivedPrefix === 'classic2') {
      root.style.setProperty('--classic2-desktop-light', derivedShade(channels, 0.78, 0.22));
      root.style.setProperty('--classic2-desktop-dark', derivedShade(channels, 0.72));
    } else if (configuration.derivedPrefix === 'aqua') {
      root.style.setProperty('--aqua-desktop-light', derivedShade(channels, 0.65, 0.35));
      root.style.setProperty('--aqua-desktop-dark', derivedShade(channels, 0.52));
    } else if (configuration.derivedPrefix === 'longhorn') {
      root.style.setProperty('--longhorn-desktop-glow', derivedShade(channels, 0.60, 0.40));
      root.style.setProperty('--longhorn-desktop-deep', derivedShade(channels, 0.38));
    }
  }
  for (const configuration of configurations) {
    let saved = null;
    try { saved = localStorage.getItem(configuration.key); } catch {}
    const color = normalizeColor(saved) ?? configuration.defaultColor;
    applyColor(configuration, color);
  }

  function initializeColors() {
    const controls = document.getElementById('staticBackgroundColorControls');
    const picker = document.getElementById('staticBackgroundColor');
    const reset = document.getElementById('staticBackgroundColorReset');
    if (!controls || !picker || !reset) return;
    let displayedConfiguration = null;

    // The appearance attributes represent the backgrounds eligible for editing.
    function currentConfiguration() {
      return configurations.find(configuration => {
        if (root.dataset.theme !== configuration.theme) return false;
        if (configuration.themeBackgroundDefault) {
          const tb = root.dataset.themeBackground;
          if (tb && tb !== 'default') return false;
        }
        if (configuration.background && root.dataset[configuration.background] !== (configuration.backgroundValue ?? 'classic')) {
          return false;
        }
        return true;
      }) ?? null;
    }
    function render() {
      displayedConfiguration = currentConfiguration();
      controls.hidden = displayedConfiguration === null;
      picker.disabled = displayedConfiguration === null;
      if (!displayedConfiguration) { reset.disabled = true; return; }
      const color = colors.get(displayedConfiguration.theme);
      picker.value = color;
      reset.disabled = color === displayedConfiguration.defaultColor;
    }
    function editableConfiguration() {
      const current = currentConfiguration();
      // Reject events from a hidden or stale picker after a theme/background
      // change, even if a script dispatches them without a normal UI refresh.
      if (!current || current !== displayedConfiguration || controls.hidden) {
        render();
        return null;
      }
      return current;
    }
    function changeColor() {
      const configuration = editableConfiguration();
      const color = normalizeColor(picker.value);
      if (!configuration || !color) return;
      applyColor(configuration, color);
      try { localStorage.setItem(configuration.key, color); } catch {}
      render();
    }
    function resetColor() {
      const configuration = editableConfiguration();
      if (!configuration) return;
      applyColor(configuration, configuration.defaultColor);
      try { localStorage.removeItem(configuration.key); } catch {}
      // Reset becomes disabled at the default. Move its keyboard focus first
      // so the appearance menu does not interpret that as leaving the menu.
      if (document.activeElement === reset) {
        try { picker.focus({ preventScroll: true }); } catch {}
      }
      render();
    }

    picker.addEventListener('input', changeColor);
    picker.addEventListener('change', changeColor);
    reset.addEventListener('click', resetColor);
    document.addEventListener('savepoint:themechange', render);
    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initializeColors, { once: true });
  else initializeColors();
})();
