'use strict';
// CR-02: the backup caps are UTF-8 bytes. A non-ASCII chat list near the cap is either exported
// and re-imported, or refused at export. It is never exported and then refused on import.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function loadChatModule() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/js/assistant-chats.js'), 'utf8'), ctx);
  return ctx.GraipAssistantChats;
}

// `messages` messages of `chars` CJK characters each. Each character is 1 UTF-16 unit and 3 UTF-8 bytes.
function cjkChatList(messages, chars) {
  const text = '界'.repeat(chars);
  const list = [];
  for (let i = 0; i < messages; i++) list.push({ role: i % 2 ? 'ai' : 'user', kind: 'text', text });
  return JSON.stringify({ v: 1, active: 'abcd1234', chats: [{ id: 'abcd1234', title: 'Big chat', archived: false, updated: 1, messages: list }] });
}

function loadSettings(seed) {
  const map = new Map(Object.entries(seed || {}));
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
  const logs = [];
  const log = (level) => (category, message) => logs.push([level, message]);
  const sandbox = {
    localStorage: storage,
    location: { origin: 'https://graip.example', reload() {} },
    URL,
    setTimeout,
    clearTimeout,
    console,
    GraipLog: { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error'), action: log('action') },
    GraipAssistantChats: loadChatModule(),
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'assets/js/settings-io.js'), 'utf8'), context, { filename: 'settings-io.js' });
  return { api: sandbox.GraipSettings, map, logs };
}

test('CR-02: a non-ASCII chat list inside the byte budget exports and re-imports', () => {
  // 20 x 19,000 CJK characters: about 1.14 MB of UTF-8, far below the 1.8 MB budget.
  const { api, map: source } = loadSettings({ graip_assistantChats: cjkChatList(20, 19000) });
  const exported = JSON.parse(api.exportJSON());
  assert.ok(exported.settings.graip_assistantChats, 'the chat list is exported');
  const target = loadSettings();
  const report = target.api.apply(exported);
  assert.ok(report.applied.includes('graip_assistantChats'), 'and it is applied on import');
  assert.equal(target.map.get('graip_assistantChats'), source.get('graip_assistantChats'));
});

test('CR-02: a non-ASCII chat list over the byte budget is refused at export, not exported and then rejected', () => {
  // 40 x 19,000 CJK characters: 760,000 UTF-16 units (under the old 1.5 M char cap)
  // but about 2.3 MB of UTF-8, which is over the 2 MiB file limit.
  const { api, logs } = loadSettings({ graip_assistantChats: cjkChatList(40, 19000), graip_theme: 'ember' });
  const exported = JSON.parse(api.exportJSON());
  assert.equal(exported.settings.graip_assistantChats, undefined, 'the chat list is left out of the file');
  assert.equal(exported.settings.graip_theme, 'ember', 'the other settings still export');
  assert.ok(logs.some(([level, message]) => level === 'warn' && /setting skipped on export/.test(message)), 'the skip is logged');
  const target = loadSettings();
  const report = target.api.apply(exported);
  assert.equal(report.ok, true, 'the file that was written imports cleanly');
});

test('CR-02: an import file whose UTF-8 size is over 2 MiB is refused even when its characters are under the limit', () => {
  // 1,000,000 CJK characters: under 2,097,152 characters, but about 3 MB of UTF-8.
  const text = JSON.stringify({ format: 'graip-settings', version: 1, settings: { graip_theme: '界'.repeat(1000000) } });
  assert.ok(text.length < 2 * 1024 * 1024);
  const { api } = loadSettings();
  const report = api.apply(text);
  assert.equal(report.ok, false);
  assert.match(report.error, /too large/);
});
