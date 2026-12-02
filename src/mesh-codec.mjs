export async function decodeLibraryMesh(entry) {
  const binary = Uint8Array.from(atob(entry.archivedMesh), (character) => character.charCodeAt(0));
  const stream = new Blob([binary]).stream().pipeThrough(new DecompressionStream('gzip'));
  const bytes = await new Response(stream).arrayBuffer();
  const data = new DataView(bytes);
  const count = data.getUint32(0, true);
  const indexCount = data.getUint32(4, true);
  const indexWidth = data.getUint32(8, true);
  const units = data.getUint32(12, true);
  const indexOffset = 16 + count * 6;
  if (!count || !units || !indexCount || indexCount % 3 || indexCount > 1_500_000 || ![2, 4].includes(indexWidth)
    || indexOffset + indexCount * indexWidth !== bytes.byteLength) {
    throw new Error('The library mesh could not be read.');
  }
  const positions = new Float32Array(indexCount * 3);
  for (let i = 0; i < indexCount; i += 1) {
    const offset = indexOffset + i * indexWidth;
    const point = indexWidth === 2 ? data.getUint16(offset, true) : data.getUint32(offset, true);
    if (point >= count) throw new Error('The library mesh contains an invalid point.');
    for (let axis = 0; axis < 3; axis += 1) {
      positions[i * 3 + axis] = data.getInt16(16 + point * 6 + axis * 2, true) / units;
    }
  }
  return { positions, axes: entry.axes, triangleCount: indexCount / 3 };
}

export function getBinarySTL(mesh, label) {
  const data = new ArrayBuffer(84 + mesh.triangleCount * 50);
  new Uint8Array(data, 0, 80).set(new TextEncoder().encode(label).subarray(0, 80));
  const bytes = new DataView(data);
  bytes.setUint32(80, mesh.triangleCount, true);
  for (let i = 0; i < mesh.triangleCount; i += 1) {
    const row = 84 + i * 50;
    const offset = i * 9;
    for (let axis = 0; axis < 3; axis += 1) bytes.setFloat32(row + axis * 4, mesh.normals[offset + axis], true);
    for (let j = 0; j < 9; j += 1) bytes.setFloat32(row + 12 + j * 4, mesh.positions[offset + j], true);
  }
  return data;
}
