// The format in which Google Docs copies its own content. HTML cannot carry an
// equation into Google Docs, but this can. One string holds all text, where
// control characters mark tables, and lists of styles go by position in it.
import { docsEquation } from './docs_equation.js';
import { styleOf } from './document_paste.js';

const sliceType = 'application/x-vnd.google-docs-document-slice-clip+wrapped';
const imageType = 'application/x-vnd.google-docs-image-clip+wrapped';
const TABLE = '\x10', TABLE_END = '\x11', ROW = '\x12', CELL = '\x1c';

const color = value => ({ clr_type: 0, hclr_color: value });
const set = values => ({ cv: { op: 'set', opValue: values } });
const points = value => {
  const match = /^(-?[\d.]+)(pt|px)?$/.exec(value || '');
  return match ? Number(match[1]) * (match[2] === 'px' ? .75 : 1) : 0;
};
// The properties of an image outside the page are 0.
const size = (image, side) => Number(image.getAttribute(side)) || 0;
const wrap = data => JSON.stringify({ dih: 0, data: JSON.stringify(data), edi: '', edrk: '', dct: 'kix', ds: false, cses: false, sm: 'other', si: '' });

let painter;
/** A color as #rrggbb on white paper, or null. */
export function paperColor(value) {
  if (!value || /^(?:transparent|inherit|initial|currentcolor)$/i.test(value) || !CSS.supports('color', value)) return null;
  painter ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  painter.clearRect(0, 0, 1, 1);
  painter.fillStyle = value;
  painter.fillRect(0, 0, 1, 1);
  const alpha = painter.getImageData(0, 0, 1, 1).data[3];
  if (!alpha) return null;
  painter.fillStyle = '#fff';
  painter.fillRect(0, 0, 1, 1);
  painter.fillStyle = value;
  painter.fillRect(0, 0, 1, 1);
  return '#' + [...painter.getImageData(0, 0, 1, 1).data].slice(0, 3).map(part => part.toString(16).padStart(2, '0')).join('');
}

/** The MathML which a formula's picture carries for Word in a comment. */
function mathOf(image) {
  for (let node = image.previousSibling; node?.nodeType === 8; node = node.previousSibling) {
    const source = /^\[if gte msEquation[^\]]*\]>([^]*)<!\[endif\]$/.exec(node.data)?.[1];
    if (source) return new DOMParser().parseFromString(source, 'application/xml').documentElement;
  }
  return null;
}

/**
 * Clipboard data for Google Docs, made from HTML for other apps. Empty when
 * the HTML has no equation, or something which this format cannot carry.
 */
