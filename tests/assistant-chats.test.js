'use strict';
// O1-16 / O1-17: local assistant chats, run through the real module and the real log.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadShell, fakeStorage } = require('./helpers/fake-dom');

const ROOT = path.join(__dirname, '..');
const plain = (value) => JSON.parse(JSON.stringify(value));

function loadChats() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/js/assistant-chats.js'), 'utf8'), ctx);
  return ctx.GraipAssistantChats;
}

function clock(start = 1000) {
  let now = start;
  return () => (now += 1000);
}

test('O1-16: a sent prompt and its reply stay in the chat after a reload', () => {
  const mod = loadChats();
  const storage = fakeStorage();
  const first = mod.create({ storage, now: clock() });
  const id = first.send("What is the capital of Peru?", 'text');
  assert.ok(id, 'send returns the chat id');
  assert.equal(first.reply(id, { kind: 'text', text: 'Lima.' }), true);

  const reloaded = mod.create({ storage, now: clock() });
  const chat = plain(reloaded.active());
  assert.equal(chat.title, 'What is the capital of Peru?');
  assert.deepEqual(
    chat.messages.map((m) => [m.role, m.text]),
    [['user', 'What is the capital of Peru?'], ['ai', 'Lima.']],
  );
});

test('O1-16: a long first prompt becomes a short title, and empty prompts are ignored', () => {
  const mod = loadChats();
  const store = mod.create({ storage: fakeStorage(), now: clock() });
  const id = store.send('   ' + 'word '.repeat(30) + '   ', 'text');
  const title = store.list(false).find((c) => c.id === id).title;
  assert.ok(title.length <= 41 && title.endsWith('…'), title);
  assert.equal(store.send('   ', 'text'), null);
  assert.equal(store.list(false).length, 1);
});

test('O1-16: rename trims and ignores blank titles; archive hides a chat until it is restored', () => {
  const mod = loadChats();
  const store = mod.create({ storage: fakeStorage(), now: clock() });
  const id = store.newChat();
  assert.equal(store.rename(id, '   '), false, 'blank titles are refused');
  assert.equal(store.rename(id, '  Trip plan  '), true);
  assert.equal(store.list(false)[0].title, 'Trip plan');
  assert.equal(store.rename(id, 'x'.repeat(200)), true);
  assert.equal(store.list(false)[0].title.length, 60, 'titles are capped at 60 characters');

  assert.equal(store.setArchived(id, true), true);
  assert.equal(store.list(false).length, 0);
  assert.equal(store.list(true).length, 1);
  assert.equal(store.activeId(), null, 'archiving the open chat closes it');

  assert.equal(store.setArchived(id, false), true);
  assert.equal(store.list(false).length, 1);
});

test('O1-16: storage that throws still gives a working chat for this page', () => {
  const mod = loadChats();
  const broken = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('full'); },
  };
  const store = mod.create({ storage: broken, now: clock() });
  assert.deepEqual(plain(store.snapshot()), { v: 1, active: null, chats: [] });
  const id = store.send('hello', 'text');
  assert.ok(id);
  assert.equal(store.messages(id).length, 1);
});

test('O1-16: a stored value with the wrong shape is ignored, not trusted', () => {
  const mod = loadChats();
  const bad = [
    'not json',
    JSON.stringify({ v: 1, chats: [{ id: 'abcd', title: 'x', messages: [{ role: 'system', text: 'hi' }] }] }),
    JSON.stringify({ v: 1, chats: [{ id: 'abcd', title: 'x', messages: [{ role: 'ai', kind: 'image', src: 'https://evil.example/a.png' }] }] }),
    JSON.stringify({ v: 1, chats: [{ id: 'abcd', messages: [] }, { id: 'abcd', messages: [] }] }),
    JSON.stringify({ v: 2, chats: [] }),
  ];
  bad.forEach((raw) => {
    const store = mod.create({ storage: fakeStorage({ graip_assistantChats: raw }), now: clock() });
    assert.deepEqual(plain(store.snapshot().chats), [], raw.slice(0, 60));
  });
  assert.equal(mod.validate({ v: 1, active: 'nope', chats: [] }).active, null, 'unknown active id is dropped');
});

test('O1-17: no message, title, or reply text reaches the debug log or its export', () => {
  const shell = loadShell();
  const log = shell.ctx.GraipLog;
  const mod = loadChats();
  const store = mod.create({
    storage: fakeStorage(),
    now: clock(),
    log: (label, data) => log.action('assistant', label, data),
  });

  const id = store.newChat();
  store.send('zebra chat question 77', 'text');
  store.reply(id, { kind: 'text', text: 'secret answer 99' });
  store.rename(id, 'privtitle 5');
  store.setArchived(id, true);
  store.setArchived(id, false);

  const entries = JSON.stringify(log.entries());
  const exported = log.exportJSON();
  assert.ok(entries.includes('send message'), 'the actions are logged with neutral labels');
  for (const secret of ['zebra chat question 77', 'secret answer 99', 'privtitle 5']) {
    assert.equal(entries.includes(secret), false, `${secret} is not in entries()`);
    assert.equal(exported.includes(secret), false, `${secret} is not in exportJSON()`);
  }
});

