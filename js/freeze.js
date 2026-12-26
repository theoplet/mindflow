/**
 * The snowflake button. While the map is frozen it can only be looked at (moved and zoomed)
 * and exported, or another map opened. This browser remembers which maps are frozen.
 * A map that Google Drive only lets this person view is always frozen.
 *
 * Everything else is made inert, nodes and lines included, so a press on a node reaches the
 * canvas behind it and moves the map. Keys, the clipboard and dropped files are stopped here.
 */
const STILL_USED = ['btn-freeze', 'toolbar-toggle', 'mindmap-canvas', 'zoom-controls', 'toast-container',
  'btn-export', 'export-modal',
  // Going to another map leaves this one frozen. One in Google Drive may need a sign-in first.
  'btn-open-map', 'open-modal', 'btn-gdrive', 'gdrive-modal', 'drive-link-modal', 'drive-link-bar'];
const KEYS_STILL_USED = ['ctrl+=', 'ctrl+-', 'ctrl+0', 'ctrl+e', 'ctrl+o'];
const PREFERENCE = 'frozenMaps';

/**
 * Call before anything else listens on the window, so that the keys are stopped first.
 * @returns {() => void} to call when another map is being opened, or its rights in Drive are known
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

  function closeEditing() {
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

  /** Keep what is being typed, then close all that is open for editing. */
  async function finishEditing() {
    document.activeElement?.blur();
    if (app.hasUnsavedText()) await app.applyRightEditorToNode();
    closeEditing();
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

  const frozenMaps = () => app.storage.getPreference(PREFERENCE, []);
  const inDialog = event => Boolean(event.target.closest?.('.modal-content'));

  button.addEventListener('click', async () => {
    if (busy) return;
    if (app.isViewOnly()) {
      app.dismissedDriveBar = null;
      app.updateDriveBar();
      showToast(app.i18n.t('freeze.viewOnly'), 'info', 5000);
      return;
    }
    busy = true;
    try {
      if (!frozen) await finishEditing();
      setFrozen(!frozen);
      const others = frozenMaps().filter(id => id !== app.currentMapId);
      app.storage.setPreference(PREFERENCE, frozen ? [...others, app.currentMapId] : others);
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

  return () => {
    setFrozen(app.isViewOnly() || frozenMaps().includes(app.currentMapId));
    // Opening a map goes on to select its central topic.
    if (frozen) queueMicrotask(() => { if (frozen) closeEditing(); });
  };
}
