import { bindTouchTap, clamp, generateId } from './utils.js';
import {
  MAX_DRAWING_POINTS, MAX_DRAWING_STROKES, MAX_STROKE_POINTS, MAX_ERASER_WIDTH,
  MAX_TEXT_SIZE, MIN_TEXT_SIZE, TEXT_SIZE, clampPoint, drawingIntersects, drawingPath, dropErased, fullyCovered, getDrawingBounds, getFullBounds, textIntersects, textSize
} from './drawing_geometry.js';
import { createDrawingPath, createEraseMask, renderDrawingLayer } from './drawing_svg.js';
import { DrawingText } from './drawing_text.js';
import { DrawingImages } from './drawing_images.js';
import { DrawingSelection } from './drawing_selection.js';

// Only the eraser gets wider than the widths listed for every brush.
const ERASER_WIDTHS = [64, 128, 256, 512];
// What one press of the + and - buttons adds to the text size or takes from it.
const TEXT_STEP = 2;

export class Drawing {
  constructor({ canvas, layer, surface, panel, toggle, close, undo, redo, onToggle, onCommit, onLimit, onUndo, onRedo, notify, textLabel }) {
    this.canvas = canvas;
    this.onToggle = onToggle;
    this.onCommit = onCommit;
    this.onLimit = onLimit;
    this.onUndo = onUndo;
    this.onRedo = onRedo;
    this.notify = notify;
    this.textLabel = textLabel;
    this.layer = layer;
    this.surface = surface;
    this.panel = panel;
    this.toggle = toggle;
    this.color = panel.querySelector('input[type="color"]');
    this.width = panel.querySelector('[id$="drawing-width"]');
    this.size = panel.querySelector('[id$="drawing-text-size"]');
    this.border = panel.querySelector('[id$="drawing-text-border"]');
    // Holds a size that is not in the list, such as 22 px.
    this.otherSize = new Option('', '');
    this.textSteps = ['shrink-text', 'enlarge-text'].map((action, index) => {
      const button = panel.querySelector(`[data-drawing-action="${action}"]`);
      // The focus stays in an open text box.
      button.addEventListener('mousedown', event => event.preventDefault());
      this.bindToolButton(button, () => this.stepTextSize(index ? TEXT_STEP : -TEXT_STEP));
      return button;
    });
    this.eraserWidths = ERASER_WIDTHS.map(width => new Option(width + ' px', width));
    this.toolButtons = this.panel.querySelectorAll('[data-drawing-tool]');
    this.brushes = {
      pen: { color: '#4f7ffd', width: 4 },
      highlighter: { color: '#facc15', width: 22 },
      eraser: { color: '#000000', width: 22 },
      text: { color: '#4f7ffd', size: TEXT_SIZE, border: 'dotted' }
    };
    this.tool = 'pen';
    this.active = false;
    // Counts the times drawing was started or ended, so that late work can tell.
    this.visit = 0;
    this.strokes = [];
    this.ink = [];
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
    this.size.addEventListener('change', () => {
      const size = this.brushes.text.size = Number(this.size.value);
      this.text.restyle();
      this.selection.styleTexts({ size });
    });
    this.border.addEventListener('change', () => {
      const border = this.brushes.text.border = this.border.value;
      this.text.restyle();
      this.selection.styleTexts({ border });
    });
    this.width.addEventListener('change', () => {
      const brush = this.brushes[this.tool];
      if (brush) brush.width = Number(this.width.value);
    });

    this.text = new DrawingText(this);
    this.images = new DrawingImages(this);
    this.selection = new DrawingSelection(this);
    this.ring = document.createElement('span');
    this.ring.className = 'eraser-ring';
    this.ring.hidden = true;
    this.surface.append(this.ring);
    this.surface.addEventListener('pointerleave', () => { this.ring.hidden = true; });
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
    bindTouchTap(button, action, () => this.active);
  }

  setActive(active, restoreFocus = false) {
    if (active === this.active) return;
    this.text.finish();
    this.cancelGesture();
    this.active = active;
    this.visit++;
    this.surface.hidden = !active;
    this.panel.hidden = !active;
    this.toggle?.classList.toggle('active', active);
    this.toggle?.setAttribute('aria-pressed', String(active));
    if (active) {
      const reuse = this.tool === 'highlighter' || (this.tool === 'eraser' && this.bounds);
      this.selectTool(reuse ? this.tool : 'pen');
    } else {
      this.selection.refresh();
    }
    this.onToggle?.(active);
    if (restoreFocus) this.toggle?.focus({ preventScroll: true });
  }

