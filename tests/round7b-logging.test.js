'use strict';
// Round 7b logging fixes, run through the real log.js and sw.js in VM contexts.
// CR-30 notify on fold, CR-31 same level and status, CR-32 slots reset by clear,
// CR-33 sender seq kept, CR-34 clear generation, CR-35 local copy without a confirmed
// collection, CR-36 one owner per service-worker report.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadShell, fakeStorage } = require('./helpers/fake-dom');

// A tiny BroadcastChannel stand-in: postMessage reaches every other channel of the same name.
function makeBus() {
  const channels = [];
  class FakeChannel {
    constructor(name) { this.name = name; channels.push(this); }
    postMessage(data) {
      channels.filter((c) => c !== this && c.name === this.name)
        .forEach((c) => { if (c.onmessage) c.onmessage({ data: JSON.parse(JSON.stringify(data)) }); });
    }
    close() {}
  }
  return { channels, FakeChannel };
}

const withBus = (bus) => (ctx) => { ctx.BroadcastChannel = bus.FakeChannel; };
const messages = (log) => [...log.entries().map((e) => e.message)];
const proxied = (log) => log.entries().filter((e) => e.message === 'request proxied');

test('CR-30: folding a proxy report notifies listeners so the Debug panel shows the new count', () => {
  const shell = loadShell();
  const log = shell.ctx.GraipLog;
  const seen = [];
  log.subscribe((entry) => { if (entry.message === 'request proxied') seen.push(entry.data && entry.data.count); });
  log.debug('proxy', 'request proxied', { url: 'https://example.com/a', status: 200 });
  log.debug('proxy', 'request proxied', { url: 'https://example.com/b', status: 200 });
  log.debug('proxy', 'request proxied', { url: 'https://example.com/c', status: 200 });
  assert.equal(proxied(log).length, 1, 'the three requests share one row');
  assert.equal(seen.length, 3, 'each fold notifies, not only the first entry');
  assert.equal(seen[seen.length - 1], 3, 'the last notification carries the count');
});

test('CR-31: a warning proxy report is never folded into a debug row, and statuses stay apart', () => {
  const shell = loadShell();
  const log = shell.ctx.GraipLog;
  log.debug('proxy', 'request proxied', { url: 'https://example.com/a', status: 200 });
  log.debug('proxy', 'request proxied', { url: 'https://example.com/a', status: 200 });
  log.debug('proxy', 'request proxied', { url: 'https://example.com/a', status: 500 });
  log.warn('proxy', 'request proxied', { url: 'https://example.com/a', status: 200 });
  const rows = proxied(log);
  assert.equal(rows.length, 3, 'the 200 debug row, the 500 row and the warning stand apart');
  const ok = rows.find((e) => e.level === 'debug' && e.data.status === 200);
  assert.equal(ok.data.count, 2, 'the two debug 200 requests fold together');
  assert.equal(rows.filter((e) => e.level === 'warn').length, 1);
  assert.equal(rows.find((e) => e.level === 'warn').data.count, undefined, 'the warning is not folded');
});

test('CR-32: a clear ends the coalescing window, so the next report starts a new row', () => {
  const shell = loadShell();
  const log = shell.ctx.GraipLog;
  log.debug('proxy', 'request proxied', { url: 'https://example.com/a', status: 200 });
  log.debug('proxy', 'request proxied', { url: 'https://example.com/a', status: 200 });
  log.clear();
  log.debug('proxy', 'request proxied', { url: 'https://example.com/a', status: 200 });
  assert.deepEqual(messages(log), ['log cleared', 'request proxied']);
  assert.equal(proxied(log)[0].data.count, undefined, 'the new row does not inherit the old count');
});

