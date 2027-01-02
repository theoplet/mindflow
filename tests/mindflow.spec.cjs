const { test, expect } = require('playwright/test');

async function activate(locator, touch) {
  if (touch) await locator.tap();
  else await locator.click();
}

async function drawGesture(page, touch, points) {
  if (touch) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [points[0]] });
    for (const point of points.slice(1)) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.mouse.move(points[0].x, points[0].y);
    await page.mouse.down();
    for (const point of points.slice(1)) await page.mouse.move(point.x, point.y);
    await page.mouse.up();
  }
}

async function activateLine(page, line, touch) {
  await page.waitForFunction(() => {
    const { canvas, renderer, renderPending } = window.app;
    return !renderPending && !renderer.connectorAnimFrame &&
      !canvas.transform.getAnimations().some(animation => animation.playState === 'running');
  });
  const { x, y } = await line.evaluate(path => {
    const point = path.getPointAtLength(path.getTotalLength() / 2);
    const screen = point.matrixTransform(path.getScreenCTM());
    return { x: screen.x, y: screen.y };
  });
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await expect(line).toHaveClass(/\bselected-connector\b/);
}

async function openRootEditor(page, touch) {
  const root = page.locator('.root-node .node-text');
  if (touch) {
    await root.tap();
    await root.tap();
  } else {
    await root.dblclick();
  }
  await expect(page.locator('#right-editor-panel')).toHaveClass(/\bopen\b/);
}

async function revealEditorFormatting(page) {
  const toggle = page.locator('#right-typing-tools');
  if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') === 'false') {
    await toggle.tap();
  }
}

async function selectEditorText(editor, text) {
  return editor.evaluate((field, value) => {
    field.focus();
    const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.data.indexOf(value);
      if (start === -1) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + value.length);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    throw new Error(`No text run matching ${value}`);
  }, text);
}

test.beforeEach(async ({ page, baseURL }, testInfo) => {
  // Exercise the local app and storage in a fresh browser context for each test.
  const origin = new URL(baseURL).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  // Tests bring their own Client ID, whatever this copy has built in.
  await page.route('**/js/drive_config.js*', route => route.fulfill({
    contentType: 'text/javascript', body: "export const DRIVE_CLIENT_ID = '';"
  }));
  // The insert tools start closed; most tests use them as someone who has opened them.
  if (!testInfo.tags.includes('@first-visit')) {
    await page.addInitScript(() => {
      try { localStorage.setItem('mindflow_insert_row', 'open'); } catch { /* a frame without storage */ }
    });
  }
  await page.goto('/');
  await expect(page.locator('.mindmap-node')).toHaveCount(4);
});

test('a pause after Space preserves the filename and does not open a node', async ({ page }) => {
  const name = page.locator('#map-name');
  await name.fill('Điện');
  await name.press('Space');
  // The bug appeared only after the previous 300 ms rename timer fired.
  await page.waitForTimeout(500);
  await expect(name).toHaveValue('Điện ');
  await name.pressSequentially('HVDC');
  await name.press('Tab');
  await expect(name).toHaveValue('Điện HVDC');
  await expect(page.locator('#right-editor-panel')).not.toHaveClass(/\bopen\b/);
  await page.locator('#btn-save-map').click();
  await page.reload();
  await expect(name).toHaveValue('Điện HVDC');
});

test('a new map is centered in its first frame and does not move afterwards', async ({ page }) => {
  const [first, later] = await page.evaluate(async () => {
    const { app } = window;
    const transform = () => document.querySelector('#canvas-transform').style.transform;
    app.canvas.centerOnPoint(500, 500);
    app.createNewMap();
    await new Promise(resolve => requestAnimationFrame(resolve));
    const first = transform();
    await new Promise(resolve => setTimeout(resolve, 200));
    return [first, transform()];
  });
  expect(first).toBe(later);
});

test('zoom and free-link controls work on the visible canvas', async ({ page, hasTouch }) => {
  const level = page.locator('#zoom-level');
  const startZoom = Number.parseInt(await level.textContent(), 10);
  await activate(page.locator('#btn-zoom-out'), hasTouch);
  await expect.poll(async () => Number.parseInt(await level.textContent(), 10)).toBeLessThan(startZoom);
  await activate(page.locator('#btn-fit-zoom'), hasTouch);
  const children = page.locator('.mindmap-node:not(.root-node) .node-text');
  await activate(children.nth(0), hasTouch);
  await activate(page.locator('#btn-draw-free-line'), hasTouch);
  await activate(children.nth(1), hasTouch);
  const link = page.locator('path.free-connector-path');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute('marker-end', /url\(#.+\)/);
  await expect(link).toHaveCSS('stroke-dasharray', /[1-9]/);
  await expect(page.locator('path.connector-path')).toHaveCount(3);
});

test('a new free line is 1 px thick, and lines in older maps keep their thickness', async ({ page, hasTouch }) => {
  await activate(page.locator('#btn-fit-zoom'), hasTouch);
  const children = page.locator('.mindmap-node:not(.root-node) .node-text');
  await activate(children.nth(0), hasTouch);
  await activate(page.locator('#btn-draw-free-line'), hasTouch);
  await activate(children.nth(1), hasTouch);
  const link = page.locator('path.free-connector-path');
  await expect(link).toHaveCSS('stroke-width', '1px');
  await activateLine(page, link, hasTouch);
  await expect(page.locator('#line-context-box .line-val-btn[data-width].active')).toHaveText('1px');
  await activate(page.locator('#line-box-close'), hasTouch);

  for (const saved of [2, undefined]) {
    await page.evaluate(lineWidth => {
      const { mindmap } = window.app;
      const data = JSON.parse(JSON.stringify(mindmap.toJSON()));
      data.connections[0].lineWidth = lineWidth;
      mindmap.fromJSON(data);
      window.app.renderMap();
    }, saved);
    await expect(link).toHaveCSS('stroke-width', '2px');
  }
});

test('the zoom group has the percentage, minus and plus, and a small fit button in three rows', async ({ page }) => {
  const [group, level, minus, plus, fit] = await Promise.all(
    ['#zoom-controls', '#zoom-level', '#btn-zoom-out', '#btn-zoom-in', '#btn-fit-zoom'].map(id => page.locator(id).boundingBox()));
  expect(level.y + level.height).toBeLessThanOrEqual(minus.y);
  expect(minus.y).toBe(plus.y);
  expect(minus.x + minus.width).toBeLessThanOrEqual(plus.x);
  expect(minus.y + minus.height).toBeLessThanOrEqual(fit.y);
  expect(fit.width).toBeLessThan(minus.width);
  for (const box of [level, fit]) {
    expect(Math.abs(box.x + box.width / 2 - group.x - group.width / 2)).toBeLessThan(1);
  }
});

test('the line and both arrows keep the saved color when reselected', async ({ page, hasTouch }) => {
  await activate(page.locator('#btn-fit-zoom'), hasTouch);
  const children = page.locator('.mindmap-node:not(.root-node) .node-text');
  await activate(children.nth(0), hasTouch);
  await activate(page.locator('#btn-draw-free-line'), hasTouch);
  await activate(children.nth(1), hasTouch);

  const box = page.locator('#line-context-box');
  const red = box.locator('[data-line-color="#EF4444"]');
  const branch = page.locator('path.connector-path').last();
  const free = page.locator('path.free-connector-path');
  for (const line of [free, branch]) {
    await activateLine(page, line, hasTouch);
    await activate(red, hasTouch);
    await activate(box.locator('[data-arrow="both"]'), hasTouch);
    await activate(box.locator('#line-box-close'), hasTouch);
    await expect(line).not.toHaveClass(/\bselected-connector\b/);
    await activateLine(page, line, hasTouch);
    await expect(red).toHaveClass(/\bactive\b/);
    await expect(line).toHaveCSS('stroke', 'rgb(239, 68, 68)');
    for (const direction of ['start', 'end']) {
      await expect.poll(() => line.evaluate((path, end) => {
        const marker = path.getAttribute('marker-' + end);
        const tip = path.ownerDocument.getElementById(marker?.slice(5, -1))?.querySelector('path');
        return tip ? getComputedStyle(tip).fill : null;
      }, direction)).toBe('rgb(239, 68, 68)');
    }
    await activate(box.locator('#line-box-close'), hasTouch);
  }
});

test('select all includes manual connections and updates every selected line', async ({ page, hasTouch }) => {
  await activate(page.locator('#btn-fit-zoom'), hasTouch);
  const children = page.locator('.mindmap-node:not(.root-node) .node-text');
  await activate(children.nth(0), hasTouch);
  await activate(page.locator('#btn-draw-free-line'), hasTouch);
  await activate(children.nth(1), hasTouch);
  const lines = page.locator('path:is(.connector-path, .free-connector-path)');
  await expect(lines).toHaveCount(4);

  await activate(page.locator('#btn-select-all-lines'), hasTouch);
  await expect(page.locator('path.selected-connector')).toHaveCount(4);
  const box = page.locator('#line-context-box');
  await activate(box.locator('[data-width="5"]'), hasTouch);
  await activate(box.locator('[data-opacity="0.6"]'), hasTouch);
  await activate(box.locator('[data-dash="dotted"]'), hasTouch);
  await activate(box.locator('[data-line-color="#EF4444"]'), hasTouch);
  await activate(box.locator('[data-arrow="both"]'), hasTouch);
  for (const line of await lines.all()) {
    await expect(line).toHaveCSS('stroke', 'rgb(239, 68, 68)');
    await expect(line).toHaveCSS('stroke-width', '5px');
    await expect(line).toHaveCSS('opacity', '0.6');
    await expect(line).toHaveAttribute('stroke-dasharray', '2 4');
    await expect(line).toHaveAttribute('marker-start', /url\(#.+\)/);
    await expect(line).toHaveAttribute('marker-end', /url\(#.+\)/);
  }
  await activate(box.locator('#line-box-close'), hasTouch);
  await expect(page.locator('path.selected-connector')).toHaveCount(0);
});

test('a detached basic node keeps its appearance and can be colored white', async ({ page, hasTouch }) => {
  await page.evaluate(() => window.app.theme.setTheme('light'));
  await activate(page.locator('#btn-fit-zoom'), hasTouch);
  const basic = page.locator('.mindmap-node:not(.root-node)').last();
  const identity = await basic.getAttribute('data-node-id');
  const node = page.locator(`.mindmap-node[data-node-id="${identity}"]`);
  const before = await node.evaluate(el => {
    const { backgroundColor, color } = getComputedStyle(el);
    return { backgroundColor, color };
  });
  // Lines are drawn from the lowest node up, so the first one leads to the last child.
  await activateLine(page, page.locator('path.connector-path').first(), hasTouch);
  await activate(page.locator('#btn-delete-line'), hasTouch);
  await expect(node).toHaveClass(/\broot-node\b/);
  await expect(node).toHaveCSS('background-color', before.backgroundColor);
  await expect(node).toHaveCSS('background-image', 'none');
  await expect(node).toHaveCSS('color', before.color);

  await page.evaluate(id => {
    const app = window.app;
    app.theme.setTheme('dark');
    app.mindmap.selectNode(id);
    app.showPropertiesPanel();
  }, identity);
  const white = page.locator('#color-picker [data-color="#FFFFFF"]');
  await activate(white, hasTouch);
  await expect(white).toHaveAttribute('aria-pressed', 'true');
  await expect(node).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(node.locator('.node-text')).toHaveCSS('color', 'rgb(32, 40, 56)');
  await activate(page.locator('#btn-close-props'), hasTouch);
  await activate(page.locator('#btn-save-map'), hasTouch);
  await page.reload();
  await expect(node).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});

test('line contact dots stay centered on the ends of their lines for every node border', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.app?.renderer?.connectorElements.size);
  const [colored, plain] = await page.evaluate(() => {
    const { mindmap } = window.app;
    const [a, b] = mindmap.root.children;
    mindmap.updateNode(a.id, { color: '#ef4444' });
    mindmap.addChild(b.id, 'Child');
    window.app.renderMap();
    return [a.id, b.id];
  });
  const offsets = () => page.evaluate(() => {
    const { connectorElements, svg } = window.app.renderer;
    const matrix = svg.getScreenCTM();
    return [...connectorElements].filter(([key]) => /-(start|end)$/.test(key)).map(([key, dot]) => {
      const path = connectorElements.get(key.replace(/-(start|end)$/, ''));
      const end = path.getPointAtLength(key.endsWith('-start') ? 0 : path.getTotalLength()).matrixTransform(matrix);
      const box = dot.getBoundingClientRect();
      return Math.hypot(box.x + box.width / 2 - end.x, box.y + box.height / 2 - end.y) / matrix.a;
    });
  });
  // Rendering waits for the next frame, so wait for the new node styles.
  await expect.poll(() => page.evaluate(ids => ids.map(id =>
    parseFloat(getComputedStyle(window.app.renderer.nodeElements.get(id)).borderLeftWidth) > 0), [colored, plain]))
    .toEqual([false, true]);
  await expect.poll(async () => (await offsets()).length).toBe(8);
  await expect.poll(async () => Math.max(...await offsets())).toBeLessThan(0.1);
});

test('the list of hidden nodes follows their order on the map', async ({ page, hasTouch }) => {
  test.skip(hasTouch, 'Dragging a node with the mouse is a desktop gesture.');
  const [parent, big, moved, last] = await page.evaluate(() => {
    const { mindmap } = window.app;
    const [parent] = mindmap.root.children;
    const lines = Array.from({ length: 12 }, (_, i) => `<div>Big ${i}</div>`).join('');
    const ids = [lines, 'Moved', 'Last'].map(text => mindmap.addChild(parent.id, text).id);
    window.app.renderMap();
    return [parent.id, ...ids];
  });
  const node = id => page.locator(`.mindmap-node[data-node-id="${id}"]`);
  const listed = () => node(parent).locator('.hidden-node-list button')
    .evaluateAll(buttons => buttons.map(button => button.dataset.hiddenNodeId));
  const setHidden = async ids => {
    await page.evaluate(ids => ids.forEach(id => window.app.mindmap.toggleNodeVisibility(id)), ids);
  };
  await expect(node(last)).toBeVisible();

  await setHidden([big, moved, last]);
  await expect.poll(listed).toEqual([big, moved, last]);
  await setHidden([big, moved, last]);
  await expect(node(moved)).toBeVisible();
  await page.evaluate(id => {
    const { canvas, lastLayoutData } = window.app;
    const { x, y } = lastLayoutData.find(item => item.id === id);
    canvas.centerOnPoint(x, y, false);
  }, big);

  // Drag the small node above the big one.
  const from = await node(moved).boundingBox();
  const above = await node(big).boundingBox();
  await page.mouse.move(from.x + 20, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y, { steps: 4 });
  await page.mouse.move(above.x + 60, above.y - 60, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await node(moved).boundingBox()).y).toBeLessThan(above.y - 40);

  // The order does not depend on which node is hidden first, and survives a reload.
  await setHidden([last, big, moved]);
  await expect.poll(listed).toEqual([moved, big, last]);
  await page.locator('#btn-save-map').click();
  await page.reload();
  await expect.poll(listed).toEqual([moved, big, last]);
  await node(parent).locator('.hidden-node-control summary').click();
  await expect(node(parent).locator('.hidden-node-list button').first()).toHaveText('Moved');
});

test('the list of hidden nodes shows how many children each one has', async ({ page, hasTouch }) => {
  const [parent, full, long, empty] = await page.evaluate(() => {
    const { mindmap } = window.app;
    const [parent] = mindmap.root.children;
    const ids = ['Full', 'A very long title that does not fit on one line of the list', 'Empty']
      .map(text => mindmap.addChild(parent.id, text).id);
    // Twelve direct children; a grandchild and a hidden child do not change what is counted.
    const children = Array.from({ length: 12 }, (_, i) => mindmap.addChild(ids[0], `Child ${i}`));
    mindmap.addChild(children[0].id, 'Grandchild');
    mindmap.toggleNodeVisibility(children[1].id);
    mindmap.addChild(ids[1], 'Only child');
    ids.forEach(id => mindmap.toggleNodeVisibility(id));
    return [parent.id, ...ids];
  });
  const control = page.locator(`.mindmap-node[data-node-id="${parent}"] > .hidden-node-control`);
  const row = id => control.locator(`button[data-hidden-node-id="${id}"]`);
  await page.evaluate(id => {
    const { canvas, lastLayoutData } = window.app;
    const { x, y } = lastLayoutData.find(item => item.id === id);
    canvas.centerOnPoint(x + 100, y + 100, false);
  }, parent);
  await activate(control.locator('summary'), hasTouch);

  await expect(row(full).locator('.hidden-node-count')).toHaveText('12');
  await expect(row(long).locator('.hidden-node-count')).toHaveText('1');
  await expect(row(empty).locator('.hidden-node-count')).toHaveCount(0);
  await expect(row(empty)).toHaveText('Empty');

  // The number sits at the right end of its row and a long title does not push it out.
  const gaps = await Promise.all([full, long].map(id => row(id).evaluate(button => {
    const box = button.getBoundingClientRect();
    const count = button.querySelector('.hidden-node-count').getBoundingClientRect();
    const name = button.querySelector('.hidden-node-name').getBoundingClientRect();
    return { right: (box.right - count.right) / box.width, clear: count.left - name.right };
  })));
  for (const gap of gaps) {
    expect(gap.right).toBeGreaterThan(0);
    expect(gap.right).toBeLessThan(0.08);
    expect(gap.clear).toBeGreaterThan(0);
  }

  // It follows changes, and pressing it opens the node like the rest of the row.
  await page.evaluate(id => window.app.mindmap.addChild(id, 'First'), empty);
  await expect(row(empty).locator('.hidden-node-count')).toHaveText('1');
  await activate(row(full).locator('.hidden-node-count'), hasTouch);
  await expect(page.locator(`.mindmap-node[data-node-id="${full}"]`)).toBeVisible();
  await expect(row(full)).toHaveCount(0);
});

test('branch copy, Markdown, Find and arrow keys follow the height of nodes on the map', async ({ page }) => {
  const [parent, first, second, third] = await page.evaluate(async () => {
    const { mindmap } = window.app;
    const parent = mindmap.root.children[0];
    const [first, second, third] = ['first item', 'second item', 'third item'].map(text => mindmap.addChild(parent.id, text));
    mindmap.addChild(third.id, 'item below third');
    return [parent, first, second, third].map(node => node.id);
  });
  const placed = () => page.evaluate(ids => window.app.lastLayoutData.filter(item => ids.includes(item.id))
    .sort((a, b) => a.y - b.y).map(item => item.id), [first, second, third]);
  await expect.poll(placed).toEqual([first, second, third]);

  // Move the last created node to the top.
  await page.evaluate(([parent, first, third]) => {
    const { mindmap, lastLayoutData } = window.app;
    const at = id => lastLayoutData.find(item => item.id === id);
    mindmap.setNodePosition(third, at(first).x, at(first).y - 150, at(parent).x, at(parent).y);
  }, [parent, first, third]);
  await expect.poll(placed).toEqual([third, first, second]);

  const texts = () => page.evaluate(parent => {
    const { app } = window;
    app.mindmap.selectNode(parent);
    getSelection().removeAllRanges();
    const data = new DataTransfer();
    document.body.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }));
    const html = new DOMParser().parseFromString(data.getData('text/html'), 'text/html');
    const markdown = app.exporter._treeToMarkdown(app.mindmap.root, node => app.childrenByHeight(node));
    const items = text => text.match(/(?:first|second|third) item|item below third/g);
    return [data.getData('text/plain'), html.body.textContent, markdown].map(items);
  }, parent);
  const expected = ['third item', 'item below third', 'first item', 'second item'];
  expect(await texts()).toEqual([expected, expected, expected]);

  const selected = () => page.evaluate(() => window.app.mindmap.selectedNodeId);
  await page.evaluate(id => { document.activeElement?.blur(); window.app.mindmap.selectNode(id); }, parent);
  for (const [key, id] of [['ArrowRight', third], ['ArrowDown', first], ['ArrowDown', second], ['ArrowUp', first]]) {
    await page.keyboard.press(key);
    expect(await selected()).toBe(id);
  }

  // Nodes out of sight keep their place.
  await page.evaluate(ids => {
    ids.forEach(id => window.app.mindmap.toggleNodeVisibility(id));
  }, [second, first]);
  expect(await texts()).toEqual([expected, expected, expected]);
  await page.evaluate(id => window.app.mindmap.toggleCollapse(id), parent);
  expect(await texts()).toEqual([expected, expected, expected]);

  await page.keyboard.press('Control+f');
  await page.locator('#find-query').fill('item');
  await expect(page.locator('#find-count')).toHaveText('1 / 4');
  await expect(page.locator('.find-current')).toContainText('third item');
});

test('auto-layout keeps the order of nodes by height instead of by creation', async ({ page }) => {
  const ids = await page.evaluate(() => {
    const { mindmap } = window.app;
    const parent = mindmap.root.children[0];
    const made = ['a', 'b', 'c', 'd'].map(text => mindmap.addChild(parent.id, text));
    const inner = ['x', 'y'].map(text => mindmap.addChild(made[3].id, text));
    return Object.fromEntries([['parent', parent], ...[...made, ...inner].map(node => [node.text, node])]
      .map(([name, node]) => [name, node.id]));
  });
  const order = names => page.evaluate(([ids, names]) => {
    const { app } = window;
    const shown = app.lastLayoutData.filter(item => names.some(name => ids[name] === item.id));
    return app.renderPending ? '' : shown.sort((a, b) => a.y + a.height / 2 - b.y - b.height / 2).map(item => item.node.text).join('');
  }, [ids, names]);
  const place = (name, parent, other, dy) => page.evaluate(([node, parent, other, dy]) => {
    const { mindmap, lastLayoutData } = window.app;
    const at = id => lastLayoutData.find(item => item.id === id);
    mindmap.setNodePosition(node, at(other).x + 40, at(other).y + dy, at(parent).x, at(parent).y);
  }, [ids[name], ids[parent], ids[other], dy]);
  const all = ['a', 'b', 'c', 'd'];
  await expect.poll(() => order(all)).toBe('abcd');

  // The last created nodes go to the top, one of them inside a collapsed branch.
  await place('d', 'parent', 'a', -200);
  await expect.poll(() => order(all)).toBe('dabc');
  await place('y', 'd', 'x', -120);
  await expect.poll(() => order(['x', 'y'])).toBe('yx');
  await page.evaluate(id => window.app.mindmap.toggleCollapse(id), ids.d);

  const reset = () => page.evaluate(id => {
    window.app.mindmap.selectNode(id, true);
    document.querySelector('#btn-auto-layout').click();
  }, ids.parent);
  const moved = () => page.evaluate(() => window.app.mindmap.getAllNodes().filter(node => node.relativeY !== undefined).length);
  await reset();
  expect(await moved()).toBe(0);
  await expect.poll(() => order(all)).toBe('dabc');
  await reset();
  await expect.poll(() => order(all)).toBe('dabc');
  await page.evaluate(id => window.app.mindmap.toggleCollapse(id), ids.d);
  await expect.poll(() => order(['x', 'y'])).toBe('yx');

  // A node dragged after the last layout takes the place at its height too.
  await place('b', 'parent', 'd', -200);
  await expect.poll(() => order(all)).toBe('bdac');
  await reset();
  expect(await moved()).toBe(0);
  await expect.poll(() => order(all)).toBe('bdac');

  // Hidden siblings take no room, so they do not change the order of the visible ones.
  await page.evaluate(ids => [ids.a, ids.d, ids.c].forEach(id => window.app.mindmap.toggleNodeVisibility(id)), ids);
  ids.e = await page.evaluate(parent => {
    const { mindmap } = window.app;
    const added = Array.from({ length: 8 }, () => mindmap.addChild(parent, 'h'));
    mindmap.batch(() => added.forEach(node => mindmap.toggleNodeVisibility(node.id)));
    return mindmap.addChild(parent, 'e').id;
  }, ids.parent);
  await expect.poll(() => order(['b', 'e'])).toBe('be');
  await place('e', 'parent', 'b', -70);
  await expect.poll(() => order(['b', 'e'])).toBe('eb');
  await reset();
  expect(await moved()).toBe(0);
  await expect.poll(() => order(['b', 'e'])).toBe('eb');
});

test('several central topics are listed by height', async ({ page }) => {
  await page.evaluate(() => {
    const { mindmap } = window.app;
    mindmap.addCentralTopic('topic low', 0, 900);
    mindmap.addCentralTopic('topic high', 0, -900);
  });
  await expect.poll(() => page.evaluate(() => window.app.lastLayoutData.filter(item => item.depth === 0).length)).toBe(3);
  await expect.poll(() => page.evaluate(() => window.app.renderPending)).toBe(false);
  const names = () => page.evaluate(() => window.app.rootsByHeight().map(node => node.text).filter(text => text.startsWith('topic')));
  expect(await names()).toEqual(['topic high', 'topic low']);
  await page.keyboard.press('Control+f');
  await page.locator('#find-query').fill('topic ');
  await expect(page.locator('.find-current')).toContainText('topic high');
});

test('auto-layout only arranges the nodes after the selected one', async ({ page, hasTouch }) => {
  const ids = await page.evaluate(() => {
    const { mindmap } = window.app;
    const [branch, other] = mindmap.root.children;
    const add = (parent, text) => mindmap.addChild(parent.id, text);
    const [a, b] = [add(branch, 'a'), add(branch, 'b')];
    const [a1, a2] = [add(a, 'a1'), add(a, 'a2')];
    const o = add(other, 'o');
    const topic = mindmap.addCentralTopic('topic', 0, 900);
    // Everything is dragged somewhere else, the selected branch included.
    [[branch, 500, -300], [a, 700, 90], [b, 400, -260], [a1, 30, 200], [a2, 350, -90], [other, 420, 300], [o, 90, 170]]
      .forEach(([node, x, y]) => mindmap.setNodePosition(node.id, x, y, 0, 0));
    mindmap.selectNode(null);
    return { branch: branch.id, a: a.id, b: b.id, a1: a1.id, a2: a2.id, other: other.id, o: o.id, root: mindmap.root.id, topic: topic.id ?? topic };
  });
  const places = async () => {
    await page.waitForFunction(() => !window.app.renderPending);
    return page.evaluate(ids => Object.fromEntries(Object.entries(ids).map(([name, id]) => {
      const { x, y, width, height } = window.app.lastLayoutData.find(item => item.id === id);
      return [name, { x, y, width, height }];
    })), ids);
  };
  const button = page.locator('#btn-auto-layout');
  const press = async id => {
    await page.evaluate(id => window.app.mindmap.selectNode(id, true), id);
    await activate(button, hasTouch);
  };
  const before = await places();

  // Nothing selected, or nothing after the selected node: the map stays as it is.
  await activate(button, hasTouch);
  expect(await places()).toEqual(before);
  await press(ids.o);
  expect(await places()).toEqual(before);

  await press(ids.branch);
  const after = await places();
  for (const name of ['root', 'branch', 'other', 'o', 'topic']) expect(after[name], name).toEqual(before[name]);
  const right = item => item.x + item.width;
  for (const name of ['a', 'b']) expect(after[name].x).toBe(right(after.branch) + 80);
  for (const name of ['a1', 'a2']) expect(after[name].x).toBe(right(after.a) + 80);
  // From top to bottom as they stood before, without overlaps.
  expect(after.b.y + after.b.height).toBeLessThan(after.a.y);
  expect(after.a2.y + after.a2.height).toBeLessThan(after.a1.y);

  await page.evaluate(() => window.app.undo());
  expect(await places()).toEqual(before);

  // The command in the node menu does the same. It stands right under the formula choice.
  const command = page.locator('#context-menu [data-action="copyFormulas"] + [data-action="layoutBranch"]');
  await page.evaluate(id => window.app.handleContextMenu(id, { clientX: 40, clientY: 120 }), ids.branch);
  await activate(command, hasTouch);
  await expect(page.locator('#context-menu')).toBeHidden();
  expect(await places()).toEqual(after);
  await page.evaluate(() => window.app.undo());
  expect(await places()).toEqual(before);

  // One level: the direct children go to their places and take the nodes after them along.
  const level = page.locator('#btn-auto-layout + #btn-auto-layout-level');
  await page.evaluate(id => window.app.mindmap.selectNode(id, true), ids.branch);
  await activate(level, hasTouch);
  const one = await places();
  for (const name of ['root', 'branch', 'other', 'o', 'topic']) expect(one[name], name).toEqual(before[name]);
  for (const name of ['a', 'b']) expect(one[name]).toEqual(after[name]);
  for (const name of ['a1', 'a2']) {
    expect([one[name].x - one.a.x, one[name].y - one.a.y]).toEqual([before[name].x - before.a.x, before[name].y - before.a.y]);
  }
  await page.evaluate(() => window.app.undo());
  expect(await places()).toEqual(before);
  await page.evaluate(id => window.app.handleContextMenu(id, { clientX: 40, clientY: 120 }), ids.branch);
  await activate(page.locator('#context-menu [data-action="layoutBranch"] + [data-action="layoutLevel"]'), hasTouch);
  expect(await places()).toEqual(one);
  await page.evaluate(() => window.app.undo());
  expect(await places()).toEqual(before);

  // A group is laid out as one step.
  await page.evaluate(ids => window.app.mindmap.setSelection([ids.a, ids.other], true), ids);
  await activate(button, hasTouch);
  const group = await places();
  for (const name of ['root', 'branch', 'a', 'b', 'other', 'topic']) expect(group[name], name).toEqual(before[name]);
  expect(group.a1.x).toBe(right(group.a) + 80);
  expect(group.o.x).toBe(right(group.other) + 80);
  await page.evaluate(() => window.app.undo());
  expect(await places()).toEqual(before);
});

test('connector labels are centered and arrow dimensions can be applied across the map', async ({ page, hasTouch }) => {
  await page.evaluate(() => {
    const { mindmap } = window.app;
    const [a, b, c] = mindmap.root.children;
    mindmap.updateNode(c.id, { lineText: 'Nhãn Đường Nối', lineArrow: 'both', lineColor: '#F59E0B' });
    mindmap.addConnection(a.id, b.id, { lineArrow: 'both', lineWidth: 8 });
  });
  await activate(page.locator('#btn-fit-zoom'), hasTouch);
  const branch = page.locator('path.connector-path').first();
  const free = page.locator('path.free-connector-path');
  const label = page.locator('.connector-label-group');
  await expect(label.locator('text')).toHaveText('Nhãn Đường Nối');
  await expect(label.locator('rect')).toHaveCSS('stroke', 'rgb(245, 158, 11)');
  const bounds = await label.evaluate(group => {
    const [badge, caption] = [...group.children].map(el => el.getBBox());
    return { centerDifference: Math.abs(badge.y + badge.height / 2 - (caption.y + caption.height / 2)),
      padding: badge.width - caption.width };
  });
  expect(bounds.centerDifference).toBeLessThan(2);
  expect(bounds.padding).toBeGreaterThan(12);

  const expectArrowSize = async (line, length, width) => {
    await expect.poll(() => line.evaluate(path => ['marker-start', 'marker-end'].map(attr => {
      const id = path.getAttribute(attr)?.slice(5, -1);
      const marker = path.ownerDocument.getElementById(id);
      return marker && [Number(marker.getAttribute('markerWidth')), Number(marker.getAttribute('markerHeight'))];
    }))).toEqual([[length, width], [length, width]]);
  };
  await expectArrowSize(branch, 14, 10);
  await expectArrowSize(free, 14, 10);
  await activateLine(page, branch, hasTouch);
  const length = page.locator('#line-arrow-length');
  const width = page.locator('#line-arrow-width');
  await length.fill('24');
  await width.fill('16');
  await width.press('Tab');
  await expectArrowSize(branch, 24, 16);
  await expectArrowSize(free, 14, 10);
  await activate(page.locator('#btn-apply-arrow-size-all'), hasTouch);
  await expectArrowSize(free, 24, 16);
  await activate(page.locator('#line-box-close'), hasTouch);
  await activate(page.locator('#btn-save-map'), hasTouch);
  await page.reload();
  await expectArrowSize(branch, 24, 16);
  await expectArrowSize(free, 24, 16);
});

test('a new map is named ____untitled in both languages', async ({ page }) => {
  const name = page.locator('#map-name');
  await expect(name).toHaveValue('____untitled');
  for (const language of ['vi', 'en']) {
    await name.fill('Tên khác');
    await page.evaluate(code => { app.i18n.setLang(code); app.createNewMap(); }, language);
    await expect(name).toHaveValue('____untitled');
  }
});

test('long text wraps at 360 px, while pictures, tables and hand-set widths keep their size', async ({ page }) => {
  const widths = await page.evaluate(async () => {
    const node = app.mindmap.root.children[0];
    const text = 'Nội dung dài để node phải xuống dòng. '.repeat(20);
    const table = '<table class="mf-table" style="width:600px"><tbody><tr><td>1</td></tr></tbody></table>';
    const picture = document.createElement('canvas');
    picture.width = 500;
    picture.height = 20;
    const image = '<img src="' + picture.toDataURL() + '" style="width:500px">';
    const result = {};
    for (const [name, update] of Object.entries({
      text: { text }, picture: { text: text + image }, table: { text: text + table }, custom: { text, customWidth: 600 }
    })) {
      app.mindmap.updateNode(node.id, update);
      app._doRenderMap();
      await Promise.all([...document.querySelectorAll('.node-text img')].map(item => item.decode()));
      app._doRenderMap();
      result[name] = node.measuredWidth;
      const shown = app.renderer.nodeElements.get(node.id).querySelector('.node-text :is(img, table)');
      if (shown) result[name + 'Shown'] = shown.offsetWidth;
    }
    return result;
  });
  expect(widths).toMatchObject({ text: 360, pictureShown: 500, tableShown: 600, custom: 600 });
  expect(widths.picture).toBeLessThan(560);
});

test('a new node is ready to type in at once, and keeps text typed in the node open before', async ({ page }) => {
  const field = page.locator('#right-editor-content');
  const root = page.locator('.root-node .node-text').first();
  const ways = [
    () => page.evaluate(() => document.querySelector('#btn-add-child').click()),
    () => page.evaluate(() => document.querySelector('#btn-add-central-topic').click()),
    () => page.keyboard.press('Tab'),
  ];
  for (const [i, add] of ways.entries()) {
    await page.evaluate(() => { app.centerView(); app.mindmap.selectNode(app.mindmap.root.id); });
    await add();
    await page.keyboard.type('Chữ ' + i);
    await expect(field).toHaveText('Chữ ' + i);
    await page.keyboard.press('Control+Enter');
    await expect(page.locator('#right-editor-panel')).not.toHaveClass(/\bopen\b/);
  }
  await page.evaluate(() => { app.createNewMap(); app.startEditing(app.mindmap.root.id); });
  await field.fill('Đang gõ dở');
  await page.evaluate(() => document.querySelector('#btn-add-child').click());
  await expect(field).toHaveText('');
  await expect(root).toHaveText('Đang gõ dở');
});

test('Shift+Enter saves the text to the node like the button, also from a list or a table cell', async ({ page }) => {
  const field = page.locator('#right-editor-content');
  const panel = page.locator('#right-editor-panel');
  const text = page.locator('.root-node .node-text').first();
  const open = html => page.evaluate(value => {
    const { app } = window;
    app.mindmap.updateNode(app.mindmap.root.id, { text: value, customWidth: 300 });
    app.startEditing(app.mindmap.root.id);
  }, html);
  const typeAtEnd = async (selector, words) => {
    await field.evaluate((editor, target) => {
      editor.focus();
      getSelection().selectAllChildren(target ? editor.querySelector(target) : editor);
      getSelection().collapseToEnd();
    }, selector);
    await page.keyboard.type(words);
  };
  const root = () => page.evaluate(() => {
    const { root } = window.app.mindmap;
    return { text: root.text, width: root.customWidth, children: root.children.length };
  });

  await open('Đầu');
  const { children } = await root();
  await typeAtEnd(null, ' thêm');
  // A phone keyboard about to write a capital: Shift is reported, no Shift key was pressed.
  await field.evaluate(editor => editor.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })));
  await expect(panel).toHaveClass(/\bopen\b/);
  // Enter alone still starts a new line.
  await page.keyboard.press('Enter');
  await page.keyboard.type('dòng hai');
  await expect(panel).toHaveClass(/\bopen\b/);
  await page.keyboard.press('Shift+Enter');
  await expect(panel).not.toHaveClass(/\bopen\b/);
  await expect.poll(() => text.innerText()).toMatch(/^Đầu thêm\n+dòng hai$/);
  expect(await root()).toMatchObject({ width: 300, children });

  // A list line does not get a new marker.
  await open('• một');
  await typeAtEnd(null, ' hai');
  await page.keyboard.press('Shift+Enter');
  await expect(panel).not.toHaveClass(/\bopen\b/);
  await expect(text).toHaveText('• một hai');

  await open('<table class="mf-table" style="width: 200px;"><tbody><tr><td>a</td><td>b</td></tr></tbody></table>');
  await typeAtEnd('td', '1');
  await page.keyboard.press('Alt+Enter');
  await page.keyboard.type('2');
  await page.keyboard.press('Shift+Enter');
  await expect(panel).not.toHaveClass(/\bopen\b/);
  await expect(text.locator('td')).toHaveCount(2);
  await expect.poll(() => text.locator('td').first().innerText()).toBe('a1\n2');
});

test('double-clicking a node shows the caret at the end of its text', async ({ page, hasTouch }) => {
  test.skip(hasTouch, 'A touchscreen alone opens the note without its keyboard.');
  const field = page.locator('#right-editor-content');
  const nodes = page.locator('.mindmap-node:not(.root-node) .node-text');
  // Also while another node is open, when the click on the map clears the selection.
  for (const [i, text] of ['Topic 1', 'Topic 2'].entries()) {
    await nodes.nth(i).dblclick();
    await expect(field).toHaveText(text);
    await page.keyboard.type('A');
    await expect(field).toHaveText(text + 'A');
  }
  // Going to another node saved what was typed in the one before.
  await expect(nodes.nth(0)).toHaveText('Topic 1A');
  // The same node keeps what is being typed.
  await nodes.nth(1).dblclick();
  await page.keyboard.type('B');
  await expect(field).toHaveText('Topic 2AB');

});

test('a mouse shows the caret and the formatting tools on a laptop that reports only its touchscreen', async ({ page, hasTouch }) => {
  test.skip(hasTouch, 'Needs the size of a laptop.');
  await page.addInitScript(() => {
    const matchMedia = window.matchMedia.bind(window);
    const reported = { '(pointer: coarse)': true, '(any-pointer: fine)': false };
    window.matchMedia = query => query in reported ? { matches: reported[query] } : matchMedia(query);
  });
  await page.reload();
  await page.locator('.mindmap-node:not(.root-node) .node-text').first().dblclick();
  await page.keyboard.type('C');
  await expect(page.locator('#right-editor-content')).toHaveText('Topic 1C');
  await expect(page.locator('#right-fmt-expand')).toBeVisible();
});

