import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const source = new URL(existsSync(new URL('../js', import.meta.url)) ? '../js/' : '../dist/js/', import.meta.url);
const { MindMap } = await import(new URL('mindmap.js', source));
const { Exporter } = await import(new URL('export.js', source));
const { Keyboard } = await import(new URL('keyboard.js', source));
const { normalizeBubble } = await import(new URL('bubble_config.js', source));
const { webURL } = await import(new URL('rich_content.js', source));

test('each map restores its own bubble and old files use the new default', () => {
  const map = new MindMap();
  map.createDefault();
  const legacy = map.toJSON();
  delete legacy.bubble;
  const custom = { actions: ['table','note','copy-branch'], position: {x:0, y:1}, size: 130, transparency: 40 };
  map.bubble = custom;
  const snapshot = map.toJSON();
  assert.deepEqual(map.toJSON(false).bubble, custom);
  map.fromJSON(legacy);
  assert.deepEqual(map.bubble.actions, 
    ['copy-branch','cut-branch','add-child','paste-branch','undo','add-sibling','delete-node']);
  assert.equal(map.bubble.position, null);
  map.fromJSON(snapshot);
  assert.deepEqual(map.bubble, custom);
  map.bubble.actions.pop();
  assert.deepEqual(snapshot.bubble, custom);
  map.createDefault();
  assert.deepEqual(map.bubble, normalizeBubble());
});

test('unknown and duplicate actions are ignored without replacing an intentional empty bubble', () => {
  assert.deepEqual(normalizeBubble({actions:['note','__proto__','note','bad'],position:{x:2,y:1}}),
    {actions:['note'],position:null,size:100,transparency:0});
  assert.deepEqual(normalizeBubble({actions:[]}).actions, []);
});

test('an untouched old bubble gets the new buttons and a chosen order stays', () => {
  const old = ['copy-branch','cut-branch','add-child','paste-branch','undo','delete-node'];
  const position = {x:.5,y:.5};
  const updated = normalizeBubble({actions:old,position});
  assert.deepEqual(updated, {...normalizeBubble(), position});
  assert.deepEqual(normalizeBubble(updated), updated);
  assert.deepEqual(normalizeBubble({actions:old,position,size:100}).actions, old);
  assert.deepEqual(normalizeBubble({actions:old.toReversed()}).actions, old.toReversed());
  assert.deepEqual([5, 10, 999, 'big', 120].map(size => normalizeBubble({size}).size), [10, 10, 200, 100, 120]);
  assert.deepEqual([-5, 40, 100, 'big'].map(transparency => normalizeBubble({transparency}).transparency), [0, 40, 90, 0]);
});

test('compressed MindFlow export round trips tables, notes, masked URLs and bubble configuration', async () => {
  const map = new MindMap();
  map.createDefault();
  map.bubble = {actions:['note','table'],position:{x:0.15,y:0.25},size:80,transparency:25};
  map.root.text = 'A<table class="mf-table"><tbody><tr><td>10</td></tr></tbody></table><a href="https://example.org/">B</a>';
  map.root.notes = 'Đo điện áp';
  const exporter = new Exporter();
  let file;
  exporter._downloadBlob = blob => { file = blob; };
  await exporter.exportCompressed(map.toJSON(), 'Test');
  const bytes = Buffer.from(await file.arrayBuffer());
  const data = JSON.parse((bytes[0] === 31 ? gunzipSync(bytes) : bytes).toString());
  const copy = new MindMap();
  assert.ok(copy.fromJSON(data.tree));
  assert.deepEqual(copy.bubble, map.bubble);
  assert.equal(copy.root.text, map.root.text);
  assert.equal(copy.root.notes, map.root.notes);
});

test('web links retain query parameters and reject non-web schemes or text', () => {
  const url = 'https://www.youtube.com/watch?v=8RqtckfBsyE&start=6';
  assert.equal(webURL(' '+url+'\n'),url);
  for (const input of ['javascript:alert(1)','data:text/html,sample','//example.org','https://','https://foo bar','ordinary text']) {
    assert.equal(webURL(input),null);
  }
});

test('Enter on a node is a sibling shortcut but leaves text inputs, dialogs and IME alone', () => {
  const keys = new Keyboard();
  let count = 0;
  keys.registerDefaults({addSibling: () => count++});
  const event = {key:'Enter', preventDefault(){}, target:{closest(){return null;}}};
  keys.handleKeyDown(event);
  assert.equal(count,1);
  for (const extra of [{isComposing:true},{keyCode:229},{defaultPrevented:true},{ctrlKey:true},
    {target:{...event.target, isContentEditable:true}}, {target:{...event.target,tagName:'TEXTAREA'}},
    {target:{closest: s => s === 'dialog'}}]) keys.handleKeyDown({...event,...extra});
  assert.equal(count,1);
});

test('added roots, children and siblings start blank and stay blank after reload', () => {
  const map = new MindMap();
  map.createDefault();
  const child = map.addChild(map.root.id);
  const sibling = map.addSibling(child.id);
  const root = map.addCentralTopic();
  const imported = map.addChild(root.id, 'New Topic');
  const blank = [child, sibling, root];
  assert.deepEqual(blank.map(n=>n.text), ['', '', '']);
  map.fromJSON(JSON.parse(JSON.stringify(map.toJSON())));
  assert.deepEqual(blank.map(n=>map.findNode(n.id).text), ['', '', '']);
  assert.equal(map.findNode(imported.id).text, 'New Topic');
});
