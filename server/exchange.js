'use strict';
const { isDeepStrictEqual } = require('node:util');
const kinds = ['students','lessons','homework','requests','messages'];
const id = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(s) && !(s in Object.prototype);
const int = n => Number.isSafeInteger(n) && n >= 0;
const fail = (code='invalid')=>{throw Object.assign(new Error(code),{code});};
const date = s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
const time = s=>typeof s==='string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(s);
function validate(k,r) {
  if(!r || !id(r.id) || !Number.isFinite(r.u) || r.u<=0 || Buffer.byteLength(JSON.stringify(r))>20000) fail();
  if(k!=='students' && !id(r.studentId)) fail();
  if(k==='students' && (typeof r.name!=='string'||!r.name.trim()||r.name.length>200)) fail();
  if(k==='lessons' && (!date(r.date)||!time(r.time)||!['planned','done','cancelled'].includes(r.status))) fail();
  if(k==='requests' && (!id(r.lessonId)||!date(r.date)||!time(r.time)||!['pending','accepted','declined'].includes(r.status))) fail();
  if(k==='homework' && (!['given','submitted','checked','returned'].includes(r.status)||(r.due&&!date(r.due)))) fail();
  if(k==='messages' && (typeof r.text!=='string'||!r.text.trim()||r.text.length>2000)) fail();
  for(const [key,x] of Object.entries(r)) {
    if(k==='homework' && key==='photos') {
      if(!Array.isArray(x)||x.length>6||new Set(x).size!==x.length||
        x.some(p=>typeof p!=='string'||!/^[a-f0-9]{24}$/.test(p)))fail();
      continue;
    }
    if(key==='room' && x!=null) {
      if(typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(f=>!['id','tk','sk','url'].includes(f)||typeof x[f]!=='string'))fail();
      if(!['id','sk'].every(f=>typeof x[f]==='string' && /^[A-Za-z0-9_-]{16,64}$/.test(x[f]))) fail();
      continue;
    }
    if(x!==null && !['string','number','boolean'].includes(typeof x)) fail();
    if(['paid','archived','showPay'].includes(key) && typeof x!=='boolean') fail();
    if(['price','dur','credit'].includes(key) && (!Number.isFinite(x)||x<0)) fail();
    if(['studentId','lessonId'].includes(key) && x && !id(x)) fail();
    if(['date','movedFrom','movedTo','due'].includes(key)&&x&&!date(x)) fail();
    if(['time','movedToTime','movedFromTime'].includes(key)&&x&&!time(x)) fail();
  }
}
function legacy(ch) {
  const out=[];
  for(const kind of kinds) for(const value of ch[kind]||[]) out.push({kind,id:value?.id,value});
  for(const t of ch.tomb||[]) out.push({kind:t?.k,id:t?.id,value:null,u:t?.u});
  return out;
}
function exchange(st,b,save,event,source,checkPhoto) {
  const v2=b.v===2, since=b.since??0;
  if(!int(since) || (b.v!==undefined&&!v2)) fail();
  if(v2 && ((b.epoch!==st.epoch && (b.epoch||since)) || since>st.rev))
    return {v:2,epoch:st.epoch,rev:0,reset:true,delta:[]};
  if(!v2 && since>st.rev) fail('conflict');
  if(!v2 && b.changes && Object.values(b.changes).some(x=>!Array.isArray(x))) fail();
  const ops=v2?b.ops:legacy(b.changes||{});
  if(!Array.isArray(ops)||ops.length>(v2?100:20000)) fail();
  const ack=[], seen=new Set(), forced=new Set(), writes=[], conflicts=[], rejected=[];
  // Only a client that asks for it gets per-record refusals: an older one would resend the record in a loop.
  const partial=v2 && b.partial===true;
  let total=st.count;
  for(const x of ops) {
    if(!x || !kinds.includes(x.kind)||!id(x.id)|| (v2&&(!id(x.op)||!int(x.version)||x.version>since))) fail();
    const {kind:k,id:i,op}=x, key=k+'/'+i;
    if(seen.has(key)) fail();
    seen.add(key);
    const cur=st.items[k][i], entry=cur||st.tomb[key], prev=cur?.r||null;
    let r=x.value;
    if(!v2&&r===null&&(!int(x.u)||!x.u))fail();
    if(r!==null) try {
      validate(k,r);
      if(r.id!==i) fail();
      if(k==='homework') {
        if(prev?.room) r={...r,room:prev.room};
        if(!r.photos && prev?.photos)r={...r,photos:prev.photos};
        // Attached photos were checked before. If a file is lost since, the homework stays editable.
        if(checkPhoto)for(const photo of r.photos||[])if(!prev?.photos?.includes(photo))checkPhoto(photo);
      }
    } catch(e) {
      if(!partial || !['invalid','none'].includes(e.code)) throw e;
      rejected.push({kind:k,id:i,op,error:e.code==='none'?'photo':'invalid'});
      continue;
    }
    if(v2&&entry?.op===op&&entry.base===x.version&&!isDeepStrictEqual(prev,r))fail();
    if(entry && isDeepStrictEqual(prev,r)) {
      if(v2) { ack.push(op); forced.add(key); }
      continue;
    }
    if(v2 ? x.version!==(entry?.rv||0) : (entry?.rv||0)>since) {
      conflicts.push({kind:k,id:i}); forced.add(key);
      continue;
    }
    if(!cur && r) total++;
    if(cur && !r) total--;
    writes.push({k,i,key,r,prev,x});
  }
  if(total>20000 || Object.keys(st.tomb).length+writes.filter(w=>!w.r).length>100000) fail('full');
  for(const c of conflicts) event('conflict',c.kind,c.id,null,null,source);
  if(conflicts.length&&!v2) fail('conflict');
  // A stale operation blocks the whole request, including dependent payment rows.
  if(!conflicts.length && writes.length) {
    for(const {k,i,key,r,x} of writes) {
      const meta={rv:++st.rev,op:x.op,base:x.version};
      if(r) { st.items[k][i]={...meta,r}; delete st.tomb[key]; }
      else { delete st.items[k][i]; st.tomb[key]={...meta,u:x.u||Date.now()}; }
      if(v2) ack.push(x.op);
    }
    st.count=total;
    save();
    for(const {k,i,r,prev} of writes) event(!r?'delete':prev?'edit':'create',k,i,prev,r,source);
  }
  const changes={tomb:[]}, delta=[];
  for(const kind of kinds) changes[kind]=[];
  const push=(kind,id,entry)=>{
    if(entry.rv<=since&&!forced.has(kind+'/'+id)) return;
    if(v2) delta.push({kind,id,version:entry.rv,value:entry.r||null,u:entry.u});
    else if(entry.r) changes[kind].push(entry.r);
    else changes.tomb.push({k:kind,id,u:entry.u});
  };
  if(st.rev>since||forced.size) {
    for(const kind of kinds) for(const i of Object.keys(st.items[kind])) push(kind,i,st.items[kind][i]);
    for(const key of Object.keys(st.tomb)) push(...key.split('/'),st.tomb[key]);
  }
  const cursor={epoch:st.epoch,rev:st.rev};
  return v2?{...cursor,v:2,ack,delta,conflicts,...(partial?{rejected}:{})}:{...cursor,changes};
}
module.exports={kinds,exchange,date,time,validate};
