import { editLines } from './text_alignment.js';
/**
 * MindFlow Smart Text Editor Engine
 * Handles bullet lists (*, -, •), numbered lists (1., 2.), fast Tab indentation, and markdown triggers.
 */

/**
 * Extract line information relative to the current cursor position in a container.
 * Accurately detects line boundaries in contenteditable whether using <div>, <p>, <br>, or text nodes.
 */
export function getCurrentLineInfo(container) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);

  if (!container.contains(range.commonAncestorContainer)) return null;
  const origin = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  if (origin?.closest('table.mf-table')) return null;

  let lineEl = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
  lineEl = lineEl.closest('div,p,li') || container;
  if (!container.contains(lineEl)) lineEl = container;
  const before = document.createRange();
  before.selectNodeContents(lineEl);
  before.setEnd(range.startContainer, range.startOffset);
  const fragment = before.cloneContents();
  fragment.querySelectorAll('img, table.mf-table, [contenteditable="false"]').forEach(item => item.replaceWith('\uFFFC'));
  fragment.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
  fragment.querySelectorAll('div,p,li').forEach(block => block.after('\n'));
  const lineBeforeCursor = fragment.textContent.split(/\r?\n/).at(-1);

  return {
    range,
    lineEl,
    lineBeforeCursor
  };
}

/**
 * Handle Enter key: continues bullet or numbered list, or exits list if line is empty marker
 */
export function handleSmartEnter(container, e) {
  const info = getCurrentLineInfo(container);
  if (!info) return false;

  const line = info.lineBeforeCursor;
  if (!info.range.collapsed) return false;
  const match = line.match(/^(\s*)([•*-]|(\d+)([.)]))\s+(.*)$/);
  if (!match) return false;
  e?.preventDefault();
  e?.stopPropagation();
  if (!match[5].trim()) {
    // Remove just the empty marker, never the rest of the paragraph.
    formatPrefixes(container, 'clear');
  } else {
    const marker = match[3] ? String(Number(match[3]) + 1) + match[4] : '•';
    document.execCommand('insertText', false, '\n' + match[1] + marker + ' ');
  }
  return true;
}

/**
 * Handle Tab & Shift+Tab for quick spacing and indent / outdent
 */
export function handleSmartTab(container, e) {
  e.preventDefault();
  e.stopPropagation();

  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const isShift = e.shiftKey;

  if (range.collapsed) {
    if (!isShift) {
      // Fast spacing: insert 4 spaces
      document.execCommand('insertText', false, '    ');
    } else {
      formatPrefixes(container, 'outdent');
    }
  } else {
    formatPrefixes(container, isShift ? 'outdent' : 'indent');
  }
}

/**
 * Handle Space key: auto-converts typed "* " or "- " at line start into "• "
 */
export function handleSmartSpace(container, e) {
  const info = getCurrentLineInfo(container);
  if (!info) return false;

  const match = info.lineBeforeCursor.match(/^(\s*)([\*\-])$/);
  if (match && info.range.collapsed) {
    if (e) { e.preventDefault(); e.stopPropagation(); }
    const sel = window.getSelection();
    sel.modify('extend', 'backward', 'character');
    document.execCommand('delete', false, null);
    document.execCommand('insertText', false, '• ');
    return true;
  }
  return false;
}

/**
 * Handle Backspace at the start of a list item
 */
export function handleSmartBackspace(container, e) {
  const info = getCurrentLineInfo(container);
  if (!info) return false;

  const line = info.lineBeforeCursor;
  // If line is exactly a list marker followed by cursor (e.g. "• ", "* ", "1. ")
  const markerOnlyMatch = line.match(/^(\s*)([•\*\-]|\d+[\.\)])\s$/);
  if (markerOnlyMatch && info.range.collapsed) {
    e.preventDefault();
    e.stopPropagation();
    const toDelete = line.length;
    const sel = window.getSelection();
    for (let i = 0; i < toDelete; i++) {
      sel.modify('extend', 'backward', 'character');
    }
    document.execCommand('delete', false, null);
    return true;
  }
  return false;
}

// Only look at text before the first object. In particular, a digit in a
// table cell must not be treated as the paragraph's numbering.
function prefixInfo({ range }) {
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const nodes = [];
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.matches('img, [contenteditable="false"], table, br')) break;
      continue;
    }
    nodes.push(node);
    text += node.data;
    if (/[^\s\d•*.\-)]/.test(text)) break;
  }
  const match = /^([ \t\u00a0]*)(?:([•*-]|\d+[.)])([ \t\u00a0]+))?/.exec(text);
  return { range, nodes, indent: match[1], marker: match[2], length: match[0].length };
}

