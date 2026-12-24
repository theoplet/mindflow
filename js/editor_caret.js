// The editor rebuilds its content on undo, so a caret is stored as a distance from the start:
// one step per character and per tag. Splitting or joining text runs does not change it.
const isCitation = node => node.nodeType === Node.ELEMENT_NODE && node.hasAttribute('data-cite');

function size(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.length;
  if (node.nodeType !== Node.ELEMENT_NODE) return 0;
  // Cited content is filled in later and cannot hold the caret.
  return isCitation(node) ? 2 : 2 + sizeOf(node.childNodes);
}

function sizeOf(nodes) {
  let total = 0;
  for (const node of nodes) total += size(node);
  return total;
}

function distance(field, node, offset) {
  for (let parent = node; parent !== field; parent = parent.parentNode) {
    if (!isCitation(parent)) continue;
    node = parent.parentNode;
    offset = [...node.childNodes].indexOf(parent) + 1;
  }
  let total = node.nodeType === Node.TEXT_NODE ? offset : sizeOf([...node.childNodes].slice(0, offset));
  for (; node !== field; node = node.parentNode) {
    if (node.nodeType === Node.ELEMENT_NODE) total++;
    for (let before = node.previousSibling; before; before = before.previousSibling) total += size(before);
  }
  return total;
}

function pointAt(parent, steps) {
  for (const [i, node] of [...parent.childNodes].entries()) {
    if (node.nodeType === Node.TEXT_NODE && steps <= node.length) return [node, steps];
    if (steps === 0) return [parent, i];
    const length = size(node);
    if (steps < length) return isCitation(node) ? [parent, i + 1] : pointAt(node, steps - 1);
    steps -= length;
  }
  return [parent, parent.childNodes.length];
}

/** Read the selection inside the field as [start, end], or null when it is elsewhere. */
export function readCaret(field) {
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  if (!range || !field.contains(range.commonAncestorContainer)) return null;
  const start = distance(field, range.startContainer, range.startOffset);
  return [start, range.collapsed ? start : distance(field, range.endContainer, range.endOffset)];
}

/** Turn a stored caret back into a range. A caret past the end lands at the end. */
export function caretRange(field, [start, end]) {
  const range = document.createRange();
  range.setStart(...pointAt(field, start));
  range.setEnd(...pointAt(field, end));
  return range;
}

/** Scroll the field just enough to show the end of the range. */
export function revealCaret(field, range) {
  const rects = range.getClientRects();
  const { endContainer, endOffset } = range;
  // An empty line has no text to measure, so use the line break or element at the caret.
  const beside = endContainer.childNodes[endOffset] || endContainer.childNodes[endOffset - 1];
  const rect = rects.length ? rects[rects.length - 1]
    : (beside?.nodeType === Node.ELEMENT_NODE ? beside : endContainer.nodeType === Node.ELEMENT_NODE && endContainer !== field ? endContainer : null)?.getBoundingClientRect();
  if (!rect) return;
  const view = field.getBoundingClientRect();
  if (rect.bottom > view.bottom) field.scrollTop += rect.bottom - view.bottom + 8;
  else if (rect.top < view.top) field.scrollTop -= view.top - rect.top + 8;
}
