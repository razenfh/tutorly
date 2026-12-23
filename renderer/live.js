(function () {
'use strict';
/* Соединение доски с сервером: переподключение, передача сообщений в Board. */
function wsUrl(server) {
  const u = new URL(server);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = u.pathname.replace(/\/+$/, '') + '/ws';
  u.search = ''; u.hash = '';
  return u;
}
window.Live = {
  start: function (o) {
    const board = o.board;
    let ws = null, stopped = false, tries = 0, timer = 0, deadline = 0, up = false;
    const status = (s, detail = '') => {
      try { board.liveStatus(s, detail); } catch (e) { /* ignore */ }
      if (o.onState) o.onState(s);
    };
    function closeSocket(w) {
      if (w) { try { w.close(); } catch (e) { /* ignore */ } }
    }
    function detach() {
      clearTimeout(deadline); deadline = 0;
      const w = ws; ws = null;
      if (up) { up = false; try { board.disconnect(); } catch (e) { /* ignore */ } }
      return w;
    }
    function retry(detail) {
      if (stopped) return;
      clearTimeout(timer);
      status('offline', detail);
      tries++;
      timer = setTimeout(connect, Math.min(15000, 500 * Math.pow(2, Math.min(tries, 5)))*(0.5+Math.random()/2));
    }
    function terminal(s, detail) {
      stopped = true;
      clearTimeout(timer);
      closeSocket(detach());
      status(s, detail);
    }
    function fail(mine, detail) {
      if (stopped || ws !== mine) return;
      closeSocket(detach());
      retry(detail);
    }
    function connect() {
      if (stopped) return;
      timer = 0;
      status('connecting');
      let u;
      try { u = wsUrl(o.server); } catch (e) { terminal('denied', 'Invalid server URL'); return; }
      u.searchParams.set('room', o.room);
      u.searchParams.set('key', o.key);
      let mine;
      try { mine = ws = new WebSocket(u.toString()); } catch (e) { retry('WebSocket initialization failed'); return; }
      // Opening a transport is not a successful room connection. Require hello
      // and keep the retry backoff if the server never acknowledges the room.
      deadline = setTimeout(() => fail(mine, 'WebSocket handshake timed out'), 15000);
      mine.onopen = () => {
        if (stopped || ws !== mine) return;
        up = true;
        board.connect((m) => { if (ws === mine && mine.readyState === 1) mine.send(JSON.stringify(m)); }, async id => {
          const response=await fetch(o.server+'/api/rooms/'+encodeURIComponent(o.room)+'/photos/'+id,{
            headers:{Authorization:'Bearer '+o.key},redirect:'error',signal:AbortSignal.timeout(30000)
          });
          if(!response.ok)throw Error('photo');
          return response.blob();
        });
      };
      mine.onmessage = (ev) => {
        if (stopped || ws !== mine) return;
        let m;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (!m || typeof m !== 'object') return;
        // A reverse proxy can lose the close frame. Respect explicit room
        // errors immediately instead of reporting an endless network retry.
        if (m.t === 'error' && ['auth', 'full', 'deleted'].includes(m.code)) {
          terminal(m.code === 'full' ? 'full' : 'denied', 'Room: '+m.code);
          return;
        }
        if (m.t === 'hello') {
          clearTimeout(deadline); deadline = 0; tries = 0;
        }
        board.receive(m);
      };
      mine.onclose = (ev) => {
        if (ws !== mine || stopped) return;
        if (ev.code === 4401 || ev.code === 4404 || ev.code === 4429) {
          terminal(ev.code === 4429 ? 'full' : 'denied', 'WebSocket '+ev.code);
          return;
        }
        fail(mine, 'WebSocket '+ev.code);
      };
      // Browsers normally follow an error with close, but a stalled handshake
      // also has the deadline above. Never log the URL: it contains a room key.
      mine.onerror = () => {};
    }
    connect();
    return {
      stop: function () {
        stopped = true; clearTimeout(timer);
        closeSocket(detach());
        status('');
      },
    };
  },
};
})();
