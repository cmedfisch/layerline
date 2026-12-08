import { MESH_LIBRARY } from './mesh-library.mjs';
import { createStage } from './renderer.mjs';
import { MAX_VEHICLE_FILE_BYTES, SCULPTURE_PLATE_LENGTH_RATIO, parseVehicleMesh, generateImportedCarMesh, scalePrintMesh, createSourcePreview } from './mesh-import.mjs';
import { parseVehicleGLB } from './mesh-glb.mjs';
import { decodeLibraryMesh, getBinarySTL } from './mesh-codec.mjs';
import { getThreeMF } from './mesh-3mf.mjs';

const byId = (id) => document.getElementById(id);
const formatMeasure = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const formatSize = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
// The original 3MF has a 235 mm plate with a uniform 0.382260202 print transform.
const referenceCarLength = (235 * .382260202) / SCULPTURE_PLATE_LENGTH_RATIO;
const hotWheelsLength = 76;
const meshStatus = byId('mesh-status');
const canvas = byId('car-canvas');
const styles = [...document.querySelectorAll('[name="sculpture-style"]')];
const scaleInput = byId('car-scale');
const customScaleInput = byId('model-scale');
const labelInput = byId('base-text');
const layersInput = byId('layer-count');
const sinkDepthInput = byId('sink-depth');
const exportButton = byId('export-stl');
const exportThreeMFButton = byId('export-3mf');
const baseColorInput = byId('base-color');
const carColorInput = byId('car-color');
const sourceButton = byId('toggle-source');
const fileInput = byId('mesh-file');
const fileNote = byId('import-status');
const lengthAxis = byId('length-axis');
const upAxis = byId('up-axis');
const flipLength = byId('flip-length');
const flipUp = byId('flip-up');
const views = [...byId('view-controls').querySelectorAll('[data-view]')];

let stage;
let current;
let sculpture;
let sourcePreview;
let showSource = false;
let activeRequest = 0;
let buildTimeout;
let exporting = false;
let loading = false;
let hasCustomCarColor = false;
let requestedLayerCount = Number(layersInput.value);
const builtInMeshes = new Map();

function report(message, state) {
  meshStatus.textContent = message;
  meshStatus.dataset.state = state;
}

function updateButtons() {
  exportButton.disabled = !sculpture || exporting || loading;
  exportThreeMFButton.disabled = exportButton.disabled;
  sourceButton.disabled = !stage || !current || loading || !Number.isFinite(getPrintSetup().scale);
}

function getPrintSetup() {
  const style = styles.find((input) => input.checked).value;
  let scale = 1;
  if (scaleInput.value === 'hot-wheels') scale = hotWheelsLength / referenceCarLength;
  if (scaleInput.value === 'custom') {
    scale = customScaleInput.validity.valid ? customScaleInput.valueAsNumber / 100 : NaN;
  }
  return { style, length: referenceCarLength, scale };
}

function updatePrintSetup() {
  const { style, length, scale } = getPrintSetup();
  const solid = style === 'solid';
  byId('layer-count-field').hidden = solid;
  byId('sculpture-style-help').textContent = solid
    ? 'A continuous car silhouette rising from the base.'
    : 'Individual slices with gaps between them.';
  const isCustom = scaleInput.value === 'custom';
  const valid = Number.isFinite(scale);
  byId('custom-scale-field').hidden = !isCustom;
  customScaleInput.setAttribute('aria-invalid', String(!valid));
  const scaledLength = length * scale;
  byId('scale-value').value = valid ? `${formatSize.format(scaledLength)} mm · ${formatSize.format(scaledLength / 25.4)} in` : '';
  if (valid) updateRangeLabels(length, scale);
  return valid;
}

function updateRangeLabels(length, scale) {
  layersInput.max = String(Math.min(64, Math.floor(length / 1.42)));
  layersInput.value = String(Math.min(requestedLayerCount, Number(layersInput.max)));
  for (const input of [layersInput, sinkDepthInput]) {
    const span = Number(input.max) - Number(input.min);
    const progress = span > 0 ? (Number(input.value) - Number(input.min)) / span : 0;
    input.style.setProperty('--range-fill', `${(100 * progress).toFixed(2)}%`);
    byId(`${input.id}-value`).value = input === layersInput ? input.value : `${formatSize.format(Number(input.value) * scale)} mm`;
  }
}

function optionsForMesh(quality = 'preview') {
  return {
    ...getPrintSetup(),
    labelText: labelInput.value.trim(),
    layerCount: Number(layersInput.value),
    sinkDepth: Number(sinkDepthInput.value),
    lengthAxis: lengthAxis.value,
    upAxis: upAxis.value,
    flipLength: flipLength.checked,
    flipUp: flipUp.checked,
    color: carColorInput.value,
    baseColor: baseColorInput.value,
    quality,
  };
}

function syncPreviewMode() {
  sourceButton.textContent = showSource ? 'Show sculpture' : 'Show source mesh';
  sourceButton.setAttribute('aria-pressed', String(showSource));
  const style = getPrintSetup().style;
  const caption = showSource ? 'Source mesh' : style === 'solid' ? 'Solid relief' : 'Layered sculpture';
  byId('car-type').textContent = caption;
  canvas.setAttribute('aria-label', `${caption} of ${current?.title || 'the selected car'}`);
}

