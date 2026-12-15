import { imageDrawing, renderDrawingPreview } from './drawing_svg.js';

/**
 * Exporter class to handle exporting mindmaps to various formats.
 */
/**
 * Word-wrap text to fit within maxWidth using 2D canvas context.
 * @param {CanvasRenderingContext2D} ctx 
 * @param {string} text 
 * @param {number} maxWidth 
 * @returns {string[]} Lines of wrapped text
 */
function wrapTextLines(ctx, text, maxWidth) {
  const paragraphs = String(text || '').split(/\r?\n/);
  const result = [];

  for (const para of paragraphs) {
    if (!para) {
      result.push('');
      continue;
    }

    const words = para.split(' ');
    let currentLine = '';

    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      const metrics = ctx.measureText(testLine);

      if (metrics.width > maxWidth && currentLine) {
        result.push(currentLine);
        currentLine = word;
      } else if (metrics.width > maxWidth && !currentLine) {
        // Single long word exceeds maxWidth: break by character
        let sub = '';
        for (const ch of word) {
          if (ctx.measureText(sub + ch).width > maxWidth && sub) {
            result.push(sub);
            sub = ch;
          } else {
            sub += ch;
          }
        }
        currentLine = sub;
      } else {
        currentLine = testLine;
      }
    }
    if (currentLine) {
      result.push(currentLine);
    }
  }

  return result.length > 0 ? result : [''];
}

async function drawBackgroundPhoto(ctx, photo) {
  if (!photo?.opacity) return;

  const image = new Image();
  image.src = photo.image;
  try {
    await image.decode();
  } catch {
    return;
  }

  const { width, height } = ctx.canvas;
  const inset = photo.blur * 2;
  const scale = Math.max((width + inset * 2) / image.naturalWidth, (height + inset * 2) / image.naturalHeight);
  const photoWidth = image.naturalWidth * scale;
  const photoHeight = image.naturalHeight * scale;
  ctx.save();
  ctx.globalAlpha = photo.opacity / 100;
  if (photo.blur) ctx.filter = `blur(${photo.blur}px)`;
  ctx.drawImage(image, (width - photoWidth) / 2, (height - photoHeight) / 2, photoWidth, photoHeight);
  ctx.restore();
}

function prependSVGBackground(svg, color, photo, x, y, width, height) {
  const namespace = svg.namespaceURI;
  const rect = document.createElementNS(namespace, 'rect');
  rect.setAttribute('x', x);
  rect.setAttribute('y', y);
  rect.setAttribute('width', width);
  rect.setAttribute('height', height);
  rect.setAttribute('fill', color);
  svg.prepend(rect);
  if (!photo.opacity) return;

  const inset = photo.blur * 2;
  const image = document.createElementNS(namespace, 'image');
  image.setAttribute('x', x - inset);
  image.setAttribute('y', y - inset);
  image.setAttribute('width', width + inset * 2);
  image.setAttribute('height', height + inset * 2);
  image.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  image.setAttribute('href', photo.image);
  image.setAttribute('opacity', photo.opacity / 100);
  rect.after(image);

  if (photo.blur) {
    const filter = document.createElementNS(namespace, 'filter');
    filter.id = 'mindflow-background-blur';
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    const blur = document.createElementNS(namespace, 'feGaussianBlur');
    blur.setAttribute('stdDeviation', photo.blur);
    filter.append(blur);
    svg.prepend(filter);
    image.setAttribute('filter', `url(#${filter.id})`);
  }
}