test('Escape saves the open node and closes the editor', async ({ page }) => {
  const panel = page.locator('#right-editor-panel');
  const field = page.locator('#right-editor-content');
  const state = () => page.evaluate(() => {
    const { app } = window;
    return { text: app.mindmap.root.children[0].text, saves: window.saves };
  });
  await page.evaluate(() => {
    const { mindmap } = window.app;
    const { updateNode } = mindmap;
    window.saves = 0;
    mindmap.updateNode = function (...args) { window.saves++; return updateNode.apply(this, args); };
  });
  const open = () => page.evaluate(() => window.app.startEditing(window.app.mindmap.root.children[0].id));
  const type = async text => {
    await open();
    await field.focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(text);
  };

  await type('A');
  await page.keyboard.press('Escape');
  await expect(panel).not.toHaveClass(/open/);
  expect((await state()).text).toContain('Topic 1A');

  // Nothing typed: closing does not touch the node.
  const before = await state();
  await open();
  await field.focus();
  await page.keyboard.press('Escape');
  await expect(panel).not.toHaveClass(/open/);
  expect(await state()).toEqual(before);

  // The focus is on the page, not in the text.
  await type('B');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Escape');
  await expect(panel).not.toHaveClass(/open/);
  expect((await state()).text).toContain('Topic 1AB');

  // A menu or an open palette closes first.
  await type('C');
  await page.evaluate(() => { document.activeElement.blur(); document.getElementById('context-menu').classList.add('open'); });
  await page.keyboard.press('Escape');
  await expect(page.locator('#context-menu')).not.toHaveClass(/open/);
  await expect(panel).toHaveClass(/open/);
  await field.focus();
  await page.evaluate(() => document.getElementById('right-color-palette').classList.remove('hidden'));
  await page.keyboard.press('Escape');
  await expect(page.locator('#right-color-palette')).toBeHidden();
  await expect(panel).toHaveClass(/open/);
  await page.keyboard.press('Escape');
  await expect(panel).not.toHaveClass(/open/);
  expect((await state()).text).toContain('Topic 1ABC');

  // From a table cell.
  await page.evaluate(() => {
    const { mindmap } = window.app;
    mindmap.updateNode(mindmap.root.children[0].id, { text: '<table class="mf-table"><tbody><tr><td>ô</td></tr></tbody></table>' });
  });
  await open();
  await field.locator('td').click();
  await page.keyboard.type('D');
  await page.keyboard.press('Escape');
  await expect(panel).not.toHaveClass(/open/);
  expect((await state()).text).toContain('D');
});

test('the X of the editor saves the node, Cancel drops the edits', async ({ page, hasTouch }) => {
  const panel = page.locator('#right-editor-panel');
  const field = page.locator('#right-editor-content');
  const close = page.locator('#btn-close-right-editor');
  const state = () => page.evaluate(() => {
    const { app } = window;
    return { text: app.mindmap.root.children[0].text, steps: app.history.undoStack.length };
  });
  const open = () => page.evaluate(() => window.app.startEditing(window.app.mindmap.root.children[0].id));
  const type = async text => {
    await open();
    await field.focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(text);
  };

  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await type('A');
  await activate(close, hasTouch);
  await expect(panel).not.toHaveClass(/open/);
  const saved = await state();
  expect(saved.text).toContain('Topic 1A');
  await expect(page.locator('.mindmap-node .node-text', { hasText: 'Topic 1A' })).toBeVisible();

  // Nothing typed: closing does not touch the node.
  await open();
  await activate(close, hasTouch);
  await expect(panel).not.toHaveClass(/open/);
  expect(await state()).toEqual(saved);

  expect(errors).toEqual([]);

  await type('B');
  await activate(page.locator('#btn-cancel-right-editor'), hasTouch);
  await expect(panel).not.toHaveClass(/open/);
  expect(await state()).toEqual(saved);
});

test('Shift+Enter on a selected node adds a child node, and saves it when typed', async ({ page }) => {
  const panel = page.locator('#right-editor-panel');
  const field = page.locator('#right-editor-content');
  const topic = () => page.evaluate(() => {
    const [first] = window.app.mindmap.root.children;
    return { nodes: document.querySelectorAll('.mindmap-node').length, children: first.children.map(child => child.text) };
  });
  const select = id => page.evaluate(first => {
    const { mindmap } = window.app;
    mindmap.selectNode(first ? mindmap.root.children[0].id : null);
  }, id);
  const { nodes } = await topic();

  await select(false);
  await page.keyboard.press('Shift+Enter');
  await expect(panel).not.toHaveClass(/open/);
  expect(await topic()).toEqual({ nodes, children: [] });

  // Holding the keys down adds one node and leaves it open.
  await select(true);
  await page.keyboard.down('Shift');
  await page.keyboard.down('Enter');
  await expect(field).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.keyboard.up('Shift');
  await expect(panel).toHaveClass(/open/);
  await page.keyboard.type('con');
  await page.keyboard.press('Shift+Enter');
  await expect(panel).not.toHaveClass(/open/);
  await expect.poll(topic).toEqual({ nodes: nodes + 1, children: ['con'] });

  // The saved node stays selected, so the next one goes under it.
  await page.keyboard.press('Shift+Enter');
  await expect(field).toBeFocused();
  await page.keyboard.type('cháu');
  await page.keyboard.press('Shift+Enter');
  await expect.poll(() => page.evaluate(() => window.app.mindmap.root.children[0].children[0].children.map(child => child.text)))
    .toEqual(['cháu']);
});

test('switching nodes saves edits in the node that was open, and leaves an unedited one alone', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const [first, second] = app.mindmap.root.children;
    const field = document.querySelector('#right-editor-content');
    const picture = document.createElement('canvas').toDataURL();
    const undoSteps = () => app.history.undoStack.length;
    const result = { changed: [] };
    const contents = {
      plain: 'chữ', html: '<div>a <b>b</b></div>', math: 'cho $x^2$', table: '<table class="mf-table"><tbody><tr><td>1</td></tr></tbody></table>',
      picture: `<div>x</div><img src="${picture}" style="width:50px">`, cite: `<div>xem <span data-cite="${second.id}"></span></div>`
    };
    for (const [name, text] of Object.entries(contents)) {
      app.mindmap.updateNode(first.id, { text, images: name === 'plain' ? [{ src: picture, width: 160 }] : [] });
      const steps = undoSteps();
      app.startEditing(first.id);
      await new Promise(resolve => setTimeout(resolve, 100));
      app.startEditing(second.id);
      if (first.text !== text || undoSteps() !== steps) result.changed.push(name);
      app.closeRightEditorPanel();
    }
    app.mindmap.updateNode(first.id, { text: 'cũ', images: [] });
    // A picture that is still loading is waited for.
    app.startEditing(first.id);
    field.append(' mới');
    let arrive;
    const loading = new Promise(resolve => { arrive = resolve; }).then(() => { field.append(' ảnh'); app.imageSession.pending.delete(loading); });
    app.imageSession.pending.add(loading);
    const steps = undoSteps();
    const switched = app.startEditing(second.id);
    arrive();
    await switched;
    Object.assign(result, { saved: first.text, steps: undoSteps() - steps, open: field.textContent });
    app.closeRightEditorPanel();
    app.undo();
    result.undone = app.mindmap.findNode(first.id).text;
    // Closing without saving still drops the edits.
    app.startEditing(second.id);
    field.append(' bỏ');
    app.closeRightEditorPanel();
    result.closed = app.mindmap.findNode(second.id).text;
    return result;
  });
  expect(result).toEqual({ changed: [], saved: 'cũ mới ảnh', steps: 1, open: 'Topic 2', undone: 'cũ', closed: 'Topic 2' });
});

test('undo and redo put the caret back at the edit', async ({ page, hasTouch }) => {
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  const caret = () => field.evaluate(element => {
    const range = getSelection().getRangeAt(0);
    if (!element.contains(range.commonAncestorContainer)) return null;
    const before = document.createRange();
    before.selectNodeContents(element);
    before.setEnd(range.startContainer, range.startOffset);
    const { top, bottom } = element.getBoundingClientRect();
    const rect = range.getClientRects()[0];
    return { before: before.toString().slice(-9), selected: range.toString(), visible: rect.top >= top && rect.bottom <= bottom };
  });
  await field.evaluate(element => {
    element.innerHTML = Array.from({ length: 60 }, (_, i) => `<div>dòng ${i} <b>đậm</b> cuối</div>`).join('');
    app.saveRightEditorLocalState();
  });
  // Typed text, in the middle of a long note.
  await selectEditorText(field, 'dòng 40');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('XYZ');
  await page.keyboard.press('Control+z');
  await expect(field).not.toContainText('XYZ');
  expect(await caret()).toEqual({ before: 'ốidòng 40', selected: '', visible: true });
  await page.keyboard.press('Control+y');
  expect(await caret()).toMatchObject({ before: 'òng 40XYZ', selected: '' });
  // Typing goes on from there.
  await page.keyboard.type('!');
  await expect(field).toContainText('dòng 40XYZ!');
  // A pause ends the undo step. A deleted selection comes back selected.
  await expect.poll(() => page.evaluate(() => app.rightEditorHistory.pendingInput)).toBe(false);
  await selectEditorText(field, 'dòng 50');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+z');
  expect(await caret()).toMatchObject({ selected: 'dòng 50', visible: true });
});

test('auto-save every second waits for a slow upload and warns once about a failing one', async ({ page, hasTouch }) => {
  await activate(page.locator('#btn-gdrive'), hasTouch);
  const interval = page.locator('#gdrive-auto-save-interval');
  for (const [seconds, label] of [['1', '1 second'], ['5', '5 seconds']]) {
    await interval.selectOption({ label });
    await expect(interval).toHaveValue(seconds);
    expect(await page.evaluate(() => app.gdrive.autoSaveMinutes * 60)).toBe(Number(seconds));
  }
  await interval.selectOption('1');
  await page.reload();
  await page.clock.install();
  await page.evaluate(() => {
    const drive = app.gdrive;
    drive.token = 'test-drive-token';
    drive.setMapLink(app.currentMapId, { fileId: 'map' });
    window.saved = [];
    window.warnings = 0;
    window.uploading = 0;
    window.most = 0;
    drive.saveLinkedMap = (id, name, content) => {
      saved.push(JSON.parse(content).tree.roots[0].text);
      most = Math.max(most, ++uploading);
      return new Promise((resolve, reject) => { window.finish = ok => { uploading--; ok ? resolve({}) : reject(new Error('offline')); }; });
    };
    drive.onAutoSaveError = () => warnings++;
  });
  const edit = text => page.evaluate(value => app.mindmap.updateNode(app.mindmap.root.id, { text: value }), text);
  const saved = () => page.evaluate(() => window.saved);
  await edit('một');
  await page.clock.runFor(1000);
  expect(await saved()).toEqual(['một']);
  // Edits made during the upload wait, then go up together.
  await edit('hai');
  await page.clock.runFor(3000);
  await edit('ba');
  await page.clock.runFor(3000);
  expect(await saved()).toEqual(['một']);
  await page.evaluate(() => finish(true));
  await page.clock.runFor(10);
  expect(await saved()).toEqual(['một', 'ba']);
  await page.evaluate(() => finish(false));
  // After an error the next try waits 30 seconds.
  await edit('bốn');
  await page.clock.runFor(29_000);
  expect(await saved()).toHaveLength(2);
  await page.clock.runFor(1500);
  expect(await saved()).toEqual(['một', 'ba', 'bốn']);
  await page.evaluate(() => finish(true));
  expect(await page.evaluate(() => [most, warnings])).toEqual([1, 1]);
});

test('Drive refresh replaces the file list and remembers the auto-save interval', async ({ page, hasTouch }) => {
  await page.evaluate(() => {
    const drive = window.app.gdrive;
    let reads = 0;
    drive.token = 'test-drive-token';
    drive.listFiles = async () => [{ id: 'map', name: reads++ ? 'Tên mới.mindflow' : 'Tên cũ.mindflow' }];
  });

  await activate(page.locator('#btn-gdrive'), hasTouch);
  const files = page.locator('#gdrive-file-list .map-name');
  const interval = page.locator('#gdrive-auto-save-interval');
  await expect(interval).toHaveValue('5');
  await activate(page.locator('#btn-gdrive-open-file'), hasTouch);
  await expect(files).toHaveText('📄 Tên cũ.mindflow');
  await activate(page.locator('#btn-gdrive-reload-files'), hasTouch);
  await expect(files).toHaveText('📄 Tên mới.mindflow');
  await interval.selectOption('300');

  await page.clock.install();
  await page.evaluate(() => {
    const app = window.app;
    app.gdrive.setMapLink(app.currentMapId, { fileId: 'map' });
    app.gdrive.saveLinkedMap = async (id, name, content) => {
      window.savedDriveText = JSON.parse(content).tree.roots[0].text;
    };
    app.mindmap.updateNode(app.mindmap.root.id, { text: 'Đã sửa' });
  });
  await page.clock.fastForward(299_000);
  expect(await page.evaluate(() => window.savedDriveText)).toBeUndefined();
  await page.clock.fastForward(1_000);
  expect(await page.evaluate(() => window.savedDriveText)).toBe('Đã sửa');

  await page.reload();
  await activate(page.locator('#btn-gdrive'), hasTouch);
  await expect(interval).toHaveValue('300');
});

test('Client ID connects and saves searchable maps, including after token expiry', async ({ page, hasTouch }) => {
  await page.evaluate(() => {
    window.grants = 0;
    window.google = { accounts: { oauth2: { initTokenClient(config) {
      return { requestAccessToken() {
        config.callback({ access_token: 'mock-' + ++window.grants, scope: config.scope, expires_in: 3600 });
      } };
    } } } };
  });
  const uploads = [];
  await page.route('https://www.googleapis.com/**', async route => {
    const req = route.request();
    if (req.url().includes('/about?')) return route.fulfill({ json: { user: { displayName: 'Test Drive', emailAddress: 'qa@example.invalid' } } });
    if (req.url().includes('/generateIds?')) return route.fulfill({ json: { ids: ['test-file'] } });
    const meta = JSON.parse(req.postData().split('\r\n\r\n')[1].split('\r\n--')[0]);
    const tree = JSON.parse(req.postData().split('\r\n\r\n')[2].split('\r\n--')[0]).tree;
    uploads.push({ method: req.method(), id: meta.id || new URL(req.url()).pathname.split('/').pop(),
      title: tree.roots[0].text, text: meta.contentHints?.indexableText, token: req.headers().authorization });
    return route.fulfill({ json: { id: 'test-file' } });
  });
  await activate(page.locator('#btn-gdrive'), hasTouch);
  await page.locator('#gdrive-client-id').fill('123456-mock.apps.googleusercontent.com');
  await activate(page.locator('#btn-save-gdrive-client-id'), hasTouch);
  await activate(page.locator('#btn-gdrive-auth'), hasTouch);
  await expect(page.locator('#gdrive-user-name')).toContainText('Test Drive');
  await activate(page.locator('#btn-gdrive-save-current'), hasTouch);
  await expect.poll(() => uploads.length).toBe(1);
  // The upload is counted when it leaves. Let the app store the result before expiring the session.
  await expect.poll(() => page.evaluate(() => window.app.gdrive.getMapLink(window.app.currentMapId).fileId)).toBe('test-file');
  await page.evaluate(() => {
    const app = window.app;
    app.mindmap.updateNode(app.mindmap.root.id, { text: 'Central Topic updated' });
    app.gdrive.expiresAt = Date.now() - 1000;
  });
  await activate(page.locator('#btn-gdrive-save-current'), hasTouch);
  await expect.poll(() => uploads.length).toBe(2);
  expect(uploads.map(entry => entry.method)).toEqual(['POST', 'PATCH']);
  expect(uploads.map(entry => entry.id)).toEqual(['test-file', 'test-file']);
  expect(uploads.map(entry => entry.title)).toEqual(['Central Topic', 'Central Topic updated']);
  expect(uploads.map(entry => entry.token)).toEqual(['Bearer mock-1', 'Bearer mock-2']);
  expect(uploads.every(entry => typeof entry.text === 'string' && entry.text.includes('Central Topic'))).toBe(true);
});

// One Drive shared by every page that calls this, as if from several computers.
async function useDrive(page, files, { signIn = true } = {}) {
  await page.addInitScript(() => {
    localStorage.setItem('mindflow_gdrive_client_id', '123456-mock.apps.googleusercontent.com');
    window.google = { accounts: { oauth2: { initTokenClient: config => ({ requestAccessToken() {
      window.signIns = (window.signIns || 0) + 1;
      config.callback({ access_token: 'mock', scope: config.scope, expires_in: 3600 });
    } }) } } };
  });
  await page.route('https://accounts.google.com/**', route => route.fulfill({ body: '' }));
  await page.route('https://www.googleapis.com/**', async route => {
    const req = route.request(), url = new URL(req.url()), id = url.pathname.split('/').pop();
    if (id === 'about') return route.fulfill({ json: { user: { displayName: 'Test', emailAddress: 'qa@example.invalid' } } });
    if (id === 'generateIds') return route.fulfill({ json: { ids: ['file-' + (files.size + 1)] } });
    if (id === 'files' && req.method() === 'GET') {
      // As in Drive, only the top shared folder is marked, and its contents are found through their parent.
      const q = url.searchParams.get('q');
      const inside = [...q.matchAll(/'([\w-]+)' in parents/g)].map(match => match[1]);
      const match = file => inside.length ? inside.includes(file.parent)
        : q.startsWith('sharedWithMe') ? file.sharedWithMe : /mindflow/.test(file.name + file.mimeType) && file.parent !== 'top' && file.parent !== 'sub';
      return route.fulfill({ json: {
        files: [...files].filter(([, file]) => match(file)).map(([id, { body, parent, sharedWithMe, ...file }]) => ({ id, ...file, parents: parent && [parent] }))
      } });
    }
    if (req.method() === 'GET') {
      const file = id === 'root' ? { name: 'My Drive' } : files.get(id);
      if (!file) return route.fulfill({ status: 404, json: {} });
      return url.searchParams.get('alt') ? route.fulfill({ body: file.body })
        : route.fulfill({ json: {
          id: id === 'root' ? 'root-id' : id, name: file.name, md5Checksum: file.md5, capabilities: file.capabilities,
          parents: file.parent && [file.parent]
        } });
    }
    const parts = req.postData().split('\r\n\r\n').slice(1).map(part => part.split('\r\n--')[0]);
    const meta = JSON.parse(parts[0]);
    const file = { name: meta.name, body: parts[1], md5: 'v' + (files.writes = (files.writes || 0) + 1) };
    files.set(meta.id || id, { ...files.get(id), ...file });
    return route.fulfill({ json: { id: meta.id || id, name: file.name, md5Checksum: file.md5 } });
  });
  if (signIn) await page.goto('/');
}

const rootText = page => page.evaluate(() => window.app.mindmap.root?.text);
const setRoot = (page, text) => page.evaluate(value => window.app.mindmap.updateNode(window.app.mindmap.root.id, { text: value }), text);

test('a map from someone else cannot run code or take over the app', async ({ page, hasTouch }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const attacks = [
    '<img src="x" onerror="window.hacked=1">',
    '<span onmouseover="window.hacked=1" onclick="window.hacked=1" id="btn-gdrive" style="position:fixed;inset:0">phủ</span>',
    '<b><svg onload="window.hacked=1"></svg><iframe srcdoc="<script>parent.hacked=1</script>"></iframe></b>',
    '<img title="$x_1$ onerror=window.hacked=1 " src="x"> $\\href{javascript:window.hacked=1}{x}$',
    '<span class="katex-rendered"><img src="x" onerror="window.hacked=1"></span>'
  ];
  // First with the browser's own block lifted, so the app's cleaning is tested by itself.
  await page.route('**/', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '') });
  });
  for (const blocked of [false, true]) {
    if (blocked) await page.unroute('**/');
    await page.goto('/');
    await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(blocked ? 1 : 0);
    await page.evaluate(async attacks => {
      const app = window.app;
      const evil = attacks[0];
      const tree = { roots: [{ id: 'r', text: 'Gốc', icon: evil, notes: evil, children: [
        ...attacks.map((text, i) => ({ id: 'n' + i, text, notes: evil, children: [] })),
        { id: 'cite', text: '<span class="mf-cite" data-cite="n0" data-tint="none"></span> <b>trích</b>', children: [] }
      ] }] };
      const data = await app.parseDriveMap(JSON.stringify({ version: '1.0', name: evil, tree }));
      app.openMapData('from-a-stranger', evil, data.tree);
      app.saveCurrentMap(false);
      for (let i = 0; i < attacks.length; i++) app.openRightEditorPanel('n' + i);
      await app.showOpenMapModal();
    }, attacks);
    await expect(page.locator('#map-list .map-name').filter({ hasText: 'onerror' })).toHaveCount(1);
    await expect(page.locator('.mindmap-node[data-node-id="cite"] b')).toHaveText('trích');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.hacked)).toBeUndefined();
    expect(await page.locator('.mindmap-node [onerror], .mindmap-node [onclick], .mindmap-node [id="btn-gdrive"], .mindmap-node iframe, #right-editor-content [onerror]').count()).toBe(0);
    expect(await page.locator('.node-text span', { hasText: 'phủ' }).evaluate(el => getComputedStyle(el).position)).not.toBe('fixed');
  }
  expect(errors).toEqual([]);
});

test('the built-in Client ID signs in without any setup and keeps the error list', async ({ page, hasTouch }) => {
  await page.unroute('**/js/drive_config.js*');
  await page.reload();
  const id = await page.evaluate(async () => (await import('/js/drive_config.js')).DRIVE_CLIENT_ID);
  expect(await page.evaluate(() => window.app.gdrive.clientId)).toBe(id);
  await activate(page.locator('#btn-gdrive'), hasTouch);
  await expect(page.locator('#gdrive-client-id')).toBeHidden();
  await expect(page.getByText('Hướng dẫn cách 2')).toBeHidden();
  await expect(page.locator('#gdrive-error-guide')).toBeVisible();
  await expect(page.locator('#gdrive-access-token')).toBeVisible();
});

test('the status bar is a small corner button that opens to the save state and the Drive address', async ({ page, hasTouch }) => {
  const files = new Map([
    ['folder-1', { name: 'Công việc', parent: 'root-id' }],
    ['map-1', { name: 'Kế hoạch.mindflow', parent: 'folder-1', md5: 'a', ownedByMe: true,
      body: JSON.stringify({ version: '1.0', name: 'x', tree: { roots: [{ id: 'r', text: 'Kế hoạch', children: [] }] } }) }]
  ]);
  await useDrive(page, files);
  const bar = page.locator('#status-bar'), button = page.locator('#btn-status-bar'), place = page.locator('#status-drive-path');
  const viewport = page.viewportSize();
  const small = await bar.boundingBox();
  expect(Math.max(small.width, small.height)).toBeLessThan(40);
  expect(small.x + small.width).toBeGreaterThan(viewport.width - 20);
  expect(small.y + small.height).toBeGreaterThan(viewport.height - 20);
  await expect(page.locator('#save-status')).toBeHidden();
  // Nothing else may take the press meant for it.
  await activate(button, hasTouch);
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(place).toHaveText('This map is not on Drive yet');

  await page.evaluate(async () => {
    await window.app.connectDrive();
    await window.app.openDriveFile('map-1');
  });
  await expect(place).toHaveText('My Drive / Công việc / Kế hoạch.mindflow');
  await expect(place).toHaveAttribute('href', 'https://drive.google.com/drive/folders/folder-1');
  const open = await bar.boundingBox();
  expect(open.x).toBeGreaterThanOrEqual(0);
  expect(open.x + open.width).toBeLessThanOrEqual(viewport.width);

  // An edit shows on the button until Drive has it.
  await page.evaluate(() => window.app.gdrive.setAutoSaveMinutes(0));
  const dot = page.locator('#save-indicator');
  await page.waitForTimeout(3000);
  await expect(dot).not.toHaveClass(/unsaved/);
  await setRoot(page, 'Sửa');
  await expect(page.locator('#save-status')).toHaveText('Unsaved changes');
  await expect(page.locator('#save-status')).toHaveText('Changes not on Drive yet');
  await expect(dot).toHaveClass(/unsaved/);
  await page.evaluate(() => window.app.handleGDriveSave());
  await expect(page.locator('#save-status')).toHaveText('Auto-saved');
  await expect(dot).not.toHaveClass(/unsaved/);

  // Moved on Drive: opening the bar again shows the new place. It stays readable signed out.
  files.set('map-1', { ...files.get('map-1'), parent: 'root-id' });
  await activate(button, hasTouch);
  await expect(page.locator('#save-status')).toBeHidden();
  await activate(button, hasTouch);
  await expect(place).toHaveText('My Drive / Kế hoạch.mindflow');
  await page.evaluate(() => window.app.gdrive.disconnect());
  await expect(place).toHaveText('My Drive / Kế hoạch.mindflow');
});

test('a linked map saves itself to Drive after 5 seconds and clears the unsaved mark, unless turned off', async ({ page, hasTouch }) => {
  const files = new Map();
  await useDrive(page, files);
  await activate(page.locator('#btn-gdrive'), hasTouch);
  await activate(page.locator('#btn-gdrive-save-current'), hasTouch);
  await expect(page).toHaveURL(/drive=file-1$/);
  await page.clock.install();
  await setRoot(page, 'Tự lưu');
  await expect(page.locator('#btn-gdrive')).toHaveClass(/drive-unsaved/);
  await page.clock.fastForward(4_000);
  expect(files.get('file-1').body).not.toContain('Tự lưu');
  await page.clock.fastForward(1_000);
  await expect.poll(() => files.get('file-1').body).toContain('Tự lưu');
  await expect(page.locator('#btn-gdrive')).not.toHaveClass(/drive-unsaved/);

  // Someone who chose Off keeps it.
  await page.locator('#gdrive-auto-save-interval').selectOption('0');
  await page.reload();
  expect(await page.evaluate(() => window.app.gdrive.autoSaveMinutes)).toBe(0);
});

test('an ended Google session keeps a warning on screen, asks before closing, and one click saves', async ({ page, hasTouch }) => {
  const files = new Map();
  await useDrive(page, files);
  await page.evaluate(() => window.app.handleGDriveSave());
  await expect(page).toHaveURL(/drive=file-1$/);
  const bar = page.locator('#drive-link-bar');
  const blocked = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
  await expect(bar).toBeHidden();
  expect(await blocked()).toBe(false);

  await page.clock.install();
  await page.evaluate(() => window.app.gdrive.clearSession(true));
  await expect(bar).toContainText('auto-save to Drive is paused');
  await activate(page.locator('#btn-drive-bar-close'), hasTouch);
  await expect(bar).toBeHidden();

  // Closing the first notice does not hide the one about unsaved work.
  await setRoot(page, 'Sau khi hết hạn');
  await expect(bar).toContainText('not on Google Drive yet');
  await page.clock.fastForward(60_000);
  await expect(bar).toBeVisible();
  expect(files.get('file-1').body).not.toContain('Sau khi hết hạn');
  expect(await blocked()).toBe(true);

  await activate(page.locator('#btn-drive-bar-signin'), hasTouch);
  await expect.poll(() => files.get('file-1').body).toContain('Sau khi hết hạn');
  await expect(bar).toBeHidden();
  await expect.poll(blocked).toBe(false);

  // The toolbar's own Save button renews the session too.
  await page.evaluate(() => window.app.gdrive.clearSession(true));
  await setRoot(page, 'Nút Lưu');
  await activate(page.locator('#btn-save-map'), hasTouch);
  await expect.poll(() => files.get('file-1').body).toContain('Nút Lưu');
  await expect(bar).toBeHidden();
});

test('a map saved to Drive gets a link that reopens it on another computer and saves to the same file', async ({ page, browser, hasTouch }) => {
  const files = new Map();
  await useDrive(page, files);
  await setRoot(page, 'Ôn thi');
  await activate(page.locator('#btn-gdrive'), hasTouch);
  await expect(page.locator('#gdrive-link-row')).toBeHidden();
  await activate(page.locator('#btn-gdrive-save-current'), hasTouch);
  await expect(page).toHaveURL(/\/\?drive=file-1$/);
  await expect(page.locator('#gdrive-map-link')).toHaveValue(page.url());

  const context = await browser.newContext({ hasTouch });
  const other = await context.newPage();
  await useDrive(other, files, { signIn: false });
  await other.goto(page.url());
  await expect(other.locator('#drive-link-modal')).toHaveClass(/open/);
  await expect(other).toHaveURL(/\?drive=file-1$/);
  await activate(other.locator('#btn-drive-signin'), hasTouch);
  await expect.poll(() => rootText(other)).toBe('Ôn thi');
  await expect(other.locator('#drive-link-modal')).not.toHaveClass(/open/);

  await setRoot(other, 'Sửa ở máy khác');
  await expect(other.locator('#btn-gdrive')).toHaveClass(/drive-unsaved/);
  await other.evaluate(() => window.app.saveCurrentMap());
  await expect(other.locator('#btn-gdrive')).not.toHaveClass(/drive-unsaved/);
  expect(files.size).toBe(1);
  expect(files.get('file-1').body).toContain('Sửa ở máy khác');

  // This page is now behind. Saving asks first; declining leaves Drive alone.
  await setRoot(page, 'Bản cũ');
  page.once('dialog', dialog => dialog.dismiss());
  await page.evaluate(() => window.app.saveCurrentMap());
  expect(files.get('file-1').body).toContain('Sửa ở máy khác');
  // Reopening takes the Drive version and keeps the unsaved one as its own map.
  await page.reload();
  await expect.poll(() => rootText(page)).toBe('Sửa ở máy khác');
  const names = await page.evaluate(async () => (await window.app.storage.getMapListAsync()).length);
  expect(names).toBe(2);
  await context.close();
});

test('Open from Drive finds maps in shared folders and follows the rights set in Drive', async ({ page, hasTouch }) => {
  const body = JSON.stringify({ version: '1.0', name: 'x', tree: { roots: [{ id: 'r', text: 'Bài của Lan', children: [] }] } });
  const folder = { mimeType: 'application/vnd.google-apps.folder', ownedByMe: false };
  const lan = {
    md5: 'a', body, mimeType: 'application/octet-stream', ownedByMe: false, owners: [{ displayName: 'Lan' }]
  };
  const files = new Map([
    ['top', { ...folder, name: 'share mindflow', sharedWithMe: true }],
    ['sub', { ...folder, name: 'Toán', parent: 'top' }],
    ['edit', { ...lan, name: 'Được sửa.mindflow', parent: 'sub', modifiedTime: '2026-12-03T00:00:00Z', capabilities: { canEdit: true } }],
    ['view', { ...lan, name: 'Chỉ xem.mindflow', parent: 'top', modifiedTime: '2026-12-02T00:00:00Z', capabilities: { canEdit: false } }],
    ['own', { ...folder, name: 'Riêng', parent: 'root-id' }],
    ['notes', { ...lan, name: 'mindflow notes.docx' }],
    ['mine', { parent: 'own', name: 'Của tôi.json', mimeType: 'application/vnd.mindflow+json', md5: 'b', body, ownedByMe: true, modifiedTime: '2026-12-01T00:00:00Z' }]
  ]);
  await useDrive(page, files);
  const openItem = async text => {
    await activate(page.locator('#btn-gdrive'), hasTouch);
    await activate(page.locator('#btn-gdrive-open-file'), hasTouch);
    await activate(page.locator('#gdrive-file-list .map-list-item').filter({ hasText: text }), hasTouch);
    await expect.poll(() => rootText(page)).toBe('Bài của Lan');
  };
  await activate(page.locator('#btn-gdrive'), hasTouch);
  await activate(page.locator('#btn-gdrive-open-file'), hasTouch);
  await expect(page.locator('#gdrive-file-list .map-name')).toHaveText(['📄 Được sửa.mindflow', '📄 Chỉ xem.mindflow', '📄 Của tôi.json']);
  await expect(page.locator('#gdrive-file-list .map-date')).toHaveText([
    / · 📁 Shared with me \/ share mindflow \/ Toán · Shared by Lan · can edit$/,
    / · 📁 Shared with me \/ share mindflow · Shared by Lan · view only$/,
    / · 📁 My Drive \/ Riêng$/
  ]);
  await page.evaluate(() => window.app.closeAllModals());

  // View only: the shared file itself opens, frozen, and stays so until this person makes a copy.
  const freeze = page.locator('#btn-freeze'), bar = page.locator('#drive-link-bar');
  const locked = async () => {
    await expect(freeze).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#canvas-transform')).toHaveJSProperty('inert', true);
  };
  const stored = () => page.evaluate(async () => (await window.app.storage.getMapListAsync()).length);
  await openItem('Chỉ xem');
  await expect(page).toHaveURL(/drive=view$/);
  await locked();
  await expect(bar).toContainText('You can only view this map.');
  await activate(page.locator('#btn-drive-bar-close'), hasTouch);
  await expect(bar).toBeHidden();
  await activate(freeze, hasTouch);
  await locked();
  await expect(bar).toBeVisible();
  await page.evaluate(() => window.app.handleGDriveSave());
  expect(files.get('view').body).toBe(body);

  // Opened again, it is the same map with the newest content, also from this device while signed out.
  const count = await stored();
  files.set('view', { ...files.get('view'), md5: 'a2', body: body.replace('Bài của Lan', 'Lan sửa') });
  await page.reload();
  await expect.poll(() => rootText(page)).toBe('Lan sửa');
  await locked();
  expect(await stored()).toBe(count);
  await page.evaluate(() => window.app.gdrive.disconnect());
  await page.reload();
  await expect.poll(() => rootText(page)).toBe('Lan sửa');
  await locked();
  await expect(bar).toContainText('Sign in to get the latest');
  await activate(page.locator('#btn-drive-bar-signin'), hasTouch);
  await expect(bar).toContainText('You can only view this map.');

  // Lan allows editing, then takes it back.
  const allow = canEdit => files.set('view', { ...files.get('view'), capabilities: { canEdit } });
  allow(true);
  await page.reload();
  await expect(freeze).toHaveAttribute('aria-pressed', 'false');
  await expect(bar).toBeHidden();
  allow(false);
  await page.reload();
  await locked();

  // The copy is a separate map, saved as this person's own file.
  files.set('view', { ...files.get('view'), md5: 'a', body });
  await page.reload();
  await expect.poll(() => rootText(page)).toBe('Bài của Lan');
  await locked();
  await activate(page.locator('#btn-drive-bar-signin'), hasTouch);
  await expect(freeze).toHaveAttribute('aria-pressed', 'false');
  await expect(bar).toBeHidden();
  await expect(page.locator('#map-name')).toHaveValue('Chỉ xem (my copy)');
  await expect(page).not.toHaveURL(/drive=/);
  await setRoot(page, 'Bài của tôi');
  await page.evaluate(() => window.app.handleGDriveSave());
  await expect(page).toHaveURL(/drive=file-8$/);
  expect(files.get('file-8').body).toContain('Bài của tôi');
  expect(files.get('view').body).toBe(body);

  // Can edit: the shared file itself changes.
  await openItem('Được sửa');
  await expect(page).toHaveURL(/drive=edit$/);
  await setRoot(page, 'Cả nhóm sửa');
  await page.evaluate(() => window.app.handleGDriveSave());
  await expect.poll(() => files.get('edit').body).toContain('Cả nhóm sửa');

  // The owner takes the edit right back: edits that are not on Drive yet stay as a separate map.
  await page.evaluate(() => window.app.gdrive.setAutoSaveMinutes(0));
  await setRoot(page, 'Chưa lưu');
  await page.evaluate(() => window.app.saveCurrentMap(false));
  files.set('edit', { ...files.get('edit'), body, capabilities: { canEdit: false } });
  page.once('dialog', dialog => dialog.accept());
  await page.reload();
  await expect.poll(() => rootText(page)).toBe('Bài của Lan');
  await expect(page).toHaveURL(/drive=edit$/);
  await locked();
  expect(await page.evaluate(async () => (await window.app.storage.getMapListAsync()).map(map => map.name)))
    .toEqual(expect.arrayContaining(['Được sửa', 'Được sửa (copy on this device)']));
});

test('a file renamed on Drive keeps its new name when opened and saved', async ({ page, hasTouch }) => {
  const files = new Map();
  await useDrive(page, files);
  const rename = name => files.set('file-1', { ...files.get('file-1'), name });
  const save = () => page.evaluate(() => window.app.handleGDriveSave());
  const mapName = page.locator('#map-name');
  await mapName.fill('Tên cũ');
  await save();
  expect(files.get('file-1').name).toBe('Tên cũ.mindflow');
  Object.assign(files.get('file-1'), { mimeType: 'application/vnd.mindflow+json' });

  // Opened from the list: the content is unchanged, so this device's copy is used, under the new name.
  rename('Tên mới.mindflow');
  await activate(page.locator('#btn-gdrive'), hasTouch);
  await activate(page.locator('#btn-gdrive-open-file'), hasTouch);
  await activate(page.locator('#gdrive-file-list .map-list-item'), hasTouch);
  await expect(mapName).toHaveValue('Tên mới');
  await save();
  expect(files.get('file-1').name).toBe('Tên mới.mindflow');

  // Renamed while the map is open here: the next save takes the new name over.
  rename('Tên mới nữa.mindflow');
  await setRoot(page, 'Sửa');
  await save();
  expect(files.get('file-1').name).toBe('Tên mới nữa.mindflow');
  await expect(mapName).toHaveValue('Tên mới nữa');

  // A rename made here still wins.
  await mapName.fill('Đặt ở đây');
  await save();
  expect(files.get('file-1').name).toBe('Đặt ở đây.mindflow');
  await expect(mapName).toHaveValue('Đặt ở đây');
});

test('a link opens the copy on this device at once, then updates after sign-in', async ({ page, hasTouch }) => {
  const files = new Map();
  await useDrive(page, files);
  await setRoot(page, 'Bản một');
  await page.evaluate(() => window.app.handleGDriveSave());
  await expect(page).toHaveURL(/\?drive=file-1$/);
  await page.evaluate(() => sessionStorage.clear());
  files.set('file-1', { ...files.get('file-1'), md5: 'newer', body: files.get('file-1').body.replaceAll('Bản một', 'Bản hai') });

  await page.reload();
  await expect.poll(() => rootText(page)).toBe('Bản một');
  await expect(page.locator('#drive-link-bar')).toBeVisible();
  expect(await page.evaluate(() => window.signIns)).toBeUndefined();
  await activate(page.locator('#btn-drive-bar-signin'), hasTouch);
  await expect.poll(() => rootText(page)).toBe('Bản hai');
  await expect(page.locator('#drive-link-bar')).toBeHidden();

  // A second tab borrows the session, and a map without a link clears the address.
  const tab = await page.context().newPage();
  await useDrive(tab, files, { signIn: false });
  await tab.goto('/?drive=file-1');
  await expect.poll(() => rootText(tab)).toBe('Bản hai');
  expect(await tab.evaluate(() => window.signIns)).toBeUndefined();
  await expect(tab.locator('#drive-link-bar')).toBeHidden();
  await tab.evaluate(() => window.app.createNewMap());
  await expect(tab).toHaveURL(/\/$/);
  await tab.goto('/?drive=missing');
  await expect(tab.locator('.toast-error')).toBeVisible();
});

