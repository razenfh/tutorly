'use strict';
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {execFileSync}=require('node:child_process');
const spec=require('../server/release');
function pack(version,out){
  if(!spec.version.test(version))throw Error('Expected x.y.z or x.y.z-beta.n');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-package-'));
  const src=path.resolve(__dirname,'../server');
  const file=path.resolve(out,'tutorly-server-'+version+'.tar.gz');
  fs.mkdirSync(out,{recursive:true});
  // Explicit allowlist: never copy a data folder, environment file or node_modules.
  for(const name of ['activity','auth','exchange','journal','messages','photos','release','server','storage','updates']){
    fs.copyFileSync(path.join(src,name+'.js'),path.join(dir,name+'.js'));
  }
  for(const name of ['package.json','package-lock.json'])fs.copyFileSync(path.join(src,name),path.join(dir,name));
  for(const name of fs.readdirSync(path.join(src,'public'),{recursive:true})){
    if(!/^(?:i18n[\\/])?[\w-]+\.(?:js|html|css)$/.test(name))continue;
    const dest=path.join(dir,'public',name);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(path.join(src,'public',name),dest);
  }
  fs.writeFileSync(path.join(dir,'VERSION'),version+'\n');
  fs.copyFileSync(path.join(__dirname,'../deploy/preflight.js'),path.join(dir,'preflight.js'));
  execFileSync('tar',['-czf',file,'-C',dir,'.']);
  return file;
}
if(require.main===module)console.log(pack(process.argv[2],process.argv[3]||'dist/release'));
module.exports=pack;
