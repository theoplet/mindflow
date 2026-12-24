import { asTableHTML, asTSV, cellText, checkSize, readGrid } from './table_clipboard.js';
import { showToast } from './utils.js';

const get = id => document.getElementById(id);
const cellOf = node => {
  const cell = (node?.nodeType === 1 ? node : node?.parentElement)?.closest('.mf-table :is(th,td)');
  return cell?.closest('[data-cite]') ? null : cell;
};
const widthFor = count => Math.max(96, Math.min(1600, count * 88));
const NEW_TABLE_WIDTH = 1000;
const columns = table => table.rows[0].cells.length;

export function prepareTables(content) {
  for (const table of content.querySelectorAll('table.mf-table')) {
    table.removeAttribute('contenteditable');
    table.style.setProperty('--mf-cols', table.rows[0]?.cells.length || 1);
  }
}

function makeCell(header, value = '') {
  const cell = document.createElement(header ? 'th' : 'td');
  cell.textContent = value;
  return cell;
}

function resizeColumns(table, oldCount) {
  const count = columns(table);
  table.style.setProperty('--mf-cols', count);
  if (!oldCount || count === oldCount) return;
  const width = parseFloat(table.style.width) || widthFor(oldCount);
  table.style.width = Math.min(1600, Math.max(96, Math.round(width * count / oldCount))) + 'px';
}

// Both paste and manual insertion create the same DOM. Host contenteditable
// provides native caret positioning, text selection, input methods and styling.
function newTable(values, header, width) {
  const table = document.createElement('table');
  table.className = 'mf-table';
  table.draggable = false;
  const body = table.createTBody();
  for (const [i, line] of values.entries()) {
    const row = body.insertRow();
    for (const value of line) row.append(makeCell(i === 0 && header, value));
  }
  if (width) table.dataset.fullWidth = ''; // The node grows to fit it.
  table.style.width = (width || widthFor(columns(table))) + 'px';
  resizeColumns(table);
  return table;
}

function writeGrid(table, origin, values) {
  const start = origin.parentElement.rowIndex, left = origin.cellIndex;
  const height = Math.max(table.rows.length, start + values.length);
  const oldCount = columns(table);
  const width = Math.max(oldCount, left + values[0].length);
  checkSize(height, width);
  while (table.rows.length < height) table.insertRow();
  for (const row of table.rows) {
    const header = row.cells[0]?.localName === 'th';
    while (row.cells.length < width) row.append(makeCell(header));
  }
  values.forEach((line,r) => line.forEach((value,c) => {
    table.rows[start + r].cells[left + c].textContent = value;
  }));
  resizeColumns(table, oldCount);
}

function rectangle(table, first, last) {
  const rows = [...table.rows];
  if (!first || !last) return rows.map(row => [...row.cells]);
  const [top, bottom] = [first.parentElement.rowIndex, last.parentElement.rowIndex].sort((a,b) => a-b);
  const [left, right] = [first.cellIndex, last.cellIndex].sort((a,b) => a-b);
  return rows.slice(top, bottom + 1).map(row => [...row.cells].slice(left, right + 1));
}

/** Align the selected cells. Returns whether the selection is all in one table. */
export function alignCells(content, range, alignment) {
  const start = cellOf(range.startContainer);
  const cells = range.collapsed ? [start].filter(Boolean)
    : [...content.querySelectorAll('.mf-table :is(th,td)')].filter(cell => cellOf(cell) && range.intersectsNode(cell));
  if (!cells.length) return false;
  const first = cells[0], last = cells.at(-1), table = first.closest('table');
  const after = document.createRange();
  after.setStartAfter(table);
  after.setEnd(range.endContainer, range.endOffset);
  // As when copying, a selection across cells of a table is a rectangle.
  const inside = first === start && table.contains(last) && !after.toString();
  for (const cell of inside ? rectangle(table, first, last).flat() : cells) cell.style.textAlign = alignment;
  return inside;
}

function clipboardFormats(cells) {
  const values = cells.map(row => row.map(cell => cellText(cell)));
  const alignments = cells.map(row => row.map(cell => cell.style.textAlign));
  return {'text/plain':asTSV(values), 'text/html':asTableHTML(values, cells[0][0].localName === 'th', alignments)};
}

function writeCopy(event, formats) {
  if (!event.clipboardData) return false;
  for (const [type, data] of Object.entries(formats)) event.clipboardData.setData(type, data);
  event.preventDefault();
  event.stopPropagation();
  return true;
}

