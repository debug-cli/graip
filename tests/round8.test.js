'use strict';
// Round 8 behavior checks, run for real in VM contexts with stubs (no network, no JSDOM).
// R8-04: the retired Icon rail key. R8-05: Auto and Find best server. R8-06 / O2-01: switch keyboard.
// R8-03: the assistant orb follows the phone width.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const C = require('../assets/js/workspace-core.js');

// ---------------------------------------------------------------- R8-04: Icon rail

test('R8-04: the Icon rail key is no longer a default preference', () => {
  assert.equal(Object.prototype.hasOwnProperty.call(C.defaults, 'collapsed'), false);
});

test('R8-04: a stored Icon rail value is ignored on read and does not reset the other preferences', () => {
  const stored = JSON.stringify({ collapsed: true, theme: 'ocean', density: 60 });
  const prefs = C.parse(stored);
  assert.equal(prefs.theme, 'ocean', 'the other preferences survive');
  assert.equal(prefs.density, 60);
  assert.equal(Object.prototype.hasOwnProperty.call(prefs, 'collapsed'), false, 'the retired key is not carried');
});

test('R8-04: an import that carries the old key is accepted, not refused', () => {
  const imported = { collapsed: false, theme: 'forest' };
  assert.equal(C.validate(imported), true, 'the retired key is dropped before the check');
  assert.deepEqual(C.withoutRetired(imported), { theme: 'forest' });
});

test('R8-04: migrateRaw rewrites a stored old value once and leaves a clean value alone', () => {
  const migrated = C.migrateRaw(JSON.stringify({ collapsed: true, theme: 'ocean' }));
  assert.ok(migrated, 'a rewrite is returned');
  assert.equal(JSON.parse(migrated).collapsed, undefined, 'the old value is migrated away');
  assert.equal(JSON.parse(migrated).theme, 'ocean');
  assert.equal(C.migrateRaw(migrated), null, 'a second pass has nothing to do');
  assert.equal(C.migrateRaw('not json'), null, 'garbage is left for parse() to default');
});

test('R8-04: the settings importer ignores the retired key and keeps the other values', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'settings-io.js'), 'utf8');
  assert.ok(src.includes('withoutRetired'), 'the importer strips the retired key before it validates');
});

// ---------------------------------------------------------------- O2-01: switches open by keyboard

function switchHarness() {
  const listeners = {};
  const input = {
    attrs: {},
    checked: false,
    disabled: false,
    id: '',
    setAttribute(k, v) { this.attrs[k] = String(v); },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    // like a browser: the onchange property runs first, then the listeners
    dispatchEvent(event) { if (typeof this['on' + event.type] === 'function') this['on' + event.type](event); (listeners[event.type] || []).forEach((fn) => fn(event)); return true; },
  };
  const make = () => ({ children: [], attrs: {}, className: '', setAttribute(k, v) { this.attrs[k] = String(v); }, append(...n) { this.children.push(...n); } });
  const doc = {
    createElement: () => {
      const el = make();
      return el;
    },
  };
  // the first createElement is the label; the input is created by buildSwitch as the second one
  let count = 0;
  doc.createElement = (tag) => {
    count++;
    if (count === 2) return Object.assign(input, { tag });
    return Object.assign(make(), { tag });
  };
  return { doc, input, listeners };
}

test('O2-01: a switch built by the shared renderer has role/aria-checked and a labelled checkbox', () => {
  const h = switchHarness();
  const built = C.buildSwitch(h.doc, { id: 'x', label: 'Show clock', checked: true });
  assert.equal(built.input.checked, true);
  assert.equal(built.input.attrs['aria-label'], 'Show clock', 'the checkbox has an accessible name');
  assert.equal(built.label.className, 'switch', 'the switch markup uses the shared .switch class');
});