export function docsSlice(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const root = template.content;
  const equations = new Map();
  for (const image of root.querySelectorAll('img[data-mindflow-tex]')) {
    const math = mathOf(image), equation = math && docsEquation(math);
    if (equation) equations.set(image, equation);
  }
  if (!equations.size || root.querySelector('table table') ||
      [...root.querySelectorAll('img')].some(image => !equations.has(image) &&
        !(/^data:image\/(?:png|jpe?g|gif);/i.test(image.src) && size(image, 'width') && size(image, 'height')))) return {};

  let text = '', open = false, ids = 0;
  const styles = {}, inline = [], entities = {}, entityTypes = {}, pictures = {};
  const put = (type, value) => { (styles[type] ??= [])[text.length] = value; };

  function textStyle(style) {
    return {
      ts_bd: !!style.bold, ts_it: !!style.italic, ts_un: !!style.underline || !!style.href, ts_st: !!style.strike, ts_sc: false,
      ts_fs: points(style.fontSize) || 11, ts_ff: style.fontFamily?.split(',')[0].replace(/["']/g, '').trim() || 'Arial', ts_tw: style.bold ? 700 : 400,
      ts_va: style.shift === 'super' ? 'sup' : style.shift || 'nor',
      ts_fgc2: color(paperColor(style.color) || (style.href ? '#1155cc' : '#000000')), ts_bgc2: color(paperColor(style.backgroundColor))
    };
  }
  function add(value, style) {
    put('text', textStyle(style));
    put('link', { lnks_link: style.href ? { lnk_type: 0, ulnk_url: style.href } : null });
    text += value;
    open = true;
  }
  function endParagraph(style, layout) {
    put('text', textStyle({ ...style, href: null, underline: false }));
    put('link', { lnks_link: null });
    put('paragraph', {
      ps_al: { center: 1, right: 2, justify: 3 }[layout.align] || 0, ps_awao: true, ps_hd: 0, ps_hdid: '',
      ps_il: layout.left, ps_ifl: layout.left + layout.first, ps_ir: 0, ps_klt: false, ps_kwn: false, ps_ltr: true,
      ps_ls: layout.inCell ? 1 : 1.15, ps_lslm: 1, ps_pbb: false, ps_sm: 0, ps_sa: 0, ps_sb: 0
    });
    text += '\n';
    open = false;
  }

  function picture(image, style) {
    const id = 'kix.mindflow' + ++ids, name = 'PLACEHOLDER_mindflow_' + ids;
    pictures[name] = image.src;
    entityTypes[id] = 'inline';
    entities[id] = { ee_eo: {
      eo_type: 0, i_wth: size(image, 'width') * .75, i_ht: size(image, 'height') * .75, i_cid: name, i_src: '',
      eo_lco: { lc_ct: 0, lc_sci: '', lc_srk: '', lc_oi: '', lc_cs: '' }, eo_ml: 0, eo_mr: 0, eo_mt: 0, eo_mb: 0, eo_hb: false,
      eo_bo: { ln_c2: color('#000000'), ln_w: 0, ln_s: 0 }, eo_at: null, eo_ad: image.alt, eo_rtd: '', eo_rtdf: { rdf_ft: 0 },
      i_bri: 0, i_cont: 0, i_opa: 1, i_clst: set([]), i_crop: { crop_oxr: 0, crop_oyr: 0, crop_wr: 1, crop_hr: 1, crop_rot: 0 },
      i_rot: 0, i_iw: false, i_iwc: { iwc_w: false }, i_msct: 0, i_pid: null
    } };
    inline[text.length] = [id];
    add('*', { ...style, underline: false, href: null });
  }

  function table(element, style) {
    // Two tables need a paragraph between them.
    if (text.endsWith(TABLE_END)) endParagraph({}, { left: 0, first: 0 });
    const rows = [...element.rows], columns = Math.max(...rows.map(row => row.cells.length));
    const declared = [...element.querySelectorAll('col')].map(col => points(col.getAttribute('width') + 'px'));
    put('tbl', {
      tbls_bc2: color('#000000'), tbls_bw: 1, tbls_al: 0, tbls_in: 0, tbls_ltr: true,
      tbls_cols: set(Array.from({ length: columns }, (_, i) => ({ col_wt: 0, col_wv: declared[i] || 468 / columns })))
    });
    put('text', textStyle({}));
    text += TABLE;
    for (const row of rows) {
      put('row', { row_mh: 0, row_th: false, row_cs: false });
      text += ROW;
      for (let i = 0; i < columns; i++) {
        const cell = row.cells[i];
        put('cell', { cell_bgc2: color(''), cell_pt: 3, cell_pb: 3, cell_pl: 6, cell_pr: 6, cell_cs: 1, cell_rs: 1 });
        text += CELL;
        open = false;
        const start = text.length, own = cell ? styleOf(cell, style) : style;
        const layout = { left: 0, first: 0, align: cell?.style.textAlign, inCell: true };
        if (cell) visitAll(cell, own, layout);
        if (open || text.length === start) endParagraph(own, layout);
      }
    }
    text += TABLE_END;
    open = false;
  }

  function visitAll(parent, style, layout) {
    for (const node of parent.childNodes) visit(node, style, layout);
  }
  function visit(node, style, layout) {
    if (node.nodeType === 3) {
      let value = node.data.replace(/[\x00-\x08\x0b-\x1f]/g, '').replace(/\u00a0/g, ' ');
      if (!style.pre) value = value.replace(/[ \t\n]+/g, ' ');
      value.split('\n').forEach((part, i) => {
        if (i) endParagraph(style, layout);
        if (part) add(part, style);
      });
      return;
    }
    if (node.nodeType !== 1 || node.matches('style,script')) return;
    if (node.localName === 'br') return endParagraph(style, layout);
    if (node.localName === 'img') {
      const equation = equations.get(node);
      if (!equation) return picture(node, style);
      put('equation', { eqs_p: '$' });
      for (const [at, name] of equation.functions) (styles.equation_function ??= [])[text.length + at] = { eqfs_c: name };
      const own = { ...style, underline: false, href: null }, start = text.length;
      add(equation.text, own);
      const nested = [];
      for (const [at, value] of equation.colors) {
        if (value) nested.push(value);
        else nested.pop();
        styles.text[start + at] = textStyle({ ...own, color: nested.at(-1) || own.color });
      }
      return;
    }
    const next = styleOf(node, style);
    const block = node.matches('p,div,li') || node.style.display === 'block';
    if ((block || node.localName === 'table') && open) endParagraph(style, layout);
    if (node.localName === 'table') return table(node, next);
    if (!block) return visitAll(node, next, layout);
    const inner = {
      ...layout, align: node.style.textAlign || layout.align,
      left: layout.left + points(node.style.marginLeft), first: points(node.style.textIndent)
    };
    const start = text.length;
    visitAll(node, next, inner);
    if (open || node.localName === 'p' && text.length === start) endParagraph(next, inner);
  }

  const base = { left: 0, first: 0 };
  visitAll(root, { own: true }, base);
  // Google Docs needs a paragraph after a table, and no style beyond the text.
  if (open || text.endsWith(TABLE_END)) endParagraph({}, base);
  const full = list => Array.from(list, value => value ?? null);
  const resolved = {
    dsl_spacers: text,
    dsl_styleslices: Object.keys(styles).sort().map(type => ({ stsl_type: type, stsl_styles: full(styles[type]) })),
    dsl_metastyleslices: [], dsl_suggestedinsertions: { sgsl_sugg: [] }, dsl_suggesteddeletions: { sgsl_sugg: [] },
    dsl_entitypositionmap: inline.length ? { inline: full(inline) } : {}, dsl_entitymap: entities, dsl_entitytypemap: entityTypes,
    dsl_drawingrevisionaccesstokenmap: {}, dsl_relateddocslices: {}, dsl_nestedmodelmap: {}
  };
  const data = { [sliceType]: wrap({ resolved, autotext_content: {} }) };
  if (inline.length) data[imageType] = wrap({ image_urls: pictures, placeholder_ids: {}, cosmo_ids: {} });
  return data;
}
