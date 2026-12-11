import assert from 'node:assert/strict';
import test from 'node:test';
import { drawingIntersects, drawingPath, getDrawingBounds } from '../js/drawing_geometry.js';
import { MindMap } from '../js/mindmap.js';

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
