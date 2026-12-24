'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path'), crypto=require('node:crypto');
const {start}=require('../server/server');

test('notifications and history carry readable captions, only for records the account may see',async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-labels-'));
  const srv=await start({port:0,dataDir,adminToken:crypto.randomUUID()});
  t.after(()=>srv.close());
  const call=async(method,url,token,body)=>{
    const r=await fetch('http://127.0.0.1:'+srv.port+url,{method,headers:token?{Authorization:'Bearer '+token}:{},body:body&&JSON.stringify(body)});
    return {status:r.status,body:await r.json()};
  };
  const account=async role=>(await call('POST','/auth/register','',{role,name:role+' name',login:role+'-user',password:crypto.randomUUID()})).body.token;
  const teacher=await account('teacher'), student=await account('student'), parent=await account('parent');
  let cursor={since:0};
  const sync=async changes=>{
    const {body}=await call('POST','/api/sync',teacher,{...cursor,changes});
    cursor={since:body.rev,epoch:body.epoch};
  };
  await sync({students:[{id:'s1',name:'Ivan',sc:'ABCDEFGH23',pc:'HGFEDCBA32',u:1}]});
  await call('POST','/api/join',student,{code:'ABCDEFGH23'});
  await call('POST','/api/join',parent,{code:'HGFEDCBA32'});
  await sync({homework:[{id:'h1',studentId:'s1',text:'Algebra, p. 45\nprivate second line',due:'2027-01-10',status:'given',u:1}],
    lessons:[{id:'l1',studentId:'s1',date:'2027-01-09',time:'15:00',dur:60,topic:'Fractions',status:'planned',u:1}]});
  await sync({lessons:[{id:'l1',studentId:'s1',date:'2027-01-09',time:'16:00',dur:60,topic:'Fractions',status:'planned',u:2}]});

  const labels=async token=>Object.fromEntries((await call('GET','/api/inbox',token)).body.items.map(x=>[x.ref,x.label]));
  assert.equal((await labels(teacher)).l1,'Ivan · 09.01.2027 16:00 · Fractions');
  assert.equal((await labels(teacher)).h1,'Ivan · Algebra, p. 45');
  assert.equal((await labels(student)).h1,'teacher name · Algebra, p. 45');
  assert.equal((await labels(parent)).h1,'Ivan · Algebra, p. 45');
  // Marking as read answers with captions too, and nothing readable reaches the stored inbox.
  assert.ok((await call('POST','/api/inbox',teacher,{read:'all'})).body.items.every(x=>typeof x.label==='string'));
  for(const file of fs.readdirSync(path.join(dataDir,'inbox')))
    assert.doesNotMatch(fs.readFileSync(path.join(dataDir,'inbox',file),'utf8'),/Ivan|Algebra|Fractions/);
  const history=(await call('GET','/api/audit',teacher)).body.items;
  assert.equal(history.find(x=>x.ref==='h1').label,'Ivan · Algebra, p. 45');

  // A deleted record has no caption instead of an id.
  await sync({tomb:[{k:'homework',id:'h1',u:Date.now()}]});
  assert.equal((await labels(student)).h1,'');
});
