// Google Docs drops MathML and keeps only its letters, so a formula also needs
// a picture. A copy event cannot wait, hence KaTeX's own layout is painted here.
import { letterMarks } from './latex_parts.js';

const formulaSource = 'data-mindflow-tex';
const layoutSize = 64; // Lay out large: the picture stays sharp when printed.
const shownSize = 16;

const attribute = s => s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');

/** Formulas in collapsed nodes have not made the browser load their fonts. */
export function loadFormulaFonts() {
  for (const face of document.fonts) {
    if (/KaTeX/.test(face.family)) face.load().catch(() => {});
  }
}

function overlap(a, b) {
  const left = Math.max(a.left, b.left), top = Math.max(a.top, b.top);
  return { left, top, right: Math.max(left, Math.min(a.right, b.right)), bottom: Math.max(top, Math.min(a.bottom, b.bottom)) };
}

/** List what KaTeX shows, in screen positions. Null when a font is missing. */
function paintSteps(root, ctx) {
  const steps = [];
  const rect = (left, top, right, bottom, color) => {
    if (right > left && bottom > top) {
      steps.push({ left, top, right, bottom, draw() { ctx.fillStyle = color; ctx.fillRect(left, top, right - left, bottom - top); } });
    }
  };

  function text(node) {
    const value = node.data.replace(/[\u200b\u2060\n]/g, '');
    if (!value.trim()) return true;
    const style = getComputedStyle(node.parentElement);
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    if (/KaTeX/.test(style.fontFamily) && !document.fonts.check(font, value)) return false;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    ctx.font = font;
    const size = ctx.measureText(value), color = style.color;
    const x = box.left, y = box.top + size.fontBoundingBoxAscent;
    steps.push({ left: x - size.actualBoundingBoxLeft, top: y - size.actualBoundingBoxAscent,
      right: x + size.actualBoundingBoxRight, bottom: y + size.actualBoundingBoxDescent,
      draw() { ctx.font = font; ctx.fillStyle = color; ctx.fillText(value, x, y); } });
    return true;
  }

  function shapes(svg) {
    // Roots and wide arrows are drawn too long, and their parents cut them off.
    let clip = svg.getBoundingClientRect();
    for (let el = svg.parentElement; el !== root; el = el.parentElement) {
      if (getComputedStyle(el).overflowX === 'hidden') clip = overlap(clip, el.getBoundingClientRect());
    }
    const style = getComputedStyle(svg);
    for (const shape of svg.querySelectorAll('path,line')) {
      const matrix = shape.getScreenCTM();
      steps.push({ left: clip.left, top: clip.top, right: clip.right, bottom: clip.bottom, draw() {
        ctx.save();
        ctx.beginPath();
        ctx.rect(clip.left, clip.top, clip.right - clip.left, clip.bottom - clip.top);
        ctx.clip();
        ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
        if (shape.localName === 'path') {
          ctx.fillStyle = style.color;
          ctx.fill(new Path2D(shape.getAttribute('d')));
        } else {
          ctx.strokeStyle = style.color;
          ctx.lineWidth = parseFloat(getComputedStyle(shape).strokeWidth) || 1;
          ctx.beginPath();
          ctx.moveTo(shape.x1.baseVal.value, shape.y1.baseVal.value);
          ctx.lineTo(shape.x2.baseVal.value, shape.y2.baseVal.value);
          ctx.stroke();
        }
        ctx.restore();
      } });
    }
  }

  function visit(node) {
    if (node.nodeType === 3) return text(node);
    if (node.nodeType !== 1) return true;
    if (node.localName === 'svg') { shapes(node); return true; }
    const style = getComputedStyle(node);
    if (style.visibility !== 'hidden') {
      const box = node.getBoundingClientRect();
      if (!/^(?:transparent|rgba\(0, 0, 0, 0\))$/.test(style.backgroundColor)) {
        rect(box.left, box.top, box.right, box.bottom, style.backgroundColor);
      }
      // Fraction bars, overlines and the lines of a matrix are borders.
      const [top, right, bottom, left] = ['Top','Right','Bottom','Left'].map(side => parseFloat(style['border' + side + 'Width']) || 0);
      rect(box.left, box.top, box.right, box.top + top, style.borderTopColor);
      rect(box.left, box.bottom - bottom, box.right, box.bottom, style.borderBottomColor);
      rect(box.left, box.top, box.left + left, box.bottom, style.borderLeftColor);
      rect(box.right - right, box.top, box.right, box.bottom, style.borderRightColor);
    }
    return [...node.childNodes].every(visit);
  }
  return visit(root) && steps.length ? steps : null;
}

