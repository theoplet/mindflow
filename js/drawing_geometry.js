export const MAX_DRAWING_STROKES = 2_000;
export const MAX_STROKE_POINTS = 16_000;
export const MAX_DRAWING_POINTS = 100_000;
export const MAX_COORDINATE = 1_000_000;
const MAX_STROKE_WIDTH = 128;
// At minimum zoom a 32 px eraser spans 3,200 map units.
export const MAX_ERASER_WIDTH = 4096;

export function normalizeDrawings(input) {
  if (!Array.isArray(input)) return [];
  const drawings = [];
  const ids = new Set();
  let pointsLeft = MAX_DRAWING_POINTS;
  for (const stroke of input.slice(0, MAX_DRAWING_STROKES)) {
    if (!pointsLeft) break;
    const { id, tool, color, width, points } = stroke ?? {};
    if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id) || ids.has(id) ||
        !['pen', 'highlighter', 'eraser'].includes(tool) || typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color) ||
        !Number.isFinite(width) || width <= 0 || width > (tool === 'eraser' ? MAX_ERASER_WIDTH : MAX_STROKE_WIDTH) || !Array.isArray(points)) continue;

    const clean = [];
    for (const point of points.slice(0, Math.min(MAX_STROKE_POINTS, pointsLeft))) {
      if (!Array.isArray(point) || point.length !== 2 ||
          !Number.isFinite(point[0]) || !Number.isFinite(point[1]) ||
          Math.abs(point[0]) > MAX_COORDINATE || Math.abs(point[1]) > MAX_COORDINATE) {
        clean.length = 0;
        break;
      }
      const [x, y] = point;
      const previous = clean.at(-1);
      if (!previous || x !== previous[0] || y !== previous[1]) clean.push([x, y]);
    }
    if (!clean.length || (tool === 'eraser' && !drawings.length)) continue;

    ids.add(id);
    pointsLeft -= clean.length;
    drawings.push({ id, tool, color: tool === 'eraser' ? '#000000' : color.toLowerCase(), width, points: clean });
  }
  return drawings;
}

function midpoint(a, b) {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

export function drawingPath(points, tool) {
  if (!points?.length) return '';
  let d = `M ${points[0].join(' ')}`;
  // A short segment always paints a dot when stroked with round caps.
  if (points.length === 1) return `${d} l 0.001 0`;
  // The eraser sweeps straight segments between the actual input samples.
  if (tool === 'eraser') return d + points.slice(1).map(p => ' L ' + p.join(' ')).join('');
  for (let index = 1; index < points.length - 1; index++) {
    const control = points[index];
    d += ` Q ${control.join(' ')} ${midpoint(control, points[index + 1]).join(' ')}`;
  }
  return `${d} L ${points.at(-1).join(' ')}`;
}

export function drawingOpacity(tool) {
  return tool === 'highlighter' ? 0.32 : 1;
}

export function getDrawingBounds(stroke) {
  if (!stroke.points.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of stroke.points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  // A quadratic curve lies within the bounds of its three control points.
  const padding = stroke.width / 2;
  return { minX: minX - padding, minY: minY - padding, maxX: maxX + padding, maxY: maxY + padding };
}

function pointSegmentDistanceSquared(point, start, end) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;
  const px = point[0] - start[0];
  const py = point[1] - start[1];
  const t = lengthSquared ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared)) : 0;
  return (px - dx * t) ** 2 + (py - dy * t) ** 2;
}

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

export function drawingIntersects(stroke, from, to, radius) {
  const { points, width } = stroke;
  if (!points.length) return false;

  const reach = width / 2 + Math.max(0, radius);
  const reachSquared = reach * reach;
  const minX = Math.min(from[0], to[0]) - reach;
  const maxX = Math.max(from[0], to[0]) + reach;
  const minY = Math.min(from[1], to[1]) - reach;
  const maxY = Math.max(from[1], to[1]) + reach;
  const mayTouch = (a, b, c = b) =>
    Math.max(a[0], b[0], c[0]) >= minX && Math.min(a[0], b[0], c[0]) <= maxX &&
    Math.max(a[1], b[1], c[1]) >= minY && Math.min(a[1], b[1], c[1]) <= maxY;

  const hitsSegment = (a, b) => {
    if (!mayTouch(a, b)) return false;
    if (cross(a, b, from) * cross(a, b, to) < 0 && cross(from, to, a) * cross(from, to, b) < 0) return true;
    return pointSegmentDistanceSquared(from, a, b) <= reachSquared || pointSegmentDistanceSquared(to, a, b) <= reachSquared ||
      pointSegmentDistanceSquared(a, from, to) <= reachSquared || pointSegmentDistanceSquared(b, from, to) <= reachSquared;
  };

  const hitsQuadratic = (start, control, end) => {
    if (!mayTouch(start, control, end)) return false;
    const bendX = 2 * control[0] - start[0] - end[0];
    const bendY = 2 * control[1] - start[1] - end[1];
    // Subdivide only near the eraser until the chord is within 0.25 map units.
    if (bendX * bendX + bendY * bendY <= 1) return hitsSegment(start, end);
    const left = midpoint(start, control);
    const right = midpoint(control, end);
    const center = midpoint(left, right);
    return hitsQuadratic(start, left, center) || hitsQuadratic(center, right, end);
  };

  let start = points[0];
  for (let index = 1; index < points.length - 1; index++) {
    const control = points[index];
    const end = midpoint(control, points[index + 1]);
    if (hitsQuadratic(start, control, end)) return true;
    start = end;
  }
  return hitsSegment(start, points.at(-1));
}

// A capsule is convex. If every control point fits with room for the ink
// radius, the entire stroked curve fits. Otherwise retain it under the mask.
export function fullyCovered(stroke, from, to, radius) {
  const margin = radius - stroke.width / 2;
  return margin >= 0 && stroke.points.every(p => pointSegmentDistanceSquared(p, from, to) <= margin ** 2);
}
