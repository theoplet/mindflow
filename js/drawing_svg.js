import { TEXT_FONT, drawingOpacity, drawingPath, getDrawingBounds, lineHeight, normalizeDrawings, textFrame, textLines, textSize } from './drawing_geometry.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function imageDrawing(image) {
  try {
    return normalizeDrawings(JSON.parse(image?.dataset.mindflowDrawing || '[]'));
  } catch {
    return [];
  }
}

/** One character per UTF-8 byte, as btoa accepts nothing else. */
function utf8(text) {
  let bytes = '';
  for (const byte of new TextEncoder().encode(text)) bytes += String.fromCharCode(byte);
  return bytes;
}

export function makeDrawingImage(strokes) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  renderDrawingPreview(svg, strokes, 'mf-image');
  const img = document.createElement('img');
  img.src = 'data:image/svg+xml;base64,' + btoa(utf8(new XMLSerializer().serializeToString(svg)));
  img.dataset.mindflowDrawing = JSON.stringify(strokes);
  img.className = 'inline-editor-image';
  img.draggable = true;
  img.style.cssText = 'display:inline-block;vertical-align:middle;width:' + svg.getAttribute('width') + 'px';
  return img;
}

export function createDrawingPath(stroke) {
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', drawingPath(stroke.points, stroke.tool));
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', stroke.tool === 'eraser' ? '#000000' : stroke.color);
  path.setAttribute('stroke-width', stroke.width);
  path.setAttribute('stroke-opacity', drawingOpacity(stroke.tool));
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  return path;
}

/** The frame around the given text area, for a box that has a border. */
export function createTextFrame(stroke, x, y, areaWidth, areaHeight) {
  const { width, gap, corner } = textFrame(stroke);
  const rect = document.createElementNS(SVG_NS, 'rect');
  const attributes = { x: x - gap, y: y - gap, width: areaWidth + gap * 2, height: areaHeight + gap * 2, rx: corner,
    fill: 'none', stroke: stroke.color, 'stroke-width': width };
  // Fit a whole number of dots or dashes around the frame, so that none meet where the line closes.
  const length = 2 * (attributes.width + attributes.height) - (8 - 2 * Math.PI) * corner;
  const fit = step => length / Math.max(1, Math.round(length / step));
  if (stroke.border === 'dashed') attributes['stroke-dasharray'] = `${width * 3} ${fit(width * 5) - width * 3}`;
  if (stroke.border === 'dotted') Object.assign(attributes, { 'stroke-dasharray': `0 ${fit(width * 4)}`, 'stroke-linecap': 'round' });
  for (const [key, value] of Object.entries(attributes)) rect.setAttribute(key, value);
  return rect;
}

function createDrawingText(stroke) {
  const [x, y] = stroke.points[0];
  const size = textSize(stroke);
  const text = document.createElementNS(SVG_NS, 'text');
  text.setAttribute('fill', stroke.color);
  text.setAttribute('font-family', TEXT_FONT);
  text.setAttribute('font-size', size);
  text.setAttribute('style', 'white-space:pre');
  textLines(stroke).forEach((line, index) => {
    if (!line) return;
    const row = document.createElementNS(SVG_NS, 'tspan');
    row.setAttribute('x', x);
    // Arial's baseline within a line of this height.
    row.setAttribute('y', y + (index + 0.5) * lineHeight(size) + size * 0.35);
    row.textContent = line;
    text.append(row);
  });
  const group = document.createElementNS(SVG_NS, 'g');
  if (textFrame(stroke)) {
    group.append(createTextFrame(stroke, x, y, stroke.width, textLines(stroke).length * lineHeight(size)));
  }
  group.append(text);
  return group;
}

let nextLayer = 0;

export function createEraseMask(id, bounds) {
  const mask = document.createElementNS(SVG_NS, 'mask');
  mask.id = id;
  mask.setAttribute('maskUnits', 'userSpaceOnUse');
  const paper = document.createElementNS(SVG_NS, 'rect');
  paper.setAttribute('fill', 'white');
  const box = { x: bounds.minX - 1, y: bounds.minY - 1,
    width: bounds.maxX - bounds.minX + 2, height: bounds.maxY - bounds.minY + 2 };
  for (const [key, value] of Object.entries(box)) {
    mask.setAttribute(key, value);
    paper.setAttribute(key, value);
  }
  mask.append(paper);
  return mask;
}

export function renderDrawingLayer(svg, strokes, prefix = 'mf-ink-' + ++nextLayer) {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  // Each run starts with erasures that only affect the ink BEFORE it.
  const runs = [{ cuts: [], ink: [] }];
  // Text lies over the ink, so that no erasure cuts through it.
  const texts = document.createElementNS(SVG_NS, 'g');
  for (const stroke of strokes) {
    if (stroke.tool === 'eraser') {
      if (runs.at(-1).ink.length) runs.push({ cuts: [], ink: [] });
      runs.at(-1).cuts.push(stroke);
      continue;
    }
    const area = getDrawingBounds(stroke);
    if (!area) continue;
    bounds.minX = Math.min(bounds.minX, area.minX);
    bounds.minY = Math.min(bounds.minY, area.minY);
    bounds.maxX = Math.max(bounds.maxX, area.maxX);
    bounds.maxY = Math.max(bounds.maxY, area.maxY);
    const isText = stroke.tool === 'text';
    const element = isText ? createDrawingText(stroke) : createDrawingPath(stroke);
    if (svg.id) element.dataset.drawingId = stroke.id;
    if (isText) texts.append(element);
    else runs.at(-1).ink.push(element);
  }
  if (!Number.isFinite(bounds.minX)) {
    svg.replaceChildren();
    return null;
  }
  // Balance the groups so alternating draw/erase never builds a deeply
  // nested SVG. The right half's cuts mask the left half, never new ink.
  const defs = document.createElementNS(SVG_NS, 'defs');
  function compose(start, end) {
    const group = document.createElementNS(SVG_NS, 'g');
    if (end - start === 1) {
      group.append(...runs[start].ink);
      return group;
    }
    const mid = (start + end) >> 1;
    const earlier = compose(start, mid);
    const mask = createEraseMask(prefix + '-' + mid, bounds);
    for (let i = mid; i < end; i++) {
      for (const cut of runs[i].cuts) mask.append(createDrawingPath(cut));
    }
    defs.append(mask);
    earlier.setAttribute('mask', 'url(#' + mask.id + ')');
    group.append(earlier, compose(mid, end));
    return group;
  }
  const ink = compose(0, runs.length);
  svg.replaceChildren(defs, ink);
  if (texts.childElementCount) svg.append(texts);
  return bounds;
}

export function renderDrawingPreview(svg, strokes, prefix) {
  const bounds = renderDrawingLayer(svg, strokes, prefix);
  svg.toggleAttribute('hidden', !bounds);
  if (!bounds) return;
  const padding = 8;
  const width = bounds.maxX - bounds.minX + padding * 2;
  const height = bounds.maxY - bounds.minY + padding * 2;
  const scale = Math.min(1, 260 / width, 160 / height);
  svg.setAttribute('viewBox', `${bounds.minX - padding} ${bounds.minY - padding} ${width} ${height}`);
  svg.setAttribute('width', Math.ceil(width * scale));
  svg.setAttribute('height', Math.ceil(height * scale));
}