// A self-contained SVG keeps markers, labels, line dashes and corner geometry
// identical in the standalone SVG, the PNG and Drive thumbnails.
function cloneConnectorLayer(svg, x, y, width, height, pixelWidth = width, pixelHeight = height) {
  const layer = svg.cloneNode(true);
  layer.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  layer.setAttribute('viewBox', `${x} ${y} ${width} ${height}`);
  layer.setAttribute('width', pixelWidth);
  layer.setAttribute('height', pixelHeight);
  const canvasStyle = getComputedStyle(svg);
  for (const property of ['--canvas-connector', '--color-border', '--color-surface', '--color-text', '--font-family']) {
    layer.style.setProperty(property, canvasStyle.getPropertyValue(property));
  }
  layer.querySelectorAll('.connector-hit-area, .free-connector-hit-area').forEach(el => el.remove());
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = `
    .connector-path, .free-connector-path { fill: none; stroke-linecap: round; }
    .connector-label-bg { fill: var(--color-surface); stroke-width: 1.2px; rx: 5px; ry: 5px; }
    .connector-label-text { fill: var(--color-text); font: 600 11px var(--font-family); text-anchor: middle; dominant-baseline: central; }
  `;
  layer.prepend(style);
  return layer;
}

function cloneDrawingLayer(canvas) {
  const source = canvas.querySelector('#svg-drawings');
  if (!source) return null;

  const layer = document.createElementNS(source.namespaceURI, 'g');
  layer.setAttribute('class', 'mindmap-drawings-layer');
  for (const path of source.querySelectorAll('path[d]')) {
    if (!path.closest('[data-drawing-preview]')) layer.appendChild(path.cloneNode(false));
  }
  return layer.childElementCount ? layer : null;
}

function getNodeContentBox(node, content) {
  const nodeRect = node.getBoundingClientRect();
  const rect = content.getBoundingClientRect();
  const scaleX = nodeRect.width ? node.offsetWidth / nodeRect.width : 1;
  const scaleY = nodeRect.height ? node.offsetHeight / nodeRect.height : 1;
  return {
    x: (rect.left - nodeRect.left) * scaleX,
    y: (rect.top - nodeRect.top) * scaleY,
    width: rect.width * scaleX,
    height: rect.height * scaleY
  };
}

// Preserve the actual line breaks around inline drawings in both export formats.
function inlineDrawingLayout(node) {
  const field = node.querySelector('.node-text');
  if (!field?.querySelector('img[data-mindflow-drawing]')) return null;
  const items = [];
  const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const range = document.createRange();
  for (let part = walker.nextNode(); part; part = walker.nextNode()) {
    if (part.nodeName === 'IMG') {
      items.push({ image: part, ...getNodeContentBox(node, part) });
    } else if (part.nodeType === Node.TEXT_NODE && !part.parentElement.closest('.katex-mathml, annotation')) {
      const style = getComputedStyle(part.parentElement);
      for (const match of part.data.matchAll(/\S+/gu)) {
        range.setStart(part, match.index);
        range.setEnd(part, match.index + match[0].length);
        const box = getNodeContentBox(node, range);
        if (box.width && box.height) items.push({ ...box, text: match[0], style });
      }
    }
  }
  return items;
}

function getNodeDrawing(node) {
  const element = node.querySelector('.node-drawing:not([hidden])');
  if (!element) return null;
  const box = getNodeContentBox(node, element);
  return box.width && box.height ? { element, ...box } : null;
}

function drawNodeDrawing(ctx, drawing, nodeX, nodeY) {
  const { element, width, height } = drawing;
  const viewBox = element.viewBox.baseVal;
  if (!viewBox.width || !viewBox.height) return;

  const scale = Math.min(width / viewBox.width, height / viewBox.height);
  ctx.save();
  ctx.translate(nodeX + drawing.x + (width - viewBox.width * scale) / 2, nodeY + drawing.y + (height - viewBox.height * scale) / 2);
  ctx.scale(scale, scale);
  ctx.translate(-viewBox.x, -viewBox.y);
  for (const path of element.querySelectorAll('path[d]')) {
    ctx.strokeStyle = path.getAttribute('stroke');
    ctx.lineWidth = Number(path.getAttribute('stroke-width'));
    ctx.lineCap = path.getAttribute('stroke-linecap') || 'butt';
    ctx.lineJoin = path.getAttribute('stroke-linejoin') || 'miter';
    ctx.globalAlpha = Number(path.getAttribute('stroke-opacity') ?? 1);
    ctx.stroke(new Path2D(path.getAttribute('d')));
  }
  ctx.restore();
}

