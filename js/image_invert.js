// The original pixels stay in the map, so inverting twice changes nothing.
const FILTER = 'invert(1)';

export const isInverted = image => image.style.filter === FILTER;

export function setInverted(image, inverted) {
  image.style.filter = inverted ? FILTER : '';
  if (!image.getAttribute('style')) image.removeAttribute('style');
}

/** A loaded picture on a canvas, with its colors inverted if it is shown so. */
export function pictureCanvas(picture, scale = 1, inverted = false) {
  const canvas = document.createElement('canvas');
  canvas.width = picture.naturalWidth * scale;
  canvas.height = picture.naturalHeight * scale;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
  if (!inverted) return canvas;
  // Safari has no canvas filters. Transparent parts stay transparent.
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255 - data[i];
    data[i + 1] = 255 - data[i + 1];
    data[i + 2] = 255 - data[i + 2];
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

export function encodePicture(picture, scale, inverted) {
  const canvas = pictureCanvas(picture, scale, inverted);
  // A photo as PNG is many times larger, and a branch can hold many photos.
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  let opaque = true;
  for (let i = 3; opaque && i < data.length; i += 4) opaque = data[i] === 255;
  return opaque ? canvas.toDataURL('image/jpeg', .92) : canvas.toDataURL('image/png');
}
