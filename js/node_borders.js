// The border a person picks for a node. Without one, the node keeps its default look.
const NODE_BORDERS = ['solid', 'dashed', 'dotted'];
// Length of a dash and of the gap after it. Dots are dashes of no length with round ends.
const PATTERNS = { dashed: [6, 8], dotted: [0, 6] };
const SVG = 'http://www.w3.org/2000/svg';

function fitPattern(line) {
  const pattern = PATTERNS[line.parentElement?.dataset.nodeBorder];
  const length = pattern ? line.firstChild.getTotalLength() : 0;
  if (!length) {
    line.firstChild.style.strokeDasharray = '';
    return;
  }
  // Stretch the gaps a little so that a whole number of dashes goes around the node.
  const [dash, gap] = pattern;
  const step = length / Math.max(1, Math.round(length / (dash + gap)));
  line.firstChild.style.strokeDasharray = `${dash}px ${(step - dash).toFixed(3)}px`;
}

let sizes; // Made when first needed: the Node tests load this file without a browser.

/** Show a node's picked border on its card. Values that a map file may not hold are ignored. */
export function showNodeBorder(element, border) {
  let line = element.querySelector(':scope > .node-border');
  if (!NODE_BORDERS.includes(border)) {
    delete element.dataset.nodeBorder;
    line?.remove();
    return;
  }
  const changed = element.dataset.nodeBorder !== border;
  element.dataset.nodeBorder = border;
  if (!line) {
    // CSS cannot set the gaps of a dashed border, so the line is an SVG shape.
    line = document.createElementNS(SVG, 'svg');
    line.setAttribute('class', 'node-border');
    line.append(document.createElementNS(SVG, 'rect'));
    element.prepend(line);
    sizes ??= new ResizeObserver(entries => entries.forEach(({ target }) => fitPattern(target)));
    sizes.observe(line);
  } else if (changed) fitPattern(line);
}

/** Mark the node's current border in the right-click menu. */
export function markNodeBorder(border) {
  const current = NODE_BORDERS.includes(border) ? border : '';
  for (const option of document.querySelectorAll('#context-border-picker .border-option')) {
    const active = option.dataset.border === current;
    option.classList.toggle('active', active);
    option.setAttribute('aria-pressed', String(active));
  }
}
