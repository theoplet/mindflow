import { showToast } from './utils.js';

const elementOf = node => node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
const inline = 'span, b, strong, i, em, u, s, strike, mark, font, a, sub, sup';
const holdMs = 260;
const slop = 6;

function citationOf(node) {
  let cite = elementOf(node)?.closest('[data-cite]');
  while (cite?.parentElement?.closest('[data-cite]')) cite = cite.parentElement.closest('[data-cite]');
  return cite;
}

// Copy can use a partial selection. A move must keep the live reference intact.
function movableRange(field, selection) {
  if (!selection || selection.collapsed || !field.contains(selection.commonAncestorContainer)) return null;
  const range = selection.cloneRange();
  const start = citationOf(range.startContainer);
  const end = citationOf(range.endContainer);
  if (start) range.setStartBefore(start);
  if (end) range.setEndAfter(end);
  // Moving part of two table cells could remove the intervening cells.
  const cell = node => elementOf(node)?.closest('td, th');
  if (cell(range.startContainer) !== cell(range.endContainer)) return null;
  return range;
}

function validDrop(field, source, target) {
  if (!source || source.collapsed || !target || !target.collapsed ||
      !field.contains(source.commonAncestorContainer) || !field.contains(target.startContainer) ||
      citationOf(target.startContainer)) return false;
  if (source.comparePoint(target.startContainer, target.startOffset) === 0) return false;
  const cell = elementOf(target.startContainer)?.closest('td,th');
  // Never nest one table in another. Do not clone large inline images on every move.
  return !cell || ![...field.querySelectorAll('table')].some(table =>
    !table.contains(source.commonAncestorContainer) && source.intersectsNode(table));
}

// Both ranges are live. Extracting the original shifts a later destination
// automatically, including when both positions are in the same text node.
function moveRange(field, source, target) {
  if (!validDrop(field, source, target)) return null;
  const wrappers = [];
  for (let el = elementOf(source.commonAncestorContainer);
       el && el !== field && el.matches(inline) && !el.contains(target.startContainer);
       el = el.parentElement) {
    const wrap = el.cloneNode(false);
    wrap.removeAttribute('id');
    wrappers.push(wrap);
  }
  const fragment = source.extractContents();
  if (!fragment.firstChild) return null;
  for (const wrapper of wrappers) {
    wrapper.append(...fragment.childNodes);
    fragment.append(wrapper);
  }
  const last = fragment.lastChild;
  target.insertNode(fragment);
  target.setStartAfter(last);
  target.collapse(true);
  return target;
}

function rangeUnderPointer(field, x, y, touch) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!field.contains(range.commonAncestorContainer)) return null;
  const pad = touch ? 4 : 0;
  const hit = [...range.getClientRects()].some(r => r.width && r.height &&
    x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad);
  if (!hit) return null;
  // Leave native mouse drags of ordinary text (including to other apps) alone.
  if (!touch && ![...field.querySelectorAll('[data-cite]')].some(el => range.intersectsNode(el))) return null;
  return movableRange(field, range);
}

