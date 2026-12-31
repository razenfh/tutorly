
(function(){
'use strict';

/* ---------- helpers ---------- */
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const parseYmd=s=>{const p=String(s).split('-').map(Number);return new Date(p[0],p[1]-1,p[2])};
const addDays=(d,n)=>{const x=new Date(d.getFullYear(),d.getMonth(),d.getDate());x.setDate(x.getDate()+n);return x};
const startOfWeek=d=>{const x=new Date(d.getFullYear(),d.getMonth(),d.getDate());x.setDate(x.getDate()-((x.getDay()+6)%7));return x};
const num=v=>Number(v)||0;
const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
const uid=()=>'i'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
/* перевод: t('ключ',{параметры}), th(...) экранирует параметры для HTML, tn('ключ',число) склоняет; словари в locales/ */
const t=(k,p)=>I18N.t(k,p), th=(k,p)=>I18N.th(k,p), tn=(k,n,p)=>I18N.tn(k,n,p);
function applyLang(){
  I18N.set(S.prefs.lang||'auto',navigator.languages&&navigator.languages.length?navigator.languages:[navigator.language]);
  document.documentElement.lang=I18N.current();
  applyDom();
}
/* статичная разметка index.html: data-i18n (текст), data-i18n-aria, data-i18n-title */
function applyDom(){
  document.querySelectorAll('[data-i18n]').forEach(e=>{e.textContent=t(e.getAttribute('data-i18n'))});
  document.querySelectorAll('[data-i18n-aria]').forEach(e=>{e.setAttribute('aria-label',t(e.getAttribute('data-i18n-aria')))});
  document.querySelectorAll('[data-i18n-title]').forEach(e=>{e.setAttribute('title',t(e.getAttribute('data-i18n-title')))});
}
const fmtDM=d=>I18N.fmt.dayMonth(d);
const fmtDMs=d=>I18N.fmt.dayMonthShort(d);
const fmtWd=d=>I18N.fmt.weekday(d);
const fmtShort=s=>{const d=parseYmd(s);return pad(d.getDate())+'.'+pad(d.getMonth()+1)};
const monthWord=d=>I18N.fmt.month(d);
const NB=' ';

const P={
  plus:'<path d="M12 5v14M5 12h14"/>',
  left:'<path d="M15 6l-6 6 6 6"/>',
  right:'<path d="M9 6l6 6-6 6"/>',
  check:'<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  gear:'<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.5"/><circle cx="8" cy="17" r="2.5"/>',
  copy:'<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 012-2h9"/>',
  x:'<path d="M6 6l12 12M18 6L6 18"/>',
  cal:'<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  people:'<circle cx="9" cy="9" r="3.2"/><path d="M3.5 19c.6-3 2.8-4.5 5.5-4.5s4.9 1.5 5.5 4.5"/><path d="M16 6.2a3 3 0 010 5.6M18 14.8c1.7.6 2.8 2 3.2 4.2"/>',
  wallet:'<rect x="3.5" y="6.5" width="17" height="12" rx="2"/><path d="M3.5 10h17M16 14.5h1.5"/>',
  book:'<path d="M5 4.5h10a3 3 0 013 3V20H8a3 3 0 01-3-3V4.5z"/><path d="M8 17h10"/>',
  send:'<path d="M4 12l16-8-6 16-3-7-7-1z"/>',
  chat:'<path d="M4 5h16v11H9l-5 4V5z"/>'
};
const svg=p=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+p+'</svg>';

/* ---------- state ---------- */
const KINDS=Replica.kinds;
let replica, retries=0;
const S={students:{},lessons:{},homework:{},requests:{},prefs:{currency:'₴'},tomb:{},sync:{sent:0,rev:0,epoch:''},acct:null,owner:'',local:false};
const LS='journal-repetitora-v1';
let sync='ok';
const view={tab:'schedule',week:startOfWeek(new Date()),month:new Date(new Date().getFullYear(),new Date().getMonth(),1),
  mode:(()=>{try{return localStorage.getItem('sched-mode-v1')==='cal'?'cal':'list'}catch(e){return 'list'}})(),
  cal:new Date(new Date().getFullYear(),new Date().getMonth(),1),sel:''};
view.sel=ymd(new Date());
/* показать в календаре месяц и день этой даты */
const showInCal=k=>{const d=parseYmd(k);view.cal=new Date(d.getFullYear(),d.getMonth(),1);view.sel=k};

const money=n=>I18N.fmt.money(Math.round(num(n)),S.prefs.currency);
const studentsArr=()=>Object.values(S.students).sort((a,b)=>I18N.fmt.compare(a.name,b.name));
const activeStudents=()=>studentsArr().filter(s=>!s.archived);
const lessonsArr=()=>Object.values(S.lessons);
const hwArr=()=>Object.values(S.homework);
const stuName=id=>(S.students[id]&&S.students[id].name)||t('m.noStudent');
const lessonStart=l=>{const d=parseYmd(l.date);const t=String(l.time||'00:00').split(':').map(Number);d.setHours(t[0]||0,t[1]||0,0,0);return d};
const lessonEnd=l=>new Date(lessonStart(l).getTime()+num(l.dur)*60000);
const isPast=l=>lessonEnd(l)<new Date();
const endTime=l=>{const t=String(l.time||'00:00').split(':').map(Number);const m=(t[0]||0)*60+(t[1]||0)+num(l.dur);return pad(Math.floor(m/60)%24)+':'+pad(m%60)};
const byStart=(a,b)=>lessonStart(a)-lessonStart(b);
function nextLessonDate(sid){
  const now=new Date();
  const c=lessonsArr().filter(l=>l.studentId===sid&&l.status==='planned'&&lessonStart(l)>=now).sort(byStart);
  return c.length?c[0].date:'';
}

/* ---------- storage: one JSON file on this computer ---------- */
let inFlight=0;
let dataPath='', saveTimer=0, dirty=false, saving=Promise.resolve();
const snapshotJson=(backup)=>{
  const o={version:2,messages:S.messages,students:S.students,lessons:S.lessons,homework:S.homework,requests:S.requests,prefs:Object.assign({},S.prefs),tomb:S.tomb,sync:S.sync};
  delete o.prefs.server;
  if(!backup){o.acct=S.acct;o.owner=S.owner;o.local=S.local}
  return JSON.stringify(o);
};
const okAcct=a=>a&&typeof a==='object'&&typeof a.server==='string'&&/^https?:\/\//.test(a.server)&&['teacher','student','parent'].indexOf(a.role)>=0&&typeof a.id==='string'?{server:a.server,token:typeof a.token==='string'?a.token:'',id:a.id,role:a.role,name:String(a.name||''),login:String(a.login||'')}:null;
function loadInto(j){
  KINDS.forEach(k=>{S[k]=(j&&j[k])||{}});
  S.prefs=Object.assign({currency:'₴'},(j&&j.prefs)||{});
  applyLang();
  S.tomb=(j&&j.tomb&&typeof j.tomb==='object')?j.tomb:{};
  S.sync=Object.assign({sent:0,rev:0,epoch:''},(j&&j.sync)||{});
  delete S.prefs.server;
  if(!loadInto.keep){S.acct=okAcct(j&&j.acct);S.owner=(j&&typeof j.owner==='string')?j.owner:'';S.local=!!(j&&j.local)}
  const t0=Date.now(); let n=0;
  KINDS.forEach(k=>Object.values(S[k]).forEach(r=>{if(!(num(r.u)>0)){r.u=t0+(n++)}}));
  replica=Replica.create(S,newKey);
  if(n || j?.version===1) persist(true);
}
function flushNow(){
  if(!dirty) return saving;
  dirty=false;
  const text=snapshotJson();
  inFlight++;
  saving=saving.then(()=>window.api.save(text)).then(()=>{if(sync!=='ok'){sync='ok';render()}}).catch(()=>{dirty=true;sync='error';render();toast(t('status.error'))}).finally(()=>inFlight--);
  return saving;
}
function persist(quiet){dirty=true;clearTimeout(saveTimer);saveTimer=setTimeout(flushNow,quiet?100:0);if(!quiet) scheduleSync()}
window.addEventListener('beforeunload',event=>{
  if(dirty||inFlight){try{if(window.api.saveSync(snapshotJson()))dirty=false;else event.preventDefault()}catch{event.preventDefault()}}
});
const stamp=old=>Math.max(Date.now(),num(old&&old.u)+1);
function put(kind,obj){obj.u=stamp(S[kind][obj.id]);delete S.tomb[kind+'/'+obj.id];S[kind][obj.id]=obj;replica.queue(kind,obj.id);persist();render()}
function del(kind,id){
  S.tomb[kind+'/'+id]=stamp(S[kind][id]);
  delete S[kind][id];
  replica.queue(kind,id);
  persist();render();
}
function savePrefs(){persist();render()}

/* ---------- синхронизация с сервером ---------- */
const syncCfg=()=>{const a=S.acct;return a&&a.role==='teacher'&&a.server&&a.token?{url:a.server,token:a.token}:null};
let syncing=false,syncPending=false,syncTimer=0,syncRun=Promise.resolve(false),syncInfo={state:'off',at:0,msg:''};
function scheduleSync(){
  if(!syncCfg()) return;
  if(syncing){syncPending=true;return}
  clearTimeout(syncTimer); syncTimer=setTimeout(syncNow,2000);
}
async function doSync(){
  const cfg=syncCfg(), owner=S.acct, state=S.sync;
  await flushNow();
  if(sync==='error') throw Error(t('status.error'));
  if(owner!==S.acct || state!==S.sync) return false;
  const sent=replica.request();
  let r;
  try{
    r=await fetch(cfg.url+'/api/sync',{method:'POST',signal:AbortSignal.timeout(20000),redirect:'error',
      headers:{Authorization:'Bearer '+cfg.token,'Content-Type':'application/json'},body:JSON.stringify(sent)});
  }catch{throw Error(t('net.noConn'))}
  if(owner!==S.acct || state!==S.sync) return false;
  if(r.status===401){clearToken();throw Error(t('net.session'))}
  if(!r.ok) throw Error(t('net.serverErr',{code:r.status}));
  const reply=await r.json();
  if(owner!==S.acct || state!==S.sync) return false;
  if(reply.v!==2) throw Error(t('modern.protocol'));
  if(replica.receive(sent,reply)) syncPending=true;
  if(reply.delta.length || reply.reset || sent.ops.length){persist(true);await flushNow()}
  return true;
}
function conflicts(){
  const key=Object.keys(S.sync.conflicts)[0];
  if(!key){ closeSheet(); scheduleSync(); return; }
  const version=S.sync.base[key].version;
  const local=replica.current(key),remote=S.sync.base[key].value;
  const format=x=>x?JSON.stringify(x,(k,v)=>['room','u','vk','sc','pc'].includes(k)?undefined:v,2):t('modern.deleted');
  const option=(choice,r)=>'<div class="card"><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(format(r))+'</pre><button class="btn" data-a="chooseVersion" data-key="'+esc(key)+'" data-version="'+version+'" data-choice="'+choice+'">'+t('modern.'+choice)+'</button></div>';
  openSheet({title:t('modern.conflicts'),body:'<b>'+esc(key)+'</b>'+option('local',local)+option('remote',remote),saveLabel:t('common.close'),save:()=>true});
}
/* записи, которые сервер не принял: остальное синхронизируется, а эти ждут исправления */
const REJ_EDIT={students:'editStudent',lessons:'editLesson',homework:'editHw'};
function rejectedTitle(kind,r){
  if(!r) return kind;
  if(kind==='students') return r.name;
  if(kind==='lessons') return stuName(r.studentId)+' · '+r.date+' '+r.time;
  return stuName(r.studentId)+' · '+String(r.text||r.reason||'').slice(0,80);
}
function openRejected(){
  const list=replica.rejected();
  if(!list.length){closeSheet();return}
  openSheet({title:t('sync.rejected'),saveLabel:t('common.close'),save:()=>true,
    body:'<p>'+esc(t('sync.rejectedHint'))+'</p>'+list.map(({key,error})=>{
      const [kind,id]=key.split('/'),title=esc(rejectedTitle(kind,replica.current(key)));
      return '<div class="card" style="padding:12px;margin-bottom:10px"><b style="overflow-wrap:anywhere">'+title+'</b><div class="muted">'+esc(t(error==='photo'?'sync.rejPhoto':'sync.rejInvalid'))+'</div>'
        +(REJ_EDIT[kind]&&replica.current(key)?'<div class="btn-row"><button class="btn small" data-a="'+REJ_EDIT[kind]+'" data-id="'+esc(id)+'">'+esc(t('sync.open'))+'</button></div>':'')+'</div>';
    }).join('')});
}
window.addEventListener('online',()=>{retries=0;syncNow()});
function syncNow(){
  if(!syncCfg()){syncInfo={state:'off',at:0,msg:''};return Promise.resolve(false)}
  if(syncing){syncPending=true;return syncRun}
  syncing=true; syncInfo={state:'run',at:syncInfo.at,msg:''}; render();
  syncRun=doSync().then(ok=>{retries=0;syncInfo={state:'ok',at:Date.now(),msg:''};return ok && !Object.keys(S.sync.conflicts).length},e=>{
    const first=!retries;
    clearTimeout(syncTimer);
    if(syncCfg())syncTimer=setTimeout(syncNow,Replica.delay(retries++));
    syncInfo={state:'err',at:syncInfo.at,msg:(e&&e.message)||t('act.syncFail')};
    if(first) toast(syncInfo.msg);
    return false;
  }).then(ok=>{syncing=false;render();if(syncPending&&!retries){syncPending=false;scheduleSync()}return ok});
  return syncRun;
}
function newKey(){
  const b=new Uint8Array(24); crypto.getRandomValues(b);
  return btoa(String.fromCharCode.apply(null,b)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function clearToken(){
  if(S.acct){S.acct=Object.assign({},S.acct,{token:''});persist(true);render()}
  window.Center?.refresh();
  if(window.Portal) window.Portal.route();
}
function hasLocalData(){return !!Object.keys(S.tomb).length||KINDS.some(k=>Object.keys(S[k]).length>0)}
window.AppBridge={
  getAcct:()=>S.acct,
  flush:async()=>{await window.Board?.flush?.();await flushNow();return !dirty&&sync==='ok'},
  setAcct:(a)=>{
    S.acct=okAcct(a);
    if(S.acct){S.local=false;if(S.acct.role==='teacher'){S.owner=S.acct.id;S.prefs.lastServer=S.acct.server}else S.prefs.lastServer=S.acct.server}
    persist(true);render();
    window.Center?.refresh();
    if(S.acct&&S.acct.role==='teacher'){syncNow()}
    else if(window.Portal) window.Portal.route();
  },
  clearToken:clearToken,
  isLocal:()=>!!S.local,
  hasOwner:()=>!!S.owner,
  setLocal:async()=>{if(S.owner)await window.AppBridge.wipeLocal();S.local=true;persist(true);if(window.Portal) window.Portal.route()},
  hasLocalData:hasLocalData,
  ownerMismatch:(id)=>!!S.owner&&S.owner!==id&&hasLocalData(),
  wipeLocal:async()=>{
    if(hasLocalData())await window.api.archive(snapshotJson(true));
    KINDS.forEach(k=>{S[k]={}});
    S.tomb={};replica.bootstrap();S.owner='';persist(true);render();
  },
  lastServer:()=>S.prefs.lastServer||'',
  openFeedback:()=>openFeedback(),
  openExternal:(url)=>window.api.openExternal?window.api.openExternal(url):Promise.resolve(false),
  setLang:(l)=>{S.prefs.lang=I18N.LANGS.indexOf(l)>=0?l:'auto';applyLang();persist(true);render();if(window.Portal&&window.Portal.refresh) window.Portal.refresh()},
};
async function boot(){
  try{const r=await window.api.load();dataPath=r.path||'';loadInto(r.data)}
  catch(e){$('#status').textContent=t('status.error');return}
  render();
  if(window.Portal) window.Portal.route();
  window.Center?.refresh();
  if(syncCfg()) syncNow();
  const iv=setInterval(()=>{if(syncCfg()) syncNow()},60000); if(iv&&iv.unref) iv.unref();
  window.addEventListener('focus',scheduleSync);
}

/* ---------- rendering ---------- */
let rq=false;
function render(){ if(rq) return; rq=true; Promise.resolve().then(()=>{rq=false;draw()}) }

const TABS=[['schedule','tab.schedule','cal'],['students','tab.students','people'],['money','tab.money','wallet'],['homework','tab.homework','book']];
const pendingReqs=()=>Object.values(S.requests).filter(q=>q.status==='pending'&&S.lessons[q.lessonId]&&S.students[q.studentId]).sort((a,b)=>num(a.created)-num(b.created));
function badges(){
  const unmarked=lessonsArr().filter(l=>l.status==='planned'&&isPast(l)).length;
  const debt=lessonsArr().filter(l=>l.status==='done'&&!l.paid).length;
  const check=hwArr().filter(h=>h.status==='submitted').length;
  return {schedule:unmarked,students:0,money:debt,homework:check};
}
function draw(){
  const st={ok:['',t('status.saved')],error:['warn',t('status.error')]}[sync]||['idle',''];
  const si=syncCfg()?({err:' · '+t('sync.err'),run:' · '+t('sync.run'),ok:' · '+t('sync.ok')}[syncInfo.state]||''):'';
  $('#status').innerHTML='<span class="dot '+st[0]+'"></span>'+esc(st[1]+si);
  $('#inboxBtn').hidden=!S.acct?.token;
  const nc=Object.keys(S.sync.conflicts).length, np=Object.keys(S.sync.pending).length;
  if(nc) $('#status').innerHTML+=' <button class="link" data-a="conflicts">'+esc(t('modern.conflicts'))+' · '+nc+'</button>';
  else if(np&&syncCfg()) $('#status').append(' · '+t('modern.pending')+' '+np);
  const nr=syncCfg()?replica.rejected().length:0;
  if(nr) $('#status').insertAdjacentHTML('beforeend',' <button class="link" data-a="rejected">'+esc(t('sync.rejected'))+' · '+nr+'</button>');
  const b=badges();
  $('#nav').innerHTML=TABS.map(tb=>'<button data-a="tab" data-tab="'+tb[0]+'"'+(view.tab===tb[0]?' aria-current="page"':'')+'>'+svg(P[tb[2]])+'<span>'+esc(t(tb[1]))+'</span>'+(b[tb[0]]?'<i class="badge" style="font-style:normal">'+b[tb[0]]+'</i>':'')+'</button>').join('');
  $('#main').innerHTML='<h2 class="page-title">'+esc(t('tab.'+view.tab))+'</h2>'+({schedule:viewSchedule,students:viewStudents,money:viewMoney,homework:viewHomework})[view.tab]();
}

function onboarding(){
  return '<div class="card empty"><h2>'+t('onb.title')+'</h2><p>'+t('onb.text')+'</p><div class="btn-row"><button class="btn primary" data-a="addStudent">'+svg(P.plus)+t('student.add')+'</button><button class="btn" data-a="demo">'+t('onb.demo')+'</button></div></div>';
}

function weekLabel(a,b){
  if(a.getMonth()===b.getMonth()) return a.getDate()+'–'+b.getDate()+NB+fmtDM(b).replace(/^\d+\s/,'');
  return fmtDMs(a)+' – '+fmtDMs(b);
}

function lessonCard(l){
  const s=S.students[l.studentId]||{};
  const cancelled=l.status==='cancelled', done=l.status==='done';
  const needs=l.status==='planned'&&isPast(l);
  const unpaidDone=done&&!l.paid;
  let acts='';
  if(!cancelled) acts+='<button class="tog '+(done?'on-done':(needs?'alert':''))+'" data-a="toggleDone" data-id="'+l.id+'" aria-pressed="'+done+'">'+svg(P.check)+t(needs?'lesson.taughtQ':'lesson.taught')+'</button>';
  acts+='<button class="tog '+(l.paid?'on-paid':(unpaidDone?'alert':''))+'" data-a="togglePaid" data-id="'+l.id+'" aria-pressed="'+!!l.paid+'">'+t(l.paid?'lesson.paid':'lesson.unpaid')+'</button>';
  if(!cancelled) acts+='<button class="tog '+(l.board?'on-done':'ghost')+'" data-a="openBoard" data-id="'+l.id+'">'+t('lesson.board')+'</button>';
  if(cancelled) acts+='<button class="tog ghost" data-a="toggleCancel" data-id="'+l.id+'">'+t('lesson.restore')+'</button>';
  else if(!done) acts+='<button class="tog ghost" data-a="moveLesson" data-id="'+l.id+'">'+t('lesson.move')+'</button><button class="tog ghost" data-a="cancelLesson" data-id="'+l.id+'">'+t('lesson.cancel')+'</button>';
  return '<article class="card lesson'+(cancelled?' cancelled':'')+'" data-a="editLesson" data-id="'+l.id+'">'
    +'<div class="l-time'+(needs?' warn':'')+'"><b>'+esc(l.time)+'</b><span>'+endTime(l)+'</span></div>'
    +'<div><button class="l-edit" data-a="editLesson" data-id="'+l.id+'"><div class="l-name">'+esc(stuName(l.studentId))+(s.grade?'<span class="l-grade">'+esc(s.grade)+'</span>':'')+(cancelled?'<span class="tag">'+(l.movedTo?th('lesson.movedTo',{date:fmtShort(l.movedTo)}):t('lesson.cancelled'))+'</span>':'')+(l.movedFrom?'<span class="tag">'+th('lesson.movedFrom',{date:fmtShort(l.movedFrom)})+'</span>':'')+(needs?'<span class="tag red">'+t('lesson.unmarked')+'</span>':'')+'</div>'
    +(l.topic?'<div class="l-topic">'+esc(l.topic)+'</div>':'')+(cancelled&&l.reason?'<div class="l-topic">'+th('lesson.reason',{reason:l.reason})+'</div>':'')+'</button>'
    +'<div class="l-actions">'+acts+'<span class="l-price">'+money(l.price)+'</span></div></div></article>';
}

/* календарь месяца: сетка дней с уроками, под ней уроки выбранного дня */
function calView(){
  const m=view.cal, mo=m.getMonth(), todayK=ymd(new Date()), mk=ymd(m).slice(0,7);
  const first=startOfWeek(m), end=addDays(startOfWeek(new Date(m.getFullYear(),mo+1,0)),6);
  const all=lessonsArr(), byDay={};
  all.forEach(l=>{(byDay[l.date]=byDay[l.date]||[]).push(l)});
  const live=all.filter(l=>l.date.slice(0,7)===mk&&l.status!=='cancelled'), done=live.filter(l=>l.status==='done');
  const debt=done.filter(l=>!l.paid).reduce((s,l)=>s+num(l.price),0);
  let h='<div class="weeknav"><button class="icon-btn" data-a="calPrev" aria-label="'+t('cal.prevMonth')+'">'+svg(P.left)+'</button><div class="label">'+monthWord(m)+' '+m.getFullYear()+'</div><button class="icon-btn" data-a="calNext" aria-label="'+t('cal.nextMonth')+'">'+svg(P.right)+'</button></div>';
  h+='<div class="btn-row" style="margin-bottom:12px"><button class="btn small" data-a="calToday">'+t('common.today')+'</button><button class="btn small primary" data-a="addLesson" data-date="'+esc(view.sel)+'">'+svg(P.plus)+t('lesson.new')+'</button></div>';
  h+='<div class="card stats"><div><span>'+t('stats.lessons')+'</span><b>'+live.length+'</b></div><div><span>'+t('stats.done')+'</span><b>'+done.length+'</b></div><div><span>'+t('stats.unpaid')+'</span><b class="'+(debt>0?'bad':'')+'">'+money(debt)+'</b></div></div>';
  h+='<div class="cal" role="grid">'+I18N.fmt.weekdaysShort().map(w=>'<div class="cal-w" role="columnheader">'+w+'</div>').join('');
  for(let d=first;d<=end;d=addDays(d,1)){
    const k=ymd(d), ls=(byDay[k]||[]).slice().sort(byStart);
    const chip=l=>{
      const st=l.status==='cancelled'?'cancelled':l.status==='done'?(l.paid?'done':'warn'):(isPast(l)?'warn':'');
      return '<button class="cal-l '+st+'" data-a="editLesson" data-id="'+l.id+'" title="'+esc(l.time+' · '+stuName(l.studentId))+'"><b>'+esc(l.time)+'</b> <span>'+esc(stuName(l.studentId))+'</span></button>';
    };
    h+='<div class="cal-d'+(d.getMonth()!==mo?' out':'')+(k===todayK?' today':'')+(k===view.sel?' sel':'')+'" data-a="selDay" data-date="'+k+'" role="gridcell" tabindex="0" aria-label="'+esc(fmtDM(d))+(ls.length?', '+t('cal.lessonsN',{n:ls.length}):'')+'"><span class="cal-n">'+d.getDate()+'</span><div class="cal-ls">'+ls.slice(0,3).map(chip).join('')+(ls.length>3?'<span class="cal-more">+'+(ls.length-3)+'</span>':'')+'</div></div>';
  }
  h+='</div>';
  const sd=parseYmd(view.sel), sl=(byDay[view.sel]||[]).slice().sort(byStart);
  h+='<section class="day cal-day"><div class="day-h"><h3>'+fmtWd(sd)+'<small>'+fmtDM(sd)+'</small></h3><button class="icon-btn" data-a="addLesson" data-date="'+esc(view.sel)+'" aria-label="'+th('lesson.addOn',{date:fmtDM(sd)})+'">'+svg(P.plus)+'</button></div>'
    +(sl.length?sl.map(lessonCard).join(''):'<p class="muted">'+t('cal.none')+'</p>')+'</section>';
  return h;
}

function viewSchedule(){
  if(!Object.keys(S.students).length&&!Object.keys(S.lessons).length) return onboarding();
  const ws=view.week, we=addDays(ws,6), k1=ymd(ws), k2=ymd(we), todayK=ymd(new Date());
  const wl=lessonsArr().filter(l=>l.date>=k1&&l.date<=k2);
  const live=wl.filter(l=>l.status!=='cancelled');
  const done=live.filter(l=>l.status==='done');
  const debt=done.filter(l=>!l.paid).reduce((s,l)=>s+num(l.price),0);
  const unmarked=lessonsArr().filter(l=>l.status==='planned'&&isPast(l));
  let h='';
  const pr=pendingReqs();
  if(pr.length) h+='<div class="banner"><p><b>'+t('req.banner',{n:pr.length})+'</b><br><span class="muted">'+t('req.bannerHint')+'</span></p><button class="btn small primary" data-a="openRequests">'+t('req.review')+'</button></div>';
  if(unmarked.length) h+='<div class="banner"><p><b>'+t('unm.banner',{n:unmarked.length})+'</b><br><span class="muted">'+t('unm.hint')+'</span></p><button class="btn small" data-a="gotoUnmarked">'+t('unm.show')+'</button></div>';
  h+='<div class="modes" role="tablist" aria-label="'+t('sched.view')+'"><button role="tab" data-a="schedMode" data-mode="list" aria-selected="'+(view.mode!=='cal')+'">'+t('sched.list')+'</button><button role="tab" data-a="schedMode" data-mode="cal" aria-selected="'+(view.mode==='cal')+'">'+t('sched.cal')+'</button></div>';
  if(view.mode==='cal') return h+calView();
  h+='<div class="weeknav"><button class="icon-btn" data-a="prevWeek" aria-label="'+t('week.prev')+'">'+svg(P.left)+'</button><div class="label">'+weekLabel(ws,we)+'</div><button class="icon-btn" data-a="nextWeek" aria-label="'+t('week.next')+'">'+svg(P.right)+'</button></div>';
  h+='<div class="btn-row" style="margin-bottom:12px"><button class="btn small" data-a="today">'+t('common.today')+'</button><button class="btn small" data-a="addLesson">'+svg(P.plus)+t('lesson.new')+'</button></div>';
  h+='<div class="card stats"><div><span>'+t('stats.lessons')+'</span><b>'+live.length+'</b></div><div><span>'+t('stats.done')+'</span><b>'+done.length+'</b></div><div><span>'+t('stats.unpaid')+'</span><b class="'+(debt>0?'bad':'')+'">'+money(debt)+'</b></div></div>';
  for(let i=0;i<7;i++){
    const d=addDays(ws,i), k=ymd(d);
    const ls=wl.filter(l=>l.date===k).sort(byStart);
    const today=k===todayK;
    if(!ls.length){
      h+='<div class="day free'+(today?' today':'')+'"><div class="name"><b>'+fmtWd(d)+'</b>, '+fmtDM(d)+(today?' · '+t('day.today'):'')+' — '+t('day.free')+'</div><button class="icon-btn" data-a="addLesson" data-date="'+k+'" aria-label="'+th('lesson.addOn',{date:fmtDM(d)})+'">'+svg(P.plus)+'</button></div>';
    }else{
      h+='<section class="day'+(today?' today':'')+'"><div class="day-h"><h3 data-today="'+esc(t('day.today'))+'">'+fmtWd(d)+'<small>'+fmtDM(d)+'</small></h3><button class="icon-btn" data-a="addLesson" data-date="'+k+'" aria-label="'+th('lesson.addOn',{date:fmtDM(d)})+'">'+svg(P.plus)+'</button></div>'+ls.map(lessonCard).join('')+'</section>';
    }
  }
  return h;
}

function viewStudents(){
  const all=studentsArr();
  if(!all.length) return onboarding();
  const group=xs=>{
    const index=new Map();
    for(const x of xs){if(!index.has(x.studentId))index.set(x.studentId,[]);index.get(x.studentId).push(x)}
    return index;
  };
  const L=group(lessonsArr()),H=group(hwArr());
  const card=s=>{
    const mine=L.get(s.id)||[];
    const done=mine.filter(l=>l.status==='done').length;
    const paidN=mine.filter(l=>l.paid&&l.status!=='cancelled').length;
    const debt=mine.filter(l=>l.status==='done'&&!l.paid).reduce((a,l)=>a+num(l.price),0);
    const open=(H.get(s.id)||[]).filter(h=>h.status!=='checked').length;
    return '<article class="card item" data-a="editStudent" data-id="'+s.id+'"><div class="item-h"><div class="t"><button data-a="editStudent" data-id="'+s.id+'">'+esc(s.name)+'</button></div><div class="r">'+money(s.price)+'</div></div>'
      +'<p class="meta">'+[s.grade,t('unit.min',{n:num(s.dur)})].filter(Boolean).map(esc).join(' · ')+'</p>'
      +'<div class="stat-line"><span>'+t('stats.done')+' <b>'+done+'</b></span><span>'+t('stu.paidN')+' <b>'+paidN+'</b></span><span>'+t('stu.debt')+' <b class="'+(debt>0?'bad':'')+'">'+money(debt)+'</b></span><span>'+t('stu.hwOpen')+' <b>'+open+'</b></span></div><div class="btn-row"><button class="btn small" data-a="shareStudent" data-id="'+s.id+'">'+svg(P.send)+t('stu.file')+'</button>'+(syncCfg()?'<button class="btn small" data-a="viewerLink" data-id="'+s.id+'">'+t('stu.course')+'</button>':'')+'</div></article>';
  };
  const act=all.filter(s=>!s.archived), arch=all.filter(s=>s.archived);
  let h='<div class="btn-row" style="margin-bottom:16px"><button class="btn primary" data-a="addStudent">'+svg(P.plus)+t('stu.new')+'</button></div>';
  h+=act.map(card).join('');
  if(arch.length) h+='<div class="sec"><span>'+t('stu.archive')+'</span><span>'+arch.length+'</span></div>'+arch.map(card).join('');
  return h;
}

function applyPay(sid,amount){
  const s=S.students[sid]; if(!s) return null;
  const p=payPlan(s,lessonsArr(),amount);
  p.lessons.forEach(l=>put('lessons',Object.assign({},l,{paid:true})));
  put('students',Object.assign({},s,{credit:p.rest}));
  return p;
}
function debtGroups(){
  const g={};
  lessonsArr().filter(l=>l.status==='done'&&!l.paid).sort(byStart).forEach(l=>{(g[l.studentId]=g[l.studentId]||[]).push(l)});
  return g;
}
function viewMoney(){
  if(!Object.keys(S.students).length&&!Object.keys(S.lessons).length) return onboarding();
  const m=view.month, mk=ymd(m).slice(0,7);
  const L=lessonsArr();
  const inM=L.filter(l=>l.date.slice(0,7)===mk&&l.status!=='cancelled');
  const doneM=inM.filter(l=>l.status==='done');
  const doneSum=doneM.reduce((a,l)=>a+num(l.price),0);
  const paidSum=inM.filter(l=>l.paid).reduce((a,l)=>a+num(l.price),0);
  const groups=debtGroups();
  const debtAll=Object.values(groups).flat().reduce((a,l)=>a+num(l.price),0);
  let h='<div class="month-h"><button class="icon-btn" data-a="prevMonth" aria-label="'+t('cal.prevMonth')+'">'+svg(P.left)+'</button><div class="label">'+monthWord(m)+' '+m.getFullYear()+'</div><button class="icon-btn" data-a="nextMonth" aria-label="'+t('cal.nextMonth')+'">'+svg(P.right)+'</button></div>';
  h+='<div class="card stats"><div><span>'+t('stats.done')+'</span><b>'+money(doneSum)+'</b></div><div><span>'+t('lesson.paid')+'</span><b>'+money(paidSum)+'</b></div><div><span>'+t('money.debtAll')+'</span><b class="'+(debtAll>0?'bad':'')+'">'+money(debtAll)+'</b></div></div>';
  h+='<div class="btn-row" style="margin-bottom:8px"><button class="btn primary" data-a="payOpen" data-id="">'+svg(P.plus)+t('pay.add')+'</button></div>';
  h+='<div class="sec"><span>'+t('stats.unpaid')+'</span><span>'+Object.values(groups).flat().length+'</span></div>';
  const ids=Object.keys(groups);
  if(!ids.length) h+='<div class="card item"><p class="muted">'+t('money.allPaid')+'</p></div>';
  ids.forEach(sid=>{
    const ls=groups[sid], sum=ls.reduce((a,l)=>a+num(l.price),0);
    h+='<article class="card item"><div class="item-h"><div class="t">'+esc(stuName(sid))+'</div><div class="r bad">'+money(sum)+'</div></div><p class="meta">'+t('money.lessonsN',{n:ls.length})+'</p>'
      +'<div class="rows">'+ls.map(l=>'<div class="row"><span class="d">'+fmtShort(l.date)+'</span><span class="x">'+esc(l.topic||t('lesson.title'))+'</span><span class="p">'+money(l.price)+'</span><button class="tog" data-a="togglePaid" data-id="'+l.id+'">'+t('lesson.paid')+'</button></div>').join('')+'</div>'
      +'<div class="btn-row"><button class="btn small" data-a="payAll" data-id="'+sid+'">'+svg(P.check)+t('money.allPaidBtn')+'</button><button class="btn small" data-a="payOpen" data-id="'+sid+'">'+svg(P.wallet)+t('pay.add')+'</button><button class="btn small" data-a="copyDebt" data-id="'+sid+'">'+svg(P.copy)+t('money.remind')+'</button></div></article>';
  });
  const cr=studentsArr().filter(s=>num(s.credit)>0);
  if(cr.length){
    h+='<div class="sec"><span>'+t('money.credit')+'</span><span>'+cr.length+'</span></div>';
    cr.forEach(s=>{
      const p=payPlan(s,L,0);
      h+='<article class="card item"><div class="item-h"><div class="t">'+esc(s.name)+'</div><div class="r">'+money(s.credit)+'</div></div>'
        +'<p class="meta">'+(p.lessons.length?t('money.covers',{n:p.lessons.length}):t('money.noneToApply'))+'</p>'
        +'<div class="btn-row">'+(p.lessons.length?'<button class="btn small primary" data-a="payApply" data-id="'+s.id+'">'+svg(P.check)+t('pay.apply')+'</button>':'')
        +'<button class="btn small" data-a="payOpen" data-id="'+s.id+'">'+svg(P.wallet)+t('pay.add')+'</button>'
        +'<button class="btn small danger" data-a="payReset" data-id="'+s.id+'">'+t('pay.reset')+'</button></div></article>';
    });
  }
  const pre=L.filter(l=>l.paid&&l.status!=='done');
  if(pre.length){
    const g={}; pre.sort(byStart).forEach(l=>{(g[l.studentId]=g[l.studentId]||[]).push(l)});
    h+='<div class="sec"><span>'+t('money.prepaidSec')+'</span><span>'+pre.length+'</span></div>';
    Object.keys(g).forEach(sid=>{
      h+='<article class="card item"><div class="item-h"><div class="t">'+esc(stuName(sid))+'</div><div class="r">'+g[sid].length+'</div></div><div class="rows">'
        +g[sid].map(l=>'<div class="row"><span class="d">'+fmtShort(l.date)+'</span><span class="x">'+t(l.status==='cancelled'?'money.cancelledKept':'st.planned')+'</span><span class="p">'+money(l.price)+'</span></div>').join('')+'</div></article>';
    });
  }
  return h;
}

function dueChip(h){
  if(!h.due) return '';
  const late=h.status==='given'&&h.due<ymd(new Date());
  return '<span class="tag'+(late?' red':'')+'">'+(late?esc(t('hw.late'))+' · '+fmtShort(h.due):th('hw.by',{date:fmtShort(h.due)}))+'</span>';
}
function viewHomework(){
  if(!Object.keys(S.students).length) return onboarding();
  const H=hwArr().sort((a,b)=>num(b.created)-num(a.created));
  const item=h=>{
    let btns='';
    if(h.status==='submitted') btns+='<button class="btn small primary" data-a="hwBoard" data-id="'+h.id+'">'+t('hw.checkBoard')+'</button><button class="btn small" data-a="hwAccept" data-id="'+h.id+'">'+svg(P.check)+t('hw.accept')+'</button><button class="btn small" data-a="hwReturn" data-id="'+h.id+'">'+t('hw.return')+'</button>';
    if(h.status==='given'||h.status==='returned') btns+='<button class="btn small" data-a="hwBoard" data-id="'+h.id+'">'+t('lesson.board')+'</button><button class="btn small" data-a="hwNext" data-id="'+h.id+'">'+svg(P.check)+t('hw.submitted')+'</button>';
    if(h.status==='checked') btns+='<button class="btn small" data-a="hwBoard" data-id="'+h.id+'">'+t('lesson.board')+'</button>'+'<button class="btn small" data-a="hwBack" data-id="'+h.id+'">'+t('hw.reopen')+'</button>';
    btns+='<button class="btn small" data-a="hwCopy" data-id="'+h.id+'">'+svg(P.copy)+t('common.copy')+'</button>';
    return '<article class="card item" data-a="editHw" data-id="'+h.id+'"><div class="item-h"><div class="t"><button data-a="editHw" data-id="'+h.id+'">'+esc(stuName(h.studentId))+'</button>'+dueChip(h)+'</div></div><p class="hw-text">'+esc(h.text)+'</p>'+(h.comment?'<p class="muted">'+th('hw.comment',{text:h.comment})+'</p>':'')+'<div class="btn-row">'+btns+'</div></article>';
  };
  const g=H.filter(h=>h.status==='given'), rt=H.filter(h=>h.status==='returned'), sb=H.filter(h=>h.status==='submitted'), ck=H.filter(h=>h.status==='checked').slice(0,8);
  let h='<div class="btn-row" style="margin-bottom:16px"><button class="btn primary" data-a="addHw">'+svg(P.plus)+t('hw.give')+'</button></div>';
  if(!H.length) return h+'<div class="card item"><p class="muted">'+t('hw.empty')+'</p></div>';
  if(sb.length) h+='<div class="sec"><span>'+t('hw.secSubmitted')+'</span><span>'+sb.length+'</span></div>'+sb.map(item).join('');
  if(rt.length) h+='<div class="sec"><span>'+t('hw.secReturned')+'</span><span>'+rt.length+'</span></div>'+rt.map(item).join('');
  if(g.length) h+='<div class="sec"><span>'+t('hw.secGiven')+'</span><span>'+g.length+'</span></div>'+g.map(item).join('');
  if(ck.length) h+='<div class="sec"><span>'+t('hw.secChecked')+'</span><span>'+ck.length+'</span></div>'+ck.map(item).join('');
  return h;
}

/* ---------- toast, copy ---------- */
let toastT=0;
window.toast=(m)=>toast(m);
function toast(msg){
  const t=$('#toast'); t.textContent=msg; t.hidden=false;
  clearTimeout(toastT); toastT=setTimeout(()=>{t.hidden=true},2600);
}
function copyText(text){
  window.api.copy(text).then(()=>toast(t('common.copied')),()=>copyFallback(text));
}
function copyFallback(text){
  openSheet({title:t('common.copyTitle'),body:'<textarea class="copybox" id="copybox" readonly>'+esc(text)+'</textarea>',saveLabel:t('common.done'),save:()=>true,onOpen:()=>{const t=$('#copybox');t.focus();t.select()}});
}

/* ---------- sheet ---------- */
let sheet=null, lastFocus=null;
function openSheet(o){
  sheet?.cleanup?.();
  sheet=o; lastFocus=document.activeElement;
  $('#sheetTitle').textContent=o.title;
  $('#sheetBody').innerHTML=o.body;
  $('#sheetFoot').innerHTML='<button class="btn primary" data-a="sheetSave">'+esc(o.saveLabel||t('common.save'))+'</button>'+(o.extra||'');
  $('#overlay').hidden=false; $('#sheetBody').scrollTop=0;
  document.documentElement.style.overflow='hidden';
  if(o.onOpen) o.onOpen(); else $('#sheet').focus();
}
function closeSheet(){
  sheet?.cleanup?.();
  $('#overlay').hidden=true; sheet=null;
  {const pt=$('#portal'); if(pt&&!pt.hidden) $('#overlay').inert=true} // под экраном входа окна по умолчанию недоступны (см. portal.js), возвращаем это
  document.documentElement.style.overflow='';
  try{if(lastFocus&&lastFocus.focus) lastFocus.focus()}catch(e){}
}
function showErr(msg){const e=$('#sheetErr'); if(e){e.textContent=msg;e.hidden=false}}
const seg=(name,items,val)=>items.map(i=>'<label><input type="radio" name="'+name+'" value="'+i[0]+'"'+(i[0]===val?' checked':'')+'><span>'+i[1]+'</span></label>').join('');
const radio=name=>{const r=document.querySelector('input[name="'+name+'"]:checked');return r?r.value:''};
const val=id=>{const e=document.getElementById(id);return e?e.value:''};
function armed(el,fn,ask,orig){
  ask=ask||t('common.sure'); orig=orig||t('common.delete');
  if(el.dataset.armed){fn();return}
  el.dataset.armed='1'; el.classList.add('armed'); el.textContent=ask;
  setTimeout(()=>{if(el.isConnected){delete el.dataset.armed;el.classList.remove('armed');el.textContent=orig}},4000);
}
function studentOptions(sel,withEmpty){
  const list=studentsArr().filter(s=>!s.archived||s.id===sel);
  return (withEmpty?'<option value="">'+t('student.choose')+'</option>':'')+list.map(s=>'<option value="'+s.id+'"'+(s.id===sel?' selected':'')+'>'+esc(s.name)+'</option>').join('');
}

/* Окно правки могло быть открыто, пока запись менялась на другом устройстве или её сдал ученик. Сохраняем только поля, которые
   тронули здесь. Если то же поле изменили и там, первое нажатие предупреждает, второе сохраняет. initial: поля формы при открытии. */
const FIELD_LABEL={studentId:'lesson.student',date:'lesson.date',time:'lesson.start',dur:'lesson.dur',status:'lesson.status',paid:'lesson.paidChk',topic:'lesson.topic',
  note:'lesson.note',reason:'lesson.reasonLbl',movedTo:'lesson.movedLbl',name:'stu.name',title:'stu.courseName',grade:'stu.grade',contact:'stu.contact',archived:'stu.archive',
  text:'hws.task',due:'hws.due',comment:'hws.comment',photos:'photo.title'};
const fieldLabel=f=>f==='price'?t('lesson.price',{cur:S.prefs.currency}):t(FIELD_LABEL[f]||f);
function formSaver(kind,opened,initial){
  let base=opened, warned=false;
  return values=>{
    const current=S[kind][opened.id], r=Replica.applyForm(base,initial,values,current);
    if(r.deleted&&!warned){warned=true;showErr(t('form.deleted'));return false}
    if(r.clash.length){base=current;showErr(t('form.changed',{fields:r.clash.map(fieldLabel).join(', ')}));return false}
    if(r.deleted||r.changed) put(kind,r.record);
    return true;
  };
}

/* lesson sheet */
function openLesson(id,date,force){
  const act=activeStudents();
  if(!id&&!act.length){toast(t('toast.addStudentFirst'));openStudent();return}
  const isNew=!id;
  let l;
  if(id) l=S.lessons[id];
  else{
    const s0=act.length===1?act[0]:null;
    l={studentId:s0?s0.id:'',date:date||ymd(new Date()),time:'16:00',dur:s0?num(s0.dur)||60:60,price:s0?num(s0.price):'',status:'planned',paid:false,topic:'',note:'',reason:'',movedTo:''};
  }
  if(!l) return;
  const st0=(force&&force.status)||l.status;
  const rep=isNew?'<div class="field"><label for="l-repeat">'+t('lesson.repeat')+'</label><select id="l-repeat"><option value="1">'+t('rep.once')+'</option>'+[4,8,12].map(n=>'<option value="'+n+'">'+tn('rep.weekly',n)+'</option>').join('')+'</select></div>':'';
  const body='<div class="field"><label for="l-student">'+t('lesson.student')+'</label><select id="l-student">'+studentOptions(l.studentId,isNew&&act.length>1)+'</select></div>'
   +'<div class="row2"><div class="field"><label for="l-date">'+t('lesson.date')+'</label><input id="l-date" type="date" value="'+esc(l.date)+'"></div><div class="field"><label for="l-time">'+t('lesson.start')+'</label><input id="l-time" type="time" value="'+esc(l.time)+'"></div></div>'
   +'<div class="row2"><div class="field"><label for="l-dur">'+t('lesson.dur')+'</label><input id="l-dur" type="number" inputmode="numeric" min="15" step="5" value="'+esc(l.dur)+'"></div><div class="field"><label for="l-price">'+th('lesson.price',{cur:S.prefs.currency})+'</label><input id="l-price" type="number" inputmode="decimal" min="0" step="any" value="'+esc(l.price)+'"></div></div>'
   +'<div class="field"><span class="lbl">'+t('lesson.status')+'</span><div class="seg" role="radiogroup" aria-label="'+t('lesson.statusAria')+'">'+seg('l-status',[['planned',t('st.planned')],['done',t('lesson.taught')],['cancelled',t('st.cancelled')]],st0)+'</div></div>'
   +'<div class="sub" id="l-cancel-box"'+(st0==='cancelled'?'':' hidden')+'><div class="field"><label for="l-reason">'+t('lesson.reasonLbl')+'</label><textarea id="l-reason" rows="2" maxlength="500" placeholder="'+t('reason.ph')+'">'+esc(l.reason||'')+'</textarea></div><div class="field"><label for="l-moved">'+t('lesson.movedLbl')+'</label><input id="l-moved" type="date" value="'+esc(l.movedTo||'')+'"></div></div>'
   +'<label class="check-row"><input id="l-paid" type="checkbox"'+(l.paid?' checked':'')+'><span>'+t('lesson.paidChk')+'</span></label>'
   +'<div class="field"><label for="l-topic">'+t('lesson.topic')+'</label><input id="l-topic" type="text" maxlength="300" value="'+esc(l.topic)+'" placeholder="'+t('lesson.topicPh')+'"></div>'
   +'<div class="field"><label for="l-note">'+t('lesson.note')+'</label><textarea id="l-note" rows="2" maxlength="5000" placeholder="'+t('lesson.notePh')+'">'+esc(l.note)+'</textarea></div>'
   +rep+'<p class="err" id="sheetErr" role="alert" hidden></p>';
  const extra=isNew?'':'<button class="btn" data-a="openBoard" data-id="'+id+'">'+t('lesson.board')+'</button><button class="btn" data-a="hwFromLesson" data-id="'+id+'">'+svg(P.book)+t('hw.assign')+'</button><button class="btn danger" data-a="delLesson" data-id="'+id+'">'+t('common.delete')+'</button>';
  const read=()=>{
    const o={studentId:val('l-student'),date:val('l-date'),time:val('l-time'),dur:num(val('l-dur'))||60,price:num(val('l-price')),status:radio('l-status')||'planned',paid:$('#l-paid').checked,topic:val('l-topic').trim(),note:val('l-note').trim()};
    const cx=o.status==='cancelled'; o.reason=cx?val('l-reason').trim():''; o.movedTo=cx?val('l-moved'):'';
    return o;
  };
  let store;
  openSheet({title:isNew?t('lesson.new'):t('lesson.title'),body:body,extra:extra,save:()=>{
    const sid=val('l-student'), d=val('l-date'), tm=val('l-time');
    if(!sid) return showErr(t('err.pickStudent'))||false;
    if(!d||!tm) return showErr(t('err.dateTime'))||false;
    if(num(val('l-dur'))<0||num(val('l-price'))<0) return showErr(t('err.negative'))||false;
    const base=read();
    if(isNew){
      const n=num(val('l-repeat'))||1;
      for(let i=0;i<n;i++){
        const o=Object.assign({},base,{id:uid(),date:ymd(addDays(parseYmd(d),7*i))});
        if(i>0){o.status='planned';o.paid=false;o.topic='';o.reason='';o.movedTo=''}
        put('lessons',o);
      }
    }else if(!store(base)) return false;
    view.week=startOfWeek(parseYmd(d)); view.tab='schedule'; showInCal(d);
  }});
  if(!isNew) store=formSaver('lessons',l,Object.assign(read(),{status:l.status}));
}
function onLessonStudent(){
  const s=S.students[val('l-student')]; if(!s) return;
  if(!sheet||!document.getElementById('l-repeat')) return; // only for new lessons
  $('#l-price').value=num(s.price); $('#l-dur').value=num(s.dur)||60;
}

/* move a lesson */
const reasons=()=>['reason.sick','reason.school','reason.parents','reason.tutorSick'].map(k=>t(k));
const dayTime=(date,time)=>{const d=parseYmd(date);return fmtWd(d)+', '+fmtDM(d)+(time?', '+time:'')};
function openRequests(){
  const list=pendingReqs();
  if(!list.length){closeSheet();return}
  const body=list.map(q=>{
    const l=S.lessons[q.lessonId];
    return '<div class="card" style="padding:12px;margin-bottom:10px"><b>'+esc(stuName(q.studentId))+'</b> · '+t(q.by==='parent'?'req.parent':'req.student')
      +'<div class="muted">'+th('req.now',{when:dayTime(l.date,l.time)})+'</div><div>'+th('req.want',{when:dayTime(q.date,q.time)})+'</div><div class="muted">'+th('lesson.reason',{reason:q.reason})+'</div>'
      +'<div class="field"><label for="rq-'+q.id+'">'+t('req.reply')+'</label><input id="rq-'+q.id+'" type="text" maxlength="300"></div>'
      +'<div class="btn-row"><button class="btn small primary" data-a="reqAccept" data-id="'+q.id+'">'+t('lesson.move')+'</button><button class="btn small" data-a="reqDecline" data-id="'+q.id+'">'+t('req.decline')+'</button></div></div>';
  }).join('');
  openSheet({title:t('req.title'),body:body+'<p class="err" id="sheetErr" role="alert" hidden></p>',saveLabel:t('common.close'),save:()=>{}});
}
function answerReq(id,status){
  const q=S.requests[id]; if(!q) return;
  const records=answerRequest(q,S.lessons[q.lessonId],status,val('rq-'+id).trim(),uid());
  if(!records){showErr(t('req.changed')+'. '+t('req.changedHint'));return}
  records.forEach(([kind,r])=>put(kind,r));
  toast(t(status==='accepted'?'lesson.rescheduled':'req.declined'));
  if(pendingReqs().length) openRequests(); else closeSheet();
}
function openMove(id){
  let l=S.lessons[id]; if(!l) return;
  const body='<p class="muted">'+esc(stuName(l.studentId))+' · '+esc(dayTime(l.date,l.time))+'</p>'
   +'<div class="row2"><div class="field"><label for="m-date">'+t('mv.newDate')+'</label><input id="m-date" type="date" value="'+esc(l.date)+'"></div><div class="field"><label for="m-time">'+t('mv.newTime')+'</label><input id="m-time" type="time" value="'+esc(l.time)+'"></div></div>'
   +'<div class="field"><label for="m-reason">'+t('mv.reason')+'</label><textarea id="m-reason" rows="3" maxlength="500" placeholder="'+t('reason.ph')+'"></textarea></div>'
   +'<div class="chips" aria-label="'+t('mv.common')+'">'+reasons().map(r=>'<button type="button" class="chip" data-a="reasonChip" data-for="m-reason" data-t="'+esc(r)+'">'+esc(r)+'</button>').join('')+'</div>'
   +(l.paid?'<label class="check-row"><input id="m-paid" type="checkbox" checked><span>'+t('mv.keepPaid')+'</span></label>':'')
   +'<p class="err" id="sheetErr" role="alert" hidden></p>';
  openSheet({title:t('mv.title'),body:body,saveLabel:t('lesson.move'),save:()=>{
    const d=val('m-date'), tm=val('m-time'), r=val('m-reason').trim();
    if(!d||!tm) return showErr(t('mv.errDateTime'))||false;
    if(d===l.date&&tm===l.time) return showErr(t('mv.errSame'))||false;
    if(!r) return showErr(t('mv.errReason'))||false;
    const keep=!!($('#m-paid')&&$('#m-paid').checked), cur=S.lessons[id];
    if(!cur||['status','date','time','studentId'].some(f=>cur[f]!==l[f])||!!cur.paid!==!!l.paid) return showErr(t('form.lessonChanged'))||false;
    l=cur;
    put('lessons',Object.assign({},l,{status:'cancelled',paid:false,reason:r,movedTo:d,movedToTime:tm}));
    put('lessons',Object.assign({},l,{id:uid(),date:d,time:tm,status:'planned',paid:keep,note:'',reason:'',movedTo:'',movedToTime:'',movedFrom:l.date,movedFromTime:l.time,room:undefined,board:false}));
    toast(t('lesson.rescheduled'));
  }});
}

/* file for the student and parents */
function studentData(sid){
  const now=new Date(), from=ymd(addDays(now,-30));
  const L=lessonsArr().filter(l=>l.studentId===sid), H=hwArr().filter(h=>h.studentId===sid);
  return {
    s:S.students[sid]||{name:''},
    upcoming:L.filter(l=>l.status==='planned'&&lessonEnd(l)>=now).sort(byStart),
    moved:L.filter(l=>l.status==='cancelled'&&l.date>=from).sort(byStart).reverse(),
    past:L.filter(l=>l.status==='done').sort(byStart).reverse().slice(0,5),
    hwOpen:H.filter(h=>h.status!=='checked').sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')||num(a.created)-num(b.created)),
    hwDone:H.filter(h=>h.status==='checked').sort((a,b)=>num(b.created)-num(a.created)).slice(0,3),
    debt:L.filter(l=>l.status==='done'&&!l.paid).reduce((a,l)=>a+num(l.price),0)
  };
}
function studentText(sid,pay){
  const D=studentData(sid), out=[t('file.title')+' — '+D.s.name+(D.s.grade?' ('+D.s.grade+')':''),'',t('file.upcoming')+':'];
  if(D.upcoming.length) D.upcoming.forEach(l=>out.push('• '+dayTime(l.date,l.time+'–'+endTime(l))+(l.topic?' — '+l.topic:'')+(l.movedFrom?' ('+t('file.movedFromLc',{date:fmtShort(l.movedFrom)})+')':'')+(pay?' · '+t(l.paid?'lesson.paid':'lesson.unpaid').toLowerCase():'')));
  else out.push(t('file.none'));
  if(D.moved.length){
    out.push('',t('file.moved')+':');
    D.moved.forEach(l=>out.push('• '+dayTime(l.date,l.time)+(l.movedTo?' → '+dayTime(l.movedTo,l.movedToTime):' — '+t('lesson.cancelled').toLowerCase())+(l.reason?'. '+t('lesson.reason',{reason:l.reason}):'')));
  }
  out.push('',t('file.hw')+':');
  if(D.hwOpen.length) D.hwOpen.forEach(h=>out.push('• '+(h.due?t('hw.by',{date:fmtShort(h.due)})+': ':'')+String(h.text).replace(/\n/g,'\n  ')));
  else out.push(t('file.hwNone'));
  if(pay&&D.debt>0) out.push('',t('file.owe',{sum:money(D.debt)}));
  return out.join('\n');
}
const FILE_CSS=`@media print{:root{color-scheme:light;--bg:#fff;--surface:#fff;--ink:#111;--muted:#555;--line:#bbb;--accent:#111;--red:#111;--red-soft:#eee;--ok:#111;--ok-soft:#eee}}
*{box-sizing:border-box}
body{margin:0;font:16px/1.45 "Golos Text",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);padding:max(20px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) 40px max(16px,env(safe-area-inset-left));background:var(--bg)}
main{max-width:640px;margin:0 auto}
.eyebrow{margin:0;font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
h1{margin:2px 0 0;font-size:28px;line-height:1.15;font-weight:600;letter-spacing:-.01em;overflow-wrap:anywhere}
.grade{margin:2px 0 0;color:var(--muted)}
h2{margin:28px 0 8px;font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}
li{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px 14px;min-width:0}
.les{display:grid;grid-template-columns:56px minmax(0,1fr);gap:12px}
.when{display:flex;flex-direction:column;font-variant-numeric:tabular-nums}
.when b{font-size:17px}.when span{font-size:13px;color:var(--muted)}
.d{font-weight:600}.t{overflow-wrap:anywhere}
.note,.meta{font-size:13px;color:var(--muted);margin-top:2px}
.txt{margin-top:6px;white-space:pre-wrap;overflow-wrap:anywhere}
.mv .note{color:var(--red)}
.chip{display:inline-block;margin-top:6px;padding:1px 10px;border-radius:999px;font-size:12px;font-weight:600}
.chip.ok{background:var(--ok-soft);color:var(--ok)}.chip.bad{background:var(--red-soft);color:var(--red)}
.owe{margin:16px 0 0;padding:10px 14px;border-radius:10px;background:var(--red-soft);color:var(--red)}
.empty{margin:0;color:var(--muted)}
.foot{margin-top:32px;font-size:13px;color:var(--muted)}`;
function studentHtml(sid,pay){
  const D=studentData(sid), now=new Date();
  const stamp=fmtDM(now)+', '+pad(now.getHours())+':'+pad(now.getMinutes());
  const payChip=l=>pay?'<span class="chip '+(l.paid?'ok':'bad')+'">'+t(l.paid?'lesson.paid':'lesson.unpaid')+'</span>':'';
  const lesson=l=>'<li class="les"><div class="when"><b>'+esc(l.time)+'</b><span>'+esc(endTime(l))+'</span></div><div><div class="d">'+esc(dayTime(l.date))+'</div>'+(l.topic?'<div class="t">'+esc(l.topic)+'</div>':'')+(l.movedFrom?'<div class="note">'+th('lesson.movedFrom',{date:dayTime(l.movedFrom,l.movedFromTime)})+'</div>':'')+payChip(l)+'</div></li>';
  const moved=l=>'<li class="mv"><div class="d">'+esc(dayTime(l.date,l.time))+'</div><div class="t">'+(l.movedTo?th('file.movedToB',{when:dayTime(l.movedTo,l.movedToTime)}):t('file.cancelledLesson'))+'</div>'+(l.reason?'<div class="note">'+th('lesson.reason',{reason:l.reason})+'</div>':'')+'</li>';
  const hw=h=>'<li class="hw"><div class="meta">'+(h.due?th('file.due',{date:fmtDM(parseYmd(h.due))}):t('file.noDue'))+(h.status==='submitted'?' · '+t('file.handedIn'):'')+'</div><div class="txt">'+esc(h.text)+'</div></li>';
  const sec=(title,items,none)=>(items.length||none)?'<h2>'+title+'</h2>'+(items.length?'<ul>'+items.join('')+'</ul>':'<p class="empty">'+none+'</p>'):'';
  const body=sec(t('file.upcoming'),D.upcoming.map(lesson),t('file.noLessons'))
    +sec(t('file.moved'),D.moved.map(moved),'')
    +sec(t('file.hw'),D.hwOpen.map(hw),t('file.noHw'))
    +sec(t('hw.secChecked'),D.hwDone.map(h=>'<li class="hw"><div class="txt">'+esc(h.text)+'</div></li>'),'')
    +sec(t('file.recent'),D.past.map(l=>'<li class="les"><div class="when"><b>'+esc(fmtShort(l.date))+'</b></div><div><div class="t">'+esc(l.topic||t('lesson.title'))+'</div>'+payChip(l)+'</div></li>'),'');
  const owe=pay&&D.debt>0?'<p class="owe">'+th('file.oweHtml',{sum:money(D.debt)})+'</p>':'';
  const scheme=document.documentElement.dataset.scheme==='light'?'light':'dark';
  const palette=getComputedStyle(document.documentElement);
  const colors=['bg','surface','ink','muted','line','accent','red','red-soft','ok','ok-soft']
    .map(key=>'--'+key+':'+palette.getPropertyValue('--'+key).trim()).join(';');
  return '<!doctype html><html lang="'+I18N.current()+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>'+esc(t('file.title'))+' — '+esc(D.s.name)+'</title>'
    +'<style>:root{color-scheme:'+scheme+';'+colors+'}'+FILE_CSS+'</style></head><body><main>'
    +'<p class="eyebrow">'+esc(t('file.title'))+'</p><h1>'+esc(D.s.name)+'</h1>'+(D.s.grade?'<p class="grade">'+esc(D.s.grade)+'</p>':'')+owe+body
    +'<p class="foot">'+th('file.foot',{stamp:stamp})+'</p></main></body></html>';
}
function openShare(sid){
  const s=S.students[sid]; if(!s) return;
  const body='<p>'+th('share.text',{name:s.name})+'</p>'
   +'<label class="check-row"><input id="sh-pay" type="checkbox"><span>'+t('share.pay')+'</span></label>'
   +'<p class="muted">'+t('share.hint')+'</p>';
  openSheet({title:t('stu.file'),body:body,saveLabel:t('share.download'),
    extra:'<button class="btn" data-a="shareCopy" data-id="'+sid+'">'+svg(P.copy)+t('share.copyText')+'</button>',
    save:()=>{downloadStudent(sid,$('#sh-pay').checked)}});
}
function downloadStudent(sid,pay){
  const s=S.students[sid]; if(!s) return;
  const name=String(s.name).replace(/\s*\((пример|приклад|example)\)/,'').replace(/[\\/:*?"<>|]/g,'').trim()||t('file.student');
  window.api.saveHtml(t('file.title')+' — '+name+'.html',studentHtml(sid,pay),t('file.filterHtml')).then(
    r=>{if(r&&r.ok) toast(t('file.saved'))},
    ()=>toast(t('file.saveFail')));
}

/* курс: коды, участники, ссылка без регистрации */
const CODE_ALPHA='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode(){
  const b=new Uint8Array(10); crypto.getRandomValues(b);
  let o=''; for(let i=0;i<10;i++) o+=CODE_ALPHA[b[i]%CODE_ALPHA.length];
  return o;
}
const showCode=c=>String(c||'').replace(/^(.{4})(.{4})(.*)$/,'$1-$2-$3');
function openCourse(sid){
  const cfg=syncCfg(); let s=S.students[sid];
  if(!s) return;
  if(!cfg){toast(t('crs.needLogin'));return}
  if(!s.sc||!s.pc||!s.vk){put('students',Object.assign({},s,{sc:s.sc||newCode(),pc:s.pc||newCode(),vk:s.vk||newKey()}));s=S.students[sid]}
  const link=cfg.url+'/s/'+s.vk;
  const body='<p>'+th('crs.intro',{title:s.title||s.name})+'</p>'
    +'<div class="field"><label for="cr-sc">'+t('crs.studentCode')+'</label><input id="cr-sc" type="text" readonly value="'+esc(showCode(s.sc))+'"></div>'
    +'<div class="btn-row"><button class="btn small" data-a="codeCopy" data-id="'+sid+'" data-w="sc">'+t('common.copy')+'</button><button class="btn small danger" data-a="codeNew" data-id="'+sid+'" data-w="sc">'+t('crs.newCode')+'</button></div>'
    +'<div class="field"><label for="cr-pc">'+t('crs.parentCode')+'</label><input id="cr-pc" type="text" readonly value="'+esc(showCode(s.pc))+'"></div>'
    +'<div class="btn-row"><button class="btn small" data-a="codeCopy" data-id="'+sid+'" data-w="pc">'+t('common.copy')+'</button><button class="btn small danger" data-a="codeNew" data-id="'+sid+'" data-w="pc">'+t('crs.newCode')+'</button></div>'
    +'<p class="muted">'+t('crs.codesHint')+'</p>'
    +'<div class="field"><label for="course-message">'+t('modern.messages')+'</label><textarea id="course-message" maxlength="2000"></textarea></div>'
    +'<button class="btn" data-a="sendMessage" data-id="'+sid+'">'+t('m.send')+'</button>'
    +Object.values(S.messages).filter(x=>x.studentId===sid).slice(-10).map(x=>'<p>'+esc(x.text)+'</p>').join('')
    +'<h3>'+t('crs.members')+'</h3><div id="cr-members" class="muted">'+t('common.loading')+'</div>'
    +'<label class="check-row"><input id="vk-pay" type="checkbox"'+(s.showPay?' checked':'')+'><span>'+t('crs.showPay')+'</span></label>'
    +'<h3>'+t('crs.linkTitle')+'</h3><div class="field"><label for="vk-link">'+t('crs.linkLbl')+'</label><input id="vk-link" type="text" readonly value="'+esc(link)+'"></div>';
  openSheet({title:t('crs.title'),body:body,saveLabel:t('common.done'),
    extra:'<button class="btn" data-a="viewerCopy" data-id="'+sid+'">'+svg(P.copy)+t('crs.copyLink')+'</button><button class="btn danger" data-a="viewerReset" data-id="'+sid+'">'+t('crs.newLink')+'</button>',
    save:()=>{const c=$('#vk-pay'),cur=S.students[sid];if(c&&cur&&!!cur.showPay!==c.checked) put('students',Object.assign({},cur,{showPay:c.checked}))}});
  loadMembers(sid);
}
async function memApi(method,path){
  const cfg=syncCfg(); if(!cfg) throw new Error(t('net.noLogin'));
  if(syncing) await syncRun;
  let r;
  try{r=await fetch(cfg.url+path,{method:method,headers:{Authorization:'Bearer '+cfg.token}})}catch(e){throw new Error(t('net.down'))}
  if(r.status===401){clearToken();throw new Error(t('net.session'))}
  const j=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(I18N.has(j.key)?t(j.key):(j.message||t('net.serverErr',{code:r.status})));
  return j;
}
async function loadMembers(sid){
  const box=()=>document.getElementById('cr-members');
  if(!box()) return;
  try{
    if(!(await syncNow())&&syncInfo.state==='err') throw new Error(syncInfo.msg||t('net.noConn'));
    const j=await memApi('GET','/api/members/'+encodeURIComponent(sid));
    const b=box(); if(!b) return;
    b.className='';
    b.innerHTML=j.members.length?j.members.map(m=>'<div class="card" style="padding:10px;margin-bottom:8px">'+window.Profile.faceHtml(m.avatar,48)+'<b>'+esc(m.name)+'</b> · '+t(m.as==='parent'?'req.parent':'req.student')+'<div class="muted">'+th('crs.login',{login:m.login})+'</div>'+window.Profile.html(m.profile)+'<div class="btn-row"><button class="btn small" data-a="memReset" data-id="'+sid+'" data-m="'+esc(m.id)+'">'+t('crs.resetPwd')+'</button><button class="btn small danger" data-a="memRemove" data-id="'+sid+'" data-m="'+esc(m.id)+'">'+t('crs.remove')+'</button></div></div>').join(''):'<p class="muted">'+t('crs.nobody')+'</p>';
  }catch(e){const b=box();if(b){b.className='err';b.textContent=e.message||t('crs.loadFail')}}
}

/* Пароль показываем в окне, а не в исчезающей подсказке: его надо передать, и у него есть ограничения */
function openTempPassword(sid,password){
  window.api.copy(password).then(()=>toast(t('common.copied')),()=>{});
  openSheet({title:t('m.tmpPw'),saveLabel:t('common.done'),save:()=>{openCourse(sid);return false},
    body:'<div class="field"><label for="tmp-pwd">'+t('m.tmpPw')+'</label><input id="tmp-pwd" type="text" readonly value="'+esc(password)+'"></div><p><b>'+t('tmp.limits')+'</b></p>',
    extra:'<button class="btn" data-a="copyTempPassword">'+svg(P.copy)+t('common.copy')+'</button>'});
}

/* student sheet */
function openStudent(id){
  const s=id?S.students[id]:{name:'',grade:'',price:'',dur:60,contact:'',note:'',archived:false};
  if(!s) return;
  const mine=lessonsArr().filter(l=>l.studentId===id);
  const body='<div class="field"><label for="s-name">'+t('stu.name')+'</label><input id="s-name" type="text" maxlength="200" value="'+esc(s.name)+'" autocomplete="off"></div>'
   +(syncCfg()?'<div class="field"><label for="s-title">'+t('stu.courseName')+'</label><input id="s-title" type="text" maxlength="100" value="'+esc(s.title||'')+'" placeholder="'+esc(t('stu.courseNamePh'))+'"></div>':'')
   +'<div class="field"><label for="s-grade">'+t('stu.grade')+'</label><input id="s-grade" type="text" maxlength="200" value="'+esc(s.grade)+'" placeholder="'+esc(t('stu.gradePh'))+'"></div>'
   +'<div class="row2"><div class="field"><label for="s-price">'+th('lesson.price',{cur:S.prefs.currency})+'</label><input id="s-price" type="number" inputmode="decimal" min="0" step="any" value="'+esc(s.price)+'"></div><div class="field"><label for="s-dur">'+t('lesson.dur')+'</label><input id="s-dur" type="number" inputmode="numeric" min="15" step="5" value="'+esc(s.dur)+'"></div></div>'
   +'<div class="field"><label for="s-contact">'+t('stu.contact')+'</label><input id="s-contact" type="text" maxlength="500" value="'+esc(s.contact)+'" placeholder="'+esc(t('stu.contactPh'))+'"></div>'
   +'<div class="field"><label for="s-note">'+t('lesson.note')+'</label><textarea id="s-note" rows="3" maxlength="5000" placeholder="'+esc(t('stu.notePh'))+'">'+esc(s.note)+'</textarea></div>'
   +(id?'<label class="check-row"><input id="s-arch" type="checkbox"'+(s.archived?' checked':'')+'><span>'+t('stu.archived')+'</span></label>':'')
   +'<p class="err" id="sheetErr" role="alert" hidden></p>';
  const extra=id?'<button class="btn danger" data-a="delStudent" data-id="'+id+'">'+t('common.delete')+'</button>':'';
  const read=()=>{
    const o={name:val('s-name').trim(),grade:val('s-grade').trim(),price:num(val('s-price')),dur:num(val('s-dur'))||60,contact:val('s-contact').trim(),note:val('s-note').trim(),archived:id?$('#s-arch').checked:false};
    if($('#s-title')) o.title=val('s-title').trim();
    return o;
  };
  let store;
  openSheet({title:id?t('stu.title'):t('stu.new'),body:body,extra:extra,save:()=>{
    const name=val('s-name').trim();
    if(!name) return showErr(t('err.name'))||false;
    if(num(val('s-dur'))<0||num(val('s-price'))<0) return showErr(t('err.negative'))||false;
    if(id) return store(read());
    put('students',Object.assign({},s,read(),{id:uid()}));
  }});
  if(id) store=formSaver('students',s,read());
}

/* homework sheet */
function hwMessage(o){
  const name=o.studentId&&S.students[o.studentId]?S.students[o.studentId].name:'';
  return t('file.hw')+(name?' — '+name:'')+(o.due?' ('+t('hw.by',{date:fmtShort(o.due)})+')':'')+':\n'+String(o.text||'').trim();
}
function openHw(id,pre){
  const h=id?S.homework[id]:Object.assign({studentId:'',text:'',due:'',status:'given',lessonId:''},pre||{});
  if(!h) return;
  if(!id&&h.studentId&&!h.due) h.due=nextLessonDate(h.studentId);
  const act=activeStudents();
  if(!id&&!act.length){toast(t('toast.addStudentFirst'));openStudent();return}
  const body='<div class="field"><label for="h-student">'+t('lesson.student')+'</label><select id="h-student">'+studentOptions(h.studentId,!id&&!h.studentId)+'</select></div>'
   +'<div class="field"><label for="h-text">'+t('hws.task')+'</label><textarea id="h-text" rows="6" maxlength="5000" placeholder="'+esc(t('hws.taskPh'))+'">'+esc(h.text)+'</textarea></div>'
   +'<div class="chips" aria-label="'+t('hws.quick')+'">'+[['Tasks','Tasks'],['Topic','Topic'],['Book','Book'],['Variant','Variant']].map(c=>'<button type="button" class="chip" data-a="hwChip" data-t="'+esc(t('hws.ins'+c[0]))+'">'+esc(t('hws.chip'+c[0]))+'</button>').join('')+'</div>'
   +'<div class="field" id="h-photos"></div>'
   +'<div class="field"><label for="h-due">'+t('hws.due')+'</label><input id="h-due" type="date" value="'+esc(h.due)+'"></div>'
   +(id?'<div class="field"><span class="lbl">'+t('lesson.status')+'</span><div class="seg" role="radiogroup" aria-label="'+t('hws.statusAria')+'">'+seg('h-status',[['given',t('hws.given')],['submitted',t('hw.submitted')],['returned',t('hw.secReturned')],['checked',t('hw.secChecked')]],h.status)+'</div></div><div class="field"><label for="h-comment">'+t('hws.comment')+'</label><textarea id="h-comment" rows="2" maxlength="1000" placeholder="'+esc(t('hws.commentPh'))+'">'+esc(h.comment||'')+'</textarea></div>':'')
   +'<p class="err" id="sheetErr" role="alert" hidden></p>';
  const extra='<button class="btn" data-a="copyFromSheet">'+svg(P.copy)+t('common.copy')+'</button>'+(id?'<button class="btn" data-a="hwBoard" data-id="'+id+'">'+t('hws.boardWork')+'</button><button class="btn danger" data-a="delHw" data-id="'+id+'">'+t('common.delete')+'</button>':'');
  const read=attached=>({photos:attached,studentId:val('h-student'),text:val('h-text').trim(),due:val('h-due'),status:id?(radio('h-status')||'given'):'given',comment:id?val('h-comment').trim():(h.comment||'')});
  let photos,store;
  openSheet({title:id?t('hws.titleEdit'):t('hws.titleNew'),body:body,extra:extra,cleanup:()=>photos?.close(),save:async()=>{
    const current=sheet;
    const sid=val('h-student'), text=val('h-text').trim();
    if(!sid) return showErr(t('err.pickStudent'))||false;
    if(!text) return showErr(t('err.writeTask'))||false;
    const attached=await photos.save();
    if(sheet!==current)return false;
    if(id){if(!store(read(attached))) return false}
    else put('homework',Object.assign({},h,read(attached),{id:uid(),created:h.created||Date.now()}));
    view.tab='homework';
  }});
  photos=window.homeworkPhotos($('#h-photos'),h.photos||[],syncCfg(),t,showErr);
  if(id) store=formSaver('homework',h,read(h.photos||[]));
}

/* доска домашнего задания: ученик решает на ней, учитель проверяет красным и принимает или возвращает */
async function openHwBoard(id){
  const h=S.homework[id], srv=syncCfg();
  if(!h) return;
  if(!srv){toast(t('hwb.needLogin'));return}
  let room;
  try{
    const r=await fetch(srv.url+'/api/homework/'+encodeURIComponent(id)+'/board',{method:'POST',headers:{Authorization:'Bearer '+srv.token,'Content-Type':'application/json'},body:'{}'});
    if(r.status===401){clearToken();throw new Error(t('net.session'))}
    if(r.status===404){throw new Error(t('hwb.notYet'))}
    if(!r.ok) throw new Error(t('net.serverStatus',{code:r.status}));
    room=await r.json();
  }catch(e){toast(e&&e.message?e.message:t('net.down'));return}
  closeSheet(); stopLive();
  const finish=(status,msg)=>{const c=S.homework[id];if(c)put('homework',Object.assign({},c,{status:status}));window.Board.close();toast(msg)};
  window.Board.open({id:'h_'+id,title:t('hwb.title',{name:stuName(h.studentId)}),onShare:null,onClose:()=>stopLive(),
    actions:h.status==='checked'?null:[{title:t('hw.return'),onClick:()=>finish('returned',t('hwb.returned'))},{title:t('hw.accept'),onClick:()=>finish('checked',t('hwb.accepted'))}]});
  liveH=window.Live.start({server:srv.url,room:room.id,key:room.tk,board:window.Board});
}

/* совместная доска */
let liveH=null;
function stopLive(){
  if(liveH){liveH.stop();liveH=null}
  if(window.Board)window.Board.setShare(false);
}
async function roomFor(lid){
  const srv=syncCfg(), l=S.lessons[lid];
  if(!srv) throw new Error(t('live.needLogin'));
  if(l&&l.room&&l.room.id&&l.room.url===srv.url) return l.room;
  let r;
  try{r=await fetch(srv.url+'/api/rooms',{method:'POST',headers:{Authorization:'Bearer '+srv.token}})}
  catch(e){throw new Error(t('net.down'))}
  if(r.status===401){clearToken();throw new Error(t('net.session'))}
  if(!r.ok) throw new Error(t('net.serverStatus',{code:r.status}));
  const j=await r.json();
  const room={id:j.id,tk:j.tk,sk:j.sk,url:srv.url};
  const c=S.lessons[lid];
  if(c) put('lessons',Object.assign({},c,{room:room}));
  return room;
}
async function toggleLive(lid){
  if(liveH){stopLive();toast(t('live.stopped'));return}
  const srv=syncCfg();
  try{
    const room=await roomFor(lid);
    if(liveH) return;
    liveH=window.Live.start({server:srv.url,room:room.id,key:room.tk,board:window.Board});
    const link=srv.url+'/r/'+room.id+'?k='+room.sk;
    window.Board.setShare(true,{link:link});
    window.api.copy(link).then(()=>toast(t('live.linkCopied')));
  }catch(e){toast(e&&e.message?e.message:t('live.fail'))}
}

/* внести оплату: сумма, а программа сама считает, сколько уроков она закрывает */
function payPreview(){
  const box=$('#pay-prev'); if(!box) return;
  const s=S.students[val('pay-student')], amt=num(val('pay-amt'));
  if(!s){box.textContent=t('err.pickStudent');return}
  const p=payPlan(s,lessonsArr(),amt), n=p.lessons.length;
  let h='';
  if(num(s.credit)>0) h+='<div>'+th('pay.prevCredit',{sum:money(s.credit)})+'</div>';
  h+='<div>'+t('pay.prevWill',{n:n})+(n?' ('+esc(p.lessons.map(l=>fmtShort(l.date)).join(', '))+')':'')+'</div>';
  h+='<div>'+th('pay.prevRest',{sum:money(p.rest)})+'</div>';
  if(p.left>0) h+='<div class="muted">'+th('pay.prevShort',{sum:money(p.short)})+'</div>';
  else if(p.rest>0) h+='<div class="muted">'+t('pay.prevNone')+'</div>';
  box.innerHTML=h;
}
function openPay(sid){
  const act=activeStudents();
  if(!act.length){toast(t('toast.addStudentFirst'));openStudent();return}
  const cur=sid&&S.students[sid]?sid:(act.length===1?act[0].id:'');
  const body='<div class="field"><label for="pay-student">'+t('lesson.student')+'</label><select id="pay-student">'+studentOptions(cur,!cur)+'</select></div>'
   +'<div class="field"><label for="pay-amt">'+th('pay.amount',{cur:S.prefs.currency})+'</label><input id="pay-amt" type="number" inputmode="decimal" min="0" step="any" placeholder="'+esc(t('pay.amountPh'))+'"></div>'
   +'<div class="card" style="padding:12px;display:grid;gap:4px" id="pay-prev" aria-live="polite"></div>'
   +'<p class="err" id="sheetErr" role="alert" hidden></p>';
  openSheet({title:t('pay.add'),body:body,saveLabel:t('pay.submit'),onOpen:()=>{payPreview();const e=$('#pay-amt');if(e)e.focus()},save:()=>{
    const id=val('pay-student'), a=num(val('pay-amt'));
    if(!id) return showErr(t('err.pickStudent'))||false;
    if(!(a>0)) return showErr(t('err.amount'))||false;
    const p=applyPay(id,a); if(!p) return false;
    view.tab='money';
    toast(t('pay.toast',{sum:money(a),n:p.lessons.length})+(p.rest>0?t('pay.toastRest',{sum:money(p.rest)}):''));
  }});
}

/* обратная связь */
const CONTACT={email:'tutorly.dev@gmail.com',tg:'razen_fh'};
function openExt(url,copy){
  const fail=()=>{window.api.copy(copy).then(()=>toast(t('fb.failCopied',{text:copy})),()=>toast(t('fb.fail',{text:copy})))};
  if(!window.api.openExternal){fail();return}
  window.api.openExternal(url).then(ok=>{if(!ok) fail()},fail);
}
function openFeedback(){
  {const pt=$('#portal'); if(pt&&!pt.hidden) $('#overlay').inert=false} // вызвано с экрана входа или из кабинета ученика: окно должно принимать клики
  const body='<p>'+t('fb.intro')+'</p>'
   +'<div class="card" style="padding:12px"><div class="muted">Telegram</div><b>@'+esc(CONTACT.tg)+'</b></div>'
   +'<div class="card" style="padding:12px"><div class="muted">'+t('fb.mailLbl')+'</div><b>'+esc(CONTACT.email)+'</b></div>'
   +'<p class="muted">'+t('fb.hint')+'</p>';
  openSheet({title:t('hdr.feedback'),body:body,saveLabel:t('fb.tg'),
    extra:'<button class="btn" data-a="fbMail">'+t('fb.mail')+'</button><button class="btn" data-a="fbCopy">'+t('fb.copyMail')+'</button>',
    save:()=>{openExt('https://t.me/'+CONTACT.tg,'@'+CONTACT.tg);return false}});
}

/* settings */
function openSettings(draft){
  const demoCount=KINDS.reduce((a,k)=>a+Object.values(S[k]).filter(o=>o.demo).length,0);
  const ac=S.acct&&S.acct.role==='teacher'?S.acct:null;
  const accBlock=ac
    ?'<div class="card" style="padding:12px"><b>'+esc(ac.name)+'</b> · '+t('acct.teacher')+'<div class="muted">'+th('set.login',{login:ac.login})+'<br>'+th('set.server',{server:ac.server})+(ac.token?'':'<br><span class="err">'+t('set.sessionEnded')+'</span>')+'</div></div>'
    :'<p class="muted">'+t('set.noAcct')+'</p>';
  const accBtns=ac
    ?(ac.token?'<button class="btn" data-a="syncNow">'+t('set.syncNow')+(syncInfo.state==='ok'?t('set.syncOk'):syncInfo.state==='err'?t('set.syncErr'):'')+'</button><button class="btn" data-a="acctProfile">'+t('prof.title')+'</button><button class="btn" data-a="acctPwd">'+t('set.changePwd')+'</button><button class="btn" data-a="acctLogout">'+t('set.logout')+'</button>':'<button class="btn primary" data-a="acctLogin">'+t('set.loginAgain')+'</button>')
    :'<button class="btn primary" data-a="acctLogin">'+t('set.loginOrCreate')+'</button><button class="btn" data-a="acctOther">'+t('set.iAmStudent')+'</button>';
  const curTheme=window.Theme?window.Theme.get():'auto';
  const themeBlock='<div class="field"><span class="lbl" id="p-theme-lbl">'+t('set.theme')+'</span><div class="seg" role="radiogroup" aria-labelledby="p-theme-lbl">'
    +[['auto',t('lang.auto')],['light',t('set.themeLight')],['dark',t('set.themeDark')]].map(o=>'<label><input type="radio" name="p-theme" value="'+o[0]+'"'+(curTheme===o[0]?' checked':'')+'><span>'+o[1]+'</span></label>').join('')
    +'</div><span class="muted" style="font-size:13px">'+t('set.themeHint')+'</span></div>';
  const curLang=S.prefs.lang||'auto';
  const langBlock='<div class="field"><span class="lbl" id="p-lang-lbl">'+esc(t('lang.label'))+'</span><div class="seg" role="radiogroup" aria-labelledby="p-lang-lbl">'
    +[['auto',t('lang.auto')]].concat(I18N.LANGS.map(l=>[l,I18N.NAMES[l]])).map(o=>'<label><input type="radio" name="p-lang" value="'+o[0]+'"'+(curLang===o[0]?' checked':'')+'><span>'+esc(o[1])+'</span></label>').join('')
    +'</div><span class="muted" style="font-size:13px">'+esc(t('lang.hint'))+'</span></div>';
  const body='<div class="field"><label for="p-cur">'+t('set.currency')+'</label><input id="p-cur" type="text" maxlength="4" value="'+esc(draft&&draft.cur!=null?draft.cur:S.prefs.currency)+'"></div>'
    +themeBlock
    +langBlock
    +accBlock
    +'<div class="btn-row">'+(ac?.token?['sessions','history','inbox']:[]).concat('updates').map(id=>'<button class="btn" data-center="'+id+'">'+t('modern.'+id)+'</button>').join('')+'</div>'
    +'<p class="muted">'+t('set.dataFile')+'</p><p class="muted" style="word-break:break-all">'+esc(dataPath)+'</p>'
    +'<p class="muted">'+t('set.backupHint')+'</p>'
    +'<p class="err" id="sheetErr" role="alert" hidden></p>';
  const extra=accBtns
    +'<button class="btn" data-a="backupExport">'+t('set.backupSave')+'</button>'
    +'<button class="btn danger" data-a="backupImport">'+t('set.backupLoad')+'</button>'
    +'<button class="btn" data-a="openDataDir">'+t('set.openDir')+'</button>'
    +'<button class="btn" data-a="openFeedback">'+t('hdr.feedback')+'</button>'
    +(demoCount?'<button class="btn danger" data-a="demoClear">'+t('set.demoDel')+'</button>':'');
  openSheet({title:t('set.title'),body:body,extra:extra,
    save:()=>{const c=val('p-cur').trim(); if(!c) return showErr(t('err.currency'))||false;
      S.prefs.currency=c; savePrefs()}});
}

/* demo data */
function loadDemo(){
  const t0=startOfWeek(new Date());
  const st=[
    {name:t('demo.s1')+' '+t('demo.ex'),grade:t('demo.g1'),price:600,dur:60,contact:t('demo.c1'),note:t('demo.n1')},
    {name:t('demo.s2')+' '+t('demo.ex'),grade:t('demo.g2'),price:700,dur:90,contact:t('demo.c2'),note:t('demo.n2')},
    {name:t('demo.s3')+' '+t('demo.ex'),grade:t('demo.g3'),price:450,dur:60,contact:t('demo.c3'),note:''}
  ].map(o=>Object.assign({id:uid(),archived:false,demo:true},o));
  st.forEach(s=>put('students',s));
  const plan=[[0,0,'16:00',t('demo.t1'),true],[1,1,'17:30',t('demo.t2'),false],[2,2,'15:00',t('demo.t3'),true],[3,0,'16:00',t('demo.t4'),false],[4,1,'17:30',t('demo.t5'),true],[5,2,'11:00',t('demo.t6'),false],[7,0,'16:00',t('demo.t7'),true],[8,1,'17:30',t('demo.t8'),false],[10,2,'15:00',t('demo.t9'),false]];
  plan.forEach(p=>{
    const s=st[p[1]], d=addDays(t0,p[0]);
    const l={id:uid(),demo:true,studentId:s.id,date:ymd(d),time:p[2],dur:s.dur,price:s.price,status:'planned',paid:p[4],topic:p[3],note:''};
    if(isPast(l)) l.status='done';
    put('lessons',l);
  });
  put('lessons',{id:uid(),demo:true,studentId:st[2].id,date:ymd(addDays(t0,3)),time:'15:00',dur:60,price:450,status:'cancelled',paid:false,topic:t('demo.t3'),note:'',reason:t('demo.r1'),movedTo:ymd(addDays(t0,9)),movedToTime:'15:00'});
  put('lessons',{id:uid(),demo:true,studentId:st[2].id,date:ymd(addDays(t0,9)),time:'15:00',dur:60,price:450,status:'planned',paid:false,topic:t('demo.t3'),note:'',reason:'',movedTo:'',movedFrom:ymd(addDays(t0,3)),movedFromTime:'15:00'});
  const now=Date.now();
  put('homework',{id:uid(),demo:true,studentId:st[0].id,text:t('demo.h1'),due:ymd(addDays(t0,7)),status:'given',created:now});
  put('homework',{id:uid(),demo:true,studentId:st[1].id,text:t('demo.h2'),due:ymd(addDays(t0,5)),status:'submitted',created:now-1000});
  put('homework',{id:uid(),demo:true,studentId:st[2].id,text:t('demo.h3'),due:ymd(addDays(t0,3)),status:'checked',created:now-2000});
}
function clearDemo(){
  KINDS.forEach(k=>Object.values(S[k]).filter(o=>o.demo).forEach(o=>del(k,o.id)));
}

/* ---------- actions ---------- */
const A={
  conflicts,
  rejected:()=>openRejected(),
  sendMessage:d=>{
    const text=val('course-message').trim();
    if(!text)return;
    put('messages',{id:uid(),studentId:d.id,text,created:Date.now()});
    openCourse(d.id);
  },
  chooseVersion:d=>{if(S.sync.base[d.key]?.version!==Number(d.version))return conflicts();replica.resolve(d.key,d.choice==='local');persist();render();conflicts()},
  tab:(d)=>{view.tab=d.tab;render();window.scrollTo(0,0)},
  prevWeek:()=>{view.week=addDays(view.week,-7);render()},
  nextWeek:()=>{view.week=addDays(view.week,7);render()},
  today:()=>{view.week=startOfWeek(new Date());render()},
  prevMonth:()=>{view.month=new Date(view.month.getFullYear(),view.month.getMonth()-1,1);render()},
  nextMonth:()=>{view.month=new Date(view.month.getFullYear(),view.month.getMonth()+1,1);render()},
  schedMode:(d)=>{view.mode=d.mode==='cal'?'cal':'list';try{localStorage.setItem('sched-mode-v1',view.mode)}catch(e){}render()},
  calPrev:()=>{view.cal=new Date(view.cal.getFullYear(),view.cal.getMonth()-1,1);render()},
  calNext:()=>{view.cal=new Date(view.cal.getFullYear(),view.cal.getMonth()+1,1);render()},
  calToday:()=>{showInCal(ymd(new Date()));render()},
  selDay:(d)=>{view.sel=d.date;render()},
  addLesson:(d)=>openLesson(null,d.date),
  editLesson:(d)=>openLesson(d.id),
  toggleDone:(d)=>{const l=S.lessons[d.id];if(l)put('lessons',Object.assign({},l,{status:l.status==='done'?'planned':'done'}))},
  togglePaid:(d)=>{const l=S.lessons[d.id];if(l)put('lessons',Object.assign({},l,{paid:!l.paid}))},
  toggleCancel:(d)=>{const l=S.lessons[d.id];if(l)put('lessons',Object.assign({},l,{status:'planned',reason:'',movedTo:''}))},
  moveLesson:(d)=>openMove(d.id),
  openBoard:(d)=>{const l=S.lessons[d.id];if(!l)return;closeSheet();
    const srv=syncCfg()||{};
    window.Board.open({id:l.id,title:stuName(l.studentId)+' · '+fmtShort(l.date)+' '+l.time,
      onShare:srv.url?()=>toggleLive(l.id):null,onClose:()=>stopLive(),
      onContent:(has)=>{const c=S.lessons[l.id];if(c&&!!c.board!==has){put('lessons',Object.assign({},c,{board:has}))}}})},
  cancelLesson:(d)=>openLesson(d.id,null,{status:'cancelled'}),
  reasonChip:(d)=>{const t=document.getElementById(d.for);if(!t)return;t.value=t.value.trim()?t.value.trim().replace(/[.\s]+$/,'')+'. '+d.t:d.t;t.focus()},
  shareStudent:(d)=>openShare(d.id),
  viewerLink:(d)=>openCourse(d.id),
  viewerCopy:async(d)=>{
    const s=S.students[d.id],cfg=syncCfg(); if(!s||!cfg||!s.vk) return;
    if(syncing) await syncRun;
    const ok=await syncNow();
    if(!ok){toast(t('act.noServer',{msg:syncInfo.msg||t('act.errorWord')}));return}
    window.api.copy(cfg.url+'/s/'+s.vk).then(()=>toast(t('act.viewerCopied')));
  },
  viewerReset:(d,el)=>armed(el,()=>{
    const s=S.students[d.id]; if(!s) return;
    put('students',Object.assign({},s,{vk:newKey()}));
    openCourse(d.id); toast(t('act.viewerNew'));
  },t('act.viewerAsk'),t('crs.newLink')),
  codeCopy:(d)=>{const st=S.students[d.id];if(st&&st[d.w])window.api.copy(st[d.w]).then(()=>toast(t('act.codeCopied')))},
  codeNew:(d,el)=>armed(el,()=>{const st=S.students[d.id];if(!st)return;const o={};o[d.w]=newCode();put('students',Object.assign({},st,o));openCourse(d.id);toast(t('act.codeNew'))},t('act.codeAsk'),t('crs.newCode')),
  memReset:(d,el)=>armed(el,async()=>{try{const j=await memApi('POST','/api/members/'+encodeURIComponent(d.id)+'/'+encodeURIComponent(d.m)+'/reset');openTempPassword(d.id,j.password)}catch(e){toast(e.message)}},t('act.pwdAsk'),t('crs.resetPwd')),
  copyTempPassword:()=>copyText(val('tmp-pwd')),
  memRemove:(d,el)=>armed(el,async()=>{try{await memApi('DELETE','/api/members/'+encodeURIComponent(d.id)+'/'+encodeURIComponent(d.m));loadMembers(d.id)}catch(e){toast(e.message)}},t('act.removeAsk'),t('crs.remove')),
  acctLogin:()=>{closeSheet();window.Portal.showAuth('teacher',{mode:'login',cancel:true})},
  acctOther:()=>{closeSheet();window.Portal.showWelcome({cancel:true})},
  acctProfile:()=>{closeSheet();window.Profile.open()},
  acctPwd:()=>{closeSheet();window.Portal.showPassword()},
  acctLogout:(d,el)=>armed(el,()=>{closeSheet();window.Portal.logout()},t('act.logoutAsk'),t('set.logout')),
  syncNow:()=>{syncNow().then(ok=>toast(ok?t('act.synced'):(syncInfo.msg||t('act.syncFail'))))},
  shareCopy:(d)=>{const c=$('#sh-pay');copyText(studentText(d.id,!!(c&&c.checked)))},
  openRequests:()=>openRequests(),
  reqAccept:(d)=>answerReq(d.id,'accepted'),
  reqDecline:(d)=>answerReq(d.id,'declined'),
  gotoUnmarked:()=>{const u=lessonsArr().filter(l=>l.status==='planned'&&isPast(l)).sort(byStart);if(u.length){view.week=startOfWeek(parseYmd(u[0].date));showInCal(u[0].date);render();window.scrollTo(0,0)}},
  addStudent:()=>openStudent(),
  editStudent:(d)=>openStudent(d.id),
  demo:()=>{loadDemo();toast(t('act.demoAdded'))},
  demoClear:()=>{clearDemo();closeSheet();toast(t('act.demoDeleted'))},
  addHw:()=>openHw(),
  editHw:(d)=>openHw(d.id),
  hwNext:(d)=>{const h=S.homework[d.id];if(h)put('homework',Object.assign({},h,{status:'submitted'}))},
  hwAccept:(d)=>{const h=S.homework[d.id];if(h)put('homework',Object.assign({},h,{status:'checked'}))},
  hwReturn:(d)=>{const h=S.homework[d.id];if(h)put('homework',Object.assign({},h,{status:'returned'}))},
  hwBack:(d)=>{const h=S.homework[d.id];if(h)put('homework',Object.assign({},h,{status:'returned'}))},
  hwBoard:(d)=>openHwBoard(d.id),
  hwCopy:(d)=>{const h=S.homework[d.id];if(h)copyText(hwMessage(h))},
  hwChip:(d)=>{const t=$('#h-text');if(!t)return;t.value=(t.value&&!/\n$/.test(t.value)?t.value+'\n':t.value)+d.t;t.focus();t.setSelectionRange(t.value.length,t.value.length)},
  hwFromLesson:(d)=>{
    const l=S.lessons[d.id];if(!l)return;
    closeSheet();
    openHw(null,{studentId:l.studentId,lessonId:l.id,text:l.topic?t('act.hwTopic',{topic:l.topic})+'\n':''});
  },
  copyFromSheet:()=>copyText(hwMessage({studentId:val('h-student'),text:val('h-text'),due:val('h-due')})),
  payAll:(d)=>{(debtGroups()[d.id]||[]).forEach(l=>put('lessons',Object.assign({},l,{paid:true})));toast(t('act.markedPaid'))},
  copyDebt:(d)=>{
    const ls=debtGroups()[d.id]||[];if(!ls.length)return;
    const sum=ls.reduce((a,l)=>a+num(l.price),0);
    copyText(t('act.remindHello')+'\n'+ls.map(l=>fmtShort(l.date)+' — '+money(l.price)).join('\n')+'\n'+t('act.remindTotal',{sum:money(sum)}));
  },
  openSettings:()=>openSettings(),
  openFeedback:()=>openFeedback(),
  fbMail:()=>openExt('mailto:'+CONTACT.email+'?subject='+encodeURIComponent(t('fb.subject')),CONTACT.email),
  fbCopy:()=>{window.api.copy(CONTACT.email).then(()=>toast(t('fb.mailCopied')))},
  payOpen:(d)=>openPay(d.id),
  payApply:(d)=>{const p=applyPay(d.id,0);if(p) toast(p.lessons.length?t('act.applied',{n:p.lessons.length}):t('act.notEnough'))},
  payReset:(d,el)=>armed(el,()=>{const s=S.students[d.id];if(s) put('students',Object.assign({},s,{credit:0}));toast(t('act.resetDone'))},t('act.resetAsk'),t('pay.reset')),
  backupExport:()=>{window.api.exportBackup(snapshotJson(true),t('file.filterBackup')).then(r=>{if(r&&r.ok)toast(t('act.backupSaved'))},()=>toast(t('act.backupFail')))},
  backupImport:(d,el)=>armed(el,()=>{window.api.importBackup(t('file.filterBackup')).then(r=>{
    if(r&&r.ok){loadInto.keep=true;try{loadInto(r.data)}finally{loadInto.keep=false}replica.bootstrap();dirty=true;flushNow();scheduleSync();closeSheet();render();toast(t('act.restored'))}
    else if(r&&r.error) toast(t(r.error==='notBackup'?'act.notBackup':'act.readFail'))},()=>toast(t('act.readFail')))},t('act.replaceAsk'),t('set.backupLoad')),
  openDataDir:()=>{window.api.showDataDir()},
  closeSheet:()=>closeSheet(),
  sheetSave:async()=>{
    const current=sheet,button=$('[data-a="sheetSave"]');
    if(!current?.save||button.disabled)return;
    button.disabled=true;
    try{
      const r=await current.save();
      if(r!==false&&current===sheet)closeSheet();
    }catch(e){if(current===sheet)showErr(e.message||t('photo.failed'));}
    finally{button.disabled=false;}
  },
  delLesson:(d,el)=>armed(el,()=>{del('lessons',d.id);closeSheet()}),
  delHw:(d,el)=>armed(el,()=>{del('homework',d.id);closeSheet()}),
  delStudent:(d,el)=>{
    const used=lessonsArr().some(l=>l.studentId===d.id)||hwArr().some(h=>h.studentId===d.id);
    if(used){const c=$('#s-arch');if(c)c.checked=true;showErr(t('act.usedStudent'));return}
    armed(el,()=>{Object.values(S.requests).filter(q=>q.studentId===d.id).forEach(q=>del('requests',q.id));del('students',d.id);closeSheet()});
  }
};
document.addEventListener('click',e=>{
  if(e.target.id==='overlay'){closeSheet();return}
  const el=e.target.closest('[data-a]'); if(!el) return;
  const fn=A[el.dataset.a]; if(fn) fn(el.dataset,el,e);
});
document.addEventListener('change',e=>{
  if(e.target.name==='p-theme'&&window.Theme) window.Theme.set(e.target.value);
  if(e.target.name==='p-lang'){
    const cur=val('p-cur'), lf=lastFocus; // окно настроек строится заново на новом языке; несохранённую валюту и фокус сохраняем
    S.prefs.lang=e.target.value; applyLang(); persist(true); render();
    openSettings({cur:cur}); lastFocus=lf;
  }
  if(e.target.id==='l-student') onLessonStudent();
  if(e.target.id==='pay-student') payPreview();
  if(e.target.name==='l-status'){const b=$('#l-cancel-box');if(b) b.hidden=e.target.value!=='cancelled'}
});
document.addEventListener('keydown',e=>{
  if(document.querySelector('dialog[open]'))return;
  if(e.target.matches('[role="gridcell"]')&&['Enter',' '].includes(e.key)){e.preventDefault();e.target.click()}
  if(e.key==='Escape'&&sheet)closeSheet();
  if(e.key==='Tab'&&sheet){
    const list=Array.from($('#sheet').querySelectorAll('button,input,select,textarea')).filter(x=>!x.disabled&&x.getClientRects().length);
    const first=list[0],last=list.at(-1);
    if(e.shiftKey&&(e.target===first||e.target===$('#sheet'))){e.preventDefault();last?.focus()}
    else if(!e.shiftKey&&e.target===last){e.preventDefault();first?.focus()}
  }
});
document.addEventListener('input',e=>{if(e.target.id==='pay-amt') payPreview()});

$('#gearBtn').innerHTML=svg(P.gear);
$('#closeBtn').innerHTML=svg(P.x);
$('#fbBtn').innerHTML=svg(P.chat);
boot();
})();
