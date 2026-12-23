(function () {
'use strict';
/* Профиль учителя, ученика и родителя: своё окно с формой и показ чужого профиля в курсе.
   Набор полей должен совпадать с server/auth.js, сервер проверяет всё ещё раз. */
const FIELDS = {
  teacher: ['subjects', 'experience', 'about', 'phone', 'telegram', 'email'],
  student: ['grade', 'goal', 'about', 'phone', 'telegram', 'email'],
  parent: ['contactTime', 'about', 'phone', 'telegram', 'email'],
};
const MAX = { about: 500, phone: 30, telegram: 33, email: 100, subjects: 200, experience: 300, grade: 40, goal: 300, contactTime: 100 };
const LONG = new Set(['about', 'experience', 'goal']);
const TYPES = { phone: 'tel', email: 'email' };
const ORDER = ['subjects', 'experience', 'grade', 'goal', 'contactTime', 'about', 'phone', 'telegram', 'email'];
const t = (k) => I18N.t(k);
const account = () => window.AppBridge?.getAcct();
function element(tag, text, cls = '') {
  const el = document.createElement(tag); el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}
const lines = (profile) => ORDER.filter((k) => profile?.[k]).map((k) => [t('prof.' + k), profile[k]]);
/* готовая разметка для вставки в строки: textContent экранирует чужой текст */
function html(profile) {
  const box = element('div');
  for (const [label, value] of lines(profile)) {
    const row = element('div', undefined, 'p-txt');
    row.append(element('span', label + ': ', 'muted'), value);
    box.append(row);
  }
  return box.innerHTML;
}

/* чужая или своя аватарка; источник принимается только в виде картинки из ответа сервера */
function face(src, size = 64) {
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(src || '')) return null;
  const img = element('img', undefined, 'avatar');
  img.src = src; img.width = img.height = size; img.alt = t('prof.photo');
  return img;
}
const faceHtml = (src, size) => face(src, size)?.outerHTML || '';
/* обрезаем по центру и уменьшаем прямо в программе, чтобы не слать мегабайты */
async function toSquare(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height), canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 512, 512);
    ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 512, 512);
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  } finally { bitmap.close(); }
}
function avatarBox(src, current, status) {
  const box = element('div', undefined, 'avatar-box'), holder = element('div'), input = element('input');
  input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp'; input.hidden = true; input.id = 'prof-photo';
  const pick = element('button', t('prof.photoPick'), 'btn'), remove = element('button', t('prof.photoRemove'), 'btn danger');
  pick.type = remove.type = 'button';
  const show = (value) => {
    holder.replaceChildren(face(value, 96) || element('div', undefined, 'avatar empty'));
    remove.hidden = !value;
  };
  const run = async (fn) => {
    if (!current()) return;
    pick.disabled = remove.disabled = true; status.textContent = t('common.loading'); status.className = 'muted';
    try {
      const j = await fn();
      if (current()) { show(j.avatar); status.textContent = t('prof.saved'); }
    } catch (e) { status.textContent = e.message; status.className = 'err'; }
    finally { pick.disabled = remove.disabled = false; }
  };
  pick.onclick = () => input.click();
  input.onchange = () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    run(async () => {
      let image;
      try { image = await toSquare(file); } catch { throw new Error(t('srv.avatarBad')); }
      return Portal.api('POST', '/api/avatar', { image });
    });
  };
  remove.onclick = () => run(() => Portal.api('DELETE', '/api/avatar'));
  show(src);
  box.append(holder, pick, remove, input);
  return box;
}

let dialog, generation = 0;
async function open() {
  const owner = account();
  if (!owner?.token) return;
  const seq = ++generation;
  const current = () => seq === generation && dialog.open && account()?.token === owner.token;
  if (!dialog) {
    dialog = element('dialog', undefined, 'center');
    dialog.setAttribute('aria-labelledby', 'profileTitle');
    document.body.append(dialog);
  }
  const head = element('header', undefined, 'sheet-head'), title = element('h2', t('prof.' + owner.role));
  title.id = 'profileTitle';
  const close = element('button', t('common.close'), 'btn');
  close.type = 'button';
  close.onclick = () => dialog.close();
  head.append(title, close);
  const form = element('form', undefined, 'center-content');
  form.noValidate = true;
  const status = element('p', t('common.loading'), 'muted');
  status.setAttribute('role', 'status');
  form.append(status);
  dialog.replaceChildren(head, form);
  if (!dialog.open) dialog.showModal();
  let data;
  try { data = await Portal.api('GET', '/api/profile'); }
  catch (e) { if (current()) { status.textContent = e.message; status.className = 'err'; } return; }
  if (!current()) return;

  const inputs = {};
  const field = (key, value, max) => {
    const wrap = element('div', undefined, 'field'), label = element('label', t('prof.' + key));
    const input = element(LONG.has(key) ? 'textarea' : 'input');
    if (LONG.has(key)) input.rows = 3; else input.type = TYPES[key] || 'text';
    input.id = label.htmlFor = 'prof-' + key;
    input.maxLength = max;
    input.value = value || '';
    wrap.append(label, input);
    inputs[key] = input;
    return wrap;
  };
  const save = element('button', t('common.save'), 'btn primary');
  save.type = 'submit';
  status.textContent = '';
  form.replaceChildren(
    element('p', t(owner.role === 'teacher' ? 'prof.seenTeacher' : 'prof.seenOther'), 'muted'),
    avatarBox(data.avatar, current, status),
    field('name', data.account.name, 60),
    ...FIELDS[owner.role].map((k) => field(k, data.profile[k], MAX[k])),
    status, save);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (save.disabled || !current()) return;
    save.disabled = true; status.textContent = ''; status.className = 'muted';
    try {
      const profile = Object.fromEntries(FIELDS[owner.role].map((k) => [k, inputs[k].value]));
      const saved = await Portal.api('POST', '/api/profile', { name: inputs.name.value, profile });
      if (!current()) return;
      const a = account();
      if (a.name !== saved.account.name) window.AppBridge.setAcct(Object.assign({}, a, { name: saved.account.name }));
      status.textContent = t('prof.saved');
    } catch (err) {
      status.textContent = err.message; status.className = 'err';
    } finally { save.disabled = false; }
  };
}
window.Profile = { open, html, lines, faceHtml };
})();
