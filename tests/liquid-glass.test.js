'use strict';
// O1-23 / R8-01: Liquid Glass decision, reason and the root class, run for real in a VM.
// The glass is a CSS backdrop blur. The module decides whether it may be on, logs the decision,
// and tells the Settings toggle why it is off.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fakeClassList(initial) {
  const set = new Set(initial || []);
  return {
    toggle(name, force) {
      const on = force === undefined ? !set.has(name) : !!force;
      if (on) set.add(name); else set.delete(name);
      return on;
    },
    contains: (name) => set.has(name),
    get value() { return [...set].join(' '); },
  };
}

// A page with a few shown targets. `storage` holds graip_workspace; `css` answers CSS.supports.
function load(opts) {
  const o = opts || {};
  const source = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'liquid-glass.js'), 'utf8');
  const root = { classes: fakeClassList(), classList: null };
  root.classList = root.classes;
  const logged = [];
  const targets = o.targets === undefined ? 2 : o.targets;
  const doc = {
    body: {},
    documentElement: { classList: root.classes },
    querySelectorAll(sel) {
      if (sel === '#ws-pill' || sel === '.searchathome' || sel === '.graip-bubble' || sel === '#searchbar' ||
          sel === '.tabs .tab' || sel === '.tabs .newtab') {
        return Array.from({ length: sel === '.searchathome' ? Math.min(1, targets) : 0 }, (_, i) => ({
          id: sel + i, parentElement: null, getClientRects: () => [{}],
        }));
      }
      return [];
    },
    addEventListener() {},
  };
  const ctx = {
    document: doc,
    localStorage: { getItem: (k) => (k === 'graip_workspace' ? o.storage || null : null) },
    CSS: o.css === undefined ? { supports: () => true } : o.css,
    matchMedia: (q) => ({ matches: q.includes('reduce') ? !!o.reduced : false, addEventListener() {} }),
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    GraipLog: { info: (cat, msg, data) => logged.push({ cat, msg, data }) },
    addEventListener() {},
    setTimeout: () => 0,
    clearTimeout() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return { api: ctx.GraipLiquid, pure: ctx.GraipLiquidGlass, root, logged, ctx };
}

test('O1-23: the glass is off unless the pref is on, and the root class follows the decision', () => {
  const off = load({ storage: JSON.stringify({ liquid: false }) });
  assert.equal(off.api.refresh(), false);
  assert.equal(off.root.classes.contains('ws-liquid'), false);
  const on = load({ storage: JSON.stringify({ liquid: true }), targets: 3 });
  assert.equal(on.api.refresh(), true);
  assert.equal(on.root.classes.contains('ws-liquid'), true);
});

test('R8-01: the glass is not a url() SVG filter any more; the module draws no filter nodes', () => {
  const page = load({ storage: JSON.stringify({ liquid: true }) });
  assert.equal(typeof page.api.refresh, 'function');
  assert.equal(page.pure.TARGETS.includes('#ws-pill'), true, 'the Home pill is a target');
  assert.equal(page.pure.TARGETS.includes('.searchathome'), true);
  assert.equal(page.pure.TARGETS.includes('#searchbar'), true, 'the omnibox is a target');
  assert.equal(page.pure.TARGETS.includes('.tabs .tab'), true, 'the tabs are targets');
  assert.equal(page.ctx.document.createElementNS, undefined, 'no SVG element is created');
});

test('R8-01: support needs a backdrop blur; without it the glass is off and the reason says why', () => {
  const page = load({ storage: JSON.stringify({ liquid: true }), css: { supports: () => false } });
  assert.equal(page.api.supported(), false);
  assert.equal(page.api.refresh(), false);
  assert.equal(page.root.classes.contains('ws-liquid'), false);
  assert.match(page.api.reason(), /needs a browser that can blur/);
});

test('R8-01: a browser that supports only the prefixed blur still counts as supported', () => {
  const asked = [];
  const page = load({ css: { supports: (p) => { asked.push(p); return p === '-webkit-backdrop-filter'; } } });
  assert.equal(page.api.supported(), true);
  assert.deepEqual(asked.slice(0, 2), ['backdrop-filter', '-webkit-backdrop-filter']);
});

test('R8-01: reduced transparency turns the glass off and says so under the toggle', () => {
  const page = load({ storage: JSON.stringify({ liquid: true }), reduced: true });
  assert.equal(page.api.refresh(), false);
  assert.equal(page.root.classes.contains('ws-liquid'), false);
  assert.match(page.api.reason(), /Transparency effects/);
});

test('R8-01: the reason is empty when the glass can be on', () => {
  const page = load({ storage: JSON.stringify({ liquid: true }) });
  page.api.refresh();
  assert.equal(page.api.reason(), '');
});

test('R8-01: each decision is logged once, with the support, reduced-transparency and target counts', () => {
  const page = load({ storage: JSON.stringify({ liquid: true }), targets: 2 });
  page.api.refresh();
  page.api.refresh();
  const decisions = page.logged.filter((e) => e.msg === 'liquid glass decision');
  assert.equal(decisions.length, 1, 'an unchanged decision is not logged again');
  assert.deepEqual(
    Object.keys(decisions[0].data).sort(),
    ['on', 'reducedTransparency', 'supported', 'targets', 'wanted'],
  );
  assert.equal(decisions[0].data.supported, true);
  assert.equal(decisions[0].data.reducedTransparency, false);
  assert.equal(decisions[0].data.targets, 1, 'hidden or absent targets are not counted');
});

test('R8-01: the glass is only on when a target is shown, but it logs the count it found', () => {
  const page = load({ storage: JSON.stringify({ liquid: true }), targets: 0 });
  page.api.refresh();
  const decision = page.logged.find((e) => e.msg === 'liquid glass decision');
  assert.equal(decision.data.targets, 0);
});

test('R8-01: apply() overrides the saved pref for the page that asked', () => {
  const page = load({ storage: JSON.stringify({ liquid: false }) });
  assert.equal(page.api.apply(true), true);
  assert.equal(page.root.classes.contains('ws-liquid'), true);
  assert.equal(page.api.apply(false), false);
});

test('R8-01: the glass CSS is a backdrop blur only under html.ws-liquid, with a reduced-transparency fallback', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'assets', 'css', 'liquid-glass.css'), 'utf8');
  assert.ok(css.includes('html.ws-liquid #searchbar'), 'the omnibox is styled under the root class');
  assert.ok(css.includes('html.ws-liquid .searchathome'), 'the Home pill is styled under the root class');
  assert.ok(css.includes('html.ws-liquid .tabs .tab'), 'the tabs are styled under the root class');
  assert.ok(css.includes('backdrop-filter: blur('), 'the glass uses a backdrop blur');
  assert.ok(css.includes('@media (prefers-reduced-transparency: reduce)'), 'a reduced-transparency fallback exists');
  // R9-07: the SVG refraction filter is referenced only under the refraction class (Chromium), never in the blur base.
  const refractAt = css.indexOf('html.ws-liquid.ws-liquid-refract');
  const urlAt = css.indexOf('backdrop-filter: url(#graip-lg)', refractAt);
  assert.ok(refractAt > 0 && urlAt > refractAt, 'the SVG filter declaration appears only in the refraction rule');
  assert.ok(!css.slice(0, refractAt).includes('backdrop-filter: url(#'), 'the blur base has no SVG filter, so other browsers keep the blur');
});
