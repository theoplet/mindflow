// Run with node --test tests/drive-sync.cjs on Node 22+.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const jsDir = existsSync(path.join(__dirname, '../dist/js/app.js')) ? '../dist/js' : '../js';
const moduleUrl = name => pathToFileURL(path.join(__dirname, jsDir, name)).href;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let uploads, files, nextId, loseFirstResponse;
const elements = new Map();

function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
}

beforeEach(() => {
  global.localStorage = memoryStorage();
  global.sessionStorage = memoryStorage();
  localStorage.setItem('mindflow_gdrive_token', 'test-only');
  elements.clear();
  global.document = Object.assign(new EventTarget(), {
    documentElement: { dataset: {} },
    readyState: 'loading',
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, new EventTarget());
      return elements.get(selector);
    }
  });
  files = new Map();
  uploads = [];
  nextId = 0;
  loseFirstResponse = false;
  global.fetch = async (url, request) => {
    if (url.includes('/generateIds?')) return Response.json({ ids: [`remote-${++nextId}`] });
    const parts = request.body.split('\r\n--foo_bar_baz_mindflow');
    const meta = JSON.parse(parts[1].split('\r\n\r\n')[1]);
    const content = JSON.parse(parts[2].split('\r\n\r\n')[1]);
    const id = meta.id || new URL(url).pathname.split('/').pop();
    uploads.push({ method: request.method, id, meta, content });
    await pause(4);
    if (request.method === 'POST' && files.has(id)) return Response.json({}, { status: 409 });
    if (request.method === 'PATCH' && !files.has(id)) return Response.json({}, { status: 404 });
    files.set(id, { meta, content });
    if (loseFirstResponse) {
      loseFirstResponse = false;
      throw new Error('Connection lost after Drive accepted upload');
    }
    return Response.json({ id, name: meta.name });
  };
});

test('overlapping saves update once-created file in order and reuse the ID after reload', async () => {
  const { GDrive } = await import(moduleUrl('gdrive.js'));
  const drive = new GDrive();
  drive.setMapLink('A', { folderId: 'folder' });
  const saves = ['First', 'Mind map', 'Mind map 2'].map((name, i) =>
    drive.saveLinkedMap('A', name, JSON.stringify({ revision: i }), {}));
  await Promise.all(saves);
  await new GDrive().saveLinkedMap('A', 'After reload', '{"revision":3}', {});
  assert.deepEqual(uploads.map(r => r.method), ['POST', 'PATCH', 'PATCH', 'PATCH']);
  assert.deepEqual(uploads.map(r => r.content.revision), [0, 1, 2, 3]);
  assert.equal(files.size, 1);
  assert.equal(nextId, 1);
  assert.deepEqual(uploads[0].meta.parents, ['folder']);
  assert.equal(uploads[1].meta.parents, undefined);
  assert.equal(files.get('remote-1').meta.name, 'After reload.mindflow');
});

test('lost creation response followed by reload recovers the same remote file', async () => {
  const { GDrive } = await import(moduleUrl('gdrive.js'));
  loseFirstResponse = true;
  await assert.rejects(new GDrive().saveLinkedMap('A', 'Draft', '{}', {}), /Connection lost/);
  await new GDrive().saveLinkedMap('A', 'Final', '{}', {});
  assert.deepEqual(uploads.map(r => r.method), ['POST', 'POST', 'PATCH']);
  assert.deepEqual(uploads.map(r => r.id), ['remote-1', 'remote-1', 'remote-1']);
  assert.equal(nextId, 1);
  assert.equal(files.size, 1);
  assert.equal(files.get('remote-1').meta.name, 'Final.mindflow');
});

test('two maps with the same name retain independent Drive identities', async () => {
  const { GDrive } = await import(moduleUrl('gdrive.js'));
  const drive = new GDrive();
  files.set('opened-from-drive', {});
  drive.setMapLink('old', { fileId: 'opened-from-drive' });
  await Promise.all([
    drive.saveLinkedMap('old', 'Shared title', '{"map":"old"}', {}),
    drive.saveLinkedMap('new', 'Shared title', '{"map":"new"}', {})
  ]);
  assert.equal(files.size, 2);
  assert.equal(files.get('opened-from-drive').content.map, 'old');
  assert.equal(files.get('remote-1').content.map, 'new');
});

