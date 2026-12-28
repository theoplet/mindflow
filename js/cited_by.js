import { sourceIds } from './citations.js';
import { unfold } from './map_find.js';

const get=id=>document.getElementById(id);

// Every node that cites the source directly, with its ancestors, how many
// times it does so, and whether it can be seen on the map right now.
export function findCitingNodes(map,sourceId,childrenOf=node=>node.children || []) {
  const found=[];
  function visit(node,path,visible) {
    const count=sourceIds(node.text).filter(id=>id===sourceId).length;
    if (count) found.push({node,path,visible,count});
    const childPath=path.concat(node);
    for (const child of childrenOf(node)) visit(child,childPath,visible && !node.collapsed && !child.hidden);
  }
  map.roots.forEach(root=>visit(root,[],true));
  // Follow the map from top to bottom. Hidden nodes have no place on it, so
  // they come last, in tree order.
  return found.sort((a,b)=>b.visible-a.visible ||
    (a.visible ? (a.node.y||0)-(b.node.y||0) || (a.node.x||0)-(b.node.x||0) : 0));
}

export function initCitedBy(app) {
  const box=get('cited-by'), source=get('cited-by-source'), list=get('cited-by-list'), empty=get('cited-by-empty');
  const visibleBox=get('cited-by-visible'), hiddenBox=get('cited-by-hidden'), linesBox=get('cited-by-lines');
  const t=key=>app.i18n.t(key);
  let sourceId=null, currentId=null, marked=null, jump=false, drawn='';
  // The lines taken away in this panel, to bring them back with the format they had.
  const removed=new Map();

  function label(node) {
    const temp=document.createElement('template');
    temp.innerHTML=app.citations.render(node);
    temp.content.querySelectorAll('.katex').forEach(el=>{
      const tex=el.querySelector('annotation')?.textContent;
      if (tex) el.replaceWith(tex);
    });
    temp.content.querySelectorAll('br,div,p,li,td,th').forEach(el=>el.after(' '));
    return temp.content.textContent.replace(/\s+/g,' ').trim().slice(0,300) || node.icon || t('node.untitled');
  }
  // The linking lines are ordinary free lines from the source to the citing nodes.
  const lineTo=id=>app.mindmap.connections.find(line=>line.fromId===sourceId && line.toId===id);
  const showsLine=hit=>{
    const line=lineTo(hit.node.id);
    return !!line && (hit.visible || !!line.showCollapsed);
  };
  const citing=()=>findCitingNodes({roots:app.rootsByHeight()},sourceId,node=>app.childrenByHeight(node));
  function setLines(hits,on) {
    const map=app.mindmap;
    map.batch(()=>hits.forEach(({node})=>{
      const line=lineTo(node.id);
      if (!on && line) {
        removed.set(node.id,line);
        map.removeConnection(line.id);
      } else if (on && !line) {
        map.addConnection(sourceId,node.id,{...removed.get(node.id),citation:true,showCollapsed:true});
      } else if (on && !line.showCollapsed) map.updateConnection(line.id,{showCollapsed:true});
    }));
  }
  function clear() {
    marked?.classList.remove('find-current');
    marked=null;
  }
  function close() {
    if (box.hidden) return;
    box.hidden=true;
    clear();
    sourceId=currentId=null;
    drawn='';
    removed.clear();
    list.replaceChildren();
    app.renderMap();
  }
  function go(id) {
    currentId=id;
    jump=true;
    app.renderMap();
  }
  function row({node,path,visible,count}) {
    const item=document.createElement('li'), button=document.createElement('button');
    const name=document.createElement('span'), detail=document.createElement('small');
    button.type='button';
    button.dataset.nodeId=node.id;
    name.className='cited-by-name';
    name.textContent=label(node);
    detail.textContent=[
      visible ? '' : t('citedBy.hiddenTag'),
      count>1 ? '×'+count : '',
      path.slice(-2).map(parent=>label(parent).slice(0,40)).join(' › ')
    ].filter(Boolean).join(' · ');
    button.append(name);
    if (detail.textContent) button.append(detail);
    button.onclick=()=>go(node.id);
    item.append(button);
    return item;
  }
  function refresh() {
    if (box.hidden) return;
    const node=app.mindmap.findNode(sourceId);
    if (!node) return close();
    const all=citing();
    const shown=all.filter(hit=>hit.visible ? visibleBox.checked : hiddenBox.checked);
    if (currentId!==sourceId && !shown.some(hit=>hit.node.id===currentId)) currentId=null;
    const rows=shown.map(row);
    // With both filters off there is nothing to tell the state from, so keep it.
    if (shown.length) {
      const lines=shown.filter(showsLine).length;
      linesBox.checked=lines===shown.length;
      linesBox.indeterminate=lines>0 && lines<shown.length;
    }
    const visibleCount=all.filter(hit=>hit.visible).length;
    source.textContent=source.title=label(node);
    get('cited-by-visible-count').textContent=visibleCount;
    get('cited-by-hidden-count').textContent=all.length-visibleCount;
    empty.textContent=t(all.length ? 'citedBy.filtered' : 'citedBy.none');
    empty.hidden=shown.length>0;
    // The map renders often. Keep the same buttons, and so focus and scroll
    // position, until something in the list is different.
    const html=rows.map(el=>el.outerHTML).join('');
    if (html!==drawn) {
      const focused=list.contains(document.activeElement) && document.activeElement.dataset.nodeId;
      drawn=html;
      list.replaceChildren(...rows);
      if (focused) [...list.querySelectorAll('button')].find(el=>el.dataset.nodeId===focused)?.focus({preventScroll:true});
    }
    for (const button of list.querySelectorAll('button')) {
      if (button.dataset.nodeId===currentId) button.setAttribute('aria-current','true');
      else button.removeAttribute('aria-current');
    }
  }
  function open(id) {
    app.find.close();
    removed.clear();
    linesBox.checked=linesBox.indeterminate=false;
    sourceId=id;
    currentId=null;
    box.hidden=false;
    list.scrollTop=0;
    refresh();
    app.renderMap();
  }
  // Like search results, a hidden node is only unfolded while it is being
  // looked at. The saved map keeps it hidden.
  function reveal() {
    if (box.hidden || !currentId) return;
    const node=app.mindmap.findNode(currentId);
    if (!node) return;
    const path=[];
    for (let parent=app.mindmap.getParent(node.id);parent;parent=app.mindmap.getParent(parent.id)) path.unshift(parent);
    return unfold(path,node);
  }
  function paint() {
    if (box.hidden) return;
    refresh();
    clear();
    if (!currentId) return;
    marked=app.renderer.nodeElements.get(currentId);
    if (!marked) return;
    marked.classList.add('find-current');
    if (!jump) return;
    jump=false;
    const card=app.lastLayoutData?.find(item=>item.id===currentId);
    if (!card) return;
    // A long node may be taller than the screen, so aim at the citation.
    const cite=marked.querySelector('[data-cite="'+CSS.escape(sourceId)+'"]');
    const rect=cite?.getBoundingClientRect(), bounds=marked.getBoundingClientRect(), scale=app.canvas.scale;
    const x=card.x+(rect?.width ? (rect.left+rect.width/2-bounds.left)/scale : card.width/2);
    const y=card.y+(rect?.height ? (rect.top+rect.height/2-bounds.top)/scale : card.height/2);
    const offset=freeOffset();
    app.canvas.centerOnPoint(x-offset.x/scale,y-offset.y/scale,false);
  }
  // How far the middle of the uncovered part of the screen is from its centre.
  function freeOffset() {
    const panel=box.getBoundingClientRect(), drawer=get('right-editor-panel');
    if (panel.width>innerWidth/2) return {x:0,y:panel.bottom/2};
    const drawerOpen=drawer.classList.contains('open') && getComputedStyle(drawer).visibility!=='hidden';
    const right=drawerOpen ? drawer.getBoundingClientRect().left : innerWidth;
    const onLeft=panel.left<innerWidth/2;
    return {x:((onLeft ? panel.right : 0)+(onLeft ? right : panel.left))/2-innerWidth/2,y:0};
  }
  source.onclick=()=>go(sourceId);
  get('cited-by-close').onclick=close;
  // Unticking a filter can also fold away the result being looked at.
  // While the lines are on, they follow the filters.
  visibleBox.onchange=hiddenBox.onchange=event=>{
    if (linesBox.checked) setLines(citing().filter(hit=>hit.visible===(event.target===visibleBox)),event.target.checked);
    refresh();
    app.renderMap();
  };
  linesBox.onchange=()=>{
    setLines(citing().filter(hit=>hit.visible ? visibleBox.checked : hiddenBox.checked),linesBox.checked);
    refresh();
  };
  document.addEventListener('keydown',event=>{
    if (box.hidden || event.key!=='Escape' || event.isComposing ||
        event.target.closest?.('dialog,#right-editor-panel') || document.querySelector('.modal-overlay.open,#context-menu.open')) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  },true);
  return {open,close,paint,reveal,count:id=>findCitingNodes({roots:app.rootsByHeight()},id,node=>app.childrenByHeight(node)).length};
}
