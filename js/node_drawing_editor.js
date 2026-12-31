import { $, showToast } from './utils.js';
import { Drawing } from './drawing.js';
import { History } from './history.js';
import { Canvas } from './canvas.js';

export class NodeDrawingEditor {
  constructor(i18n) {
    this.modal = $('#node-drawing-modal');
    this.dialog = this.modal.querySelector('[role="dialog"]');
    const panel = $('#node-drawing-tools');
    const brushes = $('#drawing-tools .drawing-brush-controls').cloneNode(true);
    for (const element of brushes.querySelectorAll('[id]')) element.id = `node-${element.id}`;
    panel.prepend(brushes);

    const undo = panel.querySelector('[data-drawing-action="undo"]');
    const redo = panel.querySelector('[data-drawing-action="redo"]');
    this.history = new History(50);
    this.history.on('change', ({ canUndo, canRedo }) => {
      undo.disabled = !canUndo;
      redo.disabled = !canRedo;
    });
    const undoStroke = () => this.restore(this.history.undo());
    const redoStroke = () => this.restore(this.history.redo());
    const board = this.modal.querySelector('.node-drawing-board');
    this.canvas = new Canvas(board, $('#svg-node-drawing'));
    this.canvas.init();
    this.canvas.onPinchStart = () => this.drawing.cancelGesture();
    this.drawing = new Drawing({
      canvas: this.canvas,
      layer: $('#svg-node-drawing'),
      surface: $('#node-drawing-surface'),
      panel, undo, redo,
      onCommit: strokes => {
        this.history.push(strokes);
        this.drawing.render(strokes);
      },
      onLimit: () => showToast(i18n.t('drawing.limit'), 'info', 3000),
      notify: key => showToast(i18n.t(key), 'info', 5000),
      onUndo: undoStroke,
      onRedo: redoStroke,
      textLabel: () => i18n.t('drawing.text')
    });
    undo.addEventListener('click', undoStroke);
    redo.addEventListener('click', redoStroke);
    for (const [action, handler] of [
      ['zoom-out', () => this.canvas.zoomOut(0.25)],
      ['zoom-in', () => this.canvas.zoomIn(0.25)],
      ['fit', () => this.fitDrawing()]
    ]) {
      this.drawing.bindToolButton(panel.querySelector(`[data-drawing-action="${action}"]`), handler);
    }
    for (const selector of ['#btn-close-node-drawing', '#btn-cancel-node-drawing']) {
      this.drawing.bindToolButton($(selector), () => this.close());
    }
    this.drawing.bindToolButton($('#btn-apply-node-drawing'), () => {
      const apply = this.onApply;
      const strokes = this.drawing.strokes;
      this.close();
      apply?.(strokes);
    });
    this.modal.addEventListener('click', event => {
      if (event.target === this.modal) this.close();
    });
    this.modal.addEventListener('keydown', event => {
      const key = event.key.toLowerCase();
      if (key === 'tab') {
        const focusable = this.dialog.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled)');
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const current = document.activeElement;
        if (event.shiftKey ? current === first || current === this.dialog : current === last) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
        return;
      }
      if (key === 'escape') {
        this.close();
      } else if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
        if (key === 'y' || event.shiftKey) redoStroke();
        else undoStroke();
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    });
  }

  open(strokes, opener, onApply) {
    this.onApply = onApply;
    this.opener = opener;
    this.history.init(strokes);
    this.drawing.render(strokes);
    this.modal.classList.add('open');
    this.drawing.setActive(true);
    this.fitDrawing();
    this.dialog.focus({ preventScroll: true });
  }

  fitDrawing() {
    if (this.drawing.bounds) {
      this.canvas.fitToView(this.drawing.bounds, 32, false);
    } else {
      this.canvas.scale = 1;
      this.canvas.centerOnPoint(0, 0);
    }
  }

  close(restoreFocus = true) {
    if (!this.drawing.active) return;
    this.drawing.setActive(false);
    this.modal.classList.remove('open');
    this.onApply = null;
    this.history.clear();
    this.drawing.render([]);
    if (restoreFocus) this.opener?.focus({ preventScroll: true });
    this.opener = null;
  }

  restore(strokes) {
    this.drawing.cancelGesture();
    if (strokes) this.drawing.render(strokes);
  }
}
