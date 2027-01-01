import { MAX_TEXT_LENGTH, MIN_TEXT_WIDTH, MAX_TEXT_WIDTH, TEXT_FONT, clampPoint, getDrawingBounds, lineHeight, textFrame, textSize } from './drawing_geometry.js';
import { createTextFrame } from './drawing_svg.js';
import { clamp, generateId } from './utils.js';

// The box starts as wide as its letters need, so that as many words fit on a line at any size.
const defaultWidth = size => Math.max(MIN_TEXT_WIDTH, Math.round(size * 12));
// Screen pixels a press may wander and still count as a tap.
const TAP_REACH = 6;
// The least height, in screen pixels, at which a box is easy to press.
const PRESS_HEIGHT = 20;

/** The text tool: press or drag to make a box, press a box to edit it, drag a box to move it. */
export class DrawingText {
  constructor(drawing) {
    this.drawing = drawing;
    const { surface, color, size, border, textSteps } = drawing;
    // Using these leaves the box open.
    this.controls = [color, size, border, ...textSteps];
    this.box = null;

    // A press anywhere else finishes the box. Its color, size and border may be picked meanwhile.
    document.addEventListener('pointerdown', event => {
      if (!this.box || event.target === this.box.field || event.target === this.box.handle ||
        this.controls.some(control => control.contains(event.target))) return;
      this.closedBy = event;
      this.closedId = this.box.stroke.id;
      this.finish();
    }, true);
    // Touch sends a late mousedown that would take the focus from the new box.
    surface.addEventListener('mousedown', event => {
      if (this.box && event.target !== this.box.field) event.preventDefault();
    });
    color.addEventListener('input', () => {
      if (!this.box) return;
      this.box.field.style.color = color.value;
      this.restyle();
    });
    for (const control of this.controls) {
      control.addEventListener('change', () => this.box?.field.focus({ preventScroll: true }));
    }
  }

  /** Show the chosen size and border on the open box. */
  restyle() {
    if (!this.box) return;
    const { size } = this.drawing.brushes.text;
    this.box.field.style.font = `${size}px/${lineHeight(size)}px ${TEXT_FONT}`;
    this.box.content = null;
    // A new box whose width nobody chose keeps the default for its letters.
    const { field, autoWidth } = this.box;
    if (autoWidth && parseFloat(field.style.width) === autoWidth) {
      this.box.autoWidth = defaultWidth(size);
      field.style.width = this.box.autoWidth + 'px';
    }
  }

  /** Draw the border of the open box as it will stay. Without one, a thin line shows the box while typing. */
  drawFrame(height) {
    const { field, outline } = this.box;
    const look = this.drawing.brushes.text;
    const plain = look.border === 'none';
    const frame = createTextFrame(plain ? { ...look, border: 'solid' } : look, 0, 0, parseFloat(field.style.width), height);
    if (plain) {
      frame.setAttribute('stroke', 'var(--color-primary)');
      frame.setAttribute('stroke-width', 1);
      frame.setAttribute('vector-effect', 'non-scaling-stroke');
    }
    outline.firstChild.replaceChildren(frame);
  }

  at([x, y]) {
    const matrix = this.drawing.layer.getScreenCTM();
    const pressHeight = PRESS_HEIGHT / Math.hypot(matrix.a, matrix.b);
    return this.drawing.strokes.findLast(stroke => {
      if (stroke.tool !== 'text') return false;
      const box = getDrawingBounds(stroke);
      const spare = Math.max(0, pressHeight - (box.maxY - box.minY)) / 2;
      return x >= box.minX && x <= box.maxX && y >= box.minY - spare && y <= box.maxY + spare;
    });
  }

  element(stroke) {
    return [...this.drawing.layer.querySelectorAll('g[data-drawing-id]')].find(text => text.dataset.drawingId === stroke.id);
  }

  hover(event) {
    const point = this.drawing.pointAt(event);
    this.drawing.surface.classList.toggle('over-text', Boolean(point && this.at(point)));
  }