test('Drive auto-save uses the selected interval and uploads only the latest linked snapshot', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { GDrive } = await import(moduleUrl('gdrive.js'));
  const drive = new GDrive();
  const saves = [];
  drive.saveLinkedMap = async (mapId, name, content) => saves.push([mapId, name, JSON.parse(content).tree]);
  drive.setMapLink('local-map', { fileId: 'drive-file' });
  const draft = revision => () => ({ revision });

  drive.queueAutoSave('local-map', 'First', draft(1));
  t.mock.timers.tick(60_000);
  assert.deepEqual(saves, []);

  drive.setAutoSaveMinutes(1);
  drive.queueAutoSave('unlinked', 'Local only', draft(2));
  drive.queueAutoSave('local-map', 'First', draft(3));
  t.mock.timers.tick(45_000);
  drive.queueAutoSave('local-map', 'Edited', draft(4));
  t.mock.timers.tick(14_999);
  assert.deepEqual(saves, []);
  t.mock.timers.tick(1);
  assert.deepEqual(saves, [['local-map', 'Edited', { revision: 4 }]]);
  await new Promise(resolve => setImmediate(resolve)); // The next save waits for this one to finish.

  drive.queueAutoSave('local-map', 'Next', draft(5));
  drive.setAutoSaveMinutes(5);
  t.mock.timers.tick(299_999);
  assert.equal(saves.length, 1);
  t.mock.timers.tick(1);
  assert.deepEqual(saves[1], ['local-map', 'Next', { revision: 5 }]);
  await new Promise(resolve => setImmediate(resolve));

  drive.queueAutoSave('local-map', 'Superseded by manual save', draft(6));
  drive.cancelAutoSave('drive-file');
  drive.queueAutoSave('local-map', 'Canceled by disabling', draft(7));
  drive.setAutoSaveMinutes(0);
  t.mock.timers.tick(300_000);
  assert.equal(saves.length, 2);
});

test('editing a filename preserves a blank draft, spaces and IME composition; one blur commits', async t => {
  const { App } = await import(moduleUrl('app.js'));
  const app = Object.create(App.prototype);
  const commits = [];
  const toolbar = document.querySelector('#toolbar');
  const toolbarGroup = { offsetLeft: 0, offsetWidth: 100 };
  Object.assign(toolbar, {
    lastElementChild: toolbarGroup,
    children: [toolbarGroup],
    clientWidth: 100,
    classList: { toggle() {} }
  });
  global.getComputedStyle = () => ({ paddingRight: '0px' });
  global.ResizeObserver = class { observe() {} };
  t.after(() => {
    delete global.getComputedStyle;
    delete global.ResizeObserver;
  });
  const input = document.querySelector('#map-name');
  input.blur = () => input.dispatchEvent(new Event('blur'));
  app.triggerAutoSave = () => {};
  app.currentMapId = 'map';
  app.currentMapName = 'Previous title';
  app.i18n = { t: () => 'Untitled Map' };
  app.saveCurrentMap = () => { commits.push(input.value); app.currentMapName = input.value; };
  app.setupToolbarListeners();
  for (const draft of ['', 'Ôn ', 'Ôn  tập ']) {
    input.value = draft;
    input.dispatchEvent(new Event('input'));
    await pause(350);
    assert.equal(input.value, draft);
    assert.equal(commits.length, 0);
  }
  input.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter', isComposing: true }));
  assert.equal(commits.length, 0);
  input.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter' }));
  input.dispatchEvent(new Event('change'));
  input.blur();
  assert.deepEqual(commits, ['Ôn  tập']);
  input.value = '';
  input.blur();
  assert.deepEqual(commits, ['Ôn  tập', 'Untitled Map']);
});

test('reload reads the latest local save while IndexedDB still holds an older map', async () => {
  const { Storage } = await import(moduleUrl('storage.js'));
  const storage = new Storage();
  const previous = { id: 'A', name: 'Untitled', updatedAt: '2000-01-01T00:00:00.000Z', tree: {} };
  storage.saveMap('A', { ...previous, name: 'Điện HVDC' });
  storage.db = {
    transaction: () => ({
      objectStore: () => ({
        get: () => {
          const request = { result: previous };
          queueMicrotask(() => request.onsuccess());
          return request;
        }
      })
    })
  };
  assert.equal((await storage.loadMapAsync('A')).name, 'Điện HVDC');
});

test('older local draft cannot overwrite a committed map or cancel another map’s save', async () => {
  const { Storage } = await import(moduleUrl('storage.js'));
  const storage = new Storage();
  storage.autoSave('A', {}, 'Draft');
  storage.autoSave('B', {}, 'Independent');
  storage.saveMap('A', { id: 'A', tree: {}, name: 'Final' });
  await pause(1600);
  assert.equal(storage.loadMap('A').name, 'Final');
  assert.equal(storage.loadMap('B').name, 'Independent');
});
