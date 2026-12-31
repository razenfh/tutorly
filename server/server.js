'use strict';
/* Сервер Tutorly: аккаунты (учитель, ученик, родитель), курсы, синхронизация журнала, совместная доска.
   Запуск: ADMIN_TOKEN=... node server.js  (см. README.md в этой папке) */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { createJournal } = require('./journal');
const { createAuth, publicProfile } = require('./auth');
const MSG_KEYS = require('./messages');

const KINDS = new Set(['pen', 'line', 'rect', 'ellipse', 'note', 'text', 'image']);
/* Картинка на доске: data-URL внутри объекта. Лимит на объект больше обычного, и есть общий лимит на комнату.
   Клиент сжимает картинки до 450 000 символов; у WebSocket maxPayload 1 МБ, так что одно сообщение вмещает одну картинку. */
const IMG_SRC_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_IMG_EL_BYTES = 500000, MAX_ROOM_IMG = 20 * 1024 * 1024;
/* Столько же места на рисунки, текст и фигуры. Доску, которая уже больше, сервер не урезает: запрещает только расти. */
const MAX_ROOM_DRAW = 20 * 1024 * 1024;
/* Лимит досок у каждого учителя свой: один человек не может занять место остальных. */
const MAX_TEACHER_ROOMS = 10000, MAX_NEW_ROOMS_HOUR = 120;
const ROOM_IDLE_MS = 10 * 60 * 1000, ARCHIVE_DAYS = 90;
const BGS = new Set(['dots', 'grid', 'plain', 'axes']);
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const ROOM_RE = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_ELS = 5000, MAX_CLIENTS = 20, MAX_EL_BYTES = 300000, MAX_SET = 300, MAX_DEL = 2000;
const STATIC = { '/palette.css': 'palette.css', '/signin.js': 'signin.js', '/board.js': 'board.js', '/live.js': 'live.js', '/student.js': 'student.js', '/viewer.js': 'viewer.js', '/theme.js': 'theme.js',
  '/i18n.js': 'i18n/i18n.js', '/i18n-web.js': 'i18n/web.js', '/i18n-ru.js': 'i18n/ru.js', '/i18n-uk.js': 'i18n/uk.js', '/i18n-en.js': 'i18n/en.js' };
const CODE_RE = /^[A-HJ-NP-Z2-9]{8,12}$/;
const VK_RE = /^[A-Za-z0-9_-]{20,64}$/;
const SID_RE = /^(?!__proto__$)[A-Za-z0-9_-]{1,40}$/;
const TID_RE = /^[A-Za-z0-9_-]{8,40}$/;
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

const safeEq = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};
const token = (n) => crypto.randomBytes(n).toString('base64url');

