'use strict';
// O1-09: the timer and the month calendar are real Home widgets. They render only when their
// prefs are on, work with no network, and never log a time, a duration or a date.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeStorage, loadShell, findAllWhere } = require('./helpers/fake-dom');

function shellSetup(ctx, doc) {
  const home = doc.createElement('div');
  home.id = 'homeContent';
  doc.body.append(home);
}

function shell(prefs) {
  const storage = fakeStorage({ graip_workspace: JSON.stringify({ tourDone: true, ...prefs }) });
  return loadShell({ setup: shellSetup, storage });
}

// Walks one subtree. The fake DOM's findAllWhere only searches from the document root.
function within(node, predicate, out = []) {
  for (const child of node.children || []) {
    if (predicate(child)) out.push(child);
    within(child, predicate, out);
  }
  return out;
}

function tile(doc, key) {
  return findAllWhere(doc, (n) => n.tagName === 'SECTION' && n.attrs['data-tile'] === key)[0] || null;
}

function byText(root, text) {
  const hit = within(root, (n) => n.tagName === 'BUTTON' && n.textContent === text)[0];
  assert.ok(hit, `button "${text}" renders`);
  return hit;
}

// Entry timestamps are removed, so a match can only come from a logged value.
function logText({ ctx }) {
  return JSON.stringify(ctx.GraipLog.entries().map(({ at, ...rest }) => rest));
}

test('O1-09: the timer and calendar tiles render only when their prefs are on', () => {
  const off = shell({});
  assert.equal(tile(off.doc, 'timer'), null);
  assert.equal(tile(off.doc, 'calendar'), null);
  const on = shell({ timer: true, calendar: true });
  assert.ok(tile(on.doc, 'timer'), 'timer tile renders');
  assert.ok(tile(on.doc, 'calendar'), 'calendar tile renders');
});

test('O1-09: the stopwatch starts, pauses, and resets without a network', () => {
  const { doc, ctx } = shell({ timer: true });
  const timer = tile(doc, 'timer');
  const out = within(timer, (n) => n.tagName === 'OUTPUT')[0];
  assert.equal(out.textContent, '00:00', 'the stopwatch starts at zero');
  byText(timer, 'Start').onclick();
  assert.equal(byText(timer, 'Pause').textContent, 'Pause', 'the main button shows Pause while running');
  byText(timer, 'Pause').onclick();
  assert.equal(byText(timer, 'Resume').textContent, 'Resume', 'a paused stopwatch can resume');
  byText(timer, 'Reset').onclick();
  assert.equal(out.textContent, '00:00');
  assert.equal(byText(timer, 'Start').textContent, 'Start');
  const log = logText({ ctx });
  assert.ok(log.includes('timer start'), 'the start is logged as an action');
  assert.ok(!/\d\d:\d\d/.test(log), 'no time value is logged');
});

test('O1-09: countdown uses the minutes box, which is locked while the clock runs', () => {
  const { doc, ctx } = shell({ timer: true });
  const timer = tile(doc, 'timer');
  byText(timer, 'Countdown').onclick();
  const out = within(timer, (n) => n.tagName === 'OUTPUT')[0];
  assert.equal(out.textContent, '05:00', 'the default countdown is five minutes');
  const minutes = within(timer, (n) => n.tagName === 'INPUT' && n.attrs['aria-label'] === 'Countdown minutes')[0];
  assert.ok(minutes, 'the minutes box has an accessible name');
  assert.equal(minutes.attrs['aria-pressed'], undefined);
  byText(timer, 'Start').onclick();
  assert.equal(minutes.disabled, true, 'the minutes box is locked while the countdown runs');
  byText(timer, 'Reset').onclick();
  assert.equal(minutes.disabled, false, 'it unlocks after reset');
  const log = logText({ ctx });
  assert.ok(log.includes('"mode":"countdown"'), 'the mode is logged');
  assert.ok(!/05:00|300000/.test(log), 'no duration is logged');
});

test('O1-09: the calendar moves between months and returns to today', () => {
  const { doc, ctx } = shell({ calendar: true });
  const cal = tile(doc, 'calendar');
  const title = within(cal, (n) => n.attrs && n.attrs.class === 'ws-cal-title')[0];
  assert.ok(title, 'the month title renders');
  const first = title.textContent;
  byText(cal, '›').onclick();
  const next = title.textContent;
  assert.notEqual(next, first, 'the next button changes the month');
  byText(cal, '‹').onclick();
  assert.equal(title.textContent, first, 'the previous button goes back');
  byText(cal, '›').onclick();
  byText(cal, 'Today').onclick();
  assert.equal(title.textContent, first, 'Today returns to the current month');
  const todays = within(cal, (n) => n.attrs && n.attrs['aria-current'] === 'date');
  assert.equal(todays.length, 1, 'today is marked once');
  assert.equal(todays[0].textContent, String(new Date().getDate()));
  const log = logText({ ctx });
  assert.ok(log.includes('calendar month'), 'navigation is logged as an action');
  assert.ok(!log.includes(first), 'no month name or date is logged');
});

test('O1-09: the timer and calendar prefs default off and reject non-boolean values', () => {
  const { ctx } = shell({});
  const core = ctx.GraipWorkspaceCore;
  assert.equal(core.defaults.timer, false);
  assert.equal(core.defaults.calendar, false);
  assert.equal(JSON.parse(JSON.stringify(core.valid('timer', true))), true);
  assert.equal(JSON.parse(JSON.stringify(core.valid('calendar', 'yes'))), false, 'a non-boolean pref is rejected');
});
