const blockElements = 'address, blockquote, div, h1, h2, h3, h4, h5, h6, li, ol, p, pre, ul';
const mediaElements = 'img, .inline-image-frame, .katex-rendered, [contenteditable="false"]';

function getLineAroundCaret(container, marker) {
  const line = document.createRange();
  line.selectNodeContents(container);
  let passedCaret = false;
  let foundEnd = false;

  const boundary = (node, before, after = before) => {
    if (passedCaret) {
      line.setEnd(node, before);
      foundEnd = true;
    } else {
      line.setStart(node, after);
    }
  };
  const visit = (parent) => {
    for (let index = 0; index < parent.childNodes.length && !foundEnd; index++) {
      const child = parent.childNodes[index];
      if (child === marker) {
        passedCaret = true;
      } else if (child.nodeType === Node.TEXT_NODE) {
        for (const match of child.data.matchAll(/\r\n?|\n/g)) {
          boundary(child, match.index, match.index + match[0].length);
          if (foundEnd) break;
        }
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.matches('br, hr')) {
          boundary(parent, index, index + 1);
          continue;
        }
        const media = child.matches(mediaElements);
        const block = media
          ? child.style.display === 'block' && !['left', 'right'].includes(child.style.float)
          : child.matches(blockElements) || child.style.display === 'block';
        if (block) boundary(parent, index);
        if (!foundEnd && !media) visit(child);
        if (!foundEnd && block) boundary(parent, index + 1);
      }
    }
  };

  visit(container);
  return line;
}

function textRuns(container, range) {
  const runs = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (!range.intersectsNode(text)) continue;
    const media = text.parentElement.closest(mediaElements);
    if (media && media !== container && container.contains(media)) continue;
    const start = text === range.startContainer ? range.startOffset : 0;
    const end = text === range.endContainer ? range.endOffset : text.length;
    if (start < end) runs.push({ text, start, end });
  }
  return runs;
}

function applyInlineStyles(container, runs, styles, marker = null) {
  return runs.map(({ text, start, end }) => {
    const parent = text.parentElement;
    if (start === 0 && end === text.length && parent !== container &&
        parent.matches('span[style]') &&
        [...parent.childNodes].every(child => child === text || child === marker || (child.nodeType === Node.TEXT_NODE && !child.length))) {
      Object.assign(parent.style, styles);
      return text;
    }

    if (end < text.length) text.splitText(end);
    const selected = start ? text.splitText(start) : text;
    const span = document.createElement('span');
    Object.assign(span.style, styles);
    selected.before(span);
    span.append(selected);
    return selected;
  });
}

function rangeForText(styled) {
  if (!styled.length) return null;
  const range = document.createRange();
  range.setStart(styled[0], 0);
  range.setEnd(styled.at(-1), styled.at(-1).length);
  return range;
}

export function styleTextSelection(container, range, styles) {
  if (!range || range.collapsed || !container.contains(range.commonAncestorContainer)) return null;
  return rangeForText(applyInlineStyles(container, textRuns(container, range), styles));
}

function getTextHighlight(element) {
  const color = element.style.backgroundColor || (element.matches('mark') ? getComputedStyle(element).backgroundColor : '');
  return /^(transparent|rgba\(.*,\s*0\))$/i.test(color) ? '' : color;
}

