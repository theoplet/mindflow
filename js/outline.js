import { cellBorder } from './table_clipboard.js';
import { styleOf } from './document_paste.js';
import { formulaMarkup, loadFormulaFonts, restoreFormulas } from './formula_clipboard.js';
import { makeDrawingImage } from './drawing_svg.js';
import { branchPictureHTML, branchPictures } from './editor_image_clipboard.js';
import { listPrefix } from './list_lines.js';
import { shareBranch, sharedBranch } from './branch_clipboard.js';
import { escapeNodeText, generateId, paperColor, showToast } from './utils.js';

const BULLET = /^(?:[\u2022\u25cf\u25cb\u25aa\u25e6\uf0b7\uf0a7\u00b7*-]|\(?\d+(?:\.\d+)*[.)]|[a-zA-Z][.)])\s+/;
const normalizeLines = s => s.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
const leading = line => line.match(/^[ \t]*/)[0].replaceAll('\t','    ').length;

// Map distinct indentation stops to consecutive ancestors. A document copied
// halfway down an outline can start with any amount of indentation.
function levels(lines) {
  const stops = [], result = [];
  for (const [indent,label] of lines) {
    const text = label.trim();
    if (!text) continue;
    while (stops.length && stops.at(-1) > indent + .1) stops.pop();
    if (!stops.length || stops.at(-1) < indent - .1) stops.push(indent);
    if (result.length >= 2000 || stops.length > 64) throw new RangeError('Outline too large');
    result.push({depth:stops.length-1,text});
  }
  return result;
}

export function plainOutline(plain) {
  return levels(normalizeLines(plain).split('\n').map(line=>[
    leading(line),line.trim().replace(BULLET,'')
  ]));
}

function points(raw) {
  const match = raw?.match(/([\d.]+)(pt|in|cm|mm|px|em|rem)?/i);
  return match ? Number(match[1]) * ({in:72,cm:72/2.54,mm:72/25.4,px:.75,em:12,rem:12}[match[2]?.toLowerCase()] || 1) : 0;
}

export function parseOutline(plain,html='') {
  const fallback = plainOutline(plain);
  if (!/<(?:li|p|h[1-6]|div)\b/i.test(html)) return fallback;
  const template = document.createElement('template');
  template.innerHTML = html;
  const doc = template.content;
  restoreFormulas(doc);
  const own = !!doc.querySelector('[data-mf-branch]');
  // An outline holds text only, but a node with just a picture keeps its place.
  if (own) doc.querySelectorAll('img').forEach(image => image.replaceWith(image.alt || '▧'));
  doc.querySelectorAll('script,style,iframe,object,template,[style*="mso-list:Ignore" i],[style*="mso-list: Ignore" i]').forEach(el=>el.remove());
  const lines = [];
  for (const el of doc.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,div')) {
    if (el.closest('table') || el.matches('div,li') && el.querySelector(':scope > :is(p,h1,h2,h3,h4,h5,h6,div)')) continue;
    const copy = el.cloneNode(true);
    copy.querySelectorAll('ul,ol').forEach(child=>child.remove());
    copy.querySelectorAll('br').forEach(br=>br.replaceWith('\n'));
    const css = el.getAttribute('style') || '';
    const level = css.match(/mso-list\s*:[^;]*?\blevel(\d+)/i);
    let lists=0;
    for(let parent=el.parentElement;parent;parent=parent.parentElement) {
      if(parent.matches('ul,ol,blockquote')) lists++;
    }
    const heading = el.localName.match(/^h([1-6])$/);
    const hanging = own ? parseFloat(el.style.textIndent) || 0 : 0;
    const margin = hanging + points(el.style.marginLeft || el.style.marginInlineStart || el.style.paddingLeft || el.style.textIndent);
    const base = level ? Number(level[1])*36 : heading ? (Number(heading[1])-1)*36 : lists ? lists*36 : margin;
    for (const line of normalizeLines(copy.textContent).split('\n')) {
      if (!line.trim()) continue;
      lines.push([base || (leading(line)*9),line.trim().replace(BULLET,'')]);
    }
  }
  const parsed=levels(lines);
  return parsed.length && (parsed.some(l=>l.depth) || !fallback.some(l=>l.depth) && parsed.length>=fallback.length) ? parsed : fallback;
}

