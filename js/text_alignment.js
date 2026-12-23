const paragraphElements = 'address, blockquote, div, h1, h2, h3, h4, h5, h6, li, ol, p, pre, ul';
export const mediaElements = 'img, table.mf-table, .inline-image-frame, .katex-rendered, [contenteditable="false"]';

function replaceLiteralBreaks(editor) {
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  const textNodes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement.closest(mediaElements)) textNodes.push(node);
  }
  for (let node of textNodes) {
    let newline = node.data.match(/\r\n?|\n/);
    while (newline) {
      const separator = node.splitText(newline.index);
      node = separator.splitText(newline[0].length);
      separator.replaceWith(document.createElement('br'));
      newline = node.data.match(/\r\n?|\n/);
    }
  }
}

export function collectLines(editor) {
  const lines = [];
  const collect = scope => {
    const ownLines = [];
    let start = [scope, 0];
    let previousBreak = null;
    let hasContent = false;
    let hasBlocks = false;

    const finish = (end, lineBreak = null) => {
      if (hasContent || lineBreak) {
        const range = document.createRange();
        range.setStart(...start);
        range.setEnd(...end);
        const line = { range, breakBefore: previousBreak, breakAfter: lineBreak, scope, wholeBlock: false };
        lines.push(line);
        ownLines.push(line);
      }
      hasContent = false;
    };

    const visit = parent => {
      for (const [index, child] of [...parent.childNodes].entries()) {
        if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.COMMENT_NODE) {
          hasContent ||= child.length > 0;
          continue;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        if (child.matches('br')) {
          finish([parent, index], child);
          start = [parent, index + 1];
          previousBreak = child;
          continue;
        }

        const isMedia = child.matches(mediaElements);
        const isBlock = child.matches(paragraphElements) || child.style.display === 'block';
        if (isBlock || child.matches('hr')) {
          finish([parent, index]);
          hasBlocks = true;
          if (!isMedia && !child.matches('hr')) collect(child);
          start = [parent, index + 1];
          previousBreak = null;
        } else if (isMedia) {
          hasContent = true;
        } else {
          visit(child);
        }
      }
    };

    visit(scope);
    finish([scope, scope.childNodes.length]);
    if (scope !== editor && !hasBlocks && ownLines.length === 1) ownLines[0].wholeBlock = true;
  };
  collect(editor);
  return lines;
}

function lineIntersectsSelection(line, selection, caret) {
  if (caret) return line.intersectsNode(caret);

  const overlap = line.cloneRange();
  if (selection.compareBoundaryPoints(Range.START_TO_START, line) > 0) {
    overlap.setStart(selection.startContainer, selection.startOffset);
  }
  if (selection.compareBoundaryPoints(Range.END_TO_END, line) < 0) {
    overlap.setEnd(selection.endContainer, selection.endOffset);
  }
  return !overlap.collapsed && Boolean(overlap.toString() || overlap.cloneContents().querySelector(mediaElements));
}

function applyAlignment(line, alignment) {
  if (line.wholeBlock) {
    line.scope.style.textAlign = alignment;
    return;
  }

  const fragment = line.range.extractContents();
  const parent = line.range.startContainer.nodeType === Node.ELEMENT_NODE
    ? line.range.startContainer : line.range.startContainer.parentElement;
  // A block span keeps the HTML valid inside a paragraph or inline wrapper.
  const block = document.createElement(parent.matches('div, li, blockquote') ? 'div' : 'span');
  if (block.tagName === 'SPAN') block.style.display = 'block';
  block.style.textAlign = alignment;
  block.append(fragment);
  if (!block.textContent && !block.querySelector(mediaElements)) block.append(document.createElement('br'));
  line.range.insertNode(block);
  // The aligned block already separates this line from its neighbors.
  line.breakBefore?.remove();
  line.breakAfter?.remove();
}

export function alignEditorParagraphs(editor, range, alignment) {
  if (!range || !editor.contains(range.commonAncestorContainer) || !['left', 'center', 'right'].includes(alignment)) return null;
  return editLines(editor, range, lines => {
    for (const line of lines.reverse()) applyAlignment(line, alignment);
  });
}

// Bookmark both ends across text splits. Mutating the prefixes leaves rich
// content, media and the actual selection in place.
export function editLines(editor, range, edit) {
  const start = document.createComment('alignment-start');
  const end = range.collapsed ? null : document.createComment('alignment-end');
  if (end) {
    const boundary = range.cloneRange();
    boundary.collapse(false);
    boundary.insertNode(end);
  }
  const boundary = range.cloneRange();
  boundary.collapse(true);
  boundary.insertNode(start);

  replaceLiteralBreaks(editor);
  const selection = document.createRange();
  selection.setStartAfter(start);
  if (end) selection.setEndBefore(end);

  const selected = collectLines(editor)
    .filter(line => lineIntersectsSelection(line.range, selection, end ? null : start));
  edit(selected);

  selection.setStartAfter(start);
  if (end) selection.setEndBefore(end);
  else selection.collapse(true);
  start.remove();
  end?.remove();
  editor.normalize();
  return selection;
}