export function highlightTextSelection(container, range, color) {
  if (color && color !== 'none' && color !== 'transparent') {
    return styleTextSelection(container, range, { backgroundColor: color });
  }
  if (!range || range.collapsed || !container.contains(range.commonAncestorContainer)) return null;

  const selected = textRuns(container, range).map(({ text, start, end }) => {
    if (end < text.length) text.splitText(end);
    return start ? text.splitText(start) : text;
  });
  if (!selected.length) return null;

  const highlights = new Set();
  for (const text of selected) {
    for (let parent = text.parentElement; parent !== container; parent = parent.parentElement) {
      if (getTextHighlight(parent)) highlights.add(parent);
    }
  }
  if (!highlights.size) return rangeForText(selected);

  // A transparent span would still show the ancestor's highlight. Preserve its
  // color on the unselected text that used it before clearing the ancestor.
  const selectedNodes = new Set(selected);
  const remaining = [];
  const all = document.createRange();
  all.selectNodeContents(container);
  for (const run of textRuns(container, all)) {
    const { text } = run;
    if (selectedNodes.has(text)) continue;
    let nearestHighlight = null;
    let affectedMark = false;
    for (let parent = text.parentElement; parent !== container; parent = parent.parentElement) {
      if (!nearestHighlight && getTextHighlight(parent)) nearestHighlight = parent;
      if (highlights.has(parent) && parent.matches('mark')) affectedMark = true;
    }
    const backgroundColor = highlights.has(nearestHighlight) ? getTextHighlight(nearestHighlight) : '';
    if (backgroundColor || affectedMark) {
      remaining.push({ run, backgroundColor, textColor: affectedMark ? getComputedStyle(text.parentElement).color : '' });
    }
  }

  for (let element of highlights) {
    const { style } = element;
    if (style.background === style.backgroundColor) style.removeProperty('background');
    else style.removeProperty('background-color');
    if (!element.style.length) element.removeAttribute('style');
    if (element.matches('mark')) {
      const span = document.createElement('span');
      for (const { name, value } of element.attributes) span.setAttribute(name, value);
      span.append(...element.childNodes);
      element.replaceWith(span);
      element = span;
    }
    if (element.matches('span') && !element.hasAttributes()) element.replaceWith(...element.childNodes);
  }

  for (const { run, backgroundColor, textColor } of remaining) {
    const styles = {};
    if (backgroundColor) styles.backgroundColor = backgroundColor;
    if (textColor && textColor !== getComputedStyle(run.text.parentElement).color) styles.color = textColor;
    if (Object.keys(styles).length) applyInlineStyles(container, [run], styles);
  }
  return rangeForText(selected);
}

export function toggleBoldSelection(container, range) {
  if (!range || range.collapsed || !container.contains(range.commonAncestorContainer)) return null;
  const runs = textRuns(container, range);
  const isBold = runs.every(({ text }) => isBoldText(text.parentElement));
  return rangeForText(applyInlineStyles(container, runs, { fontWeight: isBold ? 'normal' : 'bold' }));
}

export function resizeTextSelection(container, range, size) {
  if (!range || !container.contains(range.commonAncestorContainer) || !Number.isFinite(size) || size <= 0) return null;

  const styles = { fontSize: `${size}px` };
  if (!range.collapsed) return styleTextSelection(container, range, styles);

  const marker = document.createComment('');
  range.insertNode(marker);
  const styled = applyInlineStyles(container, textRuns(container, getLineAroundCaret(container, marker)), styles, marker);

  const result = document.createRange();
  result.setStartBefore(marker);
  result.collapse(true);
  const previous = styled.findLast(text => result.comparePoint(text, text.length) <= 0);
  if (previous) result.setStart(previous, previous.length);
  else if (styled.length) result.setStart(styled[0], 0);
  result.collapse(true);
  marker.remove();
  return styled.length ? result : null;
}

export function setFontSizeOption(select, size) {
  const value = String(size);
  const extra = select.querySelector('[data-current-font-size]');
  if (extra && extra.value !== value) extra.remove();
  if (![...select.options].some(option => option.value === value)) {
    const option = new Option(`${value}px`, value);
    option.dataset.currentFontSize = '';
    const next = [...select.options].find(item => Number(item.value) > size);
    select.insertBefore(option, next || null);
  }
  select.value = value;
}

export function getFontSizeAt(range) {
  const start = range.startContainer;
  const element = start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement;
  for (let current = element; current; current = current.parentElement) {
    const size = current.style.fontSize;
    if (size) {
      if (/^\d+(?:\.\d+)?px$/.test(size)) return Math.round(parseFloat(size));
      break;
    }
    if (current.matches('[contenteditable]')) break;
  }
  return Math.round(parseFloat(getComputedStyle(element).fontSize));
}

export function isBoldText(element) {
  for (let current = element; current; current = current.parentElement) {
    const weight = current.style.fontWeight;
    if (weight === 'bold' || /^\d+$/.test(weight)) return weight === 'bold' || Number(weight) >= 600;
    if (weight === 'normal') return false;
    if (weight) break;
    if (current.matches('b, strong')) return true;
    if (current.matches('[contenteditable]')) break;
  }
  return Number(getComputedStyle(element).fontWeight) >= 600;
}