test('O2-01: Enter flips the switch and fires change, like Space does on a checkbox', () => {
  const h = switchHarness();
  const seen = [];
  C.buildSwitch(h.doc, { id: 'k', label: 'Keys', checked: false, onChange: (on) => seen.push(on) });
  let prevented = false;
  h.input.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() { prevented = true; } });
  assert.equal(h.input.checked, true, 'Enter turned it on');
  assert.equal(prevented, true, 'Enter does not also submit or scroll');
  assert.deepEqual(seen, [true]);
});

test('O2-01: Enter does nothing on a disabled switch, and other keys are ignored', () => {
  const h = switchHarness();
  C.buildSwitch(h.doc, { id: 'k', label: 'Keys', checked: false });
  h.input.disabled = true;
  h.input.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
  assert.equal(h.input.checked, false, 'a disabled switch stays put');
  h.input.disabled = false;
  h.input.dispatchEvent({ type: 'keydown', key: 'a', preventDefault() {} });
  assert.equal(h.input.checked, false, 'a letter key does not toggle');
});

test('O2-01: keyboard handling never logs the key itself (no keyboard event logging)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'workspace-core.js'), 'utf8');
  const start = src.indexOf('function buildSwitch');
  const end = src.indexOf('const api = ', start);
  const block = src.slice(start, end);
  assert.ok(block.length > 0, 'buildSwitch is in the shared module');
  assert.equal(/GraipLog|sendLog|console\.log/.test(block), false, 'the switch renderer does not log');
});

// ---------------------------------------------------------------- R8-05: Auto and Find best server

