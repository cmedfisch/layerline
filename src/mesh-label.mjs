import { labelGlyphData } from './mesh-label-font.mjs';

const labelGlyphCache = new Map();
const inkThreshold = 7.5;

function getLabelGlyph(character) {
  const key = Object.hasOwn(labelGlyphData, character) ? character : '?';
  if (!labelGlyphCache.has(key)) {
    const [advance, left, top, width, height, packed] = labelGlyphData[key];
    const alpha = new Uint8Array(width * height);
    let index = 0;
    for (const byte of atob(packed)) {
      const run = byte.charCodeAt(0);
      const end = index + (run >> 4) + 1;
      alpha.fill(run & 15, index, end);
      index = end;
    }
    labelGlyphCache.set(key, { advance, left, top, width, height, alpha });
  }
  return labelGlyphCache.get(key);
}

/** Fit one line of lettering to the front of the base in millimeters. */
export function createBaseLabel(text, length) {
  if (typeof text !== 'string') return null;
  const cleaned = text.normalize('NFC').replace(/\s+/gu, ' ').trim();
  const characters = Array.from(cleaned).slice(0, 24);
  if (!characters.length) return null;

  const glyphs = [];
  let cursor = 0;
  for (const character of characters) {
    if (character === ' ') {
      cursor += 7;
      continue;
    }
    const glyph = getLabelGlyph(character);
    glyphs.push({ ...glyph, left: glyph.left + cursor });
    cursor += glyph.advance + 1;
  }

  // Glyph pixels are centered on integer coordinates. Leave an empty sample
  // around the ink so every outline closes inside the rectangular base patch.
  const left = Math.min(...glyphs.map((glyph) => glyph.left)) - 1;
  const right = Math.max(...glyphs.map((glyph) => glyph.left + glyph.width)) + 1;
  const bottom = Math.min(...glyphs.map((glyph) => glyph.top - glyph.height)) - 1;
  const top = Math.max(...glyphs.map((glyph) => glyph.top)) + 1;
  const margin = Math.max(0.9, Math.min(1.8, length * 0.012));
  const scaleY = Math.max(3.5, Math.min(8, length * 0.05)) / 22;
  const scaleX = Math.min(scaleY, (length * 0.95 - margin * 2) / (right - left));
  const inkWidth = (right - left) * scaleX;
  const inkDepth = (top - bottom) * scaleY;
  return {
    glyphs, left, bottom, scaleX, scaleY, inkWidth, inkDepth,
    width: inkWidth + margin * 2,
    depth: inkDepth + margin * 2,
    height: Math.max(0.65, Math.min(1.5, length * 0.009)),
  };
}

function labelAlpha(glyph, x, y) {
  const glyphX = x - glyph.left;
  const glyphY = glyph.top - y;
  const i = Math.floor(glyphX);
  const j = Math.floor(glyphY);
  const dx = glyphX - i;
  const dy = glyphY - j;
  const { alpha, width, height } = glyph;
  const pixel = (column, row) => column < 0 || column >= width || row < 0 || row >= height
    ? 0 : alpha[row * width + column];
  return (1 - dy) * ((1 - dx) * pixel(i, j) + dx * pixel(i + 1, j))
    + dy * ((1 - dx) * pixel(i, j + 1) + dx * pixel(i + 1, j + 1));
}

function labelPoint(x, y, z) {
  return [Math.fround(x), Math.fround(y), Math.fround(z)];
}

function joinLabelPerimeters(surface, color, outer, inner, axis, direction) {
  let i = 0;
  let j = 0;
  while (i + 1 < outer.length || j + 1 < inner.length) {
    const advanceOuter = j + 1 === inner.length || (i + 1 < outer.length
      && direction * (outer[i + 1][axis] - inner[j + 1][axis]) <= 0);
    if (advanceOuter) {
      surface.face(outer[i], outer[i + 1], inner[j], color);
      i += 1;
    } else {
      surface.face(outer[i], inner[j + 1], inner[j], color);
      j += 1;
    }
  }
}

