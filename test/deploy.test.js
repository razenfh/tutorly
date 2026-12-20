'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {activate}=require('../deploy/transaction');
const {inspect,config}=require('../deploy/preflight');
const pack=require('../tools/package-server');
const {start}=require('../server/server');
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-deploy-'));
test('server archive and config gate exclude local data, dependencies and keys',()=>{
  assert.throws(()=>config({}));
  assert.throws(()=>pack('../latest',tmp()));
  const archive=pack('1.2.0-beta.3',tmp());
  const names=execFileSync('tar',['-tzf',archive],{encoding:'utf8'}).replaceAll('\\','/');
  for(const f of ['package-lock.json','preflight.js','photos.js','public/board.js','public/palette.css','VERSION'])assert.ok(names.includes(f));
  assert.doesNotMatch(names,/node_modules|\.env|\/data\/|\.pem/);
});
test('real loopback server restarts with original journal and photo on failed health check',async t=>{
  const root=fs.realpathSync(tmp());
  const dir=name=>path.join(root,'releases',name);
  const old=dir('old'),next=dir('new'),current=path.join(root,'current');
  const data=path.join(old,'data');
  const student=path.join('teachers','teacher0001');
  const photo=path.join(student,'photos','a'.repeat(24)+'.webp');
  fs.mkdirSync(path.dirname(path.join(data,photo)),{recursive:true});
  fs.mkdirSync(next);
  fs.symlinkSync(old,current,'junction');
  const image=await require('../server/node_modules/sharp')({create:{width:8,height:8,channels:3,background:'white'}}).webp().toBuffer();
  fs.writeFileSync(path.join(data,photo),image);
  fs.writeFileSync(path.join(data,photo+'.json'),'{"width":8,"height":8}');
  const journal=path.join(student,'journal.json');
  const snapshot=JSON.stringify({schema:2,epoch:'test',rev:1,items:{homework:{h:{rv:1,r:{id:'h',photos:['a'.repeat(24)]}}}}});
  fs.writeFileSync(path.join(data,journal),snapshot);
  let service;
  const control=async cmd=>{
    if(cmd==='stop'){await service.close();service=null;}
    else service=await start({port:0,dataDir:path.join(fs.realpathSync(current),'data'),adminToken:require('node:crypto').randomUUID()});
  };
  const checked=[];
  const health=async name=>{
    checked.push(name);
    const res=await fetch('http://127.0.0.1:'+service.port+'/health');
    assert.equal(await res.text(),'ok');
    if(name===next){
      assert.equal((await fetch('http://127.0.0.1:'+service.port+'/api/sync',{method:'POST'})).status,503);
      fs.writeFileSync(path.join(next,'data',photo),'changed');
      throw Error('simulated post-start failure');
    }
  };
  await control('start');t.after(()=>service?.close());
  const verify=d=>inspect(d,path.resolve(__dirname,'../server'));
  await assert.rejects(activate({root,next,control,health,inspect:verify}),/restored/);
  assert.deepEqual(checked,[next,old]);
  assert.equal(fs.realpathSync(current),old);
  assert.deepEqual(fs.readFileSync(path.join(current,'data',photo)),image);
  assert.equal(fs.readFileSync(path.join(data,journal),'utf8'),snapshot);
  const good=dir('fixed');fs.mkdirSync(good);
  await activate({root,next:good,control,health,inspect:verify});
  assert.equal(fs.realpathSync(current),good);
  assert.equal(fs.existsSync(path.join(good,'data','.activation-pending')),false);
  assert.deepEqual(fs.readFileSync(path.join(good,'data',photo)),image);
});
