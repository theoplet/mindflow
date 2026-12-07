const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const test = require('node:test');

const root = resolve(__dirname, '..');
const script = existsSync(resolve(root, 'dist/js/canvas.js')) ? 'dist/js/canvas.js' : 'js/canvas.js';

test('rotation and split view preserve the centered map point and zoom', async t => {
  const { Canvas } = await import(pathToFileURL(resolve(root, script)));
  const windowEvents = new EventTarget();
  const rect = { left: 0, top: 0, width: 320, height: 640 };
  const el = Object.assign(new EventTarget(), { style: {}, getBoundingClientRect: () => rect });
  let notify;
  let disconnected = false;
  const observer = class {
    constructor(handler) { notify = handler; }
    observe(target) { assert.equal(target, el); }
    disconnect() { disconnected = true; }
  };
  const globals = { window: windowEvents, ResizeObserver: observer, requestAnimationFrame: cb => { cb(); return 1; }, cancelAnimationFrame() {} };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }

  const canvas = new Canvas(el, { style: {} });
  canvas.init();
  canvas.scale = 0.75;
  canvas.centerOnPoint(210, -85);
  for (const [width, height] of [[640, 320], [768, 1024], [1180, 820], [580, 820], [1366, 768], [1920, 1080]]) {
    Object.assign(rect, { width, height });
    notify();
    assert.deepEqual(canvas.screenToCanvas(width / 2, height / 2), { x: 210, y: -85 });
    assert.equal(canvas.scale, 0.75);
  }

  Object.assign(rect, { width: 320, height: 640 });
  notify();
  canvas.fitToView({ minX: -140, maxX: 140, minY: -55, maxY: 55 });
  assert.equal(canvas.scale, 1);
  assert.deepEqual(canvas.screenToCanvas(160, 320), { x: 0, y: 0 });
  canvas.destroy();
  assert.ok(disconnected);
});
