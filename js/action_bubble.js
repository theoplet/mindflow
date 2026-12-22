import { clamp } from './utils.js';

// Prefer opening vertically, then to either side on short landscape screens.
// All coordinates are relative to the usable viewport, inside the safe area.
export function panelPosition(x, y, size, width, height, pw, ph) {
  const gap = 8;
  const centered = (offset, span, max) => clamp(offset + (size - span) / 2, 0, Math.max(0, max - span));
  const left = centered(x, pw, width);
  const top = centered(y, ph, height);
  const above = y - gap;
  const below = height - y - size - gap;
  if (above >= ph) return { left, top: above - ph };
  if (below >= ph) return { left, top: y + size + gap };
  if (x >= pw + gap) return { left: x - pw - gap, top };
  if (width - x - size >= pw + gap) return { left: x + size + gap, top };
  // Space for neither axis. Keep the toggle reachable and allow menu scroll.
  return above >= below ? { left, top: 0, limit: above } :
    { left, top: y + size + gap, limit: below };
}

export function initActionBubble(root, storage) {
  const toggle = root.querySelector('#btn-action-bubble');
  const panel = root.querySelector('#canvas-clipboard');
  const key = 'actionBubblePosition';
  let position = storage.getPreference(key, null);
  let drag = null;
  let moved = false;
  let x, y, maxX, maxY, size;

  function place(left, top) {
    x = clamp(left, 0, maxX);
    y = clamp(top, 0, maxY);
    toggle.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
    if (panel.hidden) return;
    const pos = panelPosition(x, y, size, maxX + size, maxY + size, panel.offsetWidth, panel.scrollHeight + 2);
    panel.style.maxHeight = pos.limit == null ? '' : Math.max(1, pos.limit) + 'px';
    panel.style.left = pos.left + 'px';
    panel.style.top = pos.top + 'px';
  }

  function resize() {
    const v = window.visualViewport;
    root.style.width = (v?.width ?? innerWidth) + 'px';
    root.style.height = (v?.height ?? innerHeight) + 'px';
    root.style.transform = 'translate(' + (v?.offsetLeft || 0) + 'px,' + (v?.offsetTop || 0) + 'px)';
    const area = root.firstElementChild;
    size = toggle.offsetWidth;
    maxX = Math.max(0, area.clientWidth - size);
    maxY = Math.max(0, area.clientHeight - size);
    if (Number.isFinite(position?.x) && Number.isFinite(position?.y)) {
      place(position.x * maxX, position.y * maxY);
    } else {
      // Leave room for both rows of bottom tools on narrow screens.
      const inset = maxX < 650 ? (matchMedia('(any-pointer: coarse)').matches ? 102 : 152) : 50;
      place(maxX - 10, maxY - Math.min(inset, maxY * 0.6));
    }
  }

  function remember() {
    position = { x: x / (maxX || 1), y: y / (maxY || 1) };
    storage.setPreference(key, position);
  }

  function expand(open) {
    toggle.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
    place(x, y);
  }

  toggle.addEventListener('pointerdown', e => {
    if (drag || !e.isPrimary || e.button !== 0) return;
    moved = false;
    drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, x, y };
    toggle.setPointerCapture(e.pointerId);
  });
  function move(e) {
    if (e.pointerId !== drag?.id) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!moved && Math.hypot(dx, dy) < 6) return;
    moved = true;
    place(drag.x + dx, drag.y + dy);
  }
  toggle.addEventListener('pointermove', move);
  toggle.addEventListener('pointerup', e => {
    if (e.pointerId !== drag?.id) return;
    move(e);
    drag = null;
    if (moved) remember();
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    toggle.addEventListener(type, e => {
      if (e.pointerId !== drag?.id) return;
      place(drag.x, drag.y);
      drag = null;
    });
  }
  toggle.addEventListener('contextmenu', e => e.preventDefault());
  toggle.addEventListener('click', e => {
    if (moved && e.detail !== 0) return;
    expand(panel.hidden);
  });
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !panel.hidden) {
      expand(false);
      toggle.focus({ preventScroll: true });
    } else {
      const delta = { ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0] }[e.key];
      if (e.target !== toggle || !delta) return;
      place(x + 16 * delta[0], y + 16 * delta[1]);
      remember();
    }
    e.stopPropagation();
    e.preventDefault();
  });
  window.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('scroll', resize);
  resize();
}