function showStageMesh() {
  syncPreviewMode();
  if (!stage || !current) return;
  if (showSource) {
    if (!sourcePreview) {
      const spec = optionsForMesh();
      sourcePreview = scalePrintMesh(createSourcePreview(current.vehicle, spec), spec.scale);
    }
    stage.setMesh(sourcePreview);
  } else if (sculpture) {
    stage.setMesh(sculpture.mesh);
  }
}

function buildSculpture() {
  if (!current || loading) return;
  try {
    const spec = optionsForMesh();
    const mesh = generateImportedCarMesh(current.vehicle, spec);
    sinkDepthInput.max = String(mesh.maxSinkDepth);
    sinkDepthInput.value = String(mesh.sinkDepth);
    sinkDepthInput.disabled = mesh.maxSinkDepth === 0;
    spec.sinkDepth = mesh.sinkDepth;
    updateRangeLabels(spec.length, spec.scale);
    scalePrintMesh(mesh, spec.scale);
    sculpture = { mesh, spec, current };
    byId('model-dimensions').textContent = mesh.bounds.max
      .map((value, axis) => formatMeasure.format(value - mesh.bounds.min[axis]))
      .join(' × ') + ' mm';
    const thickness = formatSize.format(mesh.layerThickness * spec.scale);
    const description = spec.style === 'solid' ? 'Solid relief ready' : `${mesh.layerCount} layers, ${thickness} mm thick`;
    report(stage ? description : 'Export ready. Preview unavailable.', 'ready');
    showStageMesh();
  } catch (error) {
    sculpture = null;
    byId('model-dimensions').textContent = 'Unavailable';
    report(error instanceof Error ? error.message : 'Could not slice this mesh.', 'error');
  }
  updateButtons();
}

function scheduleSculpture() {
  const validScale = updatePrintSetup();
  sculpture = null;
  sourcePreview = null;
  clearTimeout(buildTimeout);
  if (!current || loading) return;
  if (!validScale) {
    byId('model-dimensions').textContent = 'Set custom scale';
    report(`Enter a scale from ${customScaleInput.min}% to ${customScaleInput.max}%.`, 'error');
    updateButtons();
    return;
  }
  report('Building the sculpture…', 'busy');
  updateButtons();
  buildTimeout = setTimeout(buildSculpture, 95);
}

function creditLink(title, url) {
  const anchor = document.createElement('a');
  anchor.textContent = title;
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

function showCurrentAttribution() {
  const entry = current.entry;
  const credit = byId('mesh-source');
  credit.replaceChildren();
  if (entry) {
    credit.append('Mesh by ', creditLink(entry.author, entry.url), ' · ',
      creditLink('CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'), ' · Adapted and scaled');
  } else {
    credit.textContent = 'Imported from this device';
  }
  const reference = byId('reference-link');
  reference.hidden = !entry?.reference;
  if (entry?.reference) reference.href = entry.reference;
  else reference.removeAttribute('href');
  for (const button of byId('presets').querySelectorAll('[data-preset]')) {
    button.setAttribute('aria-pressed', String(button.dataset.preset === entry?.id));
  }
}

function beginLoading() {
  activeRequest += 1;
  loading = true;
  report('Loading the car mesh…', 'busy');
  clearTimeout(buildTimeout);
  updateButtons();
  return activeRequest;
}

function loadFinished(ticket, model) {
  if (ticket !== activeRequest) return;
  loading = false;
  current = model;
  if (!hasCustomCarColor) carColorInput.value = model.entry?.color || '#94a3b3';
  sculpture = null;
  sourcePreview = null;
  showSource = false;
  const axes = model.entry?.axes || model.vehicle.axes;
  lengthAxis.value = axes.lengthAxis;
  upAxis.value = axes.upAxis;
  flipLength.checked = Boolean(axes.flipLength);
  flipUp.checked = Boolean(axes.flipUp);
  byId('orientation').hidden = Boolean(model.entry);
  byId('orientation').open = false;
  byId('car-title').textContent = model.title;
  showCurrentAttribution();
  syncPreviewMode();
  stage?.setView('perspective');
  scheduleSculpture();
}

function loadFailed(ticket, error, viaFile) {
  if (ticket !== activeRequest) return;
  loading = false;
  const message = error instanceof Error ? error.message : 'Could not open the vehicle mesh.';
  if (viaFile) {
    fileNote.textContent = message;
    if (current) scheduleSculpture();
    else report(message, 'error');
  } else {
    report(message, 'error');
  }
  updateButtons();
}

async function loadEntry(entry) {
  if (!entry) return;
  const ticket = beginLoading();
  fileNote.textContent = '';
  fileInput.value = '';
  try {
    let vehicle = builtInMeshes.get(entry.id);
    if (!vehicle) {
      vehicle = await decodeLibraryMesh(entry);
      builtInMeshes.set(entry.id, vehicle);
    }
    loadFinished(ticket, { entry, vehicle, title: entry.title });
  } catch (error) {
    loadFailed(ticket, error, false);
  }
}

function setupExamples() {
  for (const entry of MESH_LIBRARY) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.preset = entry.id;
    button.setAttribute('aria-pressed', 'false');
    const profile = document.createElement('span');
    profile.className = 'preset-art';
    profile.dataset.shape = entry.shape || 'coupe';
    profile.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'preset-label';
    label.textContent = entry.title;
    button.append(profile, label);
    button.addEventListener('click', () => loadEntry(entry));
    byId('presets').append(button);
  }
  loadEntry(MESH_LIBRARY[0]);
}

