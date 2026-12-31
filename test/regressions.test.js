'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),net=require('node:net'),vm=require('node:vm');
const sharp=require('../server/node_modules/sharp');
const {start}=require('../server/server');
const Replica=require('../mobile/src/replica');
const google=require('../desktop/google');
const password=crypto.randomBytes(30).toString('hex');
const sha=s=>crypto.createHash('sha256').update(s).digest('base64url');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function fixture(t,extra={}){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-regress-'));
  const opts={port:0,dataDir,adminToken:crypto.randomUUID(),...extra};
  const f={dataDir,s:await start(opts)};
  t.after(()=>f.s?.close());
  f.base=()=>'http://127.0.0.1:'+f.s.port;
  f.stop=async()=>{await f.s.close();f.s=null};
  f.start=async()=>{f.s=await start(opts)};
  f.raw=async(user,url,body,headers={})=>{
    const bytes=Buffer.isBuffer(body);
    const r=await fetch(f.base()+url,{method:body?'POST':'GET',headers:{'Content-Type':bytes?'application/octet-stream':'application/json',Authorization:'Bearer '+(user?.token||''),...headers},
      body:bytes?body:body&&JSON.stringify(body)});
    return {status:r.status,json:await r.json().catch(()=>null)};
  };
  f.call=async(user,url,body,status=200)=>{
    const r=await f.raw(user,url,body);
    assert.equal(r.status,status,url+' '+(r.json?.error||''));
    return r.json;
  };
  f.account=(role,login=role)=>f.call(null,'/auth/register',{role,login,name:login,password},201);
  return f;
}
const student={id:'s',name:'Alice',sc:'ABCDEF23',u:1};
const lesson={id:'l',studentId:'s',date:'2026-12-31',time:'10:00',status:'planned',dur:60,price:100,paid:false,u:1};
const task={id:'h',studentId:'s',text:'Exercise',status:'given',u:1};
const op=(kind,value,version=0)=>({kind,id:value.id,op:'o'+crypto.randomBytes(8).toString('hex'),version,value});