function formatPrefixes(editor, mode) {
  editor.focus({ preventScroll: true });
  const selection = window.getSelection();
  if (!selection?.rangeCount || !editor.contains(selection.getRangeAt(0).commonAncestorContainer)) return;
  const result = editLines(editor, selection.getRangeAt(0), lines => {
    const items = lines.map(prefixInfo);
    const remove = mode === 'clear' || items.every(({ marker }) =>
      marker && (mode === 'number' ? /^\d/.test(marker) : /^[•*-]/.test(marker)));
    for (let i = items.length - 1; i >= 0; i--) {
      const { range, nodes, indent, length } = items[i];
      const spacing = mode === 'indent' || mode === 'outdent';
      let count = spacing ? indent.length : length;
      let prefix = indent;
      if (mode === 'indent') prefix += '    ';
      else if (mode === 'outdent') prefix = indent.replace(/^([ \u00a0]{1,4}|\t)/, '');
      else if (!remove) prefix += mode === 'number' ? (i + 1) + '. ' : '• ';
      for (const node of nodes) {
        if (!count) break;
        const size = Math.min(count, node.length);
        node.deleteData(0, size);
        count -= size;
      }
      if (prefix) {
        range.collapse(true);
        range.insertNode(document.createTextNode(prefix));
      }
    }
  });
  selection.removeAllRanges();
  selection.addRange(result);
}

export function toggleBulletList(container) { formatPrefixes(container, 'bullet'); }
export function toggleNumberedList(container) { formatPrefixes(container, 'number'); }
export function indentSelection(container) { formatPrefixes(container, 'indent'); }
export function outdentSelection(container) { formatPrefixes(container, 'outdent'); }

/**
 * Attach smart text editing listeners to any contenteditable or textarea element
 */
export function attachSmartEditor(element, options = {}) {
  if (!element) return;

  const isTextarea = element.tagName === 'TEXTAREA' || element.tagName === 'INPUT';

  if (isTextarea) {
    // Textarea handling for Tab and Shift+Tab indentation
    element.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = element.selectionStart;
        const end = element.selectionEnd;
        const val = element.value;

        if (start === end) {
          if (!e.shiftKey) {
            element.value = val.substring(0, start) + '    ' + val.substring(end);
            element.selectionStart = element.selectionEnd = start + 4;
          }
        } else {
          const sel = val.substring(start, end);
          const lines = sel.split('\n');
          let modified;
          if (!e.shiftKey) {
            modified = lines.map(l => '    ' + l).join('\n');
            element.value = val.substring(0, start) + modified + val.substring(end);
            element.selectionStart = start;
            element.selectionEnd = start + modified.length;
          } else {
            modified = lines.map(l => l.replace(/^( {1,4}|\t)/, '')).join('\n');
            element.value = val.substring(0, start) + modified + val.substring(end);
            element.selectionStart = start;
            element.selectionEnd = start + modified.length;
          }
        }
        if (options.onSave) options.onSave();
      }
    });
    return;
  }

  // Contenteditable element handling
  element.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Tab') {
      handleSmartTab(element, e);
      if (options.onSave) options.onSave();
    } else if (e.key === ' ') {
      const handled = handleSmartSpace(element, e);
      if (handled && options.onSave) options.onSave();
    } else if (e.key === 'Enter') {
      if (!options.allowEnter || options.allowEnter(e)) {
        const handled = handleSmartEnter(element, e);
        if (handled && options.onSave) options.onSave();
      }
    } else if (e.key === 'Backspace') {
      const handled = handleSmartBackspace(element, e);
      if (handled && options.onSave) options.onSave();
    }
  });

  // Fallback on input for mobile or virtual keyboards
  element.addEventListener('input', (e) => {
    if (!e.isComposing && (e.data == null || /\s$/.test(e.data))) handleSmartInput(element, options);
  });
}

/**
 * Fallback input handler for virtual/mobile keyboards
 */
export function handleSmartInput(element, options = {}) {
  const info = getCurrentLineInfo(element);
  if (!info) return;
  const match = info.lineBeforeCursor.match(/^(\s*)([\*\-])\s$/);
  if (match) {
    const sel = window.getSelection();
    sel.modify('extend', 'backward', 'character');
    sel.modify('extend', 'backward', 'character');
    document.execCommand('delete', false, null);
    document.execCommand('insertText', false, '• ');
    if (options.onSave) options.onSave();
  }
}

