import { buildBaseLabel, createBaseLabel } from './mesh-label.mjs';

export const MAX_VEHICLE_FILE_BYTES = 32 * 1024 * 1024;
export const MIN_SCULPTURE_LENGTH = 25;
export const MAX_SCULPTURE_LENGTH = 600;
export const SCULPTURE_PLATE_LENGTH_RATIO = 1.166;
const MAX_VEHICLE_TRIANGLES = 500_000;
const MAX_SCULPTURE_TRIANGLES = 180_000;
const IMPORT_AXES = ['x', 'y', 'z'];
const IMPORT_BODY_COLOR = [.58, .64, .70];
const IMPORT_BASE_COLOR = [.46, .49, .54];

function validateImportBounds(positions) {
  if (!positions || !positions.length || positions.length % 9 !== 0 || positions.length / 9 > MAX_VEHICLE_TRIANGLES) {
    throw new Error('Use a mesh with between 1 and 500,000 triangles.');
  }
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[i + axis];
      if (!Number.isFinite(value) || Math.abs(value) > 1e12) {
        throw new Error('The mesh contains invalid coordinates.');
      }
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
  }
  const size = max.map((value, axis) => value - min[axis]);
  const bySize = IMPORT_AXES.map((_, index) => index).sort((a, b) => size[b] - size[a]);
  if (size[bySize[0]] <= 0 || size[bySize[2]] / size[bySize[0]] < 1e-5) {
    throw new Error('The file needs a three-dimensional vehicle mesh.');
  }
  return {
    min, max,
    axes: { lengthAxis: IMPORT_AXES[bySize[0]], upAxis: IMPORT_AXES[bySize[2]] },
  };
}

function readBinaryVehicleStl(view, count) {
  const positions = new Float32Array(count * 9);
  for (let face = 0; face < count; face += 1) {
    const offset = 84 + face * 50 + 12;
    for (let axis = 0; axis < 9; axis += 1) {
      positions[face * 9 + axis] = view.getFloat32(offset + axis * 4, true);
    }
  }
  return positions;
}

function readAsciiVehicleStl(source) {
  const positions = [];
  let vertices = null;
  for (const line of source.split(/\r\n|\r|\n/)) {
    const words = line.trim().split(/\s+/);
    switch (words[0].toLowerCase()) {
      case 'facet':
        if (vertices !== null || words[1]?.toLowerCase() !== 'normal') throw new Error('Invalid STL facet.');
        vertices = [];
        break;
      case 'vertex': {
        if (!vertices || words.length !== 4 || vertices.length >= 9) throw new Error('Invalid STL vertex.');
        const point = words.slice(1).map(Number);
        if (!point.every(Number.isFinite)) throw new Error('Invalid STL coordinates.');
        vertices.push(...point);
        break;
      }
      case 'endfacet':
        if (!vertices || vertices.length !== 9) throw new Error('An STL facet must have three vertices.');
        if (positions.length >= MAX_VEHICLE_TRIANGLES * 9) throw new Error('The STL exceeds 500,000 triangles.');
        positions.push(...vertices);
        vertices = null;
        break;
      case 'solid':
      case 'endsolid':
      case 'outer':
      case 'endloop':
      case '':
        break;
      default:
        throw new Error('The text does not contain a valid ASCII STL.');
    }
  }
  if (vertices !== null) throw new Error('The STL ends in an unfinished facet.');
  return new Float32Array(positions);
}

