import { MAX_TEXT_LENGTH, MIN_TEXT_WIDTH, MAX_TEXT_WIDTH, TEXT_FONT, TEXT_LINE, TEXT_SIZE, clampPoint, getDrawingBounds } from './drawing_geometry.js';
import { clamp, generateId } from './utils.js';

const DEFAULT_WIDTH = 240;
// Screen pixels a press may wander and still count as a tap.
const TAP_REACH = 6;

/** The text tool: press or drag to make a box, press a box to edit it, drag a box to move it. */
export class DrawingText {
  constructor(drawing) {
    this.drawing = drawing;
    const { surface, color } = drawing;
    this.box = null;

    // A press anywhere else finishes the box. Its color may be picked meanwhile.
    document.addEventListener('pointerdown', event => {
      if (!this.box || event.target === this.box.field || event.target === color) return;
      this.closedBy = event;
      this.finish();
    }, true);
    // Touch sends a late mousedown that would take the focus from the new box.
    surface.addEventListener('mousedown', event => {
      if (this.box && event.target !== this.box.field) event.preventDefault();
    });
    color.addEventListener('input', () => {
      if (this.box) this.box.field.style.color = color.value;
    });
    color.addEventListener('change', () => this.box?.field.focus({ preventScroll: true }));
  }

  at([x, y]) {
    return this.drawing.strokes.findLast(stroke => {
      if (stroke.tool !== 'text') return false;
      const box = getDrawingBounds(stroke);
      return x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY;
    });
  }

  element(stroke) {
    return [...this.drawing.layer.querySelectorAll('text')].find(text => text.dataset.drawingId === stroke.id);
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
    const gesture = { pointerId: event.pointerId, text: this.at(point), start: point, end: point,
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
      this.open({
        id: generateId(), tool: 'text', color: this.drawing.brushes.text.color, text: '',
        width: dragged ? clamp(Math.round(Math.abs(end[0] - start[0])), MIN_TEXT_WIDTH, MAX_TEXT_WIDTH) : DEFAULT_WIDTH,
        points: [dragged ? clampPoint(Math.min(start[0], end[0]), Math.min(start[1], end[1]))
          : clampPoint(start[0], start[1] - TEXT_LINE / 2)]
      });
    }
  }

  open(stroke) {
    const { surface, color, brushes } = this.drawing;
    const field = document.createElement('textarea');
    field.className = 'drawing-text-field';
    field.value = stroke.text;
    field.maxLength = MAX_TEXT_LENGTH;
    field.rows = 1;
    field.spellcheck = false;
    field.setAttribute('aria-label', this.drawing.textLabel());
    Object.assign(field.style, { font: `${TEXT_SIZE}px/${TEXT_LINE}px ${TEXT_FONT}`, width: stroke.width + 'px', color: stroke.color });
    color.value = brushes.text.color = stroke.color;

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
      if (event.relatedTarget && event.relatedTarget !== color) this.finish();
    });

    const text = this.element(stroke);
    if (text) text.style.visibility = 'hidden';
    this.box = { stroke, field, text };
    surface.append(field);
    this.follow();
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }

  /** Keep the open box over its place on the map while the map moves or zooms. */
  follow() {
    const { field, stroke } = this.box;
    const matrix = this.drawing.layer.getScreenCTM();
    if (matrix) {
      const { left, top } = this.drawing.surface.getBoundingClientRect();
      const { x, y } = new DOMPoint(...stroke.points[0]).matrixTransform(matrix);
      field.style.transform = `translate(${x - left}px, ${y - top}px) scale(${matrix.a})`;
    }
    const content = field.value + '|' + field.offsetWidth;
    if (content !== this.box.content) {
      this.box.content = content;
      field.style.height = 'auto';
      field.style.height = field.scrollHeight + 'px';
    }
    this.box.frame = requestAnimationFrame(() => this.follow());
  }

  /** Close the open box. An empty box is removed from the drawing. */
  finish(commit = true) {
    const box = this.box;
    if (!box) return;
    this.box = null;
    cancelAnimationFrame(box.frame);
    const { stroke, field, text } = box;
    const next = { ...stroke, text: field.value.trimEnd(), color: this.drawing.brushes.text.color,
      width: clamp(Math.round(parseFloat(field.style.width)), MIN_TEXT_WIDTH, MAX_TEXT_WIDTH) };
    field.remove();
    if (text) text.style.visibility = '';
    if (!commit || ['text', 'color', 'width'].every(key => next[key] === stroke[key])) return;
    const { strokes, onCommit } = this.drawing;
    if (!next.text.trim()) {
      if (text) onCommit(strokes.filter(other => other !== stroke));
    } else {
      onCommit(text ? strokes.map(other => other === stroke ? next : other) : [...strokes, next]);
    }
  }
}
