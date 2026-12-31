(function () {
'use strict';
/* Вход и роли: «я ученик», «я родитель», «я учитель». Здесь же кабинет ученика и родителя: курсы как в Classroom.
   Учитель после входа работает в основной программе (app.js), этот файл только пускает его туда. */

const root = document.getElementById('portal');
const B = () => window.AppBridge;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const parseYmd = (s) => { const p = String(s).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const fmtDM = (d) => I18N.fmt.dayMonth(d);
const fmtWd = (d) => I18N.fmt.weekday(d);
const fmtShort = (s) => { const d = parseYmd(s); return pad(d.getDate()) + '.' + pad(d.getMonth() + 1); };
const dayTime = (date, time) => { const d = parseYmd(date); return fmtWd(d) + ', ' + fmtDM(d) + (time ? ', ' + time : ''); };
const lessonStart = (l) => { const d = parseYmd(l.date); const t = String(l.time || '00:00').split(':').map(Number); d.setHours(t[0] || 0, t[1] || 0, 0, 0); return d; };
const lessonEnd = (l) => new Date(lessonStart(l).getTime() + (l.dur || 60) * 60000);
const endTime = (l) => { const t = String(l.time || '00:00').split(':').map(Number); const m = (t[0] || 0) * 60 + (t[1] || 0) + (l.dur || 60); return pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60); };
const byStart = (a, b) => lessonStart(a) - lessonStart(b);
const themeBtn = () => (window.Theme ? window.Theme.button('icon-btn') : '');
const langBtn = () => '<span class="p-lang" role="group" aria-label="' + esc(I18N.t('lang.label')) + '">'
  + I18N.LANGS.map((l) => '<button type="button" class="chip' + (I18N.current() === l ? ' on' : '') + '" data-p="lang" data-lang="' + l + '" aria-pressed="' + (I18N.current() === l) + '">' + l.toUpperCase() + '</button>').join('') + '</span>';
const roleName = (r) => t('p.role' + r.charAt(0).toUpperCase() + r.slice(1));
const t = (k, p) => I18N.t(k, p), th = (k, p) => I18N.th(k, p);
const toast = (m) => { if (window.toast) window.toast(m); };

const P = { view: '', role: 'student', mode: 'login', server: '', err: '', msg: '', busy: false, courses: [], cid: '', join: false, invite: false, cancel: false, pending: null, loaded: false };
let timer = 0, liveH = null;

function mkErr(code, msg) { return Object.assign(new Error(msg), { code: code }); }
function normServer(v) {
  let s = String(v || '').trim().replace(/\/+$/, '');
  if (!s) throw mkErr('input', t('net.enterServer'));
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch (e) { throw mkErr('input', t('net.badServer')); }
  if (u.username||u.password||u.search||u.hash||u.protocol !== 'https:' && !(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname))) throw mkErr('input', t('net.httpsStart'));
  return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
}
async function api(method, path, body, opt) {
  opt = opt || {};
  const a = B().getAcct();
  const server = opt.server || (a && a.server), token = opt.token !== undefined ? opt.token : (a && a.token);
  let r;
  try {
    r = await fetch(server + path, { method: method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) { throw mkErr('net', I18N.t('net.noServer')); }
  let j = {};
  try { j = await r.json(); } catch (e) { /* пусто */ }
  if (!r.ok) {
    if (r.status === 401 && j.error==='auth' && token && a===B().getAcct() && !opt.noExpire) { expired(); throw mkErr('expired', I18N.t('net.sessionEnded')); }
    throw mkErr(j.error || 'http', I18N.has(j.key) ? I18N.t(j.key) : (j.message || I18N.t('net.serverErr', { code: r.status })));
  }
  return j;
}

/* ---------- маршрутизация ---------- */
function setInert(on) {
  ['#main', 'header.top', '#overlay'].forEach((sel) => { const e = document.querySelector(sel); if (e) e.inert = on; });
}
function hide() { stopTimer(); root.hidden = true; root.innerHTML = ''; setInert(false); P.view = ''; }
function show() { root.hidden = false; setInert(true); }
function route() {
  const a = B().getAcct();
  if (a && a.role !== 'teacher') { P.cancel = false; showHome(); return; }
  if (a && a.role === 'teacher') {
    if (a.token) { hide(); return; }
    showAuth('teacher', { msg: t('net.sessionEnded'), cancel: true, mode: 'login', login: a.login });
    return;
  }
  if (B().isLocal() || (!B().hasOwner()&&B().hasLocalData())) { hide(); return; }
  showWelcome();
}
function showWelcome(o) {
  stopTimer(); P.view = 'welcome'; P.err = ''; P.cancel = !!(o && o.cancel); show(); render();
}
function showAuth(role, o) {
  o = o || {};
  stopTimer(); P.view = 'auth'; P.temporary = false; P.role = role; P.mode = o.mode || 'login'; P.err = ''; P.msg = o.msg || ''; P.cancel = !!o.cancel; P.prefLogin = o.login || '';
  P.server = (window.APP_CONFIG && window.APP_CONFIG.server) || P.server || B().lastServer() || '';
  P.invite = false; P.google = false; stopGoogle(); show(); render();
  const base = window.APP_CONFIG && window.APP_CONFIG.server;
  if (P.server || base) fetch((P.server || base).replace(/\/+$/, '') + '/auth/info').then((r) => r.json()).then((j) => { P.invite = !!j.teacherInvite; P.google = !!j.googleCode; if (P.view === 'auth') keepRender(); }).catch(() => {});
}
/* вход через Google: главный процесс открывает страницу сервера в браузере и получает от неё одноразовый код
   на локальный порт, здесь код вместе с verifier меняется на сессию (см. desktop/google.js) */
let gRun = 0;
function stopGoogle() { gRun++; if (P.gwait) window.api.googleCancel(); P.gwait = false; }
async function startGoogle() {
  if (P.gwait) return;
  P.err = ''; P.msg = '';
  const run = ++gRun;
  try {
    const server = normServer(document.getElementById('a-srv') ? document.getElementById('a-srv').value : P.server || (window.APP_CONFIG && window.APP_CONFIG.server));
    P.server = server; P.gwait = true; keepRender();
    const grant = await window.api.googleLogin(server, I18N.current(), t('g.done'));
    if (run !== gRun) return;
    if (grant.error) throw mkErr('google', t(grant.error === 'timeout' ? 'p.googleTimeout' : 'p.errSignIn'));
    if (P.view !== 'auth') { P.gwait = false; return; } // человек ушёл с экрана входа
    const j = await api('POST', '/auth/google/token', { code: grant.code, verifier: grant.verifier }, { server: server, token: '' });
    if (run !== gRun) return;
    P.gwait = false;
    const acc = j.account, acct = { server: server, token: j.token, id: acc.id, role: acc.role, name: acc.name, login: acc.login };
    if (acc.role === 'teacher' && B().ownerMismatch(acc.id)) { P.pending = acct; P.view = 'confirmWipe'; render(); return; }
    finishLogin(acct, !!j.fresh);
  } catch (e) {
    if (run !== gRun) return;
    P.gwait = false; P.err = e.code ? e.message : t('p.errSignIn'); keepRender();
  }
}
function showPassword(msg) { stopTimer(); P.view = 'password'; P.err = ''; P.msg = msg || ''; show(); render(); }
function expired() {
  const a = B().getAcct();
  if (!a) return;
  if (a.role === 'teacher') { B().clearToken(); showAuth('teacher', { msg: t('net.sessionEnded'), cancel: true, login: a.login }); }
  else { B().setAcct(null); showWelcome(); P.msg = t('net.sessionEnded'); render(); }
}

/* ---------- кабинет ученика и родителя ---------- */
function stopTimer() { clearInterval(timer); timer = 0; }
function startTimer() {
  stopTimer();
  timer = setInterval(() => { if (!document.hidden && (P.view === 'home' || P.view === 'course')) loadCourses(true, true); }, 30000);
}
/* Загрузка курсов не трогает P.busy: это флаг форм, иначе фоновое обновление глушило бы нажатия «Присоединиться» и др.
   Явный вызов дожидается уже идущей загрузки и делает свою, чтобы получить свежие данные; фоновый (poll) просто пропускается. */
let coursesRun = null;
async function loadCourses(silent, poll) {
  while (coursesRun) { if (poll) return; await coursesRun; }
  coursesRun = loadCoursesNow(silent);
  try { await coursesRun; } finally { coursesRun = null; }
}
async function loadCoursesNow(silent) {
  try {
    const a=B().getAcct();
    const j = await api('GET', '/api/my/courses');
    if(a!==B().getAcct())return;
    P.courses = j.courses || []; P.loaded = true;
    if (P.view !== 'home' && P.view !== 'course') return; // на других экранах формы, перерисовка стёрла бы ввод
    if (P.view === 'course' && !P.courses.some((c) => c.cid === P.cid)) P.view = 'home';
    if (!silent || !root.contains(document.activeElement) || document.activeElement === document.body) render();
    else if (silent && !(document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName))) render();
  } catch (e) {
    if (!silent && e.code !== 'expired' && (P.view === 'home' || P.view === 'course')) { P.err = e.message; render(); }
  }
}
function showHome() { P.view = 'home'; P.err = ''; P.join = false; show(); render(); startTimer(); loadCourses(false); }

function chipPay(l) { return l.paid === undefined ? '' : '<span class="chip ' + (l.paid ? 'ok' : 'bad') + '">' + t(l.paid ? 'lesson.paid' : 'lesson.unpaid') + '</span>'; }
function boardBtn(c, l) {
  return l.room ? '<button class="btn small" data-p="board" data-cid="' + esc(c.cid) + '" data-lid="' + esc(l.id) + '">' + t('v.openBoard') + '</button>' : '';
}
function upcoming(c) { const now = new Date(); return c.lessons.filter((l) => l.status === 'planned' && lessonEnd(l) >= now).sort(byStart); }
function renderCard(c) {
  const up = upcoming(c)[0], open = c.homework.filter((h) => h.status === 'given' || h.status === 'returned').length;
  const sub = c.as === 'parent' ? th('p.child', { name: c.student.name }) : esc(c.teacher.name || t('p.roleTeacher'));
  return '<button class="p-course" data-p="course" data-cid="' + esc(c.cid) + '"><span class="p-course-top"><b>' + esc(c.title || t('file.title')) + '</b><span>' + sub + (c.as === 'parent' ? ' · ' + esc(c.teacher.name) : '') + '</span></span>'
    + '<span class="p-course-body"><span>' + (up ? th('p.nextLesson', { when: dayTime(up.date, up.time) }) : t('p.noLessonsShort')) + '</span>'
    + '<span class="muted">' + (open ? t('p.hwDue', { n: open }) : t('p.hwNone')) + '</span></span></button>';
}
function section(title, items, none) {
  if (!items.length && !none) return '';
  return '<h3 class="p-h">' + title + '</h3>' + (items.length ? '<ul class="p-list">' + items.join('') + '</ul>' : '<p class="muted">' + none + '</p>');
}
const pendingFor = (c, lid) => (c.requests || []).some((q) => q.lessonId === lid && q.status === 'pending');
const REQ_TXT = () => ({ pending: t('p.reqPending'), accepted: t('p.reqAccepted'), declined: t('p.reqDeclined') });
function renderCourse(c) {
  const now = new Date(), from = new Date(now.getTime() - 30 * 86400000);
  const fromStr = from.getFullYear() + '-' + pad(from.getMonth() + 1) + '-' + pad(from.getDate());
  const up = upcoming(c);
  const moved = c.lessons.filter((l) => l.status === 'cancelled' && l.date >= fromStr).sort(byStart).reverse();
  const past = c.lessons.filter((l) => l.status === 'done').sort(byStart).reverse().slice(0, 5);
  const open = c.homework.filter((h) => h.status !== 'checked').sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.created - b.created);
  const done = c.homework.filter((h) => h.status === 'checked').sort((a, b) => b.created - a.created).slice(0, 3);
  const canMark = c.as === 'student';
  const reqs = (c.requests || []).slice(0, 5).map((q) => '<li class="p-mv"><div class="p-d">' + th('p.wanted', { when: dayTime(q.date, q.time) }) + '</div><div class="muted">' + th('lesson.reason', { reason: q.reason }) + '</div><div class="' + (q.status === 'declined' ? 'p-reason' : '') + '">' + esc(q.gone ? t('p.reqGone') : REQ_TXT()[q.status] || '') + (q.reply ? ': ' + esc(q.reply) : '') + '</div></li>');
  const boards = c.lessons.filter((l) => l.room && (l.status === 'done' || lessonEnd(l) < new Date())).sort(byStart).reverse();
  const boardItem = (l) => '<li class="p-les"><div class="p-when"><b>' + esc(fmtShort(l.date)) + '</b></div><div><div>' + esc(l.topic || t('lesson.title')) + '</div>' + boardBtn(c, l) + '</div></li>';
  const lesson = (l) => '<li class="p-les"><div class="p-when"><b>' + esc(l.time) + '</b><span>' + esc(endTime(l)) + '</span></div><div><div class="p-d">' + esc(dayTime(l.date)) + '</div>' + (l.topic ? '<div>' + esc(l.topic) + '</div>' : '')
    + (l.movedFrom ? '<div class="muted">' + th('lesson.movedFrom', { date: dayTime(l.movedFrom, l.movedFromTime) }) + '</div>' : '') + chipPay(l) + boardBtn(c, l)
    + (pendingFor(c, l.id) ? '<div class="muted">' + t('p.reqSent') + '</div>' : '<button class="btn small" data-p="req" data-cid="' + esc(c.cid) + '" data-lid="' + esc(l.id) + '">' + t('p.askMove') + '</button>') + '</div></li>';
  const mv = (l) => '<li class="p-mv"><div class="p-d">' + esc(dayTime(l.date, l.time)) + '</div><div>' + (l.movedTo ? th('file.movedToB', { when: dayTime(l.movedTo, l.movedToTime) }) : t('file.cancelledLesson')) + '</div>' + (l.reason ? '<div class="p-reason">' + th('lesson.reason', { reason: l.reason }) + '</div>' : '') + '</li>';
  const today = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
  const cmt = (h) => (h.comment ? '<div class="p-reason">' + th('p.tutorComment', { text: h.comment }) + '</div>' : '');
  const hw = (h) => '<li class="p-hw"><div class="muted">' + (h.due ? th('file.due', { date: fmtDM(parseYmd(h.due)) }) : t('file.noDue')) + (h.status === 'submitted' ? ' · ' + t('p.handedIn') : h.status === 'returned' ? ' · ' + t('v.needsWork') : h.due && h.due < today ? ' · ' + t('v.overdue') : '') + '</div><div class="p-txt">' + esc(h.text) + '</div>' + cmt(h)
    + (canMark ? '<div class="btn-row"><button class="btn small' + (h.status === 'submitted' ? '' : ' primary') + '" data-p="hwBoard" data-cid="' + esc(c.cid) + '" data-id="' + esc(h.id) + '">' + t(h.status === 'submitted' ? 'v.openWork' : 'v.solve') + '</button>'
      + '<button class="btn small" data-p="hw" data-cid="' + esc(c.cid) + '" data-id="' + esc(h.id) + '" data-st="' + (h.status === 'submitted' ? 'given' : 'submitted') + '">' + t(h.status === 'submitted' ? 'v.unsubmit' : h.status === 'returned' ? 'v.resubmit' : 'v.submit') + '</button></div>' : '') + '</li>';
  return '<div class="p-wrap"><div class="p-bar"><button class="btn small" data-p="back">' + t('p.myCoursesBack') + '</button><span class="p-spacer"></span><button class="btn small" data-p="refresh">' + t('v.refresh') + '</button>' + themeBtn() + '</div>'
    + '<div class="p-band"><h2>' + esc(c.title || t('file.title')) + '</h2><p>' + (c.as === 'parent' ? th('p.child', { name: c.student.name }) : esc(c.student.name)) + ' · ' + th('p.teacherName', { name: c.teacher.name }) + '</p></div>'
    + (c.as === 'parent' ? '<p class="muted p-note">' + t('p.parentNote') + '</p>' : '')
    + section(t('prof.teacher'), window.Profile.lines(c.teacher.profile).length || c.teacher.avatar ? ['<li class="p-hw">' + window.Profile.faceHtml(c.teacher.avatar) + window.Profile.html(c.teacher.profile) + '</li>'] : [], '')
    + section(t('modern.messages'),(c.messages||[]).map(x=>'<li class="p-hw"><div class="p-txt">'+esc(x.text)+'</div></li>'),'')
    + section(t('file.upcoming'), up.map(lesson), t('file.noLessons'))
    + section(t('file.moved'), moved.map(mv), '')
    + section(t('p.yourReqs'), reqs, '')
    + section(t('file.hw'), open.map(hw), t('file.noHw'))
    + section(t('hw.secChecked'), done.map((h) => '<li class="p-hw"><div class="p-txt">' + esc(h.text) + '</div>' + cmt(h) + (canMark ? '<button class="btn small" data-p="hwBoard" data-cid="' + esc(c.cid) + '" data-id="' + esc(h.id) + '">' + t('v.viewCheck') + '</button>' : '') + '</li>'), '')
    + section(t('file.recent'), past.map((l) => '<li class="p-les"><div class="p-when"><b>' + esc(fmtShort(l.date)) + '</b></div><div><div>' + esc(l.topic || t('lesson.title')) + '</div>' + chipPay(l) + boardBtn(c, l) + '</div></li>'), '')
    + section(t('p.pastBoards'), boards.map(boardItem), '')
    + '<p class="p-foot"><button class="btn small danger" data-p="leave" data-cid="' + esc(c.cid) + '">' + t('p.leave') + '</button></p></div>';
}

/* ---------- отрисовка ---------- */
/* Проверка обновлений не зависит от роли и входа. У учителя она в настройках, здесь: ученик, родитель и экраны входа. */
const updatesBtn = (cls) => '<button type="button" class="' + cls + '" data-center="updates">' + t('modern.updates') + '</button>';
function head(a) {
  return '<div class="p-bar"><div class="p-who"><b>' + esc(a.name) + '</b><span class="muted">' + esc(roleName(a.role)) + '</span></div><span class="p-spacer"></span>'
    + '<button class="btn small" data-center="inbox">'+t('modern.inbox')+' <span data-unread></span></button><button class="btn small" data-center="sessions">'+t('modern.sessions')+'</button><button class="btn small" data-p="profile">' + t('prof.title') + '</button><button class="btn small primary" data-p="joinOpen">' + t('p.join') + '</button><button class="btn small" data-p="feedback">' + t('p.contact') + '</button><button class="btn small" data-p="pwd">' + t('p.password') + '</button>' + updatesBtn('btn small') + '<button class="btn small" data-p="logout">' + t('p.logout') + '</button>' + langBtn() + themeBtn() + '</div>';
}
function render() {
  if (root.hidden) return;
  const a = B().getAcct();
  let h = '';
  if (P.view === 'welcome') {
    h = '<div class="p-wrap p-narrow"><div class="p-bar"><span class="p-spacer"></span>' + langBtn() + themeBtn() + '</div><h1 class="p-title">Tutorly</h1><p class="p-tag">' + t('p.tagline') + '</p><p class="p-sub">' + (P.msg ? esc(P.msg) : t('p.who')) + '</p>'
      + '<div class="p-roles"><button class="p-role" data-p="role" data-role="student"><b>' + t('p.iStudent') + '</b><span>' + t('p.iStudentD') + '</span></button>'
      + '<button class="p-role" data-p="role" data-role="parent"><b>' + t('p.iParent') + '</b><span>' + t('p.iParentD') + '</span></button>'
      + '<button class="p-role" data-p="role" data-role="teacher"><b>' + t('p.iTeacher') + '</b><span>' + t('p.iTeacherD') + '</span></button></div>'
      + '<p class="p-alt"><button class="link" data-p="local">' + t('p.localOnly') + '</button></p>'
      + '<p class="p-alt"><button class="link" data-p="feedback">' + t('hdr.feedback') + '</button></p>'
      + '<p class="p-alt">' + updatesBtn('link') + '</p>'
      + (P.cancel ? '<p class="p-alt"><button class="link" data-p="cancel">' + t('p.back') + '</button></p>' : '') + '</div>';
  } else if (P.view === 'auth') {
    const reg = P.mode === 'register', cfg = window.APP_CONFIG && window.APP_CONFIG.server;
    const title = t('p.loginTitle.' + P.role);
    const hint = reg ? t(P.role === 'teacher' ? 'p.hint.teacherReg' : P.role === 'student' ? 'p.hint.studentReg' : 'p.hint.parentReg') : t('p.hint.login');
    const srv = '<div class="field"><label for="a-srv">' + t('p.server') + '</label><input id="a-srv" type="text" autocomplete="off" placeholder="https://board.example.com" value="' + esc(P.server) + '"></div>';
    h = '<div class="p-wrap p-narrow"><div class="p-bar"><button class="link" data-p="' + (P.cancel ? 'cancel' : 'welcome') + '">' + t('p.backArrow') + '</button><span class="p-spacer"></span>' + langBtn() + themeBtn() + '</div><h1 class="p-title">' + title + '</h1><p class="p-sub">' + esc(P.msg || hint) + '</p>'
      + '<form class="p-card p-form" data-form="auth" novalidate><div class="p-tabs"><button type="button" class="chip' + (!reg ? ' on' : '') + '" data-p="mode" data-mode="login">' + t('p.signIn') + '</button><button type="button" class="chip' + (reg ? ' on' : '') + '" data-p="mode" data-mode="register">' + t('p.signUp') + '</button></div>'
      + (cfg ? '' : srv)
      + (reg ? '<div class="field"><label for="a-name">' + t(P.role === 'parent' ? 'p.nameParent' : 'p.nameOther') + '</label><input id="a-name" type="text" maxlength="60" autocomplete="name"></div>' : '')
      + '<div class="field"><label for="a-login">' + t('p.login') + '</label><input id="a-login" type="text" maxlength="32" autocomplete="username" autocapitalize="off" value="' + esc(P.prefLogin || '') + '"></div>'
      + '<div class="field"><label for="a-pass">' + t('p.password') + '</label><input id="a-pass" type="password" maxlength="128" autocomplete="' + (reg ? 'new-password' : 'current-password') + '"></div>'
      + (!reg?'<div class="field"><label for="a-otp">'+t('modern.otp')+'</label><input id="a-otp" autocomplete="one-time-code" maxlength="24"></div>':'')
      + (reg && P.role === 'teacher' && P.invite ? '<div class="field"><label for="a-inv">' + t('p.invite') + '</label><input id="a-inv" type="text" autocomplete="off"></div>' : '')
      + (P.err ? '<p class="err" role="alert">' + esc(P.err) + '</p>' : '')
      + '<button class="btn primary" type="submit"' + (P.busy ? ' disabled' : '') + '>' + t(P.busy ? 'p.wait' : reg ? 'p.signUp' : 'p.signIn') + '</button>'
      + (reg ? '<p class="muted">' + t('p.regHint') + '</p>' : '') + '</form>'
      + (P.google ? '<div class="p-or"><span>' + t('p.or') + '</span></div>' + (P.gwait
        ? '<p class="p-sub p-gwait" role="status">' + t('p.googleWait') + '</p><div class="p-actions"><button class="btn" data-p="googleStop">' + t('common.cancel') + '</button></div>'
        : '<button class="btn p-google" type="button" data-p="google">' + t('p.google') + '</button>') : '') + '<p class="p-alt">' + updatesBtn('link') + '</p></div>';
  } else if (P.view === 'confirmWipe') {
    h = '<div class="p-wrap p-narrow"><h1 class="p-title">' + t('p.otherAcct') + '</h1><p class="p-sub">' + t('p.otherAcctText') + '</p>'
      + '<div class="p-actions"><button class="btn danger" data-p="wipeGo">' + t('p.wipeGo') + '</button><button class="btn" data-p="cancelPending">' + t('common.cancel') + '</button></div></div>';
  } else if (P.view === 'password') {
    h = '<div class="p-wrap p-narrow"><p><button class="link" data-p="pwdBack">' + t('p.backArrow') + '</button></p><h1 class="p-title">' + t('p.pwdTitle') + '</h1>' + (P.msg ? '<p class="p-sub" role="status">' + esc(P.msg) + '</p>' : '') + '<form class="p-card p-form" data-form="pwd" novalidate>'
      + '<div class="field"><label for="a-old">' + t('p.oldPw') + '</label><input id="a-old" type="password" autocomplete="current-password"></div>'
      + '<div class="field"><label for="a-new">' + t('p.newPw') + '</label><input id="a-new" type="password" autocomplete="new-password"></div>'
      + (P.err ? '<p class="err" role="alert">' + esc(P.err) + '</p>' : '') + '<button class="btn primary" type="submit"' + (P.busy ? ' disabled' : '') + '>' + t('set.changePwd') + '</button></form></div>';
  } else if (P.view === 'home' && a) {
    const joinForm = (P.join || (P.loaded && !P.courses.length)) ? '<form class="p-card p-form p-join" data-form="join" novalidate><div class="field"><label for="a-code">' + t(a.role === 'parent' ? 'p.parentCode' : 'p.courseCode') + '</label><input id="a-code" type="text" maxlength="20" autocomplete="off" autocapitalize="characters" placeholder="K7M2-Q9XA-4B"></div>'
      + (P.err ? '<p class="err" role="alert">' + esc(P.err) + '</p>' : '') + '<div class="p-actions"><button class="btn primary" type="submit"' + (P.busy ? ' disabled' : '') + '>' + t('p.joinSubmit') + '</button>' + (P.join ? '<button type="button" class="btn" data-p="joinClose">' + t('common.cancel') + '</button>' : '') + '</div></form>' : '';
    h = '<div class="p-wrap">' + head(a) + '<h1 class="p-title">' + t('p.myCourses') + '</h1>' + joinForm
      + (!P.loaded ? '<p class="muted">' + t('common.loading') + '</p>' : P.courses.length ? '<div class="p-courses">' + P.courses.map(renderCard).join('') + '</div>' : '<p class="muted">' + t('p.noCourses') + '</p>')
      + (P.err && !joinForm ? '<p class="err" role="alert">' + esc(P.err) + '</p>' : '') + '</div>';
  } else if (P.view === 'request' && a) {
    const c = P.courses.find((x) => x.cid === P.cid), l = c && c.lessons.find((x) => x.id === P.lid);
    h = l ? '<div class="p-wrap p-narrow"><p><button class="link" data-p="reqBack">' + t('p.backArrow') + '</button></p><h1 class="p-title">' + t('p.moveTitle') + '</h1><p class="p-sub">' + th('p.moveSub', { when: dayTime(l.date, l.time) }) + '</p>'
      + '<form class="p-card p-form" data-form="req" novalidate><div class="field"><label for="r-date">' + t('p.wantDate') + '</label><input id="r-date" type="date" value="' + esc(l.date) + '"></div>'
      + '<div class="field"><label for="r-time">' + t('p.wantTime') + '</label><input id="r-time" type="time" value="' + esc(l.time) + '"></div>'
      + '<div class="field"><label for="r-reason">' + t('p.reason') + '</label><textarea id="r-reason" rows="3" maxlength="300" placeholder="' + esc(t('p.reasonPh')) + '"></textarea></div>'
      + (P.err ? '<p class="err" role="alert">' + esc(P.err) + '</p>' : '') + '<button class="btn primary" type="submit"' + (P.busy ? ' disabled' : '') + '>' + t('p.sendReq') + '</button></form></div>' : '';
  } else if (P.view === 'course' && a) {
    const c = P.courses.find((x) => x.cid === P.cid);
    h = c ? renderCourse(c) : '';
  }
  root.innerHTML = h;
  root.scrollTop = P.keepScroll ? root.scrollTop : root.scrollTop;
}
function keepRender() { const y = root.scrollTop; render(); root.scrollTop = y; }

/* ---------- действия ---------- */
async function submitAuth() {
  if (P.busy) return;
  const v = (id) => { const e = document.getElementById(id); return e ? e.value : ''; };
  const reg = P.mode === 'register';
  P.err = ''; P.msg = '';
  try {
    const server = normServer(document.getElementById('a-srv') ? v('a-srv') : P.server || (window.APP_CONFIG && window.APP_CONFIG.server));
    P.server = server; P.prefLogin = v('a-login');
    if (!v('a-login').trim() || !v('a-pass')) throw mkErr('input', t('p.errCreds'));
    if (reg && !v('a-name').trim()) throw mkErr('input', t('p.errName'));
    const body = reg ? { role: P.role, name: v('a-name'), login: v('a-login'), password: v('a-pass'), invite: v('a-inv') } : { login: v('a-login'), password: v('a-pass'),code:v('a-otp') };
    P.busy = true; keepRender();
    const j = await api('POST', reg ? '/auth/register' : '/auth/login', body, { server: server, token: '' });
    const acc = j.account, acct = { server: server, token: j.token, id: acc.id, role: acc.role, name: acc.name, login: acc.login };
    P.busy = false; P.temporary = j.temporary === true;
    if (acc.role === 'teacher' && B().ownerMismatch(acc.id)) { P.pending = acct; P.view = 'confirmWipe'; render(); return; }
    finishLogin(acct, reg);
  } catch (e) {
    P.busy = false; P.err = e.message || t('p.errSignIn'); keepRender();
  }
}
function finishLogin(acct, fresh) {
  const temporary = P.temporary; P.temporary = false;
  B().setAcct(acct);
  if (acct.role !== 'teacher') { P.courses = []; P.loaded = false; P.cid = ''; }
  if (temporary) { showPassword(t('p.tempLogin')); return; }
  if (acct.role === 'teacher') { hide(); return; }
  showHome();
  if (fresh) { P.join = true; render(); }
}
async function submitJoin() {
  if (P.busy) return;
  const code = (document.getElementById('a-code') || {}).value || '';
  if (!code.trim()) { P.err = t('p.errCode'); keepRender(); return; }
  P.busy = true; P.err = ''; keepRender();
  try {
    const j = await api('POST', '/api/join', { code: code });
    P.busy = false; P.join = false;
    await loadCourses(true);
    P.cid = j.course.cid; P.view = 'course'; render(); root.scrollTop = 0;
    toast(t('p.joined'));
  } catch (e) { P.busy = false; if (e.code !== 'expired') { P.err = e.message; keepRender(); } }
}
async function submitReq() {
  if (P.busy) return;
  const v = (id) => (document.getElementById(id) || {}).value || '';
  const date = v('r-date'), time = v('r-time'), reason = v('r-reason').trim();
  if (!date || !time) { P.err = t('err.dateTime'); keepRender(); return; }
  if (!reason) { P.err = t('srv.wantReason'); keepRender(); return; }
  P.busy = true; P.err = ''; keepRender();
  try {
    await api('POST', '/api/my/courses/' + P.cid + '/requests', { lessonId: P.lid, date: date, time: time, reason: reason });
    P.busy = false; await loadCourses(true); P.view = 'course'; render(); toast(t('p.reqToast'));
  } catch (e) { P.busy = false; if (e.code !== 'expired') { P.err = e.message; keepRender(); } }
}
async function submitPwd() {
  if (P.busy) return;
  const v = (id) => (document.getElementById(id) || {}).value || '';
  const oldPw = v('a-old'), newPw = v('a-new');
  P.busy = true; P.err = ''; keepRender();
  try {
    await api('POST', '/auth/password', { old: oldPw, new: newPw });
    P.busy = false; toast(t('p.pwdChanged'));
    pwdBack();
  } catch (e) { P.busy = false; if (e.code !== 'expired') { P.err = e.message; keepRender(); } }
}
function pwdBack() { P.msg = ''; const a = B().getAcct(); if (a && a.role !== 'teacher') showHome(); else hide(); }
async function logout() {
  const a = B().getAcct();
  if (a && a.token) { try { await api('POST', '/auth/logout', undefined, { noExpire: true }); } catch (e) { /* уже вышли */ } }
  if (liveH) { liveH.stop(); liveH = null; }
  B().setAcct(null);
  P.courses = []; P.loaded = false; P.msg = '';
  route();
}
function arm(el, ask, fn) {
  if (el.dataset.armed) { fn(); return; }
  el.dataset.armed = '1'; const o = el.textContent; el.textContent = ask;
  setTimeout(() => { if (el.isConnected) { delete el.dataset.armed; el.textContent = o; } }, 3500);
}
async function openBoard(cid, lid) {
  const a = B().getAcct(), c = P.courses.find((x) => x.cid === cid), l = c && c.lessons.find((x) => x.id === lid);
  if (!l || !l.room || !window.Board || !window.Live) return;
  if (liveH) { liveH.stop(); liveH = null; }
  await window.Board.open({ id: l.room.id, title: (c.title || t('file.title')) + ' · ' + dayTime(l.date, l.time), onClose: () => { if (liveH) { liveH.stop(); liveH = null; } } });
  liveH = window.Live.start({ server: a.server, room: l.room.id, key: l.room.sk, board: window.Board });
}
async function openHwBoard(cid, id, btn) {
  const c = P.courses.find((x) => x.cid === cid), h = c && c.homework.find((x) => x.id === id), a = B().getAcct();
  if (!h || !window.Board || !window.Live) return;
  btn.disabled = true;
  let room;
  try { room = await api('POST', '/api/my/courses/' + cid + '/hw/' + encodeURIComponent(id) + '/board', {}); }
  catch (e) { btn.disabled = false; if (e.code !== 'expired') toast(e.message); return; }
  btn.disabled = false;
  if (liveH) { liveH.stop(); liveH = null; }
  const canSubmit = c.as === 'student' && (h.status === 'given' || h.status === 'returned');
  let armed = false;
  const submit = async () => {
    const b = document.getElementById('bAct0');
    if (!armed) { armed = true; if (b) b.textContent = t('p.sureSubmit'); setTimeout(() => { armed = false; if (b) b.textContent = t('p.submitWork'); }, 3500); return; }
    try {
      const nh = await api('POST', '/api/my/courses/' + cid + '/hw/' + encodeURIComponent(id), { status: 'submitted' });
      c.homework = c.homework.map((x) => (x.id === nh.id ? nh : x));
      window.Board.close(); keepRender(); toast(t('p.submittedToast'));
    } catch (e) { if (e.code !== 'expired') toast(e.message); }
  };
  await window.Board.open({ id: room.id, title: t('p.hwBoardTitle', { text: String(h.text).split('\n')[0].slice(0, 40) }), onClose: () => { if (liveH) { liveH.stop(); liveH = null; } },
    actions: canSubmit ? [{ title: t('p.submitWork'), onClick: submit }] : null });
  liveH = window.Live.start({ server: a.server, room: room.id, key: room.sk, board: window.Board });
}
async function setHw(cid, id, st, btn) {
  btn.disabled = true;
  try {
    const h = await api('POST', '/api/my/courses/' + cid + '/hw/' + encodeURIComponent(id), { status: st });
    const c = P.courses.find((x) => x.cid === cid);
    if (c) c.homework = c.homework.map((x) => (x.id === h.id ? h : x));
    keepRender();
  } catch (e) { btn.disabled = false; if (e.code !== 'expired') toast(e.message); }
}

const A = {
  req: (d) => { P.cid = d.cid; P.lid = d.lid; P.view = 'request'; P.err = ''; render(); root.scrollTop = 0; },
  reqBack: () => { P.view = 'course'; P.err = ''; render(); },
  role: (d) => showAuth(d.role, { mode: 'login' }),
  welcome: () => showWelcome(),
  cancel: () => { P.msg = ''; route(); if (P.cancel) { P.cancel = false; hide(); } },
  local: () => B().setLocal().catch(()=>{P.msg=t('status.error');render()}),
  google: () => startGoogle(),
  googleStop: () => { stopGoogle(); keepRender(); },
  mode: (d) => { P.mode = d.mode; P.err = ''; P.msg = ''; keepRender(); },
  wipeGo: async () => {
    const acct=P.pending;
    try{await B().wipeLocal();P.pending=null;finishLogin(acct,false)}
    catch{toast(t('status.error'))}
  },
  cancelPending: () => { P.pending = null; showAuth('teacher', { mode: 'login', cancel: P.cancel }); },
  joinOpen: () => { P.join = true; P.err = ''; keepRender(); const e = document.getElementById('a-code'); if (e) e.focus(); },
  joinClose: () => { P.join = false; P.err = ''; keepRender(); },
  pwd: () => showPassword(),
  profile: () => window.Profile.open(),
  pwdBack: () => pwdBack(),
  logout: (d, el) => arm(el, t('act.logoutAsk'), logout),
  feedback: () => B().openFeedback(),
  lang: (d) => B().setLang(d.lang),
  course: (d) => { P.cid = d.cid; P.view = 'course'; render(); root.scrollTop = 0; },
  back: () => { P.view = 'home'; render(); root.scrollTop = 0; },
  refresh: () => { loadCourses(false); },
  board: (d) => openBoard(d.cid, d.lid),
  hw: (d, el) => setHw(d.cid, d.id, d.st, el),
  hwBoard: (d, el) => openHwBoard(d.cid, d.id, el),
  leave: (d, el) => arm(el, t('p.leaveAsk'), async () => {
    try { await api('DELETE', '/api/my/courses/' + d.cid); P.view = 'home'; await loadCourses(true); render(); toast(t('p.leftToast')); } catch (e) { if (e.code !== 'expired') toast(e.message); }
  }),
};
root.addEventListener('click', (e) => {
  const el = e.target.closest('[data-p]');
  if (el && A[el.dataset.p]) { e.preventDefault(); A[el.dataset.p](el.dataset, el); }
});
root.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target.dataset.form;
  if (f === 'auth') submitAuth(); else if (f === 'join') submitJoin(); else if (f === 'pwd') submitPwd(); else if (f === 'req') submitReq();
});

window.Portal = { api, refresh: keepRender, route: route, showAuth: showAuth, showWelcome: showWelcome, showPassword: showPassword, logout: logout, _t: { normServer: normServer, state: P } };
})();