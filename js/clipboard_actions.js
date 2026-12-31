// The copy, cut and paste buttons do what Ctrl+C, Ctrl+X and Ctrl+V do at the
// place where the person is working: a text field first, else the selected node.
import { showToast } from './utils.js';
import { selectionHTML } from './editor_image_clipboard.js';

const normalize = text => text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trimEnd();
const notText = 'button,checkbox,color,file,hidden,image,password,radio,range,reset,submit'.split(',');

function isTextField(el) {
  if (el?.localName === 'input') return !notText.includes(el.type);
  return el?.localName === 'textarea' || !!el?.isContentEditable;
}

/** Everything the browser lets a button read. A paste event can hold more. */
export async function readSystem() {
  const data = { html: '', plain: '', files: [] };
  if (!navigator.clipboard?.read) {
    data.plain = await navigator.clipboard.readText();
    return data;
  }
  for (const item of await navigator.clipboard.read()) {
    for (const type of item.types) {
      if (type === 'text/html') data.html ||= await (await item.getType(type)).text();
      else if (type === 'text/plain') data.plain ||= await (await item.getType(type)).text();
      else if (type.startsWith('image/')) {
        data.files.push(new File([await item.getType(type)], 'image.' + type.slice(6), { type }));
      }
    }
  }
  return data;
}

