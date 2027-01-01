export const MAX_DRAWING_STROKES = 2_000;
export const MAX_STROKE_POINTS = 16_000;
export const MAX_DRAWING_POINTS = 100_000;
export const MAX_COORDINATE = 1_000_000;
const MAX_STROKE_WIDTH = 128;
// At minimum zoom a 512 px eraser spans 51,200 map units.
export const MAX_ERASER_WIDTH = 51_200;
export const MAX_TEXT_LENGTH = 5_000;
export const MIN_TEXT_WIDTH = 40;
export const MAX_TEXT_WIDTH = 4096;
// A drawing inside a node is a picture, which only sees fonts of the device.
export const TEXT_FONT = 'Arial, Helvetica, sans-serif';
export const TEXT_SIZE = 20;
export const MIN_TEXT_SIZE = 2;
export const MAX_TEXT_SIZE = 200;

export const textSize = stroke => stroke.size ?? TEXT_SIZE;
export const lineHeight = size => size * 1.3;

// Pictures lie under all ink and text. Among them, level 1 is on top.
const IMAGE_LEVELS = 10;
export const IMAGE_LEVEL = 5;
export const MAX_IMAGE_SIZE = 20_000;
const MAX_PICTURE_LENGTH = 20_000_000;

/** Whether this is a picture that is kept inside the map, and of a kind that cannot carry code. */
export const isStoredPicture = src => typeof src === 'string' && src.length <= MAX_PICTURE_LENGTH &&
  /^data:image\/(?:png|jpe?g|webp|gif|avif|bmp);base64,/i.test(src);

/** The pictures of a drawing from the lowest to the uppermost. In one level, the later one is above. */
export const imagesByLevel = strokes => strokes.filter(stroke => stroke.tool === 'image').sort((a, b) => b.level - a.level);

const TEXT_BORDERS = ['none', 'solid', 'dashed', 'dotted'];

/** The frame of a text box, or null. It is as thick as the strokes of the letters. */
export function textFrame(stroke) {
  if (!stroke.border || stroke.border === 'none') return null;
  const size = textSize(stroke);
  return { width: size * 0.08, gap: size * 0.4, corner: size * 0.3 };
}

const MAX_WIDTHS = { pen: MAX_STROKE_WIDTH, highlighter: MAX_STROKE_WIDTH, eraser: MAX_ERASER_WIDTH, text: MAX_TEXT_WIDTH, image: MAX_IMAGE_SIZE };

export function clampPoint(x, y, steps = 10) {
  return [x, y].map(value => Math.max(-MAX_COORDINATE, Math.min(MAX_COORDINATE, Math.round(value * steps) / steps)));
}

export const isInk = stroke => stroke.tool === 'pen' || stroke.tool === 'highlighter';

function cleanSize(size) {
  return Number.isFinite(size) ? Math.max(MIN_TEXT_SIZE, Math.min(MAX_TEXT_SIZE, size)) : TEXT_SIZE;
}

function cleanText(text) {
  if (typeof text !== 'string') return '';
  // Control characters would make the drawing invalid as an SVG picture.
  return text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ')
    .replace(/[\u0000-\u0009\u000b-\u001f\ufffe\uffff]/g, '').slice(0, MAX_TEXT_LENGTH).trimEnd();
}

export function normalizeDrawings(input) {
  if (!Array.isArray(input)) return [];
  const drawings = [];
  const ids = new Set();
  let pointsLeft = MAX_DRAWING_POINTS;
  let hasInk = false;
  for (const stroke of input.slice(0, MAX_DRAWING_STROKES)) {
    if (!pointsLeft) break;
    const { id, tool, color, width, points } = stroke ?? {};
    if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id) || ids.has(id) ||
        !Object.hasOwn(MAX_WIDTHS, tool) || typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color) ||
        !Number.isFinite(width) || width <= 0 || width > MAX_WIDTHS[tool] || !Array.isArray(points)) continue;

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
    if (!clean.length || (tool === 'eraser' && !hasInk)) continue;
    const text = tool === 'text' ? cleanText(stroke.text) : null;
    if (text !== null && !text.trim()) continue;
    const isImage = tool === 'image';
    if (isImage && (!isStoredPicture(stroke.src) || !Number.isFinite(stroke.height) || stroke.height <= 0 || stroke.height > MAX_IMAGE_SIZE)) continue;
    if (text || isImage) clean.length = 1;
    hasInk ||= isInk(stroke);

    ids.add(id);
    pointsLeft -= clean.length;
    drawings.push({ id, tool, color: tool === 'eraser' ? '#000000' : color.toLowerCase(), width, points: clean,
      ...(text ? { text, size: cleanSize(stroke.size),
        // Boxes made before there were frames have none.
        border: TEXT_BORDERS.includes(stroke.border) ? stroke.border : 'none' } : {}),
      ...(isImage ? { height: stroke.height, src: stroke.src,
        level: Number.isInteger(stroke.level) && stroke.level >= 1 && stroke.level <= IMAGE_LEVELS ? stroke.level : IMAGE_LEVEL } : {}) });
  }
  return dropErased(drawings);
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

