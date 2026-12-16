'use strict';
// O1-52 / O1-53 / O1-54 / n5-4: the shared debug log, run through the real log.js.
// A "frame" is a context whose top is the shell context, so its entries travel
// through top.GraipLog._ingest exactly as they do in the browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadShell, fakeStorage } = require('./helpers/fake-dom');

const messages = (log) => log.entries().map((e) => e.message);

test('O1-54: "debug log ready" is logged once, by the top shell only', () => {
  const shell = loadShell();
  const frame = loadShell({ topShell: shell });
  assert.equal(messages(shell.ctx.GraipLog).filter((m) => m === 'debug log ready (verbose on)').length, 1);
  assert.equal(messages(frame.ctx.GraipLog).filter((m) => m.startsWith('debug log ready')).length, 0);
  // The frame's own entries must not carry a ready line either.
  assert.ok(!messages(shell.ctx.GraipLog).some((m, i, a) => m.startsWith('debug log ready') && a.indexOf(m) !== i));
});

test('B5-2 / O1-54: a frame entry is stored in the shell log, tagged with the frame instance', () => {
  const shell = loadShell();
  const frame = loadShell({ topShell: shell });
  frame.ctx.GraipLog.action('nav', 'open tools');
  const entry = shell.ctx.GraipLog.entries().find((e) => e.message === 'open tools');
  assert.ok(entry, 'the shell stores the frame entry');
  assert.equal(entry.category, 'nav');
  assert.ok(entry.instance && entry.instance !== shell.ctx.GraipLog.entries()[0].instance, 'frame keeps its own instance');
});

test('O1-53: entries from two pages with the same seq both survive and sort by time', () => {
  const shell = loadShell();
  const log = shell.ctx.GraipLog;
  assert.equal(log._ingest({ instance: 'frameA', seq: 1, at: '2026-12-13T10:00:00.000Z', level: 'info', category: 'app', message: 'later' }), true);
  assert.equal(log._ingest({ instance: 'frameB', seq: 1, at: '2026-12-13T09:00:00.000Z', level: 'info', category: 'app', message: 'earlier' }), true);
  const mine = log.entries().filter((e) => e.instance === 'frameA' || e.instance === 'frameB');
  assert.deepEqual([...mine.map((e) => e.message)], ['earlier', 'later'], 'global order by timestamp');
  assert.equal(mine.length, 2, 'equal seq numbers from different instances do not collide');
});

test('O1-53: a repeated entry from the same instance and seq is stored once', () => {
  const shell = loadShell();
  const log = shell.ctx.GraipLog;
  const entry = { instance: 'frameA', seq: 7, at: '2026-12-13T10:00:00.000Z', level: 'info', category: 'app', message: 'dup' };
  log._ingest(entry);
  log._ingest(Object.assign({}, entry));
  assert.equal(log.entries().filter((e) => e.message === 'dup').length, 1);
});

test('O1-52: "request proxied" for one host is one entry with a count within 5 seconds', () => {
  const shell = loadShell();
  const log = shell.ctx.GraipLog;
  for (let i = 0; i < 5; i++) log.debug('proxy', 'request proxied', { url: `https://example.com/page?q=${i}` });
  log.debug('proxy', 'request proxied', { url: 'https://other.test/x' });
  const proxied = log.entries().filter((e) => e.message === 'request proxied');
  assert.equal(proxied.length, 2, 'one entry per host');
  const example = proxied.find((e) => e.data && String(e.data.url).includes('example.com'));
  assert.equal(example.data.count, 5, 'the count covers all five requests');
  assert.ok(!JSON.stringify(log.entries()).includes('q=0'), 'query strings are never logged');
  assert.equal(example.data.url, 'https://example.com/page', 'the logged address is the origin and path, with no query');
});

test('clear() cuts off older entries and keeps the "log cleared" note', () => {
  const shell = loadShell();
  const log = shell.ctx.GraipLog;
  log.info('app', 'before clear');
  log.clear();
  assert.deepEqual([...messages(log)], ['log cleared']);
  log.info('app', 'after clear');
  assert.ok(messages(log).includes('after clear'));
  assert.ok(!messages(log).includes('before clear'));
});

test('n5-4: a broadcast entry from another instance gets a local seq and keeps its instance', () => {
  const shell = loadShell();
  const log = shell.ctx.GraipLog;
  log._ingest({ instance: 'frameZ', seq: 3, at: '2026-12-13T10:00:00.000Z', level: 'info', category: 'app', message: 'z' });
  const z = log.entries().find((e) => e.message === 'z');
  assert.equal(z.instance, 'frameZ');
  assert.equal(typeof z.seq, 'number');
});

test('storage is shared: a second shell sees the first shell\'s merged entries after persist', async () => {
  const storage = fakeStorage();
  const a = loadShell({ storage });
  a.ctx.GraipLog.info('app', 'from a');
  await new Promise((resolve) => setTimeout(resolve, 900));
  const b = loadShell({ storage });
  assert.ok(messages(b.ctx.GraipLog).includes('from a'), 'a reload keeps the other tab\'s entries');
});
