'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {start}=require('../server/server');
const r=require('../server/release'), {latest,verifyInstall}=require('../desktop/updater');
const keys=crypto.generateKeyPairSync('ed25519',{
  privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}
});
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'update-'));
const spec={channel:'stable',platform:'win32',arch:'x64'};
const config={origin:'https://updates.example',publicKey:keys.publicKey};
async function fixture(extra={}){
  const dir=temp(),meta={...spec,version:'1.2.0',minimum:'0.1.0',notes:'Fix',schema:2,date:new Date().toISOString(),...extra};
  const file=path.join(dir,r.filename(meta));
  fs.writeFileSync(file,crypto.randomBytes(1024));
  Object.assign(meta,await r.digest(file));
  const data=r.sign(meta,keys.privateKey);
  fs.writeFileSync(path.join(dir,'release.json'),JSON.stringify(data));
  return {dir,meta,file,data};
}
test('offline CLI signs, publishes and revokes using a separate disposable key',async()=>{
  const {execFileSync}=require('node:child_process');
  const {dir,file}=await fixture(),root=temp();
  const priv=path.join(dir,'key'),pub=path.join(dir,'public'),notes=path.join(dir,'notes'),bundle=path.join(dir,'bundle');
  fs.writeFileSync(priv,keys.privateKey,{mode:0o600});
  fs.writeFileSync(pub,keys.publicKey);
  fs.writeFileSync(notes,'Local test');
  const cli=(action,...args)=>execFileSync(process.execPath,[require.resolve('../server/release-cli'),action,bundle,...args],{
    windowsHide:true,env:{...process.env,RELEASE_PUBLIC_KEY:pub,RELEASE_DIR:root,RELEASE_PRIVATE_KEY:action==='sign'?priv:''}
  });
  const dest=['stable','win32','x64','1.2.0'];
  cli('sign',...dest,'0.1.0',file,notes);
  cli('publish');
  const published=path.join(root,...dest);
  assert.deepEqual(fs.readdirSync(published).sort(),['Tutorly-1.2.0.exe','release.json']);
  cli('revoke',...dest);
  assert.ok(fs.existsSync(path.join(published,'revoked')));
});
test('wrong key, edited metadata, wrong architecture, incompatible schema, downgrade fail closed',async()=>{
  const {data,meta}=await fixture();
  assert.equal(r.verify(data,keys.publicKey,spec),meta);
  assert.throws(()=>r.verify({...data,signature:'bad'},keys.publicKey,spec));
  assert.throws(()=>r.verify({...data,meta:{...meta,notes:'new'}},keys.publicKey,spec));
  assert.throws(()=>r.verify(data,keys.publicKey,{...spec,arch:'arm64'}));
  assert.throws(()=>r.verify(data,keys.publicKey,{...spec,current:'0.0.1'}));
  assert.throws(()=>r.verify(data,keys.publicKey,{...spec,current:'1.0.0',floor:'1.3.0'}));
  assert.throws(()=>r.verify(r.sign({...meta,schema:3},keys.privateKey),keys.publicKey,spec));
  await assert.rejects(latest(spec,{...config,origin:'http://updates.example'}));
  assert.equal(r.compare('1.2.0-beta.3','1.2.0'),-1);
});
test('atomic publication, range resume, manifests, revocation and revalidation before install',async t=>{
  const {dir,file,meta}=await fixture(),root=temp();
  const srv=await start({port:0,dataDir:temp(),adminToken:crypto.randomUUID(),releaseDir:root,updateKey:keys.publicKey});
  t.after(()=>srv.close());
  const base='http://127.0.0.1:'+srv.port+'/api/updates/';
  const get=(url,o)=>fetch(url.replace(config.origin,'http://127.0.0.1:'+srv.port),o);
  await assert.rejects(latest(spec,config,get));
  await r.publish(root,dir,keys.publicKey);
  assert.equal((await latest(spec,config,get)).version,meta.version);
  const prefix=base+r.target(spec)+'/';
  const yaml=await (await fetch(prefix+'latest.yml')).json();
  assert.equal(yaml.files[0].sha512,meta.sha512);
  const url=prefix+yaml.path;
  const partial=await fetch(url,{headers:{range:'bytes=0-149'}});
  assert.equal(partial.status,206);
  const saved=path.join(temp(),'file.exe');
  fs.writeFileSync(saved,Buffer.from(await partial.arrayBuffer()));
  const expected={...spec,current:'0.1.0'};
  await assert.rejects(verifyInstall(saved,meta,expected,async()=>meta));
  const rest=await fetch(url,{headers:{range:'bytes=150-'}});
  fs.appendFileSync(saved,Buffer.from(await rest.arrayBuffer()));
  await verifyInstall(saved,meta,expected,async()=>meta);
  fs.writeFileSync(saved,crypto.randomBytes(meta.size));
  await assert.rejects(verifyInstall(saved,meta,expected,async()=>meta));
  await assert.rejects(verifyInstall(file,meta,{...spec,current:'1.3.0'},async()=>meta));
  r.revoke(root,spec,meta.version);
  assert.equal((await fetch(url)).status,404);
  await assert.rejects(verifyInstall(file,meta,expected,x=>latest(x,config,get)));
});
test('interrupted response, retry and corrupt Linux beta staging never activates',async()=>{
  const {data,dir,file,meta}=await fixture({channel:'beta',platform:'linux',version:'1.3.0-beta.2'});
  const broken=async()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(16));c.error(Error('network'))}}));
  await assert.rejects(latest(meta,config,broken));
  assert.deepEqual(await latest(meta,config,async()=>Response.json(data)),meta);
  const root=temp();
  fs.truncateSync(file,10);
  await assert.rejects(r.publish(root,dir,keys.publicKey));
  assert.ok(!fs.existsSync(path.join(root,r.target(meta),meta.version)));
});
