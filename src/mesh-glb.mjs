// Read position and index accessors from uncompressed, self-contained glTF 2.0 files.
const GLB_JSON = 0x4e4f534a;
const GLB_BINARY = 0x004e4942;
const GLB_FORMATS = {
  5120: [1, 'getInt8', 127],
  5121: [1, 'getUint8', 255],
  5122: [2, 'getInt16', 32767],
  5123: [2, 'getUint16', 65535],
  5125: [4, 'getUint32', 4294967295],
  5126: [4, 'getFloat32', 0],
};
const GLB_MAX_TRIANGLES = 500_000;

function badGLB() {
  return new Error('This GLB is incomplete or has an invalid mesh.');
}

function readGLB(file) {
  const source = new DataView(file);
  if (source.byteLength < 20 || source.getUint32(0, true) !== 0x46546c67
    || source.getUint32(4, true) !== 2 || source.getUint32(8, true) !== source.byteLength) {
    throw badGLB();
  }
  let document;
  let binary;
  for (let offset = 12; offset + 8 <= source.byteLength;) {
    const length = source.getUint32(offset, true);
    const type = source.getUint32(offset + 4, true);
    const start = offset + 8;
    if (length % 4 !== 0 || start + length > source.byteLength) throw badGLB();
    if (type === GLB_JSON && !document) {
      try {
        document = JSON.parse(new TextDecoder().decode(new Uint8Array(file, start, length)));
      } catch {
        throw badGLB();
      }
    }
    if (type === GLB_BINARY && !binary) binary = new DataView(file, start, length);
    offset = start + length;
  }
  if (!document || !binary || document.asset?.version !== '2.0' || !Array.isArray(document.nodes)) throw badGLB();
  return { document, binary };
}

function glbTransform(node) {
  if (node.matrix) {
    if (node.matrix.length !== 16 || !node.matrix.every(Number.isFinite)) throw badGLB();
    return node.matrix;
  }
  const [x, y, z, w] = node.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale || [1, 1, 1];
  const [tx, ty, tz] = node.translation || [0, 0, 0];
  const values = [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
  if (!values.every(Number.isFinite)) throw badGLB();
  return values;
}

function glbMultiply(left, right) {
  const matrix = new Float64Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      const offset = column * 4;
      matrix[offset + row] = left[row] * right[offset] + left[row + 4] * right[offset + 1]
        + left[row + 8] * right[offset + 2] + left[row + 12] * right[offset + 3];
    }
  }
  return matrix;
}

function glbAccessor(document, binary, accessorId, components) {
  const accessor = document.accessors?.[accessorId];
  const view = document.bufferViews?.[accessor?.bufferView];
  const format = GLB_FORMATS[accessor?.componentType];
  if (!accessor || !view || !format || view.buffer !== 0 || document.buffers?.[0]?.uri || accessor.sparse
    || accessor.type !== (components === 3 ? 'VEC3' : 'SCALAR') || !Number.isInteger(accessor.count)
    || accessor.count < 1) throw badGLB();
  if (view.extensions?.EXT_meshopt_compression) {
    throw new Error('This GLB uses mesh compression. Export it from your modeling app as STL or uncompressed GLB.');
  }
  if (components === 1 && ![5121, 5123, 5125].includes(accessor.componentType)) throw badGLB();
  const [bytes, read, divisor] = format;
  const viewStart = view.byteOffset ?? 0;
  const offset = accessor.byteOffset ?? 0;
  const step = view.byteStride ?? bytes * components;
  const end = offset + step * (accessor.count - 1) + bytes * components;
  if (![viewStart, offset, step, view.byteLength].every((value) => Number.isInteger(value) && value >= 0)
    || step < bytes * components || end > view.byteLength || viewStart + view.byteLength > binary.byteLength) throw badGLB();
  return {
    count: accessor.count,
    get(index, component = 0) {
      if (index < 0 || index >= accessor.count) throw badGLB();
      const value = binary[read](viewStart + offset + index * step + component * bytes, true);
      return accessor.normalized && divisor ? Math.max(-1, value / divisor) : value;
    },
  };
}

export function parseVehicleGLB(file) {
  const { document, binary } = readGLB(file);
  if (document.nodes.length > 25_000) throw badGLB();
  const roots = document.scenes?.[document.scene ?? 0]?.nodes;
  if (!Array.isArray(roots)) throw new Error('The GLB has no active scene. Export the visible car as STL or GLB.');
  const stack = roots.map((index) => ({ index, parent: null }));
  const visited = new Set();
  const primitives = [];
  let vertexCount = 0;
  while (stack.length) {
    const { index, parent } = stack.pop();
    const node = document.nodes[index];
    if (!node || visited.has(index)) throw badGLB();
    visited.add(index);
    const local = glbTransform(node);
    const world = parent ? glbMultiply(parent, local) : local;
    if (node.children) {
      if (!Array.isArray(node.children) || node.children.length > document.nodes.length) throw badGLB();
      for (const child of node.children) stack.push({ index: child, parent: world });
    }
    for (const part of document.meshes?.[node.mesh]?.primitives || []) {
      if (part.extensions?.KHR_draco_mesh_compression) {
        throw new Error('This GLB uses Draco compression. Export it from your modeling app as STL or uncompressed GLB.');
      }
      if ((part.mode ?? 4) !== 4 || part.attributes?.POSITION === undefined) continue;
      const points = glbAccessor(document, binary, part.attributes.POSITION, 3);
      const indices = part.indices === undefined ? null : glbAccessor(document, binary, part.indices, 1);
      const count = indices?.count ?? points.count;
      if (count % 3 !== 0) throw badGLB();
      vertexCount += count;
      if (vertexCount / 3 > GLB_MAX_TRIANGLES) throw new Error('Choose a car mesh with fewer than 500,000 triangles.');
      // Mirrored glTF nodes reverse orientation, so reverse each triangle to retain outward winding.
      const determinant = world[0] * (world[5] * world[10] - world[9] * world[6])
        - world[4] * (world[1] * world[10] - world[9] * world[2])
        + world[8] * (world[1] * world[6] - world[5] * world[2]);
      if (determinant !== 0) primitives.push({ points, indices, world, count, mirrored: determinant < 0 });
    }
  }
  const coordinates = new Float32Array(primitives.reduce((total, part) => total + 3 * part.count, 0));
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let offset = 0;
  for (const { points, indices, world, count, mirrored } of primitives) {
    for (let index = 0; index < count; index += 3) {
      for (const corner of mirrored ? [0, 2, 1] : [0, 1, 2]) {
        const position = indices ? indices.get(index + corner) : index + corner;
        const x = points.get(position, 0);
        const y = points.get(position, 1);
        const z = points.get(position, 2);
        for (let axis = 0; axis < 3; axis += 1) {
          const value = world[axis] * x + world[axis + 4] * y + world[axis + 8] * z + world[axis + 12];
          if (!Number.isFinite(value) || Math.abs(value) > 1e20) throw badGLB();
          coordinates[offset++] = value;
          min[axis] = Math.min(min[axis], value);
          max[axis] = Math.max(max[axis], value);
        }
      }
    }
  }
  if (!coordinates.length) throw new Error('The GLB contains no visible triangle meshes.');
  const lengthAxis = max[0] - min[0] > max[2] - min[2] ? 'x' : 'z';
  return { positions: coordinates, axes: { lengthAxis, upAxis: 'y' }, triangleCount: coordinates.length / 9 };
}