async function drawSVGLayer(ctx, layer, width, height) {
  const image = new Image();
  const source = new XMLSerializer().serializeToString(layer);
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('Unable to render the SVG layer'));
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source);
  });
  ctx.drawImage(image, 0, 0, width, height);
}

/**
 * Render the mindmap DOM and SVG onto an offscreen 2D HTMLCanvasElement.
 * @param {Object} options
 * @param {HTMLElement} options.canvasEl - Container of .mindmap-node elements
 * @param {HTMLElement} options.svgEl - Container of .connector-path elements
 * @param {Object} [options.bounds] - { minX, minY, maxX, maxY }
 * @param {string} [options.background] - Background color
 * @param {Object} [options.backgroundPhoto] - Background image settings
 * @param {number} [options.maxDimension=4096] - Maximum width/height allowed
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function renderMapToCanvas({ canvasEl, svgEl, bounds = null, background = null, backgroundPhoto = null, maxDimension = 4096 }) {
  if (!canvasEl) {
    throw new Error('renderMapToCanvas: canvasEl is required');
  }

  const isDark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';

  // Fallback bounding box if bounds not provided
  let minX = bounds ? bounds.minX : -400;
  let minY = bounds ? bounds.minY : -300;
  let maxX = bounds ? bounds.maxX : 400;
  let maxY = bounds ? bounds.maxY : 300;

  // Auto-calculate bounds from nodes if bounds not supplied or invalid
  const nodeEls = canvasEl.querySelectorAll('.mindmap-node');
  const drawingLayer = cloneDrawingLayer(canvasEl);
  if ((!bounds || minX >= maxX || minY >= maxY) && nodeEls.length > 0) {
    minX = Infinity;
    minY = Infinity;
    maxX = -Infinity;
    maxY = -Infinity;
    for (const el of nodeEls) {
      const left = parseFloat(el.style.left) || 0;
      const top = parseFloat(el.style.top) || 0;
      const w = el.offsetWidth || 140;
      const h = el.offsetHeight || 44;
      minX = Math.min(minX, left);
      minY = Math.min(minY, top);
      maxX = Math.max(maxX, left + w);
      maxY = Math.max(maxY, top + h);
    }
  }
  if (!isFinite(minX)) minX = -400;
  if (!isFinite(minY)) minY = -300;
  if (!isFinite(maxX)) maxX = 400;
  if (!isFinite(maxY)) maxY = 300;

  const padding = 80;
  const rawWidth = Math.max(800, maxX - minX + padding * 2);
  const rawHeight = Math.max(600, maxY - minY + padding * 2);

  // Apply maxDimension scaling
  let scale = 1.0;
  const maxDim = Math.max(rawWidth, rawHeight);
  if (maxDimension && maxDim > maxDimension) {
    scale = maxDimension / maxDim;
  }

  const canvasWidth = Math.max(100, Math.round(rawWidth * scale));
  const canvasHeight = Math.max(100, Math.round(rawHeight * scale));

  const offscreen = document.createElement('canvas');
  offscreen.width = canvasWidth;
  offscreen.height = canvasHeight;
  const ctx = offscreen.getContext('2d');

  // 1. Draw Background
  const bgColor = background || (isDark ? '#0F0F23' : '#F8F9FC');
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  if (backgroundPhoto) await drawBackgroundPhoto(ctx, backgroundPhoto);

  ctx.save();
  ctx.scale(scale, scale);

  // Coordinate shift helper
  const toCanvasX = (x) => x - minX + padding;
  const toCanvasY = (y) => y - minY + padding;

  // 2. Draw SVG Connectors
  if (svgEl && svgEl.querySelector('.connector-path, .free-connector-path')) {
    const layer = cloneConnectorLayer(svgEl, minX - padding, minY - padding, rawWidth, rawHeight, canvasWidth, canvasHeight);
    await drawSVGLayer(ctx, layer, rawWidth, rawHeight);
  }

  if (drawingLayer) {
    const svg = document.createElementNS(drawingLayer.namespaceURI, 'svg');
    svg.setAttribute('viewBox', `${minX - padding} ${minY - padding} ${rawWidth} ${rawHeight}`);
    svg.setAttribute('width', canvasWidth);
    svg.setAttribute('height', canvasHeight);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.appendChild(drawingLayer);
    await drawSVGLayer(ctx, svg, rawWidth, rawHeight);
  }

  // 3. Draw nodes over the canvas strokes.
  for (const el of nodeEls) {
    const rect = el.getBoundingClientRect();
    const left = parseFloat(el.style.left) || 0;
    const top = parseFloat(el.style.top) || 0;
    const width = el.offsetWidth || rect.width || 120;
    const height = el.offsetHeight || rect.height || 40;

    const x = toCanvasX(left);
    const y = toCanvasY(top);
    const isRoot = el.matches('.root-node:not([data-basic-node-style])');
    const customColor = el.hasAttribute('data-node-color') ? getComputedStyle(el) : null;
    const drawing = getNodeDrawing(el);

    ctx.save();

    // Node Box Shadow / Glow
    ctx.shadowColor = isDark ? 'rgba(0, 0, 0, 0.4)' : 'rgba(0, 0, 0, 0.1)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;

    // Node Background Fill
    if (customColor) {
      ctx.fillStyle = customColor.backgroundColor;
    } else if (isRoot) {
      const gradient = ctx.createLinearGradient(x, y, x + width, y + height);
      gradient.addColorStop(0, '#6C5CE7');
      gradient.addColorStop(1, '#A855F7');
      ctx.fillStyle = gradient;
    } else if (el.style.backgroundColor && el.style.backgroundColor !== 'transparent') {
      ctx.fillStyle = el.style.backgroundColor;
    } else {
      ctx.fillStyle = isDark ? '#1E1E3F' : '#FFFFFF';
    }

    // Draw Rounded Rect Box
    const radius = 12;
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x, y, width, height, radius);
    } else {
      ctx.rect(x, y, width, height);
    }
    ctx.fill();

    // Node Border
    ctx.shadowColor = 'transparent';
    if (!isRoot) {
      ctx.strokeStyle = isDark ? '#2D2D5E' : '#E2E8F0';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Left Color Accent Border
      const borderLeft = el.style.borderLeftColor;
      if (borderLeft && borderLeft !== 'transparent') {
        ctx.strokeStyle = borderLeft;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(x + 2, y + radius);
        ctx.lineTo(x + 2, y + height - radius);
        ctx.stroke();
      }
    }

    // Node Images (Multiple)
    const imgEls = el.querySelectorAll('.node-image-item, .node-image');
    const hasImg = imgEls.length > 0;
    let imgAreaHeight = 0;
    if (hasImg) {
      let currX = x + 8;
      let currY = y + 8;
      const count = Math.min(3, imgEls.length);
      const imgW = (width - 16 - (count - 1) * 4) / count;
      const imgH = Math.min(height - 40, 100);
      imgAreaHeight = imgH + 8;

      for (const imgEl of imgEls) {
        if (imgEl.src) {
          try {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            await new Promise((res) => {
              img.onload = res;
              img.onerror = res;
              img.src = imgEl.src;
            });
            ctx.drawImage(img, currX, currY, imgW, imgH);
            currX += imgW + 4;
          } catch (e) {
            // Draw image fail-safe
          }
        }
      }
    }

    // Fix Bug 2: Top-Left Icon Badge
    const iconBadge = el.querySelector('.node-icon-badge');
    if (iconBadge && iconBadge.textContent && iconBadge.textContent.trim()) {
      const badgeX = x + 2;
      const badgeY = y + 2;
      const badgeRadius = 11;

      ctx.save();
      ctx.beginPath();
      ctx.arc(badgeX, badgeY, badgeRadius, 0, Math.PI * 2);
      ctx.fillStyle = isDark ? '#1E1E3F' : '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#6C5CE7';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '12px Inter, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      ctx.fillText(iconBadge.textContent.trim(), badgeX, badgeY);
      ctx.restore();
    }

    // Fix Bug 2: Top-Right Notes Badge
    const notesBadge = el.querySelector('.node-notes-badge');
    if (notesBadge) {
      const badgeX = x + width - 2;
      const badgeY = y + 2;
      const badgeRadius = 11;

      ctx.save();
      ctx.beginPath();
      ctx.arc(badgeX, badgeY, badgeRadius, 0, Math.PI * 2);
      ctx.fillStyle = isDark ? '#1E1E3F' : '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#6C5CE7';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '11px Inter, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
      ctx.fillText('📝', badgeX, badgeY);
      ctx.restore();
    }

    // Fix Bug 1: Node Text Wrapping according to node width
    const textSpan = el.querySelector('.node-text');
    const textBox = drawing && textSpan ? getNodeContentBox(el, textSpan) : null;
    ctx.fillStyle = customColor?.color || (isRoot ? '#FFFFFF' : (isDark ? '#E2E8F0' : '#1E293B'));
    ctx.font = isRoot ? 'bold 16px Inter, sans-serif' : '14px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    const textX = x + (textBox?.x ?? 14);
    const textY = y + (textBox?.y ?? (hasImg ? imgAreaHeight + 10 : 12));
    const textMaxWidth = Math.max(40, textBox?.width ?? width - 28);

    const rawContent = textSpan ? (textSpan.innerText || textSpan.textContent || '') : '';
    const inline = inlineDrawingLayout(el);
    const wrappedLines = inline ? [] : wrapTextLines(ctx, rawContent, textMaxWidth);

    const lineHeight = isRoot ? 22 : 18;
    wrappedLines.forEach((line, idx) => {
      ctx.fillText(line, textX, textY + idx * lineHeight);
    });

    for (const item of inline || []) {
      if (item.image) {
        try {
          await item.image.decode();
          ctx.drawImage(item.image, x + item.x, y + item.y, item.width, item.height);
        } catch { /* Skip an unavailable image and keep the remaining node content. */ }
      } else {
        ctx.font = `${item.style.fontStyle} ${item.style.fontWeight} ${item.style.fontSize} ${item.style.fontFamily}`;
        ctx.fillStyle = item.style.color;
        ctx.fillText(item.text, x + item.x, y + item.y);
      }
    }
    if (drawing) drawNodeDrawing(ctx, drawing, x, y);
    ctx.restore();
  }

  ctx.restore();
  return offscreen;
}

