// Optional DOS desktop: locally drawn falling code with CRT phosphor glow,
// selectable phosphor tones and periodic column glitch pulses.
// Loading the module allocates no bitmap and schedules no animation.
(() => {
  'use strict';

  function parseHexRgb(hex) {
    if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
    const value = parseInt(hex.slice(1), 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  }

  function resolvePalette(tone, customHex) {
    if (tone === 'amber') {
      return {
        headBright: '#fff4d1',
        headDim: '#e2a94b',
        glow: 'rgba(255,196,76,0.72)',
        base: [38, 22, 4],
        span: [212, 138, 24]
      };
    }
    if (tone === 'custom') {
      const rgb = parseHexRgb(customHex);
      if (rgb) {
        const peak = Math.max(rgb[0], rgb[1], rgb[2]);
        // Keep near-black custom picks visible as cool phosphor cyan-green.
        const boost = peak < 72 ? [54, 214, 178] : rgb.map(channel => Math.min(255, Math.round(channel * (225 / peak))));
        const head = boost.map(channel => Math.min(255, Math.round(channel * 0.45 + 140)));
        const dim = boost.map(channel => Math.min(255, Math.round(channel * 0.72 + 42)));
        return {
          headBright: `rgb(${head[0]},${head[1]},${head[2]})`,
          headDim: `rgb(${dim[0]},${dim[1]},${dim[2]})`,
          glow: `rgba(${boost[0]},${boost[1]},${boost[2]},0.7)`,
          base: boost.map(channel => Math.round(channel * 0.14)),
          span: boost.map(channel => Math.round(channel * 0.82))
        };
      }
    }
    return {
      headBright: '#d8ffdf',
      headDim: '#79d994',
      glow: 'rgba(92,255,148,0.68)',
      base: [8, 40, 14],
      span: [13, 194, 49]
    };
  }

  function createMatrixBackground(canvas, onFailure) {
    const glyphs = Array.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン<>+=:*');
    const layers = [
      { size: 13, brightness: 0.30, speed: 3.5, limit: 84 },
      { size: 16, brightness: 0.62, speed: 5.0, limit: 72 },
      { size: 20, brightness: 1.00, speed: 6.5, limit: 60 }
    ];
    let context = null;
    let streams = [];
    let width = 0;
    let height = 0;
    let ratio = 1;
    let elapsed = 0;
    let lastTimestamp = null;
    let lastPaint = -Infinity;
    let frame = null;
    let playing = false;
    let disposed = false;
    let failed = false;
    let failureReported = false;
    let explicitTone = null;
    let explicitCustomColor = null;

    function currentPalette() {
      let tone = explicitTone;
      let customHex = explicitCustomColor;
      try {
        const rootEl = typeof document !== 'undefined' ? document.documentElement : null;
        if (!tone) tone = rootEl?.dataset?.matrixTone || 'green';
        if (!customHex && tone === 'custom' && rootEl?.style) {
          customHex = rootEl.style.getPropertyValue?.('--dos-classic-color')?.trim() || rootEl.style['--dos-classic-color'] || '';
        }
      } catch {}
      return resolvePalette(tone || 'green', customHex);
    }

    function releaseBitmap() {
      try { if (canvas) canvas.width = canvas.height = 1; } catch {}
    }
    function stop() {
      playing = false;
      lastTimestamp = null;
      if (frame !== null) {
        try { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame); } catch {}
        frame = null;
      }
    }
    function fail() {
      if (disposed || failed) return;
      failed = true;
      stop();
      streams = [];
      releaseBitmap();
      if (!failureReported) {
        failureReported = true;
        try { if (typeof onFailure === 'function') onFailure(); } catch {}
      }
    }

    // A stable hash gives each column its own depth, length, speed and symbols.
    // Glyph changes depend on scene time, so pausing freezes the complete frame.
    function hash(a, b = 0) {
      let value = Math.imul(a + 1, 374761393) ^ Math.imul(b + 7, 668265263);
      value = Math.imul(value ^ (value >>> 13), 1274126177);
      return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
    }
    // Reuse each column's normalized cycle position when the desktop resizes;
    // changing its row count must not restart the falling-code sequence.
    function makeStreams() {
      const previous = new Map(streams.map(stream => [stream.key, stream]));
      const scale = Math.max(0.9, Math.min(width / 1280, height / 720));
      streams = [];
      layers.forEach((layer, depth) => {
        const size = layer.size * scale;
        const count = Math.min(layer.limit, Math.max(1, Math.ceil(width / (size * 0.94))));
        const spacing = width / count;
        for (let column = 0; column < count; column += 1) {
          const key = depth * 1000 + column;
          const old = previous.get(key);
          const length = 12 + Math.floor(hash(key, 1) * 31);
          streams.push({
            key, depth, size, x: (column + 0.5) * spacing,
            brightness: layer.brightness * (0.72 + hash(key, 2) * 0.28),
            speed: layer.speed * (0.65 + hash(key, 3) * 1.05),
            length, rows: height / size,
            gap: 4 + hash(key, 4) * 12,
            phase: old?.phase ?? hash(key, 5),
            mutationRate: 2.5 + hash(key, 6) * 4.5,
            pulsePeriod: 5.5 + hash(key, 9) * 9
          });
        }
      });
    }

    function advance(delta) {
      elapsed += delta;
      for (const stream of streams) {
        const cycle = stream.rows + stream.length + stream.gap;
        stream.phase = (stream.phase + delta * stream.speed / cycle) % 1;
      }
    }
    function render() {
      if (disposed || failed || width < 1 || height < 1) return;
      const palette = currentPalette();
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.globalAlpha = 1;
      context.shadowBlur = 0;
      context.fillStyle = '#000000';
      context.fillRect(0, 0, width, height);
      context.textAlign = 'center';
      context.textBaseline = 'middle';

      // Draw complete tails instead of accumulating transparent frames. This
      // keeps resize, pause and low frame rates from changing the fade profile.
      for (const stream of streams) {
        const head = stream.phase * (stream.rows + stream.length + stream.gap) - stream.gap;
        // Periodic foreground glitch pulse brightens selected columns briefly.
        const pulseWindow = stream.depth === 2 ? ((elapsed + stream.key * 0.37) % stream.pulsePeriod) : 99;
        const pulseBoost = pulseWindow < 0.65 ? (1 - pulseWindow / 0.65) : 0;
        const mutation = Math.floor(elapsed * (stream.mutationRate + pulseBoost * 6));
        context.font = `${stream.size}px "Courier New", "Noto Sans Mono", monospace`;
        for (let tail = stream.length - 1; tail >= 0; tail -= 1) {
          const y = (head - tail) * stream.size;
          if (y < -stream.size || y > height + stream.size) continue;
          const fade = Math.pow(1 - tail / stream.length, 1.65);
          const shimmer = 0.55 + hash(stream.key + tail * 17, 8) * 0.45;
          const brightness = Math.min(1.35, stream.brightness * fade * shimmer * (1 + pulseBoost * 0.48));
          const isForegroundHead = tail === 0 && stream.brightness > 0.6;
          if (tail === 0) {
            context.fillStyle = isForegroundHead ? palette.headBright : palette.headDim;
            context.globalAlpha = Math.min(1, stream.brightness + 0.14 + pulseBoost * 0.12);
            if (isForegroundHead) {
              context.shadowColor = palette.glow;
              context.shadowBlur = Math.round(stream.size * (0.45 + pulseBoost * 0.35));
            }
          } else {
            const r = Math.min(255, Math.round(palette.base[0] + brightness * palette.span[0]));
            const g = Math.min(255, Math.round(palette.base[1] + brightness * palette.span[1]));
            const b = Math.min(255, Math.round(palette.base[2] + brightness * palette.span[2]));
            context.fillStyle = `rgb(${r},${g},${b})`;
            context.globalAlpha = 1;
          }
          const character = glyphs[Math.floor(hash(stream.key + tail * 71, mutation) * glyphs.length)];
          context.fillText(character, stream.x, y);
          if (isForegroundHead) context.shadowBlur = 0;
        }
      }
      context.shadowBlur = 0;
      context.globalAlpha = 1;
    }

    // The first resumed frame advances by zero; time spent in another theme or
    // a hidden tab never becomes a jump. Expensive text paints are capped at 24fps.
    function tick(timestamp) {
      frame = null;
      if (!playing || disposed || failed) return;
      try {
        const delta = lastTimestamp === null ? 0
          : Math.min(0.08, Math.max(0, (timestamp - lastTimestamp) / 1000));
        lastTimestamp = timestamp;
        advance(delta);
        if (elapsed - lastPaint >= 1 / 24) {
          render();
          lastPaint = elapsed;
        }
        frame = requestAnimationFrame(tick);
      } catch { fail(); }
    }
    function setPlaying(value) {
      if (disposed || failed) return;
      const next = Boolean(value);
      if (next === playing) return;
      if (!next) { stop(); return; }
      playing = true;
      lastTimestamp = null;
      lastPaint = -Infinity;
      try { frame = requestAnimationFrame(tick); } catch { fail(); }
    }
    function setTone(tone, customColor) {
      if (disposed || failed) return;
      const nextTone = tone || null;
      const nextCustom = customColor || null;
      if (nextTone === explicitTone && nextCustom === explicitCustomColor) return;
      explicitTone = nextTone;
      explicitCustomColor = nextCustom;
      try { render(); } catch { fail(); }
    }
    function resize() {
      if (disposed || failed) return false;
      try {
        const rectangle = canvas.getBoundingClientRect();
        const sourceWidth = Number(rectangle.width);
        const sourceHeight = Number(rectangle.height);
        if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight)) {
          throw new Error('Matrix desktop dimensions must be finite.');
        }
        // A newly selected theme can still be hidden during this refresh. Wait
        // for its visible resize without treating a zero-sized stage as failure.
        if (sourceWidth < 1 || sourceHeight < 1) return true;
        const nextWidth = Math.min(16384, sourceWidth);
        const nextHeight = Math.min(16384, sourceHeight);
        const dpr = Number(window.devicePixelRatio) || 1;
        // Text positions use logical pixels; backing density bounds bitmap
        // memory independently of the layer limits that bound glyph work.
        const nextRatio = Math.min(Math.max(0.1, dpr), 1.5,
          Math.sqrt(1400000 / (nextWidth * nextHeight)));
        if (width === nextWidth && height === nextHeight && ratio === nextRatio) return true;
        width = nextWidth;
        height = nextHeight;
        ratio = nextRatio;
        canvas.width = Math.max(1, Math.floor(width * ratio));
        canvas.height = Math.max(1, Math.floor(height * ratio));
        makeStreams();
        render();
        return true;
      } catch { fail(); return false; }
    }
    const onContextLost = () => fail();
    function destroy() {
      if (disposed) return;
      stop();
      disposed = true;
      canvas?.removeEventListener?.('contextlost', onContextLost);
      streams = [];
      context = null;
      releaseBitmap();
    }

    try { context = canvas?.getContext('2d', { alpha: false }); } catch {}
    if (!context) { fail(); return null; }
    canvas?.addEventListener?.('contextlost', onContextLost);
    if (!resize()) {
      canvas?.removeEventListener?.('contextlost', onContextLost);
      return null;
    }
    return { resize, setPlaying, setTone, destroy };
  }

  window.SavepointMatrix = Object.freeze({ create: createMatrixBackground });
})();
