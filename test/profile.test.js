'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path'), crypto=require('node:crypto');
const {start}=require('../server/server');

test('profiles: each role edits its own, only course members and the teacher see it, survives restart',async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-profile-'));
  const opts={port:0,dataDir,adminToken:crypto.randomUUID()};
  let srv=await start(opts);
  t.after(()=>srv.close());
  const call=async(method,url,token,body)=>{
    const r=await fetch('http://127.0.0.1:'+srv.port+url,{method,headers:token?{Authorization:'Bearer '+token}:{},body:body&&JSON.stringify(body)});
    return {status:r.status,body:await r.json()};
  };
  const account=async role=>(await call('POST','/auth/register','',{role,name:role,login:role+'-user',password:crypto.randomUUID()})).body.token;
  const teacher=await account('teacher'), student=await account('student'), parent=await account('parent');

  assert.equal((await call('GET','/api/profile')).status,401);
  assert.deepEqual((await call('GET','/api/profile',student)).body.profile,{});

  const mine={teacher:{subjects:'Math',telegram:'@tutor_1'},student:{grade:'9',phone:'+380 (67) 123-45-67'},parent:{contactTime:'evenings',email:'p@example.com'}};
  for(const [role,token] of Object.entries({teacher,student,parent})){
    const r=await call('POST','/api/profile',token,{name:'  New   '+role,profile:{...mine[role],about:''}});
    assert.equal(r.status,200);
    assert.equal(r.body.account.name,'New '+role);
    assert.deepEqual(r.body.profile,mine[role]);
  }
  // Fields of another role, bad formats, long or non-text values change nothing.
  for(const bad of [
    {name:'x',profile:{subjects:'Math'}},{name:'x',profile:{role:'teacher'}},{name:'',profile:{}},
    {name:'x',profile:{phone:'call me'}},{name:'x',profile:{telegram:'a b'}},{name:'x',profile:{email:'nope'}},
    {name:'x',profile:{about:'a'.repeat(501)}},{name:'x',profile:{grade:9}},{name:'x',profile:[]},
  ]) assert.equal((await call('POST','/api/profile',student,bad)).status,400,JSON.stringify(bad).slice(0,80));
  assert.deepEqual((await call('GET','/api/profile',student)).body.profile,mine.student);

  const s={id:'s1',name:'Kid',sc:'ABCDEFGH23',pc:'HGFEDCBA32',u:1};
  assert.equal((await call('POST','/api/sync',teacher,{since:0,changes:{students:[s]}})).status,200);
  assert.deepEqual((await call('GET','/api/members/s1',teacher)).body.members,[]);
  await call('POST','/api/join',student,{code:s.sc});
  await call('POST','/api/join',parent,{code:s.pc});
  for(const token of [student,parent]){
    const [course]=(await call('GET','/api/my/courses',token)).body.courses;
    assert.deepEqual(course.teacher,{name:'New teacher',profile:mine.teacher,avatar:''});
    assert.equal((await call('GET','/api/members/s1',token)).status,403);
  }
  const members=(await call('GET','/api/members/s1',teacher)).body.members;
  assert.deepEqual(Object.fromEntries(members.map(m=>[m.as,m.profile])),{student:mine.student,parent:mine.parent});

  // Avatar: re-encoded to a small square, only for signed-in users, visible like the profile.
  const sharp=require('../server/node_modules/sharp');
  const picture=(await sharp({create:{width:600,height:300,channels:3,background:'#c00'}}).png().toBuffer()).toString('base64');
  assert.equal((await call('POST','/api/avatar','',{image:picture})).status,401);
  for(const image of ['','not base64!',Buffer.from('<svg/>').toString('base64'),Buffer.from('ffd8ff00','hex').toString('base64')])
    assert.equal((await call('POST','/api/avatar',teacher,{image})).status,400,image);
  const saved=(await call('POST','/api/avatar',teacher,{image:picture})).body.avatar;
  assert.match(saved,/^data:image\/jpeg;base64,/);
  const meta=await sharp(Buffer.from(saved.split(',')[1],'base64')).metadata();
  assert.deepEqual([meta.width,meta.height],[192,192]);
  assert.equal((await call('GET','/api/my/courses',student)).body.courses[0].teacher.avatar,saved);
  await call('POST','/api/avatar',student,{image:picture});
  assert.ok((await call('GET','/api/members/s1',teacher)).body.members.find(m=>m.as==='student').avatar);
  assert.equal((await call('DELETE','/api/avatar',student)).body.avatar,'');
  assert.equal((await call('GET','/api/profile',teacher)).body.avatar,saved);

  await srv.close();
  srv=await start(opts);
  assert.deepEqual((await call('GET','/api/profile',parent)).body.profile,mine.parent);
});
