import { cellBorder } from './table_clipboard.js';
import { escapeNodeText, generateId, showToast } from './utils.js';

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
    const margin = points(el.style.marginLeft || el.style.marginInlineStart || el.style.paddingLeft || el.style.textIndent);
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

// Build Word paragraphs and tables from the rendered node, never from live
// canvas elements. A collapsed descendant need not have a DOM element.
function wordBlocks(root, depth) {
  const indent = 36 * depth + 'pt';
  const blocks = [], plain = [];
  let line = '';
  function flush() {
    // An adjacent display equation or table already supplies a line break.
    line = line.trim().replace(/^<br>|<br>$/g,'');
    if (line) blocks.push('<p style="margin:0 0 0 '+indent+'">'+line+'</p>');
    line = '';
    plain.push(' ');
  }
  function text(value) {
    // Values read from text nodes are already decoded.
    line += escapeNodeText(value.replaceAll('&','&amp;'));
    plain.push(value);
  }

  function table(el) {
    flush(); // A table cannot be nested inside a paragraph in clipboard HTML.
    const rows = [];
    for (const row of el.rows) {
      const cells = [], values = [];
      for (const cell of row.cells) {
        const tag = cell.localName === 'th' ? 'th' : 'td';
        const content = wordBlocks(cell, 0);
        cells.push('<'+tag+' style="border:'+cellBorder+';padding:3pt 6pt;vertical-align:top'+
          (cell.style.textAlign ? ';text-align:'+cell.style.textAlign : '')+'">'+
          (content.html || '&nbsp;')+'</'+tag+'>');
        values.push(content.text);
      }
      if (rows.length) plain.push(' ; ');
      plain.push(values.join(' | '));
      rows.push('<tr>'+cells.join('')+'</tr>');
    }
    blocks.push('<table border="1" cellspacing="0" style="border-collapse:collapse;margin-left:'+indent+
      '"><tbody>'+rows.join('')+'</tbody></table>');
    plain.push(' ');
  }

  function formula(el) {
    // KaTeX produces both presentation HTML and MathML for the same equation.
    // Only send the MathML to Word. Keep TeX for plain-text destinations.
    const math = el.querySelector('.katex-mathml math');
    const source = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent || el.textContent;
    if (!math || math.namespaceURI !== 'http://www.w3.org/1998/Math/MathML') return text(source);
    const display = math.getAttribute('display') === 'block';
    if (display) flush();
    math.querySelectorAll('annotation,annotation-xml').forEach(el=>el.remove());
    const semantics = math.querySelector('semantics');
    if (semantics) semantics.replaceWith(...semantics.childNodes);
    line += new XMLSerializer().serializeToString(math);
    plain.push(source);
    if (display) flush();
  }

  function visit(node) {
    if (node.nodeType === 3) return text(node.data);
    if (node.nodeType !== 1 || node.matches('script,style,template,iframe,object')) return;
    if (node.matches('.katex-rendered')) return formula(node);
    if (node.localName === 'table') return table(node);
    if (node.localName === 'img') return text(node.alt || '▧');
    if (node.localName === 'br') {
      line += '<br>';
      plain.push(' ');
      return;
    }
    const block = node.matches('div,p,li');
    if (block) flush();
    for (const child of node.childNodes) visit(child);
    if (block) flush();
  }
  for (const child of root.childNodes) visit(child);
  flush();
  return {html:blocks.join(''), text:plain.join('').replace(/\s+/g,' ').trim()};
}

function branchRow(app,node,depth) {
  const temp = document.createElement('template');
  temp.innerHTML = app.citations?.render(node) ?? app.renderer.formatNodeText(node.text);
  const content = wordBlocks(temp.content,depth);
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
  let last;
  const t = key=>app.i18n.t('outline.'+key);
  const write = (event,data)=>{
    if (!event?.clipboardData) return false;
    for (const [type,value] of Object.entries(data)) event.clipboardData.setData(type,value);
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  };
  function copy(node,event) {
    const rows=[];
    function visit(item,depth) {
      rows.push(branchRow(app,item,depth));
      app.childrenByHeight(item).forEach(child=>visit(child,depth+1));
    }
    visit(node,0);
    const token=generateId();
    const data=outlineFormats(rows,token);
    last={token,plain:normalizeLines(data['text/plain']),branch:app.clipboard};
    const remember = () => app.clipboardActions.remember({plain:data['text/plain'],html:data['text/html']});
    const copied = () => showToast(app.i18n.t('toast.copied'),'success',2000);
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
  return {copy,paste,read};
}