test('CR-33: a broadcast entry keeps the sender seq, so two collectors with different counters both survive', () => {
  const bus = makeBus();
  const shell = loadShell({ setup: withBus(bus) });
  const log = shell.ctx.GraipLog;
  for (let i = 0; i < 7; i++) log.info('app', `local ${i}`);
  const channel = bus.channels.find((c) => c.name === 'graip-log');
  channel.onmessage({ data: { kind: 'graip-log', from: 'frameQ', entry: {
    seq: 3, at: '2026-12-13T10:00:00.000Z', level: 'info', category: 'app', message: 'remote three',
  } } });
  const remote = log.entries().find((e) => e.message === 'remote three');
  assert.ok(remote, 'the broadcast entry is stored');
  assert.equal(remote.seq, 3, 'the sender seq is kept, not replaced by the local counter');
  assert.equal(remote.instance, 'frameQ');
});

test('CR-34: after a clear, same-millisecond entries from before it are cut and later ones are kept', () => {
  const FIXED = Date.parse('2026-12-13T10:00:00.000Z');
  const setup = (ctx) => {
    class FixedDate extends Date {
      constructor(...args) { if (args.length) super(...args); else super(FIXED); }
      static now() { return FIXED; }
    }
    ctx.Date = FixedDate;
  };
  const storage = fakeStorage();
  const shell = loadShell({ setup, storage });
  const log = shell.ctx.GraipLog;
  log.info('app', 'before clear');
  log.clear();
  log.info('app', 'after clear, same millisecond');
  assert.deepEqual(messages(log), ['log cleared', 'after clear, same millisecond']);
  const stored = JSON.parse(storage.getItem('graip_debugLog'));
  assert.ok(stored.clearGen >= 1, 'the buffer records the clear generation');
});

test('CR-34: a tab that opens with a stored generation does not keep entries from before the clear', () => {
  const storage = fakeStorage({ graip_debugLog: JSON.stringify({
    version: 1, savedAt: 0, clearGen: 2,
    entries: [{ seq: 1, gen: 1, at: '2026-12-13T09:00:00.000Z', level: 'info', category: 'app', message: 'old', instance: 'x' }],
  }) });
  const shell = loadShell({ storage });
  assert.ok(!messages(shell.ctx.GraipLog).includes('old'), 'the entry from generation 1 is cut');
});

test('CR-35: a frame with no confirmed collector keeps its own copy of the entry', () => {
  const bus = makeBus();
  const shell = loadShell({ setup: withBus(bus) });
  delete shell.ctx.GraipLog._ingest;   // the top window cannot take the entry
  const frame = loadShell({ topShell: shell, setup: withBus(bus) });
  frame.ctx.GraipLog.action('nav', 'open tools');
  assert.ok(messages(frame.ctx.GraipLog).includes('open tools'), 'the frame keeps the entry it could not confirm');
});

test('CR-35: a frame whose top shell confirms the entry does not also keep a copy', () => {
  const bus = makeBus();
  const shell = loadShell({ setup: withBus(bus) });
  const frame = loadShell({ topShell: shell, setup: withBus(bus) });
  frame.ctx.GraipLog.action('nav', 'open games');
  assert.ok(messages(shell.ctx.GraipLog).includes('open games'), 'the shell stores the entry');
  assert.ok(!frame.ctx.GraipLog.entries().some((e) => e.message === 'open games'), 'no duplicate in the frame');
});

// --- CR-36: one service-worker report, one owning window -----------------------------
const SW_SOURCE = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

function loadWorker(clients) {
  const sent = [];
  const fakeClients = clients.map((c) => ({
    url: c.url,
    frameType: c.frameType,
    postMessage(message) { sent.push({ client: c.name, message }); },
  }));
  const context = vm.createContext({
    URL, Response, Promise, Set, Map, JSON, Date, Math, Object, Array, String, Number, Boolean, Error,
    navigator: { userAgent: 'node-test' },
    location: { origin: 'https://graip.test' },
    console: { error() {}, log() {}, warn() {} },
    importScripts() {},
    setTimeout, clearTimeout,
    self: {
      location: { origin: 'https://graip.test' },
      addEventListener() {},
      clients: { matchAll: async () => fakeClients },
    },
  });
  context.self.clients.matchAll = async () => fakeClients;
  vm.runInContext(SW_SOURCE, context, { filename: 'sw.js' });
  return { context, sent };
}

