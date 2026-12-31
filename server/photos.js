'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('sharp');
const storage = require('./storage');
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PIXELS = 32 * 1000 * 1000;
const fail = code => { throw Object.assign(Error(code), {code}); };

async function decode(req) {
  if (+req.headers['content-length'] > MAX_BYTES) { req.resume(); fail('toobig'); }
  const chunks = [];
  let total = 0;
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    total += chunk.length;
    if (total > MAX_BYTES) { req.resume(); fail('toobig'); }
    chunks.push(chunk);
  }
  if (!total) fail('invalid');
  try {
    const bytes=Buffer.concat(chunks);
    const signature=bytes.subarray(0,12).toString('hex');
    if(!/^(?:ffd8ff|89504e470d0a1a0a|52494646.{8}57454250)/.test(signature))fail('invalid');
    const img = sharp(bytes, {limitInputPixels:MAX_PIXELS, failOn:'warning'});
    const meta = await img.metadata();
    if (!['png','jpeg','webp'].includes(meta.format) || meta.pages > 1 ||
        meta.width > 10000 || meta.height > 10000 || Math.max(meta.width/meta.height,meta.height/meta.width)>50) fail('invalid');
    // Rotate before stripping EXIF. One static, bounded, opaque page.
    return await img.rotate().resize(2560,2560,{fit:'inside',withoutEnlargement:true})
      .flatten({background:'#fff'}).webp({quality:90,effort:4}).toBuffer({resolveWithObject:true});
  } catch { fail('invalid'); }
}

function store(root) {
  const folder = tid => {
    if (!/^[\w-]{8,40}$/.test(tid)) fail('invalid');
    return path.join(root,tid,'photos');
  };
  function file(tid,id) {
    if (typeof id!=='string'||!/^[a-f0-9]{24}$/.test(id)) fail('invalid');
    return path.join(folder(tid),id+'.webp');
  }
  let active = 0;
  async function upload(req,teacher) {
    if (active>=4) fail('rate');
    const owner = teacher();
    active++;
    try {
      const {data,info:{width,height}} = await decode(req);
      if (teacher()!==owner) fail('auth');
      const id = crypto.randomBytes(12).toString('hex');
      const dest = file(owner.id,id);
      fs.mkdirSync(folder(owner.id),{recursive:true,mode:0o700});
      const fd = fs.openSync(dest,'wx',0o600);
      try { fs.writeFileSync(fd,data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      storage.write(dest+'.json',{width,height});
      return {id,width,height};
    } finally { active--; }
  }
  function dimensions(tid,id) {
    const name = file(tid,id);
    if (!fs.existsSync(name)) fail('none');
    let size;
    try { size=storage.read(name+'.json',m=>m.width>0 && m.height>0); }
    catch(e) { if(e.code)throw e; } // a damaged size file is the same as a missing photo
    return size || fail('none');
  }
  function serve(res,tid,id) {
    const name=file(tid,id);
    if (!fs.existsSync(name)) fail('none');
    const stream=fs.createReadStream(name);
    res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
    stream.on('error',()=>res.destroy()).pipe(res);
  }
  function sweep(tid,records,now=Date.now()) {
    const dir=folder(tid);
    if(!fs.existsSync(dir))return;
    const keep=new Set(Object.values(records).flatMap(x=>x.r.photos||[]));
    for(const name of fs.readdirSync(dir)){
      if(!/^[a-f0-9]{24}\.webp(?:\.json(?:\.tmp)?)?$/.test(name)||keep.has(name.slice(0,24)))continue;
      const f=path.join(dir,name);
      if(now-fs.statSync(f).mtimeMs>7*86400000)fs.unlinkSync(f);
    }
  }
  return {upload,dimensions,serve,sweep};
}

// Reconcile only the protected background elements, never the student's strokes.
function layout(room,ids,dimensions) {
  const old=[...room.els.values()].filter(e=>e.photo);
  const same=list=>old.length===list.length && old.every((e,i)=>e.photo===list[i]);
  if(same(ids)) return;
  // A lost file must not take the board down. Keep its page if the proportions are known, otherwise leave it out.
  const sizes=new Map();
  for(const photo of ids) {
    try { sizes.set(photo,dimensions(room.owner,photo)); }
    catch {
      console.error('homework photo unavailable');
      const page=old.find(e=>e.photo===photo);
      if(page)sizes.set(photo,{width:page.w,height:page.h});
    }
  }
  ids=ids.filter(photo=>sizes.has(photo));
  if(same(ids)) return;
  const drawings=[...room.els.values()].filter(e=>!e.photo);
  let y=-380;
  const pages=ids.map((photo,i)=>{
    const {width,height}=sizes.get(photo);
    const scale=Math.min(620/width,780/height);
    const page={k:'image',id:'page_'+photo,photo,page:i,x:-360,y,w:width*scale,h:height*scale};
    y+=page.h+240;
    return page;
  });
  room.els=new Map([...pages,...drawings].map(e=>[e.id,e]));
  return {t:'ops',set:pages,del:old.filter(e=>!ids.includes(e.photo)).map(e=>e.id)};
}
module.exports={store,layout};
