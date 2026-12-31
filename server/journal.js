'use strict';
/* Журнал занятий Tutorly на сервере: ученики, уроки, домашние задания.
   Репетитор синхронизируется через sync(), ученики и родители читают через viewFor() по своей ключ-ссылке. */
const path = require('path');
const crypto = require('crypto');

const {kinds: KINDS,exchange,date:validDate,time:validTime}=require('./exchange');
const storage=require('./storage');
const {journalEvent}=require('./activity');
const ID_RE = /^(?!__proto__$)[A-Za-z0-9_-]{1,40}$/;
const VK_RE = /^[A-Za-z0-9_-]{20,64}$/;
const MAX_REC = 20000;
const MAX_PENDING = 10;
const LESSON_STATUS = new Set(['planned', 'done', 'cancelled']);
const REQ_STATUS = new Set(['pending','accepted','declined']);
const HW_STATUS = new Set(['given', 'submitted', 'checked', 'returned']);
const ROOM_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const dateStr = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
const timeStr = (v) => (typeof v === 'string' && /^\d{1,2}:\d{2}$/.test(v) ? v : '');
const nn = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);

function createJournal(dir, event, checkPhoto) {
  const file = path.join(dir,'journal.json');
  const j=storage.read(file, x=>x.items && typeof x.epoch==='string' && Number.isSafeInteger(x.rev) && (!x.schema || x.schema<=2));
  if(j && !j.schema) storage.backup(file);
  const st={schema:2,epoch:j?.epoch||crypto.randomBytes(8).toString('hex'),rev:j?.rev||0,
    items:{},tomb:Object.assign(Object.create(null),j?.tomb),count:0};
  for(const k of KINDS) {
    st.items[k]=Object.assign(Object.create(null),j?.items[k]);
    st.count+=Object.keys(st.items[k]).length;
  }
  if(j?.outbox)st.outbox=j.outbox;
  let vkIndex=null, failed=false;
  function persist(){
    vkIndex=null;
    failed=true;
    storage.write(file,st);
    failed=false;
  }
  function flush(recover=true){
    if(failed)persist();
    if(!st.outbox)return;
    if(!event)throw Error('Missing event handler');
    const replay=recover?new Map():undefined;
    for(const args of st.outbox)event(...args,replay);
    delete st.outbox;
    persist();
  }
  function commit(events){
    // Store the mutation and its receipts together before any external side effect.
    if(events.length)st.outbox=events;
    persist();
    flush(false);
  }
  /* Урок удалён, а просьба перенести его осталась без ответа: учитель её уже не видит, ученик ждёт, и она занимает место в его лимите.
     Закрываем сами. Удаление должно быть записано (tomb): иначе урок может быть просто ещё не отправлен с устройства. */
  function closeGone(events,source){
    let closed=false;
    for(const [id,{r}] of Object.entries(st.items.requests)){
      if(r.status!=='pending'||st.items.lessons[r.lessonId]||!st.tomb['lessons/'+r.lessonId])continue;
      const next={...r,status:'declined',gone:true,u:Math.max(Date.now(),nn(r.u)+1)};
      st.items.requests[id]={r:next,rv:++st.rev};
      if(event)events.push(journalEvent('edit','requests',id,r,next,source));
      closed=true;
    }
    return closed;
  }
  function syncBody(b,source){
    flush();
    const events=[];
    let changed=false;
    const result=exchange(st,b,()=>{changed=true},(...args)=>{
      if(!event)return;
      if(args[0]==='conflict')event(...args);
      else events.push(journalEvent(...args));
    },source,checkPhoto);
    if(closeGone(events,source))changed=true;
    if(changed)commit(events);
    return result;
  }
  const sync=(since,changes)=>syncBody({since,changes});
  function studentByKey(vk) {
    if (typeof vk !== 'string' || !VK_RE.test(vk)) return null;
    if (!vkIndex) {
      vkIndex = new Map();
      Object.keys(st.items.students).forEach((id) => {
        const r = st.items.students[id].r;
        if (typeof r.vk === 'string' && VK_RE.test(r.vk)) vkIndex.set(r.vk, r);
      });
    }
    return vkIndex.get(vk) || null;
  }
  const hwOut = (h) => {
    const o = { id: h.id, text: str(h.text, 5000), due: dateStr(h.due), status: HW_STATUS.has(h.status) ? h.status : 'given', created: nn(h.created), comment: str(h.comment, 1000), sub: nn(h.sub) };
    if (h.room && typeof h.room.id === 'string' && typeof h.room.sk === 'string' && ROOM_ID_RE.test(h.room.id) && ROOM_ID_RE.test(h.room.sk)) o.room = { id: h.room.id, sk: h.room.sk };
    return o;
  };
  const hwRec = (id) => (typeof id === 'string' && ID_RE.test(id) && st.items.homework[id] ? st.items.homework[id].r : null);
  /* сервер сам создаёт доску задания и записывает её в задание */
  function setHwRoom(id, room) {
    flush();
    const x = st.items.homework[id];
    if (!x) return false;
    st.items.homework[id] = { r: Object.assign({}, x.r, { room: room, u: Math.max(Date.now(), nn(x.r.u) + 1) }), rv: ++st.rev };
    persist();
    return true;
  }

  const reqOut = (q) => ({
    ...(q.gone === true ? { gone: true } : {}), id: q.id, lessonId: str(q.lessonId, 40), date: dateStr(q.date), time: timeStr(q.time), reason: str(q.reason, 300),
    status: REQ_STATUS.has(q.status) ? q.status : 'pending', reply: str(q.reply, 300), by: q.by === 'parent' ? 'parent' : 'student', created: nn(q.created),
  });
  /* ученик или родитель просит перенести урок */
  function addRequestOf(s, who, o, actor) {
    flush();
    const closed=[];
    if(closeGone(closed,{id:'system',role:'system',source:'server'}))commit(closed);
    if (!s || !o || typeof o !== 'object') return { err: 'Некорректный запрос.' };
    const lid = typeof o.lessonId === 'string' && ID_RE.test(o.lessonId) ? o.lessonId : '';
    const lx = lid && st.items.lessons[lid];
    if (!lx || lx.r.studentId !== s.id || lx.r.status !== 'planned') return { err: 'Этот урок нельзя перенести.' };
    const date = dateStr(o.date), time = timeStr(o.time), reason = str(o.reason, 300).trim();
    if (!validDate(date) || !validTime(time)) return { err: 'Укажите желаемые дату и время.' };
    if (!reason) return { err: 'Напишите причину.' };
    const mine = Object.keys(st.items.requests).map((id) => st.items.requests[id].r).filter((q) => q.studentId === s.id && q.status === 'pending');
    if (mine.length >= MAX_PENDING) return { err: 'Слишком много неразобранных запросов. Дождитесь ответа учителя.' };
    if (mine.some((q) => q.lessonId === lid)) return { err: 'По этому уроку уже есть запрос. Дождитесь ответа учителя.' };
    if (st.count >= MAX_REC) return { err: 'Лимит записей.' };
    const id = 'q' + crypto.randomBytes(9).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x');
    const r = { id: id, studentId: s.id, lessonId: lid, date: date, time: time, reason: reason, status: 'pending', reply: '', by: who === 'parent' ? 'parent' : 'student', created: Date.now(), u: Date.now() };
    st.count++;
    st.items.requests[id] = { r: r, rv: ++st.rev };
    commit(event?[journalEvent('create','requests',id,null,r,actor)]:[]);
    return { req: reqOut(r) };
  }

  const students = () => Object.keys(st.items.students).map((id) => st.items.students[id].r);
  const studentRec = (id) => (typeof id === 'string' && ID_RE.test(id) && st.items.students[id] ? st.items.students[id].r : null);
  const viewFor = (vk) => viewOf(studentByKey(vk));

  function viewOf(s) {
    if (!s) return null;
    const pay = s.showPay === true;
    const from = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
    const lessons = [];
    Object.keys(st.items.lessons).forEach((id) => {
      const l = st.items.lessons[id].r;
      if (l.studentId !== s.id || !dateStr(l.date)) return;
      const hasRoom = !!(l.room && typeof l.room.id === 'string');
      if (l.date < from && !hasRoom) return;
      const o = {
        id: l.id, date: l.date, time: timeStr(l.time), dur: nn(l.dur) || 60, topic: str(l.topic, 300),
        status: LESSON_STATUS.has(l.status) ? l.status : 'planned', reason: str(l.reason, 500),
        movedTo: dateStr(l.movedTo), movedToTime: timeStr(l.movedToTime), movedFrom: dateStr(l.movedFrom), movedFromTime: timeStr(l.movedFromTime),
      };
      if (pay) o.paid = l.paid === true;
      if (l.room && typeof l.room.id === 'string' && typeof l.room.sk === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(l.room.id) && /^[A-Za-z0-9_-]{16,64}$/.test(l.room.sk)) o.room = { id: l.room.id, sk: l.room.sk };
      lessons.push(o);
    });
    const hw = Object.keys(st.items.homework).map((id) => st.items.homework[id].r).filter((h) => h.studentId === s.id);
    const open = hw.filter((h) => h.status !== 'checked'), done = hw.filter((h) => h.status === 'checked').sort((a, b) => nn(b.created) - nn(a.created)).slice(0, 10);
    const requests = Object.keys(st.items.requests).map((id) => st.items.requests[id].r).filter((q) => q.studentId === s.id)
      .sort((a, b) => nn(b.created) - nn(a.created)).slice(0, 20).map(reqOut);
    return {
      messages: Object.values(st.items.messages).map(x=>x.r).filter(r=>r.studentId===s.id).slice(-100).map(r=>({id:r.id,text:str(r.text,2000),created:nn(r.created)})),
      requests: requests, student: { name: str(s.name, 200), grade: str(s.grade, 200) }, title: str(s.title, 100), pay: pay, lessons: lessons,
      homework: open.concat(done).map(hwOut), rev: st.rev, now: Date.now(),
    };
  }

  /* ученик отмечает «сдано» или снимает отметку */
  const markHw = (vk, hwId, status) => markHwOf(studentByKey(vk), hwId, status);
  function markHwOf(s, hwId, status, actor) {
    flush();
    if (!s || typeof hwId !== 'string' || !ID_RE.test(hwId) || (status !== 'submitted' && status !== 'given')) return null;
    const x = st.items.homework[hwId];
    if (!x || x.r.studentId !== s.id || x.r.status === 'checked') return null;
    /* вернули на доработку: «отменить сдачу» не возвращает задание в «Задано», пока ученик не пересдал */
    const target = status === 'given' && x.r.status === 'returned' ? 'returned' : status;
    if (x.r.status !== target) {
      const patch = { status: target, u: Math.max(Date.now(), nn(x.r.u) + 1) };
      if (target === 'submitted') patch.sub = Date.now();
      st.items.homework[hwId] = { r: Object.assign({}, x.r, patch), rv: ++st.rev };
      commit(event?[journalEvent('edit','homework',hwId,x.r,st.items.homework[hwId].r,actor)]:[]);
    }
    return hwOut(st.items.homework[hwId].r);
  }

  const usesRoom = id => ['lessons','homework'].some(k =>
    Object.values(st.items[k]).some(x => x.r.room?.id === id));
  return { usesRoom, syncBody, sync: sync, studentByKey: studentByKey, hwRec: hwRec, setHwRoom: setHwRoom, viewFor: viewFor, markHw: markHw, students: students, studentRec: studentRec, viewOf: viewOf, markHwOf: markHwOf, addRequestOf: addRequestOf, flush, _st: () => st };
}

module.exports = { createJournal: createJournal };