test('dark toolbars and the bubble are purple like uncolored nodes, while colored nodes keep their colors', async ({ page }) => {
  await page.evaluate(() => {
    window.app.theme.setTheme('dark');
    document.querySelector('#canvas-clipboard').hidden = false;
  });
  const purple = 'rgb(27, 18, 45)';
  for (const id of ['#canvas-clipboard', '#context-menu', '#properties-panel', '#right-editor-panel', '#bubble-dialog']) {
    await expect(page.locator(id)).toHaveCSS('background-color', purple);
  }
  await expect(page.locator('#toolbar')).toHaveCSS('background-color', 'rgba(27, 18, 45, 0.85)');

  const node = page.locator('.mindmap-node:not(.root-node)').first();
  await expect(node).toHaveCSS('background-color', purple);
  await node.evaluate(el => {
    el.style.transition = 'none';
    el.dataset.nodeColor = '#3B82F6';
    el.style.setProperty('--custom-node-color', '#3B82F6');
  });
  // 45% blue over the navy the mix has always used.
  await expect(node).toHaveCSS('background-color', 'color(srgb 0.168824 0.294118 0.57)');
});

test('the collapse button is faint until pointed at, then deep pink like the child count, in both themes', async ({ page, hasTouch }) => {
  const id = await page.evaluate(() => {
    const map = window.app.mindmap;
    const parent = map.addChild(map.root.id, 'Parent');
    map.addChild(parent.id, 'Child');
    return parent.id;
  });
  const node = page.locator(`.mindmap-node[data-node-id="${id}"]`);
  const toggle = node.locator('.collapse-toggle');
  const pink = 'rgb(255, 20, 147)';
  for (const theme of ['dark', 'light']) {
    await page.evaluate(value => window.app.theme.setTheme(value), theme);
    await page.mouse.move(0, 0);
    await expect(toggle).toHaveCSS('opacity', '0.35');
    await expect(toggle).not.toHaveCSS('background-color', pink);
    if (hasTouch) continue;
    await toggle.hover();
    await expect(toggle).toHaveCSS('background-color', pink);
    await expect(toggle).toHaveCSS('opacity', '1');
    await page.mouse.down();
    await expect(toggle).toHaveCSS('background-color', 'rgb(217, 15, 134)');
    await page.mouse.move(0, 0);
    await page.mouse.up();
  }
  await activate(toggle, hasTouch);
  await expect(node.locator('.child-count')).toHaveText('1');
  await expect(node.locator('.child-count')).toHaveCSS('background-color', pink);
});

test('the bottom right corner folds a branch, then its child count unfolds it', async ({ page, hasTouch }) => {
  const ids = await page.evaluate(() => {
    const map = window.app.mindmap;
    const parent = map.addChild(map.root.id, 'Parent');
    return [parent.id, ...['One', 'Two', 'Three'].map(text => map.addChild(parent.id, text).id)];
  });
  const node = page.locator(`.mindmap-node[data-node-id="${ids[0]}"]`);
  const child = page.locator(`.mindmap-node[data-node-id="${ids[1]}"]`);
  const button = node.locator('.collapse-toggle');
  // Where the button sits from the corner of its node, without pan and zoom, and what a press on the resize handle hits.
  const corner = () => button.evaluate(el => {
    const card = el.parentElement;
    const box = card.querySelector('.resize-handle').getBoundingClientRect();
    const hits = [[.1, .1], [.5, .5], [.9, .9]].map(([x, y]) =>
      document.elementFromPoint(box.left + box.width * x, box.top + box.height * y)?.className);
    return { left: el.offsetLeft - card.clientWidth, top: el.offsetTop + el.offsetHeight - card.clientHeight, hits };
  });
  await node.evaluate(el => window.app.canvas.centerOnPoint(
    parseFloat(el.style.left) + el.offsetWidth, parseFloat(el.style.top) + el.offsetHeight));
  await expect(button).toHaveText('▾');
  await expect(node.locator('.child-count')).toHaveCount(0);
  const open = await corner();
  expect(open.left).toBeGreaterThanOrEqual(0);
  expect(open.top).toBeGreaterThan(0);
  expect(open.hits).toEqual(Array(3).fill('resize-handle'));

  await activate(button, hasTouch);
  await expect(child).toHaveCount(0);
  await expect(node.locator('.child-count')).toHaveText('3');
  await expect(node.locator('.child-count')).toHaveCSS('border-radius', '6px');
  await expect(node.locator('.child-count')).toHaveCSS('width', '28px');
  await expect(node.locator('button.collapse-toggle')).toHaveCount(1);
  expect(await corner()).toEqual(open);

  const svg = await downloadMap(page, hasTouch, 'svg');
  expect(await page.evaluate(text => {
    const xml = new DOMParser().parseFromString(text, 'image/svg+xml');
    const found = [...xml.querySelectorAll('.child-count')].map(el => [el.localName, el.textContent]);
    // The app's own styles would hide a rule missing from the picture, so look for it in the picture's.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(xml.querySelector('style').textContent);
    const opacity = [...sheet.cssRules].filter(rule => rule.selectorText === '.child-count').map(rule => rule.style.opacity);
    return { found, opacity };
  }, svg.toString('utf8'))).toEqual({ found: [['span', '3']], opacity: ['1'] });

  await activate(node.locator('.child-count'), hasTouch);
  await expect(child).toBeVisible();
  await expect(button).toHaveText('▾');
});

test('canvas palettes stay independent across themes and the node editor keeps rounded corners', async ({ page, hasTouch }) => {
  await page.evaluate(() => window.app.theme.setTheme('light'));
  const select = page.locator('#canvas-palette');
  const canvas = page.locator('#mindmap-canvas');
  const toggle = page.locator('#btn-theme');
  await select.selectOption('paper');
  await expect(canvas).toHaveCSS('background-color', 'rgb(243, 238, 228)');
  await expect(select.locator('option[value="slate"]')).toBeDisabled();

  await activate(toggle, hasTouch);
  await expect(select.locator('option[value="slate"]')).toBeEnabled();
  await select.selectOption('slate');
  await expect(canvas).toHaveCSS('background-color', 'rgb(26, 38, 51)');
  await expect(canvas).toHaveCSS('background-image', /rgb\(44, 59, 77\)/);
  await activate(toggle, hasTouch);
  await expect(select).toHaveValue('paper');
  await expect(canvas).toHaveCSS('background-color', 'rgb(243, 238, 228)');

  await page.reload();
  await expect(select).toHaveValue('paper');
  await activate(toggle, hasTouch);
  await expect(select).toHaveValue('slate');
  await activate(toggle, hasTouch);
  await openRootEditor(page, hasTouch);
  const editor = page.locator('#right-editor-panel');
  await expect(editor).toHaveCSS('border-top-left-radius', '20px');
  await expect(editor).toHaveCSS('border-bottom-right-radius', hasTouch ? '0px' : '20px');
  await expect(editor.locator('#btn-apply-right-editor')).toBeInViewport();
});

test('deleting a node label leaves it blank after saving and reopening', async ({ page, hasTouch }) => {
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  await field.press('Control+a');
  await field.press('Backspace');
  await expect(field).toHaveText('');
  await activate(page.locator('#btn-apply-right-editor'), hasTouch);
  const node = page.locator('.root-node .node-text');
  await expect(node).toBeEmpty();
  await activate(page.locator('#btn-save-map'), hasTouch);
  await page.reload();
  await expect(node).toBeEmpty();
  await page.evaluate(() => window.app.openRightEditorPanel(window.app.mindmap.root.id));
  await expect(field).toBeEmpty();
});

test('typing can be undone or redone immediately in the node editor', async ({ page, hasTouch }) => {
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  const undo = page.locator('#right-fmt-undo');
  const original = await field.textContent();
  await field.fill('Đổi chữ ngay');
  await field.press('Control+z');
  await expect(field).toHaveText(original);
  await field.press('Control+y');
  await expect(field).toHaveText('Đổi chữ ngay');

  await field.fill('Lần sửa tiếp theo');
  if (hasTouch) await revealEditorFormatting(page);
  await expect(undo).toBeEnabled();
  await activate(undo, hasTouch);
  await expect(field).toHaveText('Đổi chữ ngay');
});

test('selected font and literal characters survive saving and reopening a formatted node', async ({ page, hasTouch }) => {
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  const sample = 'Phần riêng < B > C & D, ghi nguyên &lt;';
  await field.fill(sample);
  await field.evaluate(editor => {
    const range = document.createRange();
    range.setStart(editor.firstChild, 0);
    range.setEnd(editor.firstChild, 'Phần riêng'.length);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
  });
  if (hasTouch) await revealEditorFormatting(page);
  await activate(page.locator('#right-fmt-expand'), hasTouch);
  await page.locator('#right-fmt-font-family').selectOption('Courier New');
  const styled = field.locator('span').filter({ hasText: 'Phần riêng' });
  await expect(styled).toHaveCSS('font-family', /Courier New/);
  await expect(field).not.toHaveCSS('font-family', /Courier New/);
  await activate(page.locator('#btn-apply-right-editor'), hasTouch);

  const node = page.locator('.root-node .node-text');
  await expect(node).toHaveText(sample);
  await expect(node).not.toHaveCSS('font-family', /Courier New/);
  await expect(node.locator('span')).toHaveCSS('font-family', /Courier New/);
  await activate(page.locator('#btn-save-map'), hasTouch);
  await page.reload();
  await expect(node).toHaveText(sample);
  await openRootEditor(page, hasTouch);
  await expect(field).toHaveText(sample);
  await expect(styled).toHaveCSS('font-family', /Courier New/);
  await expect(field).not.toHaveCSS('font-family', /Courier New/);
});

test('None clears only the selected highlight and keeps the other formatting', async ({ page, hasTouch }) => {
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  await field.evaluate(editor => {
    editor.innerHTML = '<div><mark>Giữ đầu <b>Bỏ tô</b> Giữ cuối</mark></div><div>Dòng khác</div>';
  });
  await selectEditorText(field, 'Bỏ tô');
  if (hasTouch) await revealEditorFormatting(page);
  await activate(page.locator('#right-fmt-highlight-btn'), hasTouch);
  await activate(page.locator('#right-highlight-palette [data-highlight="none"]'), hasTouch);
  await expect(field.locator('b')).toHaveText('Bỏ tô');
  await expect(field.locator('b')).toHaveCSS('font-weight', '700');
  await expect(field.locator('span').filter({ hasText: 'Giữ đầu' })).toHaveCSS('background-color', 'rgb(255, 255, 0)');
  await expect(field.locator('span').filter({ hasText: 'Giữ cuối' })).toHaveCSS('background-color', 'rgb(255, 255, 0)');
  const selectedStillHighlighted = await field.locator('b').evaluate(bold => {
    for (let el = bold; el.id !== 'right-editor-content'; el = el.parentElement) {
      if (getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)') return true;
    }
    return false;
  });
  expect(selectedStillHighlighted).toBe(false);
  await activate(page.locator('#btn-apply-right-editor'), hasTouch);
  await expect(page.locator('.root-node .node-text b')).toHaveText('Bỏ tô');
  await expect(page.locator('.root-node .node-text span').filter({ hasText: 'Giữ đầu' })).toHaveCSS('background-color', 'rgb(255, 255, 0)');
});

test('alignment applies to the selected logical paragraph across line breaks and lists', async ({ page, hasTouch }) => {
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  await field.evaluate(editor => {
    editor.innerHTML = 'Dòng đầu<br><b>Dòng giữa</b><br>Dòng cuối\nDòng dán<ul><li>Mục đầu</li><li>Mục sau</li></ul>';
  });
  const getAlignment = async text => field.evaluate((editor, value) => {
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.data.includes(value)) return getComputedStyle(node.parentElement).textAlign;
    }
    return null;
  }, text);
  for (const [text, alignment, expected] of [['Dòng giữa', 'center', 'center'], ['Dòng dán', 'right', 'right'], ['Mục sau', 'right', 'right'], ['Dòng giữa', 'left', 'left']]) {
    await selectEditorText(field, text);
    if (hasTouch) await revealEditorFormatting(page);
    await activate(page.locator(`#right-fmt-align-${alignment}`), hasTouch);
    await expect.poll(() => getAlignment(text)).toBe(expected);
    expect(await page.evaluate(() => window.getSelection().toString())).toBe(text);
  }
  expect(await getAlignment('Dòng đầu')).toBe('left');
  expect(await getAlignment('Dòng cuối')).toBe('left');
  await expect(field.locator('li')).toHaveText(['Mục đầu', 'Mục sau']);
  await expect(field.locator('b')).toHaveText('Dòng giữa');
  await activate(page.locator('#btn-apply-right-editor'), hasTouch);
  await expect(page.locator('.root-node .node-text li').last()).toHaveCSS('text-align', 'right');
  await openRootEditor(page, hasTouch);
  expect(await getAlignment('Dòng dán')).toBe('right');
  expect(await getAlignment('Mục sau')).toBe('right');
  expect(await getAlignment('Dòng cuối')).toBe('left');
});

test('right click opens text commands for the current selection', async ({ page, hasTouch }) => {
  test.skip(hasTouch, 'The browser keeps its native text actions for touch.');
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  const menu = page.locator('#editor-text-menu');
  await expect(field).toBeFocused();
  await page.locator('#right-editor-panel').evaluate(panel => Promise.allSettled(panel.getAnimations().map(animation => animation.finished)));
  await field.fill('Chữ bên trái');
  const { x, y } = await selectEditorText(field, 'Chữ');
  await page.mouse.click(x, y, { button: 'right' });
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-editor-command="copy"]')).toBeEnabled();
  await menu.locator('[data-editor-command="bold"]').click();
  await expect(menu).toBeHidden();
  await expect(field.locator('span')).toHaveText('Chữ');
  await expect(field.locator('span')).toHaveCSS('font-weight', '700');
  await field.press('Shift+F10');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(field).toBeFocused();
});

test('Save during image paste preserves the insertion point after reload', async ({ page, hasTouch }) => {
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  await field.fill('AB');
  await expect(field).toBeInViewport();
  await expect(page.locator('#btn-apply-right-editor')).toBeInViewport();

  // A file-backed paste event and an immediate save occur in the same turn.
  // FileReader, image decoding and compression still run asynchronously.
  await field.evaluate(el => {
    const range = document.createRange();
    range.setStart(el.firstChild, 1);
    range.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), char => char.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'pixel.png', { type: 'image/png' }));
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: transfer });
    el.dispatchEvent(paste);
    document.querySelector('#btn-apply-right-editor').click();
  });

  const image = page.locator('.root-node .node-text img');
  await expect(image).toHaveCount(1);
  const neighbors = img => {
    const inlineImage = img.closest('.inline-image-frame') || img;
    return [inlineImage.previousSibling?.textContent, inlineImage.nextSibling?.textContent];
  };
  expect(await image.evaluate(neighbors)).toEqual(['A', 'B']);
  // Wait for the local autosave before exercising the actual reload path.
  await expect.poll(() => page.evaluate(async () => {
    const id = window.storage.getPreference('lastMapId');
    return JSON.stringify((await window.storage.loadMapAsync(id))?.tree).includes('data:image/');
  }), { timeout: 10000 }).toBe(true);
  await page.reload();
  await expect(image).toHaveCount(1);
  await expect.poll(() => image.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  expect(await image.evaluate(neighbors)).toEqual(['A', 'B']);
  await openRootEditor(page, hasTouch);
  expect(await field.locator('img').evaluate(neighbors)).toEqual(['A', 'B']);
});

test('formulas run inline with prose and use display math on their own line', async ({ page, hasTouch }) => {
  await page.evaluate(() => {
    // Isolate mode selection. The download test below exercises the bundled KaTeX renderer.
    window.katex = {
      renderToString: (_formula, { displayMode }) => `<span data-math-mode="${displayMode ? 'display' : 'inline'}"></span>`
    };
  });
  await openRootEditor(page, hasTouch);
  const formulaLine = String.raw`We have \[x_n\] and \[\{x\}\], and \[\pi\], and \[\omega\lambda\Sigma\]`;
  await page.locator('#right-editor-content').evaluate((editor, text) => {
    editor.replaceChildren(document.createTextNode(text), document.createElement('br'), document.createTextNode(String.raw`\[a=b\]`));
  }, formulaLine);
  await activate(page.locator('#btn-apply-right-editor'), hasTouch);
  const node = page.locator('.root-node .node-text');
  await expect(node.locator('span.katex-rendered [data-math-mode="inline"]')).toHaveCount(4);
  await expect(node.locator('div.katex-block [data-math-mode="display"]')).toHaveCount(1);
});

test('the formula dialog keeps command boundaries and inserts multiline TeX at the editor caret', async ({ page, hasTouch }) => {
  await page.evaluate(() => {
    window.katex = {
      render: (source, preview) => { preview.textContent = source; },
      renderToString: (source, { displayMode }) => {
        const span = document.createElement('span');
        span.dataset.mathMode = displayMode ? 'display' : 'inline';
        span.dataset.tex = source;
        return span.outerHTML;
      }
    };
  });
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  await field.fill('LEFT RIGHT');
  await field.evaluate(editor => {
    const range = document.createRange();
    range.setStart(editor.firstChild, 5);
    range.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  if (hasTouch) await revealEditorFormatting(page);
  const mathButton = page.locator('#right-fmt-math-btn');
  const modal = page.locator('#math-modal');
  const input = modal.locator('#math-input-latex');
  await activate(mathButton, hasTouch);
  await activate(modal.locator('[data-tab="greek"]'), hasTouch);
  await activate(modal.getByRole('button', { name: '$\\alpha$', exact: true }), hasTouch);
  await activate(modal.getByRole('button', { name: '$\\beta$', exact: true }), hasTouch);
  await input.press('x');
  await expect(input).toHaveValue(String.raw`\alpha \beta x`);
  await activate(modal.locator('#btn-cancel-math'), hasTouch);
  await expect(modal).toBeHidden();
  await expect(field).toHaveText('LEFT RIGHT');

  await activate(mathButton, hasTouch);
  await expect(input).toHaveValue('');
  await input.fill(String.raw`\[a\] and \[b\]`);
  const insert = modal.locator('#btn-insert-math');
  await expect(insert).toBeDisabled();
  const source = ['\\begin{aligned}', 'a &= 1 \\\\', 'b &= 2', '\\end{aligned}'].join('\n');
  await input.fill(source);
  await activate(insert, hasTouch);
  expect(await field.evaluate(editor => editor.textContent)).toBe(`LEFT \\[${source}\\]RIGHT`);
  await expect(field.locator('div')).toHaveCount(0);

  await activate(page.locator('#btn-apply-right-editor'), hasTouch);
  const formula = page.locator('.root-node .node-text [data-math-mode="inline"]');
  await expect(formula).toHaveAttribute('data-tex', source);
  await openRootEditor(page, hasTouch);
  expect(await field.evaluate(editor => editor.textContent)).toBe(`LEFT \\[${source}\\]RIGHT`);
});

test('adding math from the properties panel preserves a formatted node label', async ({ page, hasTouch }) => {
  await page.evaluate(() => {
    window.katex = {
      render: (source, preview) => { preview.textContent = source; },
      renderToString: () => '<span>rendered formula</span>'
    };
    const map = window.mindflowApp.mindmap;
    map.updateNode(map.root.id, { text: '<b>Existing label</b>' });
    map.selectNode(map.root.id);
    window.mindflowApp.showPropertiesPanel();
  });
  await activate(page.locator('#props-add-math'), hasTouch);
  const input = page.locator('#math-input-latex');
  await expect(input).toHaveValue('');
  await input.fill('a=b');
  await activate(page.locator('#btn-insert-math'), hasTouch);
  const node = page.locator('.root-node .node-text');
  await expect(node.locator('b')).toHaveText('Existing label');
  await expect(node.locator('.katex-block')).toHaveText('rendered formula');
  expect(await page.evaluate(() => window.mindflowApp.mindmap.root.text)).toBe('<b>Existing label</b>\n\\[a=b\\]');
});

test('new formulas are stored as \\[...\\]: large on a line of their own, inside the line next to text', async ({ page, hasTouch }) => {
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  const insert = async (before, source) => {
    await field.fill(before);
    await field.evaluate(editor => { editor.focus(); getSelection().selectAllChildren(editor); getSelection().collapseToEnd(); });
    await page.evaluate(() => document.querySelector('#right-fmt-math-btn').click());
    await page.locator('#math-input-latex').fill(source);
    await activate(page.locator('#btn-insert-math'), hasTouch);
    return page.evaluate(() => {
      const box = document.createElement('div'), editor = document.querySelector('#right-editor-content');
      box.innerHTML = window.mindflowApp.renderer.formatNodeText(editor.innerHTML);
      const kind = [...box.querySelectorAll('.katex-rendered')].map(el => el.matches('.katex-block') ? 'block' : 'inline');
      return [editor.textContent, ...kind, ...box.querySelectorAll('.katex-error')];
    });
  };
  expect(await insert('', 'x^2')).toEqual([String.raw`\[x^2\]`, 'block']);
  expect(await insert('Price $5 then ', 'a=b')).toEqual([String.raw`Price $5 then \[a=b\]`, 'inline']);
  expect(await insert('', '|x|')).toEqual([String.raw`\[|x|\]`, 'block']);
  expect(await insert('', 'a<b')).toEqual([String.raw`\[a<b\]`, 'block']);
  // A formula typed with its own marks keeps them.
  expect(await insert('', '$x^2$')).toEqual(['$x^2$', 'inline']);
  const prices = await page.evaluate(() => ['$5 và $10', 'Giá $5, bán $7+$2', 'Giá $5 rồi $x^2$'].map(text => {
    const box = document.createElement('div');
    box.innerHTML = window.mindflowApp.renderer.formatNodeText(text);
    return box.querySelectorAll('.katex-rendered').length;
  }));
  expect(prices).toEqual([0, 0, 1]);
});

test('sum, max, min and branch templates render and survive a copy to Word and back', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const { formulaMarkup } = await import('/js/formula_clipboard.js');
    const { mathToLatex } = await import('/js/math_to_latex.js');
    const buttons = [...document.querySelectorAll('.math-sym-btn')].filter(b => /\\(?:sum|max|min|text)/.test(b.dataset.latex));
    return buttons.map(({ dataset: { latex } }) => {
      const box = document.createElement('div');
      box.innerHTML = window.app.renderer.formatNodeText('\\[' + latex + '\\]');
      const word = document.createElement('div');
      word.innerHTML = formulaMarkup(box).html.replace(/<!--\[if[^>]*>|<!\[endif\]-->[^]*$/g, '');
      const under = [...word.querySelectorAll('munder')].map(el => el.firstElementChild.textContent);
      return { latex, errors: box.querySelectorAll('.katex-error').length, under, back: mathToLatex(word.querySelector('math')) };
    });
  });
  // Brackets around low content come back from Word as plain ones.
  const tight = tex => tex.replace(/\\(?:left|right)(?![a-z])|\s+/g, '').replace(/_\{(\w)\}/g, '_$1');
  expect(results.map(r => r.under)).toEqual([[], [], [], ['max'], ['min'], ['max', 'min'], []]);
  expect(results.filter(r => r.latex.endsWith('\\right)')).length).toBe(6);
  for (const { latex, errors, back } of results) {
    expect(errors, latex).toBe(0);
    expect(tight(back)).toBe(tight(latex));
  }
});

test('a function with a condition reaches Word with its operand, so that a gap follows it', async ({ page }) => {
  const operands = await page.evaluate(async () => {
    const { formulaMarkup } = await import('/js/formula_clipboard.js');
    return ['\\max_{x \\in S} f(x) + c', '\\max_{x} \\min_{y} f(x,y)', 'y = \\lim_{x \\to 0} (a+b) x = 1', '\\frac{\\max_{x}}{2}', '(\\max_x f)'].map(tex => {
      const box = document.createElement('div');
      box.innerHTML = window.app.renderer.formatNodeText('\\[' + tex + '\\]');
      const word = document.createElement('div');
      word.innerHTML = formulaMarkup(box).html.replace(/<!--\[if[^>]*>|<!\[endif\]-->[^]*$/g, '');
      return [...word.querySelectorAll('mo')].filter(mo => mo.textContent === '\u2061' && /^m(?:under|sub)$/.test(mo.previousElementSibling?.localName))
        .map(mo => mo.nextElementSibling.textContent.replaceAll('\u2061', ''));
    });
  });
  expect(operands).toEqual([['f(x)'], ['minyf(x,y)', 'f(x,y)'], ['(a+b)x'], [], ['f']]);
});

test('a formula next to text keeps the condition under max, and only then changes its look', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { formulaMarkup } = await import('/js/formula_clipboard.js');
    return ['Ta có \\[\\max_{x \\in S} f(x)\\] nhé', 'Ta có $\\max_{x \\in S} f(x)$ nhé', 'Ta có \\[x_n + \\frac{a}{b}\\] nhé'].map(text => {
      const box = document.createElement('div');
      box.innerHTML = window.app.renderer.formatNodeText(text);
      const formula = box.querySelector('.katex-rendered');
      return {
        block: formula.matches('.katex-block'),
        under: !!formula.querySelector('munder'),
        tex: formula.querySelector('annotation').textContent,
        latex: formulaMarkup(formula, { asLatex: true }).tex
      };
    });
  });
  expect(seen).toEqual([
    { block: false, under: true, tex: '\\max_{x \\in S} f(x)', latex: '\\[\\max_{x \\in S} f(x)\\]' },
    { block: false, under: false, tex: '\\max_{x \\in S} f(x)', latex: '$\\max_{x \\in S} f(x)$' },
    { block: false, under: false, tex: 'x_n + \\frac{a}{b}', latex: '$x_n + \\frac{a}{b}$' }
  ]);
});

test('a formula next to text has scrollbars only when it is too long for the node', async ({ page }) => {
  const overflow = await page.evaluate(async () => {
    await document.fonts.ready;
    const node = document.querySelector('.root-node .node-text');
    const measure = async tex => {
      node.innerHTML = window.app.renderer.formatNodeText('a \\[' + tex + '\\] b');
      await document.fonts.ready;
      const formula = node.querySelector('.katex-rendered:not(.katex-block)');
      return {
        x: formula.scrollWidth > formula.clientWidth,
        y: formula.scrollHeight > formula.clientHeight && getComputedStyle(formula).overflowY !== 'hidden'
      };
    };
    const short = {};
    for (const tex of ['x_n', '\\sqrt{x}', '\\max_{x \\in S} f(x)', '\\begin{aligned} x &amp;= 1 \\\\ y &amp;= 2 \\end{aligned}']) {
      short[tex] = await measure(tex);
    }
    return { short, long: await measure('\\overline{' + Array(80).fill('a').join('+') + '}') };
  });
  for (const formula of Object.values(overflow.short)) expect(formula).toEqual({ x: false, y: false });
  expect(overflow.long).toEqual({ x: true, y: false });
});

test('Enter inside a formula starts a new line in the node and in the preview', async ({ page, hasTouch }) => {
  const cases = '\\begin{cases} x = 2, & \\text{if } a > 0 \\\\\n x = 5, & \\text{if } a \\le 0 \\end{cases}';
  const source = '\\max_{x \\in X} \\min_{y \\in Y} f(x, y)\n\n\nfgfg\ngf ' + cases;
  const lines = await page.evaluate(([source, cases]) => {
    const node = document.querySelector('.root-node .node-text');
    const read = text => {
      node.innerHTML = window.app.renderer.formatNodeText(text);
      return [...node.querySelectorAll('.katex-rendered')].map(el => {
        const { top, bottom } = el.getBoundingClientRect();
        return { tex: el.querySelector('annotation')?.textContent, top, bottom, under: el.querySelectorAll('munder').length };
      });
    };
    return {
      typed: read('dsf \\[' + source + '\\]'),
      edited: read('dsf \\[' + source.replaceAll('&', '&amp;').replaceAll('>', '&gt;').replaceAll('\n', '<br>') + '\\]'),
      two: read('a \\[x = 1\ny = 2\\] b'),
      whole: ['\\frac{a\n}{b}', '\\left( a\n+ b \\right)', 'a &= b \\\\\n c', cases].map(tex => read('\\[' + tex + '\\]').length)
    };
  }, [source, cases]);
  for (const [first, second, third, ...more] of [lines.typed, lines.edited]) {
    expect(more).toEqual([]);
    expect(first.under).toBe(2);
    expect(second.tex).toBe('fgfg');
    expect(third.tex).toContain('\\begin{cases}');
    expect(second.top).toBeGreaterThanOrEqual(first.bottom - 1);
    expect(third.top).toBeGreaterThanOrEqual(second.bottom - 1);
  }
  expect(lines.two.map(line => line.tex)).toEqual(['x = 1', 'y = 2']);
  expect(lines.two[1].top).toBeGreaterThan(lines.two[0].top + 5);
  expect(lines.whole).toEqual([1, 1, 1, 1]);

  await openRootEditor(page, hasTouch);
  await page.locator('#right-fmt-math-btn').click();
  await page.locator('#math-input-latex').fill(source);
  await expect(page.locator('#math-live-preview .katex-display')).toHaveCount(3);
});

test('image width steps by 10 px from a custom width', async ({ page, hasTouch }) => {
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  await field.evaluate(editor => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    const image = document.createElement('img');
    image.src = canvas.toDataURL('image/png');
    image.style.width = '127px';
    editor.replaceChildren(image);
  });
  await activate(field.locator('img'), hasTouch);
  const width = page.locator('#image-width');
  await expect(width).toHaveValue('127');
  await activate(page.locator('#image-width-larger'), hasTouch);
  await expect(width).toHaveValue('137');
  await activate(page.locator('#image-width-smaller'), hasTouch);
  await expect(width).toHaveValue('127');
  if (!hasTouch) {
    await width.press('ArrowUp');
    await expect(width).toHaveValue('137');
    await width.press('ArrowDown');
  }
  await activate(page.locator('#btn-apply-right-editor'), hasTouch);
  await expect(page.locator('.root-node .node-text img')).toHaveCSS('width', '127px');
});

test('quick actions toggle on tap and move without toggling or panning the map', async ({ page, hasTouch, browserName }) => {
  const touch = hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  const button = page.locator('#btn-action-bubble');
  const panel = page.locator('#canvas-clipboard');
  const transform = () => page.locator('#canvas-transform').evaluate(el => el.style.transform);
  await expect(panel).toBeHidden();
  await expect(panel.locator('button')).toHaveCount(7);
  await page.waitForFunction(() => !window.app.renderPending);
  const before = await transform();
  const moveTo = async (x, y) => {
    const rect = await button.boundingBox();
    await drawGesture(page, touch, [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, { x, y }]);
  };
  await moveTo(42, 100);
  await expect(panel).toBeHidden();
  await activate(button, hasTouch);
  await expect(panel).toBeInViewport({ ratio: 1 });
  await moveTo(44, page.viewportSize().height - 44);
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(panel).toBeInViewport({ ratio: 1 });
  expect(await transform()).toBe(before);
  const box = await button.boundingBox();
  expect(box.x).toBeLessThan(40);
  await activate(button, hasTouch);
  await expect(panel).toBeHidden();
  await page.reload();
  await expect(button).toBeVisible();
  expect(await button.boundingBox()).toEqual(box);
  await button.press('Enter');
  await expect(panel).toBeVisible();
  await button.press('Escape');
  await expect(panel).toBeHidden();
});

test('action bubble copies and moves branches using the selected destination', async ({ page, hasTouch }) => {
  await activate(page.locator('#btn-action-bubble'), hasTouch);
  const clipboard = page.locator('#action-bubble #canvas-clipboard');
  await expect(clipboard).toBeInViewport();
  const copy = clipboard.locator('#btn-copy-branch');
  const paste = clipboard.locator('#btn-paste-branch');
  const cut = clipboard.locator('#btn-cut-branch');
  await page.evaluate(() => window.app.mindmap.selectNode(null));
  await expect(copy).toBeDisabled();
  await expect(paste).toBeDisabled();
  await expect(cut).toBeDisabled();
  const ids = await page.evaluate(() => {
    const map = window.mindflowApp.mindmap;
    const [source, target] = map.root.children;
    const child = map.addChild(source.id, 'Nested topic');
    const link = map.addConnection(child.id, target.id);
    return { source: source.id, target: target.id, child: child.id, link: link.id };
  });
  const select = id => page.evaluate(nodeId => window.mindflowApp.mindmap.selectNode(nodeId), id);
  await select(ids.source);
  await activate(copy, hasTouch);
  const feedback = page.locator('#toast-container .toast-success.show');
  await expect(feedback).toBeVisible();
  expect(await feedback.evaluate(toast => toast.getBoundingClientRect().bottom <= document.querySelector('#status-bar').getBoundingClientRect().top)).toBe(true);
  await select(ids.target);
  await activate(paste, hasTouch);
  const childrenOfTarget = () => page.evaluate(id => window.mindflowApp.mindmap.findNode(id).children.map(node => node.id), ids.target);
  const [copiedId] = await childrenOfTarget();
  expect(copiedId).toBeTruthy();
  expect(copiedId).not.toBe(ids.source);

  await select(ids.source);
  await activate(cut, hasTouch);
  const source = page.locator(`.mindmap-node[data-node-id="${ids.source}"]`);
  await expect(source).toHaveClass(/\bcut-pending\b/);
  await select(ids.child);
  await expect(paste).toBeDisabled();
  await select(ids.target);
  await activate(paste, hasTouch);
  expect(await childrenOfTarget()).toEqual([copiedId, ids.source]);
  expect(await page.evaluate(({ child, link }) => {
    const map = window.mindflowApp.mindmap;
    return map.findNode(child).text === 'Nested topic' && map.connections.some(connection => connection.id === link);
  }, ids)).toBe(true);
  await expect(source).not.toHaveClass(/\bcut-pending\b/);
});

test('bubble copy, cut, paste and undo work on the text being edited', async ({ page, hasTouch }) => {
  const nodes = () => page.evaluate(() => window.app.mindmap.nodeMap.size);
  const before = await nodes();
  await page.evaluate(() => {
    const { mindmap } = window.app;
    mindmap.updateNode(mindmap.root.id, { text: 'Alpha <b>Beta</b> Gamma' });
    window.app.startEditing(mindmap.root.id);
  });
  const editor = page.locator('#right-editor-content');
  await activate(page.locator('#btn-action-bubble'), hasTouch);
  await activate(page.locator('#btn-copy-branch'), hasTouch);
  await expect(page.locator('#toast-container .toast.show')).toHaveCount(1);

  await selectEditorText(editor, 'Beta');
  const selected = () => page.evaluate(() => getSelection().toString());
  await activate(page.locator('#btn-copy-branch'), hasTouch);
  expect(await selected()).toBe('Beta');
  await editor.press('End');
  await activate(page.locator('#btn-paste-branch'), hasTouch);
  await expect(editor).toHaveText('Alpha Beta GammaBeta');
  await expect(editor.locator('b, strong, span[style*="bold"], span[style*="700"]')).toHaveCount(2);
  await activate(page.locator('#btn-undo'), hasTouch);
  await expect(editor).toHaveText('Alpha Beta Gamma');
  await selectEditorText(editor, 'Alpha ');
  await activate(page.locator('#btn-cut-branch'), hasTouch);
  await expect(editor).toHaveText('Beta Gamma');

  // Other fields have the same buttons, and leaving the text returns them to the node.
  await activate(page.locator('#btn-cancel-right-editor'), hasTouch);
  const name = page.locator('#map-name');
  await name.focus();
  await name.selectText();
  await activate(page.locator('#btn-paste-branch'), hasTouch);
  await expect(name).toHaveValue(/^Alpha ?$/);
  expect(await nodes()).toBe(before);
  // The open buttons can cover the node on a small screen.
  await activate(page.locator('#btn-action-bubble'), hasTouch);
  await activate(page.locator('.root-node .node-text'), hasTouch);
  await activate(page.locator('#btn-action-bubble'), hasTouch);
  await activate(page.locator('#btn-copy-branch'), hasTouch);
  await activate(page.locator('#btn-paste-branch'), hasTouch);
  await expect.poll(nodes).toBeGreaterThan(before);
});

test('bubble paste reads what another program copied and explains a refusal', async ({ page, hasTouch, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can grant clipboard access to a test.');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const { root, count } = await page.evaluate(() => {
    const { mindmap } = window.app;
    mindmap.selectNode(mindmap.root.id);
    return { root: mindmap.root.id, count: mindmap.root.children.length };
  });
  const children = () => page.evaluate(id => window.app.mindmap.findNode(id).children.map(node => node.text), root);
  const external = (html, plain) => page.evaluate(([html, plain]) => {
    window.dispatchEvent(new Event('blur'));
    return navigator.clipboard.write([new ClipboardItem({
      'text/plain': new Blob([plain], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' })
    })]);
  }, [html, plain]);
  await activate(page.locator('#btn-action-bubble'), hasTouch);
  await activate(page.locator('#btn-copy-branch'), hasTouch);
  await external('<p>From Word</p>', 'From Word');
  await activate(page.locator('#btn-paste-branch'), hasTouch);
  await expect.poll(children).toHaveLength(count + 1);
  expect((await children()).at(-1)).toBe('From Word');

  const editor = await openEmptyEditor(page);
  await external('<p>One <b>two</b><img src="x" onerror="window.hacked=1"></p>', 'One two');
  await activate(page.locator('#btn-paste-branch'), hasTouch);
  await expect(editor).toContainText('One two');
  expect(await page.evaluate(() => window.hacked)).toBeUndefined();

  await page.context().clearPermissions();
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'));
    navigator.clipboard.read = () => Promise.reject(new DOMException('', 'NotAllowedError'));
    navigator.permissions.query = async () => ({ state: 'prompt' });
  });
  const text = await editor.textContent();
  await activate(page.locator('#btn-paste-branch'), hasTouch);
  await expect(page.locator('#toast-container .toast-info.show', { hasText: 'Ctrl+V' })).toBeVisible();
  await expect(editor).toHaveText(text);
});

