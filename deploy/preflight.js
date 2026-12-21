'use strict';
// Run in the extracted artifact, before switching to a new data snapshot.
const fs=require('node:fs'),path=require('node:path');
function config(env){
  const port=Number(env.PORT);
  if(!Number.isInteger(port)||port<1024||port>65535||env.HOST!=='127.0.0.1'||env.DATA_DIR||
     (env.ADMIN_TOKEN||'').length<16||Buffer.from(env.OTP_KEY||'','base64').length!==32)
    throw Error('Check HOST, PORT, ADMIN_TOKEN, OTP_KEY and remove DATA_DIR');
  if(Boolean(env.RELEASE_DIR)!==Boolean(env.RELEASE_PUBLIC_KEY))throw Error('Incomplete update settings');
  if(env.RELEASE_PUBLIC_KEY)require('node:crypto').createPublicKey(fs.readFileSync(env.RELEASE_PUBLIC_KEY));
  return port;
}
function inspect(dir,root=__dirname){
  const storage=require(path.join(root,'storage'));
  const teachers=path.join(dir,'teachers');
  const photos=require(path.join(root,'photos')).store(teachers);
  for(const file of fs.readdirSync(dir,{recursive:true})){
    if(fs.lstatSync(path.join(dir,file)).isSymbolicLink())throw Error('Unexpected link in data');
    if(!file.endsWith('.json'))continue;
    const record=storage.parse(fs.readFileSync(path.join(dir,file),'utf8'));
    if(record.schema && record.schema>2)throw Error('Unsupported schema');
    if(file==='accounts.json'&&(!record.accounts||!record.sessions))throw Error('Invalid accounts');
    if(/^teachers[\\/][\w-]+[\\/]journal\.json$/.test(file)){
      const tid=file.split(path.sep)[1];
      if(!record.items||!Number.isSafeInteger(record.rev)||!record.epoch)throw Error('Invalid journal');
      for(const item of Object.values(record.items.homework||{})){
        for(const id of item.r.photos||[])photos.dimensions(tid,id);
      }
    }
  }
}
if(require.main===module){
  require('./server');
  console.log(config(process.env));
  if(process.argv[2])inspect(process.argv[2]);
}
module.exports={config,inspect};
