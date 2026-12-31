/* Shared by Metro, Electron and node:test. One durable queue entry per entity.
   base is the last server value. An in-flight edit never mutates the request. */
(function (root) {
  'use strict';
  const kinds = ['students', 'lessons', 'homework', 'requests', 'messages'];
  const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(id) && !(id in Object.prototype);
  const copy = v => JSON.parse(JSON.stringify(v));
  const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  function merge(base, local, remote) {
    if (!base || !local || !remote) return null;
    const out = { ...remote };
    for (const field of new Set([...Object.keys(base), ...Object.keys(local)])) {
      if (field === 'u' || same(base[field],local[field])) continue;
      if (!same(base[field],remote[field]) && !same(local[field],remote[field])) return null;
      if (field in local) out[field] = local[field]; else delete out[field];
    }
    out.u = Math.max(local.u,remote.u)+1;
    return out;
  }
  /* Save a form that was open for a while. Only the fields the person changed (values against initial) go into
     the current record. clash lists the fields somebody else changed meanwhile, deleted means the record is gone.
     opened is the record as it was when the form was shown. */
  function applyForm(opened, initial, values, current) {
    const edits = Object.keys(values).filter(f=>!same(values[f],initial[f]));
    // The server archives the board together with its record, so a restored one starts with a new link.
    if (!current) { const {room,...rest}=opened; return { record:{...rest,...values}, clash:[], deleted:true }; }
    const clash = edits.filter(f=>!same(current[f],opened[f]) && !same(current[f],values[f]));
    return { record:{...current,...Object.fromEntries(edits.map(f=>[f,values[f]]))}, clash, deleted:false, changed:edits.length>0 };
  }
  // The server refuses larger records. One of them must not make the whole request too big.
  const MAX_RECORD = 20000;
  function create(S, uid) {
    for (const k of kinds) S[k] ||= {};
    S.tomb ||= {};
    const current = key => { const [k,id]=key.split('/'); return S[k][id] || null; };
    function queue(k,id) {
      if (!kinds.includes(k) || !validId(id)) throw Error('invalid record');
      const key=k+'/'+id;
      S.sync.pending[key]=uid();
    }
    function bootstrap() {
      S.sync={v:2,epoch:'',rev:0,base:{},pending:{},conflicts:{}};
      for(const k of kinds) for(const id of Object.keys(S[k])) queue(k,id);
      for(const key of Object.keys(S.tomb)) queue(...key.split('/'));
    }
    if(S.sync?.v!==2) bootstrap();
    /* Edits the server refused: key -> {op,error}. They stay queued and are sent again only after a new
       edit (it gets another op) or a restart, so a bad record never holds up the others. */
    const refused=new Map();
    const waiting=key=>refused.has(key) && refused.get(key).op===S.sync.pending[key];
    function rejected() {
      for(const key of refused.keys()) if(!waiting(key)) refused.delete(key);
      return [...refused].map(([key,{error}])=>({key,error}));
    }
    function request() {
      const {pending,base,epoch,rev,conflicts}=S.sync;
      const ops=[];
      if(!Object.keys(conflicts).length) for(const key of Object.keys(pending)) {
        if(ops.length===100) break;
        if(waiting(key)) continue;
        const value=current(key);
        if(value && JSON.stringify(value).length>MAX_RECORD) { refused.set(key,{op:pending[key],error:'invalid'}); continue; }
        const [kind,id]=key.split('/');
        ops.push({ kind,id, op:pending[key], version:base[key]?.version||0, value:copy(value) });
      }
      return {v:2,epoch,since:rev,ops,partial:true};
    }
    function replace(key, change) {
      const [k,id]=key.split('/');
      if(change.value) { S[k][id]=copy(change.value); delete S.tomb[key]; }
      else { delete S[k][id]; S.tomb[key]=change.u||Date.now(); }
      delete S.sync.pending[key]; delete S.sync.conflicts[key];
    }
    function receive(sent,reply) {
      if(reply.v!==2 || !reply.epoch || !Number.isSafeInteger(reply.rev) || !Array.isArray(reply.delta)) throw Error('sync protocol');
      if(reply.reset) { bootstrap(); S.sync.epoch=reply.epoch; return true; }
      const {pending,base,conflicts}=S.sync;
      const ack=new Set(reply.ack);
      const sentByKey=new Map(sent.ops.map(x=>[x.kind+'/'+x.id,x]));
      for(const x of reply.rejected||[]) {
        const key=x.kind+'/'+x.id;
        if(sentByKey.get(key)?.op===x.op && pending[key]===x.op) refused.set(key,{op:x.op,error:x.error==='photo'?'photo':'invalid'});
      }
      for(const change of reply.delta) {
        const {kind,id,version,value}=change;
        if(!kinds.includes(kind)||!validId(id)||!Number.isSafeInteger(version)||(value && value.id!==id)) throw Error('sync data');
        const key=kind+'/'+id, op=sentByKey.get(key), old=base[key];
        if(old && old.version>=version) {
          // A retry or a reverted edit can be acknowledged without a revision bump.
          if(old.version===version && op && ack.has(op.op) && pending[key]===op.op) replace(key,change);
          continue;
        }
        base[key]=change;
        if(!pending[key] || (op && ack.has(op.op) && pending[key]===op.op) || same(current(key),value)) {
          replace(key,change);
        } else if(op && ack.has(op.op)) {
          // Only our earlier edit was accepted. Keep the next edit queued.
        } else {
          const merged=merge(old?.value,current(key),value);
          if(merged && !conflicts[key]) { S[kind][id]=merged; queue(kind,id); }
          else conflicts[key]=true;
        }
      }
      S.sync.rev=reply.rev; S.sync.epoch=reply.epoch;
      return !Object.keys(conflicts).length && Object.keys(pending).some(key=>!waiting(key));
    }
    function resolve(key,local) {
      if(!S.sync.conflicts[key]) return;
      if(local) { delete S.sync.conflicts[key]; queue(...key.split('/')); }
      else replace(key,S.sync.base[key]);
    }
    return {request,receive,queue,resolve,bootstrap,current,rejected};
  }
  const api={create,merge,applyForm,kinds,delay:n=>Math.round(Math.min(60000,1000*2**Math.min(6,n))*(0.5+Math.random()*0.5))};
  if(typeof module!=='undefined') module.exports=api; else root.Replica=api;
})(globalThis);
