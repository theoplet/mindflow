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

test('pasted branches retain styled edges, internal links and surviving same-map links', () => {
  const map = new MindMap();
  map.createDefault();
  const [branch, outside, removed] = map.root.children;
  const child = map.addChild(branch.id, 'Child');
  const style = { lineWidth: 8, lineOpacity: 0.3, lineDash: 'dotted', lineColor: '#ef4444',
    lineArrow: 'both', lineText: 'Example', arrowLength: 22, arrowWidth: 12 };
  map.updateNode(branch.id, style);
  map.updateNode(child.id, { ...style, lineOpacity: 0 });
  const internal = map.addConnection(child.id, branch.id, style);
  map.addConnection(outside.id, child.id, style);
  map.addConnection(branch.id, removed.id, style);
  const snapshot = map.copySubtree(branch.id, [], 'source');
  map.updateConnection(internal.id, { lineColor: '#000000' });
  map.deleteNode(removed.id);

  for (let i = 0; i < 2; i++) {
    const pasted = map.pasteSubtree(outside.id, snapshot, 'source');
    const [leaf] = pasted.children;
    const links = map.getConnectionsForNode(leaf.id);
    assert.deepEqual(links.map(link => [link.fromId, link.toId]), [[leaf.id, pasted.id], [outside.id, leaf.id]]);
    for (const [key, value] of Object.entries(style)) {
      assert.equal(pasted[key], value);
      assert.equal(leaf[key], key === 'lineOpacity' ? 0 : value);
      assert.ok(links.every(link => link[key] === value));
    }
    assert.equal(map.getConnectionsForNode(pasted.id).length, 1);
  }
  assert.equal(new Set(map.connections.map(link => link.id)).size, map.connections.length);
  const reopened = new MindMap();
  reopened.fromJSON(map.toJSON());
  assert.deepEqual(reopened.connections, map.connections);

  // Another map can contain identical node IDs after importing the same file.
  const other = reopened.pasteSubtree(outside.id, snapshot, 'other');
  assert.deepEqual(reopened.getConnectionsForNode(other.children[0].id).map(link => link.toId), [other.id]);
});

test('a branch pasted into another map keeps its text format and the look of its lines', () => {
  const map = new MindMap();
  map.createDefault();
  map.setGlobalLineStyle({ width: 5, dash: 'dashed', color: '#ff0000', arrowLength: 30 });
  const branch = map.root.children[0];
  const child = map.addChild(branch.id, 'Child');
  const format = { textAlign: 'center', fontWeight: 'bold', fontStyle: 'italic', textDecoration: 'underline' };
  map.updateNode(child.id, { ...format, lineWidth: 1 });
  map.addConnection(branch.id, child.id);
  // Another tab gets a structured clone.
  const snapshot = structuredClone(map.copySubtree(branch.id, [], 'one'));

  const other = new MindMap();
  other.createDefault();
  const pasted = other.pasteSubtree(other.root.id, snapshot, 'two');
  const look = { lineDash: 'dashed', lineColor: '#ff0000', arrowLength: 30 };
  assert.partialDeepStrictEqual(pasted, { ...look, lineWidth: 5 });
  assert.partialDeepStrictEqual(pasted.children[0], { ...look, ...format, lineWidth: 1 });
  assert.equal(other.connections[0].arrowLength, 30);
  // In its own map the branch keeps following the defaults.
  assert.equal(map.pasteSubtree(map.root.id, snapshot, 'one').lineWidth, null);
});

test('new free links default to 1 px, dashed and forward; saved styles survive a round trip', () => {
  const map = new MindMap();
  map.createDefault();
  const [a, b, c] = map.getAllNodes();
  const fresh = map.addConnection(a.id, b.id);
  const old = map.addConnection(b.id, c.id, { lineDash: 'solid', lineArrow: 'none', lineWidth: 5 });
  assert.deepEqual([fresh.lineWidth, fresh.lineDash, fresh.lineArrow], [1, 'dashed', 'end']);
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

test('close diagonal connectors attach to the rounded corners', () => {
  const node = { x: 0, y: 0, width: 80, height: 80 };
  const offset = 28 + 12 * Math.SQRT1_2;
  for (const x of [-80, 80]) {
    for (const y of [-80, 80]) {
      const route = renderer().getConnectorPath(node, { ...node, x, y });
      const dx = Math.sign(x) * offset;
      const dy = Math.sign(y) * offset;
      endpoints(route).forEach((value, index) => {
        assert.ok(Math.abs(value - [40 + dx, 40 + dy, 40 + x - dx, 40 + y - dy][index]) < 1e-8);
      });
    }
  }
});

test('a mind map branch curves smoothly between points that slide along the side edges', () => {
  const r = renderer();
  const route = r.getConnectorPath(from, to);
  assert.match(route.d, /^M [^CS]+ C [^CS]+$/);
  const [startX, startY, firstX, firstY, lastX, lastY, endX, endY] = pathCoordinates(route);
  assert.deepEqual([startX, endX], [100, 200]);
  assert.ok(20 < startY && startY < firstY && firstY < lastY && lastY < endY && endY < 55);
  const moved = endpoints(r.getConnectorPath(from, { ...to, y: to.y + 4 }));
  assert.ok(moved[1] > startY && moved[1] - startY < 2);
  assert.ok(moved[3] - 4 < endY && endY - (moved[3] - 4) < 2);
  const reversed = pathCoordinates(r.getConnectorPath(to, from));
  const expected = [endX, endY, lastX, lastY, firstX, firstY, startX, startY];
  reversed.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-8));
});

