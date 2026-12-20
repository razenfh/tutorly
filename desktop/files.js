'use strict';
const fs=require('node:fs'), path=require('node:path');
const {write,read}=require('../server/storage');
const guard=require('./guard');
function files(file,safeStorage){
  const canEncrypt=()=>safeStorage.isEncryptionAvailable()&&
    !(process.platform==='linux'&&safeStorage.getSelectedStorageBackend?.()==='basic_text');
  function locked(j){
    if(j.acct?.token){
      if(canEncrypt())j.acct.sealed=safeStorage.encryptString(j.acct.token).toString('base64');
      delete j.acct.token;
    }
    return j;
  }
  function load(){
    let j;
    try{j=read(file,x=>x.students||x.lessons)}
    catch(e){
      fs.copyFileSync(file,file+'.corrupt-'+Date.now());
      j=read(file+'.bak',x=>x.students||x.lessons);
      if(!j)throw e;
      write(file,j);
    }
    if(!j)return null;
    const backup=readBackup();
    if(backup?.acct?.token)write(file+'.bak',locked(backup));
    if(j.acct?.token||j.version===1){
      const clean=locked(structuredClone(j));
      if(!fs.existsSync(file+'.v1.bak'))write(file+'.v1.bak',clean);
      write(file,clean);
    }
    if(j.acct?.sealed){
      try{if(canEncrypt())j.acct.token=safeStorage.decryptString(Buffer.from(j.acct.sealed,'base64'))}
      catch{j.acct.token=''}
      delete j.acct.sealed;
    }
    return j;
  }
  function readBackup(){
    try{return read(file+'.bak',x=>!!x)}catch{return null}
  }
  const versions=new Map();
  let chain=Promise.resolve();
  function save(dest,data,sync=false){
    const generation=(versions.get(dest)||0)+1;
    versions.set(dest,generation);
    if(sync){write(dest,data);return true}
    async function atomic(){
      const tmp=dest+'.pending';
      await fs.promises.mkdir(path.dirname(dest),{recursive:true,mode:0o700});
      if(dest===file)try{await fs.promises.copyFile(file,file+'.bak')}catch(e){if(e.code!=='ENOENT')throw e}
      const fd=await fs.promises.open(tmp,'w',0o600);
      try{await fd.writeFile(JSON.stringify(data));await fd.sync()}finally{await fd.close()}
      // Guard against a newer synchronous close snapshot during an async write.
      if(versions.get(dest)===generation)fs.renameSync(tmp,dest);
      return true;
    }
    const next=chain.then(atomic,atomic);
    chain=next;
    return next;
  }
  return {load,drain:()=>chain,
    data:(s,sync)=>save(file,locked(guard.journal(s)),sync),
    board:(dest,s,sync)=>save(dest,guard.board(guard.parse(guard.text(s,64*1024*1024))),sync)};
}
module.exports={files};
