'use strict';
// R7b-01/02/03 / R8-01: which Liquid Glass targets count as shown, run for real in a VM with a small
// DOM tree. Glass is a CSS blur now (no per-element SVG filters), so these tests check the decision
// and the count: a target inside a hidden browser frame is not counted, and a re-check of an unchanged
// page logs nothing new.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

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

function makeNode(props, parent) {
  return {
    id: props.id || '',
    classes: (props.cls || '').split(' ').filter(Boolean),
    children: [],
    parentElement: parent || null,
    display: props.display || 'block',
    visibility: 'visible',
    opacity: props.opacity === undefined ? '1' : String(props.opacity),
    rects: props.rects === undefined ? [{ width: 120, height: 40 }] : props.rects,
    getClientRects() { return this.rects; },
  };
}

function harness(prefs) {
  const logged = [];
  const classes = [];
  const root = makeNode({ id: 'root' });
  const doc = {
    body: root,
    documentElement: { classList: { toggle: (name, on) => { const has = classes.includes(name); if (on && !has) classes.push(name); if (!on && has) classes.splice(classes.indexOf(name), 1); return !!on; }, contains: (n) => classes.includes(n) } },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => { n.children.forEach((c) => { if (selectorMatches(c, sel)) out.push(c); walk(c); }); };
      walk(root);
      return out;
    },
    addEventListener() {},
  };
  const ctx = {
    document: doc,
    localStorage: { getItem: (k) => (k === 'graip_workspace' ? JSON.stringify(prefs || { liquid: true }) : null) },
    CSS: { supports: () => true },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: (n) => ({ display: n.display, visibility: n.visibility, opacity: n.opacity }),
    GraipLog: { info: (cat, msg, data) => logged.push({ cat, msg, data }) },
    addEventListener() {},
    setTimeout: () => 0,
    clearTimeout() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'liquid-glass.js'), 'utf8'), ctx);
  // a tree: #ws-pill is the Home pill (absent in the browser view); the browser frame holds the top bar.
  const tree = {};
  tree.home = makeNode({ cls: 'home' }, root); root.children.push(tree.home);
  tree.searchathome = makeNode({ cls: 'searchathome' }, tree.home); tree.home.children.push(tree.searchathome);
  tree.browser = makeNode({ id: 'browser', cls: 'browser-container' }, root); root.children.push(tree.browser);
  tree.controls = makeNode({ cls: 'browser-controls' }, tree.browser); tree.browser.children.push(tree.controls);
  tree.bar = makeNode({ id: 'searchbar' }, tree.controls); tree.controls.children.push(tree.bar);
  tree.tabs = makeNode({ cls: 'tabs' }, tree.controls); tree.controls.children.push(tree.tabs);
  tree.list = [0, 1, 2].map(() => { const t = makeNode({ cls: 'tab' }, tree.tabs); tree.tabs.children.push(t); return t; });
  // the module's own refresh at load ran before this tree existed; start the log from here.
  logged.length = 0;
  return { api: ctx.GraipLiquid, pure: ctx.GraipLiquidGlass, logged, classes, tree, doc };
}

function countShownTargets(h) {
  let n = 0;
  h.pure.TARGETS.forEach((sel) => h.doc.querySelectorAll(sel).forEach(() => { n++; }));
  return n;
}

test('R7b-02: with Liquid Glass on, Home and the browser targets are counted (the Home pill and the tabs)', () => {
  const h = harness();
  assert.equal(h.api.refresh(), true);
  assert.ok(h.classes.includes('ws-liquid'), 'the root class is set');
  assert.equal(countShownTargets(h) >= 5, true, 'Home pill, omnibox and tabs are all found');
});

test('R7b-01: the omnibox inside a hidden browser frame is not counted, though its own opacity is 1', () => {
  const h = harness();
  h.tree.browser.opacity = '0';
  assert.equal(h.tree.bar.opacity, '1', 'the omnibox itself is fully opaque');
  h.api.refresh();
  const decision = h.logged.find((e) => e.msg === 'liquid glass decision');
  assert.ok(decision, 'the decision is logged');
  assert.equal(decision.data.targets, 1, 'only the Home pill counts; the frame at opacity 0 hides the omnibox and tabs');
});

test('R7b-02: the browser view counts the omnibox and tabs once they are shown', () => {
  const h = harness();
  h.tree.searchathome.display = 'none';
  h.api.refresh();
  const decision = h.logged.find((e) => e.msg === 'liquid glass decision');
  assert.equal(decision.data.targets, 1 + 3, 'the omnibox and three tabs count; the hidden Home pill does not');
});

test('R7b-03: an idle refresh that changes nothing logs nothing new', () => {
  const h = harness();
  h.api.refresh();
  h.api.refresh();
  h.api.refresh();
  assert.equal(h.logged.filter((e) => e.msg === 'liquid glass decision').length, 1);
});

test('R7b-03: a change to the target count is logged again', () => {
  const h = harness();
  h.api.refresh();
  h.tree.browser.opacity = '0';
  h.api.refresh();
  assert.equal(h.logged.filter((e) => e.msg === 'liquid glass decision').length, 2);
});

test('Liquid Glass off: the root class is removed and no target is counted', () => {
  const h = harness({ liquid: false });
  h.classes.push('ws-liquid');
  // the decision changes from its load-time value (no pref) to off with a shown page: logged once
  assert.equal(h.api.refresh(), false);
  assert.equal(h.classes.includes('ws-liquid'), false);
  // a page that asks for glass but has it off is still logged; no target is counted
  h.api.apply(true);
  h.api.apply(false);
  const decisions = h.logged.filter((e) => e.msg === 'liquid glass decision');
  assert.ok(decisions.length >= 1, 'the off decision is logged');
  assert.equal(decisions[decisions.length - 1].data.on, false);
  assert.equal(decisions[decisions.length - 1].data.targets, 0);
});
