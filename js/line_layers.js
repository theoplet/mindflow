// Lines belong to the level of the node they start from. A branch line lies over
// the nodes below that level, except the direct children of its own start node.
// Free lines lie under everything.
//
// All lines are drawn under the nodes. Where a branch line has to lie over a
// node, a copy of it, cut to that node, is drawn between the two levels. No
// single drawing order could do this: of two overlapping branches, the lines of
// each one would have to be over the nodes of the other and under its own.
const NS = 'http://www.w3.org/2000/svg';
let maskId = 0;

function svgElement(name, attrs) {
  const element = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  return element;
}

/** Put the lines in drawing order, the last on top, only touching the page when it changes. */
export function orderLines(svg, elements, treeLines, freeLines, stack) {
  const rank = id => stack.get(id) ?? 0;
  const sorted = [
    ...[...freeLines].sort((a, b) => rank(a.from) - rank(b.from)),
    ...[...treeLines].sort((a, b) => rank(a.from) - rank(b.from) || rank(a.to) - rank(b.to))
  ].flatMap(({ key }) => [key, key + '-hit', key + '-label'].map(id => elements.get(id)).filter(Boolean));
  const own = new Set(sorted);
  const current = [...svg.children].filter(element => own.has(element));
  if (current.length !== sorted.length || current.some((element, index) => element !== sorted[index])) svg.append(...sorted);
}

// The control points of a curve enclose it, so this box is never too small.
function lineBox(path, label) {
  const numbers = path.getAttribute('d').match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi).map(Number);
  const xs = numbers.filter((_, index) => index % 2 === 0);
  const ys = numbers.filter((_, index) => index % 2 === 1);
  // Room for the stroke, an arrow and the label in the middle.
  const padY = 14 + (Number(path.getAttribute('stroke-width')) || 0);
  const padX = padY + (Number(label?.querySelector('rect').getAttribute('width')) || 0) / 2;
  return { left: Math.min(...xs) - padX, right: Math.max(...xs) + padX,
    top: Math.min(...ys) - padY, bottom: Math.max(...ys) + padY };
}

function copyLine(element) {
  const copy = element.cloneNode(true);
  const selected = element.classList.contains('selected-connector');
  copy.setAttribute('class', 'line-over-node' + (selected ? ' selected-connector' : ''));
  copy.querySelector('defs')?.remove();
  return copy;
}

export class LineLayers {
  constructor(container) {
    this.container = container;
    this.layers = new Map();
    this.drawn = new Map();
  }

  /**
   * @param lines   branch lines as { from, to, key }
   * @param levels  z-index for the lines of each depth
   * @param moving  nodes being dragged, which are in front of everything
   * @param changed start nodes whose lines changed since the last update; all when left out
   */
  update({ lines, layoutData, elements, stack, levels, moving, changed }) {
    const before = this.drawn;
    this.drawn = new Map();
    const nodes = layoutData.filter(info => !moving?.has(info.id));
    const byParent = new Map();
    for (const line of lines) {
      if (moving?.has(line.from)) continue;
      if (!byParent.has(line.from)) byParent.set(line.from, []);
      byParent.get(line.from).push(line);
    }
    const depths = new Map(layoutData.map(info => [info.id, info.depth]));
    const contents = new Map();
    const parents = [...byParent].sort(([a], [b]) => stack.get(a) - stack.get(b));
    for (const [parent, ownLines] of parents) {
      const depth = depths.get(parent);
      if (changed && !changed.has(parent)) {
        const kept = before.get(parent);
        if (kept) this.keep(contents, parent, depth, kept);
        continue;
      }
      const children = new Set(ownLines.map(line => line.to));
      const lower = nodes.filter(info => info.depth > depth && !children.has(info.id));
      if (!lower.length) continue;
      const covered = new Set();
      const crossing = [];
      for (const { key, to } of ownLines) {
        const path = elements.get(key);
        const label = elements.get(key + '-label');
        const box = lineBox(path, label);
        const hits = lower.filter(({ x, y, width, height }) =>
          x < box.right && x + width > box.left && y < box.bottom && y + height > box.top);
        if (!hits.length) continue;
        hits.forEach(info => covered.add(info));
        crossing.push({ to, path, label });
      }
      if (!crossing.length) continue;

      const left = Math.min(...[...covered].map(info => info.x));
      const top = Math.min(...[...covered].map(info => info.y));
      const width = Math.max(...[...covered].map(info => info.x + info.width)) - left;
      const height = Math.max(...[...covered].map(info => info.y + info.height)) - top;
      const mask = svgElement('mask', { id: 'mf-line-' + (++maskId), maskUnits: 'userSpaceOnUse', x: left, y: top, width, height });
      // Painted in stacking order, so the node seen at a point decides whether the line shows there.
      for (const info of nodes.filter(node => covered.has(node) || children.has(node.id))
        .sort((a, b) => stack.get(a.id) - stack.get(b.id))) {
        mask.append(svgElement('rect', { x: info.x, y: info.y, width: info.width, height: info.height,
          fill: covered.has(info) ? '#fff' : '#000' }));
      }
      const group = svgElement('g', { mask: `url(#${mask.id})` });
      crossing.sort((a, b) => stack.get(a.to) - stack.get(b.to));
      for (const { path, label } of crossing) {
        group.append(copyLine(path));
        if (label) group.append(copyLine(label));
      }
      this.keep(contents, parent, depth, [mask, group]);
    }

    for (const [depth, layer] of this.layers) {
      if (contents.has(depth)) continue;
      layer.remove();
      this.layers.delete(depth);
    }
    for (const [depth, content] of contents) {
      let layer = this.layers.get(depth);
      if (!layer) {
        layer = svgElement('svg', { class: 'line-layer', 'aria-hidden': 'true' });
        this.layers.set(depth, layer);
        this.container.append(layer);
      }
      layer.style.zIndex = levels.get(depth);
      if (content.length !== layer.children.length || content.some((element, index) => element !== layer.children[index])) {
        layer.replaceChildren(...content);
      }
    }
  }

  keep(contents, parent, depth, elements) {
    this.drawn.set(parent, elements);
    if (!contents.has(depth)) contents.set(depth, []);
    contents.get(depth).push(...elements);
  }
}
