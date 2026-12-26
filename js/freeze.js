/**
 * The snowflake button. While the map is frozen it can only be looked at: moved and zoomed.
 *
 * Everything else is made inert, nodes and lines included, so a press on a node reaches the
 * canvas behind it and moves the map. Keys, the clipboard and dropped files are stopped here.
 */
const STILL_USED = ['btn-freeze', 'toolbar-toggle', 'mindmap-canvas', 'zoom-controls', 'toast-container'];
const ZOOM_KEYS = ['ctrl+=', 'ctrl+-', 'ctrl+0'];

/** Call before anything else listens on the window, so that the keys are stopped first. */
export function initFreeze(app, showToast) {
  const button = document.getElementById('btn-freeze');
  const nodes = document.getElementById('canvas-transform');
  const used = STILL_USED.map(id => document.getElementById(id));
  let locked = [];
  let frozen = false;
  let busy = false;

  function lock(element) {
    if (element.inert) return; // Closed already. Whoever closed it opens it again.
    element.inert = true;
    locked.push(element);
  }

  function lockAround(parent) {
    for (const child of parent.children) {
      if (used.includes(child)) continue;
      if (used.some(element => child.contains(element))) lockAround(child);
      else lock(child);
    }
  }

  /** Keep what is being typed, then close all that is open for editing. */
  async function finishEditing() {
    document.activeElement?.blur();
    if (app.hasUnsavedText()) await app.applyRightEditorToNode();
    if (app.editingRightNodeId) app.closeRightEditorPanel();
    app.drawing.setActive(false);
    app.cancelConnecting();
    app.find.close();
    app.citedBy.close();
    app.deselectNodes();
    app.hideAllContextBoxes();
    app.hidePropertiesPanel();
    app.closeAllModals();
  }

  function setFrozen(on) {
    frozen = on;
    if (on) {
      lockAround(document.body);
      lock(nodes);
    } else {
      for (const element of locked) element.inert = false;
      locked = [];
    }
    document.body.classList.toggle('map-frozen', on);
    button.classList.toggle('active', on);
    button.setAttribute('aria-pressed', String(on));
  }

  button.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    try {
      if (!frozen) await finishEditing();
      setFrozen(!frozen);
    } finally {
      busy = false;
    }
    showToast(app.i18n.t(frozen ? 'freeze.on' : 'freeze.off'), 'info', frozen ? 3500 : 2000);
  });

  window.addEventListener('keydown', event => {
    if (!frozen) return;
    const combo = app.keyboard.comboOf(event);
    if (ZOOM_KEYS.includes(combo)) return;
    event.stopImmediatePropagation();
    // The buttons still in use keep the browser's own keys. Elsewhere Enter and Space do nothing.
    if (combo === 'tab' || combo === 'shift+tab') return;
    if (['enter', 'space'].includes(combo) && event.target.closest?.('button')?.matches('#btn-freeze, #toolbar-toggle, #zoom-controls button')) return;
    // Such as Ctrl + S, which would otherwise open the browser's own window.
    if (combo === 'ctrl+f' || app.keyboard.shortcuts.has(combo)) event.preventDefault();
  }, true);

  for (const type of ['copy', 'cut', 'paste', 'dragover', 'drop']) {
    window.addEventListener(type, event => {
      if (!frozen) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (type === 'dragover') event.dataTransfer.dropEffect = 'none';
    }, true);
  }
}