function readVehicleObj(source) {
  const vertices = [];
  const faces = [];
  let triangleCount = 0;
  for (const raw of source.split(/\r\n|\r|\n/)) {
    const line = raw.split('#', 1)[0].trim();
    if (!line) continue;
    if (/^v\s/.test(line)) {
      if (vertices.length >= MAX_VEHICLE_TRIANGLES * 3) throw new Error('The OBJ exceeds the vertex limit.');
      const words = line.split(/\s+/);
      const point = words.slice(1, 4).map(Number);
      if (point.length !== 3 || !point.every(Number.isFinite)) throw new Error('Invalid OBJ coordinates.');
      vertices.push(point);
    }
    if (/^f\s/.test(line)) {
      if (line.length > 16_384) throw new Error('The OBJ contains an unusually large face. Triangulate it first.');
      const words = line.split(/\s+/).slice(1);
      if (words.length < 3 || words.length > 256) throw new Error('Unsupported OBJ face. Triangulate the mesh first.');
      const face = words.map((word) => {
        const component = word.split('/', 1)[0];
        if (!/^[+-]?\d{1,12}$/.test(component)) throw new Error('Invalid OBJ face index.');
        const index = Number(component);
        if (index < 0 && index + vertices.length >= 0) return index + vertices.length;
        if (index > 0) return index - 1;
        throw new Error('Invalid OBJ face index.');
      });
      triangleCount += face.length - 2;
      if (triangleCount > MAX_VEHICLE_TRIANGLES) throw new Error('The OBJ exceeds 500,000 triangles.');
      faces.push(face);
    }
  }

  const positions = new Float32Array(triangleCount * 9);
  let offset = 0;
  for (const face of faces) {
    const points = face.map((index) => {
      if (!vertices[index]) throw new Error('An OBJ face refers to a missing vertex.');
      return vertices[index];
    });
    for (let i = 2; i < points.length; i += 1) {
      positions.set(points[0], offset);
      positions.set(points[i - 1], offset + 3);
      positions.set(points[i], offset + 6);
      offset += 9;
    }
  }
  return positions;
}

/** Read only geometric positions. OBJ material and texture references are ignored. */
export function parseVehicleMesh(buffer, filename) {
  const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer;
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_VEHICLE_FILE_BYTES || bytes.byteLength === 0) {
    throw new Error('Choose an STL or OBJ file up to 32 MB.');
  }
  const extension = typeof filename === 'string' ? filename.toLowerCase().split('.').at(-1) : '';
  let positions;
  if (extension === 'stl') {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.byteLength >= 84 ? view.getUint32(80, true) : 0;
    if (count > 0 && 84 + count * 50 === view.byteLength) {
      if (count > MAX_VEHICLE_TRIANGLES) throw new Error('The STL exceeds 500,000 triangles.');
      positions = readBinaryVehicleStl(view, count);
    } else {
      let source;
      try {
        source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw new Error('Could not read this STL. Try exporting a new binary STL.');
      }
      positions = readAsciiVehicleStl(source);
    }
  } else if (extension === 'obj') {
    let source;
    try {
      source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Error('Could not read this OBJ as a text mesh.');
    }
    positions = readVehicleObj(source);
  } else {
    throw new Error('Choose an STL or OBJ mesh.');
  }
  const { axes } = validateImportBounds(positions);
  return { positions, axes, triangleCount: positions.length / 9 };
}

function importedClamp(number, low, high) {
  return Math.min(high, Math.max(low, number));
}

function importedNumber(number, fallback, low, high) {
  return importedClamp(Number.isFinite(number) ? number : fallback, low, high);
}

