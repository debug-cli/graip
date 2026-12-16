'use strict';
// R7b CR-03/04/05/06: the Home tiles, the calculator labels and the timer run through the real
// workspace.js in the fake DOM shell.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeStorage, loadShell, findAllWhere } = require('./helpers/fake-dom');

function shellSetup(ctx, doc) {
  const home = doc.createElement('div');
  home.id = 'homeContent';
  doc.body.append(home);
}

function homeShell(prefs) {
  const storage = fakeStorage({ graip_workspace: JSON.stringify(Object.assign({ tourDone: true }, prefs)) });
  return loadShell({ setup: shellSetup, storage });
}

// findAllWhere searches from the document root only; this searches below one node.
function within(node, pred, out = []) {
  for (const child of node.children || []) {
    if (pred(child)) out.push(child);
    within(child, pred, out);
  }
  return out;
}

const byText = (doc, text, cls) => findAllWhere(doc, (n) => n.tagName === 'BUTTON' && n.textContent === text && (!cls || (n.attrs.class || '').includes(cls)))[0];

test('CR-03: calculator keys are announced by their visible key, and the log label stays neutral', () => {
  const { doc } = homeShell({ calc: true });
  const seven = byText(doc, '7', 'ws-calc') || findAllWhere(doc, (n) => n.tagName === 'BUTTON' && n.textContent === '7')[0];
  assert.equal(seven.attrs['aria-label'], '7');
  assert.equal(seven.attrs['data-log-label'], 'calc digit');
  const plus = findAllWhere(doc, (n) => n.tagName === 'BUTTON' && n.textContent === '+')[0];
  assert.equal(plus.attrs['aria-label'], 'plus');
  assert.equal(plus.attrs['data-log-label'], 'calc operator');
  const equals = findAllWhere(doc, (n) => n.tagName === 'BUTTON' && n.textContent === '=')[0];
  assert.equal(equals.attrs['aria-label'], 'equals');
  assert.equal(equals.attrs['data-log-label'], 'calc equals');
});

test('CR-06: a running timer keeps running when Home rebuilds the tiles', () => {
  const { doc } = homeShell({ timer: true, calendar: true });
  const start = findAllWhere(doc, (n) => n.tagName === 'BUTTON' && n.textContent === 'Start')[0];
  assert.ok(start, 'the timer shows a Start button');
  start.click();
  const pauseBefore = findAllWhere(doc, (n) => n.tagName === 'BUTTON' && n.textContent === 'Pause');
  assert.equal(pauseBefore.length, 1, 'the timer is running');
  // Changing a tile in the editor rebuilds Home. Open the editor from its Edit button, then toggle Calendar.
  byText(doc, 'Edit').click();
  const dialog = findAllWhere(doc, (n) => n.tagName === 'DIALOG')[0];
  const cal = within(dialog, (n) => n.tagName === 'INPUT' && n.attrs.type === 'checkbox')
    .find((cb) => cb.attrs['aria-label'] === 'Calendar');
  assert.ok(cal, 'the Calendar tile checkbox is in the editor');
  // R10-37: five seconds pass while the editor is open, so the rebuilt clock must show them.
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 5000;
    cal.checked = false;
    cal.onchange();
  } finally {
    Date.now = realNow;
  }
  const pauseAfter = findAllWhere(doc, (n) => n.tagName === 'BUTTON' && n.textContent === 'Pause');
  assert.equal(pauseAfter.length, 1, 'the rebuilt timer still shows the running clock');
  const readout = findAllWhere(doc, (n) => n.attrs && n.attrs.class === 'ws-timer-out')[0];
  assert.ok(readout, 'the rebuilt timer has its readout');
  assert.ok(Number(readout.textContent.split(':')[1]) >= 4, `the rebuilt clock advanced (shows ${readout.textContent})`);
});

test('CR-04: switching the top-centre pill in the Home tiles editor shows or hides it at once', () => {
  const { doc } = homeShell({ pill: false });
  assert.equal(findAllWhere(doc, (n) => n.attrs && n.attrs.id === 'ws-pill')[0], undefined);
  byText(doc, 'Edit').click();
  const dialog = findAllWhere(doc, (n) => n.tagName === 'DIALOG')[0];
  const pill = within(dialog, (n) => n.tagName === 'INPUT' && n.attrs.type === 'checkbox')
    .find((cb) => cb.attrs['aria-label'] === 'Top-center clock pill');
  assert.ok(pill, 'the pill checkbox is in the editor');
  pill.checked = true;
  pill.onchange();
  assert.ok(findAllWhere(doc, (n) => n.attrs && n.attrs.id === 'ws-pill')[0], 'the pill renders without a reload');
});

test('CR-05: opening the tiles editor keeps the Edit button in place', () => {
  const { doc } = homeShell({});
  const before = byText(doc, 'Edit');
  assert.ok(before, 'the Edit button renders');
  before.click();
  assert.equal(byText(doc, 'Edit'), before, 'the same Edit node is still on the page');
});
