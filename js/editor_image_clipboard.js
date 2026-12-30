import { portableTables } from './table_clipboard.js';
import { drawingFrame, imageDrawing, makeDrawingImage } from './drawing_svg.js';
import { hasVideo } from './map_videos.js';
import { encodePicture, isInverted, pictureCanvas, setInverted } from './image_invert.js';

const imageMarker = 'data-mindflow-clipboard-image';
const storedImage = 'data-mindflow-src';
// The colors of this copy are inverted already, those of the stored one are not.
const invertedCopy = 'data-mindflow-inverted';
export const selectionMarker = 'data-mindflow-selection';
const inlineImage = /^data:image\/(?:png|jpe?g|webp|gif|avif|bmp);base64,/i;

const portableImage = /^data:image\/(?:png|jpe?g|gif);base64,/i;

// MindFlow stores WebP and SVG pictures, which Google Docs and Word show as
// blank boxes. A copy event cannot wait, so this needs a loaded image.
function portableSource(image) {
  const inverted = isInverted(image);
  if (portableImage.test(image.src) && !inverted) return image.src;
  const loaded = image.complete && image.naturalWidth ? image
    : [...document.images].find(other => other.src === image.src && other.complete && other.naturalWidth);
  if (!loaded) return image.src;
  const scale = /^data:image\/svg/i.test(image.src) ? 2 : 1;
  try {
    return inverted ? encodePicture(loaded, scale, true) : pictureCanvas(loaded, scale).toDataURL('image/png');
  } catch { return image.src; /* A linked picture which may not be read. */ }
}

const loadedPicture = image => image.naturalWidth && image.complete ? image
  : [...document.images].find(other => other.src === image.src && other.complete && other.naturalWidth);

/**
 * Load the stored pictures of a branch, by address. Those of collapsed nodes
 * are not on the page. Gives the map at once if nothing has to be loaded.
 */
export function branchPictures(images) {
  const pictures = new Map(), waiting = [];
  for (const image of images) {
    if (pictures.has(image.src)) continue;
    const loaded = loadedPicture(image);
    pictures.set(image.src, loaded);
    if (loaded || !/^data:image\//i.test(image.src)) continue;
    const copy = new Image();
    copy.src = image.src;
    waiting.push(copy.decode().then(() => pictures.set(image.src, copy), () => {}));
  }
  if (!waiting.length) return pictures;
  const limit = new Promise(resolve => setTimeout(resolve, 4000));
  return Promise.race([Promise.all(waiting), limit]).then(() => pictures);
}

/** HTML of a picture for other apps, no wider than the room for it, or null. */
export function branchPictureHTML(image, pictures, room) {
  const picture = pictures.get(image.src);
  const drawing = /^data:image\/svg/i.test(image.src);
  const inverted = isInverted(image);
  let src = image.src;
  if (inverted || /^data:/i.test(src) && !portableImage.test(src)) {
    // The colors of a linked picture may not be readable. Then its address has to do.
    const linked = /^https?:/i.test(src);
    if (!picture && !linked) return null;
    try { if (picture) src = encodePicture(picture, drawing ? 2 : 1, inverted); } catch { if (!linked) return null; }
  } else if (!/^(?:data:|https?:)/i.test(src)) return null;
  const width = Math.max(1, Math.round(Math.min(editorImageWidth(image), room)));
  const copy = document.createElement('img');
  copy.src = src;
  copy.setAttribute('width', width);
  if (picture) copy.setAttribute('height', Math.max(1, Math.round(width * picture.naturalHeight / picture.naturalWidth)));
  copy.alt = image.alt;
  return copy.outerHTML;
}

/** Use a format that other apps read, and keep the stored one for MindFlow. */
function makePortable(copy, original) {
  const src = portableSource(original);
  const inverted = isInverted(original);
  if (inverted) setInverted(copy, true);
  if (src === copy.src) return;
  copy.setAttribute(storedImage, copy.src);
  copy.src = src;
  if (!inverted) return;
  setInverted(copy, false);
  copy.setAttribute(invertedCopy, '');
}

/** Whether the stored picture behind a copied one has to be shown inverted. */
export function copiedInversion(image) {
  return isInverted(image) || image.hasAttribute(invertedCopy) &&
    (storedImageSource(image) !== image.getAttribute('src') || imageDrawing(image).length > 0);
}

/** The smaller stored picture behind a copied one, if there is one. */
export function storedImageSource(image) {
  const src = image.getAttribute(storedImage);
  return src && inlineImage.test(src) ? src : image.getAttribute('src');
}

/** HTML of a selection with pictures, tables or formulas, or null without any. */
export function selectionClipboardHTML(range, portableFormulas) {
  const html = portableFormulas(selectionHTML(range));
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
  if (image.dataset.mindflowVideo) copy.dataset.mindflowVideo = image.dataset.mindflowVideo;
  return copy.outerHTML;
}

/** The video behind a copied cover picture, if this browser has it. */
export function copiedVideo(image) {
  const id = image.dataset.mindflowVideo;
  return hasVideo(id) ? id : undefined;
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
  return { src: drawing.length ? makeDrawingImage(drawing, drawingFrame(image)).src : src, drawing, width: Number.isFinite(width) && width > 0 ? Math.max(24, Math.min(1600, Math.round(width))) : 160, alt: image.alt, video: copiedVideo(image), inverted: copiedInversion(image) };
}

function imagePNG(image) {
  return new Promise((resolve, reject) => {
    if (!image.naturalWidth || !image.naturalHeight) {
      reject(new Error('Image has not loaded'));
      return;
    }
    pictureCanvas(image, 1, isInverted(image)).toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode image')), 'image/png');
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
