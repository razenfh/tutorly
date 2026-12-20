import { AppState } from 'react-native';
import * as SQLite from 'expo-sqlite';
import { tr } from './tr';
const Replica=require('./replica');

export function createJournal(api, rand, acct) {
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
    if(row) Object.assign(S,JSON.parse(row.data));
    engine=Replica.create(S,uid);
    st.loaded=!!row;
    emit();
  })();
  const save=()=>{
    const text=JSON.stringify(S);
    const write=()=>db.runAsync('INSERT OR REPLACE INTO journals(owner,data) VALUES (?,?)',key,text);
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
      do {
        await writes;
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
  };
}
