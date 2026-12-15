import { clamp, generateId } from './utils.js';
import { MAX_COORDINATE, MAX_DRAWING_POINTS, MAX_DRAWING_STROKES, MAX_STROKE_POINTS, drawingIntersects, drawingPath, getDrawingBounds } from './drawing_geometry.js';
import { createDrawingPath } from './drawing_svg.js';

export class Drawing {
  constructor({ canvas, layer, surface, panel, toggle, close, undo, redo, onToggle, onCommit, onLimit, onUndo, onRedo }) {
    this.canvas = canvas;
    this.onToggle = onToggle;
    this.onCommit = onCommit;
    this.onLimit = onLimit;
    this.layer = layer;
    this.surface = surface;
    this.panel = panel;
    this.toggle = toggle;
    this.color = panel.querySelector('input[type="color"]');
    this.width = panel.querySelector('select');
    this.toolButtons = this.panel.querySelectorAll('[data-drawing-tool]');
    this.brushes = {
      pen: { color: '#4f7ffd', width: 4 },
      highlighter: { color: '#facc15', width: 22 }
    };
    this.tool = 'pen';
    this.active = false;
    this.strokes = [];
    this.paths = new Map();
    this.gesture = null;
    this.bounds = null;
    this.pointCount = 0;

    this.toggle?.addEventListener('click', event => {
      this.setActive(!this.active);
      if (event.detail) this.toggle.blur();
    });
    if (close) this.bindToolButton(close, keyboard => this.setActive(false, keyboard));
    for (const button of this.toolButtons) {
      this.bindToolButton(button, keyboard => {
        if (this.tool !== button.dataset.drawingTool) this.selectTool(button.dataset.drawingTool);
        if (!keyboard) button.blur();
      });
    }
    this.bindTouchTap(undo, onUndo);
    this.bindTouchTap(redo, onRedo);
    this.color.addEventListener('input', () => {
      const brush = this.brushes[this.tool];
      if (brush) brush.color = this.color.value;
    });
    this.width.addEventListener('change', () => {
      const brush = this.brushes[this.tool];
      if (brush) brush.width = Number(this.width.value);
    });

    this.surface.addEventListener('pointerdown', event => this.beginGesture(event));
    this.surface.addEventListener('pointermove', event => this.updateGesture(event));
    this.surface.addEventListener('pointerup', event => {
      if (event.pointerId !== this.gesture?.pointerId) return;
      this.updateGesture(event, true);
      this.finishGesture(true);
    });
    for (const type of ['pointercancel', 'lostpointercapture']) {
      this.surface.addEventListener(type, event => {
        if (event.pointerId === this.gesture?.pointerId) this.cancelGesture();
      });
    }
    for (const type of ['click', 'dblclick', 'contextmenu']) {
      this.surface.addEventListener(type, event => {
        event.preventDefault();
        event.stopPropagation();
      });
    }
  }

  bindToolButton(button, action) {
    button.addEventListener('click', event => action(event.detail === 0));
    this.bindTouchTap(button, () => action(false));
  }

  bindTouchTap(button, action) {
    let start = null;
    button.addEventListener('touchstart', event => {
      start = this.active && event.touches.length === 1 ? event.touches[0] : null;
    }, { passive: true });
    button.addEventListener('touchcancel', () => { start = null; });
    button.addEventListener('touchend', event => {
      const tap = start;
      start = null;
      const touch = event.changedTouches[0];
      if (!tap || !this.active || button.disabled || event.touches.length || !event.cancelable || touch?.identifier !== tap.identifier) return;
      const { clientX, clientY } = touch;
      if (Math.hypot(clientX - tap.clientX, clientY - tap.clientY) > 10 || !button.contains(document.elementFromPoint(clientX, clientY))) return;
      // A browser can suppress the synthesized click right after a drawing drag.
      event.preventDefault();
      action();
    }, { passive: false });
  }

  setActive(active, restoreFocus = false) {
    if (active === this.active) return;
    this.cancelGesture();
    this.active = active;
    this.surface.hidden = !active;
    this.panel.hidden = !active;
    this.toggle?.classList.toggle('active', active);
    this.toggle?.setAttribute('aria-pressed', String(active));
    if (active) this.selectTool(this.brushes[this.tool] ? this.tool : 'pen');
    this.onToggle?.(active);
    if (restoreFocus) this.toggle?.focus({ preventScroll: true });
  }

  selectTool(tool) {
    this.cancelGesture();
    this.tool = tool;
    this.surface.classList.toggle('pan-tool', tool === 'pan');
    for (const button of this.toolButtons) {
      const selected = button.dataset.drawingTool === tool;
      button.setAttribute('aria-pressed', String(selected));
      button.classList.toggle('active', selected);
    }
    const brush = this.brushes[tool];
    this.color.disabled = !brush;
    this.width.disabled = !brush;
    if (!brush) return;
    this.color.value = brush.color;
    this.width.value = brush.width;
  }

  render(strokes) {
    if (strokes === this.strokes) return;
    this.cancelGesture();
    this.strokes = strokes;
    this.paths.clear();
    const layer = document.createDocumentFragment();
    this.bounds = null;
    this.pointCount = 0;
    for (const stroke of strokes) {
      const path = createDrawingPath(stroke);
      path.dataset.drawingId = stroke.id;
      const bounds = getDrawingBounds(stroke);
      this.paths.set(stroke.id, { path, bounds });
      layer.append(path);
      if (bounds) this.bounds = this.includeInBounds(bounds);
      this.pointCount += stroke.points.length;
    }
    this.layer.replaceChildren(layer);
  }

