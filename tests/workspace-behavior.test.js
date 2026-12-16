'use strict';
// Behavioral tests: the real workspace.js and log.js run in a VM against a
// small fake DOM (tests/helpers/fake-dom.js). Each test drives the same
// handlers a user reaches with a click or keypress.

const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeStorage, loadShell, findByText, findAllWhere } = require('./helpers/fake-dom');

function shellSetup(ctx, doc) {
  const home = doc.createElement('div');
  home.id = 'homeContent';
  doc.body.append(home);
  const container = doc.createElement('div');
  container.setAttribute('class', 'settings-container settings-hidden');
  const sidebar = doc.createElement('div');
  sidebar.setAttribute('class', 'settings-sidebar');
  const content = doc.createElement('div');
  content.setAttribute('class', 'settings-content-container');
  container.append(sidebar, content);
  doc.body.append(container);
}

function dumpLog(ctx) {
  return JSON.stringify(ctx.GraipLog.entries()) + ctx.GraipLog.exportJSON() + ctx.GraipLog.exportText();
}

function addBookmark(tab, name, url) {
  tab.ctx.GraipWorkspace.bookmarks();
  findAllWhere(tab.doc, (n) => n.attrs['aria-label'] === 'Bookmark name')[0].value = name;
  findAllWhere(tab.doc, (n) => n.attrs['aria-label'] === 'Bookmark URL')[0].value = url;
  // The form's own Add button sits in the bookmark row; the toolbar Add opens a different dialog.
  findAllWhere(tab.doc, (n) => n.tagName === 'BUTTON' && n.textContent === 'Add' && n.parentNode && n.parentNode.attrs.class === 'ws-row')[0].click();
}

test('P6-1: task add/toggle/delete and preset save/apply/delete never log user text or names', () => {
  const { ctx, doc } = loadShell({ setup: shellSetup });

  const taskInput = findAllWhere(doc, (n) => n.placeholder === 'Add a task')[0];
  assert.ok(taskInput, 'to-do input renders');
  taskInput.value = 'zebra secret 42';
  taskInput.parentNode.onsubmit({ preventDefault() {} });

  const row = findAllWhere(doc, (n) => n.attrs.class === 'ws-row' && n.textContent.includes('zebra secret 42'))[0];
  assert.ok(row, 'task row renders');
  const check = row.querySelector('input');
  check.checked = true;
  check.onchange();
  findByText(doc, 'Delete', 'BUTTON').click();

  // Presets live in the Appearance panel; open it the way the palette does.
  ctx.GraipWorkspace.openSettings('appearance');
  findByText(doc, 'Save current look', 'BUTTON').click();
  const nameInput = findAllWhere(doc, (n) => n.tagName === 'INPUT' && n.value === 'My look')[0];
  assert.ok(nameInput, 'preset name field opens');
  nameInput.value = 'privpreset';
  findByText(doc, 'Save', 'BUTTON').click();
  findByText(doc, 'Apply privpreset', 'BUTTON').click();
  findByText(doc, 'Delete privpreset', 'BUTTON').click();

  const dump = dumpLog(ctx);
  assert.ok(!dump.includes('zebra secret 42'), 'task text is never logged');
  assert.ok(!dump.includes('privpreset'), 'preset name is never logged');
  const messages = ctx.GraipLog.entries().map((e) => e.message);
  for (const m of ['task add', 'task toggle', 'task delete', 'preset save', 'preset apply', 'preset delete']) {
    assert.ok(messages.includes(m), `${m} is still recorded without content`);
  }
});

test('M5-3: a stale tab adding a bookmark keeps the bookmark the other tab just saved', () => {
  const storage = fakeStorage({ graip_workspace: JSON.stringify({ tourDone: true }) });
  const tabA = loadShell({ setup: shellSetup, storage });
  const tabB = loadShell({ setup: shellSetup, storage });

  addBookmark(tabB, 'Fresh', 'https://fresh.test/');
  // tabA loaded before tabB wrote, so its cached prefs are stale.
  addBookmark(tabA, 'Stale', 'https://stale.test/');

  const saved = JSON.parse(storage.getItem('graip_workspace')).bookmarks.map((b) => b.url);
  assert.deepEqual(saved, ['https://fresh.test/', 'https://stale.test/']);
});

test('M5-3: removing a bookmark matches by identity, so a stale list cannot delete the wrong item', () => {
  const storage = fakeStorage({
    graip_workspace: JSON.stringify({
      tourDone: true,
      bookmarks: [{ name: 'One', url: 'https://one.test/' }, { name: 'Two', url: 'https://two.test/' }],
    }),
  });
  const tab = loadShell({ setup: shellSetup, storage });
  tab.ctx.GraipWorkspace.bookmarks();
  // The list on screen is now stale: another window added a bookmark after it was drawn.
  const later = JSON.parse(storage.getItem('graip_workspace'));
  later.bookmarks.push({ name: 'Three', url: 'https://three.test/' });
  storage.setItem('graip_workspace', JSON.stringify(later));
  findAllWhere(tab.doc, (n) => n.tagName === 'BUTTON' && n.textContent === 'Remove')[0].click();
  const urls = JSON.parse(storage.getItem('graip_workspace')).bookmarks.map((b) => b.url);
  assert.deepEqual(urls, ['https://two.test/', 'https://three.test/'], 'Remove works on the stored list, not the stale one');
});

// O1-24: every page the command palette offers opens that page (not a neighbour).
test('O1-24: each palette page target routes to its own page', () => {
  const expected = ['home', 'games', 'apps', 'movies', 'vms', 'assistant', 'tools', 'minesweeper', 'daily-word'];
  const { ctx, doc } = loadShell({ setup: shellSetup });
  const routed = [];
  ctx.navTo = (page) => { routed.push(page); };
  ctx.hideBrowser = () => {};
  for (const name of expected) {
    ctx.GraipWorkspace.palette('test');
    const query = findAllWhere(doc, (n) => n.attrs.role === 'combobox')[0];
    query.value = name;
    query.oninput({});
    const option = findAllWhere(doc, (n) => n.attrs.role === 'option' && n.textContent === name + 'open')[0];
    assert.ok(option, `palette offers ${name}`);
    option.click();
  }
  assert.deepEqual(routed.map((p) => p.split('?')[0]), expected);
  // home is opened with its launch flag, the same way the Home nav item is.
  assert.ok(routed[0].startsWith('home'));
});

// O1-24: every palette page target exists as a file in the repo (daily-word 404 regression).
test('O1-24: every palette page target has a page file', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  for (const page of ['games', 'apps', 'movies', 'vms', 'assistant', 'tools', 'minesweeper', 'daily-word']) {
    const file = path.join(root, 'pages', `${page}.html`);
    assert.ok(fs.existsSync(file), `pages/${page}.html exists`);
  }
});

// O1-24 / P6-1: Enter in the palette logs only the target kind and id.
test('P6-1: palette run logs kind and id, never the typed query', () => {
  const { ctx, doc } = loadShell({ setup: shellSetup });
  ctx.navTo = () => {};
  ctx.hideBrowser = () => {};
  ctx.GraipWorkspace.palette('test');
  const query = findAllWhere(doc, (n) => n.attrs.role === 'combobox')[0];
  query.value = 'privpreset';
  query.oninput({});
  const option = findAllWhere(doc, (n) => n.attrs.role === 'option')[0];
  assert.ok(option, 'the web search row offers the typed query');
  option.click();
  const log = dumpLog(ctx);
  assert.equal(log.includes('privpreset'), false);
});