export function outlineFormats(rows,token) {
  const html=rows.map(row=>row.html ||
    '<p style="margin:0 0 0 '+(36*row.depth)+'pt">'+escapeNodeText(row.text)+'</p>').join('');
  return {
    'text/plain':rows.map(({depth,text})=>'\t'.repeat(depth)+text).join('\r\n'),
    'text/html':'<div data-mf-branch="'+token+'">'+html+'</div>'
  };
}

// One history entry, even when a Word outline has multiple top-level headings.
export function insertOutline(map, target, rows) {
  if (!target || !rows.length) return;
  const parents=[target];
  for (const {text,depth} of rows) {
    const child=map.createNode(escapeNodeText(text));
    parents[depth].children.push(child);
    map.nodeMap.set(child.id,child);
    parents.length=depth+1;
    parents.push(child);
  }
  target.collapsed=false;
  map.emit('structureChanged',{root:map.root,roots:map.roots});
}

const pageWidth = 468; // Between the margins of a Letter page, in points.
let textRuler;

function textWidth(text) {
  textRuler ??= document.createElement('canvas').getContext('2d');
  textRuler.font = '11px Arial'; // As many points in 11 pt text.
  return Math.round(textRuler.measureText(text.replace(/\s/g,'\u00a0')).width * 10) / 10;
}

