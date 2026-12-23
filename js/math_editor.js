import { $, showToast } from './utils.js';

const mathDelimiters = [
  ['\\[', /^\\\[([\s\S]*?)\\\]/, true],
  ['$$', /^\$\$((?:\\[\s\S]|\$(?!\$)|[^$\\])*)\$\$/, true],
  ['\\(', /^\\\(([\s\S]*?)\\\)/, false],
  ['$', /^\$((?:\\[\s\S]|[^$\\])*)\$/, false]
];

export class MathEditor {
  constructor(app) {
    this.app = app;
    this.modal = $('#math-modal');
    this.textarea = $('#math-input-latex');
    this.preview = $('#math-live-preview');
    this.insertButton = $('#btn-insert-math');
    this.appendButton = $('#btn-append-math');
    this.activeNodeId = null;
  }

  init() {
    this.setupTabListeners();
    this.setupSymbolListeners();
    this.setupInputListeners();
    this.setupActionListeners();
  }

  open(nodeId = null, callback = null, selectedText = '') {
    if (!this.modal) return;
    const node = this.app.mindmap.findNode(nodeId || this.app.mindmap.selectedNodeId);
    if (!node) {
      showToast(this.app.i18n.t('toast.noSelection'), 'info', 2000);
      return;
    }
    const existing = this.getFormula(callback ? selectedText : node.text);
    const editingFormula = Boolean(existing?.delimited);
    this.activeNodeId = node.id;
    this.onInsertCallback = callback;
    this.appendByDefault = !editingFormula;
    this.textarea.value = editingFormula ? existing.raw : '';
    this.insertButton.textContent = editingFormula ? 'Cập nhật công thức' : 'Chèn công thức';
    this.appendButton.hidden = Boolean(callback) || !editingFormula;
    this.updatePreview();
    this.modal.classList.add('open');
    this.textarea.focus({ preventScroll: true });
  }

  close() {
    if (!this.modal) return;
    this.modal.classList.remove('open');
    this.activeNodeId = null;
    this.onInsertCallback = null;
  }

  setupTabListeners() {
    const tabs = document.querySelectorAll('.math-tab-btn');
    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        tabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');

        const targetTab = tab.dataset.tab;
        const grids = document.querySelectorAll('.math-symbol-grid');
        grids.forEach(grid => {
          grid.style.display = (grid.id === `math-grid-${targetTab}`) ? 'grid' : 'none';
        });
      });
    });
  }

  setupSymbolListeners() {
    document.querySelectorAll('.math-sym-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const latex = btn.dataset.latex;
        if (latex && this.textarea) {
          const field = this.textarea;
          const before = field.value.slice(0, field.selectionStart);
          const prefix = /^[a-z]/i.test(latex) && /\\[a-z]+$/i.test(before) ? ' ' : '';
          const suffix = /\\[a-z]+$/i.test(latex) ? ' ' : '';
          field.setRangeText(prefix + latex + suffix, field.selectionStart, field.selectionEnd, 'end');
          field.focus({ preventScroll: true });
          this.updatePreview();
        }
      });
    });
  }

  setupInputListeners() {
    this.textarea?.addEventListener('input', () => this.updatePreview());
  }

  setupActionListeners() {
    $('#btn-close-math-modal')?.addEventListener('click', () => this.close());
    $('#btn-cancel-math')?.addEventListener('click', () => this.close());
    this.modal?.addEventListener('click', event => {
      if (event.target === this.modal) this.close();
    });
    this.modal?.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      this.close();
    });
    const insert = (append) => {
      const latex = this.getFormula();
      if (!latex || !this.isValid) return;
      const value = latex.delimited ? latex.raw : this.wrapInline(latex.source);
      const callback = this.onInsertCallback;
      const node = this.app.mindmap.findNode(this.activeNodeId);
      this.close();
      if (callback) {
        callback(value);
      } else if (node) {
        this.app.mindmap.updateNode(node.id, {
          text: (append || this.appendByDefault) && node.text ? node.text + '\n' + value : value
        });
      }
    };
    this.insertButton?.addEventListener('click', () => insert(false));
    this.appendButton?.addEventListener('click', () => insert(true));
  }

  wrapInline(source) {
    // $...$ has to stay on one line. A line break is only a space in TeX,
    // except after a % comment.
    const line = source.includes('%') ? source : source.replace(/\s*\n\s*/g, ' ');
    // The map leaves $...$ as text when it could be money or prose, such as
    // $|x|$ or $a<b$. \(...\) is the same inline formula without that doubt.
    const stored = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const plain = !/[$\n]/.test(line) && this.app.renderer.looksLikeInlineMath(stored);
    return plain ? '$' + line + '$' : '\\(' + source + '\\)';
  }

  getFormula(input = this.textarea?.value) {
    const raw = input?.trim();
    if (!raw) return null;
    const delimiter = mathDelimiters.find(([open]) => raw.startsWith(open));
    if (!delimiter) return { raw, source: raw, delimited: false, display: false };
    const [, pattern, display] = delimiter;
    const match = raw.match(pattern);
    const source = match?.[1].trim();
    if (!source || match[0] !== raw) return null;
    return { raw, source, delimited: true, display };
  }

  updatePreview() {
    if (!this.preview || !this.textarea) return;
    const formula = this.getFormula();
    this.isValid = false;
    if (!this.textarea.value.trim()) {
      this.preview.textContent = '(Công thức sẽ hiển thị tại đây)';
    } else if (!formula) {
      this.preview.textContent = 'Nhập một công thức mỗi lần và kiểm tra cặp dấu LaTeX.';
    } else if (window.katex) {
      try {
        window.katex.render(formula.source, this.preview, { displayMode: formula.display, throwOnError: true, maxExpand: 1000 });
        this.isValid = true;
      } catch (error) {
        this.preview.textContent = 'Lỗi cú pháp LaTeX: ' + error.message;
      }
    } else {
      this.preview.textContent = 'Chưa tải được KaTeX. Hãy tải lại trang.';
    }
    this.insertButton.disabled = !this.isValid;
    this.appendButton.disabled = !this.isValid;
  }
}
