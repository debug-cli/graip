'use strict';
// Fix round 10 (CodeRabbit review of 5298aa9). Each test drives the real module in a VM or a
// stub, so the behaviour is checked, not the source text. Items that need a live browser are
// covered by the Chromium checks listed in the reply, not here.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fakeStorage, loadShell, createFakeDocument } = require('./helpers/fake-dom');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

// ------------------------------------------------------------ assistant chats (CR9-03, 04, 05, 28, 29)

function loadChats() {
  const ctx = { console };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/assistant-chats.js'), ctx, { filename: 'assistant-chats.js' });
  return ctx.GraipAssistantChats;
}

function memoryStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    map,
    fail: false,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) { if (this.fail) throw new Error('QuotaExceeded'); map.set(k, String(v)); },
  };
}

const KEY = 'graip_assistantChats';

test('CR9-03: a refused write keeps the new chat and its reply on this page', () => {
  const AC = loadChats();
  const storage = memoryStorage();
  const api = AC.create({ storage, log() {}, now: () => 1 });
  const first = api.send('hello', 'text');
  assert.ok(first, 'the first prompt is stored');

  storage.fail = true;  // storage is now full
  const second = api.newChat();
  assert.ok(second, 'the new chat is kept in memory when the write fails');
  assert.equal(api.reply(second, { role: 'ai', kind: 'text', text: 'answer' }), true, 'the reply is kept too');
  assert.equal(api.messages(second).length, 1, 'the reply is on the chat that asked');
  assert.equal(api.activeId(), second);
});

test('CR9-04: a stale window cannot push a 201st chat; the refusal is reported', () => {
  const AC = loadChats();
  const storage = memoryStorage();
  const api = AC.create({ storage, log() {}, now: () => 1 });  // loaded while storage is empty
  const full = { v: 1, active: null, chats: [] };
  for (let i = 0; i < 200; i++) full.chats.push({ id: 'chat' + String(i).padStart(4, '0'), title: 'T', archived: false, updated: i, messages: [] });
  storage.setItem(KEY, JSON.stringify(full));  // another window filled the list

  assert.equal(api.newChat(), null, 'no new chat past the limit');
  assert.equal(api.refusal(), 'limit');
  assert.equal(api.send('hi', 'text'), null, 'a send with no chat also refuses');
  assert.equal(JSON.parse(storage.getItem(KEY)).chats.length, 200, 'the stored list keeps 200 chats');
});

test('CR9-05: a chat list is held inside the Backup export budget, so Export chats never drops it', () => {
  const AC = loadChats();
  const storage = memoryStorage();
  const api = AC.create({ storage, log() {}, now: () => 1 });
  api.newChat();
  const big = 'x'.repeat(20000);
  let refused = null;
  let accepted = 0;
  for (let i = 0; i < 300 && !refused; i++) {
    if (api.send(big, 'text')) accepted++;
    else refused = api.refusal();
  }
  assert.equal(refused, 'size', 'the send is refused before the list outgrows the export');
  assert.ok(accepted > 0 && accepted < 500, `some messages were stored first (${accepted})`);
  const stored = storage.getItem(KEY);
  const bytes = Buffer.byteLength(JSON.stringify(stored), 'utf8');
  assert.ok(bytes <= 1800000, `the stored list fits the export limit (${bytes} bytes)`);
  assert.equal(api.reply(api.activeId(), { role: 'ai', kind: 'text', text: big }), false, 'a reply over the budget is refused too');
});

test('CR9-28: the stored prompt is the same text the request is sent with', () => {
  const AC = loadChats();
  const api = AC.create({ storage: memoryStorage(), log() {}, now: () => 1 });
  const id = api.send('  spaced prompt  ', 'text');
  assert.equal(api.normalize('  spaced prompt  '), 'spaced prompt');
  assert.equal(api.messages(id)[0].text, api.normalize('  spaced prompt  '));
  assert.equal(api.refusal(), null, 'a sent prompt clears the refusal');
});

test('CR9-29: a full chat says why it refused, and the page can keep the typed text', () => {
  const AC = loadChats();
  const messages = [];
  for (let i = 0; i < 500; i++) messages.push({ role: 'user', kind: 'text', text: 'm' });
  const seeded = { v: 1, active: 'chatfull', chats: [{ id: 'chatfull', title: 'Full', archived: false, updated: 1, messages }] };
  const api = AC.create({ storage: memoryStorage({ [KEY]: JSON.stringify(seeded) }), log() {}, now: () => 2 });
  assert.equal(api.send('one more', 'text'), null, 'a full chat refuses the prompt');
  assert.equal(api.refusal(), 'full');
  assert.equal(api.messages('chatfull').length, 500, 'nothing was added to the full chat');
});

