'use strict';
// O1-02: behavioral checks of the Welcome title logic (real workspace-core.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../assets/js/workspace-core.js');
const { fakeStorage } = require('./helpers/fake-dom');

const MIN = 60 * 1000;

test('O1-02: a first visit shows "Welcome to graip" and records the visit', () => {
  const local = fakeStorage(), session = fakeStorage();
  const s = C.welcomeState(local, session, 1000);
  assert.equal(s.title, 'Welcome to graip');
  assert.equal(JSON.parse(local.getItem('graip:visits')).n, 1);
});

test('O1-02: a returning visitor after more than 30 minutes sees "Welcome back" once per tab', () => {
  const local = fakeStorage(), session = fakeStorage();
  C.welcomeState(local, session, 0);
  const back = C.welcomeState(local, session, 31 * MIN);
  assert.equal(back.title, 'Welcome back to graip');
  assert.equal(back.returning, true);
  // Same tab session: the next dialog reverts to the plain title.
  assert.equal(C.welcomeState(local, session, 62 * MIN).title, 'Welcome to graip');
});

test('O1-02: a return within 30 minutes is not "back"', () => {
  const local = fakeStorage(), session = fakeStorage();
  C.welcomeState(local, session, 0);
  assert.equal(C.welcomeState(local, session, 29 * MIN).title, 'Welcome to graip');
});

test('O1-02: a new tab session (cleared session flag) shows "back" again', () => {
  const local = fakeStorage();
  C.welcomeState(local, fakeStorage(), 0);
  assert.equal(C.welcomeState(local, fakeStorage(), 40 * MIN).title, 'Welcome back to graip');
});

test('O1-02: storage that throws falls back to "Welcome to graip" without an error', () => {
  const throwing = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
    removeItem() { throw new Error('blocked'); },
  };
  let s;
  assert.doesNotThrow(() => { s = C.welcomeState(throwing, throwing, 99 * MIN); });
  assert.equal(s.title, 'Welcome to graip');
  assert.equal(s.returning, false);
});

test('O1-02: a write that fails (probe) never claims a return', () => {
  const readOnly = fakeStorage({ 'graip:visits': JSON.stringify({ first: 0, last: 0, n: 1 }) });
  readOnly.setItem = () => { throw new Error('quota'); };
  assert.equal(C.welcomeState(readOnly, fakeStorage(), 99 * MIN).title, 'Welcome to graip');
});

test('O1-02: corrupt stored visit data is ignored', () => {
  const local = fakeStorage({ 'graip:visits': '{not json' });
  assert.equal(C.welcomeState(local, fakeStorage(), 5).title, 'Welcome to graip');
});
