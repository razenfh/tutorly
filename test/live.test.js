'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'renderer/live.js'), 'utf8');
function fixture() {
  let count = 0;
  const timers = new Map(), sockets = [], statuses = [], received = [];
  let disconnects = 0;
  class Socket {
    constructor(url) { this.url = url; this.readyState = 0; sockets.push(this); }
    open() { this.readyState = 1; this.onopen(); }
    message(data) { this.onmessage({ data: JSON.stringify(data) }); }
    drop(code) { this.readyState = 3; this.onclose({ code }); }
    close() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
  }
  const window = {};
  vm.runInNewContext(source, {
    window, URL, WebSocket: Socket, Math: { pow: Math.pow, min: Math.min, random: () => 1 },
    setTimeout: (fn, delay) => { timers.set(++count, { fn, delay }); return count; },
    clearTimeout: id => timers.delete(id),
  });
  const handle = window.Live.start({
    server: 'https://example.com', room: 'room', key: 'secret',
    board: {
      liveStatus: (s, d) => statuses.push([s, d]), connect: () => {},
      disconnect: () => disconnects++, receive: m => received.push(m),
    },
  });
  function run(delay) {
    const entry = Array.from(timers.entries()).find(([, t]) => t.delay === delay);
    assert.ok(entry, 'expected timer '+delay);
    timers.delete(entry[0]); entry[1].fn();
  }
  return { sockets, statuses, timers, received, handle, run, disconnects: () => disconnects };
}
test('transport that never completes room handshake times out and retries with backoff', () => {
  const f = fixture();
  assert.equal(new URL(f.sockets[0].url).protocol, 'wss:');
  f.run(15000);
  assert.deepEqual(f.statuses.at(-1), ['offline', 'WebSocket handshake timed out']);
  f.run(1000);
  f.sockets[1].open();
  f.run(15000);
  assert.equal(f.disconnects(), 1);
  f.run(2000);
  f.sockets[2].open();
  f.sockets[2].message({ t: 'hello' });
  assert.equal(f.timers.size, 0);
  assert.equal(f.received[0].t, 'hello');
  f.sockets[2].drop(1006);
  assert.deepEqual(f.statuses.at(-1), ['offline', 'WebSocket 1006']);
  f.run(1000);
  f.handle.stop();
  assert.equal(f.timers.size, 0);
});
test('explicit room denial is terminal even if the close frame is lost', () => {
  for (const [code, state] of [['auth', 'denied'], ['deleted', 'denied'], ['full', 'full']]) {
    const f = fixture();
    const s = f.sockets[0]; s.open();
    s.message({ t: 'error', code });
    s.drop(1006);
    assert.deepEqual(f.statuses.at(-1), [state, 'Room: '+code]);
    assert.equal(f.timers.size, 0);
    assert.equal(f.disconnects(), 1);
  }
});
test('a stopped or obsolete socket cannot restart connection or deliver stale data', () => {
  const f = fixture(), s = f.sockets[0];
  s.open(); s.drop(1006);
  f.run(1000);
  s.message({ t: 'hello' }); s.drop(1006);
  assert.equal(f.received.length, 0);
  f.handle.stop();
  f.sockets[1].message({ t: 'hello' });
  assert.equal(f.received.length, 0);
  assert.equal(f.timers.size, 0);
});
test('student web transport is identical to desktop transport', () => {
  assert.equal(fs.readFileSync(path.join(root, 'server/public/live.js'), 'utf8'), source);
});