export class Exporter {
  /**
   * Export to PNG image using native 2D Canvas rendering
   * @param {HTMLElement} canvasElement - The canvas transform container.
   * @param {HTMLElement} svgElement - The SVG connectors.
   * @param {string} filename - Output filename.
   * @param {Object} rootNode - Root node of mindmap.
   * @param {Array} layoutData - Computed layout positions.
   * @param {Object} bounds - Bounding box { minX, minY, maxX, maxY }.
   */
  async exportPNG(canvasElement, svgElement, filename = 'mindmap.png', rootNode = null, layoutData = [], bounds = null, photo = null) {
    try {
      const isDark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';
      const offscreen = await renderMapToCanvas({
        canvasEl: canvasElement,
        svgEl: svgElement,
        bounds,
        background: photo ? getComputedStyle(canvasElement.parentElement).backgroundColor : (isDark ? '#0F0F23' : '#F8F9FC'),
        backgroundPhoto: photo,
        maxDimension: 4096
      });

      // Output PNG Blob
      offscreen.toBlob((pngBlob) => {
        if (pngBlob) {
          this._downloadBlob(pngBlob, filename);
        } else {
          console.error('PNG generation failed');
        }
      }, 'image/png');

    } catch (error) {
      console.error('PNG export failed:', error);
      throw new Error('Failed to export PNG');
    }
  }

