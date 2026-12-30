import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';

const source = new URL(existsSync(new URL('../js', import.meta.url)) ? '../js/' : '../dist/js/', import.meta.url);
const { drawingIntersects, drawingPath, getDrawingBounds } = await import(new URL('drawing_geometry.js', source));
const { MindMap } = await import(new URL('mindmap.js', source));

const stroke = {
  id: 'ink-1', tool: 'highlighter', color: '#facc15', width: 8,
  points: [[-30, 30], [0, 0], [45, 15]]
};

test('drawing geometry keeps dots and detects an eraser swept across a stroke', () => {
  const dot = { ...stroke, points: [[20, 15]] };
  assert.match(drawingPath(dot.points), /^M 20 15 l /);
  assert.match(drawingPath(stroke.points), / Q /);
  assert.deepEqual(getDrawingBounds(dot), { minX: 16, minY: 11, maxX: 24, maxY: 19 });
  assert.equal(drawingIntersects(dot, [0, 15], [40, 15], 1), true);
  assert.equal(drawingIntersects(stroke, [10, -10], [10, 35], 1), true);
  assert.equal(drawingIntersects(stroke, [10, -40], [10, -30], 1), false);
});

test('a drawing round trip preserves strokes and accepts maps saved before drawing', () => {
  const map = new MindMap();
  map.createDefault();
  const oldMap = map.toJSON();
  delete oldMap.drawings;
  let events = 0;
  map.on('structureChanged', () => { events++; });
  map.setDrawings([stroke, { ...stroke, id: 'invalid', color: 'url(test)', points: [[0, 0]] }]);
  assert.equal(events, 1);

  const file = map.toJSON();
  const reopened = new MindMap();
  assert.equal(reopened.fromJSON(file), true);
  assert.deepEqual(reopened.drawings, [stroke]);
  file.drawings[0].points[0][0] = 123;
  assert.deepEqual(reopened.drawings, [stroke]);
  assert.equal(reopened.fromJSON(oldMap), true);
  assert.deepEqual(reopened.drawings, []);
});

test('node drawings survive map round trips and branch copies independently', () => {
  const map = new MindMap();
  map.createDefault();
  const source = map.root.children[0];
  map.setDrawings([stroke]);
  map.updateNode(source.id, { drawing: [stroke] });
  const copied = map.pasteSubtree(map.root.id, map.copySubtree(source.id));
  assert.deepEqual(copied.drawing, [stroke]);
  assert.notStrictEqual(copied.drawing[0].points[0], source.drawing[0].points[0]);

  const reopened = new MindMap();
  assert.equal(reopened.fromJSON(map.toJSON()), true);
  assert.deepEqual(reopened.findNode(copied.id).drawing, [stroke]);
  reopened.updateNode(source.id, { drawing: [] });
  assert.equal(reopened.findNode(source.id).drawing, undefined);
  assert.deepEqual(reopened.findNode(copied.id).drawing, [stroke]);
  assert.deepEqual(reopened.drawings, [stroke]);
});

test('only a fully contained stroke may be removed without an area mask', async () => {
  const { fullyCovered } = await import(new URL('drawing_geometry.js', source));
  const line = { ...stroke, points: [[0, 0], [100, 0]] };
  assert.equal(fullyCovered(line, [50, -50], [50, 50], 11), false);
  assert.equal(fullyCovered(line, [0, 0], [100, 0], 3), false);
  assert.equal(fullyCovered(line, [0, 0], [100, 0], 5), true);
  assert.equal(fullyCovered({ ...line, points: [[0, 0], [50, 80], [100, 0]] }, [0, 0], [100, 0], 5), false);
  assert.equal(fullyCovered({ ...line, points: [[2, 0]] }, [0, 0], [0, 0], 8), true);
});

test('erasers keep their exact sweep, zoomed width and place in the drawing order', async () => {
  const { normalizeDrawings } = await import(new URL('drawing_geometry.js', source));
  const cut = { ...stroke, id: 'cut', tool: 'eraser', width: 2200, color: '#000000', points: [[0,0],[10,10],[10,20]] };
  const newer = { ...stroke, id: 'new-ink' };
  assert.equal(drawingPath(cut.points, cut.tool), 'M 0 0 L 10 10 L 10 20');
  assert.deepEqual(normalizeDrawings([cut, stroke, { ...cut, width: Infinity }, { ...cut, width: 5000 }, newer]), [stroke, newer]);
  const map = new MindMap();
  map.createDefault();
  const ops = [stroke, cut, newer];
  map.setDrawings(ops);
  map.updateNode(map.root.id, { drawing: ops });
  const reopened = new MindMap();
  reopened.fromJSON(JSON.parse(JSON.stringify(map.toJSON())));
  assert.deepEqual(reopened.drawings, ops);
  assert.deepEqual(reopened.root.drawing, ops);
});

test('text boxes keep their words and color, and never carry unsafe or empty text', async () => {
  const { normalizeDrawings } = await import(new URL('drawing_geometry.js', source));
  const text = { id: 'note', tool: 'text', color: '#e11d48', size: 32, border: 'dotted', width: 240, points: [[10, 20]], text: 'Ghi chú\nhai dòng' };
  const cut = { ...stroke, id: 'cut', tool: 'eraser', color: '#000000' };
  assert.deepEqual(normalizeDrawings([text, stroke, cut]), [text, stroke, cut]);
  // An eraser stroke needs ink before it. Text is not ink.
  assert.deepEqual(normalizeDrawings([text, cut]), [text]);
  assert.deepEqual(normalizeDrawings([{ ...text, text: ' \n' }, { ...text, text: 5 }, { ...text, width: 5000 }]), []);
  assert.equal(normalizeDrawings([{ ...text, text: 'a\u0000\r\nb\tc ' }])[0].text, 'a\nb    c');
  const borderOf = border => normalizeDrawings([{ ...text, border }])[0].border;
  assert.deepEqual(['solid', 'dashed', undefined, 'url(x)'].map(borderOf), ['solid', 'dashed', 'none', 'none']);
  const sizeOf = size => normalizeDrawings([{ ...text, size }])[0].size;
  assert.deepEqual([undefined, '9', 1, 9999].map(sizeOf), [20, 20, 2, 200]);
  const map = new MindMap();
  map.createDefault();
  map.setDrawings([text]);
  const reopened = new MindMap();
  reopened.fromJSON(JSON.parse(JSON.stringify(map.toJSON())));
  assert.deepEqual(reopened.drawings, [text]);
});
