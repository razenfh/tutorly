'use strict';
/* Аккаунты: учитель, ученик, родитель. Вход по логину и паролю (без почты), сессии по токену.
   У ученика и родителя есть список курсов (m): курс это один ученик у конкретного учителя. */
const storage=require('./storage');
const fs=require('node:fs');
const OTPAuth=require('otpauth');
const path = require('path');
const crypto = require('crypto');

const ROLES = new Set(['teacher', 'student', 'parent']);
const LOGIN_RE = /^[\p{L}\p{N}_.-]{3,32}$/u;
const MAX_ACCOUNTS = 5000, MAX_SESSIONS = 20, SESSION_MS = 30 * 86400000, MAX_COURSES = 30;

const fail = (code, msg) => { const e = new Error(msg || code); e.code = code; return e; };

/* Профиль: что человек сам рассказывает о себе. Поля и предельная длина, общие и по ролям.
   Профиль учителя видят ученики и родители его курсов, профиль ученика и родителя видит учитель. */
const PROFILE_COMMON = { about: 500, phone: 30, telegram: 33, email: 100 };
const PROFILE_ROLE = {
  teacher: { subjects: 200, experience: 300 },
  student: { grade: 40, goal: 300 },
  parent: { contactTime: 100 },
};
/* Аватарка: квадрат 192 px в JPEG, отдаётся прямо в ответах как data-URL, поэтому маленькая. */
const AVATAR_SIDE = 192;
async function shrinkAvatar(base64) {
  if (typeof base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw fail('invalid', 'Не удалось прочитать картинку.');
  const bytes = Buffer.from(base64, 'base64');
  /* только JPEG, PNG и WebP: остальные декодеры незачем открывать чужим файлам */
  if (!/^(?:ffd8ff|89504e470d0a1a0a|52494646.{8}57454250)/.test(bytes.subarray(0, 12).toString('hex'))) throw fail('invalid', 'Не удалось прочитать картинку.');
  try {
    /* перекодирование убирает EXIF (в том числе место съёмки) и всё, что было спрятано в файле */
    return await require('sharp')(bytes, { limitInputPixels: 32e6, failOn: 'warning' }).rotate()
      .resize(AVATAR_SIDE, AVATAR_SIDE, { fit: 'cover' }).flatten({ background: '#fff' }).jpeg({ quality: 80 }).toBuffer();
  } catch { throw fail('invalid', 'Не удалось прочитать картинку.'); }
}
const PROFILE_FORMAT = {
  phone: [/^\+?[\d\s()-]{5,}$/, 'Проверьте номер телефона.'],
  telegram: [/^@?[A-Za-z0-9_]{4,32}$/, 'Проверьте имя пользователя Telegram.'],
  email: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Проверьте адрес почты.'],
};
const profileFields = (role) => Object.assign({}, PROFILE_ROLE[role], PROFILE_COMMON);
/* только заполненные поля своей роли: это и отдаётся другим участникам курса */
function publicProfile(acc) {
  const out = {};
  for (const k of Object.keys(profileFields(acc.role))) if (acc.profile?.[k]) out[k] = acc.profile[k];
  return out;
}
function cleanName(v) {
  const name = String(v || '').trim().replace(/\s+/g, ' ');
  if (!name || name.length > 60) throw fail('invalid', 'Введите имя (до 60 символов).');
  return name;
}
let hashing=0;
async function scrypt(pw,salt,legacy=false){
  if(hashing>=3) throw fail('rate');
  hashing++;
  try {
    const params=legacy?{}:{N:131072,r:8,p:1,maxmem:160*1024*1024};
    return await require('node:util').promisify(crypto.scrypt)(pw,salt,64,params);
  } finally {hashing--}
}
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const safeEq = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
const pub = (a) => ({ id: a.id, role: a.role, name: a.name, login: a.login });

function tempPassword(){return crypto.randomBytes(18).toString('base64url')}

function createAuth(dir, opts) {
  opts = opts || {};
  const file = path.join(dir, 'accounts.json');
  const db = { accounts: Object.create(null), sessions: Object.create(null) };
  const byLogin = new Map();
  const j=storage.read(file,x=>x.accounts && x.sessions && (!x.schema || x.schema===2));
  if(j) {
    if(!j.schema) storage.backup(file);
    Object.assign(db.accounts,j.accounts);
    Object.assign(db.sessions,j.sessions);
    for(const acc of Object.values(db.accounts)) byLogin.set(acc.login.toLowerCase(),acc.id);
    for(const s of Object.values(db.sessions)) {s.id ||= crypto.randomUUID();s.created ||= s.t}
  }
  db.schema=2;
  let dirty=false;
  function persist(){ dirty=true;storage.write(file,db);dirty=false; }
  const pending=new Map();
  const notify=(acc,event)=>opts.event?.(acc,event);
  function seal(secret){
    if(opts.otpKey?.length!==32) throw fail('unconfigured');
    const iv=crypto.randomBytes(12);
    const c=crypto.createCipheriv('aes-256-gcm',opts.otpKey,iv);
    return Buffer.concat([iv,c.update(secret,'utf8'),c.final(),c.getAuthTag()]).toString('base64');
  }
  function open(box){
    if(opts.otpKey?.length!==32) throw fail('unconfigured');
    const b=Buffer.from(box,'base64');
    const d=crypto.createDecipheriv('aes-256-gcm',opts.otpKey,b.subarray(0,12));
    d.setAuthTag(b.subarray(-16));
    return Buffer.concat([d.update(b.subarray(12,-16)),d.final()]).toString();
  }
  function checkFactor(acc,code){
    if(!acc.factor) return;
    const value=typeof code==='string'?code.trim():'';
    const idx=acc.factor.codes.indexOf(sha(value));
    if(idx>=0) {acc.factor.codes.splice(idx,1);return}
    if(!/^\d{6}$/.test(value)) throw fail('otp');
    const otp=new OTPAuth.TOTP({secret:open(acc.factor.secret)});
    const now=Date.now(), delta=otp.validate({token:value,timestamp:now,window:1});
    const step=Math.floor(now/30000)+delta;
    if(delta===null || step<=acc.factor.last) throw fail('otp');
    acc.factor.last=step;
  }
  async function factor(acc,token,b) {
    if(b.action==='confirm'){
      const rec=pending.get(sha(token));
      if(acc.factor||!rec||rec.until<Date.now()) throw fail('otp');
      const codes=Array.from({length:10},()=>crypto.randomBytes(12).toString('hex'));
      const factor={secret:rec.secret,last:0,codes:codes.map(sha)};
      checkFactor({factor},b.code);
      pending.delete(sha(token));acc.factor=factor;
      revokeAll(acc.id,sha(token));persist();notify(acc,'factor');
      return {codes};
    }
    if(typeof b.password!=='string'||!(await checkPw(acc,b.password))||session(token)!==acc) throw fail('credentials');
    if(b.action==='disable' && acc.factor) {
      checkFactor(acc,b.code);delete acc.factor;
      revokeAll(acc.id,sha(token));persist();notify(acc,'factor');return {ok:true};
    }
    if(b.action!=='start'||acc.factor) throw fail('invalid');
    const secret=new OTPAuth.Secret({size:20}).base32;
    for(const [id,x] of pending) if(x.until<Date.now()) pending.delete(id);
    pending.set(sha(token),{secret:seal(secret),until:Date.now()+300000});
    return {secret};
  }
  function sessions(acc,token) {
    const list=Object.entries(db.sessions).filter(([,s])=>s.a===acc.id && s.created+SESSION_MS>Date.now());
    return {enabled:!!acc.factor,available:opts.otpKey?.length===32,
      sessions:list.map(([h,s])=>({id:s.id,created:s.created,expires:s.created+SESSION_MS,current:h===sha(token)}))};
  }
  function revoke(acc,id){
    if(id==='all') revokeAll(acc.id);
    else {
      const h=Object.keys(db.sessions).find(h=>db.sessions[h].a===acc.id && db.sessions[h].id===id);
      if(!h) throw fail('none');
      delete db.sessions[h];
    }
    persist();notify(acc,'logout');
  }
  async function hashPw(pw) {
    const salt = crypto.randomBytes(16);
    const h = await scrypt(pw, salt);
    return { kdf:2, salt: salt.toString('hex'), hash: h.toString('hex') };
  }
  async function checkPw(acc, pw) {
    if(pw.length>128) return false;
    const h = await scrypt(pw, Buffer.from(acc.salt, 'hex'),acc.kdf!==2);
    return crypto.timingSafeEqual(h, Buffer.from(acc.hash, 'hex'));
  }
  function checkPassword(pw, login) {
    if (typeof pw !== 'string' || [...pw.trim()].length < 15 || new Set(pw).size<4 || pw.length > 128) throw fail('weak', 'Пароль не короче 15 символов.');
    if (login && pw.toLowerCase() === String(login).toLowerCase()) throw fail('weak', 'Пароль не должен совпадать с логином.');
  }
  /* Последние сети, из которых входили с верным паролем. Хранится только HMAC от адреса, ключ у сервера (см. server.js). */
  function remember(acc, origin) {
    if (origin) acc.known = [origin].concat((acc.known || []).filter((x) => x !== origin)).slice(0, 5);
  }
  const knows = (login, origin) => !!getByLogin(login)?.known?.includes(origin);
  function newSession(acc) {
    const token = crypto.randomBytes(32).toString('base64url');
    db.sessions[sha(token)] = { a: acc.id, t: Date.now(),created:Date.now(),id:crypto.randomUUID() };
    const mine = Object.keys(db.sessions).filter((h) => db.sessions[h].a === acc.id).sort((x, y) => db.sessions[x].t - db.sessions[y].t);
    while (mine.length > MAX_SESSIONS) delete db.sessions[mine.shift()];
    persist();
    notify(acc,'login');return token;
  }
  function revokeAll(accId, exceptHash) {
    Object.keys(db.sessions).forEach((h) => { if (db.sessions[h].a === accId && h !== exceptHash) delete db.sessions[h]; });
  }

  async function register(o, origin) {
    const role = o && o.role;
    if (!ROLES.has(role)) throw fail('invalid', 'Выберите, кто вы: учитель, ученик или родитель.');
    const name = cleanName(o.name);
    const login = String(o.login || '').trim();
    if (!LOGIN_RE.test(login)) throw fail('invalid', 'Логин: от 3 до 32 символов, буквы, цифры, точка, дефис или подчёркивание.');
    checkPassword(o.password, login);
    if (role === 'teacher' && opts.teacherInvite && !safeEq(o.invite || '', opts.teacherInvite)) throw fail('invite', 'Неверный код для регистрации учителя.');
    const key = login.toLowerCase();
    if (byLogin.has(key)) throw fail('exists', 'Такой логин уже занят.');
    if (Object.keys(db.accounts).length >= MAX_ACCOUNTS) throw fail('full', 'Регистрация закрыта: достигнут лимит аккаунтов.');
    const h = await hashPw(o.password);
    if (byLogin.has(key)) throw fail('exists', 'Такой логин уже занят.');
    const acc = { id: crypto.randomBytes(12).toString('base64url'), role: role, name: name, login: login, kdf:2, salt: h.salt, hash: h.hash, created: Date.now(), m: [] };
    remember(acc, origin);
    db.accounts[acc.id] = acc; byLogin.set(key, acc.id);
    notify(acc,'register');
    return { token: newSession(acc), account: pub(acc) };
  }
  async function login(loginName, password, code, origin) {
    const id = byLogin.get(String(loginName || '').trim().toLowerCase());
    const acc = id ? db.accounts[id] : null;
    if (!acc || typeof password !== 'string' || password.length > 128) {
      await scrypt('x', Buffer.alloc(16)); // одинаковое время ответа
      throw fail('auth', 'Неверный логин или пароль.');
    }
    const before=acc.hash;
    if (!(await checkPw(acc, password))||acc.hash!==before||db.accounts[id]!==acc) throw fail('auth', 'Неверный логин или пароль.');
    const upgrade=acc.kdf===2?null:await hashPw(password);
    if(acc.hash!==before || db.accounts[id]!==acc) throw fail('auth', 'Неверный логин или пароль.');
    if(acc.temporary && acc.temporary<Date.now()) throw fail('auth', 'Временный пароль уже использован или истёк. Попросите новый.');
    checkFactor(acc,code);
    if(upgrade) Object.assign(acc,upgrade);
    if(acc.temporary) acc.temporary=-1;
    remember(acc, origin);
    // temporary: второй раз этот пароль не сработает, приложение сразу предложит задать свой
    return Object.assign({ token: newSession(acc), account: pub(acc) }, acc.temporary ? { temporary: true } : {});
  }
  /* Вход через Google. Профиль уже проверен сервером (подпись и аудитория токена), здесь только аккаунт.
     Новому нужны роль, имя и для учителя код приглашения; пароля у такого аккаунта нет (случайный, его никто не знает). */
  async function google(prof, o) {
    o = o || {};
    const sub = String(prof && prof.sub || ''), email = String(prof && prof.email || '').toLowerCase();
    if (!sub || sub.length > 64 || !email) throw fail('auth', 'Google не подтвердил почту.');
    let acc = Object.keys(db.accounts).map((id) => db.accounts[id]).find((x) => x.g === sub);
    if (!acc) {
      const role = o.role;
      if (!ROLES.has(role)) throw fail('role', 'Выберите, кто вы: учитель, ученик или родитель.');
      if (role === 'teacher' && opts.teacherInvite && !safeEq(o.invite || '', opts.teacherInvite)) throw fail('invite', 'Неверный код для регистрации учителя.');
      if (Object.keys(db.accounts).length >= MAX_ACCOUNTS) throw fail('full', 'Регистрация закрыта: достигнут лимит аккаунтов.');
      const name = String(o.name || prof.name || email.split('@')[0]).trim().replace(/\s+/g, ' ').slice(0, 60) || 'Google';
      let base = email.split('@')[0].replace(/[^\p{L}\p{N}_.-]/gu, '').slice(0, 24);
      if (base.length < 3) base = (base + 'user').slice(0, 24);
      let login = base, n = 1;
      while (byLogin.has(login.toLowerCase())) login = base.slice(0, 24) + (++n);
      const h = await hashPw(crypto.randomBytes(24).toString('base64url'));
      if (byLogin.has(login.toLowerCase())) throw fail('exists', 'Такой логин уже занят.');
      acc = { id: crypto.randomBytes(12).toString('base64url'), role: role, name: name, login: login, kdf:2, salt: h.salt, hash: h.hash, created: Date.now(), m: [], g: sub, email: email };
      db.accounts[acc.id] = acc; byLogin.set(login.toLowerCase(), acc.id);
      notify(acc,'register');
      return { token: newSession(acc), account: pub(acc), fresh: true };
    }
    checkFactor(acc,o.code);
    return { token: newSession(acc), account: pub(acc), fresh: false };
  }
  function session(token) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
    const h = sha(token), s = db.sessions[h];
    if (!s) return null;
    const now = Date.now();
    if (now - s.created > SESSION_MS) { delete db.sessions[h]; persist(); if(db.accounts[s.a])notify(db.accounts[s.a],'expire');return null; }
    const acc = db.accounts[s.a];
    if (!acc) return null;
    if (now - s.t > 86400000) { s.t = now; persist(); }
    return acc;
  }
  function logout(token) { if (typeof token === 'string') { const a=session(token);delete db.sessions[sha(token)];persist();if(a)notify(a,'logout'); } }
  async function changePassword(accId, oldPw, newPw, token) {
    const acc = db.accounts[accId];
    if (!acc) throw fail('none');
    const prev=acc.hash;
    if (typeof oldPw !== 'string' || !(await checkPw(acc, oldPw))) throw fail('credentials', 'Старый пароль неверный.');
    checkPassword(newPw, acc.login);
    const next=await hashPw(newPw);
    if(session(token)!==acc||acc.hash!==prev)throw fail('auth');
    Object.assign(acc,next);delete acc.temporary;notify(acc,'password');
    revokeAll(acc.id, sha(token));
    persist();
  }
  async function setPassword(accId, newPw, allowed=()=>true) {
    const acc = db.accounts[accId];
    if (!acc) throw fail('none');
    const pw = newPw || tempPassword();
    checkPassword(pw, acc.login);
    const prev=acc.hash,next=await hashPw(pw);
    if(db.accounts[accId]!==acc||prev!==acc.hash||!allowed(acc))throw fail('forbidden');
    Object.assign(acc,next);
    revokeAll(acc.id);
    if(!newPw) acc.temporary=Date.now()+15*60000;else delete acc.temporary;
    persist();
    return pw;
  }

  const getById = (id) => (typeof id === 'string' ? db.accounts[id] || null : null);
  const getByLogin = (l) => { const id = byLogin.get(String(l || '').trim().toLowerCase()); return id ? db.accounts[id] : null; };

  /* Сохраняется профиль целиком: пустое или пропущенное поле очищается. Чужие для роли поля отклоняются. */
  function setProfile(accId, o) {
    const acc = db.accounts[accId];
    if (!acc) throw fail('none');
    const fields = profileFields(acc.role);
    const name = cleanName(o.name);
    const input = o.profile || {};
    if (typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((k) => !Object.hasOwn(fields, k))) throw fail('invalid', 'Некорректный запрос.');
    const profile = {};
    for (const [k, max] of Object.entries(fields)) {
      if (input[k] === undefined) continue;
      if (typeof input[k] !== 'string') throw fail('invalid', 'Некорректный запрос.');
      const v = input[k].trim();
      if (v.length > max) throw fail('invalid', 'Слишком длинное поле профиля.');
      if (v && PROFILE_FORMAT[k] && !PROFILE_FORMAT[k][0].test(v)) throw fail('invalid', PROFILE_FORMAT[k][1]);
      if (v) profile[k] = v;
    }
    acc.name = name; acc.profile = profile;
    persist();
    return acc;
  }

  const avatarFile = (id) => path.join(dir, 'avatars', id + '.jpg');
  function avatar(acc) {
    try { return 'data:image/jpeg;base64,' + fs.readFileSync(avatarFile(acc.id)).toString('base64'); }
    catch (e) { if (e.code === 'ENOENT') return ''; throw e; }
  }
  function removeAvatar(id) { fs.rmSync(avatarFile(id), { force: true }); }
  /* alive: аккаунт и сессия всё ещё те же после обработки картинки */
  async function setAvatar(accId, base64, alive) {
    const data = await shrinkAvatar(base64);
    if (!alive()) throw fail('auth');
    const file = avatarFile(accId);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file + '.tmp', data, { mode: 0o600, flush: true });
    fs.renameSync(file + '.tmp', file);
  }

  function addCourse(accId, t, s, as) {
    const acc = db.accounts[accId];
    if (!acc) throw fail('none');
    if (acc.m.some((x) => x.t === t && x.s === s)) return false;
    if (acc.m.length >= MAX_COURSES) throw fail('full', 'Слишком много курсов в аккаунте.');
    acc.m.push({ t: t, s: s, as: as, at: Date.now() });
    persist();
    return true;
  }
  function removeCourse(accId, t, s) {
    const acc = db.accounts[accId];
    if (!acc) return false;
    const n = acc.m.length;
    acc.m = acc.m.filter((x) => !(x.t === t && x.s === s));
    if (acc.m.length !== n) { persist(); return true; }
    return false;
  }
  function membersOf(t, s) {
    const out = [];
    Object.keys(db.accounts).forEach((id) => {
      const a = db.accounts[id], m = a.m.find((x) => x.t === t && x.s === s);
      if (m) out.push({ id: a.id, name: a.name, login: a.login, as: m.as, at: m.at, profile: publicProfile(a), avatar: avatar(a) });
    });
    return out;
  }
  function dropCourse(t, s) { Object.keys(db.accounts).forEach((id) => removeCourse(id, t, s)); }
  const listAccounts = () => Object.keys(db.accounts).map((id) => { const a = db.accounts[id]; return { id: a.id, login: a.login, name: a.name, role: a.role, created: a.created, courses: a.m.length }; });
  function deleteAccount(id) {
    const a = db.accounts[id];
    if (!a) return false;
    revokeAll(id);
    if(a.role==='teacher')for(const other of Object.values(db.accounts)){
      other.m=other.m.filter(m=>m.t!==id);
    }
    byLogin.delete(a.login.toLowerCase());
    delete db.accounts[id];
    persist();
    removeAvatar(id);
    return true;
  }
  const count = () => Object.keys(db.accounts).length;

  return {
    sessionId:t=>db.sessions[sha(t)]?.id,factor,knows,setProfile,avatar,setAvatar,removeAvatar,sessions,revoke,register: register, login: login, google: google, session: session, logout: logout, changePassword: changePassword, setPassword: setPassword,
    getById: getById, getByLogin: getByLogin, addCourse: addCourse, removeCourse: removeCourse, membersOf: membersOf, dropCourse: dropCourse,
    listAccounts: listAccounts, deleteAccount: deleteAccount, count: count,
    flush: () => {if(dirty)persist(); },
  };
}

module.exports = { createAuth: createAuth, publicProfile };
