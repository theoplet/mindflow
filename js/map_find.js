const id = key => document.getElementById(key);
const fold = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('đ','d').replace(/\s+/g,' ');

// Use text offsets instead of wrapping substrings in the live document.
// A result may span bold text, a link and ordinary text in one paragraph.
function buildIndex(root) {
  const pieces=[];
  let text='';
  function visit(node) {
    if (node.nodeType === 3) {
      pieces.push({node,offset:text.length});
      text+=node.data;
      return;
    }
    if (node.nodeType!==1 && node.nodeType!==11) return;
    if (node.matches?.('.katex-mathml,script,style,.img-resize-handle')) return;
    for (const child of node.childNodes) visit(child);
    if (node.matches?.('br,div,p,li,td,th')) text+='\n';
  }
  visit(root);
  let normalized='';
  const map=[];
  for (let i=0;i<text.length;i++) {
    const token=fold(text[i]);
    if (!token || token===' ' && normalized.endsWith(' ')) continue;
    normalized+=token;
    map.push(i);
  }
  return {normalized,range(start,length) {
    const a=map[start], b=map[start+length-1];
    const first=pieces.find(p=>p.offset+p.node.length>a);
    const last=pieces.find(p=>p.offset+p.node.length>b);
    if (!first || !last) return null;
    const r=document.createRange();
    r.setStart(first.node, Math.max(0,a-first.offset));
    r.setEnd(last.node, Math.max(0,b-last.offset+1));
    return r;
  }};
}

// Show a node by opening its path. Returns a function that puts back every
// value, so visibility never reaches the saved map, undo history or autosave.
export function unfold(path,target) {
  const undo=[];
  for (const node of [...path,target]) {
    for (const key of node===target ? ['hidden'] : ['hidden','collapsed']) {
      if (!node[key]) continue;
      const old=node[key];
      undo.push(()=>{node[key]=old;});
      node[key]=false;
    }
  }
  return ()=>undo.forEach(fn=>fn());
}

export function initFind(app) {
  const box=id('map-find'), button=id('btn-find'), field=id('find-query');
  const next=id('find-next'), prev=id('find-prev'), count=id('find-count');
  let matches=[], index=-1, owner, query='', marked, jump=false, previousFocus;
  let cache=new WeakMap();
  function clear() {
    marked?.classList.remove('find-current');
    marked=null;
    globalThis.CSS?.highlights?.delete('mf-found');
  }
  function close() {
    if (box.hidden) return;
    box.hidden=true;
    button.setAttribute('aria-expanded','false');
    clear();
    matches=[]; index=-1; query='';
    cache=new WeakMap();
    if (previousFocus?.isConnected && previousFocus.closest('#right-editor-panel.open')) previousFocus.focus({preventScroll:true});
    app.renderMap();
  }
  function step(by=0) {
    if (matches.length) index=(index+by+matches.length)%matches.length;
    count.textContent=(index+1)+' / '+matches.length;
    prev.disabled=next.disabled=!matches.length;
    jump=true;
    app.renderMap();
  }
  function search(rebuild=true) {
    // Cache strings only while typing. Any map edit may affect citations
    // even when their host node's own text has not changed.
    if (rebuild || owner!==app.mindmap) cache=new WeakMap();
    query=fold(field.value.trim());
    matches=[];
    owner=app.mindmap;
    const doc=document.createElement('template');
    function visit(node,path) {
      if (!cache.has(node)) {
        doc.innerHTML=app.citations.render(node);
        cache.set(node,buildIndex(doc.content).normalized);
      }
      const normalized=cache.get(node);
      let offset=0;
      while ((offset=normalized.indexOf(query,offset))!==-1) {
        matches.push({node,path,offset});
        offset+=query.length;
      }
      const childrenPath=path.concat(node);
      for (const child of app.childrenByHeight(node)) visit(child,childrenPath);
    }
    if (query) app.rootsByHeight().forEach(root=>visit(root,[]));
    index=matches.length ? 0 : -1;
    step();
  }
  function open() {
    app.citedBy?.close();
    if (box.hidden) previousFocus=document.activeElement;
    box.hidden=false;
    button.setAttribute('aria-expanded','true');
    field.focus({preventScroll:true});
    field.select();
    search();
  }
  button.onclick=()=>box.hidden ? open() : close();
  id('find-close').onclick=close;
  next.onclick=()=>step(1);
  prev.onclick=()=>step(-1);
  field.addEventListener('input',()=>search(false));
  document.addEventListener('keydown',event=>{
    if (event.isComposing || event.target.closest('dialog')) return;
    const shortcut=(event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase()==='f';
    if (shortcut) open();
    else if (!box.hidden && event.key==='Escape') close();
    else if (!box.hidden && event.key==='Enter' && event.target===field) step(event.shiftKey ? -1 : 1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  },true);
  // Unfold the current path just for rendering.
  function reveal() {
    if (box.hidden) return;
    if (owner!==app.mindmap || matches[index] && owner.findNode(matches[index].node.id)!==matches[index].node) {
      search();
    }
    const hit=matches[index];
    if (!hit) return;
    return unfold(hit.path,hit.node);
  }
  function paint() {
    clear();
    const hit=matches[index];
    if (!hit) return;
    marked=app.renderer.nodeElements.get(hit.node.id);
    if (!marked) return;
    marked.classList.add('find-current');
    const range=buildIndex(marked.querySelector('.node-text')).range(hit.offset,query.length);
    if (range && globalThis.CSS?.highlights && window.Highlight) CSS.highlights.set('mf-found',new Highlight(range));
    if (!jump) return;
    jump=false;
    const card=app.lastLayoutData?.find(item=>item.id===hit.node.id);
    if (!card) return;
    const rect=range?.getBoundingClientRect(), bounds=marked.getBoundingClientRect();
    const canvas=app.canvas, scale=canvas.scale;
    const x=card.x+(rect?.width ? (rect.left+rect.width/2-bounds.left)/scale : card.width/2);
    const y=card.y+(rect?.height ? (rect.top+rect.height/2-bounds.top)/scale : card.height/2);
    const drawer=id('right-editor-panel');
    const side=drawer.classList.contains('open') && getComputedStyle(drawer).visibility!=='hidden' ? drawer.offsetWidth : 0;
    canvas.centerOnPoint(x+side/(2*scale),y,false);
  }
  return {close,paint,reveal,search};
}
