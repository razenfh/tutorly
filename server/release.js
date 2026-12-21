'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const version=/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})(?:-beta\.(0|[1-9]\d{0,7}))?$/;
const check=value=>{if(!value)throw Error('Invalid release')};
function parts(s){
  check(typeof s==='string'&&version.test(s));
  const [,a,b,c,d]=s.match(version);
  return [+a,+b,+c,d===undefined?Infinity:+d];
}
function compare(a,b){
  const x=parts(a),y=parts(b);
  for(let i=0;i<4;i++)if(x[i]!==y[i])return Math.sign(x[i]-y[i]);
  return 0;
}
function target({channel,platform,arch}){
  check(['stable','beta'].includes(channel)&&['linux','win32'].includes(platform)&&['x64','arm64'].includes(arch));
  return [channel,platform,arch].join('/');
}
const filename=m=>'Tutorly-'+m.version+(m.platform==='win32'?'.exe':'.AppImage');
const bytes=m=>Buffer.from('Tutorly release v1\n'+JSON.stringify(m));
function verify(envelope,key,expected){
  const {meta:m,signature}=envelope;
  const pub=crypto.createPublicKey(key);
  check(pub.asymmetricKeyType==='ed25519' && typeof signature==='string' &&
    crypto.verify(null,bytes(m),pub,Buffer.from(signature,'base64')));
  check(target(m)===target(expected) && (m.channel==='beta'||!m.version.includes('-')));
  check(compare(m.minimum,m.version)<=0 && m.schema===2);
  check(Number.isSafeInteger(m.size)&&m.size>0&&m.size<2**31&&/^[A-Za-z0-9+/]{86}==$/.test(m.sha512));
  check(typeof m.notes==='string'&&m.notes.length<=16000&&Number.isFinite(Date.parse(m.date)));
  if(expected.current){
    check(compare(m.minimum,expected.current)<=0);
    if(expected.floor)check(compare(m.version,expected.floor)>=0);
  }
  return m;
}
async function digest(file){
  const hash=crypto.createHash('sha512');
  let size=0;
  for await(const chunk of fs.createReadStream(file)){hash.update(chunk);size+=chunk.length}
  return {size,sha512:hash.digest('base64')};
}
async function verifyFile(file,m){
  const actual=await digest(file);
  check(actual.size===m.size&&actual.sha512===m.sha512);
}
function manifest(m){
  return {version:m.version,path:filename(m),sha512:m.sha512,releaseDate:m.date,releaseNotes:m.notes,
    files:[{url:filename(m),size:m.size,sha512:m.sha512}]};
}
function sign(meta,key){
  const priv=crypto.createPrivateKey(key);
  check(priv.asymmetricKeyType==='ed25519');
  return {meta,signature:crypto.sign(null,bytes(meta),priv).toString('base64')};
}
async function publish(root,bundle,key){
  const envelope=JSON.parse(await fs.promises.readFile(path.join(bundle,'release.json'),'utf8'));
  const m=verify(envelope,key,envelope.meta);
  const dir=path.join(root,target(m));
  await fs.promises.mkdir(dir,{recursive:true,mode:0o750});
  const stage=await fs.promises.mkdtemp(path.join(dir,'.stage-'));
  const file=path.join(stage,filename(m));
  await fs.promises.copyFile(path.join(bundle,filename(m)),file);
  await verifyFile(file,m);
  require('./storage').write(path.join(stage,'release.json'),envelope);
  await fs.promises.rename(stage,path.join(dir,m.version));
}
function revoke(root,spec,v){
  parts(v);
  fs.writeFileSync(path.join(root,target(spec),v,'revoked'),new Date().toISOString(),{flag:'wx'});
}
module.exports={compare,target,version,filename,sign,verify,digest,verifyFile,manifest,publish,revoke};
