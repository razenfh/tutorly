(function(){
'use strict';
const tr=k=>I18N.t('modern.'+k);
const api=(...args)=>Portal.api(...args);
const dialog=document.createElement('dialog');
dialog.className='center';
document.body.append(dialog);
const body=document.createElement('div'), error=document.createElement('p');
const date=x=>new Date(x).toLocaleString(I18N.current());
const account=()=>window.AppBridge?.getAcct();
let generation=0, updateTimer, owner, inbox;
function element(tag,text,cls=''){
  const el=document.createElement(tag);el.className=cls;
  if(text!==undefined)el.textContent=text;
  return el;
}
function btn(text,fn,kind=''){
  const el=element('button',text,'btn '+kind);
  el.onclick=async()=>{
    el.disabled=true;error.textContent='';
    try{await fn()}catch(e){error.textContent=e.message||I18N.t('net.noConn')}
    finally{el.disabled=false}
  };
  return el;
}
function field(text,type='text',value=''){
  const label=element('label',text,'field'),input=element('input');
  input.type=type;
  if(type==='checkbox')input.checked=value;else input.value=value;
  label.append(input);body.append(label);
  return input;
}
function card(title,desc){
  const line=element('div',undefined,'card');
  line.append(element('strong',title),element('div',desc,'muted'));
  body.append(line);
  return line;
}
function close(){dialog.close();clearTimeout(updateTimer);generation++}
dialog.onclose=()=>{if(dialog.open)return;generation++;clearTimeout(updateTimer);body.replaceChildren()};
async function open(page,params={}){
  const seq=++generation;
  owner=account();
  clearTimeout(updateTimer);
  const head=element('header',undefined,'sheet-head'),title=element('h2',tr(page));
  title.id='centerTitle';dialog.setAttribute('aria-labelledby',title.id);
  head.append(title,btn(I18N.t('common.close'),close));
  dialog.replaceChildren(head,body,error);
  error.className='err';error.setAttribute('role','alert');error.textContent='';
  body.className='center-content';
  body.replaceChildren(element('p',I18N.t('p.wait'),'skeleton'));
  if(!dialog.open)dialog.showModal();
  try{
    const result=await ({
      sessions:()=>api('GET','/auth/sessions'), inbox:()=>api('GET','/api/inbox'),
      history:()=>api('GET','/api/audit?'+new URLSearchParams(params)),
      updates:()=>window.api.update('status')
    })[page]();
    if(generation!==seq||owner!==account())return;
    body.replaceChildren();
    ({sessions,history,inbox:showInbox,updates})[page](result,params);
  }catch(e){if(seq===generation){body.replaceChildren(btn(I18N.t('set.syncNow'),()=>open(page,params)));error.textContent=e.message}}
}
function sessions(j){
  const end=async id=>{
    await api('DELETE','/auth/sessions/'+id);
    if(id==='all'){close();await Portal.logout()}else await open('sessions');
  };
  for(const s of j.sessions){
    const row=card(s.current?tr('current'):s.id.slice(0,8),date(s.created)+' – '+date(s.expires));
    if(!s.current)row.append(btn(tr('end'),()=>end(s.id)));
  }
  body.append(btn(tr('all'),()=>end('all'),'danger'));
  if(!j.available){body.append(element('p',tr('unconfigured'),'muted'));return}
  const pw=field(I18N.t('p.password'),'password'),code=j.enabled?field(tr('otp')):null;
  const action=j.enabled?'disable':'start';
  body.append(btn(tr(action),async()=>{
    const r=await api('POST','/auth/factor',{action,password:pw.value,code:code?.value});
    if(j.enabled)return open('sessions');
    body.replaceChildren(element('p',tr('secret')),element('code',r.secret));
    const otp=field(tr('otp'));
    body.append(btn(I18N.t('common.save'),async()=>{
      const {codes}=await api('POST','/auth/factor',{action:'confirm',code:otp.value});
      body.replaceChildren(element('p',tr('codes')),element('pre',codes.join('\n')));
    }));
  },'primary'));
}
function history(j,p){
  const q=field(tr('search'),'search',p.q||''),select=element('select');
  select.setAttribute('aria-label',tr('filter'));
  for(const k of ['','lessons','homework','students','requests','accounts','membership','messages'])
    select.add(new Option(k==='students'?I18N.t('tab.students'):tr(k||'filter'),k));
  select.value=p.kind||'';
  const go=offset=>open('history',{q:q.value,kind:select.value,offset});
  body.append(select,btn(tr('search'),()=>go(0)));
  q.onkeydown=e=>{if(e.key==='Enter')go(0)};
  for(const item of j.items){
    const row=card(tr(item.type)+' · '+(item.kind==='students'?I18N.t('tab.students'):tr(item.kind)),[date(item.time),item.role,item.label].filter(Boolean).join(' · '));
    if(item.before||item.after)row.append(element('pre',tr('before')+' '+JSON.stringify(item.before)+'\n'+tr('after')+' '+JSON.stringify(item.after)));
  }
  if(!j.items.length)body.append(element('p',tr('empty')));
  if(+p.offset)body.append(btn(tr('back'),()=>go(+p.offset-25)));
  if(j.more)body.append(btn(tr('next'),()=>go((+p.offset||0)+25)));
}
function showInbox(j){
  const save=async b=>{counts(await api('POST','/api/inbox',b));await open('inbox')};
  counts(j);
  const p=j.prefs;
  const group=element('details'),summary=element('summary',I18N.t('hdr.settings'));
  group.append(summary);
  const categories=['lessons','homework','payments','requests','messages','system','updates'];
  const boxes=categories.map(k=>field(tr(k),'checkbox',!p.disabled.includes(k)));
  const zone=field(tr('zone'),'text',p.zone),lead=field(tr('lead'),'number',p.lead),
    quiet=field(tr('quiet'),'checkbox',p.quiet),from=field(tr('from'),'number',p.from),to=field(tr('to'),'number',p.to);
  group.append(...body.children,btn(I18N.t('common.save'),()=>save({prefs:{zone:zone.value,lead:+lead.value,
    quiet:quiet.checked,from:+from.value,to:+to.value,disabled:categories.filter((_,i)=>!boxes[i].checked)}})));
  body.append(group,btn(tr('read')+' · '+j.unread,()=>save({read:'all'})));
  if(!j.items.length)body.append(element('p',tr('empty')));
  for(const n of j.items){
    const row=card((n.read?'':'● ')+tr(n.type),[date(n.time),n.label].filter(Boolean).join(' · '));
    if(!n.read)row.append(btn('✓',()=>save({read:n.id})));
  }
}
function counts(j){
  inbox=j;
  document.querySelectorAll('[data-unread]').forEach(el=>el.textContent=j?.unread||'');
}
async function refresh(){
  const a=account();
  if(dialog.open&&owner!==a)close();
  if(!a?.token){counts(null);return}
  try{
    let j=await api('GET','/api/inbox');
    if(a!==account())return;
    if(!j.prefs.configured)j=await api('POST','/api/inbox',{initZone:Intl.DateTimeFormat().resolvedOptions().timeZone});
    if(a!==account())return;
    counts(j);
    const key='notified-'+a.id, seen=new Set(JSON.parse(localStorage.getItem(key)||'[]'));
    if(!j.quiet)for(const n of j.items.filter(n=>!n.read&&!n.quiet&&!seen.has(n.id)).slice(0,3))
      await window.api.notify(tr(n.type));
    localStorage.setItem(key,JSON.stringify(j.items.map(i=>i.id)));
  }catch{ /* opening the inbox reports network errors */ }
}
function updates(s){
  const action=async(name,data)=>{await window.api.update(name,data);await open('updates')};
  card(s.current+' → '+(s.latest||'—'),tr(s.status)+' · '+(s.checked?date(s.checked):'—'));
  const progress=element('progress');progress.max=100;progress.value=s.percent||0;
  body.append(progress,element('p',Math.round(s.percent||0)+'% · '+Math.round((s.speed||0)/1024)+' KiB/s · '+((s.size||0)/1048576).toFixed(1)+' MiB'),element('pre',s.notes||''));
  if(s.busy){updateTimer=setTimeout(()=>open('updates'),800);return}
  body.append(btn(tr('check'),()=>action('check')));
  if(s.status==='available')body.append(btn(tr('download'),()=>action('download')));
  if(s.status==='ready')body.append(btn(tr('install'),()=>action('install'),'primary'));
  const channel=element('select');channel.setAttribute('aria-label',tr('channel'));
  for(const k of ['stable','beta'])channel.add(new Option(k,k));
  channel.value=s.prefs.channel;body.append(channel);
  const prefs={};
  for(const k of ['autoCheck','autoDownload','onExit'])prefs[k]=field(tr(k),'checkbox',s.prefs[k]);
  body.append(btn(I18N.t('common.save'),()=>action('prefs',{channel:channel.value,...Object.fromEntries(Object.entries(prefs).map(([k,v])=>[k,v.checked]))})));
}
window.api.onAvailable(async version=>{
  const message=tr('available')+' · '+version;
  if(!inbox?.quiet&&!inbox?.prefs.disabled.includes('updates'))await window.api.notify(message);
});
window.Center={refresh};
document.addEventListener('click',e=>{const el=e.target.closest('[data-center]');if(el)open(el.dataset.center)});
setInterval(()=>{if(navigator.onLine)refresh()},60000);
window.addEventListener('online',refresh);
})();