async function deliver(clients) {
  const { context, sent } = loadWorker(clients);
  vm.runInContext('LOG_STATE.enabled = true', context);
  context.sendLog({ level: 'debug', category: 'proxy', message: 'request proxied', data: { url: 'https://example.com/x', status: 200 } });
  context.flushLog();
  await new Promise((resolve) => setTimeout(resolve, 0));
  return sent.map((s) => s.client);
}

test('CR-36: a service-worker report reaches the top shell once, not every window', async () => {
  const got = await deliver([
    { name: 'shell', url: 'https://graip.test/', frameType: 'top-level' },
    { name: 'frame', url: 'https://graip.test/pages/browser.html', frameType: 'nested' },
  ]);
  assert.deepEqual(got, ['shell']);
});

test('CR-36: a cloaked shell (the about:blank wrapper) receives the report through its nested app frame', async () => {
  const got = await deliver([
    { name: 'wrapper', url: 'about:blank', frameType: 'top-level' },
    { name: 'shell-frame', url: 'https://graip.test/', frameType: 'nested' },
  ]);
  assert.deepEqual(got, ['shell-frame']);
});

test('CR-36: with two top-level windows open, the report is still delivered once', async () => {
  const got = await deliver([
    { name: 'tabA', url: 'https://graip.test/', frameType: 'top-level' },
    { name: 'tabB', url: 'https://graip.test/pages/settings.html', frameType: 'top-level' },
  ]);
  assert.equal(got.length, 1);
});

// --- CR-28 / CR-29: the tools page (real tools.js in a VM) --------------------------
test('CR-28: formatting JSON with integer-like keys is allowed, because only the number tokens must match', () => {
  const tools = require('../assets/js/tools.js');
  // JSON.stringify moves integer-like keys first, so the numbers change order but not value.
  const formatted = tools.formatJson('{"b":1,"2":5,"1":3}');
  assert.equal(JSON.parse(formatted).b, 1);
  assert.ok(formatted.indexOf('"1"') < formatted.indexOf('"b"'), 'the output is the reordered, formatted object');
});

test('CR-28: a number that formatting would change (1.0 becomes 1) is refused, not silently rewritten', () => {
  const tools = require('../assets/js/tools.js');
  assert.throws(() => tools.formatJson('{"a":1.0}'), /number/);
});

test('CR-29: the password startup failure is logged as a fixed warning, with no typed text', () => {
  const vm = require('node:vm');
  const warnings = [];
  const make = (extra = {}) => Object.assign({ value: '', checked: true, dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, textContent: '', addEventListener() {}, setAttribute() {}, querySelectorAll: () => [], querySelector: () => null }, extra);
  const els = { 'password-length': make({ value: '20' }), 'password-length-range': make({ value: '20' }), 'password-upper': make(), 'password-lower': make(), 'password-numbers': make(), 'password-symbols': make({ checked: false }), 'password-output': make() };
  const doc = {
    querySelector: (sel) => (sel === '.tools-grid' ? make({ querySelectorAll: () => [] }) : sel === '.tools-toast' ? make() : null),
    querySelectorAll: () => [],
    getElementById: (id) => els[id] || null,
  };
  const context = { document: doc, console, window: {} };
  context.window.document = doc;
  context.window.GraipLog = { warn: (...args) => warnings.push(args) };
  context.window.navigator = {};
  context.window.crypto = undefined;   // no random source: the startup password cannot be made
  vm.createContext(context);
  assert.doesNotThrow(() => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'tools.js'), 'utf8'), context));
  assert.deepEqual(JSON.parse(JSON.stringify(warnings)), [['tools', 'password not ready at startup']], 'the whole call is one scope and one message');
});
