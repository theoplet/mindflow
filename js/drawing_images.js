import { IMAGE_LEVEL, MAX_IMAGE_SIZE, clampPoint, getDrawingBounds, imagesByLevel, isStoredPicture } from './drawing_geometry.js';
import { readSystem } from './clipboard_actions.js';
import { readEditorClipboardImage } from './editor_image_clipboard.js';
import { encodePicture } from './image_invert.js';
import { clamp, compressImageFile, generateId } from './utils.js';

const MIN_IMAGE_SIZE = 8;
// What one press of the + and - buttons adds to the width or takes from it.
const SIZE_STEP = 10;
// Screen pixels a press may wander and still count as a tap.
const TAP_REACH = 6;
// The least width and height, in screen pixels, at which a picture is easy to press.
const PRESS_SIZE = 24;
// A new picture takes at most this part of the visible drawing area.
const NEW_SHARE = 0.5;
/** The scale nearest to the wanted one that keeps both sides within the limits. */
const limitScale = ({ width, height }, scale) => clamp(scale,
  Math.min(1, MIN_IMAGE_SIZE / Math.min(width, height)), MAX_IMAGE_SIZE / Math.max(width, height));
const CORNERS = [[0, 0], [1, 0], [1, 1], [0, 1]];
const TEXT_FIELD = 'textarea, [contenteditable="true"], input:not([type="color"], [type="range"], [type="checkbox"], [type="button"])';

async function loadPicture(src) {
  const picture = new Image();
  picture.src = src;
  await picture.decode();
  return picture;
}

/** The image tool: paste a picture, press it to select, drag to move, drag a corner to resize. */
export class DrawingImages {
  constructor(drawing) {
    this.drawing = drawing;
    const { panel, surface } = drawing;
    this.controls = panel.querySelector('.drawing-image-controls');
    this.level = panel.querySelector('[id$="drawing-image-level"]');
    this.size = panel.querySelector('.drawing-image-size');
    this.resizers = ['shrink-image', 'enlarge-image'].map((action, index) => {
      const button = panel.querySelector(`[data-drawing-action="${action}"]`);
      drawing.bindToolButton(button, () => this.resize(index ? SIZE_STEP : -SIZE_STEP));
      return button;
    });
    this.live = null;
    this.pointer = null;

    this.frame = document.createElement('span');
    this.frame.className = 'drawing-image-frame';
    this.frame.hidden = true;
    CORNERS.forEach(([right, bottom], index) => {
      const handle = document.createElement('span');
      handle.dataset.corner = index;
      handle.style.left = right * 100 + '%';
      handle.style.top = bottom * 100 + '%';
      handle.style.cursor = right === bottom ? 'nwse-resize' : 'nesw-resize';
      this.frame.append(handle);
    });
    surface.append(this.frame);

    this.level.addEventListener('change', () => {
      const level = Number(this.level.value);
      drawing.selection.change(item => item.tool === 'image' && { level });
    });
    drawing.bindToolButton(panel.querySelector('[data-drawing-action="paste-image"]'), () => this.pasteFromSystem());
    surface.addEventListener('pointerleave', () => { this.pointer = null; });
    // These come before the map's own handlers, which would act on the selected node.
    document.addEventListener('paste', event => this.paste(event), true);
    document.addEventListener('keydown', event => this.keydown(event), true);
  }

  /** The selected picture, if nothing else is selected with it. */
  get selected() {
    const { tool, selection } = this.drawing;
    return tool === 'image' && selection.ids.size === 1 && selection.pictures[0];
  }

  /** Whether this drawing is what the person is working on, with no dialog over it. */
  inUse(target) {
    if (!this.drawing.active || target.closest?.('dialog')) return false;
    const dialogs = [...document.querySelectorAll('.modal-overlay.open')];
    return dialogs.every(dialog => dialog.contains(this.drawing.surface));
  }

