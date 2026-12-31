'use strict';
const {parse}=require('../server/storage');
const {validate}=require('../server/exchange');
const id=s=>typeof s==='string' && /^[a-z0-9_-]{1,64}$/i.test(s) && !(s in Object.prototype);
const check=ok=>{if(!ok)throw Error('Invalid input')};
function text(s,limit){
  check(typeof s==='string'&&Buffer.byteLength(s)<=limit);
  return s;
}
function board(b){
  check(b&&typeof b==='object' && !Array.isArray(b));
  const items=Array.isArray(b.pages)?b.pages.flatMap(p=>p.els):b.els;
  check(Array.isArray(items) && items.length<=50000);
  for(const e of items){
    check(e && ['line','ellipse','pen','rect','note','text','image'].includes(e.k));
    if(e.k==='image')check(/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(text(e.src,500000)));
  }
  return b;
}
function journal(s,imported=false){
  const j=parse(text(s,128*1024*1024));
  check(j && (!j.version||[1,2].includes(j.version)) && (j.students||j.lessons));
  for(const k of ['students','lessons','homework','requests','messages']){
    const records=j[k]||{};
    check(typeof records==='object'&&!Array.isArray(records));
    for(const [key,r] of Object.entries(records)){
      check(id(key)&&key===r?.id);
      if(imported)validate(k,{...r,u:r.u||Date.now()});
    }
  }
  if(imported){
    for(const [key,b] of Object.entries(j.boards||{})){check(id(key));board(b)}
    for(const key of Object.keys(j.tomb||{}))check(/^(lessons|students|requests|homework|messages)\/[\w-]{1,40}$/.test(key)&&id(key.split('/')[1]));
    if(j.prefs && (typeof j.prefs!=='object'||Array.isArray(j.prefs)||Object.values(j.prefs).some(x=>x&&typeof x==='object')))throw Error('invalid preferences');
    delete j.acct;delete j.sync;delete j.owner;delete j.local;
  }
  return j;
}
function external(url){
  if(typeof url!=='string'||url.length>2048)return false;
  return url==='https://t.me/razen_fh'||/^mailto:tutorly\.dev@gmail\.com(?:\?subject=[^&\r\n]*)?$/.test(url)&&!/%0[ad]/i.test(url);
}
/* Страница для сохранения в файл. CSP ставим внутрь head: перед doctype он включал бы режим совместимости старых браузеров. */
function page(html){
  const head=/^<!doctype html><html lang="[a-z]{2}"><head><meta charset="utf-8">/.exec(text(html,8*1024*1024));
  check(head);
  return head[0]+"<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none';style-src 'unsafe-inline';base-uri 'none';form-action 'none'\">"+html.slice(head[0].length);
}
module.exports={page,id,check,text,board,journal,external,parse};