try {
  stage = createStage(canvas, (view) => {
    for (const button of views) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  });
} catch {
  canvas.tabIndex = -1;
  for (const button of [...views, byId('reset-view')]) button.disabled = true;
}

for (const button of views) button.addEventListener('click', () => stage?.setView(button.dataset.view));
byId('reset-view').addEventListener('click', () => stage?.setView('perspective'));

for (const input of [flipLength, flipUp]) {
  input.addEventListener('input', scheduleSculpture);
}
layersInput.addEventListener('input', () => {
  requestedLayerCount = Number(layersInput.value);
  showSource = false;
  scheduleSculpture();
});
for (const input of [...styles, scaleInput, customScaleInput, labelInput]) {
  input.addEventListener('input', () => {
    showSource = false;
    scheduleSculpture();
  });
}
sinkDepthInput.addEventListener('input', () => {
  showSource = false;
  scheduleSculpture();
});
for (const input of [baseColorInput, carColorInput]) {
  input.addEventListener('input', () => {
    if (input === carColorInput) hasCustomCarColor = true;
    showSource = false;
    scheduleSculpture();
  });
}
for (const [changed, other] of [[lengthAxis, upAxis], [upAxis, lengthAxis]]) {
  changed.addEventListener('change', () => {
    if (changed.value === other.value) other.value = ['z', 'y', 'x'].find((axis) => axis !== changed.value);
    scheduleSculpture();
  });
}

sourceButton.addEventListener('click', () => {
  try {
    showSource = !showSource;
    showStageMesh();
  } catch (error) {
    showSource = false;
    syncPreviewMode();
    report(error.message, 'error');
  }
});

fileInput.addEventListener('change', async () => {
  const file = fileInput.files[0];
  if (!file) return;
  const ticket = beginLoading();
  fileNote.textContent = 'Reading the mesh…';
  try {
    if (file.size > MAX_VEHICLE_FILE_BYTES) throw new Error('Choose an STL, OBJ, or GLB file under 32 MB.');
    const buffer = await file.arrayBuffer();
    const vehicle = /\.glb$/i.test(file.name)
      ? parseVehicleGLB(buffer)
      : parseVehicleMesh(buffer, file.name);
    if (ticket !== activeRequest) return;
    const title = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
    fileNote.textContent = 'Mesh imported.';
    loadFinished(ticket, { entry: null, vehicle, title: title || 'Imported car' });
  } catch (error) {
    fileInput.value = '';
    loadFailed(ticket, error, true);
  }
});

async function exportSculpture(format) {
  if (!sculpture || exporting) return;
  const selected = sculpture;
  const { title, vehicle, entry } = selected.current;
  const isThreeMF = format === '3mf';
  const formatLabel = isThreeMF ? '3MF' : 'STL';
  exporting = true;
  updateButtons();
  report(`Preparing ${formatLabel}…`, 'busy');
  await new Promise((resolve) => setTimeout(resolve, 30));
  try {
    const mesh = generateImportedCarMesh(vehicle, { ...selected.spec, quality: 'export', separateParts: isThreeMF });
    scalePrintMesh(mesh, selected.spec.scale);
    const label = entry ? `${title} | ${entry.shortCredit || entry.author} | CC BY 4.0 | Layerline` : `Layerline | ${title}`;
    const file = isThreeMF
      ? await getThreeMF(mesh.parts, {
        title,
        baseColor: selected.spec.baseColor,
        carColor: selected.spec.color,
        credit: entry ? `Source mesh by ${entry.author}, CC BY 4.0 (${entry.url}). Adapted and scaled in Layerline.` : '',
      })
      : new Blob([getBinarySTL(mesh, label)], { type: 'model/stl' });
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    const basename = title.normalize('NFKD').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
    anchor.href = url;
    const style = selected.spec.style === 'solid' ? '-solid' : '';
    const length = Number((selected.spec.length * selected.spec.scale).toFixed(2));
    anchor.download = `${basename || 'car'}-${length}mm${style}.${format}`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15_000);
    if (sculpture === selected) report(`${formatLabel} exported`, 'ready');
  } catch {
    if (sculpture === selected) report(`Could not export this ${formatLabel}. Try again.`, 'error');
  } finally {
    exporting = false;
    updateButtons();
  }
}

exportButton.addEventListener('click', () => exportSculpture('stl'));
exportThreeMFButton.addEventListener('click', () => exportSculpture('3mf'));

updatePrintSetup();
setupExamples();
