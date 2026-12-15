'use strict';
// Round 7b behavior checks that run the real shell scripts in VM contexts.
// CR-27: the game bubble waits for the overlay handler. CR-16 / CR-24 / CR-22 are checked in
// the browser (see the round notes), because their code lives inside pages.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createFakeDocument } = require('./helpers/fake-dom');

function loadBubble({ ready }) {
  const doc = createFakeDocument();
  const make = (id) => { const el = doc.createElement('div'); el.setAttribute('id', id); doc.body.append(el); return el; };
  doc.body.appendChild = (node) => { doc.body.append(node); return node; };
  const bubble = make('graip-bubble');
  make('gameOverlay');
  make('gameframe');
  const listeners = {};
  const ctx = {
    document: doc,
    console,
    matchMedia: (query) => ({ matches: query.indexOf('max-width: 699px') !== -1 || query.indexOf('pointer: coarse') !== -1, addEventListener() {} }),
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    dispatchEvent(event) { (listeners[event.type] || []).forEach((fn) => fn(event)); return true; },
    innerWidth: 390, innerHeight: 844,
    getComputedStyle: () => ({ getPropertyValue: () => '', transform: 'none' }),
    setTimeout, clearTimeout, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  };
  if (ready) ctx.GraipOverlayReady = true;
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'game-bubble.js'), 'utf8'), ctx, { filename: 'game-bubble.js' });
  return { ctx, bubble, doc };
}

test('CR-27: the game bubble stays hidden until the overlay handler is installed, then shows on a phone', () => {
  const { ctx, bubble } = loadBubble({ ready: false });
  assert.equal(bubble.hidden, true, 'hidden while the overlay is not ready');
  // play.html installs the overlay and announces it.
  ctx.GraipOverlayReady = true;
  ctx.dispatchEvent({ type: 'graipOverlayReady' });
  assert.equal(bubble.hidden, false, 'the bubble appears once the overlay announces readiness');
});

test('CR-27: a page that is already ready shows the bubble on load', () => {
  const { bubble } = loadBubble({ ready: true });
  assert.equal(bubble.hidden, false);
});

// CR-23: a click on a private letter key is logged through the real logger without its letter.
const { loadShell } = require('./helpers/fake-dom');
test('CR-23: a click on a private on-screen letter is logged as a private control, never as the letter', () => {
  const clickHandlers = [];
  const shell = loadShell({ setup: (ctx, doc) => {
    doc.addEventListener = (type, fn) => { if (type === 'click') clickHandlers.push(fn); };
  } });
  const doc = shell.doc;
  const keyboard = doc.createElement('div');
  keyboard.setAttribute('id', 'word-keyboard');
  keyboard.setAttribute('data-log-private', '');
  doc.body.append(keyboard);
  const letter = doc.createElement('button');
  letter.setAttribute('data-log-label', 'word key');
  letter.textContent = 'Q';
  keyboard.append(letter);
  clickHandlers.forEach((fn) => fn({ target: letter }));
  const clicks = shell.ctx.GraipLog.entries().filter((e) => String(e.message).indexOf('clicked') === 0);
  assert.equal(clicks.length, 1, 'the click is logged');
  assert.equal(clicks[0].message, 'clicked button (private)');
  assert.ok(!JSON.stringify(shell.ctx.GraipLog.entries()).includes('Q'), 'the letter never reaches the log');
});

// O2-01: Settings switches announce role=switch and keep aria-checked in step with the checkbox.
const Core = require('../assets/js/workspace-core.js');
test('O2-01: a Settings switch has role=switch and aria-checked that follows every change', () => {
  const doc = createFakeDocument();
  const box = doc.createElement('input');
  box.setAttribute('type', 'checkbox');
  box.checked = false;
  Core.decorateSwitch(box);
  assert.equal(box.attrs.role, 'switch');
  assert.equal(box.attrs['aria-checked'], 'false');
  // Keyboard (Space) and pointer both end in a change event; aria-checked must follow each one.
  box.checked = true;
  box.dispatchEvent({ type: 'change', target: box });
  assert.equal(box.attrs['aria-checked'], 'true');
  box.checked = false;
  box.dispatchEvent({ type: 'change', target: box });
  assert.equal(box.attrs['aria-checked'], 'false');
});

test('O2-01: decorating a missing control is a no-op, so pages without Settings still load', () => {
  assert.equal(Core.decorateSwitch(null), null);
  assert.equal(Core.decorateSwitch(undefined), undefined);
});
