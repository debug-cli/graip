'use strict';
// CR-01: the fallback pool keeps probing long enough to reach the answered tier.
// Every socket here stays silent, so each probe times out; a fake clock drives the timers.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function silentPoolHarness() {
  const values = new Map();
  const sockets = [];
  let now = 0;
  let seq = 0;
  const timers = [];
  const localStorage = {
    getItem: (k) => (values.has(k) ? values.get(k) : null),
    setItem: (k, v) => values.set(k, String(v)),
  };
  class SilentWebSocket {
    constructor(url) { this.url = url; this.readyState = 0; sockets.push(url); }
    close() { this.readyState = 3; }
  }
  const window = { localStorage };
  const context = {
    window,
    URL,
    Set,
    Promise,
    Date: { now: () => now },
    CustomEvent: class { constructor(type, o) { this.type = type; this.detail = o && o.detail; } },
    WebSocket: SilentWebSocket,
    setTimeout: (fn, ms) => { timers.push({ id: ++seq, at: now + (ms || 0), fn, live: true }); return seq; },
    clearTimeout: (id) => { const t = timers.find((x) => x.id === id); if (t) t.live = false; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'wisp.js'), 'utf8'), context, { filename: 'assets/js/wisp.js' });
  return { wisp: window.GraipWisp, sockets, clock: () => now, timers, advanceOne() {
    const next = timers.filter((t) => t.live).sort((a, b) => a.at - b.at || a.id - b.id)[0];
    if (!next) return false;
    next.live = false;
    now = Math.max(now, next.at);
    next.fn();
    return true;
  } };
}

test('CR-01: with every probe timing out, the pool starts at least 32 candidates before it gives up', async () => {
  const h = silentPoolHarness();
  let outcome = null;
  h.wisp.configureTransport({ setTransport: async () => {} }, {}).then(
    (url) => { outcome = { url }; },
    (error) => { outcome = { error }; }
  );
  for (let guard = 0; guard < 100000 && !outcome; guard++) {
    await new Promise((resolve) => setImmediate(resolve));  // let settled promises run
    if (!h.advanceOne()) break;
  }
  assert.ok(outcome && outcome.error, 'the pool gives up with an error');
  assert.equal(outcome.error.code, 'NO_WISP_SERVER');
  assert.ok(h.sockets.length >= 32, `started ${h.sockets.length} candidates, need at least 32`);
  assert.ok(h.clock() <= 22000, `gave up at ${h.clock()} ms, inside the 20 s pool budget plus the 1.5 s preferred probe`);
  assert.equal(new Set(h.sockets).size, h.sockets.length, 'no candidate is probed twice');
});
