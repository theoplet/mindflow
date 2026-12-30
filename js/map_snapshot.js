import { imageDrawing, makeDrawingImage } from './drawing_svg.js';
import { webURL } from './rich_content.js';
import { encodePicture, isInverted, setInverted } from './image_invert.js';

// Keep the real HTML line boxes (including KaTeX and inline images) in the SVG.
// PNG, PDF, Drive previews and the downloaded SVG all use this same snapshot.
const NS = 'http://www.w3.org/2000/svg';
const fontSources = new Map();

function svgElement(name, attrs) {
  const el = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}

function asDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function fontData(url) {
  if (!fontSources.has(url)) {
    fontSources.set(url, fetch(url).then(async response => {
      if (!response.ok) throw new Error('Font unavailable');
      return asDataURL(await response.blob());
    }).catch(error => {
      fontSources.delete(url);
      throw error;
    }));
  }
  return fontSources.get(url);
}

function fontKey(face) {
  return [face.family.replace(/['"]/g, ''), face.style, face.weight, face.unicodeRange.toUpperCase().replace(/\s/g, '')].join('/');
}

// SVG images run without external resources. Embed the fonts in use, once per
// document, and share the app's own CSS instead of estimating glyph positions.
async function snapshotCSS(hasMath) {
  const rules = [];
  const used = new Set([...document.fonts].filter(f => f.status === 'loaded').map(fontKey));
  for (const sheet of document.styleSheets) {
    if (!sheet.href) continue;
    const url = new URL(sheet.href);
    if (url.origin !== location.origin || !/\/(?:css\/(?:index|canvas)|vendor\/(?:inter|katex.min))\.css$/.test(url.pathname)) continue;
    if (!hasMath && url.pathname.endsWith('/katex.min.css')) continue;
    for (const rule of sheet.cssRules) {
      if (rule.type === CSSRule.FONT_FACE_RULE) {
        const style = rule.style;
        const key = fontKey({ family: style.fontFamily, style: style.fontStyle, weight: style.fontWeight,
          unicodeRange: style.getPropertyValue('unicode-range') || 'U+0-10FFFF' });
        if (!used.has(key)) continue;
        const source = style.getPropertyValue('src').match(/url\(["']?([^"')]+)/)?.[1];
        if (!source) throw new Error('Missing font source');
        rules.push(fontData(new URL(source, sheet.href).href).then(data =>
          rule.cssText.replace(/url\([^)]+\)/, 'url("' + data + '")')));
      } else if (rule.type === CSSRule.STYLE_RULE && !rule.selectorText.includes(':hover')) {
        rules.push(rule.cssText);
      }
    }
  }
  rules.push(`
    .mindmap-node { line-height: 1.5; font-family: var(--font-family); pointer-events: none; }
    .mindmap-node, .mindmap-node * { transition: none !important; animation: none !important; }
    .node-header, .node-images-container { overflow: hidden; flex-shrink: 0; }
    .node-text:has(img) { display: flow-root; }
    .node-text .katex-rendered, .node-text .katex-display { overflow: hidden !important; }
  `);
  return (await Promise.all(rules)).join('\n');
}

export function snapshotBounds(boxes, padding = 36) {
  if (!boxes.length) throw new Error('No visible nodes');
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y, width, height } of boxes) {
    if (![x, y, width, height].every(Number.isFinite)) throw new Error('Invalid node dimensions');
    left = Math.min(left, Math.floor(x));
    top = Math.min(top, Math.floor(y));
    right = Math.max(right, Math.ceil(x + width));
    bottom = Math.max(bottom, Math.ceil(y + height));
  }
  return { x: left - padding, y: top - padding,
    width: right - left + 2 * padding, height: bottom - top + 2 * padding };
}

export function pixelSize({width, height}, scale = 2, maxDimension = 4096) {
  const ratio = Math.min(scale, maxDimension / Math.max(width, height), Math.sqrt(12_000_000 / (width * height)));
  return { width: Math.max(1, Math.floor(width * ratio)), height: Math.max(1, Math.floor(height * ratio)) };
}

function imageSource(image) {
  // Keep the node editor's scalable drawing, rebuilding from the validated
  // strokes rather than embedding arbitrary externally supplied SVG markup.
  if (image.dataset.mindflowDrawing) {
    const strokes = imageDrawing(image);
    if (strokes.length) return makeDrawingImage(strokes).src;
  }
  const src = image.currentSrc || image.src;
  if (/^data:image\/(png|jpeg|gif|webp|avif);base64,/i.test(src)) return src;
  // Convert local blob URLs or readable cross-origin images into durable pixels.
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext('2d').drawImage(image, 0, 0);
  const result = canvas.toDataURL();
  if (result === 'data:,') throw new Error('Image too large');
  return result;
}

function copyCard(node, width, height) {
  const copy = node.cloneNode(true);
  copy.classList.remove('find-current', 'selected', 'also-selected', 'editing', 'connecting-source', 'animate-node-appear', 'dragging', 'drop-target');
  // The count of a folded branch is a button on the map. Keep it as plain text.
  const count = copy.querySelector('.collapse-toggle.child-count');
  if (count) {
    const text = document.createElement('span');
    text.className = 'child-count';
    text.textContent = count.textContent;
    count.replaceWith(text);
  }
  copy.querySelectorAll('.resize-handle, .img-resize-handle, .collapse-toggle, .node-visibility-control, .node-notes-popover, .katex-mathml').forEach(el => el.remove());
  const images = node.querySelectorAll('img');
  copy.querySelectorAll('img').forEach((img, i) => {
    if (isInverted(images[i])) {
      // Not every browser applies a CSS filter inside an SVG picture.
      img.src = encodePicture(images[i], images[i].dataset.mindflowDrawing ? 4 : 1, true);
      setInverted(img, false);
    } else img.src = imageSource(images[i]);
    img.removeAttribute('srcset');
    img.removeAttribute('loading');
  });
  // The downloaded SVG can be opened as a document. Keep only presentation
  // attributes, never editor handlers, active URLs or interactive elements.
  for (const el of [copy, ...copy.querySelectorAll('*')]) {
    if (!/^(div|span|p|b|strong|i|em|u|s|strike|font|mark|img|br|ul|ol|li|a|table|tbody|thead|tr|th|td|svg|defs|mask|path|line|g|rect|polyline)$/i.test(el.localName)) {
      el.remove();
      continue;
    }
    for (const attr of [...el.attributes]) {
      if (el.localName === 'mask' && ((attr.name === 'id' && /^mf-ink-\d+-\d+$/.test(attr.value)) ||
          (attr.name === 'maskUnits' && attr.value === 'userSpaceOnUse'))) continue;
      if (el.localName === 'g' && attr.name === 'mask' && /^url\(#mf-ink-\d+-\d+\)$/.test(attr.value)) continue;
      if (attr.name === 'src' && el.localName === 'img') continue;
      if (!/^(class|style|data-node-color|data-basic-node-style|width|height|color|size|face|align|dir|viewBox|preserveAspectRatio|d|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|stroke-opacity|x|y|x1|x2|y1|y2|points|transform)$/.test(attr.name)
          || /url\s*\(/i.test(attr.value)) el.removeAttribute(attr.name);
    }
  }
  Object.assign(copy.style, { left:'16px', top:'16px', width:width+'px', height:height+'px', minHeight:'0', transform:'none' });

  // A formula can be scrolled in the editor. Fit its entire scrollable width
  // inside the original line box without reflowing adjacent text or images.
  const formulas = node.querySelectorAll('.katex-rendered');
  copy.querySelectorAll('.katex-rendered').forEach((slot, i) => {
    const original = formulas[i];
    const viewport = original.querySelector('.katex-display') || original;
    const math = slot.querySelector('.katex');
    if (!math) return;
    const available = Math.min(viewport.clientWidth, original.closest('.node-text').clientWidth -
      (original.classList.contains('katex-block') ? 0 : 8));
    const natural = Math.max(viewport.scrollWidth, original.querySelector('.katex-html')?.scrollWidth || 0);
    if (available > 0 && natural > available) {
      slot.style.width = available + 'px';
      Object.assign(math.style, { display: 'block', width: natural + 'px', transformOrigin: 'left center',
        transform: 'scale(' + available / natural + ')' });
    }
  });
  return copy;
}

// A link's visible boxes in map coordinates, one per wrapped line. Measuring
// against the node's own box cancels the canvas pan and zoom.
function cardLinks({node, x, y}) {
  const card = node.getBoundingClientRect();
  const scale = card.width / node.offsetWidth;
  const links = [];
  if (!(scale > 0)) return links;
  for (const link of node.querySelectorAll('a[href]')) {
    const url = webURL(link.getAttribute('href'));
    if (!url || link.closest('.node-notes-popover')) continue;
    // An inline link's own boxes are only as tall as its text, so add its pictures.
    const rects = [link, ...link.querySelectorAll('img')].flatMap(el => [...el.getClientRects()]);
    for (const rect of rects) {
      const left = Math.max(rect.left, card.left), right = Math.min(rect.right, card.right);
      const top = Math.max(rect.top, card.top), bottom = Math.min(rect.bottom, card.bottom);
      if (right <= left || bottom <= top) continue;
      links.push({ url, x: x + (left - card.left) / scale, y: y + (top - card.top) / scale,
        width: (right - left) / scale, height: (bottom - top) / scale });
    }
  }
  return links;
}

function addBackground(svg, color, photo, bounds) {
  const rect = svgElement('rect', { ...bounds, fill: color });
  svg.prepend(rect);
  if (!photo?.opacity) return;
  const inset = 2 * photo.blur;
  const image = svgElement('image', { x: bounds.x - inset, y: bounds.y - inset, width: bounds.width + inset * 2,
    height: bounds.height + inset * 2, preserveAspectRatio: 'xMidYMid slice', href: photo.image, opacity: photo.opacity / 100 });
  rect.after(image);
  if (photo.blur) {
    const filter = svgElement('filter', { id: 'background-blur', 'color-interpolation-filters': 'sRGB' });
    filter.append(svgElement('feGaussianBlur', {stdDeviation: photo.blur}));
    svg.prepend(filter);
    image.setAttribute('filter', 'url(#background-blur)');
  }
}

export async function createMapSVG({canvasEl, svgEl, background, backgroundPhoto}) {
  // Wait for pending renderMap and image/font-triggered layout passes. Never use
  // viewport rectangles: those include pan/zoom and transient node animation.
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
  await nextFrame();
  await Promise.all([...canvasEl.querySelectorAll('.mindmap-node img')].map(img => img.decode()));
  await document.fonts.ready;
  await nextFrame();
  const nodes = [...canvasEl.querySelectorAll('.mindmap-node')].filter(el => el.offsetWidth && el.offsetHeight);
  const animations = nodes.flatMap(el => el.getAnimations().filter(a =>
    ['width', 'height'].includes(a.transitionProperty)).map(a => a.finished));
  if (animations.length) await Promise.allSettled(animations);
  const cards = nodes.map(node => {
    const style = getComputedStyle(node);
    return { node, x:parseFloat(node.style.left), y:parseFloat(node.style.top),
      width:parseFloat(style.width), height:parseFloat(style.height) };
  });
  // SVG has no z-index: draw the cards in the order in which the map stacks them.
  const stack = ({node}) => Number(node.style.getPropertyValue('--node-stack'));
  cards.sort((a, b) => stack(a) - stack(b));
  const links = cards.flatMap(cardLinks);
  const boxes = [...cards];
  const svg = svgEl ? svgEl.cloneNode(true) : svgElement('svg', {});
  if (svgEl?.querySelector('.connector-path, .free-connector-path, .connector-label-group')) boxes.push(svgEl.getBBox());
  // Capture committed pen/highlighter paths in map coordinates. Include the
  // round caps even for single-point dots and ink beyond all node bounds.
  const ink = svgElement('g', {class: 'mindmap-drawings-layer'});
  const layer = canvasEl.querySelector('#svg-drawings');
  // Keep the committed mask tree intact. Ignore a live pen or eraser preview.
  const committed = Array.from(layer?.querySelectorAll(':scope > g') || [], group => group.cloneNode(true));
  if (committed.length) {
    committed[0].removeAttribute('mask');
    // Text being edited or moved is drawn as it was last kept.
    for (const group of committed) {
      for (const text of group.querySelectorAll('g[data-drawing-id]')) {
        text.style.visibility = '';
        text.removeAttribute('transform');
      }
    }
    ink.append(layer.querySelector('defs').cloneNode(true), ...committed);
  }
  for (const path of layer?.querySelectorAll('[data-drawing-id]') || []) {
    const {x, y, width, height} = path.getBBox();
    const radius = Number(path.getAttribute('stroke-width')) / 2;
    boxes.push({x:x-radius, y:y-radius, width:width+2*radius, height:height+2*radius});
  }
  const bounds = snapshotBounds(boxes);
  svg.removeAttribute('id');
  svg.removeAttribute('style');
  svg.setAttribute('viewBox', [bounds.x,bounds.y,bounds.width,bounds.height].join(' '));
  svg.setAttribute('width', bounds.width);
  svg.setAttribute('height', bounds.height);
  svg.dataset.theme = document.documentElement.dataset.theme || 'dark';
  const style = getComputedStyle(canvasEl);
  for (const key of ['--canvas-connector', '--color-border', '--color-surface', '--color-text', '--font-family']) {
    const value = style.getPropertyValue(key);
    if (value) svg.style.setProperty(key, value);
  }
  svg.querySelectorAll('.connector-hit-area, .free-connector-hit-area').forEach(el => el.remove());
  svg.querySelectorAll('.selected-connector').forEach(el => el.classList.remove('selected-connector'));
  addBackground(svg, background || getComputedStyle(canvasEl.parentElement).backgroundColor, backgroundPhoto, bounds);

  if (ink.childElementCount) svg.append(ink);
  const nodesLayer = svgElement('g', {class: 'mindmap-nodes-layer'});
  svg.append(nodesLayer);
  // Branch lines that lie over the nodes of lower levels go between those levels.
  const lineLayers = svgEl ? [...canvasEl.querySelectorAll('.line-layer')].map(layer => ({ layer, z: Number(layer.style.zIndex) }))
    .sort((a, b) => a.z - b.z) : [];
  const addLinesBelow = z => {
    while (lineLayers.length && lineLayers[0].z <= z) {
      const group = svgElement('g', {});
      group.append(...lineLayers.shift().layer.cloneNode(true).children);
      group.querySelectorAll('.selected-connector').forEach(el => el.classList.remove('selected-connector'));
      nodesLayer.append(group);
    }
  };
  for (const {node,x,y,width,height} of cards) {
    addLinesBelow(stack({node}));
    const frame = svgElement('foreignObject', {x:x-16, y:y-16, width:width+56, height:height+32});
    frame.append(copyCard(node, width, height));
    nodesLayer.append(frame);
  }
  const css = svgElement('style', {});
  css.textContent = await snapshotCSS(!!svg.querySelector('.katex'));
  svg.prepend(css);
  return {svg, bounds, links};
}

// Links are returned as fractions of the picture, so they fit any output size.
export async function renderMapWithLinks(options) {
  const {svg, bounds, links} = await createMapSVG(options);
  const {width, height} = pixelSize(bounds, options.scale, options.maxDimension);
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  const source = new XMLSerializer().serializeToString(svg);
  const image = new Image();
  // Use a data URI: Chromium taints canvases containing blob-backed foreignObject.
  image.src = await asDataURL(new Blob([source], {type:'image/svg+xml'}));
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas allocation failed');
  ctx.drawImage(image, 0, 0);
  return { canvas, links: links.map(link => ({ url: link.url,
    x: (link.x - bounds.x) / bounds.width, y: (link.y - bounds.y) / bounds.height,
    width: link.width / bounds.width, height: link.height / bounds.height })) };
}

export async function renderMapToCanvas(options) {
  return (await renderMapWithLinks(options)).canvas;
}