test('a branch copied in one tab is pasted whole into the map of another tab', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can grant clipboard access to a test.');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const other = await page.context().newPage();
  await other.goto('/');
  await other.evaluate(() => window.app.createNewMap());
  const style = { lineWidth: 5, lineDash: 'dashed', lineColor: '#ff5555', lineArrow: 'end', lineText: 'nhãn' };
  await page.bringToFront();
  const source = await page.evaluate(style => {
    // A slow computer: the other tab pastes before this one has saved the branch.
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => {
      const request = open(name, version);
      if (name === 'mindflow_clipboard') {
        Object.defineProperty(request, 'onsuccess', { set: done => request.addEventListener('success', () => setTimeout(done, 700)) });
      }
      return request;
    };
    const { mindmap, currentMapId } = window.app;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 20;
    const picture = canvas.toDataURL();
    const branch = mindmap.root.children[0];
    const child = mindmap.addChild(branch.id, 'x');
    mindmap.updateNode(child.id, { ...style, textAlign: 'center', notes: 'ghi chú',
      text: `Chữ<img src="${picture}" style="width:20px"><table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>`,
      drawing: [{ id: 'ink-1', tool: 'highlighter', color: '#3b82f6', width: 3, points: [[0, 0], [40, 30]] }] });
    mindmap.addConnection(branch.id, child.id, { lineColor: '#00ff00' });
    mindmap.selectNode(branch.id);
    const { text, drawing } = child;
    return { currentMapId, text, drawing };
  }, style);
  expect(source.drawing).toHaveLength(1);
  await page.keyboard.press('Control+c');
  await expect(page.locator('#toast-container .toast.show')).toHaveCount(1);

  await other.bringToFront();
  const pasted = () => other.evaluate(() => {
    const { mindmap, currentMapId } = window.app;
    return { currentMapId, count: mindmap.root.children.length, branch: mindmap.root.children.at(-1), links: mindmap.connections };
  });
  const { count } = await pasted();
  const ways = [
    () => other.keyboard.press('Control+v'),
    () => other.locator('#btn-paste-branch').evaluate(button => button.click()),
    () => other.locator('#context-menu [data-action="paste"]').evaluate(item => item.click()),
  ];
  for (const [i, paste] of ways.entries()) {
    await other.evaluate(() => window.app.mindmap.selectNode(window.app.mindmap.root.id));
    await paste();
    await expect.poll(async () => (await pasted()).count).toBe(count + i + 1);
    const { currentMapId, branch, links } = await pasted();
    expect(currentMapId).not.toBe(source.currentMapId);
    expect(branch.children).toHaveLength(1);
    expect(branch.children[0]).toMatchObject({ ...style, textAlign: 'center', notes: 'ghi chú', text: source.text, drawing: source.drawing });
    expect(links.at(-1)).toMatchObject({ fromId: branch.id, toId: branch.children[0].id, lineColor: '#00ff00' });
  }

  // Without the shared copy the text is still pasted, and the person learns why the rest is missing.
  await other.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('mindflow_clipboard');
    open.onsuccess = () => {
      const tx = open.result.transaction('branch', 'readwrite');
      tx.objectStore('branch').clear();
      tx.oncomplete = resolve;
      tx.onabort = reject;
    };
  }));
  await other.evaluate(() => window.app.mindmap.selectNode(window.app.mindmap.root.id));
  await other.keyboard.press('Control+v');
  await expect(other.locator('#toast-container .toast-info.show')).toBeVisible();
  expect((await pasted()).count).toBe(count + 4);
});

test('bubble size scales its buttons, survives a reload and can be cancelled', async ({ page, hasTouch }) => {
  const bubble = page.locator('#btn-action-bubble');
  const copy = page.locator('#btn-copy-branch');
  await activate(bubble, hasTouch);
  expect(await page.locator('#canvas-clipboard button').evaluateAll(all => all.map(el => el.id || el.dataset.action)))
    .toEqual(['btn-copy-branch', 'btn-cut-branch', 'btn-add-child', 'btn-paste-branch', 'btn-undo', 'add-sibling', 'btn-delete-node']);
  const sizes = async () => [(await bubble.boundingBox()).width, (await copy.boundingBox()).height];
  const [width, height] = await sizes();
  const slider = page.locator('#bubble-size');
  const setSize = async value => {
    await page.evaluate(() => document.getElementById('btn-bubble-settings').click());
    await slider.fill(String(value));
  };
  await setSize(150);
  await activate(page.locator('#bubble-dialog [data-cancel]'), hasTouch);
  expect(await sizes()).toEqual([width, height]);
  await setSize(150);
  await activate(page.locator('#bubble-dialog [data-apply]'), hasTouch);
  let now = await sizes();
  expect(now[0]).toBeCloseTo(width * 1.5, 0);
  expect(now[1]).toBeGreaterThan(height * 1.4);
  await expect(page.locator('#canvas-clipboard')).toBeInViewport({ ratio: 1 });
  await page.reload();
  await activate(bubble, hasTouch);
  now = await sizes();
  expect(now[0]).toBeCloseTo(width * 1.5, 0);
});

test('bubble shrinks to 10% and can still be opened and dragged', async ({ page, hasTouch, browserName }) => {
  const touch = hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  const bubble = page.locator('#btn-action-bubble');
  const panel = page.locator('#canvas-clipboard');
  const width = (await bubble.boundingBox()).width;
  await page.evaluate(() => document.getElementById('btn-bubble-settings').click());
  await expect(page.locator('#bubble-size')).toHaveAttribute('min', '10');
  for (const id of ['#bubble-size', '#bubble-transparency']) {
    const slider = page.locator(id);
    await slider.fill('37');
    await slider.press('ArrowRight');
    await expect(page.locator(id + '-value')).toHaveText('38%');
  }
  await page.locator('#bubble-transparency').fill('0');
  await page.locator('#bubble-size').fill('10');
  await expect(page.locator('#bubble-size-value')).toHaveText('10%');
  await activate(page.locator('#bubble-dialog [data-apply]'), hasTouch);
  await page.reload();
  await expect(bubble).toBeVisible();
  const box = await bubble.boundingBox();
  expect(box.width).toBeCloseTo(width * .1, 0);
  // Press beside the visible dot, inside its larger press area.
  const near = { x: box.x + box.width / 2 - 11, y: box.y + box.height / 2 };
  if (hasTouch) await page.touchscreen.tap(near.x, near.y);
  else await page.mouse.click(near.x, near.y);
  await expect(panel).toBeInViewport({ ratio: 1 });
  // The buttons shrink too, and are icons alone with a tooltip.
  expect((await panel.boundingBox()).width).toBeLessThan(25);
  await expect(panel.locator('.toolbar-btn span').first()).toBeHidden();
  await expect(panel.locator('.toolbar-btn svg').first()).toBeVisible();
  expect(await panel.locator('.toolbar-btn').evaluateAll(all => all.every(el => el.title))).toBe(true);
  await drawGesture(page, touch, [near, { x: near.x - 60, y: near.y - 80 }]);
  const moved = await bubble.boundingBox();
  expect(moved.x).toBeCloseTo(box.x - 60, 0);
  expect(moved.y).toBeCloseTo(box.y - 80, 0);
});

test('bubble transparency covers its buttons, survives a reload and can be cancelled', async ({ page, hasTouch }) => {
  const area = page.locator('.bubble-area');
  const set = async (value, button) => {
    await page.evaluate(() => document.getElementById('btn-bubble-settings').click());
    await page.locator('#bubble-transparency').fill(String(value));
    await expect(area).toHaveCSS('opacity', String(1 - value / 100));
    await activate(page.locator('#bubble-dialog ' + button), hasTouch);
  };
  await set(60, '[data-cancel]');
  await expect(area).toHaveCSS('opacity', '1');
  await set(60, '[data-apply]');
  await page.reload();
  await expect(area).toHaveCSS('opacity', '0.4');
  await expect(area.locator('#btn-action-bubble, #canvas-clipboard')).toHaveCount(2);
  await activate(page.locator('#btn-action-bubble'), hasTouch);
  await expect(page.locator('#canvas-clipboard')).toBeVisible();
});

test('bubble stays reachable beside or above an open editor', async ({ page, hasTouch }) => {
  await openRootEditor(page, hasTouch);
  const bubble = page.locator('#btn-action-bubble');
  await activate(bubble, hasTouch);
  await expect(page.locator('#canvas-clipboard')).toBeInViewport({ ratio: 1 });
  await activate(bubble, hasTouch);
  if (!hasTouch) {
    const box = await bubble.boundingBox();
    const drawer = await page.locator('#right-editor-panel').boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(drawer.x);
  }
});

async function downloadMap(page, hasTouch, format) {
  await activate(page.locator('#btn-export'), hasTouch);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    activate(page.locator(`#export-modal [data-format="${format}"]`), hasTouch)
  ]);
  expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`, 'i'));
  expect(await download.failure()).toBeNull();
  await expect(page.locator('#export-modal')).toBeHidden();
  return require('node:stream/consumers').buffer(await download.createReadStream());
}

test('links in nodes stay clickable at the same place in an exported PDF', async ({ page, hasTouch }) => {
  await page.evaluate(() => {
    const { app } = window;
    const { mindmap } = app;
    const link = (url, color, text) => `<a href="${url}"><span style="background-color:${color}">${text}</span></a>`;
    mindmap.updateNode(mindmap.root.id, { customWidth: 220, icon: '',
      text: 'Xem ' + link('https://example.com/a_(b)?q=1', '#ff00ff', 'một liên kết đủ dài để xuống nhiều dòng trong node') });
    mindmap.addChild(mindmap.root.id, '<table><tbody><tr><td>' + link('https://example.org/cell', '#00ffff', 'ô bảng') +
      '</td><td>không</td></tr></tbody></table>');
    mindmap.addChild(mindmap.root.id, '<a href="javascript:alert(1)">xấu</a>');
    app.renderMap();
  });
  await expect(page.locator('.mindmap-node a')).toHaveCount(2);
  await activate(page.locator('#btn-zoom-out'), hasTouch);

  const pdf = (await downloadMap(page, hasTouch, 'pdf')).toString('latin1');
  const [, pageWidth, pageHeight] = pdf.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/).map(Number);
  const areas = {};
  let lines = 0;
  for (const [, rect, url] of pdf.matchAll(/\/Subtype \/Link \/Rect \[([^\]]+)\].*?\/URI \((.*?)\) >>/g)) {
    const [left, bottom, right, top] = rect.split(' ').map(Number);
    const box = areas[url] ??= { left, right, top, bottom };
    box.left = Math.min(box.left, left);
    box.right = Math.max(box.right, right);
    box.top = Math.max(box.top, top);
    box.bottom = Math.min(box.bottom, bottom);
    if (url.includes('example.com')) lines++;
  }
  expect(Object.keys(areas).sort()).toEqual(['https://example.com/a_\\(b\\)?q=1', 'https://example.org/cell']);
  expect(lines).toBeGreaterThan(1);

  // The picture in the PDF is the PNG export. The coloured text must sit under its link.
  const png = await downloadMap(page, hasTouch, 'png');
  const painted = await page.evaluate(async base64 => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + base64;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const boxes = {};
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = data.subarray(i, i + 3);
      const key = r > 250 && g < 5 && b > 250 ? 'magenta' : r < 5 && g > 250 && b > 250 ? 'cyan' : null;
      if (!key) continue;
      const x = (i / 4) % canvas.width / canvas.width, y = Math.floor(i / 4 / canvas.width) / canvas.height;
      const box = boxes[key] ??= { left: x, right: x, top: y, bottom: y };
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y);
    }
    return boxes;
  }, png.toString('base64'));
  for (const [color, area] of [['magenta', areas['https://example.com/a_\\(b\\)?q=1']], ['cyan', areas['https://example.org/cell']]]) {
    expect(painted[color], color).toBeDefined();
    expect(Math.abs(painted[color].left * pageWidth - area.left), color).toBeLessThan(3);
    expect(Math.abs(painted[color].right * pageWidth - area.right), color).toBeLessThan(3);
    expect(Math.abs((1 - painted[color].top) * pageHeight - area.top), color).toBeLessThan(3);
    expect(Math.abs((1 - painted[color].bottom) * pageHeight - area.bottom), color).toBeLessThan(3);
  }
});

test('PNG, SVG and PDF preserve a resized node with math and mixed images at reduced zoom', async ({ page, hasTouch }) => {
  await page.evaluate(() => {
    const { mindmap } = window.app;
    const patch = color => {
      const canvas = document.createElement('canvas');
      canvas.width = 32;
      canvas.height = 16;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 32, 16);
      return canvas.toDataURL();
    };
    // Keep connectors distinct from the black node during pixel measurement.
    mindmap.globalLineStyle.color = '#64748b';
    // Only the last term is magenta. If the long equation is clipped, its pixels disappear.
    const equation = String.raw`\[\frac{a+b}{x^2}+P_1+P_2+P_3+P_4+P_5+P_6+\textcolor{#ff00ff}{P_7}\]`;
    mindmap.updateNode(mindmap.root.id, {
      customWidth: 240, customHeight: 300, color: '#000000', icon: '',
      text: `Điện<img style="width:48px;display:inline-block" src="${patch('#00ffff')}"> $x_i$<br>${equation}`,
      images: ['#f00', '#ff0', '#00f', '#0f0'].map(color => ({ src: patch(color), width: 32 }))
    });
  });
  const root = page.locator('.mindmap-node.root-node');
  await expect(root.locator('.katex-html .mfrac')).toHaveCount(1);
  await expect(root.locator('img')).toHaveCount(5);
  await expect(root).toHaveCSS('width', '240px');
  await expect(root).toHaveCSS('height', '300px');
  const zoom = page.locator('#zoom-level');
  const initial = parseInt(await zoom.textContent(), 10);
  await activate(page.locator('#btn-zoom-out'), hasTouch);
  await expect.poll(async () => parseInt(await zoom.textContent(), 10)).toBeLessThan(initial);

  const png = await downloadMap(page, hasTouch, 'png');
  const pixels = await page.evaluate(async base64 => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + base64;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const boxes = {};
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (data[i + 3] < 250) continue;
      let key;
      if (!r && !g && !b) key = 'node';
      else if (r < 16 && g > 240 && b < 16) key = 'fourth';
      else if (r < 16 && g > 240 && b > 240) key = 'inline';
      else if (r > 175 && g < 40 && b > 175) key = 'lastTerm';
      else continue;
      const x = (i / 4) % canvas.width, y = Math.floor(i / 4 / canvas.width);
      const box = boxes[key] ??= { left: x, right: x, top: y, bottom: y };
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y);
    }
    return boxes;
  }, png.toString('base64'));
  // Zoom changes the view only. A small map exports at twice its true CSS size.
  for (const [name, width, height] of [['node', 480, 600], ['fourth', 64, 32], ['inline', 96, 48]]) {
    const box = pixels[name];
    expect(box, name).toBeDefined();
    expect(Math.abs(box.right - box.left + 1 - width), name).toBeLessThanOrEqual(3);
    expect(Math.abs(box.bottom - box.top + 1 - height), name).toBeLessThanOrEqual(3);
  }
  for (const name of ['fourth', 'inline', 'lastTerm']) {
    const box = pixels[name];
    expect(box, name).toBeDefined();
    expect(box.left).toBeGreaterThan(pixels.node.left);
    expect(box.right).toBeLessThan(pixels.node.right);
    expect(box.top).toBeGreaterThan(pixels.node.top);
    expect(box.bottom).toBeLessThan(pixels.node.bottom);
  }
  expect(pixels.inline.top).toBeGreaterThan(pixels.fourth.bottom);

  const svg = await downloadMap(page, hasTouch, 'svg');
  const snapshot = await page.evaluate(text => {
    const xml = new DOMParser().parseFromString(text, 'image/svg+xml');
    return {
      root: xml.documentElement.localName,
      formulas: xml.querySelectorAll('.katex-html').length,
      photos: xml.querySelectorAll('img[src^="data:image/"]').length,
      controls: xml.querySelectorAll('.resize-handle,.img-resize-handle,.collapse-toggle').length
    };
  }, svg.toString('utf8'));
  expect(snapshot).toEqual({ root: 'svg', formulas: 2, photos: 5, controls: 0 });

  const pdf = (await downloadMap(page, hasTouch, 'pdf')).toString('latin1');
  expect(pdf).toMatch(/^%PDF-/);
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  expect(pdf).toMatch(/%%EOF\s*$/);
  await expect(root.locator('img')).toHaveCount(5);
  await expect(root.locator('.katex-html')).toHaveCount(2);
});

test('freehand drawing, erasing and undo are saved with the map', async ({ page, hasTouch, browserName }) => {
  const touch = hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  const drawing = page.locator('#btn-drawing');
  const tools = page.locator('#drawing-tools');
  await activate(drawing, hasTouch);
  await expect(tools).toBeInViewport();
  const strokes = page.locator('#svg-drawings [data-drawing-id]');
  const viewport = page.viewportSize();
  const x = Math.round(viewport.width * 0.36);
  const y = Math.round(viewport.height * 0.57);
  await drawGesture(page, touch, [{ x, y }, { x: x + 25, y: y - 12 }, { x: x + 65, y }]);
  await expect(strokes).toHaveCount(1);
  await expect(strokes.first()).toHaveAttribute('d', / Q /);

  const highlighter = tools.locator('[data-drawing-tool="highlighter"]');
  await activate(highlighter, hasTouch);
  await expect(highlighter).toHaveAttribute('aria-pressed', 'true');
  await tools.locator('#drawing-color').fill('#da760e');
  await tools.locator('#drawing-width').selectOption('14');
  await drawGesture(page, touch, [{ x, y: y + 52 }, { x: x + 65, y: y + 52 }]);
  await expect(strokes).toHaveCount(2);
  await expect(strokes.last()).toHaveAttribute('stroke', '#da760e');
  await expect(strokes.last()).toHaveAttribute('stroke-width', '14');
  await expect(strokes.last()).toHaveAttribute('stroke-opacity', '0.32');

  const eraser = tools.locator('[data-drawing-tool="eraser"]');
  await activate(eraser, hasTouch);
  await expect(eraser).toHaveAttribute('aria-pressed', 'true');
  await drawGesture(page, touch, [{ x: x + 22, y: y - 35 }, { x: x + 22, y: y + 12 }]);
  const cuts = page.locator('#svg-drawings mask path');
  await expect(strokes).toHaveCount(2);
  await expect(strokes.last()).toHaveAttribute('stroke', '#da760e');
  await expect(cuts).toHaveCount(1);
  await activate(page.locator('#btn-action-bubble'), hasTouch);
  await activate(page.locator('#btn-undo'), hasTouch);
  await expect(cuts).toHaveCount(0);
  await expect(strokes).toHaveCount(2);
  await activate(page.locator('#btn-redo'), hasTouch);
  await expect(cuts).toHaveCount(1);
  await activate(page.locator('#btn-action-bubble'), hasTouch);

  await activate(tools.locator('#btn-close-drawing'), hasTouch);
  await expect(tools).toBeHidden();
  await activate(page.locator('#btn-save-map'), hasTouch);
  await page.reload();
  await expect(strokes).toHaveCount(2);
  await expect(cuts).toHaveCount(1);
  await expect(strokes.last()).toHaveAttribute('stroke', '#da760e');
  await openRootEditor(page, hasTouch);
});

test('text boxes are typed, recolored, moved, erased and kept with the map', async ({ page, hasTouch, browserName }) => {
  const touch = hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  const tools = page.locator('#drawing-tools');
  const field = page.locator('.drawing-text-field');
  const texts = page.locator('#svg-drawings text');
  const tap = (x, y) => touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
  const saved = () => page.evaluate(() => window.app.mindmap.drawings);
  const textTool = tools.locator('[data-drawing-tool="text"]');
  const { width, height } = page.viewportSize();
  const x = Math.round(width * 0.2), y = Math.round(height * 0.66);
  await activate(page.locator('#btn-drawing'), hasTouch);
  await activate(textTool, hasTouch);
  await expect(tools.locator('#drawing-width')).toBeHidden();
  for (const id of ['#drawing-color', '#drawing-text-size', '#drawing-text-border']) await expect(tools.locator(id)).toBeInViewport({ ratio: 1 });

  await tap(x, y);
  await expect(field).toBeFocused();
  await page.keyboard.type('Ghi chú đỏ');
  await tools.locator('#drawing-color').fill('#e11d48');
  await expect(field).toHaveCSS('color', 'rgb(225, 29, 72)');
  await tools.locator('#drawing-text-size').selectOption('32');
  await expect(field).toHaveCSS('font-size', '32px');
  await expect(field).toHaveCSS('width', '384px');
  await expect(field).toBeFocused();

  // + and - change the size by 2 px while the box stays open, also to sizes that are not in the list.
  const size = tools.locator('#drawing-text-size');
  await activate(tools.locator('[data-drawing-action="enlarge-text"]'), hasTouch);
  await expect(field).toHaveCSS('font-size', '34px');
  await expect(size).toHaveValue('34');
  await expect(size.locator('option:checked')).toHaveText('34 px');
  await expect(field).toBeFocused();
  await activate(tools.locator('[data-drawing-action="shrink-text"]'), hasTouch);
  await expect(size).toHaveValue('32');
  await expect(size.locator('option')).toHaveCount(16);
  await expect(field).toHaveCSS('width', '384px');
  await tap(x, y - 90);
  await expect(field).toHaveCount(0);
  await expect(texts).toHaveText('Ghi chú đỏ');
  await expect(texts).toHaveAttribute('fill', '#e11d48');
  await expect(texts).toHaveAttribute('font-size', '32');
  expect(await saved()).toHaveLength(1);

  // A tap opens the same box again; a drag moves it without opening it.
  await tap(x + 10, y);
  await expect(field).toHaveValue('Ghi chú đỏ');
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await page.keyboard.press('Escape');
  await expect(texts).toHaveText('Ghi chú đỏ!');
  await expect(tools).toBeVisible();
  const before = (await saved())[0].points[0];
  await drawGesture(page, touch, [{ x: x + 10, y }, { x: x + 20, y: y - 20 }, { x: x + 30, y: y - 40 }]);
  await expect(field).toHaveCount(0);
  const scale = await page.evaluate(() => window.app.canvas.scale);
  const after = (await saved())[0].points[0];
  expect(after[0] - before[0]).toBeCloseTo(20 / scale, 0);
  expect(after[1] - before[1]).toBeCloseTo(-40 / scale, 0);

  await activate(tools.locator('#btn-close-drawing'), hasTouch);
  await activate(page.locator('#btn-save-map'), hasTouch);
  await page.reload();
  await expect(texts).toHaveText('Ghi chú đỏ!');
  await expect(texts).toHaveAttribute('font-size', '32');

  // The eraser takes a touched box away as a whole.
  await activate(page.locator('#btn-drawing'), hasTouch);
  await activate(tools.locator('[data-drawing-tool="eraser"]'), hasTouch);
  const box = await texts.boundingBox();
  const middle = box.y + box.height / 2;
  await drawGesture(page, touch, [{ x: box.x + 12, y: middle }, { x: box.x + 16, y: middle }]);
  await expect(texts).toHaveCount(0);
  expect(await saved()).toEqual([]);

  // An empty box leaves nothing behind.
  await activate(textTool, hasTouch);
  await tap(x, y);
  await expect(field).toBeFocused();
  await activate(textTool, hasTouch);
  await expect(field).toHaveCount(0);
  expect(await saved()).toEqual([]);
});

test('a text box has a dotted border by default, which can be changed or removed', async ({ page, hasTouch }) => {
  const tools = page.locator('#drawing-tools');
  const field = page.locator('.drawing-text-field');
  const frame = page.locator('#svg-drawings g[data-drawing-id] rect');
  const border = tools.locator('#drawing-text-border');
  const { width, height } = page.viewportSize();
  const x = Math.round(width * 0.2), y = Math.round(height * 0.66);
  const tap = (x, y) => hasTouch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
  await activate(page.locator('#btn-drawing'), hasTouch);
  await activate(tools.locator('[data-drawing-tool="text"]'), hasTouch);
  await expect(border).toHaveValue('dotted');
  await tap(x, y);
  await page.keyboard.type('Viền');
  // The place is read in one step, because typing redraws the border.
  const shape = selector => page.evaluate(selector => {
    const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
    return [x, y, width, height];
  }, selector);
  const typed = page.locator('.drawing-text-outline rect');
  await expect(typed).toHaveAttribute('stroke-dasharray', /^0 6\.[34]/);
  const whileTyping = await shape('.drawing-text-outline rect');
  await page.keyboard.press('Escape');
  await expect(frame).toHaveAttribute('stroke-dasharray', /^0 6\.[34]/);
  // The border is as thick as the letters: 0.08 of their size.
  await expect(frame).toHaveAttribute('stroke-width', '1.6');
  await expect(frame).toHaveAttribute('rx', '6');
  // The border stays where it was while typing.
  const drawn = await shape('#svg-drawings g[data-drawing-id] rect');
  whileTyping.forEach((value, index) => expect(Math.abs(value - drawn[index])).toBeLessThan(1));

  for (const [value, dashes] of [['dashed', /^4\.8\d* 3\.[12]/], ['solid', /^$/], ['none', null]]) {
    await tap(x + 5, y);
    await expect(field).toBeFocused();
    await border.selectOption(value);
    await expect(field).toBeFocused();
    await page.keyboard.press('Escape');
    if (!dashes) await expect(frame).toHaveCount(0);
    else expect(await frame.getAttribute('stroke-dasharray') || '').toMatch(dashes);
  }
  // The grip sets the width.
  await tap(x + 5, y);
  const touch = hasTouch ? await page.context().newCDPSession(page) : null;
  const grip = await page.locator('.drawing-text-handle').boundingBox();
  const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await drawGesture(page, touch, [from, { x: from.x - 50, y: from.y }, { x: from.x - 100, y: from.y }]);
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  const { drawings, scale } = await page.evaluate(() => ({ drawings: window.app.mindmap.drawings, scale: window.app.canvas.scale }));
  expect(Math.abs(drawings[0].width - (240 - 100 / scale))).toBeLessThan(2);
  await expect(page.locator('#svg-drawings text')).toHaveText('Viền');
  expect(await page.evaluate(() => window.app.mindmap.drawings.map(drawing => drawing.border))).toEqual(['none']);
});

test('the smallest drawn text keeps its size and can still be pressed', async ({ page, hasTouch }) => {
  const tools = page.locator('#drawing-tools');
  const field = page.locator('.drawing-text-field');
  const text = page.locator('#svg-drawings text');
  const { width, height } = page.viewportSize();
  const x = Math.round(width * 0.2), y = Math.round(height * 0.66);
  const tap = (x, y) => hasTouch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
  await activate(page.locator('#btn-drawing'), hasTouch);
  await activate(tools.locator('[data-drawing-tool="text"]'), hasTouch);
  await tools.locator('#drawing-text-size').selectOption('2');
  await tap(x, y);
  await page.keyboard.type('Chữ rất nhỏ');
  await expect(field).toHaveCSS('font-size', '2px');
  await page.keyboard.press('Escape');
  await expect(text).toHaveAttribute('font-size', '2');
  const scale = await page.evaluate(() => window.app.canvas.scale);
  expect((await text.boundingBox()).height / scale).toBeLessThan(5);
  // A press a few pixels off the letters still opens them.
  await tap(x + 5, y + 7);
  await expect(field).toHaveValue('Chữ rất nhỏ');
  await expect(tools.locator('#drawing-text-size')).toHaveValue('2');
  await page.keyboard.press('Escape');
  // The map zooms in to ten times its size, where this text is easy to read.
  await page.evaluate(([x, y]) => window.app.canvas.zoomAtPoint(99, x, y), [x, y]);
  await expect(page.locator('#zoom-level')).toHaveText('1000%');
  expect((await text.boundingBox()).height).toBeGreaterThan(18);
});

test('drawn text wraps as it was typed and shows in node pictures and exports', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { makeDrawingImage, imageDrawing } = await import('/js/drawing_svg.js');
    const { textLines } = await import('/js/drawing_geometry.js');
    const { renderMapToCanvas, createMapSVG } = await import('/js/map_snapshot.js');
    const canvasEl = document.querySelector('#canvas-transform');
    const left = Math.min(...Array.from(canvasEl.querySelectorAll('.mindmap-node'), el => parseFloat(el.style.left))) - 400;
    const text = { id: 'note', tool: 'text', color: '#ff0000', size: 32, width: 240, points: [[left, 0]],
      text: 'Một câu tiếng Việt đủ dài để xuống dòng <b>&\n\nWWWWWWWWWWWWWWWWWWWWWW' };
    const reds = canvas => {
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60 && data[i + 3] > 200) count++;
      return count;
    };
    const image = makeDrawingImage([text]);
    await image.decode();
    const picture = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
    picture.getContext('2d').drawImage(image, 0, 0);
    window.app.mindmap.setDrawings([text]);
    await new Promise(requestAnimationFrame);
    const options = { canvasEl, svgEl: document.querySelector('#svg-connectors'), scale: 1, background: '#ffffff' };
    const { bounds } = await createMapSVG(options);
    const drawing = window.app.drawing;
    drawing.setActive(true);
    drawing.selectTool('text');
    drawing.text.open(drawing.strokes[0]);
    const typedLines = drawing.text.box.field.scrollHeight / (32 * 1.3);
    drawing.setActive(false);
    return { kept: imageDrawing(image)[0].text === text.text, picture: reds(picture), left: bounds.x <= left,
      map: reds(await renderMapToCanvas(options)), typedLines, lines: textLines(text).length };
  });
  expect(result.kept).toBe(true);
  expect(result.left).toBe(true);
  expect(result.picture).toBeGreaterThan(100);
  expect(result.map).toBeGreaterThan(100);
  expect(result.lines).toBeGreaterThan(5);
  expect(result.typedLines).toBeCloseTo(result.lines, 0);
});

// Paste plain pictures of one color each, as Ctrl+V does.
async function pastePictures(page, ...pictures) {
  await page.evaluate(async pictures => {
    const clipboardData = new DataTransfer();
    for (const [color, width, height] of pictures) {
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, width, height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      clipboardData.items.add(new File([blob], 'picture.png', { type: 'image/png' }));
    }
    document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, pictures);
}

test('pictures pasted while drawing are moved, resized, given a level and deleted', async ({ page, hasTouch, browserName }) => {
  const touch = hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  const tools = page.locator('#drawing-tools');
  const images = page.locator('#svg-drawings image');
  const frame = page.locator('#drawing-surface .drawing-image-frame');
  const level = tools.locator('#drawing-image-level');
  const saved = () => page.evaluate(() => window.app.mindmap.drawings.filter(stroke => stroke.tool === 'image'));
  const nodeCount = await page.locator('.mindmap-node').count();
  const middle = async locator => {
    const box = await locator.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  await activate(page.locator('#btn-drawing'), hasTouch);
  await expect(level).toBeHidden();
  await pastePictures(page, ['#ff0000', 120, 80]);
  await expect(images).toHaveCount(1);
  await expect(page.locator('#right-editor-panel')).not.toHaveClass(/\bopen\b/);
  await expect(tools.locator('[data-drawing-tool="image"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(level).toHaveValue('5');
  await expect(level.locator('option')).toHaveCount(10);
  await expect(level).toBeInViewport();
  await expect(frame).toBeVisible();
  await activate(page.locator('#drawing-tools [data-drawing-tool="image"]'), hasTouch);

  // Drag it, then pull its lower right corner. The shape and the upper left corner stay.
  const from = await middle(images);
  await drawGesture(page, touch, [from, { x: from.x + 10, y: from.y + 20 }, { x: from.x + 20, y: from.y + 60 }]);
  const moved = await middle(images);
  expect(Math.abs(moved.x - from.x - 20)).toBeLessThan(1.5);
  expect(Math.abs(moved.y - from.y - 60)).toBeLessThan(1.5);
  const before = await images.boundingBox();
  const corner = await middle(frame.locator('[data-corner="2"]'));
  await drawGesture(page, touch, [corner, { x: corner.x + 10, y: corner.y + 5 }, { x: corner.x + 30, y: corner.y + 20 }]);
  const after = await images.boundingBox();
  expect(after.width).toBeGreaterThan(before.width + 20);
  expect(after.width / after.height).toBeCloseTo(1.5, 1);
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);

  // A second picture lies on top until its level is lowered.
  await pastePictures(page, ['#0000ff', 60, 60]);
  await expect(images).toHaveCount(2);
  const fills = () => images.evaluateAll(all => all.map(image => Math.round(image.width.baseVal.value / image.height.baseVal.value * 10)));
  expect(await fills()).toEqual([15, 10]);
  await level.selectOption('10');
  await expect.poll(fills).toEqual([10, 15]);
  await level.selectOption('1');
  await expect.poll(fills).toEqual([15, 10]);
  await page.keyboard.press('Control+z');
  await expect.poll(fills).toEqual([10, 15]);
  await page.keyboard.press('Control+y');
  await expect.poll(fills).toEqual([15, 10]);
  expect((await saved()).map(image => image.level)).toEqual([5, 1]);

  // Ink goes over the pictures and the eraser leaves them whole.
  const place = await middle(images.first());
  await activate(tools.locator('[data-drawing-tool="pen"]'), hasTouch);
  await expect(frame).toBeHidden();
  await drawGesture(page, touch, [{ x: place.x - 20, y: place.y }, place, { x: place.x + 20, y: place.y }]);
  expect(await page.locator('#svg-drawings').evaluate(svg => {
    const image = [...svg.querySelectorAll('image')].at(-1);
    return Boolean(image.compareDocumentPosition(svg.querySelector('path[data-drawing-id]')) & Node.DOCUMENT_POSITION_FOLLOWING);
  })).toBe(true);
  await activate(tools.locator('[data-drawing-tool="eraser"]'), hasTouch);
  await drawGesture(page, touch, [{ x: place.x - 30, y: place.y }, place, { x: place.x + 30, y: place.y }]);
  await expect(page.locator('#svg-drawings path[data-drawing-id]')).toHaveCount(0);
  await expect(images).toHaveCount(2);

  // Delete takes the selected picture, and never a node, however often it is pressed.
  await activate(tools.locator('[data-drawing-tool="image"]'), hasTouch);
  const top = await middle(images.last());
  if (touch) await page.touchscreen.tap(top.x, top.y);
  else await page.mouse.click(top.x, top.y);
  await expect(level).toHaveValue('1');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Delete');
  await expect(images).toHaveCount(1);
  await expect(page.locator('.mindmap-node')).toHaveCount(nodeCount);

  await activate(tools.locator('#btn-close-drawing'), hasTouch);
  await expect(frame).toBeHidden();
  await activate(page.locator('#btn-save-map'), hasTouch);
  const kept = await saved();
  await page.reload();
  await expect(images).toHaveCount(1);
  expect(await saved()).toEqual(kept);
});

test('holding Ctrl selects several pictures and text boxes, by mouse or finger', async ({ page, hasTouch, browserName }) => {
  test.skip(hasTouch && browserName !== 'chromium', 'Uses the Chromium touchscreen input session.');
  const touch = hasTouch ? await page.context().newCDPSession(page) : null;
  const tools = page.locator('#drawing-tools');
  const field = page.locator('.drawing-text-field');
  const frames = page.locator('.drawing-selected-frame');
  const bin = tools.locator('[data-drawing-action="delete-selected"]');
  const nodeCount = await page.locator('.mindmap-node').count();
  const text = (id, x, y, more) => ({ id, tool: 'text', color: '#112233', size: 20, border: 'none', text: id, width: 90, points: [[x, y]], ...more });
  const image = (id, x, y, level) => ({ id, tool: 'image', color: '#000000', width: 60, height: 40, level, points: [[x, y]] });
  await activate(page.locator('#btn-drawing'), hasTouch);
  await page.evaluate(strokes => {
    const { canvas, drawing } = window.app;
    const src = Object.assign(document.createElement('canvas'), { width: 60, height: 40 }).toDataURL('image/png');
    drawing.onCommit(strokes.map(stroke => stroke.tool === 'image' ? { ...stroke, src } : stroke));
    canvas.scale = 1;
    canvas.centerOnPoint(0, 0);
  }, [image('A', -130, 60, 5), image('B', -30, 60, 5), image('C', 70, 60, 7),
    text('T1', -130, 130), text('T2', -20, 130, { size: 24 }), text('T3', -130, 175)]);
  await expect(page.locator('#svg-drawings image')).toHaveCount(3);

  const middle = async id => {
    const box = await page.locator(`#svg-drawings [data-drawing-id="${id}"]`).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const press = async (id, { ctrl = true, move = [0, 0] } = {}) => {
    const from = await middle(id);
    const to = { x: from.x + move[0], y: from.y + move[1] };
    if (touch) {
      const modifiers = ctrl ? 2 : 0;
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from], modifiers });
      if (move.some(Boolean)) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to], modifiers });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], modifiers });
      // The browser may send mouse events after the tap. They must not undo the choice.
      await page.waitForTimeout(350);
      return;
    }
    if (ctrl) await page.keyboard.down('Control');
    await drawGesture(page, null, [from, to]);
    if (ctrl) await page.keyboard.up('Control');
  };
  const picked = () => page.evaluate(() => [...window.app.drawing.selection.ids].sort().join(' '));
  const saved = () => page.evaluate(() => Object.fromEntries(window.app.mindmap.drawings.map(stroke => [stroke.id, stroke])));
  const moves = (before, after) => Object.keys(before).filter(id => String(before[id].points) !== String(after[id].points)).join(' ');

  // Pictures: add, take out, set the level of all, and move them together as one undo step.
  await activate(tools.locator('[data-drawing-tool="image"]'), hasTouch);
  await press('A', { ctrl: false });
  await expect(page.locator('#drawing-surface .drawing-image-frame')).toBeVisible();
  await press('B');
  await press('C');
  expect(await picked()).toBe('A B C');
  await expect(frames).toHaveCount(3);
  await expect(page.locator('#drawing-surface .drawing-image-frame')).toBeHidden();
  await expect(tools.locator('#drawing-image-level')).toHaveValue('');
  await press('C');
  expect(await picked()).toBe('A B');
  await tools.locator('#drawing-image-level').selectOption('2');
  let now = await saved();
  expect([now.A.level, now.B.level, now.C.level]).toEqual([2, 2, 7]);
  const before = now;
  await press('B', { ctrl: false, move: [15, -20] });
  now = await saved();
  expect(moves(before, now)).toBe('A B');
  for (const id of ['A', 'B']) {
    expect(now[id].points[0][0] - before[id].points[0][0]).toBeCloseTo(15, 0);
    expect(now[id].points[0][1] - before[id].points[0][1]).toBeCloseTo(-20, 0);
  }
  await page.keyboard.press('Control+z');
  expect(moves(before, await saved())).toBe('');
  expect(await picked()).toBe('A B');

  // Each press of + or - changes the width of every selected picture by 10 px, around its middle.
  const grow = tools.locator('[data-drawing-action="enlarge-image"]');
  const shrink = tools.locator('[data-drawing-action="shrink-image"]');
  const sizes = async () => Object.values(await saved()).filter(s => s.tool === 'image').map(s => [s.id, ...[s.width, s.height].map(side => Math.round(side * 10) / 10)].join(' '));
  await activate(grow, hasTouch);
  await activate(grow, hasTouch);
  expect(await sizes()).toEqual(['A 80 53.3', 'B 80 53.3', 'C 60 40']);
  await expect(tools.locator('.drawing-image-size')).toHaveText('80 px');
  const [left, top] = (await saved()).A.points[0];
  expect(left).toBeCloseTo(-140, 1);
  expect(top).toBeCloseTo(60 - 20 / 3, 1);
  await activate(shrink, hasTouch);
  expect(await sizes()).toEqual(['A 70 46.7', 'B 70 46.7', 'C 60 40']);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  expect(await sizes()).toEqual(['A 60 40', 'B 60 40', 'C 60 40']);
  for (let i = 0; i < 9; i++) await activate(shrink, hasTouch);
  expect(await sizes()).toEqual(['A 12 8', 'B 12 8', 'C 60 40']);
  await page.evaluate(strokes => window.app.drawing.onCommit(strokes), Object.values(before));
  expect(await picked()).toBe('A B');

  // A text box may join them. Delete takes what is selected and nothing else.
  await press('T3');
  expect(await picked()).toBe('A B T3');
  await page.keyboard.press('Delete');
  expect(Object.keys(await saved()).sort()).toEqual(['C', 'T1', 'T2']);
  await page.keyboard.press('Control+z');
  expect(Object.keys(await saved())).toHaveLength(6);

  // Text: the box being typed in counts as selected once another is added.
  await activate(tools.locator('[data-drawing-tool="text"]'), hasTouch);
  await expect(bin).toBeHidden();
  await press('T1', { ctrl: false });
  await expect(field).toHaveValue('T1');
  await press('T2');
  await expect(field).toHaveCount(0);
  expect(await picked()).toBe('T1 T2');
  await expect(tools.locator('#drawing-text-size')).toHaveValue('');
  await tools.locator('#drawing-text-size').selectOption('32');
  await tools.locator('#drawing-color').fill('#e11d48');
  await expect.poll(async () => Object.values(await saved()).filter(s => s.tool === 'text').map(s => s.id + s.size + s.color).sort())
    .toEqual(['T132#e11d48', 'T232#e11d48', 'T320#112233']);
  expect(await picked()).toBe('T1 T2');
  // + and - keep the difference between boxes of different sizes.
  const fontSizes = async () => Object.values(await saved()).filter(s => s.tool === 'text').map(s => s.id + ' ' + s.size);
  await press('T3');
  await activate(tools.locator('[data-drawing-action="enlarge-text"]'), hasTouch);
  expect(await fontSizes()).toEqual(['T1 34', 'T2 34', 'T3 22']);
  for (let i = 0; i < 2; i++) await activate(tools.locator('[data-drawing-action="shrink-text"]'), hasTouch);
  expect(await fontSizes()).toEqual(['T1 30', 'T2 30', 'T3 18']);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  expect(await fontSizes()).toEqual(['T1 32', 'T2 32', 'T3 20']);
  await press('T3');
  expect(await picked()).toBe('T1 T2');
  const placed = await saved();
  await press('T3', { move: [20, 20] });
  expect(await picked()).toBe('T1 T2 T3');
  expect(moves(placed, await saved())).toBe('T1 T2 T3');

  // A press on an empty place ends the selection and opens no box.
  const empty = await middle('A');
  await drawGesture(page, touch, [{ x: empty.x, y: empty.y - 50 }]);
  expect(await picked()).toBe('');
  await expect(frames).toHaveCount(0);
  await expect(field).toHaveCount(0);
  await press('T1');
  await press('T2');
  await activate(bin, hasTouch);
  expect(Object.keys(await saved()).sort()).toEqual(['A', 'B', 'C', 'T3']);
  await expect(bin).toBeHidden();
  await expect(page.locator('.mindmap-node')).toHaveCount(nodeCount);
});