function importedColor(hex, fallback) {
  if (typeof hex !== 'string' || !/^#[\da-f]{6}$/i.test(hex)) return fallback;
  return [1, 3, 5].map((channel) => Number.parseInt(hex.slice(channel, channel + 2), 16) / 255);
}

function scaleVehicleToPlate(vehicle, options, length) {
  const { positions } = vehicle;
  const { min, max, axes } = validateImportBounds(positions);
  const lengthAxis = IMPORT_AXES.indexOf(options.lengthAxis ?? vehicle.axes?.lengthAxis ?? axes.lengthAxis);
  const upAxis = IMPORT_AXES.indexOf(options.upAxis ?? vehicle.axes?.upAxis ?? axes.upAxis);
  if (lengthAxis === -1 || upAxis === -1 || lengthAxis === upAxis) {
    throw new Error('Choose different axes for vehicle length and height.');
  }
  const widthAxis = 3 - lengthAxis - upAxis;
  const orientedAxes = [lengthAxis, widthAxis, upAxis];
  let inversions = 0;
  for (let i = 0; i < orientedAxes.length; i += 1) {
    for (let j = i + 1; j < orientedAxes.length; j += 1) {
      if (orientedAxes[i] > orientedAxes[j]) inversions += 1;
    }
  }
  const front = options.flipLength ? -1 : 1;
  const up = options.flipUp ? -1 : 1;
  const side = front * up * (inversions % 2 === 0 ? 1 : -1);
  const centerLength = (max[lengthAxis] + min[lengthAxis]) / 2;
  const centerWidth = (max[widthAxis] + min[widthAxis]) / 2;
  const ground = options.flipUp ? max[upAxis] : min[upAxis];
  const factor = length / (max[lengthAxis] - min[lengthAxis]);
  const width = (max[widthAxis] - min[widthAxis]) * factor;
  const height = (max[upAxis] - min[upAxis]) * factor;
  if (width > length * 2.5 || height > length * 2.5) {
    throw new Error('This orientation makes the vehicle too wide or tall. Check the length and up axes.');
  }

  const oriented = new Float32Array(positions.length);
  const triangleRanges = new Float32Array(2 * positions.length / 9);
  for (let i = 0; i < positions.length; i += 9) {
    for (let vertex = i; vertex < i + 9; vertex += 3) {
      oriented[vertex] = front * (positions[vertex + lengthAxis] - centerLength) * factor;
      oriented[vertex + 1] = side * (positions[vertex + widthAxis] - centerWidth) * factor;
      oriented[vertex + 2] = up * (positions[vertex + upAxis] - ground) * factor;
    }
    const a = oriented[i];
    const b = oriented[i + 3];
    const c = oriented[i + 6];
    const range = (i / 9) * 2;
    triangleRanges[range] = Math.min(a, b, c);
    triangleRanges[range + 1] = Math.max(a, b, c);
  }
  return { oriented, triangleRanges, width, height };
}

function vehicleCutSegments(source, plane, maximumSegments) {
  const { oriented, triangleRanges } = source;
  const segments = [];
  for (let range = 0, i = 0; range < triangleRanges.length; range += 2, i += 9) {
    if (triangleRanges[range] >= plane || triangleRanges[range + 1] <= plane) continue;
    let firstY;
    let firstZ;
    for (let edge = 0; edge < 9; edge += 3) {
      const a = i + edge;
      const b = i + (edge + 3) % 9;
      const xA = oriented[a];
      const xB = oriented[b];
      if ((xA < plane) === (xB < plane)) continue;
      const t = (plane - xA) / (xB - xA);
      const y = oriented[a + 1] + t * (oriented[b + 1] - oriented[a + 1]);
      const z = oriented[a + 2] + t * (oriented[b + 2] - oriented[a + 2]);
      if (firstY === undefined) {
        firstY = y;
        firstZ = z;
      } else {
        if (segments.length >= maximumSegments) {
          throw new Error('This mesh is too complex to slice. Try a simplified vehicle mesh.');
        }
        const segment = firstY <= y ? [firstY, firstZ, y, z] : [y, z, firstY, firstZ];
        segments.push(segment);
      }
    }
  }
  return segments;
}

function vehicleSectionBands(segments, length) {
  const bands = [];
  const minimumWidth = length * .012;
  const joinDistance = length * .008;
  let band = null;
  let maxY = -Infinity;
  for (const segment of segments.sort((a, b) => a[0] - b[0])) {
    const [left, , right] = segment;
    if (left > maxY + joinDistance) {
      if (band && maxY - band[0][0] >= minimumWidth) bands.push(band);
      band = [];
      maxY = right;
    } else {
      maxY = Math.max(maxY, right);
    }
    band.push(segment);
  }
  if (band && maxY - band[0][0] >= minimumWidth) bands.push(band);
  if (bands.length < 2) return bands;
  // A narrow, elevated detached feature would acquire a conspicuous post all
  // the way to the base. Keep broader sections and low wheel details.
  return bands.filter((pieces) => {
    const width = pieces.reduce((max, segment) => Math.max(max, segment[2]), -Infinity) - pieces[0][0];
    return width >= length * .032 || pieces.some(([, z0, , z1]) => Math.min(z0, z1) < length * .04);
  });
}

function fillVehicleSectionGaps(top) {
  let first = 0;
  while (first < top.length && !Number.isFinite(top[first])) first += 1;
  if (first === top.length) throw new Error('A vehicle section could not be sampled.');
  top.fill(top[first], 0, first);
  while (first < top.length - 1) {
    let next = first + 1;
    while (next < top.length && !Number.isFinite(top[next])) next += 1;
    const endpoint = Math.min(next, top.length - 1);
    const endTop = next < top.length ? top[next] : top[first];
    for (let i = first + 1; i <= endpoint; i += 1) {
      const fraction = (i - first) / (endpoint - first);
      top[i] = top[first] + fraction * (endTop - top[first]);
    }
    first = endpoint;
  }
}

function visibleVehicleProfiles(points, cutoff, minWidth) {
  const profiles = [];
  let profile = [];

  function finishProfile() {
    if (profile.length >= 2 && profile.at(-1).y - profile[0].y >= minWidth) {
      const previous = profiles.at(-1);
      // A microscopic dip at the cut plane should not bring two fins into
      // tangential contact after their vertices are rounded for STL.
      if (previous && profile[0].y - previous.at(-1).y < .002) previous.push(...profile.slice(1));
      else profiles.push(profile);
    }
    profile = [];
  }

  function crossing(a, b) {
    const fraction = (cutoff - a.top) / (b.top - a.top);
    return {
      y: a.y + (b.y - a.y) * fraction,
      top: cutoff,
    };
  }

  for (let i = 0; i < points.length; i += 1) {
    const current = points[i];
    const previous = points[i - 1];
    if (current.top >= cutoff) {
      if (previous && previous.top < cutoff && current.top > cutoff) {
        const edge = crossing(previous, current);
        if (current.y - edge.y >= .002) profile.push(edge);
      }
      profile.push(current);
    } else if (profile.length) {
      if (previous.top > cutoff) {
        const edge = crossing(previous, current);
        if (edge.y - previous.y >= .002) profile.push(edge);
      }
      finishProfile();
    }
  }
  if (profile.length) finishProfile();
  return profiles;
}

function sampleVehicleBand(segments, length, base, widthResolution, sinkDepth) {
  const left = segments[0][0];
  const right = segments.reduce((max, segment) => Math.max(max, segment[2]), -Infinity);
  const width = right - left;
  const intervals = importedClamp(Math.ceil(width / widthResolution), 10, 160);
  const top = Array(intervals + 1).fill(-Infinity);
  const step = width / intervals;
  const epsilon = 1e-7;

  for (const [y0, z0, y1, z1] of segments) {
    const first = Math.max(0, Math.ceil((y0 - left) / step - epsilon));
    const last = Math.min(intervals, Math.floor((y1 - left) / step + epsilon));
    for (let i = first; i <= last; i += 1) {
      const y = left + i * step;
      if (y1 - y0 < step * 1e-5) {
        top[i] = Math.max(top[i], z0, z1);
      } else {
        const fraction = importedClamp((y - y0) / (y1 - y0), 0, 1);
        const z = z0 + fraction * (z1 - z0);
        top[i] = Math.max(top[i], z);
      }
    }
  }
  fillVehicleSectionGaps(top);

  // Each retained upper profile is solid down to the plate. This keeps
  // undersides and holes in the source from creating elevated print islands.
  const lift = Math.max(.14, length * .0016) - sinkDepth;
  const minSectionThickness = Math.max(.12, length * .0013);
  const profile = top.map((z, i) => ({ y: left + i * step, top: z }));
  const profiles = sinkDepth ? visibleVehicleProfiles(profile, minSectionThickness - lift, Math.max(.36, length * .0045)) : [profile];
  return profiles.map((visible) => visible.map(({ y, top: z }) => ({
    y,
    top: base + Math.max(z + lift, minSectionThickness),
  })));
}

function importedFaceNormal(a, b, c) {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz);
  return length < 1e-12 ? null : [nx / length, ny / length, nz / length];
}