// ------------------------------------------------------------ export budget (CR9-05, Settings side)

function loadSettingsIo(storage) {
  const ctx = {
    localStorage: storage,
    document: { readyState: 'loading', getElementById: () => null, addEventListener() {} },
    navigator: {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/assistant-chats.js'), ctx);
  vm.runInContext(read('assets/js/settings-io.js'), ctx);
  return ctx.GraipSettings;
}

test('CR9-05: chatListFits is false for a list the export would drop, and true when there is nothing to drop', () => {
  const longText = 'y'.repeat(20000);
  const messages = [];
  for (let i = 0; i < 100; i++) messages.push({ role: 'user', kind: 'text', text: longText });
  const oversize = JSON.stringify({ v: 1, active: 'abcd1234', chats: [{ id: 'abcd1234', title: 'Big', archived: false, updated: 1, messages }] });
  assert.equal(loadSettingsIo(fakeStorage({ [KEY]: oversize })).chatListFits(), false, 'a 2 MB list does not fit');

  const small = JSON.stringify({ v: 1, active: null, chats: [{ id: 'abcd1234', title: 'Small', archived: false, updated: 1, messages: [{ role: 'user', kind: 'text', text: 'hi' }] }] });
  assert.equal(loadSettingsIo(fakeStorage({ [KEY]: small })).chatListFits(), true);
  assert.equal(loadSettingsIo(fakeStorage({})).chatListFits(), true, 'no chats saved means nothing is left out');
});

// ------------------------------------------------------------ newtab search (CR9-02, CR9-24)

function loadNewtab({ query, parent, frameElement, standalone }) {
  const html = read('newtab.html');
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start);
  const script = html.slice(start + '<script>'.length, end);
  const listeners = [];
  const form = { addEventListener(type, fn) { if (type === 'submit') listeners.push(fn); } };
  const input = { value: query, focus() {} };
  const ctx = {
    console,
    localStorage: { getItem: () => null },
    document: {
      getElementById: (id) => (id === 'newtab-search' ? form : id === 'homesearch' ? input : null),
      addEventListener() {},
    },
    location: { href: 'https://graip.test/pages/newtab.html' },
    frameElement,
  };
  ctx.window = ctx;
  ctx.parent = standalone ? ctx : parent;
  vm.createContext(ctx);
  vm.runInContext(script, ctx, { filename: 'newtab.html' });
  listeners[0]({ preventDefault() {} });
  return ctx;
}

test('CR9-02: a search from a newtab goes to the tab that the newtab sits in', () => {
  const calls = [];
  const parent = { nav: (q, id) => calls.push([q, id]), rSearch: () => calls.push(['rSearch']) };
  const ctx = loadNewtab({ query: 'hello', parent, frameElement: { dataset: { frameId: '7' } } });
  assert.deepEqual(calls, [['hello', '7']]);
  assert.equal(ctx.location.href, 'https://graip.test/pages/newtab.html', 'the newtab does not navigate itself');
});

test('CR9-24: an absolute http address with no dot is used as typed, not searched', () => {
  const ctx = loadNewtab({ query: 'http://localhost:8080/x', standalone: true });
  assert.equal(ctx.location.href, 'http://localhost:8080/x');
});

test('CR9-24: a bare domain still gets https://, and a plain phrase is still searched', () => {
  assert.equal(loadNewtab({ query: 'example.test', standalone: true }).location.href, 'https://example.test');
  assert.match(loadNewtab({ query: 'cats and dogs', standalone: true }).location.href, /search|q=/);
});

// ------------------------------------------------------------ first-party pages from a newtab (CR9-01, CR9-22)

function loadNewtabShell() {
  const navCalls = [];
  const shell = loadShell({
    setup(ctx) {
      // A newtab frame: a parent shell that has no GraipWorkspace of its own, no settings panel.
      ctx.parent = {
        nav: (...args) => navCalls.push(['nav', ...args]),
        rSearch: (...args) => navCalls.push(['rSearch', ...args]),
      };
    },
  });
  return { ctx: shell.ctx, navCalls };
}

test('CR9-01: a first-party page opens in the newtab frame, never through the proxy-backed parent nav()', () => {
  const { ctx, navCalls } = loadNewtabShell();
  ctx.GraipWorkspace.openPage('minesweeper');
  assert.equal(ctx.location.href, '/pages/minesweeper.html');
  assert.deepEqual(navCalls, [], 'the parent nav and rSearch are not used for a local page');
});

test('CR9-22: the query of a page is kept after the .html extension', () => {
  const { ctx } = loadNewtabShell();
  ctx.GraipWorkspace.openPage('play.html?launch=abc&graipOverlay=1');
  assert.equal(ctx.location.href, '/pages/play.html?launch=abc&graipOverlay=1');
});

// ------------------------------------------------------------ browser nav() targets the tab that asked (CR9-02)

function loadBrowserNav(tabs, active) {
  const source = read('assets/js/browserfunctions.js');
  const start = source.indexOf('function tabForNav(tabId) {');
  const end = source.indexOf('/**\n * Keep proxied URLs');
  assert.ok(start > 0 && end > start, 'the nav slice is found');
  const calls = [];
  const sandbox = {
    bTabs: tabs,
    aTab: active,
    go: (url, id) => calls.push([url, id]),
    saveTabSession() {},
    graipLog: { a() {} },
    localStorage: { getItem: () => null },
    console,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source.slice(start, end), sandbox, { filename: 'browserfunctions-nav.js' });
  return { nav: sandbox.nav, calls };
}

function tab(id, url) { return { id, url, history: [url], historyIndex: 0 }; }

test('CR9-02: nav with a tab id loads that tab, and leaves the active tab alone', () => {
  const tabs = [tab(1, 'https://one.test/'), tab(2, 'https://two.test/')];
  const { nav, calls } = loadBrowserNav(tabs, 1);
  nav('https://example.test/from-newtab', '2');
  assert.equal(tabs[1].url, 'https://example.test/from-newtab');
  assert.equal(tabs[0].url, 'https://one.test/', 'the active tab did not move');
  assert.deepEqual(calls, [['https://example.test/from-newtab', 2]]);
});

test('CR9-02: nav without a tab id still uses the active tab, and an unknown id does nothing', () => {
  const tabs = [tab(1, 'https://one.test/'), tab(2, 'https://two.test/')];
  const { nav, calls } = loadBrowserNav(tabs, 1);
  nav('https://example.test/active');
  assert.equal(tabs[0].url, 'https://example.test/active');
  nav('https://example.test/none', 99);
  assert.equal(tabs[1].url, 'https://two.test/');
  assert.deepEqual(calls.map((c) => c[1]), [1]);
});

// ------------------------------------------------------------ switches: Enter fires one change (CR9-06)

test('CR9-06: Enter on a switch updates aria-checked and calls onChange once, like Space', () => {
  const C = require('../assets/js/workspace-core.js');
  const attrs = {};
  const listeners = {};
  const seen = [];
  const input = {
    attrs,
    checked: false,
    disabled: false,
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k] === undefined ? null : attrs[k]; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    dispatchEvent(event) {
      if (typeof this['on' + event.type] === 'function') this['on' + event.type](event);
      (listeners[event.type] || []).forEach((fn) => fn(event));
      return true;
    },
  };
  const made = [];
  const doc = {
    createElement(tag) {
      if (tag === 'input') { made.push(input); return input; }
      return { tagName: tag, attrs: {}, className: '', setAttribute(k, v) { this.attrs[k] = String(v); }, append() {}, addEventListener() {} };
    },
  };
  C.buildSwitch(doc, { id: 'k', label: 'Panic decoy', checked: false, onChange: (on) => seen.push(on) });
  input.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
  assert.equal(input.checked, true);
  assert.equal(input.attrs['aria-checked'], 'true', 'aria-checked follows the change');
  assert.deepEqual(seen, [true], 'onChange runs exactly once');
});

