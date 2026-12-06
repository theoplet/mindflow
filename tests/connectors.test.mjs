import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const source = new URL(existsSync(new URL('../js', import.meta.url)) ? '../js/' : '../dist/js/', import.meta.url);
const { Renderer } = await import(new URL('renderer.js', source));
const { MindMap, resolveArrowSize } = await import(new URL('mindmap.js', source));

function renderer() {
  return Object.create(Renderer.prototype);
}

function pathCoordinates(route) {
  return route.d.match(/[-+]?\d*\.?\d+(?:e[-+]?\d+)?/gi).map(Number);
}

function endpoints(route) {
  const coords = pathCoordinates(route);
  return [...coords.slice(0, 2), ...coords.slice(-2)];
}

const from = { id: 'a', x: 0, y: 0, width: 100, height: 40 };
const to = { id: 'b', x: 200, y: 30, width: 60, height: 50 };

test('new free links default to dashed and forward; saved styles survive a round trip', () => {
  const map = new MindMap();
  map.createDefault();
  const [a, b, c] = map.getAllNodes();
  const fresh = map.addConnection(a.id, b.id);
  const old = map.addConnection(b.id, c.id, { lineDash: 'solid', lineArrow: 'none', lineWidth: 5 });
  assert.deepEqual([fresh.lineDash, fresh.lineArrow], ['dashed', 'end']);
  const restored = new MindMap();
  assert.ok(restored.fromJSON(map.toJSON()));
  assert.deepEqual(restored.connections, [fresh, old]);
  assert.deepEqual([old.lineDash, old.lineArrow], ['solid', 'none']);
});

test('applying a size to all arrows replaces overrides and survives reload', () => {
  const map = new MindMap();
  map.createDefault();
  const [a, b, c] = map.getAllNodes();
  map.updateNode(b.id, { lineArrow: 'both', arrowLength: 18, arrowWidth: 11 });
  const link = map.addConnection(b.id, c.id, { lineArrow: 'start', arrowLength: 20, arrowWidth: 12 });
  const size = { arrowLength: 26, arrowWidth: 16 };
  map.setAllArrowSizes(size);
  const restored = new MindMap();
  assert.ok(restored.fromJSON(map.toJSON()));
  assert.deepEqual(resolveArrowSize(restored.findNode(b.id), restored.globalLineStyle), size);
  assert.deepEqual(resolveArrowSize(restored.connections[0], restored.globalLineStyle), size);
  assert.deepEqual(resolveArrowSize(restored.addConnection(a.id, c.id), restored.globalLineStyle), size);
  assert.equal(restored.findNode(b.id).lineArrow, 'both');
  assert.equal(restored.connections[0].lineArrow, link.lineArrow);
  restored.createDefault();
  assert.deepEqual(resolveArrowSize(null, restored.globalLineStyle), resolveArrowSize());
});

test('nodes aligned horizontally or vertically meet their facing edges in each direction', () => {
  for (const [x, y, expected] of [
    [200, -5, [100, 20, 200, 20]], [-200, -5, [0, 20, -140, 20]],
    [20, 200, [50, 40, 50, 200]], [20, -200, [50, 0, 50, -150]]
  ]) {
    const actual = renderer().getConnectorPath(from, { ...to, x, y });
    assert.deepEqual(endpoints(actual), expected);
  }
});

test('diagonally offset nodes still use side midpoints when columns are close', () => {
  const node = { x: 0, y: 0, width: 80, height: 80 };
  for (const x of [-88, 88]) {
    for (const y of [-80, 80]) {
      const route = renderer().getConnectorPath(node, { ...node, x, y });
      const side = Math.sign(x) * 40;
      assert.deepEqual(endpoints(route), [40 + side, 40, 40 + x - side, 40 + y]);
    }
  }
});

