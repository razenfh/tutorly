'use strict';
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const storage=require('./storage');
const allowed=['date','time','dur','paid','price','status','due','movedFrom','movedTo','archived','credit','role','showPay'];
const summary=r=>r?Object.fromEntries(allowed.filter(k=>['boolean','number'].includes(typeof r[k])||
  (['date','time','status','due','movedFrom','movedTo','role'].includes(k)&&typeof r[k]==='string')).map(k=>[k,r[k]])):null;
// The durable outbox must never store a raw account, board key or lesson text.
function journalEvent(type,kind,ref,before,after,actor) {
  const fields=r=>r && {
    ...summary(r),studentId:r.studentId,reason:!!r.reason,
    room:r.room?.id ? {id:r.room.id} : undefined
  };
  const who=actor && {id:actor.id,role:actor.role,source:actor.source};
  return [type,kind,ref,fields(before),fields(after),who,
    {id:crypto.randomUUID(),time:new Date().toISOString()}];
}
const kinds=['lessons','homework','payments','requests','messages','system','updates'];
const defaults={configured:false,zone:'UTC',lead:30,from:22,to:7,quiet:false,disabled:[]};
function clock(zone,now=new Date()){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  return {hour:+p.hour,date:p.year+'-'+p.month+'-'+p.day,minute:+p.hour*60 + +p.minute};
}
function silent(p,now){
  if(!p.quiet)return false;
  const h=clock(p.zone,now).hour;
  return p.from<p.to?h>=p.from&&h<p.to:h>=p.from||h<p.to;
}
// A power cut can tear the last line of a log. A damaged line is skipped, the rest stays readable.
function parseLines(text){
  const rows=[];
  for(const line of text.split('\n')){
    if(!line)continue;
    try{
      const e=JSON.parse(line);
      if(e && typeof e==='object')rows.push({line,e});
    }catch{/* torn or damaged line */}
  }
  return rows;
}
function createActivity(root,auth,opts){
  const logs=path.join(root,'audit'), files=path.join(root,'inbox'), boxes=new Map();
  fs.mkdirSync(logs,{recursive:true,mode:0o700});
  function sweep(){
    const cutoff=new Date(Date.now()-90*86400000).toISOString().slice(0,10);
    for(const file of fs.readdirSync(logs)) if(/^\d{4}-\d\d-\d\d\.jsonl$/.test(file)&&file.slice(0,10)<cutoff) fs.unlinkSync(path.join(logs,file));
  }
  sweep();
  const file=id=>path.join(files,id+'.json');
  function inbox(id){
    if(!boxes.has(id))boxes.set(id,storage.read(file(id),x=>x.prefs&&Array.isArray(x.items))||{prefs:{...defaults},items:[],devices:[]});
    return boxes.get(id);
  }
  function view(id){
    const {items,prefs}=inbox(id);
    return {items,prefs,unread:items.filter(x=>!x.read).length,quiet:silent(prefs)};
  }
  function update(a,b,session){
    const box=structuredClone(inbox(a.id));
    const invalid=()=>{throw Object.assign(Error('invalid'),{code:'invalid'})};
    if(b.initZone&&!box.prefs.configured)b.prefs={...box.prefs,zone:b.initZone};
    if(b.prefs){
      const {zone,lead,from,to,quiet,disabled}=b.prefs;
      if(typeof zone!=='string'||zone.length>64||!Number.isInteger(lead)||lead<0||lead>1440||
        ![from,to].every(x=>Number.isInteger(x)&&x>=0&&x<24)||typeof quiet!=='boolean'||
        !Array.isArray(disabled)||disabled.length>7||disabled.some(x=>!kinds.includes(x))) invalid();
      try{clock(zone)}catch{invalid()}
      box.prefs={configured:true,zone,lead,from,to,quiet,disabled};
    }
    if(b.read) for(const n of box.items) if(b.read==='all'||b.read===n.id)n.read=true;
    if(b.push!==undefined){
      if(typeof b.push!=='string'||(b.push&&!/^Expo(nent)?PushToken\[[\w-]{8,128}\]$/.test(b.push)))invalid();
      box.devices=box.devices.filter(d=>d.session!==session&&d.token!==b.push);
      if(b.push)box.devices.push({session,token:b.push});
    }
    storage.write(file(a.id),box);
    boxes.set(a.id,box);
    return view(a.id);
  }
  async function push(to) {
    const r=await fetch('https://exp.host/--/api/v2/push/send',{method:'POST',signal:AbortSignal.timeout(10000),redirect:'error',
      headers:{Authorization:'Bearer '+opts.pushToken,'Content-Type':'application/json'},
      body:JSON.stringify({to,title:'Tutorly',body:'Tutorly',data:{screen:'inbox'}})});
    if(!r.ok||(await r.json()).data?.status!=='ok') throw Error('push');
  }
  function deliver(a,category,type,ref,dedupe,now=new Date()){
    if(!a)return;
    const box=inbox(a.id),id=crypto.createHash('sha256').update(dedupe).digest('hex').slice(0,32);
    if(box.prefs.disabled.includes(category)||box.items.some(n=>n.id===id))return;
    const quiet=silent(box.prefs,now);
    const item={id,type,category,ref,read:false,time:now.toISOString(),quiet};
    const next={...box,items:[item,...box.items.slice(0,499)]};
    storage.write(file(a.id),next);
    boxes.set(a.id,next);
    if(!quiet&&opts.pushToken&&!['soon','due'].includes(type)) for(const d of box.devices)
      if(auth.sessions(a,'').sessions.some(s=>s.id===d.session))push(d.token).catch(()=>console.error('push delivery failed'));
  }
  // Start a new line after a torn one, or the next event would be lost together with it.
  const sealed=new Set();
  function sealTail(file){
    if(sealed.has(file))return;
    if(fs.existsSync(file)){
      const fd=fs.openSync(file,'r+');
      try{
        const {size}=fs.fstatSync(fd),last=Buffer.alloc(1);
        if(size && fs.readSync(fd,last,0,1,size-1)===1 && last[0]!==10){
          console.error('audit log had a torn line');
          fs.writeSync(fd,'\n',size);
        }
      }finally{fs.closeSync(fd)}
    }
    sealed.add(file);
  }
  function log(e,replay){
    const file=path.join(logs,e.time.slice(0,10)+'.jsonl');
    if(replay){
      // Read this day's receipts just once per interrupted batch.
      if(!replay.has(file)){
        const ids=new Set();
        if(fs.existsSync(file)){
          for(const row of parseLines(fs.readFileSync(file,'utf8')))ids.add(row.e.id);
        }
        replay.set(file,ids);
      }
      if(replay.get(file).has(e.id))return;
    }
    sealTail(file);
    try{fs.appendFileSync(file,JSON.stringify(e)+'\n',{mode:0o600,flush:true})}
    catch(err){sealed.delete(file);throw err}
    replay?.get(file).add(e.id);
  }
  function event(owner,type,kind,ref,before,after,actor,receipt,replay){
    const r=after||before;
    if(kind==='lessons'&&before&&after){
      if(after.movedTo&&after.movedTo!==before.movedTo||after.date!==before.date||after.time!==before.time)type='move';
      else if(after.status==='cancelled'&&before.status!=='cancelled')type='cancel';
    }
    const e={id:receipt?.id||crypto.randomUUID(),time:receipt?.time||new Date().toISOString(),owner,user:actor?.id||'link',role:actor?.role||'guest',
      type,kind,ref,before:summary(before),after:summary(after),source:actor?.source||'api',
      reason:r?.reason?'provided':undefined};
    log(e,replay);
    const teacher=auth.getById(owner);
    if(!teacher)return;
    const send=(cat,what,pay=false)=>{
      const dest=[teacher];
      if(r?.studentId && (!pay || r.showPay===true || opts.showPay?.(owner,r.studentId)))
        for(const m of auth.membersOf(owner,r.studentId))dest.push(auth.getById(m.id));
      for(const a of dest)deliver(a,cat,what,ref,e.id+what,new Date(e.time));
    };
    if(type==='conflict') deliver(teacher,'system','conflict',ref,kind+ref+type+e.time.slice(0,13));
    if(['reset','password','factor'].includes(type))send('system','security');
    if(['move','cancel'].includes(type))send('lessons',type);
    if(kind==='lessons'&&after){
      if(after.paid&&!before?.paid)send('payments','paid',true);
      if(!after.paid && after.status==='done'&&(before?.paid||before?.status!=='done'))send('payments','unpaid',true);
    }
    if(kind==='students'&&after?.credit> (before?.credit||0))deliver(teacher,'payments','paid',ref,e.id);
    if(kind==='requests'&&after)send('requests',type==='create'?'request':'reply');
    if(kind==='homework'&&after)send('homework',type==='create'?'assigned':'work');
    if(kind==='messages'&&after)send('messages','message');
  }
  async function history(owner,params) {
    const q=(params.get('q')||'').toLowerCase().slice(0,80),kind=params.get('kind'),type=params.get('type');
    const offset=Math.max(0,Math.min(100000,parseInt(params.get('offset'),10)||0));
    let found=0;
    const items=[];
    for(const name of (await fs.promises.readdir(logs)).filter(n=>/^\d{4}-\d\d-\d\d\.jsonl$/.test(n)).sort().reverse()){
      const rows=parseLines(await fs.promises.readFile(path.join(logs,name),'utf8')).reverse();
      for(const {line,e} of rows){
        if((owner&&e.owner!==owner)||(kind&&kind!==e.kind)||(type&&type!==e.type)||!line.toLowerCase().includes(q))continue;
        if(found++<offset)continue;
        if(items.length===25)return {items,more:true};
        items.push(e);
      }
    }
    return {items,more:false};
  }
  function remind(a,tid,records,now=new Date()){
    const prefs=inbox(a.id).prefs, c=clock(prefs.zone,now);
    for(const r of records.lessons){
      if(r.status!=='planned')continue;
      const [h,m]=r.time.split(':').map(Number);
      const left=(Date.parse(r.date)-Date.parse(c.date))/60000+h*60+m-c.minute;
      if(left>=0&&left<=prefs.lead)deliver(a,'lessons','soon',r.id,tid+r.id+r.date+r.time,now);
    }
    for(const r of records.homework){
      if(!r.due||!['given','returned'].includes(r.status))continue;
      const days=(Date.parse(r.due)-Date.parse(c.date))/86400000;
      if(days>1||days< -30)continue;
      const type=days<0?'overdue':'due';
      deliver(a,'homework',type,r.id,tid+r.id+r.due+type,now);
    }
  }
  return {event,view,history,update,remind,sweep,deliver};
}
module.exports={createActivity,silent,journalEvent};
