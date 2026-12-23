// Paste from Word, Google Docs and similar documents. Such a clipboard mixes
// paragraphs, tables and pictures, so it is rebuilt here from scratch: only
// text, a few text styles, links, tables and pictures reach the map.
import { checkSize } from './table_clipboard.js';
import { webURL } from './rich_content.js';
import { imageDrawing, makeDrawingImage } from './drawing_svg.js';
import { restoreFormulas } from './formula_clipboard.js';
import { selectionMarker, storedImageSource } from './editor_image_clipboard.js';

const skipped = 'script,style,template,iframe,object,noscript,title,meta,link,svg,head';
const blocks = 'p,div,h1,h2,h3,h4,h5,h6,li,ul,ol,dl,dt,dd,blockquote,pre,section,article,header,footer,figure,figcaption,hr';
const lineBlocks = 'p,h1,h2,h3,h4,h5,h6,li,dt,dd,pre';
const dataImage = /^data:image\/(?:png|jpe?g|webp|gif|avif|bmp);base64,/i;
const equationImage = /^https?:\/\/(?:www\.google\.com|chart\.(?:apis\.google|googleapis)\.com)\/chart\?/i;

function parse(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
}

/**
 * 'document' when paragraphs or pictures need this module, 'table' for a plain
 * range of cells, 'text' for HTML without either, null without usable HTML.
 */
