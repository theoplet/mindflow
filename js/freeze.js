/**
 * The snowflake button. While the map is frozen it can only be looked at (moved and zoomed)
 * and exported. The state is remembered in this browser, so a reload keeps it.
 *
 * Everything else is made inert, nodes and lines included, so a press on a node reaches the
 * canvas behind it and moves the map. Keys, the clipboard and dropped files are stopped here.
 */
const STILL_USED = ['btn-freeze', 'toolbar-toggle', 'mindmap-canvas', 'zoom-controls', 'toast-container',
  'btn-export', 'export-modal',
  // A map kept in Google Drive may need a sign-in before it can be shown.
  'drive-link-modal', 'drive-link-bar', 'gdrive-modal'];
const KEYS_STILL_USED = ['ctrl+=', 'ctrl+-', 'ctrl+0', 'ctrl+e'];
const PREFERENCE = 'mapFrozen';

/**
 * Call before anything else listens on the window, so that the keys are stopped first.
 * @returns {() => void} to call once the first map is shown
 */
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
    // Do not leave the last edits to the timed save, or a quick reload would lose them.
    if (app.unsavedLocally) await app.saveCurrentMap(false);
  }

  function setFrozen(on) {
    frozen = on;
    if (on) {
      lockAround(document.body);
      lock(nodes);
      document.querySelectorAll('.toast-action').forEach(lock);
    } else {
      for (const element of locked) element.inert = false;
      locked = [];
    }
    document.body.classList.toggle('map-frozen', on);
    button.classList.toggle('active', on);
    button.setAttribute('aria-pressed', String(on));
  }

  const inDialog = event => Boolean(event.target.closest?.('.modal-content'));

  button.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    try {
      if (!frozen) await finishEditing();
      setFrozen(!frozen);
      app.storage.setPreference(PREFERENCE, frozen);
    } finally {
      busy = false;
    }
    showToast(app.i18n.t(frozen ? 'freeze.on' : 'freeze.off'), 'info', frozen ? 3500 : 2000);
  });

  window.addEventListener('keydown', event => {
    if (!frozen) return;
    const combo = app.keyboard.comboOf(event);
    if (KEYS_STILL_USED.includes(combo) || (combo !== 'ctrl+f' && inDialog(event))) return;
    event.stopImmediatePropagation();
    if (combo === 'escape') app.closeAllModals();
    // The buttons still in use keep the browser's own keys. The others cannot have the focus.
    if (combo === 'tab' || combo === 'shift+tab') return;
    if (['enter', 'space'].includes(combo) && event.target.closest?.('button')) return;
    // Such as Ctrl + S, which would otherwise open the browser's own window.
    if (combo === 'ctrl+f' || app.keyboard.shortcuts.has(combo)) event.preventDefault();
  }, true);

  for (const type of ['copy', 'cut', 'paste', 'dragover', 'drop']) {
    window.addEventListener(type, event => {
      if (!frozen || (event instanceof ClipboardEvent && inDialog(event))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (type === 'dragover') event.dataTransfer.dropEffect = 'none';
    }, true);
  }

  if (app.storage.getPreference(PREFERENCE, false) === true) setFrozen(true);
  // Opening a map selects its central topic.
  return () => { if (frozen) app.deselectNodes(); };
}