function importedSurfaceBuilder() {
  const positions = [];
  const normals = [];
  const colors = [];
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };

  function face(a, b, c, color) {
    if (positions.length >= MAX_SCULPTURE_TRIANGLES * 9) {
      throw new Error('The sculpture is too complex. Try fewer layers or simplify the source mesh.');
    }
    const normal = importedFaceNormal(a, b, c);
    if (!normal) throw new Error('The vehicle section is too thin to export.');
    for (const vertex of [a, b, c]) {
      positions.push(...vertex);
      normals.push(...normal);
      colors.push(...color);
      for (let axis = 0; axis < 3; axis += 1) {
        bounds.min[axis] = Math.min(bounds.min[axis], vertex[axis]);
        bounds.max[axis] = Math.max(bounds.max[axis], vertex[axis]);
      }
    }
  }

  function quad(a, b, c, d, color) {
    face(a, b, c, color);
    face(a, c, d, color);
  }

  function build() {
    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      colors: new Float32Array(colors),
      triangleCount: positions.length / 9,
      bounds,
    };
  }

  return { face, quad, build };
}

function importedPartSurface(sculpture, part) {
  if (!part) return sculpture;
  return {
    face(a, b, c, color) {
      sculpture.face(a, b, c, color);
      part.face(a, b, c, color);
    },
    quad(a, b, c, d, color) {
      sculpture.quad(a, b, c, d, color);
      part.quad(a, b, c, d, color);
    },
    contactFace: part.face,
    contactQuad: part.quad,
  };
}

