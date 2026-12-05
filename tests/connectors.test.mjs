import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const source = new URL(existsSync(new URL('../js', import.meta.url)) ? '../js/' : '../dist/js/', import.meta.url);
const { Renderer } = await import(new URL('renderer.js', source));
const { MindMap } = await import(new URL('mindmap.js', source));

function renderer() {
  return Object.assign(Object.create(Renderer.prototype), { connectorRoutes: new Map() });
}

function endpoints(route) {
  const coordinates = route.d.match(/[-+]?\d*\.?\d+(?:e[-+]?\d+)?/gi).map(Number);
  return [...coordinates.slice(0, 2), ...coordinates.slice(-2)];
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

test('branches use the middle of the facing edges in each direction', () => {
  for (const [x, y, expected] of [
    [200, 30, [100, 20, 200, 55]], [-200, 30, [0, 20, -140, 55]],
    [10, 200, [50, 40, 40, 200]], [10, -200, [50, 0, 40, -150]]
  ]) {
    const actual = renderer().getConnectorPath('ab', from, { ...to, x, y }, false);
    assert.deepEqual(endpoints(actual), expected);
  }
});

test('a free arrow meets the facing rounded corner in all four quadrants', () => {
  const inset = 12 * (1 - Math.SQRT1_2);
  for (const x of [-200, 200]) {
    for (const y of [-150, 150]) {
      const route = renderer().getConnectorPath('free', from, { ...to, x, y }, true);
      const expected = [x > 0 ? 100-inset : inset, y > 0 ? 40-inset : inset,
        x > 0 ? x+inset : x+60-inset, y > 0 ? y+inset : y+50-inset];
      endpoints(route).forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-8));
    }
  }
});

test('touch or pointer jitter around an aligned column keeps the same corners', () => {
  const r = renderer();
  for (const offset of [-5, 3, -2, 8]) {
    const route = r.getConnectorPath('free', from, { ...from, x: offset, y: 200 }, true);
    assert.ok(endpoints(route)[0] < 10);
  }
  const switched = r.getConnectorPath('free', from, { ...from, x: 60, y: 200 }, true);
  assert.ok(endpoints(switched)[0] > 90);
});

test('dragged branches, free links, hit targets and labels match a render at the drop coordinates', () => {
  const r = renderer();
  const attributes = () => new class extends Map { setAttribute(k, v) { this.set(k, v); } }();
  const edges = [false, true].map(free => ({
    key: free ? 'free' : 'branch', free, from, to, path: attributes(), hit: attributes(),
    text: attributes(), rect: attributes(), halfWidth: 20
  }));
  const node = { style: {} };
  r.dragGeometry = { moving: new Map([[to.id, { el: node }]]), edges, internalLines: attributes() };
  for (const [dx, dy] of [[4, -2], [-30, 90], [-300, 50]]) {
    r.updateLiveConnectors(dx, dy);
    for (const edge of edges) {
      const expected = r.getConnectorPath(edge.key, from, { ...to, x: to.x+dx, y: to.y+dy }, edge.free);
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
