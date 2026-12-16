'use strict';
// Round 7b tile sheet (CR-09 reset clears inline animation styles, CR-10 Back ends a busy sheet)
// run for real in a VM with the shared fake document. The animations never finish on their own,
// so the sheet stays in its busy state until the test ends it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createFakeDocument } = require('./helpers/fake-dom');

function loadSheet() {
  const doc = createFakeDocument();
  const animations = [];
  const originalCreate = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = originalCreate(tag);
    // className maps onto the class attribute, as in a real DOM, so selectors see it.
    Object.defineProperty(el, 'className', {
      get() { return this.attrs.class || ''; },
      set(value) { this.attrs.class = String(value); },
    });
    // innerHTML is not parsed by the fake DOM, so a tile's label span is supplied directly.
    if (tag === 'button') el.querySelector = () => originalCreate('span');
    el.animate = (frames, options) => {
      const anim = { frames, options, onfinish: null, cancel() {}, commitStyles() {} };
      animations.push(anim);
      return anim;
    };
    return el;
  };
  // Comment anchors are not in the fake DOM; a plain node stands in for them.
  doc.createComment = () => originalCreate('span');
  const popstate = [];
  const ctx = {
    document: doc,
    console,
    getComputedStyle: () => ({ transform: 'none', opacity: '1' }),
    // Only the phone breakpoint matches; reduced motion stays off so the animation path runs.
    matchMedia: (query) => ({ matches: query === '(max-width: 699px)' }),
    addEventListener: (type, fn) => popstate.push([type, fn]),
    history: { pushState() {}, back() {} },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'tile-sheet.js'), 'utf8'), ctx, { filename: 'tile-sheet.js' });
  const area = doc.createElement('div');
  doc.body.append(area);
  const widgetNode = doc.createElement('div');
  widgetNode.attrs.id = 'clock-widget';
  doc.body.append(widgetNode);
  ctx.GraipTileSheet.render(area, [{ key: 'clock', label: 'Clock', icon: 'ri-time-line', node: widgetNode }]);
  const tile = doc.querySelector('.ws-tile');
  return { ctx, doc, animations, tile, sheet: doc.getElementById('ws-tile-sheet') || doc.querySelector('#ws-tile-sheet') };
}

test('CR-10: Close waits while the sheet is busy, Back (fromPop) ends it at once', () => {
  const { ctx, tile, sheet } = loadSheet();
  assert.ok(tile, 'the tile is rendered');
  tile.click();
  assert.equal(sheet.hidden, false, 'the sheet opens');
  // A close button press during the open animation is ignored: the sheet is still open.
  ctx.GraipTileSheet.close();
  assert.equal(sheet.hidden, false, 'the close press waits for the animation');
  // Back during the same animation ends the sheet at once.
  ctx.GraipTileSheet.close(true);
  assert.equal(sheet.hidden, true, 'Back closes the busy sheet immediately');
  assert.equal(tile.attrs['aria-expanded'], 'false');
});

test('CR-09: reset() clears the inline transform and opacity an animation left behind', () => {
  const { ctx, tile, sheet, doc } = loadSheet();
  tile.click();
  sheet.style.transform = 'translate(20px, 100px) scale(0.2, 0.2)';
  sheet.style.opacity = '0.5';
  const sheetBody = doc.querySelector('.ws-tile-body');
  sheetBody.style.opacity = '0.3';
  ctx.GraipTileSheet.reset();
  assert.equal(sheet.style.transform, '', 'the transform is cleared');
  assert.equal(sheet.style.opacity, '', 'the sheet opacity is cleared');
  assert.equal(sheetBody.style.opacity, '', 'the sheet body opacity is cleared');
  assert.equal(sheet.hidden, true, 'the sheet is hidden');
});