function start(opts) {
  opts = opts || {};
  const ADMIN = opts.adminToken || '';
  if (ADMIN.length < 16) throw new Error('ADMIN_TOKEN должен быть не короче 16 символов');
  const DATA = opts.dataDir || path.join(__dirname, 'data');
  const ROOMS_DIR = path.join(DATA, 'rooms');
  const PUBLIC = opts.publicDir || path.join(__dirname, 'public');
  fs.mkdirSync(ROOMS_DIR, { recursive: true });
  const auth=createAuth(DATA,{teacherInvite:opts.teacherInvite,otpKey:opts.otpKey,
    event:(a,type)=>activity.event(a.id,type,'accounts',a.id,null,a,a)});
  const activity=require('./activity').createActivity(DATA,auth,{...opts,showPay:(id,sid)=>getJournal(id).studentRec(sid)?.showPay===true});
  const admin={id:'admin',role:'admin',source:'admin'};
  const readerKey=r=>crypto.createHmac('sha256',r.tk).update('read-only:'+r.id).digest('base64url');
  const TEACHERS_DIR = path.join(DATA, 'teachers');
  const photos = require('./photos').store(TEACHERS_DIR);
  const journals = new Map();
  const getJournal = (tid) => {
    if (!TID_RE.test(tid)) return null;
    let j = journals.get(tid);
    if (!j) {
      j = createJournal(path.join(TEACHERS_DIR, tid), (...args) => {
        const [type,kind,,before] = args;
        const id = before?.room?.id;
        // Only a committed delete may retire a shared board. A moved lesson may reuse it.
        if (type === 'delete' && ['lessons','homework'].includes(kind) && id && !j.usesRoom(id)) {
          const room = loadRoom(id);
          if (room?.owner === tid) removeRoom(room);
        }
        activity.event(tid,...args);
      },photo=>photos.dimensions(tid,photo));
      journals.set(tid, j);
    }
    return j;
  };
  /* индексы: код курса -> (учитель, ученик, роль); ключ-ссылка -> учитель */
  const codeIdx = new Map(), vkIdx = new Map(), owned = new Map();
  function reindex(tid) {
    const old = owned.get(tid);
    if (old) old.forEach((k) => { if (k[0] === 'c') codeIdx.delete(k.slice(2)); else vkIdx.delete(k.slice(2)); });
    const keys = new Set();
    getJournal(tid).students().forEach((r) => {
      [['sc', 'student'], ['pc', 'parent']].forEach((f) => {
        const code = r[f[0]];
        if (typeof code === 'string' && CODE_RE.test(code) && !codeIdx.has(code)) { codeIdx.set(code, { t: tid, s: r.id, as: f[1] }); keys.add('c:' + code); }
      });
      if (typeof r.vk === 'string' && VK_RE.test(r.vk) && !vkIdx.has(r.vk)) { vkIdx.set(r.vk, tid); keys.add('v:' + r.vk); }
    });
    owned.set(tid, keys);
  }
  if(fs.existsSync(TEACHERS_DIR))for(const tid of fs.readdirSync(TEACHERS_DIR)) if(TID_RE.test(tid)) reindex(tid);
  const makeLimiter = (windowMs) => {
    const m = new Map();
    const get = (ip) => {
      const now = Date.now();
      let h = m.get(ip);
      if (!h || now - h.t > windowMs) { h = { t: now, n: 0 }; m.set(ip, h); }
      if(m.size>5000)m.delete(m.keys().next().value);
      return h;
    };
    return { hit: (ip) => ++get(ip).n, count: (ip) => get(ip).n };
  };
  const uploadLimit=makeLimiter(60000), roomLimit=makeLimiter(3600000);
  const apiLimit=makeLimiter(60000), factorLimit=makeLimiter(600000), reqLimit = makeLimiter(60000), failLimit = makeLimiter(60000);
  /* вход через Google */
  const GOOGLE_ID = opts.googleClientId || '';
  const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/, VERIFIER_RE = /^[A-Za-z0-9_-]{43,128}$/;
  const gHash = (s) => crypto.createHash('sha256').update(s).digest('base64url');
  const gDone = new Map(); // хэш кода -> { t, challenge, r }
  const gSweep = () => { const now = Date.now(); gDone.forEach((v, k) => { if (now - v.t > 300000) gDone.delete(k); }); while (gDone.size > 500) gDone.delete(gDone.keys().next().value); };
  const googleVerify = opts.googleVerify || (async (cred) => {
    if (!cred || cred.length > 4096) throw new Error('bad');
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(cred));
    if (!r.ok) throw new Error('bad');
    const j = await r.json();
    if (j.aud !== GOOGLE_ID || !/^(https:\/\/)?accounts\.google\.com$/.test(j.iss || '') || String(j.email_verified) !== 'true' || Number(j.exp) * 1000 < Date.now()) throw new Error('bad');
    return { sub: j.sub, email: j.email, name: j.name };
  });
  const regLimit = makeLimiter(3600000), loginIp = makeLimiter(600000), loginPair = makeLimiter(600000), loginKey = makeLimiter(600000), otpFail = makeLimiter(600000), joinFail = makeLimiter(600000), pollLimit = makeLimiter(60000);
  const clientIp = (req) => (opts.trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() : '') || req.socket.remoteAddress || '';

  /* Сеть клиента для лимитов входа. В IPv6 одному клиенту обычно выдают целую /64, поэтому отдельные адреса в ней не различаем. */
  const network = (ip) => {
    const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (v4 || !ip.includes(':')) return v4 ? v4[1] : ip;
    const [head, tail] = ip.split('%')[0].toLowerCase().split('::').map((x) => x.split(':').filter(Boolean));
    const groups = tail ? head.concat(Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), tail) : head;
    return groups.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
  };
  const originOf = (net) => crypto.createHmac('sha256', ADMIN).update('login-network:' + net).digest('base64url');
  /* Чужие неудачные попытки не должны закрывать вход владельцу. Основной лимит считается на пару «логин и сеть»,
     общий на логин сдерживает перебор с многих адресов и не действует на сети, откуда в этот аккаунт уже входили.
     Неверный код второго фактора получает только тот, кто знает пароль, поэтому этот лимит общий для всех сетей. */
  const loginName = (b) => String(b.login || '').trim().toLowerCase().slice(0, 40);
  function loginAllowed(key, ip) {
    const net = network(ip), origin = originOf(net);
    const ok = otpFail.count(key) < 10 && loginIp.hit(net) <= 30 && loginPair.hit(key + '\n' + net) <= 10 && (auth.knows(key, origin) || loginKey.hit(key) <= 50);
    return ok ? origin : null;
  }

  const rooms = new Map();
  const roomFile = (id) => path.join(ROOMS_DIR, id + '.json');

  function makeRoom(j) {
    const room = {
      id: j.id, owner: typeof j.owner === 'string' ? j.owner : '', tk: j.tk, sk: j.sk, write: j.write !== false, bg: BGS.has(j.bg) ? j.bg : 'dots',
      hw: typeof j.hw === 'string' && ID_RE.test(j.hw) ? j.hw : '', eff: true, els: new Map(), sizes: new Map(), used: { img: 0, draw: 0 }, clients: new Set(), seq: 0, dirty: false, timer: null, evict: null, deleted: false,
    };
    (Array.isArray(j.els) ? j.els : []).forEach((e) => { const size = elSize(e); if (size && (e.k !== 'image' || e.src || e.photo)) setEl(room, e, size); });
    return room;
  }
  /* Объём доски считаем по ходу правок, чтобы не обходить все объекты. Листы задания (photo) кладёт сам сервер, они не в счёт. */
  const kindOf = (e) => (e.k === 'image' ? 'img' : 'draw');
  const sizeOf = (room, e) => room.sizes.get(e.id) || 0;
  function delEl(room, id) {
    const e = room.els.get(id);
    if (e) { room.used[kindOf(e)] -= sizeOf(room, e); room.sizes.delete(id); }
    return room.els.delete(id);
  }
  function setEl(room, e, size) {
    const old = room.els.get(e.id);
    if (old) room.used[kindOf(old)] -= sizeOf(room, old);
    if (e.photo) size = 0;
    room.sizes.set(e.id, size); room.used[kindOf(e)] += size;
    room.els.set(e.id, e);
  }
  function fits(room, e, size) {
    const old = room.els.get(e.id), was = old && kindOf(old) === kindOf(e) ? sizeOf(room, old) : 0;
    return size <= was || room.used[kindOf(e)] - was + size <= (e.k === 'image' ? MAX_ROOM_IMG : MAX_ROOM_DRAW);
  }

  /* Указатель досок: владелец и ключ каждой. С ним не нужно читать доску с диска, чтобы дать родителю ключ или сосчитать доски учителя. */
  const meta = new Map(), boardsOf = new Map();
  function index(id, j) {
    const owner = typeof j.owner === 'string' ? j.owner : '';
    meta.set(id, { id: id, owner: owner, tk: j.tk });
    if (!boardsOf.has(owner)) boardsOf.set(owner, new Set());
    boardsOf.get(owner).add(id);
  }
  function unindex(id) {
    const own = boardsOf.get(meta.get(id)?.owner);
    if (own) { own.delete(id); if (!own.size) boardsOf.delete(meta.get(id).owner); }
    meta.delete(id);
  }
  /* saveRoom пишет els последним, поэтому хватает начала файла. Незнакомый порядок полей читаем целиком. */
  function readHead(id) {
    const fd = fs.openSync(roomFile(id), 'r');
    let text;
    try { const b = Buffer.alloc(2048); text = b.toString('utf8', 0, fs.readSync(fd, b, 0, b.length, 0)); } finally { fs.closeSync(fd); }
    const end = text.indexOf(',"els":[');
    return JSON.parse(end > 0 ? text.slice(0, end) + '}' : fs.readFileSync(roomFile(id), 'utf8'));
  }
  for (const name of fs.readdirSync(ROOMS_DIR)) {
    const id = name.slice(0, -5);
    if (!name.endsWith('.json') || !ROOM_RE.test(id)) continue;
    try { const j = readHead(id); if (j.id === id && typeof j.tk === 'string') index(id, j); } catch (e) { console.error('board file unreadable', id); }
  }
  /* Доска без участников живёт в памяти недолго, кто бы её ни загрузил. Несохранённую не выгружаем. */
  function idle(r) {
    clearTimeout(r.evict); r.evict = null;
    if (r.clients.size || r.deleted) return;
    r.evict = setTimeout(() => {
      if (r.clients.size || r.deleted) return;
      if (r.dirty) { if (!r.timer) persist(r); idle(r); return; }
      rooms.delete(r.id);
    }, opts.roomIdle || ROOM_IDLE_MS);
    r.evict.unref();
  }
  function newRoom(owner, hw) {
    if ((boardsOf.get(owner)?.size || 0) >= (opts.teacherRooms || MAX_TEACHER_ROOMS)) throw mkErr('full', 'Достигнут лимит досок на сервере.');
    const r = makeRoom({ id: token(16), owner: owner, tk: token(24), sk: token(24), write: true, bg: 'dots', els: [], hw: hw ? hw.id : '' });
    if (hw) require('./photos').layout(r, hw.photos || [], photos.dimensions);
    r.dirty = true; saveRoom(r);
    rooms.set(r.id, r); index(r.id, r); idle(r);
    return r;
  }
  function loadRoom(id) {
    if (typeof id !== 'string' || !ROOM_RE.test(id)) return null;
    if (rooms.has(id)) { const r = rooms.get(id); if (!r.clients.size) idle(r); return r; }
    try {
      const j = JSON.parse(fs.readFileSync(roomFile(id), 'utf8'));
      if (j.id !== id || typeof j.tk !== 'string' || typeof j.sk !== 'string') return null;
      const r = makeRoom(j);
      rooms.set(id, r); idle(r);
      if (!meta.has(id)) index(id, r);
      return r;
    } catch (e) { return null; }
  }
  function saveRoom(r) {
    if (!r.dirty || r.deleted) return;
    require('./storage').write(roomFile(r.id), { id: r.id, owner: r.owner, tk: r.tk, sk: r.sk, write: r.write, bg: r.bg, hw: r.hw, els: Array.from(r.els.values()) });
    r.dirty=false;
  }
  function persist(r) {
    r.dirty = true;
    if (r.timer) return;
    r.timer = setTimeout(() => { r.timer = null; try { saveRoom(r); } catch (e) { console.error('room write failed');persist(r); } }, 1000);
  }

  /* доска домашнего задания: ученик рисует, пока задание «задано» или «на доработке».
     После сдачи и проверки она только для просмотра, а учитель рисует всегда */
  const hwOpen = (room) => {
    if (!room.hw) return true;
    const j = getJournal(room.owner), h = j && j.hwRec(room.hw);
    return !!h && (h.status === 'given' || h.status === 'returned' || !h.status);
  };
  const effWrite = (room) => room.write && hwOpen(room);
  function refreshPages(room,h) {
    const ops=require('./photos').layout(room,h?.photos||[],photos.dimensions);
    if(!ops)return;
    room.dirty=true;
    try{saveRoom(room);}catch{console.error('room write failed');persist(room);}
    broadcast(room,ops);
  }
  function pushHwPerms(tid) {
    rooms.forEach((r) => {
      if (r.owner !== tid || !r.hw) return;
      const h=getJournal(tid).hwRec(r.hw);
      if(h?.room?.id===r.id)refreshPages(r,h);
      const w = effWrite(r);
      if (w !== r.eff) { r.eff = w; broadcast(r, { t: 'perm', write: w }); }
    });
  }
  const ARCHIVE = path.join(DATA, 'rooms-deleted');
  function archiveFile(id) {
    fs.mkdirSync(ARCHIVE, { recursive: true, mode: 0o700 });
    fs.renameSync(roomFile(id), path.join(ARCHIVE, id + '.json'));
    unindex(id);
  }
  /* Удалённые доски хранятся ещё не меньше ARCHIVE_DAYS дней: rooms-deleted/<месяц>/<id>.json. Срок считаем по имени папки, а не по
     времени файла: его меняют копирование при выкладке и восстановление. Доски, удалённые прежними версиями, начинают срок с сегодня. */
  function sweepArchive(now = Date.now()) {
    if (!fs.existsSync(ARCHIVE)) return;
    const month = path.join(ARCHIVE, new Date(now).toISOString().slice(0, 7));
    for (const name of fs.readdirSync(ARCHIVE)) {
      try {
        if (name.endsWith('.json') && ROOM_RE.test(name.slice(0, -5))) {
          fs.mkdirSync(month, { recursive: true, mode: 0o700 });
          fs.renameSync(path.join(ARCHIVE, name), path.join(month, name));
        } else if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(name)) {
          const [y, m] = name.split('-').map(Number);
          if (Date.UTC(y, m, 1) + ARCHIVE_DAYS * 86400000 < now) fs.rmSync(path.join(ARCHIVE, name), { recursive: true });
        }
      } catch (e) { console.error('board archive cleanup failed', name); }
    }
  }
  /* Доски удалённых учителей. Раньше они оставались в rooms навсегда. Убираем в архив только те, чей журнал уже лежит
     в teachers-deleted: если пропал сам файл аккаунтов, доски трогать нельзя. */
  function sweepOrphans() {
    const gone = path.join(DATA, 'teachers-deleted');
    if (!fs.existsSync(gone)) return;
    for (const name of fs.readdirSync(gone)) {
      const owner = name.replace(/-\d+$/, '');
      if (!auth.getById(owner)) dropBoards(owner);
    }
  }
  function dropBoards(owner) {
    for (const id of [...(boardsOf.get(owner) || [])]) {
      try { if (rooms.has(id)) removeRoom(rooms.get(id), 4401); else archiveFile(id); } catch (e) { console.error('board archive failed', id); }
    }
  }
  function removeRoom(r, code = 4404) {
    saveRoom(r);
    archiveFile(r.id);
    clearTimeout(r.timer);
    clearTimeout(r.evict);
    r.deleted = true;
    r.clients.forEach((c) => { try { c.ws.close(code, code === 4404 ? 'deleted' : 'auth'); } catch (e) { /* ignore */ } });
    rooms.delete(r.id);
  }
  function ensureHwRoom(tid, hwId) {
    const j = getJournal(tid), h = j && j.hwRec(hwId);
    if (!h) throw mkErr('none', 'Задание не найдено.');
    const cur = h.room && typeof h.room.id === 'string' ? loadRoom(h.room.id) : null;
    if (cur && cur.owner === tid && cur.hw === hwId) {
      refreshPages(cur,h);
      return { id: cur.id, tk: cur.tk, sk: cur.sk };
    }
    const { id, tk, sk } = newRoom(tid, h);
    j.setHwRoom(hwId, { id: id, tk: tk, sk: sk });
    return { id: id, tk: tk, sk: sk };
  }

  /* размер объекта в символах или 0, если он не годится */
  function elSize(e) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return 0;
    if (typeof e.id !== 'string' || !ID_RE.test(e.id) || !KINDS.has(e.k)) return 0;
    let limit = MAX_EL_BYTES;
    if (e.k === 'image') {
      const n = (v) => typeof v === 'number' && isFinite(v);
      if (![e.x, e.y, e.w, e.h].every(n) || e.w < 1 || e.h < 1 || e.w > 50000 || e.h > 50000) return 0;
      // src пустой или отсутствует: клиент передвинул картинку, а данные у сервера уже есть
      if (e.src !== undefined && e.src !== '' && (typeof e.src !== 'string' || !IMG_SRC_RE.test(e.src))) return 0;
      limit = MAX_IMG_EL_BYTES;
    }
    try { const n = JSON.stringify(e).length; return n <= limit ? n : 0; } catch (err) { return 0; }
  }

  /* ---------- HTTP ---------- */
  const STATUS = { otp:401,credentials:403,unconfigured:503, conflict: 409, role: 409, invalid: 400, weak: 400, json: 400, auth: 401, upgrade: 426, forbidden: 403, invite: 403, none: 404, exists: 409, toobig: 413, rate: 429, full: 507 };
  const mkErr = (code, msg) => Object.assign(new Error(msg || code), { code: code });
  function originAllowed(req, websocket = false){
    const o=req.headers.origin;
    // Electron file pages use an opaque local origin, serialized as file://.
    // Allow it for key-authenticated board upgrades only, not HTTP API/CORS.
    return !o||o==='null'||(websocket&&o==='file://')||o==='https://'+req.headers.host||
      (o==='http://'+req.headers.host&&/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o))||
      (opts.origins||[]).includes(o);
  }
  function cors(req,res) {
    if(req.headers.origin) res.setHeader('Access-Control-Allow-Origin',req.headers.origin);
    res.setHeader('Vary','Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Client');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  function sendJson(res, code, obj, close) {
    if (obj && obj.message && !obj.key && MSG_KEYS[obj.message]) obj = Object.assign({ key: MSG_KEYS[obj.message] }, obj); // ключ для перевода на стороне клиента
    if(['otp','credentials','unconfigured','conflict'].includes(obj?.error))obj.key='modern.'+obj.error;
    const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (close) h.Connection = 'close';
    res.writeHead(code, h);
    res.end(JSON.stringify(obj));
  }
  const bearer = (req) => { const h = String(req.headers.authorization || ''); return h.slice(0, 7) === 'Bearer ' ? h.slice(7) : ''; };
  const isAdmin = (req) => { const t = bearer(req); return !!t && safeEq(t, ADMIN); };
  function readJson(req, limit) {
    return new Promise((resolve, reject) => {
      let size = 0, done = false;
      const chunks = [];
      req.on('data', (c) => {
        if (done) return;
        size += c.length;
        if (size > limit) { done = true; reject(mkErr('toobig', 'Слишком большой запрос.')); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (done) return;
        done = true;
        const t = Buffer.concat(chunks).toString('utf8');
        if (!t) { resolve({}); return; }
        try { const j = require('./storage').parse(t); if (!j || typeof j!=='object' || Array.isArray(j)) throw Error(); resolve(j); } catch (e) { reject(mkErr('json', 'Некорректный запрос.')); }
      });
      req.on('error', () => { if (!done) { done = true; reject(mkErr('json', 'Не удалось прочитать запрос.')); } });
    });
  }
  const pubAcc = (a) => ({ id: a.id, role: a.role, name: a.name, login: a.login });

  function courseSummary(a, mem) {
    const j = getJournal(mem.t), rec = j && j.studentRec(mem.s);
    if (!rec) return null;
    const t = auth.getById(mem.t), v = j.viewOf(rec);
    if(mem.as==='parent'){
      for(const item of [...v.homework,...v.lessons])if(item.room){
        const r=meta.get(item.room.id);
        if(r?.owner===mem.t)item.room.sk=readerKey(r);else delete item.room;
      }
    }
    return Object.assign({ cid: mem.t + ':' + mem.s, as: mem.as, teacher: { name: t ? t.name : '', profile: t ? publicProfile(t) : {}, avatar: t ? auth.avatar(t) : '' } }, v, { title: str(rec.title, 100) });
  }
  function myCourses(a) {
    const out = [];
    a.m.slice().forEach((mem) => {
      const c = courseSummary(a, mem);
      if (c) out.push(c);
      else if (auth.removeCourse(a.id, mem.t, mem.s)) activity.event(mem.t,'leave','membership',a.id,a,null,a);
    });
    return out;
  }
  function purgeTeacher(id) {
    const journal=journals.get(id);
    journal?.flush();
    const folder=path.join(TEACHERS_DIR,id);
    if(fs.existsSync(folder)){
      const archive=path.join(DATA,'teachers-deleted');
      fs.mkdirSync(archive,{recursive:true,mode:0o700});
      fs.renameSync(folder,path.join(archive,id+'-'+Date.now()));
    }
    dropBoards(id);
    const old = owned.get(id);
    if (old) old.forEach((k) => { if (k[0] === 'c') codeIdx.delete(k.slice(2)); else vkIdx.delete(k.slice(2)); });
    owned.delete(id);
    journals.delete(id);
  }

  async function route(req, res, u) {
    const p = u.pathname, m = req.method, ip = clientIp(req);
    const me = () => { const a = auth.session(bearer(req)); if (!a) throw mkErr('auth', 'Нужно войти в аккаунт.'); return a; };
    const teacher = () => { const a = me(); if (a.role !== 'teacher') throw mkErr('forbidden', 'Это действие только для учителя.'); return a; };

    if(p==='/api/photos' && m==='POST'){
      const a=teacher();
      if(uploadLimit.hit(a.id)>24||uploadLimit.hit('ip:'+ip)>80)throw mkErr('rate');
      return sendJson(res,201,await photos.upload(req,teacher));
    }
    const preview=p.match(/^\/api\/photos\/([a-f0-9]{24})$/);
    if(preview && m==='GET')return photos.serve(res,teacher().id,preview[1]);
    const page=p.match(/^\/api\/rooms\/([\w-]{16,64})\/photos\/([a-f0-9]{24})$/);
    if(page && m==='GET'){
      const r=loadRoom(page[1]),key=bearer(req);
      if(!r?.hw||!auth.getById(r.owner)||![r.tk,r.sk,readerKey(r)].some(k=>safeEq(key,k)))throw mkErr('none');
      const h=getJournal(r.owner).hwRec(r.hw);
      if(h?.room?.id!==r.id||!h.photos?.includes(page[2]))throw mkErr('none');
      return photos.serve(res,r.owner,page[2]);
    }
    if(p.startsWith('/api/updates/'))return require('./updates')(req,res,u,opts.releaseDir,opts.updateKey,sendJson);
    /* --- администратор (по ключу сервера) --- */
    if (p.indexOf('/admin/') === 0) {
      if (!isAdmin(req)) throw mkErr('auth', 'Нужен ключ администратора.');
      if(p==='/admin/audit'&&m==='GET')return sendJson(res,200,await activity.history(null,u.searchParams));
      if(p==='/admin/accounts'&&m==='GET'){
        activity.event('admin','list','accounts','all',null,null,admin);
        return sendJson(res,200,{accounts:auth.listAccounts()});
      }
      if (p === '/admin/reset' && m === 'POST') {
        const b = await readJson(req, 4096), a = auth.getByLogin(b.login);
        if (!a) throw mkErr('none', 'Такого логина нет.');
        if(a.g)throw mkErr('forbidden');
        if(b.password)throw mkErr('invalid');
        const password=await auth.setPassword(a.id,null);
        activity.event(a.id,'reset','accounts',a.id,null,null,admin);
        return sendJson(res,200,{login:a.login,password});
      }
      const dm = p.match(/^\/admin\/accounts\/([^/]{1,64})$/);
      if (dm && m === 'DELETE') {
        const a = auth.getByLogin(decodeURIComponent(dm[1]));
        if (!a) throw mkErr('none', 'Такого логина нет.');
        if (a.role === 'teacher') purgeTeacher(a.id);
        activity.event(a.id,'delete','accounts',a.id,a,null,admin);
        auth.deleteAccount(a.id);
        return sendJson(res, 200, { ok: true });
      }
      throw mkErr('none');
    }

    /* --- регистрация и вход --- */
    if (p === '/auth/info' && m === 'GET') return sendJson(res, 200, { teacherInvite: !!opts.teacherInvite, google: !!GOOGLE_ID, googleCode: !!GOOGLE_ID, googleClientId: GOOGLE_ID });
    /* Вход через Google (RFC 8252 и PKCE): приложение открывает эту страницу в браузере со своим challenge. После входа браузер
       передаёт одноразовый код приложению на том же устройстве, и оно меняет код вместе с verifier на сессию.
       Тот, кто прислал чужому человеку ссылку на вход, кода не получит. */
    if (p === '/auth/google' && m === 'GET') {
      if (!GOOGLE_ID) throw mkErr('none', 'Вход через Google не настроен.');
      return servePage(res, 'signin.html', "default-src 'none'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; font-src https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; base-uri 'none'; form-action 'none'");
    }
    if (p === '/auth/google' && m === 'POST') {
      if (!GOOGLE_ID) throw mkErr('none', 'Вход через Google не настроен.');
      if (regLimit.hit(ip) > 40) throw mkErr('rate', 'Слишком много попыток. Попробуйте позже.');
      const b = await readJson(req, 8192);
      if (typeof b.challenge !== 'string' || !CHALLENGE_RE.test(b.challenge)) throw mkErr('invalid', 'Некорректный запрос.');
      let prof;
      try { prof = await googleVerify(String(b.credential || '')); } catch (e) { throw mkErr('auth', 'Google не принял вход. Попробуйте ещё раз.'); }
      const r = await auth.google(prof, { role: b.role, name: b.name, invite: b.invite, code:b.code });
      const code = token(32);
      gSweep(); gDone.set(gHash(code), { t: Date.now(), challenge: b.challenge, r: r });
      return sendJson(res, 200, { ok: true, code: code, fresh: r.fresh, role: r.account.role });
    }
    if (p === '/auth/google/token' && m === 'POST') {
      if (pollLimit.hit(ip) > 60) throw mkErr('rate', 'Слишком много попыток. Попробуйте позже.');
      const b = await readJson(req, 2048);
      if (typeof b.code !== 'string' || typeof b.verifier !== 'string' || !VERIFIER_RE.test(b.verifier)) throw mkErr('invalid', 'Некорректный запрос.');
      gSweep();
      const key = gHash(b.code), d = gDone.get(key);
      gDone.delete(key); // код действует один раз, даже если verifier не подошёл
      if (!d || !safeEq(gHash(b.verifier), d.challenge)) throw mkErr('auth', 'Google не принял вход. Попробуйте ещё раз.');
      return sendJson(res, 200, d.r);
    }
    /* Старые версии программы ждут здесь сессию по одному state. Безопасно отдать её нельзя, поэтому просим обновиться. */
    if (p === '/auth/google/poll') throw mkErr('upgrade', 'Обновите Tutorly: вход через Google в этой версии больше не поддерживается.');
    if (p === '/auth/register' && m === 'POST') {
      if (regLimit.hit(ip) > 10) throw mkErr('rate', 'Слишком много регистраций с этого адреса. Попробуйте позже.');
      return sendJson(res, 201, await auth.register(await readJson(req, 4096), originOf(network(ip))));
    }
    if (p === '/auth/login' && m === 'POST') {
      const b = await readJson(req, 4096), key = loginName(b), origin = loginAllowed(key, ip);
      if(!origin) throw mkErr('rate','Слишком много попыток входа. Подождите 10 минут.');
      try {return sendJson(res,200,await auth.login(b.login,b.password,b.code,origin))}
      catch(e){
        if(e.code==='otp'&&b.code)otpFail.hit(key);
        if(['otp','auth'].includes(e.code))activity.event('admin','failed','accounts','unknown',null,null,null);
        throw e;
      }
    }
    if(p==='/auth/sessions'&&m==='GET')return sendJson(res,200,auth.sessions(me(),bearer(req)));
    const rev=p.match(/^\/auth\/sessions\/(all|[a-f0-9-]{36})$/);
    if(rev && m==='DELETE'){auth.revoke(me(),rev[1]);return sendJson(res,200,{ok:true})}
    if(p==='/auth/factor'&&m==='POST'){
      const b=await readJson(req,2048),a=me();
      if(factorLimit.hit(a.id)>10)throw mkErr('rate');
      return sendJson(res,200,await auth.factor(a,bearer(req),b));
    }
    if(p==='/api/audit'&&m==='GET')return sendJson(res,200,await activity.history(teacher().id,u.searchParams));
    if(p==='/api/inbox'&&m==='GET')return sendJson(res,200,activity.view(me().id));
    if(p==='/api/inbox'&&m==='POST'){
      const b=await readJson(req,4096);
      return sendJson(res,200,activity.update(me(),b,auth.sessionId(bearer(req))));
    }
    if (p === '/auth/me' && m === 'GET') return sendJson(res, 200, { account: pubAcc(me()) });
    /* --- мой профиль: каждый читает и меняет только свой --- */
    if (p === '/api/profile' && (m === 'GET' || m === 'POST')) {
      let a = me();
      if (m === 'POST') {
        const b = await readJson(req, 8192);
        if (me() !== a) throw mkErr('auth');
        a = auth.setProfile(a.id, b);
      }
      return sendJson(res, 200, { account: pubAcc(a), profile: publicProfile(a), avatar: auth.avatar(a) });
    }
    if (p === '/api/avatar' && (m === 'POST' || m === 'DELETE')) {
      const a = me();
      if (m === 'DELETE') auth.removeAvatar(a.id);
      else {
        if (uploadLimit.hit('av:' + a.id) > 10 || uploadLimit.hit('avip:' + ip) > 30) throw mkErr('rate', 'Слишком много попыток. Попробуйте позже.');
        const b = await readJson(req, 1536 * 1024);
        await auth.setAvatar(a.id, b.image, () => me() === a);
      }
      return sendJson(res, 200, { avatar: auth.avatar(a) });
    }
    if (p === '/auth/logout' && m === 'POST') { auth.logout(bearer(req)); return sendJson(res, 200, { ok: true }); }
    if (p === '/auth/password' && m === 'POST') {
      const a = me(), b = await readJson(req, 4096);
      if(factorLimit.hit(a.id)>10)throw mkErr('rate');
      await auth.changePassword(a.id, b.old, b.new, bearer(req));
      return sendJson(res, 200, { ok: true });
    }

    /* --- учитель: журнал, комнаты доски, участники курса --- */
    if (p === '/api/sync' && m === 'POST') {
      const a = teacher(), b = await readJson(req, 5 * 1024 * 1024), j = getJournal(a.id);
      if (teacher()!==a) throw mkErr('auth');
      const out = j.syncBody(b,{id:a.id,role:a.role,source:req.headers['x-client']==='mobile'?'mobile':'desktop'});
      const changed = out.delta || [];
      if (!out.v || changed.some(x=>x.kind==='students')) reindex(a.id);
      const tomb=out.v?changed.filter(x=>!x.value).map(x=>({k:x.kind,id:x.id})):out.changes.tomb;
      if(!out.v || changed.some(x=>x.kind==='homework')) pushHwPerms(a.id);
      for(const t of tomb) if(t.k==='students'&&!j.studentRec(t.id)) auth.dropCourse(a.id,t.id);
      return sendJson(res, 200, out);
    }
    if (p === '/api/rooms' && m === 'POST') {
      const a = teacher();
      await readJson(req, 1024);
      if (teacher() !== a) throw mkErr('auth');
      if (roomLimit.hit(a.id) > MAX_NEW_ROOMS_HOUR) throw mkErr('rate', 'Слишком много попыток. Попробуйте позже.');
      const { id, tk, sk } = newRoom(a.id);
      return sendJson(res, 201, { id: id, tk: tk, sk: sk });
    }
    const rm = p.match(/^\/api\/rooms\/([A-Za-z0-9_-]{16,64})$/);
    if (rm && m === 'DELETE') {
      const a = teacher(), r = loadRoom(rm[1]);
      if (!r || r.owner !== a.id) throw mkErr('none', 'Доска не найдена.');
      removeRoom(r);
      return sendJson(res, 200, { ok: true });
    }
    const hb = p.match(/^\/api\/homework\/([A-Za-z0-9_-]{1,40})\/board$/);
    if (hb && m === 'POST') {
      const a = teacher();
      await readJson(req, 1024);
      return sendJson(res, 200, ensureHwRoom(a.id, hb[1]));
    }
    const mm = p.match(/^\/api\/members\/([A-Za-z0-9_-]{1,40})(?:\/([A-Za-z0-9_-]{1,40})(?:\/(reset))?)?$/);
    if (mm) {
      const a = teacher(), sid = mm[1];
      if (!getJournal(a.id).studentRec(sid)) throw mkErr('none', 'Курс не найден.');
      const members = auth.membersOf(a.id, sid), target = mm[2] ? members.find((x) => x.id === mm[2]) : null;
      if (!mm[2] && m === 'GET') return sendJson(res, 200, { members: members });
      if (mm[2] && !target) throw mkErr('none', 'Участник не найден.');
      if(mm[3]==='reset'&&m==='POST'){
        const account=auth.getById(target.id);
        if(account.m.length!==1||account.g||account.factor) throw mkErr('forbidden');
        const password=await auth.setPassword(target.id,null,x=>teacher()===a&&x.m.length===1&&x.m[0].t===a.id&&x.m[0].s===sid&&!x.factor&&!x.g);
        activity.event(target.id,'reset','accounts',target.id,null,null,a);
        activity.event(a.id,'reset','accounts',target.id,null,null,a);
        return sendJson(res,200,{password});
      }
      if (!mm[3] && m === 'DELETE') { auth.removeCourse(target.id, a.id, sid); activity.event(a.id,'remove','membership',target.id,null,null,a); return sendJson(res, 200, { ok: true }); }
      throw mkErr('none');
    }

    /* --- ученик и родитель: мои курсы --- */
    if (p === '/api/join' && m === 'POST') {
      const a = me();
      if (a.role === 'teacher') throw mkErr('forbidden', 'Учитель создаёт курсы, а не присоединяется к ним.');
      if (joinFail.count(a.id) > 10) throw mkErr('rate', 'Слишком много неверных кодов. Подождите 10 минут.');
      const b = await readJson(req, 1024), code = String(b.code || '').toUpperCase().replace(/[\s-]/g, '');
      if(me()!==a)throw mkErr('auth');
      const e = CODE_RE.test(code) ? codeIdx.get(code) : null;
      if (!e || !getJournal(e.t).studentRec(e.s)) { joinFail.hit(a.id); throw mkErr('none', 'Код не найден. Проверьте, что он введён правильно.'); }
      if (e.as !== a.role) throw mkErr('forbidden', e.as === 'student' ? 'Это код для ученика. Родителю нужен родительский код.' : 'Это код для родителя. Ученику нужен ученический код.');
      if (!a.m.some((x) => x.t === e.t && x.s === e.s)) {
        if (auth.membersOf(e.t, e.s).length >= 10) throw mkErr('full', 'В этом курсе уже слишком много участников.');
        auth.addCourse(a.id, e.t, e.s, e.as);activity.event(e.t,'join','membership',a.id,null,a,a);
      }
      const mem = a.m.find((x) => x.t === e.t && x.s === e.s);
      return sendJson(res, 200, { course: courseSummary(a, mem) });
    }
    if (p === '/api/my/courses' && m === 'GET') return sendJson(res, 200, { courses: myCourses(me()) });
    const cm = p.match(/^\/api\/my\/courses\/([A-Za-z0-9_-]{8,40}:[A-Za-z0-9_-]{1,40})(?:\/hw\/([A-Za-z0-9_-]{1,40})(\/board)?|\/(requests))?$/);
    if (cm) {
      const a = me(), mem = a.m.find((x) => x.t + ':' + x.s === cm[1]);
      if (!mem) throw mkErr('none', 'Курс не найден.');
      if (m === 'POST' && cm[4] === 'requests') {
        const b = await readJson(req, 2048), j = getJournal(mem.t);
        if(me()!==a||!a.m.includes(mem))throw mkErr('forbidden');
        const x = j.addRequestOf(j.studentRec(mem.s), mem.as, b, a);
        if (x.err) throw mkErr('invalid', x.err);
        return sendJson(res, 201, x.req);
      }
      if (m === 'DELETE' && !cm[2] && !cm[4]) {
        if (auth.removeCourse(a.id, mem.t, mem.s)) activity.event(mem.t,'leave','membership',a.id,a,null,a);
        return sendJson(res, 200, { ok: true });
      }
      if (m === 'POST' && cm[2] && cm[3]) {
        if (mem.as !== 'student') throw mkErr('forbidden', 'Доска задания доступна ученику.');
        await readJson(req, 1024);
        if(me()!==a||!a.m.includes(mem))throw mkErr('forbidden');
        const j = getJournal(mem.t), h = j.hwRec(cm[2]);
        if (!h || h.studentId !== mem.s) throw mkErr('none', 'Задание не найдено.');
        const rm2 = ensureHwRoom(mem.t, cm[2]);
        return sendJson(res, 200, { id: rm2.id, sk: rm2.sk });
      }
      if (m === 'POST' && cm[2]) {
        if (mem.as !== 'student') throw mkErr('forbidden', 'Родитель может только смотреть.');
        const b = await readJson(req, 1024), j = getJournal(mem.t);
        if(me()!==a||!a.m.includes(mem))throw mkErr('forbidden');
        const h = j.markHwOf(j.studentRec(mem.s), cm[2], b.status, a);
        if (!h) throw mkErr('none', 'Задание не найдено или уже проверено.');
        pushHwPerms(mem.t);
        return sendJson(res, 200, h);
      }
    }
    throw mkErr('none', 'Не найдено.');
  }

  function servePage(res, file, csp) {
    fs.readFile(path.join(PUBLIC, file), (err, buf) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': csp,
      });
      res.end(buf);
    });
  }
  // Only the deployment health probe may reach a candidate before commit.
  const pending=()=>fs.existsSync(path.join(DATA,'.activation-pending'));
  function handler(req, res) {
    if(pending()&&req.url!=='/health'){
      res.writeHead(503,{'Retry-After':'5'});res.end();return;
    }
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
    if(!originAllowed(req)) return sendJson(res,403,{error:'forbidden'});
    let u;
    try { u = new URL(req.url, 'http://localhost'); } catch (e) { res.writeHead(400); res.end(); return; }
    const p = u.pathname;
    if (/^\/(auth|api|admin)\//.test(p)) {
      if(p.indexOf('/admin/')!==0) cors(req,res);
      if(apiLimit.hit(clientIp(req))>600)return sendJson(res,429,{error:'rate'});
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
      route(req, res, u).catch((e) => {
        const code = e && e.code;
        if (STATUS[code]) sendJson(res, STATUS[code], { error: code, message: e.message }, code === 'toobig' && p!=='/api/photos');
        else { console.error('route failed'); sendJson(res, 500, { error: 'server', message: 'Ошибка сервера.' }); }
      });
      return;
    }
    /* страница ученика по ссылке без регистрации */
    const vm = p.match(/^\/v\/([A-Za-z0-9_-]{20,64})\/(data|hw\/([A-Za-z0-9_-]{1,40})(\/board)?)$/);
    if (vm) {
      const ip = clientIp(req);
      if (reqLimit.hit(ip) > 120 || failLimit.count(ip) > 20) { sendJson(res, 429, { error: 'rate' }); return; }
      const tid = vkIdx.get(vm[1]), j = tid ? getJournal(tid) : null;
      if (req.method === 'GET' && vm[2] === 'data') {
        const v = j && j.viewFor(vm[1]);
        if (!v) { failLimit.hit(ip); sendJson(res, 404, { error: 'none' }); return; }
        sendJson(res, 200, v);
        return;
      }
      /* ошибка внутри обработчика (например, лимит досок) должна стать ответом, а не необработанным отказом промиса, который роняет процесс */
      const vFail = (e) => {
        const code = e && e.code;
        if (!STATUS[code]) console.error('viewer failed');
        if (!res.headersSent) sendJson(res, STATUS[code] || 500, { error: STATUS[code] ? code : 'server', message: STATUS[code] ? e.message : 'Ошибка сервера.' }, code === 'toobig');
      };
      if (req.method === 'POST' && vm[3] && vm[4]) {
        readJson(req, 2000).then(() => {
          const stu = j && j.studentByKey(vm[1]), h = stu && j.hwRec(vm[3]);
          if (!h || h.studentId !== stu.id) { failLimit.hit(ip); sendJson(res, 404, { error: 'none' }); return; }
          const r2 = ensureHwRoom(tid, vm[3]);
          sendJson(res, 200, { id: r2.id, sk: r2.sk });
        }).catch(vFail);
        return;
      }
      if (req.method === 'POST' && vm[3]) {
        readJson(req, 2000).then((b) => {
          const h = j && j.markHw(vm[1], vm[3], b.status);
          if (!h) { failLimit.hit(ip); sendJson(res, 404, { error: 'none' }); return; }
          pushHwPerms(tid);
          sendJson(res, 200, h);
        }).catch(vFail);
        return;
      }
      res.writeHead(405); res.end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    if (p === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); return; }
    if (STATIC[p]) {
      fs.readFile(path.join(PUBLIC, STATIC[p]), (err, buf) => {
        if (err) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': p==='/palette.css'?'text/css; charset=utf-8':'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
        res.end(buf);
      });
      return;
    }
    if (/^\/s\/[A-Za-z0-9_-]{20,64}\/?$/.test(p)) {
      servePage(res, 'viewer.html', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      return;
    }
    if (/^\/r\/[A-Za-z0-9_-]{16,64}\/?$/.test(p)) {
      const host = /^[A-Za-z0-9.\-:\[\]]{1,255}$/.test(req.headers.host || '') ? req.headers.host : '';
      servePage(res, 'board.html', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' wss://" + host + ' ws://' + host + "; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Не найдено');
  }

  /* ---------- WebSocket ---------- */
  const server = http.createServer({requestTimeout:30000,headersTimeout:15000},handler);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  const sendTo = (c, msg) => { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(msg)); };
  const broadcast = (room, msg, except) => {
    const text = JSON.stringify(msg);
    room.clients.forEach((c) => { if (c !== except && c.ws.readyState === 1) c.ws.send(c.role==='reader'&&msg.t==='perm'?JSON.stringify({t:'perm',write:false}):text); });
  };
  const peersMsg = (room) => ({ t: 'peers', list: Array.from(room.clients).map((c) => ({ id: c.id, role: c.role })) });

  /* Что отправителю надо поправить у себя: сервер что-то не принял, и у клиента осталось то, чего на сервере нет
     (или осталась старая версия). Картинки идут без данных: сам рисунок у клиента уже есть. */
  function fixOf(room, ids, withBg) {
    const set = [], del = [];
    ids.forEach((id) => {
      const e = room.els.get(id);
      if (!e) del.push(id); else set.push(e.k === 'image' && !e.photo ? Object.assign({}, e, { src: '' }) : e);
    });
    const f = { set: set, del: del };
    if (withBg) f.bg = room.bg;
    return f;
  }
  /* Клиент нумерует каждое ops-сообщение (n) и пока не получит ack, считает свои объекты «в пути» и не даёт чужим правкам их затирать.
     Поэтому ack уходит на любое сообщение с номером: и принятое, и отклонённое, и упавшее с ошибкой. */
  function onOps(room, c, m) {
    const rejected = new Set(), over = new Set(); // over: отклонены только из-за нехватки места, клиент не должен терять свою копию
    const rej = (id) => { if (typeof id === 'string' && ID_RE.test(id) && rejected.size < 2000) rejected.add(id); };
    let fix = null, denied = false;
    try {
      if (c.role==='reader'||(c.role !== 'tutor' && !effWrite(room))) {
        denied = true;
        sendTo(c, { t: 'deny' });
        (Array.isArray(m.set) ? m.set : []).forEach((e) => rej(e && e.id));
        (Array.isArray(m.del) ? m.del : []).forEach(rej);
      } else {
        const set = [], del = [];
        let bg, noImg = false, noDraw = false;
        const sets = Array.isArray(m.set) ? m.set : [], dels = Array.isArray(m.del) ? m.del : [];
        sets.forEach((e, i) => {
          if (i >= MAX_SET) { rej(e && e.id); return; }
          let size = elSize(e);
          if (!size) { rej(e && e.id); return; }
          const old = room.els.get(e.id);
          if(old?.photo){
            if(c.role!=='tutor'||e.k!=='image'||e.photo!==old.photo||e.src||
               Math.abs(e.x)>1e6||Math.abs(e.y)>1e6||Math.abs(e.h-e.w*old.h/old.w)>1) { rej(e.id); return; }
            const moved={...old,x:e.x,y:e.y,w:e.w,h:e.h};
            room.els.set(e.id,moved); set.push(moved); return;
          }
          if(e.photo!==undefined||/^page_[a-f0-9]{24}$/.test(e.id)){rej(e.id);return;}
          if (!old && room.els.size >= MAX_ELS) { noDraw = true; over.add(e.id); rej(e.id); return; }
          let keep = e;
          if (e.k === 'image' && !e.src) {
            if (!old || old.k !== 'image' || !old.src) { rej(e.id); return; } // положение картинки, которой у нас нет
            keep = Object.assign({}, e, { src: old.src }); // пришло только положение
            size += old.src.length;
            if (size > MAX_IMG_EL_BYTES) { rej(e.id); return; }
          }
          if (!fits(room, keep, size)) { if (e.k === 'image') noImg = true; else noDraw = true; over.add(e.id); rej(e.id); return; }
          setEl(room, keep, size); set.push(e);
        });
        if (noImg) sendTo(c, { t: 'deny', why: 'img' });
        if (noDraw) sendTo(c, { t: 'deny', why: 'full' });
        dels.forEach((id, i) => {
          if (i >= MAX_DEL) { rej(id); return; }
          if(room.els.get(id)?.photo){rej(id);return;}
          if (typeof id === 'string' && delEl(room, id)) del.push(id);
        });
        if (typeof m.bg === 'string' && BGS.has(m.bg) && m.bg !== room.bg) { room.bg = m.bg; bg = m.bg; }
        if (set.length || del.length || bg) {
          persist(room);
          broadcast(room, { t: 'ops', set: set, del: del, bg: bg }, c);
        }
      }
      if (rejected.size || denied) fix = fixOf(room, Array.from(rejected), denied);
      if (over.size) fix.full = Array.from(over);
    } catch (e) {
      console.error('ops', e.message);
      const ids = [];
      (Array.isArray(m.set) ? m.set : []).forEach((x) => { if (x && typeof x.id === 'string') ids.push(x.id); });
      (Array.isArray(m.del) ? m.del : []).forEach((id) => { if (typeof id === 'string') ids.push(id); });
      fix = fixOf(room, ids.slice(0, 2000), true);
    } finally {
      if (typeof m.n === 'number') sendTo(c, fix ? { t: 'ack', n: m.n, fix: fix } : { t: 'ack', n: m.n });
    }
  }
  function onMessage(room, c, m) {
    switch (m.t) {
      case 'ops': onOps(room, c, m); break;
      case 'cur':
        if (typeof m.x === 'number' && typeof m.y === 'number' && isFinite(m.x) && isFinite(m.y)) broadcast(room, { t: 'cur', id: c.id, role: c.role, x: m.x, y: m.y }, c);
        break;
      case 'perm':
        if (c.role === 'tutor' && typeof m.write === 'boolean') { room.write = m.write; persist(room); room.eff = effWrite(room); broadcast(room, { t: 'perm', write: room.eff }); }
        break;
    }
  }
  function onConnect(ws, u) {
    const room = loadRoom(u.searchParams.get('room'));
    const key = u.searchParams.get('key') || '';
    const role = room ? (safeEq(key, room.tk) ? 'tutor' : safeEq(key, room.sk) ? 'student' : safeEq(key,readerKey(room))?'reader':null) : null;
    if (!role || (room.owner && !auth.getById(room.owner))) { ws.send(JSON.stringify({ t: 'error', code: 'auth' })); ws.close(4401, 'auth'); return; }
    if (room.clients.size >= MAX_CLIENTS) { ws.send(JSON.stringify({ t: 'error', code: 'full' })); ws.close(4429, 'full'); return; }
    if (room.evict) { clearTimeout(room.evict); room.evict = null; }
    const c = { ws: ws, id: ++room.seq, role: role, t0: 0, n: 0, alive: true };
    room.clients.add(c);
    ws.on('pong', () => { c.alive = true; });
    ws.on('message', (data, isBinary) => {
      if (isBinary || room.deleted || ws.readyState!==1) return;
      const now = Date.now();
      if (now - c.t0 > 1000) { c.t0 = now; c.n = 0; }
      if (++c.n > 150) { ws.close(1008, 'rate'); return; }
      let m;
      try { m = require('./storage').parse(data.toString('utf8')); } catch (e) { return; }
      if (!m || typeof m !== 'object') return;
      try { onMessage(room, c, m); } catch (e) { console.error('board message failed'); }
    });
    ws.on('close', () => {
      room.clients.delete(c);
      if (!room.deleted) broadcast(room, peersMsg(room));
      if (!room.clients.size && !room.deleted) {
        try { saveRoom(room); } catch (e) { console.error('room write failed'); persist(room); }
        idle(room);
      }
    });
    if(room.hw)refreshPages(room,getJournal(room.owner).hwRec(room.hw));
    room.eff = effWrite(room);
    sendTo(c, { t: 'hello', role: role, id: c.id, ack: 1, room: room.id, write: role!=='reader'&&room.eff, hw: !!room.hw, bg: room.bg, els: Array.from(room.els.values()) });
    broadcast(room, peersMsg(room));
  }
  server.on('upgrade', (req, socket, head) => {
    if(pending()){socket.destroy();return;}
    let u;
    try { u = new URL(req.url, 'http://localhost'); } catch (e) { socket.destroy(); return; }
    if (u.pathname !== '/ws'||!originAllowed(req,true)||reqLimit.hit(clientIp(req))>120) { socket.destroy(); return; }
    // с noServer событие connection само не возникает, а на нём держится проверка «жив ли клиент» (isAlive)
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
      try { onConnect(ws, u); } catch (e) { console.error('board connection failed'); ws.close(1011, 'server'); }
    });
  });
  const beat = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) { ws.terminate(); return; }
      ws.isAlive = false;
      try { ws.ping(); } catch (e) { /* ignore */ }
    });
  }, 30000);
  beat.unref();
  /* Сбой одного аккаунта или курса не должен оставлять без напоминаний остальных. Пишем в лог только начало сбоя, а не каждую минуту. */
  const failing=new Set();
  function attempt(what,fn){
    try{fn();failing.delete(what);}
    catch{if(!failing.has(what)){failing.add(what);console.error('reminders failed:',what);}}
  }
  function reminders(){
    if(pending())return;
    attempt('audit cleanup',()=>activity.sweep());
    for (const {id} of auth.listAccounts()) {
      const a=auth.getById(id);
      if(!a)continue;
      if(a.role!=='teacher'){
        for(const m of a.m)attempt(id+' '+m.t,()=>{
          const j=getJournal(m.t), student=j?.studentRec(m.s);
          if(student)activity.remind(a,m.t,j.viewOf(student));
        });
      }else if(journals.has(id))attempt(id,()=>{
        const {items}=journals.get(id)._st();
        activity.remind(a,id,{lessons:Object.values(items.lessons).map(x=>x.r),homework:Object.values(items.homework).map(x=>x.r)});
      });
    }
  }
  // Replay only after room management and all owner indexes are available.
  for(const journal of journals.values())journal.flush();
  function cleanPhotos(){
    for(const [tid,j] of journals){
      try{photos.sweep(tid,j._st().items.homework);}catch{console.error('photo cleanup failed');}
    }
  }
  function cleanup(){
    cleanPhotos();
    try{sweepOrphans();sweepArchive();}catch{console.error('board cleanup failed');}
  }
  cleanup();
  const cleanupTimer=setInterval(cleanup,86400000);cleanupTimer.unref();
  const reminderTimer=setInterval(reminders,60000);reminderTimer.unref();
  // Обработчик ошибок нужен и тем, кого не пустили на доску: без него один битый кадр роняет весь процесс.
  wss.on('connection', (ws) => { ws.on('error', () => {}); ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; }); });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port === undefined ? 8080 : opts.port, opts.host || '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        _t: { rooms, reminders, sweepArchive }, // для тестов
        close: () => new Promise((done) => {
          clearInterval(cleanupTimer);clearInterval(beat);clearInterval(reminderTimer);
          try { auth.flush(); journals.forEach((jj) => jj.flush()); } catch { console.error('pending writes at shutdown'); }
          rooms.forEach((r) => { if (r.timer) clearTimeout(r.timer); if (r.evict) clearTimeout(r.evict); try { saveRoom(r); } catch (e) { /* ignore */ } });
          wss.clients.forEach((ws) => ws.terminate());
          server.close(() => done());
          if (server.closeAllConnections) server.closeAllConnections();
        }),
      });
    });
  });
}

module.exports = { start: start };

if (require.main === module) {
  start({
    releaseDir:process.env.RELEASE_DIR,
    updateKey:process.env.RELEASE_PUBLIC_KEY?fs.readFileSync(process.env.RELEASE_PUBLIC_KEY,'utf8'):null,
    otpKey:Buffer.from(process.env.OTP_KEY||'','base64'),
    origins:(process.env.ALLOWED_ORIGINS||'').split(',').filter(Boolean),
    pushToken:process.env.EXPO_ACCESS_TOKEN,
    adminToken: process.env.ADMIN_TOKEN || '',
    port: process.env.PORT ? Number(process.env.PORT) : 8080,
    host: process.env.HOST || '127.0.0.1',
    dataDir: process.env.DATA_DIR || path.join(__dirname, 'data'),
    trustProxy: process.env.TRUST_PROXY === '1',
    teacherInvite: process.env.TEACHER_INVITE || '',
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  }).then((s) => {
    console.log('Сервер доски запущен на порту ' + s.port);
    const stop = () => s.close().then(() => process.exit(0));
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
  }).catch((e) => { console.error(e.message); process.exit(1); });
}
