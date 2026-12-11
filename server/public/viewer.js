(function () {
'use strict';
/* Страница ученика и родителей: расписание, переносы с причинами, домашнее задание. Только чтение, кроме отметки «сдал(а)». */
const m = location.pathname.match(/^\/s\/([A-Za-z0-9_-]{20,64})\/?$/);
const root = document.getElementById('root');
const tr = (k, p) => I18N.t(k, p);
document.title = tr('file.title');
const pad = (n) => String(n).padStart(2, '0');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const parseYmd = (s) => { const p = String(s).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const fmtDM = (d) => I18N.fmt.dayMonth(d);
const fmtWd = (d) => I18N.fmt.weekday(d);
const fmtShort = (s) => { const d = parseYmd(s); return pad(d.getDate()) + '.' + pad(d.getMonth() + 1); };
const dayTime = (date, time) => { const d = parseYmd(date); return fmtWd(d) + ', ' + fmtDM(d) + (time ? ', ' + time : ''); };
const lessonStart = (l) => { const d = parseYmd(l.date); const t = String(l.time || '00:00').split(':').map(Number); d.setHours(t[0] || 0, t[1] || 0, 0, 0); return d; };
const lessonEnd = (l) => new Date(lessonStart(l).getTime() + (l.dur || 60) * 60000);
const endTime = (l) => { const t = String(l.time || '00:00').split(':').map(Number); const mm = (t[0] || 0) * 60 + (t[1] || 0) + (l.dur || 60); return pad(Math.floor(mm / 60) % 24) + ':' + pad(mm % 60); };
const byStart = (a, b) => lessonStart(a) - lessonStart(b);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function add(parent) { for (let i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]); return parent; }
function bold(prefix, strong, suffix) {
  const d = document.createElement('div');
  d.appendChild(document.createTextNode(prefix));
  d.appendChild(el('b', '', strong));
  if (suffix) d.appendChild(document.createTextNode(suffix));
  return d;
}

let data = null, key = '', busy = false, stopped = false, loadedAt = null;

function chip(l) {
  return data.pay ? el('span', 'chip ' + (l.paid ? 'ok' : 'bad'), tr(l.paid ? 'lesson.paid' : 'lesson.unpaid')) : null;
}
function boardBtn(l) {
  if (!l.room) return null;
  const a = el('a', 'btn', tr('v.openBoard'));
  a.href = '/r/' + l.room.id + '?k=' + l.room.sk;
  a.target = '_blank'; a.rel = 'noopener';
  return a;
}
function lessonItem(l) {
  const li = el('li', 'les');
  const w = el('div', 'when'); add(w, el('b', '', l.time), el('span', '', endTime(l)));
  const c = el('div');
  add(c, el('div', 'd', dayTime(l.date)));
  if (l.topic) add(c, el('div', 't', l.topic));
  if (l.movedFrom) add(c, el('div', 'note', tr('lesson.movedFrom', { date: dayTime(l.movedFrom, l.movedFromTime) })));
  add(c, chip(l), boardBtn(l));
  return add(li, w, c);
}
function movedItem(l) {
  const li = el('li', 'mv');
  add(li, el('div', 'd', dayTime(l.date, l.time)));
  if (l.movedTo) add(li, bold(tr('lesson.movedTo', { date: '' }), dayTime(l.movedTo, l.movedToTime)));
  else add(li, el('div', 't', tr('file.cancelledLesson')));
  if (l.reason) add(li, el('div', 'note', tr('lesson.reason', { reason: l.reason })));
  return li;
}
function hwItem(h) {
  const li = el('li', 'hw');
  const meta = el('div', 'meta');
  if (h.due) { meta.appendChild(document.createTextNode(tr('v.dueLbl'))); meta.appendChild(el('b', '', fmtDM(parseYmd(h.due)))); }
  else meta.appendChild(document.createTextNode(tr('file.noDue')));
  if (h.status === 'submitted') meta.appendChild(document.createTextNode(' · ' + tr('file.handedIn')));
  else if (h.status === 'returned') meta.appendChild(document.createTextNode(' · ' + tr('v.needsWork')));
  else if (h.due && h.due < todayStr()) meta.appendChild(document.createTextNode(' · ' + tr('v.overdue')));
  add(li, meta, el('div', 'txt', h.text));
  if (h.comment) add(li, el('div', 'note', tr('v.tutorComment', { text: h.comment })));
  const bd = el('button', h.status === 'submitted' ? 'btn' : 'btn primary', tr(h.status === 'submitted' ? 'v.openWork' : 'v.solve'));
  bd.type = 'button';
  bd.addEventListener('click', () => openBoard(h, bd));
  const b = el('button', 'btn', tr(h.status === 'submitted' ? 'v.unsubmit' : h.status === 'returned' ? 'v.resubmit' : 'v.submit'));
  b.type = 'button';
  b.addEventListener('click', () => mark(h, b));
  return add(li, bd, b);
}
function todayStr() { const n = new Date(); return n.getFullYear() + '-' + pad(n.getMonth() + 1) + '-' + pad(n.getDate()); }
async function openBoard(h, btn) {
  btn.disabled = true;
  try {
    const r = await fetch('/v/' + key + '/hw/' + encodeURIComponent(h.id) + '/board', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!r.ok) throw new Error('http');
    const j = await r.json();
    location.href = '/r/' + encodeURIComponent(j.id) + '?k=' + encodeURIComponent(j.sk);
  } catch (e) { btn.disabled = false; alert(tr('v.boardFail')); }
}
function section(parent, title, items, none) {
  if (!items.length && !none) return;
  add(parent, el('h2', '', title));
  if (items.length) { const ul = el('ul'); items.forEach((i) => ul.appendChild(i)); parent.appendChild(ul); }
  else parent.appendChild(el('p', 'empty', none));
}
function render() {
  const d = data, now = new Date(), from = new Date(now.getTime() - 30 * 86400000);
  const fromStr = from.getFullYear() + '-' + pad(from.getMonth() + 1) + '-' + pad(from.getDate());
  const upcoming = d.lessons.filter((l) => l.status === 'planned' && lessonEnd(l) >= now).sort(byStart);
  const moved = d.lessons.filter((l) => l.status === 'cancelled' && l.date >= fromStr).sort(byStart).reverse();
  const past = d.lessons.filter((l) => l.status === 'done').sort(byStart).reverse().slice(0, 5);
  const hwOpen = d.homework.filter((h) => h.status !== 'checked').sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.created - b.created);
  const hwDone = d.homework.filter((h) => h.status === 'checked').sort((a, b) => b.created - a.created).slice(0, 3);
  const main = el('div');
  add(main, el('p', 'eyebrow', tr('file.title')), el('h1', '', d.student.name));
  if (d.student.grade) add(main, el('p', 'grade', d.student.grade));
  section(main, tr('file.upcoming'), upcoming.map(lessonItem), tr('file.noLessons'));
  section(main, tr('file.moved'), moved.map(movedItem), '');
  section(main, tr('file.hw'), hwOpen.map(hwItem), tr('file.noHw'));
  if (hwOpen.length) add(main, el('p', 'empty', tr('v.solveHint')));
  section(main, tr('hw.secChecked'), hwDone.map((h) => {
    const li = el('li', 'hw');
    add(li, el('div', 'txt', h.text));
    if (h.comment) add(li, el('div', 'note', tr('v.tutorComment', { text: h.comment })));
    if (h.room) { const b = el('button', 'btn', tr('v.viewCheck')); b.type = 'button'; b.addEventListener('click', () => openBoard(h, b)); add(li, b); }
    return li;
  }), '');
  section(main, tr('file.recent'), past.map((l) => {
    const li = el('li', 'les'), w = el('div', 'when'), c = el('div');
    add(w, el('b', '', fmtShort(l.date)));
    add(c, el('div', 't', l.topic || tr('lesson.title')), chip(l), boardBtn(l));
    return add(li, w, c);
  }), '');
  const foot = el('p', 'foot', tr('v.updated', { time: pad(loadedAt.getHours()) + ':' + pad(loadedAt.getMinutes()) }));
  const r = el('button', 'btn', tr('v.refresh')); r.type = 'button'; r.addEventListener('click', load);
  add(foot, r);
  add(main, foot);
  root.replaceChildren(main);
}
function message(text, isErr) { root.replaceChildren(el('p', isErr ? 'state err' : 'state', text)); }

async function load() {
  if (busy || stopped) return;
  busy = true;
  try {
    const r = await fetch('/v/' + key + '/data', { cache: 'no-store' });
    if (r.status === 404) { stopped = true; message(tr('v.linkDead'), true); return; }
    if (r.status === 429) { if (!data) message(tr('v.tooMany'), true); return; }
    if (!r.ok) throw new Error('http');
    data = await r.json(); loadedAt = new Date();
    render();
  } catch (e) {
    if (!data) message(tr('v.loadFail'), true);
  } finally { busy = false; }
}
async function mark(h, btn) {
  btn.disabled = true;
  try {
    const status = h.status === 'submitted' ? 'given' : 'submitted';
    const r = await fetch('/v/' + key + '/hw/' + encodeURIComponent(h.id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: status }) });
    if (!r.ok) throw new Error('http');
    const j = await r.json();
    data.homework = data.homework.map((x) => (x.id === j.id ? j : x));
    render();
  } catch (e) { btn.disabled = false; alert(tr('v.markFail')); }
}

if (!m) message(tr('v.linkIncomplete'), true);
else {
  key = m[1];
  load();
  setInterval(() => { if (!document.hidden) load(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
}
})();