test('both arrow tangents continue the path toward the centers of their nodes', () => {
  const r = renderer();
  const centerAngle = (dx, dy) => Math.atan2(dy, dx);
  for (const [x, y] of [[200, 30], [-200, 30], [130, 270], [-90, 270], [130, -270], [-90, -270]]) {
    const route = r.getConnectorPath(from, { ...to, x, y });
    const [startX, startY, firstX, firstY, lastX, lastY, endX, endY] = pathCoordinates(route);
    const start = centerAngle(startX - firstX, startY - firstY);
    const end = centerAngle(endX - lastX, endY - lastY);
    assert.ok(Math.abs(start - centerAngle(50 - startX, 20 - startY)) < 1e-8);
    assert.ok(Math.abs(end - centerAngle(x + 30 - endX, y + 25 - endY)) < 1e-8);
  }
});

test('moving a node across the same column keeps the endpoints on the facing edges', () => {
  const r = renderer();
  for (const offset of [-5, 3, -2, 8]) {
    const [startX, startY, endX, endY] = endpoints(r.getConnectorPath(from, { ...from, x: offset, y: 200 }));
    assert.ok(Math.abs(startY - 40) < 1e-8 && Math.abs(endY - 200) < 1e-8);
    assert.ok(Math.abs(startX - 50) < Math.abs(offset));
    assert.ok(Math.abs(endX - (50 + offset)) < Math.abs(offset));
    assert.equal(Math.sign(startX - 50), Math.sign(offset));
    assert.equal(Math.sign(50 + offset - endX), Math.sign(offset));
  }
});

test('a connector collapses when nodes overlap without reversing its arrows', () => {
  const r = renderer();
  assert.deepEqual(endpoints(r.getConnectorPath(from, from)), [50, 20, 50, 20]);
  assert.deepEqual(endpoints(r.getConnectorPath(from, { ...from, x: 30 })), [65, 20, 65, 20]);
  // The dots stay on the outlines that face each other.
  const { sx, sy, ex, ey } = r.getConnectorPath(from, { ...from, x: 30 });
  assert.deepEqual([sx, sy, ex, ey], [100, 20, 0, 20]);
});

test('dragged branches, free links, hit targets and labels match a render at the drop coordinates', () => {
  const r = renderer();
  const attributes = () => new class extends Map { setAttribute(k, v) { this.set(k, v); } }();
  const edges = [from, { ...from, x: -180, y: -80 }].map(source => ({
    from: source, to, path: attributes(), hit: attributes(),
    label: attributes()
  }));
  const node = { style: {} };
  r.lineLayers = { update() {} };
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

test('intentionally empty node labels survive native loading and JSON imports', async () => {
  const { Importer } = await import(new URL('import.js', source));
  const importer = new Importer();
  const saved = { roots: [{ id: 'a', text: '', title: 'Fallback title', children: [
    { id: 'b', text: '', children: [] }, { id: 'c', children: [] }, { id: 'd', text: 123, children: [] }
  ] }] };
  const check = root => {
    assert.equal(root.text, '');
    assert.equal(root.children[0].text, '');
    assert.ok(root.children[1].text);
    assert.equal(root.children[2].text, 123);
  };
  const map = new MindMap();
  assert.equal(map.fromJSON(saved), true);
  check(map.toJSON().roots[0]);
  for (const method of ['importJSON', 'importJSONAsync']) {
    const { tree } = await importer[method](JSON.stringify({ tree: saved }));
    check(tree.roots[0]);
  }
});

test('a free line follows its node into a collapsed branch only when asked to', () => {
  const map = new MindMap();
  map.createDefault();
  const [source, folded, other] = map.root.children;
  const inner = map.addChild(folded.id, 'inner');
  const deep = map.addChild(inner.id, 'deep');
  map.addConnection(other.id, inner.id);
  const first = map.addConnection(source.id, inner.id, { showCollapsed: true });
  const second = map.addConnection(source.id, deep.id, { showCollapsed: true });
  assert.equal(map.connectionsOnMap().length, 3);
  folded.collapsed = true;
  const ends = () => map.connectionsOnMap().map(line => [line.fromId, line.toId, line.lineDash, line.lineIds]);
  assert.deepEqual(ends(), [[source.id, folded.id, 'dotted', [first.id, second.id]]]);
  assert.deepEqual(map.connectionsDrawnAs(first.id), [first.id, second.id]);
  assert.equal(first.lineDash, 'dashed');
  // Not drawn on top of a line that already joins the two, nor from a node to itself.
  const direct = map.addConnection(source.id, folded.id);
  assert.deepEqual(map.connectionsOnMap(), [direct]);
  map.removeConnection(direct.id);
  map.root.collapsed = true;
  assert.deepEqual(ends(), []);
});
