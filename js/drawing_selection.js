import { clampPoint, getDrawingBounds, textSize } from './drawing_geometry.js';

// Screen pixels a press may wander and still count as a tap.
const TAP_REACH = 6;

/** What is selected in a drawing. Ctrl + press adds pictures and text boxes, or takes them out. */
export class DrawingSelection {
  constructor(drawing) {
    this.drawing = drawing;
    this.ids = new Set();
    this.frames = [];
    this.shift = [0, 0];
    this.tint = null;
    const { panel, color } = drawing;
    this.remover = panel.querySelector('[data-drawing-action="delete-selected"]');
    drawing.bindToolButton(this.remover, () => this.remove());
    color.addEventListener('input', () => this.previewColor(color.value));
    color.addEventListener('change', () => this.keepColor());
    // A press outside closes the color picker and may also end the selection, so the color is kept first.
    document.addEventListener('pointerdown', event => {
      if (event.target !== color) this.keepColor();
    }, true);
  }

  get items() {
    return this.ids.size ? this.drawing.strokes.filter(stroke => this.ids.has(stroke.id)) : [];
  }

  get texts() {
    return this.items.filter(item => item.tool === 'text');
  }

  get pictures() {
    return this.items.filter(item => item.tool === 'image');
  }

  set(ids) {
    this.ids = new Set(ids);
    this.refresh();
  }

  /** Change the selected items. getFields returns the new fields of an item, or nothing to leave it. */
  change(getFields) {
    let changed = false;
    const strokes = this.drawing.strokes.map(stroke => {
      const fields = this.ids.has(stroke.id) && getFields(stroke);
      if (!fields || Object.keys(fields).every(key => fields[key] === stroke[key])) return stroke;
      changed = true;
      return { ...stroke, ...fields };
    });
    if (changed) this.drawing.onCommit(strokes);
  }

  styleTexts(fields) {
    this.change(item => item.tool === 'text' && fields);
  }

  remove() {
    if (this.ids.size) this.drawing.onCommit(this.drawing.strokes.filter(stroke => !this.ids.has(stroke.id)));
  }

  previewColor(color) {
    const { texts } = this;
    if (this.drawing.tool !== 'text' || !texts.length) return;
    this.tint = color;
    for (const text of texts) {
      const element = this.element(text);
      for (const part of element?.querySelectorAll('[fill]:not([fill="none"])') || []) part.setAttribute('fill', color);
      for (const part of element?.querySelectorAll('[stroke]') || []) part.setAttribute('stroke', color);
    }
  }

  keepColor() {
    const color = this.tint;
    this.tint = null;
    if (color) this.styleTexts({ color });
  }

  /** Bring the frames and the choices in line with the selected items. */
  refresh() {
    const { drawing } = this;
    const { active, tool, strokes, brushes } = drawing;
    const shown = active && (tool === 'text' || tool === 'image');
    const kept = new Set(shown ? strokes.map(stroke => stroke.id) : []);
    this.ids = new Set([...this.ids].filter(id => kept.has(id)));
    const { items, texts } = this;
    this.remover.hidden = !active || (tool !== 'image' && !items.length);
    this.remover.disabled = !items.length;
    drawing.images.refresh();

    if (tool === 'text') {
      // An empty choice stands for boxes that differ.
      const common = get => texts.every(text => get(text) === get(texts[0])) ? get(texts[0]) : '';
      drawing.color.value = texts.length ? texts.at(-1).color : brushes.text.color;
      drawing.showTextSize(texts.length ? common(textSize) : brushes.text.size);
      drawing.border.value = texts.length ? common(text => text.border) : brushes.text.border;
    }

    // A single picture has its own frame, with corners to resize it.
    const framed = drawing.images.selected ? [] : items;
    while (this.frames.length > framed.length) this.frames.pop().remove();
    while (this.frames.length < framed.length) {
      const frame = document.createElement('span');
      frame.className = 'drawing-selected-frame';
      drawing.surface.append(frame);
      this.frames.push(frame);
    }
    this.boxes = framed.map(getDrawingBounds);
    cancelAnimationFrame(this.request);
    if (framed.length) this.follow();
  }

