import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
const source = new URL(existsSync(new URL('../js', import.meta.url)) ? '../js/' : '../dist/js/', import.meta.url);
const {parseTSV, asTSV, asTableHTML, readGrid, checkSize, maxTableCells} = await import(new URL('table_clipboard.js', source));

test('Excel text round trips quoted tabs, quotes, accented text, blank cells and in-cell newlines', () => {
  const values = [['Tên','Mã','Ghi chú'],['Trạm 1','001','"A"\nB\tC'],['','24.7',''],['','','']];
  const tsv = asTSV(values);
  assert.equal(tsv,'Tên\tMã\tGhi chú\r\nTrạm 1\t001\t"""A""\nB\tC"\r\n\t24.7\t\r\n\t\t\r\n');
  assert.deepEqual(parseTSV(tsv),values);
  assert.deepEqual(parseTSV(tsv.replaceAll('\r\n','\n')),values);
  assert.deepEqual(parseTSV('a\tb\tc\n\td'),[['a','b','c'],['','d','']]);
});

test('spreadsheet HTML is escaped and preserves multiline cells and numeric IDs', () => {
  const html = asTableHTML([['A&B','Mã'],['<img src=x>\nx','001'],['=1+1','2.5']],true);
  assert.match(html,/<th [^>]*>A&amp;B<\/th>/);
  assert.match(html,/&lt;img src=x&gt;<br style="mso-data-placement:same-cell">x/);
  assert.equal((html.match(/mso-number-format/g) || []).length,2);
  assert.doesNotMatch(html,/<img/);
});

test('clipboard detection leaves prose and web links alone, accepts rows of cells', () => {
  const read = (data,inside=false) => readGrid({getData: t=>t==='text/plain'?data:''},inside)?.values;
  assert.equal(read('Đoạn 1\nĐoạn 2'),undefined);
  assert.equal(read('https://example.org',true),undefined);
  assert.equal(read('a\nb\n'),undefined);
  assert.equal(read('Đoạn 1\r\n\r\nĐoạn 2\r\n'),undefined);
  assert.equal(read('Tên:\tHùng\r\nMột đoạn văn thường\r\n'),undefined);
  assert.deepEqual(read('a\tb\r\n"c\nd"\te\r\n'),[['a','b'],['c\nd','e']]);
  assert.deepEqual(read('a\nb',true),[['a'],['b']]);
  assert.deepEqual(read('a\tb\t'),[['a','b','']]);
});

test('oversized and sparse ranges fail before padding or modifying the table', () => {
  assert.doesNotThrow(()=>checkSize(100,maxTableCells/100));
  assert.throws(()=>checkSize(100,maxTableCells/100+1),RangeError);
  assert.throws(()=>parseTSV('\t'.repeat(250) + '\n'.repeat(100)),RangeError);
});
