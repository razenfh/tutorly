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
  const f={dataDir,adminToken:opts.adminToken,s:await start(opts)};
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

/* ---------- stale forms ---------- */
test('form: only edited fields are saved, the same field changed elsewhere needs a second look',()=>{
  const {applyForm}=Replica;
  const opened={...task,room:{id:'r'}},initial={text:'Exercise',status:'given',due:'',photos:[]};
  const submitted={...opened,status:'submitted',sub:5,u:9};
  // The student handed the work in while the teacher was fixing the text.
  const r=applyForm(opened,initial,{...initial,text:'Exercise 2'},submitted);
  assert.deepEqual(r,{record:{...submitted,text:'Exercise 2'},clash:[],deleted:false,changed:true});
  assert.equal(applyForm(opened,initial,initial,submitted).changed,false);
  const both=applyForm(opened,initial,{...initial,status:'checked'},submitted);
  assert.deepEqual(both.clash,['status']);
  // Confirmed: the current record becomes the base.
  assert.deepEqual(applyForm(submitted,initial,{...initial,status:'checked'},submitted),{record:{...submitted,status:'checked'},clash:[],deleted:false,changed:true});
  assert.deepEqual(applyForm(opened,initial,{...initial,status:'submitted'},submitted).clash,[],'the same answer is not a conflict');
  assert.deepEqual(applyForm(opened,initial,{...initial,photos:['a']},{...opened,photos:['b']}).clash,['photos']);
  const gone=applyForm(opened,initial,{...initial,text:'New'},null);
  assert.ok(gone.deleted);assert.equal(gone.record.text,'New');assert.equal('room' in gone.record,false,'its board is already archived');
});
test('form: a student submission survives a teacher edit through the real API',async t=>{
  const f=await fixture(t),a=await f.account('teacher'),p=await f.account('student'),d=device(f,a);
  d.put('students',student);d.put('homework',task);await d.sync();
  const {course}=await f.call(p,'/api/join',{code:student.sc});
  const opened=d.S.homework.h,initial={text:opened.text,status:opened.status};
  await f.call(p,'/api/my/courses/'+course.cid+'/hw/h',{status:'submitted'});
  await d.sync();
  d.put('homework',Replica.applyForm(opened,initial,{...initial,text:'fixed'},d.S.homework.h).record);await d.sync();
  const h=(await f.call(p,'/api/my/courses')).courses[0].homework[0];
  assert.equal(h.status,'submitted');assert.equal(h.text,'fixed');
});