test('pressing one place again reaches the picture below', async ({ page, hasTouch }) => {
  const level = page.locator('#drawing-image-level');
  await activate(page.locator('#btn-drawing'), hasTouch);
  await pastePictures(page, ['#ff0000', 120, 80]);
  await expect(page.locator('#svg-drawings image')).toHaveCount(1);
  await level.selectOption('4');
  await pastePictures(page, ['#0000ff', 60, 60]);
  await expect(page.locator('#svg-drawings image')).toHaveCount(2);
  await level.selectOption('2');
  const box = await page.locator('#svg-drawings image').last().boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  for (const value of ['4', '2', '4']) {
    if (hasTouch) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    await expect(level).toHaveValue(value);
  }
});

test('pictures in a drawing show under text and ink in node pictures and exports', async ({ page, hasTouch }) => {
  await openRootEditor(page, hasTouch);
  await revealEditorFormatting(page);
  await activate(page.locator('#right-fmt-drawing-btn'), hasTouch);
  await pastePictures(page, ['#ff0000', 200, 100]);
  await expect(page.locator('#svg-node-drawing image')).toHaveCount(1);
  await expect(page.locator('#node-drawing-image-level')).toBeVisible();
  await expect(page.locator('#svg-drawings image')).toHaveCount(0);
  const colors = await page.evaluate(async () => {
    const { makeDrawingImage, imageDrawing } = await import('/js/drawing_svg.js');
    const { renderMapToCanvas } = await import('/js/map_snapshot.js');
    const canvasEl = document.querySelector('#canvas-transform');
    const left = Math.min(...Array.from(canvasEl.querySelectorAll('.mindmap-node'), el => parseFloat(el.style.left))) - 500;
    const red = document.querySelector('#svg-node-drawing image').getAttribute('href');
    const image = { id: 'pic', tool: 'image', color: '#000000', width: 200, height: 100, level: 5, src: red, points: [[left, 0]] };
    const line = { id: 'line', tool: 'pen', color: '#00ff00', width: 20, points: [[left + 40, 50], [left + 160, 50]] };
    const text = { id: 'text', tool: 'text', color: '#0000ff', width: 180, size: 32, points: [[left + 5, 5]], text: 'MMMM' };
    const count = canvas => {
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      const found = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) for (const c of [0, 1, 2]) {
        if (data[i + c] > 200 && data[i + (c + 1) % 3] < 60 && data[i + (c + 2) % 3] < 60 && data[i + 3] > 200) found[c]++;
      }
      return found;
    };
    const picture = makeDrawingImage([line, text, image]);
    await picture.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: picture.naturalWidth, height: picture.naturalHeight });
    canvas.getContext('2d').drawImage(picture, 0, 0);
    window.app.mindmap.setDrawings([line, text, image]);
    await new Promise(requestAnimationFrame);
    const map = await renderMapToCanvas({ canvasEl, svgEl: document.querySelector('#svg-connectors'), scale: 1, background: '#ffffff' });
    return { kept: imageDrawing(picture).length, picture: count(canvas), map: count(map) };
  });
  expect(colors.kept).toBe(3);
  for (const found of [...colors.picture, ...colors.map]) expect(found).toBeGreaterThan(200);

  await activate(page.locator('#btn-apply-node-drawing'), hasTouch);
  await expect(page.locator('#right-editor-content img[data-mindflow-drawing]')).toHaveCount(1);
});

test('pasting a branch on the opposite side preserves its internal layout after reload', async ({ page, hasTouch }) => {
  const ids = await page.evaluate(() => {
    const map = window.app.mindmap;
    const [source, target] = map.root.children;
    map.updateNode(target.id, { side: 'left' });
    const above = map.addChild(source.id, 'Moved above');
    map.setNodePosition(above.id, -40, -140, 0, 0);
    const below = map.addChild(source.id, 'Legacy absolute position');
    map.setNodePosition(below.id, 620, 230);
    const leaf = map.addChild(above.id, 'Automatic position');
    map.selectNode(source.id);
    return { source: source.id, target: target.id, leaf: leaf.id };
  });
  const layoutOf = id => page.evaluate(rootId => {
    const layout = window.app.lastLayoutData;
    const root = layout.find(item => item.id === rootId);
    if (!root) return [];
    const branch = window.app.mindmap.getSubtree(rootId);
    return branch.map(node => {
      const position = layout.find(item => item.id === node.id);
      return [position.x - root.x, position.y - root.y];
    });
  }, id);
  await expect(page.locator(`[data-node-id="${ids.leaf}"].mindmap-node`)).toBeAttached();
  const original = await layoutOf(ids.source);
  expect(original[1]).toEqual([-40, -140]);
  await activate(page.locator('#btn-action-bubble'), hasTouch);
  await activate(page.locator('#btn-copy-branch'), hasTouch);
  await page.evaluate(id => window.app.mindmap.selectNode(id), ids.target);
  await activate(page.locator('#btn-paste-branch'), hasTouch);
  const pasted = await page.evaluate(id => window.app.mindmap.findNode(id).children[0].id, ids.target);
  await expect.poll(() => layoutOf(pasted)).toEqual(original);
  await activate(page.locator('#btn-save-map'), hasTouch);
  await page.reload();
  await expect(page.locator(`[data-node-id="${pasted}"].mindmap-node`)).toBeAttached();
  expect(await layoutOf(pasted)).toEqual(original);
});

test('a small cut leaves thick ink on either side, accepts new ink, and survives export', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { makeDrawingImage, imageDrawing } = await import('/js/drawing_svg.js');
    const { createMapSVG, renderMapToCanvas } = await import('/js/map_snapshot.js');
    const line = { id:'base', color:'#ff0000', tool:'pen', width:22, points:[[0,0],[120,0]] };
    const cut = { id:'erase', color:'#000000', tool:'eraser', width:8, points:[[30,0]] };
    const ops = [line, cut, { ...cut, id:'gap', width:20, points:[[60,-100],[60,100]] },
      { ...line, id:'new', width:5, color:'#00ff00', points:[[60,-7],[60,7]] },
      { ...cut, id:'last', width:12, points:[[100,-32],[100,32]] }];
    const image = makeDrawingImage(ops);
    await image.decode();
    const buffer = document.createElement('canvas');
    buffer.width = image.naturalWidth;
    buffer.height = image.naturalHeight;
    buffer.getContext('2d').drawImage(image,0,0);
    const sample = (canvas, x, y) => [[0,0],[30,0],[30,7],[54,0],[60,0],[67,0],[80,0],[100,0],[115,0]]
      .map(([dx,dy]) => Array.from(canvas.getContext('2d').getImageData(x+dx,y+dy,1,1).data));
    const restored = imageDrawing(image);
    const canvasEl = document.querySelector('#canvas-transform');
    const left = Math.min(...Array.from(canvasEl.querySelectorAll('.mindmap-node'), el => parseFloat(el.style.left))) - 260;
    window.app.mindmap.setDrawings(restored.map(s => ({ ...s, points:s.points.map(([x,y]) => [x+left,y]) })));
    await new Promise(requestAnimationFrame);
    const options = { canvasEl, svgEl: document.querySelector('#svg-connectors'), scale:1, background:'#ffffff' };
    const { bounds } = await createMapSVG(options);
    const raster = await renderMapToCanvas(options);
    return { inline:sample(buffer,19,19), snapshot:sample(raster,left-bounds.x,-bounds.y) };
  });
  const red = [255,0,0,255], green = [0,255,0,255];
  const expected = gap => [red,gap,red,gap,green,gap,red,gap,red];
  expect(result.inline).toEqual(expected([0,0,0,0]));
  expect(result.snapshot).toEqual(expected([255,255,255,255]));
});

test('canvas ink is visible outside a node and covered inside it on canvas and export', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const app = window.app;
    const canvas = document.querySelector('#canvas-transform');
    const connectors = document.querySelector('#svg-connectors');
    const node = canvas.querySelector('.root-node');
    const left = parseFloat(node.style.left);
    const top = parseFloat(node.style.top);
    const y = top + node.offsetHeight / 2;
    app.mindmap.setDrawings([{ id: 'overlap', tool: 'pen', color: '#ff0000', width: 12,
      points: [[left - 40, y], [left + node.offsetWidth / 2, y]] }]);
    await new Promise(requestAnimationFrame);
    const path = canvas.querySelector('#svg-drawings path');
    path.style.pointerEvents = 'stroke';
    const at = x => {
      const screen = new DOMPoint(x, y).matrixTransform(path.getScreenCTM());
      return document.elementsFromPoint(screen.x, screen.y).filter(el => el === path || el === node)[0];
    };
    const live = [at(left - 20) === path, at(left + 20) === node];
    path.style.removeProperty('pointer-events');

    const { renderMapToCanvas, Exporter } = await import('/js/export.js');
    const raster = await renderMapToCanvas({ canvasEl: canvas, svgEl: connectors, scale: 1 });
    const exporter = new Exporter();
    let svgOrder, bounds;
    exporter._downloadFile = markup => {
      const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
      const ink = doc.querySelector('.mindmap-drawings-layer');
      svgOrder = Boolean(ink.compareDocumentPosition(doc.querySelector('.mindmap-nodes-layer')) & Node.DOCUMENT_POSITION_FOLLOWING);
      bounds = doc.documentElement.viewBox.baseVal;
    };
    await exporter.exportVisual('svg', canvas, connectors, 'ink.svg');
    const sample = x => Array.from(raster.getContext('2d').getImageData(x - bounds.x, y - bounds.y, 1, 1).data);
    return { live, outside: sample(left - 20), inside: sample(left + 20), svgOrder };
  });
  expect(result.live).toEqual([true, true]);
  expect(result.outside).toEqual([255, 0, 0, 255]);
  expect(result.inside).not.toEqual(result.outside);
  expect(result.svgOrder).toBe(true);
});

test('a node drawing stays editable and follows node editor save and cancel', async ({ page, hasTouch, browserName }) => {
  const touch = hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  const modal = page.locator('#node-drawing-modal');
  const strokes = modal.locator('[data-drawing-id]');
  const field = page.locator('#right-editor-content');
  const preview = field.locator('img[data-mindflow-drawing]');
  const committed = page.locator('.root-node .node-text img[data-mindflow-drawing]');
  const openPad = async (edit = false) => {
    if (edit) {
      await activate(preview.first(), hasTouch);
      await activate(page.locator('#edit-inline-drawing'), hasTouch);
    } else {
      if (hasTouch) await revealEditorFormatting(page);
      await activate(page.locator('#right-fmt-drawing-btn'), hasTouch);
    }
    await expect(modal.getByRole('dialog')).toBeVisible();
    await modal.getByRole('dialog').evaluate(dialog => Promise.allSettled(dialog.getAnimations().map(animation => animation.finished)));
  };
  const drawOnPad = async fraction => {
    const rect = await modal.locator('#node-drawing-surface').boundingBox();
    const start = rect.x + rect.width * 0.2;
    const end = rect.x + rect.width * 0.7;
    const y = rect.y + rect.height * fraction;
    await drawGesture(page, touch, [{ x: start, y }, { x: end, y: y + 8 }]);
  };

  await openRootEditor(page, hasTouch);
  await openPad();
  await drawOnPad(0.3);
  await expect(strokes).toHaveCount(1);
  await activate(modal.locator('#btn-apply-node-drawing'), hasTouch);
  await expect(modal).toBeHidden();
  await expect(preview).toHaveCount(1);
  await expect(committed).toHaveCount(0);
  await activate(page.locator('#btn-apply-right-editor'), hasTouch);
  await expect(committed).toHaveCount(1);
  await expect(page.locator('#svg-drawings path')).toHaveCount(0);
  await expect(page.locator('.mindmap-node:not(.root-node) .node-drawing')).toHaveCount(0);

  await openRootEditor(page, hasTouch);
  await openPad(true);
  await expect(strokes).toHaveCount(1);
  await drawOnPad(0.65);
  await expect(strokes).toHaveCount(2);
  await activate(modal.locator('#btn-cancel-node-drawing'), hasTouch);
  await expect(preview).toHaveCount(1);
  await openPad(true);
  await drawOnPad(0.65);
  await activate(modal.locator('#btn-apply-node-drawing'), hasTouch);
  expect(await preview.evaluate(img => JSON.parse(img.dataset.mindflowDrawing).length)).toBe(2);
  await activate(page.locator('#btn-cancel-right-editor'), hasTouch);
  await expect(committed).toHaveCount(1);

  await activate(page.locator('#btn-save-map'), hasTouch);
  await page.reload();
  await expect(committed).toHaveCount(1);
  await openRootEditor(page, hasTouch);
  await openPad(true);
  await expect(strokes).toHaveCount(1);
});

test('a drawing takes less room once part of it is erased, and undo gives the room back', async ({ page, hasTouch, browserName }) => {
  const touch = hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  // In a node: two strokes, of which the far one is rubbed out in short movements.
  await openRootEditor(page, hasTouch);
  if (hasTouch) await revealEditorFormatting(page);
  await activate(page.locator('#right-fmt-drawing-btn'), hasTouch);
  const modal = page.locator('#node-drawing-modal');
  await expect(modal.getByRole('dialog')).toBeVisible();
  await modal.getByRole('dialog').evaluate(dialog => Promise.allSettled(dialog.getAnimations().map(animation => animation.finished)));
  const field = page.locator('#right-editor-content');
  const preview = field.locator('img[data-mindflow-drawing]');
  const pad = await modal.locator('#node-drawing-surface').boundingBox();
  const x = Math.round(pad.x + pad.width * 0.2);
  const far = Math.round(pad.x + pad.width * 0.8);
  const y = Math.round(pad.y + pad.height * 0.5);
  await drawGesture(page, touch, [{ x, y: y - 20 }, { x: x + Math.round(pad.width * 0.15), y: y + 20 }]);
  await drawGesture(page, touch, [{ x: far, y: y - 30 }, { x: far, y: y + 30 }]);
  await activate(modal.locator('#btn-apply-node-drawing'), hasTouch);
  const size = () => preview.evaluate(async image => {
    await image.decode();
    const [, , width] = atob(image.src.split(',')[1]).match(/viewBox="([^"]*)"/)[1].split(' ').map(Number);
    return { width: image.offsetWidth, scale: image.offsetWidth / width };
  });
  const before = await size();

  await activate(preview, hasTouch);
  await activate(page.locator('#edit-inline-drawing'), hasTouch);
  await modal.getByRole('dialog').evaluate(dialog => Promise.allSettled(dialog.getAnimations().map(animation => animation.finished)));
  await activate(modal.locator('[data-drawing-tool="eraser"]'), hasTouch);
  await modal.locator('#node-drawing-width').selectOption('32');
  const ink = await modal.locator('[data-drawing-id]').last().evaluate(path => path.getBoundingClientRect().toJSON());
  const middle = ink.x + ink.width / 2;
  await drawGesture(page, touch, [{ x: middle, y: ink.y - 10 }, { x: middle, y: ink.y + ink.height / 2 }]);
  await drawGesture(page, touch, [{ x: middle, y: ink.y + ink.height / 2 - 5 }, { x: middle, y: ink.bottom + 10 }]);
  await expect(modal.locator('[data-drawing-id]')).toHaveCount(1);
  await activate(modal.locator('#btn-apply-node-drawing'), hasTouch);
  const after = await size();
  expect(after.width).toBeLessThan(before.width / 2);
  expect(Math.abs(after.scale - before.scale)).toBeLessThan(before.scale * 0.1);
  await activate(page.locator('#btn-cancel-right-editor'), hasTouch);

  // On the map: Fit to View and exports no longer count the erased half, and undo counts it again.
  const room = () => page.evaluate(async () => {
    const { createMapSVG } = await import('/js/map_snapshot.js');
    const { bounds } = await createMapSVG({ canvasEl: document.querySelector('#canvas-transform'), svgEl: document.querySelector('#svg-connectors') });
    return { fit: Math.round(window.app.lastBounds.maxX), exported: Math.round(bounds.x + bounds.width) };
  });
  await page.evaluate(() => window.app.drawing.onCommit([{ id: 'line', tool: 'pen', color: '#ff0000', width: 4, points: [[0, 3000], [9000, 3000]] }]));
  const whole = await room();
  expect(whole.fit).toBe(9002);
  await page.evaluate(() => window.app.drawing.onCommit([...window.app.mindmap.drawings,
    { id: 'cut', tool: 'eraser', color: '#000000', width: 400, points: [[4000, 3000], [9000, 3000]] }]));
  const half = await room();
  expect(half.fit).toBeLessThan(3810);
  expect(whole.exported - half.exported).toBeGreaterThan(5000);
  await page.evaluate(() => window.app.undo());
  expect(await room()).toEqual(whole);
});

test('only the eraser goes up to 512 px, and it clears that much at any zoom', async ({ page, hasTouch, browserName }) => {
  const touch = hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  await activate(page.locator('#btn-drawing'), hasTouch);
  const tools = page.locator('#drawing-tools');
  const width = tools.locator('#drawing-width');
  const widths = () => width.locator('option').evaluateAll(options => options.map(option => Number(option.value)));
  const brush = [2, 4, 8, 14, 22, 32];
  expect(await widths()).toEqual(brush);
  await activate(tools.locator('[data-drawing-tool="eraser"]'), hasTouch);
  expect(await widths()).toEqual([...brush, 64, 128, 256, 512]);
  await expect(width).toHaveValue('22');
  await width.selectOption('512');
  await activate(tools.locator('[data-drawing-tool="pen"]'), hasTouch);
  expect(await widths()).toEqual(brush);
  await expect(width).toHaveValue('4');

  // At 5% zoom, 512 px on the screen are 10240 map units.
  await page.evaluate(() => {
    const { canvas, drawing } = window.app;
    canvas.scale = 0.05;
    canvas.applyTransform();
    drawing.onCommit([{ id: 'line', tool: 'pen', color: '#ff0000', width: 4, points: [[-20000, 0], [20000, 0]] }]);
  });
  await activate(tools.locator('[data-drawing-tool="eraser"]'), hasTouch);
  await expect(width).toHaveValue('512');
  const at = await page.locator('#svg-drawings').evaluate(layer => {
    const { x, y } = new DOMPoint(0, 0).matrixTransform(layer.getScreenCTM());
    return { x, y };
  });
  await drawGesture(page, touch, [at, { x: at.x + 1, y: at.y }]);
  const cut = await page.evaluate(() => window.app.mindmap.drawings.at(-1));
  expect(cut.tool).toBe('eraser');
  expect(cut.width).toBeCloseTo(10240, 1);
  await activate(tools.locator('#btn-close-drawing'), hasTouch);
  await activate(page.locator('#btn-save-map'), hasTouch);
  await page.reload();
  expect(await page.evaluate(() => window.app.mindmap.drawings.map(drawing => Math.round(drawing.width)))).toEqual([4, 10240]);
});

test('an existing node drawing can move from below the text into a sentence', async ({ page, hasTouch }) => {
  await page.evaluate(() => {
    const map = window.app.mindmap;
    map.updateNode(map.root.id, { text: 'Alpha Beta', drawing: [{
      id: 'old', points: [[0, 0], [20, 20]], color: '#113355', tool: 'pen', width: 3
    }] });
  });
  await expect(page.locator('.root-node .node-drawing')).toBeVisible();
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  await activate(field.locator('img'), hasTouch);
  await activate(page.locator('#move-editor-image'), hasTouch);
  const point = await field.evaluate(field => {
    const range = document.createRange();
    range.setStart(field.firstChild, 6);
    range.setEnd(field.firstChild, 7);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + 1, y: rect.top + rect.height / 2 };
  });
  if (hasTouch) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await expect.poll(() => field.evaluate(el => el.querySelector('img').previousSibling?.textContent)).toBe('Alpha ');
  await activate(page.locator('#btn-apply-right-editor'), hasTouch);
  await expect(page.locator('.root-node .node-text img')).toHaveCount(1);
  await expect(page.locator('.root-node .node-drawing')).toHaveCount(0);
  await activate(page.locator('#btn-save-map'), hasTouch);
  await page.reload();
  await expect(page.locator('.root-node .inline-image-frame')).toBeVisible();
  expect(await page.locator('.root-node .inline-image-frame').evaluate(el => [el.previousSibling.textContent, el.nextSibling.textContent])).toEqual(['Alpha ', 'Beta']);
});

test('the hand tool opens new drawing space on the map and inside a node', async ({ page, hasTouch, browserName }) => {
  const touch = hasTouch && browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  const drawAndPan = async (tools, surface, layer) => {
    const area = await surface.boundingBox();
    const y = area.y + area.height * 0.52;
    const start = { x: area.x + area.width * 0.23, y };
    const end = { x: area.x + area.width * 0.67, y: y + 5 };
    const strokes = layer.locator('path[data-drawing-id]');
    await drawGesture(page, touch, [start, end]);
    await expect(strokes).toHaveCount(1);
    const first = await strokes.first().getAttribute('d');
    await activate(tools.locator('[data-drawing-tool="pan"]'), hasTouch);
    for (let i = 0; i < 3; i++) await drawGesture(page, touch, [start, end]);
    await expect(strokes).toHaveCount(1);
    await activate(tools.locator('[data-drawing-tool="pen"]'), hasTouch);
    await drawGesture(page, touch, [start, end]);
    await expect(strokes).toHaveCount(2);
    expect(await strokes.first().getAttribute('d')).toBe(first);
    expect(await strokes.last().evaluate(p => p.getBBox().x)).toBeLessThan(
      await strokes.first().evaluate(p => p.getBBox().x) - area.width);
  };
  await activate(page.locator('#btn-drawing'), hasTouch);
  await drawAndPan(page.locator('#drawing-tools'), page.locator('#drawing-surface'), page.locator('#svg-drawings'));
  await activate(page.locator('#btn-close-drawing'), hasTouch);
  await page.evaluate(() => window.app.centerView());
  await openRootEditor(page, hasTouch);
  if (hasTouch) await revealEditorFormatting(page);
  await activate(page.locator('#right-fmt-drawing-btn'), hasTouch);
  const modal = page.locator('#node-drawing-modal');
  await modal.getByRole('dialog').evaluate(dialog => Promise.allSettled(dialog.getAnimations().map(animation => animation.finished)));
  await drawAndPan(modal, page.locator('#node-drawing-surface'), page.locator('#svg-node-drawing'));
  await activate(modal.locator('[data-drawing-action="fit"]'), hasTouch);
  await activate(page.locator('#btn-apply-node-drawing'), hasTouch);
  await activate(page.locator('#btn-apply-right-editor'), hasTouch);
  await activate(page.locator('#btn-save-map'), hasTouch);
  await page.reload();
  await expect(page.locator('#svg-drawings path[data-drawing-id]')).toHaveCount(2);
  const image = page.locator('.root-node img[data-mindflow-drawing]');
  await expect(image).toBeVisible();
  expect(await image.evaluate(img => JSON.parse(img.dataset.mindflowDrawing).length)).toBe(2);
});

test('a map round trip keeps editable ink alongside formulas and exports the full drawing bounds', async ({page}) => {
  const result = await page.evaluate(async () => {
    const { makeDrawingImage } = await import('/js/drawing_svg.js');
    const { createMapSVG } = await import('/js/map_snapshot.js');
    const app = window.app;
    const map = app.mindmap;
    const stroke = {id:'pen1', tool:'pen', color:'#ed7332', width:6, points:[[4,15],[14,2],[34,15]]};
    const text = 'Vẽ ' + makeDrawingImage([stroke]).outerHTML + ' $x_i$';
    map.updateNode(map.root.id, {text, customWidth:260});
    map.setDrawings([{...stroke, id:'dot', width:64, points:[[-300,-300]]}]);
    const restored = new map.constructor();
    const ok = restored.fromJSON(map.toJSON(true));
    const {svg,bounds} = await createMapSVG({
      canvasEl:document.querySelector('#canvas-transform'), svgEl:document.querySelector('#svg-connectors')
    });
    return {
      editable:ok && restored.root.text.includes('data-mindflow-drawing'),
      strokes:restored.drawings.length,
      ink:svg.querySelectorAll('.mindmap-drawings-layer path').length,
      inline:svg.querySelectorAll('img[src^="data:image/svg+xml"]').length,
      math:svg.querySelectorAll('.katex-html').length,
      uncropped:bounds.x < -332 && bounds.y < -332
    };
  });
  expect(result).toEqual({editable:true, strokes:1, ink:1, inline:1, math:1, uncropped:true});
});

test('mixed rich text keeps inline media and links when changing list type and reopening', async ({page}) => {
  const field = page.locator('#right-editor-content');
  await page.evaluate(() => window.app.startEditing(window.app.mindmap.root.id));
  await field.evaluate(async editor => {
    const {makeDrawingImage} = await import('/js/drawing_svg.js');
    const drawing = makeDrawingImage([{id:'ink',tool:'pen',color:'#facc15',width:4,points:[[1,3],[40,1]]}]);
    const image = new Image();
    image.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    editor.innerHTML = 'See <b>sd dsf</b>';
    editor.append(image,document.createElement('br'),drawing,' End');
    editor.focus();
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor.querySelector('b'));
    sel.removeAllRanges();
    sel.addRange(range);
    const paste = new Event('paste',{bubbles:true,cancelable:true});
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain','https://www.youtube.com/watch?v=8RqtckfBsyE&start=6');
    Object.defineProperty(paste,'clipboardData',{value:clipboardData});
    editor.dispatchEvent(paste);
    sel.selectAllChildren(editor);
    sel.collapseToEnd();
  });
  await page.locator('#right-fmt-more').click();
  await page.locator('#right-fmt-table').click();
  await expect(field.locator('table th').first()).toBeVisible();
  expect(await field.locator('table').evaluate(table => table.style.width)).toBe('1000px');
  await page.keyboard.type('Power');
  for (const type of ['bullet','numbered','numbered']) {
    await field.evaluate(editor => { editor.focus(); window.getSelection().selectAllChildren(editor); });
    await page.locator('#right-fmt-'+type+'-list').click();
    await expect(field.locator('img')).toHaveCount(2);
    await expect(field.locator('table th').first()).toHaveText('Power');
    await expect(field.locator('b a')).toHaveText('sd dsf');
    if (type === 'bullet') await expect(field).toContainText('•');
  }
  await page.locator('#btn-apply-right-editor').click();
  await expect(page.locator('.node-text table th').first()).toHaveText('Power');
  // The map shows the new table at its full width, not cut to the 720 px node limit.
  await expect.poll(() => page.locator('.node-text table').evaluate(table => table.offsetWidth)).toBe(1000);
  await expect(page.locator('.node-text a')).toHaveAttribute('href','https://www.youtube.com/watch?v=8RqtckfBsyE&start=6');
  await page.evaluate(() => window.app.startEditing(window.app.mindmap.root.id));
  await expect(field.locator('img[data-mindflow-drawing]')).toHaveCount(1);
  await expect(field.locator('table tr')).toHaveCount(3);
});

test('Enter creates a sibling, double-clicking an open note edits only that note', async ({page}) => {
  await page.getByText('Topic 1',{exact:true}).first().click();
  await page.keyboard.press('Enter');
  await expect(page.locator('.mindmap-node')).toHaveCount(5);
  await expect(page.locator('#right-editor-content')).toBeVisible();
  await expect(page.locator('#right-editor-content')).toHaveText('');
  await page.locator('#right-fmt-note').click();
  await page.locator('#note-text').fill('node note');
  await page.locator('#note-dialog [data-apply]').click();
  await page.locator('#btn-cancel-right-editor').click();
  await page.locator('.node-notes-badge').click();
  await page.locator('.node-notes-popover').dblclick();
  await expect(page.locator('#note-text')).toBeFocused();
  await expect(page.locator('#note-text')).toHaveValue('node note');
  await expect(page.locator('#right-editor-panel')).not.toHaveClass(/\bopen\b/);
});

test('spreadsheet cells paste inline, stay editable, and copy back as HTML and TSV', async ({page}) => {
  await page.evaluate(() => window.app.startEditing(window.app.mindmap.root.id));
  const field = page.locator('#right-editor-content');
  const table = field.locator('table');
  const cell = (r,c) => table.locator('tr').nth(r).locator('th,td').nth(c);
  const paste = async (plain,html) => field.evaluate((editor,{plain,html}) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain',plain);
    if (html) clipboardData.setData('text/html',html);
    const event = new Event('paste',{bubbles:true,cancelable:true});
    Object.defineProperty(event,'clipboardData',{value:clipboardData});
    editor.dispatchEvent(event);
    return event.defaultPrevented;
  },{plain,html});
  await field.evaluate(editor => {
    editor.focus();
    window.getSelection().selectAllChildren(editor);
    window.getSelection().collapseToEnd();
  });
  const data = 'Mã\tMW\tVị trí\r\n001\t72.5\tHà Nội\r\n002\t\t"Vũng Tàu\nTrạm 1"\r\n';
  expect(await paste(data)).toBe(true);
  await expect(table).toHaveCount(1);
  await expect(table.locator('tr')).toHaveCount(3);
  await expect(cell(2,1)).toBeEmpty();
  await expect(cell(2,2)).toHaveText('Vũng Tàu\nTrạm 1');
  await cell(1,1).click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('96.45');
  await page.keyboard.press('Tab');
  await expect(cell(1,2)).toHaveAttribute('data-editor-cell','');
  await page.keyboard.press('Enter');
  await expect(cell(2,2)).toHaveAttribute('data-editor-cell','');
  const output = await field.evaluate(editor => {
    const clipboardData = new DataTransfer();
    const event = new Event('copy',{bubbles:true,cancelable:true});
    Object.defineProperty(event,'clipboardData',{value:clipboardData});
    const rows = editor.querySelector('table').rows;
    const range = document.createRange();
    range.setStart(rows[1].cells[0],0);
    range.setEnd(rows[2].cells[2],1);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    editor.dispatchEvent(event);
    return [clipboardData.getData('text/plain'),clipboardData.getData('text/html')];
  });
  expect(output[0].replace(/\r\n/g,'\n')).toBe('001\t96.45\tHà Nội\n002\t\t"Vũng Tàu\nTrạm 1"\n');
  expect(output[1]).toContain('mso-data-placement:same-cell');
  await cell(2,2).click();
  expect(await paste('a\tb\nc\t\n','<table><tr><td onclick="bad()">a<br>1</td><td>b</td></tr><tr><td colspan=2>c</td></tr></table>')).toBe(true);
  await expect(table.locator('td')).toHaveCount(16);
  await expect(cell(2,2)).toHaveText('a\n1');
  await expect(cell(3,2)).toHaveText('c');
  await expect(table.locator('[onclick]')).toHaveCount(0);
  await expect(cell(1,1)).toHaveText('96.45');
  await page.evaluate(() => window.app.undoRightEditor());
  await expect(table.locator('td')).toHaveCount(9);
  await page.evaluate(() => window.app.redoRightEditor());
  await expect(table.locator('td')).toHaveCount(16);
  await page.locator('#btn-apply-right-editor').click();
  await expect(page.locator('.node-text table')).toHaveAttribute('contenteditable','false');
  await page.evaluate(() => window.app.startEditing(window.app.mindmap.root.id));
  await expect(cell(1,1)).toHaveText('96.45');
  expect(await cell(3,2).evaluate(el=>el.isContentEditable)).toBe(true);
});

test('alignment buttons align text inside table cells and survive saving, header changes and copying', async ({ page, hasTouch }) => {
  await page.evaluate(() => {
    const { app } = window;
    app.mindmap.updateNode(app.mindmap.root.id, { text: 'Trước<br><table class="mf-table" style="width: 300px;"><tbody>' +
      '<tr><td>một hai</td><td></td><td>ba</td></tr><tr><td>bốn</td><td>năm</td><td>sáu</td></tr></tbody></table><br>Sau' });
    app.startEditing(app.mindmap.root.id);
  });
  const field = page.locator('#right-editor-content');
  const press = async alignment => {
    if (hasTouch) await revealEditorFormatting(page);
    await activate(page.locator(`#right-fmt-align-${alignment}`), hasTouch);
  };
  const aligned = (root = field) => root.locator('table :is(th,td)').evaluateAll(cells => cells.map(cell => getComputedStyle(cell).textAlign));

  await selectEditorText(field, 'hai');
  for (const alignment of ['center', 'right', 'left', 'center']) {
    await press(alignment);
    expect(await aligned()).toEqual([alignment, 'left', 'left', 'left', 'left', 'left']);
    expect(await page.evaluate(() => getSelection().toString())).toBe('hai');
  }
  // The table and the text around it stay where they were.
  await expect(field.locator('div')).toHaveCount(0);

  // A selection across cells is a rectangle, and an empty cell needs only the caret.
  await field.evaluate(editor => {
    const { rows } = editor.querySelector('table');
    getSelection().setBaseAndExtent(rows[0].cells[1], 0, rows[1].cells[2].firstChild, 2);
  });
  await press('right');
  const expected = ['center', 'right', 'right', 'left', 'right', 'right'];
  expect(await aligned()).toEqual(expected);
  await page.evaluate(() => window.app.undoRightEditor());
  expect(await aligned()).toEqual(['center', 'left', 'left', 'left', 'left', 'left']);
  await page.evaluate(() => window.app.redoRightEditor());
  await field.evaluate(editor => getSelection().collapse(editor.querySelector('table').rows[0].cells[1], 0));
  await press('center');
  expected[1] = 'center';
  expect(await aligned()).toEqual(expected);

  await page.locator('#table-actions').selectOption('header');
  await expect(field.locator('th')).toHaveCount(3);
  expect(await aligned()).toEqual(expected);

  const copied = target => target.evaluate(element => {
    const clipboardData = new DataTransfer();
    element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }));
    const doc = new DOMParser().parseFromString(clipboardData.getData('text/html'), 'text/html');
    return [...doc.querySelectorAll('th,td')].map(cell => cell.style.textAlign || 'left');
  });
  await field.evaluate(editor => getSelection().collapse(editor.querySelector('td'), 0));
  expect(await copied(field)).toEqual(expected);

  await activate(page.locator('#btn-apply-right-editor'), hasTouch);
  await expect.poll(() => aligned(page.locator('.root-node .node-text'))).toEqual(expected);
  await page.evaluate(() => { document.activeElement?.blur(); getSelection().removeAllRanges(); });
  expect(await copied(page.locator('body'))).toEqual(expected);

  // Text and table selected together.
  await page.evaluate(() => window.app.startEditing(window.app.mindmap.root.id));
  expect(await aligned()).toEqual(expected);
  await field.evaluate(editor => { editor.focus(); getSelection().selectAllChildren(editor); });
  await press('right');
  expect(await aligned()).toEqual(Array(6).fill('right'));
  await expect(field.locator('div', { hasText: 'Trước' })).toHaveCSS('text-align', 'right');
});

