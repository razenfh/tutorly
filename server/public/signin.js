(function () {
'use strict';
/* Вход через Google в браузере. Приложение открыло эту страницу со своим challenge. Одноразовый код возвращаем ему на этом же
   устройстве: программе на локальный порт, телефону по ссылке tutorly://. Другие адреса возврата не принимаются. */
var q = new URLSearchParams(location.search);
var state = q.get('state') || '', challenge = q.get('challenge') || '', port = q.get('port') || '';
var target = '';
if (/^\d{4,5}$/.test(port) && +port >= 1024 && +port <= 65535) target = 'http://127.0.0.1:' + port + '/auth/google';
else if (!port && q.get('app') === '1') target = 'tutorly://auth/google';
var lang = q.get('lang');
var T = function (k) { return window.I18N ? window.I18N.t(k) : k; };
if (lang && window.I18N && window.I18N.set) window.I18N.set(lang);
var $ = function (id) { return document.getElementById(id); };
var cred = '', role = '';
function err(m) { $('err').textContent = m; $('err').hidden = !m; }
function apply() {
  document.title = 'Tutorly';
  $('tag').textContent = T('p.tagline'); $('title').textContent = T('g.title');
  $('regHint').textContent = T('g.role'); $('go').textContent = T('g.cont');
  $('inv').placeholder = T('p.invite'); $('back').textContent = T('g.back');
}
apply();
if (window.I18N && window.I18N.onChange) window.I18N.onChange(apply);
if (!/^[A-Za-z0-9_-]{43}$/.test(challenge) || !/^[A-Za-z0-9_-]{22,64}$/.test(state) || !target) {
  $('g').hidden = true;
  err(T(state && !challenge ? 'srv.googleUpdate' : 'g.noState')); // только state присылают старые версии
  return;
}

function send(extra) {
  var body = Object.assign({ credential: cred, challenge: challenge }, extra || {});
  return fetch('/auth/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j }; }); });
}
function msg(j) { return (j.key && window.I18N && window.I18N.has(j.key) && T(j.key)) || j.message || 'Error'; }
function finish(j) {
  $('g').hidden = true; $('reg').hidden = true; err('');
  $('done').textContent = T('g.done'); $('done').hidden = false;
  var url = target + '?code=' + encodeURIComponent(j.code) + '&state=' + encodeURIComponent(state);
  $('back').href = url; $('back').hidden = false; // браузер телефона может не открыть приложение без нажатия
  location.href = url;
}
function ask() {
  $('g').hidden = true; $('reg').hidden = false;
  var box = $('roles'); box.innerHTML = '';
  [['student', 'p.iStudent'], ['parent', 'p.iParent'], ['teacher', 'p.iTeacher']].forEach(function (r) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'role'; b.textContent = T(r[1]); b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', function () {
      role = r[0];
      [].forEach.call(box.children, function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      $('inv').hidden = role !== 'teacher';
    });
    box.appendChild(b);
  });
}
function onCred(resp) {
  cred = resp && resp.credential || ''; err('');
  send().then(function (r) {
    if (r.s === 200) return finish(r.j);
    if(r.j?.error==='otp'){
      const code=window.prompt(T('modern.otp'));
      if(code)send({code}).then(x=>x.s===200?finish(x.j):err(msg(x.j))).catch(()=>err(T('net.noConn')));
      return;
    }
    if (r.j && r.j.error === 'role') return ask();
    err(msg(r.j));
  }).catch(function () { err('Network error'); });
}
$('go').addEventListener('click', function () {
  if (!role) return;
  $('go').disabled = true;
  send({ role: role, invite: $('inv').value }).then(function (r) {
    $('go').disabled = false;
    if (r.s === 200) return finish(r.j);
    err(msg(r.j));
  }).catch(function () { $('go').disabled = false; err('Network error'); });
});

fetch('/auth/info').then(function (r) { return r.json(); }).then(function (j) {
  if (!j.googleClientId) throw new Error('off');
  var s = document.createElement('script');
  s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
  s.onload = function () {
    window.google.accounts.id.initialize({ client_id: j.googleClientId, callback: onCred, ux_mode: 'popup' });
    window.google.accounts.id.renderButton($('gbtn'), { theme: document.documentElement.dataset.scheme==='dark'?'filled_black':'outline', size: 'large', text: 'continue_with', width: 320, locale: (window.I18N && window.I18N.current()) || 'ru' });
  };
  s.onerror = function () { err('Google'); };
  document.head.appendChild(s);
}).catch(function () { err('Google'); });
})();