// ------------------------------------------------------------ Show all / Hide all keep aria-checked (CR9-07)

test('CR9-07: Hide all turns each tile switch off and sets aria-checked to false', () => {
  const home = createHomeShell();
  const { ctx, doc } = home;
  const box = findButton(doc, 'Edit');
  assert.ok(box, 'the Edit button exists');
  box.click();
  const hide = findButton(doc, 'Hide all');
  assert.ok(hide, 'the Hide all button exists');
  hide.click();
  const boxes = allWhere(doc, (n) => n.tagName === 'INPUT' && n.attrs.type === 'checkbox' && typeof n.attrs['aria-label'] === 'string' && n.attrs.id && n.attrs.id.startsWith('ws-tile-'));
  assert.ok(boxes.length >= 2, 'the tile switches are in the editor');
  boxes.forEach((cb) => {
    assert.equal(cb.checked, false);
    assert.equal(cb.attrs['aria-checked'], 'false', `${cb.attrs.id} reports off to assistive tech`);
  });
  assert.ok(ctx, 'the shell loaded');
});

function createHomeShell() {
  const shell = loadShell({
    storage: fakeStorage({ graip_workspace: JSON.stringify({ tourDone: true, clock: true, todo: true, notes: true, calc: true, timer: true, calendar: true, shortcuts: true, pill: true }) }),
    setup(ctx, doc) {
      const home = doc.createElement('div');
      home.id = 'homeContent';
      doc.body.append(home);
    },
  });
  return { ctx: shell.ctx, doc: shell.doc };
}