const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function pasteInto(page, selector, data) {
  await page.locator(selector).evaluate((target, data) => {
    const clipboardData = new DataTransfer();
    for (const [type, value] of Object.entries(data)) clipboardData.setData(type, value);
    if (target.isContentEditable) target.focus();
    target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, data);
}

async function openEmptyEditor(page) {
  await page.evaluate(() => {
    const app = window.app;
    app.mindmap.updateNode(app.mindmap.root.id, { text: '' });
    app.startEditing(app.mindmap.root.id);
  });
  return page.locator('#right-editor-content');
}

test('pasting a Google Docs selection keeps paragraphs as text, real tables as tables, and stores pictures', async ({ page }) => {
  await page.route('https://lh7-rt.googleusercontent.com/**', route => route.fulfill({
    contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(pngBase64, 'base64')
  }));
  const field = await openEmptyEditor(page);
  const p = text => `<p dir="ltr" style="line-height:1.38"><span style="white-space:pre-wrap;">${text}</span></p>`;
  await pasteInto(page, '#right-editor-content', {
    'text/plain': 'sdfds\n\n\ndfs kk\nsddsf [23]. dsfdsf\n\nXDFVXDFV\n',
    'text/html': '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1">' + p('sdfds') + '<br><br>' +
      p('dfs kk') + p('sddsf [23]. <span style="font-weight:700">dsfdsf</span>') + '<br>' +
      p('<span><img src="https://lh7-rt.googleusercontent.com/docsz/a?key=b" width="92" height="92" onerror="window.bad=1"></span>XDFVXDFV') +
      '<div dir="ltr" align="left"><table><tbody><tr><td>' + p('A1') + '</td><td>' + p('B1') + p('B1b') + '</td></tr><tr><td>' + p('A2') +
      '</td><td></td></tr></tbody></table></div>' +
      p('<img src="https://www.google.com/chart?cht=tx&chl=x_%7Bn%7Dx%5E%7B2%7D">') + '</b><script>window.bad=1</script>'
  });
  const image = field.locator('img');
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute('src', /^data:image\//);
  await expect(image).toHaveCSS('width', '92px');
  await expect(field.locator('table')).toHaveCount(1);
  await expect(field.locator('td')).toHaveText(['A1', 'B1B1b', 'A2', '']);
  await expect(field.locator('b')).toHaveText('dsfdsf');
  const lines = await field.evaluate(el => {
    const copy = el.cloneNode(true);
    copy.querySelectorAll('table').forEach(table => table.replaceWith('[table]'));
    copy.querySelectorAll('img').forEach(img => img.replaceWith('[image]'));
    copy.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
    return copy.textContent.split('\n');
  });
  expect(lines).toEqual(['sdfds', '', '', 'dfs kk', 'sddsf [23]. dsfdsf', '', '[image]XDFVXDFV', '[table]', '\\(x_{n}x^{2}\\)']);
  await page.evaluate(() => window.app.undoRightEditor());
  await expect(field.locator('table,img')).toHaveCount(0);
  await page.evaluate(() => window.app.redoRightEditor());
  await page.locator('#btn-apply-right-editor').click();
  const node = page.locator('.root-node .node-text');
  await expect(node.locator('table')).toHaveCount(1);
  await expect(node.locator('img')).toHaveCount(1);
  await expect(node.locator('.katex-rendered')).toHaveCount(1);
  expect(await page.evaluate(() => window.bad)).toBeUndefined();
});

// The same structure as a real Google Docs copy, with invented text: the HTML
// has an empty span for the picture and plain letters for the equations.
function googleDocsClipboard(imageURL = null) {
  const span = text => `<span style="font-weight:400;white-space:pre;white-space:pre-wrap;">${text}</span>`;
  const p = (text, css = '') => `<p dir="ltr" style="line-height:1.38;${css}">${text}</p>`;
  const equation = '\x1a\x19x\x1dn\x1b\x19x\x1d2\x1b\x1e';
  const spacers = 'Alpha * one\n\n*Beta\n' + equation + '\n\x10\x12\x1cA1\n\x1cB1\n\x11Gamma ' + equation + ' end\n\x1a\x19\x19a\x1db\x1b\x1dc\x1b\x1e';
  const at = [...spacers].flatMap((ch, i) => ch === '\x19' ? [i] : []);
  const codes = ['\\subscript', '\\superscript', '\\subscript', '\\superscript', '\\rootof', '\\frac'];
  const names = Array(spacers.length).fill(null);
  at.forEach((position, i) => { names[position] = { eqfs_c: codes[i] }; });
  const picture = spacers.indexOf('*Beta');
  const inline = Array(picture + 1).fill(null);
  inline[picture] = ['kix.pic'];
  const wrap = data => JSON.stringify({ dih: 1, data: JSON.stringify(data), dct: 'kix' });
  const letters = [...'xnx2'].map(span).join('');
  return {
    'text/plain': 'Alpha * one\r\n\r\nBeta\r\nxnx2\r\nA1\r\nB1\r\nGamma xnx2 end\r\nabc\r\n',
    'text/html': '<html>\r\n<body>\r\n<!--StartFragment--><meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1">' +
      p(span('Alpha * one')) + '<br />' + p(span('') + span('Beta')) + p(letters, 'text-align: center;') +
      '<div dir="ltr" align="left"><table><colgroup><col width="88" /></colgroup><tbody><tr><td>' + p(span('A1')) + '</td><td>' + p(span('B1')) + '</td></tr></tbody></table></div>' +
      p(span('Gamma ') + letters + span(' end')) + p([...'abc'].map(span).join('')) + '</b><br class="Apple-interchange-newline"><!--EndFragment-->\r\n</body>\r\n</html>',
    'application/x-vnd.google-docs-document-slice-clip+wrapped': wrap({ resolved: {
      dsl_spacers: spacers,
      dsl_styleslices: [{ stsl_type: 'equation_function', stsl_styles: names }],
      dsl_entitypositionmap: { inline },
      dsl_entitymap: { 'kix.pic': { ee_eo: { eo_type: 0, i_wth: 60, i_ht: 60, i_cid: 'box', i_src: '' } } }
    } }),
    'application/x-vnd.google-docs-image-clip+wrapped': wrap({ image_urls: { box: imageURL } })
  };
}

const editorLines = field => field.evaluate(el => {
  const copy = el.cloneNode(true);
  copy.querySelectorAll('table').forEach(table => table.replaceWith('[table]'));
  copy.querySelectorAll('img').forEach(img => img.replaceWith('<image>'));
  copy.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
  return copy.textContent.split('\n');
});

test('Google Docs equations come from its own clipboard data and an absent picture is reported', async ({ page }) => {
  const field = await openEmptyEditor(page);
  await pasteInto(page, '#right-editor-content', googleDocsClipboard());
  await expect(field.locator('table')).toHaveCount(1);
  const label = '[' + await page.evaluate(() => window.app.i18n.t('paste.image')) + ']';
  expect(await editorLines(field)).toEqual(['Alpha * one', '', label + 'Beta', '\\[{x}_{n}{x}^{2}\\]', '[table]',
    'Gamma \\({x}_{n}{x}^{2}\\) end', '\\(\\sqrt[\\frac{a}{b}]{c}\\)']);
  await expect(page.locator('.toast-error')).toBeVisible();
  await page.locator('#btn-apply-right-editor').click();
  await expect(page.locator('.root-node .katex-rendered')).toHaveCount(3);
  await expect(page.locator('.root-node .katex-error')).toHaveCount(0);
});

test('a Google Docs picture named only in its own clipboard data is stored, and unmatched data changes nothing', async ({ page }) => {
  await page.route('https://lh7-rt.googleusercontent.com/**', route => route.fulfill({
    contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(pngBase64, 'base64')
  }));
  const field = await openEmptyEditor(page);
  await pasteInto(page, '#right-editor-content', googleDocsClipboard('https://lh7-rt.googleusercontent.com/docsz/a'));
  await expect(field.locator('img')).toHaveAttribute('src', /^data:image\//);
  await expect(field.locator('img')).toHaveCSS('width', '80px');
  expect((await editorLines(field))[2]).toBe('<image>Beta');
  const same = await page.evaluate(async data => {
    const { clipboardHTML } = await import('/js/google_docs_clipboard.js');
    data['text/html'] = data['text/html'].replace('Alpha', 'Other');
    return clipboardHTML({ getData: type => data[type] || '' }) === data['text/html'];
  }, googleDocsClipboard());
  expect(same).toBe(true);
});

test('a Google Docs picture in the HTML is kept beside one without data', async ({ page }) => {
  const data = googleDocsClipboard();
  const type = 'application/x-vnd.google-docs-document-slice-clip+wrapped';
  const wrapped = JSON.parse(data[type]), model = JSON.parse(wrapped.data);
  const at = model.resolved.dsl_spacers.length + 1;
  model.resolved.dsl_spacers += '\n*';
  while (model.resolved.dsl_entitypositionmap.inline.length < at) model.resolved.dsl_entitypositionmap.inline.push(null);
  model.resolved.dsl_entitypositionmap.inline.push(['kix.real']);
  model.resolved.dsl_entitymap['kix.real'] = { ee_eo: { eo_type: 0, i_wth: 247.5, i_ht: 121.5, i_cid: 'real', i_src: '' } };
  data[type] = JSON.stringify({ ...wrapped, data: JSON.stringify(model) });
  data['application/x-vnd.google-docs-image-clip+wrapped'] = JSON.stringify({ data: JSON.stringify({ image_urls: { box: null, real: 'https://docs.google.com/u/0/docs-images-rt/a' } }) });
  data['text/html'] = data['text/html'].replace('</b><br class', `<p dir="ltr"><span style="white-space:pre-wrap;"><img src="data:image/png;base64,${pngBase64}" width="330" height="162" style="border:none;" /></span></p></b><br class`);
  const field = await openEmptyEditor(page);
  await pasteInto(page, '#right-editor-content', data);
  await expect(field.locator('img')).toHaveCount(1);
  await expect(field.locator('img')).toHaveAttribute('src', /^data:image\//);
  expect(await field.locator('img').evaluate(image => image.style.width)).toBe('330px');
  const lines = await editorLines(field);
  expect(lines[2]).toMatch(/^\[.+\]Beta$/);
  expect(lines.at(-1)).toBe('<image>');
  await page.locator('#btn-apply-right-editor').click();
  await expect(page.locator('.root-node .node-text img')).toHaveCount(1);
});

test('pictures copied from the editor reach other apps as PNG and return to MindFlow unchanged', async ({ page }) => {
  const field = await openEmptyEditor(page);
  await field.evaluate(async editor => {
    const { makeDrawingImage } = await import('/js/drawing_svg.js');
    const canvas = document.createElement('canvas');
    canvas.width = 40; canvas.height = 20;
    canvas.getContext('2d').fillRect(0, 0, 40, 20);
    const image = new Image();
    image.className = 'inline-editor-image';
    image.src = canvas.toDataURL('image/webp');
    image.style.width = '80px';
    const drawing = makeDrawingImage([{ id: 'ink', tool: 'pen', color: '#facc15', width: 4, points: [[1, 3], [40, 1]] }]);
    editor.innerHTML = '<span style="color: rgb(255, 0, 0)">Trước</span><br>';
    editor.append(image, document.createElement('br'), drawing, 'Sau');
    await Promise.all([image.decode(), drawing.decode()]);
    window.app.saveRightEditorLocalState();
  });
  const copy = type => field.evaluate((editor, type) => {
    const clipboardData = new DataTransfer();
    editor.focus();
    if (type) getSelection().selectAllChildren(editor);
    const event = new ClipboardEvent(type || 'copy', { bubbles: true, cancelable: true, clipboardData });
    editor.dispatchEvent(event);
    return { html: clipboardData.getData('text/html'), plain: clipboardData.getData('text/plain') };
  }, type);
  const pictures = html => page.evaluate(async html => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return Promise.all([...doc.images].map(async image => {
      const loaded = new Image();
      loaded.src = image.src;
      await loaded.decode();
      return { kind: image.src.slice(0, 14), stored: (image.dataset.mindflowSrc || '').slice(0, 15), width: image.getAttribute('width'), size: loaded.naturalWidth };
    }));
  }, html);

  const cut = await copy('cut');
  const both = await pictures(cut.html);
  expect(both).toHaveLength(2);
  expect(both[0]).toEqual({ kind: 'data:image/png', stored: 'data:image/webp', width: '80', size: 40 });
  expect(both[1].kind).toBe('data:image/png');
  await expect(field.locator('img')).toHaveCount(0);

  await pasteInto(page, '#right-editor-content', { 'text/html': cut.html, 'text/plain': cut.plain });
  await expect(field.locator('img')).toHaveCount(2);
  await expect(field.locator('img').first()).toHaveAttribute('src', /^data:image\/webp/);
  await expect(field.locator('img[data-mindflow-drawing]')).toHaveCount(1);
  await expect(field.getByText('Trước')).toHaveCSS('color', 'rgb(255, 0, 0)');
  // The browser may leave its own line break in the emptied editor.
  expect((await editorLines(field)).slice(0, 3)).toEqual(['Trước', '<image>', '<image>Sau']);

  const single = await page.evaluate(async () => {
    const { editorImageClipboardHTML } = await import('/js/editor_image_clipboard.js');
    const image = document.querySelector('#right-editor-content img');
    await image.decode();
    return editorImageClipboardHTML(image);
  });
  expect(await pictures(single)).toEqual([{ kind: 'data:image/png', stored: 'data:image/webp', width: '80', size: 40 }]);
  await pasteInto(page, '#right-editor-content', { 'text/html': single });
  await expect(field.locator('img')).toHaveCount(3);
  await expect(field.locator('img[src^="data:image/webp"]')).toHaveCount(2);
});

test('tables copied from a node name a black border on every cell', async ({ page }) => {
  const field = await openEmptyEditor(page);
  await field.evaluate(editor => {
    editor.innerHTML = 'Trước<br><table class="mf-table" style="width: 1000px;"><tbody><tr><td>DF</td><td></td></tr><tr><td>1</td><td><b>2</b></td></tr></tbody></table><br>Sau';
    editor.focus();
  });
  const copy = pick => field.evaluate((editor, pick) => {
    const range = document.createRange();
    const table = editor.querySelector('table');
    if (pick === 'all') range.selectNodeContents(editor);
    else if (pick === 'body') range.selectNodeContents(table.tBodies[0]);
    else { range.setStart(table.rows[0].cells[0], 0); range.setEnd(table.rows[1].cells[1], 1); }
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    const clipboardData = new DataTransfer();
    const target = pick === 'body' ? table : editor;
    target.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }));
    const box = document.createElement('template');
    box.innerHTML = clipboardData.getData('text/html');
    return { cells: [...box.content.querySelectorAll('table td')].map(cell => cell.style.border), text: box.content.textContent,
      html: clipboardData.getData('text/html') };
  }, pick);
  const border = '1px solid rgb(0, 0, 0)';
  for (const pick of ['all', 'cells', 'body']) expect((await copy(pick)).cells).toEqual([border, border, border, border]);
  const all = await copy('all');
  expect(all.text).toBe('TrướcDF12Sau');
  await pasteInto(page, '#right-editor-content', { 'text/html': all.html, 'text/plain': 'x' });
  await expect(field.locator('table')).toHaveCount(1);
  await expect(field.locator('table [style*="border"]')).toHaveCount(0);
  await expect(field.locator('table b')).toHaveText('2');
});

test('pasting a Word selection reads pictures from RTF and equations from Office math', async ({ page }) => {
  const field = await openEmptyEditor(page);
  const hex = Buffer.from(pngBase64, 'base64').toString('hex');
  await pasteInto(page, '#right-editor-content', {
    'text/plain': 'Một\r\n\r\nHai\r\n\r\n',
    'text/html': '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><style>p{color:red}</style></head><body><!--StartFragment-->' +
      '<p class=MsoNormal>Một\r\nđoạn<o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p>' +
      '<p class=MsoNormal><!--[if gte vml 1]><v:shape id="p1"/><![endif]--><![if !vml]><img width=120 height=60 src="file:///C:/Temp/clip_image002.png" v:shapes="p1"><![endif]></p>' +
      '<p class=MsoNormal><!--[if gte msEquation 12]><m:oMath><m:sSub><m:sSubPr><m:ctrlPr></m:ctrlPr></m:sSubPr><m:e><i><m:r>x</m:r></i></m:e><m:sub><m:r>n</m:r></m:sub></m:sSub><m:f><m:num><m:r>1</m:r></m:num><m:den><m:r>2</m:r></m:den></m:f></m:oMath><![endif]--><![if !msEquation]><img width=20 height=20 src="file:///C:/Temp/clip_image004.png"><![endif]></p>' +
      '<!--EndFragment--></body></html>',
    'text/rtf': `{\\rtf1{\\*\\shppict{\\pict{\\*\\picprop{\\sp{\\sn a}{\\sv 1}}}\\picw10\\pngblip\\bliptag-12{\\*\\blipuid 00ff}\r\n${hex}}}{\\nonshppict{\\pict\\wmetafile8 0102}}}`
  });
  await expect(field.locator('img')).toHaveCount(1);
  await expect(field.locator('img')).toHaveAttribute('src', /^data:image\//);
  await expect(field.locator('img')).toHaveCSS('width', '120px');
  await expect(field.locator('table')).toHaveCount(0);
  expect(await field.evaluate(el => el.textContent)).toBe('Một đoạn\\(x_{n}\\frac{1}{2}\\)');
});

test('an unreadable picture leaves a visible note and prose with a final line break is not a table', async ({ page }) => {
  await page.route('https://pictures.example/**', route => route.abort());
  const field = await openEmptyEditor(page);
  await pasteInto(page, '#right-editor-content', {
    'text/plain': 'Trước\n',
    'text/html': '<p>Trước</p><p><img alt="Sơ đồ" src="https://pictures.example/a.png"></p>'
  });
  await expect(field).toContainText('[Sơ đồ]');
  await expect(page.locator('.toast-error')).toBeVisible();
  const prevented = await field.evaluate(editor => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'Một\r\nHai\r\n');
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData });
    editor.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(false);
  await expect(field.locator('table')).toHaveCount(0);
});

test('a document with a picture pasted on the canvas opens in the selected node', async ({ page }) => {
  await page.evaluate(() => window.app.mindmap.selectNode(window.app.mindmap.root.children[0].id));
  const before = await page.locator('.mindmap-node').count();
  await pasteInto(page, 'body', {
    'text/plain': 'Đoạn\n',
    'text/html': `<p>Đoạn</p><p><img width="50" src="data:image/png;base64,${pngBase64}"></p>`
  });
  const field = page.locator('#right-editor-content');
  await expect(field.locator('img')).toHaveCount(1);
  await expect(field).toContainText('Đoạn');
  await expect(page.locator('.mindmap-node')).toHaveCount(before);
});

test('Word outline clipboard and Find include collapsed descendants without changing visibility', async ({page}) => {
  const output = await page.evaluate(() => {
    const map = window.app.mindmap;
    const target = map.root.children[0];
    map.selectNode(target.id);
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/html', [1,2,2,3].map((level,i) =>
      '<p style="mso-list:l1 level'+level+' lfo1"><span style="mso-list:Ignore">1. </span>Node'+(i+1)+'</p>').join(''));
    document.body.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData}));
    const parent = target.children[0];
    const leaf = parent.children[1].children[0];
    map.selectNode(parent.id);
    getSelection().removeAllRanges();
    const data = new DataTransfer();
    document.body.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:data}));
    map.updateNode(parent.id,{collapsed:true});
    map.updateNode(leaf.id,{text:'Điện áp và điện áp',hidden:true});
    return [data.getData('text/plain').replaceAll('\r',''),data.getData('text/html')];
  });
  expect(output[0]).toBe('Node1\n\tNode2\n\tNode3\n\t\tNode4');
  expect(output[1]).toContain('72pt');
  await page.keyboard.press('Control+f');
  await page.locator('#find-query').fill('dien ap');
  await expect(page.locator('#find-count')).toHaveText('1 / 2');
  await expect(page.locator('.find-current')).toContainText('Điện áp');
  await page.locator('#find-prev').click();
  await expect(page.locator('#find-count')).toHaveText('2 / 2');
  await page.locator('#find-next').click();
  await expect(page.locator('#find-count')).toHaveText('1 / 2');
  await page.locator('#find-close').click();
  await expect(page.locator('.mindmap-node')).toHaveCount(5);
  await expect(page.locator('.find-current')).toHaveCount(0);
});

test('inline citation uses the caret and refreshes independently of its free line', async ({page}) => {
  const ids = await page.evaluate(() => {
    const {mindmap:map}=window.app;
    const [host,source]=map.root.children;
    map.updateNode(source.id,{text:'<b>Điện áp</b><table><tr><td>V1</td></tr></table>'});
    map.updateNode(host.id,{text:'XY'});
    window.app.startEditing(host.id);
    return {host:host.id,source:source.id};
  });
  const field = page.locator('#right-editor-content');
  await expect(field).toBeVisible();
  await expect(page.locator('.insert-main .fmt-btn-action')).toHaveCount(3);
  await field.evaluate(el => {
    el.focus();
    getSelection().collapse(el.firstChild,1);
  });
  await page.locator('#right-fmt-more').click();
  await page.locator('#right-fmt-cite').click();
  await expect(page.locator('#cite-picker')).toBeVisible();
  await page.evaluate(id=>window.app.renderer.nodeElements.get(id).click(),ids.source);
  const cite=field.locator('.mf-cite');
  await expect(cite).toHaveAttribute('contenteditable','false');
  await expect(cite.locator('td')).toHaveText('V1');
  await expect(field).toHaveText('XĐiện ápV1Y');
  await cite.evaluate(el=>{ getSelection().removeAllRanges();el.click(); });
  await page.locator('#cite-line').check();
  await page.locator('#btn-apply-right-editor').click();
  const ref=page.locator('.node-text .mf-cite');
  await expect(ref.locator('td')).toHaveText('V1');
  await expect(page.locator('.line-contact')).toHaveCount(6);
  expect(await page.evaluate(({host,source})=>{
    const map=window.app.mindmap;
    const compact=!map.findNode(host).text.includes('V1');
    map.updateNode(source,{text:'220 kV'});
    return compact && map.connections.some(c=>c.fromId===source && c.toId===host);
  },ids)).toBe(true);
  await expect(ref).toHaveText('220 kV');
  await ref.evaluate(el=>{getSelection().removeAllRanges();el.click();});
  await page.locator('#cite-none').click();
  await expect(ref).toHaveAttribute('data-tint','none');
  await expect(ref).toHaveCSS('border-bottom-width','0px');
  await expect(ref).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await page.evaluate(id=>window.app.startEditing(id),ids.host);
  await expect(cite).toHaveAttribute('data-tint','none');
  await cite.evaluate(el=>{getSelection().removeAllRanges();el.click();});
  await expect(page.locator('#cite-none')).toHaveAttribute('aria-pressed','true');
  await page.locator('#cite-colors button').first().click();
  await page.locator('#btn-apply-right-editor').click();
  await expect(ref).toHaveAttribute('data-tint','#f472b6');
});

test('a citation of a node with several lines is highlighted on every line', async ({page}) => {
  const host=await page.evaluate(() => {
    const {mindmap:map}=window.app;
    const [host,source]=map.root.children;
    map.updateNode(source.id,{text:'một<div>hai <b>đậm</b></div><div><br></div><div>ba</div>'});
    map.updateNode(host.id,{text:'bug: <span class="mf-cite" data-cite="'+source.id+'" contenteditable="false"></span>'});
    return host.id;
  });
  // The text that lies under a highlight of its own line, and whether any highlight is empty.
  const painted=root=>root.evaluate(el=>[...el.querySelectorAll('.mf-cite,.cite-line')]
    .filter(item=>getComputedStyle(item).borderBottomWidth==='2px').map(item=>item.textContent));
  const onMap=page.locator('.mindmap-node[data-node-id="'+host+'"] .node-text');
  const lines=['một','hai đậm','ba'];
  expect(await painted(onMap)).toEqual(lines);
  await page.evaluate(id=>window.app.startEditing(id),host);
  const field=page.locator('#right-editor-content');
  expect(await painted(field)).toEqual(lines);
  const pick=async button=>{
    await field.locator('.mf-cite').evaluate(el=>{getSelection().removeAllRanges();el.click();});
    await page.locator(button).click();
  };
  await pick('#cite-none');
  expect(await painted(field)).toEqual([]);
  await pick('#cite-colors button:nth-child(2)');
  expect(await painted(field)).toEqual(lines);
  await page.locator('#btn-apply-right-editor').click();
  expect(await painted(onMap)).toEqual(lines);
  // The highlight is only drawn: the map file keeps the bare reference.
  expect(await page.evaluate(id=>window.app.mindmap.findNode(id).text,host)).not.toMatch(/cite-line|hai/);
});

test('a node lists where it is cited, filtered by shown and collapsed nodes', async ({page,hasTouch}) => {
  const ids = await page.evaluate(() => {
    const {mindmap:map,i18n}=window.app;
    i18n.setLang('vi');
    const [source,shown,folded]=map.root.children;
    const cite='<span class="mf-cite" data-cite="'+source.id+'" contenteditable="false"></span>';
    map.updateNode(source.id,{text:'Điện áp'});
    map.updateNode(shown.id,{text:'Công suất từ '+cite+' và '+cite});
    map.updateNode(folded.id,{text:'Chương 3'});
    const inner=map.addChild(folded.id,'Tổn thất do '+cite);
    map.updateNode(folded.id,{collapsed:true});
    return {source:source.id,shown:shown.id,folded:folded.id,inner:inner.id};
  });
  const node=id=>page.locator('.mindmap-node[data-node-id="'+id+'"]');
  const openList=async id=>{
    await node(id).dispatchEvent('contextmenu',{clientX:20,clientY:20});
    await activate(page.locator('#context-menu [data-action=citedBy]'),hasTouch);
  };
  await node(ids.source).dispatchEvent('contextmenu',{clientX:20,clientY:20});
  await expect(page.locator('#context-cited-count')).toHaveText('2');
  await activate(page.locator('#context-menu [data-action=citedBy]'),hasTouch);
  const rows=page.locator('#cited-by-list button');
  await expect(page.locator('#cited-by-source')).toHaveText('Điện áp');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Công suất từ Điện áp và Điện áp');
  await expect(rows.nth(0)).toContainText('×2');
  await expect(rows.nth(1)).toContainText('Đang thu gọn');
  await expect(rows.nth(1)).toContainText('Chương 3');

  await page.locator('#cited-by-hidden').uncheck();
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute('data-node-id',ids.shown);
  await page.locator('#cited-by-visible').uncheck();
  await expect(rows).toHaveCount(0);
  await expect(page.locator('#cited-by-empty')).toBeVisible();
  await page.locator('#cited-by-hidden').check();
  await expect(rows).toHaveAttribute('data-node-id',ids.inner);

  // Looking at a collapsed node must not unfold it in the saved map.
  await expect(node(ids.inner)).toHaveCount(0);
  await activate(rows,hasTouch);
  await expect(node(ids.inner)).toHaveClass(/find-current/);
  await expect(node(ids.inner)).toBeInViewport();
  await expect.poll(()=>node(ids.inner).evaluate(el=>{
    const cite=el.querySelector('.mf-cite').getBoundingClientRect();
    return el.contains(document.elementFromPoint(cite.left+cite.width/2,cite.top+cite.height/2));
  })).toBe(true);
  await expect(rows).toHaveAttribute('aria-current','true');
  await expect(rows).toContainText('Đang thu gọn');
  expect(await page.evaluate(id=>window.app.mindmap.findNode(id).collapsed,ids.folded)).toBe(true);
  await activate(page.locator('#cited-by-close'),hasTouch);
  await expect(page.locator('#cited-by')).toBeHidden();
  await expect(node(ids.inner)).toHaveCount(0);

  await openList(ids.shown);
  await expect(page.locator('#cited-by-empty')).toHaveText('Chưa có node nào trích dẫn node này.');
  await page.keyboard.press('Escape');
  await expect(page.locator('#cited-by')).toBeHidden();
});

test('linking lines to all citing nodes are ordinary free lines, dotted to a collapsed branch', async ({page,hasTouch}) => {
  const ids = await page.evaluate(() => {
    const {mindmap:map,i18n}=window.app;
    i18n.setLang('en');
    const [source,shown,folded]=map.root.children;
    const cite='<span class="mf-cite" data-cite="'+source.id+'" contenteditable="false"></span>';
    map.updateNode(shown.id,{text:'Uses '+cite});
    const inner=map.addChild(folded.id,'First '+cite), second=map.addChild(folded.id,'Second '+cite);
    map.updateNode(folded.id,{collapsed:true});
    return {source:source.id,shown:shown.id,folded:folded.id,inner:inner.id,second:second.id};
  });
  const lines=page.locator('.free-connector-path'), box=page.locator('#cited-by-lines');
  const saved=()=>page.evaluate(()=>window.app.mindmap.toJSON().connections.map(line=>line.toId).sort());
  await page.locator('.mindmap-node[data-node-id="'+ids.source+'"]').dispatchEvent('contextmenu',{clientX:20,clientY:20});
  await activate(page.locator('#context-menu [data-action=citedBy]'),hasTouch);
  await expect(page.locator('#cited-by-list button')).toHaveCount(3);
  await expect(box).not.toBeChecked();

  await box.check();
  await expect(lines).toHaveCount(2);
  // The default format of a free line, and dots to the collapsed branch.
  const [dashed,dotted]=[page.locator('.free-connector-path.dashed'),page.locator('.free-connector-path.dotted')];
  await expect(dashed).toHaveAttribute('stroke-width','1');
  await expect(dotted).toHaveCount(1);
  expect(await saved()).toEqual([ids.shown,ids.inner,ids.second].sort());

  await page.locator('#cited-by-hidden').uncheck();
  await expect(dotted).toHaveCount(0);
  await expect(dashed).toHaveCount(1);
  await page.locator('#cited-by-visible').uncheck();
  await expect(lines).toHaveCount(0);
  await page.locator('#cited-by-hidden').check();
  await expect(dotted).toHaveCount(1);
  await page.locator('#cited-by-visible').check();
  await expect(lines).toHaveCount(2);
  await expect(box).toBeChecked();

  // They stay when the panel is closed, and go to the nodes themselves once unfolded.
  await activate(page.locator('#cited-by-close'),hasTouch);
  await expect(lines).toHaveCount(2);
  await page.evaluate(id=>window.app.mindmap.updateNode(id,{collapsed:false}),ids.folded);
  await expect(dashed).toHaveCount(3);
  await expect(dotted).toHaveCount(0);

  // A dotted line stands for every citing node in the branch, also when deleted.
  await page.evaluate(id=>window.app.mindmap.updateNode(id,{collapsed:true}),ids.folded);
  await expect(dotted).toHaveCount(1);
  await page.evaluate(()=>{
    const app=window.app;
    app.handleFreeConnectionClick(app.mindmap.connectionsOnMap().find(line=>line.lineIds).id);
    app.updateSelectedConnection({lineColor:'#ff0000'});
  });
  expect(await page.evaluate(()=>window.app.mindmap.connections.filter(line=>line.lineColor==='#ff0000').length)).toBe(2);
  await page.keyboard.press('Delete');
  await expect(lines).toHaveCount(1);
  expect(await saved()).toEqual([ids.shown]);
  await page.evaluate(()=>window.app.undo());
  await expect(lines).toHaveCount(2);
  expect(await saved()).toHaveLength(3);
});

test('only editor content scrolls under the main actions and overflow menu', async ({page}) => {
  await page.evaluate(()=>window.app.startEditing(window.app.mindmap.root.id));
  const field=page.locator('#right-editor-content');
  await expect(field).toBeVisible();
  await field.fill('Đường dây\n'.repeat(80));
  expect(await field.evaluate(el=>{
    const toolbar=document.getElementById('right-formatting-toolbar');
    const top=toolbar.getBoundingClientRect().top;
    el.scrollTop=400;
    return el.scrollTop>0 && top===toolbar.getBoundingClientRect().top &&
      el.getBoundingClientRect().top>=toolbar.getBoundingClientRect().bottom-1;
  })).toBe(true);
  await expect(page.locator('#right-more-tools')).toBeHidden();
  await page.locator('#right-fmt-more').click();
  await expect(page.locator('#right-more-tools button')).toHaveCount(4);
  const actions = page.locator('#right-formatting-toolbar .rich-insert button');
  await expect(actions).toHaveCount(8);
  for (const lang of ['vi','en']) {
    await page.evaluate(lang=>window.app.i18n.setLang(lang),lang);
    const overflow = await actions.evaluateAll(buttons=>buttons.filter(button=>{
      const box=button.getBoundingClientRect();
      if (box.height<38 || box.width<40 || button.scrollWidth>button.clientWidth+1) return true;
      return [...button.children].some(el=>{
        const label=el.getBoundingClientRect();
        return label.width && (label.left<box.left || label.right>box.right ||
          label.top<box.top || label.bottom>box.bottom);
      });
    }).map(button=>button.id));
    expect(overflow).toEqual([]);
  }
});

test('move a numbered citation inline, undo and retain its source after saving', async ({page}) => {
  const ids = await page.evaluate(() => {
    const {mindmap:map}=window.app;
    const [source,host]=map.root.children;
    map.updateNode(source.id,{text:'<div><b>4</b><br></div>'});
    map.updateNode(host.id,{text:'[<span class="mf-cite" data-tint="none" data-cite="'+source.id+'" contenteditable="false"></span>] dsf sd<br>sdfsdf sd fds sd'});
    window.app.startEditing(host.id);
    return {source:source.id,host:host.id};
  });
  const field=page.locator('#right-editor-content');
  await field.focus();
  await page.locator('#right-editor-panel').evaluate(panel=>Promise.allSettled(panel.getAnimations().map(t=>t.finished)));
  await field.locator('.mf-cite b').dblclick();
  expect(await page.evaluate(()=>getSelection().toString())).toBe('4');
  const from=await selectEditorText(field,'4');
  const to=await field.evaluate(el=>{
    const r=document.createRange();
    r.setStart(el.lastChild,7);
    r.collapse(true);
    const b=r.getBoundingClientRect();
    return {x:b.left+1,y:b.top+b.height/2};
  });
  const text=()=>field.innerText();
  expect(await text()).toBe('[4] dsf sd\nsdfsdf sd fds sd');
  await drawGesture(page,null,[from,to]);
  expect(await text()).toBe('[] dsf sd\nsdfsdf 4sd fds sd');
  await expect(field.locator('.mf-cite')).toHaveCount(1);
  await expect(field.locator('.mf-cite')).toHaveAttribute('data-cite',ids.source);
  await page.locator('#right-fmt-undo').click();
  expect(await text()).toBe('[4] dsf sd\nsdfsdf sd fds sd');
  await page.locator('#right-fmt-redo').click();
  await page.locator('#btn-apply-right-editor').click();
  await page.evaluate(id=>window.app.mindmap.updateNode(id,{text:'<p>5</p>'}),ids.source);
  const host=page.locator('[data-node-id="'+ids.host+'"] .node-text');
  await expect(host.locator('.mf-cite')).toHaveText('5');
  expect(await host.innerText()).toBe('[] dsf sd\nsdfsdf 5sd fds sd');
});

test('hold a touch selection to move formatted text, and cancel without deleting it', async ({page,hasTouch,browserName})=>{
  test.skip(!hasTouch || browserName!=='chromium','Uses the Chromium touchscreen input session.');
  await openRootEditor(page,true);
  const field=page.locator('#right-editor-content');
  await field.evaluate(el=>{el.focus();el.innerHTML='A<b>điện áp</b>B C';});
  await page.locator('#right-editor-panel').evaluate(panel=>Promise.allSettled(panel.getAnimations().map(t=>t.finished)));
  const touch=await page.context().newCDPSession(page);
  for(const cancel of [true,false]){
    const from=await selectEditorText(field,'điện áp');
    const to=await field.evaluate(el=>{
      const r=document.createRange();
      r.setStart(el.lastChild,2);
      r.collapse(true);
      const b=r.getBoundingClientRect();
      return {x:b.left+1,y:b.top+b.height/2};
    });
    await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[from]});
    await expect(page.locator('.editor-move-preview')).toHaveText('điện áp');
    await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[to]});
    await expect(page.locator('.editor-drop-caret')).toBeVisible();
    await touch.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]});
    await expect(field).toHaveText(cancel?'Ađiện ápB C':'AB điện ápC');
    await expect(field.locator('b:not(:empty)')).toHaveText('điện áp');
    await expect(page.locator('.editor-move-preview')).toHaveCount(0);
  }
});

test('the toolbar keeps the requested button order, and images can still be added from the node editor', async ({page, hasTouch})=>{
  const ids = await page.locator('#toolbar .toolbar-btn').evaluateAll(buttons => buttons.map(button => button.id));
  expect(ids.slice(0, 12)).toEqual(['btn-new-map', 'btn-open-map', 'btn-save-map', 'btn-gdrive',
    'btn-add-sibling', 'btn-draw-free-line', 'btn-find', 'btn-export', 'btn-import',
    'btn-freeze', 'btn-add-central-topic', 'btn-bubble-settings']);
  await expect(page.locator('#btn-math-editor, #btn-add-image')).toHaveCount(0);
  await activate(page.locator('#btn-find'), hasTouch);
  await expect(page.locator('#map-find')).toBeVisible();
  await page.keyboard.press('Escape');
  await openRootEditor(page, hasTouch);
  await activate(page.locator('#right-fmt-more'), hasTouch);
  const chooser = page.waitForEvent('filechooser');
  await activate(page.locator('#right-fmt-image-btn'), hasTouch);
  await (await chooser).setFiles({ name: 'dot.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  await expect(page.locator('#right-editor-content img')).toHaveCount(1);
});

test('the top toolbar buttons are 1.5 times larger, fit common laptop widths, and leave panels uncovered', async ({page, hasTouch})=>{
  const sizes = await page.locator('#toolbar .toolbar-btn').evaluateAll(buttons => buttons.map(b => {
    const icon = b.querySelector('svg');
    return [b.offsetWidth, b.offsetHeight, icon ? icon.getBoundingClientRect().width : 27];
  }));
  expect(new Set(sizes.map(String))).toEqual(new Set(['54,48,27']));
  if (!hasTouch) {
    for (const width of [1536, 1600, 1720, 1900, 1901, 1920, 1961]) {
      await page.setViewportSize({ width, height: 730 });
      expect(await page.locator('#toolbar').evaluate(el => el.scrollWidth - el.clientWidth), `${width}px`).toBe(0);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  const bottom = await page.locator('#toolbar').evaluate(el => el.getBoundingClientRect().bottom);
  if (hasTouch) {
    expect((await page.locator('#zoom-controls').boundingBox()).y).toBeGreaterThan(bottom);
  } else {
    await page.locator('#btn-find').click();
    expect((await page.locator('#map-find').boundingBox()).y).toBeGreaterThan(bottom);
  }
});

test('the top toolbar slides left, stays accessible after scrolling, and remembers its state', async ({page, hasTouch})=>{
  const bar = page.locator('#toolbar');
  const toggle = page.locator('#toolbar-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded','true');
  const scrolled = await bar.evaluate(el => {
    el.scrollLeft = el.scrollWidth;
    return el.scrollLeft;
  });
  await activate(toggle,hasTouch);
  await expect(bar).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-expanded','false');
  expect(await toggle.evaluate(el => {
    const r = el.getBoundingClientRect();
    const zoom = document.getElementById('zoom-controls').getBoundingClientRect();
    const hit = document.elementFromPoint(innerWidth / 2,r.top + r.height / 2);
    return r.left <= 10 && r.width >= 44 && r.height >= 44 && r.bottom < zoom.top &&
      !hit.closest('#toolbar-dock') && document.getElementById('toolbar').inert;
  })).toBe(true);
  await activate(toggle,hasTouch);
  await expect(bar).toBeVisible();
  expect(await bar.evaluate(el=>el.scrollLeft)).toBe(scrolled);
  await toggle.press('Space');
  await expect(bar).toBeHidden();
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-expanded','false');
  await expect(bar).toBeHidden();
  await toggle.press('Enter');
  await expect(bar).toBeVisible();
  await expect(page.locator('.mindmap-node')).toHaveCount(4);
  await expect(page.locator('#right-editor-panel')).not.toHaveClass(/\bopen\b/);
});

test('Word branch copy keeps tables, cell math, citations and collapsed subtrees in both clipboard paths', async ({page}) => {
  const result = await page.evaluate(async () => {
    const a = window.app, map = a.mindmap;
    const [parent,source,target] = map.root.children;
    map.updateNode(parent.id,{text:'Công suất $P=\\frac{U^2}{R}$'});
    map.updateNode(source.id,{text:'Dòng điện \\(I_{dc}\\)'});
    const node = map.addChild(parent.id,'Trước<table class="mf-table" style="width:1440px">'+
      '<tbody><tr><th>Tên</th><th>Giá trị</th></tr><tr><td>Điện áp</td><td>$U_1=220$ V</td></tr>'+
      '<tr><td></td><td>R &amp; L<br>Ω</td></tr></tbody></table>Sau');
    const leaf = map.addChild(node.id,'$$\\sqrt{R^2+X^2}$$<br>Xem <span class="mf-cite" data-cite="'+source.id+'"></span>');
    map.updateNode(parent.id,{collapsed:true});
    map.selectNode(parent.id);
    getSelection().removeAllRanges();
    const data = new DataTransfer();
    document.body.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:data}));
    const html = data.getData('text/html');
    const doc = new DOMParser().parseFromString(html,'text/html');
    // Word reads the conditional comments, other apps read the rest.
    const word = new DOMParser().parseFromString(html.replace(/<!--\[if[^\]]*\]>|<!\[endif\]-->/g,''),'text/html');
    const table = doc.querySelector('table');
    const plain = data.getData('text/plain').replaceAll('\r','');
    map.selectNode(target.id);
    document.body.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));
    const clone = target.children.at(-1);
    let fallback = null;
    if (typeof ClipboardItem === 'function') {
      const exec = document.execCommand;
      try {
        document.execCommand = () => false;
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:{write:async ([item])=>{
          const rich = await (await item.getType('text/html')).text();
          const text = await (await item.getType('text/plain')).text();
          fallback = rich.slice(rich.indexOf('>')) === html.slice(html.indexOf('>')) &&
            text.replaceAll('\r','') === plain;
        }}});
        map.selectNode(parent.id);
        await a.copySelectedBranch();
      } finally { document.execCommand = exec; delete navigator.clipboard; }
    }
    return {
      plain, fallback,
      cells:table && [...table.rows].map(row=>row.cells.length),
      headers:table?.querySelectorAll('th').length, width:table?.style.width,
      order:[table?.previousElementSibling?.textContent,table?.nextElementSibling?.textContent],
      breaks:table?.querySelectorAll('br').length, indent:table?.style.marginLeft,
      math:word.querySelectorAll('math').length, cellMath:!!word.querySelector('td math msub'),
      fraction:!!word.querySelector('mfrac msup'), radical:!!word.querySelector('math[display="block"] msqrt'),
      visibleMath:doc.querySelectorAll('math').length, pictures:doc.querySelectorAll('img[src^="data:image/png"]').length,
      wordIndent:/table\.mf-indent-1\{margin-left:36pt\}/.test(html),
      leak:/katex-|contenteditable|annotation|data-cite/.test(html) || /\\frac|\\sqrt/.test(doc.body.textContent),
      internal:clone?.children[0]?.text === node.text && clone?.children[0]?.children[0]?.text === leaf.text
    };
  });
  expect(result).toMatchObject({cells:[2,2,2],headers:2,breaks:1,order:['Trước','Sau'],width:'432pt',indent:'',wordIndent:true,
    math:4,visibleMath:0,pictures:4,cellMath:true,fraction:true,radical:true,leak:false,internal:true});
  expect(result.plain.split('\n')).toHaveLength(3);
  expect(result.plain).toContain('P=\\frac{U^2}{R}\n\tTrước');
  expect(result.plain).toContain('\n\t\t\\sqrt{R^2+X^2} Xem Dòng điện I_{dc}');
  if (result.fallback !== null) expect(result.fallback).toBe(true);
});