function cutPoint(x, y, z) {
  return [Math.fround(x), Math.fround(y), Math.fround(z)];
}

function importedBaseRow(x, base, halfLength, halfWidth, radius, apronDepth, profiles = []) {
  const corner = Math.max(0, Math.abs(x) - halfLength + radius);
  const edge = halfWidth - radius + Math.sqrt(Math.max(0, radius ** 2 - corner ** 2));
  const front = -edge - apronDepth;
  const apron = apronDepth > 0 && Math.abs(x) <= halfLength - radius;
  const columns = apron ? [front, -halfWidth] : [front];
  const covered = new Set();
  for (const profile of profiles) {
    for (let i = 0; i < profile.length; i += 1) {
      if (i < profile.length - 1) covered.add(columns.length);
      columns.push(profile[i].y);
    }
  }
  columns.push(edge);
  return {
    top: columns.map((y) => cutPoint(x, y, base)),
    bottom: [cutPoint(x, front, 0), cutPoint(x, edge, 0)],
    covered,
    apron,
  };
}

function connectImportedBase(surface, a, b, color, underCar, writeContour) {
  function join(aRow, bRow, reverse) {
    let i = 0;
    let j = 0;
    while (i < aRow.length - 1 || j < bRow.length - 1) {
      const advanceLeft = j === bRow.length - 1
        || (i < aRow.length - 1 && aRow[i + 1][1] < bRow[j + 1][1]);
      const p = aRow[i];
      const q = bRow[j];
      const next = advanceLeft ? aRow[++i] : bRow[++j];
      if (reverse) surface.face(p, next, q, color);
      else surface.face(p, q, next, color);
    }
  }

  const skipApron = a.apron && b.apron ? 1 : 0;
  if (underCar) {
    for (let i = skipApron; i < a.top.length - 1; i += 1) {
      if (a.covered.has(i)) {
        if (writeContour) writeContour(i);
        else surface.contactQuad?.(a.top[i], b.top[i], b.top[i + 1], a.top[i + 1], color);
      } else {
        surface.quad(a.top[i], b.top[i], b.top[i + 1], a.top[i + 1], color);
      }
    }
  } else {
    join(a.top.slice(skipApron), b.top.slice(skipApron), false);
  }
  join(a.bottom, b.bottom, true);
  surface.quad(a.bottom[0], b.bottom[0], b.top[0], a.top[0], color);
  surface.quad(a.bottom.at(-1), a.top.at(-1), b.top.at(-1), b.bottom.at(-1), color);
}

function capImportedBase(surface, row, color, reverse) {
  for (let i = 0; i < row.top.length - 1; i += 1) {
    const side = [row.bottom[i], row.top[i], row.top[i + 1], row.bottom[i + 1]];
    if (reverse) side.reverse();
    surface.quad(...side, color);
  }
}

