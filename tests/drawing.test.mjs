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
  const cut = { ...stroke, id: 'cut', tool: 'eraser', width: 2200, color: '#000000', points: [[1120,0],[1130,10],[1130,20]] };
  const newer = { ...stroke, id: 'new-ink' };
  assert.equal(drawingPath(cut.points, cut.tool), 'M 1120 0 L 1130 10 L 1130 20');
  assert.deepEqual(normalizeDrawings([cut, stroke, { ...cut, width: Infinity }, { ...cut, width: 60000 }, newer]), [stroke, newer]);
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

test('pictures keep their place, size and level, and only stored pixels are accepted', async () => {
  const { normalizeDrawings, imagesByLevel, getVisibleBounds } = await import(new URL('drawing_geometry.js', source));
  const image = { id: 'pic', tool: 'image', color: '#000000', width: 80, points: [[10, 20]], height: 40, src: 'data:image/png;base64,AAAA', level: 5 };
  const cut = { ...stroke, id: 'cut', tool: 'eraser', color: '#000000' };
  assert.deepEqual(normalizeDrawings([image, stroke, cut]), [image, stroke, cut]);
  // An eraser stroke needs ink before it. A picture is not ink.
  assert.deepEqual(normalizeDrawings([image, cut]), [image]);
  assert.deepEqual(normalizeDrawings(['https://example.com/a.png', 'data:image/svg+xml;base64,AAAA', 'javascript:1', undefined]
    .map(src => ({ ...image, src })).concat({ ...image, height: 0 }, { ...image, height: '9' }, { ...image, width: 1e9 })), []);
  assert.deepEqual([1, 10, 0, 11, 2.5, '4', undefined].map(level => normalizeDrawings([{ ...image, level }])[0].level), [1, 10, 5, 5, 5, 5, 5]);
  const order = [[10, 'a'], [1, 'b'], [3, 'c'], [3, 'd'], [2, 'e']].map(([level, id]) => ({ ...image, level, id }));
  assert.equal(imagesByLevel(order).map(({ id }) => id).join(''), 'acdeb');
  assert.deepEqual(getVisibleBounds([image]), { minX: 10, minY: 20, maxX: 90, maxY: 60 });
  const map = new MindMap();
  map.createDefault();
  map.setDrawings([image]);
  map.updateNode(map.root.id, { drawing: [image] });
  const reopened = new MindMap();
  reopened.fromJSON(JSON.parse(JSON.stringify(map.toJSON())));
  assert.deepEqual(reopened.drawings, [image]);
  assert.deepEqual(reopened.root.drawing, [image]);
});

test('erased ink no longer takes up room, however it was erased', async () => {
  const { dropErased, getVisibleBounds, normalizeDrawings } = await import(new URL('drawing_geometry.js', source));
  const line = { ...stroke, id: 'line', tool: 'pen', width: 4, points: [[0, 0], [100, 0]] };
  const far = { ...line, id: 'far', points: [[500, 0], [500, 80]] };
  const cut = (id, width, points) => ({ ...line, id, tool: 'eraser', color: '#000000', width, points });
  const near = (actual, expected) => Object.values(expected).forEach((value, i) =>
    assert.ok(Math.abs(Object.values(actual)[i] - value) <= 1, JSON.stringify(actual)));

  assert.deepEqual(getVisibleBounds([line, far]), { minX: -2, minY: -2, maxX: 502, maxY: 82 });
  // The right half of a line goes.
  near(getVisibleBounds([line, cut('half', 40, [[70, 0], [110, 0]])]), { minX: -2, minY: -2, maxX: 50, maxY: 2 });
  // A cut in the middle changes nothing.
  near(getVisibleBounds([line, cut('gap', 20, [[50, -20], [50, 20]])]), { minX: -2, minY: -2, maxX: 102, maxY: 2 });
  // Rubbed out by two movements, neither of which covers all of it.
  const rubbed = [line, far, cut('top', 20, [[490, 0], [510, 40]]), cut('low', 30, [[500, 0], [500, 40]]), cut('rest', 30, [[500, 40], [500, 90]])];
  near(getVisibleBounds(rubbed), { minX: -2, minY: -2, maxX: 102, maxY: 2 });
  assert.deepEqual(dropErased(rubbed).filter(s => s.tool !== 'eraser'), [line]);
  assert.deepEqual(normalizeDrawings(rubbed.slice(1)), []);
  // Ink drawn after the erasure stays.
  assert.equal(getVisibleBounds([line, cut('all', 40, [[0, 0], [100, 0]]), far]).minX, 498);
  assert.deepEqual(dropErased([line, cut('left', 40, [[0, 0], [70, 0]])]).length, 2);
  const wide = cut('zoomed-out', 51200, [[0, 0]]);
  assert.deepEqual(normalizeDrawings([line, wide, far]), [far]);
});

test('finding the erased room stays quick in a large drawing', async () => {
  const { normalizeDrawings, getVisibleBounds } = await import(new URL('drawing_geometry.js', source));
  const strokes = [];
  for (let i = 0; i < 400; i++) {
    const wave = (step, shift) => Array.from({ length: 120 }, (_, j) => [j * step, i * 9 + shift + 6 * Math.sin(j / 3)]);
    strokes.push({ ...stroke, id: 'pen' + i, tool: 'pen', width: 4, points: wave(12, 0) });
    if (i % 2) strokes.push({ ...stroke, id: 'cut' + i, tool: 'eraser', color: '#000000', width: 22, points: wave(11, 2) });
  }
  const start = performance.now();
  getVisibleBounds(normalizeDrawings(strokes));
  const time = performance.now() - start;
  assert.ok(time < 1500, `took ${time} ms`);
});