function allWhere(doc, pred) {
  const out = [];
  (function walk(n) { if (!n) return; if (pred(n)) out.push(n); (n.children || []).forEach(walk); })(doc.documentElement);
  return out;
}

function findButton(doc, text) {
  return allWhere(doc, (n) => n.tagName === 'BUTTON' && n.textContent === text)[0] || null;
}

// ------------------------------------------------------------ settings cursor toggle off (CR9-09)

test('CR9-09: turning the custom cursor off saves the setting and says so', () => {
  const source = read('index.html');
  const start = source.indexOf('function updateCur() {');
  const end = source.indexOf('window.addEventListener("beforeunload"', start);
  assert.ok(start > 0 && end > start, 'the toggle handler is found');
  const storage = fakeStorage({ graip_customCursor: 'yes' });
  const toasts = [];
  const ctx = {
    cursorToggle: { checked: false },
    localStorage: storage,
    showToast: (...args) => toasts.push(args),
    cursor() {},
    animationId: null,
    mouseMoveHandler: null,
    messageHandler: null,
    cancelAnimationFrame() {},
    console: { log() {} },
    document: { querySelectorAll: () => [] },
    window: { removeEventListener() {} },
  };
  ctx.window.GraipLog = undefined;
  vm.createContext(ctx);
  vm.runInContext(source.slice(start, end), ctx, { filename: 'index-cursor.js' });
  ctx.updateCur();
  assert.equal(storage.getItem('graip_customCursor'), 'no', 'the off setting is saved');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0][1], 'Custom cursor is now off!');
});

// ------------------------------------------------------------ colours follow Reduced Motion from another window (CR9-15)

test('CR9-15: a Reduced Motion change saved in another window applies here at once', () => {
  const store = new Map([['graip_workspace', '']]);
  const classes = new Set();
  const listeners = {};
  const doc = {
    getElementById: () => null,
    documentElement: {
      classList: {
        toggle(name, force) { const on = force === undefined ? !classes.has(name) : !!force; if (on) classes.add(name); else classes.delete(name); return on; },
        contains: (name) => classes.has(name),
      },
    },
    head: { appendChild() {} },
    createElement: () => ({ style: {}, setAttribute() {}, remove() {} }),
  };
  const ctx = {
    document: doc,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null) },
    addEventListener(type, fn) { listeners[type] = fn; },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/colors.js'), ctx, { filename: 'colors.js' });
  assert.equal(classes.has('reduce-motion'), false);
  store.set('graip_reduceMotion', 'yes');
  listeners.storage({ key: 'graip_reduceMotion', newValue: 'yes' });
  assert.equal(classes.has('reduce-motion'), true, 'the class is set');
  assert.equal(classes.has('graip-reduced-motion'), true, 'the page class is set');
  store.set('graip_reduceMotion', 'no');
  listeners.storage({ key: 'graip_reduceMotion', newValue: 'no' });
  assert.equal(classes.has('reduce-motion'), false, 'the class is cleared');
});

// ------------------------------------------------------------ logging: clear generation and verbosity (CR9-08, CR9-16)