function buildImportedFin(surface, profile, start, end, base, color) {
  const aTop = profile.map(({ y, top }) => cutPoint(start, y, top));
  const bTop = profile.map(({ y, top }) => cutPoint(end, y, top));
  const aBottom = profile.map(({ y }) => cutPoint(start, y, base));
  const bBottom = profile.map(({ y }) => cutPoint(end, y, base));

  for (let i = 0; i < profile.length - 1; i += 1) {
    surface.quad(aTop[i], bTop[i], bTop[i + 1], aTop[i + 1], color);
    surface.quad(aBottom[i], aTop[i], aTop[i + 1], aBottom[i + 1], color);
    surface.quad(bBottom[i], bBottom[i + 1], bTop[i + 1], bTop[i], color);
    // The separate car part needs the reverse of the base's seam face.
    surface.contactQuad?.(aBottom[i], aBottom[i + 1], bBottom[i + 1], bBottom[i], color);
  }
  surface.quad(aBottom[0], bBottom[0], bTop[0], aTop[0], color);
  surface.quad(aBottom.at(-1), aTop.at(-1), bTop.at(-1), bBottom.at(-1), color);
}

function solidReliefCoordinates(span, divisions) {
  const inset = Math.min(.035, span * .001);
  const sampledSpan = span - 2 * inset;
  return [Math.fround(-span / 2), ...Array.from({ length: divisions + 1 }, (_, index) => (
    Math.fround((index / divisions - .5) * sampledSpan)
  )), Math.fround(span / 2)];
}

function sampleSolidReliefRow(segments, x, columns, cutoff, emptyLevel) {
  const top = Array(columns.length).fill(-Infinity);
  const intervals = columns.length - 3;
  const step = (columns.at(-2) - columns[1]) / intervals;
  for (const [y0, z0, y1, z1] of segments) {
    const first = Math.max(1, 1 + Math.ceil((y0 - columns[1]) / step - 1e-5));
    const last = Math.min(columns.length - 2, 1 + Math.floor((y1 - columns[1]) / step + 1e-5));
    for (let index = first; index <= last; index += 1) {
      const fraction = importedClamp((columns[index] - y0) / Math.max(1e-12, y1 - y0), 0, 1);
      const z = y1 - y0 < 1e-12 ? Math.max(z0, z1) : z0 + fraction * (z1 - z0);
      top[index] = Math.max(top[index], z);
    }
  }
  return columns.map((y, index) => ({
    x, y, level: Number.isFinite(top[index]) ? Math.max(.0001, Math.abs(top[index] - cutoff))
      * (top[index] >= cutoff ? 1 : -1) : emptyLevel,
  }));
}

function buildSolidReliefTriangle(vertices, base, wallHeight, baseSurface, carSurface, baseColor, bodyColor) {
  const baseVertices = [];
  const carVertices = [];
  const boundary = [];
  for (let i = 0; i < 3; i += 1) {
    const a = vertices[(i + 2) % 3];
    const b = vertices[i];
    const aInside = a.level > 0;
    const bInside = b.level > 0;
    if (aInside !== bInside) {
      // Always interpolate from the interior endpoint so adjacent triangles
      // compute identical Float32 vertices on their shared edge.
      const inner = aInside ? a : b;
      const outer = aInside ? b : a;
      const fraction = importedClamp(inner.level / (inner.level - outer.level), .02, .98);
      const edge = {
        x: inner.x + (outer.x - inner.x) * fraction,
        y: inner.y + (outer.y - inner.y) * fraction,
        level: 0,
      };
      carVertices.push(edge);
      baseVertices.push(edge);
      if (aInside) boundary[0] = edge;
      else boundary[1] = edge;
    }
    (bInside ? carVertices : baseVertices).push(b);
  }

  const bottom = ({ x, y }) => cutPoint(x, y, base);
  const top = ({ x, y, level }) => cutPoint(x, y, base + wallHeight + level);
  for (let i = 1; i < baseVertices.length - 1; i += 1) {
    baseSurface.face(bottom(baseVertices[0]), bottom(baseVertices[i]), bottom(baseVertices[i + 1]), baseColor);
  }
  for (let i = 1; i < carVertices.length - 1; i += 1) {
    const [a, b, c] = [carVertices[0], carVertices[i], carVertices[i + 1]];
    carSurface.face(top(a), top(b), top(c), bodyColor);
    baseSurface.contactFace?.(bottom(a), bottom(b), bottom(c), baseColor);
    carSurface.contactFace?.(bottom(a), bottom(c), bottom(b), bodyColor);
  }
  if (boundary.length > 0) {
    const [a, b] = boundary;
    carSurface.quad(bottom(a), bottom(b), top(b), top(a), bodyColor);
  }
}

