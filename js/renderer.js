import { stripCitations, paintCitedLines } from './citations.js';
import { safeRichHTML } from './rich_content.js';
import { safeHTML } from './safe_html.js';
import { $, createElement, createBezierEasing, escapeNodeText } from './utils.js';
import { handleSmartTab, handleSmartEnter, handleSmartSpace, handleSmartBackspace, handleSmartInput } from './smart_editor.js';
import { BASIC_NODE_MIN_HEIGHT, BASIC_NODE_MIN_WIDTH } from './layout.js';
import { measureListLines, unwrapListLines, wrapListLines } from './list_lines.js';
import { addImageResizeHandle } from './image_resize.js';
import { resolveArrowSize } from './mindmap.js';
import { renderDrawingPreview } from './drawing_svg.js';
import { LineLayers, orderLines } from './line_layers.js';
import { showNodeIcon } from './node_icons.js';
import { showNodeBorder } from './node_borders.js';
import { formulaLines } from './latex_parts.js';

let gapId = 0;
// On a Mac, Control + click is a right click, and Command + click adds to the selection.
const onMac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');
export const addsToSelection = e => Boolean(e.metaKey || e.ctrlKey && !onMac);

const nodeToggleSelector = '.mf-cite, .video-play, .collapse-toggle, .node-visibility-control, a[href], .node-notes-popover, .node-notes-badge';
const NODE_CORNER_RADIUS = 12;
// What takes a condition underneath when it stands in a display formula.
const takesLimits = /\\(?:max|min|sup|inf|lim|limsup|liminf|argmax|argmin|sum|prod|bigcup|bigcap|operatorname\*\{[^{}]*\})\s*[_^]/;
const nodeTextTags = /(<\/?(?:span|div|p|b|strong|i|em|u|s|strike|font|mark|img|br|ul|ol|li|a|table|tbody|thead|tr|th|td)\b[^>]*>)/gi;

const escapeFormula = tex => tex.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function getEditorLineBreaks(text) {
  const breaks = [];
  const spans = [];
  const tokens = /\r\n?|\n|<(\/?)(br|div|p|ul|ol|li|span)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
  for (const match of text.matchAll(tokens)) {
    const [token, closing, tag] = match;
    if (tag?.toLowerCase() === 'span') {
      // The paragraph editor can use block spans inside an existing wrapper.
      const block = closing ? spans.pop() : /\sstyle\s*=\s*(?:"[^"]*\bdisplay\s*:\s*block\b[^"]*"|'[^']*\bdisplay\s*:\s*block\b[^']*')/i.test(token);
      if (!closing) spans.push(block);
      if (!block) continue;
    }
    breaks.push({ start: match.index, end: match.index + token.length });
  }
  return breaks;
}