// White text for a dark map cannot be read on paper.
function readableColor(style) {
  const color = paperColor(style.color);
  return color && (paperColor(style.backgroundColor) || !/^#[ef].[ef].[ef].$/.test(color)) ? color : null;
}

// Text is kept as runs of {text, style}, {html} for formulas and pictures, or
// {end} for the end of a line.
function runHTML({html,text,style}) {
  if (html) return html;
  const css = [];
  const add = (name,value) => { if (value) css.push(name+':'+value); };
  add('font-weight',style.bold && 'bold');
  add('font-style',style.italic && 'italic');
  add('text-decoration',[style.underline && 'underline',style.strike && 'line-through'].filter(Boolean).join(' '));
  add('vertical-align',style.shift);
  add('color',readableColor(style) || style.href && '#1155cc');
  add('background-color',paperColor(style.backgroundColor));
  const size = /^([\d.]+)px$/.exec(style.fontSize || '');
  add('font-size',size && Math.round(size[1] * 7.5) / 10+'pt');
  add('font-family',style.fontFamily?.replace(/["<>;]/g,"'"));
  const content = escapeNodeText(text.replaceAll('&','&amp;')).replace(/ {2}/g,' \u00a0');
  const attribute = css.length ? ' style="'+css.join(';')+'"' : '';
  if (style.href) return '<a href="'+style.href.replaceAll('&','&amp;').replaceAll('"','%22')+'"'+attribute+'>'+content+'</a>';
  return attribute ? '<span'+attribute+'>'+content+'</span>' : content;
}

const blankRun = run => run.text !== undefined && !run.text.trim();

// Remove a number of characters from the start of a line.
function dropStart(runs, count) {
  const result = [];
  for (const run of runs) {
    if (run.text === undefined || !count) { result.push(run); continue; }
    const cut = Math.min(count,run.text.length);
    count -= cut;
    if (cut < run.text.length) result.push({...run,text:run.text.slice(cut)});
  }
  return result;
}

// Lists are typed text. Each item becomes a paragraph of its own, because only
// a paragraph can indent its wrapped lines to the text after the bullet.
function paragraphs(runs, indent, align) {
  const alignment = align && align !== 'left' ? ';text-align:'+align : '';
  const lines = [[]];
  for (const run of runs) {
    if (run.end) lines.push([]);
    else lines.at(-1).push(run);
  }
  const blank = line => line.every(blankRun);
  // An adjacent display equation or table already supplies a line break.
  if (lines.length > 1 && blank(lines[0])) lines.shift();
  if (lines.length > 1 && blank(lines.at(-1))) lines.pop();
  if (lines.length === 1 && blank(lines[0])) return [];
  const result = [];
  let plain = [];
  const finish = () => {
    if (plain.length) result.push('<p style="margin:0 0 0 '+indent+'pt'+alignment+'">'+(plain.join('<br>') || '&nbsp;')+'</p>');
    plain = [];
  };
  for (const line of lines) {
    const text = line.map(run => run.text ?? '\ufffc').join('');
    const prefix = listPrefix.exec(text)?.[0];
    if (!prefix) { plain.push(blank(line) ? '' : line.map(runHTML).join('').trim()); continue; }
    finish();
    const marker = prefix.trimStart(), hanging = textWidth(marker);
    const space = prefix.slice(0,-marker.length);
    const left = Math.round((indent + textWidth(space) + hanging) * 10) / 10;
    result.push('<p style="margin:0 0 0 '+left+'pt;text-indent:-'+hanging+'pt'+alignment+'">'+
      dropStart(line,space.length).map(runHTML).join('')+'</p>');
  }
  finish();
  return result;
}

// Build Word paragraphs and tables from the rendered node, never from live
// canvas elements. A collapsed descendant need not have a DOM element.
function wordBlocks(root, depth, copying, style, align, room = pageWidth - 36 * depth, inCell = false) {
  const indent = 36 * depth;
  const blocks = [], plain = [];
  let line = [];
  function flush(align) {
    blocks.push(...paragraphs(line, indent, align));
    line = [];
    plain.push(' ');
  }
  function text(value, style) {
    value.split(/\r\n?|\n/).forEach((part,i) => {
      if (i) line.push({end:true});
      if (part) line.push({text:part,style});
    });
    plain.push(value);
  }

  function table(el, style, align) {
    flush(align); // A table cannot be nested inside a paragraph in clipboard HTML.
    const rows = [];
    // Google Docs squeezes a table without a width, and moves the text of every
    // cell by the table's margin, out of a narrow cell. So only Word gets that.
    const columns = Math.max(1, ...[...el.rows].map(row => row.cells.length));
    const width = inCell ? 0 : Math.round(Math.min(room, parseFloat(el.style.width) * .75 || room));
    const cellRoom = Math.max(18, (width || room) / columns - 12); // Without the padding.
    for (const row of el.rows) {
      const cells = [], values = [];
      for (const cell of row.cells) {
        const tag = cell.localName === 'th' ? 'th' : 'td';
        const align = cell.style.textAlign || 'left';
        const content = wordBlocks(cell, 0, copying, styleOf(cell,style), align, cellRoom, true);
        cells.push('<'+tag+' style="border:'+cellBorder+';padding:3pt 6pt;vertical-align:top'+
          (width ? ';width:'+width / columns+'pt' : '')+
          ';text-align:'+align+'">'+
          (content.html || '&nbsp;')+'</'+tag+'>');
        values.push(content.text);
      }
      if (rows.length) plain.push(' ; ');
      plain.push(values.join(' | '));
      rows.push('<tr>'+cells.join('')+'</tr>');
    }
    const name = 'mf-indent-'+depth;
    if (indent) blocks.push('<!--[if gte mso 9]><style>table.'+name+'{margin-left:'+indent+'pt}</style><![endif]-->');
    blocks.push('<table class="'+name+'" border="1" cellspacing="0"'+(width ? ' width="'+Math.round(width / .75)+'"' : '')+
      ' style="border-collapse:collapse'+(width ? ';width:'+width+'pt' : '')+'">'+
      (width ? '<colgroup>'+('<col width="'+Math.round(width / .75 / columns)+'">').repeat(columns)+'</colgroup>' : '')+
      '<tbody>'+rows.join('')+'</tbody></table>');
    plain.push(' ');
  }

  function formula(el, style, align) {
    // Word gets an equation, others a picture. Keep TeX for plain text.
    const size = /^([\d.]+)px$/.exec(style.fontSize || '');
    const {html,tex,display} = formulaMarkup(el, {asLatex:copying.latex, color:readableColor({color:style.color}) || undefined,
      size:size ? size[1] * 16 / 14 : undefined});
    if (display) flush(align);
    if (html) { line.push({html}); plain.push(tex); }
    else text(tex, style);
    if (display) flush(align);
  }

  function visit(node, style, align) {
    if (node.nodeType === 3) return text(node.data, style);
    if (node.nodeType !== 1 || node.matches('script,style,template,iframe,object')) return;
    if (node.matches('.katex-rendered')) return formula(node, style, align);
    if (node.localName === 'table') return table(node, style, align);
    if (node.localName === 'img') {
      const html = branchPictureHTML(node, copying.pictures, room / .75);
      if (!html) return text(node.alt || '▧', style);
      line.push({html});
      plain.push(node.alt || '▧');
      return;
    }
    if (node.localName === 'br') {
      line.push({end:true});
      plain.push(' ');
      return;
    }
    const block = node.matches('div,p,li') || node.style.display === 'block';
    if (block) flush(align);
    const next = styleOf(node,style), own = block && node.style.textAlign || align;
    for (const child of node.childNodes) visit(child, next, own);
    if (block) flush(own);
  }
  for (const child of root.childNodes) visit(child, style, align);
  flush(align);
  return {html:blocks.join(''), text:plain.join('').replace(/\s+/g,' ').trim()};
}

// The text of a node between its attached pictures and its drawing, as in the editor.
function nodeContent(app,node) {
  const temp = document.createElement('template');
  temp.innerHTML = app.citations?.render(node) ?? app.renderer.formatNodeText(node.text);
  const attached = document.createElement('div');
  for (const item of node.images || (node.image ? [node.image] : [])) {
    const src = typeof item === 'string' ? item : item?.src;
    if (!src) continue;
    const image = document.createElement('img');
    image.src = src;
    image.style.width = (Number(item.width) || 160)+'px';
    attached.append(image);
  }
  if (attached.firstChild) temp.content.prepend(attached);
  if (node.drawing?.length) {
    const drawing = document.createElement('div');
    drawing.append(makeDrawingImage(node.drawing));
    temp.content.append(drawing);
  }
  return temp.content;
}

function branchRow({node,depth,content:source},copying) {
  // The format of the whole node, unless it is the default.
  const style = {own:true, bold:node.fontWeight === 'bold', italic:node.fontStyle === 'italic',
    underline:/underline/.test(node.textDecoration), strike:/line-through/.test(node.textDecoration), color:node.textColor,
    backgroundColor:node.highlightColor, fontFamily:node.fontFamily,
    fontSize:node.fontSize && Number(node.fontSize) !== 14 ? parseFloat(node.fontSize)+'px' : undefined};
  const content = wordBlocks(source,depth,copying,style,node.textAlign || 'left');
  return {depth, html:content.html, text:content.text || node.icon || '–'};
}

// Some browsers disable execCommand on menu/touch actions. Try both MIME
// types together before falling back to a plain outline.
async function writeSystemClipboard(data) {
  if (navigator.clipboard?.write && typeof ClipboardItem === 'function') {
    try {
      const item = new ClipboardItem(Object.fromEntries(Object.entries(data)
        .map(([type,value]) => [type,new Blob([value],{type})])));
      await navigator.clipboard.write([item]);
      return 'rich';
    } catch { /* A browser may allow only text. */ }
  }
  try {
    await navigator.clipboard.writeText(data['text/plain']);
    return 'plain';
  } catch {
    return 'internal';
  }
}

export function initOutline(app) {
  loadFormulaFonts();
  let last;
  const t = key=>app.i18n.t('outline.'+key);
  const write = (event,data)=>{
    if (!event?.clipboardData) return false;
    for (const [type,value] of Object.entries(data)) event.clipboardData.setData(type,value);
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  };
  function copy(nodes,event) {
    const items=[];
    function visit(item,depth) {
      items.push({node:item,depth,content:nodeContent(app,item)});
      app.childrenByHeight(item).forEach(child=>visit(child,depth+1));
    }
    for (const node of nodes) visit(node,0);
    const pictures=branchPictures(items.flatMap(item=>[...item.content.querySelectorAll('img')]));
    if (!(pictures instanceof Promise)) return copyRows(items,pictures,event);
    // A copy event ends before they load, so start a copy of our own then.
    event?.preventDefault();
    event?.stopImmediatePropagation();
    const branch=app.clipboard;
    return pictures.then(loaded=>app.clipboard===branch ? copyRows(items,loaded) : undefined);
  }
  function copyRows(items,pictures,event) {
    const copying={pictures,latex:app.formulasAsLatex()};
    const rows=items.map(item=>branchRow(item,copying));
    const token=generateId();
    const data=outlineFormats(rows,token);
    last={token,plain:normalizeLines(data['text/plain']),branch:app.clipboard,copiedAt:Date.now()};
    shareBranch({token,branch:last.branch,copiedAt:last.copiedAt});
    const remember = () => app.clipboardActions.remember({plain:data['text/plain'],html:data['text/html']});
    const branches = items.filter(item=>!item.depth).length;
    const copied = () => showToast(branches>1 ? app.i18n.t('toast.copiedGroup').replace('{count}',branches) : app.i18n.t('toast.copied'),'success',2000);
    if (write(event,data)) { remember(); return copied(); }
    let ok=false;
    const onCopy=e=>{ ok=write(e,data); };
    window.addEventListener('copy',onCopy,true);
    try { document.execCommand('copy'); } catch {}
    finally { window.removeEventListener('copy',onCopy,true); }
    remember();
    if (ok) return copied();
    return writeSystemClipboard(data).then(result => {
      if (result === 'rich' || result === 'plain' && !/<(?:table|math)\b/.test(data['text/html'])) copied();
      else showToast(t(result),'info');
    });
  }
  function paste(target,plain,html,external=false) {
    if (!target || !plain.trim() && !html) return false;
    if (!external && (app.pendingBranchCut || last && app.clipboard===last.branch &&
      (html.includes('data-mf-branch="'+last.token+'"') || !html && normalizeLines(plain)===last.plain))) {
      app.pasteBranch();
      return true;
    }
    if (!external && /data-mf-branch="/.test(html)) {
      pasteShared(target,plain,html);
      return true;
    }
    return pasteText(target,plain,html);
  }
  // A branch copied in another tab. The clipboard only holds its version for documents.
  async function pasteShared(target,plain,html) {
    const map=app.mindmap, mapId=app.currentMapId;
    const shared=await sharedBranch();
    if (app.mindmap!==map || app.currentMapId!==mapId || map.findNode(target.id)!==target) return;
    if (shared && html.includes('data-mf-branch="'+shared.token+'"')) app.pasteCopiedBranch(target,shared.branch);
    else if (pasteText(target,plain,html)) showToast(t('textOnly'),'info',9000);
  }
  // The menu pastes the last copied branch, whichever tab it was copied in.
  async function pasteLast(target) {
    if (app.pendingBranchCut) return app.pasteBranch();
    const map=app.mindmap, mapId=app.currentMapId;
    const shared=await sharedBranch();
    if (app.mindmap!==map || app.currentMapId!==mapId || !target || map.findNode(target.id)!==target) return;
    const mine=app.clipboard && last?.branch===app.clipboard ? last.copiedAt : 0;
    const branch=shared && shared.copiedAt>mine ? shared.branch : app.clipboard;
    if (branch) app.pasteCopiedBranch(target,branch);
    else showToast(app.i18n.t('clipboard.empty'),'info',2500);
  }
  function pasteText(target,plain,html) {
    try {
      const rows=parseOutline(plain,html);
      if (!rows.length) return false;
      insertOutline(app.mindmap,target,rows);
      showToast(t('pasted')+' · '+rows.length,'success');
    } catch(error) {
      if (!(error instanceof RangeError)) throw error;
      showToast(t('tooLarge'),'error');
    }
    return true;
  }
  document.addEventListener('copy',event=>{
    if (event.defaultPrevented || !getSelection().isCollapsed || event.target.closest?.('input,textarea,select,[contenteditable=true],dialog,#right-editor-panel')) return;
    app.copySelectedBranch(event);
  });
  async function read(target) {
    const map=app.mindmap;
    let html='',plain='';
    try {
      if (navigator.clipboard?.read) {
        const [item]=await navigator.clipboard.read();
        if (item.types.includes('text/html')) html=await (await item.getType('text/html')).text();
        if (item.types.includes('text/plain')) plain=await (await item.getType('text/plain')).text();
      } else plain=await navigator.clipboard.readText();
    } catch { return showToast(t('manual'),'info'); }
    if (app.mindmap===map && map.findNode(target.id)===target && !paste(target,plain,html,true)) showToast(t('manual'),'info');
  }
  return {copy,paste,pasteLast,read};
}