function loadWisp(options) {
  const opts = options || {};
  const source = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'wisp.js'), 'utf8');
  const store = Object.assign({}, opts.storage || {});
  const logged = [];
  const outcomes = opts.outcomes || {};
  const sockets = [];
  // Sockets still waiting for an answer, and the most that were waiting at once.
  let pending = 0;
  let peakPending = 0;
  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.binaryType = '';
      sockets.push(url);
      pending++;
      peakPending = Math.max(peakPending, pending);
      const plan = outcomes[url] || { answer: false };
      const delay = plan.ms === undefined ? 5 : plan.ms;
      setTimeout(() => {
        if (plan.answer) {
          this.readyState = 1;
          // a Wisp v1 CONTINUE frame: type 0x03, stream 0, then a 4-byte payload (9 bytes in all)
          if (this.onmessage) this.onmessage({ data: new Uint8Array([3, 0, 0, 0, 0, 0, 0, 0, 0]).buffer });
        } else {
          this.readyState = 3;
          if (this.onclose) this.onclose({ code: 1006 });
        }
        pending--;
      }, delay);
    }
    close() { this.readyState = 3; }
  }
  const ctx = {
    console,
    setTimeout, clearTimeout,
    WebSocket: FakeSocket,
    URL,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    dispatchEvent() { return true; },
    location: { host: 'graip.example', protocol: 'https:' },
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    GraipLog: {
      info: (cat, msg, data) => logged.push({ level: 'info', cat, msg, data }),
      warn: (cat, msg, data) => logged.push({ level: 'warn', cat, msg, data }),
      debug: (cat, msg, data) => logged.push({ level: 'debug', cat, msg, data }),
      error: (cat, msg, data) => logged.push({ level: 'error', cat, msg, data }),
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return { W: ctx.GraipWisp, store, logged, sockets, ctx, peakPending: () => peakPending };
}

test('R8-05: Auto is a selection id, not a server, and it is not one of the presets', () => {
  const { W } = loadWisp();
  assert.equal(W.AUTO_ID, 'Auto');
  assert.equal(W.PRESETS.some((p) => p.id === W.AUTO_ID), false, 'Auto never reaches the server list');
  assert.equal(W.PRESETS.some((p) => p.url === W.AUTO_ID), false);
});

test('R8-05: with no answer yet, Auto resolves to the default server, never to the word Auto', () => {
  const { W } = loadWisp({ storage: { graip_wispUrlSelected: 'Auto' } });
  assert.equal(W.getConfiguredUrl(), W.DEFAULT_URL);
  assert.notEqual(W.getConfiguredUrl(), 'Auto');
});

test('R8-05: probeFastest keeps the fastest reachable server and counts what was probed', async () => {
  const urls = ['wss://slow.example/wisp/', 'wss://fast.example/wisp/', 'wss://dead.example/wisp/'];
  const { W } = loadWisp({
    outcomes: {
      'wss://slow.example/wisp/': { answer: true, ms: 60 },
      'wss://fast.example/wisp/': { answer: true, ms: 5 },
      'wss://dead.example/wisp/': { answer: false, ms: 5 },
    },
  });
  const result = await W.probeFastest(urls, { concurrency: 3, timeoutMs: 500, maxWaitMs: 2000 });
  assert.equal(result.best.url, 'wss://fast.example/wisp/', 'the fastest reachable one wins');
  assert.equal(result.probed, 3, 'every server was probed');
  assert.equal(result.reachable, 2);
});

test('R8-05: probeFastest keeps the concurrency bounded', async () => {
  const urls = Array.from({ length: 12 }, (_, i) => `wss://s${i}.example/wisp/`);
  const outcomes = {};
  urls.forEach((u) => { outcomes[u] = { answer: false, ms: 20 }; });
  const { W, sockets, peakPending } = loadWisp({ outcomes });
  await W.probeFastest(urls, { concurrency: 4, timeoutMs: 500, maxWaitMs: 4000 });
  // R10-31: measured at the socket, so the count is the real number of probes waiting at once.
  assert.ok(peakPending() <= 4, `at most 4 sockets waiting at once (saw ${peakPending()})`);
  assert.ok(peakPending() > 1, 'the probes do run in parallel');
  assert.equal(sockets.length, 12, 'every server was tried');
});

test('R8-05: probeFastest stops at the budget and does not wait for slow servers beyond it', async () => {
  const { W } = loadWisp({
    outcomes: { 'wss://hang.example/wisp/': { answer: true, ms: 5000 } },
  });
  const started = Date.now();
  const result = await W.probeFastest(['wss://hang.example/wisp/'], { concurrency: 1, timeoutMs: 6000, maxWaitMs: 150 });
  assert.ok(Date.now() - started < 1000, 'the budget bounds the wait');
  assert.equal(result.best, null, 'a probe still running at the deadline is not counted');
});

test('R8-05: findBestServer saves the fastest server and logs the host, never a URL with a query', async () => {
  // the candidate list is fixed by PRESETS, so take it from a seed instance first
  const seed = loadWisp({ storage: {} });
  const candidates = seed.W.candidateList({});
  const fast = candidates[0];
  const outcomes = {};
  candidates.forEach((u, i) => { outcomes[u] = { answer: true, ms: 5 + i * 3 }; });
  const built = loadWisp({ storage: { graip_wispUrlSelected: 'Auto' }, outcomes });
  const best = await built.W.findBestServer({ source: 'button' });
  assert.ok(best, 'a server was chosen');
  assert.equal(best.url, fast, 'the fastest reachable server is chosen');
  assert.equal(built.store.graip_wispUrl, fast, 'the chosen server is saved as the active endpoint');
  const entry = built.logged.find((e) => e.msg === 'best server chosen');
  assert.ok(entry, 'the chosen server is logged');
  assert.equal(entry.data.host, new URL(fast).host, 'the log has the host');
  assert.equal(JSON.stringify(built.logged).includes('?'), false, 'no query string appears in any log entry');
});

test('R8-05: findBestServer with nothing answering keeps the saved choice', async () => {
  const { W, store, logged } = loadWisp({
    storage: { graip_wispUrlSelected: 'Mercury', graip_wispUrl: 'wss://wisp.mercurywork.shop/' },
    outcomes: {},
  });
  const result = await W.findBestServer({ source: 'button' });
  assert.equal(result, null);
  assert.equal(store.graip_wispUrlSelected, 'Mercury', 'the saved preset is kept');
  assert.equal(store.graip_wispUrl, 'wss://wisp.mercurywork.shop/', 'the active endpoint is kept');
  assert.ok(logged.some((e) => e.msg === 'best server search found no server'), 'the failure is logged');
});

test('R8-05: getWorkingWispServer under Auto probes once on load and uses the fastest', async () => {
  const seed = loadWisp({ storage: {} });
  const candidates = seed.W.candidateList({});
  const outcomes = {};
  candidates.forEach((u, i) => { outcomes[u] = { answer: true, ms: 5 + i * 2 }; });
  const { W, sockets } = loadWisp({ storage: { graip_wispUrlSelected: 'Auto' }, outcomes });
  const server = await W.getWorkingWispServer({});
  assert.equal(server.url, candidates[0], 'the fastest server is used');
  const first = sockets.length;
  assert.ok(first >= candidates.length, 'every server was probed on the load');
});

test('R8-05: the Find best server and Auto code paths log clicks and hosts, not query URLs', () => {
  const settings = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'settings.js'), 'utf8');
  assert.ok(settings.includes('find best server clicked'), 'the click is logged');
  assert.ok(settings.includes('GraipWisp.hostOf(best.url)'), 'the status shows the host');
  const dropdown = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'dropdown.js'), 'utf8');
  assert.ok(dropdown.includes('GraipWisp.AUTO_ID'), 'the Auto entry is wired into the list');
});