test('CR9-08: an idle window keeps logging after another window clears the log', () => {
  const storage = fakeStorage({ graip_workspace: JSON.stringify({ tourDone: true }) });
  const a = loadShell({ storage });
  const b = loadShell({ storage });
  a.ctx.GraipLog.info('test', 'before the clear');
  a.ctx.GraipLog.clear();
  b.ctx.GraipLog.info('test', 'written after the clear elsewhere');
  const exported = JSON.parse(b.ctx.GraipLog.exportJSON());
  const messages = (exported.entries || []).map((e) => e.message);
  assert.ok(messages.includes('written after the clear elsewhere'), `the new entry is kept (${messages.join(' | ')})`);
  assert.ok(!messages.includes('before the clear'), 'the entry from before the clear is gone');
});

test('CR9-16: a broadcast entry from another window follows this window\'s verbosity', () => {
  const channels = [];
  const storage = fakeStorage({ graip_workspace: JSON.stringify({ tourDone: true }), graip_verboseLogs: 'no' });
  const shell = loadShell({
    storage,
    setup(ctx) {
      ctx.BroadcastChannel = class { constructor() { channels.push(this); } postMessage() {} };
    },
  });
  const channel = channels[0];
  assert.ok(channel && typeof channel.onmessage === 'function', 'the log listens for other windows');
  const entry = (level, message) => ({ seq: Math.floor(Math.random() * 1e6) + 1, gen: 0, at: new Date().toISOString(), level, category: 'test', message, page: '', instance: 'other' });
  channel.onmessage({ data: { kind: 'graip-log', from: 'other-window', entry: entry('debug', 'quiet debug line') } });
  channel.onmessage({ data: { kind: 'graip-log', from: 'other-window', entry: entry('warn', 'loud warning line') } });
  const messages = shell.ctx.GraipLog.entries().map((e) => e.message);
  assert.ok(!messages.includes('quiet debug line'), 'a debug line is not kept when verbose logging is off');
  assert.ok(messages.includes('loud warning line'), 'a warning is kept');
});

// ------------------------------------------------------------ Liquid Glass forgets targets that left the page (CR9-17)

