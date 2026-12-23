// Google Docs writes an equation as text with control characters. A named
// function starts, holds its arguments and ends; its name is kept beside it.
const START = '\x1a', END = '\x1e';
const FUNCTION = '\x19', ARGUMENT = '\x1d', FUNCTION_END = '\x1b', SYMBOL = '\x1f';

const largeOperators = { '∑': '\\sumab', '∏': '\\prodab', '∐': '\\coprodab', '∫': '\\intab', '∮': '\\ointab', '⋂': '\\bigcapab', '⋃': '\\bigcupab' };
const limits = { lim: '\\lima', 'lim sup': '\\limsupa', 'lim inf': '\\liminfa', max: '\\maxa', min: '\\mina' };
const symbols = new Set(['sin', 'cos', 'tan', 'log', 'ln', 'exp', 'det', 'sup', 'inf']);
const accents = { '^': '\\hat', 'ˉ': '\\bar', '~': '\\tilde', '˜': '\\tilde', '˙': '\\dot', '¨': '\\ddot', '⃗': '\\vec', '‾': '\\overline' };

// KaTeX splits letters such as ế into a letter and its marks.
const letterMarks = { 'ˆ': '\u0302', 'ˊ': '\u0301', 'ˋ': '\u0300', '˜': '\u0303', '˘': '\u0306', 'ˇ': '\u030c', '˚': '\u030a', '¨': '\u0308' };

// The first capital, small letter and digit of each alphabet in Unicode.
const alphabets = {
  bold: [0x1d400, 0x1d41a, 0x1d7ce], 'bold-italic': [0x1d468, 0x1d482, 0x1d7ce], 'double-struck': [0x1d538, 0x1d552, 0x1d7d8],
  script: [0x1d49c, 0x1d4b6], fraktur: [0x1d504, 0x1d51e]
};
// Unicode had these letters already, at other places.
const elsewhere = {
  'double-struck': { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' },
  script: { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' },
  fraktur: { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' }
};

function inAlphabet(text, variant) {
  const starts = alphabets[variant];
  if (!starts) return text;
  return text.replace(/[A-Za-z\d]/g, ch => {
    if (elsewhere[variant]?.[ch]) return elsewhere[variant][ch];
    const kind = /[A-Z]/.test(ch) ? 0 : /[a-z]/.test(ch) ? 1 : 2;
    return starts[kind] ? String.fromCodePoint(starts[kind] + ch.charCodeAt(0) - 'Aa0'.charCodeAt(kind)) : ch;
  });
}

const plain = text => text.replace(/[\x00-\x1f\u200b\u2061-\u2064]/g, '');

/** The words of a text node, with its marks put back on their letters. */
function words(node) {
  if (node.localName === 'mtext') return plain(node.textContent).replace(/\s+/g, ' ');
  if (node.localName !== 'mover' || !/^m(?:text|over)$/.test(node.firstElementChild?.localName)) return null;
  const mark = letterMarks[plain(node.lastElementChild.textContent)], base = words(node.firstElementChild);
  return mark && base ? (base + mark).normalize('NFC') : null;
}

/**
 * The equation for KaTeX's MathML as {text, functions: [[position, name]],
 * colors: [[position, color]]}, or
 * null for shapes which Google Docs does not have, such as a matrix.
 */
export function docsEquation(math) {
  let text = START;
  const functions = [], colors = [];

  function call(name, ...args) {
    functions.push([text.length, name]);
    text += FUNCTION;
    args.forEach((arg, i) => {
      if (i) text += ARGUMENT;
      if (typeof arg === 'string') text += arg;
      else if (arg) read(arg);
    });
    text += FUNCTION_END;
  }

  function word(value) {
    if (symbols.has(value)) {
      functions.push([text.length, '\\' + value]);
      text += SYMBOL;
    } else call('\\text', value);
  }

  function scripts(base, below, above) {
    const name = plain(base.textContent).replace(/\s+/g, ' ').trim();
    if (largeOperators[name] && below && above) return call(largeOperators[name], below, above);
    if (limits[name] && below && !above) return call(limits[name], below);
    if (below && above) return call('\\subsuperscript', base, below, above);
    return below ? call('\\subscript', base, below) : call('\\superscript', base, above);
  }

  // Text is upright, so all of it goes into one function.
  function sequence(nodes) {
    for (let i = 0; i < nodes.length; i++) {
      let spoken = words(nodes[i]);
      if (spoken === null) { read(nodes[i]); continue; }
      for (let more; i + 1 < nodes.length && (more = words(nodes[i + 1])) !== null; i++) spoken += more;
      if (spoken.trim()) call('\\text', spoken);
      else text += spoken;
    }
  }

  function read(node) {
    const children = [...node.children], [first, second, third] = children;
    const value = plain(node.textContent);
    switch (node.localName) {
      case 'math': case 'mrow': case 'mstyle': case 'mpadded': case 'semantics': {
        // LaTeX's binomial is a fraction without a bar between parentheses.
        if (children.length === 3 && second.localName === 'mfrac' && parseFloat(second.getAttribute('linethickness')) === 0 &&
            first.textContent === '(' && third.textContent === ')') return call('\\binomab', ...second.children);
        const color = node.getAttribute('mathcolor');
        if (color) colors.push([text.length, color]);
        sequence(children);
        if (color) colors.push([text.length, null]);
        return;
      }
      case 'mi': case 'mn': case 'mo':
        if (first) return sequence(children);
        if (/^[a-z][a-z ]+$/i.test(value) && node.localName !== 'mn') return word(value);
        text += inAlphabet(value, node.getAttribute('mathvariant'));
        return;
      case 'mtext': return sequence([node]);
      case 'mspace':
        if (parseFloat(node.getAttribute('width')) >= .16) text += ' ';
        return;
      case 'mfrac':
        if (parseFloat(node.getAttribute('linethickness')) === 0) break;
        return call('\\frac', first, second);
      case 'msqrt':
        functions.push([text.length, '\\sqrt']);
        text += FUNCTION;
        sequence(children);
        text += FUNCTION_END;
        return;
      case 'mroot': return call('\\rootof', second, first);
      case 'msub': return scripts(first, second);
      case 'msup': return scripts(first, null, second);
      case 'msubsup': return scripts(first, second, third);
      case 'munderover': {
        if (!largeOperators[plain(first.textContent)]) break;
        return scripts(first, second, third);
      }
      case 'munder': {
        if (node.getAttribute('accentunder') === 'true' && second.textContent === '‾') return call('\\underline', first);
        const name = plain(first.textContent).replace(/\s+/g, ' ').trim();
        if (!limits[name] && !largeOperators[name] && !symbols.has(name)) break;
        return scripts(first, second);
      }
      case 'mover': {
        const mark = plain(second.textContent);
        if (words(node) !== null) return sequence([node]);
        if (letterMarks[mark] && first.localName === 'mi' && first.textContent.length === 1 && !Object.hasOwn(accents, mark)) {
          text += (first.textContent + letterMarks[mark]).normalize('NFC');
          return;
        }
        if (node.getAttribute('accent') !== 'true' || !Object.hasOwn(accents, mark)) break;
        const wide = mark === '^' && plain(first.textContent).length > 1;
        return call(wide ? '\\widehat' : accents[mark], first);
      }
    }
    throw new RangeError('No Google Docs equation for ' + node.localName);
  }

  try { read(math); } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  if (text === START) return null;
  return { text: text + END, functions, colors };
}