export function initClipboardActions(app) {
  const byId = id => document.getElementById(id);
  const t = key => app.i18n.t(key);
  const bubble = byId('action-bubble');
  const drawer = byId('right-editor-panel');
  const editor = byId('right-editor-content');
  let field = null;
  let range = null;
  // The last thing copied in this page. It is still what the system clipboard
  // holds while the person has not been to another window.
  let own = null;
  let ownIsCurrent = false;
  let reading = false;

  function setField(next) {
    if (next === field) return;
    field = next;
    range = null;
    app.updateCanvasClipboard();
    app.updateUndoButtons();
  }

  function activeField() {
    if (field && (!field.isConnected || !isTextField(field) || !field.getClientRects().length)) field = null;
    if (field && drawer.contains(field) && !app.editingRightNodeId) field = null;
    return field;
  }

  document.addEventListener('focusin', ({ target }) => {
    if (bubble.contains(target)) return;
    if (isTextField(target)) setField(target.closest('[contenteditable="true"]') || target);
    else if (!drawer.contains(target)) setField(null);
  });
  // A press on the map leaves the text, even where the browser keeps the focus.
  document.addEventListener('pointerdown', ({ target }) => {
    if (!bubble.contains(target) && !drawer.contains(target) && !field?.contains(target)) setField(null);
  }, true);
  document.addEventListener('selectionchange', () => {
    const selection = getSelection();
    if (!field?.isContentEditable || !selection.rangeCount) return;
    const current = selection.getRangeAt(0);
    if (field.contains(current.commonAncestorContainer)) range = current.cloneRange();
  });
  // A mouse press on a button would otherwise take the focus and selection.
  bubble.addEventListener('mousedown', event => {
    if (activeField()) event.preventDefault();
  });

  function remember(data) {
    own = data;
    ownIsCurrent = !!data;
  }
  // Written without a copy event.
  window.addEventListener('mindflow-clipboard-write', () => remember(null));
  window.addEventListener('blur', () => { ownIsCurrent = false; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) ownIsCurrent = false; });
  for (const type of ['copy', 'cut']) {
    window.addEventListener(type, ({ target }) => {
      const plain = selectedText();
      if (plain) {
        const selection = getSelection();
        const inInput = target.matches?.('input,textarea');
        remember({ plain, html: inInput || !selection.rangeCount ? '' : selectionHTML(selection.getRangeAt(0)) });
      } else if (target.closest?.('#right-editor-panel')) remember(null);
    }, true);
  }

  function selectedText() {
    const el = document.activeElement;
    if (el?.matches('input,textarea') && isTextField(el)) {
      // Number inputs do not tell which part is selected.
      return el.selectionStart == null ? getSelection().toString() : el.value.slice(el.selectionStart, el.selectionEnd);
    }
    return getSelection().toString();
  }

  function restoreField() {
    const target = activeField();
    if (!target) return null;
    const saved = range;
    if (document.activeElement !== target) target.focus({ preventScroll: true });
    if (!target.isContentEditable) return target;
    const selection = getSelection();
    const inside = selection.rangeCount && target.contains(selection.getRangeAt(0).commonAncestorContainer);
    let next = saved && target.contains(saved.commonAncestorContainer) ? saved : null;
    if (!next && !inside) {
      next = document.createRange();
      next.selectNodeContents(target);
      next.collapse(false);
    }
    if (next) {
      selection.removeAllRanges();
      selection.addRange(next);
    }
    return target;
  }

  function transfer(type) {
    const text = selectedText();
    const pictures = !getSelection().isCollapsed && getSelection().getRangeAt(0).cloneContents().querySelector('img');
    if (!text && !pictures) {
      // Ctrl+C copies the picture or table which is selected in the editor.
      const media = field === editor && type === 'copy' && app.activeImage;
      if (media) byId(media.matches('table') ? 'copy-table' : 'copy-editor-image').click();
      else showToast(t('clipboard.select'), 'info', 2500);
      return;
    }
    let done = false;
    try { done = document.execCommand(type); } catch { /* reported below */ }
    showToast(t(done ? type === 'cut' ? 'clipboard.cutDone' : 'clipboard.copied' : 'clipboard.useKeys'), done ? 'success' : 'info', 2000);
  }

  function copy() {
    if (restoreField()) return transfer('copy');
    if (selectedText()) return transfer('copy');
    app.copySelectedBranch();
  }

  function cut() {
    if (restoreField()) return transfer('cut');
    app.cutSelectedBranch();
  }

  // Send the content through the same handlers as Ctrl+V. A page may not start
  // the browser's own paste, so its default action is done here.
  async function deliver({ html, plain, files = [] }) {
    const target = restoreField();
    const active = document.activeElement;
    if (!target && isTextField(active)) active.blur();
    const clipboardData = new DataTransfer();
    if (html) clipboardData.setData('text/html', html);
    if (plain) clipboardData.setData('text/plain', plain);
    for (const file of files) clipboardData.items.add(file);
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: clipboardData });
    (target || document.body).dispatchEvent(event);
    if (event.defaultPrevented) return;
    if (target === editor && html) {
      await app.insertEditorDocument(clipboardData, html, getSelection().getRangeAt(0));
    } else if (target && plain) document.execCommand('insertText', false, plain);
    else showToast(t('clipboard.empty'), 'info', 2500);
  }

  async function paste() {
    if (reading) return;
    if (!activeField() && app.pendingBranchCut) return app.pasteBranch();
    if (own && ownIsCurrent) return deliver(own);
    const destination = [activeField(), app.editingRightNodeId, app.mindmap, app.mindmap.selectedNodeId];
    reading = true;
    let data;
    try {
      data = await readSystem();
    } catch {
      // Dismissing the browser's question is a no. Without any way to ask,
      // the last thing copied in MindFlow is the best that is left.
      const state = !navigator.clipboard?.readText ? 'denied'
        : await navigator.permissions?.query({ name: 'clipboard-read' }).then(result => result.state, () => '');
      if (state !== 'denied' || !own) return showToast(t('clipboard.blocked'), 'info', 6000);
      data = own;
    } finally {
      reading = false;
    }
    // The person may have moved on while the browser asked for permission.
    const now = [activeField(), app.editingRightNodeId, app.mindmap, app.mindmap.selectedNodeId];
    if (destination.some((value, i) => value !== now[i])) return;
    if (own && data.plain && normalize(data.plain) === normalize(own.plain)) data = own;
    return deliver(data);
  }

  return { copy, cut, paste, remember, activeField, inEditor: () => activeField() === editor, editorOpened: () => setField(editor), editorClosed: () => { if (drawer.contains(field)) setField(null); } };
}
