const { test, expect } = require('playwright/test');

async function activate(locator, touch) {
  if (touch) await locator.tap();
  else await locator.click();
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

test.beforeEach(async ({ page, baseURL }) => {
  // Exercise the local app and storage in a fresh browser context for each test.
  const origin = new URL(baseURL).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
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
    const selectLine = async () => {
      const { x, y } = await line.evaluate(path => {
        const point = path.getPointAtLength(path.getTotalLength() / 2);
        const screen = point.matrixTransform(path.getScreenCTM());
        return { x: screen.x, y: screen.y };
      });
      if (hasTouch) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      await expect(line).toHaveClass(/\bselected-connector\b/);
    };
    await selectLine();
    await activate(red, hasTouch);
    await activate(box.locator('[data-arrow="both"]'), hasTouch);
    await activate(box.locator('#line-box-close'), hasTouch);
    await expect(line).not.toHaveClass(/\bselected-connector\b/);
    await selectLine();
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
