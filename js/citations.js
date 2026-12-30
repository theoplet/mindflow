import { showToast } from './utils.js';
import { safeRichHTML } from './rich_content.js';
import { makeDrawingImage } from './drawing_svg.js';
import { portableTables } from './table_clipboard.js';
import { portableImages, writeEditorClipboardImage } from './editor_image_clipboard.js';

const colors=['#f472b6','#fbbf24','#34d399','#60a5fa','#a78bfa'];
const tintOf=el=>el.dataset.tint==='none' || colors.includes(el.dataset.tint) ? el.dataset.tint : colors[0];
function paintTint(el) {
  const tint=tintOf(el);
  // Snapshots keep classes and inline presentation, but omit data attributes.
  el.classList.toggle('cite-plain',tint==='none');
  el.style.setProperty('--cite-tint',tint==='none' ? 'transparent' : tint);
}
// An inline background never reaches into the paragraphs of a cited node, so each
// stretch of text in and around them carries the highlight itself.
const blocks='div,p,ul,ol,li,h1,h2,h3,h4,h5,h6,blockquote,pre,address,table,hr,.katex-block,span[style*="display: block"]:not(.katex *)';
const media='img,table,svg,.katex-rendered';
export function paintCitedLines(root) {
  const paint=parent=>{
    let run=[];
    const finish=()=>{
      // An empty line has nothing to highlight.
      if (run.some(node=>node.textContent.trim() || node.matches?.(media) || node.querySelector?.(media))) {
        const line=document.createElement('span');
        line.className='cite-line';
        run[0].before(line);
        line.append(...run);
      }
      run=[];
    };
    for (const child of [...parent.childNodes]) {
      const isBlock=child.nodeType===1 && child.matches(blocks);
      if (!isBlock && !child.querySelector?.(blocks)) { run.push(child); continue; }
      finish();
      if (!child.matches('table,hr,.katex-block')) paint(child);
    }
    finish();
  };
  for (const el of topLevel(root)) {
    if (el.classList.contains('cite-lines') || !el.querySelector(blocks)) continue;
    el.classList.add('cite-lines');
    paint(el);
  }
}
const get=id=>document.getElementById(id);
const parentOf=node=>node?.nodeType===1 ? node : node?.parentElement;
const topLevel=root=>[...root.querySelectorAll('span[data-cite]')].filter(el=>!el.parentElement?.closest('[data-cite]'));
export const sourceIds=text=>Array.from((text || '').matchAll(/<span\b[^>]*\bdata-cite="([^"]+)"/gi),m=>m[1]);

export function wouldLoop(map,host,source) {
  const seen=new Set(), stack=[source];
  while (stack.length) {
    const id=stack.pop();
    if (id===host) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...sourceIds(map.findNode(id)?.text));
  }
  return false;
}

function reference(id,tint) {
  const span=document.createElement('span');
  span.className='mf-cite';
  span.dataset.cite=id;
  span.dataset.tint=tint;
  span.contentEditable='false';
  return span;
}

// Only persist a reference. Do not duplicate source images or rendered math
// in a file, editor history or subsequent save.
export function stripCitations(root) {
  for (const el of topLevel(root)) el.replaceWith(reference(el.dataset.cite,tintOf(el)));
}