/* ---------- Google ---------- */
const googleOpts={googleClientId:'test',googleVerify:async()=>({sub:'victim',email:'victim@example.com',name:'Victim'})};
test('Google: whoever sent the sign-in link cannot get the session',async t=>{
  const {raw,call}=await fixture(t,googleOpts);
  const state=crypto.randomBytes(24).toString('base64url');
  const verifier=crypto.randomBytes(32).toString('base64url');
  // The old request, which returned the session to anybody who knew the state.
  await call(null,'/auth/google',{credential:'x',role:'teacher',state},400);
  const done=await call(null,'/auth/google',{credential:'x',role:'teacher',state,challenge:sha(verifier)});
  assert.equal(done.token,undefined);
  const poll=await raw(null,'/auth/google/poll?state='+state);
  assert.equal(poll.status,426);assert.equal(poll.json.token,undefined);
  assert.match(poll.json.message,/Обновите/);
  // The attacker knows the verifier but not the code, a local listener sees the code but not the verifier.
  for(const code of ['',state,sha('guess')])await call(null,'/auth/google/token',{code,verifier},401);
  await call(null,'/auth/google/token',{code:done.code,verifier:crypto.randomBytes(32).toString('base64url')},401);
  await call(null,'/auth/google/token',{code:done.code,verifier},401);
});
test('Google: the desktop receives the code on its own loopback port and signs in',async t=>{
  const {base,call}=await fixture(t,googleOpts);
  let page;
  const run=google.login({server:base(),lang:'uk',done:'<b>ok</b>',open:async url=>{
    page=new URL(url);
    const q=page.searchParams;
    assert.equal(page.pathname,'/auth/google');assert.equal(q.get('lang'),'uk');
    const {code}=await call(null,'/auth/google',{credential:'x',role:'teacher',challenge:q.get('challenge')});
    const back='http://127.0.0.1:'+q.get('port')+'/auth/google?code='+code+'&state=';
    assert.equal((await fetch(back+'wrong')).status,404);
    assert.equal((await fetch(back+q.get('state'),{method:'POST'})).status,404);
    const r=await fetch(back+q.get('state'));
    assert.equal(r.status,200);assert.ok(!(await r.text()).includes('<b>'));
  }});
  const grant=await run.result;
  assert.ok(!page.href.includes(grant.verifier));
  const {token}=await call(null,'/auth/google/token',grant);
  assert.equal((await call({token},'/auth/me')).account.name,'Victim');
  await assert.rejects(fetch('http://127.0.0.1:'+page.searchParams.get('port')+'/'));
});
test('Google: desktop sign-in can be cancelled, times out and reports a browser failure',async()=>{
  const never=()=>new Promise(()=>{});
  let opened=0;
  const now=google.login({server:'https://example.invalid',open:async()=>{opened++}});now.cancel();
  await assert.rejects(now.result,{code:'cancelled'});await pause(20);assert.equal(opened,0);
  await assert.rejects(google.login({server:'https://example.invalid',open:never,timeout:20}).result,{code:'timeout'});
  await assert.rejects(google.login({server:'https://example.invalid',open:async()=>{throw Error('no browser')}}).result,{code:'failed'});
});
test('Google: the web page returns the code only to this device',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../server/public/signin.js'),'utf8');
  async function visit(search){
    const nodes={},posted=[];
    const element=()=>({hidden:true,value:'',textContent:'',addEventListener(){},setAttribute(){},appendChild(){}});
    let credential;
    const location={search:'?'+new URLSearchParams(search)};
    vm.runInNewContext(source,{URLSearchParams,encodeURIComponent,location,
      document:{getElementById:id=>nodes[id]??=element(),createElement:element,documentElement:{dataset:{}},head:{appendChild:s=>setImmediate(()=>s.onload())}},
      window:{google:{accounts:{id:{initialize:o=>{credential=o.callback},renderButton(){}}}}},
      fetch:async(url,o)=>{if(o)posted.push(JSON.parse(o.body));return {status:200,json:async()=>o?{ok:true,code:'CODE'}:{googleClientId:'x'}}}});
    await pause(20);
    credential?.({credential:'jwt'});
    await pause(20);
    return {href:location.href,posted,err:nodes.err.textContent};
  }
  const state='s'.repeat(43),challenge='c'.repeat(43);
  assert.equal((await visit({state,challenge,port:'50123'})).href,'http://127.0.0.1:50123/auth/google?code=CODE&state='+state);
  assert.equal((await visit({state,challenge,app:'1'})).href,'tutorly://auth/google?code=CODE&state='+state);
  for(const bad of [{port:'80'},{port:'99999'},{port:'50123@evil.example'},{port:'evil',app:'1'},{app:'https://evil.example'},{}]){
    const r=await visit({state,challenge,...bad});
    assert.equal(r.href,undefined);assert.equal(r.posted.length,0);
  }
  const old=await visit({state});
  assert.equal(old.err,'srv.googleUpdate');assert.equal(old.posted.length,0);
});
test('Google: the phone accepts only its own answer',async()=>{
  // api.js is an ES module without React, load it as such.
  const text=fs.readFileSync(path.join(__dirname,'../mobile/src/api.js'),'utf8').replace(/^import .*$/m,'const tr=k=>k;');
  const {googleCode}=await import('data:text/javascript,'+encodeURIComponent(text));
  const state='s'.repeat(24),code='c'.repeat(43),url='tutorly://auth/google?code='+code+'&state='+state;
  assert.equal(googleCode(url,state),code);
  for(const bad of [url.replace(state,'x'),'https://evil.example/?code='+code+'&state='+state,'tutorly://other?code='+code+'&state='+state,'',null])assert.equal(googleCode(bad,state),'');
  assert.equal(googleCode('tutorly://auth/google?code='+code+'&state=',''),'');
});

/* ---------- audit log ---------- */
for(const [name,tail] of [['torn line','{"id":"half","ti'],['zero-filled block','\0'.repeat(512)]])
test('audit log: server starts after a power cut with a '+name+' and loses no event',async t=>{
  const f=await fixture(t),{call,dataDir}=f;
  const a=await f.account('teacher');
  await call(a,'/api/sync',{v:2,epoch:'',since:0,ops:[op('students',student)]});
  await f.stop();
  const file=path.join(dataDir,'teachers',a.account.id,'journal.json'),journal=JSON.parse(fs.readFileSync(file));
  const receipt={id:crypto.randomUUID(),time:new Date().toISOString()};
  journal.outbox=[['edit','students','s',{studentId:'s'},{studentId:'s'},{id:a.account.id,role:'teacher'},receipt]];
  fs.writeFileSync(file,JSON.stringify(journal));
  const log=path.join(dataDir,'audit',receipt.time.slice(0,10)+'.jsonl');
  fs.appendFileSync(log,tail);
  await f.start();
  const items=async()=>(await call(a,'/api/audit?kind=students')).items;
  assert.deepEqual((await items()).map(e=>e.type),['edit','create']);
  assert.equal((await items())[0].id,receipt.id);
  assert.equal(JSON.parse(fs.readFileSync(file)).outbox,undefined);
  await f.stop();await f.start();
  assert.equal((await items()).length,2);
});

