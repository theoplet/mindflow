// LaTeX for the parts from which any equation is made.

const commands = {};
for (const entry of (
  'α alpha β beta γ gamma δ delta ϵ epsilon ε varepsilon ζ zeta η eta θ theta ϑ vartheta ι iota κ kappa λ lambda μ mu ν nu ξ xi ' +
  'π pi ϖ varpi ρ rho ϱ varrho σ sigma ς varsigma τ tau υ upsilon φ varphi ϕ phi χ chi ψ psi ω omega ' +
  'Γ Gamma Δ Delta Θ Theta Λ Lambda Ξ Xi Π Pi Σ Sigma Υ Upsilon Φ Phi Ψ Psi Ω Omega ' +
  '± pm ∓ mp × times ÷ div ⋅ cdot · cdot ∗ ast ⋆ star ∘ circ • bullet ∙ bullet ⊕ oplus ⊖ ominus ⊗ otimes ⊙ odot ' +
  '≤ le ≥ ge ≠ ne ≈ approx ≡ equiv ∼ sim ≃ simeq ≅ cong ∝ propto ≪ ll ≫ gg ≺ prec ≻ succ ⩽ leqslant ⩾ geqslant ≜ triangleq ' +
  '∈ in ∉ notin ∋ ni ⊂ subset ⊃ supset ⊆ subseteq ⊇ supseteq ⊄ not\\subset ∪ cup ∩ cap ∖ setminus ∅ varnothing ' +
  '∀ forall ∃ exists ∄ nexists ¬ neg ∧ wedge ∨ vee ⊥ perp ⟂ perp ∥ parallel ∦ nparallel ∣ mid ∤ nmid ∠ angle △ triangle ⊢ vdash ⊨ models ⊤ top ' +
  '→ to ← leftarrow ↔ leftrightarrow ⇒ Rightarrow ⇐ Leftarrow ⇔ Leftrightarrow ↑ uparrow ↓ downarrow ↕ updownarrow ↦ mapsto ' +
  '⟶ longrightarrow ⟵ longleftarrow ⟹ Longrightarrow ⟸ Longleftarrow ⟺ Longleftrightarrow ⟷ longleftrightarrow ⇀ rightharpoonup ⇌ rightleftharpoons ' +
  '↗ nearrow ↘ searrow ↙ swarrow ↖ nwarrow ∞ infty ∂ partial ∇ nabla ∆ Delta ℓ ell ℏ hbar ℜ Re ℑ Im ℵ aleph ' +
  '… ldots ⋯ cdots ⋮ vdots ⋱ ddots ∴ therefore ∵ because ♯ sharp ♭ flat ♮ natural † dagger ‡ ddagger □ square ■ blacksquare ' +
  '∑ sum ∏ prod ∐ coprod ∫ int ∬ iint ∭ iiint ∮ oint ∯ oiint ∰ oiiint ⋃ bigcup ⋂ bigcap ⋁ bigvee ⋀ bigwedge ⨁ bigoplus ⨂ bigotimes ⨀ bigodot ⨆ bigsqcup ⨄ biguplus ' +
  '⟨ langle ⟩ rangle 〈 langle 〉 rangle ⌊ lfloor ⌋ rfloor ⌈ lceil ⌉ rceil ‖ Vert ı imath ȷ jmath'
).match(/\S+ \S+/g)) {
  const [ch, name] = entry.split(' ');
  commands[ch] = '\\' + name + ' ';
}
Object.assign(commands, {
  '\\': '\\backslash ', '{': '\\{', '}': '\\}', $: '\\$', '%': '\\%', '&': '\\&', '#': '\\#', _: '\\_', '^': '\\^{}', '~': '\\~{}',
  '−': '-', '′': "'", '″': "''", '‴': "'''", '∶': ':', '°': '^{\\circ}',
  '\u00a0': '\\ ', '\u2002': '\\enspace ', '\u2003': '\\quad ', '\u2004': '\\;', '\u2005': '\\:', '\u2006': '\\,',
  '\u2009': '\\,', '\u200a': '\\,', '\u205f': '\\:'
});
export const invisible = /[\u200b-\u200f\u2061-\u2064\ufeff\u00ad]/g;

export const largeOperators = /^\s*(?:[∑∏∐⋃⋂⋁⋀⨁⨂⨀⨆⨄]|[∫∬∭∮∯∰])\s*$/;
const functionNames = new Set(('arccos arcsin arctan arg cos cosh cot coth csc deg det dim exp gcd hom inf ker lg lim ln log max min ' +
  'Pr sec sin sinh sup tan tanh').split(' '));
