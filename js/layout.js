import { getVisibleChildren } from './mindmap.js';

export const BASIC_NODE_MIN_WIDTH = 120;
export const BASIC_NODE_MIN_HEIGHT = 52;

export class Layout {
  constructor(options = {}) {
    this.horizontalGap = options.horizontalGap || 80;
    this.verticalGap = options.verticalGap || 16;
    this.rootPadding = options.rootPadding || 60;
  }

  computeLayout(rootInput) {
    if (!rootInput) return { nodes: new Map(), bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } };

    const roots = Array.isArray(rootInput) ? rootInput : [rootInput];
    if (roots.length === 0) return { nodes: new Map(), bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } };

    const allNodesMap = new Map();

    roots.forEach((rootNode, index) => {
      const nodeMap = new Map();

      // 1. Measure nodes
      const measure = (node, depth = 0) => {
        const size = this.estimateNodeSize(node, depth === 0 && node.basicStyle !== true);
        nodeMap.set(node.id, { x: 0, y: 0, width: size.width, height: size.height, depth, node: node });
        
        getVisibleChildren(node).forEach(child => measure(child, depth + 1));
      };
      measure(rootNode);

      // 2. Separate root's children
      const visibleChildren = getVisibleChildren(rootNode);
      const { left, right } = this.balanceChildren(visibleChildren, nodeMap);

      const rootData = nodeMap.get(rootNode.id);
      
      // Default root position (top-left)
      const defaultRootX = index * 450;
      const defaultRootY = 0;
      rootData.x = rootNode.customX !== undefined ? rootNode.customX : defaultRootX;
      rootData.y = rootNode.customY !== undefined ? rootNode.customY : defaultRootY;

      // 3 & 4. Layout children relative to root top-left
      if (right.length > 0) {
        const rightTotalHeight = right.reduce((sum, child) => sum + this.getSubtreeHeight(child, nodeMap) + this.verticalGap, -this.verticalGap);
        let currentY = (rootData.y + rootData.height / 2) - rightTotalHeight / 2;
        right.forEach(child => {
          const height = this.getSubtreeHeight(child, nodeMap);
          this.layoutSubtree(child, 'right', rootData.x + rootData.width + this.rootPadding, currentY + height / 2, nodeMap);
          currentY += height + this.verticalGap;
        });
      }

      if (left.length > 0) {
        const leftTotalHeight = left.reduce((sum, child) => sum + this.getSubtreeHeight(child, nodeMap) + this.verticalGap, -this.verticalGap);
        let currentY = (rootData.y + rootData.height / 2) - leftTotalHeight / 2;
        left.forEach(child => {
          const height = this.getSubtreeHeight(child, nodeMap);
          this.layoutSubtree(child, 'left', rootData.x - this.rootPadding, currentY + height / 2, nodeMap);
          currentY += height + this.verticalGap;
        });
      }

      // 6. Post-process custom & relative position overrides for subtrees
      const applyCustomPositions = (node, parentData = null, deltaX = 0, deltaY = 0) => {
        const data = nodeMap.get(node.id);
        if (!data) return;

        let currentDeltaX = deltaX;
        let currentDeltaY = deltaY;

        if (node.relativeX !== undefined && node.relativeY !== undefined && parentData) {
          const targetX = parentData.x + node.relativeX;
          const targetY = parentData.y + node.relativeY;
          currentDeltaX = targetX - data.x;
          currentDeltaY = targetY - data.y;
        } else if (node.customX !== undefined && node.customY !== undefined && node.id !== rootNode.id) {
          currentDeltaX = node.customX - data.x;
          currentDeltaY = node.customY - data.y;
        }

        data.x += currentDeltaX;
        data.y += currentDeltaY;

        getVisibleChildren(node).forEach(child => applyCustomPositions(child, data, currentDeltaX, currentDeltaY));
      };
      applyCustomPositions(rootNode);

      nodeMap.forEach(data => {
        const { node, depth, y } = data;
        const hiddenCount = node.children?.filter(child => child.hidden).length;
        data.hiddenChildren = hiddenCount ? this.orderChildren(node, depth === 0, y).filter(child => child.hidden) : [];
      });

      // Merge into allNodesMap
      nodeMap.forEach((val, key) => allNodesMap.set(key, val));
    });

    // Calculate overall bounds
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    allNodesMap.forEach(data => {
      minX = Math.min(minX, data.x);
      maxX = Math.max(maxX, data.x + data.width);
      minY = Math.min(minY, data.y);
      maxY = Math.max(maxY, data.y + data.height);
    });

    if (minX === Infinity) { minX = 0; minY = 0; maxX = 0; maxY = 0; }

    return { nodes: allNodesMap, bounds: { minX, minY, maxX, maxY } };
  }

  estimateNodeSize(node, isRoot = false) {
    if (node.measuredWidth && node.measuredHeight) {
      return { width: node.measuredWidth, height: node.measuredHeight };
    }

    const fontSize = node.fontSize || (isRoot ? 20 : 14);
    const charWidth = fontSize * (isRoot ? 0.68 : 0.65);
    const paddingX = isRoot ? 40 : 24;
    const paddingY = isRoot ? 24 : 16;
    
    let textStr = String(node.text || '');
    let cleanForLength = textStr;

    // 1. Clean KaTeX rendered DOM markup if present
    if (cleanForLength.includes('katex-rendered')) {
      cleanForLength = cleanForLength.replace(/<div class="katex-rendered[^"]*">[\s\S]*?<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>[\s\S]*?<\/div>/gi, '$1')
                                     .replace(/<span class="katex-display">[\s\S]*?<\/span>/gi, '')
                                     .replace(/<span class="katex">[\s\S]*?<\/span>/gi, '')
                                     .replace(/<div class="katex-rendered[^"]*">[\s\S]*?<\/div>/gi, '');
    }

    // 2. Count inline <img> tags in node.text
    const inlineImgMatches = cleanForLength.match(/<img\b[^>]*>/gi) || [];
    const inlineImgCount = inlineImgMatches.length;

    // A table has a width of its own. Adding every cell to a single
    // line of text makes narrow spreadsheets occupy the full 1600 px.
    cleanForLength = cleanForLength.replace(/<table\b[\s\S]*?<\/table>/gi, ' ');

    // 3. Strip ALL HTML tags completely (especially <img src="data:image/..."> containing huge Base64 data URLs)
    // so base64 characters NEVER blow up textLen into hundreds of thousands of characters!
    const plainText = cleanForLength.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const textLen = Math.max(1, plainText.length);

    // Split lines as set up by user (explicit breaks or HTML paragraphs/divs)
    const rawLines = cleanForLength.split(/<br\s*\/?>|\n|<\/p>|<\/div>/gi)
                                   .map(l => l.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
                                   .filter(l => l.length > 0);
    const maxLineLen = rawLines.reduce((max, l) => Math.max(max, l.length), 0) || textLen;
    const naturalTextWidth = maxLineLen * charWidth;

    const hasMath = textStr.includes('\\') || textStr.includes('$');
    const isComplexMath = hasMath && (textStr.includes('\\begin') || textStr.includes('\\frac') || textStr.includes('\\int') || textStr.includes('\\sum') || textStr.includes('\\matrix') || textStr.includes('pmatrix') || textStr.includes('\\partial') || textStr.includes('\\lim'));

    let targetMaxWidth = Math.max(isRoot ? 750 : 650, naturalTextWidth + paddingX * 2 + 40);
    if (isComplexMath) {
      targetMaxWidth = Math.max(targetMaxWidth, 780);
    } else if (hasMath) {
      targetMaxWidth = Math.max(targetMaxWidth, 580);
    }

    let width = Math.max(isRoot ? 185 : BASIC_NODE_MIN_WIDTH, Math.min(1600, naturalTextWidth + paddingX * 2 + 10));
    if (hasMath) {
      width = Math.max(380, width);
    }
    if (node.icon) width += 28;
    if (inlineImgCount > 0) {
      width = Math.max(width, Math.min(targetMaxWidth, 220));
    }

    for (const table of textStr.matchAll(/<table\b[^>]*?width:\s*(\d+)px/gi)) {
      width = Math.max(width, Math.min(1600, Number(table[1]) + paddingX * 2 + 4));
    }

    const totalLines = Math.max(1, rawLines.length);
    let height = totalLines * fontSize * 1.6 + paddingY * 2;

    if (isComplexMath) {
      height = Math.max(height, 140);
    } else if (hasMath) {
      height = Math.max(height, 80);
    } else {
      height = Math.max(height, isRoot ? 64 : BASIC_NODE_MIN_HEIGHT);
    }

    // Add safe bounded height for inline images
    if (inlineImgCount > 0) {
      height += inlineImgCount * 130;
    }

    const imagesList = node.images || (node.image ? [{ src: node.image, width: 160, height: 100 }] : []);
    if (imagesList.length > 0) {
      const imgRows = Math.ceil(imagesList.length / 3);
      const rowH = 120;
      height += imgRows * (rowH + 8);
      width = Math.max(width, imagesList.length >= 3 ? 460 : imagesList.length * 160 + paddingX * 2);
    }

    if (node.customWidth) width = node.customWidth;
    if (node.customHeight) height = Math.max(height, node.customHeight);

    // Absolute safety bounds against infinite runaway dimensions
    if (!node.customWidth) width = Math.min(width, 1600);
    if (!node.customHeight) height = Math.min(height, 1500);

    return { width: Math.ceil(width), height: Math.ceil(height) };
  }

  layoutSubtree(node, direction, startX, startY, nodeMap) {
    const data = nodeMap.get(node.id);
    data.x = direction === 'right' ? startX : startX - data.width;
    data.y = startY - data.height / 2;

    const children = getVisibleChildren(node);
    if (children.length > 0) {
      const childrenHeight = children.reduce((sum, child) => sum + this.getSubtreeHeight(child, nodeMap) + this.verticalGap, -this.verticalGap);
      let currentY = startY - childrenHeight / 2;
      
      const childStartX = direction === 'right' 
        ? data.x + data.width + this.horizontalGap 
        : data.x - this.horizontalGap;

      children.forEach(child => {
        const height = this.getSubtreeHeight(child, nodeMap);
        this.layoutSubtree(child, direction, childStartX, currentY + height / 2, nodeMap);
        currentY += height + this.verticalGap;
      });
    }
  }

  // All children from top to bottom, as they would appear if every one were shown.
  // The stored order still assigns the automatic slots, so sorting it would move nodes.
  orderChildren(parent, isRoot = false, parentY = parent.y ?? 0) {
    const children = parent.children || [];
    const moved = child => child.relativeY !== undefined || child.customY !== undefined;
    if (children.length < 2 || !children.some(child => moved(child) || isRoot && child.side === 'left')) return [...children];

    const sizes = new Map();
    const measure = node => {
      sizes.set(node.id, this.estimateNodeSize(node));
      getVisibleChildren(node).forEach(measure);
    };
    children.forEach(measure);

    const parentHeight = this.estimateNodeSize(parent, isRoot && parent.basicStyle !== true).height;
    const sortByHeight = shown => {
      // Vertical centers relative to the parent, following the same rules as computeLayout.
      const centers = new Map();
      const { left, right } = isRoot ? this.balanceChildren(shown) : { left: [], right: shown };
      for (const column of [left, right]) {
        const heights = column.map(child => this.getSubtreeHeight(child, sizes));
        const total = heights.reduce((sum, height) => sum + height + this.verticalGap, -this.verticalGap);
        let slotY = (parentHeight - total) / 2;
        column.forEach((child, index) => {
          const halfHeight = sizes.get(child.id).height / 2;
          let center = slotY + heights[index] / 2;
          if (child.relativeX !== undefined && child.relativeY !== undefined) {
            center = child.relativeY + halfHeight;
          } else if (child.customX !== undefined && child.customY !== undefined) {
            center = child.customY - parentY + halfHeight;
          }
          centers.set(child.id, center);
          slotY += heights[index] + this.verticalGap;
        });
      }
      return [...shown].sort((a, b) => centers.get(a.id) - centers.get(b.id));
    };
    const ordered = sortByHeight(children);
    if (!children.some(child => child.hidden)) return ordered;
    // Hidden siblings take no room on the map, so the visible ones are ordered without them.
    const visible = sortByHeight(children.filter(child => !child.hidden));
    return ordered.map(child => child.hidden ? child : visible.shift());
  }

  getSubtreeHeight(node, nodeMap) {
    const data = nodeMap.get(node.id);
    if (!data) return 0;
    
    const children = getVisibleChildren(node);
    if (children.length === 0) {
      return data.height;
    }
    
    const childrenHeight = children.reduce((sum, child) => sum + this.getSubtreeHeight(child, nodeMap), 0);
    const gapsHeight = (children.length - 1) * this.verticalGap;
    
    return Math.max(data.height, childrenHeight + gapsHeight);
  }

  balanceChildren(children, nodeMap) {
    const left = [];
    const right = [];
    
    if (!children || children.length === 0) return { left, right };
    
    children.forEach(child => {
      if (child.side === 'left') {
        left.push(child);
      } else {
        right.push(child);
      }
    });
    
    return { left, right };
  }
}

