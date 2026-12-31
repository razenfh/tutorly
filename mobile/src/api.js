// Работа с сервером. Не зависит от React, поэтому легко проверяется отдельно.
import { tr } from './tr';
export function normServer(v) {
  let s = String(v || '').trim().replace(/\/+$/, '');
  if (!s) throw mkErr('input', tr('net.enterServer'));
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch (e) { throw mkErr('input', tr('net.badServer')); }
  if (u.username||u.password||u.search||u.hash||u.protocol !== 'https:' && !(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname))) throw mkErr('input', tr('net.httpsStart'));
  return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
}
export function mkErr(code, msg) { return Object.assign(new Error(msg), { code: code }); }

/* Ответ браузера: tutorly://auth/google?code=...&state=... Чужие и устаревшие ссылки не подходят по state. */
export function googleCode(url, state) {
  const m = /^tutorly:\/\/auth\/google\/?\?([^#]*)/.exec(String(url || ''));
  if (!m) return '';
  const q = {};
  m[1].split('&').forEach((p) => { const i = p.indexOf('='); if (i > 0) q[p.slice(0, i)] = p.slice(i + 1); });
  return state && q.state === state && /^[\w-]{43}$/.test(q.code || '') ? q.code : '';
}

export function createApi(env) {
  // env: { getAcct(), onExpired(), fetch? }
    const f = env.fetch || ((...a) => fetch(...a));
  async function call(method, path, body, opt) {
    opt = opt || {};
    const a = env.getAcct();
    const server = opt.server || (a && a.server);
    const token = opt.token !== undefined ? opt.token : (a && a.token);
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),20000);
    let r;
    try {
      r = await f(server + path, { method: method,signal:controller.signal,headers: Object.assign({ 'X-Client':'mobile', 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) { throw mkErr('net', tr('net.noServer')); }
    finally{clearTimeout(timeout)}
    let j = {};
    try { j = await r.json(); } catch (e) { /* пусто */ }
    if (!r.ok) {
      if (r.status === 401 && j.error==='auth' && token && token===env.getAcct()?.token && !opt.noExpire) { env.onExpired(); throw mkErr('expired', tr('net.sessionEnded')); }
      throw mkErr(j.error || 'http', (j.key && tr(j.key, undefined, '')) || j.message || tr('net.serverErr', { code: r.status }));
    }
    return j;
  }
  const toAcct = (server, j) => ({ server: server, token: j.token, id: j.account.id, role: j.account.role, name: j.account.name, login: j.account.login });
  return {
    normServer: normServer,
    async register(server, o) { server = normServer(server); return toAcct(server, await call('POST', '/auth/register', o, { server: server, token: '' })); },
    async login(server, login, password, code) {
      server = normServer(server);
      const j = await call('POST', '/auth/login', { login, password, code }, { server: server, token: '' });
      return Object.assign(toAcct(server, j), j.temporary === true ? { temporary: true } : {});
    },
    /* вход через Google: одноразовый код из браузера вместе с verifier меняется на сессию */
    async googleToken(server, code, verifier) {
      server = normServer(server);
      const j = await call('POST', '/auth/google/token', { code, verifier }, { server: server, token: '' });
      return Object.assign(toAcct(server, j), { fresh: !!j.fresh });
    },
    logout: (a) => call('POST', '/auth/logout', undefined, { noExpire: true, server: a && a.server, token: a ? a.token : undefined }).catch(() => {}),
    changePassword: (oldPw, newPw) => call('POST', '/auth/password', { old: oldPw, new: newPw }),
    profile: () => call('GET', '/api/profile'),
    saveAvatar: (image) => call('POST', '/api/avatar', { image: image }),
    removeAvatar: () => call('DELETE', '/api/avatar'),
    saveProfile: (name, profile) => call('POST', '/api/profile', { name: name, profile: profile }),
    async courses() { return (await call('GET', '/api/my/courses')).courses || []; },
    async join(code) { return (await call('POST', '/api/join', { code: code })).course; },
    leave: (cid) => call('DELETE', '/api/my/courses/' + cid),
    hwBoard: (cid, id) => call('POST', '/api/my/courses/' + cid + '/hw/' + id + '/board', {}),
    teacherHwBoard: (id) => call('POST', '/api/homework/' + id + '/board', {}),
    setHw: (cid, id, status) => call('POST', '/api/my/courses/' + cid + '/hw/' + id, { status: status }),
    call: call,
    sync: (body,owner) => {
      const a=env.getAcct();
      if(!a || a.token!==owner.token) throw mkErr('expired',tr('net.sessionEnded'));
      return call('POST','/api/sync',body);
    },
    createRoom: () => call('POST', '/api/rooms'),
    deleteRoom: (id) => call('DELETE', '/api/rooms/' + id).catch(() => {}),
    members: (sid) => call('GET', '/api/members/' + sid).then((j) => j.members || []),
    resetMember: (sid, aid) => call('POST', '/api/members/' + sid + '/' + aid + '/reset').then((j) => j.password),
    removeMember: (sid, aid) => call('DELETE', '/api/members/' + sid + '/' + aid),
    requestMove: (cid, o) => call('POST', '/api/my/courses/' + cid + '/requests', o),
  };
}
