import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeLibraryMesh } from '../src/mesh-codec.mjs';
import { createSourcePreview, generateImportedCarMesh, scalePrintMesh } from '../src/mesh-import.mjs';
import { MESH_LIBRARY } from '../src/mesh-library.mjs';

function vertexKeys(positions, offset) {
  return [offset, offset + 3, offset + 6].map((index) => (
    `${positions[index]},${positions[index + 1]},${positions[index + 2]}`
  ));
}

function assertClosedAndGrounded({ positions }, foundation) {
  const edges = new Map();
  for (let offset = 0; offset < positions.length; offset += 9) {
    const [a, b, c] = vertexKeys(positions, offset);
    for (const [from, to] of [[a, b], [b, c], [c, a]]) {
      assert.notEqual(from, to);
      const forward = from < to;
      const edge = forward ? `${from}/${to}` : `${to}/${from}`;
      const counts = edges.get(edge) ?? [0, 0];
      counts[forward ? 0 : 1] += 1;
      edges.set(edge, counts);
    }
    const [x, y, , bx, by, , cx, cy] = positions.subarray(offset, offset + 8);
    const projectedArea = (bx - x) * (cy - y) - (by - y) * (cx - x);
    if (projectedArea < 0) {
      for (const vertex of [offset + 2, offset + 5, offset + 8]) {
        assert.equal(positions[vertex], foundation, 'triangle has an elevated underside');
      }
    }
  }
  for (const [forward, reverse] of edges.values()) {
    assert.ok(forward === 1 && reverse === 1, 'edge has unmatched or repeated winding');
  }
}

function contactTriangles({ positions }, height) {
  const triangles = new Set();
  for (let offset = 0; offset < positions.length; offset += 9) {
    if (positions[offset + 2] === height && positions[offset + 5] === height && positions[offset + 8] === height) {
      triangles.add(vertexKeys(positions, offset).sort().join('/'));
    }
  }
  return triangles;
}

for (const entry of MESH_LIBRARY) {
  test(`${entry.title} solid relief stays grounded with matching print seams`, async () => {
    const vehicle = await decodeLibraryMesh(entry);
    const options = { ...entry.axes, style: 'solid', length: 88, sinkDepth: 3, quality: 'export' };
    const mesh = generateImportedCarMesh(vehicle, { ...options, separateParts: true });
    const [base, car] = mesh.parts;
    const foundation = Math.fround(mesh.baseThickness);
    assert.equal(mesh.layerCount, 0);
    assertClosedAndGrounded(mesh, 0);
    assertClosedAndGrounded(base, 0);
    assertClosedAndGrounded(car, foundation);
    const baseTop = contactTriangles(base, foundation);
    const carBottom = contactTriangles(car, foundation);
    assert.ok(carBottom.size > 0);
    for (const footprint of carBottom) assert.ok(baseTop.has(footprint), '3MF contact surfaces must match');
  });
}

test('raised labels remain attached at small and large diecast scales', async () => {
  const cases = [
    { id: 'honda-civic-eg6', style: 'layered', length: 50, labelText: 'Civic SiR' },
    { id: 'tesla-model-3-2024', style: 'solid', length: 305, labelText: 'Model 3' },
  ];
  for (const { id, ...options } of cases) {
    const entry = MESH_LIBRARY.find((model) => model.id === id);
    const vehicle = await decodeLibraryMesh(entry);
    const settings = { ...entry.axes, ...options, quality: 'export' };
    const preview = createSourcePreview(vehicle, settings);
    assert.equal(preview.bounds.max[0] - preview.bounds.min[0], options.length);
    const plain = generateImportedCarMesh(vehicle, { ...settings, labelText: '' });
    const labeled = generateImportedCarMesh(vehicle, { ...settings, separateParts: true });
    const [base, car] = labeled.parts;
    const foundation = Math.fround(labeled.baseThickness);
    assert.equal(labeled.bounds.max[0], plain.bounds.max[0]);
    assert.ok(labeled.bounds.min[1] < plain.bounds.min[1]);
    assert.ok(car.bounds.min[1] < plain.bounds.min[1]);
    assertClosedAndGrounded(labeled, 0);
    assertClosedAndGrounded(base, 0);
    assertClosedAndGrounded(car, foundation);
    const baseTop = contactTriangles(base, foundation);
    for (const footprint of contactTriangles(car, foundation)) assert.ok(baseTop.has(footprint));
  }
});

test('custom sizing scales every surface by one factor, including 3MF parts', async () => {
  const entry = MESH_LIBRARY[0];
  const vehicle = await decodeLibraryMesh(entry);
  const options = { ...entry.axes, length: 77.04, layerCount: 46, sinkDepth: 3, labelText: '911', separateParts: true };
  for (const style of ['layered', 'solid']) {
    const input = generateImportedCarMesh(vehicle, { ...options, style });
    const originalSurfaces = [input, ...input.parts].map(({ positions, bounds }) => ({ positions: positions.slice(), bounds: { ...bounds } }));
    const factor = 1.5;
    const scaled = scalePrintMesh(input, factor);
    for (const [index, surface] of [scaled, ...scaled.parts].entries()) {
      const reference = originalSurfaces[index];
      assert.deepEqual(surface.positions, reference.positions.map((value) => value * factor));
      assert.deepEqual(surface.bounds.min, reference.bounds.min.map((value) => value * factor));
      assert.deepEqual(surface.bounds.max, reference.bounds.max.map((value) => value * factor));
    }
  }
});
