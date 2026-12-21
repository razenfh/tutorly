'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');

// The previous release keeps its own immutable snapshot. Never migrate it in place.
async function activate({root,next,control,health,inspect}){
  const current=path.join(root,'current'),prev=fs.realpathSync(current);
  if(path.dirname(prev)!==path.join(root,'releases')||path.dirname(next)!==path.dirname(prev)||prev===next)
    throw Error('Invalid release path');
  const data=path.join(next,'data'),source=path.join(prev,'data');
  if(!fs.statSync(source).isDirectory()||fs.existsSync(data))throw Error('Invalid snapshot');
  function point(dir){
    const link=path.join(root,'switch-'+require('node:crypto').randomUUID());
    fs.symlinkSync(dir,link,'junction');
    // Linux rename replaces the directory symlink atomically.
    if(process.platform==='win32')fs.unlinkSync(current);
    fs.renameSync(link,current);
  }
  let switched=false;
  await control('stop');
  try{
    if(process.platform==='linux')execFileSync('cp',['-a','--reflink=auto',source,data]);
    else fs.cpSync(source,data,{recursive:true});
    const gate=path.join(data,'.activation-pending');
    fs.writeFileSync(gate,'',{flag:'wx',mode:0o600});
    await inspect(data);
    point(next);switched=true;
    await control('start');
    await health(next);
    fs.unlinkSync(gate);
  }catch(failure){
    if(switched){
      await control('stop');
      point(prev);
    }
    await control('start');
    await health(prev);
    throw Error('Deployment failed, previous release restored',{cause:failure});
  }
}
async function main(){
  const [root,next,port]=process.argv.slice(2);
  const service='tutorly.service';
  const run=(...args)=>execFileSync('systemctl',['--user',...args,service],{encoding:'utf8'}).trim();
  run('is-active','--quiet');
  const config=path.join(root,'server.env');
  const check=data=>execFileSync(process.execPath,['--env-file='+config,'preflight.js',data],{cwd:next});
  await activate({root,next,inspect:check,control:cmd=>run(cmd),health:async expected=>{
    for(let n=0;n<25;n++){
      try{
        const pid=run('show','-p','MainPID','--value');
        const r=await fetch('http://127.0.0.1:'+port+'/health',{signal:AbortSignal.timeout(1000)});
        if(r.ok&&await r.text()==='ok'&&fs.realpathSync('/proc/'+pid+'/cwd')===expected)return;
      }catch{/* allow the new process to start */}
      await delay(400);
    }
    throw Error('Health check failed');
  }});
}
if(require.main===module)main().catch(e=>{console.error(e.message,e.cause?.message||'');process.exitCode=1;});
module.exports={activate};
