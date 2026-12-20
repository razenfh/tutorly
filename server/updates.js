'use strict';
const path=require('node:path'),fs=require('node:fs');
const release=require('./release');
module.exports=async function updates(req,res,url,root,key,send){
  const missing=()=>send(res,404,{error:'none'});
  if(!key||!root||!['GET','HEAD'].includes(req.method))return missing();
  const p=url.pathname.slice('/api/updates/'.length);
  const match=p.match(/^(stable|beta)\/(win32|linux)\/(arm64|x64)\/([^/]+)$/);
  const spec=match?{channel:match[1],platform:match[2],arch:match[3]}:Object.fromEntries(url.searchParams);
  let dir;
  try{dir=path.join(root,release.target(spec))}catch{return missing()}
  let list;
  try{list=await fs.promises.readdir(dir)}catch(e){if(e.code==='ENOENT')return missing();throw e}
  const name=match?.[4];
  const yaml=name && /^(?:latest|beta)(?:-linux(?:-arm64)?)?\.yml$/.test(name);
  const all=[];
  for(const v of list.filter(x=>release.version.test(x)).sort((a,b)=>release.compare(b,a))){
    const folder=path.join(dir,v);
    if(fs.existsSync(path.join(folder,'revoked')))continue;
    const data=JSON.parse(await fs.promises.readFile(path.join(folder,'release.json'),'utf8'));
    const m=release.verify(data,key,{channel:spec.channel,platform:spec.platform,arch:spec.arch});
    if(m.version!==v)throw Error('Release index mismatch');
    if(p==='latest'||p==='releases/'+v)return send(res,200,data);
    if(yaml){
      res.writeHead(200,{'Content-Type':'application/yaml','Cache-Control':'no-store'});
      return res.end(JSON.stringify({...release.manifest(m),...data}));
    }
    if(name===release.filename(m)||p==='download/'+v){
      const file=path.join(folder,release.filename(m));
      if((await fs.promises.stat(file)).size!==m.size)throw Error('Incomplete artifact');
      const range=req.headers.range;
      const r=range?.match(/^bytes=(\d+)-(\d*)$/);
      const start=r?Number(r[1]):0,end=r?.[2]?Math.min(Number(r[2]),m.size-1):m.size-1;
      if((range&&!r)||start>end){res.writeHead(416,{'Content-Range':'bytes */'+m.size});return res.end()}
      const headers={'Accept-Ranges':'bytes','Content-Length':end-start+1,'Content-Type':'application/octet-stream','Cache-Control':'no-store'};
      if(r)headers['Content-Range']='bytes '+start+'-'+end+'/'+m.size;
      res.writeHead(r?206:200,headers);
      if(req.method==='HEAD')return res.end();
      return fs.createReadStream(file,{start,end}).on('error',()=>res.destroy()).pipe(res);
    }
    all.push(data);
  }
  if(p==='releases')return send(res,200,{releases:all});
  return missing();
};