  /** The gesture for a press, or null when that press only finished the open box. */
  begin(event) {
    if (event === this.closedBy) return null;
    const point = this.drawing.pointAt(event);
    if (!point) return null;
    const gesture = { pointerId: event.pointerId, owner: this, text: this.at(point), start: point, end: point,
      press: [event.clientX, event.clientY] };
    if (!gesture.text) {
      if (!this.drawing.hasRoom()) return null;
      gesture.preview = document.createElement('span');
      gesture.preview.className = 'drawing-text-preview';
      gesture.preview.hidden = true;
      this.drawing.surface.append(gesture.preview);
    }
    return gesture;
  }

  update(gesture, event) {
    const { press, start } = gesture;
    gesture.dragged ||= Math.hypot(event.clientX - press[0], event.clientY - press[1]) > TAP_REACH;
    if (!gesture.dragged) return;
    gesture.end = this.drawing.pointAt(event) || gesture.end;
    if (gesture.text) {
      this.element(gesture.text)?.setAttribute('transform',
        `translate(${gesture.end[0] - start[0]} ${gesture.end[1] - start[1]})`);
      return;
    }
    const rect = this.drawing.surface.getBoundingClientRect();
    Object.assign(gesture.preview.style, {
      left: Math.min(press[0], event.clientX) - rect.left + 'px', top: Math.min(press[1], event.clientY) - rect.top + 'px',
      width: Math.abs(event.clientX - press[0]) + 'px', height: Math.abs(event.clientY - press[1]) + 'px'
    });
    gesture.preview.hidden = false;
  }

  end({ text, start, end, dragged }, commit) {
    if (text) this.element(text)?.removeAttribute('transform');
    if (!commit) return;
    if (text && dragged) {
      const [x, y] = text.points[0];
      const points = [clampPoint(x + end[0] - start[0], y + end[1] - start[1])];
      this.drawing.onCommit(this.drawing.strokes.map(stroke => stroke === text ? { ...stroke, points } : stroke));
    } else if (text) {
      this.open(text);
    } else {
      const { color, size, border } = this.drawing.brushes.text;
      // A dragged box is the frame, and the text lies inside it.
      const gap = textFrame({ size, border })?.gap || 0;
      this.open({
        id: generateId(), tool: 'text', color, size, border, text: '',
        width: dragged ? clamp(Math.round(Math.abs(end[0] - start[0]) - gap * 2), MIN_TEXT_WIDTH, MAX_TEXT_WIDTH) : defaultWidth(size),
        points: [dragged ? clampPoint(Math.min(start[0], end[0]) + gap, Math.min(start[1], end[1]) + gap)
          : clampPoint(start[0], start[1] - lineHeight(size) / 2)]
      }, !dragged);
    }
  }

  open(stroke, tapped = false) {
    const { surface, color, border, brushes } = this.drawing;
    const field = document.createElement('textarea');
    field.className = 'drawing-text-field';
    field.value = stroke.text;
    field.maxLength = MAX_TEXT_LENGTH;
    field.rows = 1;
    field.spellcheck = false;
    field.setAttribute('aria-label', this.drawing.textLabel());
    Object.assign(field.style, { width: stroke.width + 'px', color: stroke.color });
    color.value = brushes.text.color = stroke.color;
    this.drawing.showTextSize(brushes.text.size = textSize(stroke));
    border.value = brushes.text.border = stroke.border;

    // Keep the map, its shortcuts and the drawing surface out of the typing.
    for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu', 'keyup', 'copy', 'cut', 'paste']) {
      field.addEventListener(type, event => event.stopPropagation());
    }
    field.addEventListener('keydown', event => {
      if (event.key === 'Tab') return;
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      const save = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's';
      if (event.key !== 'Escape' && !(event.key === 'Enter' && event.shiftKey) && !save) return;
      event.preventDefault();
      this.finish();
    });
    field.addEventListener('focusout', event => {
      if (event.relatedTarget && !this.controls.includes(event.relatedTarget)) this.finish();
    });

