// A 3MF is an Open Packaging Conventions ZIP archive with a 3D model part.
const modelNamespace = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const packageNamespace = 'http://schemas.openxmlformats.org/package/2006';
const modelRelationship = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel';
const xmlDeclaration = '<?xml version="1.0" encoding="UTF-8"?>';
const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc;
});

function zipCRC(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

async function compressZipEntry(bytes) {
  // Stored ZIP members are valid on browsers without raw DEFLATE.
  let stream;
  try {
    stream = new CompressionStream('deflate-raw');
  } catch {
    return { bytes, method: 0 };
  }
  const encoded = new Blob([bytes]).stream().pipeThrough(stream);
  return { bytes: new Uint8Array(await new Response(encoded).arrayBuffer()), method: 8 };
}

async function createZip(files) {
  const encoder = new TextEncoder();
  const entries = await Promise.all(files.map(async ([path, value]) => {
    const uncompressed = encoder.encode(value);
    const zipped = await compressZipEntry(uncompressed);
    return {
      name: encoder.encode(path), ...zipped, uncompressedSize: uncompressed.length, crc: zipCRC(uncompressed),
    };
  }));

  const memberChunks = [];
  const directoryChunks = [];
  let fileOffset = 0;
  let directorySize = 0;
  for (const entry of entries) {
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x0800, true);
    header.setUint16(8, entry.method, true);
    header.setUint16(12, 33, true);
    header.setUint32(14, entry.crc, true);
    header.setUint32(18, entry.bytes.length, true);
    header.setUint32(22, entry.uncompressedSize, true);
    header.setUint16(26, entry.name.length, true);
    memberChunks.push(header.buffer, entry.name, entry.bytes);

    const directory = new DataView(new ArrayBuffer(46));
    directory.setUint32(0, 0x02014b50, true);
    directory.setUint16(4, 20, true);
    directory.setUint16(6, 20, true);
    directory.setUint16(8, 0x0800, true);
    directory.setUint16(10, entry.method, true);
    directory.setUint16(14, 33, true);
    directory.setUint32(16, entry.crc, true);
    directory.setUint32(20, entry.bytes.length, true);
    directory.setUint32(24, entry.uncompressedSize, true);
    directory.setUint16(28, entry.name.length, true);
    directory.setUint32(42, fileOffset, true);
    directoryChunks.push(directory.buffer, entry.name);
    fileOffset += header.byteLength + entry.name.length + entry.bytes.length;
    directorySize += directory.byteLength + entry.name.length;
  }

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, fileOffset, true);
  return new Blob([...memberChunks, ...directoryChunks, end.buffer], { type: 'model/3mf' });
}

function xmlValue(value) {
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);
}

function normalizeMaterialColor(hex, fallback) {
  return typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : fallback;
}

function meshXml(part, id, name) {
  if (!(part?.positions instanceof Float32Array) || !part.positions.length || part.positions.length % 9 !== 0) {
    throw new Error(`The ${name.toLowerCase()} mesh is incomplete.`);
  }
  const vertices = new Map();
  const vertexElements = [];
  const triangleElements = [];
  const { positions } = part;
  for (let triangle = 0; triangle < positions.length; triangle += 9) {
    const face = [];
    for (let offset = triangle; offset < triangle + 9; offset += 3) {
      const x = positions[offset];
      const y = positions[offset + 1];
      const z = positions[offset + 2];
      if (![x, y, z].every(Number.isFinite)) throw new Error('The 3MF contains invalid coordinates.');
      const key = `${x},${y},${z}`;
      if (!vertices.has(key)) {
        vertices.set(key, vertices.size);
        // Nine significant digits preserve binary32 geometry when read back.
        const number = (value) => Number(value.toPrecision(9));
        vertexElements.push(`<vertex x="${number(x)}" y="${number(y)}" z="${number(z)}"/>`);
      }
      face.push(vertices.get(key));
    }
    triangleElements.push(`<triangle v1="${face[0]}" v2="${face[1]}" v3="${face[2]}"/>`);
  }
  return `<object id="${id}" name="${name}" type="model" pid="4" pindex="${id - 1}"><mesh>
<vertices>${vertexElements.join('\n')}</vertices>
<triangles>${triangleElements.join('\n')}</triangles>
</mesh></object>`;
}

/** Keep the base and car separately assignable inside one printable assembly. */
export function getThreeMF(parts, options = {}) {
  const base = parts?.find((part) => part.name === 'Base');
  const car = parts?.find((part) => part.name === 'Car');
  const title = xmlValue((options.title || 'Layerline sculpture').slice(0, 160));
  const description = options.credit ? `<metadata name="Description">${xmlValue(options.credit)}</metadata>` : '';
  const baseColor = normalizeMaterialColor(options.baseColor, '#757D8A');
  const carColor = normalizeMaterialColor(options.carColor, '#708C86');
  const model = `${xmlDeclaration}
<model unit="millimeter" xml:lang="en-US" xmlns="${modelNamespace}">
<metadata name="Title">${title}</metadata>
<metadata name="Application">Layerline</metadata>
${description}
<resources>
<basematerials id="4">
<base name="Base" displaycolor="${baseColor}"/>
<base name="Car" displaycolor="${carColor}"/>
</basematerials>
${meshXml(base, 1, 'Base')}
${meshXml(car, 2, 'Car')}
<object id="3" name="${title}" type="model">
<components><component objectid="1"/><component objectid="2"/></components>
</object>
</resources>
<build><item objectid="3"/></build>
</model>`;

  const contentTypes = `${xmlDeclaration}
<Types xmlns="${packageNamespace}/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
<Default Extension="config" ContentType="application/xml"/>
</Types>`;
  const relationships = `${xmlDeclaration}
<Relationships xmlns="${packageNamespace}/relationships">
<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="${modelRelationship}"/>
</Relationships>`;
  // The part IDs also let Bambu Studio retain separate filament assignments.
  // No printer, filament profile, or sliced G-code is included.
  const bambuParts = `${xmlDeclaration}
<config>
<object id="3">
<metadata key="name" value="${title}"/>
<part id="1" subtype="normal_part">
<metadata key="name" value="Base"/>
<metadata key="extruder" value="1"/>
</part>
<part id="2" subtype="normal_part">
<metadata key="name" value="Car"/>
<metadata key="extruder" value="2"/>
</part>
</object>
</config>`;

  return createZip([
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', relationships],
    ['3D/3dmodel.model', model],
    ['Metadata/model_settings.config', bambuParts],
  ]);
}