export function initInlineTables(app, content, {editorSelection, restoreSelection, setEditorSelection}) {
  const t = key => app.i18n.t('table.' + key);
  const activeTable = () => app.activeImage?.matches('table.mf-table') && content.contains(app.activeImage) ? app.activeImage : null;
  const selectedCell = table => table.querySelector('[data-editor-cell]') || table.rows[0]?.cells[0];

  function activate(cell) {
    if (!cell || cell.closest('[data-cite]') || !content.contains(cell)) return;
    const table = cell.closest('table');
    if (activeTable() !== table) app.selectRightEditorImage(table);
    const old = table.querySelector('[data-editor-cell]');
    if (old !== cell) {
      old?.removeAttribute('data-editor-cell');
      cell.setAttribute('data-editor-cell','');
    }
  }
  function place(cell, select = false) {
    if (!cell) return;
    activate(cell);
    content.focus({preventScroll:true});
    const r = document.createRange();
    r.selectNodeContents(cell);
    if (!select) r.collapse(false);
    setEditorSelection(r);
    cell.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function outside(table, before = false) {
    const range = document.createRange();
    if (before) range.setStartBefore(table);
    else range.setStartAfter(table);
    range.collapse(true);
    app.selectRightEditorImage(null);
    content.focus({preventScroll:true});
    setEditorSelection(range);
  }
  function edit(fn) {
    app.saveRightEditorLocalState();
    try {
      fn();
      app.saveRightEditorLocalState();
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      showToast(t('large'), 'error');
    }
  }
  function insert(range, grid, pasted) {
    const r = range?.cloneRange() || document.createRange();
    if (!content.contains(r.commonAncestorContainer)) {
      r.selectNodeContents(content);
      r.collapse(false);
    }
    const cell = cellOf(r.startContainer);
    const link = r.startContainer.parentElement?.closest('a');
    if (cell) r.setStartAfter(cell.closest('table'));
    else if (link && content.contains(link)) r.setStartAfter(link);
    else if (pasted && !r.collapsed) r.deleteContents();
    r.collapse(cell || link ? true : false);
    const table = newTable(grid.values, grid.header, grid.width);
    r.insertNode(table);
    place(table.rows[0].cells[0]);
  }

  get('right-fmt-table').onclick = () => {
    const range = restoreSelection();
    edit(() => insert(range, {values:Array.from({length:3}, () => ['','','']), header:true, width:NEW_TABLE_WIDTH}, false));
  };

  function paste(e) {
    if (!e.clipboardData) return false;
    const range = editorSelection() || app.savedRightRange;
    const cell = cellOf(range?.startContainer);
    let grid;
    try {
      grid = readGrid(e.clipboardData, !!cell);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      e.preventDefault();
      e.stopPropagation();
      showToast(t('large'), 'error');
      return true;
    }
    if (!grid) return false;
    e.preventDefault();
    e.stopPropagation();
    edit(() => {
      if (cell && content.contains(cell)) {
        const table = cell.closest('table');
        writeGrid(table, cell, grid.values);
        get('image-width').value = parseInt(table.style.width,10);
        place(cell);
      } else insert(range, grid, true);
    });
    return true;
  }

  function copySelection(event) {
    if (event.defaultPrevented || !event.clipboardData) return;
    const range = editorSelection();
    if (!range) return;
    const a = cellOf(range.startContainer), b = cellOf(range.endContainer);
    const table = a?.closest('table');
    // A normal selection within a cell is just text. A selection crossing
    // cells is a rectangular range, regardless of drag direction.
    if (!table || !table.contains(b) || a === b && !range.collapsed) return;
    if (range.collapsed && event.type === 'cut') return;
    const cells = range.collapsed ? rectangle(table) : rectangle(table, a, b);
    if (writeCopy(event, clipboardFormats(cells)) && event.type === 'cut') {
      edit(() => { cells.flat().forEach(cell => cell.replaceChildren()); place(a); });
    }
  }
  content.addEventListener('copy', copySelection, true);
  content.addEventListener('cut', copySelection, true);

  get('copy-table').onclick = async () => {
    const table = activeTable();
    if (!table) return;
    const formats = clipboardFormats(rectangle(table));
    const sel = editorSelection()?.cloneRange() || app.savedRightRange;
    content.focus({preventScroll:true});
    const all = document.createRange();
    all.setStart(table.rows[0].cells[0], 0);
    const last = table.rows[table.rows.length-1].lastElementChild;
    all.setEnd(last, last.childNodes.length);
    setEditorSelection(all);
    let copied = false;
    const copy = e => { copied = writeCopy(e, formats); };
    document.addEventListener('copy', copy, true);
    try { document.execCommand('copy'); } catch { /* try Clipboard API below */ }
    finally { document.removeEventListener('copy', copy, true); }
    if (!copied && navigator.clipboard?.write && window.ClipboardItem) {
      try {
        const data = Object.fromEntries(Object.entries(formats).map(([type,text]) => [type, new Blob([text], {type})]));
        await navigator.clipboard.write([new ClipboardItem(data)]);
        copied = true;
      } catch { /* keep selection for the native copy command */ }
    }
    if (copied && sel && content.contains(sel.commonAncestorContainer)) setEditorSelection(sel);
    showToast(t(copied ? 'copied' : 'fallback'), copied ? 'success' : 'info', 2500);
  };

  function update(action) {
    const table = activeTable();
    if (!table || !action) return;
    const cell = selectedCell(table);
    if (!cell) return;
    const row = cell.parentElement;
    const h = table.rows.length, w = columns(table);
    let r = row.rowIndex, c = cell.cellIndex;
    if ((action === 'deleteRow' && h === 1) || (action === 'deleteCol' && w === 1)) {
      showToast(t('last'),'info');
      return;
    }
    edit(() => {
      switch (action) {
        case 'row': {
          checkSize(h+1,w);
          const next = table.insertRow(++r);
          for (let i=0; i<w; i++) next.append(makeCell(false));
          break;
        }
        case 'col':
          checkSize(h,w+1);
          for (const line of table.rows) line.cells[c].after(makeCell(line.cells[0].localName === 'th'));
          c++;
          break;
        case 'deleteRow': table.deleteRow(r); break;
        case 'deleteCol': for (const line of table.rows) line.deleteCell(c); break;
        case 'header': {
          const top = table.rows[0];
          const header = top.cells[0].localName !== 'th';
          for (const source of [...top.cells]) {
            const replacement = makeCell(header);
            replacement.append(...source.childNodes);
            replacement.style.textAlign = source.style.textAlign;
            source.replaceWith(replacement);
          }
          break;
        }
        case 'delete':
          outside(table);
          table.remove();
          return;
        default: return;
      }
      resizeColumns(table, w);
      get('image-width').value = parseInt(table.style.width,10);
      place(table.rows[Math.min(r,table.rows.length-1)].cells[Math.min(c,columns(table)-1)]);
    });
  }
  get('table-tools').addEventListener('mousedown', e => {
    if (e.target.closest('button')) e.preventDefault();
  });
  get('table-add-row').onclick = () => update('row');
  get('table-add-column').onclick = () => update('col');
  get('table-actions').onchange = e => {
    const action = e.target.value;
    e.target.value = '';
    update(action);
  };

  function navigate(cell, key, shift) {
    const row = cell.parentElement;
    const table = row.closest('table');
    const w = columns(table);
    const step = key === 'Tab' ? (shift ? -1 : 1) : w;
    const index = row.rowIndex * w + cell.cellIndex + step;
    if (index < 0) return outside(table, true);
    if (index >= table.rows.length * w) {
      activate(cell);
      update('row');
    }
    place(table.rows[Math.floor(index/w)]?.cells[index%w], true);
  }
  content.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229 || (e.altKey && e.key !== 'Enter')) return;
    const range = editorSelection();
    const cell = cellOf(range?.startContainer);
    if (!cell) return;
    if (e.altKey) {
      // As in Excel. Enter goes to the next row and Shift+Enter saves the node.
      e.preventDefault();
      if (cell.contains(range.endContainer)) document.execCommand('insertLineBreak');
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase() === 'a') {
        e.preventDefault();
        place(cell,true);
      }
      return;
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault();
      navigate(cell,e.key,e.shiftKey);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      outside(cell.closest('table'));
    }
  }, true);

  // Some mobile keyboards only send beforeinput. Do not split a row when
  // they request a paragraph. A deliberate line break stays in the cell.
  content.addEventListener('beforeinput', e => {
    if (e.isComposing || !e.cancelable) return;
    const range = editorSelection();
    const first = cellOf(range?.startContainer), last = cellOf(range?.endContainer);
    if (!first || !last) return;
    if (range.collapsed && /^(deleteContentBackward|deleteContentForward)$/.test(e.inputType)) {
      // Backspace at the first character must not merge with the previous
      // cell or remove text immediately before the table.
      const edge = document.createRange();
      edge.selectNodeContents(first);
      if (e.inputType === 'deleteContentBackward') edge.setEnd(range.startContainer, range.startOffset);
      else edge.setStart(range.endContainer, range.endOffset);
      if (!edge.toString() && !edge.cloneContents().querySelector('img,br')) e.preventDefault();
      return;
    }
    if (e.inputType === 'insertParagraph') {
      e.preventDefault();
      navigate(first,'Enter',false);
    } else if (first !== last && first.closest('table').contains(last) && /^(delete|insertText)/.test(e.inputType)) {
      e.preventDefault();
      edit(() => {
        rectangle(first.closest('table'),first,last).flat().forEach(cell => cell.replaceChildren());
        if (e.inputType === 'insertText') first.textContent = e.data || '';
        place(first);
      });
    }
  });
  return {activate, paste};
}
