function matches(bytes, offset, signature) {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}
const tag = (bytes, offset, value) => matches(bytes, offset, [...value].map(char => char.charCodeAt(0)));
export const MAX_COVER_BYTES = 5242880;
export const COVER_VALIDATION_VERSION = '2';
export const IMPORTED_COVER_DISPOSITION = `inline; filename="savepoint-validated-cover-v${COVER_VALIDATION_VERSION}"`;
const maxCanvasPixels = 40000000;
const maxAnimatedPixels = 100000000;
const maxFrames = 600;
const boundedDimensions = (width, height) => width > 0 && height > 0 && width <= 8192 && height <= 8192
  && width * height <= maxCanvasPixels;
const uint24 = (view, offset) => view.getUint16(offset, true) + 65536 * view.getUint8(offset + 2);

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function crc32(bytes, start, end) {
  let value = 0xffffffff;
  for (let offset = start; offset < end; offset++) value = (value >>> 8) ^ crcTable[(value ^ bytes[offset]) & 255];
  return (value ^ 0xffffffff) >>> 0;
}

// This header probe may accept a truncated image. Use validatedCoverInfo before storing a cover.
export function imageInfo(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let type, width, height;
  if (bytes.length >= 24 && matches(bytes, 0, [137,80,78,71,13,10,26,10]) && tag(bytes, 12, 'IHDR')) {
    type = 'image/png';
    width = view.getUint32(16);
    height = view.getUint32(20);
  } else if (bytes.length >= 13 && (tag(bytes, 0, 'GIF87a') || tag(bytes, 0, 'GIF89a'))) {
    type = 'image/gif';
    width = view.getUint16(6, true);
    height = view.getUint16(8, true);
  } else if (bytes.length >= 26 && tag(bytes, 0, 'RIFF') && tag(bytes, 8, 'WEBP') && view.getUint32(4, true) + 8 <= bytes.length) {
    type = 'image/webp';
    if (bytes.length >= 30 && tag(bytes, 12, 'VP8X')) {
      width = uint24(view, 24) + 1;
      height = uint24(view, 27) + 1;
    } else if (tag(bytes, 12, 'VP8L') && bytes[20] === 47) {
      const bits = view.getUint32(21, true);
      width = 1 + (bits & 0x3fff);
      height = 1 + ((bits >>> 14) & 0x3fff);
    } else if (bytes.length >= 30 && tag(bytes, 12, 'VP8 ') && matches(bytes, 23, [0x9d,0x01,0x2a])) {
      width = view.getUint16(26, true) & 0x3fff;
      height = view.getUint16(28, true) & 0x3fff;
    }
  } else if (bytes.length >= 12 && matches(bytes, 0, [255,216,255])) {
    type = 'image/jpeg';
    let offset = 2;
    while (offset + 8 < bytes.length && bytes[offset] === 255) {
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 218 || marker === 217 || offset + 2 > bytes.length) break;
      const size = view.getUint16(offset);
      if (size < 2 || offset + size > bytes.length) break;
      if (size >= 8 && marker >= 192 && marker <= 207 && ![196,200,204].includes(marker)) {
        height = view.getUint16(offset + 3);
        width = view.getUint16(offset + 5);
        break;
      }
      offset += size;
    }
  } else if (bytes.length >= 32 && tag(bytes, 4, 'ftyp')) {
    const length = view.getUint32(0);
    if (length < 16 || length > 128 || length > bytes.length) return null;
    let avif = tag(bytes, 8, 'avif') || tag(bytes, 8, 'avis');
    for (let i = 16; i + 4 <= length && !avif; i += 4) avif = tag(bytes, i, 'avif') || tag(bytes, i, 'avis');
    if (avif) {
      type = 'image/avif';
      const dimensions = avifInfo(view, length, bytes.length);
      if (dimensions) ({ width, height } = dimensions);
    }
  }
  return type && width > 0 && height > 0 ? { type, width, height } : null;
}