export const accents = {
  '\u0302': 'hat', '^': 'hat', 'ˆ': 'hat', '\u0303': 'tilde', '~': 'tilde', '˜': 'tilde', '\u0304': 'bar', '\u0305': 'bar', '¯': 'bar', 'ˉ': 'bar',
  '‾': 'overline', '\u0332': 'underline', '_': 'underline', '\u0307': 'dot', '˙': 'dot', '\u0308': 'ddot', '¨': 'ddot', '\u20db': 'dddot',
  '\u20d7': 'vec', '→': 'vec', '\u20d6': 'overleftarrow', '←': 'overleftarrow', '\u20e1': 'overleftrightarrow', '↔': 'overleftrightarrow',
  '\u0306': 'breve', '˘': 'breve', '\u030c': 'check', 'ˇ': 'check', '\u0301': 'acute', '´': 'acute', 'ˊ': 'acute', '\u0300': 'grave', '`': 'grave', 'ˋ': 'grave',
  '\u030a': 'mathring', '˚': 'mathring', '⏞': 'overbrace', '⏟': 'underbrace', '⏜': 'overgroup', '⏝': 'undergroup'
};
// KaTeX and Word split letters such as ế into a letter and its marks.
export const letterMarks = { 'ˆ': '\u0302', 'ˊ': '\u0301', '´': '\u0301', 'ˋ': '\u0300', '`': '\u0300', '˜': '\u0303', '˘': '\u0306', 'ˇ': '\u030c', '˚': '\u030a', '¨': '\u0308' };
const wide = { hat: 'widehat', tilde: 'widetilde', bar: 'overline', vec: 'overrightarrow', check: 'widecheck' };
export const extensibleArrows = { '→': 'xrightarrow', '⟶': 'xrightarrow', '←': 'xleftarrow', '⟵': 'xleftarrow', '↔': 'xleftrightarrow', '⇒': 'xRightarrow', '⟹': 'xRightarrow', '⇐': 'xLeftarrow', '⇔': 'xLeftrightarrow', '⇌': 'xrightleftharpoons', '↦': 'xmapsto' };
const fences = { '(': '(', ')': ')', '[': '[', ']': ']', '|': '|', '/': '/', '{': '\\{', '}': '\\}', '‖': '\\|', '∥': '\\|', '∣': '|',
  '⟨': '\\langle', '⟩': '\\rangle', '〈': '\\langle', '〉': '\\rangle', '<': '\\langle', '>': '\\rangle', '⌊': '\\lfloor', '⌋': '\\rfloor', '⌈': '\\lceil', '⌉': '\\rceil', '⟦': '[\\![', '⟧': ']\\!]' };
const matrixNames = { '()': 'pmatrix', '[]': 'bmatrix', '{}': 'Bmatrix', '||': 'vmatrix', '‖‖': 'Vmatrix' };
export const tall = /\\(?:d?frac|binom|begin|sum|prod|int|sqrt|underset|overset|genfrac|over|under)/;

// Unicode has whole alphabets of mathematical letters.
const reserved = { ℂ: 'mathbb', ℍ: 'mathbb', ℕ: 'mathbb', ℙ: 'mathbb', ℚ: 'mathbb', ℝ: 'mathbb', ℤ: 'mathbb',
  ℬ: 'mathcal', ℰ: 'mathcal', ℱ: 'mathcal', ℋ: 'mathcal', ℐ: 'mathcal', ℒ: 'mathcal', ℳ: 'mathcal', ℛ: 'mathcal',
  ℭ: 'mathfrak', ℌ: 'mathfrak', ℨ: 'mathfrak' };
const ranges = [[0x1d433, 'mathbf'], [0x1d467, ''], [0x1d49b, 'boldsymbol'], [0x1d503, 'mathcal'], [0x1d537, 'mathfrak'], [0x1d56b, 'mathbb'],
  [0x1d59f, 'mathfrak'], [0x1d5d3, 'mathsf'], [0x1d607, 'mathbf'], [0x1d66f, 'mathsf'], [0x1d6a3, 'mathtt'], [0x1d6a5, ''], [0x1d6e1, 'boldsymbol'],
  [0x1d71b, ''], [0x1d7cb, 'boldsymbol'], [0x1d7d7, 'mathbf'], [0x1d7e1, 'mathbb'], [0x1d7eb, 'mathsf'], [0x1d7f5, 'mathbf'], [0x1d7ff, 'mathtt']];

function letterStyle(ch) {
  if (reserved[ch]) return reserved[ch];
  const code = ch.codePointAt(0);
  return code >= 0x1d400 && code <= 0x1d7ff ? ranges.find(([last]) => code <= last)[1] : null;
}

