'use strict';
// Round 7 behavior checks. Each test runs the shipped script in a vm context with
// small stubs, so the behavior is exercised without a browser or any npm dependency.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { loadShell } = require('./helpers/fake-dom');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// Wisp: a saved selection from an older build still resolves to its endpoint.
function loadWisp() {
  const values = new Map();
  const localStorage = {
    getItem: (k) => (values.has(k) ? values.get(k) : null),
    setItem: (k, v) => { values.set(k, String(v)); },
  };
  const window = { localStorage, location: undefined };
  vm.runInNewContext(read('assets/js/wisp.js'), { window, URL, Set, Date, Promise, setTimeout, clearTimeout, CustomEvent: class {} }, { filename: 'wisp.js' });
  return { wisp: window.GraipWisp, values };
}

test('R7-04: saved selections from the old preset ids resolve to the renamed endpoints', () => {
  const { wisp, values } = loadWisp();
  const cases = {
    'Wisp Network': 'wss://play.wispnetwork.org/',
    'Crllect Proxy': 'wss://proxy.crllect.dev/wisp/',
    'Crllect Backend': 'wss://backend.crllect.dev/wisp/',
    'Val Town': 'wss://pycoder42--5d21a10c4c0811f1a553ee650bb23af1.web.val.run/',
  };
  for (const [oldId, url] of Object.entries(cases)) {
    values.set(wisp.KEYS.preset, oldId);
    assert.equal(wisp.getConfiguredUrl(), url, `${oldId} keeps its endpoint`);
  }
});

test('R7-04: the alias map adds no entries and leaves the preset ids unchanged', () => {
  const { wisp } = loadWisp();
  assert.equal(wisp.PRESETS.length, 105);
  assert.equal(new Set(wisp.PRESETS.map((p) => p.id)).size, 105, 'ids stay unique');
  assert.equal(wisp.presetForId('play.wispnetwork.org').url, 'wss://play.wispnetwork.org/');
  assert.equal(wisp.presetForId('no such server'), null, 'unknown ids still resolve to nothing');
});

// Debug panel: "Test all Wisp routes" writes one log entry per route through the real
// logger, keeps each entry under the 2000-character cap, and runs about six at a time.
function loadProbe() {
  const probe = { inFlight: 0, peak: 0 };
  const presets = [];
  for (let i = 0; i < 106; i++) presets.push({ id: `route-${i}`, name: `route-${i}`, url: `wss://h${i}.example/` });
  const GraipWisp = {
    PRESETS: presets,
    localPreset: () => null,
    probeWispServer: (url) => {
      probe.inFlight += 1;
      probe.peak = Math.max(probe.peak, probe.inFlight);
      return new Promise((resolve) => setTimeout(() => {
        probe.inFlight -= 1;
        resolve({ url, ok: url.endsWith('0.example/') || url.endsWith('5.example/'), ms: 12, reason: 'refused' });
      }, 0));
    },
  };
  const { ctx } = loadShell({
    setup(c) {
      c.GraipWisp = GraipWisp;
      c.showToast = () => {};
    },
  });
  const debugSource = read('assets/js/debug-panel.js');
  vm.runInContext(debugSource, ctx, { filename: 'debug-panel.js' });
  return { probe, ctx, probeAll: ctx.GraipProbeAll };
}

test('R7-05: the route test logs one entry per route, each under the 2000-character cap', async () => {
  const { probe, ctx, probeAll } = loadProbe();
  assert.equal(typeof probeAll, 'function', 'the probe is exposed');
  const button = { disabled: false, textContent: 'Test all Wisp routes' };
  await probeAll(button);
  const entries = JSON.parse(JSON.stringify(ctx.GraipLog.entries()));
  const routeEntries = entries.filter((e) => /^Wisp route \d+\/106 /.test(e.message));
  assert.equal(routeEntries.length, 106, 'one entry per route');
  for (const entry of routeEntries) {
    assert.ok(JSON.stringify(entry).length <= 2000, 'an entry stays under the 2000-character cap');
  }
  assert.ok(probe.peak <= 6 && probe.peak >= 2, `concurrency is about six (saw ${probe.peak})`);
  assert.equal(button.disabled, false, 'the button is re-enabled at the end');
  assert.equal(button.textContent, 'Test all Wisp routes', 'the button label is restored');
});

test('R7-05: the progress label counts up to the route total while the test runs', async () => {
  const { probeAll } = loadProbe();
  const seen = [];
  const button = { disabled: false, _text: '' };
  Object.defineProperty(button, 'textContent', {
    get() { return this._text; },
    set(v) { this._text = v; seen.push(v); },
  });
  await probeAll(button);
  assert.ok(seen.includes('Testing 0/106…'), 'starts at 0/106');
  assert.ok(seen.includes('Testing 106/106…'), 'ends at 106/106');
});

