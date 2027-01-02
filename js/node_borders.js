// The border a person picks for a node. Without one, the node keeps its default look.
const NODE_BORDERS = ['solid', 'dashed', 'dotted'];

/** Show a node's picked border on its card. Values that a map file may not hold are ignored. */
export function showNodeBorder(element, border) {
  if (NODE_BORDERS.includes(border)) element.dataset.nodeBorder = border;
  else delete element.dataset.nodeBorder;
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
