/*
 * Videos pasted into a node. From the repository root:
 *   npm install --no-save --package-lock=false playwright
 *   node --test tests/map-videos.cjs
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
let server, browser, address;

before(async () => {
  server = createServer(async (request, response) => {
    const name = new URL(request.url, 'http://localhost').pathname;
    try {
      const file = path.join(root, name === '/' ? 'index.html' : path.normalize(name));
      const content = await readFile(file);
      response.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(content);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  address = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function openApp(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('dialog', dialog => dialog.accept());
  await page.goto(address);
  await page.waitForFunction(() => window.app?.mindmap?.root && window.app.videos);
  return page;
}

/** Record a short moving picture, as a screen recorder would, and paste it as a copied file. */
const pasteVideo = (page, size) => page.evaluate(async size => {
  if (!window.testVideo) {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: 'video/webm;codecs=vp8' });
    const chunks = [];
    recorder.ondataavailable = event => chunks.push(event.data);
    recorder.start();
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = `hsl(${i * 30} 80% 50%)`;
      ctx.fillRect(0, 0, 320, 180);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await new Promise(resolve => { recorder.onstop = resolve; recorder.stop(); });
    window.testVideo = new Blob(chunks);
  }
  const parts = [window.testVideo];
  if (size) parts.push(new Uint8Array(size));
  const transfer = new DataTransfer();
  transfer.items.add(new File(parts, 'recording.webm', { type: 'video/webm' }));
  const target = window.app.editingRightNodeId ? document.querySelector('#right-editor-content') : document.body;
  target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
}, size);

const saveNode = page => page.evaluate(() => window.app.applyRightEditorToNode());
const cover = '.mindmap-node img[data-mindflow-video]';

async function played(page) {
  await page.waitForFunction(() => document.querySelector('.video-dialog video')?.currentTime > 0);
  await page.locator('.video-dialog button').click();
  await page.waitForSelector('.video-dialog', { state: 'detached' });
}

async function mapFile(page) {
  return page.evaluate(async () => {
    let result;
    const { exporter, mindmap } = window.app;
    exporter._downloadBlob = blob => { result = blob; };
    await exporter.exportCompressed(mindmap.toJSON(true), 'Test');
    return new Response(result.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  });
}

test('a pasted video plays, survives a reload, and is in the file but not in the undo steps', async () => {
  const context = await browser.newContext();
  const page = await openApp(context);
  assert.ok(!('videos' in JSON.parse(await mapFile(page))), 'a map without a video keeps its old form');
  await pasteVideo(page);
  await page.waitForSelector('#right-editor-content img[data-mindflow-video]');
  await saveNode(page);
  await page.waitForSelector(cover);
  await page.locator('.video-play').click();
  await played(page);

  const file = await mapFile(page);
  const videos = Object.values(JSON.parse(file).videos);
  assert.equal(videos.length, 1);
  const original = await page.evaluate(async () => {
    const bytes = new Uint8Array(await window.testVideo.arrayBuffer());
    return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
  });
  assert.equal(videos[0], 'data:video/webm;base64,' + original);
  assert.ok(!(await page.evaluate(() => JSON.stringify(window.app.history.undoStack) + window.app.history.lastStateJson)).includes('data:video'));

  await page.evaluate(() => window.app.saveCurrentMap(false));
  await page.reload();
  await page.waitForSelector(cover);
  await page.locator('.video-play').click();
  await played(page);

  // Copying the cover inside the map takes the video along.
  assert.equal(await page.evaluate(async () => {
    const { editorImageClipboardHTML, readEditorClipboardImage, selectionHTML } = await import('/js/editor_image_clipboard.js');
    const { readDocument } = await import('/js/document_paste.js');
    const image = document.querySelector('.mindmap-node img[data-mindflow-video]');
    const id = image.dataset.mindflowVideo;
    const range = document.createRange();
    range.selectNode(image);
    const copied = readEditorClipboardImage({ getData: () => editorImageClipboardHTML(image) });
    const pasted = readDocument(selectionHTML(range)).images[0].element;
    return copied.video === id && pasted.dataset.mindflowVideo === id;
  }), true);

  // A frozen map can still be watched.
  await page.locator('#btn-freeze').click();
  await page.waitForSelector('body.map-frozen');
  const box = await page.locator(cover).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await played(page);
  await context.close();

  // The file alone is enough in another browser.
  const other = await browser.newContext();
  const second = await openApp(other);
  await second.evaluate(async text => {
    const { importer } = window.app;
    await window.app.applyImportedResult(await importer.parseFile(new File([text], 'Test.mindflow')));
  }, file);
  await second.waitForSelector(cover);
  await second.waitForTimeout(400);
  await second.locator('.video-play').click();
  await played(second);
  assert.deepEqual(JSON.parse(await mapFile(second)).videos, JSON.parse(file).videos);
  await other.close();
});

test('a video over 50 MB is added, one too heavy to open again or unreadable is not', async () => {
  const context = await browser.newContext();
  const page = await openApp(context);
  await pasteVideo(page, 60 * 1024 * 1024);
  await page.waitForSelector('#right-editor-content img[data-mindflow-video]');
  // The first video counts, although its node is not saved yet.
  await pasteVideo(page, 320 * 1024 * 1024);
  await page.waitForSelector('.toast-error');
  await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['not a video'], 'broken.mp4', { type: 'video/mp4' }));
    document.querySelector('#right-editor-content').dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
  });
  await page.waitForFunction(() => document.querySelectorAll('.toast-error').length === 2);
  assert.equal(await page.locator('#right-editor-content img').count(), 1);
  await context.close();
});

test('Google Drive gets the video, and a browser without it does not erase it there unasked', async () => {
  const context = await browser.newContext();
  const page = await openApp(context);
  await pasteVideo(page);
  await page.waitForSelector('#right-editor-content img[data-mindflow-video]');
  await saveNode(page);
  const result = await page.evaluate(async () => {
    const { addVideos, videoIds } = await import('/js/map_videos.js');
    const { gdrive, mindmap } = window.app;
    const calls = [];
    gdrive.request = async (url, options) => {
      calls.push({ url, method: options.method, body: await new Response(options.body).text() });
      return Response.json({ id: 'file1', name: 'Test.mindflow' }, url.includes('uploadType=resumable')
        ? { headers: { Location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=1' } } : {});
    };
    const json = JSON.stringify({ version: '1.0', name: 'Test', tree: mindmap.toJSON() });
    await gdrive.saveFile('Test', await addVideos(json));
    await gdrive.saveFile('Test', JSON.stringify({ name: 'Plain' }));
    const absent = json.replaceAll(videoIds(json)[0], '0'.repeat(32));
    const refused = await addVideos(absent).catch(error => error.code);
    return { calls, refused, partial: await addVideos(absent, true) === absent };
  });
  const [start, send, plain] = result.calls;
  assert.match(start.url, /uploadType=resumable/);
  assert.equal(JSON.parse(start.body).name, 'Test.mindflow');
  assert.equal(send.method, 'PUT');
  assert.equal(Object.keys(JSON.parse(send.body).videos).length, 1);
  assert.match(plain.url, /uploadType=multipart/);
  assert.equal(result.refused, 'VIDEO_MISSING');
  assert.ok(result.partial);
  await context.close();
});
