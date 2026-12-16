'use strict';
// A small DOM stand-in for behavioral tests. It runs the real shell scripts
// (workspace-core, log, workspace) inside a vm context so tests exercise the
// code paths users hit, without a browser or any npm dependency.

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function fakeStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    clear: () => map.clear(),
  };
}

/** Matches one compound selector: tag, #id, .class, [attr], [attr=value]. */
function matchesCompound(node, sel) {
  if (!node || node.nodeType !== 1) return false;
  const re = /([#.]?[\w-]+)|\[([\w-]+)(?:(\*?=)"?([^\]"]*)"?)?\]/g;
  let m; let matched = false; let consumed = '';
  while ((m = re.exec(sel))) {
    consumed += m[0];
    matched = true;
    if (m[2]) {
      const actual = node.attrs[m[2]];
      if (actual === undefined) return false;
      if (m[3] === '=' && actual !== m[4]) return false;
      if (m[3] === '*=' && !String(actual).includes(m[4])) return false;
    } else if (m[1].startsWith('#')) {
      if (node.attrs.id !== m[1].slice(1)) return false;
    } else if (m[1].startsWith('.')) {
      if (!node.classList.contains(m[1].slice(1))) return false;
    } else if (node.tagName !== m[1].toUpperCase()) {
      return false;
    }
  }
  return matched && consumed.length > 0;
}

function matches(node, selector) {
  // Selector lists and descendant chains are enough for the shell's own queries.
  return selector.split(',').some((part) => {
    const tokens = part.trim().split(/\s+/).filter((t) => t !== '>');
    if (!tokens.length) return false;
    if (!matchesCompound(node, tokens[tokens.length - 1])) return false;
    let ancestor = node.parentNode;
    for (let i = tokens.length - 2; i >= 0; i--) {
      while (ancestor && !matchesCompound(ancestor, tokens[i])) ancestor = ancestor.parentNode;
      if (!ancestor) return false;
      ancestor = ancestor.parentNode;
    }
    return true;
  });
}

function walk(node, visit) {
  for (const child of node.children) {
    visit(child);
    walk(child, visit);
  }
}

class ClassList {
  constructor(node) { this.node = node; }
  get set() { return new Set((this.node.attrs.class || '').split(/\s+/).filter(Boolean)); }
  contains(c) { return this.set.has(c); }
  add(...cs) { const s = this.set; cs.forEach((c) => s.add(c)); this.node.attrs.class = [...s].join(' '); }
  remove(...cs) { const s = this.set; cs.forEach((c) => s.delete(c)); this.node.attrs.class = [...s].join(' '); }
  toggle(c, force) {
    const on = force === undefined ? !this.contains(c) : !!force;
    if (on) this.add(c); else this.remove(c);
    return on;
  }
}

class FakeNode {
  constructor(doc, tag) {
    this.doc = doc;
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.attrs = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this.style = { setProperty() {}, removeProperty() {}, cssText: '' };
    this.dataset = {};
    this.classList = new ClassList(this);
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.open = false;
    this._text = '';
  }
  get isConnected() {
    let n = this;
    while (n) { if (n === this.doc.body || n === this.doc.documentElement) return true; n = n.parentNode; }
    return false;
  }
  get id() { return this.attrs.id || ''; }
  set id(v) { this.setAttribute('id', v); }
  get textContent() { return this._text + this.children.map((c) => c.textContent || '').join(''); }
  set textContent(v) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = String(v); }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.doc._index(this); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  _adopt(node) {
    if (typeof node === 'string') { const t = new FakeNode(this.doc, '#text'); t.nodeType = 3; t._text = node; t.parentNode = this; return t; }
    if (node.parentNode) node.parentNode.children = node.parentNode.children.filter((c) => c !== node);
    node.parentNode = this;
    return node;
  }
  // CR9-30: adopt first, then touch the child list. Adopting a node that is already a child
  // replaces this.children, so reading the array before adoption would push into a stale list.
  append(...nodes) { nodes.forEach((n) => { const adopted = this._adopt(n); this.children.push(adopted); }); }
  prepend(...nodes) { const adopted = nodes.map((n) => this._adopt(n)); this.children.unshift(...adopted); }
  replaceChildren(...nodes) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this.append(...nodes); }
  insertBefore(node, ref) {
    const adopted = this._adopt(node);
    const i = this.children.indexOf(ref);
    if (i === -1) this.children.push(adopted); else this.children.splice(i, 0, adopted);
    return adopted;
  }
  remove() { if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; } }
  get firstChild() { return this.children[0] || null; }
  get childNodes() { return this.children; }
  get nextSibling() { if (!this.parentNode) return null; const s = this.parentNode.children; return s[s.indexOf(this) + 1] || null; }
  get offsetWidth() { return 0; }
  get offsetHeight() { return 0; }
  get offsetParent() { return this.isConnected ? this : null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  querySelector(sel) { let found = null; walk(this, (n) => { if (!found && matches(n, sel)) found = n; }); return found; }
  querySelectorAll(sel) { const out = []; walk(this, (n) => { if (matches(n, sel)) out.push(n); }); return out; }
  closest(sel) { let n = this; while (n) { if (matches(n, sel)) return n; n = n.parentNode; } return null; }
  matches(sel) { return matches(this, sel); }
  contains(node) { let n = node; while (n) { if (n === this) return true; n = n.parentNode; } return false; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); }
  // Like a browser: the on<type> property runs first, then the listeners added with addEventListener.
  dispatchEvent(event) {
    const handler = this['on' + event.type];
    if (typeof handler === 'function') handler.call(this, event);
    (this.listeners[event.type] || []).slice().forEach((f) => f.call(this, event));
    return true;
  }
  focus() { this.doc.activeElement = this; }
  blur() {}
  click() {
    const event = { type: 'click', target: this, preventDefault() {}, stopPropagation() {} };
    if (this.attrs.disabled !== undefined || this.disabled) return;
    this.dispatchEvent(event);
  }
  select() {}
  scrollIntoView() {}
  setPointerCapture() {}
  releasePointerCapture() {}
  setCustomValidity() {}
  reportValidity() { return true; }
  showModal() { this.open = true; this.attrs.open = ''; }
  show() { this.open = true; }
  close() {
    if (!this.open) return;
    this.open = false; delete this.attrs.open;
    this.dispatchEvent({ type: 'close', target: this });
  }
  requestFullscreen() {}
  animate() { return { finished: Promise.resolve(), cancel() {}, finish() {}, addEventListener() {} }; }
}

