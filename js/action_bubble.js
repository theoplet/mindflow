import { defaultActions, extraActions, normalizeBubble } from './bubble_config.js';
import { bindTouchTap, clamp } from './utils.js';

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
  if (x >= pw + gap) return { left: x - pw - gap, top, limit: Math.min(ph, height) };
  if (width - x - size >= pw + gap) return { left: x + size + gap, top, limit: Math.min(ph, height) };
  // Space for neither axis. Keep the toggle reachable and allow menu scroll.
  return above >= below ? { left, top: 0, limit: above } :
    { left, top: y + size + gap, limit: below };
}

export function initActionBubble(root, app) {
  const toggle = root.querySelector('#btn-action-bubble');
  const panel = root.querySelector('#canvas-clipboard');
  let position = null;
  let drag = null;
  let moved = false;
  let x, y, maxX, maxY, size;

  function place(left, top) {
    x = clamp(left, 0, maxX);
    y = clamp(top, 0, maxY);
    toggle.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
    if (panel.hidden) return;
    panel.style.maxHeight = '';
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
    app.mindmap.bubble.position = position;
    app.saveCurrentMap(false);
    app.triggerAutoSave();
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
  bindTouchTap(toggle, () => {
    if (!moved) expand(panel.hidden);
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
  const refresh = configureActions(panel, app, () => expand(false));
  let previous;
  return () => {
    const config = app.mindmap.bubble;
    if (config === previous) return;
    previous = config;
    position = config.position;
    refresh(config.actions);
    resize();
    root.classList.add('positioned');
  };
}

// Preserve the original buttons and listeners, including their disabled states.
function configureActions(panel, app, collapse) {
  const byId = id => document.getElementById(id);
  const t = key => app.i18n.t(key);
  const buttons = new Map(defaultActions.map(key => [key, byId('btn-' + key)]));
  const parking = document.createElement('div');
  parking.hidden = true;
  panel.after(parking);
  const dialog = byId('bubble-dialog');
  const choices = byId('bubble-choices');
  const grid = byId('bubble-order');
  const custom = {
    'edit-text': () => app.startEditing(),
    note: () => app.editNote(app.mindmap.selectedNodeId),
    table: () => {
      if (!app.editingRightNodeId) app.startEditing();
      if (app.editingRightNodeId) byId('right-fmt-table').click();
    }
  };
  const symbols = { note:'✎', 'edit-text':'Aa', table:'▦', lang:'文', 'add-image':'▧' };
  for (const [key, label] of Object.entries(extraActions)) {
    const source = byId('btn-' + key);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toolbar-btn';
    button.dataset.action = key;
    const icon = source?.querySelector('svg')?.cloneNode(true) || document.createElement('strong');
    if (icon.localName === 'strong') icon.textContent = symbols[key] || source?.textContent.trim() || '+';
    icon.setAttribute('aria-hidden', 'true');
    const caption = document.createElement('span');
    caption.dataset.i18n = label;
    caption.textContent = t(label);
    button.append(icon, caption);
    button.addEventListener('click', () => custom[key] ? custom[key]() : source?.click());
    if (source) {
      button.disabled = source.disabled;
      new MutationObserver(() => { button.disabled = source.disabled; }).observe(source, { attributes:true, attributeFilter:['disabled'] });
    }
    buttons.set(key, button);
  }
  const label = key => buttons.get(key).querySelector('span').textContent;
  let draft;
  function applyOrder(order) {
    parking.append(...[...buttons].filter(([key]) => !order.includes(key)).map(([,button]) => button));
    panel.replaceChildren(...order.map(key => buttons.get(key)));
    panel.style.setProperty('--bubble-cols', Math.min(order.length || 1, 3));
    for (const key of Object.keys(custom)) buttons.get(key).disabled = !app.mindmap.selectedNodeId;
    if (!order.length) {
      collapse();
      const setup = document.createElement('button');
      setup.className = 'toolbar-btn';
      setup.textContent = t('quick.customize');
      setup.onclick = () => byId('btn-bubble-settings').click();
      panel.append(setup);
    }
  }
  function move(from, to) {
    if (from < 0 || from === to || to < 0 || to >= draft.actions.length) return;
    draft.actions.splice(to, 0, ...draft.actions.splice(from, 1));
    draw();
  }
  let dragged;
  function draw() {
    choices.replaceChildren();
    for (const key of buttons.keys()) {
      if (!draft.actions.includes(key)) choices.add(new Option(label(key),key));
    }
    byId('bubble-add').disabled = !choices.options.length;
    grid.replaceChildren();
    draft.actions.forEach((key, i) => {
      const tile = document.createElement('div');
      tile.className = 'quick-tile';
      tile.draggable = true;
      tile.dataset.action = key;
      const name = document.createElement('strong');
      name.textContent = label(key);
      tile.append(buttons.get(key).firstElementChild.cloneNode(true), name);
      tile.ondragstart = event => { dragged = i; event.dataTransfer.setData('text/plain',key); };
      tile.ondragend = () => { dragged = null; };
      tile.ondragover = event => event.preventDefault();
      tile.ondrop = event => {
        event.preventDefault();
        if (dragged != null) move(dragged, i);
        dragged = null;
      };
      const controls = document.createElement('div');
      const control = (icon, title, run, disabled = false) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.title = t(title);
        button.setAttribute('aria-label', t(title) + ' · ' + label(key));
        button.textContent = icon;
        button.disabled = disabled;
        button.onclick = run;
        controls.append(button);
      };
      control('‹','quick.earlier', () => move(i,i-1), !i);
      control('›','quick.later', () => move(i,i+1), i === draft.actions.length-1);
      control('×','quick.remove', () => { draft.actions.splice(i,1); draw(); });
      tile.append(controls);
      grid.append(tile);
    });
  }
  byId('btn-bubble-settings').onclick = () => {
    draft = normalizeBubble(app.mindmap.bubble);
    draw();
    dialog.showModal();
  };
  byId('bubble-add').onclick = () => {
    if (choices.value) draft.actions.push(choices.value);
    draw();
    grid.scrollTop = grid.scrollHeight;
  };
  byId('bubble-reset').onclick = () => { draft = normalizeBubble(); draw(); };
  dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
  dialog.querySelector('[data-apply]').onclick = () => {
    app.mindmap.bubble = normalizeBubble(draft);
    app.refreshBubble();
    app.saveState();
    app.saveCurrentMap(false);
    app.triggerAutoSave();
    dialog.close();
  };
  dialog.addEventListener('keydown', e => e.stopPropagation());
  return applyOrder;
}