export function initCitations(app,field,{restoreSelection,setEditorSelection}) {
  const t=key=>app.i18n.t('cite.'+key);
  const drawer=get('right-editor-panel'), picker=get('cite-picker'), tools=get('cite-tools');
  const line=get('cite-line'), palette=get('cite-colors');
  let picking=null, current=null, changes=new Map();
  const seenHTML=new WeakMap();
  const link=(from,to)=>app.mindmap.connections.find(c=>c.fromId===from && c.toId===to);

  function sourceHTML(id,visited,budget) {
    const source=app.mindmap.findNode(id);
    if (!source || visited.has(id) || visited.size>40 || --budget.left<0) return t('missing');
    const wrap=document.createElement('span');
    wrap.className='cite-value';
    for (const key of ['fontFamily','fontWeight','fontStyle','textDecoration','textAlign','color']) {
      const value=key==='color' ? source.textColor : source[key];
      if (value && value!=='inherit') wrap.style[key]=value;
    }
    if (source.fontSize) wrap.style.fontSize=Number(source.fontSize)+'px';
    if (source.icon) wrap.append(source.icon+' ');
    for (const item of source.images?.length ? source.images : source.image ? [source.image] : []) {
      const src=typeof item==='string' ? item : item?.src;
      if (!src) continue;
      const img=document.createElement('img');
      img.src=src;
      img.style.width=(Number(item.width)||160)+'px';
      wrap.append(img);
    }
    const path=new Set(visited);
    path.add(id);
    const temp=document.createElement('template');
    temp.innerHTML=render(source,path,budget);
    // A one-line citation may arrive wrapped in a paragraph by the browser.
    // Keep the formatting, but don't force a line break on either side.
    let parent=temp.content;
    while (parent.childNodes.length===1 && parent.firstChild.matches?.('div,p')) {
      const block=parent.firstChild;
      const span=document.createElement('span');
      span.style.cssText=block.style.cssText;
      span.style.removeProperty('display');
      span.append(...block.childNodes);
      block.replaceWith(span);
      parent=span;
    }
    if (parent.lastChild?.nodeName==='BR' && parent.querySelectorAll('br').length===1 &&
        parent.textContent.trim() && !parent.querySelector('div,p,li,table')) parent.lastChild.remove();
    wrap.append(temp.content);
    if (source.drawing?.length) wrap.append(makeDrawingImage(source.drawing));
    if (!wrap.childNodes.length) wrap.append('…');
    return wrap.outerHTML;
  }

  function fill(el,path,budget) {
    const html=sourceHTML(el.dataset.cite,path,budget);
    el.classList.add('mf-cite');
    el.contentEditable='false';
    paintTint(el);
    if (seenHTML.get(el)!==html) {
      el.classList.remove('cite-lines');
      el.innerHTML=html;
      seenHTML.set(el,html);
    }
  }
  function render(node,path=new Set([node.id]),budget={left:300}) {
    const html=safeRichHTML(app.renderer.formatNodeText(node.text));
    if (!html.includes('data-cite=')) return html;
    const temp=document.createElement('template');
    temp.innerHTML=html;
    for (const el of topLevel(temp.content)) fill(el,path,budget);
    return temp.innerHTML;
  }
  app.renderer.renderCitedText=render;
  function refresh() {
    if (!app.editingRightNodeId) return;
    for (const el of topLevel(field)) fill(el,new Set([app.editingRightNodeId]),{left:300});
    paintCitedLines(field);
  }

  function closeTools() {
    current=null;
    tools.hidden=true;
  }
  function finish(id) {
    if (!picking) return;
    const {range,host,map}=picking;
    if (id && wouldLoop(map,host,id)) return showToast(t('loop'),'info');
    picking=null;
    picker.hidden=true;
    drawer.classList.remove('picking-cite');
    if (host!==app.editingRightNodeId || map!==app.mindmap || !field.contains(range.startContainer)) return;
    field.focus({preventScroll:true});
    if (id && map.findNode(id)) {
      app.saveRightEditorLocalState();
      const el=reference(id,colors[0]);
      fill(el,new Set([host]),{left:300});
      range.collapse(false);
      const anchor=parentOf(range.startContainer)?.closest('a,[data-cite]');
      if (anchor) { range.setStartAfter(anchor); range.collapse(true); }
      range.insertNode(el);
      range.setStartAfter(el);
      range.collapse(true);
      paintCitedLines(field);
      el.scrollIntoView({block:'nearest'});
      app.saveRightEditorLocalState();
    }
    setEditorSelection(range);
  }
  get('right-fmt-cite').onclick=()=>{
    if (!app.editingRightNodeId) return;
    const range=restoreSelection()?.cloneRange() || document.createRange();
    if (!field.contains(range.commonAncestorContainer)) { range.selectNodeContents(field); range.collapse(false); }
    closeTools();
    app.selectRightEditorImage(null);
    picking={range,host:app.editingRightNodeId,map:app.mindmap};
    drawer.classList.add('picking-cite');
    picker.hidden=false;
    field.blur();
  };
  get('cite-cancel').onclick=()=>finish(null);
  function changeColor(color) {
    const {el,host,inEditor}=current;
    if (inEditor) {
      app.saveRightEditorLocalState();
      el.dataset.tint=color;
      paintTint(el);
      app.saveRightEditorLocalState();
    } else {
      const node=app.mindmap.findNode(host);
      const pos=topLevel(el.closest('.node-text')).indexOf(el);
      const temp=document.createElement('template');
      temp.innerHTML=node.text;
      const stored=topLevel(temp.content)[pos];
      if (stored?.dataset.cite===el.dataset.cite) {
        stored.dataset.tint=color;
        app.mindmap.updateNode(host,{text:temp.innerHTML});
      }
    }
    closeTools();
  }
  function showTools(el,event) {
    const inEditor=field.contains(el);
    const host=inEditor ? app.editingRightNodeId : el.closest('.mindmap-node')?.dataset.nodeId;
    if (!host) return;
    const source=el.dataset.cite;
    get('cite-move').hidden=!inEditor;
    current={el,host,inEditor,source,image:event.target.closest('img')};
    line.checked=inEditor && changes.has(source) ? changes.get(source) : !!link(source,host);
    line.disabled=!app.mindmap.findNode(source);
    get('cite-none').setAttribute('aria-pressed',String(tintOf(el)==='none'));
    const labels=t('colors').split('|');
    palette.replaceChildren(...colors.map((color,i)=>{
      const button=document.createElement('button');
      button.type='button';
      button.style.setProperty('--tint',color);
      button.setAttribute('aria-label',labels[i]);
      button.setAttribute('aria-pressed',String(tintOf(el)===color));
      button.title=labels[i];
      button.onclick=()=>changeColor(color);
      return button;
    }));
    tools.hidden=false;
    const vp=window.visualViewport;
    const top=vp?.offsetTop || 0, bottom=top+(vp?.height||innerHeight);
    const rect=el.getBoundingClientRect();
    const x=event.clientX || rect.left, y=event.clientY || rect.bottom;
    tools.style.left=Math.max(8,Math.min(innerWidth-tools.offsetWidth-8,x-24))+'px';
    tools.style.top=Math.max(top+5, y+tools.offsetHeight+16<bottom ? y+10 : Math.min(y-10,bottom-5)-tools.offsetHeight)+'px';
  }

  const applyLine=(source,host,enabled,notify=true)=>{
    const map=app.mindmap, existing=link(source,host);
    if (!map.findNode(source) || !map.findNode(host)) return;
    if (enabled && !existing) return !!map.addConnection(source,host,{citation:true},notify);
    if (!enabled && existing) return map.removeConnection(existing.id,notify);
    return false;
  };
  line.onchange=()=>{
    if (!current) return;
    const {inEditor,source,host}=current;
    if (inEditor) {
      app.saveRightEditorLocalState();
      changes.set(source,line.checked);
      app.saveRightEditorLocalState();
    } else applyLine(source,host,line.checked);
    closeTools();
  };
  get('cite-move').onclick=()=>{
    if (!current?.inEditor) return;
    app.editorMoves.pickCitation(current.el);
    closeTools();
  };
  get('cite-none').onclick=()=>changeColor('none');
  get('cite-close').onclick=closeTools;

  // Copy rendered content, never a reference that would become editable or
  // orphaned in Word. Keep normal browser selection for partial copies.
  function copyDOM(root) {
    const box=document.createElement('div');
    box.append(root);
    box.querySelectorAll('[data-cite],.cite-value,.cite-line').forEach(el=>el.replaceWith(...el.childNodes));
    box.querySelectorAll('[contenteditable]').forEach(el=>el.removeAttribute('contenteditable'));
    portableImages(box);
    portableTables(box);
    return box.innerHTML;
  }
  get('cite-copy').onclick=async()=>{
    if (!current) return;
    const {el,image}=current;
    closeTools();
    try {
      if (image && navigator.clipboard?.write && window.ClipboardItem) await writeEditorClipboardImage(image);
      else {
        const fn=e=>{
          e.clipboardData.setData('text/plain',el.innerText);
          e.clipboardData.setData('text/html',copyDOM(el.cloneNode(true)));
          e.preventDefault(); e.stopImmediatePropagation();
        };
        window.addEventListener('copy',fn,true);
        try { if (!document.execCommand('copy')) throw Error(); }
        finally { window.removeEventListener('copy',fn,true); }
      }
      showToast(t('copied'),'success');
    } catch { showToast(t('fallback'),'info'); }
  };
  document.addEventListener('copy',e=>{
    const sel=getSelection();
    if (!e.clipboardData || !sel.rangeCount || sel.isCollapsed) return;
    const range=sel.getRangeAt(0);
    if (!parentOf(range.startContainer)?.closest('[data-cite]') && !parentOf(range.endContainer)?.closest('[data-cite]')) return;
    e.clipboardData.setData('text/plain',sel.toString());
    e.clipboardData.setData('text/html',copyDOM(range.cloneContents()));
    e.preventDefault(); e.stopImmediatePropagation();
  },true);
  document.addEventListener('pointerdown',e=>{
    if (!tools.hidden && !tools.contains(e.target)) closeTools();
  },true);
  for (const type of ['mousedown','touchstart','touchend','dblclick','contextmenu','dragstart']) {
    document.addEventListener(type,e=>{
      // Touch selection and dragging belong to the editor, including cited text.
      if (type.startsWith('touch') && field.contains(e.target)) return;
      if (type==='dblclick' && field.contains(e.target)) {
        const cite=parentOf(e.target)?.closest('.mf-cite');
        if (cite && !cite.querySelector('img, table, .katex') && /^\S+$/.test(cite.textContent)) {
          // Browsers may expand a word across a non-editable span and
          // select the next punctuation mark instead of the reference.
          closeTools();
          e.preventDefault();
          const range=document.createRange();
          range.selectNodeContents(cite);
          const selection=getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
      const card=parentOf(e.target)?.closest('.mindmap-node');
      if (picking && card && !e.target.closest('.collapse-toggle,.node-visibility-control') ||
          parentOf(e.target)?.closest('.mf-cite') && !tools.contains(e.target)) {
        e.stopPropagation();
        if (type==='dragstart') e.preventDefault();
      }
    },true);
  }
  document.addEventListener('click',event=>{
    const card=event.target.closest('.mindmap-node');
    if (picking && card && !event.target.closest('.collapse-toggle,.node-visibility-control')) {
      event.preventDefault();
      event.stopPropagation();
      finish(card.dataset.nodeId);
      return;
    }
    let el=event.target.closest('.mf-cite');
    if (!el) return;
    event.stopPropagation();
    event.preventDefault();
    if (!getSelection().isCollapsed && !event.target.closest('img') &&
        el.contains(getSelection().anchorNode) && el.contains(getSelection().focusNode)) return;
    while (el.parentElement.closest('.mf-cite')) el=el.parentElement.closest('.mf-cite');
    showTools(el,event);
  },true);
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape' && (!tools.hidden || picking)) {
      e.preventDefault();e.stopImmediatePropagation();
      if (picking) finish(null);
      else closeTools();
    }
  },true);
  for (const type of ['beforeinput','paste','drop']) {
    field.addEventListener(type,e=>{
      const selection=getSelection();
      if (!parentOf(selection.anchorNode)?.closest('[data-cite]') && !e.target.closest('[data-cite]')) return;
      e.preventDefault();e.stopImmediatePropagation();
      showToast(t('protected'),'info');
    },true);
  }
  return {
    render,refresh,
    pending:()=>[...changes],
    restore(entries) { changes=new Map(entries || []); refresh(); },
    reset() {
      changes.clear(); closeTools(); picking=null;
      picker.hidden=true; drawer.classList.remove('picking-cite');
    },
    commit(host) {
      const ids=new Set(topLevel(field).map(el=>el.dataset.cite));
      // The caller publishes text and connections in one undo step.
      let changed=false;
      for (const [source,show] of changes) {
        if (ids.has(source) && applyLine(source,host,show,false)) changed=true;
      }
      return changed;
    }
  };
}