function createFakeDocument() {
  const byId = new Map();
  const doc = {
    readyState: 'complete',
    hidden: false,
    title: 'graip',
    activeElement: null,
    _index(node) { if (node.attrs.id) byId.set(node.attrs.id, node); },
    createElement(tag) { return new FakeNode(doc, tag); },
    createTextNode(text) { return doc._text(text); },
    _text(text) { const t = new FakeNode(doc, '#text'); t.nodeType = 3; t._text = String(text); return t; },
    getElementById(id) { const n = byId.get(id); return n && n.isConnected ? n : null; },
    querySelector(sel) { return doc.documentElement.querySelector(sel) || (doc.body.querySelector(sel)); },
    querySelectorAll(sel) { return doc.documentElement.querySelectorAll(sel); },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
  };
  doc.documentElement = new FakeNode(doc, 'html');
  doc.head = new FakeNode(doc, 'head');
  doc.body = new FakeNode(doc, 'body');
  doc.documentElement.append(doc.head, doc.body);
  doc.documentElement.classList = new ClassList(doc.documentElement);
  return doc;
}

/**
 * Load workspace-core, log and workspace into one VM context that acts as the
 * top-level shell window. `setup(ctx, doc)` can add shell markup first.
 */
function loadShell({ setup, storage, location, topShell } = {}) {
  const doc = createFakeDocument();
  const localStorage = storage || fakeStorage({ graip_workspace: JSON.stringify({ tourDone: true }) });
  const ctx = {
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    document: doc,
    localStorage,
    sessionStorage: fakeStorage(),
    location: { href: location || 'https://graip.test/', origin: 'https://graip.test', protocol: 'https:' },
    navigator: { userAgent: 'node-test', language: 'en' },
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Promise,
    Map,
    Set,
    Blob: class Blob {},
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    fetch: () => Promise.reject(new Error('offline in tests')),
    top: null,
    parent: null,
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.top = ctx;
  ctx.parent = ctx;
  // A frame: its top is another shell context, so log.js forwards to top.GraipLog._ingest.
  if (topShell) { ctx.top = topShell.ctx; ctx.parent = topShell.ctx; }
  if (setup) setup(ctx, doc);
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/workspace-core.js'), ctx, { filename: 'workspace-core.js' });
  vm.runInContext(read('assets/js/log.js'), ctx, { filename: 'log.js' });
  vm.runInContext(read('assets/js/workspace.js'), ctx, { filename: 'workspace.js' });
  return { ctx, doc, localStorage };
}

/** Depth-first search of the connected tree for a button-like node by text. */
function findByText(doc, text, tag) {
  let found = null;
  walk(doc.documentElement, (n) => {
    if (!found && (!tag || n.tagName === tag.toUpperCase()) && n.isConnected && n.textContent === text) found = n;
  });
  return found;
}

function findAllWhere(doc, predicate) {
  const out = [];
  walk(doc.documentElement, (n) => { if (n.isConnected && predicate(n)) out.push(n); });
  return out;
}

module.exports = { fakeStorage, createFakeDocument, loadShell, findByText, findAllWhere, read, FakeNode };
