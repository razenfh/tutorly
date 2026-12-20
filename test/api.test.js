'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {start}=require('../server/server'), {createAuth}=require('../server/auth');
const {createActivity,silent}=require('../server/activity');
const OTP=require('../server/node_modules/otpauth');
const password=crypto.randomBytes(30).toString('hex');
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-api-'));
async function fixture(t){
  const dir=tmp(),adminToken=crypto.randomUUID();
  const s=await start({port:0,dataDir:dir,adminToken,otpKey:crypto.randomBytes(32)});
  t.after(()=>s.close());
  const base='http://127.0.0.1:'+s.port;
  async function call(user,url,body,status=200,method=body?'POST':'GET'){
    const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+(user?.token||'')},body:body&&JSON.stringify(body)});
    const j=await r.json();
    assert.equal(r.status,status,url+' '+(j.error||''));
    return j;
  }
  const account=(role,login=role)=>call(null,'/auth/register',{login,name:login,role,password},201);
  return {account,call,dir,base,adminToken};
}
test('password policy, sessions, TOTP enrolment, replay prevention and backup codes',async t=>{
  const {account,call,dir}=await fixture(t);
  await call(null,'/auth/register',{login:'user',name:'n',role:'student',password:'short'},400);
  const a=await account('teacher'),b=await call(null,'/auth/login',{login:'teacher',password});
  const other=(await call(a,'/auth/sessions')).sessions.find(s=>!s.current);
  await call(a,'/auth/sessions/'+other.id,null,200,'DELETE');await call(b,'/auth/me',null,401);
  const {secret}=await call(a,'/auth/factor',{action:'start',password});
  const code=new OTP.TOTP({secret}).generate();
  const {codes}=await call(a,'/auth/factor',{action:'confirm',code});
  assert.equal(codes.length,10);
  const login=(code,status)=>call(null,'/auth/login',{login:'teacher',password,code},status);
  await login(code,401);await login(codes[0],200);await login(codes[0],401);
  await call(a,'/auth/sessions/all',null,200,'DELETE');
  await call(a,'/auth/me',null,401);
  const data=fs.readFileSync(path.join(dir,'accounts.json'),'utf8');
  for(const sensitive of [password,secret,codes[0],a.token])assert.ok(!data.includes(sensitive));
});
test('teacher isolation, parent board is read only, audit and inbox scope',async t=>{
  const {account,call,base}=await fixture(t);
  const a=await account('teacher'),b=await account('teacher','second'),p=await account('parent');
  const room=await call(a,'/api/rooms',{},201);
  const lesson={id:'l',u:2,status:'done',paid:false,date:'2026-12-21',time:'11:00',studentId:'s',room};
  const req={since:0,changes:{students:[{id:'s',name:'Sensitive Name',pc:'ABCDEF23',note:'private',u:1}],lessons:[lesson]}};
  await call(a,'/api/sync',req);await call(a,'/api/sync',req);
  assert.equal((await call(b,'/api/sync',{since:0})).changes.lessons.length,0);
  await call(b,'/api/rooms/'+room.id,null,404,'DELETE');
  await call(p,'/api/sync',req,403);await call(p,'/api/audit',null,403);
  const {course}=await call(p,'/api/join',{code:'ABCDEF23'});
  await call(p,'/api/my/courses/'+course.cid+'/hw/x',{status:'submitted'},403);
  const key=course.lessons[0].room.sk;
  assert.notEqual(key,room.sk);
  const ws=new WebSocket(base.replace('http','ws')+'/ws?room='+room.id+'&key='+key);
  const msgs=[];
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('websocket timeout')),3000);
    ws.onmessage=e=>{
      const m=JSON.parse(e.data);msgs.push(m);
      if(m.t==='hello')ws.send(JSON.stringify({t:'ops',n:1,set:[{k:'rect',id:'x'}]}));
      if(m.t==='ack'){clearTimeout(timer);ws.close();resolve()}
    };
  });
  assert.equal(msgs[0].write,false);assert.ok(msgs.some(m=>m.t==='deny'));
  const history=await call(a,'/api/audit?kind=lessons');
  assert.equal(history.items.length,1);assert.ok(!JSON.stringify(history).includes(room.sk));
  assert.equal((await call(b,'/api/audit?kind=lessons')).items.length,0);
  assert.equal((await call(a,'/api/inbox')).unread,1);
  await call(a,'/api/inbox',{read:'all'});assert.equal((await call(a,'/api/inbox')).unread,0);
  const r=await fetch(base+'/auth/info',{headers:{Origin:'https://invalid.example'}});
  assert.equal(r.status,403);
  await call(a,'/api/sync',JSON.parse('{"constructor":{}}'),400);
});
test('daily reminders respect time zone, quiet hours, duplicate delivery and read state',()=>{
  const dir=tmp(),a={id:'one'},now=new Date('2026-12-20T21:00Z');
  const act=createActivity(dir,{},{}),p={...act.view(a.id).prefs,zone:'Europe/Kyiv',quiet:true};
  assert.ok(silent(p,now));act.update(a,{prefs:p});
  const r={lessons:[{id:'l',date:'2026-12-20',time:'23:15',status:'planned'}],homework:[]};
  act.remind(a,'t',r,now);act.remind(a,'t',r,now);
  assert.equal(act.view(a.id).items.length,1);assert.equal(act.view(a.id).items[0].quiet,true);
  act.update(a,{read:'all'});assert.equal(createActivity(dir,{},{}).view(a.id).unread,0);
});
test('absolute expiration and migration of original scrypt records',async()=>{
  const dir=tmp(),file=path.join(dir,'accounts.json'),salt=crypto.randomBytes(16);
  const old={id:'id',salt:salt.toString('hex'),hash:crypto.scryptSync(password,salt,64).toString('hex'),role:'teacher',login:'old',name:'t',m:[]};
  fs.writeFileSync(file,JSON.stringify({accounts:{id:old},sessions:{}}));
  const {token}=await createAuth(dir).login('old',password);
  const db=JSON.parse(fs.readFileSync(file));assert.equal(db.accounts.id.kdf,2);
  Object.values(db.sessions)[0].created=Date.now()-31*86400000;fs.writeFileSync(file,JSON.stringify(db));
  assert.equal(createAuth(dir).session(token),null);
});
