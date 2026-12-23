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
test('parent request, teacher reply and board archival only after confirmed deletion',async t=>{
  const {account,call,dir}=await fixture(t);
  const a=await account('teacher'),p=await account('parent');
  const room=await call(a,'/api/rooms',{},201);
  const l={id:'l',u:2,status:'planned',date:'2026-12-21',time:'11:00',studentId:'s',room};
  const initial=await call(a,'/api/sync',{since:0,changes:{students:[{id:'s',name:'Test',pc:'ABCDEF23',u:1}],lessons:[l]}});
  const {course}=await call(p,'/api/join',{code:'ABCDEF23'});
  const url='/api/my/courses/'+course.cid+'/requests';
  const req={lessonId:'l',reason:'reschedule',date:l.date,time:'12:00'};
  const q=await call(p,url,req,201);
  assert.equal(q.by,'parent');
  await call(p,url,req,400);
  const {rev,changes}=await call(a,'/api/sync',{since:initial.rev});
  assert.equal(changes.requests.length,1);
  const reply=await call(a,'/api/sync',{since:rev,changes:{
    requests:[{...changes.requests[0],status:'accepted',u:Date.now()}],
    lessons:[{...l,time:req.time,u:Date.now()}]}});
  const view=(await call(p,'/api/my/courses')).courses[0];
  assert.equal(view.requests[0].status,'accepted');
  assert.equal(view.lessons[0].time,req.time);
  const left=async()=> (await call(a,'/api/audit?type=leave')).items.length;
  assert.equal(await left(),0);
  await call(p,url.replace('/requests',''),null,200,'DELETE');
  assert.equal(await left(),1);
  const del={tomb:[{k:'lessons',id:'l',u:Date.now()}]};
  await call(a,'/api/sync',{since:initial.rev,changes:del},409);
  assert.ok(fs.existsSync(path.join(dir,'rooms',room.id+'.json')));
  await call(a,'/api/sync',{since:reply.rev,changes:del});
  assert.ok(fs.existsSync(path.join(dir,'rooms-deleted',room.id+'.json')));
  await call(a,'/api/rooms/'+room.id,null,404,'DELETE');
});
test('recovery is single-use, revokes old sessions and emits one notification',async t=>{
  const {account,call,adminToken}=await fixture(t),admin={token:adminToken};
  const a=await account('teacher');
  await call(a,'/admin/reset',{login:'teacher'},401);
  const reset=await call(admin,'/admin/reset',{login:'teacher'});
  await call(a,'/auth/me',null,401);
  const credentials={login:'teacher',password:reset.password};
  const b=await call(null,'/auth/login',credentials);
  await call(null,'/auth/login',credentials,401);
  assert.equal((await call(b,'/api/inbox')).unread,1);
  await call(b,'/auth/password',{old:reset.password,new:password});
  await call(null,'/auth/login',{login:'teacher',password});
  const events=(await call(b,'/api/audit?type=reset')).items;
  assert.equal(events.length,1);assert.equal(events[0].role,'admin');
});
test('teacher removal revokes old board links and archives records, other teachers keep their courses',async t=>{
  const {account,call,base,adminToken,dir}=await fixture(t);
  const a=await account('teacher'),b=await account('teacher','second'),p=await account('parent');
  const room=await call(a,'/api/rooms',{},201);
  for(const [teacher,pc] of [[a,'ABCDEF23'],[b,'ABCDEF24']]){
    await call(teacher,'/api/sync',{since:0,changes:{students:[{id:'s',name:'Test',pc,u:1}]}});
    await call(p,'/api/join',{code:pc});
  }
  await call(a,'/api/members/s/'+p.account.id+'/reset',{},403);
  await call({token:adminToken},'/admin/accounts/teacher',null,200,'DELETE');
  assert.equal((await call(p,'/api/my/courses')).courses.length,1);
  assert.equal(fs.readdirSync(path.join(dir,'teachers-deleted')).length,1);
  await call(a,'/auth/me',null,401);
  const ws=new WebSocket(base.replace('http','ws')+'/ws?room='+room.id+'&key='+room.sk);
  const message=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('websocket timeout')),3000);
    ws.onmessage=e=>{clearTimeout(timer);resolve(JSON.parse(e.data));ws.close()};
  });
  assert.equal(message.code,'auth');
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

test('restart drains a committed journal batch once even after partial delivery',async t=>{
  const dir=tmp(), adminToken=crypto.randomUUID();
  const auth=createAuth(dir);
  const {account,token}=await auth.register({name:'Teacher',login:'recover',role:'teacher',password});
  const folder=path.join(dir,'teachers',account.id);
  const file=path.join(folder,'journal.json');
  const {spawnSync}=require('node:child_process');
  const child=spawnSync(process.execPath,['-e',`
    const [root,folder,id]=process.argv.slice(1);
    const auth=require('./server/auth').createAuth(root);
    const activity=require('./server/activity').createActivity(root,auth,{});
    const j=require('./server/journal').createJournal(folder,(...args)=>{
      activity.event(id,...args);
      process.exit(75);
    });
    const lesson={studentId:'s',status:'done',date:'2026-12-20',time:'14:00',u:1,paid:true,topic:'private text'};
    j.syncBody({since:0,changes:{lessons:[{...lesson,id:'first'},{...lesson,id:'second'}]}},auth.getById(id));
  `,dir,folder,account.id],{cwd:path.join(__dirname,'..'),windowsHide:true});
  assert.equal(child.status,75);
  const pending=JSON.parse(fs.readFileSync(file)).outbox;
  assert.equal(pending.length,2);
  assert.doesNotMatch(JSON.stringify(pending),/private text|recover|hash|salt|token/);
  const ids=pending.map(x=>x[6].id).sort();
  for(let attempt=0;attempt<2;attempt++){
    const s=await start({port:0,dataDir:dir,adminToken});
    try{
      const get=async url=>(await fetch('http://127.0.0.1:'+s.port+url,{headers:{Authorization:'Bearer '+token}})).json();
      const audit=await get('/api/audit?kind=lessons');
      assert.deepEqual(audit.items.map(e=>e.id).sort(),ids);
      const box=await get('/api/inbox');
      assert.deepEqual(box.items.map(x=>x.ref).sort(),['first','second']);
      assert.equal(JSON.parse(fs.readFileSync(file)).outbox,undefined);
    }finally{await s.close()}
  }
});

test('Electron file origin opens authenticated board without relaxing HTTP or web origin checks',async t=>{
  const {account,call,base}=await fixture(t);
  const a=await account('teacher');
  const room=await call(a,'/api/rooms',{},201);
  const WS=require('../server/node_modules/ws');
  function first(origin,key){
    return new Promise((resolve,reject)=>{
      const ws=new WS(base.replace('http','ws')+'/ws?room='+room.id+'&key='+key,{origin});
      const timer=setTimeout(()=>{ws.terminate();reject(Error('board timeout'));},3000);
      ws.once('message',raw=>{clearTimeout(timer);resolve(JSON.parse(raw));ws.close();});
      ws.once('error',err=>{clearTimeout(timer);reject(err);});
    });
  }
  const hello=await first('file://',room.tk);
  assert.equal(hello.t,'hello');assert.equal(hello.role,'tutor');
  assert.equal((await first('null',room.sk)).role,'student');
  assert.deepEqual(await first('file://','invalid'),{t:'error',code:'auth'});
  await assert.rejects(first('https://invalid.example',room.tk));
  assert.equal((await fetch(base+'/auth/info',{headers:{Origin:'file://'}})).status,403);
});
