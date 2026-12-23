// Google Docs leaves equations and some pictures out of the HTML it copies.
// Its own clipboard format has them, as one string of text with control
// characters, and lists of properties by position in that string.
const slice = 'application/x-vnd.google-docs-document-slice-clip+wrapped';
const imageClip = 'application/x-vnd.google-docs-image-clip+wrapped';

const EQUATION = '\x1a', EQUATION_END = '\x1e';
const FUNCTION = '\x19', FUNCTION_END = '\x1b', ARGUMENT = '\x1d', SYMBOL = '\x1f';
// Compare only what both formats show: no spaces, controls or icon characters.
const visible = text => text.replace(/[\s\x00-\x1f\u200b\ufeff\ue000-\uf8ff]/g, '');

function unwrap(clipboard, type) {
  try {
    const { data } = JSON.parse(clipboard.getData(type));
    return typeof data === 'string' ? JSON.parse(data) : data;
  } catch { return null; }
}

const escapeTex = text => text.normalize('NFKC').replace(/[\\{}$%&#_^~]/g, ch =>
  ch === '\\' ? '\\backslash ' : ch === '^' || ch === '~' ? '\\' + ch + '{}' : '\\' + ch);

// Names in the equation editor which LaTeX does not share.
const functions = {
  subscript: (a, b) => `{${a}}_{${b}}`,
  superscript: (a, b) => `{${a}}^{${b}}`,
  subsuperscript: (a, b, c) => `{${a}}_{${b}}^{${c}}`,
  rootof: (a, b) => `\\sqrt[${a}]{${b}}`,
  lima: a => `\\lim_{${a}}`,
  limsupa: a => `\\limsup_{${a}}`,
  liminfa: a => `\\liminf_{${a}}`,
  maxa: a => `\\max_{${a}}`,
  mina: a => `\\min_{${a}}`,
  binomab: (a, b) => `\\binom{${a}}{${b}}`
};
const large = { sumab: 'sum', prodab: 'prod', coprodab: 'coprod', intab: 'int', ointab: 'oint', bigcupab: 'bigcup', bigcapab: 'bigcap' };

/** LaTeX of the equation which starts at a position in the text. */
export function equationLatex(text, start, names) {
  let i = start + 1;
  function read(stops) {
    let out = '';
    while (i < text.length && !stops.includes(text[i])) {
      if (text[i] === SYMBOL) {
        const symbol = names[i++]?.eqfs_c;
        if (/^\\[a-z]+$/i.test(symbol)) out += symbol + ' ';
        continue;
      }
      if (text[i] !== FUNCTION) { out += escapeTex(text[i++]); continue; }
      const name = (names[i]?.eqfs_c || '').replace(/^\\/, '');
      const args = [];
      i++;
      while (i < text.length && text[i] !== FUNCTION_END) {
        args.push(read([ARGUMENT, FUNCTION_END, EQUATION_END]));
        if (text[i] === EQUATION_END) break;
        if (text[i] === ARGUMENT) {
          i++;
          if (text[i] === FUNCTION_END) args.push('');
        }
      }
      if (text[i] === FUNCTION_END) i++;
      if (Object.hasOwn(functions, name)) out += functions[name](...[0, 1, 2].map(n => args[n] || ''));
      else if (Object.hasOwn(large, name)) out += `\\${large[name]}_{${args[0] || ''}}^{${args[1] || ''}}${args.slice(2).join('')}`;
      else if (/^[a-z]+$/i.test(name)) out += '\\' + name + (args.length ? args.map(arg => `{${arg}}`).join('') : ' ');
      else out += args.join('');
    }
    return out;
  }
  return read([EQUATION_END]).trim();
}

const readable = tex => {
  if (!tex || !window.katex) return !!tex;
  try { window.katex.renderToString(tex, { throwOnError: true }); return true; } catch { return false; }
};

/**
 * The copied HTML with the missing equations and pictures put back. Without
 * Google Docs data, or when it does not match the HTML, the HTML is unchanged.
 */
export function clipboardHTML(clipboard) {
  const html = clipboard?.getData('text/html') || '';
  if (!/docs-internal-guid/.test(html)) return html;
  const model = unwrap(clipboard, slice)?.resolved;
  const text = model?.dsl_spacers;
  if (typeof text !== 'string') return html;
  const names = model.dsl_styleslices?.find(style => style.stsl_type === 'equation_function')?.stsl_styles || [];
  const inline = model.dsl_entitypositionmap?.inline || [];
  const pictures = [];
  inline.forEach((ids, at) => { if (ids?.[0]) pictures.push({ at, entity: model.dsl_entitymap?.[ids[0]]?.ee_eo || {} }); });
  if (!text.includes(EQUATION) && !pictures.length) return html;

  const template = document.createElement('template');
  template.innerHTML = html;
  const doc = template.content;

  // Every visible character of the HTML, and the empty spans left by pictures.
  let shown = '';
  const places = [], gaps = [];
  const walker = document.createTreeWalker(doc, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    if (node.nodeType === 1) {
      if (node.localName === 'span' && !node.hasChildNodes()) gaps.push({ node, at: shown.length });
      continue;
    }
    for (let i = 0; i < node.length; i++) {
      if (!visible(node.data[i])) continue;
      shown += node.data[i];
      places.push({ node, i });
    }
  }

  // Walk both texts side by side. Only the text around an equation has to be
  // equal, as the HTML may show an equation in its own way.
  const placeholders = new Set(pictures.map(picture => picture.at));
  const outside = (from, to) => {
    let out = '';
    for (let i = from; i < to; i++) if (!placeholders.has(i)) out += visible(text[i]);
    return out;
  };
  const equations = [];
  let at = 0, position = 0, previous = null;
  for (;;) {
    const start = text.indexOf(EQUATION, at);
    const end = start < 0 ? text.length : start;
    const part = outside(at, end);
    if (previous) {
      const usual = previous.from + previous.length;
      position = shown.startsWith(part, usual) && (part || start >= 0 || usual === shown.length) ? usual
        : part ? shown.indexOf(part, previous.from) : start < 0 ? shown.length : -1;
      if (position < 0) return html;
      previous.to = position;
    }
    if (!shown.startsWith(part, position)) return html;
    for (const picture of pictures) {
      if (picture.at >= at && picture.at < end) picture.offset = position + outside(at, picture.at).length;
    }
    position += part.length;
    if (start < 0) break;
    const close = text.indexOf(EQUATION_END, start);
    if (close < 0) return html;
    previous = { from: position, length: visible(text.slice(start, close)).length, tex: equationLatex(text, start, names) };
    equations.push(previous);
    at = close + 1;
  }
  if (position !== shown.length) return html;

  // Edit from the end, so that earlier places stay valid.
  const edits = equations.filter(item => item.to > item.from && readable(item.tex)).map(item => ({ at: item.from, item }));
  // A normal picture is in the HTML already. One which Google Docs cannot
  // supply is not, and has no address either.
  const urls = unwrap(clipboard, imageClip)?.image_urls || {};
  const address = entity => urls[entity.i_cid] || entity.i_src;
  const present = doc.querySelectorAll('img').length;
  const absent = present ? pictures.filter(({ entity }) => !address(entity)) : pictures;
  if (present + absent.length === pictures.length) {
    for (const { entity, offset } of absent) {
      if (offset === undefined) continue;
      const image = document.createElement('img');
      const url = address(entity);
      if (url) image.setAttribute('src', url);
      if (entity.i_wth) image.style.width = entity.i_wth + 'pt';
      const gap = gaps.find(gap => gap.at === offset && !gap.used);
      if (gap) { gap.used = true; gap.node.append(image); }
      else edits.push({ at: offset, image });
    }
  }
  edits.sort((a, b) => b.at - a.at || (a.image ? 1 : -1));
  for (const { at, item, image } of edits) {
    const range = document.createRange();
    const place = places[at], last = places[at - 1];
    if (place) range.setStart(place.node, place.i);
    else if (last) range.setStart(last.node, last.i + 1);
    else { doc.append(image); continue; }
    range.collapse(true);
    if (image) { range.insertNode(image); continue; }
    const final = places[item.to - 1];
    const paragraph = place.node.parentElement.closest('p');
    const alone = paragraph?.contains(final.node) && paragraph.style.textAlign === 'center' &&
      visible(paragraph.textContent) === shown.slice(item.from, item.to);
    range.setEnd(final.node, final.i + 1);
    range.deleteContents();
    const math = document.createElementNS('http://www.w3.org/1998/Math/MathML', 'math');
    if (alone) math.setAttribute('display', 'block');
    const source = document.createElementNS(math.namespaceURI, 'annotation');
    source.setAttribute('encoding', 'application/x-tex');
    source.textContent = item.tex;
    math.append(source);
    range.insertNode(math);
  }
  return template.innerHTML;
}
