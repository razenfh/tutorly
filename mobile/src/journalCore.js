'use strict';
const Replica=require('./replica');

function createJournal(api,rand,acct,{SQLite,AppState,tr,vault}) {
  const S={}, subs=new Set(), key=acct.server+'|'+acct.id;
  const st={loaded:false,busy:false,error:''};
  let engine, db, timer, attempts=0, active=true, writes=Promise.resolve(), run;
  const emit=()=>subs.forEach(fn=>fn());
  function uid(){
    return 'm'+Array.from(rand(16),n=>n.toString(16).padStart(2,'0')).join('');
  }
  const ready=(async()=>{
    db=await SQLite.openDatabaseAsync('tutorly.db');
    await db.execAsync('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS journals(owner TEXT PRIMARY KEY, data TEXT NOT NULL)');
    const row=await db.getFirstAsync('SELECT data FROM journals WHERE owner=?',key);
    if(row){
      if(vault.isSealed(row.data)){
        Object.assign(S,JSON.parse(await vault.open(key,row.data)));
      }else{
        // Upgrade the earlier local format only after a verified round trip.
        const legacy=JSON.parse(row.data);
        if(!legacy?.students||!legacy?.lessons)throw Error(tr('status.error'));
        const sealed=await vault.seal(key,row.data);
        if(await vault.open(key,sealed)!==row.data)throw Error(tr('status.error'));
        const result=await db.runAsync('UPDATE journals SET data=? WHERE owner=? AND data=?',sealed,key,row.data);
        if(result.changes!==1)throw Error(tr('status.error'));
        Object.assign(S,legacy);
      }
    }
    engine=Replica.create(S,uid);
    st.loaded=!!row;
    emit();
  })().catch(()=>{st.error=tr('status.error');emit()});
  function checkReady(){if(!engine)throw Error(tr('status.error'))}
  const save=()=>{
    const text=JSON.stringify(S);
    const write=async()=>{
      try{
        const sealed=await vault.seal(key,text);
        await db.runAsync('INSERT OR REPLACE INTO journals(owner,data) VALUES (?,?)',key,sealed);
      }catch{
        st.error=tr('status.error'); emit();
        throw Error(st.error);
      }
    };
    writes=writes.then(write,write);
    return writes;
  };
  function retry(){
    clearTimeout(timer);
    if(active) timer=setTimeout(()=>{ if(AppState.currentState==='active') refresh(); },Replica.delay(attempts++));
  }
  async function exchange(){
    st.busy=true; emit(); clearTimeout(timer);
    try {
      await ready;
      checkReady();
      do {
        try{await writes}catch{await save()}
        if(!active) return;
        const sent=engine.request();
        const reply=await api.sync(sent,acct);
        if(!active) return;
        if(reply.v!==2) throw Error(tr('modern.protocol'));
        const again=engine.receive(sent,reply);
        if(sent.ops.length || reply.delta.length || reply.reset || !st.loaded) await save();
        st.loaded=true;
        if(!again) break;
      } while(active);
      attempts=0; st.error='';
    }catch(e){
      if(e.code!=='expired'){
        st.error=engine ? e.message : tr('status.error');
        if(engine) retry();
      }
      throw e;
    }finally{st.busy=false;run=null;emit()}
  }
  const refreshStrict=()=>run||(run=exchange());
  const refresh=()=>refreshStrict().catch(()=>{ /* st.error is visible */ });
  async function change(list){
    await ready;
    checkReady();
    for(const [kind,r,id=r?.id] of list){
      const u=Math.max(Date.now(),(S[kind][id]?.u||0)+1);
      engine.queue(kind,id);
      if(r){ S[kind][id]={...r,u}; delete S.tomb[kind+'/'+id]; }
      else {delete S[kind][id]; S.tomb[kind+'/'+id]=u;}
    }
    st.loaded=true; emit();
    await save();
    refresh();
    return list[0]?.[1];
  }
  Replica.create(S,uid);
  return { S,st,uid,refresh,refreshStrict,
    subscribe(fn){active=true;subs.add(fn);return ()=>subs.delete(fn)},
    clear(){ active=false;clearTimeout(timer); },
    pending:()=>Object.keys(S.sync.pending).length,
    put:(kind,r)=>change([[kind,r]]),del:(kind,id)=>change([[kind,null,id]]),putMany:change,
    async resolve(k,local){engine.resolve(k,local);emit();await save();refresh()},
    current:k=>engine.current(k),
    rejected:()=>engine?engine.rejected():[],
  };
}

module.exports={createJournal};
