import { TEXT_FONT, drawingOpacity, drawingPath, getDrawingBounds, getFullBounds, getVisibleBounds, imagesByLevel, lineHeight, normalizeDrawings, textFrame, textLines, textSize } from './drawing_geometry.js';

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

/** The area a drawing picture shows, as x, y, width and height, or null. */
export function drawingFrame(image) {
  const src = image?.getAttribute('src') || '';
  const start = 'data:image/svg+xml;base64,';
  if (!src.startsWith(start)) return null;
  try {
    const frame = atob(src.slice(start.length)).match(/^<svg[^>]* viewBox="([^"]*)"/)?.[1].split(' ').map(Number);
    return frame?.length === 4 && frame.every(Number.isFinite) && frame[2] > 0 && frame[3] > 0 ? frame : null;
  } catch {
    return null;
  }
}

/** Sets the width of a changed drawing so that its ink keeps the size it had in the picture before. */
export function keepInkSize(image, before) {
  const width = parseFloat(before.style.width);
  const from = drawingFrame(before);
  const to = drawingFrame(image);
  if (!from || !to || !(width > 0) || !before.style.width.endsWith('px')) {
    image.style.width = before.style.width;
    return;
  }
  // New ink may widen the picture only as far as a new drawing would go.
  const limit = Math.max(width, parseFloat(image.style.width));
  image.style.width = Math.max(24, Math.round(Math.min(limit, width * to[2] / from[2]))) + 'px';
}

/** Give the frame of an existing picture to rebuild it in the same shape. */
export function makeDrawingImage(strokes, frame = null) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  renderDrawingPreview(svg, strokes, 'mf-image', frame);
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

/**
 * The pictures under the ink. A picture that is already on the page is used again,
 * so that it does not flash each time something is drawn.
 */
function renderImages(svg, strokes) {
  const images = imagesByLevel(strokes);
  const old = svg.querySelector(':scope > g[data-drawing-images]');
  if (!images.length) return null;
  const group = old || document.createElementNS(SVG_NS, 'g');
  group.dataset.drawingImages = '';
  const before = [...group.children];
  const elements = images.map(stroke => {
    const element = before.find(image => image.dataset.drawingId === stroke.id && image.getAttribute('href') === stroke.src) ||
      document.createElementNS(SVG_NS, 'image');
    if (!element.hasAttribute('href')) element.setAttribute('href', stroke.src);
    const [x, y] = stroke.points[0];
    const place = { x, y, width: stroke.width, height: stroke.height, preserveAspectRatio: 'none' };
    for (const [key, value] of Object.entries(place)) element.setAttribute(key, value);
    if (svg.id) element.dataset.drawingId = stroke.id;
    return element;
  });
  if (elements.length !== before.length || elements.some((element, index) => element !== before[index])) group.replaceChildren(...elements);
  return group;
}

/** Replaces the content of a layer without taking out the pictures that stay. */
function fillLayer(svg, images, others) {
  for (const child of [...svg.childNodes]) if (child !== images) child.remove();
  if (images && !images.parentNode) svg.append(images);
  svg.append(...others);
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

/** Draws the strokes and returns the area of what shows of them. */
export function renderDrawingLayer(svg, strokes, prefix = 'mf-ink-' + ++nextLayer) {
  // The masks must reach all ink. The area handed back leaves out what was erased.
  const bounds = getFullBounds(strokes);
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
    if (stroke.tool === 'image' || !getDrawingBounds(stroke)) continue;
    const isText = stroke.tool === 'text';
    const element = isText ? createDrawingText(stroke) : createDrawingPath(stroke);
    if (svg.id) element.dataset.drawingId = stroke.id;
    if (isText) texts.append(element);
    else runs.at(-1).ink.push(element);
  }
  if (!bounds) {
    svg.replaceChildren();
    delete svg.dataset.bounds;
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
  ink.dataset.drawingInk = '';
  fillLayer(svg, renderImages(svg, strokes), texts.childElementCount ? [defs, ink, texts] : [defs, ink]);
  const visible = getVisibleBounds(strokes) || bounds;
  // Exports of the map read this.
  if (svg.id) svg.dataset.bounds = JSON.stringify(visible);
  return visible;
}

export function renderDrawingPreview(svg, strokes, prefix, frame = null) {
  const bounds = renderDrawingLayer(svg, strokes, prefix);
  svg.toggleAttribute('hidden', !bounds);
  if (!bounds) return;
  const padding = 8;
  const [x, y, width, height] = frame || [bounds.minX - padding, bounds.minY - padding,
    bounds.maxX - bounds.minX + padding * 2, bounds.maxY - bounds.minY + padding * 2];
  const scale = Math.min(1, 260 / width, 160 / height);
  svg.setAttribute('viewBox', `${x} ${y} ${width} ${height}`);
  svg.setAttribute('width', Math.ceil(width * scale));
  svg.setAttribute('height', Math.ceil(height * scale));
}