test('a copied branch keeps text formats and links, with formulas as pictures or as LaTeX', async ({page}) => {
  const copy = () => page.evaluate(async () => {
    const app = window.app, data = new DataTransfer(), exec = document.execCommand;
    getSelection().removeAllRanges();
    document.execCommand = () => document.body.dispatchEvent(new ClipboardEvent('copy', {bubbles:true, cancelable:true, clipboardData:data}));
    try { await app.copySelectedBranch(); } finally { document.execCommand = exec; }
    const html = data.getData('text/html'), doc = new DOMParser().parseFromString(html, 'text/html');
    const css = text => [...doc.querySelectorAll('span,a')].find(el => el.textContent === text)?.getAttribute('style');
    return {
      css:Object.fromEntries(['Parent','the ','site','it','both','red','marked','blue'].map(text => [text, css(text)])),
      hrefs:[...doc.querySelectorAll('a')].map(a => a.getAttribute('href')),
      right:[...doc.querySelectorAll('p')].find(p => p.textContent.includes('blue')).style.textAlign,
      text:doc.body.textContent, plain:data.getData('text/plain'), word:(html.match(/<!--\[if gte msEquation/g) || []).length,
      formulas:[...doc.querySelectorAll('img[data-mindflow-tex]')].map(image => [image.alt, Number(image.getAttribute('height'))])
    };
  });
  const id = await page.evaluate(() => {
    const map = window.app.mindmap, parent = map.root.children[0];
    map.updateNode(parent.id, {text:'Parent', fontWeight:'bold', textAlign:'center', textColor:'#ffffff', fontSize:20});
    map.addChild(parent.id, 'See <a href="https://example.com/?a=1&amp;b=2">the <b>site</b></a>, <i>it</i> <u><s>both</s></u> ' +
      '<span style="color:rgb(255, 0, 0);font-size:28px;font-family:Georgia">red $x$</span><span style="background-color:#fef08a">marked</span>' +
      '<div style="text-align:right">$x$ is <font color="#0000ff">blue</font></div>$$\\frac{a}{b}$$');
    map.selectNode(parent.id);
    return parent.id;
  });
  const picture = await copy();
  expect(picture.css).toEqual({Parent:'font-weight:bold;font-size:15pt', 'the ':'color:#1155cc', site:'font-weight:bold;color:#1155cc',
    it:'font-style:italic', both:'text-decoration:underline line-through', 'red':undefined, marked:'background-color:#fef08a', blue:'color:#0000ff'});
  expect(picture.hrefs).toEqual(['https://example.com/?a=1&b=2', 'https://example.com/?a=1&b=2']);
  expect(picture.right).toBe('right');
  expect(picture.word).toBe(3);
  expect(picture.text).not.toContain('$');
  expect(picture.formulas.map(([tex]) => tex)).toEqual(['x', 'x', '\\frac{a}{b}']);
  // The first formula stands in larger text.
  expect(picture.formulas[0][1]).toBeGreaterThan(picture.formulas[1][1] * 1.5);

  await page.evaluate(id => {
    window.app.handleContextMenu(id, {clientX:200, clientY:200});
    document.querySelector('[data-action="copyFormulas"]').click();
  }, id);
  await expect(page.locator('#context-formula-copy')).toHaveAttribute('data-i18n', 'context.formulasLatex');
  const latex = await copy();
  expect(latex.formulas).toEqual([]);
  expect(latex.word).toBe(0);
  expect(latex.text).toContain('red $x$');
  expect(latex.text).toContain('$x$ is blue');
  expect(latex.text).toContain('$$\\frac{a}{b}$$');
  expect(latex.plain).toContain('$$\\frac{a}{b}$$');
  await page.reload();
  expect(await page.evaluate(() => window.app.formulasAsLatex())).toBe(true);
});

// The markup which Word 16 made from word-equations-in.html, rebuilt from a listing. The
// one-line forms are its LaTeX and UnicodeMath views of an equation.
test('equations pasted from Word keep rows, columns and brackets in each of its views', async ({page}) => {
  const equations = require('./fixtures/word-equations-out.json');
  for (const [view, list] of Object.entries(equations)) {
    const results = await page.evaluate(async list => {
      const { readDocument } = await import('/js/document_paste.js');
      return list.map(({ word }) => {
        const html = '<html xmlns:w="urn:schemas-microsoft-com:office:word"><body><p class=MsoNormal>So <!--[if gte msEquation 12]>' + word +
          '<![endif]--><![if !msEquation]><img width=73 height=55 src="file:///C:/clip_image002.png"><![endif]> end</p></body></html>';
        const { fragment } = readDocument(html), text = fragment.textContent;
        const holder = document.createElement('div');
        holder.innerHTML = window.app.renderer.formatNodeText(text.replaceAll('&', '&amp;').replaceAll('<', '&lt;'));
        return { text, pictures:fragment.querySelectorAll('img').length, formulas:holder.querySelectorAll('.katex-mathml').length, errors:holder.querySelectorAll('.katex-error').length };
      });
    }, list);
    results.forEach((result, i) => expect(result, `${view} ${i + 1}`).toEqual({ text:`So \\(${list[i].latex}\\) end`, pictures:0, formulas:1, errors:0 }));
  }
});

test('equations from a web page keep matrices, and words in a formula reach Word whole', async ({page}) => {
  const formulas = ['\\begin{cases}x+y=1 \\\\ x-y=0\\end{cases}', '\\begin{pmatrix}a & b \\\\ c & d\\end{pmatrix}', '\\begin{bmatrix}1 & \\frac{1}{2}\\end{bmatrix}+1',
    '\\sum_{i=1}^{n}i^{2}', '\\boxed{x=1}', '\\underbrace{a+b}_{n}', '\\widehat{ABC}+\\bar{x}', '\\lim_{x\\to 0}\\frac{\\sin x}{x}', '\\text{vận tốc ếch}=5\\%'];
  const results = await page.evaluate(async formulas => {
    const { mathToLatex } = await import('/js/math_to_latex.js');
    const { formulaMarkup } = await import('/js/formula_clipboard.js');
    return formulas.map(tex => {
      const holder = document.createElement('div');
      holder.innerHTML = window.app.renderer.formatNodeText('$' + tex + '$');
      const word = document.createElement('div');
      word.innerHTML = formulaMarkup(holder).html.replace(/<!--\[if[^>]*>|<!\[endif\]-->[^]*$/g, '');
      return mathToLatex(word.querySelector('math')).replace(/\s+/g, '');
    });
  }, formulas);
  expect(results).toEqual(formulas.map(tex => tex.replace(/\s+/g, '')));
});

test('formulas selected in the editor are copied as pictures and return as LaTeX', async ({page}) => {
  const field = await openEmptyEditor(page);
  const copy = () => field.evaluate(async editor => {
    editor.innerHTML = 'Before <b>bold</b> $\\sqrt[3]{x}$ after';
    editor.focus();
    getSelection().selectAllChildren(editor);
    const data = new DataTransfer();
    const event = new ClipboardEvent('copy', {bubbles:true, cancelable:true, clipboardData:data});
    editor.dispatchEvent(event);
    const { readDocument } = await import('/js/document_paste.js');
    const html = data.getData('text/html');
    return {own:event.defaultPrevented, picture:/<img[^>]+image\/png/.test(html), back:readDocument(html).fragment.textContent};
  });
  expect(await copy()).toEqual({own:true, picture:true, back:'Before bold $\\sqrt[3]{x}$ after'});
  // The browser copies the LaTeX as it stands in the editor.
  await page.evaluate(() => window.app.storage.setPreference('copyFormulas', 'latex'));
  expect((await copy()).own).toBe(false);
});

test('a copied branch carries stored pictures and drawings, also from collapsed nodes', async ({page}) => {
  const result = await page.evaluate(async () => {
    const app = window.app, map = app.mindmap, parent = map.root.children[0];
    const picture = (type, color) => {
      const canvas = document.createElement('canvas');
      canvas.width = 300;
      canvas.height = 150;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, color === 'red' ? 300 : 150, 150);
      return canvas.toDataURL(type);
    };
    map.updateNode(parent.id, {text:'Parent'});
    map.addChild(parent.id, 'Before <img src="' + picture('image/webp', 'red') + '" style="width:1000px"> after');
    const attached = map.addChild(parent.id, '');
    map.updateNode(attached.id, {images:[{src:picture('image/webp', 'blue'), width:200}],
      drawing:[{id:'d1', tool:'pen', color:'#00aa00', width:4, points:[[0,0],[40,30],[90,10]]}]});
    map.addChild(attached.id, 'Child');
    map.addChild(parent.id, '<table class="mf-table" style="width:400px"><tbody><tr><td><img src="' +
      picture('image/png', 'red') + '" style="width:900px"></td><td>x</td></tr></tbody></table>');
    map.updateNode(parent.id, {collapsed:true});
    map.selectNode(parent.id);
    getSelection().removeAllRanges();
    // The browser gives the late copy its own event, which holds the data.
    const exec = document.execCommand;
    const data = new DataTransfer();
    document.execCommand = () => document.body.dispatchEvent(new ClipboardEvent('copy', {bubbles:true, cancelable:true, clipboardData:data}));
    try { await app.copySelectedBranch(); } finally { document.execCommand = exec; }
    const html = data.getData('text/html');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const images = [];
    for (const image of doc.querySelectorAll('img')) {
      const copy = document.importNode(image);
      await copy.decode();
      images.push([image.src.slice(5, image.src.indexOf(';')), Number(image.getAttribute('width')),
        Math.abs(copy.naturalWidth / copy.naturalHeight - image.getAttribute('width') / image.getAttribute('height')) < .1,
        !!image.closest('td')]);
    }
    const { parseOutline } = await import('/js/outline.js?v=137.0');
    return {images, outline:parseOutline('', html), plain:data.getData('text/plain')};
  });
  expect(result.images).toEqual([
    ['image/jpeg', 576, true, false], ['image/png', 200, true, false], ['image/png', expect.any(Number), true, false],
    ['image/png', 184, true, true]]);
  expect(result.outline.slice(0, 5)).toEqual([{depth:0,text:'Parent'}, {depth:1,text:'Before ▧ after'}, {depth:1,text:'▧'},
    {depth:1,text:'▧'}, {depth:2,text:'Child'}]);
  expect(result.plain).toContain('Before ▧ after');
});

test('a branch pasted into Google Docs has a wide table, formula pictures and indented list text', async ({page}) => {
  const result = await page.evaluate(async () => {
    const app = window.app, map = app.mindmap, parent = map.root.children[0];
    map.updateNode(parent.id, {text:'Parent'});
    map.addChild(parent.id, 'Title<br>• One<br>• Two &amp; three<br><br><table class="mf-table" style="width:1000px"><tbody>' +
      '<tr><th>Head</th><th></th></tr><tr><td></td><td style="text-align:right">Right</td></tr></tbody></table>\\(\\sqrt[n]{x}\\)');
    // The formula's node is not on the canvas, so its fonts were never needed.
    map.updateNode(parent.id, {collapsed:true});
    await Promise.all([...document.fonts].filter(face => /KaTeX/.test(face.family)).map(face => face.load()));
    map.selectNode(parent.id);
    getSelection().removeAllRanges();
    const data = new DataTransfer();
    document.body.dispatchEvent(new ClipboardEvent('copy', {bubbles:true, cancelable:true, clipboardData:data}));
    const html = data.getData('text/html');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const image = document.importNode(doc.querySelector('img')), table = doc.querySelector('table');
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let dark = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 100) dark++;
    const { parseOutline } = await import('/js/outline.js?v=137.0');
    const { readDocument } = await import('/js/document_paste.js');
    return {
      corner:[...pixels.slice(0, 4)], ink:dark / (canvas.width * canvas.height),
      size:[Number(image.getAttribute('width')), Number(image.getAttribute('height'))],
      cells:[...table.rows].map(row => [...row.cells].map(cell => cell.textContent.trim())),
      columns:[...table.querySelectorAll('col')].map(col => Number(col.getAttribute('width'))),
      margin:table.style.marginLeft, align:table.rows[1].cells[1].querySelector('p').style.textAlign,
      items:[...doc.querySelectorAll('p')].filter(p => p.textContent.startsWith('•'))
        .map(p => [p.textContent, parseFloat(p.style.marginLeft) + parseFloat(p.style.textIndent), parseFloat(p.style.textIndent) < 0]),
      outline:parseOutline('', html), back:readDocument(html).fragment.textContent,
      leftovers:document.querySelectorAll('body > div > .katex').length
    };
  });
  expect(result).toMatchObject({corner:[255,255,255,255], cells:[['Head',''],['','Right']], columns:[288,288], margin:'',
    align:'right', items:[['• One',36,true],['• Two & three',36,true]], leftovers:0});
  expect(result.outline).toEqual([{depth:0,text:'Parent'}, ...['Title','One','Two & three','$\\sqrt[n]{x}$'].map(text => ({depth:1,text}))]);
  expect(result.back).toContain('$\\sqrt[n]{x}$');
  expect(result.ink).toBeGreaterThan(.03);
  expect(result.ink).toBeLessThan(.5);
  expect(result.size[0]).toBeGreaterThan(15);
  expect(result.size[1]).toBeLessThan(40);
});

test('the node menu starts with the colors and applies the picked one', async ({ page, hasTouch, browserName }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.app?.renderer?.connectorElements.size);
  const id = await page.evaluate(() => window.app.mindmap.root.id);
  const node = page.locator(`.mindmap-node[data-node-id="${id}"]`);
  const menu = page.locator('#context-menu');
  const openMenu = async () => {
    if (hasTouch && browserName === 'chromium') {
      const box = await node.boundingBox();
      const touch = await page.context().newCDPSession(page);
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await expect(menu).toHaveClass(/\bopen\b/);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      // The click that follows a touch comes late, so give it time to do harm.
      await page.waitForTimeout(400);
      expect(await page.evaluate(() => window.app.connectingSourceNodeId ?? null)).toBeNull();
    } else if (hasTouch) await node.dispatchEvent('contextmenu', { clientX: 100, clientY: 100 });
    else await node.click({ button: 'right' });
    await expect(menu).toHaveClass(/\bopen\b/);
  };

  await openMenu();
  const swatches = menu.locator('.color-swatch');
  await expect(swatches).toHaveCount(24);
  await expect(menu.locator(':scope > *').first()).toHaveClass('context-colors');
  await expect(swatches.first()).toHaveAttribute('aria-pressed', 'true');
  for (const swatch of await swatches.all()) await expect(swatch).toHaveAttribute('aria-label', /\S/);
  expect(await menu.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

  const brown = menu.locator('[data-color="#92400E"]');
  const preview = await brown.evaluate(el => getComputedStyle(el).backgroundColor);
  await activate(brown, hasTouch);
  await expect(menu).not.toHaveClass(/\bopen\b/);
  await expect(node).toHaveCSS('background-color', preview);

  await openMenu();
  await expect(brown).toHaveAttribute('aria-pressed', 'true');
  await activate(swatches.first(), hasTouch);
  await expect(node).not.toHaveAttribute('data-node-color');

  await page.evaluate(() => window.app.undo());
  await expect(node).toHaveAttribute('data-node-color', '#92400e');

  // Seven icons, then three commands, come right after the colors.
  const icons = menu.locator('.icon-option');
  const badge = node.locator('.node-icon-badge');
  expect(await icons.evaluateAll(all => all.map(el => el.dataset.icon))).toEqual(['🦋', '🧠', '❤️', '💡', '👍', '❌', '🐞']);
  expect(await menu.locator('.dropdown-item').evaluateAll(all => all.slice(0, 3).map(el => el.dataset.action)))
    .toEqual(['properties', 'citedBy', 'copyFormulas']);
  await openMenu();
  await expect(menu.locator('[data-icon="🧠"]')).toHaveAttribute('aria-pressed', 'true');
  await activate(icons.first(), hasTouch);
  await expect(menu).not.toHaveClass(/\bopen\b/);
  await expect(badge.getByRole('img', { name: '🦋' })).toBeVisible();
  // Picking the same icon again takes it off, and undo brings it back.
  await openMenu();
  await expect(icons.first()).toHaveAttribute('aria-pressed', 'true');
  await activate(icons.first(), hasTouch);
  await expect(badge).toHaveCount(0);
  await page.evaluate(() => window.app.undo());
  await expect(badge.getByRole('img', { name: '🦋' })).toBeVisible();
  // The red X and the ladybug from the menu are marked in the properties panel too.
  for (const icon of ['❌', '🐞']) {
    await openMenu();
    await activate(menu.locator(`[data-icon="${icon}"]`), hasTouch);
    await expect(badge).toHaveText(icon);
  }
  await openMenu();
  await activate(menu.locator('[data-action="properties"]'), hasTouch);
  await expect(page.locator('#icon-picker [data-icon="🐞"]')).toHaveAttribute('aria-pressed', 'true');
});

test('the node menu sets a solid, dashed or dotted border under the colors', async ({ page, hasTouch }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.app?.renderer?.connectorElements.size);
  const ids = await page.evaluate(() => {
    const { root } = window.app.mindmap;
    return [root.id, root.children[0].id, root.children[1].id];
  });
  const menu = page.locator('#context-menu');
  const card = id => page.locator(`.mindmap-node[data-node-id="${id}"]`);
  const option = border => menu.locator(`[data-border="${border}"]`);
  const pick = async (id, border) => {
    await card(id).dispatchEvent('contextmenu', { clientX: 20, clientY: 20 });
    await activate(option(border), hasTouch);
    await expect(menu).not.toHaveClass(/\bopen\b/);
  };
  const look = id => card(id).evaluate(el => {
    const line = el.querySelector(':scope > .node-border rect');
    if (!line) return null;
    // Dashes of 6 px with gaps of about 8 px, or dots with gaps of about 4 px.
    const { strokeDasharray, strokeWidth } = getComputedStyle(line);
    const [dash, gap] = strokeDasharray.split(/,? /).map(parseFloat);
    const whole = gap && Math.abs(line.getTotalLength() / (dash + gap) % 1 - .5) > .45;
    const style = strokeDasharray === 'none' ? 'solid' : whole && Math.abs(gap - 8) < 1 && dash === 6 ? 'dashed' :
      whole && Math.abs(gap - 6) < 1 && dash === 0 ? 'dotted' : strokeDasharray;
    return `${strokeWidth} ${style}`;
  });
  const sizes = () => page.evaluate(ids => ids.map(id => {
    const { offsetWidth, offsetHeight } = window.app.renderer.nodeElements.get(id);
    return [offsetWidth, offsetHeight];
  }), ids);

  // The default look and the three borders come between the colors and the icons.
  expect(await menu.locator('.context-colors > [role="group"]').evaluateAll(all => all.map(el => el.id)))
    .toEqual(['context-color-picker', 'context-border-picker', 'context-icon-picker']);
  expect(await menu.locator('.border-option').evaluateAll(all => all.map(el => el.dataset.border))).toEqual(['', 'solid', 'dashed', 'dotted']);

  const before = await sizes();
  await page.evaluate(id => window.app.mindmap.updateNode(id, { color: '#3B82F6' }), ids[2]);
  for (const [i, border] of ['solid', 'dashed', 'dotted'].entries()) {
    await pick(ids[i], border);
    await expect.poll(() => look(ids[i])).toBe(`2px ${border}`);
  }
  // A border changes no node's size, so nothing on the map moves.
  await page.waitForTimeout(400);
  const after = await sizes();
  expect(after.slice(0, 2)).toEqual(before.slice(0, 2));

  // The first button restores the default look and is marked while the node has it.
  await pick(ids[0], '');
  await expect.poll(() => look(ids[0])).toBeNull();
  await card(ids[0]).dispatchEvent('contextmenu', { clientX: 20, clientY: 20 });
  await expect(option('')).toHaveAttribute('aria-pressed', 'true');
  await activate(option(''), hasTouch);
  await expect.poll(() => look(ids[0])).toBeNull();
  await pick(ids[0], 'solid');

  // Picking the same border again restores the default look, and undo brings it back.
  await card(ids[1]).dispatchEvent('contextmenu', { clientX: 20, clientY: 20 });
  await expect(option('dashed')).toHaveAttribute('aria-pressed', 'true');
  await activate(option('dashed'), hasTouch);
  await expect.poll(() => look(ids[1])).toBeNull();
  await page.evaluate(() => window.app.undo());
  await expect.poll(() => look(ids[1])).toBe('2px dashed');

  // Saving, exporting and copying the branch keep the border. Unknown values are ignored.
  const kept = await page.evaluate(async ids => {
    const { mindmap } = window.app;
    const { createMapSVG } = await import('/js/map_snapshot.js');
    const { svg } = await createMapSVG({
      canvasEl: document.querySelector('#canvas-transform'), svgEl: document.querySelector('#svg-connectors') });
    const copy = mindmap.copySubtree(ids[1]);
    const exported = [...svg.querySelectorAll('[data-node-border]')].map(el => el.dataset.nodeBorder).sort();
    const css = svg.querySelector('style').textContent.includes('.node-border rect');
    mindmap.fromJSON(JSON.parse(JSON.stringify(mindmap.toJSON())));
    const reopened = ids.map(id => mindmap.findNode(id).borderStyle);
    mindmap.updateNode(ids[1], { borderStyle: 'url(x)' });
    return { exported, css, copied: copy.borderStyle, reopened };
  }, ids);
  expect(kept).toEqual({ exported: ['dashed', 'dotted', 'solid'], css: true, copied: 'dashed', reopened: ['solid', 'dashed', 'dotted'] });
  await expect.poll(() => look(ids[1])).toBeNull();
});

test('each Drive connection guide sits next to its own input', async ({ page, hasTouch }) => {
  await page.goto('/');
  await activate(page.locator('#btn-gdrive'), hasTouch);

  const methods = page.locator('.gdrive-method');
  const openBox = await page.locator('#btn-gdrive-open-file').boundingBox();
  const firstBox = await methods.first().boundingBox();
  expect(openBox.y + openBox.height).toBeLessThanOrEqual(firstBox.y);
  await expect(methods).toHaveCount(2);
  for (const [index, title, input] of [
    [0, 'cách 1 · Access Token', '#gdrive-access-token'],
    [1, 'cách 2 · OAuth Client ID', '#gdrive-client-id'],
  ]) {
    const method = methods.nth(index);
    const guide = method.locator('.gdrive-guide').first();
    await expect(guide.locator('summary')).toContainText(title);
    await expect(method.locator(input)).toBeVisible();
    await activate(guide.locator('summary'), hasTouch);
    await expect(guide.locator('ol')).toBeVisible();
    const guideBox = await guide.boundingBox();
    const inputBox = await method.locator(input).boundingBox();
    // The token box is above its guide, the Client ID box is below.
    if (index === 0) expect(guideBox.y).toBeGreaterThanOrEqual(inputBox.y + inputBox.height);
    else expect(inputBox.y).toBeGreaterThanOrEqual(guideBox.y + guideBox.height);
  }

  // One press copies each boxed text of the token guide.
  await page.evaluate(() => {
    window.copied = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied.push(text); } } });
  });
  const copies = methods.first().locator('[data-copy-code]');
  await expect(copies).toHaveCount(3);
  for (const copy of await copies.all()) await activate(copy, hasTouch);
  expect(await page.evaluate(() => window.copied)).toEqual([
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/drive',
    '"access_token":',
  ]);

  // The map's own link sits between the save button and auto-save.
  await page.evaluate(() => { document.querySelector('#gdrive-link-row').hidden = false; });
  const [save, link, auto] = await Promise.all(['#btn-gdrive-save-current', '#gdrive-link-row', '.gdrive-auto-save']
    .map(selector => page.locator(selector).boundingBox()));
  expect(link.y).toBeGreaterThanOrEqual(save.y + save.height);
  expect(auto.y).toBeGreaterThanOrEqual(link.y + link.height);
  expect(await page.locator('.gdrive-dialog').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('one press signs in to Drive with the copied token, and other copied text is not sent', async ({ page, hasTouch }) => {
  await page.goto('/');
  const sent = [];
  await page.route('https://www.googleapis.com/**', route => {
    sent.push(route.request().headers().authorization);
    return route.fulfill({ json: { user: { displayName: 'Mock', emailAddress: 'mock@example.com', permissionId: '1' }, files: [] } });
  });
  await page.evaluate(() => {
    window.clip = 'my-password';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => {
      if (window.clip === null) throw new DOMException('Denied', 'NotAllowedError');
      return window.clip;
    } } });
  });
  await activate(page.locator('#btn-gdrive'), hasTouch);
  const paste = page.locator('#btn-paste-gdrive-token');
  await activate(paste, hasTouch);
  await expect(page.locator('#gdrive-error')).toContainText('ya29.');

  // A blocked clipboard leaves the box ready for a normal paste.
  await page.evaluate(() => { window.clip = null; });
  await activate(paste, hasTouch);
  await expect(page.locator('#gdrive-access-token')).toBeFocused();
  expect(sent).toEqual([]);

  await page.evaluate(() => { window.clip = '  "ya29.mock-1_A"\n'; });
  await activate(paste, hasTouch);
  await expect(page.locator('#gdrive-user-email')).toContainText('mock@example.com');
  expect(sent[0]).toBe('Bearer ya29.mock-1_A');
  await expect(page.locator('#gdrive-error')).toBeHidden();

  // Any part of the Playground response works too, and only the access token is sent.
  const rest = '", \n  "expires_in": 3599, \n  "scope": "https://www.googleapis.com/auth/drive", \n  "refresh_token": "1//04mock-L9Ir';
  for (const [index, before] of ['"access_token": "', '{\n  "access_token": "', 'token": "', ''].entries()) {
    sent.length = 0;
    await page.evaluate(text => { window.clip = text; }, `${before}ya29.mock-${index}${rest}`);
    await activate(paste, hasTouch);
    await expect.poll(() => sent[0]).toBe(`Bearer ya29.mock-${index}`);
  }
  // The same text pasted by hand works with the other button.
  sent.length = 0;
  await page.locator('#gdrive-access-token').fill(`"access_token": "ya29.typed${rest}`);
  await activate(page.locator('#btn-save-gdrive-token'), hasTouch);
  await expect.poll(() => sent[0]).toBe('Bearer ya29.typed');
  // A refresh token alone is not an access token.
  sent.length = 0;
  await page.evaluate(() => { window.clip = '"refresh_token": "1//04mock-L9Ir"'; });
  await activate(paste, hasTouch);
  await expect(page.locator('#gdrive-error')).toContainText('ya29.');
  expect(sent).toEqual([]);
});

test('wrapped text of a list item lines up with the text after its marker', async ({ page }) => {
  const long = 'dsfdsff dsf ds dsd fdsf df dsf sdf dsfdsf dsf sdfsdfds '.repeat(4).trim();
  const stored = [
    'Đoạn thường ' + long,
    '• ' + long,
    '    • <b>' + long + '</b>',
    '12. ' + long,
    '<b>• ' + long,
    '• đậm</b> ' + long,
    '• công thức $x^2$ ' + long,
    '',
    '• ngắn<table class="mf-table"><tbody><tr><td>Ô</td></tr></tbody></table>',
    '<div>• trong khối ' + long + '</div>cuối',
  ].join('<br>');
  const id = await page.evaluate(text => {
    const { mindmap } = window.app;
    mindmap.updateNode(mindmap.root.id, { text });
    return mindmap.root.id;
  }, stored);
  const text = page.locator(`[data-node-id="${id}"] .node-text`);
  await expect(text.locator('.list-line')).toHaveCount(8);

  // The left edge of each visual row after the first equals that of the first word.
  const offsets = () => text.evaluate(element => [...element.querySelectorAll('.list-line')].map(line => {
    const scale = element.getBoundingClientRect().width / element.offsetWidth;
    const marker = line.querySelector('.list-marker').getBoundingClientRect();
    const rows = new Map();
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement.closest('.list-marker, .katex-rendered')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        const row = Math.round((rect.top + rect.height / 2 - marker.top) / scale / 12);
        if (rect.width) rows.set(row, Math.min(rows.get(row) ?? Infinity, rect.left));
      }
    }
    return { rows: rows.size, off: Math.max(...[...rows.values()].map(left => Math.abs(left - marker.right) / scale)) };
  }));
  const check = async () => {
    const lines = await offsets();
    expect(lines.filter(line => line.rows > 1)).toHaveLength(7);
    for (const line of lines) expect(line.off).toBeLessThan(1);
  };
  await check();
  // The indent follows the font size, and the stored text stays as it was written.
  await page.evaluate(nodeId => window.app.mindmap.updateNode(nodeId, { fontSize: 28 }), id);
  await expect(text).toHaveCSS('font-size', '28px');
  await check();
  expect(await page.evaluate(() => window.app.mindmap.root.text)).toBe(stored);
  const plain = html => html.replace(/<[^>]*>/g, '');
  const read = await text.evaluate(element => {
    const { renderer } = window.app;
    const copy = element.cloneNode(true);
    copy.querySelectorAll('.katex-rendered').forEach(formula => formula.replaceWith('$x^2$'));
    return renderer.getNodeTextHTML(copy);
  });
  expect(read).not.toContain('list-');
  expect(plain(read)).toBe(plain(stored));
  // A line that is not a list keeps its place.
  await expect(text.locator('.list-line', { hasText: 'Đoạn thường' })).toHaveCount(0);
});

test('a closed Google window points to the error list and a disabled Drive API to its page', async ({ page, hasTouch }) => {
  await page.evaluate(() => {
    window.google = { accounts: { oauth2: { initTokenClient: config => ({
      requestAccessToken() {
        if (window.grant) config.callback({ access_token: 'mock', scope: config.scope, expires_in: 3600 });
        else config.error_callback({ type: 'popup_closed' });
      }
    }) } } };
  });
  await page.route('https://www.googleapis.com/**', route => route.fulfill({
    status: 403, json: { error: { code: 403, errors: [{ reason: 'accessNotConfigured' }] } }
  }));
  await activate(page.locator('#btn-gdrive'), hasTouch);
  await page.locator('#gdrive-client-id').fill('123456-mock.apps.googleusercontent.com');
  await activate(page.locator('#btn-gdrive-auth'), hasTouch);
  await expect(page.locator('#gdrive-error')).toBeVisible();
  await expect(page.locator('#gdrive-error-guide')).toContainText('origin_mismatch');
  await expect(page.locator('#gdrive-error-guide dl')).toBeVisible();

  await page.evaluate(() => { window.grant = true; });
  await activate(page.locator('#btn-gdrive-auth'), hasTouch);
  await expect(page.locator('#gdrive-error a')).toHaveAttribute('href', /drive\.googleapis\.com\?project=123456$/);
});

test('Ctrl + click selects several nodes, which are coloured, moved, copied and deleted together', async ({ page, hasTouch }) => {
  test.skip(hasTouch, 'Several nodes are picked with a mouse and the Ctrl key.');
  const ids = await page.evaluate(() => {
    const { mindmap, canvas } = window.app;
    const root = mindmap.root;
    root.children = [];
    mindmap._rebuildNodeMap();
    const add = (parent, text) => mindmap.addChild(parent, text).id;
    const a = add(root.id, 'Nhánh A'), b = add(root.id, 'Nhánh B'), c = add(root.id, 'Nhánh C'), d = add(root.id, 'Nhánh D');
    const a1 = add(a, 'Con A1');
    mindmap.addConnection(a1, b);
    mindmap.selectNode(root.id);
    window.app._doRenderMap();
    canvas.fitToView(window.app.lastBounds, 80, false);
    return { root: root.id, a, b, c, d, a1 };
  });
  const node = key => page.locator(`.mindmap-node[data-node-id="${ids[key]}"]`);
  const pick = async (...keys) => { for (const key of keys) await node(key).click({ modifiers: ['Control'] }); };
  const settle = () => page.waitForFunction(() => !window.app.renderPending && !window.app.renderer.connectorAnimFrame);
  const state = () => page.evaluate(names => {
    const { mindmap, history } = window.app;
    const name = id => Object.keys(names).find(key => names[key] === id) ?? 'new';
    return {
      picked: [...mindmap.selectedIds].map(name).join(' '),
      last: mindmap.selectedNodeId && name(mindmap.selectedNodeId),
      children: Object.fromEntries(Object.entries(names).filter(([, id]) => mindmap.findNode(id))
        .map(([key, id]) => [key, mindmap.findNode(id).children.map(child => name(child.id)).join(' ')])),
      colors: Object.keys(names).filter(key => mindmap.findNode(names[key])?.color).join(' '),
      links: mindmap.connections.length,
      steps: history.undoStack.length
    };
  }, ids);
  await settle();

  // The app selected the central topic by itself, so it is not part of the group.
  await pick('b', 'a');
  await expect(page.locator('.mindmap-node.selected')).toHaveCount(2);
  await expect(node('a')).not.toHaveClass(/also-selected/);
  await expect(node('b')).toHaveClass(/also-selected/);
  await pick('b');
  expect((await state()).picked).toBe('a');
  await pick('b');

  // A miss, a slip of the hand and a right click keep the group.
  await page.locator('#mindmap-canvas').click({ position: { x: 640, y: 640 }, modifiers: ['Control'] });
  const box = await node('b').boundingBox();
  await page.keyboard.down('Control');
  await page.mouse.move(box.x + 12, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 26, box.y + 14, { steps: 3 });
  await page.keyboard.up('Control');
  await page.mouse.up();
  let now = await state();
  expect(now.picked).toBe('a');
  expect(now.children.root).toBe('a b c d');
  await pick('b');
  const before = (await state()).steps;
  await node('a').click({ button: 'right' });
  await expect(page.locator('#context-group')).toBeVisible();
  await expect(page.locator('#context-group strong')).toContainText('2');
  await page.locator('#context-color-picker .color-swatch[data-color]:not([data-color=""])').first().click();
  now = await state();
  expect(now).toMatchObject({ colors: 'a b', picked: 'b a', steps: before + 1 });
  await page.keyboard.press('Control+z');
  now = await state();
  expect(now).toMatchObject({ colors: '', picked: 'b a' });

  // Dragging one node of the group to an empty place moves both by the same distance.
  await settle();
  const place = () => page.evaluate(names => ['a', 'b', 'a1', 'c'].map(key => {
    const { x, y } = window.app.lastLayoutData.find(info => info.id === names[key]);
    return [x, y];
  }), ids);
  const drag = async (from, x, y) => {
    const start = await node(from).boundingBox();
    await page.mouse.move(start.x + 12, start.y + 10);
    await page.mouse.down();
    await page.mouse.move(start.x + 30, start.y + 20);
    await page.mouse.move(x ?? start.x + 12, y ?? start.y + 70, { steps: 4 });
    await page.mouse.up();
    await settle();
  };
  await pick('a1');
  const old = await place(), steps = (await state()).steps;
  await drag('a');
  const moved = await place();
  const shift = i => [moved[i][0] - old[i][0], moved[i][1] - old[i][1]];
  expect(Math.abs(shift(0)[1])).toBeGreaterThan(20);
  for (const i of [1, 2]) for (const axis of [0, 1]) expect(Math.abs(shift(i)[axis] - shift(0)[axis])).toBeLessThanOrEqual(2);
  expect(shift(3)).toEqual([0, 0]);
  expect(await state()).toMatchObject({ picked: 'b a a1', steps: steps + 1 });
  await page.keyboard.press('Control+z');
  await settle();

  // A child picked together with its parent stays in it, whichever way the group moves.
  const target = await node('d').boundingBox();
  await drag('b', target.x + target.width / 2, target.y + target.height / 2);
  now = await state();
  expect(now.children).toMatchObject({ root: 'c d', d: 'a b', a: 'a1' });
  await page.keyboard.press('Control+z');
  await settle();
  expect((await state()).children).toMatchObject({ root: 'a b c d', d: '', a: 'a1' });

  await page.keyboard.press('Control+x');
  await expect(page.locator('.cut-pending')).toHaveCount(2);
  await node('d').click();
  await page.keyboard.press('Control+v');
  expect((await state()).children).toMatchObject({ root: 'c d', d: 'a b', a: 'a1' });
  await page.keyboard.press('Control+z');
  await settle();

  // Copies keep the line between two copied branches.
  await node('a').click();
  await pick('b');
  await page.locator('#btn-copy-branch').evaluate(button => button.click());
  await node('c').click();
  await page.evaluate(() => window.app.pasteBranch());
  now = await state();
  expect(now.children.c).toBe('new new');
  expect(now.links).toBe(2);
  expect(await page.evaluate(id => window.app.mindmap.findNode(id).children.map(child => child.text), ids.c)).toEqual(['Nhánh A', 'Nhánh B']);

  // Deleting keeps the central topic and is undone in one step.
  await node('root').click();
  await pick('a', 'b', 'a1');
  await page.keyboard.press('Delete');
  now = await state();
  expect(now.children.root).toBe('c d');
  expect(now.picked).toBe('root');
  await page.locator('.toast-action').click();
  expect((await state()).children).toMatchObject({ root: 'a b c d', a: 'a1' });

  // Folding a branch takes its nodes out of the group, so none is changed unseen.
  await settle();
  await node('b').click();
  await pick('a1', 'c');
  await page.evaluate(id => window.app.mindmap.toggleCollapse(id), ids.a);
  expect((await state()).picked).toBe('b c');
  await node('c').click();
  await expect(page.locator('.mindmap-node.selected')).toHaveCount(1);
});

