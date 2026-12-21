'use strict';
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const root=path.join(__dirname,'..');
function run(exe,args,cwd=root){
  console.log('>',path.basename(exe),...args);
  const r=spawnSync(exe,args,{stdio:'inherit',cwd,windowsHide:true,env:{...process.env,CI:'1',EXPO_OFFLINE:'1'}});
  if(r.error)throw r.error;
  if(r.status!==0)process.exit(r.status||1);
}
for(const args of [['tools/sync-locales.js','--check'],['tools/test-i18n.js'],['tools/test-google.js'],['--test','test/*.test.js']])run(process.execPath,args);
run(require('electron'),['tools/desktop-smoke.js']);
const mobile=path.join(root,'mobile');
run(process.execPath,['node_modules/expo/bin/cli','install','--check'],mobile);
run(process.execPath,['node_modules/expo/bin/cli','export','--platform','all','--max-workers','2','--output-dir','.expo/check'],mobile);
