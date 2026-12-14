'use strict';
// O1-23: the displacement math and the support gate run for real in a VM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'liquid-glass.js'), 'utf8');
  const ctx = { document: { body: null, documentElement: {} } }; // no body: the DOM half returns early
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return ctx.GraipLiquidGlass;
}

test('O1-23: the map is neutral at the centre and pushes inward at each edge', () => {
  const L = load();
  const w = 200, h = 60;
  const mid = L.pixelDisplacement(100, 30, w, h, 24);
  assert.deepEqual([mid[0], mid[1], mid[3]], [128, 128, 255], 'centre: no push');
  const left = L.pixelDisplacement(0, 30, w, h, 24);
  const right = L.pixelDisplacement(w - 1, 30, w, h, 24);
  assert.ok(left[0] > 128, 'left edge pushes toward the inside (red above 128)');
  assert.ok(right[0] < 128, 'right edge pushes toward the inside (red below 128)');
  const top = L.pixelDisplacement(100, 0, w, h, 24);
  assert.ok(top[1] > 128, 'top edge pushes down (green above 128)');
  assert.equal(L.pixelDisplacement(100, 30, w, h, 24)[2], 128, 'blue is unused');
});

test('O1-23: the bend stays within the bezel band', () => {
  const L = load();
  const deep = L.pixelDisplacement(60, 30, 200, 60, 24);  // 60 px from the left edge: outside the bezel
  assert.equal(deep[0], 128, 'no push beyond the bezel');
});

test('O1-23: support needs backdrop-filter with an SVG url() reference; otherwise the toggle is disabled', () => {
  const L = load();
  assert.equal(L.supportedBy(undefined), false);
  assert.equal(L.supportedBy({ supports: () => false }), false);
  let asked = null;
  assert.equal(L.supportedBy({ supports: (prop, value) => { asked = [prop, value]; return true; } }), true);
  assert.deepEqual(asked, ['backdrop-filter', 'url(#x)']);
});

test('O1-23: low-memory devices get one displacement pass; 8 GB and up get three', () => {
  const L = load();
  assert.equal(L.passesFor(4), 1);
  assert.equal(L.passesFor(undefined), 1, 'unknown memory is treated as low');
  assert.equal(L.passesFor(8), 3);
});

test('O1-23: Liquid Glass is a separate pref, off by default, and validated as a boolean', () => {
  const C = require('../assets/js/workspace-core.js');
  assert.equal(C.defaults.liquid, false, 'off by default');
  assert.equal(C.defaults.glass, false, 'independent of Glass panels');
  assert.equal(C.valid('liquid', true), true);
  assert.equal(C.valid('liquid', 'on'), false, 'a non-boolean is rejected');
  assert.deepEqual(C.parse(JSON.stringify({ liquid: true })).liquid, true);
  assert.equal(C.parse(JSON.stringify({ liquid: 'yes' })).liquid, false, 'bad storage falls back to off');
  assert.ok(C.lookKeys.includes('liquid'));
});