  selectTool(tool) {
    this.text.finish();
    this.cancelGesture();
    this.tool = tool;
    this.surface.classList.toggle('pan-tool', tool === 'pan');
    this.surface.classList.toggle('text-tool', tool === 'text');
    this.surface.classList.toggle('image-tool', tool === 'image');
    this.surface.classList.remove('over-text', 'over-image');
    for (const button of this.toolButtons) {
      const selected = button.dataset.drawingTool === tool;
      button.setAttribute('aria-pressed', String(selected));
      button.classList.toggle('active', selected);
    }
    const brush = this.brushes[tool];
    this.ring.hidden = true;
    this.surface.classList.toggle('erasing', tool === 'eraser');
    this.color.disabled = !brush || tool === 'eraser';
    this.width.disabled = !brush;
    this.width.hidden = tool === 'text' || tool === 'image';
    // Taken out rather than hidden, as Safari still lists hidden options.
    for (const option of this.eraserWidths) {
      if (tool === 'eraser') this.width.append(option);
      else option.remove();
    }
    for (const control of [this.size, this.border, ...this.textSteps]) control.hidden = tool !== 'text';
    this.selection.set([]);
    if (tool === 'image') this.images.controls.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (!brush) return;
    if (tool !== 'eraser') this.color.value = brush.color;
    if (brush.width) this.width.value = brush.width;
    // On a narrow phone the text choices may lie outside the scrolling toolbar.
    if (tool === 'text') this.border.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** Change the size of the selected text boxes, or else of the open or next one. */
  stepTextSize(step) {
    const next = size => clamp(size + step, MIN_TEXT_SIZE, MAX_TEXT_SIZE);
    if (this.selection.texts.length) {
      this.selection.change(item => item.tool === 'text' && { size: next(textSize(item)) });
      return;
    }
    this.brushes.text.size = next(this.brushes.text.size);
    this.showTextSize(this.brushes.text.size);
    this.text.restyle();
  }

  /** Show a text size in the list, or an empty choice for ''. */
  showTextSize(size) {
    this.otherSize.remove();
    const listed = [...this.size.options];
    if (size && !listed.some(option => Number(option.value) === size)) {
      this.otherSize.value = size;
      this.otherSize.text = size + ' px';
      this.size.add(this.otherSize, listed.find(option => Number(option.value) > size) || null);
    }
    this.size.value = size;
  }

  render(strokes) {
    if (strokes === this.strokes) return;
    this.text.finish(false);
    this.cancelGesture();
    this.strokes = strokes;
    this.bounds = renderDrawingLayer(this.layer, strokes);
    this.ink = strokes.filter(s => s.tool !== 'eraser' && s.tool !== 'image').map(stroke => ({ stroke, bounds: getDrawingBounds(stroke) }));
    this.pointCount = strokes.reduce((sum, stroke) => sum + stroke.points.length, 0);
    this.selection.refresh();
  }

  includeInBounds(bounds) {
    const ink = this.bounds;
    if (!ink) return bounds;
    return {
      minX: Math.min(bounds.minX, ink.minX), minY: Math.min(bounds.minY, ink.minY),
      maxX: Math.max(bounds.maxX, ink.maxX), maxY: Math.max(bounds.maxY, ink.maxY)
    };
  }

  hasRoom() {
    if (this.strokes.length < MAX_DRAWING_STROKES && this.pointCount < MAX_DRAWING_POINTS) return true;
    this.onLimit();
    return false;
  }

  /** The place on the map under the pointer. */
  pointAt(event) {
    const matrix = this.layer.getScreenCTM();
    if (!matrix || !Math.hypot(matrix.a, matrix.b)) return null;
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    // Close up, a tenth of a map unit is as wide as a screen pixel.
    return clampPoint(x, y, Math.hypot(matrix.a, matrix.b) > 3 ? 100 : 10);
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
    if (this.tool === 'text' || this.tool === 'image') {
      this.gesture = this.selection.begin(event);
      if (this.gesture === undefined) this.gesture = (this.tool === 'text' ? this.text : this.images).begin(event);
      if (this.gesture) this.surface.setPointerCapture(event.pointerId);
      return;
    }
    const remaining = MAX_DRAWING_POINTS - this.pointCount;
    const erasing = this.tool === 'eraser';
    if (erasing && !this.bounds) return;
    if (!this.hasRoom()) return;
    const transform = erasing && this.layer.getScreenCTM();
    if (erasing && (!transform || !Math.hypot(transform.a, transform.b))) return;
    const stroke = { id: generateId(), tool: this.tool, ...this.brushes[this.tool], points: [] };
    const gesture = { pointerId: event.pointerId, stroke, maxPoints: Math.min(MAX_STROKE_POINTS, remaining) };
    this.surface.setPointerCapture(event.pointerId);
    if (erasing) {
      // Width is chosen in screen pixels. Freeze its map width for this gesture.
      stroke.width = Math.min(MAX_ERASER_WIDTH, stroke.width / Math.hypot(transform.a, transform.b));
      gesture.pointerType = event.pointerType;
      gesture.covered = new Set();
      gesture.mask = createEraseMask('mf-live-' + stroke.id, getFullBounds(this.strokes));
      gesture.ink = this.layer.querySelector(':scope > g[data-drawing-ink]');
      gesture.ink.setAttribute('mask', 'url(#' + gesture.mask.id + ')');
      this.layer.append(gesture.mask);
    }
    gesture.preview = createDrawingPath(stroke);
    gesture.preview.dataset.drawingPreview = '';
    (gesture.mask || this.layer).append(gesture.preview);
    this.gesture = gesture;
    this.updateGesture(event);
  }

  updateGesture(event, final = false) {
    const gesture = this.gesture;
    if (this.active && this.tool === 'eraser' && event.isPrimary && !final) {
      const rect = this.surface.getBoundingClientRect();
      const size = this.brushes.eraser.width;
      this.ring.style.width = this.ring.style.height = size + 'px';
      this.ring.style.transform = 'translate(' + (event.clientX - rect.left - size / 2) + 'px,' +
        (event.clientY - rect.top - size / 2) + 'px)';
      this.ring.hidden = false;
    }
    if (this.active && this.tool === 'text' && !gesture) this.text.hover(event);
    if (this.active && !gesture) this.images.hover(event);
    if (event.pointerId !== gesture?.pointerId) return;
    if (gesture.owner) {
      gesture.owner.update(gesture, event);
      return;
    }
    if (gesture.pan) {
      this.canvas.translateX += event.clientX - gesture.pan.x;
      this.canvas.translateY += event.clientY - gesture.pan.y;
      gesture.pan = { x: event.clientX, y: event.clientY };
      this.canvas.applyTransform();
      return;
    }
    const transform = this.layer.getScreenCTM();
    if (!transform) return;
    const scale = Math.hypot(transform.a, transform.b);
    if (!scale) return;
    const coalesced = event.getCoalescedEvents?.();
    const samples = coalesced?.length ? coalesced : [event];
    for (const sample of samples) {
      const point = this.pointAt(sample);
      const previous = gesture.lastPoint;
      if (previous) {
        const distance = Math.hypot(point[0] - previous[0], point[1] - previous[1]);
        const spacing = gesture.mask ? Math.min(1.4, this.brushes.eraser.width / 4) : 1.4;
        if (distance < (final ? 0.1 : spacing / scale)) continue;
      }
      if (gesture.stroke.points.length === gesture.maxPoints) break;
      if (gesture.mask) this.eraseBetween(gesture, previous || point, point, gesture.stroke.width / 2);
      gesture.stroke.points.push(point);
      gesture.lastPoint = point;
    }
    if (gesture.preview && !gesture.frame) {
      gesture.frame = requestAnimationFrame(() => {
        gesture.frame = 0;
        gesture.preview.setAttribute('d', drawingPath(gesture.stroke.points, gesture.stroke.tool));
      });
    }
  }

  eraseBetween(gesture, from, to, radius) {
    const minX = Math.min(from[0], to[0]) - radius;
    const maxX = Math.max(from[0], to[0]) + radius;
    const minY = Math.min(from[1], to[1]) - radius;
    const maxY = Math.max(from[1], to[1]) + radius;
    for (const { stroke, bounds } of this.ink) {
      if (gesture.covered.has(stroke.id)) continue;
      if (!bounds || bounds.maxX < minX || bounds.minX > maxX || bounds.maxY < minY || bounds.minY > maxY) continue;
      if (stroke.tool === 'text') {
        // A touched text box goes as a whole.
        if (!textIntersects(stroke, from, to, radius)) continue;
        gesture.covered.add(stroke.id);
        this.text.element(stroke).style.visibility = 'hidden';
      } else if (fullyCovered(stroke, from, to, radius)) gesture.covered.add(stroke.id);
      else if (!gesture.hit && drawingIntersects(stroke, from, to, radius)) gesture.hit = true;
    }
  }

  finishGesture(commit) {
    const gesture = this.gesture;
    if (!gesture) return;
    this.gesture = null;
    if (this.surface.hasPointerCapture(gesture.pointerId)) this.surface.releasePointerCapture(gesture.pointerId);
    if (gesture.frame) cancelAnimationFrame(gesture.frame);
    gesture.preview?.remove();
    if (gesture.owner) {
      gesture.owner.end(gesture, commit);
    } else if (gesture.mask) {
      if (!commit || gesture.pointerType !== 'mouse') this.ring.hidden = true;
      gesture.ink.removeAttribute('mask');
      gesture.mask.remove();
      for (const text of this.layer.querySelectorAll('g[data-drawing-id]')) text.style.visibility = '';
      if (!commit || (!gesture.hit && !gesture.covered.size)) return;
      const remaining = this.strokes.filter(s => !gesture.covered.has(s.id));
      if (gesture.hit) remaining.push(gesture.stroke);
      this.onCommit(dropErased(remaining));
    } else if (commit && gesture.stroke?.points.length) {
      this.onCommit([...this.strokes, gesture.stroke]);
    }
  }

  cancelGesture() {
    this.finishGesture(false);
  }
}
