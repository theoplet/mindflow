import { imageDrawing, makeDrawingImage } from './drawing_svg.js';

const imageMarker = 'data-mindflow-clipboard-image';
const inlineImage = /^data:image\/(?:png|jpe?g|webp|gif|avif|bmp);base64,/i;

export function editorImageWidth(image) {
  const width = image.style.width;
  const pixels = /^\d+(?:\.\d+)?px$/.test(width) ? parseFloat(width) : image.width;
  return Math.max(24, Math.min(1600, Math.round(pixels || 160)));
}

export function editorImageClipboardHTML(image) {
  const copy = document.createElement('img');
  copy.setAttribute(imageMarker, '');
  copy.src = image.src;
  copy.width = editorImageWidth(image);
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
  const src = image?.getAttribute('src');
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
  // A denied write may leave the image representation unread.
  png.catch(() => {});
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': png, 'text/html': markup })]);
}