    const text = this.element(stroke);
    if (text) text.style.visibility = 'hidden';
    // An SVG, because the browser rounds CSS borders to whole pixels before the map enlarges them.
    const outline = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    outline.setAttribute('class', 'drawing-text-outline');
    outline.append(document.createElementNS('http://www.w3.org/2000/svg', 'g'));
    const handle = this.createHandle();
    this.box = { stroke, field, outline, handle, text, autoWidth: tapped ? stroke.width : null };
    this.restyle();
    surface.append(outline, field, handle);
    this.follow();
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }

  /** The grip on the right edge that sets the width. It keeps its size on screen at any zoom. */
  createHandle() {
    const handle = document.createElement('span');
    handle.className = 'drawing-text-handle';
    let grabbed = null;
    handle.addEventListener('pointerdown', event => {
      event.preventDefault();
      event.stopPropagation();
      if (event.button !== 0) return;
      handle.setPointerCapture(event.pointerId);
      grabbed = { x: event.clientX, width: parseFloat(this.box.field.style.width) };
    });
    handle.addEventListener('pointermove', event => {
      if (!grabbed || !this.box) return;
      const matrix = this.drawing.layer.getScreenCTM();
      if (!matrix?.a) return;
      this.box.field.style.width = clamp(Math.round(grabbed.width + (event.clientX - grabbed.x) / matrix.a),
        MIN_TEXT_WIDTH, MAX_TEXT_WIDTH) + 'px';
      this.box.autoWidth = null;
    });
    handle.addEventListener('lostpointercapture', () => { grabbed = null; });
    return handle;
  }

  /** Keep the open box over its place on the map while the map moves or zooms. */
  follow() {
    const { field, stroke } = this.box;
    const matrix = this.drawing.layer.getScreenCTM();
    if (matrix) {
      const { left, top } = this.drawing.surface.getBoundingClientRect();
      const { x, y } = new DOMPoint(...stroke.points[0]).matrixTransform(matrix);
      field.style.transform = `translate(${x - left}px, ${y - top}px) scale(${matrix.a})`;
      this.box.outline.firstChild.setAttribute('transform', `translate(${x - left} ${y - top}) scale(${matrix.a})`);
    }
    const content = field.value + '|' + field.offsetWidth;
    if (content !== this.box.content) {
      this.box.content = content;
      field.style.height = 'auto';
      const line = lineHeight(this.drawing.brushes.text.size);
      const height = Math.max(1, Math.round(field.scrollHeight / line)) * line;
      field.style.height = height + 'px';
      this.drawFrame(height);
    }
    const edge = this.box.outline.firstChild.getBoundingClientRect();
    const place = this.drawing.surface.getBoundingClientRect();
    this.box.handle.style.transform =
      `translate(${edge.right - place.left}px, ${edge.top + edge.height / 2 - place.top}px) translate(-50%, -50%)`;
    this.box.frame = requestAnimationFrame(() => this.follow());
  }

  /** Close the open box. An empty box is removed from the drawing. */
  finish(commit = true) {
    const box = this.box;
    if (!box) return;
    this.box = null;
    cancelAnimationFrame(box.frame);
    const { stroke, field, outline, handle, text } = box;
    const next = { ...stroke, text: field.value.trimEnd(), ...this.drawing.brushes.text,
      width: clamp(Math.round(parseFloat(field.style.width)), MIN_TEXT_WIDTH, MAX_TEXT_WIDTH) };
    field.remove();
    outline.remove();
    handle.remove();
    if (text) text.style.visibility = '';
    if (!commit || ['text', 'color', 'size', 'border', 'width'].every(key => next[key] === stroke[key])) return;
    const { strokes, onCommit } = this.drawing;
    if (!next.text.trim()) {
      if (text) onCommit(strokes.filter(other => other !== stroke));
    } else {
      onCommit(text ? strokes.map(other => other === stroke ? next : other) : [...strokes, next]);
    }
  }
}