export function bindEditorMoves(app, field, caretAtPoint, setSelection) {
  let drag, pending, suppressClick = false;
  const caret = document.createElement('div');
  caret.className = 'table-drop-caret editor-drop-caret';
  caret.setAttribute('aria-hidden','true');
  const preview = document.createElement('div');
  preview.className = 'editor-move-preview';
  preview.setAttribute('aria-hidden','true');

  function destination(x, y) {
    const hit = document.elementFromPoint(x,y);
    if (!field.contains(hit)) return null;
    const range = caretAtPoint(field,x,y);
    const atomic = citationOf(hit) || citationOf(range?.startContainer) || hit.closest('img');
    if (!atomic) return range;
    const bounds = atomic.getBoundingClientRect();
    const edge = document.createRange();
    if (x < bounds.left + bounds.width / 2) edge.setStartBefore(atomic);
    else edge.setStartAfter(atomic);
    edge.collapse(true);
    return edge;
  }

  function place(source, target) {
    if (!target) return;
    app.saveRightEditorLocalState();
    const after = moveRange(field, source, target);
    if (!after) return;
    field.focus({preventScroll:true});
    setSelection(after);
    app.saveRightEditorLocalState();
  }

  function reset() {
    if (drag) {
      clearTimeout(drag.timer);
      cancelAnimationFrame(drag.scrollFrame);
    }
    suppressClick = false;
    drag = pending = null;
    caret.remove();
    preview.remove();
    field.classList.remove('moving-selection','placing-citation');
  }

  function update() {
    const {x,y,source} = drag;
    const area = field.getBoundingClientRect();
    const target = destination(x,y);
    const valid = validDrop(field,source,target);
    caret.hidden = !valid;
    if (valid) {
      const rect = target.getBoundingClientRect();
      caret.style.left = (rect.height ? rect.left : x) + 'px';
      caret.style.top = (rect.height ? rect.top : y-10) + 'px';
      caret.style.height = (rect.height || 20) + 'px';
    }
    preview.style.left = Math.max(8,Math.min(innerWidth-preview.offsetWidth-8,x-preview.offsetWidth/2))+'px';
    preview.style.top = (y-64 < area.top ? y+28 : y-64)+'px';
    if (drag.scrollFrame || !target) return;
    const step = y < area.top+20 ? -6 : y > area.bottom-20 ? 6 : 0;
    if (!step) return;
    drag.scrollFrame = requestAnimationFrame(()=>{
      drag.scrollFrame = null;
      const before = field.scrollTop;
      field.scrollTop += step;
      if (before !== field.scrollTop) update();
    });
  }

  function activate() {
    drag.active = true;
    field.classList.add('moving-selection');
    // A mobile browser may have reset the native selection during the hold.
    setSelection(drag.source.cloneRange());
    preview.textContent = drag.source.toString().trim().slice(0,64) || app.i18n.t('insert.cite');
    document.body.append(caret,preview);
    update();
  }

  function begin(point, touch, hit) {
    const x = point.clientX, y = point.clientY;
    let source = rangeUnderPointer(field,x,y,touch);
    let direct;
    if (!source) {
      // A one-character reference has no smaller text selection. Allow a
      // drag directly on it, even if the browser selected a bracket instead.
      const cite = citationOf(hit);
      if (!cite || cite.textContent.length !== 1 || cite.querySelector('img, table, .katex')) return false;
      direct = cite;
      source = document.createRange();
      source.selectNode(cite);
    }
    drag = {source, direct, x, y, startX:x, startY:y, touch, start:performance.now(), id:point.pointerId};
    if (touch) drag.timer = setTimeout(activate,holdMs);
    return true;
  }

  function move(point) {
    const x = point.clientX, y = point.clientY;
    const distance = Math.hypot(x-drag.startX,y-drag.startY);
    if (!drag.active && distance >= (drag.touch ? 10 : slop)) {
      clearTimeout(drag.timer);
      if (drag.touch && performance.now()-drag.start < holdMs) drag.scrolling = true;
      else if (!drag.scrolling) activate();
    }
    if (drag.scrolling) field.scrollBy(drag.x-x,drag.y-y);
    drag.x = x;
    drag.y = y;
    if (drag.active) update();
  }

  function finish(point, cancelled = false) {
    const {active, source, startX, startY, direct, scrolling, finger} = drag;
    const moved = active && Math.hypot(point.clientX-startX,point.clientY-startY) >= slop;
    const target = !cancelled && moved ? destination(point.clientX,point.clientY) : null;
    reset();
    suppressClick = active;
    if (target) place(source,target);
    // Cancelling touchstart also suppresses the usual synthesized click.
    if (!cancelled && !active && !scrolling && finger != null && direct) direct.click();
  }

  // Snapshot before WebKit can collapse the selection. Only claim a touch
  // on selected text or a single glyph citation. Leave other long presses native.
  window.addEventListener('pointerdown', event => {
    suppressClick = false;
    if (pending) {
      if (!field.contains(event.target)) reset();
      return;
    }
    if (drag) {
      if (drag.finger != null && event.pointerType === 'touch' && event.isPrimary) return;
      reset();
      return;
    }
    if (!field.contains(event.target) || event.button !== 0 || event.shiftKey ||
        event.ctrlKey || event.metaKey || event.altKey || !app.editingRightNodeId) return;
    const touch = event.pointerType === 'touch';
    if (begin(event,touch,event.target) && !touch) event.preventDefault();
  },true);

  // On touch devices use non-passive touch events to prevent native callouts
  // and panning only during the selected-content gesture.
  const capture = {capture:true,passive:false};
  field.addEventListener('touchstart', event=>{
    if (event.touches.length !== 1) { if (drag) reset(); return; }
    if (pending || !field.contains(event.target) || !app.editingRightNodeId) return;
    const point = event.touches[0];
    if (!drag && !begin(point,true,event.target)) return;
    drag.finger = point.identifier;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  },capture);

  function touchEvent(event) {
    if (drag?.finger == null) return;
    const point = Array.from(event.changedTouches).find(p=>p.identifier === drag.finger);
    if (!point) return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
    if (event.type==='touchmove') move(point);
    else finish(point,event.type==='touchcancel');
  }
  for (const type of ['touchmove','touchend','touchcancel']) field.addEventListener(type,touchEvent,capture);
  for (const type of ['pointermove','pointerup','pointercancel']) {
    window.addEventListener(type,event=>{
      if (!drag || drag.finger != null || event.pointerId !== drag.id) return;
      if (event.cancelable) event.preventDefault();
      if (event.type==='pointermove') move(event);
      else finish(event,event.type==='pointercancel');
    },true);
  }
  for (const type of ['dragstart','contextmenu','selectstart']) {
    field.addEventListener(type,event=>{
      if (!drag) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },true);
  }

  window.addEventListener('click',event=>{
    if (!field.contains(event.target) || (!suppressClick && !pending)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    suppressClick = false;
    if (!pending) return;
    const source = pending;
    reset();
    place(source,destination(event.clientX,event.clientY));
  },true);
  window.addEventListener('keydown',event=>{
    if (!drag && !pending) return;
    reset();
    if (event.key==='Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },true);
  window.addEventListener('blur',reset);
  return {
    reset,
    pickCitation(el) {
      reset();
      pending = document.createRange();
      pending.selectNode(el);
      field.classList.add('placing-citation');
      showToast(app.i18n.t('editor.moveHint'),'info',2400);
    }
  };
}