  /**
   * Export to SVG.
   * @param {HTMLElement} canvasElement - The canvas element.
   * @param {HTMLElement} svgElement - The SVG connectors element.
   * @param {string} filename - Output filename.
   */
  async exportSVG(canvasElement, svgElement, filename = 'mindmap.svg', rootNode = null, layoutData = [], bounds = null, photo = null) {
    try {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

      // Compute bounding box
      const minX = bounds ? bounds.minX : -400;
      const minY = bounds ? bounds.minY : -300;
      const maxX = bounds ? bounds.maxX : 400;
      const maxY = bounds ? bounds.maxY : 300;

      const padding = 60;
      const width = Math.max(600, (maxX - minX) + padding * 2);
      const height = Math.max(400, (maxY - minY) + padding * 2);
      const viewBoxX = minX - padding;
      const viewBoxY = minY - padding;

      const clonedSvg = cloneConnectorLayer(svgElement, viewBoxX, viewBoxY, width, height);
      clonedSvg.style.background = isDark ? '#0F0F23' : '#F8F9FC';
      clonedSvg.style.fontFamily = 'Inter, sans-serif';
      if (photo) {
        const color = getComputedStyle(canvasElement.parentElement).backgroundColor;
        prependSVGBackground(clonedSvg, color, photo, viewBoxX, viewBoxY, width, height);
      }

      // Create group for nodes
      const nodesGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      nodesGroup.setAttribute('class', 'mindmap-nodes-layer');

      const nodeEls = canvasElement.querySelectorAll('.mindmap-node');
      nodeEls.forEach(el => {
        const left = parseFloat(el.style.left) || 0;
        const top = parseFloat(el.style.top) || 0;
        const nodeW = el.offsetWidth || 140;
        const nodeH = el.offsetHeight || 44;
        const isRoot = el.matches('.root-node:not([data-basic-node-style])');
        const customColor = el.hasAttribute('data-node-color') ? getComputedStyle(el) : null;
        const drawing = getNodeDrawing(el);

        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.setAttribute('class', 'mindmap-node-svg');
        g.setAttribute('transform', `translate(${left}, ${top})`);

        // Node background rect
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('width', `${nodeW}`);
        rect.setAttribute('height', `${nodeH}`);
        rect.setAttribute('rx', '12');
        rect.setAttribute('ry', '12');
        rect.setAttribute('fill', customColor?.backgroundColor || (isRoot ? '#6C5CE7' : (isDark ? '#1E1E3F' : '#FFFFFF')));
        rect.setAttribute('stroke', isRoot ? '#A855F7' : (isDark ? '#2D2D5E' : '#CBD5E1'));
        rect.setAttribute('stroke-width', '1.5');
        g.appendChild(rect);

        // Border left color accent if present
        const borderLeft = el.style.borderLeftColor;
        if (borderLeft && !isRoot) {
          const accent = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          accent.setAttribute('x1', '2');
          accent.setAttribute('y1', '10');
          accent.setAttribute('x2', '2');
          accent.setAttribute('y2', `${nodeH - 10}`);
          accent.setAttribute('stroke', borderLeft);
          accent.setAttribute('stroke-width', '4');
          accent.setAttribute('stroke-linecap', 'round');
          g.appendChild(accent);
        }

        // Node text
        const textSpan = el.querySelector('.node-text');
        const textVal = textSpan ? (textSpan.innerText || textSpan.textContent || '') : '';
        const lines = textVal.split('\n');
        const textEl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        const textBox = drawing && textSpan ? getNodeContentBox(el, textSpan) : null;
        const fontSize = isRoot ? 16 : 14;
        textEl.setAttribute('x', textBox?.x ?? 16);
        textEl.setAttribute('y', textBox ? textBox.y + fontSize : lines.length > 1 ? 18 : nodeH / 2 + 5);
        textEl.setAttribute('fill', customColor?.color || (isRoot ? '#FFFFFF' : (isDark ? '#E2E8F0' : '#1E293B')));
        textEl.setAttribute('font-size', fontSize);
        textEl.setAttribute('font-weight', isRoot ? 'bold' : 'normal');

        lines.forEach((line, i) => {
          const tspan = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
          tspan.setAttribute('x', textBox?.x ?? 16);
          if (i > 0) tspan.setAttribute('dy', '18');
          tspan.textContent = line;
          textEl.appendChild(tspan);
        });
        const inline = inlineDrawingLayout(el);
        if (!inline) g.appendChild(textEl);
        for (const item of inline || []) {
          let element;
          if (item.image) {
            const strokes = imageDrawing(item.image);
            if (strokes.length) {
              element = document.createElementNS(g.namespaceURI, 'svg');
              renderDrawingPreview(element, strokes);
            } else {
              element = document.createElementNS(g.namespaceURI, 'image');
              element.setAttribute('href', item.image.src);
            }
            element.setAttribute('width', item.width);
            element.setAttribute('height', item.height);
          } else {
            element = document.createElementNS(g.namespaceURI, 'text');
            element.textContent = item.text;
            element.style.font = `${item.style.fontStyle} ${item.style.fontWeight} ${item.style.fontSize} ${item.style.fontFamily}`;
            element.setAttribute('fill', item.style.color);
            element.setAttribute('dominant-baseline', 'text-before-edge');
          }
          element.setAttribute('x', item.x);
          element.setAttribute('y', item.y);
          g.appendChild(element);
        }

        if (drawing) {
          const preview = drawing.element.cloneNode(true);
          for (const attr of ['x', 'y', 'width', 'height']) preview.setAttribute(attr, drawing[attr]);
          g.appendChild(preview);
        }

        // Icon badge if present
        const iconBadge = el.querySelector('.node-icon-badge');
        if (iconBadge && iconBadge.textContent) {
          const iconEl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          iconEl.setAttribute('x', '-4');
          iconEl.setAttribute('y', '-2');
          iconEl.setAttribute('font-size', '16');
          iconEl.textContent = iconBadge.textContent;
          g.appendChild(iconEl);
        }

        nodesGroup.appendChild(g);
      });

      const drawingLayer = cloneDrawingLayer(canvasElement);
      if (drawingLayer) clonedSvg.appendChild(drawingLayer);
      clonedSvg.appendChild(nodesGroup);

      const serializer = new XMLSerializer();
      const svgStr = serializer.serializeToString(clonedSvg);
      this._downloadFile(svgStr, filename, 'image/svg+xml');
    } catch (error) {
      console.error('SVG export failed:', error);
      throw new Error('Failed to export SVG: ' + error.message);
    }
  }

