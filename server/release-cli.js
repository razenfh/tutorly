'use strict';
const fs=require('node:fs'),path=require('node:path'),r=require('./release');
async function main(){
  const [cmd,folder,channel,platform,arch,version,minimum,file,notes]=process.argv.slice(2);
  const spec={channel,platform,arch};
  const env=process.env,root=env.RELEASE_DIR;
  const key=fs.readFileSync(env.RELEASE_PUBLIC_KEY,'utf8');
  if(cmd==='publish'&&root)return r.publish(root,folder,key);
  if(cmd==='revoke'&&root)return r.revoke(root,spec,version);
  if(cmd!=='sign'||!env.RELEASE_PRIVATE_KEY)throw Error('See release instructions');
  const secret=fs.realpathSync(env.RELEASE_PRIVATE_KEY);
  if(!path.relative(path.resolve(__dirname,'..'),secret).startsWith('..')&&!path.isAbsolute(path.relative(path.resolve(__dirname,'..'),secret)))throw Error('Private key must be outside the repository');
  if(process.platform!=='win32'&&(fs.statSync(secret).mode&0o077))throw Error('Private key permissions');
  const meta={...spec,version,minimum,schema:2,date:new Date().toISOString(),notes:fs.readFileSync(notes,'utf8'),...await r.digest(file)};
  const bundle=r.sign(meta,fs.readFileSync(secret));
  r.verify(bundle,key,spec);
  if(path.extname(file)!==path.extname(r.filename(meta)))throw Error('Invalid installer extension');
  fs.mkdirSync(folder,{mode:0o700});
  fs.copyFileSync(file,path.join(folder,r.filename(meta)));
  require('./storage').write(path.join(folder,'release.json'),bundle);
}
main().catch(e=>{console.error('Release operation failed',e.code||'validation');process.exitCode=1});