  /** Keep the frames around the items while the map moves or zooms. */
  follow() {
    const matrix = this.drawing.layer.getScreenCTM();
    if (matrix) {
      const area = this.drawing.surface.getBoundingClientRect();
      this.boxes.forEach(({ minX, minY, maxX, maxY }, index) => {
        const { x, y } = new DOMPoint(minX + this.shift[0], minY + this.shift[1]).matrixTransform(matrix);
        Object.assign(this.frames[index].style, { transform: `translate(${x - area.left}px, ${y - area.top}px)`,
          width: (maxX - minX) * matrix.a + 'px', height: (maxY - minY) * matrix.a + 'px' });
      });
    }
    this.request = requestAnimationFrame(() => this.follow());
  }

  element(stroke) {
    return [...this.drawing.layer.querySelectorAll('g[data-drawing-id], image[data-drawing-id]')]
      .find(element => element.dataset.drawingId === stroke.id);
  }

  /** The items at a place. Those the current tool makes come first, then the uppermost. */
  at(point) {
    const { text, images, tool } = this.drawing;
    const box = text.at(point);
    const texts = box ? [box] : [];
    const pictures = images.at(point);
    return tool === 'text' ? [...texts, ...pictures] : [...pictures, ...texts];
  }

  /** The gesture for a press, null when nothing more is to happen, or undefined to leave the press to the tool. */
  begin(event) {
    const { drawing } = this;
    const { text, images, tool } = drawing;
    // The corners of a single picture resize it, also with Ctrl.
    if (event.target.dataset.corner) return undefined;
    const adds = event.ctrlKey || event.metaKey;
    const closed = event === text.closedBy;
    if (!adds && (closed || !this.ids.size || images.selected)) return undefined;
    const point = drawing.pointAt(event);
    if (!point) return null;
    const under = this.at(point);
    const gesture = { pointerId: event.pointerId, owner: this, adds, start: point, press: [event.clientX, event.clientY] };
    if (adds) {
      // The box that was being typed in counts as selected.
      if (closed) this.set([text.closedId]);
      [gesture.item] = under;
      return gesture.item && !(closed && gesture.item.id === text.closedId) ? gesture : null;
    }
    gesture.item = under.find(item => this.ids.has(item.id));
    if (gesture.item) return gesture;
    this.set([]);
    // A press on an empty place only ends the selection.
    return under.some(item => item.tool === tool) ? undefined : null;
  }

  update(gesture, event) {
    const { press, start, item } = gesture;
    gesture.dragged ||= Math.hypot(event.clientX - press[0], event.clientY - press[1]) > TAP_REACH;
    const point = gesture.dragged && this.drawing.pointAt(event);
    if (!point) return;
    if (!this.ids.has(item.id)) this.set([...this.ids, item.id]);
    this.shift = [point[0] - start[0], point[1] - start[1]];
    for (const moved of this.items) this.element(moved)?.setAttribute('transform', `translate(${this.shift.join(' ')})`);
  }

  end({ item, adds, dragged }, commit) {
    const [dx, dy] = this.shift;
    this.shift = [0, 0];
    for (const moved of this.items) this.element(moved)?.removeAttribute('transform');
    if (!commit) return;
    if (dragged) {
      if (dx || dy) this.change(({ points: [[x, y]] }) => ({ points: [clampPoint(x + dx, y + dy)] }));
    } else if (adds) {
      const ids = new Set(this.ids);
      if (!ids.delete(item.id)) ids.add(item.id);
      this.set(ids);
    } else if (item.tool === 'text' && this.drawing.tool === 'text') {
      this.set([]);
      this.drawing.text.open(item);
    } else {
      this.set([item.id]);
    }
  }
}
