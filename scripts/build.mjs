import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { Script } from 'node:vm';

const sourceDir = new URL('../src/', import.meta.url);
const modules = [
  'mesh-library.mjs',
  'mesh-label-font.mjs',
  'mesh-label.mjs',
  'mesh-import.mjs',
  'mesh-glb.mjs',
  'mesh-codec.mjs',
  'mesh-3mf.mjs',
  'renderer.mjs',
  'app.mjs',
];
const readSource = (file) => readFile(new URL(file, sourceDir), 'utf8');
const javascript = await Promise.all(modules.map(async (file) => {
  const source = await readSource(file);
  const contents = source.replace(/^import .* from .*;\r?\n/gm, '').replace(/^export /gm, '').trim();
  return '// ' + file + '\n' + contents;
}));
const script = '\n(() => {\n"use strict";\n' + javascript.join('\n\n') + '\n})();\n';
new Script(script);
if (/<\/script/i.test(script)) throw new Error('Could not safely embed the app script.');
const hash = createHash('sha256').update(script).digest('base64');
const [template, css] = await Promise.all([readSource('index.html'), readSource('style.css')]);
const html = template
  .replace('  <meta charset="utf-8">', `  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src blob: data:; base-uri 'none'; form-action 'none'">`)
  .replace('  <link rel="stylesheet" href="./style.css">', `  <style>\n${css}  </style>`)
  .replace('  <script src="./app.js" defer></script>\n', '')
  .replace('</body>', () => `<script>${script}</script>\n</body>`);
if (!html.includes('</script>')) throw new Error('Could not find where to embed the app script.');
await writeFile(new URL('../index.html', import.meta.url), html);
console.log('Built index.html');
