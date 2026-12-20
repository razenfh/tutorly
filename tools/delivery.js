'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const release=require('../server/release');
function parse(tag){
  if(!/^v/.test(tag)||!release.version.test(tag.slice(1)))throw Error('Expected vX.Y.Z or vX.Y.Z-beta.N');
  const version=tag.slice(1);
  return {version,channel:version.includes('-beta.')?'beta':'stable'};
}
function publicKey(env=process.env){
  const key=env.RELEASE_PUBLIC_KEY;
  if(!key)return '';
  if(crypto.createPublicKey(key).asymmetricKeyType!=='ed25519')throw Error('Expected Ed25519');
  return key;
}
function stamp(version){
  const json=(p,change)=>{
    const data=JSON.parse(fs.readFileSync(p));
    change(data);
    fs.writeFileSync(p,JSON.stringify(data,null,2)+'\n');
  };
  json('package.json',p=>p.version=version);
  json('desktop/trust.json',p=>p.publicKey=publicKey()||p.publicKey);
  json('mobile/app.json',({expo})=>{
    expo.version=version.split('-')[0];
    if(process.env.ANDROID_PACKAGE)expo.android.package=process.env.ANDROID_PACKAGE;
    if(process.env.IOS_BUNDLE_ID)expo.ios.bundleIdentifier=process.env.IOS_BUNDLE_ID;
    if(process.env.EAS_PROJECT_ID)expo.extra={...expo.extra,eas:{projectId:process.env.EAS_PROJECT_ID}};
    if(process.env.EXPO_OWNER)expo.owner=process.env.EXPO_OWNER;
    if(process.env.GITHUB_RUN_NUMBER)expo.android.versionCode=Number(process.env.GITHUB_RUN_NUMBER);
  });
}
async function finalize(dir,{version,channel},env=process.env){
  const pk=publicKey(env),sk=env.RELEASE_PRIVATE_KEY;
  if(sk&&!pk)throw Error('Missing public key');
  const notes=fs.readFileSync(path.join(dir,'NOTES.md'),'utf8').slice(0,15900);
  for(const platform of ['linux','win32']){
    const spec={version,channel,platform,arch:'x64'};
    const filename=release.filename(spec),file=path.join(dir,filename);
    if(!fs.statSync(file).size)throw Error('Empty installer');
    if(sk){
      const meta={...spec,minimum:env.UPDATE_MINIMUM||'0.1.0',schema:2,date:new Date().toISOString(),notes,...await release.digest(file)};
      const envelope=release.sign(meta,sk);
      release.verify(envelope,pk,spec);
      fs.writeFileSync(path.join(dir,platform+'-release.json'),JSON.stringify(envelope)+'\n');
    }
  }
  const sums=[];
  for(const name of fs.readdirSync(dir).sort()){
    if(!/^[\w.-]+$/.test(name)||name.startsWith('SHA256SUMS'))throw Error('Unexpected asset');
    const hash=crypto.createHash('sha256');
    for await(const chunk of fs.createReadStream(path.join(dir,name)))hash.update(chunk);
    sums.push(hash.digest('hex')+'  '+name);
  }
  const bytes=Buffer.from(sums.join('\n')+'\n');
  fs.writeFileSync(path.join(dir,'SHA256SUMS'),bytes);
  if(sk){
    const signature=crypto.sign(null,bytes,sk);
    if(!crypto.verify(null,bytes,pk,signature))throw Error('Signature mismatch');
    fs.writeFileSync(path.join(dir,'SHA256SUMS.sig'),signature);
  }else console.log('::warning::Unsigned checksums. No signed update manifests or production deployment.');
}
if(require.main===module){
  const spec=parse(process.env.GITHUB_REF_NAME);
  if(process.argv[2]==='stamp')stamp(spec.version);
  else if(process.argv[2]==='finalize')finalize('assets',spec).catch(e=>{console.error(e.message);process.exitCode=1;});
  else for(const [k,v] of Object.entries(spec))console.log(k+'='+v);
}
module.exports={parse,finalize};
