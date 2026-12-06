import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const source = new URL(existsSync(new URL('../js', import.meta.url)) ? '../js/' : '../dist/js/', import.meta.url);
const { Renderer } = await import(new URL('renderer.js', source));
const { MindMap } = await import(new URL('mindmap.js', source));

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

test('nodes aligned horizontally or vertically meet their facing edges in each direction', () => {
  for (const [x, y, expected] of [
    [200, -5, [100, 20, 200, 20]], [-200, -5, [0, 20, -140, 20]],
    [20, 200, [50, 40, 50, 200]], [20, -200, [50, 0, 50, -150]]
  ]) {
    const actual = renderer().getConnectorPath(from, { ...to, x, y });
    assert.deepEqual(endpoints(actual), expected);
  }
});

test('a diagonal line points through both centers and ends on the rounded outlines', () => {
  const node = { x: 0, y: 0, width: 80, height: 80 };
  const edge = 40 - 12 * (1 - Math.SQRT1_2);
  for (const x of [-200, 200]) {
    for (const y of [-200, 200]) {
      const route = renderer().getConnectorPath(node, { ...node, x, y });
      const dx = Math.sign(x) * edge;
      const dy = Math.sign(y) * edge;
      const expected = [40 + dx, 40 + dy, 40 + x - dx, 40 + y - dy];
      endpoints(route).forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-8));
    }
  }
});

test('the connector bows to one side while both arrow tangents point toward the node centers', () => {
  const route = renderer().getConnectorPath(from, to);
  assert.match(route.d, /^M [^CS]+ C [^CS]+ S [^CS]+$/);
  const [startX, startY, firstX, firstY, inX, inY, joinX, joinY,
    lastX, lastY, endX, endY] = pathCoordinates(route);
  const cross = (x, y, dx, dy) => x * dy - y * dx;
  const centerDX = (to.x + to.width / 2) - (from.x + from.width / 2);
  const centerDY = (to.y + to.height / 2) - (from.y + from.height / 2);
  assert.ok(Math.abs(cross(firstX - startX, firstY - startY, centerDX, centerDY)) < 1e-8);
  assert.ok(Math.abs(cross(endX - lastX, endY - lastY, centerDX, centerDY)) < 1e-8);

  const side = (x, y) => cross(x - startX, y - startY, centerDX, centerDY);
  assert.ok(Math.abs(side(joinX, joinY)) > 1);
  assert.ok(Math.abs(side(inX, inY) - side(joinX, joinY)) < 1e-8);
  // The S command reflects the incoming handle. Both handles must be on the same side.
  assert.ok(Math.abs(side(2 * joinX - inX, 2 * joinY - inY) - side(joinX, joinY)) < 1e-8);
  assert.deepEqual([joinX, joinY], [route.midX, route.midY]);
  const reversed = renderer().getConnectorPath(to, from);
  assert.ok(Math.hypot(reversed.midX - joinX, reversed.midY - joinY) < 1e-8);
});

test('a line follows the centers smoothly as a node moves across an aligned column', () => {
  const r = renderer();
  for (const offset of [-5, 3, -2, 8]) {
    const [startX, startY, endX, endY] = endpoints(r.getConnectorPath(from, { ...from, x: offset, y: 200 }));
    assert.ok(Math.abs(startX - (50 + offset * 0.1)) < 1e-8);
    assert.ok(Math.abs(endX - (50 + offset * 0.9)) < 1e-8);
    assert.ok(Math.abs(startY - 40) < 1e-8);
    assert.ok(Math.abs(endY - 200) < 1e-8);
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
    text: attributes(), rect: attributes(), halfWidth: 20
  }));
  const node = { style: {} };
  r.dragGeometry = { moving: new Map([[to.id, { el: node }]]), edges, internalLines: attributes() };
  for (const [dx, dy] of [[4, -2], [-30, 90], [-300, 50]]) {
    r.updateLiveConnectors(dx, dy);
    for (const edge of edges) {
      const expected = r.getConnectorPath(edge.from, { ...to, x: to.x+dx, y: to.y+dy });
      assert.equal(edge.path.get('d'), expected.d);
      assert.equal(edge.hit.get('d'), expected.d);
      assert.equal(edge.text.get('x'), expected.midX);
      assert.equal(edge.rect.get('y'), expected.midY - 11);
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
