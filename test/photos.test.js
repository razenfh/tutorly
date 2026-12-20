'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const sharp=require('../server/node_modules/sharp');
const {start}=require('../server/server');
const photos=require('../server/photos');
async function fixture(t){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-photo-'));
  const opts={dataDir,port:0,adminToken:crypto.randomUUID()};
  let s=await start(opts);
  const base=()=> 'http://127.0.0.1:'+s.port;
  const restart=async()=>{await s.close();s=await start(opts);};
  t.after(()=>s.close());
  async function call(a,url,body,status=200){
    const bytes=Buffer.isBuffer(body);
    const r=await fetch(base()+url,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+(a?.token||''),'Content-Type':bytes?'application/octet-stream':'application/json'},body:bytes?body:JSON.stringify(body)});
    assert.equal(r.status,status,url);
    return r.headers.get('content-type').startsWith('image/')?Buffer.from(await r.arrayBuffer()):r.json();
  }
  const register=(role,login=role)=>call(null,'/auth/register',{role,login,name:login,password:crypto.randomUUID()},201);
  const teacher=await register('teacher');
  const upload=(b,status=201)=>call(teacher,'/api/photos',b,status);
  const sync=(changes,since=0,status=200)=>call(teacher,'/api/sync',{since,changes},status);
  const image=sharp({create:{width:400,height:200,channels:3,background:'#fff'}});
  async function connect({id,sk}){
    const ws=new WebSocket(base().replace('http','ws')+'/ws?room='+id+'&key='+sk);
    let n=0;
    const wait=type=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('timeout '+type)),4000);
      function recv({data}){
        const m=JSON.parse(data);
        if(m.t!==type)return;
        clearTimeout(timer);ws.removeEventListener('message',recv);resolve(m);
      }
      ws.addEventListener('message',recv);
    });
    const hello=await wait('hello');
    const ops=(set,del=[])=>{const p=wait('ack');ws.send(JSON.stringify({t:'ops',n:++n,set,del}));return p;};
    return {hello,ops,wait};
  }
  return {teacher,register,call,upload,sync,dataDir,image,connect,restart};
}
const students=[{id:'s',name:'Alice',u:1,sc:'ABCDEF23'}];
const hw={id:'task',studentId:'s',u:1,text:'Exercise',status:'given'};
test('legacy homework, one and multiple pages, concurrent open, protection, grading, edits and restart',async t=>{
  const {teacher,register,call,upload,sync,dataDir,image,connect,restart}=await fixture(t);
  const student=await register('student');
  const a=await upload(await image.clone().withExif({IFD0:{Artist:'private'}}).jpeg().toBuffer());
  const b=await upload(await image.clone().png().toBuffer());
  const meta=await sharp(await call(teacher,'/api/photos/'+a.id)).metadata();
  assert.equal(meta.format,'webp');assert.equal(meta.exif,undefined);
  const homework=[hw,{...hw,id:'one',photos:[a.id]},{...hw,id:'many',photos:[a.id,b.id]}];
  await sync({students,homework});
  const {course}=await call(student,'/api/join',{code:'ABCDEF23'});
  const root='/api/my/courses/'+course.cid+'/hw/';
  const open=id=>call(student,root+id+'/board',{});
  assert.equal((await connect(await open('task'))).hello.els.length,0);
  assert.equal((await connect(await open('one'))).hello.els.length,1);
  const [room,second]=await Promise.all([open('many'),open('many')]);
  assert.deepEqual(room,second);
  const client=await connect(room);
  const [page,next]=client.hello.els;
  assert.equal(client.hello.els.length,2);assert.equal(page.w/page.h,2);assert.ok(page.y+page.h<next.y);
  const url='/api/rooms/'+room.id+'/photos/';
  await call({token:room.sk},url+a.id);
  await call({token:(await open('one')).sk},url+a.id,undefined,404);
  const other=await connect(await open('many'));
  assert.equal(other.hello.els.length,2);
  const moved={...page,x:40,w:page.w*2,h:page.h*2};
  assert.deepEqual((await client.ops([moved],[page.id])).fix.set[0],page);
  const instructor=await call(teacher,'/api/homework/many/board',{});
  const tutor=await connect({...room,sk:instructor.tk});
  assert.equal((await tutor.ops([moved])).fix,undefined);
  const pen={k:'pen',id:'solution',p:[3,4,5,6]};
  assert.equal((await client.ops([pen])).fix,undefined);
  await call(student,root+'many',{status:'submitted'});
  assert.equal((await connect(room)).hello.write,false);
  assert.deepEqual((await client.ops([],[pen.id])).fix.set[0],pen);
  await restart();
  const saved=await connect(await open('many'));
  assert.deepEqual(saved.hello.els,[moved,next,pen]);
  const rev=(await sync({})).rev;
  // An old client changing status may omit the photo field.
  await sync({homework:[{...hw,id:'many',u:3,status:'returned'}]},rev);
  assert.equal((await connect(room)).hello.write,true);
  const current=await sync({});
  assert.deepEqual(current.changes.homework.find(h=>h.id==='many').photos,[a.id,b.id]);
  await sync({homework:[{...hw,id:'many',u:4,photos:[b.id]}]},current.rev);
  await call({token:room.sk},url+a.id,undefined,404);
  const final=(await connect(room)).hello.els;
  assert.equal(final.length,2);assert.equal(final[0].photo,b.id);assert.deepEqual(final[1],pen);
  assert.ok(!fs.readFileSync(path.join(dataDir,'teachers',teacher.account.id,'journal.json'),'utf8').includes('base64'));
});
test('photo isolation, invalid formats, dimensions, count, rate and unused file cleanup',async t=>{
  const {teacher,register,call,upload,sync,dataDir,image}=await fixture(t);
  const other=await register('teacher','another'),student=await register('student');
  const bytes=await image.clone().webp().toBuffer();
  const a=await upload(bytes),b=await upload(bytes);
  await call(student,'/api/photos',bytes,403);
  await call(null,'/api/photos/'+a.id,undefined,401);
  await call(other,'/api/photos/'+a.id,undefined,404);
  await call(other,'/api/sync',{since:0,changes:{homework:[{...hw,photos:[a.id]}]}},404);
  for(const ids of [[a.id,a.id],['../secret'],Array.from({length:7},(_,i)=>String(i).padStart(24,'0'))]){
    await sync({homework:[{...hw,photos:ids}]},0,400);
  }
  await sync({homework:[{...hw,photos:[a.id]}]});
  photos.store(path.join(dataDir,'teachers')).sweep(teacher.account.id,{task:{r:{photos:[a.id]}}},Date.now()+8*86400000);
  await call(teacher,'/api/photos/'+a.id);
  await call(teacher,'/api/photos/'+b.id,undefined,404);
  await upload(Buffer.from('<svg/>'),400);
  await upload(bytes.subarray(0,30),400);
  await upload(await image.clone().gif().toBuffer(),400);
  await upload(await sharp({create:{width:10001,height:300,channels:3,background:'red'}}).png().toBuffer(),400);
  await upload(Buffer.alloc(10*1024*1024+1),413);
  for(let i=7;i<24;i++)await upload(Buffer.from('x'),400);
  await upload(bytes,429);
});