test('where nodes overlap, the one closer to the central topic is on top, in the map and in exports', async ({ page }) => {
  const ids = await page.evaluate(() => {
    const { mindmap, canvas } = window.app;
    const root = mindmap.root;
    root.children = [];
    mindmap._rebuildNodeMap();
    const add = (parent, text) => mindmap.addChild(parent, text).id;
    const a = add(root.id, 'Nhánh A'), b = add(root.id, 'Nhánh B');
    // B's child is made first, so the order of creation alone would put it below A's.
    const b1 = add(b, 'Con B1'), a1 = add(a, 'Con A1'), a2 = add(a1, 'Cháu A2');
    mindmap.selectNode(root.id);
    window.app._doRenderMap();
    canvas.fitToView(window.app.lastBounds, 80, false);
    return { root: root.id, a, b, a1, b1, a2 };
  });
  // Puts the two nodes on the same spot and says which one is seen there.
  const front = (first, second, state = '') => page.evaluate(async ([names, first, second, state]) => {
    const { renderer, mindmap } = window.app;
    window.app._doRenderMap();
    mindmap.selectNode(names[state || 'root']);
    await new Promise(requestAnimationFrame);
    const [one, two] = [first, second].map(key => renderer.nodeElements.get(names[key]));
    const { left, top } = one.style;
    two.style.left = left;
    two.style.top = top;
    const box = one.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + 8, box.top + box.height / 2).closest('.mindmap-node');
    return Object.keys(names).find(key => names[key] === hit?.dataset.nodeId);
  }, [ids, first, second, state]);

  // Parent over child, also while the child is selected.
  expect(await front('a', 'a1')).toBe('a');
  expect(await front('a', 'a1', 'a1')).toBe('a');
  expect(await front('root', 'a2', 'a2')).toBe('root');
  // Another branch: the level decides, on either side.
  expect(await front('b', 'a1')).toBe('b');
  expect(await front('a', 'b1', 'b1')).toBe('a');
  expect(await front('b1', 'a2', 'a2')).toBe('b1');
  // Same level: the higher branch, unless the other node is selected.
  expect(await front('a', 'b')).toBe('a');
  expect(await front('a1', 'b1')).toBe('a1');
  expect(await front('a1', 'b1', 'b1')).toBe('b1');

  // Two children of one parent: the higher one, also when it was made last or moved there.
  const stacked = () => page.evaluate(names => {
    window.app._doRenderMap();
    const stack = key => Number(window.app.renderer.nodeElements.get(names[key]).style.getPropertyValue('--node-stack'));
    return Object.keys(names).sort((x, y) => stack(y) - stack(x)).join(' ');
  }, ids);
  expect(await stacked()).toBe('root a b a1 b1 a2');
  const move = (key, y) => page.evaluate(([id, y]) => {
    const { mindmap, lastLayoutData } = window.app;
    const parent = lastLayoutData.find(info => info.id === mindmap.getParent(id).id);
    mindmap.setNodePosition(id, parent.x + 200, parent.y + y, parent.x, parent.y);
  }, [ids[key], y]);
  await move('b', -300);
  // The children of B follow it, although A1 itself is now higher than B1.
  await move('b1', 900);
  expect(await stacked()).toBe('root b a b1 a1 a2');
  await move('b', 300);
  await move('b1', 0);
  expect(await stacked()).toBe('root a b a1 b1 a2');

  // The node being edited is in front of all.
  await page.evaluate(id => { window.app._doRenderMap(); window.app.renderer.startEditing(id); }, ids.a2);
  const z = key => page.locator(`.mindmap-node[data-node-id="${ids[key]}"]`).evaluate(el => Number(getComputedStyle(el).zIndex));
  expect(await z('a2')).toBeGreaterThan(await z('root'));
  await page.evaluate(id => window.app.renderer.stopEditing(id), ids.a2);

  const drawn = await page.evaluate(async () => {
    const { createMapSVG } = await import('/js/map_snapshot.js');
    const { svg } = await createMapSVG({ canvasEl: document.getElementById('canvas-transform'), svgEl: document.getElementById('svg-connectors') });
    return [...svg.querySelectorAll('.mindmap-nodes-layer .node-text')].map(el => el.textContent.trim());
  });
  expect(drawn.slice(0, 5)).toEqual(['Cháu A2', 'Con B1', 'Con A1', 'Nhánh B', 'Nhánh A']);
});

test('a branch line lies over what the node it leads to lies over, and free lines lie under all', async ({ page, hasTouch }) => {
  const ids = await page.evaluate(() => {
    const { mindmap, canvas, renderer } = window.app;
    const root = mindmap.root;
    root.children = [];
    mindmap._rebuildNodeMap();
    const add = (parent, text) => mindmap.addChild(parent, text).id;
    const a = add(root.id, 'A'), b = add(root.id, 'B'), c = add(root.id, 'C');
    const a1 = add(a, 'A1'), a2 = add(a, 'A2'), b1 = add(b, 'B1'), d = add(b1, 'D');
    // The line from A to A1 runs through D (lower), A2 (same parent), B1 (same level, under A1) and C (higher).
    const row = { a: [200, 0], d: [340, 0], a2: [480, 0], b1: [620, 0], c: [760, 0], a1: [900, 0], b: [200, 300] };
    const names = { a, b, c, d, a1, a2, b1 };
    for (const [key, [x, y]] of Object.entries(row)) {
      const node = mindmap.findNode(names[key]);
      delete node.relativeX; delete node.relativeY;
      Object.assign(node, { customX: x, customY: y, customWidth: 80, customHeight: 52 });
    }
    mindmap.updateNode(a1, { lineColor: '#ff0000', lineWidth: 8 });
    mindmap.addConnection(a, d);
    mindmap.addConnection(d, c);
    mindmap.selectNode(root.id);
    window.app._doRenderMap();
    canvas.fitToView(window.app.lastBounds, 40, false);
    return { root: root.id, ...names };
  });
  await page.mouse.move(0, 0);
  const settle = () => page.waitForFunction(() => !window.app.renderPending && !window.app.renderer.connectorAnimFrame);
  // Red at the point of the node through which the line runs: the line is in front.
  const seen = async () => {
    await settle();
    const shot = (await page.screenshot()).toString('base64');
    return page.evaluate(async ([shot, ids]) => {
      const read = async (source, place) => {
        const canvas = document.createElement('canvas');
        canvas.width = source.width; canvas.height = source.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(source, 0, 0);
        return ['d', 'a2', 'b1', 'c'].filter(key => {
          const [x, y] = place(key);
          const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
          return r > 180 && g < 90 && b < 90;
        }).join(' ');
      };
      const image = new Image();
      image.src = 'data:image/png;base64,' + shot;
      await image.decode();
      const ratio = image.width / innerWidth;
      const path = window.app.renderer.connectorElements.get(ids.a + '-' + ids.a1);
      const y = path.getPointAtLength(0).y;
      // Near the left edge, away from the text.
      const point = key => [window.app.lastLayoutData.find(info => info.id === ids[key]).x + 6, y];
      const matrix = path.getScreenCTM();
      const screen = await read(image, key => {
        const at = new DOMPoint(...point(key)).matrixTransform(matrix);
        return [at.x * ratio, at.y * ratio];
      });
      const { createMapSVG, renderMapToCanvas } = await import('/js/map_snapshot.js');
      const options = { canvasEl: document.getElementById('canvas-transform'), svgEl: document.getElementById('svg-connectors'), scale: 1, background: '#ffffff' };
      const { bounds } = await createMapSVG(options);
      const picture = await renderMapToCanvas(options);
      const scale = picture.width / bounds.width;
      const exported = await read(picture, key => { const [x, y] = point(key); return [(x - bounds.x) * scale, (y - bounds.y) * scale]; });
      return { screen, exported };
    }, [shot, ids]);
  };
  expect(await seen()).toEqual({ screen: 'd b1', exported: 'd b1' });
  // With B above A, B1 lies over A1 and so over its line.
  const moveB = y => page.evaluate(([id, y]) => { window.app.mindmap.findNode(id).customY = y; window.app._doRenderMap(); }, [ids.b, y]);
  await moveB(-120);
  expect(await seen()).toEqual({ screen: 'd', exported: 'd' });
  await moveB(300);

  // Free lines come first, then branch lines; in each group the one to the higher level is last.
  expect(await page.evaluate(ids => {
    const { connectorElements, svg } = window.app.renderer;
    const [low, high] = window.app.mindmap.connections.map(conn => connectorElements.get('free-' + conn.id));
    const line = (from, to) => connectorElements.get(ids[from] + '-' + ids[to]);
    const order = [low, high, line('b1', 'd'), line('b', 'b1'), line('a', 'a1'), line('root', 'b'), line('root', 'a')].map(path => [...svg.children].indexOf(path));
    return order.every((place, index) => !index || place > order[index - 1]);
  }, ids)).toBe(true);

  // The part of the line over a node leaves clicks to the node.
  const under = await page.locator(`.mindmap-node[data-node-id="${ids.d}"]`).boundingBox();
  await activate({ click: () => page.mouse.click(under.x + 4, under.y + under.height / 2), tap: () => page.touchscreen.tap(under.x + 4, under.y + under.height / 2) }, hasTouch);
  expect(await page.evaluate(() => window.app.mindmap.selectedNodeId)).toBe(ids.d);

  // Nothing is left of the red line once it crosses no lower node.
  await page.evaluate(low => {
    for (const id of low) window.app.mindmap.findNode(id).customY = -250;
    window.app._doRenderMap();
  }, [ids.d, ids.b1]);
  await settle();
  await expect(page.locator('.line-layer .line-over-node[stroke-width="8"]')).toHaveCount(0);
});

test('dragging an empty area with the mouse moves the map, and Shift + wheel moves it sideways', async ({ page, hasTouch }) => {
  test.skip(hasTouch, 'Mouse only');
  const root = page.locator('.root-node');
  const place = async () => { const { x, y } = await root.boundingBox(); return [Math.round(x), Math.round(y)]; };
  const selected = () => page.evaluate(() => window.app.mindmap.selectedNodeId);
  const moved = async (from, dx, dy) => {
    await expect.poll(async () => { const [x, y] = await place(); return [x - from[0], y - from[1]]; }).toEqual([dx, dy]);
  };
  await page.waitForFunction(() => !window.app.renderPending && !window.app.renderer.connectorAnimFrame);
  await page.evaluate(() => window.app.canvas.centerOnPoint(0, 0, false));
  await root.click();
  const id = await selected();
  expect(id).toBeTruthy();
  const empty = { x: 640, y: 640 };
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y).closest('.mindmap-node'), empty)).toBe(false);

  // The map follows the pointer, and the selected node stays selected.
  let from = await place();
  await drawGesture(page, null, [empty, { x: 600, y: 600 }, { x: 520, y: 590 }]);
  await moved(from, -120, -50);
  expect(await selected()).toBe(id);
  from = await place();
  await page.mouse.move(700, 500);
  await moved(from, 0, 0);

  // Wheel: up and down. With Shift: sideways only, also where the system swaps the axes itself.
  await page.mouse.move(empty.x, empty.y);
  await page.mouse.wheel(0, 60);
  await moved(from, 0, -60);
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 40);
  await moved(from, -40, -60);
  await page.mouse.wheel(-30, 0);
  await moved(from, -10, -60);
  await page.keyboard.up('Shift');

  // Dragging a node still moves the node only.
  const view = () => page.evaluate(() => [window.app.canvas.translateX, window.app.canvas.translateY]);
  const before = await view();
  const box = await root.boundingBox();
  await drawGesture(page, null, [{ x: box.x + 15, y: box.y + 12 }, { x: box.x + 40, y: box.y + 30 }, { x: box.x + 60, y: box.y + 60 }]);
  expect(await view()).toEqual(before);

  // A drag keeps the caret in an open field; a click, even with a tiny slip, still deselects and leaves the field.
  await root.click();
  await page.locator('#map-name').focus();
  await drawGesture(page, null, [empty, { x: 660, y: 620 }]);
  await expect(page.locator('#map-name')).toBeFocused();
  expect(await selected()).toBeTruthy();
  await drawGesture(page, null, [empty, { x: 641, y: 641 }]);
  await expect(page.locator('#map-name')).not.toBeFocused();
  expect(await selected()).toBeNull();

  // The pen draws; it does not move the map.
  const still = await view();
  await page.evaluate(() => window.app.drawing.setActive(true));
  await drawGesture(page, null, [{ x: 300, y: 500 }, { x: 340, y: 480 }, { x: 380, y: 500 }]);
  expect(await view()).toEqual(still);
  expect(await page.evaluate(() => window.app.mindmap.drawings.length)).toBe(1);
});

test('the node editor keeps one row of tools and opens the other rows below it', { tag: '@first-visit' }, async ({ page, hasTouch }) => {
  await openRootEditor(page, hasTouch);
  const field = page.locator('#right-editor-content');
  const expand = page.locator('#right-fmt-expand');
  const formatting = ['font-family', 'font-size', 'font-grow', 'font-shrink', 'bold', 'italic', 'underline', 'strike', 'indent', 'outdent'];
  const always = ['undo', 'redo', 'bullet-list', 'numbered-list', 'color-btn', 'highlight-btn', 'align-left', 'align-center', 'align-right', 'expand', 'insert'];
  const insert = ['math-btn', 'drawing-btn', 'note', 'more'];
  const boxes = names => Promise.all(names.map(name => page.locator(`#right-fmt-${name}`).boundingBox()));
  const bar = await page.locator('#right-formatting-toolbar').boundingBox();
  const inside = box => box.x >= bar.x && box.x + box.width <= bar.x + bar.width;

  const row = await boxes(always);
  expect(new Set(row.map(box => Math.round(box.y + box.height / 2))).size).toBe(1);
  expect(row.every(inside)).toBe(true);
  if (!hasTouch) expect(row.every(box => box.width >= 41 && box.height >= 41)).toBe(true);
  for (const name of [...formatting, ...insert]) await expect(page.locator(`#right-fmt-${name}`)).toBeHidden();

  await field.fill('Chữ cần in đậm');
  await selectEditorText(field, 'in đậm');
  await activate(expand, hasTouch);
  await expect(expand).toHaveAttribute('aria-expanded', 'true');
  await expect(field).toBeFocused();
  const tools = await boxes(formatting);
  const [first] = await boxes(['undo']);
  const insertAll = page.locator('#right-fmt-insert');
  await activate(insertAll, hasTouch);
  await expect(field).toBeFocused();
  const lower = await boxes(insert);
  expect(lower.every(inside)).toBe(true);
  expect(tools.every(box => inside(box) && box.y >= first.y + first.height && box.y + box.height <= lower[0].y)).toBe(true);

  // The selected words are still the ones formatted, and the row stays for the next tool.
  await activate(page.locator('#right-fmt-bold'), hasTouch);
  await activate(page.locator('#right-fmt-italic'), hasTouch);
  const styleOf = text => field.evaluate((editor, value) => {
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.data.includes(value)) continue;
      const { fontWeight, fontStyle } = getComputedStyle(node.parentElement);
      return [node.data, Number(fontWeight) >= 600, fontStyle];
    }
    return null;
  }, text);
  expect(await styleOf('in đậm')).toEqual(['in đậm', true, 'italic']);
  expect((await styleOf('Chữ cần'))?.slice(1)).toEqual([false, 'normal']);

  // Open or closed, the row stays that way after saving, on another node, and after a reload.
  const more = page.locator('#right-fmt-more');
  const extra = ['table', 'link', 'image-btn', 'cite'];
  for (const name of extra) await expect(page.locator(`#right-fmt-${name}`)).toBeHidden();
  await activate(more, hasTouch);
  const added = await boxes(extra);
  const [formula] = await boxes(['math-btn']);
  const text = await field.boundingBox();
  expect(new Set(added.map(box => Math.round(box.y))).size).toBe(1);
  expect(added.every(box => inside(box) && box.y >= formula.y + formula.height && box.y + box.height <= text.y)).toBe(true);
  // Using a tool leaves its row open.
  await activate(page.locator('#right-fmt-table'), hasTouch);
  await expect(field.locator('table')).toBeVisible();
  await expect(page.locator('#right-more-tools')).toBeVisible();
  const edit = child => page.evaluate(other => {
    const { root } = window.app.mindmap;
    window.app.openRightEditorPanel(other ? root.children[0].id : root.id);
  }, child);
  for (const open of [true, false]) {
    if (!open) {
      await activate(expand, hasTouch);
      await activate(more, hasTouch);
      await activate(insertAll, hasTouch);
    }
    const check = async () => {
      await expect(page.locator('#right-editor-panel')).toHaveClass(/\bopen\b/);
      for (const [button, row] of [[expand, '#right-text-tools'], [insertAll, '#right-insert-tools'], [more, '#right-more-tools']]) {
        await expect(page.locator(row)).toBeVisible({ visible: open });
        await expect(button).toHaveAttribute('aria-expanded', String(open));
      }
    };
    await activate(page.locator('#btn-apply-right-editor'), hasTouch);
    await edit(true);
    await check();
    await activate(page.locator('#btn-close-right-editor'), hasTouch);
    await edit(false);
    await check();
    await page.reload();
    await expect(page.locator('.root-node .node-text')).toBeVisible();
    await edit(false);
    await check();
  }

  // Closing the lower part hides both of its rows, and opening it again brings both back.
  await activate(insertAll, hasTouch);
  await activate(more, hasTouch);
  await activate(insertAll, hasTouch);
  for (const name of [...insert, ...extra]) await expect(page.locator(`#right-fmt-${name}`)).toBeHidden();
  await activate(insertAll, hasTouch);
  for (const name of [...insert, ...extra]) await expect(page.locator(`#right-fmt-${name}`)).toBeVisible();
  await activate(more, hasTouch);

  // With the phone keyboard up and all rows open, the text being typed is still in view.
  if (!hasTouch) return;
  await activate(expand, hasTouch);
  await activate(more, hasTouch);
  await page.setViewportSize({ width: 360, height: 340 });
  await field.evaluate(editor => {
    editor.closest('.right-editor-body').scrollTop = 0;
    editor.focus({ preventScroll: true });
  });
  await expect.poll(() => field.evaluate(editor => {
    const body = editor.closest('.right-editor-body').getBoundingClientRect();
    const box = editor.getBoundingClientRect();
    return box.height >= 50 && box.top >= body.top - 1 && box.bottom <= body.bottom + 1;
  })).toBe(true);
});

test('the dot of a line shows on the parent also where a child is tucked under it', async ({ page }) => {
  const ids = await page.evaluate(() => {
    const { mindmap, canvas } = window.app;
    const root = mindmap.root;
    root.children = [];
    mindmap._rebuildNodeMap();
    const a = mindmap.addChild(root.id, 'Node').id, a1 = mindmap.addChild(a, 'Child').id;
    for (const [id, x, y] of [[a, 200, 0], [a1, 360, 40]]) {
      const node = mindmap.findNode(id);
      delete node.relativeX; delete node.relativeY;
      Object.assign(node, { customX: x, customY: y, customWidth: 180, customHeight: 60, lineColor: '#ff0000' });
    }
    mindmap.selectNode(root.id);
    window.app._doRenderMap();
    canvas.fitToView(window.app.lastBounds, 40, false);
    return { a, a1 };
  });
  await page.waitForFunction(() => !window.app.renderPending && !window.app.renderer.connectorAnimFrame);
  const dot = await page.evaluate(({ a, a1 }) => {
    const { connectorElements, nodeElements } = window.app.renderer;
    const element = connectorElements.get(`${a}-${a1}-start`);
    const [box, parent, child] = [element, nodeElements.get(a), nodeElements.get(a1)].map(el => el.getBoundingClientRect());
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    // Dots let clicks through, so make this one visible to the hit test.
    element.style.pointerEvents = 'auto';
    return { overlap: child.left < parent.right && child.top < parent.bottom,
      onEdge: Math.min(Math.abs(x - parent.right), Math.abs(y - parent.bottom)) < 2,
      seen: document.elementFromPoint(x, y) === element };
  }, ids);
  expect(dot).toEqual({ overlap: true, onEdge: true, seen: true });
});

test('tapping nodes with a finger while Ctrl is held selects several of them', async ({ page, hasTouch, browserName }) => {
  test.skip(!hasTouch || browserName !== 'chromium', 'Uses the Chromium touchscreen input session.');
  const ids = await page.evaluate(() => {
    const { mindmap, canvas } = window.app;
    const ids = ['Một', 'Hai', 'Ba'].map(text => mindmap.addChild(mindmap.root.id, text).id);
    window.app._doRenderMap();
    canvas.fitToView(window.app.lastBounds, 80, false);
    return ids;
  });
  await page.waitForFunction(() => !window.app.renderPending && !window.app.renderer.connectorAnimFrame);
  const touch = await page.context().newCDPSession(page);
  const press = async (id, { ctrl = true, slip = 0, hold = 0 } = {}) => {
    const box = await page.locator(`.mindmap-node[data-node-id="${id}"]`).boundingBox();
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const modifiers = ctrl ? 2 : 0;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point], modifiers });
    if (slip) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x + slip, y: point.y }], modifiers });
    if (hold) await page.waitForTimeout(hold);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], modifiers });
    // The browser may send a click after the tap. It must not undo the choice.
    await page.waitForTimeout(400);
  };
  const picked = () => page.evaluate(list => [...window.app.mindmap.selectedIds].map(id => list.indexOf(id)).join(' '), ids);
  const [one, two, three] = ids;

  await press(one);
  expect(await picked()).toBe('0');
  await press(two);
  await press(three, { slip: 6 });
  expect(await picked()).toBe('0 1 2');
  await press(two);
  expect(await picked()).toBe('0 2');
  await press(two, { slip: 60 });
  expect(await picked()).toBe('0 2');
  expect(await page.evaluate(() => window.app.mindmap.root.children.some(node => node.customX !== undefined || node.relativeX !== undefined))).toBe(false);
  await expect(page.locator('#right-editor-panel')).not.toHaveClass(/\bopen\b/);

  // Without Ctrl a tap selects one node, and holding the finger still opens the menu.
  await press(two, { ctrl: false });
  expect(await picked()).toBe('1');
  await press(three);
  await press(three, { ctrl: false, hold: 1200 });
  await expect(page.locator('#context-menu')).toHaveClass(/\bopen\b/);
  expect(await picked()).toBe('1 2');
});

test('Delete removes the selected line, never a node', async ({ page, hasTouch }) => {
  await activate(page.locator('#btn-fit-zoom'), hasTouch);
  const children = page.locator('.mindmap-node:not(.root-node) .node-text');
  const free = page.locator('path.free-connector-path');
  const branches = page.locator('path.connector-path');
  const selected = page.locator('path.selected-connector');
  const nodes = page.locator('.mindmap-node');
  const selectedNodes = () => page.evaluate(() => window.app.mindmap.selectedIds.size);
  await activate(children.nth(0), hasTouch);
  await activate(page.locator('#btn-draw-free-line'), hasTouch);
  await activate(children.nth(1), hasTouch);
  await expect(free).toHaveCount(1);

  // The node that was selected before the line is let go, so it is not deleted.
  await activate(children.nth(2), hasTouch);
  await activateLine(page, free, hasTouch);
  expect(await selectedNodes()).toBe(0);
  await page.locator('#line-text-input').fill('ab');
  await page.keyboard.press('Backspace');
  await expect(page.locator('#line-text-input')).toHaveValue('a');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Delete');
  await expect(free).toHaveCount(0);
  await expect(nodes).toHaveCount(4);
  await expect(page.locator('#line-context-box')).toBeHidden();
  await page.keyboard.press('Control+z');
  await expect(free).toHaveCount(1);

  // A double click, on the line or on its text, and moving the map keep the line selected.
  await activateLine(page, free, hasTouch);
  await page.evaluate(() => { window.app.canvas.translateY += 10; window.app.canvas.applyTransform(); });
  for (const target of [free, page.locator('.connector-label-group')]) await target.dispatchEvent('dblclick');
  await expect(selected).toHaveCount(1);
  await page.keyboard.press('Delete');
  await expect(free).toHaveCount(0);
  // An empty area lets it go.
  await activateLine(page, branches.first(), hasTouch);
  await page.evaluate(() => document.querySelector('#mindmap-canvas').click());
  await expect(selected).toHaveCount(0);

  // A branch line sets its node free with everything below it, also while the key is held.
  const child = await page.evaluate(() => {
    const { mindmap } = window.app;
    const { id } = mindmap.root.children.at(-1);
    mindmap.addChild(id, 'below');
    return id;
  });
  await expect(nodes).toHaveCount(5);
  await activate(page.locator('#btn-fit-zoom'), hasTouch);
  const line = await page.evaluateHandle(id => window.app.renderer.connectorElements
    .get(`${window.app.mindmap.root.id}-${id}`), child);
  await line.evaluate(path => path.setAttribute('data-tested', ''));
  await activateLine(page, page.locator('path[data-tested]'), hasTouch);
  await page.keyboard.press('Delete');
  await page.keyboard.press('Delete');
  await expect(nodes).toHaveCount(5);
  expect(await page.evaluate(id => {
    const { mindmap } = window.app;
    return mindmap.isRoot(id) && mindmap.findNode(id).children.length;
  }, child)).toBe(1);
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(id => window.app.mindmap.isRoot(id), child)).toBe(false);

  // Selecting a node lets go of the line, so Delete goes back to deleting nodes.
  await activateLine(page, branches.first(), hasTouch);
  await page.evaluate(id => window.app.mindmap.selectNode(id, true), child);
  await expect(selected).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect(nodes).toHaveCount(3);
});

test('the snowflake freezes the map: it can be moved, zoomed and exported, and nothing else works', async ({ page, hasTouch, browserName }) => {
  test.skip(hasTouch && browserName !== 'chromium', 'Touch gestures are sent through Chromium');
  const freeze = page.locator('#btn-freeze');
  const root = page.locator('.root-node');
  const touch = hasTouch ? await page.context().newCDPSession(page) : null;
  const settled = () => page.waitForFunction(() => !window.app.renderPending && !window.app.renderer.connectorAnimFrame);
  const content = () => page.evaluate(() => JSON.stringify([window.app.mindmap.toJSON(), window.app.mindmap.connections]));
  const view = () => page.evaluate(() => [window.app.canvas.translateX, window.app.canvas.translateY].map(Math.round));
  const dragRoot = async () => {
    const { x, y, width, height } = await root.boundingBox();
    const from = { x: x + width / 2, y: y + height / 2 };
    await drawGesture(page, touch, [from, { x: from.x + 20, y: from.y + 30 }, { x: from.x + 40, y: from.y + 70 }]);
  };

  // Text still being typed is kept, and the editor closes.
  await openRootEditor(page, hasTouch);
  await page.locator('#right-editor-content').fill('Đang gõ');
  if (hasTouch) await freeze.evaluate(button => button.click());
  else await freeze.click();
  await expect(freeze).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#right-editor-panel')).not.toHaveClass(/\bopen\b/);
  await expect(root).toContainText('Đang gõ');
  await page.evaluate(() => window.app.canvas.centerOnPoint(0, 0, false));
  await settled();
  const before = await content();

  // Dragging a node moves the map, by exactly as much.
  const start = await view();
  await dragRoot();
  expect((await view()).map((value, i) => value - start[i])).toEqual([40, 70]);

  // Neither presses on a node nor keys do anything.
  const { x, y, width, height } = await root.boundingBox();
  const middle = [x + width / 2, y + height / 2];
  if (hasTouch) {
    await page.touchscreen.tap(...middle);
    await page.touchscreen.tap(...middle);
  } else {
    await page.mouse.dblclick(...middle);
    await page.mouse.click(...middle, { button: 'right' });
  }
  for (const key of ['Tab', 'Enter', 'Delete', 'F2', '/', 'Control+z', 'Control+f', '?']) {
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press(key);
  }
  await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'pasted\n\tbranch');
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['# Other map'], 'other.md'));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(200);
  await expect(page.locator('#right-editor-panel.open, .modal-overlay.open, #context-menu.open, #map-find:not([hidden])')).toHaveCount(0);
  expect(await page.evaluate(() => window.app.mindmap.selectedNodeId)).toBeNull();
  expect(await content()).toBe(before);

  // Every other button is out of use; zooming is not.
  expect(await page.locator('#toolbar :is(button, input, select), #action-bubble button, #status-bar button').evaluateAll(fields =>
    fields.filter(field => !field.closest('[inert]')).map(field => field.id))).toEqual(['btn-open-map', 'btn-gdrive', 'btn-export', 'btn-freeze']);
  const zoom = () => page.evaluate(() => window.app.canvas.scale);
  const scale = await zoom();
  await activate(page.locator('#btn-zoom-in'), hasTouch);
  expect(await zoom()).toBeGreaterThan(scale);
  await page.keyboard.press('Control+-');
  expect(await zoom()).toBeLessThan(scale * 1.15);

  // Exporting works, from the button and with Ctrl + E.
  const exporting = page.locator('#export-modal');
  await page.keyboard.press('Control+e');
  await expect(exporting).toHaveClass(/\bopen\b/);
  await page.keyboard.press('Escape');
  await expect(exporting).not.toHaveClass(/\bopen\b/);
  await activate(page.locator('#btn-export'), hasTouch);
  const download = page.waitForEvent('download');
  await activate(page.locator('.export-option[data-format="svg"]'), hasTouch);
  const svg = require('node:fs').readFileSync(await (await download).path(), 'utf8');
  expect(svg).toContain('Đang gõ');
  expect(svg).not.toContain('inert');
  await expect(exporting).not.toHaveClass(/\bopen\b/);

  // A reload keeps the map frozen.
  await page.reload();
  await expect(root).toContainText('Đang gõ');
  await expect(freeze).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#canvas-transform')).toHaveJSProperty('inert', true);
  await expect.poll(() => page.evaluate(() => window.app.mindmap.selectedNodeId)).toBeNull();
  await page.keyboard.press('Tab');
  expect(await content()).toBe(before);

  // Off again: a node can be dragged and opened as before.
  await activate(freeze, hasTouch);
  await expect(freeze).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#toolbar [inert], #canvas-transform[inert], #action-bubble[inert]')).toHaveCount(0);
  await expect(page.locator('#properties-panel')).toHaveJSProperty('inert', true);
  await openRootEditor(page, hasTouch);
  await page.reload();
  await expect(root).toContainText('Đang gõ');
  await expect(freeze).toHaveAttribute('aria-pressed', 'false');
});

test('each map remembers for itself whether it is frozen', async ({ page, hasTouch }) => {
  const freeze = page.locator('#btn-freeze');
  const root = page.locator('.root-node');
  const list = page.locator('#open-modal');
  const open = async name => {
    await activate(page.locator('#btn-open-map'), hasTouch);
    await expect(list).toHaveClass(/\bopen\b/);
    await activate(page.locator('.map-list-item', { hasText: name }).locator('.map-name'), hasTouch);
    await expect(page.locator('#map-name')).toHaveValue(name);
  };
  const press = async pressed => {
    await activate(freeze, hasTouch);
    await expect(freeze).toHaveAttribute('aria-pressed', String(pressed));
  };
  await page.locator('#map-name').fill('Map A');
  await page.locator('#map-name').press('Enter');
  await activate(page.locator('#btn-new-map'), hasTouch);
  await page.locator('#map-name').fill('Map B');
  await page.locator('#map-name').press('Enter');
  await open('Map A');
  await press(true);

  // A frozen map can be left, but not deleted from the list.
  await page.keyboard.press('Control+o');
  await expect(list).toHaveClass(/\bopen\b/);
  await expect(page.locator('.btn-delete-map').first()).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(list).not.toHaveClass(/\bopen\b/);

  await open('Map B');
  await expect(freeze).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#toolbar [inert], #canvas-transform[inert]')).toHaveCount(0);
  await openRootEditor(page, hasTouch);
  await page.keyboard.press('Escape');

  await open('Map A');
  await expect(freeze).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#canvas-transform')).toHaveJSProperty('inert', true);
  expect(await page.evaluate(() => window.app.mindmap.selectedNodeId)).toBeNull();
  await page.reload();
  await expect(page.locator('#map-name')).toHaveValue('Map A');
  await expect(freeze).toHaveAttribute('aria-pressed', 'true');

  // Turning it off for one map leaves the others as they are.
  await open('Map B');
  await press(true);
  await open('Map A');
  await press(false);
  await open('Map B');
  await expect(freeze).toHaveAttribute('aria-pressed', 'true');
  await expect(root).toBeVisible();
});

test('the menu of a selected image inverts its colors, and saving, exporting and copying keep them', async ({ page, hasTouch }) => {
  const field = await openEmptyEditor(page);
  await field.evaluate(async editor => {
    const { makeDrawingImage } = await import('/js/drawing_svg.js');
    const canvas = document.createElement('canvas');
    canvas.width = 80; canvas.height = 40;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 40, 40); // The right half stays transparent.
    const image = new Image();
    image.className = 'inline-editor-image';
    image.src = canvas.toDataURL('image/webp', 1);
    image.style.width = '80px';
    const drawing = makeDrawingImage([{ id: 'ink', tool: 'pen', color: '#ffffff', width: 20, points: [[0, 0], [60, 0]] }]);
    editor.replaceChildren(image, document.createElement('br'), drawing);
    await Promise.all([image.decode(), drawing.decode()]);
    window.app.saveRightEditorLocalState();
  });
  const image = field.locator('img').first();
  const source = await image.getAttribute('src');
  const more = page.locator('#image-more');
  const item = page.locator('#invert-editor-image');
  const invert = async target => {
    await activate(target, hasTouch);
    await activate(more, hasTouch);
    await expect(item).toBeInViewport();
    await activate(item, hasTouch);
    await expect(item).toBeHidden();
  };

  await expect(more).toBeHidden();
  await invert(image);
  await expect(image).toHaveCSS('filter', 'invert(1)');
  await activate(more, hasTouch);
  await expect(item).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(item).toBeHidden();
  await expect(page.locator('#right-editor-panel')).toHaveClass(/\bopen\b/);
  await page.evaluate(() => window.app.undoRightEditor());
  await expect(image).toHaveCSS('filter', 'none');
  await page.evaluate(() => window.app.redoRightEditor());
  await expect(image).toHaveCSS('filter', 'invert(1)');
  await invert(image);
  await expect(image).toHaveCSS('filter', 'none');
  await expect(image).toHaveAttribute('src', source);
  await invert(image);
  await invert(field.locator('img').last());

  // Other apps get the pixels as shown, MindFlow gets the original picture and the setting.
  const copied = await field.evaluate(async editor => {
    const clipboard = await import('/js/editor_image_clipboard.js');
    const { readDocument } = await import('/js/document_paste.js');
    const pixel = async (src, x, y) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      return [...ctx.getImageData(canvas.width * x, canvas.height * y, 1, 1).data];
    };
    const [image, drawing] = editor.querySelectorAll('img');
    const branch = document.createElement('div');
    branch.innerHTML = clipboard.branchPictureHTML(image, clipboard.branchPictures([image]), 600);
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/html', clipboard.editorImageClipboardHTML(image));
    const one = clipboard.readEditorClipboardImage(clipboardData);
    const range = document.createRange();
    range.selectNodeContents(editor);
    const html = clipboard.selectionHTML(range);
    const outside = new DOMParser().parseFromString(html, 'text/html').images;
    const pasted = [...readDocument(html, '').fragment.querySelectorAll('img')];
    return {
      left: await pixel(outside[0].src, .25, .5), right: (await pixel(outside[0].src, .75, .5))[3],
      ink: await pixel(outside[1].src, .5, .5), branch: await pixel(branch.firstChild.src, .25, .5),
      filters: [...outside].map(image => image.style.filter),
      one: [one.src === image.src, one.inverted],
      pasted: pasted.map(image => image.style.filter), drawing: !!pasted[1].dataset.mindflowDrawing && !!drawing
    };
  });
  const near = (actual, expected) => actual.forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThan(6));
  near(copied.left, [0, 255, 255, 255]);
  near(copied.branch, [0, 255, 255, 255]);
  near(copied.ink, [0, 0, 0, 255]);
  expect(copied.right).toBe(0);
  expect(copied.filters).toEqual(['', '']);
  expect(copied.one).toEqual([true, true]);
  expect(copied.pasted).toEqual(['invert(1)', 'invert(1)']);
  expect(copied.drawing).toBe(true);

  await activate(page.locator('#btn-apply-right-editor'), hasTouch);
  await activate(page.locator('#btn-save-map'), hasTouch);
  await page.reload();
  const shown = page.locator('.root-node .node-text img');
  await expect(shown).toHaveCount(2);
  await expect(shown.first()).toHaveCSS('filter', 'invert(1)');
  await expect(shown.first()).toHaveAttribute('src', source);

  // The exported picture has the colors of the map.
  const exported = await page.evaluate(async () => {
    const { createMapSVG } = await import('/js/map_snapshot.js');
    const { svg } = await createMapSVG({ canvasEl: window.app.canvas.transform, svgEl: window.app.renderer.svg });
    const image = svg.querySelector('.node-text img');
    const copy = new Image();
    copy.src = image.src;
    await copy.decode();
    const canvas = document.createElement('canvas');
    canvas.width = copy.naturalWidth; canvas.height = copy.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(copy, 0, 0);
    return { filter: image.style.filter, pixel: [...ctx.getImageData(20, 20, 1, 1).data] };
  });
  expect(exported.filter).toBe('');
  near(exported.pixel, [0, 255, 255, 255]);
});
