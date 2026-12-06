import { $, createElement, createBezierEasing } from './utils.js';
import { handleSmartTab, handleSmartEnter, handleSmartSpace, handleSmartBackspace, handleSmartInput } from './smart_editor.js';
import { BASIC_NODE_MIN_HEIGHT, BASIC_NODE_MIN_WIDTH } from './layout.js';
import { addImageResizeHandle } from './image_resize.js';

const nodeToggleSelector = '.collapse-toggle, .node-visibility-control';
const NODE_CORNER_RADIUS = 12;
const CONNECTOR_PORT_TRANSITION = 40;

function getNodeEdgeDistance(halfWidth, halfHeight, unitX, unitY) {
  const x = Math.abs(unitX);
  const y = Math.abs(unitY);
  const wallDistance = 1 / Math.max(x / halfWidth, y / halfHeight);
  const radius = Math.min(NODE_CORNER_RADIUS, halfWidth, halfHeight);
  const cornerX = halfWidth - radius;
  const cornerY = halfHeight - radius;
  if (x * wallDistance <= cornerX || y * wallDistance <= cornerY) return wallDistance;

  // The ray reaches a rounded corner. Intersect it with that corner's circle.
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
    this.connectorElements = new Map();
    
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

    this.updateNodeColor(element, node.color);

    // Top-Left Icon Badge
    if (node.icon) {
      const iconBadge = document.createElement('div');
      iconBadge.className = 'node-icon-badge';
      iconBadge.textContent = node.icon;
      element.appendChild(iconBadge);
    }

    // Top-Right Notes Badge & Popover
    if (node.notes) {
      const notesBadge = document.createElement('div');
      notesBadge.className = 'node-notes-badge';
      notesBadge.textContent = '📝';
      notesBadge.title = 'Click to view notes';
      element.appendChild(notesBadge);

      const notesPopover = document.createElement('div');
      notesPopover.className = 'node-notes-popover';
      notesPopover.textContent = node.notes;
      element.appendChild(notesPopover);

      notesBadge.addEventListener('click', (e) => {
        e.stopPropagation();
        notesPopover.classList.toggle('open');
        if (notesPopover.classList.contains('open')) {
          notesPopover.classList.remove('popover-left');
          const rect = notesPopover.getBoundingClientRect();
          if (rect.right > window.innerWidth - 12) {
            notesPopover.classList.add('popover-left');
          }
        }
      });
    }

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

    this.updateCollapseControls(node, element, isRoot);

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

    element.addEventListener('touchstart', (e) => {
      if (e.target.closest(`${nodeToggleSelector}, .resize-handle, .node-notes-badge`) || textSpan.isContentEditable) return;
      
      const touch = e.touches[0];
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;

      this.dragState.timeout = setTimeout(() => {
        if (this.onNodeContextMenu) {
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
      }
    }, { passive: true });

    element.addEventListener('touchend', (e) => {
      if (e.target.closest(nodeToggleSelector)) return;
      if (this.dragState.isDragging) {
        this.handleMouseUp(e);
        lastTapTime = 0;
        return;
      }
      
      const now = Date.now();
      if (now - lastTapTime < 300) {
        if (this.onNodeDoubleClick) this.onNodeDoubleClick(node.id);
      } else {
        if (this.onNodeClick) this.onNodeClick(node.id);
      }
      lastTapTime = now;

      this.handleMouseUp(e);
    });

    element.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest(nodeToggleSelector)) return;
      // Prevent click from putting caret into text if not in editing mode
      if (!textSpan.isContentEditable || textSpan.contentEditable === 'false') {
        window.getSelection()?.removeAllRanges();
      }
      if (this.onNodeClick) this.onNodeClick(node.id);
    });

    element.addEventListener('dblclick', (e) => {
      e.stopPropagation();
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
      if (this.onNodeContextMenu) this.onNodeContextMenu(node.id, e);
    });

    element.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return; // Only drag on left click (button 0)
      if (e.target.closest(`${nodeToggleSelector}, .resize-handle, .node-notes-badge`)) return;
      // If currently editing this node, allow normal text interaction
      if (textSpan.isContentEditable && textSpan.contentEditable !== 'false') return;
      // Prevent browser from placing cursor/selecting text on single click
      e.preventDefault();
      e.stopPropagation();
      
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

  measureNode(node) {
    const element = this.nodeElements.get(node.id);
    const isRoot = element.classList.contains('root-node');
    const { width, height, minHeight, transition } = element.style;
    element.style.transition = 'none';
    element.style.minHeight = '0';
    element.style.height = 'auto';
    // Measure the height at the exact width that layout will use.
    element.style.width = node.customWidth ? `${node.customWidth}px` : 'max-content';
    const automaticMinWidth = isRoot ? 0 : BASIC_NODE_MIN_WIDTH;
    const measuredWidth = node.customWidth ? element.offsetWidth : Math.max(automaticMinWidth, Math.min(element.offsetWidth, 720));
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
      iconBadge.textContent = node.icon;
    } else if (iconBadge) {
      iconBadge.remove();
    }

    // Update notes badge & popover
    let notesBadge = element.querySelector('.node-notes-badge');
    let notesPopover = element.querySelector('.node-notes-popover');
    if (node.notes) {
      if (!notesBadge) {
        notesBadge = document.createElement('div');
        notesBadge.className = 'node-notes-badge';
        notesBadge.textContent = '📝';
        notesBadge.title = 'Click to view notes';
        element.appendChild(notesBadge);

        notesPopover = document.createElement('div');
        notesPopover.className = 'node-notes-popover';
        element.appendChild(notesPopover);

        notesBadge.addEventListener('click', (e) => {
          e.stopPropagation();
          notesPopover.classList.toggle('open');
          if (notesPopover.classList.contains('open')) {
            notesPopover.classList.remove('popover-left');
            const rect = notesPopover.getBoundingClientRect();
            if (rect.right > window.innerWidth - 12) {
              notesPopover.classList.add('popover-left');
            }
          }
        });
      }
      if (notesPopover) notesPopover.textContent = node.notes;
    } else {
      if (notesBadge) notesBadge.remove();
      if (notesPopover) notesPopover.remove();
    }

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

    this.updateCollapseControls(node, element, isRoot);

    // Update colors
    const wasSelected = element.classList.contains('selected');
    const wasEditing = element.classList.contains('editing');
    const hadMath = element.classList.contains('has-math');
    element.className = `mindmap-node ${isRoot ? 'root-node' : ''}`;
    if (wasSelected) element.classList.add('selected');
    if (wasEditing) element.classList.add('editing');
    if (hadMath) element.classList.add('has-math');
    this.updateNodeColor(element, node.color);
  }

  updateNodeColor(element, color) {
    if (typeof color === 'string' && color.trim()) {
      element.dataset.nodeColor = color.trim().toLowerCase();
      element.style.setProperty('--custom-node-color', color);
    } else {
      delete element.dataset.nodeColor;
      element.style.removeProperty('--custom-node-color');
    }
  }

  renderNodeText(element, node) {
    const markup = this.formatNodeText(node.text);
    if (this.renderedNodeText.get(element) === markup) return;
    const matchesCurrentText = this.renderedNodeText.has(element) && this.getNodeTextHTML(element) === markup;
    this.renderedNodeText.set(element, markup);
    if (matchesCurrentText) return;
    element.innerHTML = markup;

    const occurrences = new Map();
    for (const image of element.querySelectorAll('img[src]')) {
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

  getNodeTextHTML(element) {
    if (!element.querySelector('.inline-image-frame')) return element.innerHTML;
    const copy = element.cloneNode(true);
    copy.querySelectorAll('.inline-image-frame').forEach(frame => {
      const image = frame.querySelector('img');
      if (image) frame.replaceWith(image);
    });
    return copy.innerHTML;
  }

  updateCollapseControls(node, element, isRoot) {
    let toggle = element.querySelector('.collapse-toggle');
    let badge = element.querySelector('.child-count');
    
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
      toggle.textContent = node.collapsed ? '▸' : '▾';
      toggle.title = this.i18n.t(node.collapsed ? 'context.expand' : 'context.collapse');
      toggle.setAttribute('aria-label', toggle.title);
      toggle.setAttribute('aria-expanded', String(!node.collapsed));
      
      if (node.collapsed) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'child-count';
          element.appendChild(badge);
        }
        badge.textContent = node.children.length.toString();
      } else if (badge) {
        badge.remove();
      }
    } else {
      if (toggle) toggle.remove();
      if (badge) badge.remove();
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

    this.updateHiddenChildren(node, element);
  }

  updateHiddenChildren(node, element) {
    const children = node.children?.filter(child => child.hidden) || [];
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
        button.addEventListener('click', () => this.onNodeVisibilityToggle?.(child.id));
      }
      const label = String(child.text).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      button.textContent = label || this.i18n.t('node.defaultText');
      button.title = button.textContent;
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

  /**
   * Tạo (hoặc tái sử dụng) marker mũi tên với màu + kích thước cố định,
   * không phụ thuộc stroke-width của line để tránh mũi tên bị phóng to
   * bất thường trên line dày.
   */
  getOrCreateArrowMarker(color, lineWidth, direction, free = false) {
    if (!this.arrowMarkerCache) this.arrowMarkerCache = new Map();

    // Kích thước mũi tên: có scale nhẹ theo độ dày line nhưng luôn được
    // clamp trong khoảng hợp lý để không bao giờ quá to hoặc quá nhỏ.
    const size = free ? Math.min(24, 14 + Number(lineWidth)) : Math.max(9, Math.min(18, 8 + lineWidth * 1.2));
    const safeColor = (color || '#94A3B8').replace(/[^a-zA-Z0-9-]/g, '');
    const key = `${direction}-${safeColor}-${Math.round(size)}`;

    if (this.arrowMarkerCache.has(key)) {
      return key;
    }

    let defs = this.svg.querySelector('defs');
    if (!defs) {
      defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
      this.svg.insertBefore(defs, this.svg.firstChild);
    }

    const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
    marker.setAttribute('id', key);
    marker.setAttribute('viewBox', '0 0 10 10');
    marker.setAttribute('markerWidth', size);
    marker.setAttribute('markerHeight', size);
    marker.setAttribute('markerUnits', 'userSpaceOnUse');
    marker.setAttribute('orient', 'auto');
    marker.setAttribute('refX', direction === 'end' ? '10' : '0');
    marker.setAttribute('refY', '5');

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute(
      'd',
      direction === 'end' ? 'M 0 1.2 L 10 5 L 0 8.8 z' : 'M 10 1.2 L 0 5 L 10 8.8 z'
    );
    path.setAttribute('fill', color || '#94A3B8');
    marker.appendChild(path);
    defs.appendChild(marker);
    this.arrowMarkerCache.set(key, true);
    return key;
  }

  /**
   * Render SVG Connectors for root(s)
   */
  renderConnectors(rootNode, layoutData, connections = null) {
    const activePaths = new Set();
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
        
        const connectorInfo = this.getConnectorPath(parentInfo, childInfo);
        const pathData = connectorInfo.d;
        const midX = connectorInfo.midX;
        const midY = connectorInfo.midY;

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
        const lineColor = child.lineColor || gStyle.color || node.color || 'var(--color-border)';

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

        const arrowDir = child.lineArrow || gStyle.arrow || 'none';
        if (arrowDir === 'none') {
          pathElement.removeAttribute('marker-end');
          pathElement.removeAttribute('marker-start');
        } else {
          if (arrowDir === 'end' || arrowDir === true || arrowDir === 'both') {
            const endKey = this.getOrCreateArrowMarker(lineColor, lineW, 'end');
            pathElement.setAttribute('marker-end', `url(#${endKey})`);
          } else {
            pathElement.removeAttribute('marker-end');
          }
          if (arrowDir === 'start' || arrowDir === 'both') {
            const startKey = this.getOrCreateArrowMarker(lineColor, lineW, 'start');
            pathElement.setAttribute('marker-start', `url(#${startKey})`);
          } else {
            pathElement.removeAttribute('marker-start');
          }
        }

        // Render Line Text Label if present
        const labelGroupId = `${pathId}-label`;
        activePaths.add(labelGroupId);
        let labelGroup = this.connectorElements.get(labelGroupId);

        if (child.lineText && String(child.lineText).trim()) {
          const textVal = String(child.lineText).trim();
          if (!labelGroup) {
            labelGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            labelGroup.setAttribute('class', 'connector-label-group');

            const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            bgRect.setAttribute('class', 'connector-label-bg');

            const textEl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            textEl.setAttribute('class', 'connector-label-text');

            labelGroup.appendChild(bgRect);
            labelGroup.appendChild(textEl);

            labelGroup.addEventListener('click', (e) => {
              e.stopPropagation();
              if (this.onLineClick) {
                this.onLineClick(node.id, child.id, pathElement, e);
              }
            });

            this.svg.appendChild(labelGroup);
            this.connectorElements.set(labelGroupId, labelGroup);
          }

          const bgRect = labelGroup.querySelector('.connector-label-bg');
          const textEl = labelGroup.querySelector('.connector-label-text');

          textEl.textContent = textVal;
          textEl.setAttribute('x', `${midX}`);
          textEl.setAttribute('y', `${midY + 4}`);

          const textWidth = Math.max(34, textVal.length * 7.5 + 16);
          const textHeight = 22;

          bgRect.setAttribute('x', `${midX - textWidth / 2}`);
          bgRect.setAttribute('y', `${midY - textHeight / 2}`);
          bgRect.setAttribute('width', `${textWidth}`);
          bgRect.setAttribute('height', `${textHeight}`);
          bgRect.setAttribute('stroke', lineColor);
          labelGroup.style.display = 'block';
        } else {
          if (labelGroup) {
            labelGroup.style.display = 'none';
          }
        }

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
      const midX = connectorInfo.midX;
      const midY = connectorInfo.midY;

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

      const isSelected = this.selectedConnectionId === conn.id;
      pathElement.setAttribute('class', `free-connector-path ${lineD} ${isSelected ? 'selected-connector' : ''}`);

      const arrowDir = conn.lineArrow || 'none';
      if (arrowDir === 'none') {
        pathElement.removeAttribute('marker-end');
        pathElement.removeAttribute('marker-start');
      } else {
        if (arrowDir === 'end' || arrowDir === true || arrowDir === 'both') {
          const endKey = this.getOrCreateArrowMarker(lineColor, lineW, 'end', true);
          pathElement.setAttribute('marker-end', `url(#${endKey})`);
        } else {
          pathElement.removeAttribute('marker-end');
        }
        if (arrowDir === 'start' || arrowDir === 'both') {
          const startKey = this.getOrCreateArrowMarker(lineColor, lineW, 'start', true);
          pathElement.setAttribute('marker-start', `url(#${startKey})`);
        } else {
          pathElement.removeAttribute('marker-start');
        }
      }

      // Line Text Label
      const labelGroupId = `${pathId}-label`;
      activePaths.add(labelGroupId);
      let labelGroup = this.connectorElements.get(labelGroupId);

      if (conn.lineText && String(conn.lineText).trim()) {
        const textVal = String(conn.lineText).trim();
        if (!labelGroup) {
          labelGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          labelGroup.setAttribute('class', 'connector-label-group');

          const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          bgRect.setAttribute('class', 'connector-label-bg');

          const textEl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          textEl.setAttribute('class', 'connector-label-text');

          labelGroup.appendChild(bgRect);
          labelGroup.appendChild(textEl);

          labelGroup.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this.onFreeLineClick) {
              this.onFreeLineClick(conn.id, pathElement, e);
            }
          });

          this.svg.appendChild(labelGroup);
          this.connectorElements.set(labelGroupId, labelGroup);
        }

        const bgRect = labelGroup.querySelector('.connector-label-bg');
        const textEl = labelGroup.querySelector('.connector-label-text');

        textEl.textContent = textVal;
        textEl.setAttribute('x', `${midX}`);
        textEl.setAttribute('y', `${midY + 4}`);

        const textWidth = Math.max(34, textVal.length * 7.5 + 16);
        const textHeight = 22;

        bgRect.setAttribute('x', `${midX - textWidth / 2}`);
        bgRect.setAttribute('y', `${midY - textHeight / 2}`);
        bgRect.setAttribute('width', `${textWidth}`);
        bgRect.setAttribute('height', `${textHeight}`);
        bgRect.setAttribute('stroke', lineColor);
        labelGroup.style.display = 'block';
      } else {
        if (labelGroup) {
          labelGroup.style.display = 'none';
        }
      }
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
    const gapX = Math.abs(dx) - fromHalfW - toHalfW;
    const gapY = Math.abs(dy) - fromHalfH - toHalfH;
    // Prefer side attachments in a left-to-right layout. As nodes move into the
    // same column, blend toward top/bottom attachments without a sudden jump.
    const horizontal = Math.max(0, Math.min(1, gapX / CONNECTOR_PORT_TRANSITION));
    const vertical = (1 - horizontal) * Math.max(0, Math.min(1, gapY / CONNECTOR_PORT_TRANSITION));
    const tangentX = dx * (1 - vertical);
    const tangentY = dy * (1 - horizontal);
    const tangentLength = Math.hypot(tangentX, tangentY);
    const unitX = tangentLength ? tangentX / tangentLength : 1;
    const unitY = tangentLength ? tangentY / tangentLength : 0;
    const startDistance = getNodeEdgeDistance(fromHalfW, fromHalfH, unitX, unitY);
    const endDistance = getNodeEdgeDistance(toHalfW, toHalfH, unitX, unitY);
    const gap = dx * unitX + dy * unitY - startDistance - endDistance;
    if (gap <= 0) {
      const midX = (fromX + toX) / 2;
      const midY = (fromY + toY) / 2;
      return { d: `M ${midX} ${midY} L ${midX} ${midY}`, midX, midY };
    }

    const startX = fromX + unitX * startDistance;
    const startY = fromY + unitY * startDistance;
    const endX = toX - unitX * endDistance;
    const endY = toY - unitY * endDistance;
    // One cubic path with handles aligned to both radial attachments.
    const handleX = unitX * gap / 2;
    const handleY = unitY * gap / 2;
    return {
      d: `M ${startX} ${startY} C ${startX + handleX} ${startY + handleY}, ${endX - handleX} ${endY - handleY}, ${endX} ${endY}`,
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
      const rect = label?.querySelector('rect');
      edges.push({ from, to, path, hit,
        rect, text: label?.querySelector('text'), halfWidth: Number(rect?.getAttribute('width')) / 2 });
    };
    const visit = (node, parent, inherited) => {
      if (!node || !layout.has(node.id)) return;
      const moves = inherited || node.id === nodeId;
      if (moves) {
        const el = this.nodeElements.get(node.id);
        if (el) {
          moving.set(node.id, { el, info: layout.get(node.id) });
          el.classList.add('dragging', node.id === nodeId ? 'drag-root' : 'drag-subtree');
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
      const scale = this.getCanvasScale ? this.getCanvasScale() : 1.0;
      const dx = (clientX - this.dragState.startX) / scale;
      const dy = (clientY - this.dragState.startY) / scale;
      if (Math.sqrt(dx * dx + dy * dy) > 4) {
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
      const { d, midX, midY } = this.getConnectorPath(
        from, to, dx, dy, moveFrom, moveTo
      );
      edge.path.setAttribute('d', d);
      edge.hit?.setAttribute('d', d);
      if (edge.rect) {
        edge.rect.setAttribute('x', midX - edge.halfWidth);
        edge.rect.setAttribute('y', midY - 11);
        edge.text.setAttribute('x', midX);
        edge.text.setAttribute('y', midY + 4);
      }
    }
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
    this.renderConnectors(this.currentRootNode, dropLayout, this.currentConnections);
    this.dragGeometry = null;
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
      const safeHtml = (this.editingInitialText || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br>');
      this.renderedNodeText.delete(textSpan);
      textSpan.innerHTML = safeHtml;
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

  renderKaTeX(rawFormula, isDisplay) {
    if (!rawFormula) return '';
    
    // Strip editor markup while keeping literal comparison operators in TeX.
    const formula = String(rawFormula)
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/?(?:span|div|p|b|strong|i|em|u|s|strike|font|ul|ol|li)(?=[\s/>])[^>]*>/gi, '')
      .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, entity) => ({
        amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' '
      })[entity]);

    if (!this.katexCache) this.katexCache = new Map();
    const cacheKey = `${isDisplay ? 'D' : 'I'}:${formula}`;
    if (this.katexCache.has(cacheKey)) {
      return this.katexCache.get(cacheKey);
    }

    try {
      const html = window.katex.renderToString(formula.trim(), { displayMode: isDisplay, throwOnError: false });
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
    }
    return false;
  }

  formatNodeText(rawText) {
    if (!rawText) return '';
    let text = String(rawText);

    const escapeText = (str) => {
      if (!str) return '';
      const tagRegex = /(<\/?(?:span|div|p|b|strong|i|em|u|s|strike|font|img|br|ul|ol|li)\b[^>]*>)/gi;
      const parts = str.split(tagRegex);
      return parts.map((part, idx) => {
        if (idx % 2 === 1) {
          return part;
        }
        return part
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/\n/g, '<br>');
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

    let lastIdx = 0;
    let result = '';
    let match;

    while ((match = mathRegex.exec(text)) !== null) {
      const preceding = text.substring(lastIdx, match.index);
      result += escapeText(preceding);

      const fullMatch = match[0];
      let formula = '';
      let isDisplay = false;

      if (fullMatch.startsWith('\\[') && fullMatch.endsWith('\\]')) {
        formula = fullMatch.slice(2, -2);
        isDisplay = true;
      } else if (fullMatch.startsWith('$$') && fullMatch.endsWith('$$')) {
        formula = fullMatch.slice(2, -2);
        isDisplay = true;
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
          result += escapeText(fullMatch);
          lastIdx = mathRegex.lastIndex;
          continue;
        }
      }

      if (formula) {
        result += this.renderKaTeX(formula, isDisplay);
      } else {
        result += escapeText(fullMatch);
      }

      lastIdx = mathRegex.lastIndex;
    }

    const tail = text.substring(lastIdx);
    result += escapeText(tail);

    return result;
  }

  updateSelection(oldSelectedId, newSelectedId) {
    if (oldSelectedId) {
      const oldEl = this.nodeElements.get(oldSelectedId);
      if (oldEl) oldEl.classList.remove('selected');
    }
    if (newSelectedId) {
      const newEl = this.nodeElements.get(newSelectedId);
      if (newEl) newEl.classList.add('selected');
    }
  }

  destroy() {
    document.removeEventListener('mousemove', this.handleMouseMove);
    document.removeEventListener('mouseup', this.handleMouseUp);
    this.nodeElements.clear();
    this.connectorElements.clear();
    this.nodesContainer.innerHTML = '';
    this.svg.innerHTML = '';
  }
}