  keydown(event) {
    const { target } = event;
    const { tool, selection } = this.drawing;
    if ((tool !== 'image' && !selection.ids.size) || event.isComposing || !this.inUse(target) || target.closest?.(TEXT_FIELD)) return;
    const key = event.key.toLowerCase();
    if (key === 'delete' || key === 'backspace') {
      if (!event.repeat) selection.remove();
    } else if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
      // Also right after a level was picked, while the list still has the focus.
      if (key === 'y' || event.shiftKey) this.drawing.onRedo();
      else this.drawing.onUndo();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  paste(event) {
    const { target, clipboardData } = event;
    if (!clipboardData || !this.inUse(target)) return;
    const field = target.closest?.(TEXT_FIELD);
    if (field && (!field.matches('.drawing-text-field') || clipboardData.getData('text/plain'))) return;
    if (this.receive(clipboardData)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  /** Takes the pictures out of a clipboard. Returns false if it has none. */
  receive(clipboardData) {
    const copied = readEditorClipboardImage(clipboardData);
    const files = [...clipboardData.items || []].filter(item => item.type.startsWith('image/'))
      .map(item => item.getAsFile()).filter(Boolean);
    if (!copied && !files.length) return false;
    this.add(copied ? [this.copiedSource(copied)] : files.map(file => compressImageFile(file, 1200)));
    return true;
  }

  /** A picture copied inside MindFlow. A copied node drawing or one with inverted colors becomes plain pixels. */
  async copiedSource({ src, inverted }) {
    if (isStoredPicture(src) && !inverted) return src;
    return encodePicture(await loadPicture(src), isStoredPicture(src) ? 1 : 4, inverted);
  }

  async pasteFromSystem() {
    const { notify } = this.drawing;
    const { visit } = this.drawing;
    let data;
    try {
      data = await readSystem();
    } catch {
      return notify('clipboard.blocked');
    }
    if (visit !== this.drawing.visit) return;
    const clipboardData = new DataTransfer();
    if (data.html) clipboardData.setData('text/html', data.html);
    for (const file of data.files) clipboardData.items.add(file);
    if (!this.receive(clipboardData)) notify('drawing.noImage');
  }

  async add(sources) {
    const { visit, surface } = this.drawing;
    const pointer = this.pointer;
    const loaded = await Promise.all(sources.map(async source => {
      try {
        const src = await source;
        if (!isStoredPicture(src)) return null;
        const { naturalWidth, naturalHeight } = await loadPicture(src);
        return naturalWidth && naturalHeight ? { src, width: naturalWidth, height: naturalHeight } : null;
      } catch {
        return null;
      }
    }));
    // The person may have left the drawing or opened another map meanwhile.
    if (visit !== this.drawing.visit) return;
    const pictures = loaded.filter(Boolean);
    if (pictures.length < loaded.length) this.drawing.notify('drawing.imageError');
    if (!pictures.length || !this.drawing.hasRoom()) return;
    const matrix = this.drawing.layer.getScreenCTM();
    if (!matrix?.a) return;
    this.drawing.selectTool('image');

    const area = surface.getBoundingClientRect();
    const place = pointer || { clientX: area.left + area.width / 2, clientY: area.top + area.height / 2 };
    const [x, y] = this.drawing.pointAt(place);
    const added = pictures.map(({ src, width, height }, index) => {
      const fit = Math.min(1, area.width * NEW_SHARE / matrix.a / width, area.height * NEW_SHARE / matrix.a / height);
      const shift = index * 24 / matrix.a;
      const size = { width: width * fit, height: height * fit };
      return { id: generateId(), tool: 'image', color: '#000000', ...size, src, level: IMAGE_LEVEL,
        points: [clampPoint(x - size.width / 2 + shift, y - size.height / 2 + shift)] };
    });
    this.drawing.onCommit([...this.drawing.strokes, ...added]);
    this.select(added.at(-1));
  }

  /** Make each selected picture wider or narrower around its middle, in its own shape. */
  resize(step) {
    this.drawing.selection.change(item => {
      if (item.tool !== 'image') return null;
      const { width, height, points: [[x, y]] } = item;
      const scale = limitScale(item, (Math.round(width) + step) / width);
      if (Math.abs(scale - 1) < 1e-9) return null;
      return { width: width * scale, height: height * scale,
        // Finer than usual, so that many presses do not add up to a shift.
        points: [clampPoint(x + width * (1 - scale) / 2, y + height * (1 - scale) / 2, 100)] };
    });
  }

  select(stroke) {
    this.drawing.selection.set(stroke ? [stroke.id] : []);
  }

  /** Bring the frame and the choices in line with the selected picture. */
  refresh() {
    const shown = this.drawing.active && this.drawing.tool === 'image';
    const selected = shown && this.selected;
    this.controls.hidden = !shown;
    const { pictures } = this.drawing.selection;
    const widths = new Set(pictures.map(picture => Math.round(picture.width)));
    this.size.textContent = widths.size === 1 ? [...widths][0] + ' px' : '';
    for (const button of this.resizers) button.disabled = !pictures.length;
    const levels = new Set(pictures.map(picture => picture.level));
    this.level.disabled = !levels.size;
    // An empty choice stands for pictures on different levels.
    this.level.value = levels.size > 1 ? '' : [...levels][0] ?? IMAGE_LEVEL;
    this.frame.hidden = !selected;
    cancelAnimationFrame(this.request);
    if (selected) this.follow();
  }

  /** Keep the frame around the picture while the map moves or zooms. */
  follow() {
    const { selected, live } = this;
    const matrix = this.drawing.layer.getScreenCTM();
    if (selected && matrix) {
      const [left, top] = live ? [live.x, live.y] : selected.points[0];
      const { width, height } = live || selected;
      const area = this.drawing.surface.getBoundingClientRect();
      const { x, y } = new DOMPoint(left, top).matrixTransform(matrix);
      Object.assign(this.frame.style, { transform: `translate(${x - area.left}px, ${y - area.top}px)`,
        width: width * matrix.a + 'px', height: height * matrix.a + 'px' });
    }
    this.request = requestAnimationFrame(() => this.follow());
  }

  /** The pictures at a place, the uppermost first. */
  at([x, y]) {
    const { a } = this.drawing.layer.getScreenCTM();
    return imagesByLevel(this.drawing.strokes).reverse().filter(stroke => {
      const box = getDrawingBounds(stroke);
      const spareX = Math.max(0, PRESS_SIZE / a - stroke.width) / 2;
      const spareY = Math.max(0, PRESS_SIZE / a - stroke.height) / 2;
      return x >= box.minX - spareX && x <= box.maxX + spareX && y >= box.minY - spareY && y <= box.maxY + spareY;
    });
  }

  element(stroke) {
    return [...this.drawing.layer.querySelectorAll('image[data-drawing-id]')].find(image => image.dataset.drawingId === stroke.id);
  }

  hover(event) {
    this.pointer = event.pointerType === 'mouse' ? { clientX: event.clientX, clientY: event.clientY } : null;
    if (this.drawing.tool !== 'image') return;
    const point = this.drawing.pointAt(event);
    this.drawing.surface.classList.toggle('over-image', Boolean(point && this.at(point).length));
  }

  begin(event) {
    const point = this.drawing.pointAt(event);
    if (!point) return null;
    const gesture = { pointerId: event.pointerId, owner: this, start: point, press: [event.clientX, event.clientY] };
    const { corner } = event.target.dataset;
    if (corner && this.selected) return { ...gesture, image: this.selected, corner: CORNERS[corner] };
    const under = this.at(point);
    const held = under.indexOf(this.selected);
    // Pressing the same place again reaches the pictures below.
    if (held >= 0) gesture.next = under[(held + 1) % under.length];
    gesture.image = under[Math.max(0, held)];
    this.select(gesture.image);
    return gesture.image ? gesture : null;
  }

  update(gesture, event) {
    const { press, start, image, corner } = gesture;
    gesture.dragged ||= Boolean(corner) || Math.hypot(event.clientX - press[0], event.clientY - press[1]) > TAP_REACH;
    const point = gesture.dragged && this.drawing.pointAt(event);
    if (!point) return;
    const dx = point[0] - start[0], dy = point[1] - start[1];
    const { width, height } = image;
    let [x, y] = image.points[0];
    let scale = 1;
    if (corner) {
      // The opposite corner stays where it is, and the shape is kept.
      const across = corner[0] ? width : -width, down = corner[1] ? height : -height;
      scale = limitScale(image, 1 + (dx * across + dy * down) / (across ** 2 + down ** 2));
      if (!corner[0]) x += width * (1 - scale);
      if (!corner[1]) y += height * (1 - scale);
    } else {
      x += dx;
      y += dy;
    }
    this.live = { x, y, width: width * scale, height: height * scale };
    const [left, top] = image.points[0];
    this.element(image)?.setAttribute('transform', `translate(${x - left * scale} ${y - top * scale}) scale(${scale})`);
  }

  end({ image, next }, commit) {
    const { live } = this;
    this.live = null;
    this.element(image)?.removeAttribute('transform');
    if (!commit) return;
    if (live) this.drawing.selection.change(() => ({ points: [clampPoint(live.x, live.y)], width: live.width, height: live.height }));
    else if (next) this.select(next);
  }
}
