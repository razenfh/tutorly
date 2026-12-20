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
  assert.equal(guard.journal('{"version":1,"students":{}}',true).version,1);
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