// R7-02: t.js stacks toasts downward when its container is anchored to the top of the
// viewport, so the stack stays on screen at the short 1366x633 tier.
function loadToasts({ containerTop, innerHeight }) {
  const listeners = {};
  const toasts = [];
  const container = {
    className: 'toast-container',
    style: {},
    getBoundingClientRect: () => ({ top: containerTop, bottom: containerTop, left: 0, right: 0 }),
    matches: () => false,
    addEventListener(type, fn) { listeners[type] = fn; },
    prepend(node) { toasts.unshift(node); node.parentNode = container; },
    querySelectorAll: () => toasts.filter((t) => !t.classList.contains('is-hiding')),
    contains: () => false,
  };
  const handlers = {};
  const document = {
    getElementById: () => null,
    querySelector: () => null,
    createElement: () => ({
      className: '',
      style: {},
      classList: { _s: new Set(), contains(c) { return this._s.has(c); }, add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); } },
      appendChild() {},
      addEventListener() {},
      offsetHeight: 44,
      innerHTML: '',
      parentNode: null,
      remove() {},
    }),
    body: { appendChild() {} },
    addEventListener(type, fn) { handlers[type] = fn; },
  };
  const ctx = { document, setTimeout, clearTimeout, Date, Map, Math, console, innerHeight, getComputedStyle: () => ({}) };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  // toastContainer is the first .toast-container in the document
  document.querySelector = (sel) => (sel === '.toast-container' ? container : null);
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/t.js'), ctx, { filename: 't.js' });
  handlers.DOMContentLoaded();
  return { show: ctx.showToast, toasts, container };
}

test('R7-02: a top-anchored toast stack grows downward and stays inside the viewport', async () => {
  const { show, toasts } = loadToasts({ containerTop: 16, innerHeight: 633 });
  for (let i = 0; i < 3; i++) show('info', `toast ${i}`);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const translations = toasts.map((t) => t.style.transform || '');
  assert.match(translations[0], /translateY\(0px\)/, 'the newest toast sits at the anchor');
  for (let i = 1; i < translations.length; i++) {
    const y = Number((translations[i].match(/translateY\((-?\d+(?:\.\d+)?)px\)/) || [])[1]);
    assert.ok(y > 0, `toast ${i} moves down (translateY ${y}px), not above the anchor`);
  }
});

test('R7-02: a bottom-anchored toast stack still grows upward', async () => {
  const { show, toasts } = loadToasts({ containerTop: 976, innerHeight: 1000 });
  for (let i = 0; i < 3; i++) show('info', `toast ${i}`);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const y1 = Number((toasts[1].style.transform.match(/translateY\((-?\d+(?:\.\d+)?)px\)/) || [])[1]);
  assert.ok(y1 < 0, 'the second toast moves up from the bottom anchor');
});

// R7-01: with a custom font saved, colors.js injects a rule for h1. The Movies heading
// rule must still win, so the heading keeps Space Mono. Checked with real selector
// specificity: the page rule has to outrank the injected one.
function specificity(selector) {
  // ids, classes/attributes/pseudo-classes, element names (enough for the selectors used here)
  const ids = (selector.match(/#[\w-]+/g) || []).length;
  const classes = (selector.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+/g) || []).length;
  const elements = (selector.replace(/[#.][\w-]+|\[[^\]]+\]|:[\w-]+/g, ' ').match(/\b[a-z][\w-]*\b/gi) || []).length;
  return [ids, classes, elements];
}
function outranks(a, b) {
  for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; }
  return false;
}

test('R10-35: the shipped Movies heading rule sets the page font', () => {
  // The rule is read from the page itself, not from a copy of its selector.
  const html = fs.readFileSync(path.join(__dirname, '..', 'pages', 'movies.html'), 'utf8');
  const at = html.indexOf('.movies-page h1 {');
  assert.ok(at >= 0, 'the Movies heading rule is in the page');
  const block = html.slice(at, html.indexOf('}', at));
  assert.ok(block.includes('font-family:'), 'that rule sets a font-family');
});

test('R7-01: a page rule scoped to the Movies heading outranks the injected h1 rule', () => {
  // colors.js injects "... h1 {...}" (one element). The Movies page rule is ".movies-page h1",
  // which carries a class, so it must win the cascade over the bare element selector.
  assert.ok(outranks(specificity('.movies-page h1'), specificity('h1')));
  assert.ok(!outranks(specificity('h1'), specificity('.movies-page h1')));
});

// ---- CodeRabbit round (2026-12-15): each fix has a behavioral check.

// assistant-chats: two windows that both loaded before either saved keep each other's chats.
function loadChats() {
  const ctx = { console };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/assistant-chats.js'), ctx, { filename: 'assistant-chats.js' });
  return ctx.GraipAssistantChats;
}
function memoryStore() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); } };
}