/** Form a grounded vehicle relief and a single print-ready plate. */
export function generateImportedCarMesh(vehicle, options = {}) {
  if (!vehicle?.positions) throw new Error('Choose a vehicle mesh before generating a sculpture.');
  const solid = options.style === 'solid';
  const length = importedNumber(options.length, 88, MIN_SCULPTURE_LENGTH, MAX_SCULPTURE_LENGTH);
  const count = Math.round(importedNumber(options.layerCount, 38, 8, Math.min(70, Math.floor(length / 1.42))));
  const pitch = length / count;
  const layerThickness = importedNumber(options.layerThickness, pitch * .48, .75, pitch * .75);
  const baseThickness = importedNumber(options.baseThickness, length * .011, .75, length * .05);
  const source = scaleVehicleToPlate(vehicle, options, length);
  const maxSinkDepth = Math.floor(Math.min(12, source.height * .38) * 4) / 4;
  const sinkDepth = importedNumber(options.sinkDepth, 0, 0, maxSinkDepth);
  const bodyColor = importedColor(options.color, IMPORT_BODY_COLOR);
  const baseColor = importedColor(options.baseColor, IMPORT_BASE_COLOR);
  const surface = importedSurfaceBuilder();
  const separateParts = options.separateParts === true;
  const basePart = separateParts ? importedSurfaceBuilder() : null;
  const carPart = separateParts ? importedSurfaceBuilder() : null;
  const baseSurface = importedPartSurface(surface, basePart);
  const carSurface = importedPartSurface(surface, carPart);
  const highQuality = options.quality === 'export';
  const halfLength = length * SCULPTURE_PLATE_LENGTH_RATIO / 2;
  const halfWidth = source.width / 2 + length * .052;
  const radius = Math.min(length * .055, halfWidth * .38);
  const label = createBaseLabel(options.labelText, length);
  const apronDepth = label?.depth ?? 0;
  const apronRows = [];
  const row = (x, bands) => importedBaseRow(x, baseThickness, halfLength, halfWidth, radius, apronDepth, bands);
  const cornerSteps = highQuality ? 9 : 5;
  const cornerRows = Array.from({ length: cornerSteps }, (_, index) => (
    halfLength - radius + radius * Math.sin((index / cornerSteps) * Math.PI / 2)
  ));
  let last = row(-halfLength);
  capImportedBase(baseSurface, last, baseColor, false);

  function nextRow(next, underCar = false, writeContour) {
    connectImportedBase(baseSurface, last, next, baseColor, underCar, writeContour);
    if (next.apron) apronRows.push(next.top[0][0]);
    last = next;
  }
  for (const x of [...cornerRows].reverse()) nextRow(row(-x));

  const spacing = (length - layerThickness) / (count - 1);
  const widthResolution = length * (highQuality ? .0043 : .007);
  let segmentsAvailable = 2_500_000;

  function cutAt(plane) {
    const segments = vehicleCutSegments(source, plane + length * 1e-8, Math.min(100_000, segmentsAvailable));
    segmentsAvailable -= segments.length;
    return segments;
  }

  let layerCount = 0;
  if (solid) {
    // Use the uppermost source surface at each sampled XY point. Every
    // visible point has solid material beneath it all the way to the plate.
    const divisions = highQuality ? 176 : 104;
    const xRows = solidReliefCoordinates(length, divisions);
    const yColumns = solidReliefCoordinates(source.width,
      importedClamp(Math.round(divisions * source.width / length), 16, 144));
    const wallHeight = Math.max(.12, length * .0013);
    const cutoff = wallHeight - Math.max(.14, length * .0016) + sinkDepth;
    const emptyLevel = -Math.max(.25, length * .004);
    let previous;
    let hasRelief = false;
    for (const [i, x] of xRows.entries()) {
      const onBoundary = i === 0 || i === xRows.length - 1;
      const current = sampleSolidReliefRow(onBoundary ? [] : cutAt(x), x, yColumns, cutoff, emptyLevel);
      const next = row(x, [current]);
      nextRow(next, !!previous, (column) => {
        const j = column - (next.apron ? 2 : 1);
        const a = previous[j];
        const b = current[j];
        const c = current[j + 1];
        const d = previous[j + 1];
        buildSolidReliefTriangle([a, b, c], baseThickness, wallHeight, baseSurface, carSurface, baseColor, bodyColor);
        buildSolidReliefTriangle([a, c, d], baseThickness, wallHeight, baseSurface, carSurface, baseColor, bodyColor);
      });
      previous = current;
      hasRelief ||= current.some(({ level }) => level > 0);
    }
    if (!hasRelief) throw new Error('The source mesh did not produce a usable relief. Check the orientation or sink depth.');
  } else {
    for (let i = 0; i < count; i += 1) {
      const start = -length / 2 + i * spacing;
      const end = start + layerThickness;
      const bands = vehicleSectionBands(cutAt((start + end) / 2), length);
      if (bands.length === 0) continue;
      const sampled = bands.flatMap((band) => sampleVehicleBand(
        band, length, baseThickness, widthResolution, sinkDepth,
      ));
      if (sampled.length === 0) continue;
      nextRow(row(start, sampled));
      nextRow(row(end, sampled), true);
      for (const profile of sampled) buildImportedFin(carSurface, profile, start, end, baseThickness, bodyColor);
      layerCount += 1;
    }
    if (layerCount === 0) throw new Error('The source mesh did not produce any usable cross-sections.');
  }

  for (const x of [...cornerRows, halfLength]) nextRow(row(x));
  capImportedBase(baseSurface, last, baseColor, true);
  if (label) {
    const bounds = {
      minX: apronRows[0], maxX: apronRows.at(-1), xRows: apronRows,
      minY: Math.fround(-halfWidth - apronDepth), maxY: Math.fround(-halfWidth),
    };
    buildBaseLabel(label, bounds, baseThickness, baseSurface, carSurface, baseColor, bodyColor);
  }

  const sculpture = {
    ...surface.build(), layerCount, layerThickness: solid ? 0 : layerThickness, baseThickness, sinkDepth, maxSinkDepth,
  };
  if (separateParts) {
    sculpture.parts = [{ name: 'Base', ...basePart.build() }, { name: 'Car', ...carPart.build() }];
  }
  return sculpture;
}

