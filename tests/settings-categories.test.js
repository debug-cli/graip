'use strict';
// O1-18/26: backup categories filter the export both ways, and the file merges on import.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(seed) {
  const store = new Map(Object.entries(seed));
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const ctx = { localStorage, document: { readyState: 'loading', getElementById: () => null, addEventListener() {} } };
  ctx.window = ctx;
  ctx.navigator = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'settings-io.js'), 'utf8'), ctx);
  return { api: ctx.GraipSettings, store };
}

const seed = {
  graip_theme: 'void',          // appearance
  graip_wispUrlSelected: 'Default route', // proxy
  graip_panicEnabled: 'no',     // cloaking
};

test('O1-18: export with one category includes only that category', () => {
  const { api } = load(seed);
  const proxyOnly = JSON.parse(api.exportJSON(false, ['proxy'])).settings;
  assert.equal(proxyOnly.graip_wispUrlSelected, 'Default route', 'the proxy setting is in the file');
  assert.equal(proxyOnly.graip_theme, undefined, 'appearance is left out');
  assert.equal(proxyOnly.graip_panicEnabled, undefined, 'cloaking is left out');
});

test('O1-18: export with every category, or with none, is the full set or empty', () => {
  const { api } = load(seed);
  const all = Object.keys(JSON.parse(api.exportJSON(false, api.groups())).settings);
  const unfiltered = Object.keys(JSON.parse(api.exportJSON(false)).settings);
  assert.deepEqual(all.sort(), unfiltered.sort(), 'listing every category matches the unfiltered export');
  assert.deepEqual(JSON.parse(api.exportJSON(false, [])).settings, {}, 'no category exports nothing');
});

test('O1-18: categories come from the schema in order, each with a readable label', () => {
  const { api } = load({});
  const groups = JSON.parse(JSON.stringify(api.groups()));
  assert.deepEqual(groups, ['appearance', 'proxy', 'cloaking', 'gaming', 'assistant', 'logging']);
  for (const g of groups) assert.notEqual(api.groupLabel(g), '', `${g} has a label`);
});

test('O1-18: import merges over current settings and leaves other categories alone', () => {
  const { api, store } = load({ graip_theme: 'void', graip_wispUrlSelected: 'Default route' });
  const report = api.apply(JSON.stringify({
    format: api.FORMAT, version: api.VERSION, settings: { graip_theme: 'void' },
  }));
  assert.ok(report && report.ok !== false, 'a one-key file is a valid partial restore');
  assert.equal(store.get('graip_wispUrlSelected'), 'Default route', 'the proxy category is untouched');
});
