// Excel supplies a TSV representation, often alongside HTML and a bitmap.
// Never import workbook markup, attributes, formulas or remote images into the map.
export const maxTableCells = 20000;

export function checkSize(rows, cols) {
  if (rows * cols > maxTableCells) throw new RangeError('Table too large');
}

export function parseTSV(text) {
  const values = [];
  let row = [], value = '', quoted = false, width = 0;
  const finishRow = () => {
    row.push(value);
    width = Math.max(width, row.length);
    checkSize(values.length + 1, width);
    values.push(row);
    row = [];
    value = '';
  };
  const source = text.replace(/\r\n?/g, '\n');
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (source[i + 1] === '"') { value += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && !value) {
      quoted = true;
    } else if (ch === '\t') {
      row.push(value);
      checkSize(1, row.length + 1);
      value = '';
    } else if (ch === '\n') {
      finishRow();
    } else {
      value += ch;
    }
  }
  if (row.length || value || !source.endsWith('\n')) finishRow();
  for (const line of values) while (line.length < width) line.push('');
  return values;
}

export function asTSV(values) {
  const field = s => /["\t\r\n]/.test(s) ? '"' + s.replaceAll('"','""') + '"' : s;
  return values.map(row => row.map(field).join('\t')).join('\r\n') + '\r\n';
}

// Other apps do not have MindFlow's style sheet. Google Docs ignores the border
// attribute, so every cell names its border itself.
export const cellBorder = '1px solid #000000';

export function portableTables(root) {
  for (const table of root.querySelectorAll('table')) {
    table.setAttribute('border', '1');
    table.style.borderCollapse = 'collapse';
    // A page of a document is about this wide. Wider tables lose their edge.
    if (parseFloat(table.style.width) > 600) table.style.width = '100%';
    for (const cell of table.querySelectorAll('th,td')) cell.style.border = cellBorder;
  }
}

function htmlEscape(s) {
  return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}

export function asTableHTML(values, header = false, alignments = []) {
  const body = values.map((row, r) => {
    const tag = header && !r ? 'th' : 'td';
    return '<tr>' + row.map((value, c) => {
      // Preserve leading zeros, long identifiers and literal formula-like text in Excel.
      const literal = /^(?:0\d|\d{16}|[=+@]|-[^\d.])/.test(value);
      const style = 'border:' + cellBorder + ';white-space:pre-wrap;' + (literal ? 'mso-number-format:\\@;' : '') +
        (alignments[r]?.[c] ? 'text-align:' + alignments[r][c] + ';' : '');
      const text = htmlEscape(value).replace(/\r\n?|\n/g, '<br style="mso-data-placement:same-cell">');
      return '<' + tag + ' style="' + style + '">' + text + '</' + tag + '>';
    }).join('') + '</tr>';
  }).join('');
  return '<table border="1" style="border-collapse:collapse"><tbody>' + body + '</tbody></table>';
}

// Also works with nodes in an inert template, where innerText has no layout.
export function cellText(cell, external = false) {
  function read(node) {
    let str = '';
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const text = child.data;
        str += external ? text.replace(/[\t ]*[\n\r]+[\t ]*/g, ' ') : text;
      } else if (child.nodeType === 1 && !child.matches('script,style,template,iframe,object,noscript')) {
        if (child.localName === 'br') str += '\n';
        else {
          if (child.matches('div,p') && str && !str.endsWith('\n')) str += '\n';
          str += read(child);
        }
      }
    }
    return str;
  }
  let result = read(cell).replace(/\u00a0/g, ' ');
  // Browsers use a final BR as the caret placeholder in an empty cell.
  if (!external && cell.lastChild?.localName === 'br') result = result.slice(0, -1);
  if (external && !result.trim()) return '';
  return result;
}

export function htmlGrid(html) {
  if (!/<table[\s>]/i.test(html)) return null;
  const template = document.createElement('template');
  template.innerHTML = html;
  const table = template.content.querySelector('table');
  if (!table?.rows.length) return null;
  const count = table.rows.length;
  checkSize(count, 1);
  const values = Array.from({length:count}, () => []);
  let width = 0, r = 0;
  for (const row of table.rows) {
    let c = 0;
    for (const cell of row.cells) {
      while (values[r][c] !== undefined) c++;
      const across = cell.colSpan || 1;
      const down = Math.min(count - r, cell.rowSpan || count);
      width = Math.max(width, c + across);
      checkSize(count, width);
      for (let y = r; y < r + down; y++) {
        for (let x = c; x < c + across; x++) values[y][x] = '';
      }
      values[r][c] = cellText(cell, true);
      c += across;
    }
    r++;
  }
  if (!width) return null;
  for (const row of values) for (let c = 0; c < width; c++) row[c] ??= '';
  return {values, header: !!table.rows[0].querySelector('th')};
}

export function readGrid(clipboard, inCell = false) {
  const html = clipboard.getData('text/html') || '';
  const text = clipboard.getData('text/plain') || '';
  const grid = htmlGrid(html);
  if (grid) return grid;
  // Leave ordinary multiline prose alone, also when it ends with a line break
  // or has a tab somewhere. Every spreadsheet row with two or more cells has a
  // tab, and spreadsheets offer a single column as HTML. Within an existing
  // grid, pasted lines are rows.
  const rows = text.replace(/"(?:[^"]|"")*"/g, '').split(/[\r\n]+/).filter(Boolean);
  if ((rows.length && rows.every(row => row.includes('\t'))) || (inCell && /[\t\r\n]/.test(text))) {
    return {values:parseTSV(text),header:false};
  }
  return null;
}