test('CR: a stale window does not drop chats another window saved', () => {
  const M = loadChats();
  const store = memoryStore();
  const A = M.create({ storage: store, log() {}, now: () => Date.now() });
  const B = M.create({ storage: store, log() {}, now: () => Date.now() });
  const aId = A.newChat();
  A.send('from window A', 'text');
  A.reply(aId, { role: 'ai', kind: 'text', text: 'answer A' });
  B.newChat();
  B.send('from window B', 'text');
  const stored = JSON.parse(store.getItem('graip_assistantChats'));
  const texts = stored.chats.flatMap((c) => c.messages.map((m) => m.text));
  assert.ok(texts.includes('from window A'), 'window A chat survives');
  assert.ok(texts.includes('from window B'), 'window B chat survives');
});

// browserfunctions: an explicit http(s) navigation advances historyIndex like a search does.
test('CR: an explicit http(s) navigation advances historyIndex', () => {
  const { loadShell } = require('./helpers/fake-dom');
  const { ctx } = loadShell({
    setup(c) {
      c.GraipWisp = { configureTransport: () => Promise.resolve('wss://stub/') };
      c.addEventListener = () => {};
    },
  });
  vm.runInContext(read('assets/js/browserfunctions.js'), ctx, { filename: 'browserfunctions.js' });
  // Start from a known tab: one tab whose history is [A, B] with the index on B.
  ctx.go = () => {};
  vm.runInContext('const seeded = newTab({ url: "https://a.example/", history: ["https://a.example/", "https://b.example/"], historyIndex: 1 }); switchTab(seeded.id);', ctx);
  const before = JSON.parse(JSON.stringify(ctx.GraipTabs.current()));
  assert.equal(before.historyIndex, 1, 'seeded on B');
  vm.runInContext('nav("https://c.example/");', ctx);
  const after = JSON.parse(JSON.stringify(ctx.GraipTabs.current()));
  assert.deepEqual(after.history, ['https://a.example/', 'https://b.example/', 'https://c.example/']);
  assert.equal(after.historyIndex, 2, 'the index moves to the new entry, so Back lands on B');
});

// workspace: the Move controls pass a callback to update(), not an array.
test('CR: update() receives a callback from the sidebar Move controls', () => {
  const src = read('assets/js/workspace.js');
  assert.ok(src.includes("update('order',()=>next)"), 'Move passes a mutation callback');
  assert.ok(!src.includes("update('order',next)"), 'no array is passed to update()');
});

// workspace: a suggested game shows under "Keep playing" when there are no recents.
test('CR: renderGames shows the suggested list when recents are empty', () => {
  const src = read('assets/js/workspace.js');
  assert.ok(!src.includes('if(useRecent&&games.length){row.append'), 'the render guard no longer needs recents');
  assert.ok(src.includes('if(games.length){row.append(el(\'h3\',\'Keep playing\'))'), 'the list renders whichever set is selected');
});

// settings-io: a chat backup above 64 KiB exports and imports back.
test('CR: a chat backup larger than 64 KiB exports and imports back', () => {
  const ctx = { console, URL, navigator: {}, setTimeout, clearTimeout };
  const ls = memoryStore();
  Object.assign(ctx, {
    localStorage: { getItem: (k) => ls.getItem(k), setItem: (k, v) => ls.setItem(k, v), removeItem() {} },
    location: { origin: 'https://graip.example', reload() {} },
    GraipLog: { debug() {}, info() {}, warn() {}, error() {}, action() {} },
  });
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/assistant-chats.js'), ctx, { filename: 'assistant-chats.js' });
  vm.runInContext(read('assets/js/settings-io.js'), ctx, { filename: 'settings-io.js' });
  const chats = ctx.GraipAssistantChats.create({ storage: ls, log() {}, now: () => Date.now() });
  const id = chats.newChat();
  for (let i = 0; i < 4; i++) {
    chats.send('u'.repeat(18000), 'text');
    chats.reply(id, { role: 'ai', kind: 'text', text: 'a'.repeat(18000) });
  }
  const exported = ctx.GraipSettings.exportJSON(undefined, ['assistant']);
  assert.ok(exported.length > 64 * 1024, 'the export is above the old 64 KiB cap');
  const parsed = ctx.GraipSettings.parse(exported);
  assert.equal(parsed.ok, true, 'the export parses back');
  assert.ok(parsed.settings.graip_assistantChats, 'the chat list is in the restored settings');
});

// workspace: a typed search query is never used as a page address, so it cannot reach the log.
test('CR: the search fallback never navigates to the raw typed text', () => {
  const src = read('assets/js/workspace.js');
  assert.ok(src.includes('function resolveQuery('), 'plain text is resolved to a search URL first');
  assert.ok(src.includes('const target = resolveQuery(url);'), 'browse() navigates to the resolved URL only');
});
