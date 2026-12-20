'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createJournal}=require('../mobile/src/journalCore');
const {payPlan}=require('../mobile/src/pay');
const {create}=require('../mobile/src/replica');
const {start}=require('../server/server');
test('real API and SQLite adapter: two devices, outage, restart, rejoin and account isolation',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-mobile-'));
  const srv=await start({adminToken:crypto.randomUUID(),port:0,dataDir:dir});
  const db=new DatabaseSync(path.join(dir,'cache.db'));
  const env={AppState:{currentState:'active'},tr:k=>k,SQLite:{openDatabaseAsync:async()=>({
    execAsync:x=>db.exec(x),getFirstAsync:(sql,...args)=>db.prepare(sql).get(...args),
    runAsync:(sql,...args)=>db.prepare(sql).run(...args)
  })}};
  const server='http://127.0.0.1:'+srv.port;
  let online=true;
  const call=async(path,body,acct)=>{
    if(!online)throw Error('offline');
    const r=await fetch(server+path,{method:'POST',headers:{'X-Client':'mobile','Content-Type':'application/json',Authorization:'Bearer '+(acct?.token||'')},body:JSON.stringify(body)});
    assert.ok(r.ok,'API '+r.status);return r.json();
  };
  const {token,account}=await call('/auth/register',{name:'Tutor',login:'tutor',password:crypto.randomUUID(),role:'teacher'});
  const acct={server,token,id:account.id};
  const make=(user=acct)=>createJournal({sync:(b,a)=>call('/api/sync',b,a)},crypto.randomBytes,user,env);
  const S={},desktop=create(S,()=>crypto.randomUUID());
  const sync=async()=>{const req=desktop.request();desktop.receive(req,await call('/api/sync',req,acct))};
  let phone=make();
  t.after(async()=>{phone.clear();db.close();await srv.close()});
  await phone.refreshStrict();
  await phone.putMany([['students',{id:'s',name:'Student'}],['lessons',{id:'l',studentId:'s',time:'14:00',status:'planned',date:'2026-12-21',paid:false}]]);
  await phone.refreshStrict();await sync();
  assert.equal(S.lessons.l.time,'14:00');
  online=false;
  await phone.put('lessons',{...phone.S.lessons.l,paid:true});
  await assert.rejects(phone.refreshStrict(),/offline/);phone.clear();
  const other=make({...acct,id:'someone-else'});
  await other.refresh();assert.equal(other.S.lessons.l,undefined);other.clear();
  phone=make();await phone.refresh();assert.equal(phone.S.lessons.l.paid,true);assert.equal(phone.pending(),1);
  online=true;
  S.lessons.l.time='16:30';S.lessons.l.u++;desktop.queue('lessons','l');await sync();
  await phone.refreshStrict();await sync();
  assert.equal(S.lessons.l.paid,true);assert.equal(phone.S.lessons.l.time,'16:30');
  assert.equal(phone.pending(),0);
});
test('shared payment allocator uses cents, ignores cancellations and pays completed lessons first',()=>{
  const base={studentId:'s',date:'2026-01-01',time:'09:00',price:20.10};
  const plan=payPlan({id:'s',credit:0.10},[{...base,status:'planned'},{...base,status:'cancelled'},{...base,status:'done'}],21);
  assert.equal(plan.rest,1);assert.equal(plan.lessons.length,1);assert.equal(plan.lessons[0].status,'done');
});
