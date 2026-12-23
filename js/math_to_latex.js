// LaTeX for MathML and for the Office math markup, which Word copies.
import {
  accent, accents, command, enclosed, escapeText, extensibleArrows, functionName, invisible, largeOperators,
  letterMarks, mathText, script, stacked, surround, table, tall
} from './latex_parts.js';
import { unicodeMathToLatex } from './unicode_math.js';

/** HTML has no self-closing elements: each would swallow what follows it. */
export function closeMathElements(html) {
  return html.replace(/<(m:[\w-]+)((?:[^<>"']|"[^"]*"|'[^']*')*?)\/>/gi, '<$1$2></$1>');
}

const tagOf = el => el.localName.toLowerCase().replace(/^m:/, '');

const runParts = /^m:(?:omath(?:para)?|r|t|sty|scr|nor|lit|jc|aln|brk|ctrlpr|rpr|omathparapr)$/i;

/**
 * An equation which Word shows on one line is only text, in LaTeX or in
 * UnicodeMath. Word splits the text over runs, even inside a command.
 */
function writtenLatex(root) {
  if ([...root.querySelectorAll('*')].some(el => /^m:/i.test(el.localName) && !runParts.test(el.localName))) return null;
  const text = root.textContent.replace(invisible, ch => ch === '\u2061' ? ch : '').replace(/[ \t\r\n\f]+/g, ' ').trim();
  if (/\\[A-Za-z]{2,}|[_^]\{/.test(text)) return wordLatex(text);
  // Word keeps some spaces as no-break ones, such as those before an accent.
  return unicodeMathToLatex(text.replace(/[ \u00a0]+/g, ' '));
}

/** Word's own LaTeX, without the few commands which other readers refuse. */
function wordLatex(text) {
  return text.replace(/\u2061/g, '').replace(/^(?:\$\$?|\\\(|\\\[)|(?:\$\$?|\\\)|\\\])$/g, '')
    .replace(/\\(left|right|middle)\s*\\(mid|parallel)(?![A-Za-z])/g, (_, side, sign) => `\\${side}${sign === 'mid' ? '|' : '\\|'}`)
    .replace(/\\text\{((?:\\[,;:! ]|\s)+)\}/g, '$1')
    .replace(/\\text\{[^{}]*\}|[^\x00-\x7f]+/g, part => part.startsWith('\\text') ? part : mathText(part)).trim();
}

function officeLatex(root) {
  function properties(node) {
    const found = {};
    const own = [...node.children].find(el => tagOf(el) === tagOf(node) + 'pr');
    for (const el of own?.querySelectorAll('*') || []) if (/^m:/i.test(el.localName)) found[tagOf(el)] ??= el.getAttribute('m:val') ?? el.getAttribute('val') ?? '1';
    return found;
  }
  // Word puts its text formats around any part, so look through them.
  function parts(node) {
    return [...node.childNodes].flatMap(el => el.nodeType === 3 ? /[^ \t\r\n\f]/.test(el.data) ? [el] : []
      : el.nodeType !== 1 ? [] : /^m:/i.test(el.localName) ? /pr$/.test(tagOf(el)) ? [] : [el] : parts(el));
  }
  const elements = node => parts(node).filter(el => el.nodeType === 1);
  const on = value => value !== undefined && !/^(?:0|off|false)$/i.test(value);

  function run(node, context) {
    const own = properties(node), text = node.textContent;
    const value = text.replace(/[ \t\r\n\f]+/g, ' ');
    if (on(own.nor)) return value.trim() ? '\\text{' + escapeText(value.replace(/\u00a0/g, ' ')) + '}' : value.includes('\u00a0') ? '\\ ' : '';
    const alphabet = { 'double-struck': 'mathbb', script: 'mathcal', fraktur: 'mathfrak', 'sans-serif': 'mathsf', monospace: 'mathtt' }[own.scr];
    const upright = own.sty === 'p' || own.sty === 'b';
    const name = upright && functionName(text);
    if (name) return name;
    const out = mathText(text, context);
    if (!/[\p{L}\d]/u.test(text) || /^\\text\{[^{}]*\}$/.test(out)) return out;
    // Only what is letters can take a style: signs and columns stay outside.
    const styled = alphabet || (own.sty === 'b' ? 'mathbf' : own.sty === 'bi' ? 'boldsymbol' : own.sty === 'p' && /[A-Za-z]/.test(text) ? 'mathrm' : null);
    return styled ? out.replace(/\\text\{[^{}]*\}|\\[A-Za-z]+|\\.|[A-Za-z\d]+/g, part => part.startsWith('\\') ? styled === 'boldsymbol' && /^\\[A-Za-z]+$/.test(part) ? command(styled, part) : part
      : /[A-Za-z]/.test(part) || styled !== 'mathrm' ? command(styled, part) : part) : out;
  }

  // Text outside of runs is normal text, not mathematics.
  function normalText(text) {
    const value = text.replace(invisible, '').replace(/[ \t\r\n\f\u00a0]+/g, ' ');
    return /\p{L}/u.test(value) ? '\\text{' + escapeText(value) + '}' : mathText(text);
  }

  /** The letter which Word shows as o with the marks ˆ and ˊ above it, or null. */
  function markedLetter(node) {
    if (node.nodeType === 3) return node.data;
    if (tagOf(node) !== 'limupp') return null;
    const [base, mark] = ['e', 'lim'].map(key => parts(node).find(el => el.nodeType === 1 && tagOf(el) === key));
    const sign = letterMarks[mark?.textContent.trim()], inner = base ? parts(base) : [];
    const letter = sign && inner.length === 1 ? markedLetter(inner[0]) : null;
    return letter ? (letter + sign).normalize('NFC') : null;
  }

  function sequence(nodes, context) {
    let out = '', words = '';
    const flush = () => { if (words) out += normalText(words); words = ''; };
    for (const node of nodes) {
      const letters = markedLetter(node);
      if (letters !== null) words += letters;
      else { flush(); out += read(node, context); }
    }
    flush();
    return out;
  }

  const inside = (node, context) => node ? sequence(parts(node), context) : '';

  function rowsOf(node) {
    if (tagOf(node) === 'm') return elements(node).filter(el => tagOf(el) === 'mr').map(row => elements(row).map(cell => inside(cell)));
    // The & in a run marks where the lines of an equation array meet.
    return elements(node).map(row => splitColumns(inside(row, { align: true })));
  }

  function read(node, context) {
    const own = properties(node), kids = elements(node);
    const child = key => kids.find(el => tagOf(el) === key);
    const text = key => child(key)?.textContent || '';
    const arg = key => inside(child(key)).trim();
    switch (tagOf(node)) {
      case 'r': return run(node, context);
      case 'omath': return writtenLatex(node) ?? inside(node);
      case 'omathpara': return kids.length > 1 ? table('gathered', kids.map(el => [read(el)])) : inside(node);
      case 'f': {
        if (own.type === 'noBar') return `\\genfrac{}{}{0pt}{}{${arg('num')}}{${arg('den')}}`;
        if (/^(?:lin|skw)$/i.test(own.type || '')) return `{${arg('num')}}/{${arg('den')}}`;
        return `\\frac{${arg('num')}}{${arg('den')}}`;
      }
      case 'rad': return '\\sqrt' + (!on(own.deghide) && arg('deg') ? `[${arg('deg')}]` : '') + `{${arg('e')}}`;
      case 'ssub': return script(inside(child('e')), inside(child('sub')), null);
      case 'ssup': return script(inside(child('e')), null, inside(child('sup')));
      case 'ssubsup': return script(inside(child('e')), inside(child('sub')), inside(child('sup')));
      case 'spre': return `{}_{${arg('sub')}}^{${arg('sup')}}{${arg('e')}}`;
      case 'nary': {
        const sign = mathText(own.chr || '∫').trim();
        const below = on(own.subhide) ? '' : arg('sub'), above = on(own.suphide) ? '' : arg('sup');
        const integral = /int$/.test(sign);
        const limits = (below || above) && own.limloc === 'undOvr' && integral ? '\\limits' : '';
        return sign + limits + (below && `_{${below}}`) + (above && `^{${above}}`) + `{${arg('e')}}`;
      }
      case 'func': {
        const name = child('fname');
        return (functionName(name?.textContent || '') || inside(name)) + `{${arg('e')}}`;
      }
      case 'limlow': return stacked(functionName(text('e')) || inside(child('e')), inside(child('lim')), false, text('e'), text('lim'));
      case 'limupp': return stacked(functionName(text('e')) || inside(child('e')), inside(child('lim')), true, text('e'), text('lim'));
      case 'acc': return accent(accents[own.chr ?? '\u0302'] || 'hat', arg('e'), text('e'));
      case 'bar': return command(own.pos === 'top' ? 'overline' : 'underline', arg('e'));
      case 'groupchr': {
        const sign = own.chr ?? '⏟', over = own.pos === 'top';
        if (extensibleArrows[sign]) {
          if (/^\s*$/.test(text('e'))) return mathText(sign);
          // The arrow is above the text, or the text is above the arrow.
          const above = { '→': 'overrightarrow', '←': 'overleftarrow', '↔': 'overleftrightarrow' }[sign];
          if (over) return above && own.vertjc === 'bot' ? command(above, arg('e')) : `\\${extensibleArrows[sign]}[${arg('e')}]{}`;
          return command(extensibleArrows[sign], arg('e'));
        }
        return stacked(inside(child('e')), mathText(sign), over, text('e'), sign);
      }
      case 'd': {
        const [open, close] = [own.begchr ?? '(', own.endchr ?? ')'].map(ch => ({ '∣': '|', '∥': '‖' })[ch] || ch);
        const items = kids.filter(el => tagOf(el) === 'e');
        const only = items.length === 1 ? parts(items[0]) : [];
        if (only.length === 1 && only[0].nodeType === 1) {
          const tag = tagOf(only[0]);
          if (tag === 'm' || tag === 'eqarr') return enclosed(rowsOf(only[0]), open, close, tag === 'eqarr');
          if (tag === 'f' && open + close === '()' && properties(only[0]).type === 'noBar') {
            const [top, bottom] = ['num', 'den'].map(key => inside(elements(only[0]).find(el => tagOf(el) === key)).trim());
            return `\\binom{${top}}{${bottom}}`;
          }
        }
        const body = items.map(el => inside(el));
        const separator = own.sepchr ?? '|';
        return surround(open, body.join(separator ? tall.test(body.join('')) ? '\\middle' + fence(separator) + ' ' : mathText(separator) : ''), close);
      }
      case 'm': return enclosed(rowsOf(node), '', '', false);
      case 'eqarr': return enclosed(rowsOf(node), '', '', true);
      case 'borderbox': return command('boxed', arg('e'));
      case 'phant': return own.show !== undefined && !on(own.show) ? command('phantom', arg('e')) : arg('e');
      default: return inside(node, context);
    }
  }
  return /^m:/i.test(root.localName || '') ? read(root) : inside(root);
}

/** The cells of a line, at each & outside of braces. */
function splitColumns(tex) {
  const cells = [''];
  for (let i = 0, depth = 0; i < tex.length; i++) {
    if (tex[i] === '\\') { cells[cells.length - 1] += tex[i] + (tex[++i] ?? ''); continue; }
    if (tex[i] === '{') depth++;
    if (tex[i] === '}') depth--;
    if (tex[i] === '&' && !depth) cells.push('');
    else cells[cells.length - 1] += tex[i];
  }
  return cells;
}

const openers = /^[([{|‖∥⟨〈⌊⌈]$/, closers = /^[)\]}|‖∥⟩〉⌋⌉]$/;

function mathmlLatex(root) {
  const kidsOf = node => [...node.children].filter(el => !/^annotation/.test(tagOf(el)));
  const isTable = el => {
    while (el && /^(?:mrow|mstyle|mpadded)$/.test(tagOf(el)) && kidsOf(el).length === 1) el = kidsOf(el)[0];
    return el && tagOf(el) === 'mtable' ? el : null;
  };
  const rowsOf = node => kidsOf(node).filter(el => /^m(?:labeled)?tr$/.test(tagOf(el)))
    .map(row => kidsOf(row).slice(tagOf(row) === 'mlabeledtr' ? 1 : 0).map(cell => sequence(kidsOf(cell), cell)));

  function sequence(nodes, parent) {
    if (!nodes.length) return parent ? mathText(parent.textContent) : '';
    const sign = el => el && tagOf(el) === 'mo' ? el.textContent.replace(invisible, '').trim() : null;
    let out = '';
    for (let i = 0; i < nodes.length; i++) {
      const open = sign(nodes[i]), grid = isTable(nodes[i + 1]);
      if (grid && openers.test(open || '')) {
        const close = sign(nodes[i + 2]), closes = closers.test(close || '') || close === '' && nodes[i + 2];
        out += enclosed(rowsOf(grid), open, closers.test(close || '') ? close : '', false);
        i += closes ? 2 : 1;
      } else if (openers.test(open || '') && !i && nodes.length > 2 && closers.test(sign(nodes.at(-1)) || '') &&
        (nodes[0].getAttribute('fence') === 'true' || nodes.length === 3)) {
        out += surround(open, sequence(nodes.slice(1, -1)), sign(nodes.at(-1)));
        break;
      } else out += read(nodes[i]);
    }
    return out;
  }

  function read(node) {
    const tag = tagOf(node), kids = kidsOf(node), text = i => kids[i]?.textContent || '';
    const part = i => kids[i] ? read(kids[i]) : '', arg = i => '{' + part(i).trim() + '}';
    switch (tag) {
      case 'mtext': case 'ms': return node.textContent.trim() ? '\\text{' + escapeText(node.textContent.replace(/[\s\u00a0]+/g, ' ')) + '}' : '\\ ';
      case 'mspace': return /^[\d.]+em$/.test(node.getAttribute('width') || '') && parseFloat(node.getAttribute('width')) >= 1 ? '\\quad ' : '';
      case 'mi': {
        const value = node.textContent.trim(), name = functionName(value);
        if (name) return name;
        const style = { bold: 'mathbf', 'double-struck': 'mathbb', script: 'mathcal', fraktur: 'mathfrak', 'bold-italic': 'boldsymbol', 'sans-serif': 'mathsf', monospace: 'mathtt' }[node.getAttribute('mathvariant')];
        const out = mathText(value);
        return style ? command(style, out) : /^[A-Za-z]{2,}$/.test(value) ? command('mathrm', out) : out;
      }
      case 'mo': return functionName(node.textContent) || mathText(node.textContent.trim());
      case 'msub': return script(part(0), part(1), null);
      case 'msup': return script(part(0), null, part(1));
      case 'msubsup': return script(part(0), part(1), part(2));
      case 'munder': return stacked(part(0), part(1), false, text(0), text(1));
      case 'mover': return stacked(part(0), part(1), true, text(0), text(1));
      case 'munderover': return largeOperators.test(text(0)) || functionName(text(0)) ? script(part(0), part(1), part(2))
        : stacked(stacked(part(0), part(2), true, text(0), text(2)), part(1), false, '', text(1));
      case 'mfrac': return /^0(?:\D|$)/.test(node.getAttribute('linethickness') || '') ? `\\genfrac{}{}{0pt}{}${arg(0)}${arg(1)}` : '\\frac' + arg(0) + arg(1);
      case 'msqrt': return `\\sqrt{${sequence(kids, node).trim()}}`;
      case 'mroot': return `\\sqrt[${part(1).trim()}]${arg(0)}`;
      case 'mtable': return enclosed(rowsOf(node), '', '', false);
      case 'mfenced': {
        const open = node.getAttribute('open') ?? '(', close = node.getAttribute('close') ?? ')';
        const grid = kids.length === 1 && isTable(kids[0]);
        if (grid) return enclosed(rowsOf(grid), open, close, false);
        const separators = [...(node.getAttribute('separators') ?? ',').replace(/\s/g, '')];
        return surround(open, kids.map((el, i) => (i && separators.length ? mathText(separators[Math.min(i, separators.length) - 1]) : '') + read(el)).join(''), close);
      }
      case 'menclose': return /box/.test(node.getAttribute('notation') || '') ? command('boxed', sequence(kids, node)) : sequence(kids, node);
      case 'mphantom': return command('phantom', sequence(kids, node));
      case 'mmultiscripts': {
        const split = kids.findIndex(el => tagOf(el) === 'mprescripts');
        const pair = at => (kids[at] ? `_{${part(at).trim()}}` : '') + (kids[at + 1] ? `^{${part(at + 1).trim()}}` : '');
        return (split > 0 ? '{}' + pair(split + 1) : '') + '{' + part(0).trim() + '}' + (split === 1 || kids.length < 2 ? '' : pair(1));
      }
      case 'none': case 'mprescripts': return '';
      default: return sequence(kids, node);
    }
  }
  return read(root);
}

/** LaTeX for an element or a fragment with MathML or with Office math markup. */
export function mathToLatex(root) {
  const annotation = root.querySelector?.('annotation[encoding="application/x-tex"]');
  if (annotation) return annotation.textContent.trim();
  const office = /^m:/i.test(root.localName || '') || [...root.querySelectorAll('*')].some(el => /^m:/i.test(el.localName));
  if (!office) return mathmlLatex(root).trim();
  return officeLatex(root).trim();
}