function hasVisibleLineContent(text) {
  return Boolean(text
    .replace(nodeTextTags, tag => /^<img\b/i.test(tag) ? '\uFFFC' : '')
    .replace(/&(?:nbsp|#0*160|#x0*a0);|[\u200B\uFEFF]/gi, '')
    .trim());
}

function distanceToNodeOutline(halfWidth, halfHeight, unitX, unitY) {
  const x = Math.abs(unitX);
  const y = Math.abs(unitY);
  const wallDistance = 1 / Math.max(x / halfWidth, y / halfHeight);
  const radius = Math.min(NODE_CORNER_RADIUS, halfWidth, halfHeight);
  const cornerX = halfWidth - radius;
  const cornerY = halfHeight - radius;
  if (x * wallDistance <= cornerX || y * wallDistance <= cornerY) return wallDistance;

  // The ray reaches a rounded corner. Use its intersection with the corner arc.
  const projection = x * cornerX + y * cornerY;
  const perpendicular = x * cornerY - y * cornerX;
  return projection + Math.sqrt(Math.max(0, radius * radius - perpendicular * perpendicular));
}

export class Renderer {
  constructor(canvasElement, svgElement, i18n) {
    this.canvas = canvasElement;
    this.i18n = i18n;
    this.nodesContainer = document.getElementById('nodes-container') || canvasElement;
    this.svg = svgElement;
    this.nodeElements = new Map();
    this.renderedNodeText = new WeakMap();
    this.renderedNodeDrawings = new WeakMap();
    this.connectorElements = new Map();
    this.lineLayers = new LineLayers(this.nodesContainer);
    this.nodeStack = new Map();
    this.lineLevels = new Map();
    this.treeLines = [];
    this.nodeBorders = new WeakMap();
    this.arrowMarkerCache = new Map();
    
    // Callbacks
    this.onNodeClick = null;
    this.onNodeDoubleClick = null;
    this.onNodeContextMenu = null;
    this.onNodeDragStart = null;
    this.onNodeDragMove = null;
    this.onNodeDragEnd = null;
    this.onNodeTextChange = null;
    this.onCollapseToggle = null;
    this.onNodeVisibilityToggle = null;
    this.onNodeResize = null;
    this.onNodeImagesUpdate = null;
    this.onLineClick = null;
    this.onFreeLineClick = null;
    this.selectedConnectionId = null;
    this.currentConnections = [];

    // Easing & Animation Sync State
    this.easeCubic = createBezierEasing(0.16, 1, 0.3, 1);
    this.lastRenderedPositions = new Map();
    this.connectorAnimFrame = null;

    // Drag State
    this.dragState = {
      isDragging: false,
      dragNodeId: null,
      startX: 0,
      startY: 0,
      initialLeft: 0,
      initialTop: 0,
      currentClientX: null,
      currentClientY: null,
      currentDropTargetEl: null,
      rafPending: null,
      timeout: null
    };

    // Bind event handlers
    this.handleMouseMove = this.handleMouseMove.bind(this);
    this.handleMouseUp = this.handleMouseUp.bind(this);
    this.handleTouchMove = this.handleTouchMove.bind(this);
    this.handleTouchEnd = this.handleTouchEnd.bind(this);
    
    this.initDragDrop();
  }

  /**
   * Full render of entire mindmap tree
   */
  /**
   * Full render of entire mindmap tree(s)
   */
  renderTree(rootNode, layoutData, globalLineStyle = {}, allLinesSelected = false, connections = [], selectedLineChildId = null) {
    if (!layoutData) return;
    this.currentRootNode = rootNode;
    this.currentLayoutData = layoutData;
    this.globalLineStyle = globalLineStyle;
    this.allLinesSelected = allLinesSelected;
    this.selectedLineChildId = selectedLineChildId;
    this.currentConnections = connections || [];

    // A dense map would otherwise rewrite every connector on every animation frame.
    const compactBudget = navigator.hardwareConcurrency <= 4 || navigator.deviceMemory <= 4;
    const animationLimit = compactBudget ? 60 : 150;
    const instantLayout = layoutData.length + this.currentConnections.length >= animationLimit
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.nodesContainer.classList.toggle('instant-layout', instantLayout);
    const currentLayoutIds = new Set(layoutData.map(item => item.id));

    // 1. Remove DOM elements no longer in layout
    for (const [nodeId, element] of this.nodeElements.entries()) {
      if (!currentLayoutIds.has(nodeId)) {
        element.remove();
        this.nodeElements.delete(nodeId);
      }
    }

    // 2. Render/Update DOM nodes
    layoutData.forEach(layoutInfo => {
      const node = layoutInfo.node;
      if (!node) return;
      let element = this.nodeElements.get(node.id);
      if (element) {
        this.updateNodeElement(node, layoutInfo);
      } else {
        this.createNodeElement(node, layoutInfo);
      }
    });

    this.updateStacking(layoutData);
    this.measureNodeBorders();

    // 3. Render SVG Connectors with synchronized animation
    if (this.connectorAnimFrame) {
      cancelAnimationFrame(this.connectorAnimFrame);
      this.connectorAnimFrame = null;
    }

    // Check if any existing node changed positions
    let hasMoved = false;
    if (this.lastRenderedPositions && this.lastRenderedPositions.size > 0 && !this.dragState.isDragging) {
      for (const l of layoutData) {
        const prev = this.lastRenderedPositions.get(l.id);
        if (prev && (Math.abs(prev.x - l.x) > 1 || Math.abs(prev.y - l.y) > 1)) {
          hasMoved = true;
          break;
        }
      }
    }

    if (!hasMoved || instantLayout) {
      this.renderConnectors(rootNode, layoutData, this.currentConnections);
      this.lastRenderedPositions = new Map(layoutData.map(l => [l.id, { x: l.x, y: l.y, width: l.width, height: l.height }]));
    } else {
      const startTime = performance.now();
      const duration = 300; // Matches CSS transition duration (300ms)
      const oldPositions = new Map(this.lastRenderedPositions);

      const step = (now) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / duration);
        const ease = this.easeCubic ? this.easeCubic(progress) : progress;

        const interpolatedLayout = layoutData.map(l => {
          const old = oldPositions.get(l.id);
          if (!old) return l; // New nodes are already at target position
          const curX = old.x + (l.x - old.x) * ease;
          const curY = old.y + (l.y - old.y) * ease;
          const curW = old.width + ((l.width || old.width) - old.width) * ease;
          const curH = old.height + ((l.height || old.height) - old.height) * ease;
          return {
            ...l,
            x: curX,
            y: curY,
            width: curW,
            height: curH
          };
        });

        this.renderConnectors(rootNode, interpolatedLayout, this.currentConnections);

        if (progress < 1) {
          this.connectorAnimFrame = requestAnimationFrame(step);
        } else {
          this.connectorAnimFrame = null;
          this.renderConnectors(rootNode, layoutData, this.currentConnections);
          this.lastRenderedPositions = new Map(layoutData.map(l => [l.id, { x: l.x, y: l.y, width: l.width, height: l.height }]));
        }
      };

      this.connectorAnimFrame = requestAnimationFrame(step);
    }
  }

  /**
   * Where nodes overlap, the one closer to its central topic is on top, whatever
   * branch it is in. Of two children of one parent, the one higher on the map is
   * on top. Nodes of one level with different parents follow their parents.
   */
  updateStacking(layoutData) {
    const layout = new Map(layoutData.map(info => [info.id, info]));
    const center = ({ y, height }) => y + height / 2;
    const byHeight = infos => infos.sort((a, b) => center(a) - center(b));
    const levels = [];
    let level = byHeight(layoutData.filter(info => info.depth === 0));
    while (level.length) {
      levels.push(level);
      level = level.flatMap(({ id, node }) => node.collapsed ? []
        : byHeight((node.children || []).map(child => layout.get(child.id)).filter(Boolean)
          .map(info => ({ ...info, parent: id }))));
    }
    let stack = 0;
    this.nodeStack = new Map();
    this.lineLevels = new Map();
    for (const infos of levels.reverse()) {
      for (const { id, parent } of infos.reverse()) {
        // The lines from one parent go right below its lowest child, over all that the children cover.
        if (parent && !this.lineLevels.has(parent)) this.lineLevels.set(parent, ++stack);
        this.nodeStack.set(id, ++stack);
        this.nodeElements.get(id)?.style.setProperty('--node-stack', stack);
      }
      // Leaves room for the hovered and the selected node of this level.
      for (const { id } of infos) this.nodeElements.get(id)?.style.setProperty('--node-level-top', stack + 1);
      stack += 2;
    }
  }

  /**
   * Create DOM element for a node
   */
  createNodeElement(node, layoutInfo) {
    const isRoot = layoutInfo.depth === 0;
    const element = document.createElement('div');
    element.className = `mindmap-node ${isRoot ? 'root-node' : ''} animate-node-appear`;
    element.dataset.nodeId = node.id;
    
    element.style.position = 'absolute';
    element.style.left = `${layoutInfo.x}px`;
    element.style.top = `${layoutInfo.y}px`;
    if (layoutInfo.width) element.style.width = `${layoutInfo.width}px`;
    if (layoutInfo.height) {
      element.style.minHeight = `${layoutInfo.height}px`;
      element.style.height = 'auto';
    }

    this.updateNodeAppearance(element, node);

    // Top-Left Icon Badge
    if (node.icon) {
      const iconBadge = document.createElement('div');
      iconBadge.className = 'node-icon-badge';
      showNodeIcon(iconBadge, node.icon);
      element.appendChild(iconBadge);
    }

    this.updateNote(element, node);

    // Node Images (Multiple & Resizable)
    const imagesList = node.images || (node.image ? [node.image] : []);
    if (imagesList.length > 0) {
      const imgContainer = document.createElement('div');
      imgContainer.className = 'node-images-container';
      imagesList.forEach((srcObj, idx) => {
        imgContainer.appendChild(this.renderImageWrapper(srcObj, idx, node));
      });
      element.appendChild(imgContainer);
    }

    // Node Header & Text
    const header = document.createElement('div');
    header.className = 'node-header';

    const textSpan = document.createElement('div');
    textSpan.className = 'node-text';
    textSpan.contentEditable = 'false';
    this.renderNodeText(textSpan, node);

    if (this.containsRealMath(node.text)) {
      element.classList.add('has-math');
    }

    // Apply Node Formatting Properties
    if (node.fontSize) textSpan.style.fontSize = `${node.fontSize}px`;
    if (node.fontFamily) textSpan.style.fontFamily = node.fontFamily;
    if (node.highlightColor && node.highlightColor !== 'none') {
      textSpan.style.backgroundColor = node.highlightColor;
      textSpan.style.padding = '2px 6px';
      textSpan.style.borderRadius = '3px';
      textSpan.style.color = '#0F172A';
    } else if (node.textColor && node.textColor !== 'inherit') {
      textSpan.style.color = node.textColor;
      const tc = node.textColor.toLowerCase();
      if (tc === '#ffffff' || tc === '#fafafa' || tc === '#f8fafc' || tc === 'white' || tc === 'rgb(255, 255, 255)') {
        textSpan.style.textShadow = '0 1px 3px rgba(0,0,0,0.9), 0 0 2px #000';
      } else {
        textSpan.style.textShadow = '';
      }
    }
    textSpan.style.setProperty('--node-text-base-color', textSpan.style.color);
    if (node.fontWeight) textSpan.style.fontWeight = node.fontWeight;
    if (node.fontStyle) textSpan.style.fontStyle = node.fontStyle;
    if (node.textDecoration) textSpan.style.textDecoration = node.textDecoration;
    if (node.textAlign) textSpan.style.textAlign = node.textAlign;

    header.appendChild(textSpan);
    element.appendChild(header);
    this.renderNodeDrawing(element, node.drawing);

    this.updateCollapseControls(node, element, isRoot, layoutInfo.hiddenChildren);

    // Resize Handle
    const resizeHandle = document.createElement('div');
    resizeHandle.className = 'resize-handle';
    resizeHandle.title = 'Resize Node';
    element.appendChild(resizeHandle);

    // Mouse Drag Resize
    const initResize = (clientX, clientY) => {
      const startWidth = element.offsetWidth;
      const startHeight = element.offsetHeight;
      const startX = clientX;
      const startY = clientY;
      const scale = this.getCanvasScale ? this.getCanvasScale() : 1.0;

      const onMove = (moveEvt) => {
        const currentX = moveEvt.clientX ?? moveEvt.touches?.[0]?.clientX;
        const currentY = moveEvt.clientY ?? moveEvt.touches?.[0]?.clientY;
        if (currentX == null || currentY == null) return;

        const newW = Math.max(120, Math.round(startWidth + (currentX - startX) / scale));
        const newH = Math.max(40, Math.round(startHeight + (currentY - startY) / scale));
        element.style.width = `${newW}px`;
        element.style.minHeight = `${newH}px`;
        if (this.onNodeResize) this.onNodeResize(node.id, newW, newH);
      };

      const onEnd = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onEnd);
        window.removeEventListener('touchmove', onMove);
        window.removeEventListener('touchend', onEnd);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onEnd);
      window.addEventListener('touchmove', onMove, { passive: true });
      window.addEventListener('touchend', onEnd);
    };

    resizeHandle.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      initResize(e.clientX, e.clientY);
    });

    resizeHandle.addEventListener('touchstart', (e) => {
      e.stopPropagation();
      if (e.touches && e.touches[0]) {
        initResize(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, { passive: true });

// Paste Images or Formatted Text onto Node
    element.addEventListener('paste', (e) => {
      const clipboardData = e.clipboardData || window.clipboardData;
      if (!clipboardData) return;

      // Image paste is handled by the app's rich-text editor.
      if (Array.from(clipboardData.items || []).some(item => item.type.startsWith('image/'))) return;

      if (textSpan.isContentEditable) {
        e.preventDefault();
        const text = clipboardData.getData('text/plain');
        document.execCommand('insertText', false, text);
      }
    });

    // Touch Interaction State
    let touchStartX = 0;
    let touchStartY = 0;
    let lastTapTime = 0;
    let touchOpenedMenu = false;
    let touchAdds = false; // Ctrl is held on the keyboard of a touchscreen computer.

    element.addEventListener('touchstart', (e) => {
      if (e.target.closest(`${nodeToggleSelector}, .resize-handle, .node-notes-badge`) || textSpan.isContentEditable) return;
      
      touchOpenedMenu = false;
      const touch = e.touches[0];
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      touchAdds = addsToSelection(e);
      if (touchAdds) return; // As with the mouse, this neither drags nor opens the menu.

      this.dragState.timeout = setTimeout(() => {
        if (this.onNodeContextMenu) {
          touchOpenedMenu = true;
          this.onNodeContextMenu(node.id, { clientX: touchStartX, clientY: touchStartY });
        }
      }, 1000);

      this.dragState.dragNodeId = node.id;
      this.dragState.startX = touch.clientX;
      this.dragState.startY = touch.clientY;
      this.dragState.initialLeft = parseFloat(element.style.left) || 0;
      this.dragState.initialTop = parseFloat(element.style.top) || 0;
      this.dragState.isDragging = false;
    }, { passive: false });

    element.addEventListener('touchmove', (e) => {
      const touch = e.touches[0];
      if (Math.abs(touch.clientX - touchStartX) > 10 || Math.abs(touch.clientY - touchStartY) > 10) {
        clearTimeout(this.dragState.timeout);
        this.dragState.timeout = null;
        touchAdds &&= 'moved';
      }
    }, { passive: true });

    element.addEventListener('touchend', (e) => {
      if (e.target.closest(nodeToggleSelector)) return;
      if (touchOpenedMenu) {
        // The menu may open under the finger. Lifting must not close it or press an item.
        touchOpenedMenu = false;
        if (e.cancelable) e.preventDefault();
        lastTapTime = 0;
        this.handleMouseUp(e);
        return;
      }
      if (touchAdds) {
        // The browser would follow up with a click, which would take the node out again.
        if (e.cancelable) e.preventDefault();
        if (touchAdds !== 'moved') this.onNodeClick?.(node.id, true);
        touchAdds = false;
        lastTapTime = 0;
        return;
      }
      if (this.dragState.isDragging) {
        this.handleMouseUp(e);
        lastTapTime = 0;
        return;
      }
      
      const now = Date.now();
      if (now - lastTapTime < 300) {
        // The editor opens under the finger. Do not let the late click press its buttons.
        if (e.cancelable) e.preventDefault();
        if (this.onNodeDoubleClick) this.onNodeDoubleClick(node.id);
      } else {
        if (this.onNodeClick) this.onNodeClick(node.id);
      }
      lastTapTime = now;

      this.handleMouseUp(e);
    });

    // Read when the button goes down: the key is often let go before the button.
    let addToSelection = false;
    element.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest(nodeToggleSelector)) return;
      // Prevent click from putting caret into text if not in editing mode
      if (!textSpan.isContentEditable || textSpan.contentEditable === 'false') {
        window.getSelection()?.removeAllRanges();
      }
      if (this.onNodeClick) this.onNodeClick(node.id, addToSelection);
      addToSelection = false;
    });

    element.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      if (addsToSelection(e)) return;
      const note = e.target.closest('.node-notes-popover');
      if (note) {
        e.preventDefault();
        this.onNoteEdit?.(node.id, note);
        return;
      }
      if (e.target.closest(nodeToggleSelector)) return;
      if (this.onNodeDoubleClick) this.onNodeDoubleClick(node.id);
    });

    element.addEventListener('keydown', (e) => {
      if (e.target.closest(nodeToggleSelector) && [' ', 'Enter', 'Tab'].includes(e.key)) e.stopPropagation();
    });

    element.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.dragState.timeout) {
        clearTimeout(this.dragState.timeout);
        this.dragState.timeout = null;
      }
      this.dragState.dragNodeId = null;
      this.dragState.isDragging = false;
      touchOpenedMenu = true;
      if (this.onNodeContextMenu) this.onNodeContextMenu(node.id, e);
    });

    element.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return; // Only drag on left click (button 0)
      addToSelection = addsToSelection(e);
      if (e.target.closest(`${nodeToggleSelector}, .resize-handle, .node-notes-badge`)) return;
      // If currently editing this node, allow normal text interaction
      if (textSpan.isContentEditable && textSpan.contentEditable !== 'false') return;
      // Prevent browser from placing cursor/selecting text on single click
      e.preventDefault();
      e.stopPropagation();
      if (addToSelection) return; // A small slip of the hand must not move the node.
      
      this.dragState.dragNodeId = node.id;
      this.dragState.startX = e.clientX;
      this.dragState.startY = e.clientY;
      this.dragState.initialLeft = parseFloat(element.style.left) || 0;
      this.dragState.initialTop = parseFloat(element.style.top) || 0;
      this.dragState.isDragging = false;
    });

    this.nodeElements.set(node.id, element);
    this.nodesContainer.appendChild(element);
    return element;
  }

  /** The width a node needs to show its widest picture, formula or table whole. */
  mediaWidth(element) {
    const media = element.querySelectorAll('.node-images-container, .node-drawing:not([hidden]), .node-text :is(img, table, .katex-rendered)');
    if (!media.length) return 0;
    const around = element.offsetWidth - element.querySelector('.node-text').offsetWidth;
    // On-screen sizes include the zoom of the canvas.
    const scale = element.getBoundingClientRect().width / element.offsetWidth || 1;
    let widest = 0;
    for (const item of media) {
      let width = item.offsetWidth;
      // These fill the line, so measure what is in them.
      if (item.matches('.katex-block, .node-images-container')) {
        const range = document.createRange();
        range.selectNodeContents(item.querySelector('.katex-html') || item);
        width = Math.ceil(range.getBoundingClientRect().width / scale);
      }
      const { marginLeft, marginRight } = getComputedStyle(item);
      width += (parseFloat(marginLeft) || 0) + (parseFloat(marginRight) || 0);
      width += parseFloat(item.closest('.list-line')?.style.getPropertyValue('--list-indent')) || 0;
      widest = Math.max(widest, width);
    }
    return widest + around;
  }

  measureNode(node) {
    const element = this.nodeElements.get(node.id);
    const isRoot = element.matches('.root-node:not([data-basic-node-style])');
    const { width, height, minHeight, transition } = element.style;
    element.style.transition = 'none';
    element.style.minHeight = '0';
    element.style.height = 'auto';
    element.style.width = 'max-content';
    measureListLines(element);
    // Measure the height at the exact width that layout will use.
    element.style.width = node.customWidth ? `${node.customWidth}px` : 'max-content';
    const automaticMinWidth = isRoot ? 0 : BASIC_NODE_MIN_WIDTH;
    // Text wraps at 360 px. Pictures, formulas and tables may widen a node to 720 px,
    // and tables created at a set width take all of it.
    let maxWidth = Math.max(360, Math.min(720, this.mediaWidth(element)));
    for (const table of element.querySelectorAll('.node-text table[data-full-width]')) {
      const around = element.offsetWidth - table.closest('.node-text').offsetWidth;
      maxWidth = Math.max(maxWidth, table.offsetWidth + around);
    }
    const measuredWidth = node.customWidth ? element.offsetWidth : Math.max(automaticMinWidth, Math.min(element.offsetWidth, maxWidth));
    element.style.width = `${measuredWidth}px`;
    const automaticMinHeight = isRoot ? 0 : BASIC_NODE_MIN_HEIGHT;
    const measuredHeight = Math.max(element.offsetHeight, node.customHeight || automaticMinHeight);
    Object.assign(element.style, { width, height, minHeight });
    // Flush the restored geometry before transitions are re-enabled.
    void element.offsetWidth;
    element.style.transition = transition;
    return { width: measuredWidth, height: measuredHeight };
  }

  /**
   * Update existing node element
   */
  updateNodeElement(node, layoutInfo) {
    const element = this.nodeElements.get(node.id);
    if (!element) return;

    element.style.left = `${layoutInfo.x}px`;
    element.style.top = `${layoutInfo.y}px`;
    if (layoutInfo.width) element.style.width = `${layoutInfo.width}px`;
    if (layoutInfo.height) {
      element.style.minHeight = `${layoutInfo.height}px`;
      element.style.height = 'auto';
    }

    const isRoot = layoutInfo.depth === 0;
    
    // Update text & formatting
    const textSpan = element.querySelector('.node-text');
    if (textSpan && !textSpan.isContentEditable) {
      this.renderNodeText(textSpan, node);
      if (this.containsRealMath(node.text)) {
        element.classList.add('has-math');
      } else {
        element.classList.remove('has-math');
      }
      textSpan.style.fontSize = node.fontSize ? `${node.fontSize}px` : '';
      textSpan.style.fontFamily = node.fontFamily || '';
      if (node.highlightColor && node.highlightColor !== 'none') {
        textSpan.style.backgroundColor = node.highlightColor;
        textSpan.style.padding = '2px 6px';
        textSpan.style.borderRadius = '3px';
        textSpan.style.color = '#0F172A';
      } else if (node.textColor && node.textColor !== 'inherit') {
        textSpan.style.backgroundColor = '';
        textSpan.style.padding = '';
        textSpan.style.borderRadius = '';
        textSpan.style.color = node.textColor;
        const tc = node.textColor.toLowerCase();
        if (tc === '#ffffff' || tc === '#fafafa' || tc === '#f8fafc' || tc === 'white' || tc === 'rgb(255, 255, 255)') {
          textSpan.style.textShadow = '0 1px 3px rgba(0,0,0,0.9), 0 0 2px #000';
        } else {
          textSpan.style.textShadow = '';
        }
      } else {
        textSpan.style.backgroundColor = '';
        textSpan.style.padding = '';
        textSpan.style.borderRadius = '';
        textSpan.style.color = '';
        textSpan.style.textShadow = '';
      }
      textSpan.style.setProperty('--node-text-base-color', textSpan.style.color);
      textSpan.style.fontWeight = node.fontWeight || 'normal';
      textSpan.style.fontStyle = node.fontStyle || 'normal';
      textSpan.style.textDecoration = node.textDecoration || 'none';
      textSpan.style.textAlign = node.textAlign || 'left';
    }

    // Update top-left icon badge
    let iconBadge = element.querySelector('.node-icon-badge');
    if (node.icon) {
      if (!iconBadge) {
        iconBadge = document.createElement('div');
        iconBadge.className = 'node-icon-badge';
        element.appendChild(iconBadge);
      }
      showNodeIcon(iconBadge, node.icon);
    } else if (iconBadge) {
      iconBadge.remove();
    }

    this.updateNote(element, node);

    // Update images container
    let imgContainer = element.querySelector('.node-images-container');
    const imagesList = node.images || (node.image ? [node.image] : []);
    if (imagesList.length > 0) {
      if (!imgContainer) {
        imgContainer = document.createElement('div');
        imgContainer.className = 'node-images-container';
        element.insertBefore(imgContainer, element.querySelector('.node-header'));
      }
      imagesList.forEach((item, idx) => {
        const src = typeof item === 'string' ? item : item.src;
        const width = Number(item.width) || 160;
        const current = imgContainer.children[idx];
        if (current?.firstElementChild.getAttribute('src') === src &&
            current.dataset.width === String(width)) return;
        const wrapper = this.renderImageWrapper(item, idx, node);
        if (current) current.replaceWith(wrapper);
        else imgContainer.appendChild(wrapper);
      });
      while (imgContainer.children.length > imagesList.length) imgContainer.lastElementChild.remove();
    } else if (imgContainer) {
      imgContainer.remove();
    }

    this.renderNodeDrawing(element, node.drawing);
    this.updateCollapseControls(node, element, isRoot, layoutInfo.hiddenChildren);

    // Update colors
    const wasSelected = element.classList.contains('selected');
    const wasAlsoSelected = element.classList.contains('also-selected');
    const wasEditing = element.classList.contains('editing');
    const hadMath = element.classList.contains('has-math');
    element.className = `mindmap-node ${isRoot ? 'root-node' : ''}`;
    if (wasSelected) element.classList.add('selected');
    if (wasAlsoSelected) element.classList.add('also-selected');
    if (wasEditing) element.classList.add('editing');
    if (hadMath) element.classList.add('has-math');
    this.updateNodeAppearance(element, node);
  }

  updateNodeAppearance(element, { color, basicStyle, borderStyle }) {
    showNodeBorder(element, borderStyle);
    element.toggleAttribute('data-basic-node-style', basicStyle === true);
    if (typeof color === 'string' && color.trim()) {
      element.dataset.nodeColor = color.trim().toLowerCase();
      element.style.setProperty('--custom-node-color', color);
    } else {
      delete element.dataset.nodeColor;
      element.style.removeProperty('--custom-node-color');
    }
  }

  updateNote(element, node) {
    let badge = element.querySelector('.node-notes-badge');
    let popover = element.querySelector('.node-notes-popover');
    if (!node.notes) {
      badge?.remove();
      popover?.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement('button');
      badge.className = 'node-notes-badge';
      badge.type = 'button';
      badge.textContent = '📝';
      badge.setAttribute('aria-expanded', 'false');
      popover = document.createElement('div');
      popover.className = 'node-notes-popover';
      element.append(badge, popover);
      badge.addEventListener('click', e => {
        e.stopPropagation();
        const open = popover.classList.toggle('open');
        badge.setAttribute('aria-expanded', String(open));
        popover.classList.remove('popover-left');
        if (open && popover.getBoundingClientRect().right > window.innerWidth - 12) {
          popover.classList.add('popover-left');
        }
      });
      let lastTap = 0;
      popover.addEventListener('touchend', e => {
        const now = Date.now();
        if (now - lastTap < 320 && !e.touches.length) {
          if (e.cancelable) e.preventDefault();
          this.onNoteEdit?.(node.id, popover);
        }
        lastTap = now;
      });
    }
    badge.title = this.i18n.t('node.notes');
    badge.setAttribute('aria-label', badge.title);
    popover.title = this.i18n.t('rich.editNote');
    if (popover.textContent !== node.notes) popover.textContent = node.notes;
  }

  renderNodeText(element, node) {
    const markup = this.renderCitedText?.(node) ?? safeRichHTML(this.formatNodeText(node.text));
    if (this.renderedNodeText.get(element) === markup) return;
    const matchesCurrentText = this.renderedNodeText.has(element) && this.getNodeTextHTML(element) === markup;
    this.renderedNodeText.set(element, markup);
    if (matchesCurrentText) return;
    element.innerHTML = markup;
    wrapListLines(element);
    paintCitedLines(element);

    const occurrences = new Map();
    for (const image of element.querySelectorAll('img[src]')) {
      if (image.closest('[data-cite]')) {
        image.addEventListener('load', () => this.onImageLoad?.(), {once:true});
        continue;
      }
      const source = image.getAttribute('src');
      const occurrence = occurrences.get(source) || 0;
      occurrences.set(source, occurrence + 1);

      const frame = document.createElement('span');
      frame.className = 'inline-image-frame';
      const oldWidth = parseFloat(image.getAttribute('width'));
      frame.style.width = image.style.width || (oldWidth > 0 ? `${oldWidth}px` : '');
      frame.style.display = image.style.display || 'block';
      frame.style.float = image.style.float;
      frame.style.verticalAlign = image.style.verticalAlign;
      frame.style.marginTop = image.style.marginTop || '6px';
      frame.style.marginBottom = image.style.marginBottom || '6px';
      image.before(frame);
      frame.appendChild(image);
      if (image.dataset.mindflowVideo) {
        const play = document.createElement('button');
        play.type = 'button';
        play.className = 'video-play';
        play.dataset.video = image.dataset.mindflowVideo;
        play.title = this.i18n.t('video.play');
        play.setAttribute('aria-label', play.title);
        play.addEventListener('click', () => this.onVideoPlay?.(play.dataset.video));
        frame.appendChild(play);
      }
      image.addEventListener('load', () => {
        if (image.isConnected) this.onImageLoad?.();
      }, { once: true });
      addImageResizeHandle(frame, image, {
        getScale: () => this.getCanvasScale?.() || 1,
        minWidth: 24,
        maxWidth: 1600,
        onResize: width => this.onInlineImageResize?.(node.id, source, occurrence, width)
      });
    }
  }

  renderNodeDrawing(element, strokes) {
    if (this.renderedNodeDrawings.get(element) === strokes) return;
    let preview = element.querySelector('.node-drawing');
    if (!strokes?.length) {
      preview?.remove();
      this.renderedNodeDrawings.delete(element);
      return;
    }
    if (!preview) {
      preview = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      preview.setAttribute('class', 'node-drawing');
      preview.setAttribute('aria-hidden', 'true');
      element.querySelector('.node-header').after(preview);
    }
    renderDrawingPreview(preview, strokes);
    this.renderedNodeDrawings.set(element, strokes);
  }

  getNodeTextHTML(element) {
    if (!element.querySelector('.inline-image-frame,[data-cite],.list-line,.list-marker')) return element.innerHTML;
    const copy = element.cloneNode(true);
    stripCitations(copy);
    unwrapListLines(copy);
    copy.querySelectorAll('.inline-image-frame').forEach(frame => {
      const image = frame.querySelector('img');
      if (image) frame.replaceWith(image);
    });
    return copy.innerHTML;
  }

  updateCollapseControls(node, element, isRoot, hiddenChildren) {
    let toggle = element.querySelector('.collapse-toggle');
    
    if (node.children && node.children.length > 0) {
      if (!toggle) {
        toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'collapse-toggle';
        toggle.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        toggle.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.onCollapseToggle) this.onCollapseToggle(node.id);
        });
        element.appendChild(toggle);
      }
      // One control in one place: it folds an open branch, then shows the child count, which unfolds it.
      toggle.classList.toggle('child-count', !!node.collapsed);
      toggle.textContent = node.collapsed ? String(node.children.length) : '▾';
      toggle.title = this.i18n.t(node.collapsed ? 'context.expand' : 'context.collapse');
      toggle.setAttribute('aria-label', node.collapsed ? `${toggle.title} (${node.children.length})` : toggle.title);
      toggle.setAttribute('aria-expanded', String(!node.collapsed));
    } else {
      toggle?.remove();
    }

    let hideButton = element.querySelector('.hide-node-toggle');
    if (isRoot) {
      hideButton?.remove();
    } else {
      if (!hideButton) {
        hideButton = document.createElement('button');
        hideButton.type = 'button';
        hideButton.className = 'hide-node-toggle node-visibility-control';
        hideButton.textContent = '−';
        hideButton.addEventListener('click', () => this.onNodeVisibilityToggle?.(node.id));
        element.appendChild(hideButton);
      }
      hideButton.title = this.i18n.t('node.hide');
      hideButton.setAttribute('aria-label', hideButton.title);
    }

    this.updateHiddenChildren(element, hiddenChildren);
  }

  updateHiddenChildren(element, children = []) {
    let details = element.querySelector('.hidden-node-control');
    if (children.length === 0) {
      details?.remove();
      return;
    }
    if (!details) {
      details = document.createElement('details');
      details.className = 'hidden-node-control node-visibility-control';
      const summary = document.createElement('summary');
      const list = document.createElement('div');
      list.className = 'hidden-node-list';
      list.addEventListener('wheel', event => event.stopPropagation());
      details.append(summary, list);
      element.appendChild(details);
    }

    const summary = details.firstElementChild;
    summary.textContent = `+${children.length}`;
    summary.title = this.i18n.t('node.restoreHidden');
    summary.setAttribute('aria-label', `${summary.title} (${children.length})`);

    const list = details.lastElementChild;
    const existing = new Map(Array.from(list.children, button => [button.dataset.hiddenNodeId, button]));
    children.forEach((child, index) => {
      let button = existing.get(child.id);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.dataset.hiddenNodeId = child.id;
        const name = document.createElement('span');
        name.className = 'hidden-node-name';
        button.appendChild(name);
        button.addEventListener('click', () => this.onNodeVisibilityToggle?.(child.id));
      }
      const label = String(child.text).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      const name = button.firstElementChild;
      name.textContent = label || this.i18n.t('node.untitled');
      button.title = name.textContent;

      // The same number as on a folded branch: direct children only. A node without children has none.
      const childCount = child.children?.length || 0;
      let count = button.querySelector('.hidden-node-count');
      if (childCount) {
        if (!count) {
          count = document.createElement('span');
          count.className = 'hidden-node-count';
          button.appendChild(count);
        }
        count.textContent = String(childCount);
        button.title += `\n${this.i18n.t('node.childCount')}: ${childCount}`;
        button.setAttribute('aria-label', `${name.textContent} (${this.i18n.t('node.childCount')}: ${childCount})`);
      } else {
        count?.remove();
        button.removeAttribute('aria-label');
      }
      if (list.children[index] !== button) list.insertBefore(button, list.children[index] || null);
      existing.delete(child.id);
    });
    existing.forEach(button => button.remove());
  }

  renderImageWrapper(srcObj, idx, node) {
    const src = typeof srcObj === 'string' ? srcObj : srcObj.src;
    const w = typeof srcObj === 'object' ? srcObj.width : null;
    const width = Number(w) || 160;

    const imgWrapper = document.createElement('div');
    imgWrapper.className = 'node-image-wrapper';

    const img = document.createElement('img');
    img.className = 'node-image-item';
    img.addEventListener('load', () => {
      if (img.isConnected) this.onImageLoad?.();
    }, { once: true });
    imgWrapper.style.width = width + 'px';
    imgWrapper.dataset.width = String(width);
    img.src = src;
    imgWrapper.appendChild(img);

    addImageResizeHandle(imgWrapper, img, {
      getScale: () => this.getCanvasScale?.() || 1,
      minWidth: 60,
      maxWidth: 800,
      onResize: (width, height) => this.onImageResize?.(node.id, idx, width, height)
    });

    return imgWrapper;
  }

  getOrCreateArrowMarker(color, { arrowLength, arrowWidth }) {
    const key = JSON.stringify([color, arrowLength, arrowWidth]);
    const cached = this.arrowMarkerCache.get(key);
    if (cached) return cached;

    let defs = this.svg.querySelector('defs');
    if (!defs) {
      defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
      this.svg.insertBefore(defs, this.svg.firstChild);
    }

    const id = `connector-arrow-${this.arrowMarkerCache.size}`;
    const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
    marker.setAttribute('id', id);
    marker.setAttribute('viewBox', `0 0 ${arrowLength} ${arrowWidth}`);
    marker.setAttribute('markerWidth', arrowLength);
    marker.setAttribute('markerHeight', arrowWidth);
    marker.setAttribute('markerUnits', 'userSpaceOnUse');
    marker.setAttribute('orient', 'auto-start-reverse');
    marker.setAttribute('refX', arrowLength);
    marker.setAttribute('refY', arrowWidth / 2);

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', `M 0 0 L ${arrowLength} ${arrowWidth / 2} L 0 ${arrowWidth} Z`);
    path.setAttribute('fill', color);
    marker.appendChild(path);
    defs.appendChild(marker);
    this.arrowMarkerCache.set(key, id);
    return id;
  }

  renderConnectorArrows(path, direction, color, style) {
    const start = direction === 'start' || direction === 'both';
    const end = direction === 'end' || direction === 'both' || direction === true;
    const marker = start || end
      ? `url(#${this.getOrCreateArrowMarker(color, resolveArrowSize(style, this.globalLineStyle))})`
      : '';
    if (start) path.setAttribute('marker-start', marker);
    else path.removeAttribute('marker-start');
    if (end) path.setAttribute('marker-end', marker);
    else path.removeAttribute('marker-end');
  }

  renderConnectorLabel(pathId, activePaths, value, color, { midX, midY }, onClick) {
    const id = `${pathId}-label`;
    const text = String(value ?? '').trim();
    const line = this.connectorElements.get(pathId);
    if (!text) {
      line?.removeAttribute('clip-path');
      return;
    }
    activePaths.add(id);
    let label = this.connectorElements.get(id);
    if (!label) {
      const namespace = 'http://www.w3.org/2000/svg';
      label = document.createElementNS(namespace, 'g');
      label.setAttribute('class', 'connector-label-group');
      const badge = document.createElementNS(namespace, 'rect');
      badge.setAttribute('class', 'connector-label-bg');
      badge.setAttribute('y', '-11');
      badge.setAttribute('height', '22');
      const caption = document.createElementNS(namespace, 'text');
      caption.setAttribute('class', 'connector-label-text');
      // Leave a gap in the stroke so the canvas grid stays visible through the label.
      const defs = document.createElementNS(namespace, 'defs');
      const gap = document.createElementNS(namespace, 'clipPath');
      gap.id = 'mf-gap-' + (++gapId);
      const shape = document.createElementNS(namespace, 'path');
      shape.setAttribute('clip-rule', 'evenodd');
      gap.append(shape);
      defs.append(gap);
      label.append(badge, caption, defs);
      label.addEventListener('click', event => {
        event.stopPropagation();
        onClick(event);
      });
      this.connectorElements.set(id, label);
      this.svg.append(label);
    }
    const [badge, caption] = label.children;
    if (caption.textContent !== text) {
      caption.textContent = text;
      const width = Math.max(34, Math.ceil(caption.getComputedTextLength()) + 16);
      badge.setAttribute('x', -width / 2);
      badge.setAttribute('width', width);
      label.querySelector('clipPath path').setAttribute('d',
        'M-1000000 -1000000H1000000V1000000H-1000000Z M' + (-width/2) + ' -11h' + width + 'v22h-' + width + 'Z');
    }
    line?.setAttribute('clip-path', 'url(#' + label.querySelector('clipPath').id + ')');
    badge.setAttribute('stroke', color);
    label.querySelector('clipPath path').setAttribute('transform', 'translate(' + midX + ' ' + midY + ')');
    label.setAttribute('transform', `translate(${midX} ${midY})`);
  }

  /**
   * Render SVG Connectors for root(s)
   */
  // Attach the dots to the cards so the circles stay above the node border
  // and travel with the node, including when its entire subtree moves.
  contact(id, active, node, color, opacity, width) {
    const owner = this.nodeElements.get(node.id);
    if (!owner) return;
    active.add(id);
    let dot = this.connectorElements.get(id);
    if (!dot) {
      dot = document.createElement('span');
      dot.className = 'line-contact';
      dot.setAttribute('aria-hidden','true');
      this.connectorElements.set(id, dot);
    }
    if (dot.parentNode !== owner) owner.append(dot);
    dot.style.backgroundColor = color;
    dot.style.opacity = opacity;
    dot.style.width = dot.style.height = Math.min(10, Math.max(6, Number(width) + 4)) + 'px';
    return dot;
  }

  // Dots are placed from inside the border, whose width depends on the node
  // style and is rounded to the pixels of the screen. Read it once per render,
  // because dragging and animations reposition the dots on every frame.
  measureNodeBorders() {
    for (const element of this.nodeElements.values()) {
      const { borderLeftWidth, borderTopWidth } = getComputedStyle(element);
      this.nodeBorders.set(element, [parseFloat(borderLeftWidth) || 0, parseFloat(borderTopWidth) || 0]);
    }
  }

  positionContact(dot, x, y) {
    if (!dot) return;
    const [left, top] = this.nodeBorders.get(dot.parentNode) || [0, 0];
    dot.style.transform = 'translate(' + (x - left) + 'px,' + (y - top) + 'px) translate(-50%,-50%)';
  }

  renderConnectors(rootNode, layoutData, connections = null) {
    const activePaths = new Set();
    const treeLines = [];
    const layoutMap = new Map();
    layoutData.forEach(info => layoutMap.set(info.id, info));

    const gStyle = this.globalLineStyle || {};
    const conns = connections !== null ? connections : (this.currentConnections || []);

    const traverse = (node) => {
      if (!node || node.collapsed || !node.children) return;
      
      const parentInfo = layoutMap.get(node.id);
      if (!parentInfo) return;

      node.children.forEach(child => {
        const childInfo = layoutMap.get(child.id);
        if (!childInfo) return;

        const pathId = `${node.id}-${child.id}`;
        const hitPathId = `${pathId}-hit`;
        activePaths.add(pathId);
        activePaths.add(hitPathId);
        treeLines.push({ from: node.id, to: child.id, key: pathId });
        
        const connectorInfo = this.getConnectorPath(parentInfo, childInfo);
        const pathData = connectorInfo.d;

        let pathElement = this.connectorElements.get(pathId);
        let hitPath = this.connectorElements.get(hitPathId);
        if (!pathElement) {
          pathElement = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          pathElement.setAttribute('class', 'connector-path');
          pathElement.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this.onLineClick) {
              this.onLineClick(node.id, child.id, pathElement, e);
            }
          });
          this.svg.appendChild(pathElement);
          this.connectorElements.set(pathId, pathElement);

          // Transparent hit area for easier clicking
          hitPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          hitPath.setAttribute('class', 'connector-hit-area');
          hitPath.setAttribute('stroke', 'transparent');
          hitPath.setAttribute('stroke-width', '16');
          hitPath.setAttribute('fill', 'none');
          hitPath.setAttribute('opacity', '0');
          hitPath.style.pointerEvents = 'stroke';
          hitPath.style.cursor = 'pointer';
          hitPath.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this.onLineClick) {
              this.onLineClick(node.id, child.id, pathElement, e);
            }
          });
          this.svg.appendChild(hitPath);
          this.connectorElements.set(hitPathId, hitPath);
        }

        pathElement.setAttribute('d', pathData);
        if (hitPath) hitPath.setAttribute('d', pathData);

        // Styling Line Properties
        const lineW = child.lineWidth || gStyle.width || 2;
        const lineOp = child.lineOpacity !== null && child.lineOpacity !== undefined ? child.lineOpacity : (gStyle.opacity !== undefined ? gStyle.opacity : 1.0);
        const lineD = child.lineDash || gStyle.dash || 'solid';
        const lineColor = child.lineColor || gStyle.color || node.color || 'var(--canvas-connector, var(--color-border))';

        pathElement.style.color = lineColor;
        pathElement.setAttribute('stroke', 'currentColor');
        pathElement.setAttribute('stroke-width', `${lineW}`);
        pathElement.setAttribute('opacity', `${lineOp}`);

        if (lineD === 'dashed') {
          pathElement.setAttribute('stroke-dasharray', '6 6');
        } else if (lineD === 'dotted') {
          pathElement.setAttribute('stroke-dasharray', '2 4');
        } else {
          pathElement.removeAttribute('stroke-dasharray');
        }

        const isSelected = this.allLinesSelected || this.selectedLineChildId === child.id;
        pathElement.setAttribute('class', `connector-path ${lineD}${isSelected ? ' selected-connector' : ''}`);

        this.positionContact(this.contact(pathId+'-start', activePaths, node, lineColor, lineOp, lineW), connectorInfo.sx, connectorInfo.sy);
        this.positionContact(this.contact(pathId+'-end', activePaths, child, lineColor, lineOp, lineW), connectorInfo.ex, connectorInfo.ey);
        this.renderConnectorArrows(pathElement, child.lineArrow || gStyle.arrow, lineColor, child);
        this.renderConnectorLabel(pathId, activePaths, child.lineText, lineColor, connectorInfo, event => {
          this.onLineClick?.(node.id, child.id, pathElement, event);
        });

        traverse(child);
      });
    };

    if (Array.isArray(rootNode)) {
      rootNode.forEach(r => traverse(r));
    } else if (rootNode) {
      traverse(rootNode);
    }

    // Render Free Connections
    this.renderFreeConnections(conns, layoutMap, activePaths);

    for (const [pathId, element] of this.connectorElements.entries()) {
      if (!activePaths.has(pathId)) {
        element.remove();
        this.connectorElements.delete(pathId);
      }
    }

    this.treeLines = treeLines;
    // While nodes are dragged, the lines between them are grouped to move together.
    if (!this.dragGeometry) {
      const freeLines = (conns || []).map(conn => ({ to: conn.toId, key: `free-${conn.id}` }));
      orderLines(this.svg, this.connectorElements, treeLines, freeLines, this.nodeStack);
    }
    this.updateLineLayers(layoutData);
  }

  /** Show branch lines over the nodes of lower levels that they cross. */
  updateLineLayers(layoutData, changed) {
    this.lineLayers.update({ lines: this.treeLines, layoutData, elements: this.connectorElements,
      stack: this.nodeStack, levels: this.lineLevels, moving: this.dragGeometry?.moving, changed });
  }

  /**
   * Render Free Connections between independent nodes
   */
  renderFreeConnections(connections, layoutMap, activePaths) {
    if (!Array.isArray(connections) || connections.length === 0) return;

    connections.forEach(conn => {
      const fromInfo = layoutMap.get(conn.fromId);
      const toInfo = layoutMap.get(conn.toId);
      if (!fromInfo || !toInfo) return;

      const pathId = `free-${conn.id}`;
      const hitPathId = `${pathId}-hit`;
      activePaths.add(pathId);
      activePaths.add(hitPathId);

      const connectorInfo = this.getConnectorPath(fromInfo, toInfo);
      const pathData = connectorInfo.d;

      let pathElement = this.connectorElements.get(pathId);
      let hitPath = this.connectorElements.get(hitPathId);

      if (!pathElement) {
        pathElement = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        pathElement.setAttribute('class', 'free-connector-path');
        pathElement.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.onFreeLineClick) {
            this.onFreeLineClick(conn.id, pathElement, e);
          }
        });
        this.svg.appendChild(pathElement);
        this.connectorElements.set(pathId, pathElement);

        hitPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        hitPath.setAttribute('class', 'free-connector-hit-area');
        hitPath.style.pointerEvents = 'stroke';
        hitPath.style.cursor = 'pointer';
        hitPath.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.onFreeLineClick) {
            this.onFreeLineClick(conn.id, pathElement, e);
          }
        });
        this.svg.appendChild(hitPath);
        this.connectorElements.set(hitPathId, hitPath);
      }

      pathElement.setAttribute('d', pathData);
      if (hitPath) hitPath.setAttribute('d', pathData);

      const lineW = conn.lineWidth || 2;
      const lineOp = conn.lineOpacity !== null && conn.lineOpacity !== undefined ? conn.lineOpacity : 1.0;
      const lineD = conn.lineDash || 'solid';
      const lineColor = conn.lineColor || '#38BDF8';

      pathElement.style.color = lineColor;
      pathElement.setAttribute('stroke', 'currentColor');
      pathElement.setAttribute('stroke-width', `${lineW}`);
      pathElement.setAttribute('opacity', `${lineOp}`);

      if (lineD === 'dashed') {
        pathElement.setAttribute('stroke-dasharray', '6 6');
      } else if (lineD === 'dotted') {
        pathElement.setAttribute('stroke-dasharray', '2 4');
      } else {
        pathElement.removeAttribute('stroke-dasharray');
      }

      const isSelected = this.allLinesSelected || this.selectedConnectionId === conn.id;
      pathElement.setAttribute('class', `free-connector-path ${lineD}${isSelected ? ' selected-connector' : ''}`);

      this.renderConnectorArrows(pathElement, conn.lineArrow, lineColor, conn);
      this.renderConnectorLabel(pathId, activePaths, conn.lineText, lineColor, connectorInfo, event => {
        this.onFreeLineClick?.(conn.id, pathElement, event);
      });
    });
  }

  getConnectorPath(from, to, offsetX = 0, offsetY = 0, moveFrom = false, moveTo = false) {
    const fromHalfW = (from.width || 100) / 2;
    const fromHalfH = (from.height || 40) / 2;
    const toHalfW = (to.width || 100) / 2;
    const toHalfH = (to.height || 40) / 2;
    const fromX = from.x + fromHalfW + (moveFrom ? offsetX : 0);
    const fromY = from.y + fromHalfH + (moveFrom ? offsetY : 0);
    const toX = to.x + toHalfW + (moveTo ? offsetX : 0);
    const toY = to.y + toHalfH + (moveTo ? offsetY : 0);
    const dx = toX - fromX;
    const dy = toY - fromY;
    const horizontalRoom = 2 * Math.max(0, Math.abs(dx) - fromHalfW - toHalfW);
    const verticalRoom = Math.max(0, Math.abs(dy) - fromHalfH - toHalfH);
    const room = horizontalRoom + verticalRoom + 40;
    // Blend toward the axis with more room, keeping some of the diagonal so
    // that both attachments move continuously along the outlines.
    const tangentX = dx * (1 - 0.85 * verticalRoom / room);
    const tangentY = dy * (1 - 0.85 * horizontalRoom / room);
    const tangentLength = Math.hypot(tangentX, tangentY);
    const unitX = tangentLength ? tangentX / tangentLength : 1;
    const unitY = tangentLength ? tangentY / tangentLength : 0;
    const startDistance = distanceToNodeOutline(fromHalfW, fromHalfH, unitX, unitY);
    const endDistance = distanceToNodeOutline(toHalfW, toHalfH, unitX, unitY);
    const gap = dx * unitX + dy * unitY - startDistance - endDistance;
    // Where the dots go, from the corner of each node. They also show while the
    // nodes overlap and leave no room for the line.
    const contacts = {
      sx: fromHalfW + unitX * startDistance, sy: fromHalfH + unitY * startDistance,
      ex: toHalfW - unitX * endDistance, ey: toHalfH - unitY * endDistance
    };
    if (gap <= 0) {
      const midX = (fromX + toX) / 2;
      const midY = (fromY + toY) / 2;
      return { d: `M ${midX} ${midY} L ${midX} ${midY}`, ...contacts, midX, midY };
    }

    const startX = fromX + unitX * startDistance;
    const startY = fromY + unitY * startDistance;
    const endX = toX - unitX * endDistance;
    const endY = toY - unitY * endDistance;
    // Match the path tangents to the rays from the centers, so the markers
    // continue the curve and point directly into their respective nodes.
    const handleX = unitX * gap / 2;
    const handleY = unitY * gap / 2;
    return {
      d: `M ${startX} ${startY} C ${startX + handleX} ${startY + handleY}, ${endX - handleX} ${endY - handleY}, ${endX} ${endY}`,
      ...contacts,
      midX: (startX + endX) / 2,
      midY: (startY + endY) / 2
    };
  }

  initDragDrop() {
    document.addEventListener('mousemove', this.handleMouseMove);
    document.addEventListener('mouseup', this.handleMouseUp);
    document.addEventListener('touchmove', this.handleTouchMove, { passive: false });
    document.addEventListener('touchend', this.handleTouchEnd);
    document.addEventListener('touchcancel', this.handleTouchEnd);
  }

  handleTouchMove(e) {
    if (this.dragState.isDragging && e.cancelable) {
      e.preventDefault();
    }
    this.handleMouseMove(e);
  }

  handleTouchEnd(e) {
    this.handleMouseUp(e);
  }

  findNodeInTree(root, nodeId) {
    if (!root) return null;
    if (Array.isArray(root)) {
      for (const r of root) {
        const found = this.findNodeInTree(r, nodeId);
        if (found) return found;
      }
      return null;
    }
    if (root.id === nodeId) return root;
    if (root.children) {
      for (const child of root.children) {
        const found = this.findNodeInTree(child, nodeId);
        if (found) return found;
      }
    }
    return null;
  }

  isDescendantOf(ancestorId, targetId) {
    if (!ancestorId || !targetId || ancestorId === targetId) return false;
    const ancestor = this.findNodeInTree(this.currentRootNode, ancestorId);
    if (!ancestor || !ancestor.children) return false;
    return !!this.findNodeInTree(ancestor.children, targetId);
  }

  startDrag(nodeId, e) {
    const element = this.nodeElements.get(nodeId);
    if (!element) return;
    
    this.dragState.isDragging = true;
    if (this.connectorAnimFrame) {
      cancelAnimationFrame(this.connectorAnimFrame);
      this.connectorAnimFrame = null;
      this.nodesContainer.classList.add('instant-layout');
      this.renderConnectors(this.currentRootNode, this.currentLayoutData, this.currentConnections);
    }

    const draggedIds = new Set(this.getDraggedNodes?.(nodeId) ?? [nodeId]);
    const layout = new Map(this.currentLayoutData.map(info => [info.id, info]));
    const moving = new Map();
    const edges = [];
    const internalLines = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    this.svg.append(internalLines);
    const addEdge = (fromId, toId, key) => {
      const from = layout.get(fromId);
      const to = layout.get(toId);
      const path = this.connectorElements.get(key);
      if (!from || !to || !path) return;
      const label = this.connectorElements.get(key + '-label');
      const hit = this.connectorElements.get(key + '-hit');
      if (moving.has(fromId) && moving.has(toId)) {
        for (const element of [path, hit, label]) if (element) internalLines.append(element);
        return;
      }
      edges.push({ from, to, path, hit, label,
        start: this.connectorElements.get(key+'-start'), end: this.connectorElements.get(key+'-end'), gap: label?.querySelector?.('clipPath path') });
    };
    const visit = (node, parent, inherited) => {
      if (!node || !layout.has(node.id)) return;
      const moves = inherited || draggedIds.has(node.id);
      if (moves) {
        const el = this.nodeElements.get(node.id);
        if (el) {
          moving.set(node.id, { el, info: layout.get(node.id) });
          el.classList.add('dragging', draggedIds.has(node.id) ? 'drag-root' : 'drag-subtree');
        }
        if (parent) addEdge(parent.id, node.id, parent.id + '-' + node.id);
      }
      if (!node.collapsed) node.children?.forEach(child => visit(child, node, moves));
    };
    const roots = Array.isArray(this.currentRootNode) ? this.currentRootNode : [this.currentRootNode];
    roots.forEach(root => visit(root, null, false));
    for (const conn of this.currentConnections || []) {
      if (moving.has(conn.fromId) || moving.has(conn.toId)) addEdge(conn.fromId, conn.toId, 'free-' + conn.id);
    }
    this.dragGeometry = { moving, edges, internalLines };

    if (this.onNodeDragStart) {
      this.onNodeDragStart(nodeId);
    }
  }

  cancelDragState() {
    if (this.dragState.timeout) {
      clearTimeout(this.dragState.timeout);
      this.dragState.timeout = null;
    }
    if (this.dragState.rafPending) {
      cancelAnimationFrame(this.dragState.rafPending);
      this.dragState.rafPending = null;
    }
    if (this.dragState.currentDropTargetEl) {
      this.dragState.currentDropTargetEl.classList.remove('drop-target');
      this.dragState.currentDropTargetEl = null;
    }
    if (this.dragGeometry) {
      this.updateLiveConnectors(0, 0);
      this.finishDragGeometry();
    }
    this.dragState.dragNodeId = null;
    this.dragState.isDragging = false;
  }

  handleMouseMove(e) {
    if (!this.dragState.dragNodeId) return;

    // Verify left mouse button is pressed (bitmask 1) for mouse events
    if (e.type === 'mousemove' && e.buttons !== undefined && (e.buttons & 1) === 0) {
      this.cancelDragState();
      return;
    }

    const clientX = e.clientX !== undefined ? e.clientX : (e.touches && e.touches[0] ? e.touches[0].clientX : null);
    const clientY = e.clientY !== undefined ? e.clientY : (e.touches && e.touches[0] ? e.touches[0].clientY : null);
    if (clientX === null || clientY === null) return;

    this.dragState.currentClientX = clientX;
    this.dragState.currentClientY = clientY;

    if (!this.dragState.isDragging) {
      // In screen pixels, so that a click on a zoomed-out map does not become a drag.
      if (Math.hypot(clientX - this.dragState.startX, clientY - this.dragState.startY) > 4) {
        if (this.dragState.timeout) {
          clearTimeout(this.dragState.timeout);
          this.dragState.timeout = null;
        }
        this.startDrag(this.dragState.dragNodeId, e);
      } else {
        return;
      }
    }

    // Schedule high-performance rAF drag frame to lock to display refresh rate
    if (!this.dragState.rafPending) {
      this.dragState.rafPending = requestAnimationFrame(() => {
        this.dragState.rafPending = null;
        this.updateDragStep();
      });
    }
  }

  updateDragStep() {
    if (!this.dragState.isDragging || !this.dragState.dragNodeId) return;

    const scale = this.getCanvasScale ? this.getCanvasScale() : 1.0;
    const clientX = this.dragState.currentClientX;
    const clientY = this.dragState.currentClientY;
    if (clientX === null || clientY === null) return;

    const dx = (clientX - this.dragState.startX) / scale;
    const dy = (clientY - this.dragState.startY) / scale;
    const newX = this.dragState.initialLeft + dx;
    const newY = this.dragState.initialTop + dy;

    // 1. Live update position of dragged DOM element & connected SVG lines + subtree
    this.updateLiveConnectors(dx, dy);

    // 2. Efficient drop target detection (ignoring dragged node & its subtree)
    let targetElement = document.elementFromPoint ? document.elementFromPoint(clientX, clientY)?.closest('.mindmap-node') : null;
    let targetId = targetElement ? targetElement.dataset.nodeId : null;

    // Do not allow dropping onto self or onto any of its own descendants
    if (targetId && (targetId === this.dragState.dragNodeId || this.dragGeometry.moving.has(targetId))) {
      targetElement = null;
      targetId = null;
    }

    if (targetElement !== this.dragState.currentDropTargetEl) {
      if (this.dragState.currentDropTargetEl) {
        this.dragState.currentDropTargetEl.classList.remove('drop-target');
      }
      if (targetElement) {
        targetElement.classList.add('drop-target');
      }
      this.dragState.currentDropTargetEl = targetElement;
    }

    if (this.onNodeDragMove) {
      this.onNodeDragMove(this.dragState.dragNodeId, newX, newY);
    }
  }

  updateLiveConnectors(dx, dy) {
    const { moving, edges, internalLines } = this.dragGeometry;
    internalLines.setAttribute('transform', 'translate(' + dx + ' ' + dy + ')');
    const offset = dx + 'px ' + dy + 'px';
    for (const { el } of moving.values()) el.style.translate = offset;
    for (const edge of edges) {
      const { from, to } = edge;
      const moveFrom = moving.has(from.id);
      const moveTo = moving.has(to.id);
      const { d, midX, midY, sx, sy, ex, ey } = this.getConnectorPath(
        from, to, dx, dy, moveFrom, moveTo
      );
      if (edge.start) this.positionContact(edge.start, sx, sy);
      if (edge.end) this.positionContact(edge.end, ex, ey);
      edge.path.setAttribute('d', d);
      edge.hit?.setAttribute('d', d);
      edge.gap?.setAttribute('transform', 'translate(' + midX + ' ' + midY + ')');
      edge.label?.setAttribute('transform', `translate(${midX} ${midY})`);
    }
    // The first frame takes the dragged nodes out. After that only the lines that follow them change.
    this.updateLineLayers(this.currentLayoutData, this.dragGeometry.layered && new Set(edges.map(edge => edge.from.id)));
    this.dragGeometry.layered = true;
  }

  finishDragGeometry(dx = 0, dy = 0) {
    const { moving, internalLines } = this.dragGeometry;
    const dropLayout = this.currentLayoutData.map(info => {
      const entry = moving.get(info.id);
      if (!entry) return info;
      const x = info.x + dx;
      const y = info.y + dy;
      entry.el.style.left = x + 'px';
      entry.el.style.top = y + 'px';
      entry.el.style.translate = '';
      this.lastRenderedPositions.set(info.id, { x, y, width: info.width, height: info.height });
      return { ...info, x, y };
    });
    // Commit the final position before re-enabling CSS layout transitions.
    void this.nodesContainer.offsetWidth;
    for (const { el } of moving.values()) el.classList.remove('dragging', 'drag-root', 'drag-subtree');
    internalLines.replaceWith(...Array.from(internalLines.children));
    this.dragGeometry = null;
    this.renderConnectors(this.currentRootNode, dropLayout, this.currentConnections);
  }

  handleMouseUp(e) {
    if (this.dragState.timeout) {
      clearTimeout(this.dragState.timeout);
      this.dragState.timeout = null;
    }

    if (this.dragState.rafPending) {
      cancelAnimationFrame(this.dragState.rafPending);
      this.dragState.rafPending = null;
    }

    if (this.dragState.isDragging) {
      const clientX = e.clientX !== undefined ? e.clientX : (e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientX : this.dragState.currentClientX || this.dragState.startX);
      const clientY = e.clientY !== undefined ? e.clientY : (e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientY : this.dragState.currentClientY || this.dragState.startY);

      const scale = this.getCanvasScale ? this.getCanvasScale() : 1.0;
      const dx = (clientX - this.dragState.startX) / scale;
      const dy = (clientY - this.dragState.startY) / scale;
      const finalX = this.dragState.initialLeft + dx;
      const finalY = this.dragState.initialTop + dy;

      let targetElement = document.elementFromPoint ? document.elementFromPoint(clientX, clientY)?.closest('.mindmap-node') : null;
      let targetId = targetElement ? targetElement.dataset.nodeId : null;

      if (targetId && (targetId === this.dragState.dragNodeId || this.dragGeometry.moving.has(targetId))) {
        targetElement = null;
        targetId = null;
      }
      
      this.finishDragGeometry(dx, dy);

      if (this.dragState.currentDropTargetEl) {
        this.dragState.currentDropTargetEl.classList.remove('drop-target');
        this.dragState.currentDropTargetEl = null;
      }
      this.nodeElements.forEach(el => el.classList.remove('drop-target'));

      this.dragState.isDragging = false;
      if (this.onNodeDragEnd) {
        this.onNodeDragEnd(
          this.dragState.dragNodeId,
          targetId !== this.dragState.dragNodeId ? targetId : null,
          { canvasX: finalX, canvasY: finalY, x: clientX, y: clientY }
        );
      }
    }
    this.dragState.dragNodeId = null;
  }

  extractTextWithNewlines(element) {
    if (!element) return '';
    const clone = element.cloneNode(true);

    // Remove KaTeX rendered DOM markup to avoid dumping MathML text into raw string
    clone.querySelectorAll('.katex-rendered').forEach(katexEl => {
      const annotation = katexEl.querySelector('annotation[encoding="application/x-tex"]');
      if (annotation) {
        katexEl.replaceWith(document.createTextNode(annotation.textContent));
      }
    });

    // Replace <br> tags with \n text nodes
    clone.querySelectorAll('br').forEach(br => {
      br.replaceWith(document.createTextNode('\n'));
    });

    // Replace <div> and <p> blocks with \n + text
    clone.querySelectorAll('div, p').forEach(block => {
      block.prepend(document.createTextNode('\n'));
    });

    let str = clone.textContent || clone.innerText || '';
    str = str.replace(/\r\n/g, '\n');
    if (str.startsWith('\n') && element.innerHTML && !element.innerHTML.trim().startsWith('<br') && !element.innerHTML.trim().startsWith('<div') && !element.innerHTML.trim().startsWith('<p')) {
      str = str.substring(1);
    }
    return str;
  }

  startEditing(nodeId) {
    const element = this.nodeElements.get(nodeId);
    if (!element) return;
    
    const textSpan = element.querySelector('.node-text');
    if (!textSpan) return;

    this.editingNodeId = nodeId;
    const node = this.findNodeInTree(this.currentRootNode, nodeId);
    if (node) {
      this.editingInitialText = node.text || '';
      textSpan.setAttribute('data-raw', this.editingInitialText);
      this.renderedNodeText.delete(textSpan);
      textSpan.innerHTML = escapeNodeText(this.editingInitialText);
    }

    textSpan.contentEditable = 'true';
    element.classList.add('editing');
    textSpan.focus();

    // Select all content inside textSpan for easy typing
    try {
      const range = document.createRange();
      range.selectNodeContents(textSpan);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (err) {}

    const cleanupListeners = () => {
      textSpan.removeEventListener('keydown', handleKeyDown);
      textSpan.removeEventListener('input', handleInput);
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Tab') {
        handleSmartTab(textSpan, e);
      } else if (e.key === ' ') {
        handleSmartSpace(textSpan, e);
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        cleanupListeners();
        this.stopEditing(nodeId, true);
      } else if (e.key === 'Enter' && e.shiftKey) {
        // Shift+Enter creates a new line in canvas node: apply smart enter!
        handleSmartEnter(textSpan, e);
      } else if (e.key === 'Backspace') {
        handleSmartBackspace(textSpan, e);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cleanupListeners();
        this.stopEditing(nodeId, false);
      }
    };

    const handleInput = (e) => {
      handleSmartInput(textSpan, e);
    };

    textSpan.addEventListener('keydown', handleKeyDown);
    textSpan.addEventListener('input', handleInput);
  }

  stopEditing(nodeId, save = true) {
    if (!nodeId) nodeId = this.editingNodeId;
    if (!nodeId) return;

    const element = this.nodeElements.get(nodeId);
    if (element) {
      element.classList.remove('editing');
      const textSpan = element.querySelector('.node-text');
      if (textSpan) {
        textSpan.contentEditable = 'false';
        if (save && this.onNodeTextChange) {
          const rawAttr = textSpan.getAttribute('data-raw');
          let cleanText = this.extractTextWithNewlines(textSpan);

          // If contenteditable was closed without typing changes
          if (rawAttr && (cleanText === rawAttr || cleanText.replace(/[\s\\]+/g, '') === rawAttr.replace(/[\s\\]+/g, ''))) {
            cleanText = rawAttr;
          }

          this.onNodeTextChange(nodeId, cleanText);
        }
      }
    }
    this.editingNodeId = null;
    this.editingInitialText = null;
  }

  formulaSource(rawFormula) {
    // Preserve source line boundaries so a TeX command or comment stops at the right place.
    return String(rawFormula)
      .replace(/<\/?(?:br|div|p|ul|ol|li)(?=[\s/>])[^>]*>/gi, '\n')
      .replace(/<\/?(?:span|b|strong|i|em|u|s|strike|font|mark)(?=[\s/>])[^>]*>/gi, '')
      .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, entity) => ({
        amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' '
      })[entity]);
  }

  /**
   * A \[...\] or $$...$$ formula, with each line typed in it on a line of its own.
   * Text before or after it shares the first or the last line.
   */
  renderDisplayFormula(rawFormula, textBefore, textAfter) {
    const source = this.formulaSource(rawFormula);
    let lines = source.trim().includes('\n') ? formulaLines(source) : [];
    if (lines.length > 1) {
      try {
        for (const line of lines) window.katex.renderToString(line, { throwOnError: true });
      } catch {
        lines = []; // The parts do not stand alone, so the breaks were not meant.
      }
    }
    if (lines.length < 2) return this.renderKaTeX(rawFormula, !textBefore && !textAfter, true);
    const last = lines.length - 1;
    const parts = lines.map((line, i) => {
      const inline = !i && textBefore || i === last && textAfter;
      return this.renderKaTeX(escapeFormula(line), !inline, true);
    });
    // Blocks break the line by themselves.
    return parts.join(last === 1 && textBefore && textAfter ? '<br>' : '');
  }

  renderKaTeX(rawFormula, isDisplay, withLimits = false) {
    if (!rawFormula) return '';
    const formula = this.formulaSource(rawFormula).trim();
    // Next to text, the condition of max or lim still belongs underneath.
    const style = !isDisplay && withLimits && takesLimits.test(formula) ? '\\displaystyle ' : '';

    if (!this.katexCache) this.katexCache = new Map();
    const cacheKey = `${isDisplay ? 'D' : 'I'}:${style}${formula}`;
    if (this.katexCache.has(cacheKey)) {
      return this.katexCache.get(cacheKey);
    }

    try {
      const html = window.katex.renderToString(style + formula, { displayMode: isDisplay, throwOnError: false })
        .replace('<annotation encoding="application/x-tex">' + style, '<annotation encoding="application/x-tex">');
      const rendered = isDisplay ? `<div class="katex-rendered katex-block">${html}</div>` : `<span class="katex-rendered">${html}</span>`;
      if (this.katexCache.size > 2000) {
        const firstKey = this.katexCache.keys().next().value;
        this.katexCache.delete(firstKey);
      }
      this.katexCache.set(cacheKey, rendered);
      return rendered;
    } catch (e) {
      return isDisplay ? `<div class="katex-rendered katex-block" style="color:red">Lỗi LaTeX</div>` : `<span class="katex-rendered" style="color:red">Lỗi LaTeX</span>`;
    }
  }

  looksLikeInlineMath(formula) {
    if (!formula || typeof formula !== 'string') return false;
    const trimmed = formula.trim();
    if (!trimmed) return false;
    // Avoid treating spaced currency or prose as inline math.
    if (formula !== trimmed && !/[\\^_{}=+<>]/.test(trimmed)) return false;
    // LaTeX command or syntax chars (\, ^, _, {, })
    if (/[\\^_{}]/.test(trimmed)) return true;
    // Vietnamese or non-ascii accented language letters
    if (/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(trimmed)) return false;
    // Multiple natural language words (2+ letters followed by space and another word)
    if (/[a-zA-Z]{2,}\s+[a-zA-Z]{2,}/.test(trimmed)) return false;
    // Math expression: letters, digits, operators, brackets, relations, punctuation, whitespace
    return /^[a-zA-Z0-9+\-*/=().,<>\s]+$/.test(trimmed);
  }

  // A dollar sign that did not close a formula may open the next one, as in
  // "$5 and $x^2$". One followed by a digit is another price, as in "$7+$2".
  afterPlainDollars(text, end) {
    const next = /^\$((?:\\.|[^$\\\n])+?)(?<!\\)\$(?!\d)/.exec(text.slice(end - 1));
    return next && this.looksLikeInlineMath(next[1]) ? end - 1 : end;
  }

  containsRealMath(rawText) {
    if (!rawText) return false;
    const text = String(rawText);
    if (text.includes('$$') || text.includes('\\[') || text.includes('\\(') || text.includes('\\begin{')) {
      return true;
    }
    if (text.trim().startsWith('\\')) {
      return true;
    }
    const mathRegex = /(?<!\\)\$((?:\\.|[^$\\\n])+?)(?<!\\)\$/g;
    let match;
    while ((match = mathRegex.exec(text)) !== null) {
      if (this.looksLikeInlineMath(match[1])) {
        return true;
      }
      mathRegex.lastIndex = this.afterPlainDollars(text, mathRegex.lastIndex);
    }
    return false;
  }

  // Everything a node shows passes here, so this is where markup from a file is made safe.
  formatNodeText(rawText) {
    return safeHTML(this.formatNodeMarkup(rawText));
  }

  formatNodeMarkup(rawText) {
    if (!rawText) return '';
    const text = String(rawText);

    const escapeText = (str) => {
      if (!str) return '';
      const parts = str.split(nodeTextTags);
      return parts.map((part, idx) => {
        if (idx % 2 === 1) {
          return part;
        }
        return escapeNodeText(part);
      }).join('');
    };

    if (!window.katex) {
      return escapeText(text);
    }

    // 1. Fallback for raw single LaTeX command
    if (!text.includes('$$') && !text.includes('\\[') && !text.includes('\\(') && !text.includes('$') && text.trim().startsWith('\\')) {
      return this.renderKaTeX(text.trim(), true);
    }

    // 2. Fast regex pattern matching for block and inline KaTeX math
    const mathRegex = /(\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\\\([\s\S]*?\\\)|\\begin\{([a-zA-Z*]+)\}[\s\S]*?\\end\{\2\}|(?<!\\)\$(?:\\.|[^$\\\n])+?(?<!\\)\$)/g;
    let lineBreaks;
    let breakIndex = 0;
    const textBeside = (start, end) => {
      lineBreaks ??= getEditorLineBreaks(text);
      while (lineBreaks[breakIndex]?.end <= start) breakIndex++;
      const lineStart = lineBreaks[breakIndex - 1]?.end || 0;
      let after = breakIndex;
      while (lineBreaks[after]?.start < end) after++;
      return [hasVisibleLineContent(text.slice(lineStart, start)),
        hasVisibleLineContent(text.slice(end, lineBreaks[after]?.start))];
    };

    let lastIdx = 0;
    let result = '';
    let match;

    while ((match = mathRegex.exec(text)) !== null) {
      const preceding = text.substring(lastIdx, match.index);
      result += escapeText(preceding);

      const fullMatch = match[0];
      // Dollar amounts in different spreadsheet cells are never a single
      // expression. Resume at the next cell to allow its own inline math.
      const boundary = fullMatch.search(/<\/?(?:td|th|table)\b/i);
      if (boundary >= 0) {
        result += escapeText(fullMatch.slice(0, boundary));
        lastIdx = mathRegex.lastIndex = match.index + boundary;
        continue;
      }
      let formula = '';
      let isDisplay = false;
      let beside = null;

      if (fullMatch.startsWith('\\[') || fullMatch.startsWith('$$')) {
        formula = fullMatch.slice(2, -2);
        beside = textBeside(match.index, mathRegex.lastIndex);
      } else if (fullMatch.startsWith('\\(') && fullMatch.endsWith('\\)')) {
        formula = fullMatch.slice(2, -2);
        isDisplay = false;
      } else if (fullMatch.startsWith('\\begin{')) {
        formula = fullMatch;
        isDisplay = true;
      } else if (fullMatch.startsWith('$') && fullMatch.endsWith('$')) {
        formula = fullMatch.slice(1, -1);
        isDisplay = false;
        if (!this.looksLikeInlineMath(formula)) {
          // Not real math (e.g. currency "$5 và $10"), keep original text
          mathRegex.lastIndex = this.afterPlainDollars(text, mathRegex.lastIndex);
          result += escapeText(text.slice(match.index, mathRegex.lastIndex));
          lastIdx = mathRegex.lastIndex;
          continue;
        }
      }

      if (formula) {
        result += beside ? this.renderDisplayFormula(formula, ...beside) : this.renderKaTeX(formula, isDisplay);
      } else {
        result += escapeText(fullMatch);
      }

      lastIdx = mathRegex.lastIndex;
    }

    const tail = text.substring(lastIdx);
    result += escapeText(tail);

    return result;
  }

  /** Mark the selected nodes. In a group, the last picked one stands out. */
  updateSelection(selectedIds, lastPickedId) {
    for (const [id, element] of this.nodeElements) {
      element.classList.toggle('selected', selectedIds.has(id));
      element.classList.toggle('also-selected', selectedIds.has(id) && id !== lastPickedId);
    }
  }

  destroy() {
    document.removeEventListener('mousemove', this.handleMouseMove);
    document.removeEventListener('mouseup', this.handleMouseUp);
    this.nodeElements.clear();
    this.connectorElements.clear();
    this.arrowMarkerCache.clear();
    this.nodesContainer.innerHTML = '';
    this.svg.innerHTML = '';
  }
}