  /**
   * Export to JSON.
   * @param {Object} treeData - The root node tree data.
   * @param {string} mapName - Name of the map.
   * @param {string} filename - Output filename.
   */
  _stripKaTeXHTML(text) {
    if (!text || typeof text !== 'string') return text || '';
    if (!text.includes('katex')) return text;
    return text.replace(/<div class="katex-rendered[^"]*">[\s\S]*?<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>[\s\S]*?<\/div>/gi, '$1')
               .replace(/<span class="katex-display">[\s\S]*?<\/span>/gi, '')
               .replace(/<span class="katex">[\s\S]*?<\/span>/gi, '')
               .replace(/<div class="katex-rendered[^"]*">[\s\S]*?<\/div>/gi, '');
  }

  _cleanTreeForExport(treeData) {
    if (!treeData) return treeData;
    const cleanNode = (node) => {
      if (!node) return node;
      const copy = { ...node };
      if (typeof copy.text === 'string') {
        copy.text = this._stripKaTeXHTML(copy.text);
      }
      if (Array.isArray(copy.children)) {
        copy.children = copy.children.map(cleanNode);
      }
      return copy;
    };

    if (Array.isArray(treeData.roots)) {
      return {
        ...treeData,
        roots: treeData.roots.map(cleanNode)
      };
    }
    return cleanNode(treeData);
  }

