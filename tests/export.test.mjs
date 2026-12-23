import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
const root = new URL(existsSync(new URL('../dist/index.html', import.meta.url)) ? '../dist/' : '../', import.meta.url);
const { snapshotBounds, pixelSize } = await import(new URL('js/map_snapshot.js', root));
const { canvasPDF, imagePDF } = await import(new URL('js/pdf.js', root));

test('the export spans fractional, negative and distant node coordinates and protruding labels', () => {
  const bounds = snapshotBounds([{x:-10.25,y:10,width:15,height:30}, {x:1,y:-200.8,width:51.6,height:12}], 24);
  assert.deepEqual(bounds, {x:-35, y:-225, width:112, height:289});
  assert.deepEqual(pixelSize(bounds), {width:224,height:578});
  assert.throws(() => snapshotBounds([]));
  assert.throws(() => snapshotBounds([{x:0,y:0,width:NaN,height:12}]));
});
test('large and narrow maps stay within mobile canvas limits and keep their aspect', () => {
  for (const [width,height] of [[3000,3000],[12000,360],[200,22000]]) {
    const out = pixelSize({width,height});
    assert.ok(out.width <= 4096 && out.height <= 4096 && out.width * out.height <= 12e6);
    assert.ok(Math.abs(out.width / width - out.height / height) <= 1/Math.min(width,height));
  }
});
test('one-page PDF has valid xref offsets and exact image data across multiple row strips', async () => {
  const pdf = await canvasPDF({width:3, height:130, getContext:()=>({
    getImageData(x,y,w,h) {
      assert.ok(h<=64);
      return {data: Uint8Array.from({length:w*h*4}, (_,i)=>[y+Math.floor(i/12),42,222,255][i%4])};
    }
  })});
  assert.equal(pdf.type, 'application/pdf');
  const bytes = Buffer.from(await pdf.arrayBuffer());
  const text = bytes.toString('latin1');
  assert.match(text, /^%PDF-1.4/);
  assert.equal(text.match(/\/Type \/Page\b/g).length, 1);
  const xref = Number(text.match(/startxref\n(\d+)\n%%EOF/)[1]);
  const table = text.slice(xref).split('\n');
  assert.equal(table[0], 'xref');
  for (let i=1; i<=5; i++) {
    assert.ok(text.startsWith(i+' 0 obj',Number(table[i+2].slice(0,10))));
  }
  const start = text.indexOf('stream\n') + 7;
  const rgb = inflateSync(bytes.subarray(start, text.indexOf('\nendstream',start)));
  assert.equal(rgb.length, 3*130*3);
  for (let i=0; i<rgb.length; i+=3) assert.deepEqual([...rgb.subarray(i,i+3)],[Math.floor(i/9),42,222]);
  assert.throws(() => imagePDF(0,2,new Blob(['a']),'DCTDecode'));
});
test('PDF links are clickable areas over the picture, with escaped addresses and valid offsets', async () => {
  const pdf = imagePDF(400, 200, new Blob(['a']), 'DCTDecode', [
    {url:'https://example.com/a_(b)?q=1#x', x:0.25, y:0.1, width:0.5, height:0.2},
    {url:'https://vi.wikipedia.org/wiki/Điện', x:0, y:0.5, width:1, height:0.5}
  ]);
  const text = Buffer.from(await pdf.arrayBuffer()).toString('latin1');
  assert.match(text, /\/Annots \[6 0 R 7 0 R\]/);
  assert.match(text, /\/Rect \[75\.000 105\.000 225\.000 135\.000\]/); // PDF counts up from the bottom
  assert.ok(text.includes(String.raw`/URI (https://example.com/a_\(b\)?q=1#x)`));
  assert.ok(text.includes('/URI (https://vi.wikipedia.org/wiki/%C4%90i%E1%BB%87n)'));
  const table = text.slice(Number(text.match(/startxref\n(\d+)/)[1])).split('\n');
  for (let i=1; i<=7; i++) assert.ok(text.startsWith(i+' 0 obj', Number(table[i+2].slice(0,10))));
});
