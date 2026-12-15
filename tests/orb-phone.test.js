'use strict';
// R8-03 (update): the assistant orb is visible at rest on the phone tier, with no mouse input.
// cursor.js runs for real in a VM with stubs for the few DOM calls it makes (no JSDOM).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'cursor.js'), 'utf8');

function makeEl(id) {
  const listeners = {};
  return {
    id,
    style: {},
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    matches(sel) { return sel === ':popover-open' && this.open === true; },
    showPopover() { this.open = true; },
    hidePopover() { this.open = false; },
    addEventListener() {},
    _listeners: listeners,
  };
}

// phone: whether (max-width: 640px) matches. stored: the localStorage map. existing: a static orb in the page.
function load({ phone, stored, existing, width = 427, height = 952 }) {
  const frames = [];
  const windowListeners = {};
  const byId = {};
  if (existing) byId['cursor-thank-you-zxs'] = existing;
  const body = { appendChild(node) { if (node.id) byId[node.id] = node; return node; } };
  const doc = {
    body,
    head: { appendChild() {} },
    getElementById: (id) => byId[id] || null,
    createElement: () => makeEl(''),
    querySelectorAll: () => [],
  };
  const win = {
    innerWidth: width,
    innerHeight: height,
    matchMedia: (q) => ({ matches: phone && q.indexOf('max-width: 640px') !== -1 }),
    getComputedStyle: (el) => ({ opacity: el && el.style && el.style.opacity !== undefined ? String(el.style.opacity || '1') : '1' }),
    addEventListener: (type, fn, opts) => { (windowListeners[type] = windowListeners[type] || []).push(fn); },
    removeEventListener(type, fn) { windowListeners[type] = (windowListeners[type] || []).filter((f) => f !== fn); },
  };
  const ctx = {
    document: doc,
    window: win,
    localStorage: { getItem: (k) => (Object.prototype.hasOwnProperty.call(stored || {}, k) ? stored[k] : null) },
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame() {},
    Date,
    Math,
    console,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx);
  const orb = byId['cursor-thank-you-zxs'] || null;
  // run one animation frame at a time
  const frame = () => { const f = frames.shift(); if (f) f(); };
  const fire = (type, data) => (windowListeners[type] || []).forEach((fn) => fn(data));
  return { orb, frame, fire, frames, windowListeners, doc };
}

test('R8-03: on the phone tier the orb is visible at rest with no mouse input', () => {
  const { orb, frame } = load({ phone: true, stored: {} });
  assert.ok(orb, 'the orb is created on the phone tier');
  assert.equal(orb.style.opacity, '1', 'visible at load');
  frame();
  assert.equal(orb.style.opacity, '1', 'still visible after a frame');
});

test('R8-03: the orb does not fade after idle on the phone tier', () => {
  const { orb, frame } = load({ phone: true, stored: {} });
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 5000;
    frame(); frame();
    assert.equal(orb.style.opacity, '1', 'five seconds with no input: still visible');
  } finally {
    Date.now = realNow;
  }
});

test('R8-03: a touch moves the orb toward the finger', () => {
  const { orb, frame, fire } = load({ phone: true, stored: {} });
  fire('touchmove', { touches: [{ clientX: 100, clientY: 200 }] });
  for (let i = 0; i < 200; i++) frame();
  const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(orb.style.transform || '');
  assert.ok(m, 'the transform is set');
  assert.ok(Math.abs(Number(m[1]) - 92) < 1, `x near 100 - 8 (got ${m[1]})`);
  assert.ok(Math.abs(Number(m[2]) - 192) < 1, `y near 200 - 8 (got ${m[2]})`);
});

test('R8-03: the orb starts at the centre of the viewport, not at the top-left corner', () => {
  const { orb, frame } = load({ phone: true, stored: {}, width: 360, height: 740 });
  frame();
  const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(orb.style.transform || '');
  assert.ok(m, 'the transform is set');
  assert.ok(Math.abs(Number(m[1]) - (180 - 8)) < 1, 'x at the centre');
  assert.ok(Math.abs(Number(m[2]) - (370 - 8)) < 1, 'y at the centre');
});

test('R8-03: on the desktop tier nothing is created and no input listeners are added', () => {
  const { orb, windowListeners } = load({ phone: false, stored: {}, width: 1366, height: 633 });
  assert.equal(orb, null, 'no orb on desktop');
  assert.equal((windowListeners.touchmove || []).length, 0);
  assert.equal((windowListeners.mousemove || []).length, 0);
});

test('R8-03: Reduced Motion still switches the orb off on the phone tier', () => {
  const { orb } = load({ phone: true, stored: { graip_reduceMotion: 'yes' } });
  assert.equal(orb, null, 'the orb is not started under Reduced Motion');
});

test('R8-03: an explicit custom-cursor "no" still switches the orb off on the phone tier', () => {
  const { orb } = load({ phone: true, stored: { graip_customCursor: 'no' } });
  assert.equal(orb, null);
});

test('R8-03: an existing static orb is shown at rest when adopted on the phone tier', () => {
  const existing = makeEl('cursor-thank-you-zxs');
  existing.style.opacity = '0';
  const { orb } = load({ phone: true, stored: {}, existing });
  assert.equal(orb, existing, 'the static orb is adopted, not duplicated');
  assert.equal(orb.style.opacity, '1');
});
