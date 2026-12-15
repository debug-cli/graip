"use strict";

// Round 9 behavior checks for the proxy first-load path (R9-04). Each test runs
// the real functions from browserfunctions.js in a VM with stubs. No source
// regexes are used.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../assets/js/browserfunctions.js"),
  "utf8"
);
const helperStart = source.indexOf("const GRAIP_NOT_FOUND_TITLE");
const helperEnd = source.indexOf("/** GraipWisp points", helperStart);
const helperSource = source.slice(helperStart, helperEnd);
const goStart = source.indexOf("async function go(");
const goEnd = source.indexOf("function setTabError(", goStart);
const goSource = source.slice(goStart, goEnd);

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

function createHarness() {
  const calls = [];
  const frame = {
    dataset: { frameId: "1" },
    contentDocument: {},
    style: {},
  };
  const tabNode = { textContent: "First" };
  const searchbar = { value: "" };
  const document = {
    querySelector(selector) {
      if (selector.includes("data-frame-id")) return frame;
      if (selector.includes("data-tab-id")) {
        return { querySelector: () => tabNode, dataset: { tabId: "1" } };
      }
      return null;
    },
    getElementById(id) {
      return id === "searchbar" ? searchbar : null;
    },
  };

  const context = vm.createContext({
    URL,
    Promise,
    Set,
    Map,
    setImmediate,
    document,
    calls,
    frame,
  });
  vm.runInContext(
    `
      var aTab = 1;
      var bTabs = [{ id: 1, url: "https://example.test/", history: [], historyIndex: -1 }];
      var serviceWorkerReady = Promise.resolve();
      var ensureTransport = async () => "wss://ok.test/";
      var initScramjetController = async () => ({});
      var isUltravioletBackend = () => false;
      var controlGate = null;
      var waitForServiceWorkerControl = () => {
        calls.push({ kind: "control" });
        return controlGate || Promise.resolve();
      };
      var scramjetFrameFor = async (tabId) => ({
        go: (target) => calls.push({ kind: "navigate", tabId, target }),
      });
      var setTabError = (message, tabId) => calls.push({ kind: "error", message, tabId });
      var recoveryAttempts = new Map();
      var GraipWisp = { describeError: String };
      var graipLog = { d() {}, i() {}, w() {}, e() {}, a() {} };
      var setTabTitle = () => {};
      var saveTabSession = () => {};
      var updateUrlFromIframe = () => {};
      ${helperSource}
      ${goSource}
      globalThis.testGo = go;
      globalThis.testIs404 = isUninterceptedNotFound;
      globalThis.setGate = (gate) => { controlGate = gate; };
    `,
    context,
    { filename: "browserfunctions-round9-test.js" }
  );
  return context;
}

function notFoundDocument() {
  return {
    title: "404 | graip",
    documentElement: { dataset: {} },
    getElementById: () => null,
  };
}

function realDocument(title) {
  return {
    title,
    documentElement: { dataset: {} },
    getElementById: () => null,
  };
}

function navigations(calls) {
  return JSON.parse(JSON.stringify(calls)).filter((c) => c.kind === "navigate");
}

test("404_detector_matches_only_graips_own_not_found_title", () => {
  const context = createHarness();
  assert.equal(context.testIs404(notFoundDocument()), true);
  assert.equal(context.testIs404(realDocument("Example Domain")), false);
  assert.equal(context.testIs404(null), false);
  assert.equal(context.testIs404(undefined), false);
});

test("first_navigation_waits_for_the_worker_to_control_the_page", async () => {
  const context = createHarness();
  let release;
  context.setGate(new Promise((resolve) => { release = resolve; }));

  const pending = context.testGo("https://example.test/", 1);
  await flush();
  assert.equal(navigations(context.calls).length, 0, "no navigation before control");

  release();
  await pending;
  await flush();
  const nav = navigations(context.calls);
  assert.equal(nav.length, 1);
  assert.equal(nav[0].target, "https://example.test/");
});

test("first_load_404_retries_once_and_not_again_for_the_same_tab", async () => {
  const context = createHarness();
  const state = context.frame;

  await context.testGo("https://example.test/", 1);
  await flush();
  assert.equal(navigations(context.calls).length, 1);

  state.contentDocument = notFoundDocument();
  state.onload();
  await flush();
  let nav = navigations(context.calls);
  assert.equal(nav.length, 2, "one retry after the 404");
  assert.equal(nav[1].target, "https://example.test/");

  state.contentDocument = notFoundDocument();
  state.onload();
  await flush();
  nav = navigations(context.calls);
  assert.equal(nav.length, 2, "the retry is not repeated for the same load");
});

test("a_real_page_clears_the_retry_allowance", async () => {
  const context = createHarness();
  const state = context.frame;

  await context.testGo("https://example.test/", 1);
  await flush();
  state.contentDocument = notFoundDocument();
  state.onload();
  await flush();
  assert.equal(navigations(context.calls).length, 2);

  state.contentDocument = realDocument("Example Domain");
  state.onload();
  await flush();

  state.contentDocument = notFoundDocument();
  state.onload();
  await flush();
  assert.equal(navigations(context.calls).length, 3, "a later 404 gets its own retry");
});
