import { initOutline } from './outline.js?v=197.0';
import { initFind } from './map_find.js';
import { initCitedBy } from './cited_by.js?v=182.0';
import { bindEditorMoves } from './editor_move.js';
import { initCitations, stripCitations } from './citations.js';
import { alignCells, initInlineTables, prepareTables } from './inline_table.js';
import { clipboardKind, hasDocumentMedia, loadDocumentImages, readDocument } from './document_paste.js';
import { clipboardHTML } from './google_docs_clipboard.js';
import { bindTableDrag, initRichContent, safeRichHTML } from './rich_content.js';
/**
 * MindFlow — Main Application Controller
 * Wires together all modules: MindMap, Layout, Renderer, Canvas, Keyboard,
 * History, Storage, Exporter, Importer, Theme, I18n, AI
 */

import { $, showToast, generateId, debounce, deepClone, compressImageFile, escapeNodeText } from './utils.js';
import { ARROW_DIMENSIONS, MindMap, resolveArrowSize } from './mindmap.js';
import { Layout } from './layout.js';
import { Renderer, addsToSelection } from './renderer.js';
import { safeHTML } from './safe_html.js';
import { Canvas } from './canvas.js';
import { initActionBubble } from './action_bubble.js?v=100.0';
import { initFreeze } from './freeze.js';
import { initStatusBar } from './status_bar.js';
import { initClipboardActions } from './clipboard_actions.js';
import { Drawing } from './drawing.js';
import { makeDrawingImage, imageDrawing, keepInkSize } from './drawing_svg.js';
import { NodeDrawingEditor } from './node_drawing_editor.js';
import { Keyboard } from './keyboard.js?v=179.0';
import { History } from './history.js';
import { Storage } from './storage.js';
import { Exporter } from './export.js';
import { Importer } from './import.js';
import { Theme } from './theme.js';
import { buildColorPickers, markNodeColor } from './node_colors.js';
import { showNodeIcon } from './node_icons.js';
import { markNodeBorder } from './node_borders.js';
import { I18n } from './i18n.js?v=202.0';
import { AI } from './ai.js';
import { GDrive, findAccessToken, mapTitle } from './gdrive.js?v=186.0';
import { DRIVE_CLIENT_ID } from './drive_config.js?v=144.0';
import { parseDriveState, clearDriveState, parseDriveLink, driveLinkURL, showDriveLink } from './drive_state.js?v=144.0';
import { generateMapThumbnail, blobToBase64Url, buildIndexableText } from './thumbnail.js';
import { MathEditor } from './math_editor.js';
import { BACKGROUND_DEFAULTS, BACKGROUND_MAX_BLUR, normalizeBackground, updateBackgroundImage } from './background.js';
import { MAX_MAP_MB, addVideos, dropUnusedVideos, hasVideo, initVideos, takeVideos, videoFile, videoIds } from './map_videos.js';
import { portableFormulas } from './formula_clipboard.js';
import { resizeInlineImage } from './image_resize.js';
import { isInverted, setInverted } from './image_invert.js';
import { getFontSizeAt, highlightTextSelection, isBoldText, resizeTextSelection, setFontSizeOption, styleTextSelection, toggleBoldSelection } from './text_format.js';
import { alignEditorParagraphs } from './text_alignment.js';
import { caretRange, readCaret, revealCaret } from './editor_caret.js';
import { editorImageClipboardHTML, editorImageWidth, readEditorClipboardImage, selectionClipboardHTML, writeEditorClipboardImage } from './editor_image_clipboard.js';
import {
  attachSmartEditor,
  toggleBulletList,
  toggleNumberedList,
  indentSelection,
  outdentSelection
} from './smart_editor.js';

function editorCaretAtPoint(editor, x, y) {
  const range = document.caretRangeFromPoint?.(x, y);
  if (range && editor.contains(range.startContainer)) return range;
  const caret = document.caretPositionFromPoint?.(x, y);
  if (!caret || !editor.contains(caret.offsetNode)) return null;
  const result = document.createRange();
  result.setStart(caret.offsetNode, caret.offset);
  return result;
}

// With a touchscreen alone, a caret brings up the keyboard over a note that is only being read.
// A laptop with a touchscreen may report nothing but the touchscreen, so a mouse in use counts too.
let lastPointerType = '';
document.addEventListener('pointerdown', event => { lastPointerType = event.pointerType; }, true);
const usesTouchOnly = () => lastPointerType !== 'mouse' &&
  window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches;

export class App {
  constructor() {
    window.app = this;
    window.mindflowApp = this;

    // Core modules
    this.mindmap = new MindMap();
    this.layout = new Layout();
    this.history = new History(50);
    this.storage = new Storage();
    window.storage = this.storage;
    window.mindmap = this.mindmap;
    this.exporter = new Exporter();
    this.importer = new Importer();
    this.theme = new Theme();
    this.i18n = new I18n();
    this.ai = new AI();
    this.gdrive = new GDrive(DRIVE_CLIENT_ID);
    this.keyboard = new Keyboard();
    this.mathEditor = new MathEditor(this);

    // State
    this.currentMapId = null;
    this.thumbnailDirty = true;
    this.currentMapName = '____untitled';
    this.clipboard = null;
    this.pendingBranchCut = null;
    this.isEditing = false;
    this.lastLayoutData = null;
    this.lastBounds = null;
    this.allLinesSelected = false;
    this.isUndoRedoing = false;
    this.isLoadingMap = false;
    this.editingRightNodeId = null;
    this.rightEditorImages = [];
    this.rightEditorHistory = null;
    this.nodeEditorHistories = new Map();
    this.selectedConnectionId = null;
    this.connectMode = null;

    // DOM references (set in init)
    this.canvas = null;
    this.renderer = null;
  }

  get currentMapId() { return this.openMapId; }

  // Every way of switching maps passes here, so the address bar always holds the open map's link.
  set currentMapId(id) {
    const another = id !== this.openMapId;
    if (another) this.unsavedLocally = false;
    this.openMapId = id;
    if (another) this.restoreFreeze?.();
    if (id && this.gdrive) this.updateDriveLink();
  }

  /**
   * Initialize the application
   */
  async init() {
    // Initialize theme & i18n & gdrive
    this.theme.init();
    buildColorPickers();
    this.i18n.init();
    this.restoreFreeze = initFreeze(this, showToast);
    this.clipboardActions = initClipboardActions(this);
    this.refreshBubble = initActionBubble($('#action-bubble'), this);
    this.refreshStatus = initStatusBar(this);
    this.ai.init();
    this.gdrive.onChange(() => {
      this.updateGDriveUI();
      if (this.gdrive.needsReconnect && $('#drive-link-bar').hidden) {
        showToast(this.i18n.t(this.gdrive.hasClientId() ? 'gdrive.expired' : 'gdrive.manualExpired'), 'info', 5500);
      }
    });
    this.gdrive.shareSession();
    this.gdrive.init();
    this.gdrive.setAutoSaveMinutes(this.storage.getPreference('driveAutoSaveMinutes', 5 / 60));
    this.gdrive.onAutoSaved = (mapId, savedName, fileName) => {
      this.adoptDriveName(mapId, savedName, fileName);
      this.updateDriveLink();
    };
    this.gdrive.onAutoSaveError = error => showToast(this.i18n.t(
      error.code === 'DRIVE_CONFLICT' ? 'gdrive.conflictKept' : 'gdrive.autoSaveFailed'), 'error', 6000);
    $('#btn-drive-signin').addEventListener('click', () => this.signInForDriveLink());
    $('#btn-drive-bar-signin').addEventListener('click', () => {
      if ($('#drive-link-bar-text').dataset.i18n === 'gdrive.viewOnly') this.copyViewOnlyMap();
      else this.signInForDriveLink();
    });
    $('#btn-drive-bar-close').addEventListener('click', () => {
      this.dismissedDriveBar = this.driveBarShown;
      this.updateDriveBar();
    });
    // Closing the page now would leave Drive behind this tab's edits.
    window.addEventListener('beforeunload', event => {
      const { fileId, edited } = this.gdrive.getMapLink(this.currentMapId);
      if (this.gdrive.edits && ((fileId && edited) || this.gdrive.autoSaveJobs.size)) event.preventDefault();
    });
    $('#btn-gdrive-copy-link').addEventListener('click', () => this.copyDriveLink());

    // Initialize canvas & renderer
    const canvasContainer = $('#mindmap-canvas');
    const canvasTransform = $('#canvas-transform');
    const svgConnectors = $('#svg-connectors');
    this.canvasBackgroundImage = $('#canvas-background-image');
    this.canvasBackgroundImage.addEventListener('error', () => { this.canvasBackgroundImage.hidden = true; });

    this.canvas = new Canvas(canvasContainer, canvasTransform);
    this.canvas.init();

    this.renderer = new Renderer(canvasTransform, svgConnectors, this.i18n);
    this.drawing = new Drawing({
      canvas: this.canvas,
      layer: $('#svg-drawings'),
      surface: $('#drawing-surface'),
      panel: $('#drawing-tools'),
      toggle: $('#btn-drawing'),
      close: $('#btn-close-drawing'),
      undo: $('#btn-undo'),
      redo: $('#btn-redo'),
      onToggle: active => {
        if (!active) return;
        this.drawingMapId = this.currentMapId;
        this.cancelConnecting();
        this.stopEditing();
        this.hideAllContextBoxes();
        this.hidePropertiesPanel();
      },
      onCommit: strokes => {
        this.mindmap.setDrawings(strokes);
        this.drawing.render(this.mindmap.drawings);
        if (this.lastNodeBounds) this.lastBounds = this.drawing.includeInBounds(this.lastNodeBounds);
      },
      onLimit: () => showToast(this.i18n.t('drawing.limit'), 'info', 3000),
      notify: key => showToast(this.i18n.t(key), 'info', 5000),
      onUndo: () => this.undo(),
      onRedo: () => this.redo(),
      textLabel: () => this.i18n.t('drawing.text')
    });
    this.nodeDrawingEditor = new NodeDrawingEditor(this.i18n);
    this.canvas.onPinchStart = () => {
      this.drawing.cancelGesture();
      const wasDragging = this.renderer.dragState.isDragging;
      this.renderer.cancelDragState();
      if (wasDragging) this.renderMap();
    };
    document.fonts?.addEventListener('loadingdone', () => this.renderMap());

    // Set up renderer callbacks
    this.renderer.onNodeClick = (nodeId, add) => this.handleNodeClick(nodeId, add);
    this.renderer.onNodeDoubleClick = (nodeId) => this.handleNodeDoubleClick(nodeId);
    this.renderer.onNodeContextMenu = (nodeId, e) => this.handleContextMenu(nodeId, e);
    this.renderer.onNodeTextChange = (nodeId, text) => this.handleTextChange(nodeId, text);
    this.renderer.onCollapseToggle = (nodeId) => this.handleCollapseToggle(nodeId);
    this.renderer.onNodeVisibilityToggle = (nodeId) => this.mindmap.toggleNodeVisibility(nodeId);
    this.renderer.getDraggedNodes = (nodeId) => this.draggedNodes(nodeId).map(node => node.id);
    this.renderer.onNodeDragEnd = (dragId, targetId, dropPos) => this.handleDragDrop(dragId, targetId, dropPos);
    this.renderer.getCanvasScale = () => (this.canvas ? this.canvas.scale : 1.0);
    this.renderer.onNodeResize = (nodeId, width, height) => {
      this.mindmap.updateNode(nodeId, { customWidth: width, customHeight: height });
    };
    this.renderer.onNodeImagesUpdate = (nodeId, imagesArray) => {
      this.mindmap.updateNode(nodeId, { images: imagesArray, customHeight: undefined, customWidth: undefined });
    };
    this.renderer.onImageLoad = () => this.renderMap();
    this.videos = initVideos(this);
    Object.assign(this.gdrive, { addVideos, videoIds });
    this.renderer.onInlineImageResize = (nodeId, source, occurrence, width) => {
      const node = this.mindmap.findNode(nodeId);
      if (typeof node?.text !== 'string') return;
      const text = resizeInlineImage(node.text, source, occurrence, width);
      if (node.text !== text) this.mindmap.updateNode(nodeId, { text });
    };
    this.renderer.onImageResize = (nodeId, imgIndex, width, height) => {
      const node = this.mindmap.findNode(nodeId);
      if (!node) return;
      let imagesList = node.images ? [...node.images] : (node.image ? [node.image] : []);
      if (imagesList[imgIndex]) {
        const item = imagesList[imgIndex];
        const src = typeof item === 'string' ? item : item.src;
        imagesList[imgIndex] = { src, width: Math.round(width), height: Math.round(height) };
      }
      this.mindmap.updateNode(nodeId, {
        images: imagesList,
        customWidth: undefined,
        customHeight: undefined
      });
    };
    // Hitting a line while picking several nodes must not lose the others.
    const picksNodes = e => addsToSelection(e) && this.mindmap.hasGroupSelection();
    this.renderer.onLineClick = (parentId, childId, pathEl, e) => {
      if (picksNodes(e)) return;
      this.selectedConnectionId = null;
      if (this.renderer) this.renderer.selectedConnectionId = null;
      this.handleLineClick(parentId, childId, e);
    };
    this.renderer.onFreeLineClick = (connectionId, pathEl, e) => {
      if (picksNodes(e)) return;
      this.handleFreeConnectionClick(connectionId, e);
    };

    // Set up mindmap event listeners
    this.mindmap.on('selectionChanged', ({ nodeId }) => {
      if (nodeId && (this.selectedLineChildId || this.selectedConnectionId)) this.clearLineSelection();
      this.renderer.updateSelection(this.mindmap.selectedIds, nodeId);
      this.updatePropertiesPanel(nodeId);
      this.updateFormattingBar(nodeId);
      this.updateCanvasClipboard();
    });

    this.mindmap.on('structureChanged', ({ loaded } = {}) => {
      this.thumbnailDirty = true;
      if (this.find && !$('#map-find').hidden) this.find.search();
      this.renderMap();
      if (!this.isUndoRedoing && !this.isLoadingMap) {
        this.saveState();
        this.triggerAutoSave(!loaded);
      }
      if (this.nodeEditorHistories && this.nodeEditorHistories.size > 0 && this.mindmap.nodeMap) {
        for (const nid of this.nodeEditorHistories.keys()) {
          if (!this.mindmap.nodeMap.has(nid)) {
            this.nodeEditorHistories.delete(nid);
          }
        }
      }
    });

    this.mindmap.on('nodeUpdated', ({ nodeId }) => {
      this.thumbnailDirty = true;
      if (this.find && !$('#map-find').hidden) this.find.search();
      this.renderMap();
      this.triggerAutoSave();
      this.updateFormattingBar(nodeId);
    });

    // Set up canvas zoom/pan listener
    this.canvas.on('change', ({ scale }) => {
      $('#zoom-level').textContent = `${Math.round(scale * 100)}%`;
      $('#status-zoom').textContent = `${Math.round(scale * 100)}%`;
      // A selected line stays selected, as nodes do, so that it can still be deleted.
      this.hideContextBoxes();
    });

    // Initialize keyboard shortcuts
    this.keyboard.pendingCut = () => this.pendingBranchCut;
    this.keyboard.init();
    this.registerKeyboardShortcuts();

    // Set up UI event listeners
    this.setupToolbarToggle();
    this.setupToolbarListeners();
    this.setupModalListeners();
    this.setupPropertiesPanelListeners();
    this.setupContextMenuListeners();
    this.outline = initOutline(this);
    this.setupRightEditorPanelListeners();
    this.find = initFind(this);
    this.citedBy = initCitedBy(this);
    this.setupLineMenuListeners();
    this.setupFormattingBarListeners();
    this.setupLineContextBoxListeners();
    this.setupCanvasClickListener();
    this.setupAutoSaveListener();
    this.setupGlobalPasteSanitizer();
    this.setupFileDropListener();
    this.mathEditor.init();

    // Set up history change listener
    this.history.on('change', () => this.updateUndoButtons());

    // Load or create map (handling Google Drive UI entry if triggered)
    const handledDrive = await this.handleDriveEntry();
    if (!handledDrive) {
      await this.loadInitialMap();
    }

    // Update language label
    this.updateLangLabel();
    this.i18n.onChange(() => {
      this.updateGDriveUI();
      this.updateLangLabel();
      this.renderMap();
    });

    console.log('🧠 MindFlow initialized');
  }

  // ==================== MAP LOADING ====================

  /**
   * Handle incoming Google Drive UI Integration actions ("open" or "create" via ?state=)
   * @returns {Promise<boolean>} true if Drive action was handled, false otherwise
   */
  async handleDriveEntry(driveState = parseDriveState() || parseDriveLink()) {
    if (!driveState || !driveState.action) {
      return false;
    }

    try {
      if (driveState.action === 'open') {
        const fileId = driveState.ids && driveState.ids.length > 0 ? driveState.ids[0] : null;
        if (!fileId) {
          console.warn('Google Drive open action missing file ID in state:', driveState);
          clearDriveState();
          return false;
        }

        const opened = await this.openDriveFile(fileId, {
          resourceKey: driveState.resourceKeys?.[fileId], userId: driveState.userId
        });
        clearDriveState();
        return opened;
      }

      if (driveState.action === 'create') {
        this.createNewMap();
        if (driveState.folderId) this.gdrive.setMapLink(this.currentMapId, { folderId: driveState.folderId });

        clearDriveState();
        showToast('Sơ đồ mới sẵn sàng lưu vào Google Drive!', 'info', 3000);
        return true;
      }

      clearDriveState();
      return false;
    } catch (err) {
      if (err.code === 'DRIVE_RECONNECT' && driveState.action === 'open') {
        this.pendingDriveEntry = driveState;
        this.showGDriveModal();
      } else {
        this.showDriveError(err);
      }
      clearDriveState();
      return false;
    }
  }

  /**
   * Open the map stored in a Drive file, reusing this browser's copy when there is one.
   * Without a Google session the local copy opens at once and signing in can wait.
   * @returns {Promise<boolean>} true if a map was opened
   */
  async openDriveFile(fileId, { resourceKey, userId, name, borrow = true } = {}) {
    const local = await this.findDriveCopy(fileId);
    const link = local ? this.gdrive.getMapLink(local.id) : {};
    const showLocal = () => {
      if (local && this.currentMapId !== local.id) this.openMapData(local.id, local.name, local.tree);
      return Boolean(local);
    };
    if (borrow) await this.gdrive.borrowSession();
    if (!this.gdrive.isConnected()) {
      this.pendingDriveEntry = {
        action: 'open', ids: [fileId], resourceKeys: { [fileId]: resourceKey }, userId: userId || link.account
      };
      if (local) {
        showLocal();
        this.updateDriveBar();
        return true;
      }
      if (this.gdrive.hasClientId()) this.showModal('drive-link-modal');
      else this.showGDriveModal();
      return false;
    }

    showToast(this.i18n.t('gdrive.loading'), 'info', 3000);
    try {
      const meta = await this.gdrive.getFileMeta(fileId, resourceKey);
      const viewOnly = meta.capabilities?.canEdit === false;
      // Edits made before the right to edit was taken back are not the shared file. They are kept apart below.
      if (local && link.md5 && link.md5 === meta.md5Checksum && !(viewOnly && link.edited)) {
        showLocal();
        this.setViewOnly(local.id, viewOnly);
        // Renaming a file on Drive leaves its content, and so its checksum, unchanged.
        if (meta.name && meta.name !== link.name) {
          this.adoptDriveName(local.id, this.currentMapName, meta.name);
          this.gdrive.setMapLink(local.id, { ...this.gdrive.getMapLink(local.id), name: meta.name });
        }
        return true;
      }

      const text = await this.gdrive.downloadFileText(fileId, resourceKey);
      const saved = await this.parseDriveMap(text);
      const title = mapTitle(meta.name || name) || saved.name;
      // Both sides changed, or an old link cannot tell: keep this browser's version as its own map.
      if (local && (link.edited || !link.md5)) {
        const tree = this.currentMapId === local.id ? this.mindmap.toJSON() : local.tree;
        const id = generateId();
        this.storage.saveMap(id, { id, name: `${local.name} ${this.i18n.t('gdrive.localCopy')}`, tree });
        showToast(this.i18n.t('gdrive.keptCopy'), 'info', 7000);
      }
      const mapId = local?.id || generateId();
      this.gdrive.cancelAutoSave(fileId);
      this.openMapData(mapId, title, saved.tree);
      this.gdrive.setMapLink(mapId, {
        fileId, resourceKey, md5: meta.md5Checksum, name: meta.name, account: this.gdrive.loginHint || undefined
      });
      this.setViewOnly(mapId, viewOnly);
      this.pendingDriveEntry = null;
      this.updateDriveLink();
      return true;
    } catch (error) {
      // Google refused the session: ask for a sign-in, without borrowing the same token again.
      if (error.code === 'DRIVE_RECONNECT') return this.openDriveFile(fileId, { resourceKey, userId, name, borrow: false });
      this.showDriveError(error);
      return showLocal();
    }
  }

  /** Take over the name the file has on Drive, unless the map was renamed here since savedName. */
  adoptDriveName(mapId, savedName, fileName) {
    const title = mapTitle(fileName);
    if (!title || mapId !== this.currentMapId || this.currentMapName !== savedName || title === mapTitle(savedName)) return;
    this.currentMapName = title;
    $('#map-name').value = title;
    this.saveCurrentMap(false);
  }

  /** Without the right to edit its Drive file, the open map stays frozen. Asked again at each opening. */
  setViewOnly(mapId, viewOnly) {
    this.gdrive.setMapLink(mapId, { ...this.gdrive.getMapLink(mapId), viewOnly: viewOnly || undefined });
    this.restoreFreeze();
    this.updateDriveBar();
  }

  isViewOnly() {
    return Boolean(this.gdrive.getMapLink(this.currentMapId).viewOnly);
  }

  /** Someone who can only view the map goes on with a map of their own. */
  copyViewOnlyMap() {
    this.pendingDriveEntry = null;
    this.openMapData(generateId(), `${this.currentMapName} ${this.i18n.t('gdrive.ownCopy')}`, this.mindmap.toJSON());
    showToast(this.i18n.t('gdrive.copyMade'), 'info', 7000);
  }

