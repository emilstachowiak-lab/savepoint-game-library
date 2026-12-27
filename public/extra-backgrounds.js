// Optional collection of 10 locally drawn animated desktop scenes.
// Loading this script allocates no canvas, bitmap or animation until requested.
(() => {
  'use strict';

  const TAU = Math.PI * 2;
  const FRAME_INTERVAL_MS = 1000 / 30;
  const MAX_BITMAP_PIXELS = 1600000;
  const MAX_BITMAP_EDGE = 4096;

  const SCENE_IDS = Object.freeze([
    'starfield',
    'mystify',
    'afterdark',
    'frutiger-aurora',
    'gc-cubes',
    'xbox-reactor',
    'dream-swirl',
    'synthwave',
    'crt-radar',
    'silk-dust'
  ]);

  // 1. 3D Starfield (Windows 95 / 98 / NT Classic Screensaver)
  function drawStarfield(ctx, w, h, t) {
    ctx.fillStyle = '#03050a';
    ctx.fillRect(0, 0, w, h);
    const cx = w * 0.5;
    const cy = h * 0.5;
    const scale = Math.hypot(w, h) * 0.14;
    for (let i = 0; i < 210; i += 1) {
      const angle = i * 2.3999632;
      const spread = 0.14 + ((i * 73 + 17) % 100) / 100;
      const z = 1 - ((t * 0.32 + i * 0.0371) % 1);
      const invZ = 1 / Math.max(0.055, z);
      const dist = invZ * scale * 0.22 * spread;
      const x = cx + Math.cos(angle) * dist;
      const y = cy + Math.sin(angle) * dist * 0.82;
      if (x < -12 || x > w + 12 || y < -12 || y > h + 12) continue;
      const bright = Math.min(1, (1 - z) * 1.25);
      const size = Math.max(1.1, (1 - z) * 3.4);
      const warm = i % 7 === 0;
      const color = warm
        ? `rgba(255,240,210,${bright.toFixed(2)})`
        : `rgba(216,238,255,${bright.toFixed(2)})`;
      if (z < 0.34) {
        const px = cx + Math.cos(angle) * dist * 0.91;
        const py = cy + Math.sin(angle) * dist * 0.82 * 0.91;
        ctx.strokeStyle = color;
        ctx.lineWidth = size * 0.55;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(x, y);
        ctx.stroke();
      } else {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, size, size);
      }
    }
  }

  // 2. Mystify Your Mind (Windows 3.11 / 95 / 98 Bouncing Polygons)
  function drawMystify(ctx, w, h, t) {
    ctx.fillStyle = '#04050c';
    ctx.fillRect(0, 0, w, h);

    function polyAt(time, seed) {
      const pts = [];
      for (let i = 0; i < 4; i += 1) {
        const vx = 0.16 + ((seed * 13 + i * 7) % 11) * 0.018;
        const vy = 0.15 + ((seed * 19 + i * 5) % 11) * 0.019;
        const px = Math.abs((((time * vx + i * 0.37 + seed) % 2) + 2) % 2 - 1) * (w - 32) + 16;
        const py = Math.abs((((time * vy + i * 0.53 + seed * 1.4) % 2) + 2) % 2 - 1) * (h - 32) + 16;
        pts.push([px, py]);
      }
      return pts;
    }

    const shapes = [
      { seed: 0.42, hueBase: 192 },
      { seed: 3.17, hueBase: 298 }
    ];
    for (const shape of shapes) {
      for (let echo = 11; echo >= 0; echo -= 1) {
        const pts = polyAt(t - echo * 0.075, shape.seed);
        const hue = (shape.hueBase + t * 14 + echo * 2.5) % 360;
        const alpha = (1 - echo / 12) * 0.85;
        ctx.strokeStyle = `hsla(${hue}, 92%, 66%, ${alpha.toFixed(2)})`;
        ctx.lineWidth = echo === 0 ? 2 : 1.15;
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.closePath();
        ctx.stroke();
      }
    }
  }

  // 3. Flying Toasters & Retro Pixel Clouds (Classic Mac OS / After Dark)
  function drawAfterDark(ctx, w, h, t) {
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#6e7da4');
    bg.addColorStop(1, '#98a5c6');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle Platinum horizontal pinstripe texture
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);

    // Drifting pixel-art clouds
    for (let c = 0; c < 7; c += 1) {
      const span = w + 140;
      const cx = w + 70 - ((t * (12 + (c % 3) * 4) + c * 185) % span);
      const cy = h * (0.09 + ((c * 37) % 78) / 100);
      ctx.fillStyle = 'rgba(246, 250, 255, 0.72)';
      ctx.fillRect(cx - 30, cy, 60, 12);
      ctx.fillRect(cx - 18, cy - 10, 34, 10);
      ctx.fillStyle = 'rgba(176, 194, 226, 0.72)';
      ctx.fillRect(cx - 30, cy + 10, 60, 4);
    }

    // Diagonal flying winged chrome toasters & flying toast slices
    const unit = Math.max(0.85, Math.min(1.4, Math.min(w, h) / 680));
    for (let i = 0; i < 8; i += 1) {
      const prog = ((t * (0.095 + (i % 3) * 0.015) + i * 0.147) % 1);
      const tx = w + 60 - prog * (w + 150) + ((i * 97) % 180) - 90;
      const ty = -40 + prog * (h + 110) + ((i * 53) % 110) - 55;
      const flap = Math.sin(t * 8.5 + i * 1.5) > 0 ? -7 : 5;

      ctx.save();
      ctx.translate(tx, ty);
      ctx.scale(unit, unit);

      if (i % 3 === 2) {
        // Flying golden toast slice
        ctx.fillStyle = '#c4833e';
        ctx.fillRect(-10, -10, 20, 20);
        ctx.fillStyle = '#f2d39c';
        ctx.fillRect(-8, -8, 16, 16);
        ctx.strokeStyle = '#3c2512';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(-10, -10, 20, 20);
      } else {
        // Winged chrome toaster
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#1e2838';
        ctx.lineWidth = 1.4;
        // Back wing
        ctx.beginPath();
        ctx.moveTo(2, -8);
        ctx.lineTo(14, -18 + flap);
        ctx.lineTo(4, -19 + flap);
        ctx.lineTo(-4, -8);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Chrome body
        ctx.fillStyle = '#d7e1ef';
        ctx.fillRect(-13, -8, 26, 18);
        ctx.strokeRect(-13, -8, 26, 18);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-10, -6, 5, 14);
        ctx.fillStyle = '#9aa9c0';
        ctx.fillRect(6, -6, 5, 14);
        // Slots + lever
        ctx.fillStyle = '#1d2738';
        ctx.fillRect(-8, -6, 16, 2.5);
        ctx.fillRect(13, 0, 4, 3);

        // Front wing
        ctx.fillStyle = '#f8fbff';
        ctx.beginPath();
        ctx.moveTo(-3, -6);
        ctx.lineTo(-17, -16 + flap);
        ctx.lineTo(-6, -18 + flap);
        ctx.lineTo(4, -6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // 4. Frutiger Aurora / Vista Bliss Waves
  function drawFrutigerAurora(ctx, w, h, t) {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#042742');
    bg.addColorStop(0.5, '#07526c');
    bg.addColorStop(1, '#08304d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const waves = [
      { y: 0.36, col: 'rgba(54, 232, 188, 0.32)', spd: 0.42, amp: h * 0.08 },
      { y: 0.49, col: 'rgba(72, 198, 255, 0.30)', spd: 0.33, amp: h * 0.075 },
      { y: 0.62, col: 'rgba(132, 246, 162, 0.24)', spd: 0.51, amp: h * 0.065 },
      { y: 0.74, col: 'rgba(42, 146, 236, 0.22)', spd: 0.28, amp: h * 0.055 }
    ];
    for (let idx = 0; idx < waves.length; idx += 1) {
      const wave = waves[idx];
      ctx.beginPath();
      const step = Math.max(12, Math.floor(w / 48));
      for (let x = 0; x <= w + step; x += step) {
        const nx = x / w;
        const y = h * wave.y
          + Math.sin(nx * 5.2 + t * wave.spd + idx * 1.9) * wave.amp
          + Math.cos(nx * 8.4 - t * 0.25 + idx) * (wave.amp * 0.36);
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      const wg = ctx.createLinearGradient(0, h * wave.y - wave.amp * 1.4, 0, h);
      wg.addColorStop(0, wave.col);
      wg.addColorStop(0.65, 'rgba(16, 118, 166, 0.08)');
      wg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = wg;
      ctx.fill();
    }

    // Soft floating Frutiger glass bokeh spheres
    for (let i = 0; i < 20; i += 1) {
      const bx = ((i * 97 + t * (8 + (i % 4) * 3)) % (w + 90)) - 45;
      const by = h * (0.1 + ((i * 31) % 80) / 100) + Math.sin(t * 0.65 + i) * 14;
      const r = 10 + (i % 5) * 8;
      const orb = ctx.createRadialGradient(bx - r * 0.3, by - r * 0.3, 1, bx, by, r);
      orb.addColorStop(0, 'rgba(255,255,255,0.44)');
      orb.addColorStop(0.55, 'rgba(148,242,255,0.14)');
      orb.addColorStop(1, 'rgba(148,242,255,0)');
      ctx.fillStyle = orb;
      ctx.beginPath();
      ctx.arc(bx, by, r, 0, TAU);
      ctx.fill();
    }
  }

  // 5. GameCube Floating 3D Cubes (GC BIOS)
  const CUBE_VERTS = [
    [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
    [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]
  ];
  const CUBE_EDGES = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7]
  ];
  function drawGcCubes(ctx, w, h, t) {
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.45, 16, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
    bg.addColorStop(0, '#2a225c');
    bg.addColorStop(0.55, '#141132');
    bg.addColorStop(1, '#080617');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const unit = Math.min(w, h);
    const cubes = [];
    for (let c = 0; c < 14; c += 1) {
      const depth = 0.55 + ((c * 37) % 100) / 110;
      cubes.push({
        c,
        depth,
        cx: w * (0.06 + ((c * 43 + 11) % 88) / 100) + Math.sin(t * 0.34 + c) * 20,
        cy: h * (0.08 + ((c * 61 + 19) % 84) / 100) + Math.cos(t * 0.29 + c * 1.3) * 16,
        size: (unit * 0.024 + (c % 3) * unit * 0.011) * depth
      });
    }
    cubes.sort((a, b) => a.depth - b.depth);

    for (const cube of cubes) {
      const rx = t * (0.38 + (cube.c % 3) * 0.1) + cube.c;
      const ry = t * (0.44 + (cube.c % 2) * 0.14) + cube.c * 0.7;
      const cosY = Math.cos(ry), sinY = Math.sin(ry);
      const cosX = Math.cos(rx), sinX = Math.sin(rx);
      const proj = CUBE_VERTS.map(([x, y, z]) => {
        const x1 = x * cosY - z * sinY;
        const z1 = x * sinY + z * cosY;
        const y2 = y * cosX - z1 * sinX;
        const z2 = y * sinX + z1 * cosX;
        const p = 3.2 / (4.4 - z2);
        return [cube.cx + x1 * cube.size * p, cube.cy + y2 * cube.size * p];
      });

      const glow = ctx.createRadialGradient(cube.cx, cube.cy, 2, cube.cx, cube.cy, cube.size * 1.45);
      glow.addColorStop(0, `rgba(146, 120, 255, ${(0.22 * cube.depth).toFixed(2)})`);
      glow.addColorStop(1, 'rgba(110, 88, 224, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cube.cx, cube.cy, cube.size * 1.45, 0, TAU);
      ctx.fill();

      ctx.strokeStyle = cube.c % 2 === 0
        ? `rgba(190, 168, 255, ${(0.42 + 0.35 * cube.depth).toFixed(2)})`
        : `rgba(136, 186, 255, ${(0.38 + 0.32 * cube.depth).toFixed(2)})`;
      ctx.lineWidth = Math.max(1, 1.3 * cube.depth);
      ctx.beginPath();
      for (const [a, b] of CUBE_EDGES) {
        ctx.moveTo(proj[a][0], proj[a][1]);
        ctx.lineTo(proj[b][0], proj[b][1]);
      }
      ctx.stroke();
    }
  }

  // 6. Xbox OG Reactor Pulse (X BIOS)
  function drawXboxReactor(ctx, w, h, t) {
    ctx.fillStyle = '#030804';
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const pulse = 1 + Math.sin(t * 1.9) * 0.1;

    const core = ctx.createRadialGradient(cx, cy, 6, cx, cy, Math.max(w, h) * 0.45 * pulse);
    core.addColorStop(0, 'rgba(164, 255, 128, 0.56)');
    core.addColorStop(0.28, 'rgba(46, 206, 62, 0.30)');
    core.addColorStop(0.66, 'rgba(10, 68, 18, 0.11)');
    core.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = core;
    ctx.fillRect(0, 0, w, h);

    const minDim = Math.min(w, h);
    for (let r = 0; r < 4; r += 1) {
      const rad = minDim * (0.18 + r * 0.095);
      const start = t * (0.48 - r * 0.11) * (r % 2 === 0 ? 1 : -1) + r;
      ctx.strokeStyle = `rgba(118, 255, 108, ${(0.48 - r * 0.09).toFixed(2)})`;
      ctx.lineWidth = Math.max(1.1, 2.6 - r * 0.45);
      ctx.beginPath();
      ctx.arc(cx, cy, rad, start, start + Math.PI * (1.28 - r * 0.1));
      ctx.stroke();
    }

    // Subtle glowing CRT oscilloscope line across the center
    ctx.strokeStyle = 'rgba(146, 255, 134, 0.34)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    const step = Math.max(6, Math.floor(w / 120));
    for (let x = 0; x <= w; x += step) {
      const env = Math.exp(-Math.pow((x - cx) / (w * 0.34), 2));
      const y = cy + Math.sin(x * 0.045 - t * 5.2) * (minDim * 0.045) * env;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Rising emerald digital particles
    for (let i = 0; i < 32; i += 1) {
      const px = w * (0.04 + ((i * 41 + 9) % 92) / 100);
      const py = h - ((t * (18 + (i % 4) * 7) + i * 37) % h);
      const a = 0.25 + 0.45 * Math.abs(Math.sin(t * 1.4 + i));
      ctx.fillStyle = `rgba(166, 255, 148, ${a.toFixed(2)})`;
      ctx.fillRect(px, py, 2.2, 2.2);
    }
  }

  // 7. Dreamcast Floating Swirl & Iridescent Bubbles (Dream BIOS)
  function drawDreamSwirl(ctx, w, h, t) {
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#f4f7fb');
    bg.addColorStop(1, '#dce3ee');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle halftone dot matrix
    const dotStep = Math.max(18, Math.min(28, Math.round(w / 56)));
    ctx.fillStyle = 'rgba(110, 128, 154, 0.14)';
    for (let y = dotStep * 0.5; y < h; y += dotStep) {
      for (let x = dotStep * 0.5; x < w; x += dotStep) {
        ctx.fillRect(x, y, 2, 2);
      }
    }

    // Slow iconic orange-blue swirl motif in lower right
    const swirlScale = Math.min(w, h) * 0.0085;
    ctx.save();
    ctx.translate(w * 0.86, h * 0.74);
    ctx.rotate(t * 0.16);
    ctx.strokeStyle = 'rgba(242, 114, 42, 0.36)';
    ctx.lineWidth = Math.max(3, swirlScale * 1.05);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let a = 0; a < Math.PI * 4.5; a += 0.14) {
      const r = a * swirlScale * 1.15;
      const sx = Math.cos(a) * r;
      const sy = Math.sin(a) * r;
      if (a === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
    }
    ctx.stroke();
    ctx.restore();

    // Iridescent glossy bubbles drifting slowly
    for (let i = 0; i < 16; i += 1) {
      const bx = ((i * 113 + t * (9 + (i % 3) * 4)) % (w + 100)) - 50;
      const by = h * (0.1 + ((i * 33) % 80) / 100) + Math.sin(t * 0.75 + i) * 14;
      const r = 14 + (i % 5) * 9;
      const sg = ctx.createRadialGradient(bx - r * 0.34, by - r * 0.34, 1, bx, by, r);
      sg.addColorStop(0, 'rgba(255,255,255,0.92)');
      sg.addColorStop(0.55, i % 2 === 0 ? 'rgba(92, 184, 255, 0.30)' : 'rgba(255, 148, 86, 0.28)');
      sg.addColorStop(1, 'rgba(255,255,255,0.04)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(bx, by, r, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.72)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // 8. Synthwave / Outrun Neon Sunset Grid
  function drawSynthwave(ctx, w, h, t) {
    const hor = h * 0.52;
    const sky = ctx.createLinearGradient(0, 0, 0, hor);
    sky.addColorStop(0, '#0d0424');
    sky.addColorStop(0.55, '#3b0b56');
    sky.addColorStop(1, '#a91c6e');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, hor);

    // Night stars
    for (let i = 0; i < 55; i += 1) {
      const sx = ((i * 97 + 13) % 1000) / 1000 * w;
      const sy = ((i * 61 + 29) % 1000) / 1000 * (hor * 0.74);
      const tw = 0.25 + 0.55 * Math.abs(Math.sin(t * 1.1 + i));
      ctx.fillStyle = `rgba(255,232,255,${tw.toFixed(2)})`;
      ctx.fillRect(sx, sy, 1.6, 1.6);
    }

    // Sliced retro sunset sun
    const sx = w * 0.5;
    const sy = hor - 6;
    const sr = Math.min(w, h) * 0.24;
    const sunG = ctx.createLinearGradient(sx, sy - sr, sx, sy + sr * 0.2);
    sunG.addColorStop(0, '#fff275');
    sunG.addColorStop(0.5, '#ff7b47');
    sunG.addColorStop(1, '#ff2a85');
    ctx.save();
    ctx.beginPath();
    ctx.arc(sx, sy, sr, Math.PI, TAU);
    ctx.fillStyle = sunG;
    ctx.fill();
    ctx.fillStyle = '#5d115e';
    for (let s = 1; s <= 6; s += 1) {
      const ySlice = sy - s * (sr * 0.125);
      ctx.fillRect(sx - sr - 2, ySlice, sr * 2 + 4, 1.4 + (6 - s) * 0.85);
    }
    ctx.restore();

    // Layered mountains silhouette
    ctx.fillStyle = '#18062d';
    ctx.beginPath();
    ctx.moveTo(0, hor);
    ctx.lineTo(w * 0.12, hor - h * 0.08);
    ctx.lineTo(w * 0.24, hor - h * 0.025);
    ctx.lineTo(w * 0.36, hor - h * 0.065);
    ctx.lineTo(w * 0.48, hor - h * 0.015);
    ctx.lineTo(w * 0.64, hor - h * 0.075);
    ctx.lineTo(w * 0.79, hor - h * 0.03);
    ctx.lineTo(w * 0.91, hor - h * 0.09);
    ctx.lineTo(w, hor);
    ctx.closePath();
    ctx.fill();

    // Neon floor + scrolling perspective grid
    ctx.fillStyle = '#0c031c';
    ctx.fillRect(0, hor, w, h - hor);

    const hGlow = ctx.createLinearGradient(0, hor - 12, 0, hor + 28);
    hGlow.addColorStop(0, 'rgba(255, 64, 182, 0)');
    hGlow.addColorStop(0.5, 'rgba(255, 64, 182, 0.45)');
    hGlow.addColorStop(1, 'rgba(255, 64, 182, 0)');
    ctx.fillStyle = hGlow;
    ctx.fillRect(0, hor - 12, w, 40);

    const cx = w * 0.5;
    ctx.strokeStyle = 'rgba(255, 64, 182, 0.52)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (let i = -10; i <= 10; i += 1) {
      ctx.moveTo(cx + i * (w * 0.032), hor);
      ctx.lineTo(cx + i * (w * 0.16), h);
    }
    ctx.stroke();

    const scroll = (t * 0.55) % 1;
    ctx.strokeStyle = 'rgba(0, 232, 255, 0.48)';
    ctx.beginPath();
    for (let j = 0; j < 11; j += 1) {
      const p = Math.pow((j + scroll) / 11, 1.88);
      const y = hor + p * (h - hor);
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
  }

  // 9. CRT Terminal Oscilloscope & Graticule (DOS / Old Linux)
  function drawCrtRadar(ctx, w, h, t) {
    let tone = 'amber';
    try {
      const rootEl = typeof document !== 'undefined' ? document.documentElement : null;
      if (rootEl?.dataset?.theme === 'oldlinux') tone = 'green';
      if (rootEl?.dataset?.matrixTone === 'green') tone = 'green';
      else if (rootEl?.dataset?.matrixTone === 'amber') tone = 'amber';
    } catch {}
    const amber = tone !== 'green';
    ctx.fillStyle = amber ? '#0b0803' : '#030a05';
    ctx.fillRect(0, 0, w, h);

    const gridCol = amber ? 'rgba(245, 178, 52, 0.11)' : 'rgba(62, 232, 112, 0.11)';
    const axisCol = amber ? 'rgba(255, 190, 66, 0.24)' : 'rgba(78, 255, 138, 0.24)';
    const waveA = amber ? '#ffbe42' : '#4eff8a';
    const waveB = amber ? 'rgba(255, 168, 48, 0.40)' : 'rgba(64, 240, 128, 0.40)';

    const step = Math.max(36, Math.min(58, Math.round(w / 24)));
    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = step; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = step; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();

    ctx.strokeStyle = axisCol;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.5); ctx.lineTo(w, h * 0.5);
    ctx.moveTo(w * 0.5, 0); ctx.lineTo(w * 0.5, h);
    ctx.stroke();

    const dx = Math.max(4, Math.floor(w / 180));
    ctx.strokeStyle = waveB;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let x = 0; x <= w; x += dx) {
      const nx = x / w;
      const y = h * 0.5 + Math.sin(nx * 14 - t * 1.9) * (h * 0.17) + Math.cos(nx * 28 + t * 1.3) * (h * 0.06);
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.strokeStyle = waveA;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    for (let x = 0; x <= w; x += dx) {
      const nx = x / w;
      const env = Math.sin(nx * Math.PI);
      const y = h * 0.5 + Math.sin(nx * 20 + t * 2.5) * (h * 0.21) * env;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Sweeping vertical phosphor trace
    const scanX = (t * Math.max(90, w * 0.11)) % w;
    const tail = Math.min(90, w * 0.09);
    const sg = ctx.createLinearGradient(scanX - tail, 0, scanX, 0);
    sg.addColorStop(0, 'rgba(0,0,0,0)');
    sg.addColorStop(1, amber ? 'rgba(255, 190, 66, 0.20)' : 'rgba(78, 255, 138, 0.20)');
    ctx.fillStyle = sg;
    ctx.fillRect(scanX - tail, 0, tail, h);
  }

  // 10. Dark Silk Waves & Golden Dust (Like to Play / P2 / 3D)
  function drawSilkDust(ctx, w, h, t) {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#070b1a');
    bg.addColorStop(0.5, '#0e1938');
    bg.addColorStop(1, '#081024');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const step = Math.max(14, Math.floor(w / 48));
    for (let l = 0; l < 4; l += 1) {
      const by = h * (0.28 + l * 0.14);
      const amp = h * (0.075 - l * 0.01);
      ctx.beginPath();
      for (let x = 0; x <= w + step; x += step) {
        const nx = x / w;
        const y = by + Math.sin(nx * 4.6 + t * (0.28 + l * 0.07) + l * 1.9) * amp
          + Math.cos(nx * 2.8 - t * 0.22) * (amp * 0.45);
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = l === 1
        ? 'rgba(250, 204, 108, 0.24)'
        : l === 3
          ? 'rgba(130, 148, 255, 0.20)'
          : 'rgba(96, 178, 255, 0.30)';
      ctx.lineWidth = Math.max(8, h * (0.042 - l * 0.006));
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // Azure and warm golden twinkling bokeh dust
    for (let i = 0; i < 44; i += 1) {
      const px = ((i * 89 + t * (9 + (i % 4) * 2.6)) % (w + 40)) - 20;
      const py = h * (0.06 + ((i * 37) % 88) / 100) + Math.sin(t * 0.65 + i) * 10;
      const tw = 0.22 + 0.68 * Math.abs(Math.sin(t * 1.1 + i * 0.85));
      const isGold = i % 3 === 0;
      const r = 1.8 + (i % 4) * 1.3;
      const dg = ctx.createRadialGradient(px, py, 0, px, py, r * 2.6);
      dg.addColorStop(0, isGold ? `rgba(255, 224, 138, ${tw.toFixed(2)})` : `rgba(148, 212, 255, ${tw.toFixed(2)})`);
      dg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.arc(px, py, r * 2.6, 0, TAU);
      ctx.fill();
    }
  }

  const DRAWERS = {
    starfield: drawStarfield,
    mystify: drawMystify,
    afterdark: drawAfterDark,
    'frutiger-aurora': drawFrutigerAurora,
    'gc-cubes': drawGcCubes,
    'xbox-reactor': drawXboxReactor,
    'dream-swirl': drawDreamSwirl,
    synthwave: drawSynthwave,
    'crt-radar': drawCrtRadar,
    'silk-dust': drawSilkDust
  };

  function createExtraBackground(canvas, initialScene, onFailure) {
    let context = null;
    let scene = Object.hasOwn(DRAWERS, initialScene) ? initialScene : 'starfield';
    let width = 0;
    let height = 0;
    let ratio = 1;
    let elapsed = 2.4;
    let lastTimestamp = null;
    let lastPaint = -Infinity;
    let frame = null;
    let playing = false;
    let disposed = false;
    let failed = false;
    let failureReported = false;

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
      context.shadowBlur = 0;
      const drawer = DRAWERS[scene] || drawStarfield;
      drawer(context, width, height, elapsed);
    }

    function step(timestamp) {
      frame = null;
      if (disposed || failed || !playing) return;
      try {
        const now = typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : 0;
        if (lastTimestamp !== null) {
          elapsed += Math.min(0.08, Math.max(0, (now - lastTimestamp) / 1000));
        }
        lastTimestamp = now;
        if (now - lastPaint >= FRAME_INTERVAL_MS) {
          lastPaint = now;
          render();
        }
        if (playing && typeof requestAnimationFrame === 'function') {
          frame = requestAnimationFrame(step);
        }
      } catch {
        fail();
      }
    }

    function resize() {
      if (disposed || failed || !canvas) return false;
      try {
        const rect = typeof canvas.getBoundingClientRect === 'function'
          ? canvas.getBoundingClientRect()
          : { width: window.innerWidth || 0, height: window.innerHeight || 0 };
        const nextWidth = Math.round(Number(rect.width) || canvas.parentElement?.clientWidth || 0);
        const nextHeight = Math.round(Number(rect.height) || canvas.parentElement?.clientHeight || 0);
        if (!(nextWidth > 0 && nextHeight > 0) || !Number.isFinite(nextWidth * nextHeight)) return true;
        const clampedW = Math.min(MAX_BITMAP_EDGE, nextWidth);
        const clampedH = Math.min(MAX_BITMAP_EDGE, nextHeight);
        const dpr = Number(window.devicePixelRatio) || 1;
        const nextRatio = Math.min(
          Math.max(0.1, dpr),
          1.75,
          Math.sqrt(MAX_BITMAP_PIXELS / (clampedW * clampedH)),
          MAX_BITMAP_EDGE / Math.max(clampedW, clampedH)
        );
        if (width === clampedW && height === clampedH && ratio === nextRatio) return true;
        width = clampedW;
        height = clampedH;
        ratio = nextRatio;
        canvas.width = Math.max(1, Math.floor(width * ratio));
        canvas.height = Math.max(1, Math.floor(height * ratio));
        render();
        return true;
      } catch {
        fail();
        return false;
      }
    }

    function setPlaying(value) {
      if (disposed || failed) return;
      const next = Boolean(value) && typeof requestAnimationFrame === 'function';
      if (next === playing) return;
      if (!next) { stop(); return; }
      playing = true;
      lastTimestamp = null;
      lastPaint = -Infinity;
      try { frame = requestAnimationFrame(step); } catch { fail(); }
    }

    function setScene(nextScene) {
      if (disposed || failed) return;
      const normalized = Object.hasOwn(DRAWERS, nextScene) ? nextScene : 'starfield';
      if (normalized === scene) return;
      scene = normalized;
      try { render(); } catch { fail(); }
    }

    const onContextLost = event => {
      try { event?.preventDefault?.(); } catch {}
      fail();
    };

    try {
      if (!canvas || typeof canvas.getContext !== 'function') throw new Error('Missing canvas.');
      context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('2D context unavailable.');
      canvas.addEventListener?.('contextlost', onContextLost);
      if (!resize()) throw new Error('Initial resize failed.');
    } catch {
      fail();
      return null;
    }

    return {
      resize,
      setPlaying,
      setScene,
      destroy() {
        if (disposed) return;
        disposed = true;
        stop();
        canvas?.removeEventListener?.('contextlost', onContextLost);
        releaseBitmap();
        context = null;
      }
    };
  }

  window.SavepointExtraBackgrounds = Object.freeze({
    scenes: SCENE_IDS,
    create: createExtraBackground
  });
})();
