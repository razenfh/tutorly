'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createJournal}=require('../mobile/src/journalCore');
const {payPlan}=require('../mobile/src/pay');
const {create}=require('../mobile/src/replica');
const {start}=require('../server/server');
const {createVault,createCourseCache}=require('../mobile/src/localVault');

// Expo's native bridge is unavailable in Node. Exercise the envelope and
// authenticated storage with a WebCrypto adapter and a real SQLite connection.
function vaultFor(keys){
  const {subtle}=crypto.webcrypto;
  const importKey=async encoded=>{
    const key=await subtle.importKey('raw',Buffer.from(encoded,'base64'),'AES-GCM',false,['encrypt','decrypt']);
    return {key,encoded:async()=>encoded};
  };
  const native={
    AESKeySize:{AES256:256},
    AESEncryptionKey:{generate:bits=>importKey(crypto.randomBytes(bits/8).toString('base64')),import:importKey},
    AESSealedData:{fromCombined:s=>Buffer.from(s,'base64')},
    async aesEncryptAsync(bytes,{key},{additionalData}){
      const iv=crypto.randomBytes(12);
      const body=await subtle.encrypt({name:'AES-GCM',iv,additionalData},key,bytes);
      return {combined:async()=>Buffer.concat([iv,Buffer.from(body)]).toString('base64')};
    },
    aesDecryptAsync(data,{key},{additionalData}){
      return subtle.decrypt({name:'AES-GCM',iv:data.subarray(0,12),additionalData},key,data.subarray(12));
    }
  };
  return createVault(native,{getItemAsync:async k=>keys.get(k),setItemAsync:async(k,v)=>keys.set(k,v)});
}
function adapter(db){
  return {openDatabaseAsync:async()=>({
    execAsync:x=>db.exec(x),getFirstAsync:(sql,...args)=>db.prepare(sql).get(...args),
    runAsync:(sql,...args)=>db.prepare(sql).run(...args)
  })};
}
test('offline courses expire, exclude access links and cannot cross sessions',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const keys=new Map(),make=()=>createCourseCache(adapter(db),vaultFor(keys));
  const acct={server:'https://test.invalid',id:'a',role:'parent',token:crypto.randomUUID()};
  const time=Date.now();
  const courses=[{title:'Private title',homework:[{text:'Алгебра',room:{sk:'secret'}}],lessons:[]}];
  await make().save(acct,courses,time);
  const value=db.prepare('SELECT data FROM course_cache').get().data;
  assert.ok(value.startsWith('aes1:'));
  assert.ok(!value.includes('Private title')&&!value.includes(acct.token));
  const cached=await make().load(acct,time+5);
  assert.deepEqual(cached.courses[0].homework,[{text:'Алгебра'}]);
  for(const changed of [{token:crypto.randomUUID()},{id:'b'},{role:'student'},{server:'https://other.invalid'}])
    await assert.rejects(make().load({...acct,...changed},time));
  assert.equal(await make().load(acct,time+86400000),null);
  const cache=make();
  await Promise.all([cache.save(acct,courses,time),cache.clear()]);
  assert.equal(await cache.load(acct),null);
});
test('old offline journal migrates only after key verification and stays intact if the vault is lost',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec('CREATE TABLE journals(owner TEXT PRIMARY KEY,data TEXT NOT NULL)');
  const acct={server:'https://test.invalid',id:'a'};
  const text=JSON.stringify({students:{s:{id:'s',name:'Private name'}},lessons:{}});
  db.prepare('INSERT INTO journals VALUES (?,?)').run(acct.server+'|a',text);
  const stored=()=>db.prepare('SELECT data FROM journals').get().data;
  const open=vault=>createJournal({sync:async()=>{throw Error('offline')}},crypto.randomBytes,acct,
    {SQLite:adapter(db),AppState:{currentState:'active'},tr:k=>k,vault});
  const failed=open({isSealed:()=>false,seal:async()=>{throw Error('vault unavailable')}});
  await failed.refresh();failed.clear();
  assert.equal(stored(),text);
  const keys=new Map(),j=open(vaultFor(keys));
  await j.refresh();j.clear();
  assert.equal(j.S.students.s.name,'Private name');
  const snapshot=stored();
  assert.ok(snapshot.startsWith('aes1:')&&!snapshot.includes('Private name'));
  const missing=open(vaultFor(new Map()));
  await missing.refresh();missing.clear();
  assert.equal(missing.st.error,'status.error');
  assert.equal(stored(),snapshot);
  const restored=open(vaultFor(keys));
  await restored.refresh();restored.clear();
  assert.equal(restored.S.students.s.name,'Private name');
});
test('real API and SQLite adapter: two devices, outage, restart, rejoin and account isolation',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-mobile-'));
  const srv=await start({adminToken:crypto.randomUUID(),port:0,dataDir:dir});
  const db=new DatabaseSync(path.join(dir,'cache.db'));
  const keys=new Map(),env={AppState:{currentState:'active'},tr:k=>k,SQLite:adapter(db)};
  const server='http://127.0.0.1:'+srv.port;
  let online=true;
  const call=async(path,body,acct)=>{
    if(!online)throw Error('offline');
    const r=await fetch(server+path,{method:'POST',headers:{'X-Client':'mobile','Content-Type':'application/json',Authorization:'Bearer '+(acct?.token||'')},body:JSON.stringify(body)});
    assert.ok(r.ok,'API '+r.status);return r.json();
  };
  const {token,account}=await call('/auth/register',{name:'Tutor',login:'tutor',password:crypto.randomUUID(),role:'teacher'});
  const acct={server,token,id:account.id};
  const make=(user=acct)=>createJournal({sync:(b,a)=>call('/api/sync',b,a)},crypto.randomBytes,user,{...env,vault:vaultFor(keys)});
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
