'use strict';
const fs=require('node:fs'), path=require('node:path');
const {write,read}=require('../server/storage');
const guard=require('./guard');
function files(file,safeStorage){
  let cached;
  const canEncrypt=async()=>await safeStorage.isAsyncEncryptionAvailable()&&
    !(process.platform==='linux'&&safeStorage.getSelectedStorageBackend?.()==='basic_text');
  async function locked(j){
    if(j.acct?.token){
      if(await canEncrypt()){
        if(cached?.token!==j.acct.token)cached={token:j.acct.token,sealed:(await safeStorage.encryptStringAsync(j.acct.token)).toString('base64')};
        j.acct.sealed=cached.sealed;
      }
      delete j.acct.token;
    }
    return j;
  }
  async function load(){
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
    if(backup?.acct?.token)write(file+'.bak',await locked(backup));
    if(j.acct?.token||j.version===1){
      const clean=await locked(structuredClone(j));
      if(!fs.existsSync(file+'.v1.bak'))write(file+'.v1.bak',clean);
      write(file,clean);
    }
    if(j.acct?.sealed){
      try{if(await canEncrypt()){
        const secret=await safeStorage.decryptStringAsync(Buffer.from(j.acct.sealed,'base64'));
        j.acct.token=secret.result;
        if(!secret.shouldReEncrypt)cached={token:secret.result,sealed:j.acct.sealed};
      }}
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
      if(dest===file)data=await locked(data);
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
    data:(s,sync)=>{
      const j=guard.journal(s);
      if(sync&&j.acct?.token){
        if(cached?.token===j.acct.token)j.acct.sealed=cached.sealed;
        delete j.acct.token;
      }
      return save(file,j,sync);
    },
    board:(dest,s,sync)=>save(dest,guard.board(guard.parse(guard.text(s,64*1024*1024))),sync)};
}
module.exports={files};