test('O1-16: an image reply keeps only the pollinations address it was made from', () => {
  const mod = loadChats();
  const store = mod.create({ storage: fakeStorage(), now: clock() });
  const id = store.send('a red fox', 'image');
  assert.equal(store.reply(id, { kind: 'image', src: 'https://image.pollinations.ai/prompt/a%20red%20fox', text: 'a red fox' }), true);
  assert.equal(store.reply(id, { kind: 'image', src: 'https://image.example.com/x.png' }), false);
});

test('O1-26: Export chats writes only the assistant group, and import refuses a malformed chat list', () => {
  const chatState = JSON.stringify({
    v: 1, active: 'abcd1234',
    chats: [{ id: 'abcd1234', title: 'Trip', archived: false, updated: 5, messages: [{ role: 'user', kind: 'text', text: 'hi' }] }],
  });
  const store = new Map([
    ['graip_assistantChats', chatState],
    ['graip_theme', 'void'],
  ]);
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const ctx = { localStorage, document: { readyState: 'loading', getElementById: () => null, addEventListener() {} }, navigator: {} };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/js/assistant-chats.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/js/settings-io.js'), 'utf8'), ctx);
  const api = ctx.GraipSettings;

  const exported = JSON.parse(JSON.stringify(api.exportData(['assistant'])));
  const keys = Object.keys(exported.settings || {});
  assert.deepEqual(keys, ['graip_assistantChats'], 'only the chats key is exported');

  const bad = api.apply(JSON.stringify({
    format: api.FORMAT, version: api.VERSION,
    settings: { graip_assistantChats: JSON.stringify({ v: 1, chats: [{ id: 'abcd1234', messages: [{ role: 'system', text: 'x' }] }] }) },
  }));
  assert.deepEqual(plain(bad.applied), [], 'nothing from the file is applied');
  assert.ok(plain(bad.skipped).some((item) => item.key === 'graip_assistantChats'), 'the chat list is reported as skipped');
  assert.equal(store.get('graip_assistantChats'), chatState, 'the stored chats are untouched by a rejected import');
});

// O1-17 (review 6b): the network log keeps the host of a request and drops its path.
// The assistant puts the prompt in the path, so a prompt must never reach the log through a URL.
test('O1-17: network entries for assistant requests keep the host and drop the prompt path', async () => {
  const prompt = 'zebra secret 42';
  const encoded = encodeURIComponent(prompt);
  const cases = [
    { name: 'success', fetch: async () => ({ ok: true, status: 200 }) },
    { name: 'http error', fetch: async () => ({ ok: false, status: 500 }) },
    { name: 'network failure', fetch: async () => { throw new Error('Failed to fetch'); } },
  ];
  for (const c of cases) {
    const shell = loadShell({
      storage: fakeStorage({ graip_verboseLogs: 'on', graip_workspace: JSON.stringify({ tourDone: true }) }),
      setup(ctx) { ctx.fetch = c.fetch; },
    });
    const log = shell.ctx.GraipLog;
    await shell.ctx.fetch(`https://text.pollinations.ai/${encoded}`).catch(() => {});
    const net = log.entries().filter((e) => e.category === 'net');
    assert.ok(net.length >= 1, `${c.name}: a net entry is written`);
    const dump = JSON.stringify(log.entries()) + log.exportJSON() + log.exportText();
    assert.equal(dump.includes('zebra'), false, `${c.name}: the prompt is not in the log or the export`);
    assert.equal(dump.includes('secret 42'), false, `${c.name}: no part of the prompt is in the log`);
    assert.equal(dump.includes(encoded), false, `${c.name}: the encoded prompt is not in the log`);
    assert.ok(dump.includes('text.pollinations.ai'), `${c.name}: the host is kept`);
  }
});

test('O1-55 (review 6b): a failed optional lookup is a debug entry, never an error', async () => {
  const shell = loadShell({
    storage: fakeStorage({ graip_verboseLogs: 'on', graip_workspace: JSON.stringify({ tourDone: true }) }),
    setup(ctx) { ctx.fetch = async () => { throw new Error('blocked'); }; },
  });
  await shell.ctx.fetch('https://ipapi.co/json/').catch(() => {});
  const net = shell.ctx.GraipLog.entries().filter((e) => e.category === 'net');
  assert.ok(net.length >= 1, 'the failure is recorded');
  assert.ok(net.every((e) => e.level !== 'error'), 'no entry is at error level');
});
