'use strict';
// R7b-01/02/03: Liquid Glass target selection and refresh, run for real in a VM with a small
// DOM tree, a fake ResizeObserver that reports on observe(), and fake timers.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SVG = 'http://www.w3.org/2000/svg';

// Minimal selector matcher for the forms liquid-glass.js uses: "#id", ".cls" compounds, descendant spaces.
function compoundMatches(el, compound) {
  const parts = compound.match(/[#.][\w-]+/g) || [];
  return parts.every((p) => (p[0] === '#' ? el.id === p.slice(1) : el.classes.includes(p.slice(1))));
}
function selectorMatches(el, selector) {
  const steps = selector.split(' ');
  if (!compoundMatches(el, steps[steps.length - 1])) return false;
  let i = steps.length - 2;
  for (let anc = el.parentElement; anc && i >= 0; anc = anc.parentElement) {
    if (compoundMatches(anc, steps[i])) i--;
  }
  return i < 0;
}

function makeNode(tag, props, parent) {
  const n = {
    tag,
    id: props.id || '',
    classes: (props.cls || '').split(' ').filter(Boolean),
    children: [],
    parentElement: parent || null,
    style: {},
    attrs: {},
    display: props.display || 'block',
    visibility: 'visible',
    opacity: props.opacity === undefined ? '1' : String(props.opacity),
    rect: props.rect || { width: 120, height: 40 },
  };
  n.getBoundingClientRect = () => ({ width: n.rect.width, height: n.rect.height, top: 0, left: 0, bottom: n.rect.height, right: n.rect.width });
  n.getClientRects = () => (n.display === 'none' ? [] : [{}]);
  n.setAttribute = (k, v) => { n.attrs[k] = String(v); };
  n.append = (...kids) => kids.forEach((k) => { k.parentElement = n; n.children.push(k); });
  n.remove = () => {
    if (n.parentElement) n.parentElement.children = n.parentElement.children.filter((c) => c !== n);
    n.parentElement = null;
  };
  if (parent) parent.append(n);
  return n;
}

function walk(root, fn) { fn(root); root.children.forEach((c) => walk(c, fn)); }

function harness({ liquid = true } = {}) {
  const html = makeNode('html', { opacity: 1 }, null);
  html.classes = [];
  html.classList = {
    toggle(name, force) {
      const on = force === undefined ? !html.classes.includes(name) : !!force;
      html.classes = html.classes.filter((c) => c !== name);
      if (on) html.classes.push(name);
      return on;
    },
  };
  const body = makeNode('body', {}, html);
  const counts = { filter: 0, observe: 0, unobserve: 0 };
  const timers = [];
  let observer = null;

  class FakeResizeObserver {
    constructor(cb) { this.cb = cb; observer = this; }
    observe(el) { counts.observe++; this.cb([{ target: el }]); } // initial notification, as browsers send
    unobserve() { counts.unobserve++; }
  }

  const doc = {
    documentElement: html,
    body,
    hidden: false,
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    createElement() {
      return { width: 0, height: 0, getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }), toDataURL: () => 'data:image/png;base64,AAAA' };
    },
    createElementNS(ns, tag) {
      if (tag === 'filter') counts.filter++;
      return makeNode(tag, {});
    },
    querySelectorAll(sel) {
      const out = [];
      walk(html, (n) => { if (n !== html && selectorMatches(n, sel)) out.push(n); });
      return out;
    },
    getElementById() { return null; },
  };

  const storage = { getItem: (k) => (k === 'graip_workspace' && liquid ? '{"liquid":true}' : null) };
  const ctx = {
    document: doc,
    CSS: { supports: () => true },
    matchMedia: () => ({ matches: false }),
    navigator: { deviceMemory: 8 },
    localStorage: storage,
    getComputedStyle: (n) => ({ display: n.display, visibility: n.visibility, opacity: n.opacity }),
    ResizeObserver: FakeResizeObserver,
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: () => {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'liquid-glass.js'), 'utf8'), ctx);
  const flush = () => {
    let runs = 0;
    while (timers.length) {
      if (++runs > 40) throw new Error('refresh keeps rescheduling itself (idle filter loop)');
      timers.shift()();
    }
  };
  return { html, body, doc, ctx, counts, flush, glass: ctx.GraipLiquid, resize: () => observer.cb([]) };
}