test('a mind map branch keeps its edge midpoints and curves gently out of the nodes', () => {
  const r = renderer();
  const route = r.getConnectorPath(from, to);
  assert.match(route.d, /^M [^CS]+ C [^CS]+$/);
  const [startX, startY, firstX, firstY, lastX, lastY, endX, endY] = pathCoordinates(route);
  assert.deepEqual([startX, startY, endX, endY], [100, 20, 200, 55]);
  assert.equal(firstX, lastX);
  assert.ok(firstY > startY && firstY - startY < 5);
  assert.ok(lastY < endY && endY - lastY < 5);
  assert.deepEqual([route.midX, route.midY], [150, 37.5]);
  assert.deepEqual(pathCoordinates(r.getConnectorPath(to, from)), [endX, endY, lastX, lastY, firstX, firstY, startX, startY]);
});

test('arrows on a steep connector follow the visible line at both ends', () => {
  const r = renderer();
  for (const [x, y] of [[130, 270], [-90, 270], [130, -270], [-90, -270]]) {
    const route = r.getConnectorPath(from, { ...to, x, y });
    const [startX, startY, firstX, firstY, lastX, lastY, endX, endY] = pathCoordinates(route);
    const verticalEdge = y > 0 ? [40, y] : [0, y + to.height];
    assert.deepEqual([startY, endY], verticalEdge);
    assert.ok(Math.abs(firstY - startY) > 3 * Math.abs(firstX - startX));
    assert.ok(Math.abs(endY - lastY) > 3 * Math.abs(endX - lastX));
    assert.ok((firstX - startX) * (endX - startX) > 0);
    assert.ok((endX - lastX) * (endX - startX) > 0);
  }
});

test('moving a node across the same column keeps the endpoints on the facing edges', () => {
  const r = renderer();
  for (const offset of [-5, 3, -2, 8]) {
    const [startX, startY, endX, endY] = endpoints(r.getConnectorPath(from, { ...from, x: offset, y: 200 }));
    assert.deepEqual([startX, startY, endX, endY], [50, 40, 50 + offset, 200]);
  }
});

test('a connector collapses when nodes overlap without reversing its arrows', () => {
  const r = renderer();
  assert.deepEqual(endpoints(r.getConnectorPath(from, from)), [50, 20, 50, 20]);
  assert.deepEqual(endpoints(r.getConnectorPath(from, { ...from, x: 30 })), [65, 20, 65, 20]);
});

test('dragged branches, free links, hit targets and labels match a render at the drop coordinates', () => {
  const r = renderer();
  const attributes = () => new class extends Map { setAttribute(k, v) { this.set(k, v); } }();
  const edges = [from, { ...from, x: -180, y: -80 }].map(source => ({
    from: source, to, path: attributes(), hit: attributes(),
    label: attributes()
  }));
  const node = { style: {} };
  r.dragGeometry = { moving: new Map([[to.id, { el: node }]]), edges, internalLines: attributes() };
  for (const [dx, dy] of [[4, -2], [-30, 90], [-300, 50]]) {
    r.updateLiveConnectors(dx, dy);
    for (const edge of edges) {
      const expected = r.getConnectorPath(edge.from, { ...to, x: to.x+dx, y: to.y+dy });
      assert.equal(edge.path.get('d'), expected.d);
      assert.equal(edge.hit.get('d'), expected.d);
      assert.equal(edge.label.get('transform'), `translate(${expected.midX} ${expected.midY})`);
    }
    assert.equal(node.style.translate, dx + 'px ' + dy + 'px');
  }
});

test('opening a saved map preserves cross-root links as node IDs are regenerated', async () => {
  const { Importer } = await import(new URL('import.js', source));
  const importer = new Importer();
  const saved = JSON.stringify({ tree: {
    roots: [{ id: 'a', text: 'A', children: [{ id: 'b', text: 'B' }] }, { id: 'c', text: 'C' }],
    connections: [{ id: 'link', fromId: 'b', toId: 'c', lineArrow: 'end', lineDash: 'dashed' }]
  } });
  for (const method of ['importJSON', 'importJSONAsync']) {
    const { tree } = await importer[method](saved);
    const [link] = tree.connections;
    assert.notEqual(link.fromId, 'b');
    assert.equal(link.fromId, tree.roots[0].children[0].id);
    assert.equal(link.toId, tree.roots[1].id);
    assert.equal(link.lineArrow, 'end');
    assert.equal(link.lineDash, 'dashed');
  }
});
