import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
const source = new URL(existsSync(new URL('../js', import.meta.url)) ? '../js/' : '../dist/js/', import.meta.url);
const { MindMap } = await import(new URL('mindmap.js',source));
const { plainOutline, outlineFormats, insertOutline } = await import(new URL('outline.js',source));
const { wouldLoop } = await import(new URL('citations.js',source));
const { findCitingNodes, citeLineEnds } = await import(new URL('cited_by.js',source));
const cite=id=>'<span class="mf-cite" data-cite="'+id+'" contenteditable="false"></span>';

test('Word outline keeps sibling depth, tab indentation and paragraph spacing',()=>{
  const text='Node1\r\n\tNode2\r\n\tNode3\r\n\t\tNode4';
  const rows=plainOutline(text);
  assert.deepEqual(rows.map(l=>l.depth),[0,1,1,2]);
  const data=outlineFormats(rows,'token');
  assert.equal(data['text/plain'],text);
  assert.match(data['text/html'],/72pt">Node4/);
  assert.deepEqual(plainOutline('• Node1\n  - Node2\n  - Node3\n      • Node4\n'),rows);
});
test('Word forest attaches in one atomic change and escapes HTML',()=>{
  const map = new MindMap();map.createDefault();
  const target=map.root.children[0];
  let saves=0;
  map.on('structureChanged',()=>saves++);
  insertOutline(map,target,plainOutline('Node1\n\tNode2\n\tNode3\n\t\tNode4\n<img>'));
  assert.equal(saves,1);
  assert.equal(map.findNode(target.children[0].children[1].children[0].id).text,'Node4');
  assert.equal(target.children[1].text,'&lt;img&gt;');
  assert.throws(()=>plainOutline('line\n'.repeat(2001)),RangeError);
});
test('citation graph detects cycles, remaps subtree references, preserves external sources',()=>{
  const map = new MindMap();map.createDefault();
  const [a,b,c]=map.root.children;
  const d=map.addChild(a.id,'source');
  a.text=cite(d.id)+cite(b.id);
  b.text=cite(c.id);
  assert.equal(wouldLoop(map,c.id,a.id),true);
  assert.equal(wouldLoop(map,b.id,b.id),true);
  assert.equal(wouldLoop(map,a.id,b.id),false);
  const clone=map.pasteSubtree(c.id,map.copySubtree(a.id,[],'m'),'m');
  assert.equal(clone.text,cite(clone.children[0].id)+cite(b.id));
});
test('a citation connector preserves a preexisting reverse link and avoids duplicates',()=>{
  const map = new MindMap();map.createDefault();
  const [a,b]=map.root.children;
  map.addConnection(b.id,a.id);
  const line=map.addConnection(a.id,b.id,{citation:true});
  assert.equal(map.connections.length,2);
  assert.equal(map.addConnection(a.id,b.id,{citation:true}),line);
  assert.equal(line.lineArrow,'end');
  assert.equal(line.lineDash,'dashed');
  assert.equal(line.fromId,a.id);
});

test('saving a reference and its connector only creates one undo step',()=>{
  const map=new MindMap();map.createDefault();
  const [a,b]=map.root.children;
  const history=[];
  map.on('structureChanged',()=>history.push({text:b.text,lines:map.connections.length}));
  const line=map.addConnection(a.id,b.id,{citation:true},false);
  map.updateNode(b.id,{text:cite(a.id)},!!line);
  map.updateNode(b.id,{},map.removeConnection(line.id,false));
  assert.deepEqual(history,[{text:cite(a.id),lines:1},{text:cite(a.id),lines:0}]);
});

test('citing nodes are listed with their count and whether the map shows them',()=>{
  const map=new MindMap();map.createDefault();
  const [source,low,high]=map.root.children;
  const inside=map.addChild(high.id,cite(source.id)+cite(source.id));
  const deeper=map.addChild(inside.id,cite(source.id));
  const indirect=map.addChild(low.id,cite(inside.id));
  low.text=high.text=cite(source.id);
  low.y=300; high.y=100; inside.y=200;
  const rows=()=>findCitingNodes(map,source.id).map(hit=>[hit.node.id,hit.visible,hit.count]);
  deeper.hidden=true;
  assert.deepEqual(rows(),[[high.id,true,1],[inside.id,true,2],[low.id,true,1],[deeper.id,false,1]]);
  high.collapsed=true;
  deeper.hidden=false;
  assert.deepEqual(rows(),[[high.id,true,1],[low.id,true,1],[inside.id,false,2],[deeper.id,false,1]]);
  assert.deepEqual(findCitingNodes(map,inside.id).map(hit=>hit.node.id),[indirect.id]);
  assert.deepEqual(findCitingNodes(map,indirect.id),[]);
});
test('lines to citing nodes end at the closest node on the map',()=>{
  const map=new MindMap();map.createDefault();
  const [source,shown,folded]=map.root.children;
  map.updateNode(shown.id,{text:cite(source.id)});
  map.updateNode(folded.id,{text:cite(source.id)});
  const inner=map.addChild(folded.id,cite(source.id));
  const deep=map.addChild(map.addChild(folded.id,'plain').id,cite(source.id));
  const ends=(...off)=>citeLineEnds(findCitingNodes(map,source.id),source.id,[map.root],id=>!off.includes(id))
    .map(end=>[end.from,end.to,end.direct,end.collapsed]);
  const all=map.getAllNodes().map(node=>node.id);
  assert.equal(ends().length,4);
  assert.deepEqual(ends(...all.filter(id=>![map.root.id,source.id,shown.id,folded.id].includes(id))).sort(),
    [[source.id,shown.id,true,0],[source.id,folded.id,true,2]].sort());
  // With the source folded away too, its line starts at the node that hides it.
  assert.deepEqual(ends(...all.filter(id=>![map.root.id,shown.id].includes(id))),[[map.root.id,shown.id,true,0]]);
  assert.ok(inner && deep);
});