/* ---------- board size, memory, limits and archive ---------- */
async function board(f,{id,tk,sk}){
  const ws=new WebSocket(f.base().replace('http','ws')+'/ws?room='+id+'&key='+(tk||sk)),got=[],waiting=[];
  ws.onmessage=({data})=>{const m=JSON.parse(data);got.push(m);for(const w of waiting.splice(0))w()};
  const wait=async fn=>{for(const end=Date.now()+8000;Date.now()<end;){const m=got.find(fn);if(m)return m;await Promise.race([new Promise(r=>waiting.push(r)),pause(200)])}throw Error('board timeout')};
  const hello=await wait(m=>m.t==='hello');
  let n=0;
  return {hello,got,close:()=>new Promise(r=>{ws.onclose=r;ws.close()}),
    ops(set,del=[]){const i=++n;ws.send(JSON.stringify({t:'ops',n:i,set,del}));return wait(m=>m.t==='ack'&&m.n===i)}};
}
const block=(id,size=290000)=>({id,k:'text',x:1,y:1,t:'x'.repeat(size)});
test('board: drawings have a size limit, an oversized old board stays whole and can shrink',async t=>{
  const f=await fixture(t),a=await f.account('teacher');
  const room=await f.call(a,'/api/rooms',{},201),b=await board(f,room);
  let last;
  for(let i=0;i<25&&!last?.fix;i++)last=await b.ops([0,1,2].map(k=>block('e'+i+'_'+k)));
  assert.ok(last.fix.full.length,'the limit was never reached');
  assert.deepEqual(last.fix.del.sort(),last.fix.full.sort());
  assert.ok(b.got.some(m=>m.t==='deny'&&m.why==='full'));
  assert.equal((await b.ops([block('e0_0',10)],['e0_1','e0_2'])).fix,undefined);
  assert.equal((await b.ops([block('again')])).fix,undefined,'freed space can be used again');
  await b.close();await f.stop();
  const file=path.join(f.dataDir,'rooms',room.id+'.json'),saved=JSON.parse(fs.readFileSync(file));
  assert.ok(fs.statSync(file).size<21.5*1024*1024);
  // A board that grew before the limit existed.
  const old=Array.from({length:100},(_,i)=>block('old'+i));
  fs.writeFileSync(file,JSON.stringify({...saved,els:old}));
  await f.start();
  const c=await board(f,room);
  assert.equal(c.hello.els.length,100);
  assert.deepEqual((await c.ops([block('more',10)])).fix.full,['more']);
  const same=await c.ops([{...block('old1'),x:2},block('old2',5)],['old3']);
  assert.equal(same.fix,undefined);
  await c.close();await f.stop();
  assert.equal(JSON.parse(fs.readFileSync(file)).els.length,99);
  await f.start();
});
test('board: a moved picture cannot carry extra data past the limits',async t=>{
  const f=await fixture(t),a=await f.account('teacher'),b=await board(f,await f.call(a,'/api/rooms',{},201));
  const src='data:image/png;base64,'+'A'.repeat(440000),img={id:'img',k:'image',x:0,y:0,w:10,h:10};
  assert.equal((await b.ops([{...img,src}])).fix,undefined);
  assert.equal((await b.ops([{...img,x:5,src:''}])).fix,undefined);
  // Together over the per-object limit: such an object would be dropped at the next load.
  assert.equal((await b.ops([{...img,src:'',junk:'x'.repeat(100000)}])).fix.set[0].x,5);
});
test('rooms: boards nobody watches leave memory, unsaved and open ones stay',async t=>{
  const f=await fixture(t,{roomIdle:150}),a=await f.account('teacher'),p=await f.account('parent');
  const list=[];
  for(let i=0;i<8;i++)list.push(await f.call(a,'/api/rooms',{},201));
  const lessons=list.map((r,i)=>({...lesson,id:'l'+i,room:{id:r.id,tk:r.tk,sk:r.sk}}));
  await f.call(a,'/api/sync',{v:2,epoch:'',since:0,ops:[op('students',{...student,pc:'ABCDEF24'}),...lessons.map(l=>op('lessons',l))]});
  const open=await board(f,list[0]);
  await open.ops([{id:'kept',k:'rect',x:1,y:1,w:5,h:5}]);
  await pause(400);
  const {rooms}=f.s._t;
  assert.deepEqual([...rooms.keys()],[list[0].id]);
  // The parent gets the read-only keys without loading any board.
  const {course}=await f.call(p,'/api/join',{code:'ABCDEF24'});
  assert.equal(rooms.size,1);assert.equal(course.lessons.filter(l=>l.room).length,8);
  const view=await board(f,{id:list[5].id,sk:course.lessons.find(l=>l.id==='l5').room.sk});
  assert.equal(view.hello.role,'reader');await view.close();
  // A failed write keeps the board in memory until it is saved.
  const room=rooms.get(list[0].id),file=path.join(f.dataDir,'rooms',room.id+'.json');
  await pause(1200);
  fs.rmSync(file);fs.mkdirSync(file);
  await open.ops([{id:'late',k:'rect',x:1,y:1,w:5,h:5}]);await open.close();
  await pause(500);
  assert.ok(rooms.has(room.id)&&room.dirty);
  fs.rmdirSync(file);await pause(1800);
  assert.equal(rooms.size,0);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).els.map(e=>e.id),['kept','late']);
});
test('rooms: the limit is per teacher, survives a restart and never touches existing boards',async t=>{
  const f=await fixture(t,{teacherRooms:3}),a=await f.account('teacher'),b=await f.account('teacher','second');
  const list=[];
  for(let i=0;i<3;i++)list.push(await f.call(a,'/api/rooms',{},201));
  await f.call(a,'/api/rooms',{},507);
  await f.call(b,'/api/rooms',{},201);
  // Boards from old versions: another field order, more than the limit.
  await f.stop();
  const {els:_,...legacy}=JSON.parse(fs.readFileSync(path.join(f.dataDir,'rooms',list[0].id+'.json')));
  for(let i=0;i<3;i++){const id='legacy'+String(i).repeat(16);fs.writeFileSync(path.join(f.dataDir,'rooms',id+'.json'),JSON.stringify({els:[block('x',3000)],...legacy,id}))}
  fs.writeFileSync(path.join(f.dataDir,'rooms','broken'+'0'.repeat(16)+'.json'),'{"id":');
  await f.start();
  await f.call(a,'/api/rooms',{},507);
  assert.equal((await board(f,{id:'legacy'+'1'.repeat(16),tk:legacy.tk})).hello.els.length,1);
  for(const {id} of list)assert.equal((await fetch(f.base()+'/api/rooms/'+id,{method:'DELETE',headers:{Authorization:'Bearer '+a.token}})).status,200);
  await f.call(a,'/api/rooms',{},507);
  assert.equal((await fetch(f.base()+'/api/rooms/legacy'+'2'.repeat(16),{method:'DELETE',headers:{Authorization:'Bearer '+a.token}})).status,200);
  await f.call(a,'/api/rooms',{},201);
});
test('rooms: one teacher cannot create boards without a pause',async t=>{
  const f=await fixture(t),a=await f.account('teacher');
  const codes=[];
  for(let i=0;i<121;i++)codes.push((await f.raw(a,'/api/rooms',{})).status);
  assert.deepEqual([...new Set(codes.slice(0,120))],[201]);assert.equal(codes[120],429);
});
test('archive: deleted boards are kept for at least 90 days, boards of removed teachers join them',async t=>{
  const f=await fixture(t),a=await f.account('teacher'),b=await f.account('teacher','second');
  const mine=[await f.call(a,'/api/rooms',{},201),await f.call(a,'/api/rooms',{},201)],other=await f.call(b,'/api/rooms',{},201);
  await f.call(a,'/api/sync',{v:2,epoch:'',since:0,ops:[op('students',student)]});
  const dir=path.join(f.dataDir,'rooms-deleted'),has=id=>fs.readdirSync(dir,{recursive:true}).some(n=>n.endsWith(id+'.json'));
  const live=id=>fs.existsSync(path.join(f.dataDir,'rooms',id+'.json'));
  // Left behind by an old version: long ago deleted, and an unrelated file.
  fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'before'+'0'.repeat(16)+'.json'),'{}');fs.utimesSync(path.join(dir,'before'+'0'.repeat(16)+'.json'),1,1);
  fs.writeFileSync(path.join(dir,'README.txt'),'x');
  const watching=await board(f,mine[0]);
  assert.equal((await fetch(f.base()+'/admin/accounts/teacher',{method:'DELETE',headers:{Authorization:'Bearer '+f.adminToken}})).status,200);
  assert.ok(watching);
  for(const {id} of mine){assert.ok(!live(id));assert.ok(has(id))}
  assert.ok(live(other.id));
  const day=86400000,sweep=f.s._t.sweepArchive;
  sweep();
  for(const id of [mine[0].id,'before'+'0'.repeat(16)])assert.ok(has(id));
  sweep(Date.now()+90*day);assert.ok(has(mine[0].id));
  sweep(Date.now()+125*day);
  assert.ok(!has(mine[0].id)&&!has('before'+'0'.repeat(16)));
  assert.ok(fs.existsSync(path.join(dir,'README.txt')));assert.ok(live(other.id));
});
test('archive: old boards of a teacher deleted earlier are collected, a lost accounts file moves nothing',async t=>{
  const f=await fixture(t),a=await f.account('teacher'),room=await f.call(a,'/api/rooms',{},201);
  await f.stop();
  const file=path.join(f.dataDir,'rooms',room.id+'.json'),accounts=path.join(f.dataDir,'accounts.json');
  fs.renameSync(accounts,accounts+'.lost');
  await f.start();await f.stop();
  assert.ok(fs.existsSync(file));
  fs.mkdirSync(path.join(f.dataDir,'teachers-deleted',a.account.id+'-1700000000000'),{recursive:true});
  fs.copyFileSync(accounts+'.lost',accounts);
  await f.start();await f.stop();
  assert.ok(fs.existsSync(file),'the account exists again');
  fs.rmSync(accounts);
  await f.start();
  assert.ok(!fs.existsSync(file));
  assert.ok(fs.readdirSync(path.join(f.dataDir,'rooms-deleted'),{recursive:true}).some(n=>n.endsWith(room.id+'.json')));
});

