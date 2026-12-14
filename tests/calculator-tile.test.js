'use strict';
// O1-09: the calculator tile is a real widget. It appears only when its pref is on,
// computes left to right through the real workspace.js, and never logs what was typed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeStorage, loadShell, findAllWhere } = require('./helpers/fake-dom');

function shellSetup(ctx, doc) {
  const home = doc.createElement('div');
  home.id = 'homeContent';
  doc.body.append(home);
}

function calcShell() {
  const storage = fakeStorage({ graip_workspace: JSON.stringify({ tourDone: true, calc: true }) });
  return loadShell({ setup: shellSetup, storage });
}

// Keys are picked by their visible text, the way a reader sees them.
function key(doc, text) {
  const button = findAllWhere(doc, (n) => n.tagName === 'BUTTON' && n.textContent === text && !!n.parentNode && n.parentNode.attrs.class === 'ws-calc-keys')[0];
  assert.ok(button, `key ${text} renders`);
  return button;
}

function type(doc, keys) {
  for (const k of keys) key(doc, k).click();
}

function readout(doc) {
  const out = findAllWhere(doc, (n) => n.tagName === 'OUTPUT')[0];
  return out ? out.textContent : null;
}

test('O1-09: the calculator tile renders only when its pref is on', () => {
  const off = loadShell({ setup: shellSetup, storage: fakeStorage({ graip_workspace: JSON.stringify({ tourDone: true }) }) });
  assert.equal(readout(off.doc), null, 'no calculator while the pref is off');
  const on = calcShell();
  assert.equal(readout(on.doc), '0', 'the calculator starts at 0');
});

test('O1-09: keys compute left to right, with decimals and clear', () => {
  const { doc } = calcShell();
  type(doc, ['7', '+', '8', '=']);
  assert.equal(readout(doc), '15');
  type(doc, ['2', '×', '4', '.', '5', '=']);
  assert.equal(readout(doc), '9', 'after =, a new digit starts a fresh entry: 2 × 4.5');
  type(doc, ['C']);
  assert.equal(readout(doc), '0');
});

test('O1-09: dividing by zero shows Error, and the next digit starts over', () => {
  const { doc } = calcShell();
  type(doc, ['9', '÷', '0', '=']);
  assert.equal(readout(doc), 'Error');
  type(doc, ['3']);
  assert.equal(readout(doc), '3');
});