test('R8-05: Find best server is a button in Settings, labelled and logged by its own label', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.includes('onclick="findBestWispServer()"'));
  assert.ok(html.includes('data-log-label="find best server"'));
  assert.ok(html.includes('>Find best server</button>'));
});

// ---------------------------------------------------------------- R8-03: the orb is phone-tier only

test('R8-03: the orb script does nothing above the phone width', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'cursor.js'), 'utf8');
  assert.ok(src.includes('function phoneTier'), 'a phone-tier test exists');
  assert.ok(src.includes('(max-width: 640px)'), 'it follows the phone breakpoint used by mobile.css');
  assert.ok(/function cursor\(\) \{\s*\/\/ R8-03[^\n]*\n\s*if \(!phoneTier\(\)\) return;/.test(src), 'cursor() returns early above the phone width');
});

test('R8-03: the orb is hidden by CSS above the phone width, and only there', () => {
  // workspace.css is loaded on the home page; mobile.css is not, so the rule lives in workspace.css
  const css = fs.readFileSync(path.join(__dirname, '..', 'assets', 'css', 'workspace.css'), 'utf8');
  assert.ok(css.includes('@media (min-width: 641px)'), 'a desktop rule exists');
  const block = css.slice(css.indexOf('@media (min-width: 641px)'));
  assert.ok(block.includes('#cursor-thank-you-zxs'), 'the orb is the element hidden');
  assert.ok(/display:\s*none\s*!important/.test(block), 'it is removed from view, not just faded');
});

// R10-21: a server picked with the Find best server button is the saved choice, as in Settings.
// Auto (source "auto") only uses the fastest server for this load, so it does not change the choice.
test('R10-21: Find best server saves its pick as the configured choice; the Auto path does not', async () => {
  const outcomes = { 'wss://definitelyscience.com/wisp/': { answer: true, ms: 5 } };
  const { W, store } = loadWisp({ outcomes });
  const best = await W.findBestServer({ source: 'button', timeoutMs: 500, maxWaitMs: 2000 });
  assert.ok(best, 'a server answered');
  assert.equal(store.graip_wispUrlSelected, 'Definitely Science 1', 'the picked preset is the configured choice');
  assert.equal(store.graip_wispUrl, best.url, 'and it is the active endpoint');

  const other = loadWisp({ outcomes });
  await other.W.findBestServer({ source: 'auto', timeoutMs: 500, maxWaitMs: 2000 });
  assert.equal(other.store.graip_wispUrlSelected, undefined, 'an automatic pick does not change the saved choice');
});