/* ---------- reminders ---------- */
test('reminders: a broken account or course does not stop the others',async t=>{
  const f=await fixture(t);
  const first=await f.account('student','first'),a=await f.account('teacher'),b=await f.account('teacher','second'),last=await f.account('student','last');
  const due=new Date().toISOString().slice(0,10);
  for(const [teacher,sc] of [[a,'ABCDEF23'],[b,'ABCDEF24']]){
    await f.call(teacher,'/api/sync',{v:2,epoch:'',since:0,ops:[op('students',{...student,sc}),op('homework',{...task,due})]});
    for(const s of [first,last])await f.call(s,'/api/join',{code:sc});
  }
  await f.stop();
  const inbox=id=>path.join(f.dataDir,'inbox',id+'.json');
  fs.mkdirSync(path.dirname(inbox('x')),{recursive:true});fs.writeFileSync(inbox(first.account.id),'{"prefs":');
  await f.start();
  const logged=t.mock.method(console,'error',()=>{});
  f.s._t.reminders();f.s._t.reminders();
  assert.equal(logged.mock.callCount(),2,'one line per failing course, not one per minute');
  logged.mock.restore();
  for(const u of [a,b,last]){
    const {items}=await f.call(u,'/api/inbox');
    assert.equal(items.filter(x=>x.type==='due').length,u===last?2:1);
  }
  // Repaired: reminders come back without a restart.
  fs.rmSync(inbox(first.account.id));f.s._t.reminders();
  assert.equal((await f.call(first,'/api/inbox')).items.filter(x=>x.type==='due').length,2);
});