/** Apply the same scale about the print origin to the mesh and its material parts. */
export function scalePrintMesh(mesh, scale) {
  if (scale === 1) return mesh;
  for (const { positions, bounds } of [mesh, ...(mesh.parts ?? [])]) {
    for (let i = 0; i < positions.length; i += 1) positions[i] *= scale;
    bounds.min = bounds.min.map((value) => value * scale);
    bounds.max = bounds.max.map((value) => value * scale);
  }
  return mesh;
}

/** Use the same axes and scale to compare the uncut source in the 3D stage. */
export function createSourcePreview(vehicle, options = {}) {
  if (!vehicle?.positions) throw new Error('Choose a vehicle mesh before viewing the source.');
  const length = importedNumber(options.length, 88, MIN_SCULPTURE_LENGTH, MAX_SCULPTURE_LENGTH);
  const baseThickness = importedNumber(options.baseThickness, length * .011, .75, length * .05);
  const { oriented: positions, width, height } = scaleVehicleToPlate(vehicle, options, length);
  const color = importedColor(options.color, IMPORT_BODY_COLOR);
  const lift = baseThickness + Math.max(.14, length * .0016);
  const normals = new Float32Array(positions.length);
  const colors = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 9) {
    const normal = importedFaceNormal(
      positions.subarray(i, i + 3), positions.subarray(i + 3, i + 6), positions.subarray(i + 6, i + 9),
    ) ?? [0, 0, 1];
    for (let offset = i; offset < i + 9; offset += 3) {
      positions[offset + 2] += lift;
      normals.set(normal, offset);
      colors.set(color, offset);
    }
  }
  return {
    positions, normals, colors,
    triangleCount: positions.length / 9,
    bounds: { min: [-length / 2, -width / 2, lift], max: [length / 2, width / 2, height + lift] },
  };
}