function completePng(bytes, view, { width, height }) {
  if (view.getUint32(8) !== 13 || view.byteLength < 33 || bytes[26] || bytes[27] || bytes[28] > 1) return false;
  const depths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
  if (!depths[bytes[25]]?.includes(bytes[24])) return false;
  let data = false;
  let declaredFrames = 0;
  let frames = 0;
  let pixels = 0;
  for (let offset = 8; offset + 12 <= view.byteLength;) {
    const size = view.getUint32(offset);
    const kind = view.getUint32(offset + 4);
    const end = offset + size + 12;
    if (end > view.byteLength || crc32(bytes, offset + 4, end - 4) !== view.getUint32(end - 4)) return false;
    if (kind === 0x6163544c) { // acTL
      if (data || declaredFrames || size !== 8) return false;
      declaredFrames = view.getUint32(offset + 8);
      if (!declaredFrames || declaredFrames > maxFrames) return false;
    }
    if (kind === 0x6663544c) { // fcTL
      if (size !== 26 || ++frames > declaredFrames) return false;
      const frameWidth = view.getUint32(offset + 12);
      const frameHeight = view.getUint32(offset + 16);
      pixels += frameWidth * frameHeight;
      if (!boundedDimensions(frameWidth, frameHeight) || pixels > maxAnimatedPixels
        || view.getUint32(offset + 20) + frameWidth > width || view.getUint32(offset + 24) + frameHeight > height) return false;
    }
    offset = end;
    if (kind === 0x49444154 && size > 0) data = true; // IDAT
    if (kind === 0x49454e44) return data && frames === declaredFrames && !size && offset === view.byteLength; // IEND
  }
  return false;
}

