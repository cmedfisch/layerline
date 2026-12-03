import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeLibraryMesh } from '../src/mesh-codec.mjs';
import { generateImportedCarMesh } from '../src/mesh-import.mjs';
import { MESH_LIBRARY } from '../src/mesh-library.mjs';

function assertGrounded({ positions }, foundation) {
  let undersideCount = 0;
  for (let face = 0; face < positions.length; face += 9) {
    const ax = positions[face + 3] - positions[face];
    const ay = positions[face + 4] - positions[face + 1];
    const bx = positions[face + 6] - positions[face];
    const by = positions[face + 7] - positions[face + 1];
    // A downward-facing triangle starts solid material when rising through
    // its XY projection. Such a start is allowed only on the foundation.
    if (ax * by - ay * bx >= 0) continue;
    undersideCount += 1;
    assert.equal(positions[face + 2], foundation);
    assert.equal(positions[face + 5], foundation);
    assert.equal(positions[face + 8], foundation);
  }
  assert.ok(undersideCount > 0);
}

for (const entry of MESH_LIBRARY) {
  test(entry.title + ' has no elevated undersides', async () => {
    const vehicle = await decodeLibraryMesh(entry);
    for (const sinkDepth of [0, 3]) {
      const options = { ...entry.axes, length: 88, layerCount: 46, sinkDepth, quality: 'export' };
      const fused = generateImportedCarMesh(vehicle, options);
      const split = generateImportedCarMesh(vehicle, { ...options, separateParts: true });
      assert.deepEqual(split.parts.map(({ name }) => name), ['Base', 'Car']);
      assertGrounded(fused, 0);
      assertGrounded(split.parts[0], 0);
      assertGrounded(split.parts[1], Math.fround(split.baseThickness));
    }
  });
}