/* ---------- prices, requests, temporary password, export ---------- */
test('mobile: typed amounts keep the fraction, unclear input is an error and not a cut number',()=>{
  const {parseAmount,payPlan}=require('../mobile/src/pay');
  for(const [text,value] of [['150,50',150.5],['150.50',150.5],['150,5',150.5],['0,1',.1],[',5',.5],['150,',150],['1 500,50',1500.5],['1\u00a0500',1500],
    ['1.500,50',1500.5],['1,500.50',1500.5],['12 345.67',12345.67],['-5',-5],['600',600],['',0],[null,0],[150.5,150.5]])assert.equal(parseAmount(text),value,String(text));
  for(const text of ['1,500','1.500','150,50,1','1.2,3','12грн','abc','-','--5','1e5','Infinity'])assert.ok(Number.isNaN(parseAmount(text)),text);
  const l=(id,price)=>({id,studentId:'s',status:'done',paid:false,price,date:'2026-12-01',time:'10:0'+id});
  const p=payPlan({id:'s',credit:0},[l(1,150.5),l(2,150.5)],parseAmount('301,20'));
  assert.equal(p.lessons.length,2);assert.equal(p.rest,.2);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../mobile/src/teacher.js'),'utf8'),/parseFloat/);
});
test('requests: accepting one never claims a move that did not happen',()=>{
  const {answerRequest}=require('../mobile/src/requests');
  const q={id:'q',studentId:'s',lessonId:'l',date:'2027-01-02',time:'12:00',reason:'trip',status:'pending'},l={...lesson,paid:true,price:150.5,room:{id:'r'}};
  const [[,old],[,moved],[kind,answer]]=answerRequest(q,l,'accepted','ok','new');
  assert.deepEqual([old.status,old.paid,old.movedTo,old.movedToTime],['cancelled',false,q.date,q.time]);
  assert.deepEqual([moved.id,moved.status,moved.paid,moved.price,moved.date,moved.movedFrom],['new','planned',true,150.5,q.date,l.date]);
  assert.equal('room' in moved,false);
  assert.equal(kind,'requests');assert.equal(answer.status,'accepted');assert.equal(answer.reply,'ok');
  for(const bad of [{...l,status:'cancelled'},{...l,status:'done'},undefined])assert.equal(answerRequest(q,bad,'accepted','','new'),null);
  assert.equal(answerRequest({...q,status:'declined'},l,'accepted','','new'),null);
  assert.equal(answerRequest({...q,status:'accepted'},l,'declined','','new'),null);
  assert.equal(answerRequest(q,{...l,status:'done'},'declined','no','new').length,1,'declining is always possible');
});
test('requests: a deleted lesson closes its request for old and new clients, also those stuck before the update',async t=>{
  const f=await fixture(t),a=await f.account('teacher'),p=await f.account('student'),d=device(f,a);
  d.put('students',student);
  for(const id of ['a','b','c'])d.put('lessons',{...lesson,id});
  await d.sync();
  const {course}=await f.call(p,'/api/join',{code:student.sc}),url='/api/my/courses/'+course.cid+'/requests';
  const ask=(lessonId,status=201)=>f.call(p,url,{lessonId,date:'2027-01-02',time:'12:00',reason:'trip'},status);
  const seen=async()=>Object.fromEntries((await f.call(p,'/api/my/courses')).courses[0].requests.map(q=>[q.lessonId,q.status+(q.gone?' gone':'')]));
  for(const id of ['a','b','c'])await ask(id);
  await d.sync();
  const drop=id=>{delete d.S.lessons[id];d.queue('lessons',id)};
  drop('a');await d.sync();
  assert.deepEqual(await seen(),{a:'declined gone',b:'pending',c:'pending'});
  await d.sync();
  const mine=Object.values(d.S.requests).find(q=>q.lessonId==='a');
  assert.equal(mine.status,'declined');assert.equal(d.request().ops.length,0);
  // Version 1 clients delete through tomb.
  const {rev}=await f.call(a,'/api/sync',{since:0});
  await f.call(a,'/api/sync',{since:rev,changes:{tomb:[{k:'lessons',id:'b',u:Date.now()}]}});
  assert.equal((await seen()).b,'declined gone');
  const audit=(await f.call(a,'/api/audit?kind=requests&type=edit')).items;
  assert.equal(audit.length,2);assert.equal(audit[0].after.status,'declined');
  // Written by the old server: ten stuck requests used up the student's limit.
  await f.stop();
  const file=path.join(f.dataDir,'teachers',a.account.id,'journal.json'),j=JSON.parse(fs.readFileSync(file)),any=Object.values(j.items.requests)[0].r;
  for(let i=0;i<10;i++){j.items.requests['stuck'+i]={rv:++j.rev,r:{...any,id:'stuck'+i,status:'pending',gone:undefined,lessonId:'a'}};j.count++}
  // This lesson is only missing, not deleted: another device may still send it.
  j.items.requests.waiting={rv:++j.rev,r:{...any,id:'waiting',status:'pending',gone:undefined,lessonId:'unsent'}};j.count++;
  fs.writeFileSync(file,JSON.stringify(j));
  await f.start();
  await f.call(p,url,{lessonId:'c',date:'2027-01-02',time:'12:00',reason:'trip'},400); // one is already open
  const all=()=>Object.values(JSON.parse(fs.readFileSync(file)).items.requests).map(x=>x.r);
  assert.equal(all().filter(q=>q.status==='pending').length,2);
  assert.equal(all().find(q=>q.id==='waiting').status,'pending');
  assert.equal(all().filter(q=>q.gone).length,12);
});
test('temporary password: the app is told it is single-use, the next attempt explains itself',async t=>{
  const f=await fixture(t),a=await f.account('teacher'),p=await f.account('student'),d=device(f,a);
  d.put('students',student);await d.sync();await f.call(p,'/api/join',{code:student.sc});
  const reset=()=>f.call(a,'/api/members/s/'+p.account.id+'/reset',{});
  const login=(password,status=200)=>f.call(null,'/auth/login',{login:'student',password},status);
  assert.equal('temporary' in await login(password),false);
  const one=(await reset()).password;
  const session=await login(one);
  assert.equal(session.temporary,true);
  const again=await login(one,401);
  assert.equal(again.key,'srv.tempUsed');assert.match(again.message,/Временный пароль/);
  assert.notEqual((await login('wrong password 123',401)).key,'srv.tempUsed','only the holder of the password learns that');
  await f.call(session,'/auth/password',{old:one,new:password});
  assert.equal('temporary' in await login(password),false);
  const late=(await reset()).password;
  await f.stop();
  const file=path.join(f.dataDir,'accounts.json'),db=JSON.parse(fs.readFileSync(file));
  assert.ok(Math.abs(db.accounts[p.account.id].temporary-Date.now()-15*60000)<60000,'the interface promises 15 minutes');
  db.accounts[p.account.id].temporary=Date.now()-1;fs.writeFileSync(file,JSON.stringify(db));
  await f.start();
  assert.equal((await login(late,401)).key,'srv.tempUsed');
});
test('export: the saved page starts with its doctype and keeps the protective policy inside head',()=>{
  const guard=require('../desktop/guard');
  const html=body=>'<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>t</title></head><body>'+body+'</body></html>';
  const saved=guard.page(html('<p>Анна</p>'));
  assert.ok(saved.startsWith('<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\''));
  assert.ok(saved.endsWith('<title>t</title></head><body><p>Анна</p></body></html>'));
  assert.equal(saved.match(/<!doctype/g).length,1);
  for(const bad of ['<script>1</script>'+html(''),'<p>x</p>','',null,html('x'.repeat(8*1024*1024))])assert.throws(()=>guard.page(bad));
  // The page is built by the program itself, both ends must agree on its beginning.
  assert.match(fs.readFileSync(path.join(__dirname,'../renderer/app.js'),'utf8'),/'<!doctype html><html lang="'\+I18N\.current\(\)\+'"><head><meta charset="utf-8">/);
});
test('packages: every script the window loads is listed in the installers and the Arch package',()=>{
  const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
  const shared=[...read('renderer/index.html').matchAll(/<script src="\.\.\/(mobile\/src\/(\w+)\.js)"/g)];
  assert.equal(shared.length,3);
  const {files}=JSON.parse(read('package.json')).build,arch=/mobile\/src\/\{([\w,]+)\}\.js/.exec(read('packaging/arch/PKGBUILD'))[1].split(',');
  for(const [,file,name] of shared){assert.ok(files.includes(file),file);assert.ok(arch.includes(name),name)}
});
