'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createJournal}=require('../server/journal');
const replica=require('../mobile/src/replica');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'sync-'));
const lesson={id:'abc',studentId:'s',status:'planned',time:'12:00',date:'2026-12-21',paid:false,u:2};
function device(S={}) {
  const d=replica.create(S,()=>crypto.randomUUID());
  return {S,...d,put(p){S.lessons.abc={...lesson,...S.lessons.abc,...p};d.queue('lessons','abc')},
    sync(j){const req=d.request();return d.receive(req,j.syncBody(req))}};
}
test('simultaneous edits merge separate fields, same field requires a choice',()=>{
  const j=createJournal(temp()), a=device(),b=device();
  a.put({});a.sync(j);b.sync(j);
  a.put({paid:true});b.put({time:'13:00'});a.sync(j);b.sync(j);b.sync(j);a.sync(j);
  assert.equal(a.S.lessons.abc.time,'13:00');assert.equal(b.S.lessons.abc.paid,true);
  a.put({time:'14:00'});b.put({time:'15:00'});a.sync(j);b.sync(j);
  assert.ok(b.S.sync.conflicts['lessons/abc']);assert.equal(b.request().ops.length,0);
  b.resolve('lessons/abc',true);b.sync(j);a.sync(j);
  assert.equal(a.S.lessons.abc.time,'15:00');
});
test('an unchanged operation clears the queue without duplicating a record',()=>{
  const j=createJournal(temp()),a=device();
  a.put({});a.sync(j);
  a.put({});assert.equal(a.sync(j),false);
  assert.equal(a.request().ops.length,0);
  assert.equal(j._st().rev,1);
});
test('offline restart, lost ack, retry, edit in flight, tombstone vs stale write',()=>{
  const dir=temp();let j=createJournal(dir),a=device(),b=device();
  a.put({}); const req=a.request();j.syncBody(req);
  j=createJournal(dir);a=device(JSON.parse(JSON.stringify(a.S)));a.sync(j);
  assert.equal(j._st().rev,1);b.sync(j);
  a.put({paid:true});const slow=a.request();a.put({time:'16:00'});a.receive(slow,j.syncBody(slow));
  assert.equal(a.request().ops.length,1);a.sync(j);
  delete a.S.lessons.abc; a.queue('lessons','abc');a.sync(j);
  b.put({u:999});b.sync(j);assert.ok(b.S.sync.conflicts['lessons/abc']);
  b.resolve('lessons/abc',false);assert.equal(b.S.lessons.abc,undefined);
});
test('legacy client reads and writes, stale write rejected, replay of v1 migration and interrupted temp',()=>{
  const dir=temp(),file=path.join(dir,'journal.json');
  const old={epoch:'old',items:{lessons:{abc:{r:lesson,rv:1}}},rev:1,tomb:{}};
  fs.writeFileSync(file,JSON.stringify(old));fs.writeFileSync(file+'.tmp','{');
  let j=createJournal(dir);assert.equal(j.sync(0,{}).changes.lessons.length,1);
  j.sync(1,{lessons:[{...lesson,paid:true,u:4}]});
  assert.throws(()=>j.sync(1,{lessons:[lesson]}),{code:'conflict'});
  j=createJournal(dir);assert.equal(j._st().rev,2);
  assert.deepEqual(JSON.parse(fs.readFileSync(file+'.v1.bak')),old);
  assert.throws(()=>j.sync(2,{lessons:[{...lesson,date:'2025-02-31'}]}));
});
test('epoch replacement keeps unsent data and conflict blocks a payment batch',()=>{
  const a=device(),j=createJournal(temp()),j2=createJournal(temp());
  a.put({});a.sync(j);a.put({paid:true});a.sync(j2);a.sync(j2);
  assert.ok(j2._st().items.lessons.abc.r.paid);
  const b=device();b.sync(j2);b.put({time:'14:00'});b.sync(j2);
  a.put({time:'13:00'});a.S.students.s={id:'s',name:'Student',u:3,credit:43};a.queue('students','s');a.sync(j2);
  assert.equal(j2.studentRec('s'),null);assert.equal(a.request().ops.length,0);
});
