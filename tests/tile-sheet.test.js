'use strict';
// O1-29/36: the tile grid column rule and the FLIP transform run for real in a VM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'tile-sheet.js'), 'utf8');
  const ctx = { document: { body: null, documentElement: {} } }; // no body: the DOM half returns early
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return ctx.GraipTileSheet;
}

test('O1-29: four columns of tiles, three under 380px', () => {
  const T = load();
  assert.equal(T.columnsFor(427), 4);
  assert.equal(T.columnsFor(412), 4);
  assert.equal(T.columnsFor(380), 4);
  assert.equal(T.columnsFor(379), 3);
  assert.equal(T.columnsFor(360), 3);
});

test('O1-29: the FLIP transform maps the tile box onto the sheet box (origin top-left)', () => {
  const T = load();
  const tile = { left: 20, top: 400, width: 90, height: 90 };
  const sheet = { left: 0, top: 300, width: 400, height: 500 };
  assert.equal(T.flipTransform(tile, sheet), 'translate(20px, 100px) scale(0.225, 0.18)');
  // Mapping a box onto itself is the identity.
  assert.equal(T.flipTransform(sheet, sheet), 'translate(0px, 0px) scale(1, 1)');
});
