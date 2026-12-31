'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../renderer/board.js'),'utf8');
/* The real board code on a stub DOM. Counts elements turned into text and lets the test run timers by hand. */
function fixture(saved){
  const nodes={},ticks=[],frames=[],toasts=[],files={};
  let strings=0;
  const context2d=new Proxy({},{get:(o,k)=>k in o?o[k]:k==='measureText'?s=>({width:s.length*8}):()=>{},set:(o,k,v)=>{o[k]=v;return true}});
  function node(){
    const on={};
    return {on,style:{},dataset:{},classList:{toggle(){},remove(){},add(){}},hidden:false,value:'',textContent:'',
      addEventListener:(type,fn)=>{on[type]=fn},removeEventListener(){},setAttribute(){},getAttribute(){return ''},append(){},appendChild(){},replaceChildren(){},
      querySelectorAll:()=>[],querySelector:()=>null,getContext:()=>context2d,focus(){},blur(){},click(){},setSelectionRange(){},setPointerCapture(){},
      getBoundingClientRect:()=>({left:0,top:0,width:800,height:600})};
  }
  const document={getElementById:id=>nodes[id]??=node(),createElement:node,documentElement:node(),activeElement:null,addEventListener(){},querySelectorAll:()=>[],body:node()};
  const window={addEventListener(){},devicePixelRatio:1,toast:m=>toasts.push(m),
    api:{boardLoad:async()=>({data:saved}),boardSave:async(id,text)=>{files[id]=JSON.parse(text);return true}}};
  const json={parse:JSON.parse,stringify:(v,...a)=>{if(v&&v.k&&v.id)strings++;return JSON.stringify(v,...a)}};
  vm.runInNewContext(source,{window,document,JSON:json,Map,Set,Math,Date,Promise,navigator:{},MutationObserver:class{observe(){}},Image:class{},URL,
    requestAnimationFrame:fn=>{frames.push(fn)},setTimeout:()=>0,clearTimeout(){},setInterval:fn=>{ticks.push(fn);return ticks.length},clearInterval(){}});
  const sent=[],B=window.Board;
  return {B,sent,toasts,files,canvas:()=>nodes.boardCanvas,
    async open(){await B.open({id:'x',title:'t'});B.connect(m=>sent.push(m))},
    tick(){for(const f of frames.splice(0))f();ticks.at(-1)()},
    cost(fn){strings=0;fn();return strings}};
}
const pen=i=>({id:'et_'+i,k:'pen',c:'#111827',sw:4,p:[i%70*10,Math.floor(i/70)*10,i%70*10+5,Math.floor(i/70)*10+5]});
const many=n=>Array.from({length:n},(_,i)=>pen(i));
const hello=(els,more)=>({t:'hello',role:'tutor',id:1,ack:1,room:'r'.repeat(20),write:true,bg:'dots',els,...more});

test('board: other cursors and panning do not serialize the board, real edits are still sent',async()=>{
  const f=fixture(null);await f.open();
  f.B.receive(hello(many(3000)));f.tick();
  assert.equal(f.sent.filter(m=>m.t==='ops').length,0);
  const cursors=f.cost(()=>{for(let i=0;i<50;i++){f.B.receive({t:'cur',id:2,role:'student',x:i,y:i});f.tick()}});
  assert.equal(cursors,0);
  const st=f.B._s(),at=(x,y,more)=>({clientX:x,clientY:y,button:0,pointerId:1,preventDefault(){},...more});
  st.view={x:0,y:0,z:1};
  const {pointerdown:down,pointermove:move,pointerup:up}=f.canvas().on;
  st.tool='hand';
  assert.equal(f.cost(()=>{down(at(10,10));for(let i=0;i<20;i++){move(at(10+i,10));f.tick()}}),0);
  up(at(30,10));st.view={x:0,y:0,z:1};st.tool='select';
  f.tick();f.sent.length=0;
  // A drag is sent live and touches only the dragged object.
  const target=st.els[1505];
  const dragging=f.cost(()=>{
    down(at(target.p[0],target.p[1]));
    for(let i=1;i<=10;i++){move(at(target.p[0]+4,target.p[1]));f.tick()}
  });
  const moved=f.sent.filter(m=>m.t==='ops');
  assert.ok(moved.length>=5,'the drag must be visible to others while it lasts');
  assert.ok(moved.every(m=>m.set.length===1&&m.set[0].id===target.id&&!m.del.length));
  assert.ok(dragging<3000+100,'one undo snapshot is allowed, not a full pass per move: '+dragging);
  up(at(0,0));f.tick();f.sent.length=0;
  // New, changed and removed objects are found by the full pass.
  st.sel=[target.id];
  st.els.push(pen(9001));f.B.receive({t:'ops',set:[pen(9002)],del:[]});
  f.canvas();st.sync.touched=true;st.els=st.els.filter(e=>e.id!=='et_7');f.tick();
  const ops=f.sent.filter(m=>m.t==='ops');
  assert.deepEqual(ops.flatMap(m=>m.set.map(e=>e.id)),['et_9001']);
  assert.deepEqual(ops.flatMap(m=>[...m.del]),['et_7']);
});
test('board: local drawings that do not fit on the server stay on this device',async()=>{
  const f=fixture({v:2,bg:'dots',els:[pen(1),pen(2)]});await f.open();
  f.B.receive(hello([]));f.tick();
  const {n,set}=f.sent.find(m=>m.t==='ops');
  assert.deepEqual([...set].map(e=>e.id),['et_1','et_2']);
  f.B.receive({t:'deny',why:'full'});
  f.B.receive({t:'ack',n,fix:{set:[],del:['et_2'],full:['et_2']}});
  const ids=()=>[...f.B._s().els].map(e=>e.id);
  assert.deepEqual(ids(),['et_1','et_2']);
  assert.deepEqual(f.toasts,['b.denyFull']);
  f.sent.length=0;f.tick();
  assert.equal(f.sent.filter(m=>m.t==='ops').length,0,'must not be resent in a loop');
  // After a reconnect it is not taken for an object deleted by somebody else.
  f.B.disconnect();f.B.connect(m=>f.sent.push(m));f.B.receive(hello([pen(1)]));
  assert.deepEqual(ids().sort(),['et_1','et_2']);
  // An object drawn now is taken back with a message, as before.
  f.tick();const st=f.B._s();st.els.push(pen(3));st.sync.touched=true;f.sent.length=0;f.tick();
  f.B.receive({t:'ack',n:f.sent.find(m=>m.t==='ops').n,fix:{set:[],del:['et_3'],full:['et_3']}});
  assert.ok(!ids().includes('et_3'));
  await f.B.flush();
  assert.deepEqual(f.files.x.els.map(e=>e.id).sort(),['et_1','et_2']);
});
