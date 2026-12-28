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

// Where the lines from the source end. A node inside a collapsed branch has no
// place on the map, so its line ends at the closest node above it that has one.
export function citeLineEnds(hits,sourceId,sourcePath,isOnMap) {
  const place=(id,path)=>isOnMap(id) ? id : path.findLast(node=>isOnMap(node.id))?.id;
  const from=place(sourceId,sourcePath), ends=new Map();
  for (const {node,path} of hits) {
    const to=place(node.id,path);
    if (!from || !to || to===from) continue;
    const end=ends.get(to) || {from,to,direct:false,collapsed:0};
    if (to===node.id) end.direct=true;
    else end.collapsed++;
    ends.set(to,end);
  }
  return [...ends.values()];
}

const NS='http://www.w3.org/2000/svg';
function svgElement(name,attrs,...children) {
  const el=document.createElementNS(NS,name);
  for (const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
  el.append(...children);
  return el;
}

export function initCitedBy(app) {
  const box=get('cited-by'), source=get('cited-by-source'), list=get('cited-by-list'), empty=get('cited-by-empty');
  const visibleBox=get('cited-by-visible'), hiddenBox=get('cited-by-hidden'), linesBox=get('cited-by-lines');
  const lines=get('svg-cite-lines');
  const t=key=>app.i18n.t(key);
  let sourceId=null, currentId=null, marked=null, jump=false, drawn='', hits=[], placed=[];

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
  function ancestors(id) {
    const path=[];
    for (let parent=app.mindmap.getParent(id);parent;parent=app.mindmap.getParent(parent.id)) path.unshift(parent);
    return path;
  }
  // The lines are only a view of the citations. They are not part of the map,
  // so they are never saved or exported.
  function drawLines() {
    if (box.hidden || !linesBox.checked) return lines.replaceChildren();
    const layout=new Map(placed.map(info=>[info.id,info]));
    const arrow=svgElement('marker',{id:'cite-line-arrow',viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:11,markerHeight:11,
      markerUnits:'userSpaceOnUse',orient:'auto'},svgElement('path',{class:'cite-line-arrow',d:'M0 0L10 5L0 10Z'}));
    const paths=[], counts=[];
    for (const {from,to,direct,collapsed} of citeLineEnds(hits,sourceId,ancestors(sourceId),id=>layout.has(id))) {
      const end=layout.get(to), {d,ex,ey}=app.renderer.getConnectorPath(layout.get(from),end);
      const path=svgElement('path',{class:'cite-line'+(direct ? '' : ' to-collapsed'),d,'data-to':to});
      paths.push(path);
      if (!collapsed) {
        path.setAttribute('marker-end','url(#cite-line-arrow)');
        continue;
      }
      // The count takes the place of the arrow, on the edge of the node, so it
      // does not cover the text of a node the line passes.
      const text='+'+collapsed, width=14+8*text.length;
      counts.push(svgElement('g',{class:'cite-line-count',transform:'translate('+(end.x+ex)+' '+(end.y+ey)+')'},
        svgElement('rect',{x:-width/2,y:-10,width,height:20,rx:10}),svgElement('text',{},text)));
    }
    lines.replaceChildren(svgElement('defs',{},arrow),...paths,...counts);
  }
  // Called for every frame in which the nodes move, so the lines follow them.
  app.renderer.onLinesDrawn=layoutData=>{
    placed=layoutData;
    if (!box.hidden && linesBox.checked) drawLines();
  };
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
    hits=[];
    list.replaceChildren();
    drawLines();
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
    const all=findCitingNodes({roots:app.rootsByHeight()},sourceId,node=>app.childrenByHeight(node));
    const shown=all.filter(hit=>hit.visible ? visibleBox.checked : hiddenBox.checked);
    if (currentId!==sourceId && !shown.some(hit=>hit.node.id===currentId)) currentId=null;
    hits=shown;
    const rows=shown.map(row);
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
    return unfold(ancestors(node.id),node);
  }
  function paint() {
    if (box.hidden) return;
    refresh();
    clear();
    drawLines();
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
  visibleBox.onchange=hiddenBox.onchange=()=>{ refresh(); app.renderMap(); };
  linesBox.onchange=drawLines;
  document.addEventListener('keydown',event=>{
    if (box.hidden || event.key!=='Escape' || event.isComposing ||
        event.target.closest?.('dialog,#right-editor-panel') || document.querySelector('.modal-overlay.open,#context-menu.open')) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  },true);
  return {open,close,paint,reveal,count:id=>findCitingNodes({roots:app.rootsByHeight()},id,node=>app.childrenByHeight(node)).length};
}