export function clipboardKind(html) {
  if (!html || /data-mindflow-clipboard-image/.test(html)) return null;
  const doc = parse(html);
  doc.querySelectorAll(skipped).forEach(el => el.remove());
  const tables = [...doc.querySelectorAll('table')].filter(table => !table.parentElement?.closest('table'));
  const images = doc.querySelector('img');
  if (tables.length) {
    // Excel puts pictures beside cells and only offers them as local files.
    if (tables.length === 1 && /content=["']?Excel\.Sheet|google-sheets-html-origin/i.test(html)) return 'table';
    const rest = doc.cloneNode(true);
    rest.querySelectorAll('table').forEach(table => table.remove());
    return tables.length > 1 || images || rest.textContent.trim() ? 'document' : 'table';
  }
  if (images || /docs-internal-guid|urn:schemas-microsoft-com:office:word|class=["']?Mso/i.test(html)) return 'document';
  return doc.textContent.trim() ? 'text' : null;
}

/** Whether a document holds content which a plain outline would drop. */
export function hasDocumentMedia(html) {
  return clipboardKind(html) === 'document' && !!parse(html).querySelector('img,table,math');
}

// Word lists its pictures in the RTF data, in the order of the HTML images,
// because a web page may not open the file:// addresses in the HTML.
export function rtfPictures(rtf) {
  const pictures = [];
  const start = /\{\\pict(?![a-z])/g;
  for (let match; (match = start.exec(rtf));) {
    const before = rtf.slice(Math.max(0, match.index - 40), match.index);
    let depth = 1, own = '', i = match.index + 1;
    for (; i < rtf.length && depth; i++) {
      const ch = rtf[i];
      if (ch === '\\' && /[{}\\]/.test(rtf[i + 1])) i++;
      else if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (depth === 1) own += ch;
    }
    start.lastIndex = i;
    // These repeat a picture for old readers, or draw list bullets.
    if (/\\nonshppict\s*$|\\listpicture\s*$/.test(before)) continue;
    const type = /\\pngblip/.test(own) ? 'image/png' : /\\jpegblip/.test(own) ? 'image/jpeg' : null;
    const hex = own.replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[^\da-f]/gi, '');
    pictures.push(type && hex ? { type, hex } : null);
  }
  return pictures;
}

function hexBlob({ type, hex }) {
  const bytes = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return new Blob([bytes], { type });
}

const texText = text => text.normalize('NFKC').replace(/\s+/g, ' ')
  .replace(/[\\{}$%&#_^~]/g, ch => ch === '\\' ? '\\backslash ' : ch === '^' || ch === '~' ? '\\' + ch + '{}' : '\\' + ch);

/** LaTeX for MathML or for the Office math markup, which name the same shapes. */
export function mathToLatex(root) {
  const annotation = root.querySelector?.('annotation[encoding="application/x-tex"]');
  if (annotation) return annotation.textContent.trim();
  const name = el => el.localName.toLowerCase().replace(/^m:/, '');
  function read(node) {
    if (node.nodeType === 3) return texText(node.data);
    if (node.nodeType !== 1) return '';
    const tag = name(node);
    if (/pr$/.test(tag) || tag.startsWith('annotation')) return '';
    const kids = [...node.children].filter(el => !/pr$/.test(name(el)));
    const arg = i => '{' + (kids[i] ? read(kids[i]).trim() : '') + '}';
    const property = key => [...node.children].filter(el => /pr$/.test(name(el)))
      .flatMap(el => [...el.children]).find(el => name(el) === key)?.getAttribute('m:val');
    switch (tag) {
      case 'ssub': case 'msub': return arg(0) + '_' + arg(1);
      case 'ssup': case 'msup': return arg(0) + '^' + arg(1);
      case 'ssubsup': case 'msubsup': case 'munderover': return arg(0) + '_' + arg(1) + '^' + arg(2);
      case 'munder': case 'limlow': return arg(0) + '_' + arg(1);
      case 'mover': case 'limupp': return arg(0) + '^' + arg(1);
      case 'f': case 'mfrac': return '\\frac' + arg(0) + arg(1);
      case 'msqrt': return '\\sqrt{' + kids.map(read).join('') + '}';
      case 'mroot': return '\\sqrt[' + read(kids[1]) + ']' + arg(0);
      case 'rad': {
        const degree = kids.length > 1 ? read(kids[0]).trim() : '';
        return '\\sqrt' + (degree ? '[' + degree + ']' : '') + arg(kids.length - 1);
      }
      case 'nary': return (property('chr') || '∫') + '_' + arg(0) + '^' + arg(1) + arg(2);
      case 'd': return texText(property('begchr') ?? '(') + kids.map(read).join(',') + texText(property('endchr') ?? ')');
      default: return [...node.childNodes].map(read).join('');
    }
  }
  return read(root).trim();
}

const pixels = value => {
  const match = /^\s*([\d.]+)\s*(px|pt|in|cm|mm)?\s*$/i.exec(value || '');
  return match ? Number(match[1]) * { px: 1, pt: 4 / 3, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 }[(match[2] || 'px').toLowerCase()] : 0;
};

function imageWidth(image) {
  const width = pixels(image.style.width) || pixels(image.getAttribute('width'));
  return Math.round(Math.max(24, Math.min(600, width || 160)));
}

/** Combine the inherited text style with that of one element. */
export function styleOf(el, parent) {
  const style = { ...parent };
  const css = el.style, tag = el.localName;
  if (/^(?:b|strong|th|h[1-6])$/.test(tag)) style.bold = true;
  if (/^(?:i|em)$/.test(tag)) style.italic = true;
  if (/^(?:u|ins)$/.test(tag)) style.underline = true;
  if (/^(?:s|strike|del)$/.test(tag)) style.strike = true;
  if (/^(?:sub|sup)$/.test(tag)) style.shift = tag === 'sup' ? 'super' : 'sub';
  // Google Docs wraps the whole selection in <b style="font-weight:normal">.
  if (css.fontWeight) style.bold = css.fontWeight === 'bold' || Number(css.fontWeight) >= 600;
  if (css.fontStyle) style.italic = css.fontStyle === 'italic';
  const line = css.textDecorationLine || css.textDecoration;
  if (/underline/.test(line)) style.underline = true;
  if (/line-through/.test(line)) style.strike = true;
  if (/^(?:super|sub|baseline)$/.test(css.verticalAlign)) style.shift = css.verticalAlign === 'baseline' ? null : css.verticalAlign;
  if (css.whiteSpace) style.pre = css.whiteSpace.startsWith('pre');
  else if (tag === 'pre') style.pre = true;
  if (style.own) {
    if (tag === 'mark') style.backgroundColor = '#ffff00';
    if (tag === 'font') {
      if (el.color) style.color = el.color;
      if (el.face) style.fontFamily = el.face;
    }
    for (const key of ['color', 'backgroundColor', 'fontSize', 'fontFamily']) if (css[key]) style[key] = css[key];
  }
  if (tag === 'a') {
    const href = webURL(el.getAttribute('href'));
    if (href) style.href = href;
  }
  return style;
}

function styledText(text, style) {
  let node = document.createTextNode(text);
  const wrap = (tag, css) => {
    const el = document.createElement(tag);
    if (css) el.style.cssText = css;
    el.append(node);
    node = el;
    return el;
  };
  if (!text.trim()) return node;
  if (style.own) {
    const span = wrap('span');
    for (const key of ['color', 'backgroundColor', 'fontSize', 'fontFamily']) if (style[key]) span.style[key] = style[key];
    if (!span.getAttribute('style')) node = span.firstChild;
  }
  if (style.shift) wrap('span', 'vertical-align:' + style.shift + ';font-size:75%');
  if (style.strike) wrap('s');
  if (style.underline && !style.href) wrap('u');
  if (style.italic) wrap('i');
  if (style.bold) wrap('b');
  if (style.href) {
    const link = wrap('a');
    link.href = link.title = style.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  return node;
}

/**
 * Rebuild a document as editor content. Pictures are listed as
 * {element, blob | url} because reading them takes time.
 */
export function readDocument(html, rtf = '') {
  const doc = parse(html);
  restoreFormulas(doc);
  doc.querySelectorAll(skipped).forEach(el => el.remove());
  const equations = new Set();
  const walker = document.createTreeWalker(doc, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT);
  for (let node, inside = false; (node = walker.nextNode());) {
    if (node.nodeType === 8) inside = /^\[if !msEquation/i.test(node.data) || inside && !/^\[endif/i.test(node.data);
    else if (inside && node.localName === 'img') equations.add(node);
  }
  const local = [...doc.querySelectorAll('img')].filter(image => /^file:/i.test(image.getAttribute('src') || ''));
  const pictures = local.length ? rtfPictures(rtf) : [];
  // The pictures of equations may be in the HTML only. With any other
  // difference in number there is no safe way to tell which is which.
  const listed = pictures.length === local.length ? local : local.filter(image => !equations.has(image));
  const pictureFor = image => pictures.length === listed.length ? pictures[listed.indexOf(image)] : null;
  const images = [];

  function lines(root, inherited, inCell) {
    const done = [];
    let current = [], endsInSpace = true, fallback = false;
    const add = (node, space = false) => { current.push(node); endsInSpace = space; };
    const finish = () => { done.push(current); current = []; endsInSpace = true; };

    function formula(source, block) {
      if (!source) return;
      if (block && current.length) finish();
      add(document.createTextNode(block ? '\\[' + source + '\\]' : '\\(' + source + '\\)'));
      if (block) finish();
    }

    function picture(image) {
      const drawing = imageDrawing(image);
      if (drawing.length) {
        const element = makeDrawingImage(drawing);
        element.style.width = imageWidth(image) + 'px';
        if (image.alt) element.alt = image.alt;
        return add(element);
      }
      const src = storedImageSource(image) || '';
      if (equationImage.test(src)) {
        const tex = new URL(src).searchParams.get('chl');
        if (tex) return formula(tex, false);
      }
      // Tracking pixels and spacers are not part of the document.
      if (image.getAttribute('width') === '1' && image.getAttribute('height') === '1') return;
      const element = document.createElement('img');
      element.className = 'inline-editor-image';
      if (image.alt) element.alt = image.alt;
      element.style.cssText = `width:${imageWidth(image)}px;display:inline-block;vertical-align:middle;margin:4px 0`;
      const item = { element };
      if (dataImage.test(src)) item.url = src;
      else if (/^file:/i.test(src)) {
        const found = pictureFor(image);
        if (found) item.blob = hexBlob(found);
      } else item.url = webURL(src.startsWith('//') ? 'https:' + src : src);
      images.push(item);
      add(element);
    }

    function comment(data) {
      // Word gives an equation as Office math in a comment, then as a picture.
      if (/^\[if gte msEquation/i.test(data)) {
        const math = parse(data.replace(/^\[if[^\]]*\]>/i, '').replace(/<!\[endif\]$/i, ''));
        const block = math.querySelector('m\\:omathpara');
        const source = mathToLatex(block || math.querySelector('m\\:omath') || math);
        formula(source, !!block);
        fallback = !!source;
      } else if (/^\[if !msEquation/i.test(data)) {
        if (fallback) fallback = 'skip';
      } else if (/^\[endif/i.test(data)) fallback = false;
    }

    function visit(node, style) {
      if (node.nodeType === 8) return comment(node.data);
      if (fallback === 'skip') return;
      if (node.nodeType === 3) {
        if (style.pre) {
          node.data.replace(/\u00a0/g, ' ').split(/\r\n?|\n/).forEach((part, i) => {
            if (i) finish();
            if (part) add(styledText(part, style), /\s$/.test(part));
          });
          return;
        }
        // Non-breaking spaces are not collapsed: Word uses them for indents.
        let text = node.data.replace(/[ \t\r\n\f]+/g, ' ');
        if (endsInSpace) text = text.replace(/^ /, '');
        if (text) add(styledText(text.replace(/\u00a0/g, ' '), style), text.endsWith(' '));
        return;
      }
      if (node.nodeType !== 1) return;
      const el = node, tag = el.localName;
      if (el.style.display === 'none') return;
      if (/mso-list\s*:\s*ignore/i.test(el.getAttribute('style') || '')) {
        const marker = el.textContent.replace(/\u00a0/g, ' ').trim();
        if (marker) add(document.createTextNode((/^[\da-z]+[.)]|^\(/i.test(marker) ? marker : '•') + ' '), true);
        return;
      }
      if (tag === 'br') return finish();
      if (tag === 'img') return picture(el);
      if (tag === 'math') return formula(mathToLatex(el), el.getAttribute('display') === 'block');
      if (el.matches('.katex')) {
        const math = el.querySelector('math');
        if (math) return formula(mathToLatex(math), !!el.closest('.katex-display'));
      }
      const next = styleOf(el, style);
      if (tag === 'table' && !inCell) {
        if (current.length) finish();
        const table = readTable(el, next);
        if (table) { add(table); finish(); }
        return;
      }
      const block = el.matches(blocks) || inCell && tag === 'tr';
      if (block && current.length) finish();
      const before = done.length;
      if (tag === 'li') {
        const list = el.parentElement;
        let depth = -1;
        for (let up = list; up; up = up.parentElement) if (up.matches('ul,ol')) depth++;
        depth = Math.max(depth, Number(el.getAttribute('aria-level')) - 1 || 0);
        const items = list ? [...list.children].filter(item => item.localName === 'li') : [el];
        const marker = list?.localName === 'ol' ? (Number(list.getAttribute('start')) || 1) + items.indexOf(el) + '. ' : '• ';
        add(document.createTextNode('    '.repeat(depth) + marker), true);
        // The first paragraph of an item belongs beside its marker.
        const first = el.firstElementChild;
        if (first?.matches('p') && !el.firstChild.data?.trim()) {
          const style = styleOf(first, next);
          for (const child of first.childNodes) visit(child, style);
          for (const child of [...el.childNodes].slice([...el.childNodes].indexOf(first) + 1)) visit(child, next);
          if (current.length) finish();
          return;
        }
      }
      for (const child of el.childNodes) visit(child, next);
      if (inCell && /^t[dh]$/.test(tag) && el.nextElementSibling) add(document.createTextNode(' '), true);
      if (block) {
        if (current.length) finish();
        else if (el.matches(lineBlocks) && done.length === before) finish();
      }
    }
    for (const child of root.childNodes) visit(child, inherited);
    if (current.length) finish();
    // Word fills an empty paragraph with a space.
    const visible = line => line.some(node => node.textContent.trim() || node.localName === 'img' || node.localName === 'table');
    const result = done.map(line => visible(line) ? line : []);
    while (result.length && !result[0].length) result.shift();
    while (result.length && !result.at(-1).length) result.pop();
    return result;
  }

  function join(items) {
    const fragment = document.createDocumentFragment();
    items.forEach((line, i) => {
      if (i) fragment.append(document.createElement('br'));
      fragment.append(...line);
    });
    return fragment;
  }

  function readTable(source, style) {
    const rows = [...source.rows];
    if (!rows.length) return null;
    checkSize(rows.length, 1);
    const grid = rows.map(() => []);
    let width = 0;
    rows.forEach((row, r) => {
      let c = 0;
      for (const cell of row.cells) {
        while (grid[r][c] !== undefined) c++;
        const across = cell.colSpan || 1, down = Math.min(rows.length - r, cell.rowSpan || rows.length);
        width = Math.max(width, c + across);
        checkSize(rows.length, width);
        for (let y = r; y < r + down; y++) for (let x = c; x < c + across; x++) grid[y][x] = null;
        grid[r][c] = cell;
        c += across;
      }
    });
    if (!width) return null;
    const table = document.createElement('table');
    table.className = 'mf-table';
    table.draggable = false;
    const body = table.createTBody();
    const header = !!rows[0].querySelector('th');
    grid.forEach((line, r) => {
      const row = body.insertRow();
      for (let c = 0; c < width; c++) {
        const cell = document.createElement(header && !r ? 'th' : 'td');
        if (line[c]) {
          const inherited = styleOf(line[c], style);
          if (header && !r) inherited.bold = false; // The header row is bold already.
          cell.append(join(lines(line[c], inherited, true)));
        }
        row.append(cell);
      }
    });
    table.style.width = Math.max(96, Math.min(1600, width * 88)) + 'px';
    return table;
  }

  // Text copied inside MindFlow keeps its colors, sizes and fonts.
  const own = !!doc.querySelector(`[${selectionMarker}]`);
  const content = lines(doc, { own }, false);
  return { fragment: join(content), images };
}

const visibleImage = url => new Promise(resolve => {
  const image = new Image();
  image.onload = () => resolve(true);
  image.onerror = () => resolve(false);
  setTimeout(resolve, 10000, false);
  image.src = url;
});

/**
 * Store every picture inside the map. Returns how many could only be linked
 * and how many are missing, so that neither goes unnoticed.
 */
export async function loadDocumentImages(images, compress, missingLabel) {
  const result = { linked: 0, missing: 0 };
  await Promise.all(images.map(async ({ element, blob, url }) => {
    if (!blob && url) {
      try {
        const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10000) });
        const data = await response.blob();
        if (response.ok && data.type.startsWith('image/')) blob = data;
      } catch { /* The site may allow showing a picture, but not reading it. */ }
    }
    const src = blob ? await compress(blob) : '';
    if (src && await visibleImage(src)) element.src = src;
    else if (url && !url.startsWith('data:') && await visibleImage(url)) {
      element.src = url;
      result.linked++;
    } else {
      element.replaceWith(document.createTextNode('[' + (element.alt || missingLabel) + ']'));
      result.missing++;
    }
  }));
  return result;
}
