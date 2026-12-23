import { collectLines, mediaElements } from './text_alignment.js';

// Lists are plain text: a bullet, number or letter typed at the start of a line.
export const listPrefix = /^[ \t\u00a0]*(?:[•◦▪●○■*-]|(?:\d{1,3}|[a-z]|[ivx]{2,5})[.)])[ \t\u00a0]+(?=\S|$)/i;
const anyListPrefix = new RegExp(listPrefix.source.slice(1), 'i');

// Find the marker and its spaces, unless an image, formula or table comes first.
function findPrefix(range) {
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const texts = [];
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.matches(mediaElements)) break;
      continue;
    }
    texts.push(node);
    text += node.data;
    if (/[^\s][\s]+[^\s]/.test(text)) break;
  }
  let length = listPrefix.exec(text)?.[0].length;
  if (!length) return null;
  for (const node of texts) {
    if (length <= node.length) return { node, offset: length };
    length -= node.length;
  }
  return null;
}

/** Wrap each list line of a rendered node, so its wrapped text can be indented. */
export function wrapListLines(element) {
  if (!anyListPrefix.test(element.textContent)) return;
  for (const { range, breakAfter } of collectLines(element).reverse()) {
    const prefix = findPrefix(range);
    if (!prefix) continue;
    const markerRange = range.cloneRange();
    markerRange.setEnd(prefix.node, prefix.offset);

    // A table keeps its own place and width below the text.
    const root = range.commonAncestorContainer;
    const table = [...root.querySelectorAll('table')].find(item => range.intersectsNode(item));
    if (table) range.setEndBefore(table);
    else if (breakAfter) range.setEndAfter(breakAfter);

    const marker = document.createElement('span');
    marker.className = 'list-marker';
    marker.append(markerRange.extractContents());
    markerRange.insertNode(marker);
    range.setStartBefore(marker);

    const line = document.createElement('span');
    line.className = 'list-line';
    line.append(range.extractContents());
    range.insertNode(line);
  }
}

/** Restore the markup that is stored in the map. */
export function unwrapListLines(element) {
  element.querySelectorAll('.list-line, .list-marker').forEach(item => item.replaceWith(...item.childNodes));
  element.normalize();
}

/** Match the indent to the width of each marker in the current font. */
export function measureListLines(nodeElement) {
  const markers = nodeElement.querySelectorAll('.list-line .list-marker');
  if (!markers.length) return;
  // On-screen sizes include the zoom of the canvas.
  const scale = nodeElement.getBoundingClientRect().width / nodeElement.offsetWidth;
  if (!(scale > 0)) return;
  const widths = [...markers].map(marker => marker.getBoundingClientRect().width / scale);
  markers.forEach((marker, i) => marker.closest('.list-line').style.setProperty('--list-indent', widths[i].toFixed(1) + 'px'));
}