  async exportCompressed(treeData, mapName, filename = 'mindmap.mindflow') {
    try {
      const cleanTree = this._cleanTreeForExport(treeData);
      const data = {
        version: '1.0',
        name: mapName,
        exportedAt: new Date().toISOString(),
        tree: cleanTree
      };
      const jsonStr = JSON.stringify(data);
      const safeName = (filename || `${mapName}.mindflow`).replace(/[/\\?%*:|"<>]/g, '_');
      const finalFilename = safeName.endsWith('.mindflow') ? safeName : `${safeName}.mindflow`;

      if (typeof CompressionStream !== 'undefined') {
        try {
          const byteArray = new TextEncoder().encode(jsonStr);
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(byteArray);
              controller.close();
            }
          });
          const compressedStream = stream.pipeThrough(new CompressionStream('gzip'));
          const blob = await new Response(compressedStream).blob();
          this._downloadBlob(blob, finalFilename);
          return;
        } catch (csErr) {
          console.warn('CompressionStream failed, falling back to blob export:', csErr);
        }
      }

      // Universal Fallback if CompressionStream is unsupported or fails
      const blob = new Blob([jsonStr], { type: 'application/octet-stream' });
      this._downloadBlob(blob, finalFilename);
    } catch (error) {
      console.error('Compressed export failed:', error);
      throw new Error('Failed to export compressed file: ' + error.message);
    }
  }

  exportJSON(treeData, mapName, filename = 'mindmap.json') {
    try {
      const cleanTree = this._cleanTreeForExport(treeData);
      const data = {
        version: '1.0',
        name: mapName,
        exportedAt: new Date().toISOString(),
        tree: cleanTree
      };
      const jsonStr = JSON.stringify(data, null, 2);
      this._downloadFile(jsonStr, filename, 'application/json');
    } catch (error) {
      console.error('JSON export failed:', error);
      throw new Error('Failed to export JSON');
    }
  }

  /**
   * Export to Markdown.
   * @param {Object} rootNode - The root node of the tree.
   * @param {string} filename - Output filename.
   */
  exportMarkdown(rootNodeOrRoots, filename = 'mindmap.md') {
    try {
      const mdString = this._treeToMarkdown(rootNodeOrRoots);
      this._downloadFile(mdString, filename, 'text/markdown');
    } catch (error) {
      console.error('Markdown export failed:', error);
      throw new Error('Failed to export Markdown');
    }
  }

  /**
   * Helper: convert tree or array of root nodes to markdown string.
   * @param {Object|Array} nodeOrRoots - Node or Array of root nodes to convert.
   * @param {number} depth - Current depth.
   * @returns {string} Markdown string.
   * @private
   */
  _treeToMarkdown(nodeOrRoots, depth = 0) {
    if (!nodeOrRoots) return '';
    if (Array.isArray(nodeOrRoots)) {
      return nodeOrRoots.map(r => this._treeToMarkdown(r, depth)).filter(Boolean).join('\n---\n\n');
    }
    const node = nodeOrRoots;
    let result = '';
    
    const iconStr = node.icon ? `${node.icon} ` : '';
    const textStr = node.text || 'Untitled';
    
    if (depth === 0) {
      result += `# ${iconStr}${textStr}\n\n`;
    } else if (depth === 1) {
      result += `## ${iconStr}${textStr}\n\n`;
    } else if (depth === 2) {
      result += `### ${iconStr}${textStr}\n\n`;
    } else {
      const indent = '  '.repeat(depth - 3);
      result += `${indent}- ${iconStr}${textStr}\n`;
    }

    if (node.notes) {
      const notesIndent = depth > 2 ? '  '.repeat(depth - 3) + '  ' : '';
      const notesLines = node.notes.split('\n').map(line => `${notesIndent}> ${line}`).join('\n');
      result += `${notesLines}\n\n`;
    }

    if (node.children && node.children.length > 0) {
      for (const child of node.children) {
        result += this._treeToMarkdown(child, depth + 1);
      }
    }
    
    return result;
  }

  /**
   * Helper: trigger file download.
   * @param {string} content - File content.
   * @param {string} filename - Output filename.
   * @param {string} mimeType - MIME type.
   * @private
   */
  _downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    this._downloadBlob(blob, filename);
  }

  /**
   * Helper: trigger blob download.
   * @param {Blob} blob - The blob to download.
   * @param {string} filename - Output filename.
   * @private
   */
  _downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
  }
}
