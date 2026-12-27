// Optional Sega Saturn desktop atmosphere: locally drawn 3D parallax starfield,
// translucent ringed planet (BIOS) and technical CAD counter-rings (JP).
// Loading this module allocates no bitmap and schedules no animation.
(() => {
  'use strict';

  function createSaturnBackground(canvas, onFailure) {
    const TAU = Math.PI * 2;
    const FRAME_INTERVAL_MS = 1000 / 30;
    const stars = Array.from({ length: 120 }, (_, index) => {
      const layer = index % 3 === 0 ? 1.45 : index % 3 === 1 ? 0.85 : 0.42;
      return {
        x: ((index * 197 + 31) % 1000) / 1000,
        y: ((index * 353 + 73) % 1000) / 1000,
        depth: layer,
        size: 0.9 + layer * 0.95,
        speed: (0.004 + (index % 5) * 0.0018) * layer,
        phase: index * 0.73,
        warm: index % 4 === 0
      };
    });

    let context = null;
    let width = 0;
    let height = 0;
    let ratio = 1;
    let elapsed = 4.2;
    let lastTimestamp = null;
    let lastPaint = -Infinity;
    let frame = null;
    let active = false;
    let playing = false;
    let variant = 'bios';
    let disposed = false;
    let failed = false;
    let failureReported = false;

    function releaseBitmap() {
      try { if (canvas) canvas.width = canvas.height = 1; } catch {}
    }

    function stop() {
      lastTimestamp = null;
      if (frame !== null) {
        try { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame); } catch {}
        frame = null;
      }
    }

    function fail() {
      if (disposed || failed) return;
      failed = true;
      active = false;
      playing = false;
      stop();
      releaseBitmap();
      if (!failureReported) {
        failureReported = true;
        try { if (typeof onFailure === 'function') onFailure(); } catch {}
      }
    }

    function render() {
      if (disposed || failed || !context || width < 1 || height < 1) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.globalAlpha = 1;
      context.clearRect(0, 0, width, height);

      if (variant === 'jp') {
        // Cool gray Japanese Model 1 technical CAD blueprint + counter-orbiting rings.
        const bg = context.createRadialGradient(
          width * 0.25, height * 0.15, 16,
          width * 0.25, height * 0.15, Math.max(width, height) * 0.85
        );
        bg.addColorStop(0, '#a4b0bf');
        bg.addColorStop(0.6, '#7d8999');
        bg.addColorStop(1, '#6c788a');
        context.fillStyle = bg;
        context.fillRect(0, 0, width, height);

        // Subtle engineering CAD grid lines and crosshair calibration ticks.
        const step = Math.max(44, Math.min(72, Math.round(width / 22)));
        context.strokeStyle = 'rgba(22, 46, 84, 0.085)';
        context.lineWidth = 1;
        context.beginPath();
        for (let x = step; x < width; x += step) {
          context.moveTo(x, 0);
          context.lineTo(x, height);
        }
        for (let y = step; y < height; y += step) {
          context.moveTo(0, y);
          context.lineTo(width, y);
        }
        context.stroke();

        context.strokeStyle = 'rgba(24, 91, 209, 0.20)';
        context.beginPath();
        for (let x = step * 2; x < width; x += step * 4) {
          for (let y = step * 2; y < height; y += step * 3) {
            context.moveTo(x - 5, y);
            context.lineTo(x + 5, y);
            context.moveTo(x, y - 5);
            context.lineTo(x, y + 5);
          }
        }
        context.stroke();

        const rx = Math.max(120, Math.min(260, width * 0.22));
        const ry = rx * 0.3;
        context.save();
        context.translate(width * 0.88, height * 0.14);
        context.rotate(-0.32 + Math.sin(elapsed * 0.2) * 0.03);
        context.strokeStyle = 'rgba(24, 91, 209, 0.26)';
        context.lineWidth = 2.2;
        context.beginPath();
        context.ellipse(0, 0, rx, ry, 0, 0, TAU);
        context.stroke();

        context.strokeStyle = 'rgba(255, 255, 255, 0.36)';
        context.lineWidth = 1.2;
        context.beginPath();
        context.ellipse(0, 0, rx * 0.82, ry * 0.78, 0, 0, TAU);
        context.stroke();

        const ox = Math.cos(elapsed * 0.55) * rx;
        const oy = Math.sin(elapsed * 0.55) * ry;
        context.fillStyle = 'rgba(24, 91, 209, 0.78)';
        context.beginPath();
        context.arc(ox, oy, 3.8, 0, TAU);
        context.fill();

        // Counter-orbiting technical satin dashed ring + secondary satellite.
        context.rotate(0.56);
        context.save();
        if (typeof context.setLineDash === 'function') context.setLineDash([5, 5]);
        context.strokeStyle = 'rgba(18, 108, 168, 0.30)';
        context.lineWidth = 1.25;
        context.beginPath();
        context.ellipse(0, 0, rx * 1.16, ry * 1.24, 0, 0, TAU);
        context.stroke();
        context.restore();
        const o2x = Math.cos(-elapsed * 0.42 + 1.2) * rx * 1.16;
        const o2y = Math.sin(-elapsed * 0.42 + 1.2) * ry * 1.24;
        context.fillStyle = 'rgba(14, 152, 224, 0.76)';
        context.beginPath();
        context.arc(o2x, o2y, 3, 0, TAU);
        context.fill();
        context.restore();
        return;
      }

      // Dark BIOS / CD Multiplayer cosmic space backdrop
      const sky = context.createRadialGradient(
        width * 0.5, height * 0.15, 12,
        width * 0.5, height * 0.15, Math.max(width, height) * 0.85
      );
      sky.addColorStop(0, '#0a1430');
      sky.addColorStop(0.62, '#040714');
      sky.addColorStop(1, '#050814');
      context.fillStyle = sky;
      context.fillRect(0, 0, width, height);

      const nebulaA = context.createRadialGradient(
        width * 0.15, height * 0.16, 8,
        width * 0.15, height * 0.16, width * 0.45
      );
      nebulaA.addColorStop(0, 'rgba(45, 140, 255, 0.24)');
      nebulaA.addColorStop(0.55, 'rgba(20, 62, 148, 0.09)');
      nebulaA.addColorStop(1, 'rgba(4, 7, 20, 0)');
      context.fillStyle = nebulaA;
      context.fillRect(0, 0, width, height);

      const nebulaB = context.createRadialGradient(
        width * 0.86, height * 0.78, 8,
        width * 0.86, height * 0.78, width * 0.4
      );
      nebulaB.addColorStop(0, 'rgba(94, 230, 255, 0.15)');
      nebulaB.addColorStop(1, 'rgba(4, 7, 20, 0)');
      context.fillStyle = nebulaB;
      context.fillRect(0, 0, width, height);

      // Multi-layer 3D parallax starfield with gentle diagonal cosmic drift.
      for (const star of stars) {
        const sx = ((star.x + elapsed * star.speed * 0.24) % 1) * width;
        const sy = ((star.y + elapsed * star.speed * 0.035) % 1) * height;
        const alpha = (0.2 + 0.22 * star.depth) + 0.44 * (0.5 + 0.5 * Math.sin(elapsed * 1.7 + star.phase));
        context.fillStyle = star.warm
          ? `rgba(255, 238, 198, ${Math.min(1, alpha).toFixed(2)})`
          : `rgba(175, 222, 255, ${Math.min(1, alpha).toFixed(2)})`;
        const px = Math.ceil(star.size);
        context.fillRect(Math.round(sx), Math.round(sy), px, px);
      }

      // Periodic subtle shooting star glint across the upper sky.
      const cometCycle = (elapsed * 0.14) % 1;
      if (cometCycle < 0.14) {
        const p = cometCycle / 0.14;
        const cx = width * (0.08 + p * 0.55);
        const cy = height * (0.1 + p * 0.22);
        const tail = Math.min(80, width * 0.08);
        const grad = context.createLinearGradient(cx, cy, cx - tail, cy - tail * 0.38);
        const alpha = Math.sin(p * Math.PI) * 0.72;
        grad.addColorStop(0, `rgba(216, 248, 255, ${alpha.toFixed(2)})`);
        grad.addColorStop(1, 'rgba(94, 230, 255, 0)');
        context.strokeStyle = grad;
        context.lineWidth = 1.5;
        context.beginPath();
        context.moveTo(cx, cy);
        context.lineTo(cx - tail, cy - tail * 0.38);
        context.stroke();
      }

      const rx = Math.max(130, Math.min(280, width * 0.24));
      const ry = rx * 0.3;
      const planetR = rx * 0.34;
      context.save();
      context.translate(width * 0.88, height * 0.15);
      context.rotate(-0.34 + Math.sin(elapsed * 0.24) * 0.04);

      // Back half of the orbital rings passes behind the translucent planet.
      context.strokeStyle = 'rgba(94, 230, 255, 0.22)';
      context.lineWidth = 2;
      context.beginPath();
      context.ellipse(0, 0, rx, ry, 0, Math.PI, TAU);
      context.stroke();

      context.strokeStyle = 'rgba(240, 195, 90, 0.18)';
      context.lineWidth = 1.2;
      context.beginPath();
      context.ellipse(0, 0, rx * 0.82, ry * 0.76, 0, Math.PI, TAU);
      context.stroke();

      // Translucent shaded Saturn sphere inside the rings.
      const planetGrad = context.createRadialGradient(
        -planetR * 0.34, -planetR * 0.36, planetR * 0.08,
        0, 0, planetR
      );
      planetGrad.addColorStop(0, 'rgba(164, 228, 255, 0.62)');
      planetGrad.addColorStop(0.45, 'rgba(46, 114, 206, 0.42)');
      planetGrad.addColorStop(0.85, 'rgba(13, 34, 82, 0.36)');
      planetGrad.addColorStop(1, 'rgba(6, 14, 36, 0.12)');
      context.fillStyle = planetGrad;
      context.beginPath();
      context.arc(0, 0, planetR, 0, TAU);
      context.fill();
      context.strokeStyle = 'rgba(148, 224, 255, 0.24)';
      context.lineWidth = 1;
      context.stroke();

      // Front half of the orbital rings crosses in front of the planet.
      context.strokeStyle = 'rgba(94, 230, 255, 0.34)';
      context.lineWidth = 2.1;
      context.beginPath();
      context.ellipse(0, 0, rx, ry, 0, 0, Math.PI);
      context.stroke();

      context.strokeStyle = 'rgba(240, 195, 90, 0.26)';
      context.lineWidth = 1.25;
      context.beginPath();
      context.ellipse(0, 0, rx * 0.82, ry * 0.76, 0, 0, Math.PI);
      context.stroke();

      const ox = Math.cos(elapsed * 0.6) * rx;
      const oy = Math.sin(elapsed * 0.6) * ry;
      context.fillStyle = '#5ee6ff';
      context.beginPath();
      context.arc(ox, oy, 3.4, 0, TAU);
      context.fill();
      context.restore();
    }

    function step(timestamp) {
      frame = null;
      if (disposed || failed || !active || !playing) return;
      try {
        const now = typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : 0;
        if (lastTimestamp !== null) {
          const delta = Math.max(0, Math.min(0.1, (now - lastTimestamp) / 1000));
          elapsed += delta;
        }
        lastTimestamp = now;
        if (now - lastPaint >= FRAME_INTERVAL_MS) {
          lastPaint = now;
          render();
        }
        if (active && playing && typeof requestAnimationFrame === 'function') {
          frame = requestAnimationFrame(step);
        }
      } catch {
        fail();
      }
    }

    function resize() {
      if (disposed || failed || !canvas) return;
      try {
        const rect = typeof canvas.getBoundingClientRect === 'function'
          ? canvas.getBoundingClientRect()
          : { width: window.innerWidth || 0, height: window.innerHeight || 0 };
        const nextWidth = Math.max(1, Math.round(rect.width || window.innerWidth || 0));
        const nextHeight = Math.max(1, Math.round(rect.height || window.innerHeight || 0));
        const nextRatio = Math.min(2, Math.max(1, Number(window.devicePixelRatio) || 1));
        if (nextWidth === width && nextHeight === height && nextRatio === ratio) return;
        width = nextWidth;
        height = nextHeight;
        ratio = nextRatio;
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        render();
      } catch {
        fail();
      }
    }

    function setState(next = {}) {
      if (disposed || failed) return;
      const nextActive = Boolean(next.active);
      const nextPlaying = nextActive && Boolean(next.playing);
      const nextVariant = next.variant === 'jp' ? 'jp' : 'bios';
      const variantChanged = nextVariant !== variant;
      active = nextActive;
      playing = nextPlaying;
      variant = nextVariant;
      if (!active) {
        stop();
        return;
      }
      if (variantChanged || !playing) {
        stop();
        try {
          if (width < 1 || height < 1) resize();
          else render();
        } catch {
          fail();
          return;
        }
      }
      if (playing && frame === null && typeof requestAnimationFrame === 'function') {
        lastTimestamp = null;
        frame = requestAnimationFrame(step);
      }
    }

    const onContextLost = event => {
      try { event?.preventDefault?.(); } catch {}
      fail();
    };

    try {
      if (!canvas || typeof canvas.getContext !== 'function') throw new Error('Missing canvas.');
      context = canvas.getContext('2d');
      if (!context) throw new Error('2D context unavailable.');
      if (typeof canvas.addEventListener === 'function') {
        canvas.addEventListener('contextlost', onContextLost);
      }
      resize();
    } catch {
      fail();
      return null;
    }

    return {
      resize,
      setState,
      setPlaying(value) { setState({ active: Boolean(value), playing: Boolean(value), variant }); },
      destroy() {
        if (disposed) return;
        disposed = true;
        active = false;
        playing = false;
        stop();
        try {
          if (typeof canvas?.removeEventListener === 'function') {
            canvas.removeEventListener('contextlost', onContextLost);
          }
        } catch {}
        releaseBitmap();
        context = null;
      }
    };
  }

  window.SavepointSaturn = { create: createSaturnBackground };
})();
