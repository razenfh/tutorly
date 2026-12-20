(function () {
'use strict';
/* Вход через Google в браузере. Приложение открыло эту страницу с одноразовым state и ждёт результат опросом. */
var q = new URLSearchParams(location.search);
var state = q.get('state') || '';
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
  $('inv').placeholder = T('p.invite');
}
apply();
if (window.I18N && window.I18N.onChange) window.I18N.onChange(apply);
if (!/^[A-Za-z0-9_-]{22,64}$/.test(state)) { $('g').hidden = true; err(T('g.noState')); return; }

function send(extra) {
  var body = Object.assign({ credential: cred, state: state }, extra || {});
  return fetch('/auth/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j }; }); });
}
function msg(j) { return (j.key && window.I18N && window.I18N.has(j.key) && T(j.key)) || j.message || 'Error'; }
function finish() { $('g').hidden = true; $('reg').hidden = true; err(''); $('done').textContent = T('g.done'); $('done').hidden = false; }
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
    if (r.s === 200) return finish();
    if(r.j?.error==='otp'){
      const code=window.prompt(T('modern.otp'));
      if(code)send({code}).then(x=>x.s===200?finish():err(msg(x.j))).catch(()=>err(T('net.noConn')));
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
    if (r.s === 200) return finish();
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
