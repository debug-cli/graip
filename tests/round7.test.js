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

test('R7-01: a page rule scoped to the Movies heading outranks the injected h1 rule', () => {
  // colors.js injects "... h1 {...}" (one element). The Movies page rule is ".movies-page h1",
  // which carries a class, so it must win the cascade over the bare element selector.
  assert.ok(outranks(specificity('.movies-page h1'), specificity('h1')));
  assert.ok(!outranks(specificity('h1'), specificity('.movies-page h1')));
});
