// Optional Classic desktop. Loading this file creates no canvas or animation.
(() => {
  'use strict';

  // The scene is entirely local: procedural Win 95 materials, randomized maze
  // corridors, floating OpenGL polyhedron landmarks and soft distance fog.
  function createMazeBackground(canvas, onFailure, options = {}) {
    let failureReported = false;
    function releaseBitmap() {
      try { canvas.width = 1; canvas.height = 1; } catch {}
    }
    function reportFailure() {
      if (failureReported) return;
      failureReported = true;
      try { if (typeof onFailure === 'function') onFailure(); } catch {}
    }
    let context;
    try { context = canvas?.getContext('2d', { alpha: false }); } catch {}
    if (!context) { releaseBitmap(); reportFailure(); return null; }

    const textureSize = 128;
    const textureMask = textureSize - 1;
    const mapSize = 17;
    const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    const maze = Array.from({ length: mapSize }, () => Array(mapSize).fill(1));
    const hasCustomSeed = Number.isInteger(options?.seed);
    let seed = hasCustomSeed
      ? (options.seed >>> 0) || 9801968
      : (((Date.now() & 0xffffffff) ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 9801968;
    let width = 0;
    let height = 0;
    let image = null;
    let zBuffer = null;
    let frame = null;
    let playing = false;
    let disposed = false;
    let failed = false;
    let lastTimestamp = null;
    let lastPaint = -1;
    let elapsed = 0;
    let direction = 0;
    const camera = { x: 1.5, y: 1.5, angle: 0 };
    let action = null;
    let actionTime = 0;

    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    const integer = limit => Math.floor(random() * limit);
    const open = (x, y) => maze[y]?.[x] === 0;

    // Always default to the original Windows 95 3D Maze red-brick palette.
    // Alternate palettes are used only when explicitly requested via options.style.
    const styleNames = ['brick', 'stone', 'wood'];
    const style = styleNames.includes(options?.style) ? options.style : 'brick';
    const fogColor = style === 'stone' ? [18, 22, 28]
      : style === 'wood' ? [22, 16, 10]
      : [22, 16, 15];

    // Depth-first carving connects the interior cells without opening the outer
    // wall. An initial straight passage makes the first paused frame recognizable.
    const stack = [[1, 1], [3, 1], [5, 1], [7, 1]];
    for (let x = 1; x <= 7; x += 1) maze[1][x] = 0;
    while (stack.length) {
      const [x, y] = stack[stack.length - 1];
      const choices = directions.filter(([dx, dy]) => {
        const nextX = x + dx * 2, nextY = y + dy * 2;
        return nextX > 0 && nextX < mapSize - 1 && nextY > 0 && nextY < mapSize - 1 && maze[nextY][nextX] === 1;
      });
      if (!choices.length) { stack.pop(); continue; }
      const [dx, dy] = choices[integer(choices.length)];
      maze[y + dy][x + dx] = 0;
      maze[y + dy * 2][x + dx * 2] = 0;
      stack.push([x + dx * 2, y + dy * 2]);
    }

    // Place floating OpenGL polyhedron landmarks in open corridors, including one
    // visible down the opening hall and two deeper inside the maze.
    const landmarks = [{ x: 5.5, y: 1.5, hue: 0 }];
    const openCells = [];
    for (let y = 3; y < mapSize - 1; y += 2) {
      for (let x = 3; x < mapSize - 1; x += 2) {
        if (maze[y][x] === 0) openCells.push([x + 0.5, y + 0.5]);
      }
    }
    for (let pick = 0; pick < 3 && openCells.length; pick += 1) {
      const idx = integer(openCells.length);
      const [lx, ly] = openCells.splice(idx, 1)[0];
      landmarks.push({ x: lx, y: ly, hue: (pick + 1) % 3 });
    }

    // Procedural materials produce brick/stone/wood walls, ceiling tiles and floor grain.
    function makeTexture(kind) {
      const data = new Uint8ClampedArray(textureSize * textureSize * 3);
      for (let y = 0; y < textureSize; y += 1) {
        for (let x = 0; x < textureSize; x += 1) {
          const noise = (random() - 0.5) * 38;
          let color;
          if (kind === 'wall') {
            if (style === 'stone') {
              const blockY = y % 32;
              const blockX = (x + (Math.floor(y / 32) % 2) * 36) % 64;
              const seam = blockY < 2 || blockX < 2;
              const bevel = blockY < 5 || blockX < 5 ? 16 : (blockY > 28 || blockX > 60 ? -20 : 0);
              const base = seam ? 56 + noise * 0.4 : 118 + bevel + noise * 0.9;
              color = [base - 2, base + 2, base + 9];
            } else if (style === 'wood') {
              const plank = x % 32;
              const seam = plank < 2 || (y % 64 === 0);
              const wave = Math.sin((y + x * 0.4) * 0.16) * 14;
              const base = seam ? 54 : 138 + wave + noise * 0.65;
              color = [base, base * 0.67, base * 0.38];
            } else {
              const brickY = y % 32;
              const brickX = (x + (Math.floor(y / 32) % 2) * 32) % 64;
              const mortar = brickY < 3 || brickX < 3;
              const edge = brickY < 5 || brickX < 5 || brickY > 29 || brickX > 61;
              color = mortar ? [210 + noise, 206 + noise, 195 + noise]
                : [139 + noise - (edge ? 24 : 0), 12 + noise * 0.24, 8 + noise * 0.19];
            }
          } else if (kind === 'ceiling') {
            const seam = x % 32 === 0 || y % 32 === 0;
            const base = style === 'stone'
              ? (seam ? 66 : 112 + noise * 0.9)
              : style === 'wood'
                ? (seam ? 76 : 132 + noise * 0.8)
                : (seam ? 116 : 193 + noise * 1.35);
            color = style === 'wood' ? [base, base * 0.88, base * 0.72] : [base, base + 1, base - 2];
          } else {
            if (style === 'stone') {
              const tile = (x % 32 < 2 || y % 32 < 2) ? -22 : 0;
              const base = 98 + tile + noise * 0.8;
              color = [base, base + 4, base + 8];
            } else if (style === 'wood') {
              const board = y % 16 < 2 ? -20 : 0;
              const base = 112 + board + noise * 0.7;
              color = [base, base * 0.66, base * 0.34];
            } else {
              const grain = noise + ((x + y) % 3 === 0 ? 9 : 0);
              color = [177 + grain, 125 + grain * 0.77, 55 + grain * 0.46];
            }
          }
          const offset = (y * textureSize + x) * 3;
          data[offset] = color[0]; data[offset + 1] = color[1]; data[offset + 2] = color[2];
        }
      }
      return data;
    }
    const wallTexture = makeTexture('wall');
    const floorTexture = makeTexture('floor');
    const ceilingTexture = makeTexture('ceiling');

    // Travel between cell centers, then turn in place. Picking only open neighbors
    // keeps the automatic camera inside the maze and away from wall intersections.
    function moveAction() {
      const [dx, dy] = directions[direction];
      action = { kind: 'move', x: camera.x, y: camera.y, dx, dy, duration: 0.92 };
      actionTime = 0;
    }

    function chooseAction() {
      const cellX = Math.floor(camera.x), cellY = Math.floor(camera.y);
      const available = directions.map((_, index) => index).filter(index => {
        const [dx, dy] = directions[index];
        return open(cellX + dx, cellY + dy);
      });
      const forward = available.includes(direction);
      const onward = available.filter(index => index !== (direction + 2) % 4);
      const choices = onward.length ? onward : available;
      const next = forward && random() < 0.66 ? direction : choices[integer(choices.length)];
      if (next === direction) { moveAction(); return; }
      let turn = next * Math.PI / 2 - camera.angle;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      action = { kind: 'turn', angle: camera.angle, turn, next, duration: Math.abs(turn) > 2 ? 1.1 : 0.67 };
      actionTime = 0;
    }
    moveAction();

    function advance(delta) {
      let remaining = delta;
      while (remaining > 0) {
        const step = Math.min(remaining, action.duration - actionTime);
        actionTime += step;
        remaining -= step;
        const progress = Math.min(1, actionTime / action.duration);
        if (action.kind === 'move') {
          camera.x = action.x + action.dx * progress;
          camera.y = action.y + action.dy * progress;
        } else {
          const smooth = progress * progress * (3 - 2 * progress);
          camera.angle = action.angle + action.turn * smooth;
        }
        if (progress < 1) return;
        if (action.kind === 'turn') {
          direction = action.next;
          camera.angle = direction * Math.PI / 2;
          moveAction();
        } else chooseAction();
      }
    }

    function drawPolyhedron(pixels, landmark, dirX, dirY, planeX, planeY, focal, horizon) {
      const relX = landmark.x - camera.x;
      const relY = landmark.y - camera.y;
      const invDet = 1 / (planeX * dirY - dirX * planeY || 1e-9);
      const transformX = invDet * (dirY * relX - dirX * relY);
      const transformY = invDet * (-planeY * relX + planeX * relY);
      if (transformY <= 0.35 || transformY > 9.5) return;

      const screenX = Math.floor((width / 2) * (1 + transformX / transformY));
      const bob = Math.sin(elapsed * 2.1 + landmark.hue * 2) * (focal * 0.04 / transformY);
      const screenY = Math.floor(horizon + bob);
      const radius = Math.max(2, Math.floor((focal * 0.22) / transformY));
      if (screenX + radius < 0 || screenX - radius >= width) return;

      const spin = elapsed * 1.4 + landmark.hue * 1.7;
      const fog = Math.exp(-transformY * 0.14);
      const palettes = [
        [92, 212, 255],
        [255, 206, 92],
        [176, 134, 255]
      ];
      const base = palettes[landmark.hue % palettes.length];
      const minX = Math.max(0, screenX - radius);
      const maxX = Math.min(width - 1, screenX + radius);
      const minY = Math.max(0, screenY - radius);
      const maxY = Math.min(height - 1, screenY + radius);

      for (let x = minX; x <= maxX; x += 1) {
        if (transformY >= zBuffer[x]) continue;
        const nx = (x - screenX) / radius;
        const absX = Math.abs(nx);
        for (let y = minY; y <= maxY; y += 1) {
          const ny = (y - screenY) / radius;
          const diamond = absX + Math.abs(ny);
          if (diamond > 1) continue;
          // Faceted shading simulates a spinning OpenGL octahedron.
          const facet = Math.sin(spin + (nx >= 0 ? 0.6 : -0.6)) * 0.25 + (ny < 0 ? 0.22 : -0.14);
          const edge = diamond > 0.86 ? 0.35 : 0;
          const shade = Math.max(0.25, Math.min(1.25, 0.78 + facet + edge));
          const offset = (y * width + x) * 4;
          pixels[offset] = Math.min(255, (base[0] * shade) * fog + fogColor[0] * (1 - fog));
          pixels[offset + 1] = Math.min(255, (base[1] * shade) * fog + fogColor[1] * (1 - fog));
          pixels[offset + 2] = Math.min(255, (base[2] * shade) * fog + fogColor[2] * (1 - fog));
          pixels[offset + 3] = 255;
        }
      }
    }

    function render() {
      if (disposed || failed || !image || !zBuffer) return;
      const pixels = image.data;
      const dirX = Math.cos(camera.angle), dirY = Math.sin(camera.angle);
      const planeScale = width / height * 0.55;
      const planeX = -dirY * planeScale, planeY = dirX * planeScale;
      const focal = height / 1.1;
      const horizon = height / 2;

      // Row casting gives floor and ceiling textures the same perspective as walls,
      // blending smoothly into soft distance fog near the horizon.
      for (let y = Math.floor(horizon); y < height; y += 1) {
        const distance = 0.5 * focal / Math.max(0.5, y - horizon + 0.5);
        const stepX = distance * planeX * 2 / width, stepY = distance * planeY * 2 / width;
        let worldX = camera.x + distance * (dirX - planeX);
        let worldY = camera.y + distance * (dirY - planeY);
        const fog = Math.exp(-distance * 0.13);
        const invFog = 1 - fog;
        const light = (0.64 + 0.36 / (1 + distance * 0.05)) * fog;
        const fogR = fogColor[0] * invFog;
        const fogG = fogColor[1] * invFog;
        const fogB = fogColor[2] * invFog;
        for (let x = 0; x < width; x += 1) {
          const tx = Math.floor(worldX * textureSize) & textureMask;
          const ty = Math.floor(worldY * textureSize) & textureMask;
          const textureOffset = (ty * textureSize + tx) * 3;
          const floorOffset = (y * width + x) * 4;
          const ceilingOffset = ((height - y - 1) * width + x) * 4;
          pixels[floorOffset] = floorTexture[textureOffset] * light + fogR;
          pixels[floorOffset + 1] = floorTexture[textureOffset + 1] * light + fogG;
          pixels[floorOffset + 2] = floorTexture[textureOffset + 2] * light + fogB;
          pixels[floorOffset + 3] = 255;
          pixels[ceilingOffset] = ceilingTexture[textureOffset] * light + fogR;
          pixels[ceilingOffset + 1] = ceilingTexture[textureOffset + 1] * light + fogG;
          pixels[ceilingOffset + 2] = ceilingTexture[textureOffset + 2] * light + fogB;
          pixels[ceilingOffset + 3] = 255;
          worldX += stepX; worldY += stepY;
        }
      }

      // Each screen column marches across the map to the first wall. Perpendicular
      // distance keeps the perspective straight and fills zBuffer for 3D landmarks.
      for (let x = 0; x < width; x += 1) {
        const screenX = 2 * (x + 0.5) / width - 1;
        const rayX = dirX + planeX * screenX, rayY = dirY + planeY * screenX;
        let mapX = Math.floor(camera.x), mapY = Math.floor(camera.y);
        const deltaX = Math.abs(1 / (rayX || 1e-12)), deltaY = Math.abs(1 / (rayY || 1e-12));
        const stepX = rayX < 0 ? -1 : 1, stepY = rayY < 0 ? -1 : 1;
        let sideX = (rayX < 0 ? camera.x - mapX : mapX + 1 - camera.x) * deltaX;
        let sideY = (rayY < 0 ? camera.y - mapY : mapY + 1 - camera.y) * deltaY;
        let side = 0;
        for (let steps = 0; steps < mapSize * 2; steps += 1) {
          if (sideX < sideY) { sideX += deltaX; mapX += stepX; side = 0; }
          else { sideY += deltaY; mapY += stepY; side = 1; }
          if (!open(mapX, mapY)) break;
        }
        const distance = Math.max(0.02, side === 0 ? sideX - deltaX : sideY - deltaY);
        zBuffer[x] = distance;
        const wallHeight = focal / distance;
        const top = horizon - wallHeight / 2;
        const bottom = Math.min(height, Math.ceil(horizon + wallHeight / 2));
        const hit = side === 0 ? camera.y + distance * rayY : camera.x + distance * rayX;
        let textureX = Math.floor((hit - Math.floor(hit)) * textureSize);
        if ((side === 0 && rayX > 0) || (side === 1 && rayY < 0)) textureX = textureSize - textureX - 1;
        const fog = Math.exp(-distance * 0.13);
        const invFog = 1 - fog;
        const light = (side === 0 ? 1 : 0.84) * fog;
        const fogR = fogColor[0] * invFog;
        const fogG = fogColor[1] * invFog;
        const fogB = fogColor[2] * invFog;
        for (let y = Math.max(0, Math.floor(top)); y < bottom; y += 1) {
          const textureY = Math.min(textureMask, Math.max(0, Math.floor((y - top) / wallHeight * textureSize)));
          const textureOffset = (textureY * textureSize + textureX) * 3;
          const offset = (y * width + x) * 4;
          pixels[offset] = wallTexture[textureOffset] * light + fogR;
          pixels[offset + 1] = wallTexture[textureOffset + 1] * light + fogG;
          pixels[offset + 2] = wallTexture[textureOffset + 2] * light + fogB;
          pixels[offset + 3] = 255;
        }
      }

      for (const landmark of landmarks) {
        drawPolyhedron(pixels, landmark, dirX, dirY, planeX, planeY, focal, horizon);
      }
      context.putImageData(image, 0, 0);
    }

    // A paused or hidden scene schedules no frames. Reset the timestamp so a
    // resumed tab continues smoothly instead of jumping across elapsed wall time.
    function stop() {
      playing = false;
      lastTimestamp = null;
      if (frame !== null) {
        if (typeof cancelAnimationFrame === 'function') {
          try { cancelAnimationFrame(frame); } catch {}
        }
        frame = null;
      }
    }
    function fail() {
      if (failed || disposed) return;
      failed = true;
      stop();
      image = null;
      zBuffer = null;
      releaseBitmap();
      reportFailure();
    }
    function tick(timestamp) {
      frame = null;
      if (!playing || disposed || failed) return;
      try {
        const delta = lastTimestamp === null ? 0 : Math.min(0.08, Math.max(0, (timestamp - lastTimestamp) / 1000));
        lastTimestamp = timestamp;
        elapsed += delta;
        advance(delta);
        // Smooth 30fps cap keeps turns fluid while bounding software raster work.
        if (elapsed - lastPaint >= 1 / 30) { render(); lastPaint = elapsed; }
        frame = requestAnimationFrame(tick);
      } catch { fail(); }
    }
    function setPlaying(value) {
      if (disposed || failed) return;
      const next = Boolean(value) && typeof requestAnimationFrame === 'function';
      if (playing === next) return;
      if (!next) { stop(); return; }
      playing = true;
      lastTimestamp = null;
      try { frame = requestAnimationFrame(tick); } catch { fail(); }
    }
    function resize() {
      if (disposed || failed) return false;
      try {
        const rect = canvas.getBoundingClientRect?.() ?? {};
        const sourceWidth = Math.max(1, Number(rect.width) || canvas.parentElement?.clientWidth || 1024);
        const sourceHeight = Math.max(1, Number(rect.height) || canvas.parentElement?.clientHeight || 720);
        // Preserve the full viewport aspect ratio with a retro bitmap no larger
        // than 720x480. Reuse its allocation until the actual backing size changes.
        const scale = Math.min(1, 720 / sourceWidth, 480 / sourceHeight);
        const nextWidth = Math.max(1, Math.floor(sourceWidth * scale));
        const nextHeight = Math.max(1, Math.floor(sourceHeight * scale));
        if (width === nextWidth && height === nextHeight) return true;
        width = nextWidth; height = nextHeight;
        canvas.width = width; canvas.height = height;
        image = context.createImageData(width, height);
        zBuffer = new Float32Array(width);
        render();
        return true;
      } catch { fail(); return false; }
    }
    const onContextLost = () => fail();
    function destroy() {
      if (disposed) return;
      stop(); disposed = true; image = null; zBuffer = null;
      canvas?.removeEventListener?.('contextlost', onContextLost);
      releaseBitmap();
    }

    canvas?.addEventListener?.('contextlost', onContextLost);
    if (!resize()) {
      canvas?.removeEventListener?.('contextlost', onContextLost);
      return null;
    }
    return { setPlaying, resize, destroy };
  }

  window.SavepointMaze = { create: createMazeBackground };
})();
