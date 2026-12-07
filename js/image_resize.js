export function addImageResizeHandle(frame, image, { getScale, minWidth, maxWidth, onResize }) {
  const handle = document.createElement('div');
  handle.className = 'img-resize-handle';
  handle.title = 'Kéo để thay đổi kích thước ảnh';
  frame.appendChild(handle);

  handle.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || !image.naturalWidth) return;
    event.stopPropagation();
    event.preventDefault();

    const scale = getScale();
    const startWidth = image.getBoundingClientRect().width / scale;
    const originalWidth = frame.style.width;
    const originalMaxWidth = frame.style.maxWidth;
    const widthAt = clientX => Math.max(minWidth, Math.min(maxWidth,
      Math.round(startWidth + (clientX - event.clientX) / scale)));
    const move = (pointer) => {
      if (pointer.pointerId !== event.pointerId) return;
      frame.style.maxWidth = 'none';
      frame.style.width = `${widthAt(pointer.clientX)}px`;
    };
    const finish = (pointer) => {
      if (pointer.pointerId !== event.pointerId) return;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('pointercancel', finish);
      handle.removeEventListener('lostpointercapture', finish);
      frame.style.width = originalWidth;
      frame.style.maxWidth = originalMaxWidth;
      if (pointer.type !== 'pointerup' || Math.abs(pointer.clientX - event.clientX) < 1) return;
      const width = widthAt(pointer.clientX);
      onResize(width, Math.round(width * image.naturalHeight / image.naturalWidth));
    };

    handle.setPointerCapture(event.pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('lostpointercapture', finish);
  });

  // Keep node drag and canvas selection out of the resize gesture.
  for (const type of ['mousedown', 'touchstart', 'touchend', 'click']) {
    handle.addEventListener(type, event => event.stopPropagation());
  }
}

export function resizeInlineImage(markup, source, occurrence, width) {
  const template = document.createElement('template');
  let matches = 0;
  let resized = false;
  return markup.replace(/<img\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi, tag => {
    if (resized) return tag;
    template.innerHTML = tag;
    const image = template.content.firstElementChild;
    if (image?.getAttribute('src') !== source || matches++ !== occurrence) return tag;
    image.style.width = `${width}px`;
    resized = true;
    return image.outerHTML;
  });
}
