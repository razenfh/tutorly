'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const roots=['desktop','tools','test','server','renderer','shared','deploy'];
for(const file of ['main.js','preload.js',...roots.flatMap(root=>fs.readdirSync(root,{recursive:true})
  .filter(n=>!n.split(path.sep).some(p=>['node_modules','data'].includes(p))&&n.endsWith('.js')).map(n=>path.join(root,n)))])
  execFileSync(process.execPath,['--check',file],{stdio:'inherit'});
for(const name of ['board.js','live.js','palette.css','theme.js']){
  const source=fs.readFileSync('renderer/'+name,'utf8').replaceAll('\r','');
  if(source!==fs.readFileSync('server/public/'+name,'utf8').replaceAll('\r',''))throw Error('Run node server/sync-web.js');
}