test('CR9-17: with refraction off, a target that left the page is no longer tracked', () => {
  const unobserved = [];
  const observed = [];
  const pill = { offsetWidth: 100, offsetHeight: 40, isConnected: true, style: { setProperty() {}, removeProperty() {} } };
  const store = new Map([
    ['graip_workspace', JSON.stringify({ liquid: true })],
    ['graip_liquidPreset', 'low'],
  ]);
  const root = { classList: { toggle() {}, contains: () => false, add() {}, remove() {} }, style: { setProperty() {}, removeProperty() {} } };
  const doc = {
    body: {},
    documentElement: root,
    getElementById: () => null,
    querySelectorAll: (sel) => (sel === '#ws-pill' ? [pill] : []),
    addEventListener() {},
  };
  const ctx = {
    document: doc,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    CSS: { supports: () => true },
    navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', borderTopLeftRadius: '8px' }),
    ResizeObserver: class { observe(el) { observed.push(el); } unobserve(el) { unobserved.push(el); } },
    addEventListener() {},
    setTimeout: () => 0,
    clearTimeout() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/liquid-glass.js'), ctx, { filename: 'liquid-glass.js' });
  ctx.GraipLiquid.apply();
  assert.ok(observed.includes(pill), 'the pill is tracked while it is on the page');
  pill.isConnected = false;
  ctx.GraipLiquid.apply();
  assert.ok(unobserved.includes(pill), 'the pill that left the page is pruned even with refraction off');
});

// ------------------------------------------------------------ tile sheet and Home rebuild (CR9-19, CR9-20)
// The sheet itself is covered in round7b-tiles and tile-sheet; this checks the two reset fixes.

test('CR9-20: a Home rebuild while a widget is open disconnects that widget', () => {
  const sheet = loadTileSheet();
  const { render, doc, area, pushes } = sheet;
  const node = doc.createElement('div');
  node.attrs['data-tile-widget'] = 'clock';
  render(area, [{ key: 'clock', label: 'Clock', icon: 'ri-time-line', node }]);
  sheet.openFirst();
  assert.equal(node.isConnected, true, 'the widget is in the sheet while it is open');
  render(area, []);  // Home is rebuilt and the old widget is obsolete
  assert.equal(node.isConnected, false, 'the obsolete widget is disconnected');
  assert.ok(pushes.length >= 1, 'opening pushed a history entry');
});

test('CR9-19: a reset clears the history claim, so the next open pushes its own entry', () => {
  const sheet = loadTileSheet();
  const { render, doc, area, pushes } = sheet;
  const node = doc.createElement('div');
  render(area, [{ key: 'clock', label: 'Clock', icon: 'ri-time-line', node }]);
  sheet.openFirst();
  assert.equal(pushes.length, 1);
  render(area, [{ key: 'clock', label: 'Clock', icon: 'ri-time-line', node: doc.createElement('div') }]);  // resets while open
  const again = sheet.reopenFirst();
  assert.ok(again, 'the tile opens again');
  assert.equal(pushes.length, 2, 'the new open records its own history entry');
});

function loadTileSheet() {
  const doc = createFakeDocument();
  const pushes = [];
  const originalCreate = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = originalCreate(tag);
    Object.defineProperty(el, 'className', {
      get() { return this.attrs.class || ''; },
      set(value) { this.attrs.class = String(value); },
    });
    if (tag === 'button') el.querySelector = () => originalCreate('span');
    el.animate = () => ({ onfinish: null, cancel() {}, commitStyles() {} });
    return el;
  };
  doc.createComment = () => originalCreate('span');
  const ctx = {
    document: doc,
    console,
    getComputedStyle: () => ({ transform: 'none', opacity: '1' }),
    matchMedia: (query) => ({ matches: query === '(max-width: 699px)' }),
    addEventListener() {},
    history: { pushState: () => pushes.push('push'), back() {} },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/tile-sheet.js'), ctx, { filename: 'tile-sheet.js' });
  const area = doc.createElement('div');
  doc.body.append(area);
  const api = ctx.GraipTileSheet;
  return {
    doc,
    area,
    pushes,
    render: api.render,
    openFirst() { this._open(); },
    reopenFirst() { this._open(); return true; },
    _open() {
      const tile = doc.querySelectorAll('.ws-tile-grid [role="button"], .ws-tile-grid button')[0] || doc.querySelectorAll('button')[0];
      assert.ok(tile, 'a tile exists');
      tile.click();
    },
  };
}

// ------------------------------------------------------------ DOM helpers guard (CR9-30)

test('CR9-30: appending a child that is already in the list moves it to the end', () => {
  const doc = createFakeDocument();
  const parent = doc.createElement('div');
  const a = doc.createElement('span');
  const b = doc.createElement('span');
  parent.append(a, b);
  parent.append(a);
  assert.deepEqual(parent.children, [b, a], 'a moved to the end, nothing lost');
  parent.prepend(b);
  assert.deepEqual(parent.children, [b, a]);
});

// ------------------------------------------------------------ game bubble: focus and keyboard after a drag (CR9-11, CR9-12)

function loadBubble({ overlayActive }) {
  const els = {};
  const posted = [];
  const makeEl = (id) => {
    const cls = new Set();
    const handlers = {};
    return {
      id,
      hidden: false,
      style: { cssText: '' },
      classList: {
        add: (c) => cls.add(c),
        remove: (c) => cls.delete(c),
        toggle(c, on) { const want = on === undefined ? !cls.has(c) : !!on; if (want) cls.add(c); else cls.delete(c); return want; },
        contains: (c) => cls.has(c),
      },
      addEventListener(type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
      fire(type, event) { (handlers[type] || []).forEach((fn) => fn(event)); },
      setPointerCapture() {},
      releasePointerCapture() {},
      focus() { doc.activeElement = this; },
      blur() { if (doc.activeElement === this) doc.activeElement = doc.body; },
      remove() {},
    };
  };
  const bubble = makeEl('graip-bubble');
  els['graip-bubble'] = bubble;
  els.gameOverlay = makeEl('gameOverlay');
  if (overlayActive) els.gameOverlay.classList.add('active');
  els['overlay-hide'] = makeEl('overlay-hide');
  els.gameframe = makeEl('gameframe');
  const doc = {
    documentElement: makeEl('html'),
    body: { appendChild(n) { return n; } },
    activeElement: bubble,
    hidden: false,
    getElementById: (id) => els[id] || null,
    createElement: () => makeEl(''),
    addEventListener() {},
  };
  const ctx = {
    document: doc,
    matchMedia: (q) => ({ matches: q.indexOf('max-width: 699px') !== -1, addEventListener() {} }),
    getComputedStyle: () => ({ paddingTop: '0px', paddingRight: '0px', paddingBottom: '0px', paddingLeft: '0px' }),
    innerWidth: 390,
    innerHeight: 844,
    addEventListener() {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    setTimeout: () => 0,
    clearTimeout() {},
    localStorage: { getItem: () => null, setItem() {} },
    location: { origin: 'https://graip.test', href: 'https://graip.test/pages/play.html' },
    postMessage: (msg) => posted.push(msg),
    GraipOverlayReady: true,
    GraipLog: { action() {}, info() {}, warn() {} },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/game-bubble.js'), ctx, { filename: 'game-bubble.js' });
  return { doc, bubble, overlayHide: els['overlay-hide'], posted };
}

test('CR9-11: when the overlay covers the bubble, focus moves off the bubble first', () => {
  const { doc, bubble, overlayHide } = loadBubble({ overlayActive: true });
  assert.equal(bubble.classList.contains('is-covered'), true, 'the bubble is covered');
  assert.equal(doc.activeElement, overlayHide, 'focus is on the overlay hide control, not on the hidden bubble');
});

test('CR9-12: a keyboard activation after a drag still opens the overlay; a mouse click after a drag does not', () => {
  const { bubble, posted } = loadBubble({ overlayActive: false });
  bubble.fire('pointerdown', { pointerId: 1, button: 0, clientX: 300, clientY: 400, timeStamp: 0 });
  bubble.fire('pointermove', { pointerId: 1, clientX: 200, clientY: 420, timeStamp: 16 });
  bubble.fire('pointerup', { pointerId: 1, clientX: 200, clientY: 420, timeStamp: 32 });
  bubble.fire('click', { type: 'click', detail: 1 });  // the click a drag leaves behind
  assert.deepEqual(plain(posted), [], 'the drag leftover click is not an open');
  bubble.fire('click', { type: 'click', detail: 0 });  // Enter or Space on the focused bubble
  assert.deepEqual(plain(posted), [{ type: 'alt-g' }], 'the keyboard activation opens the overlay');
});

// ------------------------------------------------------------ orb follows the phone breakpoint (CR9-10)

test('CR9-10: the orb is created when the window narrows to the phone tier, and removed when it widens', () => {
  const source = read('assets/js/cursor.js');
  const byId = {};
  const phoneListeners = [];
  let phone = false;
  const makeEl = (id) => {
    const listeners = {};
    return {
      id,
      style: {},
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      matches() { return false; },
      showPopover() {},
      hidePopover() {},
      remove() { delete byId[this.id]; },
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    };
  };
  const doc = {
    body: { appendChild(node) { if (node.id) byId[node.id] = node; return node; } },
    head: { appendChild() {} },
    getElementById: (id) => byId[id] || null,
    createElement: () => makeEl(''),
    querySelectorAll: () => [],
  };
  const win = {
    innerWidth: 1366,
    innerHeight: 633,
    matchMedia: (q) => ({
      get matches() { return phone && q.indexOf('max-width: 640px') !== -1; },
      addEventListener(type, fn) { if (type === 'change') phoneListeners.push(fn); },
    }),
    getComputedStyle: () => ({ opacity: '1' }),
    addEventListener() {},
    removeEventListener() {},
  };
  const ctx = {
    document: doc,
    window: win,
    localStorage: { getItem: (k) => (k === 'graip_customCursor' ? 'yes' : null) },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    Date,
    Math,
    console,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(source, ctx, { filename: 'cursor.js' });
  assert.equal(byId['cursor-thank-you-zxs'], undefined, 'no orb on a wide window');

  phone = true;
  phoneListeners.forEach((fn) => fn({ matches: true }));
  assert.ok(byId['cursor-thank-you-zxs'], 'the orb appears when the window becomes phone-sized');

  phone = false;
  phoneListeners.forEach((fn) => fn({ matches: false }));
  assert.ok(byId['cursor-thank-you-zxs'] === undefined || byId['cursor-thank-you-zxs'].style.opacity === '0', 'the orb is hidden when the window widens');
});

// ------------------------------------------------------------ daily word: a failed word list keeps a finished puzzle's message (CR9-13)

function elementStub() {
  const node = {
    textContent: '',
    value: '',
    disabled: false,
    hidden: false,
    isConnected: true,
    children: [],
    attrs: {},
    dataset: {},
    style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {},
    removeEventListener() {},
    appendChild(child) { this.children.push(child); return child; },
    append(...nodes) { this.children.push(...nodes); },
    prepend() {},
    remove() {},
    replaceChildren() { this.children = []; },
    focus() {},
    blur() {},
    click() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
  };
  return node;
}

function loadDailyWord({ saved, fetchFails }) {
  const elements = {};
  ['word-grid', 'word-keyboard', 'word-message', 'word-share', 'word-share-result', 'word-share-label', 'word-date', 'word-back'].forEach((id) => { elements[id] = elementStub(); });
  const store = new Map();
  if (saved) store.set('graip_daily_word_2026-12-13', JSON.stringify({ guesses: [saved] }));
  const document = {
    body: elementStub(),
    documentElement: elementStub(),
    getElementById: (id) => elements[id] || null,
    querySelector: () => elementStub(),
    querySelectorAll: () => [],
    createElement: () => elementStub(),
    addEventListener() {},
  };
  const logic = {
    ALLOWED: ['crane', 'slate'],
    utcDateStamp: () => '2026-12-13',
    dailyWordFor: () => 'crane',
    evaluateGuess: () => ['correct', 'correct', 'correct', 'correct', 'correct'],
    shareGrid: () => '',
    returnToGames() {},
    setAllowedGuesses() {},
  };
  const ctx = {
    document,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    GraipSoloGames: logic,
    GraipLog: { action() {}, warn() {}, info() {} },
    fetch: () => (fetchFails ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: true, text: async () => '' })),
    setTimeout,
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/daily-word.js'), ctx, { filename: 'daily-word.js' });
  return { message: elements['word-message'] };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('CR9-13: a failed word list does not replace the message of a puzzle already solved', async () => {
  const { message } = loadDailyWord({ saved: 'crane', fetchFails: true });
  const before = message.textContent;
  assert.ok(before, 'the solved puzzle shows a message');
  await settle();
  await settle();
  assert.equal(message.textContent, before, 'the completed message is kept');
  assert.ok(!message.textContent.startsWith('Guess list unavailable'), 'the unavailable notice does not overwrite it');
});

test('CR9-13: a failed word list still explains itself on a puzzle in progress', async () => {
  const { message } = loadDailyWord({ saved: null, fetchFails: true });
  await settle();
  await settle();
  assert.ok(message.textContent.startsWith('Guess list unavailable'), 'an unfinished puzzle says the list is unavailable');
});

// ------------------------------------------------------------ appearance: background image errors (CR9-23)

test('CR9-23: a failed background image save shows fixed wording, not the raw storage error', async () => {
  const toasts = [];
  const requests = [];
  const shell = loadShell({
    setup(ctx, doc) {
      const home = doc.createElement('div');
      home.id = 'homeContent';
      doc.body.append(home);
      const container = doc.createElement('div');
      container.setAttribute('class', 'settings-container settings-hidden');
      const sidebar = doc.createElement('div');
      sidebar.setAttribute('class', 'settings-sidebar');
      const content = doc.createElement('div');
      content.setAttribute('class', 'settings-content-container');
      container.append(sidebar, content);
      doc.body.append(container);
      ctx.showToast = (kind, text) => toasts.push(text);
      ctx.indexedDB = { open() { const req = {}; requests.push(req); return req; } };
    },
  });
  const { ctx, doc } = shell;
  ctx.GraipWorkspace.openSettings('appearance');
  const picker = allWhere(doc, (n) => n.tagName === 'INPUT' && n.accept === 'image/png,image/jpeg,image/webp,image/gif')[0];
  assert.ok(picker, 'the background image picker is shown');
  // The shell's status line is the visible message; a shown line takes the text directly.
  const line = allWhere(doc, (n) => n.attrs && n.attrs.id === 'ws-status')[0];
  assert.ok(line, 'the status line exists');
  Object.defineProperty(line, 'offsetParent', { value: {}, configurable: true });
  picker.files = [{ size: 1000, type: 'image/png', name: 'secret-photo.png' }];
  const pending = picker.onchange();
  requests[0].onerror && requests[0].onerror();
  await pending;
  await settle();
  assert.equal(line.textContent, 'Image storage is unavailable on this device.', 'the message is fixed wording');
  assert.ok(!line.textContent.includes('Could not open'), 'the raw storage error is not shown');
  assert.ok(!line.textContent.includes('secret-photo'), 'no file name reaches the message');
});