/* ---------- photos and board connections ---------- */
async function connect(base,{id,sk}){
  const ws=new WebSocket(base.replace('http','ws')+'/ws?room='+id+'&key='+sk);
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('no hello')),3000);
    ws.onmessage=({data})=>{const m=JSON.parse(data);if(m.t==='hello'){clearTimeout(timer);ws.close();resolve(m)}};
  });
}
test('lost homework photo: board, sync and other clients keep working',async t=>{
  const f=await fixture(t),{call,dataDir}=f;
  const a=await f.account('teacher');
  const png=await sharp({create:{width:40,height:20,channels:3,background:'#fff'}}).png().toBuffer();
  const [one,two]=[await call(a,'/api/photos',png,201),await call(a,'/api/photos',png,201)];
  const h={...task,photos:[one.id,two.id]};
  const first=await call(a,'/api/sync',{v:2,epoch:'',since:0,ops:[op('students',student),op('homework',h)]});
  const room=await call(a,'/api/homework/h/board',{});
  assert.equal((await connect(f.base(),room)).els.length,2);
  await f.stop();
  const file=path.join(dataDir,'rooms',room.id+'.json'),saved=JSON.parse(fs.readFileSync(file));
  saved.els=[];fs.writeFileSync(file,JSON.stringify(saved));
  const photo=path.join(dataDir,'teachers',a.account.id,'photos',one.id+'.webp');
  fs.rmSync(photo);
  await f.start();
  // Before the fix this connection ended the process.
  assert.deepEqual((await connect(f.base(),room)).els.map(e=>e.photo),[two.id]);
  fs.writeFileSync(path.join(path.dirname(photo),two.id+'.webp.json'),'{"wid');
  assert.deepEqual((await connect(f.base(),room)).els.map(e=>e.photo),[two.id]);
  const version=first.delta.find(x=>x.kind==='homework').version+1; // the board was written into the homework
  const current=await call(a,'/api/sync',{v:2,epoch:first.epoch,since:first.rev,ops:[]});
  const value=current.delta.find(x=>x.kind==='homework').value;
  const edit=await call(a,'/api/sync',{v:2,epoch:first.epoch,since:current.rev,ops:[op('homework',{...value,text:'edited',u:5},version)]});
  assert.equal(edit.ack.length,1);
});
test('a malformed frame from a rejected board client does not end the process',async t=>{
  const {base,call}=await fixture(t);
  await new Promise((resolve,reject)=>{
    const c=net.connect(new URL(base()).port,'127.0.0.1',()=>c.write(Buffer.concat([
      Buffer.from('GET /ws?room=x&key=y HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: '+crypto.randomBytes(16).toString('base64')+'\r\n\r\n'),
      Buffer.from([0xff,0x80,0,0,0,0])])));
    c.on('close',resolve);c.on('error',reject);c.resume();
  });
  await pause(50);
  assert.equal((await call(null,'/auth/info')).google,false);
});

/* ---------- sync ---------- */
function device(f,user){
  const S={},d=Replica.create(S,()=>'o'+crypto.randomBytes(8).toString('hex'));
  return {S,...d,
    put(kind,r){S[kind][r.id]={...r,u:(S[kind][r.id]?.u||0)+1};d.queue(kind,r.id)},
    async sync(){const q=d.request();return {sent:q.ops.length,again:d.receive(q,await f.call(user,'/api/sync',q))}}};
}
test('sync: refused records wait for an edit, everything else is saved',async t=>{
  const f=await fixture(t),a=await f.account('teacher'),d=device(f,a);
  d.put('students',student);d.put('lessons',lesson);
  d.put('lessons',{...lesson,id:'negative',price:-1});
  d.put('students',{id:'long',name:'я'.repeat(201)});
  d.put('homework',{...task,photos:['a'.repeat(24)]});
  d.put('homework',{...task,id:'huge',text:'я'.repeat(3e6)});
  const first=await d.sync();
  assert.equal(first.sent,5);assert.equal(first.again,false,'a refused record must not start a resend loop');
  assert.deepEqual(d.rejected().sort((x,y)=>x.key<y.key?-1:1),[
    {key:'homework/h',error:'photo'},{key:'homework/huge',error:'invalid'},{key:'lessons/negative',error:'invalid'},{key:'students/long',error:'invalid'}]);
  assert.equal((await d.sync()).sent,0);
  const other=device(f,a);await other.sync();
  assert.deepEqual(Object.keys(other.S.lessons),['l']);assert.deepEqual(Object.keys(other.S.students),['s']);
  // Corrected and new records go out, the rest still waits and nothing local is lost.
  d.put('lessons',{...lesson,id:'negative',price:1});d.put('lessons',{...lesson,id:'next'});
  assert.equal((await d.sync()).sent,2);await other.sync();
  assert.deepEqual(Object.keys(other.S.lessons).sort(),['l','negative','next']);
  assert.equal(d.rejected().length,3);assert.equal(d.S.students.long.name.length,201);
});
test('sync: clients without per-record refusals keep the old all-or-nothing answer',async t=>{
  const {call,account}=await fixture(t),a=await account('teacher');
  const bad={...lesson,price:-1},ops=[op('students',student),op('lessons',bad)];
  await call(a,'/api/sync',{v:2,epoch:'',since:0,ops},400);
  await call(a,'/api/sync',{since:0,changes:{students:[student],lessons:[bad]}},400);
  const ok=await call(a,'/api/sync',{v:2,epoch:'',since:0,ops:ops.slice(0,1)});
  assert.equal(ok.ack.length,1);assert.equal('rejected' in ok,false);
  // A malformed envelope is a client bug, not a bad record.
  await call(a,'/api/sync',{v:2,partial:true,epoch:ok.epoch,since:ok.rev,ops:[{...op('lessons',lesson),kind:'unknown'}]},400);
  const old=Replica.create({},()=>'x');
  assert.equal(old.receive(old.request(),{...ok,ack:[],delta:[]}),false,'an old server does not send the rejected list');
});
test('sync: a photo of another teacher is refused without revealing or attaching it',async t=>{
  const f=await fixture(t),a=await f.account('teacher'),b=await f.account('teacher','second');
  const {id}=await f.call(a,'/api/photos',await sharp({create:{width:9,height:9,channels:3,background:'#fff'}}).png().toBuffer(),201);
  const d=device(f,b);
  d.put('students',student);d.put('homework',{...task,photos:[id]});await d.sync();
  assert.deepEqual(d.rejected(),[{key:'homework/h',error:'photo'}]);
  await f.call(b,'/api/homework/h/board',{},404);
});