  /** The most recent map in this browser that belongs to a Drive file. */
  async findDriveCopy(fileId) {
    const maps = await Promise.all(this.gdrive.linkedMapIds(fileId).map(id => this.storage.loadMapAsync(id)));
    return maps.filter(map => map?.tree).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0] || null;
  }

  /** MindFlow's own files keep their node IDs, which citations point to. */
  async parseDriveMap(text) {
    let data;
    try { data = JSON.parse(text); } catch { /* The importer reports unreadable files. */ }
    if (Array.isArray(data?.tree?.roots)) await takeVideos(data);
    return Array.isArray(data?.tree?.roots) ? data : this.importer.importJSONAsync(text);
  }

  updateDriveLink() {
    this.updateDriveBar();
    this.refreshStatus?.();
    const { fileId, edited } = this.gdrive.getMapLink(this.currentMapId);
    $('#btn-gdrive')?.classList.toggle('drive-unsaved', Boolean(fileId && edited));
    const row = $('#gdrive-link-row');
    if (row) {
      row.hidden = !fileId;
      $('#gdrive-map-link').value = fileId ? driveLinkURL(fileId) : '';
    }
    const wanted = this.pendingDriveEntry?.ids?.[0];
    if (wanted && wanted !== fileId) {
      // Keep the requested link in the address bar while its sign-in is on screen.
      if (document.querySelector('#drive-link-modal.open, #gdrive-modal.open')) return;
      this.pendingDriveEntry = null;
    }
    showDriveLink(fileId);
  }

  /** The folders of a Drive file as one line, such as "My Drive / Work". */
  driveFolderPath({ names, inMyDrive, ownedByMe }) {
    const start = inMyDrive ? 'gdrive.myDrive' : ownedByMe === false ? 'gdrive.sharedWithMe' : null;
    return [start && this.i18n.t(start), ...names].filter(Boolean).join(' / ');
  }

  /** Stays on screen while the open map cannot reach Drive, since a missed toast could lose work. */
  updateDriveBar() {
    const connected = this.gdrive.isConnected();
    const { fileId, edited, viewOnly } = this.gdrive.getMapLink(this.currentMapId);
    const waiting = this.pendingDriveEntry?.ids?.[0] === fileId;
    const key = viewOnly && (connected || !waiting) ? 'gdrive.viewOnly'
      : connected || !fileId ? null
      : edited ? 'gdrive.notOnDrive'
      : waiting ? 'gdrive.linkLocal'
      : this.gdrive.needsReconnect ? 'gdrive.sessionEnded' : null;
    const bar = $('#drive-link-bar');
    if (connected && key !== 'gdrive.viewOnly') this.dismissedDriveBar = null;
    // Closing the view-only notice closes it for this map only.
    this.driveBarShown = key === 'gdrive.viewOnly' ? `${key} ${this.currentMapId}` : key;
    bar.hidden = !key || this.driveBarShown === this.dismissedDriveBar;
    if (bar.hidden) return;
    bar.classList.toggle('warning', !['gdrive.linkLocal', 'gdrive.viewOnly'].includes(key));
    const labels = { '#drive-link-bar-text': key, '#btn-drive-bar-signin': key === 'gdrive.viewOnly' ? 'gdrive.makeCopy' : edited ? 'gdrive.signInSave' : 'gdrive.signIn' };
    for (const [selector, label] of Object.entries(labels)) {
      const element = $(selector);
      if (element.dataset.i18n === label && element.textContent === this.i18n.t(label)) continue;
      element.dataset.i18n = label;
      element.textContent = this.i18n.t(label);
    }
  }

  async copyDriveLink() {
    const field = $('#gdrive-map-link');
    try {
      await navigator.clipboard.writeText(field.value);
      showToast(this.i18n.t('gdrive.linkCopied'), 'success');
    } catch {
      field.select();
    }
  }

  async signInForDriveLink() {
    if (!this.gdrive.hasClientId()) return this.showGDriveModal();
    if (!await this.connectDrive()) return;
    await this.resumeDriveEntry();
    const { fileId, edited } = this.gdrive.getMapLink(this.currentMapId);
    if (fileId && edited) await this.handleGDriveSave();
  }

  async loadInitialMap() {
    const lastMapId = this.storage.getPreference('lastMapId', null);
    if (lastMapId) {
      const mapData = await this.storage.loadMapAsync(lastMapId);
      if (mapData && mapData.tree) {
        this.currentMapId = lastMapId;
        this.currentMapName = mapData.name || this.i18n.t('map.untitled');
        this.mindmap.fromJSON(mapData.tree);
        if (this.mindmap.root) {
          this.mindmap.selectNode(this.mindmap.root.id);
        }
        $('#map-name').value = this.currentMapName;
        this.nodeEditorHistories?.clear();
        this.history.init(this.mindmap.toJSON());
        this.renderMap();
        this.centerOnRender = true;
        return;
      }
    }
    this.createNewMap();
  }

  hideContextBoxes() {
    this.hideContextMenu();
    $('#node-formatting-bar')?.classList.add('hidden');
    $('#line-context-box')?.classList.add('hidden');
    $('#context-menu')?.classList.remove('open');
    $('#line-menu')?.classList.remove('open');
    $('#fmt-highlight-palette')?.classList.add('hidden');
    $('#fmt-color-palette')?.classList.add('hidden');
  }

  hideAllContextBoxes() {
    this.hideContextBoxes();
    this.clearLineSelection();
  }

  clearLineSelection() {
    const changed = this.allLinesSelected || this.selectedLineChildId || this.selectedConnectionId;
    this.allLinesSelected = false;
    this.selectedLineChildId = null;
    this.selectedConnectionId = null;
    if (this.renderer) this.renderer.selectedConnectionId = null;
    $('#btn-select-all-lines')?.classList.remove('active');
    if (changed) this.renderMap();
  }

  updateSelectedConnection(props) {
    const ids = this.mindmap.connectionsDrawnAs(this.selectedConnectionId);
    this.mindmap.batch(() => ids.forEach(id => this.mindmap.updateConnection(id, props)));
  }

  /** Whether one line is selected and still shows on the map. */
  hasSelectedLine() {
    if (this.selectedConnectionId) {
      return this.mindmap.connectionsOnMap().some(({ id }) => id === this.selectedConnectionId);
    }
    return Boolean(this.selectedLineChildId) && !this.mindmap.isRoot(this.selectedLineChildId) &&
      this.mindmap.isNodeVisible(this.selectedLineChildId);
  }

  /**
   * Delete the selected line. A branch line has no life of its own, so the node
   * it leads to becomes a free central topic and keeps its branch.
   */
  deleteSelectedLine() {
    if (!this.hasSelectedLine()) return false;
    if (this.selectedConnectionId) {
      const ids = this.mindmap.connectionsDrawnAs(this.selectedConnectionId);
      this.mindmap.batch(() => ids.forEach(id => this.mindmap.removeConnection(id)));
      showToast('Đã xóa đường nối tự do!', 'success', 2000);
    } else {
      this.mindmap.detachNode(this.selectedLineChildId);
      showToast('Tách Node thành công! Node đã trở thành Central Topic tự do.', 'success', 2500);
    }
    $('#line-context-box')?.classList.add('hidden');
    this.clearLineSelection();
    return true;
  }

  /** Stop waiting for the second node of a line. */
  cancelConnecting() {
    this.renderer.nodeElements.get(this.connectingSourceNodeId)?.classList.remove('connecting-source');
    this.connectingSourceNodeId = null;
    this.connectMode = null;
  }

  /** Nodes and a line are never selected together, or Delete could remove the wrong one. */
  deselectNodes() {
    // Before deselecting, so that it can find the node being edited.
    if (this.isEditing) this.stopEditing();
    if (this.mindmap?.getSelectedNode()) this.mindmap.selectNode(null);
    this.savedTextRange = null;
    try { window.getSelection().removeAllRanges(); } catch (err) {}
  }

  createNewMap() {
    if (this.currentMapId && this.storage.loadMap(this.currentMapId) && this.mindmap && this.mindmap.root) {
      this.saveCurrentMap(false);
    }
    this.isLoadingMap = true;
    this.hideAllContextBoxes();
    this.currentMapId = generateId();
    this.currentMapName = this.i18n.t('map.untitled');
    this.mindmap = new MindMap();

    // Re-register events cleanly
    this.mindmap.on('selectionChanged', ({ nodeId }) => {
      if (nodeId && (this.selectedLineChildId || this.selectedConnectionId)) this.clearLineSelection();
      this.renderer.updateSelection(this.mindmap.selectedIds, nodeId);
      this.updatePropertiesPanel(nodeId);
      this.updateFormattingBar(nodeId);
      this.updateCanvasClipboard();
    });
    this.mindmap.on('structureChanged', ({ loaded } = {}) => {
      this.thumbnailDirty = true;
      if (this.find && !$('#map-find').hidden) this.find.search();
      this.renderMap();
      if (!this.isUndoRedoing && !this.isLoadingMap) {
        this.saveState();
        this.triggerAutoSave(!loaded);
      }
    });
    this.mindmap.on('nodeUpdated', ({ nodeId }) => {
      this.thumbnailDirty = true;
      this.updateFormattingBar(nodeId);
    });

    this.thumbnailDirty = true;
    const rootNode = this.mindmap.createDefault();

    $('#map-name').value = this.currentMapName;
    
    // Immediately persist newly created map
    this.storage.saveMap(this.currentMapId, {
      id: this.currentMapId,
      name: this.currentMapName,
      tree: this.mindmap.toJSON(),
    });
    this.storage.setPreference('lastMapId', this.currentMapId);

    this.renderMap();
    this.nodeEditorHistories?.clear();
    this.history.init(this.mindmap.toJSON());
    this.isLoadingMap = false;

    if (rootNode) this.mindmap.selectNode(rootNode.id);
    this.centerOnRender = true;
  }

  // ==================== RENDERING ====================

  renderMap() {
    if (this.renderPending) return;
    this.renderPending = true;
    requestAnimationFrame(() => {
      if (!this.renderPending) return;
      this.renderPending = false;
      this._doRenderMap();
    });
  }

  _buildLayoutArray(nodes) {
    const layoutArray = [];
    this.mindmap.roots.forEach(rootNode => {
      const traverse = (node, depth = 0) => {
        const data = nodes.get(node.id);
        if (!data) return;
        node.x = Math.round(data.x);
        node.y = Math.round(data.y);

        layoutArray.push({
          id: node.id,
          node,
          x: data.x,
          y: data.y,
          width: data.width,
          height: data.height,
          depth,
          hiddenChildren: data.hiddenChildren
        });
        if (!node.collapsed && node.children) {
          node.children.forEach(child => traverse(child, depth + 1));
        }
      };
      traverse(rootNode);
    });
    return layoutArray;
  }

  _doRenderMap() {
    const restore = this.find?.reveal() ?? this.citedBy?.reveal();
    try { this.renderMapFrame(); } finally { restore?.(); }
    this.find?.paint();
    this.citedBy?.paint();
    this.citations?.refresh();
  }

  renderMapFrame() {
    this.refreshBubble?.();
    // Render first: it drops text still being typed for another map instead of adding it here.
    this.drawing.render(this.mindmap.drawings);
    if (this.drawing.active && this.drawingMapId !== this.currentMapId) this.drawing.setActive(false);
    if (this.renderer.dragState.isDragging) return;
    if (!this.mindmap || !this.mindmap.roots || this.mindmap.roots.length === 0) return;
    updateBackgroundImage(this.canvasBackgroundImage, this.mindmap.background);
    if ($('#properties-panel').classList.contains('open')) this.updatePropertiesPanel(this.mindmap.selectedNodeId);

    // Pass 1: Compute layout & render DOM elements
    let { nodes, bounds } = this.layout.computeLayout(this.mindmap.roots);
    let layoutArray = this._buildLayoutArray(nodes);
    const connections = this.mindmap.connectionsOnMap();
    this.renderer.renderTree(this.mindmap.roots, layoutArray, this.mindmap.globalLineStyle, this.allLinesSelected, connections, this.selectedLineChildId);

    // Skip Pass 2 measurement during active dragging or text editing to guarantee zero reflow & keep selection intact!
    if (this.renderer && this.renderer.dragState && this.renderer.dragState.isDragging) return;
    if (document.activeElement && document.activeElement.classList.contains('node-text')) return;

    // Pass 2: Measure REAL DOM sizes of all nodes after browser DOM rendering & KaTeX math layout
    let dimensionsChanged = false;

    for (const { node } of layoutArray) {
      const { width, height } = this.renderer.measureNode(node);
      if (node.measuredWidth !== width || node.measuredHeight !== height) {
        node.measuredWidth = width;
        node.measuredHeight = height;
        dimensionsChanged = true;
      }
    }

    // If real DOM dimensions differed from estimates, re-compute layout with exact measured dimensions!
    if (dimensionsChanged) {
      const result = this.layout.computeLayout(this.mindmap.roots);
      nodes = result.nodes;
      bounds = result.bounds;
      layoutArray = this._buildLayoutArray(nodes);
      this.renderer.renderTree(this.mindmap.roots, layoutArray, this.mindmap.globalLineStyle, this.allLinesSelected, connections, this.selectedLineChildId);
    }

    this.updateCanvasClipboard();
    this.lastNodeBounds = bounds;
    this.lastBounds = this.drawing.includeInBounds(bounds);
    this.lastLayoutData = layoutArray;
    if (this.centerOnRender) {
      // Center a newly opened map in its first frame, so it cannot move under a click.
      this.centerOnRender = false;
      this.centerView();
    }

    // Update node count
    const countEl = $('#node-count');
    if (countEl) countEl.textContent = this.mindmap.getNodeCount();
  }

  centerView() {
    const mainRoot = this.mindmap.root || (this.mindmap.roots ? this.mindmap.roots[0] : null);
    if (mainRoot && this.lastLayoutData) {
      const rootLayout = this.lastLayoutData.find(n => n.id === mainRoot.id);
      if (rootLayout) {
        this.canvas.scale = 1.0;
        this.canvas.centerOnPoint(rootLayout.x + (rootLayout.width || 140) / 2, rootLayout.y + (rootLayout.height || 40) / 2, false);
        return;
      }
    }
    this.canvas.scale = 1.0;
    this.canvas.centerOnPoint(0, 0, false);
  }

  // ==================== STATE MANAGEMENT ====================

  saveState() {
    if (this.mindmap && this.mindmap.root && !this.isUndoRedoing && !this.isLoadingMap) {
      this.history.push(this.mindmap.toJSON());
    }
  }

  undo() {
    if (this.isUndoRedoing) return;
    this.drawing.cancelGesture();
    if (this.saveStateTimer) clearTimeout(this.saveStateTimer);
    const prevSelectedIds = this.mindmap ? [...this.mindmap.selectedIds] : [];
    this.isUndoRedoing = true;
    try {
      const state = this.history.undo(this.mindmap.toJSON());
      if (state) {
        this.mindmap.fromJSON(state, false);
        const stillVisible = prevSelectedIds.filter(id => this.mindmap.isNodeVisible(id));
        if (stillVisible.length) {
          this.mindmap.setSelection(stillVisible);
        } else if (this.hasSelectedLine()) {
          this.mindmap.selectNode(null);
        } else if (this.mindmap.root) {
          this.mindmap.selectNode(this.mindmap.root.id);
        }
        this._doRenderMap();
        this.triggerAutoSave();
        showToast(this.i18n.t('toast.undone'), 'info', 1500);
      }
    } finally {
      this.isUndoRedoing = false;
    }
  }

  redo() {
    if (this.isUndoRedoing) return;
    this.drawing.cancelGesture();
    if (this.saveStateTimer) clearTimeout(this.saveStateTimer);
    const prevSelectedIds = this.mindmap ? [...this.mindmap.selectedIds] : [];
    this.isUndoRedoing = true;
    try {
      const state = this.history.redo(this.mindmap.toJSON());
      if (state) {
        this.mindmap.fromJSON(state, false);
        const stillVisible = prevSelectedIds.filter(id => this.mindmap.isNodeVisible(id));
        if (stillVisible.length) {
          this.mindmap.setSelection(stillVisible);
        } else if (this.hasSelectedLine()) {
          this.mindmap.selectNode(null);
        } else if (this.mindmap.root) {
          this.mindmap.selectNode(this.mindmap.root.id);
        }
        this._doRenderMap();
        this.triggerAutoSave();
        showToast(this.i18n.t('toast.redone'), 'info', 1500);
      }
    } finally {
      this.isUndoRedoing = false;
    }
  }

  triggerAutoSave(syncDrive = true) {
    this.saveLocallySoon();
    this.setUnsavedLocally(true);
    if (syncDrive && this.currentMapId && this.mindmap.root) {
      this.gdrive.markEdited(this.currentMapId);
      this.updateDriveLink();
      const name = $('#map-name')?.value.trim() || this.currentMapName;
      this.gdrive.queueAutoSave(this.currentMapId, name, () => this.mindmap.toJSON());
    }
  }

  setUnsavedLocally(unsaved) {
    this.unsavedLocally = unsaved;
    this.refreshStatus?.();
  }

  saveLocallySoon = debounce(() => {
    if (!this.mindmap) return;
    if (!this.currentMapId) {
      this.currentMapId = generateId();
    }
    if (this.mindmap.root) {
      const draftName = $('#map-name')?.value.trim() || this.currentMapName;
      this.storage.autoSave(this.currentMapId, this.mindmap.toJSON(), draftName);
    }
  }, 1000);

  // ==================== NODE INTERACTIONS ====================

  handleNodeClick(nodeId, addToSelection = false) {
    if (document.activeElement === $('#find-query')) document.activeElement.blur();
    // If currently editing a DIFFERENT node, stop editing first
    if (this.isEditing && this.renderer.editingNodeId && this.renderer.editingNodeId !== nodeId) {
      this.stopEditing();
    }
    if (this.connectingSourceNodeId) {
      if (nodeId !== this.connectingSourceNodeId) {
        if (this.connectMode === 'freeline') {
          this.mindmap.addConnection(this.connectingSourceNodeId, nodeId);
          showToast('↗️ Đã tạo đường nối tự do thành công!', 'success', 2500);
        } else {
          if (this.mindmap.moveNode(this.connectingSourceNodeId, nodeId)) {
            showToast('🔗 Nối Node thành công! Lines đã được cập nhật.', 'success', 2500);
          } else {
            showToast('Không thể nối node (tránh vòng lặp lặp lại).', 'error', 2500);
          }
        }
      }
      const prevEl = this.renderer.nodeElements.get(this.connectingSourceNodeId);
      if (prevEl) prevEl.classList.remove('connecting-source');
      this.connectingSourceNodeId = null;
      this.connectMode = null;
      this.renderMap();
      return;
    }
    if (addToSelection) this.mindmap.toggleNodeSelection(nodeId);
    else this.mindmap.selectNode(nodeId, true);
    this.updateFormattingBar(this.mindmap.selectedNodeId);
  }

  /** The selected nodes from top to bottom as they stand on the map. */
  selectedNodes() {
    const { selectedIds } = this.mindmap;
    const nodes = [];
    const visit = node => {
      if (selectedIds.has(node.id)) nodes.push(node);
      if (nodes.length < selectedIds.size) this.childrenByHeight(node).forEach(visit);
    };
    this.rootsByHeight().forEach(visit);
    return nodes;
  }

  /** The branches to delete or move. A node inside another selected branch goes along with it. */
  selectedBranches(allowed = () => true) {
    return this.mindmap.topNodes(this.selectedNodes().filter(allowed));
  }

  /** Dragging a node of a group moves the group. */
  draggedNodes(nodeId) {
    return this.mindmap.hasGroupSelection() && this.mindmap.selectedIds.has(nodeId)
      ? this.selectedBranches() : [this.mindmap.findNode(nodeId)].filter(Boolean);
  }

  updateSelectedNodes(props) {
    this.mindmap.batch(() => {
      for (const { id } of this.selectedNodes()) this.mindmap.updateNode(id, props);
    });
  }

  /** Delete a group as one step. Returns false when a single node is selected. */
  deleteSelectedGroup() {
    if (!this.mindmap.hasGroupSelection()) return false;
    const rootId = this.mindmap.root?.id;
    const rootKept = this.mindmap.selectedIds.has(rootId);
    const branches = this.selectedBranches(node => node.id !== rootId);
    if (!branches.length) return true;
    const parent = this.mindmap.getParent(branches[0].id) || this.mindmap.root;
    this.mindmap.batch(() => {
      for (const { id } of branches) this.mindmap.deleteNode(id);
      this.mindmap.selectNode(parent.id);
    });
    const note = this.i18n.t('toast.deletedGroup').replace('{count}', branches.length) +
      (rootKept ? '; ' + this.i18n.t('toast.rootKept') : '');
    const undo = document.createElement('button');
    undo.type = 'button';
    undo.className = 'toast-action';
    undo.textContent = this.i18n.t('toolbar.undo');
    const deleted = this.history.lastStateJson;
    undo.addEventListener('click', () => {
      undo.disabled = true;
      // Later changes are not what this button offers to undo.
      if (this.history.lastStateJson === deleted) this.undo();
    });
    const content = document.createElement('span');
    content.append(note, ' ', undo);
    showToast(content, 'info', 6000);
    return true;
  }

  handleNodeDoubleClick(nodeId) {
    // Opening the same node again would drop what is being typed in it.
    if (this.editingRightNodeId === nodeId) this.placeCaretAtEnd();
    else this.startEditing(nodeId);
  }

  handleTextChange(nodeId, newText) {
    const text = newText.replaceAll('\u200B', '').trim() ? newText : '';
    this.mindmap.updateNode(nodeId, { text });
    this.isEditing = false;
    this.keyboard.setEditing(false);
  }

  handleCollapseToggle(nodeId) {
    if (this.isCollapsing) return;
    this.isCollapsing = true;
    try {
      this.mindmap.toggleCollapse(nodeId);
    } finally {
      setTimeout(() => { this.isCollapsing = false; }, 60);
    }
  }

  handleGroupDrop(dragId, targetId, dropPos) {
    const branches = this.draggedNodes(dragId);
    const layout = new Map(this.lastLayoutData?.map(info => [info.id, info]));
    const dragged = layout.get(dragId);
    // The click that ends the drag would select a single node, or none.
    const ignoreClick = event => event.stopPropagation();
    window.addEventListener('click', ignoreClick, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', ignoreClick, true));
    if (targetId) {
      const moved = this.mindmap.batch(() => branches.filter(({ id }) => this.mindmap.moveNode(id, targetId)).length);
      if (moved) showToast(this.i18n.t('toast.movedGroup').replace('{count}', moved), 'success', 2000);
      if (moved < branches.length) this.renderMap();
    } else if (dragged) {
      const dx = dropPos.canvasX - dragged.x;
      const dy = dropPos.canvasY - dragged.y;
      this.mindmap.batch(() => {
        for (const { id } of branches) {
          const info = layout.get(id);
          const parent = layout.get(this.mindmap.getParent(id)?.id);
          if (info) this.mindmap.setNodePosition(id, info.x + dx, info.y + dy, parent?.x ?? null, parent?.y ?? null);
        }
      });
    }
  }

  handleDragDrop(dragId, targetId, dropPos) {
    if (this.mindmap.hasGroupSelection() && this.mindmap.selectedIds.has(dragId)) {
      return this.handleGroupDrop(dragId, targetId, dropPos);
    }
    if (targetId) {
      if (this.mindmap.moveNode(dragId, targetId)) {
        showToast(this.i18n.t('toast.pasted'), 'success', 2000);
      }
    } else if (dropPos) {
      const draggedNode = this.mindmap.findNode(dragId);
      if (!draggedNode || !this.lastLayoutData) return;

      let centerX, centerY;
      if (dropPos.canvasX !== undefined) {
        centerX = dropPos.canvasX;
        centerY = dropPos.canvasY;
      } else {
        const draggedLayout = this.lastLayoutData.find(n => n.id === dragId);
        const w = draggedLayout ? draggedLayout.width : 120;
        const h = draggedLayout ? draggedLayout.height : 40;
        const coords = this.canvas.screenToCanvas(dropPos.x, dropPos.y);
        centerX = coords.x;
        centerY = coords.y;
      }

      const parent = this.mindmap.getParent(dragId);
      let parentCenterX = null;
      let parentCenterY = null;

      if (parent) {
        const parentLayout = this.lastLayoutData.find(n => n.id === parent.id);
        if (parentLayout) {
          parentCenterX = parentLayout.x;
          parentCenterY = parentLayout.y;
        }
      }

      this.mindmap.setNodePosition(dragId, centerX, centerY, parentCenterX, parentCenterY);
    }
  }

  addSiblingToSelection() {
    const selected = this.mindmap.getSelectedNode();
    if (!selected) return;
    if (this.mindmap.isRoot(selected.id)) {
      $('#btn-add-central-topic').click();
      return;
    }
    this.editNewNode(this.mindmap.addSibling(selected.id));
  }

  // A new node opens with the caret in its text, ready to type.
  async editNewNode(node) {
    if (!node) return;
    if (this.hasUnsavedText(node.id)) await this.applyRightEditorToNode();
    this.mindmap.selectNode(node.id);
    // The editor takes its font size from the drawn node.
    this.renderPending = false;
    this._doRenderMap();
    this.startEditing(node.id);
    $('#right-editor-content').focus({ preventScroll: true });
  }

  /** Whether another node is open with text or pictures that are not saved in it yet. */
  hasUnsavedText(nextId) {
    return Boolean(this.editingRightNodeId && this.editingRightNodeId !== nextId &&
      (this.imageSession?.pending.size || this.getRightEditorSnapshot() !== this.openedEditorSnapshot));
  }

  /** Escape: close an open colour palette first, otherwise save the node and close the editor. */
  leaveRightEditor() {
    const palettes = document.querySelectorAll('#right-color-palette:not(.hidden), #right-highlight-palette:not(.hidden)');
    if (palettes.length) {
      for (const palette of palettes) palette.classList.add('hidden');
    } else {
      this.saveAndCloseRightEditor();
    }
  }

  /** Save the node being edited, if anything changed, and close the editor. */
  saveAndCloseRightEditor() {
    if (this.hasUnsavedText()) this.applyRightEditorToNode();
    else this.closeRightEditorPanel();
  }

  async startEditing(nodeId) {
    if (!nodeId) {
      const selected = this.mindmap.getSelectedNode();
      if (selected) nodeId = selected.id;
      else return;
    }
    // Pictures still being pasted there have to arrive first.
    if (this.imageSession?.pending.size && this.hasUnsavedText(nodeId)) await this.applyRightEditorToNode();
    this.openRightEditorPanel(nodeId);
    this.placeCaretAtEnd();
  }

  // A click on the map clears the selection, so focus alone may show no caret.
  placeCaretAtEnd() {
    if (usesTouchOnly()) return;
    const content = $('#right-editor-content');
    const range = document.createRange();
    range.selectNodeContents(content);
    range.collapse(false);
    content.focus({ preventScroll: true });
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    revealCaret(content, range);
  }

  stopEditing() {
    if (this.isEditing) {
      // Use renderer.editingNodeId which is always set, even after selectNode(null)
      const editingId = this.renderer.editingNodeId;
      if (editingId) {
        this.renderer.stopEditing(editingId, true);
      } else {
        // Fallback: try selected node
        const selected = this.mindmap.getSelectedNode();
        if (selected) {
          this.renderer.stopEditing(selected.id, true);
        }
      }
      this.isEditing = false;
      this.keyboard.setEditing(false);
    }
  }

  // ==================== CONTEXT MENU ====================

  handleContextMenu(nodeId, e) {
    // A right click inside a group keeps it.
    const { selectedIds } = this.mindmap;
    this.mindmap.setSelection(selectedIds.has(nodeId) ? [...selectedIds].filter(id => id !== nodeId).concat(nodeId) : [nodeId], true);
    const group = $('#context-group');
    group.hidden = !this.mindmap.hasGroupSelection();
    group.querySelector('strong').textContent = this.i18n.t('context.groupSelected').replace('{count}', selectedIds.size);
    const node = this.mindmap.findNode(nodeId);
    markNodeColor(node?.color);
    markNodeBorder(node?.borderStyle);
    this.markNodeIcon(node?.icon);
    const menu = $('#context-menu');
    $('#context-cited-count').textContent = this.citedBy.count(nodeId);
    this.showFormulaCopyChoice();

    // Position menu
    menu.style.left = `${e.clientX}px`;
    menu.style.top = `${e.clientY}px`;
    menu.classList.remove('hidden');
    menu.classList.add('open');
    menu.scrollTop = 0;

    this.clampToViewport(menu);
  }

  hideContextMenu() {
    const menu = $('#context-menu');
    if (menu) {
      menu.classList.remove('open');
      menu.classList.add('hidden');
    }
  }

  // ==================== LINE CONTEXT MENU ====================

  showArrowSize(style) {
    const size = resolveArrowSize(style, this.mindmap.globalLineStyle);
    $('#line-arrow-length').value = size.arrowLength;
    $('#line-arrow-width').value = size.arrowWidth;
  }

  handleLineClick(parentId, childId, e) {
    this.deselectNodes();
    this.selectedLineChildId = childId;
    this.allLinesSelected = false;
    $('#btn-select-all-lines')?.classList.remove('active');

    const box = $('#line-context-box');
    if (!box) return;

    const childNode = this.mindmap.findNode(childId);
    this.showArrowSize(childNode);
    if (childNode) {
      const width = childNode.lineWidth || 2;
      box.querySelectorAll('.line-val-btn[data-width]').forEach(b => {
        b.classList.toggle('active', parseInt(b.dataset.width) === width);
      });

      const opacity = childNode.lineOpacity !== null && childNode.lineOpacity !== undefined ? childNode.lineOpacity : 1.0;
      box.querySelectorAll('.line-val-btn[data-opacity]').forEach(b => {
        b.classList.toggle('active', parseFloat(b.dataset.opacity) === opacity);
      });

      const dash = childNode.lineDash || 'solid';
      box.querySelectorAll('.line-val-btn[data-dash]').forEach(b => {
        b.classList.toggle('active', b.dataset.dash === dash);
      });

      const color = (childNode.lineColor || 'inherit').toLowerCase();
      box.querySelectorAll('.line-swatch').forEach(s => {
        s.classList.toggle('active', s.dataset.lineColor.toLowerCase() === color);
      });

      const arrow = childNode.lineArrow || 'none';
      box.querySelectorAll('.line-arrow-val-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.arrow === (arrow === true ? 'end' : arrow));
      });

      const textInput = $('#line-text-input');
      if (textInput) {
        textInput.value = childNode.lineText || '';
      }
    }

    const clientX = (e && typeof e.clientX === 'number') ? e.clientX : 200;
    const clientY = (e && typeof e.clientY === 'number') ? e.clientY : 200;
    box.style.left = `${Math.min(window.innerWidth - 310, Math.max(10, clientX + 10))}px`;
    box.style.top = `${Math.min(window.innerHeight - 300, Math.max(88, clientY - 20))}px`;
    box.classList.remove('hidden');
    this.clampToViewport(box);
    this.renderMap();
  }

  handleFreeConnectionClick(connectionId, e) {
    this.deselectNodes();
    this.selectedConnectionId = connectionId;
    if (this.renderer) this.renderer.selectedConnectionId = connectionId;
    this.selectedLineChildId = null;
    this.allLinesSelected = false;
    $('#btn-select-all-lines')?.classList.remove('active');

    const box = $('#line-context-box');
    if (!box) return;

    const conn = (this.mindmap.connections || []).find(c => c.id === connectionId);
    this.showArrowSize(conn);
    if (conn) {
      const width = conn.lineWidth || 2;
      box.querySelectorAll('.line-val-btn[data-width]').forEach(b => {
        b.classList.toggle('active', parseInt(b.dataset.width) === width);
      });

      const opacity = conn.lineOpacity !== null && conn.lineOpacity !== undefined ? conn.lineOpacity : 1.0;
      box.querySelectorAll('.line-val-btn[data-opacity]').forEach(b => {
        b.classList.toggle('active', parseFloat(b.dataset.opacity) === opacity);
      });

      const dash = conn.lineDash || 'solid';
      box.querySelectorAll('.line-val-btn[data-dash]').forEach(b => {
        b.classList.toggle('active', b.dataset.dash === dash);
      });

      const color = (conn.lineColor || 'inherit').toLowerCase();
      box.querySelectorAll('.line-swatch').forEach(s => {
        s.classList.toggle('active', s.dataset.lineColor.toLowerCase() === color);
      });

      const arrow = conn.lineArrow || 'none';
      box.querySelectorAll('.line-arrow-val-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.arrow === (arrow === true ? 'end' : arrow));
      });

      const textInput = $('#line-text-input');
      if (textInput) {
        textInput.value = conn.lineText || '';
      }
    }

    const clientX = (e && typeof e.clientX === 'number') ? e.clientX : 200;
    const clientY = (e && typeof e.clientY === 'number') ? e.clientY : 200;
    box.style.left = `${Math.min(window.innerWidth - 310, Math.max(10, clientX + 10))}px`;
    box.style.top = `${Math.min(window.innerHeight - 300, Math.max(88, clientY - 20))}px`;
    box.classList.remove('hidden');
    this.clampToViewport(box);
    this.renderMap();
  }

  // ==================== PROPERTIES PANEL ====================

  /** Mark the node's current icon in the right-click menu and the properties panel. */
  markNodeIcon(icon) {
    document.querySelectorAll('.icon-picker .icon-option').forEach(option => {
      const active = option.dataset.icon === (icon || '');
      option.classList.toggle('active', active);
      option.setAttribute('aria-pressed', String(active));
    });
  }

  updatePropertiesPanel(nodeId) {
    const node = nodeId ? this.mindmap.findNode(nodeId) : null;
    if (!node) {
      this.hidePropertiesPanel();
      return;
    }

    markNodeColor(node.color);
    this.markNodeIcon(node.icon);

    const notesEl = $('#node-notes');
    if (notesEl.dataset.nodeId !== nodeId || document.activeElement !== notesEl) {
      notesEl.value = node.notes || '';
    }
    notesEl.dataset.nodeId = nodeId;

    const collapse = $('#props-collapse');
    const collapseText = $('#props-collapse-text');
    collapse.disabled = !node.children?.length;
    collapseText.dataset.i18n = node.collapsed ? 'context.expand' : 'context.collapse';
    collapseText.textContent = this.i18n.t(collapseText.dataset.i18n);
  }

  showPropertiesPanel() {
    const nodeId = this.mindmap.selectedNodeId;
    if (!nodeId) return;
    this.updatePropertiesPanel(nodeId);
    const panel = $('#properties-panel');
    panel.querySelector('.properties-body').scrollTop = 0;
    panel.inert = false;
    panel.classList.add('open');
    $('#btn-close-props').focus({ preventScroll: true });
  }

  hidePropertiesPanel() {
    const panel = $('#properties-panel');
    if (panel.contains(document.activeElement)) document.activeElement.blur();
    panel.inert = true;
    panel.classList.remove('open');
  }

  // ==================== KEYBOARD SHORTCUTS ====================

  registerKeyboardShortcuts() {
    this.keyboard.registerDefaults({
      addChild: () => {
        const selected = this.mindmap.getSelectedNode() || this.mindmap.root;
        if (selected) {
          const newNode = this.mindmap.addChild(selected.id);
          this.editNewNode(newNode);
        }
      },
      addSibling: () => {
        if (this.isEditing || this.drawing.active || this.editingRightNodeId || document.querySelector('.modal-overlay.open')) return;
        this.addSiblingToSelection();
      },
      addChildToSelected: event => {
        // Holding the keys down must not go on adding nodes.
        if (event.repeat || this.isEditing || this.drawing.active || this.editingRightNodeId || document.querySelector('.modal-overlay.open')) return;
        const selected = this.mindmap.getSelectedNode();
        if (selected) this.editNewNode(this.mindmap.addChild(selected.id));
      },
      deleteNode: () => {
        if (this.deleteSelectedGroup()) return;
        if (this.deleteSelectedLine()) {
          // Holding the key down must not go on to delete the node set free.
          this.mindmap.selectNode(null);
          return;
        }
        const selected = this.mindmap.getSelectedNode();
        if (!selected) {
          showToast(this.allLinesSelected ? 'Vui lòng chọn 1 line cụ thể để xóa'
            : this.i18n.t('toast.noSelection'), 'info', 2000);
          return;
        }
        if (selected.id === this.mindmap.root?.id) {
          showToast(this.i18n.t('toast.cannotDeleteRoot'), 'error', 2000);
          return;
        }
        const parent = this.mindmap.getParent(selected.id);
        this.mindmap.deleteNode(selected.id);
        if (parent) this.mindmap.selectNode(parent.id);
        showToast(this.i18n.t('toast.deleted'), 'info', 2000);
      },
      editNode: () => {
        if (this.drawing.active) return;
        const selected = this.mindmap.getSelectedNode();
        if (selected) this.startEditing(selected.id);
      },
      cancelEdit: () => {
        if (this.drawing.active) {
          this.drawing.setActive(false, true);
          return;
        }
        if (this.editingRightNodeId) {
          // The focus is outside the editor, such as on the map. Close what is on top first.
          if ($('#context-menu')?.classList.contains('open')) this.hideContextMenu();
          else if (document.querySelector('.modal-overlay.open')) this.closeAllModals();
          else if ($('#map-find').hidden) this.leaveRightEditor();
          return;
        }
        if (this.isEditing) {
          const selected = this.mindmap.getSelectedNode();
          if (selected) this.renderer.stopEditing(selected.id, false);
          this.isEditing = false;
          this.keyboard.setEditing(false);
        } else {
          this.clearPendingBranchCut();
          this.mindmap.selectNode(null);
          this.updateCanvasClipboard();
          this.hideContextMenu();
          this.hidePropertiesPanel();
          this.closeAllModals();
        }
      },
      undo: () => this.undo(),
      redo: () => this.redo(),
      save: () => this.saveCurrentMap(),
      openMap: () => this.showOpenMapModal(),
      exportDialog: () => this.showModal('export-modal'),
      toggleCollapse: () => {
        const selected = this.mindmap.getSelectedNode();
        if (selected) this.mindmap.toggleCollapse(selected.id);
      },
      navigateUp: () => this.navigateNode('up'),
      navigateDown: () => this.navigateNode('down'),
      navigateLeft: () => this.navigateNode('left'),
      navigateRight: () => this.navigateNode('right'),
      zoomIn: () => this.canvas.zoomIn(),
      zoomOut: () => this.canvas.zoomOut(),
      fitToView: () => this.canvas.fitToView(this.lastBounds),
      selectAll: () => { /* No-op for now */ },
      cutNode: () => this.cutSelectedBranch(),
      pasteNode: () => this.pasteBranch(),
      showShortcuts: () => this.showModal('shortcuts-modal'),
      setSpacePressed: (pressed) => this.canvas.setSpacePressed(pressed),
    });
  }

  clearPendingBranchCut() {
    if (!this.pendingBranchCut) return;
    for (const id of this.pendingBranchCut.nodeIds) this.renderer.nodeElements.get(id)?.classList.remove('cut-pending');
    this.pendingBranchCut = null;
  }

  canPasteBranch(target) {
    if (!target) return false;
    const cut = this.pendingBranchCut;
    if (!cut) return Boolean(this.clipboard);
    const pending = cut.nodeIds.map(id => this.mindmap.findNode(id)).filter(Boolean);
    if (cut.mapId !== this.currentMapId || !pending.length) return false;

    while (pending.length) {
      const node = pending.pop();
      if (node.id === target.id) return false;
      for (const child of node.children) pending.push(child);
    }
    return true;
  }

  updateCanvasClipboard() {
    if (!this.renderer) return;
    const cut = this.pendingBranchCut;
    if (cut && (cut.mapId !== this.currentMapId || !cut.nodeIds.some(id => this.mindmap.findNode(id)))) this.clearPendingBranchCut();
    if (this.pendingBranchCut) {
      for (const id of this.pendingBranchCut.nodeIds) this.renderer.nodeElements.get(id)?.classList.add('cut-pending');
    }
    const selected = this.mindmap.getSelectedNode();
    for (const button of document.querySelectorAll('#action-bubble [data-action]')) {
      if (['note', 'edit-text', 'table'].includes(button.dataset.action)) button.disabled = !selected;
    }
    $('#btn-delete-node').disabled = !selected;
    // In a text field these work on the text, as the keyboard shortcuts do.
    const field = this.clipboardActions.activeField();
    $('#btn-copy-branch').disabled = !field && !selected;
    $('#btn-cut-branch').disabled = !field && ![...this.mindmap.selectedIds].some(id => this.mindmap.findNode(id) && !this.mindmap.isRoot(id));
    $('#btn-paste-branch').disabled = !field && !(this.pendingBranchCut ? this.canPasteBranch(selected) : selected);
  }

  formulasAsLatex() {
    return this.storage.getPreference('copyFormulas', 'picture') === 'latex';
  }

  showFormulaCopyChoice() {
    const label = $('#context-formula-copy');
    label.dataset.i18n = this.formulasAsLatex() ? 'context.formulasLatex' : 'context.formulasPicture';
    label.textContent = this.i18n.t(label.dataset.i18n);
  }

  copySelectedBranch(event) {
    const selected = this.mindmap.getSelectedNode();
    if (!selected) return;
    this.clearPendingBranchCut();
    const branches = this.selectedBranches();
    this.clipboard = this.mindmap.copySubtree(branches.map(node => node.id), this.lastLayoutData, this.currentMapId);
    this.updateCanvasClipboard();
    return this.outline.copy(branches,event);
  }

  cutSelectedBranch() {
    if (!this.mindmap.getSelectedNode()) return;
    const branches = this.selectedBranches(node => !this.mindmap.isRoot(node.id));
    if (!branches.length) {
      showToast(this.i18n.t('toast.cannotCutRoot'), 'info', 2000);
      return;
    }
    this.clearPendingBranchCut();
    this.clipboard = null;
    this.pendingBranchCut = { mapId: this.currentMapId, nodeIds: branches.map(node => node.id) };
    this.updateCanvasClipboard();
    showToast(branches.length > 1 ? this.i18n.t('toast.cutGroup').replace('{count}', branches.length)
      : this.i18n.t('toast.cutBranch'), 'info', 3000);
  }

  pasteBranch() {
    const selected = this.mindmap.getSelectedNode();
    if (!this.canPasteBranch(selected)) return;
    if (this.pendingBranchCut) {
      const { nodeIds } = this.pendingBranchCut;
      if (!this.mindmap.batch(() => nodeIds.filter(id => this.mindmap.moveNode(id, selected.id)).length)) return;
      this.clearPendingBranchCut();
      this.updateCanvasClipboard();
      showToast(this.i18n.t('toast.pasted'), 'success', 2000);
    } else this.pasteCopiedBranch(selected, this.clipboard);
  }

  pasteCopiedBranch(target, branch) {
    if (this.mindmap.pasteSubtree(target.id, branch, this.currentMapId)) showToast(this.i18n.t('toast.pasted'), 'success', 2000);
  }

  // A parent's children in the order they stand on the map, from top to bottom.
  childrenByHeight(node) {
    return node ? this.layout.orderChildren(node, this.mindmap.isRoot(node.id)) : [];
  }

  // The central topics from top to bottom, and from left to right at one height.
  rootsByHeight() {
    return [...this.mindmap.roots].sort((a, b) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0));
  }

  /**
   * Lay out all nodes after the selected one, or after each one of a group.
   * With oneLevel, only their direct children, which take their own branches along.
   */
  autoLayoutSelection(oneLevel = false) {
    const selected = oneLevel ? this.selectedNodes() : this.selectedBranches();
    const branches = selected.filter(node => node.children?.length);
    if (!branches.length) {
      showToast(this.i18n.t(selected.length ? 'toast.layoutNoChildren' : 'toast.layoutNoSelection'), 'info', 3000);
      return;
    }
    this.mindmap.batch(() => {
      for (const { id } of branches) this.mindmap.layoutBranch(id, node => this.childrenByHeight(node), oneLevel);
    });
    this.renderMap();
    showToast(this.i18n.t(oneLevel ? 'toast.layoutLevel' : 'toast.layoutBranch'), 'success', 2000);
  }

  navigateNode(direction) {
    const selected = this.mindmap.getSelectedNode();
    if (!selected) {
      if (this.mindmap.root) this.mindmap.selectNode(this.mindmap.root.id);
      return;
    }

    let target = null;
    switch (direction) {
      case 'up':
      case 'down': {
        const siblings = this.childrenByHeight(this.mindmap.getParent(selected.id)).filter(node => !node.hidden);
        target = siblings[siblings.indexOf(selected) + (direction === 'up' ? -1 : 1)];
        break;
      }
      case 'left': {
        const parent = this.mindmap.getParent(selected.id);
        if (parent) {
          target = parent;
        } else if (selected.children?.length > 0 && !selected.collapsed) {
          // At root, collapse
          this.mindmap.toggleCollapse(selected.id);
        }
        break;
      }
      case 'right': {
        if (selected.collapsed) {
          this.mindmap.toggleCollapse(selected.id);
        } else {
          target = this.childrenByHeight(selected).find(node => !node.hidden);
        }
        break;
      }
    }

    if (target) {
      this.mindmap.selectNode(target.id, true);
    }
  }

  // ==================== TOOLBAR LISTENERS ====================

  setupToolbarToggle() {
    const toolbar = $('#toolbar');
    const dock = $('#toolbar-dock');
    const toggle = $('#toolbar-toggle');
    const storageKey = 'toolbarCollapsed';
    const updateLabel = () => {
      const label = this.i18n.t(toolbar.inert ? 'toolbar.expand' : 'toolbar.collapse');
      toggle.title = label;
      toggle.setAttribute('aria-label', label);
    };
    const setCollapsed = collapsed => {
      dock.classList.toggle('is-collapsed', collapsed);
      toolbar.inert = collapsed;
      toggle.setAttribute('aria-expanded', String(!collapsed));
      updateLabel();
    };
    setCollapsed(this.storage.getPreference(storageKey, false) === true);
    this.i18n.onChange(updateLabel);
    toggle.addEventListener('click', () => {
      dock.classList.add('animated');
      setCollapsed(!toolbar.inert);
      this.storage.setPreference(storageKey, toolbar.inert);
    });
  }

  setupToolbarListeners() {
    const toolbar = $('#toolbar');
    const updateToolbarOverflow = () => {
      const lastGroup = toolbar.lastElementChild;
      const paddingRight = parseFloat(getComputedStyle(toolbar).paddingRight);
      const contentWidth = lastGroup.offsetLeft + lastGroup.offsetWidth + paddingRight;
      toolbar.classList.toggle('has-overflow', contentWidth > toolbar.clientWidth + 1);
    };
    const toolbarObserver = new ResizeObserver(updateToolbarOverflow);
    toolbarObserver.observe(toolbar);
    for (const item of toolbar.children) toolbarObserver.observe(item);
    updateToolbarOverflow();

    toolbar.addEventListener('wheel', (event) => {
      if (!event.cancelable || event.ctrlKey || event.metaKey || !toolbar.classList.contains('has-overflow')) return;
      const { deltaMode, deltaX, deltaY } = event;
      if (Math.abs(deltaY) <= Math.abs(deltaX)) return;

      let pixelsPerUnit = 1;
      if (deltaMode === WheelEvent.DOM_DELTA_LINE) pixelsPerUnit = 16;
      if (deltaMode === WheelEvent.DOM_DELTA_PAGE) pixelsPerUnit = toolbar.clientWidth;
      event.preventDefault();
      toolbar.scrollLeft += deltaY * pixelsPerUnit;
    }, { passive: false });

    // New map
    $('#btn-new-map').addEventListener('click', () => {
      this.createNewMap();
      showToast(this.i18n.t('toast.newMap') || 'New map created', 'success');
    });

    // Open map
    $('#btn-open-map').addEventListener('click', () => this.showOpenMapModal());

    // Save
    $('#btn-save-map').addEventListener('click', () => this.saveCurrentMap());

    // Node operations
    $('#btn-add-central-topic')?.addEventListener('click', () => {
      const count = this.mindmap.roots ? this.mindmap.roots.length : 1;
      const spawnX = (count % 2 === 1 ? 1 : -1) * Math.ceil(count / 2) * 320;
      const spawnY = 0;
      const newRoot = this.mindmap.addCentralTopic('', spawnX, spawnY);
      if (newRoot) {
        this.canvas.centerOnPoint(spawnX, spawnY, true);
        this.editNewNode(newRoot);
        showToast('+ Central Topic Created', 'success', 2000);
      }
    });

    $('#btn-add-child')?.addEventListener('click', () => {
      const selected = this.mindmap.getSelectedNode() || this.mindmap.root;
      if (selected) {
        const newNode = this.mindmap.addChild(selected.id);
        this.editNewNode(newNode);
      }
    });

    $('#btn-add-sibling')?.addEventListener('click', () => this.addSiblingToSelection());

    $('#btn-delete-node')?.addEventListener('click', () => {
      if (this.deleteSelectedGroup()) return;
      const selected = this.mindmap.getSelectedNode();
      if (selected) {
        const parent = this.mindmap.getParent(selected.id);
        this.mindmap.deleteNode(selected.id);
        if (parent) this.mindmap.selectNode(parent.id);
        showToast(this.i18n.t('toast.deleted'), 'info', 2000);
      }
    });

    // Draw Free Line button
    $('#btn-draw-free-line')?.addEventListener('click', () => {
      this.drawing.setActive(false);
      const selected = this.mindmap.getSelectedNode();
      if (!selected) {
        showToast('Vui lòng chọn 1 Node nguồn trước khi vẽ Line', 'info', 2500);
        return;
      }
      this.connectingSourceNodeId = selected.id;
      this.connectMode = 'freeline';
      const el = this.renderer.nodeElements.get(selected.id);
      if (el) el.classList.add('connecting-source');
      showToast('↗️ Đang ở chế độ Vẽ Line tự do: Click chọn Node mục tiêu để kết nối (hoặc Esc để hủy)!', 'info', 3500);
    });

    // Select All Lines / Line styling box
    $('#btn-select-all-lines')?.addEventListener('click', () => {
      this.drawing.setActive(false);
      this.allLinesSelected = !this.allLinesSelected;
      // Luôn xóa mọi selection line cụ thể trước đó để tránh việc các nút
      // style chỉ áp dụng lên 1 line cũ thay vì toàn bộ.
      this.selectedLineChildId = null;
      this.selectedConnectionId = null;
      if (this.renderer) this.renderer.selectedConnectionId = null;
      $('#btn-select-all-lines').classList.toggle('active', this.allLinesSelected);
      $('#line-context-box').classList.toggle('hidden', !this.allLinesSelected);
      this.renderMap();
      if (this.allLinesSelected) {
        this.showArrowSize();
        this.clampToViewport($('#line-context-box'));
        showToast('Connector Lines Selected', 'info', 2000);
      }
    });

    // Undo / Redo
    $('#btn-undo').addEventListener('click', () => this.clipboardActions.inEditor() ? this.undoRightEditor() : this.undo());
    $('#btn-redo').addEventListener('click', () => this.clipboardActions.inEditor() ? this.redoRightEditor() : this.redo());

    // AI
    $('#btn-ai').addEventListener('click', () => this.showModal('ai-modal'));

    // Auto-layout toggle/ Import / GDrive
    $('#btn-export').addEventListener('click', () => this.showModal('export-modal'));
    $('#btn-import').addEventListener('click', () => this.handleImport());
    $('#btn-gdrive').addEventListener('click', () => this.showGDriveModal());

    // View controls & auto-layout
    $('#btn-auto-layout').addEventListener('click', () => this.autoLayoutSelection());
    $('#btn-auto-layout-level').addEventListener('click', () => this.autoLayoutSelection(true));
    $('#btn-fit-view').addEventListener('click', () => this.canvas.fitToView(this.lastBounds));
    $('#btn-fit-zoom').addEventListener('click', () => this.canvas.fitToView(this.lastBounds));
    $('#btn-center-root').addEventListener('click', () => {
      this.canvas.centerOnPoint(0, 0, true);
      if (this.mindmap.root) this.mindmap.selectNode(this.mindmap.root.id);
    });

    // Zoom controls
    $('#btn-zoom-in').addEventListener('click', () => this.canvas.zoomIn());
    $('#btn-zoom-out').addEventListener('click', () => this.canvas.zoomOut());
    $('#btn-copy-branch').addEventListener('click', () => this.clipboardActions.copy());
    $('#btn-paste-branch').addEventListener('click', () => this.clipboardActions.paste());
    $('#btn-cut-branch').addEventListener('click', () => this.clipboardActions.cut());

    // Theme
    const palette = $('#canvas-palette');
    const openBackgroundEditor = this.setupCanvasBackgroundEditor(palette);
    palette.value = document.documentElement.dataset.palette || 'neutral';
    palette.addEventListener('change', () => {
      if (palette.value === 'image') {
        palette.value = document.documentElement.dataset.palette || 'neutral';
        openBackgroundEditor();
        return;
      }
      this.theme.setCanvasPalette(palette.value);
    });
    $('#btn-theme').addEventListener('click', () => this.theme.toggle());

    // Language
    $('#btn-lang').addEventListener('click', () => {
      this.i18n.toggle();
      this.updateLangLabel();
    });

    // Shortcuts
    $('#btn-shortcuts').addEventListener('click', () => this.showModal('shortcuts-modal'));

    // Map name editing
    const mapNameInput = $('#map-name');
    mapNameInput?.addEventListener('input', () => this.triggerAutoSave());
    mapNameInput?.addEventListener('blur', () => {
      if (!this.currentMapId) return;
      const name = mapNameInput.value.trim() || this.i18n.t('map.untitled');
      mapNameInput.value = name;
      if (name !== this.currentMapName) {
        const timedDriveSave = Boolean(this.gdrive?.autoSaveMinutes);
        this.saveCurrentMap(false, !timedDriveSave);
        if (timedDriveSave) this.triggerAutoSave();
      }
    });
    mapNameInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        mapNameInput.blur();
      }
    });
  }

  // ==================== FORMATTING BAR & LINE CONTEXT BOX ====================

  updateFormattingBar(nodeId) {
    const bar = $('#node-formatting-bar');
    if (!bar) return;
    const node = nodeId ? this.mindmap.findNode(nodeId) : null;
    if (!node) {
      bar.classList.add('hidden');
      return;
    }

    const nodeEl = this.renderer.nodeElements.get(nodeId);
    if (!nodeEl) {
      bar.classList.add('hidden');
      return;
    }

    const rect = nodeEl.getBoundingClientRect();
    // Position the bar but don't show it - only checkTextSelection() shows it
    bar.style.left = `${Math.max(10, rect.left + rect.width / 2 - 120)}px`;
    bar.style.top = `${Math.max(88, rect.top - 46)}px`;
    // Don't show bar here - it only appears when user selects text

    const fontSizeSelect = $('#fmt-font-size');
    const selectedRange = this.savedTextRange;
    if (fontSizeSelect) {
      const size = selectedRange && nodeEl.contains(selectedRange.commonAncestorContainer)
        ? getFontSizeAt(selectedRange) : node.fontSize || 14;
      setFontSizeOption(fontSizeSelect, size);
    }

    $('#fmt-bold')?.classList.toggle('active', node.fontWeight === 'bold');
    $('#fmt-italic')?.classList.toggle('active', node.fontStyle === 'italic');
    $('#fmt-underline')?.classList.toggle('active', node.textDecoration === 'underline');
    const textAlign = node.textAlign || 'left';
    $('#fmt-align-left')?.classList.toggle('active', textAlign === 'left');
    $('#fmt-align-center')?.classList.toggle('active', textAlign === 'center');
    $('#fmt-align-right')?.classList.toggle('active', textAlign === 'right');
  }

  setupFormattingBarListeners() {
    let isApplying = false;
    this.savedTextRange = null;

    const applyFormatCommand = (cmd, value = null) => {
      if (isApplying) return;
      isApplying = true;
      try {
        const selectedNode = this.mindmap.getSelectedNode();
        if (!selectedNode) return;

        const nodeEl = this.renderer.nodeElements.get(selectedNode.id);
        const textSpan = nodeEl ? nodeEl.querySelector('.node-text') : null;
        if (!textSpan) return;

        const sel = window.getSelection();
        if (this.savedTextRange) {
          try {
            sel.removeAllRanges();
            sel.addRange(this.savedTextRange);
          } catch (e) {}
        }

        const hasSelection = sel && !sel.isCollapsed && sel.rangeCount > 0 && textSpan.contains(sel.getRangeAt(0).commonAncestorContainer);

        if (cmd === 'fontSize') {
          if (!hasSelection) return;
          const range = resizeTextSelection(textSpan, sel.getRangeAt(0), Number(value));
          if (!range) return;
          sel.removeAllRanges();
          sel.addRange(range);
          this.savedTextRange = range.cloneRange();
          this.mindmap.updateNode(selectedNode.id, { text: this.renderer.getNodeTextHTML(textSpan) });
          return;
        }

        if (hasSelection) {
          const wasEditable = textSpan.isContentEditable;
          if (!wasEditable) textSpan.contentEditable = 'true';
          textSpan.focus();

          if (cmd === 'hiliteColor') {
            const targetVal = (value === 'none' || value === 'transparent' || !value) ? '' : value;
            try {
              const range = sel.getRangeAt(0);
              const fragment = range.extractContents();
              const tempDiv = document.createElement('div');
              tempDiv.appendChild(fragment);
              tempDiv.querySelectorAll('*').forEach(c => {
                c.style.backgroundColor = '';
                if (c.tagName === 'SPAN' && (!c.getAttribute('style') || c.getAttribute('style').trim() === '')) {
                  const p = c.parentNode;
                  if (p) { while (c.firstChild) p.insertBefore(c.firstChild, c); p.removeChild(c); }
                }
              });
              let toInsert;
              if (targetVal) {
                const span = document.createElement('span');
                span.style.backgroundColor = targetVal;
                while (tempDiv.firstChild) span.appendChild(tempDiv.firstChild);
                toInsert = span;
              } else {
                const frag = document.createDocumentFragment();
                while (tempDiv.firstChild) frag.appendChild(tempDiv.firstChild);
                toInsert = frag;
              }
              range.insertNode(toInsert);
              const newRange = document.createRange();
              newRange.selectNodeContents(toInsert);
              sel.removeAllRanges();
              sel.addRange(newRange);
              this.savedTextRange = newRange.cloneRange();
            } catch (err) {
              document.execCommand('hiliteColor', false, targetVal || 'transparent');
            }
          } else if (cmd === 'foreColor') {
            const targetVal = (value === 'inherit' || !value) ? '' : value;
            try {
              const range = sel.getRangeAt(0);
              const fragment = range.extractContents();
              const tempDiv = document.createElement('div');
              tempDiv.appendChild(fragment);
              tempDiv.querySelectorAll('*').forEach(c => {
                c.style.color = '';
                c.style.textShadow = '';
                if (c.tagName === 'FONT') c.removeAttribute('color');
                if (c.tagName === 'SPAN' && (!c.getAttribute('style') || c.getAttribute('style').trim() === '')) {
                  const p = c.parentNode;
                  if (p) { while (c.firstChild) p.insertBefore(c.firstChild, c); p.removeChild(c); }
                }
              });
              let toInsert;
              if (targetVal) {
                const span = document.createElement('span');
                span.style.color = targetVal;
                if (targetVal.toLowerCase() === '#ffffff' || targetVal.toLowerCase() === 'white' || targetVal.toLowerCase() === '#f8fafc' || targetVal.toLowerCase() === '#fafafa') {
                  span.style.textShadow = '0 1px 3px rgba(0,0,0,0.9), 0 0 2px #000';
                }
                while (tempDiv.firstChild) span.appendChild(tempDiv.firstChild);
                toInsert = span;
              } else {
                const frag = document.createDocumentFragment();
                while (tempDiv.firstChild) frag.appendChild(tempDiv.firstChild);
                toInsert = frag;
              }
              range.insertNode(toInsert);
              const newRange = document.createRange();
              newRange.selectNodeContents(toInsert);
              sel.removeAllRanges();
              sel.addRange(newRange);
              this.savedTextRange = newRange.cloneRange();
            } catch (err) {
              document.execCommand('foreColor', false, targetVal);
            }
          } else if (cmd === 'fontName' || cmd === 'fontFamily') {
            try {
              const range = sel.getRangeAt(0);
              const span = document.createElement('span');
              span.style.fontFamily = value;
              span.appendChild(range.extractContents());
              range.insertNode(span);
              const newRange = document.createRange();
              newRange.selectNodeContents(span);
              sel.removeAllRanges();
              sel.addRange(newRange);
              this.savedTextRange = newRange.cloneRange();
            } catch (err) {
              console.warn('fontFamily error:', err);
            }
          } else if (cmd === 'justifyLeft' || cmd === 'justifyCenter' || cmd === 'justifyRight') {
            const align = cmd === 'justifyCenter' ? 'center' : (cmd === 'justifyRight' ? 'right' : 'left');
            textSpan.style.textAlign = align;
            this.mindmap.updateNode(selectedNode.id, { textAlign: align });
          } else {
            document.execCommand(cmd, false, value);
          }

          if (!wasEditable) textSpan.contentEditable = 'false';

          const cleanHTML = this.renderer.getNodeTextHTML(textSpan);
          this.mindmap.updateNode(selectedNode.id, { text: cleanHTML });
          
          if (sel.rangeCount > 0) {
            this.savedTextRange = sel.getRangeAt(0).cloneRange();
          }
          if (!hasSelection) {
            this.renderMap();
          }
        } else {
          if (cmd === 'hiliteColor') {
            this.mindmap.updateNode(selectedNode.id, { highlightColor: (value === 'none' || !value) ? null : value });
          } else if (cmd === 'foreColor') {
            this.mindmap.updateNode(selectedNode.id, { textColor: (value === 'inherit' || !value) ? null : value });
          } else if (cmd === 'bold') {
            const isBold = selectedNode.fontWeight === 'bold';
            this.mindmap.updateNode(selectedNode.id, { fontWeight: isBold ? 'normal' : 'bold' });
          } else if (cmd === 'italic') {
            const isItalic = selectedNode.fontStyle === 'italic';
            this.mindmap.updateNode(selectedNode.id, { fontStyle: isItalic ? 'normal' : 'italic' });
          } else if (cmd === 'underline') {
            const isUnderline = selectedNode.textDecoration === 'underline';
            this.mindmap.updateNode(selectedNode.id, { textDecoration: isUnderline ? 'none' : 'underline' });
          } else if (cmd === 'fontName') {
            this.mindmap.updateNode(selectedNode.id, { fontFamily: value });
          } else if (cmd === 'justifyLeft' || cmd === 'justifyCenter' || cmd === 'justifyRight') {
            const align = cmd === 'justifyCenter' ? 'center' : (cmd === 'justifyRight' ? 'right' : 'left');
            this.mindmap.updateNode(selectedNode.id, { textAlign: align });
          }
          this.renderMap();
        }
        this.updateFormattingBar(selectedNode.id);
      } finally {
        setTimeout(() => { isApplying = false; }, 50);
      }
    };

    const saveTextSelectionOnMousedown = (el) => {
      if (!el) return;
      el.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.rangeCount > 0) {
          this.savedTextRange = sel.getRangeAt(0).cloneRange();
        }
      });
    };

    saveTextSelectionOnMousedown($('#fmt-font-family'));
    saveTextSelectionOnMousedown($('#fmt-font-size'));

    $('#fmt-font-family')?.addEventListener('change', (e) => {
      e.stopPropagation();
      applyFormatCommand('fontName', e.target.value);
    });

    $('#fmt-font-size')?.addEventListener('change', (e) => {
      e.stopPropagation();
      applyFormatCommand('fontSize', e.target.value);
    });

    $('#fmt-font-grow')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('#fmt-font-grow')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const current = parseInt($('#fmt-font-size')?.value || 14);
      const next = Math.min(36, current + 2);
      applyFormatCommand('fontSize', String(next));
    });

    $('#fmt-font-shrink')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('#fmt-font-shrink')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const current = parseInt($('#fmt-font-size')?.value || 14);
      const next = Math.max(10, current - 2);
      applyFormatCommand('fontSize', String(next));
    });

    $('#fmt-bold')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('#fmt-bold')?.addEventListener('click', (e) => { e.stopPropagation(); applyFormatCommand('bold'); });
    
    $('#fmt-italic')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('#fmt-italic')?.addEventListener('click', (e) => { e.stopPropagation(); applyFormatCommand('italic'); });

    $('#fmt-underline')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('#fmt-underline')?.addEventListener('click', (e) => { e.stopPropagation(); applyFormatCommand('underline'); });

    $('#fmt-strike')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('#fmt-strike')?.addEventListener('click', (e) => { e.stopPropagation(); applyFormatCommand('strikeThrough'); });

    $('#fmt-subscript')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('#fmt-subscript')?.addEventListener('click', (e) => { e.stopPropagation(); applyFormatCommand('subscript'); });

    $('#fmt-superscript')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('#fmt-superscript')?.addEventListener('click', (e) => { e.stopPropagation(); applyFormatCommand('superscript'); });

    $('#fmt-align-left')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('#fmt-align-left')?.addEventListener('click', (e) => { e.stopPropagation(); applyFormatCommand('justifyLeft'); });
    $('#fmt-align-center')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('#fmt-align-center')?.addEventListener('click', (e) => { e.stopPropagation(); applyFormatCommand('justifyCenter'); });
    $('#fmt-align-right')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('#fmt-align-right')?.addEventListener('click', (e) => { e.stopPropagation(); applyFormatCommand('justifyRight'); });
    $('#fmt-clear')?.addEventListener('click', (e) => { e.stopPropagation(); applyFormatCommand('removeFormat'); });

    const hlBtn = $('#fmt-highlight-btn');
    const hlPalette = $('#fmt-highlight-palette');
    hlBtn?.addEventListener('mousedown', (e) => e.preventDefault());
    hlBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      hlPalette?.classList.toggle('hidden');
      $('#fmt-color-palette')?.classList.add('hidden');
    });

    hlPalette?.querySelectorAll('.palette-swatch').forEach(swatch => {
      swatch.addEventListener('mousedown', (e) => e.preventDefault());
      swatch.addEventListener('click', (e) => {
        e.stopPropagation();
        const hlColor = swatch.dataset.highlight;
        applyFormatCommand('hiliteColor', hlColor);
        hlPalette.classList.add('hidden');
      });
    });

    const colorBtn = $('#fmt-color-btn');
    const colorPalette = $('#fmt-color-palette');
    colorBtn?.addEventListener('mousedown', (e) => e.preventDefault());
    colorBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      colorPalette?.classList.toggle('hidden');
      hlPalette?.classList.add('hidden');
    });

    colorPalette?.querySelectorAll('.palette-swatch').forEach(swatch => {
      swatch.addEventListener('mousedown', (e) => e.preventDefault());
      swatch.addEventListener('click', (e) => {
        e.stopPropagation();
        const tColor = swatch.dataset.color;
        applyFormatCommand('foreColor', tColor);
        colorPalette.classList.add('hidden');
      });
    });

    const checkTextSelection = () => {
      const sel = window.getSelection();
      const bar = $('#node-formatting-bar');
      if (sel && !sel.isCollapsed && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const container = range.commonAncestorContainer;
        const nodeTextEl = container.nodeType === 3 ? container.parentNode.closest('.node-text') : container.closest('.node-text');
        if (nodeTextEl) {
          if ([...nodeTextEl.querySelectorAll('[data-cite]')].some(el => range.intersectsNode(el))) {
            this.savedTextRange = null;
            bar?.classList.add('hidden');
            return;
          }
          const nodeEl = nodeTextEl.closest('.mindmap-node');
          if (nodeEl) {
            this.savedTextRange = range.cloneRange();
            setFontSizeOption($('#fmt-font-size'), getFontSizeAt(range));
            const rect = range.getBoundingClientRect();
            if (bar) {
              bar.style.left = `${Math.max(10, rect.left + rect.width / 2 - 200)}px`;
              bar.style.top = `${Math.max(88, rect.top - 52)}px`;
              bar.classList.remove('hidden');
              this.clampToViewport(bar);
            }
            return;
          }
        }
      }
      if (bar && !this.mindmap.getSelectedNode() && !this.savedTextRange) {
        bar.classList.add('hidden');
      }
    };

    let lastTouchTime = 0;
    const handleSelectionEnd = (e) => {
      const now = Date.now();
      if (e.type === 'touchend') {
        lastTouchTime = now;
      } else if (e.type === 'mouseup' && lastTouchTime && now - lastTouchTime < 500) {
        return; // Ignore duplicated mouseup after touchend on touch devices
      }
      checkTextSelection();
    };

    document.addEventListener('mouseup', handleSelectionEnd);
    document.addEventListener('touchend', handleSelectionEnd);

    // ESC key listener to exit text selection & formatting mode cleanly
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.savedTextRange = null;
        try { window.getSelection().removeAllRanges(); } catch (err) {}
        this.hideAllContextBoxes();
      }
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('#fmt-highlight-palette') && !e.target.closest('#fmt-highlight-btn')) {
        hlPalette?.classList.add('hidden');
      }
      if (!e.target.closest('#fmt-color-palette') && !e.target.closest('#fmt-color-btn')) {
        colorPalette?.classList.add('hidden');
      }
    });

    // Global image paste listener on Canvas & Nodes (Ctrl+V image)
    document.addEventListener('paste', async (e) => {
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.id === 'right-editor-content' || activeEl.closest('#right-editor-panel') || activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)) {
        return; // Skip if user is typing in an input, textarea, or right editor panel
      }

      if (e.defaultPrevented || !e.clipboardData || activeEl?.closest('dialog,select')) return;
      const video = videoFile(e.clipboardData.files);
      const videoNode = video && (this.mindmap.getSelectedNode() || this.mindmap.root);
      if (videoNode) {
        e.preventDefault();
        this.openRightEditorPanel(videoNode.id);
        const end = document.createRange();
        end.selectNodeContents($('#right-editor-content'));
        end.collapse(false);
        await this.videos.insert(video, end);
        return;
      }
      const files = this.clipboardImages(e);
      const copied = readEditorClipboardImage(e.clipboardData);
      const html = clipboardHTML(e.clipboardData);
      // An outline cannot hold tables and pictures, so put such a document in the node.
      if (!copied && !/data-mf-branch|mso-list|<(?:ol|ul)\b/i.test(html) && this.mindmap.getSelectedNode() &&
          (!files.length || e.clipboardData.getData('text/plain').trim()) && hasDocumentMedia(html)) {
        e.preventDefault();
        this.openRightEditorPanel(this.mindmap.getSelectedNode().id);
        const field = $('#right-editor-content');
        const end = document.createRange();
        end.selectNodeContents(field);
        end.collapse(false);
        await this.insertEditorDocument(e.clipboardData, html, end, field.hasChildNodes());
        return;
      }
      if (!copied && (!files.length || /mso-list|MsoNormal|<(?:ol|ul)\b/i.test(html)) &&
          this.outline.paste(this.mindmap.getSelectedNode(), e.clipboardData.getData('text/plain'), html)) {
        e.preventDefault();
        return;
      }
      if (!copied && !files.length) return;
      e.preventDefault();
      const target = this.mindmap.getSelectedNode() || this.mindmap.root;
      if (!target) return;
      this.openRightEditorPanel(target.id);
      const field = $('#right-editor-content');
      const end = document.createRange();
      end.selectNodeContents(field);
      end.collapse(false);
      if (copied) this.insertEditorImageSources(field, end, [copied]);
      else await this.insertEditorImages(files, end);

    });
  }

  setupLineMenuListeners() {
    // Legacy alias redirecting to line context box
  }

  setupLineContextBoxListeners() {
    const box = $('#line-context-box');
    if (!box) return;

    $('#line-box-close')?.addEventListener('click', () => {
      box.classList.add('hidden');
      this.clearLineSelection();
    });

    const bindLineStyle = (selector, setting, property, readValue) => {
      const buttons = box.querySelectorAll(selector);
      for (const button of buttons) {
        button.addEventListener('click', () => {
          for (const other of buttons) other.classList.toggle('active', other === button);
          const value = readValue(button.dataset);
          if (this.selectedConnectionId) {
            this.updateSelectedConnection({ [property]: value });
          } else if (this.selectedLineChildId) {
            this.mindmap.updateNode(this.selectedLineChildId, { [property]: value });
          } else if (this.allLinesSelected) {
            this.mindmap.setAllLineStyles({ [setting]: value });
          }
          this.renderMap();
        });
      }
    };
    bindLineStyle('.line-val-btn[data-width]', 'width', 'lineWidth', ({ width }) => Number(width));
    bindLineStyle('.line-val-btn[data-opacity]', 'opacity', 'lineOpacity', ({ opacity }) => Number(opacity));
    bindLineStyle('.line-val-btn[data-dash]', 'dash', 'lineDash', ({ dash }) => dash);
    bindLineStyle('.line-swatch', 'color', 'lineColor', ({ lineColor }) => lineColor === 'inherit' ? null : lineColor);
    bindLineStyle('.line-arrow-val-btn', 'arrow', 'lineArrow', ({ arrow }) => arrow);

    const arrowInputs = box.querySelectorAll('[data-arrow-dimension]');
    const readArrowSize = () => {
      const selected = this.selectedConnectionId
        ? this.mindmap.connections.find(conn => conn.id === this.selectedConnectionId)
        : this.mindmap.findNode(this.selectedLineChildId);
      const current = resolveArrowSize(selected, this.mindmap.globalLineStyle);
      const values = {};
      for (const input of arrowInputs) {
        if (Number.isFinite(input.valueAsNumber)) values[input.dataset.arrowDimension] = input.valueAsNumber;
      }
      return resolveArrowSize(values, current);
    };
    for (const input of arrowInputs) {
      const { min, max } = ARROW_DIMENSIONS[input.dataset.arrowDimension];
      input.min = min;
      input.max = max;
      input.addEventListener('change', () => {
        const size = readArrowSize();
        if (this.selectedConnectionId) this.updateSelectedConnection(size);
        else if (this.selectedLineChildId) this.mindmap.updateNode(this.selectedLineChildId, size);
        else if (this.allLinesSelected) this.mindmap.setAllArrowSizes(size);
        this.showArrowSize(size);
      });
    }
    $('#btn-apply-arrow-size-all').addEventListener('click', () => {
      this.mindmap.setAllArrowSizes(readArrowSize());
      this.showArrowSize();
      showToast('Đã áp dụng kích thước cho tất cả mũi tên', 'success', 2000);
    });

    // Line Text / Label input
    const textInput = $('#line-text-input');
    if (textInput) {
      textInput.addEventListener('input', () => {
        const val = textInput.value;
        if (this.selectedConnectionId) {
          this.updateSelectedConnection({ lineText: val });
          this.renderMap();
        } else if (this.selectedLineChildId) {
          this.mindmap.updateNode(this.selectedLineChildId, { lineText: val });
          this.renderMap();
        }
      });
    }

    $('#btn-delete-line')?.addEventListener('click', () => {
      if (!this.deleteSelectedLine()) showToast('Vui lòng chọn 1 line cụ thể để tách node', 'info', 2000);
    });
  }

  // ==================== MODAL MANAGEMENT ====================

  setupCanvasBackgroundEditor(opener) {
    const modal = $('#canvas-background-modal');
    const preview = $('#background-preview-image');
    const fileInput = $('#background-image-input');
    const choose = $('#background-choose');
    const remove = $('#background-remove');
    const blur = $('#background-blur');
    const opacity = $('#background-opacity');
    const blurValue = $('#background-blur-value');
    const opacityValue = $('#background-opacity-value');
    const apply = $('#background-apply');
    const status = $('#background-status');
    let draft = null;
    let openingMapId = null;
    let imageRequest = 0;
    let loading = false;

    blur.max = String(BACKGROUND_MAX_BLUR);
    preview.addEventListener('error', () => {
      preview.hidden = true;
      status.textContent = this.i18n.t('background.error');
    });
    const renderDraft = () => {
      const settings = draft || BACKGROUND_DEFAULTS;
      updateBackgroundImage(preview, draft);
      blur.value = settings.blur;
      opacity.value = settings.opacity;
      blurValue.value = `${settings.blur} px`;
      opacityValue.value = `${settings.opacity}%`;
      blur.disabled = opacity.disabled = !draft;
      remove.hidden = !draft;
      apply.disabled = loading || (!draft && !this.mindmap.background);
    };

    choose.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      const request = ++imageRequest;
      loading = true;
      status.textContent = this.i18n.t('background.loading');
      renderDraft();

      try {
        const image = await compressImageFile(file, 1600, 0.8);
        if (!normalizeBackground({ image })) throw new Error('Invalid background image');
        const candidate = new Image();
        candidate.src = image;
        await candidate.decode();
        if (request !== imageRequest || !modal.classList.contains('open') || openingMapId !== this.currentMapId) return;
        draft = { ...(draft || BACKGROUND_DEFAULTS), image };
        status.textContent = '';
      } catch {
        if (request === imageRequest) status.textContent = this.i18n.t('background.error');
      } finally {
        if (request === imageRequest) {
          loading = false;
          renderDraft();
        }
      }
    });

    const updateSettings = () => {
      if (!draft) return;
      draft = { ...draft, blur: blur.valueAsNumber, opacity: opacity.valueAsNumber };
      renderDraft();
    };
    blur.addEventListener('input', updateSettings);
    opacity.addEventListener('input', updateSettings);

    remove.addEventListener('click', () => {
      imageRequest++;
      loading = false;
      status.textContent = '';
      draft = null;
      renderDraft();
      choose.focus();
    });

    apply.addEventListener('click', () => {
      if (openingMapId === this.currentMapId) this.mindmap.setBackground(draft);
      modal.classList.remove('open');
      opener.focus();
    });

    return () => {
      imageRequest++;
      loading = false;
      openingMapId = this.currentMapId;
      draft = this.mindmap.background;
      status.textContent = '';
      renderDraft();
      this.showModal('canvas-background-modal');
      choose.focus();
    };
  }

  setupModalListeners() {
    // Close modals on overlay click or close button
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.classList.remove('open');
      });
    });
    document.querySelectorAll('.modal-close-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        btn.closest('.modal-overlay').classList.remove('open');
      });
    });

    // Export options
    document.querySelectorAll('.export-option').forEach(opt => {
      opt.addEventListener('click', async () => {
        const buttons = document.querySelectorAll('.export-option');
        buttons.forEach(button => { button.disabled = true; });
        try {
          await this.handleExport(opt.dataset.format);
          opt.closest('.modal-overlay').classList.remove('open');
        } finally {
          buttons.forEach(button => { button.disabled = false; });
        }
      });
    });

    // AI generate
    $('#btn-ai-generate').addEventListener('click', () => this.handleAIGenerate());

    // AI save key
    $('#btn-save-api-key').addEventListener('click', () => {
      const key = $('#ai-api-key').value.trim();
      if (key) {
        this.ai.setApiKey(key);
        showToast(this.i18n.t('toast.saved'), 'success');
      }
    });
  }

  showModal(id) {
    this.drawing.setActive(false);
    const modal = $(`#${id}`);
    if (modal) modal.classList.add('open');
  }

  closeAllModals() {
    this.nodeDrawingEditor.close(false);
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('open'));
  }

  // ==================== PROPERTIES PANEL LISTENERS ====================

  setupPropertiesPanelListeners() {
    // Color picker
    document.querySelectorAll('.color-picker .color-swatch').forEach(swatch => {
      swatch.addEventListener('click', () => {
        this.hideContextMenu();
        const color = swatch.dataset.color || null;
        const selected = this.mindmap.getSelectedNode();
        if (selected) {
          this.updateSelectedNodes({ color });
          this.updatePropertiesPanel(selected.id);
        }
      });
    });

    document.querySelectorAll('#context-border-picker .border-option').forEach(option => {
      option.addEventListener('click', () => {
        this.hideContextMenu();
        const selected = this.mindmap.getSelectedNode();
        if (!selected) return;
        // The first button, or picking the border the node already has, brings back the default look.
        const { border } = option.dataset;
        this.updateSelectedNodes({ borderStyle: selected.borderStyle === border ? null : border || null });
      });
    });

    // Icon picker
    document.querySelectorAll('.icon-option[data-icon="🦋"]').forEach(opt => showNodeIcon(opt, '🦋'));
    document.querySelectorAll('#icon-picker .icon-option').forEach(opt => {
      opt.addEventListener('click', () => {
        const icon = opt.dataset.icon;
        const selected = this.mindmap.getSelectedNode();
        if (selected) {
          this.updateSelectedNodes({ icon });
        }
      });
    });
    document.querySelectorAll('#context-icon-picker .icon-option').forEach(opt => {
      opt.addEventListener('click', () => {
        this.hideContextMenu();
        const selected = this.mindmap.getSelectedNode();
        if (!selected) return;
        // Picking the icon the node already has takes it off.
        this.updateSelectedNodes({ icon: selected.icon === opt.dataset.icon ? '' : opt.dataset.icon });
        this.updatePropertiesPanel(selected.id);
      });
    });

    const notesEl = $('#node-notes');
    let pendingNotes = null;
    let notesTimer = null;
    const saveNotes = () => {
      clearTimeout(notesTimer);
      const edit = pendingNotes;
      pendingNotes = null;
      if (edit && edit.mapId === this.currentMapId && edit.mindmap === this.mindmap) {
        edit.mindmap.updateNode(edit.nodeId, { notes: edit.notes });
      }
    };
    notesEl.addEventListener('input', () => {
      const nodeId = notesEl.dataset.nodeId;
      if (!nodeId) return;
      if (pendingNotes && (pendingNotes.nodeId !== nodeId || pendingNotes.mapId !== this.currentMapId)) saveNotes();
      pendingNotes = { mapId: this.currentMapId, mindmap: this.mindmap, nodeId, notes: notesEl.value };
      clearTimeout(notesTimer);
      notesTimer = setTimeout(saveNotes, 500);
    });
    notesEl.addEventListener('blur', saveNotes);

    $('#props-add-image').addEventListener('click', () => {
      const node = this.mindmap.getSelectedNode();
      if (node) this.triggerImageUpload(node.id);
    });
    $('#props-add-math').addEventListener('click', () => {
      const node = this.mindmap.getSelectedNode();
      if (node) this.mathEditor.open(node.id);
    });
    $('#props-collapse').addEventListener('click', () => {
      const node = this.mindmap.getSelectedNode();
      if (node) this.mindmap.toggleCollapse(node.id);
    });

    // Close properties panel
    $('#btn-close-props').addEventListener('click', () => this.hidePropertiesPanel());

  }

  // ==================== CONTEXT MENU LISTENERS ====================

  setupContextMenuListeners() {
    const menu = $('#context-menu');

    menu.querySelectorAll('.dropdown-item').forEach(item => {
      item.addEventListener('click', () => {
        const action = item.dataset.action;
        this.hideContextMenu();

        const selected = this.mindmap.getSelectedNode();
        if (!selected && action !== 'paste') return;

        switch (action) {
          case 'addChild': {
            const newNode = this.mindmap.addChild(selected.id);
            this.editNewNode(newNode);
            break;
          }
          case 'addSibling':
            this.addSiblingToSelection();
            break;
          case 'connect':
            if (selected) {
              this.connectingSourceNodeId = selected.id;
              this.connectMode = 'reparent';
              const el = this.renderer.nodeElements.get(selected.id);
              if (el) el.classList.add('connecting-source');
              showToast('🔗 Đang ở chế độ Nối Node: Click chọn Node mục tiêu để nối line!', 'info', 3500);
            }
            break;
          case 'freeline':
            if (selected) {
              this.connectingSourceNodeId = selected.id;
              this.connectMode = 'freeline';
              const el = this.renderer.nodeElements.get(selected.id);
              if (el) el.classList.add('connecting-source');
              showToast('↗️ Đang ở chế độ Vẽ Line tự do: Click chọn Node mục tiêu để kết nối!', 'info', 3500);
            }
            break;
          case 'note':
            if (selected) this.editNote(selected.id);
            break;
          case 'edit':
            this.startEditing(selected?.id);
            break;
          case 'delete':
            if (this.deleteSelectedGroup()) return;
            if (selected.id === this.mindmap.root?.id) {
              showToast(this.i18n.t('toast.cannotDeleteRoot'), 'error');
              return;
            }
            const parent = this.mindmap.getParent(selected.id);
            this.mindmap.deleteNode(selected.id);
            if (parent) this.mindmap.selectNode(parent.id);
            showToast(this.i18n.t('toast.deleted'), 'info', 2000);
            break;
          case 'citedBy':
            this.citedBy.open(selected.id);
            break;
          case 'properties':
            this.showPropertiesPanel();
            break;
          case 'copy':
            this.copySelectedBranch();
            break;
          case 'copyFormulas':
            this.storage.setPreference('copyFormulas', this.formulasAsLatex() ? 'picture' : 'latex');
            this.showFormulaCopyChoice();
            showToast(this.i18n.t(this.formulasAsLatex() ? 'toast.formulasLatex' : 'toast.formulasPicture'), 'info', 4000);
            break;
          case 'cut':
            this.cutSelectedBranch();
            break;
          case 'paste-outline':
            this.outline.read(selected);
            break;
          case 'paste':
            this.outline.pasteLast(selected);
            break;
          case 'aiExpand':
            this.handleAIExpand(selected);
            break;
          case 'autofitNode':
            if (selected) {
              this.autofitNode(selected.id);
            }
            break;
          case 'layoutBranch':
            this.autoLayoutSelection();
            break;
          case 'layoutLevel':
            this.autoLayoutSelection(true);
            break;
        }
      });
    });

    // Close context menu on any click outside
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#context-menu')) {
        this.hideContextMenu();
      }
    });
  }

  // ==================== CANVAS CLICK ====================

  setupCanvasClickListener() {
    const deselectAndExitNode = (e) => {
      if (e && e.target && e.target.closest && e.target.closest('.mindmap-node')) return;
      // The clicks of a double click on a line have selected it already.
      if (e?.target?.closest?.('.connector-path, .connector-hit-area, .free-connector-path, .free-connector-hit-area, .connector-label-group')) return;
      // Missing a node while picking several must not lose the others.
      if (e && addsToSelection(e) && this.mindmap?.hasGroupSelection()) return;

      this.deselectNodes();
      this.hideAllContextBoxes();
    };

    $('#mindmap-canvas')?.addEventListener('click', deselectAndExitNode);
    $('#mindmap-canvas')?.addEventListener('dblclick', deselectAndExitNode);
    $('#canvas-transform')?.addEventListener('click', deselectAndExitNode);
    $('#canvas-transform')?.addEventListener('dblclick', deselectAndExitNode);

    document.addEventListener('click', (e) => {
      if (e.target.closest('#mindmap-canvas') && !e.target.closest('.mindmap-node')) {
        deselectAndExitNode(e);
      }
      if (!e.target.closest('#line-context-box') && !e.target.closest('#btn-select-all-lines') && !e.target.closest('.connector-path')) {
        $('#line-context-box')?.classList.add('hidden');
      }
      if (!e.target.closest('#node-formatting-bar') && !e.target.closest('.mindmap-node')) {
        $('#node-formatting-bar')?.classList.add('hidden');
      }
      if (!e.target.closest('#context-menu')) {
        this.hideContextMenu();
      }
    });

    document.addEventListener('dblclick', (e) => {
      if (e.target.closest('#mindmap-canvas') && !e.target.closest('.mindmap-node')) {
        deselectAndExitNode(e);
      }
    });

    $('#mindmap-canvas')?.addEventListener('contextmenu', (e) => {
      if (!e.target.closest('.mindmap-node')) {
        e.preventDefault();
        this.hideAllContextBoxes();
      }
    });
  }

  // ==================== AUTOSAVE LISTENER ====================

  setupAutoSaveListener() {
    document.addEventListener('mindflow:autosaved', ({ detail }) => {
      if (detail.mapId === this.currentMapId) this.setUnsavedLocally(false);
    });
  }


  // ==================== SAVE / LOAD ====================

  async saveCurrentMap(showToastMessage = true, syncDrive = showToastMessage) {
    if (showToastMessage && this.editingRightNodeId) await this.applyRightEditorToNode();
    if (!this.mindmap) return;
    if (!this.currentMapId) {
      this.currentMapId = generateId();
    }

    this.currentMapName = $('#map-name')?.value?.trim() || this.i18n.t('map.untitled');
    const saved = this.storage.saveMap(this.currentMapId, {
      id: this.currentMapId,
      name: this.currentMapName,
      tree: this.mindmap.toJSON(),
    });
    this.setUnsavedLocally(!saved);
    this.storage.setPreference('lastMapId', this.currentMapId);
    if (showToastMessage) {
      showToast('💾 Đã lưu thành công sơ đồ vào hệ thống!', 'success', 2500);
    }

    if (syncDrive && this.gdrive.isConnected()) {
      await this.handleGDriveSave();
    } else if (syncDrive && showToastMessage && (this.gdrive.needsReconnect || this.gdrive.getMapLink(this.currentMapId).fileId)) {
      // Explicit Save on an existing Drive map can renew OAuth. Name blur and timers never do.
      if (this.gdrive.hasClientId() && this.gdrive.getMapLink(this.currentMapId).fileId) {
        await this.handleGDriveSave();
      } else {
        showToast(this.i18n.t(this.gdrive.hasClientId() ? 'gdrive.expired' : 'gdrive.manualExpired'), 'info', 5000);
      }
    }
  }

  setupGlobalPasteSanitizer() {
    document.addEventListener('paste', (e) => {
      const target = e.target;
      if (target && (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
        const textData = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
        if (textData && (textData.includes('katex') || textData.includes('<div class="katex'))) {
          e.preventDefault();
          const cleaned = textData.replace(/<div class="katex-rendered[^"]*">[\s\S]*?<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>[\s\S]*?<\/div>/gi, '$1')
                                  .replace(/<span class="katex-display">[\s\S]*?<\/span>/gi, '')
                                  .replace(/<span class="katex">[\s\S]*?<\/span>/gi, '')
                                  .replace(/<div class="katex-rendered[^"]*">[\s\S]*?<\/div>/gi, '');
          if (document.queryCommandSupported('insertText')) {
            document.execCommand('insertText', false, cleaned);
          } else {
            const sel = window.getSelection();
            if (sel && sel.rangeCount) {
              const range = sel.getRangeAt(0);
              range.deleteContents();
              range.insertNode(document.createTextNode(cleaned));
            }
          }
        }
      }
    });
  }

  triggerImageUpload(targetNodeId = null) {
    const node = targetNodeId ? this.mindmap.findNode(targetNodeId) : (this.mindmap.getSelectedNode() || this.mindmap.root);
    if (!node) {
      showToast('Vui lòng chọn Node để chèn hình ảnh!', 'warning', 2500);
      return;
    }

    if (this.editingRightNodeId !== node.id) this.openRightEditorPanel(node.id);
    $('#right-image-input').click();
  }

  async showOpenMapModal() {
    try {
      this.hideAllContextBoxes();
      const mapList = await this.storage.getMapListAsync();
      const listEl = $('#map-list');
      if (!listEl) return;
      listEl.innerHTML = '';

      if (!mapList || mapList.length === 0) {
        listEl.innerHTML = `<div class="map-list-empty" data-i18n="map.empty">${this.i18n.t('map.empty')}</div>`;
      } else {
        mapList.forEach(map => {
          const dateStr = map.updatedAt ? new Date(map.updatedAt).toLocaleString() : '';
          const isActive = map.id === this.currentMapId;
          const item = document.createElement('div');
          item.className = `map-list-item ${isActive ? 'active-map' : ''}`;
          item.style.cursor = 'pointer';
          item.innerHTML = `
            <div class="map-info">
              <div class="map-name"><span></span> ${isActive ? '<span class="active-badge">● Đang mở</span>' : ''}</div>
              <div class="map-date">${dateStr}</div>
            </div>
            <div class="map-actions">
              <button class="toolbar-btn btn-delete-map" title="${this.i18n.t('map.delete')}" style="width: 28px; height: 28px; color: #EF4444;">
                <svg viewBox="0 0 24 24" style="width: 14px; height: 14px;"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
              </button>
            </div>
          `;

          // A name can come from someone else's file.
          item.querySelector('.map-name span').textContent = map.name || this.i18n.t('map.untitled');

          item.addEventListener('click', async (e) => {
            if (e.target.closest('.btn-delete-map')) return;
            this.closeAllModals();
            await this.loadMapById(map.id);
          });

          const delBtn = item.querySelector('.btn-delete-map');
          delBtn.addEventListener('mousedown', (e) => {
            e.stopPropagation();
          });
          delBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            e.stopImmediatePropagation();
            e.preventDefault();
            const targetName = map.name || 'sơ đồ này';
            if (confirm(`Bạn có chắc chắn muốn xóa vĩnh viễn sơ đồ "${targetName}" khỏi hệ thống không?`)) {
              const isDeletingCurrent = (map.id === this.currentMapId);
              this.storage.deleteMap(map.id);
              if (isDeletingCurrent) {
                this.currentMapId = null;
                const remainingMaps = await this.storage.getMapListAsync();
                if (remainingMaps.length > 0) {
                  await this.loadMapById(remainingMaps[0].id);
                } else {
                  this.createNewMap();
                }
              }
              this.removeUnusedVideos();
              this.showOpenMapModal();
              showToast('🗑️ Đã xóa vĩnh viễn sơ đồ khỏi hệ thống!', 'info', 2500);
            }
          });

          listEl.appendChild(item);
        });
      }

      this.showModal('open-modal');
    } catch (err) {
      console.error('Failed to show open map modal:', err);
      showToast('Có lỗi khi mở danh sách sơ đồ: ' + err.message, 'error', 3000);
    }
  }

  removeUnusedVideos() {
    this.storage.getMapListAsync()
      .then(list => Promise.all(list.map(map => this.storage.loadMapAsync(map.id))))
      .then(maps => dropUnusedVideos([...maps, this.mindmap.toJSON()]))
      .catch(error => console.warn('Unused videos were kept:', error));
  }

  async loadMapById(id) {
    try {
      if (this.currentMapId && this.currentMapId !== id && this.mindmap && this.mindmap.root) {
        try { this.saveCurrentMap(false); } catch (e) {}
      }

      const mapData = (await this.storage.loadMapAsync(id)) || this.storage.loadMap(id);
      if (!mapData) {
        showToast('Không tìm thấy dữ liệu bản đồ!', 'error', 3000);
        return;
      }

      const treeData = mapData.tree || mapData;
      this.currentMapId = id;
      this.currentMapName = mapData.name || (treeData && treeData.name) || this.i18n.t('map.untitled');

      const loadOk = this.mindmap.fromJSON(treeData);
      if (!loadOk) {
        showToast('Không thể nạp dữ liệu sơ đồ!', 'error', 3000);
        return;
      }

      if (this.mindmap.root) {
        this.mindmap.selectNode(this.mindmap.root.id);
      } else {
        this.mindmap.selectNode(null);
      }

      this.nodeEditorHistories?.clear();
      this.history.init(this.mindmap.toJSON());
      this.storage.setPreference('lastMapId', this.currentMapId);
      if ($('#map-name')) $('#map-name').value = this.currentMapName;
      this.renderMap();
      setTimeout(() => this.centerView(), 100);
      showToast(`✅ Đã chuyển sang bản đồ "${this.currentMapName}"`, 'success', 2000);
    } catch (error) {
      console.error('Failed in loadMapById:', error);
      showToast('Có lỗi khi chuyển bản đồ: ' + error.message, 'error', 3000);
    }
  }

  // ==================== EXPORT / IMPORT ====================

  async handleExport(format) {
    if (!this.mindmap.root) return;

    const name = this.currentMapName || 'mindmap';
    try {
      switch (format) {
        case 'png':
        case 'pdf':
        case 'svg':
          await this.exporter.exportVisual(format, $('#canvas-transform'), $('#svg-connectors'),
            name + '.' + format, this.mindmap.background);
          break;
        case 'json':
          await this.exporter.exportJSON(this.mindmap.toJSON(true), name, `${name}.json`);
          break;
        case 'mindflow':
          await this.exporter.exportCompressed(this.mindmap.toJSON(true), name, `${name}.mindflow`);
          break;
        case 'markdown':
          this.exporter.exportMarkdown(this.rootsByHeight(), `${name}.md`,
            node => this.childrenByHeight(node));
          break;
      }
      showToast(this.i18n.t('toast.exported'), 'success');
      if (['json', 'mindflow'].includes(format) && videoIds(this.mindmap.toJSON()).some(id => !hasVideo(id))) {
        showToast(this.i18n.t('video.missing'), 'error', 7000);
      }
    } catch (e) {
      const visual = ['png', 'pdf', 'svg'].includes(format);
      showToast(e.code === 'VIDEO_TOO_HEAVY' ? this.i18n.t('video.large').replace('{n}', MAX_MAP_MB)
        : this.i18n.t(visual ? 'export.failed' : 'toast.error'), 'error', 5500);
      console.error('Export failed:', e);
    }
  }

  async applyImportedResult(result) {
    if (!result || !result.tree) {
      throw new Error('Dữ liệu sơ đồ rỗng hoặc không đúng cấu trúc.');
    }

    this.openMapData(generateId(), result.name, result.tree);
    showToast(`📥 Đã nhập thành công sơ đồ: "${this.currentMapName}"`, 'success', 2500);
    return true;
  }

  /** Show a map under the given local ID and store it in this browser. */
  openMapData(mapId, name, tree) {
    if (this.currentMapId && this.currentMapId !== mapId && this.mindmap && this.mindmap.root) {
      try { this.saveCurrentMap(false); } catch (e) {}
    }

    // Load first: a broken file must not leave the previous map under this file's ID.
    if (!this.mindmap.fromJSON(tree)) {
      throw new Error('Không thể nạp cấu trúc sơ đồ vào MindMap.');
    }
    this.currentMapId = mapId;
    this.currentMapName = name || this.i18n.t('map.untitled');
    if ($('#map-name')) $('#map-name').value = this.currentMapName;

    if (this.mindmap.root) {
      this.mindmap.selectNode(this.mindmap.root.id);
    }
    this.nodeEditorHistories?.clear();
    this.history.init(this.mindmap.toJSON());

    // Immediately persist imported map to storage & database
    this.saveCurrentMap(false);

    this.renderMap();
    setTimeout(() => this.centerView(), 100);
  }

  async handleImport() {
    try {
      const result = await this.importer.openFileDialog('.mindflow,.json,.md,.txt,.gz', (pct, msg) => {
        showToast(`⏳ [${pct}%] ${msg}`, 'info', 1500);
      });
      if (result) {
        await this.applyImportedResult(result);
      }
    } catch (e) {
      showToast(e.message || this.i18n.t('toast.error'), 'error', 3500);
      console.error('Import failed:', e);
    }
  }

  setupFileDropListener() {
    window.addEventListener('dragover', (e) => {
      if (e.dataTransfer && e.dataTransfer.types && Array.from(e.dataTransfer.types).includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });

    window.addEventListener('drop', async (e) => {
      if (e.target && e.target.closest && (e.target.closest('#right-editor-panel') || e.target.closest('#right-images-gallery'))) {
        return;
      }

      const files = e.dataTransfer ? e.dataTransfer.files : [];
      if (!files || files.length === 0) return;

      const file = files[0];
      const ext = file.name.split('.').pop().toLowerCase();
      const mindmapExts = ['mindflow', 'json', 'md', 'txt', 'gz'];

      if (mindmapExts.includes(ext) || file.type.includes('json') || file.type.includes('markdown') || file.type.includes('text')) {
        e.preventDefault();
        e.stopPropagation();
        try {
          showToast(`⏳ Đang đọc file sơ đồ: ${file.name}...`, 'info', 2000);
          const result = await this.importer.parseFile(file, (pct, msg) => {
            showToast(`⏳ [${pct}%] ${msg}`, 'info', 1500);
          });
          if (result) {
            await this.applyImportedResult(result);
          }
        } catch (err) {
          showToast(err.message || 'Lỗi khi nhập file', 'error', 3500);
          console.error('Drag drop import failed:', err);
        }
      }
    });
  }

  // ==================== AI ====================

  showAIModal() {
    const keyInput = $('#ai-api-key');
    if (this.ai.hasApiKey()) {
      keyInput.value = '••••••••••••••••';
    }
    $('#ai-status').textContent = '';
    this.showModal('ai-modal');
  }

  async handleAIGenerate() {
    const prompt = $('#ai-prompt').value.trim();
    if (!prompt) return;

    if (!this.ai.hasApiKey()) {
      const key = $('#ai-api-key').value.trim();
      if (key && key !== '••••••••••••••••') {
        this.ai.setApiKey(key);
      } else {
        showToast(this.i18n.t('ai.noKey'), 'error');
        return;
      }
    }

    const statusEl = $('#ai-status');
    const btnGenerate = $('#btn-ai-generate');
    statusEl.textContent = this.i18n.t('ai.generating');
    statusEl.style.color = 'var(--color-primary)';
    btnGenerate.disabled = true;

    try {
      const treeData = await this.ai.generateMindmap(prompt);
      if (treeData) {
        this.currentMapId = generateId();
        this.currentMapName = treeData.text || prompt.substring(0, 30);
        this.mindmap.fromJSON(treeData);
        this.mindmap._rebuildNodeMap();

        // Ensure all nodes have IDs
        this.mindmap._traverseTree(this.mindmap.root, (node) => {
          if (!node.id) node.id = generateId();
          if (!node.children) node.children = [];
          if (node.collapsed === undefined) node.collapsed = false;
          if (node.notes === undefined) node.notes = '';
          if (node.x === undefined) { node.x = 0; node.y = 0; }
          if (node.width === undefined) { node.width = 0; node.height = 0; }
        });
        this.mindmap._rebuildNodeMap();

        if (this.mindmap.root) {
          this.mindmap.selectNode(this.mindmap.root.id);
        }

        this.nodeEditorHistories?.clear();
        this.history.init(this.mindmap.toJSON());
        this.storage.setPreference('lastMapId', this.currentMapId);
        $('#map-name').value = this.currentMapName;
        this.renderMap();
        setTimeout(() => this.centerView(), 100);

        this.closeAllModals();
        showToast(this.i18n.t('toast.imported'), 'success');
      }
    } catch (e) {
      statusEl.textContent = e.message || this.i18n.t('ai.error');
      statusEl.style.color = '#EF4444';
      console.error('AI generation failed:', e);
    } finally {
      btnGenerate.disabled = false;
    }
  }

  async handleAIExpand(node) {
    if (!node) return;

    if (!this.ai.hasApiKey()) {
      showToast(this.i18n.t('ai.noKey'), 'error');
      this.showAIModal();
      return;
    }

    showToast(this.i18n.t('ai.generating'), 'info', 5000);

    try {
      const suggestions = await this.ai.expandNode(node.text, node.children || []);
      if (suggestions && suggestions.length > 0) {
        suggestions.forEach(s => {
          const newNode = this.mindmap.addChild(node.id, s.text);
          if (newNode) {
            this.mindmap.updateNode(newNode.id, {
              icon: s.icon || '',
              color: s.color || node.color
            });
          }
        });
        showToast(this.i18n.t('toast.pasted'), 'success');
      }
    } catch (e) {
      showToast(e.message || this.i18n.t('ai.error'), 'error');
      console.error('AI expand failed:', e);
    }
  }

  // ==================== GOOGLE DRIVE ====================

  showGDriveModal() {
    this.renderDriveOrigins();
    $('#gdrive-access-token').value = '';
    const clientIdInput = $('#gdrive-client-id');
    clientIdInput.value = this.gdrive.clientId;

    this.updateGDriveUI();

    // Attach button listeners inside modal
    const btnAuth = $('#btn-gdrive-auth');
    if (btnAuth && !btnAuth._hasDriveListener) {
      btnAuth._hasDriveListener = true;
      btnAuth.addEventListener('click', () => this.handleGDriveAuth());
    }

    const btnSaveClientId = $('#btn-save-gdrive-client-id');
    if (btnSaveClientId && !btnSaveClientId._hasDriveListener) {
      btnSaveClientId._hasDriveListener = true;
      btnSaveClientId.addEventListener('click', () => {
        try {
          this.gdrive.setClientId(clientIdInput.value);
          clientIdInput.value = this.gdrive.clientId;
          this.updateGDriveUI();
          showToast(this.i18n.t(this.gdrive.isConnected() ? 'toast.saved' : 'gdrive.clientSaved'), 'success');
        } catch (error) {
          this.showDriveError(error);
          clientIdInput.focus();
        }
      });
    }

    const btnSaveToken = $('#btn-save-gdrive-token');
    if (btnSaveToken && !btnSaveToken._hasDriveListener) {
      btnSaveToken._hasDriveListener = true;
      btnSaveToken.addEventListener('click', () => {
        const input = $('#gdrive-access-token');
        const value = input.value;
        input.value = '';
        return this.useDriveToken(findAccessToken(value) || value);
      });
      $('#btn-paste-gdrive-token').addEventListener('click', () => this.pasteDriveToken());
    }

    const btnSaveCurrent = $('#btn-gdrive-save-current');
    if (btnSaveCurrent && !btnSaveCurrent._hasDriveListener) {
      btnSaveCurrent._hasDriveListener = true;
      btnSaveCurrent.addEventListener('click', () => this.handleGDriveSave());
    }

    for (const id of ['btn-gdrive-open-file', 'btn-gdrive-reload-files']) {
      const button = document.getElementById(id);
      if (!button._hasDriveListener) {
        button._hasDriveListener = true;
        button.addEventListener('click', () => this.handleGDriveOpen());
      }
    }

    document.querySelectorAll('#gdrive-modal [data-copy-code]').forEach(button => {
      if (button._hasDriveListener) return;
      button._hasDriveListener = true;
      button.addEventListener('click', () => this.copyDriveCode(document.getElementById(button.dataset.copyCode)));
    });

    const interval = $('#gdrive-auto-save-interval');
    interval.value = String(this.gdrive.autoSaveMinutes * 60);
    if (!interval._hasDriveListener) {
      interval._hasDriveListener = true;
      interval.addEventListener('change', () => {
        this.gdrive.setAutoSaveMinutes(interval.value / 60);
        this.storage.setPreference('driveAutoSaveMinutes', this.gdrive.autoSaveMinutes);
      });
    }

    this.showModal('gdrive-modal');
  }

  async useDriveToken(value) {
    try {
      await this.gdrive.setToken(value);
      showToast(this.i18n.t('gdrive.connected'), 'success');
      await this.resumeDriveEntry();
    } catch (error) {
      this.showDriveError(error.code === 'DRIVE_RECONNECT' ? { code: 'invalid_token' } : error);
    }
  }

  /** Signs in with the token on the clipboard. Any other copied text never leaves this page. */
  async pasteDriveToken() {
    const input = $('#gdrive-access-token');
    let text;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      input.focus();
      showToast(this.i18n.t('gdrive.pasteBlocked'), 'info', 5500);
      return;
    }
    const token = findAccessToken(text);
    if (!token) {
      this.showDriveError({ message: this.i18n.t('gdrive.notToken') });
      return;
    }
    input.value = '';
    await this.useDriveToken(token);
  }

  /** Copies one boxed text of the Drive guides, or selects it when the clipboard is blocked. */
  async copyDriveCode(code, message = 'clipboard.copied') {
    try {
      await navigator.clipboard.writeText(code.textContent);
      showToast(this.i18n.t(message), 'success');
    } catch {
      window.getSelection().selectAllChildren(code);
    }
  }

  // Google asks for http://localhost as well as the address with its port.
  renderDriveOrigins() {
    const { origin, hostname, port } = window.location;
    const origins = hostname === 'localhost' && port ? ['http://localhost', origin] : [origin];
    $('#gdrive-setup-origin').replaceChildren(...origins.map(address => {
      const row = document.createElement('div');
      row.className = 'gdrive-origin-row';
      const code = document.createElement('code');
      code.className = 'gdrive-code-block';
      code.textContent = address;
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'btn btn-secondary';
      copy.textContent = this.i18n.t('gdrive.copy');
      copy.addEventListener('click', () => {
        this.copyDriveCode(code, 'gdrive.originCopied');
      });
      row.append(code, copy);
      return row;
    }));
  }

  showDriveError(error) {
    const key = {
      DRIVE_CLIENT_ID: 'clientHelp',
      DRIVE_INVALID_ID: 'fileIdError',
      DRIVE_RECONNECT: this.gdrive.hasClientId() ? 'expired' : 'manualExpired',
      DRIVE_API_DISABLED: 'apiDisabled',
      DRIVE_GIS: 'gisError',
      DRIVE_MISSING_FILE: 'missingFile',
      invalid_token: 'invalidToken',
      popup_failed_to_open: 'popup',
      popup_closed: 'cancelled',
      access_denied: 'cancelled',
      insufficient_scope: 'permission',
      login_required: 'login',
      invalid_client: 'setupError',
      origin_mismatch: 'setupError',
      unauthorized_client: 'setupError',
      unknown: 'setupError'
    }[error.code];
    const message = key ? this.i18n.t('gdrive.' + key) : error.message || this.i18n.t('toast.error');
    const alert = $('#gdrive-error');
    alert.textContent = message;
    // A manual token belongs to another project, so only a client ID can name the page to open.
    if (error.code === 'DRIVE_API_DISABLED') {
      const link = document.createElement('a');
      link.href = this.gdrive.apiPageUrl();
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = this.i18n.t('gdrive.apiOpen');
      alert.append(' ', link);
    }
    alert.hidden = false;
    // Google shows setup errors only in its own window, then reports a closed popup.
    if (['cancelled', 'setupError', 'popup'].includes(key)) $('#gdrive-error-guide').open = true;
    showToast(message, 'error', 5500);
  }

  updateGDriveUI() {
    const connected = this.gdrive.isConnected();
    const expired = this.gdrive.needsReconnect;
    this.updateDriveBar();
    this.refreshStatus?.();
    document.querySelectorAll('[data-client-setup]').forEach(el => { el.hidden = this.gdrive.builtInClientId; });
    const btn = $('#btn-gdrive-auth');
    const name = $('#gdrive-user-name');
    const email = $('#gdrive-user-email');
    btn.classList.toggle('btn-primary', !connected);
    btn.classList.toggle('btn-secondary', connected);
    $('#gdrive-error').hidden = true;
    $('.gdrive-api-link').href = this.gdrive.apiPageUrl();
    if (connected) {
      btn.textContent = this.i18n.t('gdrive.disconnect');
      name.textContent = this.gdrive.user?.name
        ? this.i18n.t('gdrive.connectedAs') + ' ' + this.gdrive.user.name
        : this.i18n.t('gdrive.connected');
      const time = this.gdrive.expiresAt && new Date(this.gdrive.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      email.textContent = [this.gdrive.user?.email, time && this.i18n.t('gdrive.expires') + ' ' + time].filter(Boolean).join(' · ');
    } else {
      const list = $('#gdrive-file-list');
      list.style.display = 'none';
      list.replaceChildren();
      name.textContent = this.i18n.t('gdrive.notConnected');
      email.textContent = expired ? this.i18n.t(this.gdrive.hasClientId() ? 'gdrive.expired' : 'gdrive.manualExpired')
        : this.pendingDriveEntry ? this.i18n.t('gdrive.openPending') : '';
      btn.textContent = this.i18n.t(expired ? 'gdrive.reconnect' : 'gdrive.connect');
    }
    const toolbar = $('#btn-gdrive');
    toolbar.dataset.tooltip = this.i18n.t(expired ? 'gdrive.expired' : 'toolbar.gdrive');
    toolbar.style.color = expired ? '#e59d26' : '#4285F4';
  }

  // Called only from Connect, Open, Refresh or Save to Drive clicks.
  async connectDrive() {
    if (this.gdrive.isConnected()) return true;
    const input = $('#gdrive-client-id');
    try {
      if ($('#gdrive-modal').classList.contains('open') && !this.gdrive.builtInClientId) {
        this.gdrive.setClientId(input.value);
        input.value = this.gdrive.clientId;
      }
      await this.gdrive.ensureToken(this.pendingDriveEntry?.userId || this.gdrive.getMapLink(this.currentMapId).account || '');
      return true;
    } catch (error) {
      this.showDriveError(error);
      if (error.code === 'DRIVE_CLIENT_ID') input.focus();
      return false;
    }
  }

  async resumeDriveEntry() {
    const retry = this.pendingDriveSave;
    this.pendingDriveSave = null;
    if (!this.pendingDriveEntry) {
      if (retry?.mapId === this.currentMapId && retry?.account && retry.account === this.gdrive.loginHint) {
        await this.handleGDriveSave();
      }
      return;
    }
    const entry = this.pendingDriveEntry;
    this.pendingDriveEntry = null;
    if (await this.handleDriveEntry(entry)) this.closeAllModals();
  }

  async handleGDriveAuth() {
    if (this.gdrive.isConnected()) {
      this.gdrive.disconnect();
      return;
    }
    if (await this.connectDrive()) {
      showToast(this.i18n.t('gdrive.connected'), 'success');
      await this.resumeDriveEntry();
    }
  }

  async handleGDriveSave() {
    const mapId = this.currentMapId;
    if (!mapId || !this.mindmap.root) return;
    if (this.isViewOnly()) {
      showToast(this.i18n.t('freeze.viewOnly'), 'info', 5000);
      return;
    }
    const account = this.gdrive.loginHint;
    if (!this.gdrive.isConnected() && !await this.connectDrive()) return;
    if (mapId !== this.currentMapId) return;
    if (account && account !== this.gdrive.loginHint) {
      showToast(this.i18n.t('gdrive.accountChanged'), 'info');
      return;
    }
    this.pendingDriveSave = null;
    showToast(this.i18n.t('gdrive.saving'), 'info', 3000);
    try {
      this.gdrive.cancelAutoSave(this.gdrive.getMapLink(mapId).fileId);
      // A reopened link trusts this browser's copy when Drive has not changed, so store it first.
      this.saveCurrentMap(false);
      // Freeze the whole map, including cross-links and images, before any asynchronous work.
      const name = this.currentMapName || this.i18n.t('map.untitled');
      const json = JSON.stringify({
        version: '1.0', name, savedAt: new Date().toISOString(), tree: this.mindmap.toJSON()
      });
      const hints = this.driveSaveHints(mapId);
      const content = await this.videos.contentForDrive(json);
      if (!content) return;
      const save = overwrite => this.gdrive.saveLinkedMap(mapId, name, content, hints, overwrite);
      const result = await save().catch(error => {
        if (error.code !== 'DRIVE_CONFLICT') throw error;
        return confirm(this.i18n.t('gdrive.conflict')) ? save(true) : null;
      });
      if (!result) {
        showToast(this.i18n.t('gdrive.conflictKept'), 'info', 7000);
        return;
      }
      // This save settled the file, so a waiting link has nothing left to fetch.
      if (this.pendingDriveEntry?.ids?.[0] === this.gdrive.getMapLink(mapId).fileId) this.pendingDriveEntry = null;
      if (this.currentMapId === mapId) {
        this.adoptDriveName(mapId, name, result.name);
        this.updateDriveLink();
        showToast(result.hasThumbnail ? 'Đã lưu sơ đồ lên Google Drive kèm ảnh xem trước!' : 'Đã lưu sơ đồ lên Google Drive (.mindflow)!', 'success');
      }
    } catch (e) {
      if (this.currentMapId === mapId) this.thumbnailDirty = true;
      if (e.code === 'DRIVE_RECONNECT' && this.gdrive.needsReconnect && this.currentMapId === mapId) {
        this.pendingDriveSave = { mapId, account };
      } else {
        this.showDriveError(e);
      }
    }
  }

  async driveSaveHints(mapId) {
    const hints = { indexableText: buildIndexableText(this.mindmap) };
    if (!this.thumbnailDirty) return hints;
    this.thumbnailDirty = false;
    try {
      const thumbnail = await generateMapThumbnail(this);
      if (thumbnail && this.currentMapId === mapId) {
        hints.thumbnailBase64Url = await blobToBase64Url(thumbnail);
        hints.thumbnailMimeType = thumbnail.type || 'image/png';
      }
    } catch (err) {
      if (this.currentMapId === mapId) this.thumbnailDirty = true;
      console.warn('Could not generate Drive thumbnail:', err);
    }
    return hints;
  }

  async handleGDriveOpen() {
    if (!this.gdrive.isConnected() && !await this.connectDrive()) return;

    const open = $('#btn-gdrive-open-file');
    const reload = $('#btn-gdrive-reload-files');
    if (reload.disabled) return;
    open.disabled = reload.disabled = true;
    const token = this.gdrive.token;
    const listContainer = $('#gdrive-file-list');
    const message = text => {
      const status = document.createElement('div');
      status.className = 'map-list-empty';
      status.textContent = text;
      listContainer.replaceChildren(status);
    };
    listContainer.style.display = 'block';
    listContainer.setAttribute('aria-busy', 'true');
    message(this.i18n.t('gdrive.loading'));

    try {
      const files = await this.gdrive.listFiles();
      if (this.gdrive.token !== token) return;
      listContainer.replaceChildren();

      if (files.length === 0) {
        message(this.i18n.t('gdrive.noFiles'));
        return;
      }

      files.forEach(file => {
        const item = document.createElement('div');
        item.className = 'map-list-item';
        const dateStr = file.modifiedTime ? new Date(file.modifiedTime).toLocaleString() : '';
        const details = document.createElement('div');
        details.className = 'map-info';
        const name = document.createElement('div');
        name.className = 'map-name';
        name.textContent = `📄 ${file.name}`;
        const date = document.createElement('div');
        date.className = 'map-date';
        const path = document.createElement('span');
        const owner = file.ownedByMe === false && file.owners?.[0]?.displayName;
        const rights = owner && [`${this.i18n.t('gdrive.sharedBy')} ${owner}`,
          this.i18n.t(file.capabilities?.canEdit ? 'gdrive.canEdit' : 'gdrive.canView')].join(' · ');
        date.append(dateStr, path, rights ? ` · ${rights}` : '');
        // Folder names take extra requests, so the list does not wait for them.
        this.gdrive.folderPath(file).then(folders => {
          const text = this.driveFolderPath({ ...folders, ownedByMe: file.ownedByMe });
          if (text) path.textContent = ` · 📁 ${text}`;
        }).catch(error => console.warn('Could not read the folder of a Drive file:', error));
        details.append(name, date);
        item.append(details);
        item.addEventListener('click', async () => {
          try {
            if (await this.openDriveFile(file.id, { name: file.name })) this.closeAllModals();
          } catch (err) {
            if (err.code !== 'DRIVE_RECONNECT') this.showDriveError(err);
          }
        });
        listContainer.appendChild(item);
      });
    } catch (e) {
      if (this.gdrive.token === token) message(e.message || this.i18n.t('gdrive.listFailed'));
    } finally {
      open.disabled = reload.disabled = false;
      listContainer.removeAttribute('aria-busy');
    }
  }

  // ==================== HELPERS ====================

  clampToViewport(element) {
    if (!element || element.classList.contains('hidden')) return;
    requestAnimationFrame(() => {
      const viewport = window.visualViewport;
      const left = (viewport?.offsetLeft || 0) + 8;
      const top = (viewport?.offsetTop || 0) + 8;
      const right = left + (viewport?.width || window.innerWidth) - 16;
      const bottom = top + (viewport?.height || window.innerHeight) - 16;
      element.style.left = Math.max(left, Math.min(element.offsetLeft, right - element.offsetWidth)) + 'px';
      element.style.top = Math.max(top, Math.min(element.offsetTop, bottom - element.offsetHeight)) + 'px';
    });
  }

  // ==================== RIGHT EDITOR PANEL ====================

  selectRightEditorImage(image) {
    $('#move-editor-image').setAttribute('aria-pressed', 'false');
    this.activeImage?.removeAttribute('data-editor-image-selected');
    this.activeImage?.querySelector('[data-editor-cell]')?.removeAttribute('data-editor-cell');
    this.activeImage = image;
    $('#image-controls').hidden = !image;
    $('#image-more-menu').hidden = true;
    const table = image?.matches('table.mf-table');
    $('#table-tools').hidden = !table;
    $('#image-controls').classList.toggle('table-mode', !!table);
    $('#move-editor-image').title = this.i18n.t(table ? 'table.move' : 'rich.move');
    if (table) $('#image-controls').scrollLeft = 0;
    $('#copy-editor-image').hidden = !!table;
    $('#image-more').hidden = !!table || !!image?.dataset.mindflowVideo;
    $('#edit-inline-drawing').hidden = !image?.dataset.mindflowDrawing;
    if (!image) return;
    image.setAttribute('data-editor-image-selected', '');
    $('#image-width').value = editorImageWidth(image);
  }

  getRightEditorHTML(content) {
    if (!content?.contains(this.activeImage) && !content?.querySelector('table, [data-cite]')) return content?.innerHTML || '';
    const copy = content.cloneNode(true);
    stripCitations(copy);
    copy.querySelector('[data-editor-image-selected]')?.removeAttribute('data-editor-image-selected');
    copy.querySelectorAll('[data-editor-cell]').forEach(cell => cell.removeAttribute('data-editor-cell'));
    for (const table of copy.querySelectorAll('.mf-table')) {
      table.style.removeProperty('--mf-cols');
      table.classList.remove('moving-table');
      table.contentEditable = 'false';
    }
    return copy.innerHTML;
  }

  openRightEditorPanel(nodeId) {
    const node = nodeId ? this.mindmap.findNode(nodeId) : this.mindmap.getSelectedNode();
    if (!node) return;
    // Keep what was being typed in the node that was open before.
    if (this.hasUnsavedText(node.id)) this.applyRightEditorToNode();
    this.drawing.setActive(false);
    this.nodeDrawingEditor.close(false);

    this.editorMoves?.reset();
    this.citations?.reset();
    this.imageSession = { pending: new Set() };
    this.savedRightRange = null;
    this.selectRightEditorImage(null);
    $('#right-color-palette').classList.add('hidden');
    $('#right-highlight-palette').classList.add('hidden');
    this.editingRightNodeId = node.id;
    this.mindmap.selectNode(node.id);
    this.hideAllContextBoxes();

    const drawer = $('#right-editor-panel');
    const content = $('#right-editor-content');
    const canvasText = this.renderer.nodeElements.get(node.id)?.querySelector('.node-text');
    const baseFontSize = node.fontSize || (canvasText ? parseFloat(getComputedStyle(canvasText).fontSize) : 14);

    if (content) {
      let rawText = node.text || '';
      if (rawText.includes('katex-rendered')) {
        const template = document.createElement('template');
        template.innerHTML = rawText;
        template.content.querySelectorAll('.katex-rendered').forEach(el => {
          const tex = el.querySelector('annotation')?.textContent;
          if (tex) el.replaceWith(document.createTextNode('\\(' + tex + '\\)'));
        });
        rawText = template.innerHTML;
      }
      const hasHtml = /<\/?(?:span|div|p|b|strong|i|em|u|s|strike|font|mark|img|br|ul|ol|li|a|table|tbody|thead|tr|th|td)\b[^>]*>/i.test(rawText);
      if (hasHtml) {
        content.innerHTML = safeRichHTML(safeHTML(rawText), true);
        prepareTables(content);
      } else {
        content.innerHTML = escapeNodeText(rawText).replaceAll('<br>', '\n');
      }

      content.style.textAlign = node.textAlign || 'left';
      content.style.fontSize = `${baseFontSize}px`;
      content.style.fontFamily = node.fontFamily || '';
    }

    setFontSizeOption($('#right-fmt-font-size'), baseFontSize);
    $('#right-fmt-font-family').value = node.fontFamily || 'Inter';

    const imagesList = node.images || (node.image ? [typeof node.image === 'string' ? { src: node.image } : node.image] : []);
    const row = document.createDocumentFragment();
    for (const item of imagesList) {
      const src = typeof item === 'string' ? item : item?.src;
      if (!src) continue;
      const img = document.createElement('img');
      img.className = 'inline-editor-image';
      img.src = src;
      img.style.cssText = 'display:inline-block;vertical-align:middle;width:' + (Number(item.width) || 160) + 'px';
      row.append(img);
    }
    if (row.childNodes.length) { row.append(document.createElement('br')); content.prepend(row); }
    this.rightEditorImages = [];
    if (node.drawing?.length) {
      const image = makeDrawingImage(node.drawing);
      image.alt = this.i18n.t('drawing.inNode');
      if (content.childNodes.length) content.append(document.createElement('br'));
      content.append(image);
    }
    this.renderRightEditorImages();

    this.citations?.refresh();
    // Load or initialize persistent undo/redo history for this specific node
    this.loadOrCreateRightEditorHistory(node.id);

    try {
      const savedWidth = parseInt(localStorage.getItem('mindflow_context_box_width'), 10);
      if (savedWidth && savedWidth >= 380 && savedWidth <= window.innerWidth - 40) {
        drawer.style.width = `${savedWidth}px`;
      }
    } catch (err) {}

    drawer?.classList.add('open');
    this.clipboardActions.editorOpened();
    const body = drawer?.querySelector('.right-editor-body');
    if (body) body.scrollTop = 0;
    if (content) content.scrollLeft = 0;
    if (!usesTouchOnly()) {
      setTimeout(() => {
        // A dialog opened in the meantime, such as the formula one, keeps the focus.
        if (this.editingRightNodeId === node.id && !document.activeElement?.closest('.modal-overlay.open')) {
          content?.focus({ preventScroll: true });
        }
      }, 50);
    }
  }

  closeRightEditorPanel() {
    this.editorMoves?.reset();
    this.citations?.reset();
    this.nodeDrawingEditor.close(false);
    const drawer = $('#right-editor-panel');
    $('#editor-text-menu').hidden = true;
    if (drawer) {
      drawer.classList.remove('open', 'expanded-sheet', 'typing', 'show-type-tools');
      $('#right-typing-tools').setAttribute('aria-expanded', 'false');
      if (document.activeElement && drawer.contains(document.activeElement)) {
        document.activeElement.blur();
      }
    }
    this.selectRightEditorImage(null);
    this.editingRightNodeId = null;
    this.rightEditorImages = [];
    this.rightEditorHistory = null;
    this.clipboardActions.editorClosed();
    window.focus();
  }

  loadOrCreateRightEditorHistory(nodeId) {
    const currentSnapJson = this.getRightEditorSnapshot();
    this.openedEditorSnapshot = currentSnapJson;

    if (this.nodeEditorHistories.has(nodeId)) {
      this.rightEditorHistory = this.nodeEditorHistories.get(nodeId);
      this.rightEditorHistory.isPerforming = false;
      this.rightEditorHistory.pendingInput = false;

      // If the node content changed externally (e.g. from canvas or global undo), record the transition
      if (this.rightEditorHistory.lastSnapshot !== currentSnapJson) {
        if (this.rightEditorHistory.lastSnapshot !== null) {
          this.rightEditorHistory.undoStack.push({ snapshot: this.rightEditorHistory.lastSnapshot });
          if (this.rightEditorHistory.undoStack.length > 50) {
            this.rightEditorHistory.undoStack.shift();
          }
        }
        this.rightEditorHistory.lastSnapshot = currentSnapJson;
        this.rightEditorHistory.redoStack = [];
      }
      this.rightEditorHistory.caret = null;
    } else {
      this.rightEditorHistory = {
        undoStack: [],
        redoStack: [],
        isPerforming: false,
        caret: null, // The selection just before the next edit.
        lastSnapshot: currentSnapJson
      };
      this.nodeEditorHistories.set(nodeId, this.rightEditorHistory);
    }

    this.updateRightEditorUndoRedoButtons();
  }

  getRightEditorSnapshot() {
    const content = $('#right-editor-content');
    return JSON.stringify({
      html: this.getRightEditorHTML(content),
      citeLines: this.citations?.pending(),
      images: this.rightEditorImages,
      fontFamily: content.style.fontFamily,
      textAlign: content.style.textAlign
    });
  }

  restoreRightEditorSnapshot(json, caret) {
    this.editorMoves?.reset();
    const snapshot = JSON.parse(json);
    const content = $('#right-editor-content');
    caret ||= readCaret(content) || this.rightEditorHistory.caret;
    const { scrollTop, scrollLeft } = content;
    this.selectRightEditorImage(null);
    content.innerHTML = snapshot.html;
    this.citations?.restore(snapshot.citeLines);
    prepareTables(content);
    content.style.fontFamily = snapshot.fontFamily;
    content.style.textAlign = snapshot.textAlign;
    this.rightEditorImages = snapshot.images;
    this.renderRightEditorImages();
    this.savedRightRange = null;
    setFontSizeOption($('#right-fmt-font-size'), parseFloat(content.style.fontSize) || 14);
    $('#right-fmt-font-family').value = snapshot.fontFamily || 'Inter';
    if (!caret) return;
    const range = caretRange(content, caret);
    this.savedRightRange = range.cloneRange();
    this.rightEditorHistory.caret = caret;
    content.scrollTo(scrollLeft, scrollTop);
    // On a phone, the undo button must not bring up a keyboard that was closed.
    if (document.activeElement !== content && usesTouchOnly()) return;
    content.focus({ preventScroll: true });
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    revealCaret(content, range);
  }

  saveRightEditorLocalState() {
    if (!this.rightEditorHistory || this.rightEditorHistory.isPerforming) return;
    const snapJson = this.getRightEditorSnapshot();
    this.rightEditorHistory.pendingInput = false;
    if (this.rightEditorHistory.lastSnapshot === snapJson) {
      this.updateRightEditorUndoRedoButtons();
      return;
    }

    const caret = readCaret($('#right-editor-content')) || this.rightEditorHistory.caret;
    if (this.rightEditorHistory.lastSnapshot !== null) {
      this.rightEditorHistory.undoStack.push({
        snapshot: this.rightEditorHistory.lastSnapshot, before: this.rightEditorHistory.caret, after: caret
      });
      if (this.rightEditorHistory.undoStack.length > 50) {
        this.rightEditorHistory.undoStack.shift();
      }
    }
    this.rightEditorHistory.lastSnapshot = snapJson;
    this.rightEditorHistory.caret = caret;
    this.rightEditorHistory.redoStack = [];
    this.updateRightEditorUndoRedoButtons();
  }

  undoRightEditor() {
    this.saveRightEditorLocalState();
    if (!this.rightEditorHistory || this.rightEditorHistory.undoStack.length === 0) return;
    this.rightEditorHistory.isPerforming = true;
    try {
      const { snapshot, before, after } = this.rightEditorHistory.undoStack.pop();
      this.rightEditorHistory.redoStack.push({ snapshot: this.rightEditorHistory.lastSnapshot, before, after });
      this.rightEditorHistory.lastSnapshot = snapshot;
      this.restoreRightEditorSnapshot(snapshot, before);
    } finally {
      this.rightEditorHistory.isPerforming = false;
      this.updateRightEditorUndoRedoButtons();
    }
  }

  redoRightEditor() {
    this.saveRightEditorLocalState();
    if (!this.rightEditorHistory || this.rightEditorHistory.redoStack.length === 0) return;
    this.rightEditorHistory.isPerforming = true;
    try {
      const { snapshot, before, after } = this.rightEditorHistory.redoStack.pop();
      this.rightEditorHistory.undoStack.push({ snapshot: this.rightEditorHistory.lastSnapshot, before, after });
      this.rightEditorHistory.lastSnapshot = snapshot;
      this.restoreRightEditorSnapshot(snapshot, after);
    } finally {
      this.rightEditorHistory.isPerforming = false;
      this.updateRightEditorUndoRedoButtons();
    }
  }

  updateRightEditorUndoRedoButtons() {
    const undoBtn = $('#right-fmt-undo');
    const redoBtn = $('#right-fmt-redo');
    const history = this.rightEditorHistory;
    const canUndo = Boolean(history && (history.pendingInput || history.undoStack.length > 0));
    const canRedo = Boolean(history && !history.pendingInput && history.redoStack.length > 0);
    if (undoBtn) undoBtn.disabled = !canUndo;
    if (redoBtn) redoBtn.disabled = !canRedo;
    this.updateUndoButtons();
  }

  // Undo in the bubble follows the text editor while the person works there.
  updateUndoButtons() {
    const editing = this.clipboardActions.inEditor();
    const canUndo = editing ? !$('#right-fmt-undo').disabled : this.history.canUndo();
    // The toolbar shares the redo button and always means the map.
    const canRedo = this.history.canRedo() || editing && !$('#right-fmt-redo').disabled;
    for (const [button, enabled] of [[$('#btn-undo'), canUndo], [$('#btn-redo'), canRedo]]) {
      if (!button) continue;
      button.disabled = !enabled;
      button.classList.toggle('disabled', !enabled);
    }
  }

  renderRightEditorImages() {
    // Attachments use the same row above the text as the canvas. Keep them
    // outside contenteditable so a text save never creates another copy.
    const preview = $('#right-attachment-preview');
    preview.replaceChildren();
    preview.hidden = !this.rightEditorImages.length;
    for (const item of this.rightEditorImages) {
      const frame = document.createElement('div');
      frame.className = 'node-image-wrapper';
      frame.style.width = (Number(item.width) || 160) + 'px';
      const image = document.createElement('img');
      image.className = 'node-image-item';
      image.src = typeof item === 'string' ? item : item.src;
      frame.append(image);
      preview.append(frame);
    }

    const gallery = $('#right-images-gallery');
    if (!gallery) return;
    gallery.innerHTML = '';

    if (this.rightEditorImages.length === 0) {
      gallery.innerHTML = '<span style="font-size:12px; color:#94A3B8; opacity:0.7;">Chưa có hình ảnh nào. Bấm "Chèn / Dán Ảnh" hoặc Paste (Ctrl+V) để thêm.</span>';
      return;
    }

    let draggedIndex = null;

    this.rightEditorImages.forEach((imgObj, idx) => {
      const src = typeof imgObj === 'string' ? imgObj : imgObj.src;
      const thumb = document.createElement('div');
      thumb.className = 'right-img-thumb';
      thumb.draggable = true;
      thumb.dataset.index = String(idx);
      thumb.title = `Ảnh #${idx + 1} (Kéo thả hoặc dùng ◀ ▶ để sắp xếp)`;

      // Order badge #1, #2...
      const badge = document.createElement('span');
      badge.className = 'right-img-order-badge';
      badge.textContent = `#${idx + 1}`;
      thumb.appendChild(badge);

      // Image
      const img = document.createElement('img');
      img.src = src;
      img.alt = `Node image ${idx + 1}`;
      thumb.appendChild(img);

      // Delete Button
      const delBtn = document.createElement('button');
      delBtn.className = 'right-img-del';
      delBtn.textContent = '✕';
      delBtn.title = 'Xóa ảnh này';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.saveRightEditorLocalState();
        this.rightEditorImages.splice(idx, 1);
        this.renderRightEditorImages();
        this.saveRightEditorLocalState();
      });
      thumb.appendChild(delBtn);

      // Controls Bar (Move Left, Drag Grip, Move Right)
      const controls = document.createElement('div');
      controls.className = 'right-img-controls';

      // Move Left Button
      const moveLeftBtn = document.createElement('button');
      moveLeftBtn.className = 'right-img-move-btn';
      moveLeftBtn.textContent = '◀';
      moveLeftBtn.title = 'Di chuyển ảnh sang trái (lên trước)';
      if (idx === 0) {
        moveLeftBtn.disabled = true;
      } else {
        moveLeftBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.saveRightEditorLocalState();
          const temp = this.rightEditorImages[idx];
          this.rightEditorImages[idx] = this.rightEditorImages[idx - 1];
          this.rightEditorImages[idx - 1] = temp;
          this.renderRightEditorImages();
          this.saveRightEditorLocalState();
        });
      }
      controls.appendChild(moveLeftBtn);

      // Drag Grip Icon
      const dragGrip = document.createElement('span');
      dragGrip.className = 'right-img-drag-handle';
      dragGrip.textContent = '⠿';
      dragGrip.title = 'Kéo thả để đổi vị trí';
      controls.appendChild(dragGrip);

      // Move Right Button
      const moveRightBtn = document.createElement('button');
      moveRightBtn.className = 'right-img-move-btn';
      moveRightBtn.textContent = '▶';
      moveRightBtn.title = 'Di chuyển ảnh sang phải (ra sau)';
      if (idx === this.rightEditorImages.length - 1) {
        moveRightBtn.disabled = true;
      } else {
        moveRightBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.saveRightEditorLocalState();
          const temp = this.rightEditorImages[idx];
          this.rightEditorImages[idx] = this.rightEditorImages[idx + 1];
          this.rightEditorImages[idx + 1] = temp;
          this.renderRightEditorImages();
          this.saveRightEditorLocalState();
        });
      }
      controls.appendChild(moveRightBtn);

      thumb.appendChild(controls);

      // Drag and Drop Event Listeners
      thumb.addEventListener('dragstart', (e) => {
        draggedIndex = idx;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(idx));
        setTimeout(() => thumb.classList.add('dragging'), 0);
      });

      thumb.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!thumb.classList.contains('drag-over')) {
          thumb.classList.add('drag-over');
        }
      });

      thumb.addEventListener('dragleave', () => {
        thumb.classList.remove('drag-over');
      });

      thumb.addEventListener('drop', (e) => {
        e.preventDefault();
        thumb.classList.remove('drag-over');
        const fromIdx = draggedIndex !== null ? draggedIndex : parseInt(e.dataTransfer.getData('text/plain'), 10);
        const toIdx = idx;
        if (!isNaN(fromIdx) && fromIdx !== toIdx && fromIdx >= 0 && fromIdx < this.rightEditorImages.length) {
          this.saveRightEditorLocalState();
          const [movedItem] = this.rightEditorImages.splice(fromIdx, 1);
          this.rightEditorImages.splice(toIdx, 0, movedItem);
          this.renderRightEditorImages();
          this.saveRightEditorLocalState();
        }
      });

      thumb.addEventListener('dragend', () => {
        draggedIndex = null;
        gallery.querySelectorAll('.right-img-thumb').forEach(t => {
          t.classList.remove('dragging');
          t.classList.remove('drag-over');
        });
      });

      gallery.appendChild(thumb);
    });
  }

  clipboardImages(event) {
    return Array.from(event.clipboardData?.items || [])
      .filter(item => item.type.startsWith('image/')).map(item => item.getAsFile()).filter(Boolean);
  }

  insertEditorImages(files, selectionRange) {
    const session = this.imageSession;
    const job = this.placeEditorImages(files, selectionRange, session);
    session.pending.add(job);
    return job.finally(() => session.pending.delete(job));
  }

  async placeEditorImages(files, selectionRange, session) {
    if (!files.length) return;
    const field = $('#right-editor-content');
    const nodeId = this.editingRightNodeId;
    const range = selectionRange?.cloneRange() || document.createRange();
    if (!field.contains(range.commonAncestorContainer)) {
      range.selectNodeContents(field);
      range.collapse(false);
    }
    const sources = await Promise.all(files.map(file => compressImageFile(file, 1200)));
    if (this.imageSession !== session || this.editingRightNodeId !== nodeId || !field.contains(range.commonAncestorContainer)) return;
    const images = sources.filter(Boolean);
    if (!images.length) return;
    this.insertEditorImageSources(field, range, images.map(src => ({ src, width: 160 })));
  }

  insertEditorDocument(clipboard, html, selectionRange, newLine = false) {
    const session = this.imageSession;
    // Clipboard data can only be read during the paste event.
    const job = this.placeEditorDocument(html, clipboard.getData('text/rtf'), selectionRange, newLine, session);
    session.pending.add(job);
    return job.finally(() => session.pending.delete(job));
  }

  async placeEditorDocument(html, rtf, selectionRange, newLine, session) {
    const field = $('#right-editor-content');
    const range = selectionRange?.cloneRange() || document.createRange();
    if (!field.contains(range.commonAncestorContainer)) {
      range.selectNodeContents(field);
      range.collapse(false);
    }
    let content;
    try {
      content = readDocument(html, rtf);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return showToast(this.i18n.t('table.large'), 'error');
    }
    if (!content.fragment.hasChildNodes()) return;
    if (content.images.length) {
      const { linked, missing } = await loadDocumentImages(content.images, blob => compressImageFile(blob, 1200), this.i18n.t('paste.image'));
      if (this.imageSession !== session || !field.contains(range.commonAncestorContainer)) return;
      if (missing) showToast(this.i18n.t('paste.missing').replace('{n}', missing), 'error', 7000);
      else if (linked) showToast(this.i18n.t('paste.linked').replace('{n}', linked), 'info', 7000);
    }
    this.saveRightEditorLocalState();
    this.selectRightEditorImage(null);
    range.deleteContents();
    // Tables cannot be nested and links cannot hold blocks, so continue after them.
    const start = range.startContainer;
    const outer = (start.nodeType === 1 ? start : start.parentElement).closest('.mf-table, a');
    if (outer && field.contains(outer)) {
      range.setStartAfter(outer);
      range.collapse(true);
    }
    if (newLine) content.fragment.prepend(document.createElement('br'));
    const last = content.fragment.lastChild;
    range.insertNode(content.fragment);
    range.setStartAfter(last);
    range.collapse(true);
    prepareTables(field);
    field.focus({ preventScroll: true });
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    this.savedRightRange = range.cloneRange();
    this.saveRightEditorLocalState();
  }

  insertEditorImageSources(field, selectionRange, images) {
    const range = selectionRange?.cloneRange() || document.createRange();
    if (!field.contains(range.commonAncestorContainer)) {
      range.selectNodeContents(field);
      range.collapse(false);
    }
    this.selectRightEditorImage(null);
    range.deleteContents();
    for (const { src, width, alt, drawing, video, inverted } of images) {
      const img = document.createElement('img');
      img.src = src;
      if (alt) img.alt = alt;
      if (drawing?.length) img.dataset.mindflowDrawing = JSON.stringify(drawing);
      if (video) img.dataset.mindflowVideo = video;
      img.className = 'inline-editor-image';
      img.style.cssText = `width:${width}px;display:inline-block;vertical-align:middle;margin:4px 0`;
      if (inverted) setInverted(img, true);
      range.insertNode(img);
      range.setStartAfter(img);
      range.collapse(true);
    }
    field.focus({ preventScroll: true });
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    this.savedRightRange = range.cloneRange();
    this.saveRightEditorLocalState();
  }

  async applyRightEditorToNode(autoFit = false) {
    const session = this.imageSession;
    while (session?.pending.size) {
      await Promise.all(session.pending);
      if (session !== this.imageSession) return;
    }
    if (!this.editingRightNodeId) return;
    const node = this.mindmap.findNode(this.editingRightNodeId);
    if (!node) return;

    const contentEl = $('#right-editor-content');
    if (!contentEl) return;

    const hasText = contentEl.textContent.replaceAll('\u200B', '').trim() !== '';
    const newText = hasText || contentEl.querySelector('img,table,[data-cite]') ? this.getRightEditorHTML(contentEl) : '';

    const fontFamily = contentEl.style.fontFamily || undefined;
    const textAlign = contentEl.style.textAlign || 'left';

    const updatePayload = {
      text: newText,
      fontFamily: fontFamily,
      textAlign: textAlign,
      images: [],
      image: undefined
    };
    if (node.drawing) updatePayload.drawing = undefined;
    if (autoFit) {
      updatePayload.customWidth = undefined;
      updatePayload.customHeight = undefined;
    }

    const connectionsChanged = this.citations?.commit(node.id);
    this.mindmap.updateNode(this.editingRightNodeId, updatePayload, connectionsChanged);

    if (autoFit) {
      showToast('📐 ' + (this.i18n ? this.i18n.t('toast.autofitNode') : 'Đã lưu & Tự động căn chỉnh kích thước (Auto-Fit)!'), 'success', 2000);
    } else {
      showToast('💾 ' + (this.i18n ? this.i18n.t('toast.savedNode') : 'Đã lưu thay đổi vào Node!'), 'success', 2000);
    }
    this.closeRightEditorPanel();
    this.renderMap();
  }

  autofitNode(nodeId) {
    const id = nodeId || this.mindmap.selectedNodeId;
    if (!id) return;
    const node = this.mindmap.findNode(id);
    if (!node) return;
    this.mindmap.updateNode(id, {
      customWidth: undefined,
      customHeight: undefined
    });
    this.renderMap();
    showToast('📐 ' + (this.i18n ? this.i18n.t('toast.autofitNode') : 'Đã tự động căn chỉnh kích thước node (Auto-Fit)!'), 'success', 2000);
  }

  setupEditorImageDrag(content) {
    const imageType = 'application/x-mindflow-inline-image';
    let draggedImage = null;
    const moveButton = $('#move-editor-image');
    moveButton.addEventListener('click', () => {
      const active = moveButton.getAttribute('aria-pressed') !== 'true';
      moveButton.setAttribute('aria-pressed', String(active));
      if (active) showToast(this.i18n.t('rich.move'), 'info', 2500);
    });
    const moveTo = (image, range) => {
      if (image.contains(range.startContainer)) return;
      const target = range.startContainer.parentElement?.closest('table.mf-table');
      if (target) { range.setStartAfter(target); range.collapse(true); }
      this.saveRightEditorLocalState();
      image.style.float = 'none';
      image.style.display = image.matches('table') ? 'inline-table' : 'inline-block';
      range.insertNode(image);
      range.setStartAfter(image);
      range.collapse(true);
      content.focus({ preventScroll: true });
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      this.savedRightRange = range.cloneRange();
      this.selectRightEditorImage(image);
      this.saveRightEditorLocalState();
    };
    bindTableDrag(content, editorCaretAtPoint, moveTo, moveButton, () => this.activeImage);
    content.addEventListener('click', event => {
      if (moveButton.getAttribute('aria-pressed') !== 'true' || !content.contains(this.activeImage)) return;
      const range = editorCaretAtPoint(content, event.clientX, event.clientY);
      if (!range || this.activeImage.contains(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      moveTo(this.activeImage, range);
    }, true);

    content.addEventListener('dragstart', event => {
      draggedImage = event.target.closest('img');
      if (!draggedImage || !event.dataTransfer) return;
      event.dataTransfer.setData(imageType, 'image');
      event.dataTransfer.effectAllowed = 'move';
    });
    content.addEventListener('dragend', () => { draggedImage = null; });

    const isImageMove = transfer => Array.from(transfer.types).includes(imageType) && content.contains(draggedImage);
    content.addEventListener('dragover', event => {
      if (!this.editingRightNodeId || !event.dataTransfer) return;
      const move = isImageMove(event.dataTransfer);
      if (!move && !Array.from(event.dataTransfer.types).includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = move ? 'move' : 'copy';
    });
    content.addEventListener('drop', event => {
      if (!this.editingRightNodeId || !event.dataTransfer) return;
      const move = isImageMove(event.dataTransfer);
      const files = Array.from(event.dataTransfer.files).filter(file => file.type.startsWith('image/'));
      const video = !move && videoFile(event.dataTransfer.files);
      if (!move && !files.length && !video) return;
      event.preventDefault();
      event.stopPropagation();
      if (move && draggedImage.contains(event.target)) return;

      let range = editorCaretAtPoint(content, event.clientX, event.clientY);
      if (!range) {
        range = document.createRange();
        range.selectNodeContents(content);
        range.collapse(false);
      }

      if (video) {
        this.videos.insert(video, range);
        return;
      }
      if (!move) {
        this.insertEditorImages(files, range);
        return;
      }
      const image = draggedImage;
      draggedImage = null;
      moveTo(image, range);
    });
  }

  setupRightEditorPanelListeners() {
    $('#btn-close-right-editor')?.addEventListener('click', () => this.saveAndCloseRightEditor());
    $('#btn-cancel-right-editor')?.addEventListener('click', () => this.closeRightEditorPanel());
    $('#btn-apply-right-editor')?.addEventListener('click', () => this.applyRightEditorToNode(false));
    $('#btn-autofit-right-editor')?.addEventListener('click', () => this.applyRightEditorToNode(true));

    // Local Undo / Redo in Context Box

    // Horizontal Drag Resize Handle for Context Box
    const resizeHandle = $('#right-editor-resize-handle');
    const drawer = $('#right-editor-panel');
    const viewport = window.visualViewport;
    const textField = $('#right-editor-content');
    // Each extra row stays as the person left it, for every node and after a reload.
    const rememberRow = (button, row, key) => {
      const setOpen = open => {
        button.setAttribute('aria-expanded', String(open));
        row.hidden = !open;
      };
      try { setOpen(localStorage.getItem(key) === 'open'); } catch (err) {}
      // Keep the caret, and the phone keyboard, in the text while showing the tools.
      button.addEventListener('mousedown', e => e.preventDefault());
      button.addEventListener('click', () => {
        setOpen(row.hidden);
        try { localStorage.setItem(key, row.hidden ? 'closed' : 'open'); } catch (err) {}
      });
    };
    rememberRow($('#right-fmt-expand'), $('#right-text-tools'), 'mindflow_text_tools');
    rememberRow($('#right-fmt-insert'), $('#right-insert-tools'), 'mindflow_insert_row');
    rememberRow($('#right-fmt-more'), $('#right-more-tools'), 'mindflow_insert_tools');
    const toolsToggle = $('#right-typing-tools');
    const updateTypingLayout = () => {
      const unzoomed = viewport && Math.abs(viewport.scale - 1) < .01;
      const visibleTop = unzoomed ? viewport.offsetTop : 0;
      const visibleHeight = unzoomed ? viewport.height : window.innerHeight;
      const covered = Math.max(0, document.documentElement.clientHeight - visibleHeight - visibleTop);
      const style = document.documentElement.style;
      style.setProperty('--editor-keyboard-inset', covered + 'px');
      style.setProperty('--visible-top', visibleTop + 'px');
      style.setProperty('--visible-height', visibleHeight + 'px');
      for (const box of document.querySelectorAll('#context-menu.open, #line-context-box:not(.hidden), #node-formatting-bar:not(.hidden)')) {
        this.clampToViewport(box);
      }
      drawer.classList.toggle('compact-tools', visibleHeight < 480);
      if (!drawer.classList.contains('open')) return;
      if (document.activeElement === textField) {
        const compact = covered > 80 || visibleHeight < 480 || usesTouchOnly();
        drawer.classList.toggle('typing', compact);
        if (compact) requestAnimationFrame(revealCaret);
      }
    };
    const revealCaret = () => {
      if (!drawer.classList.contains('typing') || document.activeElement !== textField) return;
      // On a short screen the open rows may push the text below the visible part of the panel.
      const panelBody = textField.closest('.right-editor-body');
      panelBody.scrollTop = panelBody.scrollHeight;
      const selection = window.getSelection();
      if (!selection?.rangeCount || !textField.contains(selection.focusNode)) return;
      const range = document.createRange();
      range.setStart(selection.focusNode, selection.focusOffset);
      range.collapse(true);
      const line = range.getBoundingClientRect();
      const area = textField.getBoundingClientRect();
      if (!line.height) return;
      if (line.bottom > area.bottom - 8) textField.scrollTop += line.bottom - area.bottom + 8;
      else if (line.top < area.top + 8) textField.scrollTop += line.top - area.top - 8;
    };
    textField.addEventListener('focus', updateTypingLayout);
    textField.addEventListener('input', () => requestAnimationFrame(revealCaret));
    viewport?.addEventListener('resize', updateTypingLayout);
    viewport?.addEventListener('scroll', updateTypingLayout);
    window.addEventListener('resize', updateTypingLayout);
    toolsToggle.addEventListener('click', () => {
      const shown = drawer.classList.toggle('show-type-tools');
      toolsToggle.setAttribute('aria-expanded', String(shown));
      if (!shown) textField.focus({ preventScroll: true });
    });
    updateTypingLayout();
    let isResizingDrawer = false;
    let startX = 0;
    let startWidth = 0;

    const onResizeStart = (clientX) => {
      isResizingDrawer = true;
      startX = clientX;
      startWidth = drawer ? drawer.offsetWidth : 580;
      drawer?.classList.add('resizing');
      document.body.style.cursor = 'ew-resize';
      document.body.style.userSelect = 'none';
    };

    const onResizeMove = (clientX) => {
      if (!isResizingDrawer || !drawer) return;
      const dx = startX - clientX;
      const minW = 380;
      const maxW = Math.max(minW, window.innerWidth - 50);
      const newWidth = Math.min(maxW, Math.max(minW, startWidth + dx));
      drawer.style.width = `${newWidth}px`;
    };

    const onResizeEnd = () => {
      if (isResizingDrawer) {
        isResizingDrawer = false;
        drawer?.classList.remove('resizing');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        if (drawer) {
          try {
            localStorage.setItem('mindflow_context_box_width', String(drawer.offsetWidth));
          } catch (err) {}
        }
      }
    };

    resizeHandle?.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onResizeStart(e.clientX);
    });

    document.addEventListener('mousemove', (e) => {
      if (isResizingDrawer) {
        onResizeMove(e.clientX);
      }
    });

    document.addEventListener('mouseup', () => {
      if (isResizingDrawer) {
        onResizeEnd();
      }
    });

    // Touch support for dragging resize handle on mobile / tablets
    resizeHandle?.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches[0]) {
        onResizeStart(e.touches[0].clientX);
      }
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (isResizingDrawer && e.touches && e.touches[0]) {
        onResizeMove(e.touches[0].clientX);
      }
    }, { passive: true });

    document.addEventListener('touchend', () => {
      if (isResizingDrawer) {
        onResizeEnd();
      }
    });

    // Quick Width Toggle Button (Standard 580px vs Wide Mode)
    $('#btn-toggle-width-right-editor')?.addEventListener('click', () => {
      if (!drawer) return;
      if (window.getComputedStyle(drawer).getPropertyValue('--bottom-sheet').trim() === '1') {
        drawer.classList.toggle('expanded-sheet');
        return;
      }
      const currentWidth = drawer.offsetWidth;
      const isWide = currentWidth >= 700;
      if (isWide) {
        drawer.style.width = '580px';
        try { localStorage.setItem('mindflow_context_box_width', '580'); } catch (err) {}
        showToast('↔ Thu gọn chiều ngang (580px)', 'info', 1500);
      } else {
        const wideW = Math.min(880, Math.round(window.innerWidth * 0.65));
        drawer.style.width = `${wideW}px`;
        try { localStorage.setItem('mindflow_context_box_width', String(wideW)); } catch (err) {}
        showToast('↔ Mở rộng chiều ngang (' + wideW + 'px)', 'info', 1500);
      }
    });

    // Intercept keyboard shortcuts in Context Box ONLY when panel is open
    $('#right-editor-panel')?.addEventListener('keydown', (e) => {
      const drawer = $('#right-editor-panel');
      if (!drawer || !drawer.classList.contains('open') || e.isComposing || e.keyCode === 229) return;

      const isCtrl = e.ctrlKey || e.metaKey;
      if (isCtrl && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) {
          this.redoRightEditor();
        } else {
          this.undoRightEditor();
        }
      } else if (isCtrl && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        e.stopPropagation();
        this.redoRightEditor();
      } else if (isCtrl && (e.key === 'Enter' || e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) {
          this.applyRightEditorToNode(true);
        } else {
          this.applyRightEditorToNode(false);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.leaveRightEditor();
      } else if ((isCtrl && e.shiftKey && (e.key === 'e' || e.key === 'E')) || (e.altKey && (e.key === 'w' || e.key === 'W'))) {
        e.preventDefault();
        e.stopPropagation();
        $('#btn-toggle-width-right-editor')?.click();
      }
    });

    const contentEl = $('#right-editor-content');
    const imageInput = $('#right-image-input');
    const imageBtn = $('#right-fmt-image-btn');
    const mathBtn = $('#right-fmt-math-btn');
    const drawingBtn = $('#right-fmt-drawing-btn');
    const editButton = $('#edit-inline-drawing');
    const openDrawing = (opener, image = null) => {
      const session = this.imageSession;
      const range = (editorSelection() || this.savedRightRange)?.cloneRange() || document.createRange();
      if (!contentEl.contains(range.commonAncestorContainer)) {
        range.selectNodeContents(contentEl);
      }
      range.collapse(false);
      this.nodeDrawingEditor.open(imageDrawing(image), opener, strokes => {
        if (session !== this.imageSession || !this.editingRightNodeId) return;
        this.saveRightEditorLocalState();
        let replacement = null;
        if (strokes.length) {
          replacement = makeDrawingImage(strokes);
          replacement.alt = this.i18n.t('drawing.inNode');
          if (image) {
            keepInkSize(replacement, image);
            if (isInverted(image)) setInverted(replacement, true);
            image.replaceWith(replacement);
          } else {
            range.insertNode(replacement);
          }
          selectImageAtCaret(replacement);
        } else if (image) {
          image.remove();
          this.selectRightEditorImage(null);
        }
        this.saveRightEditorLocalState();
      });
    };
    drawingBtn.addEventListener('click', () => openDrawing(drawingBtn));
    editButton.addEventListener('click', () => {
      if (contentEl.contains(this.activeImage)) openDrawing(editButton, this.activeImage);
    });

    // Horizontal scroll support via mouse wheel (or Shift+Wheel)
    contentEl?.addEventListener('wheel', (e) => {
      if (contentEl.scrollWidth > contentEl.clientWidth) {
        if (e.shiftKey || Math.abs(e.deltaX) > 0) return; // browser native horizontal
        // When user scrolls wheel horizontally or if text has horizontal overflow:
        if (Math.abs(e.deltaY) > 0 && e.altKey) {
          contentEl.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      }
    }, { passive: false });

    // Debounced local state recording on typing input
    const debouncedInputSave = debounce(session => {
      if (session === this.imageSession) this.saveRightEditorLocalState();
    }, 400);

    // Until the next edit, the history follows the caret. Undoing that edit brings it back there.
    const followCaret = () => {
      const history = this.rightEditorHistory;
      if (!history || history.pendingInput) return;
      history.caret = readCaret(contentEl) || history.caret;
    };
    document.addEventListener('selectionchange', followCaret);
    // An edit right after moving the caret can come before its selectionchange.
    for (const type of ['keydown', 'beforeinput']) contentEl?.addEventListener(type, followCaret, true);

    contentEl?.addEventListener('input', () => {
      if (!this.rightEditorHistory) return;
      this.rightEditorHistory.pendingInput = true;
      this.updateRightEditorUndoRedoButtons();
      debouncedInputSave(this.imageSession);
    });

    // Smart text editor integration (bullet lists, numbered lists, Tab indentation)
    if (contentEl) {
      // Phone keyboards report Shift on Enter when they are about to write a
      // capital. Only a keyboard with a Shift key also sends that key itself.
      let hasShiftKey = false;
      document.addEventListener('keydown', e => { if (e.key === 'Shift') hasShiftKey = true; }, true);
      contentEl.addEventListener('keydown', e => {
        if (e.key !== 'Enter' || !e.shiftKey || !hasShiftKey) return;
        if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        e.stopPropagation();
        // Still held down from adding this node on the map.
        if (!e.repeat) this.applyRightEditorToNode(false);
      }, true);

      attachSmartEditor(contentEl, {
        onSave: () => this.saveRightEditorLocalState()
      });
    }

    const notesEl = $('#node-notes');
    if (notesEl) {
      attachSmartEditor(notesEl);
    }

    imageBtn?.addEventListener('click', () => imageInput?.click());

    imageInput?.addEventListener('change', async () => {
      const files = Array.from(imageInput.files).filter(file => file.type.startsWith('image/'));
      const video = videoFile(imageInput.files);
      imageInput.value = '';
      releaseToolbarRange();
      await this.insertEditorImages(files, this.savedRightRange);
      if (video) await this.videos.insert(video, this.savedRightRange);
    });

    contentEl?.addEventListener('paste', async e => {
      const video = videoFile(e.clipboardData?.files);
      if (video) {
        e.preventDefault();
        e.stopPropagation();
        await this.videos.insert(video, editorSelection() || this.savedRightRange);
        return;
      }
      const files = this.clipboardImages(e);
      const html = clipboardHTML(e.clipboardData);
      const range = editorSelection() || this.savedRightRange;
      const start = range?.startContainer;
      const inCell = (start?.nodeType === 1 ? start : start?.parentElement)?.closest('.mf-table');
      // A picture copied on its own comes as a file. Text for a cell stays there.
      if (clipboardKind(html) === 'document' && (!files.length || e.clipboardData.getData('text/plain').trim()) &&
          (!inCell || hasDocumentMedia(html))) {
        if (rich.paste(e)) return;
        e.preventDefault();
        e.stopPropagation();
        await this.insertEditorDocument(e.clipboardData, html, range);
        return;
      }
      if (inlineTables.paste(e) || rich.paste(e)) return;
      const copied = readEditorClipboardImage(e.clipboardData);
      if (!copied && !files.length) return;
      e.preventDefault();
      e.stopPropagation();
      if (copied) this.insertEditorImageSources(contentEl, range, [copied]);
      else await this.insertEditorImages(files, range);
    });

    // Track selection in Right Editor content
    this.savedRightRange = null;
    const fontFamilySelect = $('#right-fmt-font-family');
    const fontSizeSelect = $('#right-fmt-font-size');
    const boldButton = $('#right-fmt-bold');
    const panelEl = $('#right-editor-panel');
    let toolbarRange = null;
    let toolbarSession = null;

    const editorSelection = () => {
      const selection = window.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      if (!range || !contentEl.contains(range.commonAncestorContainer)) return null;
      // A selection inside a citation can be copied, but must never be a
      // destination for a formatting action, image, or table insertion.
      const start = range.startContainer;
      const cited = (start.nodeType === 1 ? start : start.parentElement)?.closest('[data-cite]');
      if (!cited) return range;
      let outer = cited;
      while (outer.parentElement.closest('[data-cite]')) outer = outer.parentElement.closest('[data-cite]');
      const after = document.createRange();
      after.setStartAfter(outer);
      after.collapse(true);
      return after;
    };
    const releaseToolbarRange = () => {
      toolbarRange = null;
      toolbarSession = null;
    };
    const keepToolbarRange = () => {
      if (!this.editingRightNodeId || (toolbarSession === this.imageSession && toolbarRange)) return;
      const range = editorSelection() || this.savedRightRange;
      if (!range || !contentEl.contains(range.commonAncestorContainer)) return;
      toolbarRange = range.cloneRange();
      toolbarSession = this.imageSession;
      this.savedRightRange = toolbarRange.cloneRange();
    };
    const formattingControl = '.right-formatting-toolbar :is(button, select, .palette-swatch), #right-typing-tools';
    for (const type of ['pointerdown', 'focusin']) {
      panelEl.addEventListener(type, event => {
        if (event.target.closest(formattingControl)) keepToolbarRange();
      }, true);
    }
    for (const type of ['pointerdown', 'keydown', 'input']) {
      contentEl.addEventListener(type, releaseToolbarRange);
    }
    $('#right-fmt-undo').addEventListener('click', () => {
      releaseToolbarRange();
      this.undoRightEditor();
    });
    $('#right-fmt-redo').addEventListener('click', () => {
      releaseToolbarRange();
      this.redoRightEditor();
    });

    const updateBoldButton = (range) => {
      const start = range.startContainer;
      const element = start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement;
      const bold = isBoldText(element);
      boldButton.classList.toggle('active', bold);
      boldButton.setAttribute('aria-pressed', String(bold));
    };
    const saveSelection = () => {
      if (!this.editingRightNodeId || (toolbarSession === this.imageSession && toolbarRange)) return;
      const range = editorSelection();
      if (!range || (range.collapsed && document.activeElement !== contentEl)) return;
      this.savedRightRange = range.cloneRange();
      const start = range.startContainer;
      const element = start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement;
      const cell = element.closest('.mf-table :is(th,td)');
      if (cell && !cell.closest('[data-cite]')) inlineTables.activate(cell);
      const family = getComputedStyle(element).fontFamily.split(',')[0].trim().replace(/^['"]|['"]$/g, '');
      if ([...fontFamilySelect.options].some(option => option.value === family)) fontFamilySelect.value = family;
      setFontSizeOption(fontSizeSelect, getFontSizeAt(range));
      updateBoldButton(range);
    };

    document.addEventListener('selectionchange', saveSelection);
    const imageWidth = $('#image-width');
    const imageWidthStep = 10;
    const selectImageAtCaret = (image) => {
      this.selectRightEditorImage(image);
      const caret = document.createRange();
      caret.setStartAfter(image);
      caret.collapse(true);
      setEditorSelection(caret);
    };
    contentEl.addEventListener('input', () => {
      if (this.activeImage && !this.activeImage.contains(editorSelection()?.startContainer || null)) this.selectRightEditorImage(null);
    });
    contentEl.addEventListener('click', event => {
      const cell = event.target.closest('.mf-table :is(th,td)');
      if (cell) {
        inlineTables.activate(cell);
        return;
      }
      const media = event.target.closest('img');
      if (!media) {
        if (this.activeImage) this.selectRightEditorImage(null);
        return;
      }
      selectImageAtCaret(media);
    });

    // The touch target stays on the image even if the drawer changes layout when the editor gets focus.
    let imageTap = null;
    contentEl.addEventListener('touchstart', (event) => {
      const touch = event.touches[0];
      const media = !event.target.closest('[data-cite]') && event.target.closest('img');
      imageTap = event.touches.length === 1 && media
        ? { image: media, touch, time: event.timeStamp } : null;
    }, { passive: true });
    contentEl.addEventListener('touchcancel', () => { imageTap = null; });
    contentEl.addEventListener('touchend', (event) => {
      const tap = imageTap;
      imageTap = null;
      if (!tap || !event.cancelable || !contentEl.contains(tap.image) || event.timeStamp - tap.time > 450) return;
      const touch = Array.from(event.changedTouches).find(item => item.identifier === tap.touch.identifier);
      if (!touch || Math.hypot(touch.clientX - tap.touch.clientX, touch.clientY - tap.touch.clientY) > 10) return;
      event.preventDefault();
      selectImageAtCaret(tap.image);
    }, { passive: false });
    const setSelectedImageWidth = (value) => {
      const image = this.activeImage;
      if (!contentEl.contains(image)) return;
      const previousWidth = editorImageWidth(image);
      const width = Number.isFinite(value)
        ? Math.max(Number(imageWidth.min), Math.min(Number(imageWidth.max), Math.round(value)))
        : previousWidth;
      imageWidth.value = width;
      if (image.style.width !== `${width}px`) {
        image.style.width = `${width}px`;
        this.saveRightEditorLocalState();
      }
    };
    const stepSelectedImageWidth = (step) => {
      if (contentEl.contains(this.activeImage)) setSelectedImageWidth(editorImageWidth(this.activeImage) + step);
    };
    imageWidth.addEventListener('change', () => setSelectedImageWidth(imageWidth.valueAsNumber));
    $('#image-width-smaller').addEventListener('click', () => stepSelectedImageWidth(-imageWidthStep));
    $('#image-width-larger').addEventListener('click', () => stepSelectedImageWidth(imageWidthStep));
    imageWidth.addEventListener('keydown', event => {
      if (!contentEl.contains(this.activeImage) || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
      event.preventDefault();
      const width = Number.isFinite(imageWidth.valueAsNumber) ? imageWidth.valueAsNumber : editorImageWidth(this.activeImage);
      setSelectedImageWidth(width + (event.key === 'ArrowUp' ? imageWidthStep : -imageWidthStep));
    });

    const copySelectedImage = async () => {
      const image = this.activeImage;
      if (!contentEl.contains(image)) return;
      const caret = editorSelection()?.cloneRange() || this.savedRightRange;
      contentEl.focus({ preventScroll: true });
      if (caret && contentEl.contains(caret.commonAncestorContainer)) setEditorSelection(caret);
      try {
        await writeEditorClipboardImage(image);
        showToast(this.i18n.t('editor.imageCopied'), 'success', 1800);
      } catch {
        if (image !== this.activeImage || !contentEl.contains(image)) return;
        contentEl.focus({ preventScroll: true });
        const copied = document.execCommand('copy');
        showToast(this.i18n.t(copied ? 'editor.imageCopied' : 'editor.imageCopyFailed'), copied ? 'success' : 'error', 2200);
      }
    };
    $('#copy-editor-image').addEventListener('click', copySelectedImage);

    const moreButton = $('#image-more');
    const moreMenu = $('#image-more-menu');
    const invertItem = $('#invert-editor-image');
    const closeMoreMenu = () => {
      moreMenu.hidden = true;
      moreButton.focus({ preventScroll: true });
    };
    moreButton.addEventListener('click', () => {
      if (!moreMenu.hidden) return closeMoreMenu();
      if (!contentEl.contains(this.activeImage)) return;
      invertItem.setAttribute('aria-checked', String(isInverted(this.activeImage)));
      const rect = moreButton.getBoundingClientRect();
      moreMenu.style.left = `${rect.left}px`;
      moreMenu.style.top = `${rect.bottom + 4}px`;
      moreMenu.hidden = false;
      this.clampToViewport(moreMenu);
      invertItem.focus({ preventScroll: true });
    });
    invertItem.addEventListener('click', () => {
      const image = this.activeImage;
      closeMoreMenu();
      if (!contentEl.contains(image)) return;
      // Text typed just before is its own step in the history.
      this.saveRightEditorLocalState();
      setInverted(image, !isInverted(image));
      this.saveRightEditorLocalState();
    });
    document.addEventListener('pointerdown', event => {
      if (!moreMenu.contains(event.target) && !moreButton.contains(event.target)) moreMenu.hidden = true;
    }, true);
    moreMenu.addEventListener('keydown', event => {
      if (event.key !== 'Escape' && event.key !== 'Tab') return;
      event.preventDefault();
      event.stopPropagation();
      closeMoreMenu();
    });
    panelEl.addEventListener('keydown', event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'c') return;
      if (this.activeImage?.matches('table') || !contentEl.contains(this.activeImage) || event.target.closest('input, select, textarea') || editorSelection()?.toString()) return;
      event.preventDefault();
      copySelectedImage();
    });
    contentEl.addEventListener('copy', event => {
      if (!event.clipboardData || this.activeImage?.matches('table') || !contentEl.contains(this.activeImage) || editorSelection()?.toString()) return;
      event.clipboardData.setData('text/html', editorImageClipboardHTML(this.activeImage));
      event.preventDefault();
    });
    for (const type of ['copy', 'cut']) {
      contentEl.addEventListener(type, event => {
        if (event.defaultPrevented || !event.clipboardData) return;
        const range = editorSelection();
        const html = range && !range.collapsed &&
          selectionClipboardHTML(range, content => this.formulasAsLatex() ? content
            : portableFormulas(content, text => this.renderer.formatNodeText(text)));
        if (!html) return;
        event.clipboardData.setData('text/html', html);
        event.clipboardData.setData('text/plain', window.getSelection().toString());
        event.preventDefault();
        if (type === 'cut') document.execCommand('delete');
      });
    }
    this.setupEditorImageDrag(contentEl);
    contentEl?.addEventListener('mouseup', saveSelection);
    contentEl?.addEventListener('keyup', saveSelection);

    // Prevent toolbar buttons and swatches from taking focus and clearing selection (EXCLUDE select elements!)
    panelEl.addEventListener('mousedown', event => {
      if (event.target.closest(formattingControl) && !event.target.closest('select')) event.preventDefault();
    });

    mathBtn?.addEventListener('click', () => {
      if (!this.editingRightNodeId) return;
      const session = this.imageSession;
      const captured = toolbarSession === session ? toolbarRange : null;
      const range = (captured || editorSelection() || this.savedRightRange)?.cloneRange() || document.createRange();
      releaseToolbarRange();
      if (!contentEl.contains(range.commonAncestorContainer)) {
        range.selectNodeContents(contentEl);
        range.collapse(false);
      }
      this.mathEditor.open(this.editingRightNodeId, (latexFormula) => {
        if (this.imageSession !== session || !this.editingRightNodeId || !contentEl.contains(range.commonAncestorContainer)) return;
        this.saveRightEditorLocalState();
        this.selectRightEditorImage(null);
        const source = document.createTextNode(latexFormula);
        range.deleteContents();
        range.insertNode(source);
        range.setStartAfter(source);
        range.collapse(true);
        contentEl.focus({ preventScroll: true });
        setEditorSelection(range);
        this.saveRightEditorLocalState();
      }, range.toString());
    });

    const restoreSelection = () => {
      const captured = toolbarSession === this.imageSession ? toolbarRange : null;
      const range = (captured || editorSelection() || this.savedRightRange)?.cloneRange();
      releaseToolbarRange();
      contentEl.focus({ preventScroll: true });
      if (!range || !contentEl.contains(range.commonAncestorContainer)) return editorSelection();
      setEditorSelection(range);
      return range;
    };

    const setEditorSelection = (range) => {
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      this.savedRightRange = range.cloneRange();
    };

    const selectionTools = {editorSelection, restoreSelection, setEditorSelection};
    this.editorMoves = bindEditorMoves(this, contentEl, editorCaretAtPoint, setEditorSelection);
    this.citations = initCitations(this, contentEl, selectionTools);
    const rich = initRichContent(this, contentEl, selectionTools);
    const inlineTables = initInlineTables(this, contentEl, selectionTools);

    const applyCmd = (cmd, val = null) => {
      this.saveRightEditorLocalState();
      const range = restoreSelection();
      if (!range) return;
      if (cmd === 'bold' && !range.collapsed) {
        const result = toggleBoldSelection(contentEl, range);
        if (!result) return;
        setEditorSelection(result);
        updateBoldButton(result);
      } else {
        document.execCommand(cmd, false, val);
        if (cmd === 'bold') {
          const bold = document.queryCommandState('bold');
          boldButton.classList.toggle('active', bold);
          boldButton.setAttribute('aria-pressed', String(bold));
        }
      }
      this.saveRightEditorLocalState();
    };

    const applyStyleToSelection = (styleProp, styleVal) => {
      this.saveRightEditorLocalState();
      const range = restoreSelection();
      const sel = window.getSelection();
      const targetVal = (styleVal === 'inherit' || styleVal === 'none' || styleVal === 'transparent' || !styleVal) ? '' : styleVal;

      if (!range) return;

      if (!range.collapsed) {
        const white = ['#ffffff', 'white', '#fafafa', '#f8fafc'].includes(targetVal.toLowerCase());
        const formatted = styleProp === 'backgroundColor'
          ? highlightTextSelection(contentEl, range, targetVal)
          : styleTextSelection(contentEl, range, {
            color: targetVal || 'var(--node-text-base-color, var(--color-text))',
            textShadow: white ? '0 1px 3px rgba(0,0,0,0.9), 0 0 2px #000' : 'none'
          });
        if (formatted) setEditorSelection(formatted);
        this.saveRightEditorLocalState();
        return;
      }

      if (range.collapsed) {
        // Collapsed cursor: handle color/highlight switching without corrupting contentEl
        let node = sel.anchorNode;
        let parentStyled = null;
        while (node && node !== contentEl) {
          if (node.nodeType === 1 && node.style) {
            if (styleProp === 'color' && (node.style.color || node.tagName === 'FONT')) {
              parentStyled = node;
              break;
            }
            if (styleProp === 'backgroundColor' && (node.style.backgroundColor || node.matches('mark'))) {
              parentStyled = node;
              break;
            }
          }
          node = node.parentNode;
        }

        if (parentStyled) {
          if (!targetVal && styleProp === 'backgroundColor') {
            const marker = document.createComment('');
            range.insertNode(marker);
            const highlighted = document.createRange();
            highlighted.selectNodeContents(parentStyled);
            const result = highlightTextSelection(contentEl, highlighted, '');
            if (contentEl.contains(marker)) {
              const caret = document.createRange();
              caret.setStartBefore(marker);
              caret.collapse(true);
              marker.remove();
              setEditorSelection(caret);
            } else if (result) {
              result.collapse(false);
              setEditorSelection(result);
            }
            this.saveRightEditorLocalState();
            return;
          }
          if (!targetVal) {
            // User clicked Default: exit the styled span cleanly
            const afterR = document.createRange();
            afterR.setStartAfter(parentStyled);
            afterR.collapse(true);
            sel.removeAllRanges();
            sel.addRange(afterR);
            const emptyNode = document.createTextNode('');
            afterR.insertNode(emptyNode);
            afterR.setStartAfter(emptyNode);
            afterR.collapse(true);
            sel.removeAllRanges();
            sel.addRange(afterR);
            this.savedRightRange = afterR.cloneRange();
            this.saveRightEditorLocalState();
            return;
          } else {
            // User wants a new style: break out and start new span
            const afterR = document.createRange();
            afterR.setStartAfter(parentStyled);
            afterR.collapse(true);
            sel.removeAllRanges();
            sel.addRange(afterR);
            const span = document.createElement('span');
            if (styleProp === 'color') span.style.color = targetVal;
            if (styleProp === 'backgroundColor') span.style.backgroundColor = targetVal;
            span.innerHTML = '&#8203;';
            afterR.insertNode(span);
            const newR = document.createRange();
            newR.setStart(span.firstChild, 1);
            newR.collapse(true);
            sel.removeAllRanges();
            sel.addRange(newR);
            this.savedRightRange = newR.cloneRange();
            this.saveRightEditorLocalState();
            return;
          }
        } else if (targetVal) {
          const span = document.createElement('span');
          if (styleProp === 'color') span.style.color = targetVal;
          if (styleProp === 'backgroundColor') span.style.backgroundColor = targetVal;
          span.innerHTML = '&#8203;';
          range.insertNode(span);
          const newR = document.createRange();
          newR.setStart(span.firstChild, 1);
          newR.collapse(true);
          sel.removeAllRanges();
          sel.addRange(newR);
          this.savedRightRange = newR.cloneRange();
          this.saveRightEditorLocalState();
          return;
        }
        return;
      }

    };

    fontFamilySelect.addEventListener('change', event => {
      const fontFamily = event.target.value;
      const range = restoreSelection();
      this.saveRightEditorLocalState();
      if (range && !range.collapsed) {
        const formatted = styleTextSelection(contentEl, range, { fontFamily });
        if (formatted) setEditorSelection(formatted);
      } else {
        contentEl.style.fontFamily = fontFamily;
      }
      this.saveRightEditorLocalState();
    });

    const applyRightFontSize = (value, relative = false) => {
      const range = restoreSelection();
      if (!range) return;
      const current = getFontSizeAt(range);
      const size = relative ? Math.max(10, Math.min(60, current + value)) : value;
      if (relative && size === current) return;
      this.saveRightEditorLocalState();
      const formatted = resizeTextSelection(contentEl, range, size);
      if (!formatted) {
        setFontSizeOption(fontSizeSelect, current);
        return;
      }
      setEditorSelection(formatted);
      setFontSizeOption(fontSizeSelect, size);
      this.saveRightEditorLocalState();
    };

    fontSizeSelect.addEventListener('change', (event) => applyRightFontSize(Number(event.target.value)));
    $('#right-fmt-font-grow')?.addEventListener('click', () => applyRightFontSize(2, true));
    $('#right-fmt-font-shrink')?.addEventListener('click', () => applyRightFontSize(-2, true));

    $('#right-fmt-bold')?.addEventListener('click', () => applyCmd('bold'));
    $('#right-fmt-italic')?.addEventListener('click', () => applyCmd('italic'));
    $('#right-fmt-underline')?.addEventListener('click', () => applyCmd('underline'));
    $('#right-fmt-strike')?.addEventListener('click', () => applyCmd('strikeThrough'));

    $('#right-fmt-bullet-list')?.addEventListener('click', () => {
      this.saveRightEditorLocalState();
      restoreSelection();
      toggleBulletList(contentEl);
      this.saveRightEditorLocalState();
    });

    $('#right-fmt-numbered-list')?.addEventListener('click', () => {
      this.saveRightEditorLocalState();
      restoreSelection();
      toggleNumberedList(contentEl);
      this.saveRightEditorLocalState();
    });

    $('#right-fmt-indent')?.addEventListener('click', () => {
      this.saveRightEditorLocalState();
      restoreSelection();
      indentSelection(contentEl);
      this.saveRightEditorLocalState();
    });

    $('#right-fmt-outdent')?.addEventListener('click', () => {
      this.saveRightEditorLocalState();
      restoreSelection();
      outdentSelection(contentEl);
      this.saveRightEditorLocalState();
    });

    const setRightAlignment = (align) => {
      this.saveRightEditorLocalState();
      const range = restoreSelection();
      if (range && alignCells(contentEl, range, align)) {
        setEditorSelection(range);
        this.saveRightEditorLocalState();
        return;
      }
      const aligned = range && alignEditorParagraphs(contentEl, range, align);
      if (aligned) setEditorSelection(aligned);
      else if (!range || !contentEl.hasChildNodes()) contentEl.style.textAlign = align;
      this.saveRightEditorLocalState();
    };

    $('#right-fmt-align-left')?.addEventListener('click', () => setRightAlignment('left'));
    $('#right-fmt-align-center')?.addEventListener('click', () => setRightAlignment('center'));
    $('#right-fmt-align-right')?.addEventListener('click', () => setRightAlignment('right'));

    const colorBtn = $('#right-fmt-color-btn');
    const colorPal = $('#right-color-palette');
    const hlBtn = $('#right-fmt-highlight-btn');
    const hlPal = $('#right-highlight-palette');

    colorBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      keepToolbarRange();
      colorPal?.classList.toggle('hidden');
      hlPal?.classList.add('hidden');
    });

    hlBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      keepToolbarRange();
      hlPal?.classList.toggle('hidden');
      colorPal?.classList.add('hidden');
    });

    colorPal?.querySelectorAll('.palette-swatch').forEach(swatch => {
      swatch.addEventListener('click', (e) => {
        e.stopPropagation();
        const color = swatch.dataset.color;
        applyStyleToSelection('color', color === 'inherit' ? '' : color);
        colorPal.classList.add('hidden');
      });
    });

    hlPal?.querySelectorAll('.palette-swatch').forEach(swatch => {
      swatch.addEventListener('click', (e) => {
        e.stopPropagation();
        const hl = swatch.dataset.highlight;
        applyStyleToSelection('backgroundColor', hl === 'none' ? 'transparent' : hl);
        hlPal.classList.add('hidden');
      });
    });

    const textMenu = $('#editor-text-menu');
    const textMenuActions = {
      note: rich.note, link: rich.openLink,
      copy: () => {
        restoreSelection();
        document.execCommand('copy');
      },
      bold: () => applyCmd('bold'),
      italic: () => applyCmd('italic'),
      underline: () => applyCmd('underline'),
      noHighlight: () => applyStyleToSelection('backgroundColor', ''),
      left: () => setRightAlignment('left'),
      center: () => setRightAlignment('center'),
      right: () => setRightAlignment('right')
    };
    const selectionAtPointer = (x, y) => {
      const range = editorSelection();
      if (!range || range.collapsed) return null;
      const hit = Array.from(range.getClientRects()).some(rect =>
        x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
      return hit ? range : null;
    };
    const openTextMenu = (x, y, range) => {
      releaseToolbarRange();
      if (range) setEditorSelection(range);
      keepToolbarRange();
      colorPal.classList.add('hidden');
      hlPal.classList.add('hidden');
      textMenu.setAttribute('aria-label', this.i18n.t('editor.textMenu'));
      textMenu.querySelector('[data-editor-command="copy"]').disabled = !range?.toString();
      textMenu.style.left = `${x}px`;
      textMenu.style.top = `${y}px`;
      textMenu.hidden = false;
      this.clampToViewport(textMenu);
      textMenu.querySelector('button:not(:disabled)').focus({ preventScroll: true });
    };

    let contextRange = null;
    contentEl.addEventListener('pointerdown', event => {
      if (event.button !== 2) return;
      contextRange = selectionAtPointer(event.clientX, event.clientY)?.cloneRange() || null;
      if (contextRange) event.preventDefault();
    });
    contentEl.addEventListener('contextmenu', event => {
      if (!this.editingRightNodeId || event.pointerType === 'touch') return;
      event.preventDefault();
      const { clientX: x, clientY: y } = event;
      const range = contextRange || selectionAtPointer(x, y) || editorCaretAtPoint(contentEl, x, y) || editorSelection();
      contextRange = null;
      openTextMenu(x, y, range);
    });
    contentEl.addEventListener('keydown', event => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      event.preventDefault();
      const range = editorSelection();
      const bounds = range?.getClientRects()[0] || contentEl.getBoundingClientRect();
      openTextMenu(bounds.left, bounds.bottom, range);
    });

    document.addEventListener('pointerdown', event => {
      if (textMenu.hidden || textMenu.contains(event.target)) return;
      textMenu.hidden = true;
      releaseToolbarRange();
    }, true);
    textMenu.addEventListener('click', event => {
      const command = event.target.closest('[data-editor-command]')?.dataset.editorCommand;
      if (!command) return;
      textMenu.hidden = true;
      textMenuActions[command]();
    });
    textMenu.addEventListener('keydown', event => {
      const { key } = event;
      if (!['Escape', 'Tab', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (key === 'Escape' || key === 'Tab') {
        textMenu.hidden = true;
        restoreSelection();
        return;
      }
      const buttons = [...textMenu.querySelectorAll('button:not(:disabled)')];
      const current = buttons.indexOf(document.activeElement);
      const offset = key === 'ArrowDown' ? 1 : -1;
      let next = (current + offset + buttons.length) % buttons.length;
      if (key === 'Home') next = 0;
      if (key === 'End') next = buttons.length - 1;
      buttons[next].focus({ preventScroll: true });
    });
  }

  updateLangLabel() {
    const label = $('#lang-label');
    label.textContent = this.i18n.getLang().toUpperCase();
  }
}

// ==================== BOOT ====================
const initApp = () => {
  const app = new App();
  window.app = app;
  window.mindflowApp = app;
  app.init();
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
