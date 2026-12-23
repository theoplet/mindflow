import { portableTables } from './table_clipboard.js';
import { imageDrawing, makeDrawingImage } from './drawing_svg.js';

const imageMarker = 'data-mindflow-clipboard-image';
const storedImage = 'data-mindflow-src';
export const selectionMarker = 'data-mindflow-selection';
const inlineImage = /^data:image\/(?:png|jpe?g|webp|gif|avif|bmp);base64,/i;

const portableImage = /^data:image\/(?:png|jpe?g|gif);base64,/i;

// MindFlow stores WebP and SVG pictures, which Google Docs and Word show as
// blank boxes. A copy event cannot wait, so this needs a loaded image.
function portableSource(image) {
  if (portableImage.test(image.src)) return image.src;
  const loaded = image.complete && image.naturalWidth ? image
    : [...document.images].find(other => other.src === image.src && other.complete && other.naturalWidth);
  if (!loaded) return image.src;
  const scale = /^data:image\/svg/i.test(image.src) ? 2 : 1;
  const canvas = document.createElement('canvas');
  canvas.width = loaded.naturalWidth * scale;
  canvas.height = loaded.naturalHeight * scale;
  try {
    canvas.getContext('2d').drawImage(loaded, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch { return image.src; /* A linked picture which may not be read. */ }
}

/** Use a format that other apps read, and keep the stored one for MindFlow. */
function makePortable(copy, original) {
  const src = portableSource(original);
  if (src === copy.src) return;
  copy.setAttribute(storedImage, copy.src);
  copy.src = src;
}

/** The smaller stored picture behind a copied one, if there is one. */
export function storedImageSource(image) {
  const src = image.getAttribute(storedImage);
  return src && inlineImage.test(src) ? src : image.getAttribute('src');
}

/** HTML of a selection with pictures or tables, or null without either. */
export function selectionClipboardHTML(range) {
  const html = selectionHTML(range);
  return /<(?:img|table)\b/.test(html) ? html : null;
}

/** HTML of a selection which readDocument recognizes as MindFlow's own. */
export function selectionHTML(range) {
  const box = document.createElement('div');
  const common = range.commonAncestorContainer;
  let outer = common.nodeType === 1 ? common : common.parentElement;
  const table = !outer.closest('th,td') && outer.closest('table');
  // Cells cannot stand without their table.
  let content = table ? table.cloneNode(true) : range.cloneContents();
  // Part of a bold or colored run is copied with that style.
  for (; !table && outer?.matches('b,strong,i,em,u,s,strike,sub,sup,mark,font,span,a'); outer = outer.parentElement) {
    const wrapper = outer.cloneNode(false);
    wrapper.append(content);
    content = wrapper;
  }
  box.append(content);
  box.querySelectorAll('[data-cite],.cite-value').forEach(el => el.replaceWith(...el.childNodes));
  box.querySelectorAll('[contenteditable]').forEach(el => el.removeAttribute('contenteditable'));
  box.querySelectorAll('[data-editor-image-selected]').forEach(el => el.removeAttribute('data-editor-image-selected'));
  box.querySelectorAll('[data-editor-cell]').forEach(el => el.removeAttribute('data-editor-cell'));
  portableImages(box);
  portableTables(box);
  box.setAttribute(selectionMarker, '');
  box.style.whiteSpace = 'pre-wrap';
  return box.outerHTML;
}

export function portableImages(root) {
  for (const image of root.querySelectorAll('img')) {
    makePortable(image, image);
    image.setAttribute('width', editorImageWidth(image));
  }
}

export function editorImageWidth(image) {
  const width = image.style.width;
  const pixels = /^\d+(?:\.\d+)?px$/.test(width) ? parseFloat(width) : image.width;
  return Math.max(24, Math.min(1600, Math.round(pixels || 160)));
}

export function editorImageClipboardHTML(image) {
  const copy = document.createElement('img');
  copy.setAttribute(imageMarker, '');
  copy.src = image.src;
  makePortable(copy, image);
  copy.width = editorImageWidth(image);
  if (image.naturalWidth) copy.height = Math.round(copy.width * image.naturalHeight / image.naturalWidth);
  copy.alt = image.alt;
  if (image.dataset.mindflowDrawing) copy.dataset.mindflowDrawing = image.dataset.mindflowDrawing;
  return copy.outerHTML;
}

export function readEditorClipboardImage(clipboard) {
  const html = clipboard?.getData('text/html');
  if (!html?.includes(imageMarker)) return null;
  const template = document.createElement('template');
  template.innerHTML = html;
  const image = template.content.querySelector(`img[${imageMarker}]`);
  const src = image && storedImageSource(image);
  const drawing = imageDrawing(image);
  if (!drawing.length && (!src || !inlineImage.test(src))) return null;

  const width = Number(image.getAttribute('width'));
  return { src: drawing.length ? makeDrawingImage(drawing).src : src, drawing, width: Number.isFinite(width) && width > 0 ? Math.max(24, Math.min(1600, Math.round(width))) : 160, alt: image.alt };
}

function imagePNG(image) {
  return new Promise((resolve, reject) => {
    if (!image.naturalWidth || !image.naturalHeight) {
      reject(new Error('Image has not loaded'));
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image, 0, 0);
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode image')), 'image/png');
  });
}

export function writeEditorClipboardImage(image) {
  if (!navigator.clipboard?.write || typeof ClipboardItem !== 'function') {
    throw new Error('Image clipboard is unavailable');
  }
  const markup = new Blob([editorImageClipboardHTML(image)], { type: 'text/html' });
  const png = imagePNG(image);
  window.dispatchEvent(new Event('mindflow-clipboard-write'));
  // A denied write may leave the image representation unread.
  png.catch(() => {});
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': png, 'text/html': markup })]);
}
