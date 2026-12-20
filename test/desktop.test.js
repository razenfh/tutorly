'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const guard=require('../desktop/guard');
const {files}=require('../desktop/files');
test('IPC input bounds, URL allowlist, old and malformed imports',()=>{
  assert.ok(!guard.external('https://t.me.evil/razen_fh'));
  assert.ok(guard.external('https://t.me/razen_fh'));
  assert.ok(!guard.id('../file'));assert.ok(!guard.id('constructor'));
  assert.throws(()=>guard.journal('{"students":{"__proto__":{}}}',true));
  assert.throws(()=>guard.board({els:[{k:'image',src:'file:///secret'}]}));
  assert.equal(guard.journal(JSON.stringify({version:1,students:{s:{id:'s',name:'A'}}}),true).students.s.id,'s');
  assert.equal(guard.journal('{"version":1,"students":{}}',true).version,1);
});
test('process exit at the rename boundary preserves the previous complete snapshot',async()=>{
  const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'desktop-crash-')),'journal.json');
  const f=files(file,{});
  const first={version:2,students:{s:{id:'s',name:'old'}}};
  await f.data(JSON.stringify(first));
  const crash=require('node:child_process').spawnSync(process.execPath,['-e',`
    const fs=require('node:fs'), f=require('./desktop/files').files(process.argv[1],{});
    fs.renameSync=()=>process.exit(73);
    f.data(JSON.stringify({version:2,students:{s:{id:'s',name:'next'}}}));
  `,file],{cwd:path.join(__dirname,'..'),windowsHide:true});
  assert.equal(crash.status,73);
  assert.ok(fs.existsSync(file+'.pending'));
  assert.deepEqual(await files(file,{}).load(),first);
  first.students.s.name='after restart';
  await f.data(JSON.stringify(first));
  assert.deepEqual(await files(file,{}).load(),first);
});
test('offline migration strips plaintext tokens when no credential vault exists',async()=>{
  const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'desktop-')),'journal.json');
  const state={students:{},version:1,acct:{token:'sensitive'}};
  fs.writeFileSync(file,JSON.stringify(state));
  const f=files(file,{isAsyncEncryptionAvailable:()=>false});
  await f.load();assert.ok(!fs.readFileSync(file,'utf8').includes('sensitive'));
  const slow=f.data(JSON.stringify(state));
  f.data(JSON.stringify({...state,version:2}),true);
  await slow;
  assert.equal((await f.load()).version,2);
  assert.ok(!fs.readFileSync(file+'.bak','utf8').includes('sensitive'));
});
