/**
 * The small button in the bottom right corner, and the bar it opens: save state,
 * where the map's file is in Google Drive, number of nodes, and zoom.
 * @returns {() => void} refresh, to call when the map, its save state or the Google session changes
 */
export function initStatusBar(app) {
  const bar = document.getElementById('status-bar');
  const toggle = document.getElementById('btn-status-bar');
  const details = document.getElementById('status-details');
  const place = document.getElementById('status-drive-path');
  const t = key => app.i18n.t(key);
  let lookedUp = null; // The file, name and session of the last lookup, so typing does not repeat it.
  let failed = false;

  function showPlace(fileId, location, connected) {
    place.removeAttribute('href');
    if (location) {
      place.textContent = [app.driveFolderPath(location), location.name].filter(Boolean).join(' / ');
      place.href = location.folderId
        ? `https://drive.google.com/drive/folders/${encodeURIComponent(location.folderId)}`
        : `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
      place.title = t('status.openFolder');
      return;
    }
    place.title = '';
    place.textContent = t(!fileId ? 'status.noDriveFile'
      : !connected ? 'status.driveSignIn'
      : failed ? 'status.drivePathFailed' : 'status.drivePathLoading');
  }

  async function lookUp(fileId, resourceKey, key) {
    lookedUp = key;
    failed = false;
    try {
      const location = await app.gdrive.fileLocation(fileId, resourceKey);
      // Kept so the address still shows after the Google session ends.
      app.storage.setPreference(`driveLocation_${fileId}`, location);
    } catch (error) {
      console.warn('Could not read where the Drive file is:', error);
      if (lookedUp === key) failed = true;
    }
    refresh();
  }

  function refresh() {
    const { fileId, resourceKey, name, edited } = app.gdrive.getMapLink(app.currentMapId);
    const state = app.unsavedLocally ? 'status.unsaved' : fileId && edited ? 'status.driveBehind' : 'status.autoSaved';
    document.getElementById('save-indicator').classList.toggle('unsaved', state !== 'status.autoSaved');
    document.getElementById('save-status').textContent = t(state);
    const open = !details.hidden;
    const label = `${t(open ? 'status.hide' : 'status.show')} (${t(state)})`;
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-expanded', String(open));
    if (!open) return;

    const connected = app.gdrive.isConnected();
    const key = [fileId, name, app.gdrive.authVersion].join('|');
    if (fileId && connected && lookedUp !== key) lookUp(fileId, resourceKey, key);
    showPlace(fileId, fileId && app.storage.getPreference(`driveLocation_${fileId}`, null), connected);
  }

  toggle.addEventListener('click', () => {
    details.hidden = !details.hidden;
    bar.classList.toggle('open', !details.hidden);
    // The file may have been moved in Drive since the bar was last open.
    lookedUp = null;
    refresh();
  });
  app.i18n.onChange(refresh);
  // Messages and drawing tools sit above the bar, however many lines it takes.
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--status-bar-size', `${bar.offsetHeight}px`);
  }).observe(bar);
  refresh();
  return refresh;
}