// Home view: .searchathome visible; browser hidden by opacity like the real frame.
function homeTree(h, { tabs = 0 } = {}) {
  const home = makeNode('div', { cls: 'home' }, h.body);
  const searchathome = makeNode('div', { cls: 'searchathome', rect: { width: 480, height: 60 } }, home);
  const browser = makeNode('div', { cls: 'browser-container', opacity: 0 }, h.body);
  const controls = makeNode('div', { cls: 'browser-controls' }, browser);
  const tabBar = makeNode('div', { cls: 'tabs' }, controls);
  const bar = makeNode('input', { id: 'searchbar', rect: { width: 400, height: 40 } }, controls);
  const list = [];
  for (let i = 0; i < tabs; i++) list.push(makeNode('button', { cls: i === 0 ? 'tab active' : 'tab', rect: { width: 200, height: 43 } }, tabBar));
  const newtab = makeNode('button', { cls: 'newtab', rect: { width: 35, height: 35 } }, tabBar);
  return { searchathome, browser, bar, list, newtab };
}

test('R7b-03: idle refresh cycles keep existing filters when the size is unchanged', () => {
  const h = harness();
  const t = homeTree(h, { tabs: 1 });
  h.glass.refresh();
  h.flush();
  const first = h.counts.filter;
  assert.ok(first >= 1, 'the visible Home target gets a filter');
  const observed = h.counts.observe;
  h.glass.refresh(); h.flush();
  h.glass.refresh(); h.flush();
  assert.equal(h.counts.filter, first, 'no new filter across two refresh cycles');
  assert.equal(h.counts.observe, observed, 'no re-observe either');
  assert.equal(h.counts.unobserve, 0, 'nothing is unobserved while the size is stable');
  assert.ok(t.searchathome.style.backdropFilter.startsWith('url(#lg-filter-'));
});

test('R7b-03: a real size change rebuilds only that element, in place', () => {
  const h = harness();
  const t = homeTree(h, { tabs: 0 });
  h.glass.refresh(); h.flush();
  const before = h.counts.filter;
  const observed = h.counts.observe;
  t.searchathome.rect = { width: 520, height: 60 };
  h.resize(); h.flush();
  assert.equal(h.counts.filter, before + 1, 'exactly one replacement filter');
  assert.equal(h.counts.observe, observed, 'the element stays observed');
  assert.equal(h.counts.unobserve, 0);
});

test('R7b-02: 5 tabs plus Home still filters .searchathome', () => {
  const h = harness();
  const t = homeTree(h, { tabs: 5 });
  h.glass.refresh(); h.flush();
  assert.ok(t.searchathome.style.backdropFilter, 'Home keeps its filter with five tabs open');
  assert.equal(t.list[0].style.backdropFilter, undefined, 'hidden tabs (browser frame at opacity 0) are not filtered');
  assert.ok(!t.list.some((b) => b.style.backdropFilter), 'no hidden tab uses a filter');
});

test('R7b-02: in the browser view the visible targets fit the cap and the active tab comes first', () => {
  const h = harness();
  const t = homeTree(h, { tabs: 5 });
  // Switch to the browser: Home hidden, frame shown.
  t.searchathome.parentElement.opacity = 0;
  t.browser.opacity = 1;
  h.glass.refresh(); h.flush();
  assert.equal(t.searchathome.style.backdropFilter, undefined, 'Home is not filtered behind the frame');
  assert.ok(t.bar.style.backdropFilter, 'the omnibox is filtered');
  assert.ok(t.list[0].style.backdropFilter, 'the active tab is filtered');
  assert.ok(t.newtab.style.backdropFilter, 'the new-tab button is filtered');
  const filtered = [t.bar, ...t.list, t.newtab].filter((el) => el.style.backdropFilter).length;
  assert.equal(filtered, 6, 'six visible targets, the cap');
});

test('R7b-01: the omnibox inside a hidden browser frame is skipped, though its own opacity is 1', () => {
  const h = harness();
  const t = homeTree(h, { tabs: 1 });
  assert.equal(t.bar.opacity, '1', 'the omnibox itself is fully opaque');
  h.glass.refresh(); h.flush();
  assert.equal(t.bar.style.backdropFilter, undefined, 'the frame is at opacity 0, so the omnibox is skipped');
});

test('Liquid Glass off: no filters, and the root class is removed', () => {
  const h = harness({ liquid: false });
  const t = homeTree(h, { tabs: 0 });
  h.glass.refresh(); h.flush();
  assert.equal(t.searchathome.style.backdropFilter, undefined);
  assert.equal(h.counts.filter, 0);
  assert.ok(!h.html.classes.includes('ws-liquid'));
});