/** A PNG of a formula rendered by KaTeX, or null if it cannot be painted now. */
export function formulaPicture(rendered, { color = '#000', size = shownSize } = {}) {
  const source = rendered.querySelector('.katex-html');
  if (!source) return null;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;width:max-content;visibility:visible;' +
    'opacity:0;pointer-events:none;white-space:nowrap;text-align:left;text-indent:0;letter-spacing:normal';
  host.style.color = color;
  const katex = document.createElement('span');
  katex.className = 'katex';
  katex.style.fontSize = layoutSize + 'px';
  katex.append(document.importNode(source, true));
  host.append(katex);
  document.body.append(host);
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const steps = paintSteps(katex, ctx);
    if (!steps) return null;
    const edge = (key, pick) => pick(...steps.map(step => step[key]));
    const padding = 4;
    const left = Math.floor(edge('left', Math.min)) - padding, top = Math.floor(edge('top', Math.min)) - padding;
    canvas.width = Math.ceil(edge('right', Math.max)) + padding - left;
    canvas.height = Math.ceil(edge('bottom', Math.max)) + padding - top;
    // Black on nothing cannot be read on a dark page.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(-left, -top);
    steps.forEach(step => step.draw());
    const src = canvas.toDataURL('image/png');
    if (!src.startsWith('data:image/png')) return null; // Too large for a canvas.
    const ratio = size / layoutSize;
    return { src, width: Math.max(1, Math.round(canvas.width * ratio)), height: Math.max(1, Math.round(canvas.height * ratio)) };
  } catch {
    return null;
  } finally {
    host.remove();
  }
}

/** LaTeX with the marks by which MindFlow and most add-ons find a formula. */
function delimited(tex, display, tall = false) {
  if (tall) return '\\[' + tex + '\\]';
  if (/[$\n]/.test(tex)) return display ? '\\[' + tex + '\\]' : '\\(' + tex + '\\)';
  return display ? '$$' + tex + '$$' : '$' + tex + '$';
}

/**
 * Clipboard HTML, LaTeX and display mode of a formula which KaTeX rendered.
 * Without HTML when it should be copied as LaTeX.
 */
export function formulaMarkup(rendered, { asLatex = false, ...look } = {}) {
  // KaTeX produces both presentation HTML and MathML for the same equation.
  const math = rendered.querySelector('.katex-mathml math')?.cloneNode(true);
  const tex = rendered.querySelector('annotation[encoding="application/x-tex"]')?.textContent || rendered.textContent;
  if (!math || math.namespaceURI !== 'http://www.w3.org/1998/Math/MathML') return { tex };
  const display = math.getAttribute('display') === 'block';
  // A \[...\] formula next to text keeps its conditions underneath.
  const tall = !display && !!math.querySelector('mstyle[displaystyle="true"]') && !/\\(?:displaystyle|dfrac|dbinom)/.test(tex);
  if (asLatex) return { tex: delimited(tex, display, tall), display };
  math.querySelectorAll('annotation,annotation-xml').forEach(el => el.remove());
  const semantics = math.querySelector('semantics');
  if (semantics) semantics.replaceWith(...semantics.childNodes);
  joinWords(math);
  giveOperands(math);
  return { tex, display, html: formulaHTML(new XMLSerializer().serializeToString(math), formulaPicture(rendered, look), tex, display ? 'block' : tall ? 'line' : '') };
}

