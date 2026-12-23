// A single RGB page, sized to the map aspect ratio. Keep text and thin
// formula strokes lossless where possible; no uploads or external PDF service.
// The page is a picture, so each link is a clickable area laid over it. Links
// are {url, x, y, width, height} in fractions of the page from its top left.
export function imagePDF(width, height, data, filter, links = []) {
  if (![width,height].every(v => Number.isSafeInteger(v) && v > 0)
      || !data?.size || !['FlateDecode','DCTDecode'].includes(filter)) {
    throw new Error('Invalid PDF image');
  }
  const scale = Math.min(0.75, 14400 / Math.max(width, height));
  const w = +(width * scale).toFixed(3);
  const h = +(height * scale).toFixed(3);
  const draw = 'q\n' + w + ' 0 0 ' + h + ' 0 0 cm\n/Map Do\nQ\n';
  const annotations = links.map(link => {
    const rect = [link.x * w, (1 - link.y - link.height) * h, (link.x + link.width) * w, (1 - link.y) * h];
    const url = new URL(link.url).href.replace(/[\\()]/g, '\\$&'); // URL.href is ASCII
    return `<< /Type /Annot /Subtype /Link /Rect [${rect.map(v => v.toFixed(3)).join(' ')}] /Border [0 0 0] /F 4 /A << /S /URI /URI (${url}) >> >>`;
  });
  const annots = annotations.length ? ` /Annots [${annotations.map((_, i) => `${i + 6} 0 R`).join(' ')}]` : '';
  const chunks = [];
  const offsets = ['0000000000 65535 f '];
  let size = 0;
  function append(blob) {
    chunks.push(blob);
    size += typeof blob === 'string' ? blob.length : blob.size; // strings below are ASCII only
  }
  function object(...parts) {
    const index = offsets.length;
    offsets.push(String(size).padStart(10, '0') + ' 00000 n ');
    append(index + ' 0 obj\n');
    parts.forEach(append);
    append('\nendobj\n');
  }
  append('%PDF-1.4\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Map 4 0 R >> >> /Contents 5 0 R${annots} >>`);
  object(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${filter} /Length ${data.size} >>\nstream\n`,
    data, '\nendstream');
  object(`<< /Length ${draw.length} >>\nstream\n${draw}endstream`);
  annotations.forEach(annotation => object(annotation));
  const xref = size;
  append(`xref\n0 ${offsets.length}\n${offsets.join('\n')}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, {type:'application/pdf'});
}

export function encodeCanvas(canvas, type, quality) {
  return new Promise((resolve,reject) => canvas.toBlob(
    blob => blob?.size && blob.type === type ? resolve(blob) : reject(new Error('Image encoding failed')), type, quality));
}

export async function canvasPDF(canvas, links) {
  const {width, height} = canvas;
  if (typeof CompressionStream !== 'function') {
    return imagePDF(width, height, await encodeCanvas(canvas, 'image/jpeg', 0.96), 'DCTDecode', links);
  }
  const ctx = canvas.getContext('2d');
  // Bounded strips keep the temporary allocations small on phones and tablets.
  let y = 0;
  const rows = new ReadableStream({
    pull(controller) {
      if (y === height) return controller.close();
      const count = Math.min(64, height - y);
      const rgba = ctx.getImageData(0, y, width, count).data;
      const rgb = new Uint8Array(width * count * 3);
      for (let i = 0, j = 0; i < rgba.length; i += 4) {
        rgb[j++] = rgba[i];
        rgb[j++] = rgba[i + 1];
        rgb[j++] = rgba[i + 2];
      }
      controller.enqueue(rgb);
      y += count;
    }
  });
  const compressed = rows.pipeThrough(new CompressionStream('deflate'));
  return imagePDF(width, height, await new Response(compressed).blob(), 'FlateDecode', links);
}