export const escapeText = text => text.replace(/[\\{}$%&#_^~]/g, ch => ch === '\\' ? '\\textbackslash{}' : ch === '^' || ch === '~' ? '\\' + ch + '{}' : '\\' + ch);
export const command = (name, body) => '\\' + name + '{' + body.trim() + '}';

/** LaTeX for characters in an equation. */
export function mathText(text, { align = false } = {}) {
  text = text.replace(invisible, '').replace(/[ \t\r\n\f]+/g, ' ');
  // KaTeX has no maths letters such as ậ, so words with them are text.
  const parts = text.split(/((?:[\p{Script=Latin}\p{M}]+ )*(?=[\p{Script=Latin}\p{M}]*[\u00c0-\u024f\u0300-\u036f\u1e00-\u1eff])[\p{Script=Latin}\p{M}]+(?: [\p{Script=Latin}\p{M}]+)*)/u);
  let out = '';
  parts.forEach((part, i) => {
    if (i % 2) { out += '\\text{' + escapeText(part) + '}'; return; }
    let group = '', style = '';
    const flush = () => { if (group) out += command(style, group); group = ''; };
    for (const ch of part) {
      const own = letterStyle(ch);
      const letter = own === null ? null : ch.normalize('NFKC');
      if (own) {
        if (own !== style) flush();
        style = own;
        group += commands[letter] || letter;
        continue;
      }
      flush();
      if (letter !== null) out += commands[letter] || letter;
      else if (ch === '&' && align) out += '&';
      else out += commands[ch] ?? (/[\uff01-\uff5e]/.test(ch) ? ch.normalize('NFKC') : ch);
    }
    flush();
  });
  return out;
}

const fence = ch => ch ? fences[ch] || mathText(ch).trim() : '.';

export function surround(open, body, close) {
  const left = fence(open), right = fence(close);
  const space = value => /[a-z]$/.test(value) ? ' ' : '';
  if (tall.test(body) || !open || !close) return `\\left${left}${space(left)}${body}\\right${right}${space(right)}`;
  return (left === '|' ? '\\lvert ' : left === '\\|' ? '\\lVert ' : left + space(left)) + body +
    (right === '|' ? '\\rvert ' : right === '\\|' ? '\\rVert ' : right + space(right));
}

export const table = (name, rows) => `\\begin{${name}}${rows.map(row => row.map(cell => cell.trim()).join(' & ')).join(' \\\\ ')}\\end{${name}}`;

/** Rows between two delimiters, in the environment which has their name. */
export function enclosed(rows, open, close, aligned) {
  if (open === '{' && !close) {
    if (!aligned || rows.every(row => row.length < 3)) return table('cases', aligned ? rows.map(row => [row[0] + (row[1] || '')]) : rows);
  }
  const name = !aligned && matrixNames[open + close];
  if (name) return table(name, rows);
  const body = aligned ? table(rows.some(row => row.length > 1) ? 'aligned' : 'gathered', rows) : table('matrix', rows);
  return open || close ? surround(open, body, close) : body;
}

export function script(base, below, above) {
  const simple = /^(?:[^\\{}\s]|\\[A-Za-z]+)$/.test(base.trim());
  return (simple ? base.trim() : '{' + base.trim() + '}') + (below === null ? '' : `_{${below.trim()}}`) + (above === null ? '' : `^{${above.trim()}}`);
}

/** A sign, a line or a text over or under a part of an equation. */
export function stacked(base, mark, over, baseText, markText) {
  const symbol = markText.replace(invisible, '').trim(), name = accents[symbol];
  const bare = baseText.replace(invisible, '').trim();
  if (extensibleArrows[bare]) return over ? command(extensibleArrows[bare], mark) : `\\${extensibleArrows[bare]}[${mark.trim()}]{}`;
  if (over && name && !/^under/.test(name)) return accent(name, base, bare);
  if (!over && name) {
    if (/^under/.test(name)) return command(name, base);
    if (name === 'bar' || name === 'overline') return command('underline', base);
  }
  const operator = largeOperators.test(baseText) || /^\\(?:lim|limsup|liminf|max|min|sup|inf|det|gcd|Pr|operatorname\*\{[^}]*\})$/.test(base.trim());
  if (operator || /^\\(?:over|under)(?:brace|group)\{/.test(base.trim())) return base.trim() + (over ? '^' : '_') + '{' + mark.trim() + '}';
  return `\\${over ? 'overset' : 'underset'}{${mark.trim()}}{${base.trim()}}`;
}

export function accent(name, base, bare) {
  return command([...bare.normalize('NFKC')].length > 1 && wide[name] || name, base);
}

/**
 * The lines of a formula which was typed over several lines. TeX ignores line
 * breaks, but a person who presses Enter expects one. Breaks inside of braces,
 * of an environment such as cases or of \left...\right only lay out the source.
 */
export function formulaLines(tex) {
  const lines = [''];
  let depth = 0;
  for (const [token] of tex.matchAll(/\\(?:begin|end)\{[^{}]*\}|\\[A-Za-z]+|\\[^]|%[^\n]*|[^]/g)) {
    if (token === '{' || token === '\\left' || token.startsWith('\\begin{')) depth++;
    else if (token === '}' || token === '\\right' || token.startsWith('\\end{')) depth--;
    if (token === '\n' && !depth) lines.push('');
    else lines[lines.length - 1] += token;
  }
  return lines.map(line => line.replace(/\\\\\s*$/, '').trim()).filter(line => line && !line.startsWith('%'));
}

/** A name such as sin or lim, which stands upright. */
export function functionName(text) {
  const name = text.replace(invisible, '').replace(/\s+/g, ' ').trim();
  if (functionNames.has(name)) return '\\' + name + ' ';
  if (name === 'lim sup' || name === 'lim inf') return '\\' + name.replace(' ', '') + ' ';
  return null;
}