const applies = '\u2061'; // The invisible sign between a function and its operand.
const insideOperand = /^[\u2061()[\]{}|∣‖∥⟨⟩⌊⌋⌈⌉·⋅×∗/!′∑∏∫]?$/;

/**
 * KaTeX puts the sign for a function under the limits of max, min or lim, where
 * Word does not see it and sets "max f(x)" as "maxf(x)". Move it behind them,
 * before the operand, which ends at the next + or = outside of brackets.
 */
function giveOperands(math) {
  // From the right, so that max min f(x) nests.
  for (const node of [...math.querySelectorAll('munder,mover,munderover,msub,msup,msubsup')].reverse()) {
    const sign = node.firstElementChild?.lastElementChild;
    if (sign?.localName !== 'mo' || sign.textContent !== applies) continue;
    if (!/^(?:math|mrow|mstyle|mpadded|mtd|msqrt)$/.test(node.parentElement.localName)) continue;
    const operand = document.createElementNS(math.namespaceURI, 'mrow');
    for (let next = node.nextElementSibling, depth = 0; next; next = node.nextElementSibling) {
      const text = next.localName === 'mo' ? next.textContent.trim() : '';
      if (/^[([{⟨⌊⌈]$/.test(text)) depth++;
      if (/^[)\]}⟩⌋⌉]$/.test(text) && --depth < 0) break;
      if (!depth && !insideOperand.test(text)) break;
      operand.append(next);
    }
    if (operand.childElementCount) node.after(sign, operand);
  }
}

/** Put the marks of letters such as ế back on them, so that Word gets whole words. */
function joinWords(math) {
  const words = node => {
    if (node?.localName === 'mtext') return node.textContent;
    if (node?.localName !== 'mover') return null;
    const mark = letterMarks[node.lastElementChild.textContent.trim()], letter = words(node.firstElementChild);
    return mark && letter ? (letter + mark).normalize('NFC') : null;
  };
  for (const node of math.querySelectorAll('mover,mtext')) {
    if (!math.contains(node)) continue;
    let text = words(node);
    if (text === null) continue;
    for (let more; (more = words(node.nextElementSibling)) !== null; node.nextElementSibling.remove()) text += more;
    const whole = document.createElementNS(math.namespaceURI, 'mtext');
    whole.textContent = text;
    node.replaceWith(whole);
  }
}

/** Give the formulas in HTML from the editor, where they are LaTeX, a form for other apps. */
export function portableFormulas(html, render) {
  const template = document.createElement('template');
  template.innerHTML = render(html);
  for (const rendered of template.content.querySelectorAll('.katex-rendered')) {
    const { html, tex } = formulaMarkup(rendered);
    const markup = document.createElement('template');
    if (html) markup.innerHTML = html;
    else markup.content.append(tex);
    rendered.replaceWith(markup.content);
  }
  return template.innerHTML;
}

/** An equation for Word, and a picture or else the LaTeX for other apps. */
function formulaHTML(math, picture, tex, display) {
  const fallback = picture
    ? `<img src="${picture.src}" width="${picture.width}" height="${picture.height}" alt="${attribute(tex)}" ` +
      `${formulaSource}="${attribute(tex)}"${display && ` data-display="${display}"`}>`
    : attribute(tex);
  return '<!--[if gte msEquation 12]>' + math + '<![endif]--><![if !msEquation]>' + fallback + '<![endif]>';
}

/** Turn copied formulas back into LaTeX when they return to MindFlow. */
export function restoreFormulas(root) {
  for (const image of root.querySelectorAll(`img[${formulaSource}]`)) {
    const tex = image.getAttribute(formulaSource);
    for (let node = image.previousSibling; node?.nodeType === 8; node = image.previousSibling) node.remove();
    image.replaceWith(delimited(tex, image.dataset.display === 'block', image.dataset.display === 'line'));
  }
}
