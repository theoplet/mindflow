import { drawingOpacity, drawingPath, getDrawingBounds, normalizeDrawings } from './drawing_geometry.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function imageDrawing(image) {
  try {
    return normalizeDrawings(JSON.parse(image?.dataset.mindflowDrawing || '[]'));
  } catch {
    return [];
  }
}

export function makeDrawingImage(strokes) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  renderDrawingPreview(svg, strokes);
  const img = document.createElement('img');
  img.src = 'data:image/svg+xml;base64,' + btoa(new XMLSerializer().serializeToString(svg));
  img.dataset.mindflowDrawing = JSON.stringify(strokes);
  img.className = 'inline-editor-image';
  img.draggable = true;
  img.style.cssText = 'display:inline-block;vertical-align:middle;width:' + svg.getAttribute('width') + 'px';
  return img;
}

export function createDrawingPath(stroke) {
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', drawingPath(stroke.points));
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', stroke.color);
  path.setAttribute('stroke-width', stroke.width);
  path.setAttribute('stroke-opacity', drawingOpacity(stroke.tool));
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  return path;
}

export function renderDrawingPreview(svg, strokes) {
  const paths = document.createDocumentFragment();
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const stroke of strokes) {
    const area = getDrawingBounds(stroke);
    if (!area) continue;
    bounds.minX = Math.min(bounds.minX, area.minX);
    bounds.minY = Math.min(bounds.minY, area.minY);
    bounds.maxX = Math.max(bounds.maxX, area.maxX);
    bounds.maxY = Math.max(bounds.maxY, area.maxY);
    paths.append(createDrawingPath(stroke));
  }
  const hasDrawing = paths.childElementCount > 0;
  svg.toggleAttribute('hidden', !hasDrawing);
  svg.replaceChildren(paths);
  if (!hasDrawing) return;
  const padding = 8;
  const width = bounds.maxX - bounds.minX + padding * 2;
  const height = bounds.maxY - bounds.minY + padding * 2;
  const scale = Math.min(1, 260 / width, 160 / height);
  svg.setAttribute('viewBox', `${bounds.minX - padding} ${bounds.minY - padding} ${width} ${height}`);
  svg.setAttribute('width', Math.ceil(width * scale));
  svg.setAttribute('height', Math.ceil(height * scale));
}
