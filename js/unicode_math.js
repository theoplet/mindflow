// UnicodeMath is the text which Word shows for an equation on one line, such
// as {■(x+y=1@x-y=0)┤. See https://www.unicode.org/notes/tn28/.
import { accent, accents, command, enclosed, escapeText, functionName, mathText, script, stacked, surround } from './latex_parts.js';

const closing = { '(': ')', '[': ']', '{': '}', '⟨': '⟩', '〈': '〉', '⌊': '⌋', '⌈': '⌉' };
const isCloser = ch => Object.values(closing).includes(ch) || ch === '┤';
const bars = { '|': '|', '∣': '|', '‖': '‖', '∥': '‖' };
const signs = /[■█▒┤├〖〗┬┴¦▭√∛∜ⓜ⏟⏞‾▁\u2061^_]|([∣∥]).*\1| [\u0300-\u036f\u20d0-\u20ff]/;
const grouped = { '⏟': 'underbrace', '⏞': 'overbrace', '‾': 'overline', '▁': 'underline', '▭': 'boxed' };
const combining = /[\u0300-\u036f\u20d0-\u20ff]/;

/** LaTeX, or null when the text is not UnicodeMath. */
export function unicodeMathToLatex(text) {
  if (!signs.test(text)) return null;
  const chars = [...text];
  let at = 0;

  // An atom is {tex, text, operand}; body is what its own brackets hold.
  const join = atoms => atoms.map(atom => atom.tex).join('');
  const bare = atom => atom ? (atom.body ?? atom.tex).trim() : '';

  function group(stop) {
    const atoms = [];
    let closed = null;
    while (at < chars.length) {
      if (stop(chars[at])) { closed = chars[at]; break; }
      const before = at;
      next(atoms, stop);
      if (at === before) at++;
    }
    return { atoms, closed };
  }

  function rows(aligned) {
    const lines = [[]];
    at++;
    while (at < chars.length) {
      const { atoms, closed } = group(ch => ch === '&' || ch === '@' || ch === ')');
      lines.at(-1).push(join(atoms));
      at++;
      if (closed === '@') lines.push([]);
      else if (closed !== '&') break;
    }
    return { rows: lines, aligned, tex: enclosed(lines, '', '', aligned), operand: true };
  }

  function brackets(open) {
    const start = at++, bar = bars[open];
    const { atoms, closed } = group(ch => bar ? bars[ch] === bar || ch === '┤' : isCloser(ch));
    if (closed === null) { at = start + 1; return { tex: mathText(open), text: open }; }
    at++;
    const left = open === '├' ? '' : bar || open, right = closed === '┤' ? '' : bars[closed] || closed;
    const only = atoms.length === 1 ? atoms[0] : null, body = join(atoms);
    let tex;
    if (only?.rows) tex = enclosed(only.rows, left, right, only.aligned);
    else if (only?.stack && left + right === '()') tex = `\\binom{${only.stack[0]}}{${only.stack[1]}}`;
    else tex = surround(left, body, right);
    return { tex, text: body, operand: true, ...(open === '(' && closed === ')' ? { body } : {}) };
  }

  /** What belongs to a sign before it: one group, or letters and digits in a row. */
  function operand(stop) {
    while (chars[at] === ' ') at++;
    if (chars[at] === '-' || chars[at] === '−') { at++; return { tex: '-' + bare(operand(stop)) }; }
    const first = at < chars.length && !stop(chars[at]) ? one() : null;
    if (!first) return { tex: '' };
    const atoms = [first];
    while (first.word && at < chars.length && /[\p{L}\d.]/u.test(chars[at])) atoms.push(one());
    return atoms.length > 1 ? { tex: join(atoms), text: atoms.map(atom => atom.text).join('') } : first;
  }

  function one() {
    const ch = chars[at];
    if ((ch === '■' || ch === '█') && chars[at + 1] === '(') { at++; return rows(ch === '█'); }
    if (ch === '〖') {
      at++;
      const { atoms } = group(end => end === '〗');
      at++;
      const body = join(atoms);
      return { tex: `{${body}}`, body, text: body, operand: true };
    }
    if (closing[ch] || ch === '├' || bars[ch]) return brackets(ch);
    if (ch === '"') {
      const end = chars.indexOf('"', at + 1), words = chars.slice(at + 1, end < 0 ? undefined : end).join('');
      at = end < 0 ? chars.length : end + 1;
      return { tex: /\p{L}/u.test(words) ? `\\text{${escapeText(words)}}` : mathText(words), text: words, operand: /\S/.test(words) };
    }
    if (ch === '√' || ch === '∛' || ch === '∜') {
      at++;
      let degree = { '∛': '3', '∜': '4' }[ch] || '';
      if (ch === '√' && chars[at] === '(') {
        const start = at++, first = group(end => end === '&' || end === ')');
        if (first.closed === '&') {
          at++;
          const rest = group(end => end === ')');
          at++;
          return { tex: `\\sqrt[${join(first.atoms)}]{${join(rest.atoms)}}`, operand: true };
        }
        at = start;
      }
      return { tex: `\\sqrt${degree && `[${degree}]`}{${bare(operand(() => false))}}`, operand: true };
    }
    if (grouped[ch]) {
      at++;
      return { tex: command(grouped[ch], bare(operand(() => false))), operand: true };
    }
    if (ch === '□') { at++; return operand(() => false); }
    if (/[A-Za-z]/.test(ch)) {
      const word = /^(?:lim (?:sup|inf)|[A-Za-z]+)/.exec(chars.slice(at, at + 12).join(''))[0], after = chars[at + word.length];
      const name = (after === '\u2061' || after === '_' || after === '^') && functionName(word);
      if (name) {
        at += word.length;
        return { tex: name, text: word, operand: true };
      }
    }
    if (/\d/.test(ch)) {
      const number = /^\d+(?:[.,]\d+)*/.exec(chars.slice(at).join(''))[0];
      at += number.length;
      return { tex: number, text: number, operand: true, word: true };
    }
    // Accented words are text, which mathText only sees as a whole.
    const word = /^[\p{Script=Latin}\p{M}]+/u.exec(chars.slice(at).join(''))?.[0];
    if (word && /[^\x00-\x7f]/.test(word) && word.length > 1) {
      at += [...word].length;
      return { tex: mathText(word), text: word, operand: true };
    }
    at++;
    const letter = /\p{L}/u.test(ch) || ch === '∞' || ch === "'" || ch === '′';
    return { tex: mathText(ch), text: ch, operand: letter, word: letter };
  }

  function next(atoms, stop) {
    const ch = chars[at], last = atoms.at(-1);
    if (ch === ' ' && combining.test(chars[at + 1] || '') || combining.test(ch)) {
      if (ch === ' ') at++;
      const mark = chars[at++];
      const target = atoms.pop();
      const name = accents[mark];
      if (target) atoms.push({ tex: name ? accent(name, bare(target), target.text || '') : bare(target), operand: true });
      return;
    }
    // A space only ends an operand, and these signs only help Word.
    if (ch === ' ') { at++; atoms.push({ tex: '' }); return; }
    if (ch === '▒' || ch === 'ⓜ' || ch === '\u2061') { at++; return; }
    if (ch === '^' || ch === '_') {
      const base = atoms.pop() || { tex: '' };
      let below = null, above = null;
      while (chars[at] === '^' || chars[at] === '_') {
        const up = chars[at++] === '^';
        if ((up ? above : below) !== null) { at--; break; }
        const value = bare(operand(stop));
        if (up) above = value; else below = value;
      }
      atoms.push({ ...base, body: undefined, rows: undefined, tex: script(base.tex, below, above), word: false });
      return;
    }
    if (ch === '┬' || ch === '┴') {
      at++;
      const base = atoms.pop() || { tex: '' }, mark = operand(stop);
      atoms.push({ tex: stacked(bare(base), bare(mark), ch === '┴', base.text || '', mark.text || ''), operand: true });
      return;
    }
    if (ch === '/' && last?.operand) {
      at++;
      const top = [];
      while (atoms.at(-1)?.operand) top.unshift(atoms.pop());
      const bottom = [operand(stop)];
      while ('^_\u2061'.includes(chars[at] || ' ')) next(bottom, stop);
      atoms.push({ tex: `\\frac{${top.length === 1 ? bare(top[0]) : join(top)}}{${bottom.length === 1 ? bare(bottom[0]) : join(bottom)}}`, operand: true });
      return;
    }
    if (ch === '¦') {
      at++;
      const top = join(atoms), bottom = join(group(stop).atoms);
      atoms.splice(0, atoms.length, { tex: `\\genfrac{}{}{0pt}{}{${top}}{${bottom}}`, stack: [top, bottom] });
      return;
    }
    atoms.push(one());
  }

  return join(group(() => false).atoms).trim();
}