function completeJpeg(bytes, view) {
  let offset = 2;
  let scan = false;
  let data = false;
  while (offset < bytes.length) {
    if (scan) {
      const markerOffset = bytes.indexOf(255, offset);
      if (markerOffset < 0) return false;
      data ||= markerOffset > offset;
      offset = markerOffset;
    } else if (bytes[offset] !== 255) return false;
    while (bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if (marker === 217) return data && offset === bytes.length;
    if (scan && marker === 0) {
      data = true; // Escaped 0xff in the entropy-coded data.
      continue;
    }
    if (scan && marker >= 208 && marker <= 215) continue;
    if (marker === 1) continue;
    if (!marker || marker === 216 || offset + 2 > bytes.length) return false;
    const size = view.getUint16(offset);
    if (size < 2 || offset + size > bytes.length) return false;
    scan = marker === 218;
    if (scan && size < 6) return false;
    offset += size;
  }
  return false;
}

function skipGifBlocks(bytes, offset) {
  for (;;) {
    const size = bytes[offset++];
    if (size === 0) return offset;
    if (size === undefined || offset + size > bytes.length) return -1;
    offset += size;
  }
}

function completeGif(bytes, view, { width, height }) {
  let offset = 13 + (bytes[10] & 128 ? 3 * (2 << (bytes[10] & 7)) : 0);
  let frames = 0;
  let pixels = 0;
  while (offset < bytes.length) {
    const marker = bytes[offset++];
    if (marker === 59) return frames > 0 && offset === bytes.length;
    if (marker === 33) {
      offset = skipGifBlocks(bytes, offset + 1); // Extension label.
    } else if (marker === 44 && offset + 9 < bytes.length) {
      const frameWidth = view.getUint16(offset + 4, true);
      const frameHeight = view.getUint16(offset + 6, true);
      if (!boundedDimensions(frameWidth, frameHeight) || view.getUint16(offset, true) + frameWidth > width
        || view.getUint16(offset + 2, true) + frameHeight > height || ++frames > maxFrames) return false;
      pixels += frameWidth * frameHeight;
      if (pixels > maxAnimatedPixels) return false;
      const flags = bytes[offset + 8];
      offset += 9 + (flags & 128 ? 3 * (2 << (flags & 7)) : 0);
      const codeSize = bytes[offset++];
      if (codeSize < 2 || codeSize > 8 || !bytes[offset]) return false;
      offset = skipGifBlocks(bytes, offset);
    } else return false;
    if (offset < 0) return false;
  }
  return false;
}

function webpPicture(view, type, start, size, width, height) {
  if (type === 0x5650384c && size > 5 && view.getUint8(start) === 47) { // VP8L
    const bits = view.getUint32(start + 1, true);
    return 1 + (bits & 0x3fff) === width && 1 + ((bits >>> 14) & 0x3fff) === height;
  }
  return type === 0x56503820 && size > 10 && view.getUint8(start + 3) === 0x9d
    && view.getUint16(start + 4) === 0x012a && (view.getUint16(start + 6, true) & 0x3fff) === width
    && (view.getUint16(start + 8, true) & 0x3fff) === height;
}

function webpFrames(view, offset, end, width, height, animation = true) {
  let pictures = 0;
  let frames = 0;
  let pixels = 0;
  while (offset + 8 <= end) {
    const type = view.getUint32(offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    offset = start + size + (size & 1);
    if (offset > end) return false;
    if (type === 0x56503820 || type === 0x5650384c) {
      if (++pictures > 1 || !webpPicture(view, type, start, size, width, height)) return false;
    }
    if (type === 0x414e4d46) { // ANMF
      if (!animation || size <= 16 || ++frames > maxFrames) return false;
      const frameWidth = uint24(view, start + 6) + 1;
      const frameHeight = uint24(view, start + 9) + 1;
      pixels += frameWidth * frameHeight;
      if (!boundedDimensions(frameWidth, frameHeight) || pixels > maxAnimatedPixels
        || 2 * uint24(view, start) + frameWidth > width || 2 * uint24(view, start + 3) + frameHeight > height
        || !webpFrames(view, start + 16, start + size, frameWidth, frameHeight, false)) return false;
    }
  }
  return offset === end && (frames > 0 ? !pictures : pictures === 1);
}

function readBoxHeader(view, offset, end) {
  if (offset + 8 > end) return null;
  const type = view.getUint32(offset + 4);
  let size = view.getUint32(offset);
  let header = 8;
  if (size === 1) {
    header = 16;
    if (offset + header > end) return null;
    const wide = view.getBigUint64(offset + 8);
    if (wide > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    size = Number(wide);
  } else if (size === 0) size = end - offset;
  if (size < header || size > end - offset) return null;
  return { type, size, header, end: offset + size };
}

function avifSampleTable(view, offset, end) {
  let width = 0;
  let height = 0;
  let samples = 0;
  let hasVisual = false;
  let hasSizes = false;
  while (offset + 8 <= end) {
    const box = readBoxHeader(view, offset, end);
    if (!box) return null;
    if (box.type === 0x73747364) { // stsd
      if (box.size < box.header + 8) return null;
      const entries = view.getUint32(offset + box.header + 4);
      let entryOffset = offset + box.header + 8;
      for (let index = 0; index < entries; index++) {
        const entry = readBoxHeader(view, entryOffset, box.end);
        if (!entry) return null;
        if (entry.type === 0x61763031) { // av01
          if (entry.size < entry.header + 78) return null;
          const entryWidth = view.getUint16(entryOffset + entry.header + 24);
          const entryHeight = view.getUint16(entryOffset + entry.header + 26);
          if (!boundedDimensions(entryWidth, entryHeight)) return null;
          hasVisual = true;
          width = Math.max(width, entryWidth);
          height = Math.max(height, entryHeight);
        }
        entryOffset = entry.end;
      }
      if (entryOffset !== box.end) return null;
    } else if (box.type === 0x7374737a) { // stsz
      if (box.size < box.header + 12) return null;
      samples = view.getUint32(offset + box.header + 8);
      hasSizes = true;
    }
    offset = box.end;
  }
  if (offset !== end) return null;
  if (!hasVisual) return { hasVisual: false, width: 0, height: 0, samples: 0 };
  if (!hasSizes || samples < 1 || samples > maxFrames || samples * width * height > maxAnimatedPixels) return null;
  return { hasVisual: true, width, height, samples };
}

function avifContainer(view, offset, end, path) {
  let found = null;
  while (offset + 8 <= end) {
    const box = readBoxHeader(view, offset, end);
    if (!box) return null;
    if (box.type === path[0]) {
      const inner = path.length === 1
        ? avifSampleTable(view, offset + box.header, box.end)
        : avifContainer(view, offset + box.header, box.end, path.slice(1));
      if (!inner) return null;
      if (inner.hasVisual) {
        if (found) return null;
        found = inner;
      }
    }
    offset = box.end;
  }
  return offset === end ? (found ?? { hasVisual: false, width: 0, height: 0, samples: 0 }) : null;
}

function avifMovie(view, offset, end) {
  let frames = 0;
  let pixels = 0;
  let dimensions = null;
  while (offset + 8 <= end) {
    const box = readBoxHeader(view, offset, end);
    if (!box) return null;
    if (box.type === 0x7472616b) { // trak
      const track = avifContainer(view, offset + box.header, box.end, [0x6d646961, 0x6d696e66, 0x7374626c]);
      if (!track) return null;
      if (track.hasVisual) {
        frames += track.samples;
        pixels += track.samples * track.width * track.height;
        if (frames > maxFrames || pixels > maxAnimatedPixels) return null;
        dimensions ??= { width: track.width, height: track.height };
      }
    }
    offset = box.end;
  }
  return offset === end && dimensions ? { dimensions } : null;
}

// Follow only the expected AVIF nesting paths (meta → iprp → ipco → ispe and
// moov → trak → mdia → minf → stbl → stsd/stsz). This bounds recursion and
// keeps each child box inside its parent.
function avifBoxes(view, offset, end, scope = 'root') {
  let metadata = false;
  let data = false;
  let properties = false;
  let dimensions = false;
  let firstDimensions = null;
  while (offset + 8 <= end) {
    const box = readBoxHeader(view, offset, end);
    if (!box) return null;
    const { type, size, header } = box;
    if (scope === 'root' && type === 0x6d657461) { // meta (FullBox)
      if (size < header + 4) return null;
      const inner = avifBoxes(view, offset + header + 4, box.end, 'metadata');
      if (!inner) return null;
      metadata = true;
      data ||= inner.data;
      properties ||= inner.properties;
      dimensions ||= inner.dimensions;
      firstDimensions ??= inner.firstDimensions;
    } else if ((scope === 'metadata' && type === 0x69707270) || (scope === 'properties' && type === 0x6970636f)) { // iprp / ipco
      const inner = avifBoxes(view, offset + header, box.end, scope === 'metadata' ? 'properties' : 'dimensions');
      if (!inner) return null;
      properties = true;
      dimensions ||= inner.dimensions;
      firstDimensions ??= inner.firstDimensions;
    } else if (scope === 'dimensions' && type === 0x69737065) { // ispe (FullBox)
      if (size !== header + 12) return null;
      const width = view.getUint32(offset + header + 4);
      const height = view.getUint32(offset + header + 8);
      if (!boundedDimensions(width, height)) return null;
      dimensions = true;
      firstDimensions ??= { width, height };
    } else if (scope === 'root' && type === 0x6d6f6f76) { // moov
      const movie = avifMovie(view, offset + header, box.end);
      if (!movie) return null;
      metadata = true;
      dimensions = true;
      firstDimensions ??= movie.dimensions;
    }
    if (((scope === 'root' && type === 0x6d646174) || (scope === 'metadata' && type === 0x69646174)) && size > header) data = true;
    offset = box.end;
  }
  return offset === end ? { metadata, data, properties, dimensions, firstDimensions } : null;
}

function avifInfo(view, offset, end) {
  while (offset + 8 <= end) {
    const box = readBoxHeader(view, offset, end);
    if (!box) return null;
    if (box.type === 0x6d657461) {
      if (box.size < box.header + 4) return null;
      const inner = avifBoxes(view, offset + box.header + 4, box.end, 'metadata');
      if (inner?.firstDimensions) return inner.firstDimensions;
    } else if (box.type === 0x6d6f6f76) {
      const movie = avifMovie(view, offset + box.header, box.end);
      if (movie?.dimensions) return movie.dimensions;
    }
    offset = box.end;
  }
  return null;
}

// Bound both the stored bytes and the decoded canvas. Check complete container
// framing without decompressing image pixels in the Worker.
export function validatedCoverInfo(bytes) {
  if (bytes.length > MAX_COVER_BYTES) return null;
  const info = imageInfo(bytes);
  if (!info || !boundedDimensions(info.width, info.height)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let complete;
  switch (info.type) {
    case 'image/jpeg': complete = completeJpeg(bytes, view); break;
    case 'image/png': complete = completePng(bytes, view, info); break;
    case 'image/gif': complete = completeGif(bytes, view, info); break;
    case 'image/webp': {
      const riffEnd = view.getUint32(4, true) + 8;
      complete = riffEnd === bytes.length && webpFrames(view, 12, riffEnd, info.width, info.height);
      break;
    }
    case 'image/avif': {
      const boxes = avifBoxes(view, 0, bytes.length);
      complete = Boolean(boxes?.metadata && boxes.data && boxes.dimensions);
      break;
    }
  }
  return complete ? info : null;
}
