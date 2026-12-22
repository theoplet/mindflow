// Only accept explicit web URLs, including when loading a map from another user.
export function webURL(value) {
  const raw = String(value || '').trim();
  if (!/^https?:\/\/[^\s\\]+$/i.test(raw)) return null;
  try { return new URL(raw).href; } catch { return null; }
}

function setLink(link, url) {
  link.href = url;
  link.title = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
}

export function safeRichHTML(html) {
  if (!/<(?:a|table|thead|tbody|tr|th|td)\b/i.test(html)) return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const el of template.content.querySelectorAll('a,table,thead,tbody,tr,th,td')) {
    const href = webURL(el.getAttribute('href'));
    const width = el.style.width;
    for (const attr of [...el.attributes]) el.removeAttribute(attr.name);
    if (el.localName === 'a') {
      if (href) setLink(el, href);
      else el.replaceWith(...el.childNodes);
    } else if (el.localName === 'table') {
      el.className = 'mf-table';
      el.contentEditable = 'false';
      el.draggable = false;
      if (/^\d+px$/.test(width)) el.style.width = width;
    }
  }
  return template.innerHTML;
}

const get = id => document.getElementById(id);
const closest = (node, selector) => (node.nodeType === 1 ? node : node.parentElement)?.closest(selector);

export function initRichContent(app, content, { editorSelection, restoreSelection, setEditorSelection, selectImageAtCaret }) {
  const notes = get('note-dialog'), field = get('note-text');
  const links = get('link-dialog'), url = get('link-url'), label = get('link-label');
  const tables = get('table-dialog'), grid = get('table-cells');
  const rows = get('table-rows'), cols = get('table-cols'), header = get('table-header');
  const apply = dialog => dialog.querySelector('[data-apply]');
  for (const dialog of [notes, links, tables]) {
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.addEventListener('keydown', e => {
      e.stopPropagation();
      if (!e.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey || dialog === links && e.target.matches('input'))) {
        e.preventDefault();
        apply(dialog).click();
      }
    });
  }

  app.editNote = (id, anchor) => {
    const node = app.mindmap.findNode(id);
    if (!node || notes.open) return;
    field.value = node.notes || '';
    apply(notes).onclick = () => {
      notes.close();
      if (node.notes !== field.value) app.mindmap.updateNode(id, { notes: field.value });
    };
    notes.removeAttribute('style');
    notes.showModal();
    if (anchor && innerWidth >= 650) {
      const rect = anchor.getBoundingClientRect();
      notes.style.margin = '0';
      notes.style.left = Math.max(10, Math.min(rect.left, innerWidth - notes.offsetWidth - 10)) + 'px';
      notes.style.top = Math.max(10, Math.min(rect.top, innerHeight - notes.offsetHeight - 10)) + 'px';
    }
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  };
  app.renderer.onNoteEdit = app.editNote;
  const note = () => {
    restoreSelection();
    app.editNote(app.editingRightNodeId);
  };
  get('right-fmt-note').onclick = note;

  function selectionOrEnd() {
    const range = restoreSelection()?.cloneRange() || document.createRange();
    if (!content.contains(range.commonAncestorContainer)) {
      range.selectNodeContents(content);
      range.collapse(false);
    }
    const cell = closest(range.startContainer, 'table.mf-table');
    if (cell) { range.setStartAfter(cell); range.collapse(true); }
    return range;
  }
  function change(range, edit) {
    if (!content.contains(range.commonAncestorContainer)) return;
    app.saveRightEditorLocalState();
    content.focus({preventScroll:true});
    setEditorSelection(range);
    edit();
    app.saveRightEditorLocalState();
  }

  // Work on the selected text runs only. Retain marks, images, drawings and tables.
  function linkText(range, href, display) {
    change(range, () => {
      let last;
      if (range.collapsed) {
        last = document.createElement('a');
        setLink(last, href);
        last.textContent = display || href;
        range.insertNode(last);
      } else {
        const walk = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
        const parts = [];
        for (let text; (text = walk.nextNode());) {
          if (!range.intersectsNode(text) || closest(text, '[contenteditable="false"]')) continue;
          const start = text === range.startContainer ? range.startOffset : 0;
          const end = text === range.endContainer ? range.endOffset : text.length;
          if (end > start) parts.push({text, start, end});
        }
        for (const {text,start,end} of parts) {
          let link = closest(text, 'a');
          if (!link) {
            if (end < text.length) text.splitText(end);
            const run = start ? text.splitText(start) : text;
            link = document.createElement('a');
            run.before(link);
            link.append(run);
          }
          setLink(link, href);
          last = link;
        }
      }
      if (last) {
        range.setStartAfter(last);
        range.collapse(true);
        setEditorSelection(range);
      }
    });
  }
  function paste(e) {
    const selection = editorSelection();
    if (!selection || !e.clipboardData) return false;
    const text = (e.clipboardData.getData('text/plain') || e.clipboardData.getData('text/uri-list')).trim();
    const markdown = text.match(/^\[([^\]\n]+)\]\((https?:\/\/\S+)\)$/i);
    const href = webURL(markdown ? markdown[2] : text);
    if (!href || (!markdown && !selection.toString().trim())) return false;
    e.preventDefault();
    e.stopPropagation();
    linkText(selection.cloneRange(), href, markdown?.[1]);
    return true;
  }
  const openLink = () => {
    const range = selectionOrEnd();
    const existing = closest(range.commonAncestorContainer, 'a');
    const selected = range.toString();
    label.value = existing?.textContent || selected;
    label.readOnly = !!selected && !existing;
    url.setCustomValidity('');
    url.value = existing?.href || webURL(selected) || '';
    get('unlink').hidden = !existing;
    get('unlink').onclick = () => {
      links.close();
      change(range, () => existing.replaceWith(...existing.childNodes));
    };
    apply(links).onclick = () => {
      const href = webURL(url.value);
      url.setCustomValidity(href ? '' : app.i18n.t('rich.url'));
      if (!url.reportValidity()) return;
      links.close();
      if (existing) {
        change(range, () => {
          setLink(existing, href);
          if (label.value && existing.textContent !== label.value && !existing.querySelector('img,table')) existing.textContent = label.value;
        });
      } else linkText(range, href, label.value);
    };
    links.showModal();
    (label.value ? url : label).focus();
  };
  get('right-fmt-link').onclick = openLink;
  content.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !e.isComposing) {
      e.preventDefault();
      openLink();
    }
  });

  function openTable(table) {
    const range = selectionOrEnd();
    range.collapse(false);
    if (table) { range.setStartAfter(table); range.collapse(true); }
    const saved = [...(table?.rows || [])].map(row => [...row.cells].map(cell => cell.textContent));
    rows.value = saved.length || 3;
    cols.value = saved[0]?.length || 3;
    header.checked = !table || !!table.querySelector('th');
    function draw() {
      if (!rows.validity.valid || !cols.validity.valid) return;
      grid.style.gridTemplateColumns = 'repeat(' + cols.valueAsNumber + ',minmax(86px,1fr))';
      grid.replaceChildren();
      for (let r = 0; r < rows.valueAsNumber; r++) {
        saved[r] ||= [];
        for (let c = 0; c < cols.valueAsNumber; c++) {
          const cell = document.createElement('textarea');
          cell.rows = 1;
          cell.setAttribute('aria-label', app.i18n.t('rich.rows') + ' ' + (r+1) + ', ' + app.i18n.t('rich.cols') + ' ' + (c+1));
          if (header.checked && !r) cell.className = 'heading';
          cell.value = saved[r][c] || '';
          cell.oninput = () => { saved[r][c] = cell.value; };
          grid.append(cell);
        }
      }
    }
    rows.oninput = cols.oninput = header.onchange = draw;
    draw();
    get('table-remove').hidden = !table;
    get('table-remove').onclick = () => {
      tables.close();
      change(range, () => {
        app.selectRightEditorImage(null);
        table.remove();
        setEditorSelection(range);
      });
    };
    apply(tables).onclick = () => {
      if (!rows.reportValidity() || !cols.reportValidity()) return;
      const result = document.createElement('table');
      result.className = 'mf-table';
      result.contentEditable = 'false';
      result.draggable = false;
      result.style.width = table?.style.width || Math.min(1000, cols.valueAsNumber * 88) + 'px';
      const body = result.createTBody();
      for (let r = 0; r < rows.valueAsNumber; r++) {
        const row = body.insertRow();
        for (let c = 0; c < cols.valueAsNumber; c++) {
          const cell = document.createElement(header.checked && !r ? 'th' : 'td');
          cell.textContent = saved[r][c] || '';
          row.append(cell);
        }
      }
      tables.close();
      change(range, () => {
        if (table) table.replaceWith(result);
        else range.insertNode(result);
        selectImageAtCaret(result);
      });
    };
    tables.showModal();
    grid.firstElementChild?.focus();
  }
  get('right-fmt-table').onclick = () => openTable(null);
  get('edit-inline-table').onclick = () => {
    if (app.activeImage?.matches('table.mf-table')) openTable(app.activeImage);
  };
  content.addEventListener('dblclick', e => {
    const table = e.target.closest('table.mf-table');
    if (table) { e.preventDefault(); openTable(table); }
  });
  return { paste, openLink, note };
}
// Editable browsers disagree about dragging a non-editable table. Use pointer
// capture for mouse, pen and touch, and show a caret at the actual drop site.
export function bindTableDrag(content, caretAtPoint, moveTo) {
  let drag, marker, suppressClick = false;
  content.addEventListener('pointerdown', e => {
    suppressClick = false;
    const table = e.target.closest('table.mf-table');
    if (!table || !e.isPrimary || e.button !== 0 || drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, table };
    table.setPointerCapture(e.pointerId);
  });
  function target(e) {
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    if (!content.contains(hit) || drag.table.contains(hit)) return null;
    const range = caretAtPoint(content, e.clientX, e.clientY);
    if (!range || drag.table.contains(range.startContainer)) return null;
    const block = closest(range.startContainer, 'table, a');
    if (block) {
      const rect = block.getBoundingClientRect();
      if (e.clientX < rect.left + rect.width / 2) range.setStartBefore(block);
      else range.setStartAfter(block);
    }
    range.collapse(true);
    return range;
  }
  content.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    if (!marker && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    e.preventDefault();
    if (!marker) {
      marker = document.createElement('div');
      marker.className = 'table-drop-caret';
      document.body.append(marker);
      drag.table.classList.add('moving-table');
    }
    const bounds = content.getBoundingClientRect();
    if (e.clientY < bounds.top + 20) content.scrollTop -= 12;
    if (e.clientY > bounds.bottom - 20) content.scrollTop += 12;
    const range = target(e);
    marker.hidden = !range;
    if (!range) return;
    const rect = range.getBoundingClientRect();
    marker.style.left = (rect.height ? rect.left : e.clientX) + 'px';
    marker.style.top = (rect.height ? rect.top : e.clientY - 10) + 'px';
  });
  function finish(e) {
    if (drag?.id !== e.pointerId) return;
    const {table} = drag;
    const range = marker && e.type === 'pointerup' ? target(e) : null;
    suppressClick = !!marker;
    marker?.remove();
    marker = drag = null;
    table.classList.remove('moving-table');
    if (range) moveTo(table, range);
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) content.addEventListener(type, finish);
  content.addEventListener('click', e => {
    if (suppressClick) {
      e.preventDefault();
      e.stopImmediatePropagation();
      suppressClick = false;
    }
  }, true);
}