let ruler;
function measure(text, size) {
  ruler ??= document.createElement('canvas').getContext('2d');
  ruler.font = `${size}px ${TEXT_FONT}`;
  return ruler.measureText(text).width;
}

const wrapped = new WeakMap();

/** The lines of a text box, wrapped at its width as the browser wraps them while typing. */
export function textLines(stroke) {
  let lines = wrapped.get(stroke);
  if (lines) return lines;
  lines = [];
  const size = textSize(stroke);
  for (const paragraph of stroke.text.split('\n')) {
    let line = '';
    for (const word of paragraph.match(/\s*(?:-*[^\s-]+-*|-+)/g) || []) {
      if (measure(line + word, size) <= stroke.width) {
        line += word;
        continue;
      }
      if (line) lines.push(line);
      line = line ? word.trimStart() : word;
      if (measure(line, size) <= stroke.width) continue;
      // A word wider than the box breaks between its letters.
      const letters = Array.from(line);
      line = '';
      for (const letter of letters) {
        if (line && measure(line + letter, size) > stroke.width) {
          lines.push(line);
          line = '';
        }
        line += letter;
      }
    }
    lines.push(line);
  }
  wrapped.set(stroke, lines);
  return lines;
}

/** Whether an eraser moving between two points touches the letters or the frame of a text box. */
export function textIntersects(stroke, from, to, radius) {
  const [x, y] = stroke.points[0];
  const size = textSize(stroke);
  const frame = textFrame(stroke);
  if (frame) {
    const { minX, minY, maxX, maxY } = getDrawingBounds(stroke);
    const half = frame.width / 2;
    const corners = [[minX + half, minY + half], [maxX - half, minY + half], [maxX - half, maxY - half], [minX + half, maxY - half]];
    if (corners.some((corner, index) => drawingIntersects({ width: frame.width,
      points: [corner, corners[(index + 1) % 4]] }, from, to, radius))) return true;
  }
  return textLines(stroke).some((line, index) => {
    if (!line.trim()) return false;
    const middle = y + (index + 0.5) * lineHeight(size);
    const reach = size * 0.35;
    return drawingIntersects({ width: reach * 2, points: [[x + reach, middle],
      [x + Math.max(reach, measure(line, size) - reach), middle]] }, from, to, radius);
  });
}