/** Replace a rectangular patch of the base's top face with raised lettering. */
export function buildBaseLabel(label, bounds, baseZ, baseSurface, carSurface, baseColor, carColor) {
  const { minX, maxX, minY, maxY, xRows = [minX, maxX] } = bounds;
  const inkMinX = (minX + maxX - label.inkWidth) / 2;
  const inkMinY = (minY + maxY - label.inkDepth) / 2;
  const raisedZ = Math.fround(baseZ + label.height);
  const columns = Math.ceil(label.inkWidth / Math.max(.08, label.scaleX));
  const rows = Math.ceil(label.inkDepth / Math.max(.15, label.scaleY));
  const raised = ([x, y]) => [x, y, raisedZ];

  const sampleColumns = Array.from({ length: columns + 1 }, (_, column) => {
    const inkX = column / columns * label.inkWidth;
    const sampleX = inkX / label.scaleX + label.left;
    const nearby = label.glyphs.filter(({ left, width }) => sampleX >= left - 1 && sampleX <= left + width);
    return { inkX, sampleX, nearby };
  });
  const samples = Array.from({ length: rows + 1 }, (_, row) => {
    const inkY = row / rows * label.inkDepth;
    const sampleY = inkY / label.scaleY + label.bottom;
    return sampleColumns.map(({ inkX, sampleX, nearby }, column) => ({
      point: labelPoint(inkMinX + inkX, inkMinY + inkY, baseZ),
      opacity: Math.max(0, ...nearby.map((glyph) => labelAlpha(glyph, sampleX, sampleY))),
      id: row * (columns + 1) + column,
    }));
  });

  function contourPoint(first, second) {
    const [a, b] = first.id < second.id ? [first, second] : [second, first];
    // Keep contour vertices away from lattice corners so they stay distinct
    // after writing 32-bit positions for the STL and 3MF.
    const t = Math.max(.14, Math.min(.86, (inkThreshold - a.opacity) / (b.opacity - a.opacity)));
    return labelPoint(a.point[0] + t * (b.point[0] - a.point[0]),
      a.point[1] + t * (b.point[1] - a.point[1]), baseZ);
  }

  function emitLabelTriangle(a, b, c) {
    carSurface.face(raised(a), raised(b), raised(c), carColor);
    baseSurface.contactFace?.(a, b, c, baseColor);
    carSurface.contactFace?.(a, c, b, carColor);
  }

  function emitCellTriangle(a, b, c) {
    const ink = [a.opacity > inkThreshold, b.opacity > inkThreshold, c.opacity > inkThreshold];
    if (ink[0] === ink[1] && ink[1] === ink[2]) {
      if (ink[0]) emitLabelTriangle(a.point, b.point, c.point);
      else baseSurface.face(a.point, b.point, c.point, baseColor);
      return;
    }

    const empty = [];
    const filled = [];
    const corners = [a, b, c];
    let enter;
    let leave;
    for (let index = 0; index < corners.length; index += 1) {
      const next = (index + 1) % corners.length;
      (ink[index] ? filled : empty).push(corners[index].point);
      if (ink[index] !== ink[next]) {
        const point = contourPoint(corners[index], corners[next]);
        filled.push(point);
        empty.push(point);
        if (ink[index]) leave = point;
        else enter = point;
      }
    }
    for (let i = 1; i + 1 < empty.length; i += 1) baseSurface.face(empty[0], empty[i], empty[i + 1], baseColor);
    for (let i = 1; i + 1 < filled.length; i += 1) emitLabelTriangle(filled[0], filled[i], filled[i + 1]);
    carSurface.quad(leave, enter, raised(enter), raised(leave), carColor);
  }

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const a = samples[row][column];
      const b = samples[row][column + 1];
      const c = samples[row + 1][column + 1];
      const d = samples[row + 1][column];
      if ((row + column) % 2 === 0) {
        emitCellTriangle(a, b, c);
        emitCellTriangle(a, c, d);
      } else {
        emitCellTriangle(a, b, d);
        emitCellTriangle(b, c, d);
      }
    }
  }

  const point = (x, y) => labelPoint(x, y, baseZ);
  const outerFront = xRows.map((x) => point(x, minY));
  const outerBack = xRows.map((x) => point(x, maxY)).reverse();
  const front = samples[0].map((sample) => sample.point);
  const back = samples.at(-1).map((sample) => sample.point).reverse();
  const right = samples.map((row) => row.at(-1).point);
  const left = samples.map((row) => row[0].point).reverse();
  joinLabelPerimeters(baseSurface, baseColor, outerFront, front, 0, 1);
  joinLabelPerimeters(baseSurface, baseColor, [outerFront.at(-1), outerBack[0]], right, 1, 1);
  joinLabelPerimeters(baseSurface, baseColor, outerBack, back, 0, -1);
  joinLabelPerimeters(baseSurface, baseColor, [outerBack.at(-1), outerFront[0]], left, 1, -1);
}