  includeInBounds(bounds) {
    const ink = this.bounds;
    if (!ink) return bounds;
    return {
      minX: Math.min(bounds.minX, ink.minX), minY: Math.min(bounds.minY, ink.minY),
      maxX: Math.max(bounds.maxX, ink.maxX), maxY: Math.max(bounds.maxY, ink.maxY)
    };
  }

  beginGesture(event) {
    if (!this.active) return;
    if (event.pointerType === 'touch' && !event.isPrimary) {
      this.cancelGesture();
      return;
    }
    if (event.button !== 0 || this.canvas?.spacePressed || this.gesture) return;
    if (this.tool === 'pan') {
      event.preventDefault();
      this.surface.setPointerCapture(event.pointerId);
      this.gesture = { pointerId: event.pointerId, pan: { x: event.clientX, y: event.clientY } };
      return;
    }
    if (event.pointerType !== 'touch') event.preventDefault();
    const remaining = MAX_DRAWING_POINTS - this.pointCount;
    if (this.tool !== 'eraser' && (this.strokes.length >= MAX_DRAWING_STROKES || remaining <= 0)) {
      this.onLimit();
      return;
    }
    this.surface.setPointerCapture(event.pointerId);
    const gesture = { pointerId: event.pointerId, lastPoint: null };
    if (this.tool === 'eraser') {
      gesture.erased = new Set();
    } else {
      gesture.stroke = { id: generateId(), tool: this.tool, ...this.brushes[this.tool], points: [] };
      gesture.maxPoints = Math.min(MAX_STROKE_POINTS, remaining);
      gesture.preview = createDrawingPath(gesture.stroke);
      gesture.preview.dataset.drawingPreview = '';
      this.layer.append(gesture.preview);
    }
    this.gesture = gesture;
    this.updateGesture(event);
  }

  updateGesture(event, final = false) {
    const gesture = this.gesture;
    if (event.pointerId !== gesture?.pointerId) return;
    if (gesture.pan) {
      this.canvas.translateX += event.clientX - gesture.pan.x;
      this.canvas.translateY += event.clientY - gesture.pan.y;
      gesture.pan = { x: event.clientX, y: event.clientY };
      this.canvas.applyTransform();
      return;
    }
    const transform = this.layer.getScreenCTM();
    if (!transform) return;
    const matrix = transform.inverse();
    const scale = Math.hypot(transform.a, transform.b);
    if (!scale) return;
    const coalesced = event.getCoalescedEvents?.();
    const samples = coalesced?.length ? coalesced : [event];
    for (const sample of samples) {
      const { x, y } = new DOMPoint(sample.clientX, sample.clientY).matrixTransform(matrix);
      const point = [
        clamp(Math.round(x * 10) / 10, -MAX_COORDINATE, MAX_COORDINATE),
        clamp(Math.round(y * 10) / 10, -MAX_COORDINATE, MAX_COORDINATE)
      ];
      const previous = gesture.lastPoint;
      if (previous) {
        const distance = Math.hypot(point[0] - previous[0], point[1] - previous[1]);
        if (distance < (final ? 0.1 : 1.4 / scale)) continue;
      }
      if (gesture.erased) {
        this.eraseBetween(gesture, previous || point, point, 10 / scale);
      } else {
        if (gesture.stroke.points.length === gesture.maxPoints) break;
        gesture.stroke.points.push(point);
      }
      gesture.lastPoint = point;
    }
    if (gesture.preview && !gesture.frame) {
      gesture.frame = requestAnimationFrame(() => {
        gesture.frame = 0;
        gesture.preview.setAttribute('d', drawingPath(gesture.stroke.points));
      });
    }
  }

  eraseBetween(gesture, from, to, radius) {
    const minX = Math.min(from[0], to[0]) - radius;
    const maxX = Math.max(from[0], to[0]) + radius;
    const minY = Math.min(from[1], to[1]) - radius;
    const maxY = Math.max(from[1], to[1]) + radius;
    for (const stroke of this.strokes) {
      if (gesture.erased.has(stroke.id)) continue;
      const { path, bounds } = this.paths.get(stroke.id);
      if (!bounds || bounds.maxX < minX || bounds.minX > maxX || bounds.maxY < minY || bounds.minY > maxY) continue;
      if (drawingIntersects(stroke, from, to, radius)) {
        gesture.erased.add(stroke.id);
        path.setAttribute('data-drawing-erased', '');
      }
    }
  }

  finishGesture(commit) {
    const gesture = this.gesture;
    if (!gesture) return;
    this.gesture = null;
    if (this.surface.hasPointerCapture(gesture.pointerId)) this.surface.releasePointerCapture(gesture.pointerId);
    if (gesture.frame) cancelAnimationFrame(gesture.frame);
    gesture.preview?.remove();
    if (gesture.erased?.size) {
      for (const id of gesture.erased) this.paths.get(id)?.path.removeAttribute('data-drawing-erased');
      if (commit) this.onCommit(this.strokes.filter(stroke => !gesture.erased.has(stroke.id)));
    } else if (commit && gesture.stroke?.points.length) {
      this.onCommit([...this.strokes, gesture.stroke]);
    }
  }

  cancelGesture() {
    this.finishGesture(false);
  }
}