/* ---------- login limits ---------- */
test('login: failures from other networks do not lock the owner out, guessing stays limited',async t=>{
  const f=await fixture(t,{trustProxy:true});
  const login=(ip,pw=password,name='teacher')=>f.raw(null,'/auth/login',{login:name,password:pw},{'X-Forwarded-For':ip}).then(r=>r.status);
  const home='198.51.100.7';
  assert.equal((await f.raw(null,'/auth/register',{role:'teacher',login:'teacher',name:'T',password},{'X-Forwarded-For':home})).status,201);
  for(let i=0;i<10;i++)assert.equal(await login('203.0.113.1','wrong'),401);
  assert.equal(await login('203.0.113.1'),429,'the guessing network is stopped, even with the right password');
  assert.equal(await login('192.0.2.50'),200,'the owner on a new network still gets in');
  // Many networks together: strangers are stopped, networks the owner used before are not.
  await Promise.all(Array.from({length:50},(_,i)=>login('203.0.113.'+(2+i%5),'wrong')));
  assert.equal(await login('192.0.2.99'),429);
  assert.equal(await login(home),200);assert.equal(await login('192.0.2.50'),200);
  assert.equal(await login('192.0.2.99',password,'nobody'),401,'other logins are not affected');
  const saved=fs.readFileSync(path.join(f.dataDir,'accounts.json'),'utf8');
  assert.ok(!saved.includes(home));
  await f.stop();await f.start();
  assert.equal(await login(home),200);
});
test('login: second-factor guessing is limited across networks, only for those who know the password',async t=>{
  const f=await fixture(t,{trustProxy:true,otpKey:crypto.randomBytes(32)}),a=await f.account('teacher');
  const {secret}=await f.call(a,'/auth/factor',{action:'start',password});
  const totp=new (require('../server/node_modules/otpauth').TOTP)({secret});
  const {codes}=await f.call(a,'/auth/factor',{action:'confirm',code:totp.generate()});
  const login=(ip,body)=>f.raw(null,'/auth/login',{login:'teacher',...body},{'X-Forwarded-For':ip}).then(r=>r.status);
  await Promise.all(Array.from({length:12},(_,i)=>login('203.0.113.'+i,{password:'wrong',code:'000000'})));
  for(let i=0;i<10;i++)assert.equal(await login('198.51.100.'+i,{password,code:'abcdef'}),401);
  assert.equal(await login('192.0.2.1',{password,code:codes[0]}),429);
});
test('login: one IPv6 network counts as one client, mapped IPv4 as the same address',async t=>{
  const f=await fixture(t,{trustProxy:true});
  const login=ip=>f.raw(null,'/auth/login',{login:'teacher',password:'wrong'},{'X-Forwarded-For':ip}).then(r=>r.status);
  await f.account('teacher');
  for(let i=1;i<=10;i++)assert.equal(await login('2001:db8:0:1::'+i.toString(16)),401);
  assert.equal(await login('2001:0db8:0000:0001:ffff:1:2:3'),429);
  assert.equal(await login('2001:db8:0:2::1'),401);
  await Promise.all(Array.from({length:10},(_,i)=>login(i%2?'203.0.113.9':'::ffff:203.0.113.9')));
  assert.equal(await login('203.0.113.9'),429);
});