export function getDrawingBounds(stroke) {
  if (!stroke.points.length) return null;
  if (stroke.tool === 'text') {
    const [x, y] = stroke.points[0];
    const frame = textFrame(stroke);
    const spare = frame ? frame.gap + frame.width / 2 : 0;
    return { minX: x - spare, minY: y - spare, maxX: x + stroke.width + spare,
      maxY: y + textLines(stroke).length * lineHeight(textSize(stroke)) + spare };
  }
  if (stroke.tool === 'image') {
    const [x, y] = stroke.points[0];
    return { minX: x, minY: y, maxX: x + stroke.width, maxY: y + stroke.height };
  }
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

const CHUNK = 16;
const MAX_SAMPLES = 50_000;

const cutRuns = new WeakMap();

/** An erasure in short runs that are quick to rule out. */
function runsOf(cut) {
  let runs = cutRuns.get(cut);
  if (runs) return runs;
  runs = [];
  for (let start = 0; start === 0 || start < cut.points.length - 1; start += CHUNK) {
    const run = { points: cut.points.slice(start, start + CHUNK + 1), width: cut.width };
    runs.push({ ...run, ...getDrawingBounds(run) });
  }
  runs.area = getDrawingBounds(cut);
  cutRuns.set(cut, runs);
  return runs;
}

const overlaps = (a, b) => a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY;
const contains = (a, b) => b.minX >= a.minX && b.maxX <= a.maxX && b.minY >= a.minY && b.maxY <= a.maxY;

/** The parts of later erasures that may reach a stroke. */
function cutsOver(stroke, cuts) {
  const area = getDrawingBounds(stroke);
  return cuts.flatMap(cut => {
    const runs = runsOf(cut);
    return overlaps(runs.area, area) ? runs.filter(run => overlaps(run, area)) : [];
  });
}

/** Points spread over a round pen tip, its rim included. */
function tipPoints(radius, spacing) {
  const tip = [[0, 0]];
  const rings = Math.ceil(radius / spacing);
  for (let ring = 1; ring <= rings; ring++) {
    const reach = radius * ring / rings;
    const count = Math.max(8, 4 * Math.ceil(Math.PI * reach / spacing / 2));
    for (let i = 0; i < count; i++) {
      const angle = 2 * Math.PI * i / count;
      tip.push([reach * Math.cos(angle), reach * Math.sin(angle)]);
    }
  }
  return tip;
}

/**
 * Walks along a stroke and reports points of it that no erasure covers, until onPoint returns true.
 * skip(area) may leave out a part of it. Returns false if the stroke was too long to look closely.
 */
function walkVisible(stroke, runs, skip, onPoint) {
  const { points } = stroke;
  const radius = stroke.width / 2;
  const spacing = Math.min(radius / 4, 4);
  const tip = tipPoints(radius, spacing);
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  const step = Math.max(spacing, length / MAX_SAMPLES);

  const around = (a, b = a, c = a) => ({ minX: Math.min(a[0], b[0], c[0]) - radius, minY: Math.min(a[1], b[1], c[1]) - radius,
    maxX: Math.max(a[0], b[0], c[0]) + radius, maxY: Math.max(a[1], b[1], c[1]) + radius });
  let last = null;
  const covers = (run, point, inner) => {
    // Coordinates are rounded, so a sliver thinner than this is not ink that was left.
    const reach = run.width / 2 - inner + 0.05;
    if (reach < 0) return false;
    if (run.points.length === 1) return pointSegmentDistanceSquared(point, run.points[0], run.points[0]) <= reach * reach;
    for (let i = 1; i < run.points.length; i++) {
      if (pointSegmentDistanceSquared(point, run.points[i - 1], run.points[i]) <= reach * reach) return true;
    }
    return false;
  };
  const erased = (point, inner) => {
    // Neighboring places are mostly erased by the same movement.
    if (last && covers(last, point, inner)) return true;
    for (const run of runs) {
      if (run === last || point[0] < run.minX - 1 || point[0] > run.maxX + 1 || point[1] < run.minY - 1 || point[1] > run.maxY + 1) continue;
      if (covers(run, point, inner)) {
        last = run;
        return true;
      }
    }
    return false;
  };
  const visit = (x, y) => {
    if (skip(around([x, y])) || erased([x, y], radius)) return false;
    for (const [dx, dy] of tip) {
      const point = [x + dx, y + dy];
      if (skip({ minX: point[0], minY: point[1], maxX: point[0], maxY: point[1] })) continue;
      if (!erased(point, 0) && onPoint(point)) return true;
    }
    return false;
  };

  let start = points[0];
  if (visit(...start)) return true;
  for (let index = 1; index < points.length; index++) {
    // The same curve as drawingPath. The last piece is straight.
    const control = points[index];
    const end = index < points.length - 1 ? midpoint(control, points[index + 1]) : control;
    if (skip(around(start, control, end))) {
      start = end;
      continue;
    }
    const size = Math.hypot(control[0] - start[0], control[1] - start[1]) + Math.hypot(end[0] - control[0], end[1] - control[1]);
    const count = Math.max(1, Math.ceil(size / step));
    for (let i = 1; i <= count; i++) {
      const t = i / count;
      const [a, b, c] = end === control ? [1 - t, 0, t] : [(1 - t) ** 2, 2 * t * (1 - t), t * t];
      if (visit(a * start[0] + b * control[0] + c * end[0], a * start[1] + b * control[1] + c * end[1])) return true;
    }
    start = end;
  }
  return step <= radius;
}

/** Leaves out ink that was erased bit by bit until nothing of it shows, and erasures with no ink before them. */
export function dropErased(strokes) {
  const cuts = [];
  const kept = [];
  for (const stroke of [...strokes].reverse()) {
    if (stroke.tool === 'eraser') cuts.push(stroke);
    else if (cuts.length && isInk(stroke)) {
      const runs = cutsOver(stroke, cuts);
      let shows = !runs.length;
      if (!shows) {
        const closely = walkVisible(stroke, runs, () => false, () => (shows = true));
        shows ||= !closely;
      }
      if (!shows) continue;
    }
    kept.push(stroke);
  }
  kept.reverse();
  const firstInk = kept.findIndex(isInk);
  return kept.filter((stroke, index) => stroke.tool !== 'eraser' || (firstInk >= 0 && index > firstInk));
}

/** The area of everything drawn, erased parts included. */
export function getFullBounds(strokes) {
  let bounds = null;
  for (const stroke of strokes) {
    const area = stroke.tool !== 'eraser' && getDrawingBounds(stroke);
    if (area) bounds = bounds ? joinBounds(bounds, area) : area;
  }
  return bounds;
}

function joinBounds(a, b) {
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };
}

/** The area of what still shows after erasing. */
export function getVisibleBounds(strokes) {
  const cuts = [];
  const cutStrokes = [];
  let bounds = null;
  const add = area => { bounds = bounds ? joinBounds(bounds, area) : area; };
  for (const stroke of [...strokes].reverse()) {
    if (stroke.tool === 'eraser') {
      cuts.push(stroke);
      continue;
    }
    const area = getDrawingBounds(stroke);
    if (!area) continue;
    const runs = isInk(stroke) ? cutsOver(stroke, cuts) : [];
    if (runs.length) cutStrokes.push({ stroke, runs, area });
    else add(area);
  }
  // Whole strokes come first, so that only ink outside of them needs a closer look.
  for (const { stroke, runs, area } of cutStrokes) {
    if (bounds && contains(bounds, area)) continue;
    walkVisible(stroke, runs,
      part => bounds && contains(bounds, part),
      ([x, y]) => { add({ minX: x, minY: y, maxX: x, maxY: y }); });
  }
  return bounds;
}
