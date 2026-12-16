'use strict';
// O1-34: the bubble's pure logic runs for real in a VM (no browser, no regex on source).
// The DOM wiring returns early when the page has no #graip-bubble, which is also tested.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Objects made inside the VM context have another prototype; compare plain copies.
const plain = (v) => JSON.parse(JSON.stringify(v));

function load() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'game-bubble.js'), 'utf8');
  const ctx = { document: { getElementById: () => null } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(source, ctx); // must not throw on a page without the bubble
  return ctx.GraipBubble;
}

test('O1-34: the spring settles onto its target and overshoots (a 1-2 bounce feel)', () => {
  const B = load();
  let pos = 0, vel = 0, overshoot = 0, frames = 0;
  while (frames < 600) {
    const s = B.springStep(pos, vel, 100, 1 / 60);
    pos = s.pos; vel = s.vel; frames++;
    overshoot = Math.max(overshoot, pos - 100);
    if (B.isSettled(pos, vel, 100)) break;
  }
  assert.ok(B.isSettled(pos, vel, 100), 'the spring settles');
  assert.ok(frames < 120, `settles within about 2 seconds (took ${frames} frames)`);
  assert.ok(overshoot > 0, 'the spring overshoots the target');
});

test('O1-34: bounds keep a 56px bubble inside 12px margins plus safe-area insets', () => {
  const B = load();
  const b = B.bounds(390, 844, { top: 47, right: 0, bottom: 34, left: 0 });
  assert.deepEqual(plain(b), { minX: 12, maxX: 390 - 56 - 12, minY: 12 + 47, maxY: 844 - 56 - 12 - 34 });
  assert.equal(B.edgeX('left', b), b.minX);
  assert.equal(B.edgeX('right', b), b.maxX);
});

test('O1-34: a release projects 200 ms ahead and picks the nearer side', () => {
  const B = load();
  const b = B.bounds(400, 800, {});
  // Starts left of centre and flicks right: the projection crosses the midline, so it lands right.
  const flickRight = B.releaseTarget({ x: 120, y: 300 }, { x: 0.9, y: 0 }, 400, b);
  assert.equal(flickRight.side, 'right');
  assert.equal(flickRight.x, b.maxX);
  // Same start, no velocity: stays left.
  const still = B.releaseTarget({ x: 120, y: 300 }, { x: 0, y: 0 }, 400, b);
  assert.equal(still.side, 'left');
  assert.equal(still.x, b.minX);
});

test('O1-34: release velocity is clamped to 3 px per ms and the vertical target stays in bounds', () => {
  const B = load();
  const b = B.bounds(400, 800, {});
  const wild = B.releaseTarget({ x: 100, y: 300 }, { x: 50, y: 50 }, 400, b);
  assert.equal(wild.vx, 3000, 'velocity is capped at 3 px/ms, reported as px/s');
  assert.equal(wild.vy, 3000);
  assert.ok(wild.y <= b.maxY && wild.y >= b.minY, 'clamped vertically');
});

test('O1-34: the saved position round-trips and rejects anything else', () => {
  const B = load();
  assert.deepEqual(plain(B.parseStored(B.formatStored('left', 0.4))), { side: 'left', yRatio: 0.4 });
  assert.deepEqual(plain(B.parseStored(B.formatStored('right', 1))), { side: 'right', yRatio: 1 });
  assert.equal(B.parseStored('up-0.5'), null, 'unknown side');
  assert.equal(B.parseStored('left-2'), null, 'ratio out of range');
  assert.equal(B.parseStored('<script>'), null, 'junk');
  assert.equal(B.parseStored(null), null, 'missing value');
});

test('O1-34: ratio <-> y maps both ways across the vertical bounds', () => {
  const B = load();
  const b = B.bounds(400, 800, {});
  assert.equal(B.yFromRatio(0, b), b.minY);
  assert.equal(B.yFromRatio(1, b), b.maxY);
  assert.equal(B.ratioFromY(B.yFromRatio(0.25, b), b).toFixed(2), '0.25');
});
