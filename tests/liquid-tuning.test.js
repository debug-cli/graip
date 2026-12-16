"use strict";

// R9-06 / R9-07: Liquid Glass presets, sliders, storage, refraction gating and the settings-backup schema.
// The real assets/js/liquid-glass.js and assets/js/settings-io.js run in a VM with small stubs. No source regexes.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
/** The VM has its own Object and Array, so compare plain JSON copies. */
const plain = (value) => JSON.parse(JSON.stringify(value));
const CHROME = "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0";
const SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

function classList(initial) {
  const set = new Set(initial || []);
  return {
    toggle(name, force) {
      const on = force === undefined ? !set.has(name) : !!force;
      if (on) set.add(name); else set.delete(name);
      return on;
    },
    contains: (name) => set.has(name),
  };
}

/** Loads the real module. `storage` is a plain object of localStorage entries. */
function loadGlass(o) {
  const opts = o || {};
  const store = new Map(Object.entries(opts.storage || { graip_workspace: JSON.stringify({ liquid: true }) }));
  const logs = [];
  const attrs = {};
  const props = {};
  const root = { classList: classList(opts.classes), style: { setProperty: (k, v) => { props[k] = v; } } };
  const defs = { querySelector: () => null, appendChild() {}, removeChild() {} };
  const doc = {
    body: {},
    documentElement: root,
    getElementById: (id) => (id === "graip-lg-defs" && opts.filter !== false ? defs : null),
    querySelectorAll: () => [],
    addEventListener() {},
  };
  const ctx = {
    document: doc,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
    },
    CSS: { supports: (prop, value) => (String(value).includes("url(") ? opts.supportsUrl !== false : true) },
    navigator: { userAgent: opts.ua || CHROME },
    matchMedia: (q) => ({
      matches: (q.includes("reduced-motion") && !!opts.reducedMotion) || (q.includes("reduced-transparency") && !!opts.reducedTransparency),
      addEventListener() {},
    }),
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
    GraipLog: { info: (cat, msg, data) => logs.push({ cat, msg, data }) },
    addEventListener() {},
    setTimeout: () => 0,
    clearTimeout() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "assets", "js", "liquid-glass.js"), "utf8"), ctx);
  return { api: ctx.GraipLiquid, pure: ctx.GraipLiquidGlass, root, attrs, props, store, logs };
}

test("R9-06: the three presets carry the documented values, and Low has no refraction", () => {
  const { pure } = loadGlass();
  assert.deepEqual(plain(pure.PRESETS.low), { transparency: 90, blur: 4, refraction: 0 });
  assert.deepEqual(plain(pure.PRESETS.balanced), { transparency: 85, blur: 16, refraction: 60 });
  assert.deepEqual(plain(pure.PRESETS.high), { transparency: 80, blur: 28, refraction: 100 });
  assert.deepEqual(plain(pure.PRESET_NAMES), ["low", "balanced", "high", "custom"]);
  assert.equal(pure.PRESETS.low.refraction, 0, "Low (Chromebook) has no refraction");
});

test("R9-06 storage: stored values are read, clamped and validated; missing values use the preset", () => {
  const { pure } = loadGlass();
  const read = (seed) => (k) => (Object.prototype.hasOwnProperty.call(seed, k) ? seed[k] : null);

  assert.deepEqual(plain(pure.tuningFrom(read({}))), { preset: "balanced", transparency: 85, blur: 16, refraction: 60 });
  assert.deepEqual(plain(pure.tuningFrom(read({ graip_liquidPreset: "high" }))), { preset: "high", transparency: 80, blur: 28, refraction: 100 });
  assert.deepEqual(plain(pure.tuningFrom(read({ graip_liquidPreset: "low", graip_liquidBlur: "12" }))), { preset: "low", transparency: 90, blur: 12, refraction: 0 });
  assert.equal(pure.tuningFrom(read({ graip_liquidBlur: "999" })).blur, 40, "above the range is clamped");
  assert.equal(pure.tuningFrom(read({ graip_liquidBlur: "-3" })).blur, 0, "below the range is clamped to the minimum");
  assert.equal(pure.tuningFrom(read({ graip_liquidBlur: "4.5" })).blur, 16, "a fraction is rejected");
  assert.equal(pure.tuningFrom(read({ graip_liquidBlur: "<script>" })).blur, 16, "markup is rejected");
  assert.equal(pure.tuningFrom(read({ graip_liquidRefraction: "abc" })).refraction, 60);
  assert.equal(pure.tuningFrom(read({ graip_liquidPreset: "ultra" })).preset, "balanced", "an unknown preset falls back");
});

test("R9-06: a preset writes all three values, a slider writes one and marks Custom, and only values are logged", () => {
  const page = loadGlass({ storage: { graip_workspace: JSON.stringify({ liquid: true }) } });
  assert.equal(page.api.setTuning("preset", "low"), true);
  assert.equal(page.store.get("graip_liquidPreset"), "low");
  assert.equal(page.store.get("graip_liquidTransparency"), "90");
  assert.equal(page.store.get("graip_liquidBlur"), "4");
  assert.equal(page.store.get("graip_liquidRefraction"), "0");

  assert.equal(page.api.setTuning("blur", 20), true);
  assert.equal(page.store.get("graip_liquidBlur"), "20");
  assert.equal(page.store.get("graip_liquidPreset"), "custom", "a value that matches no preset is Custom");

  assert.equal(page.api.setTuning("blur", 4), true);
  assert.equal(page.store.get("graip_liquidPreset"), "low", "back on the Low values, the preset is Low again");

  const changes = page.logs.filter((l) => l.msg.startsWith("liquid glass") && l.msg !== "liquid glass decision");
  assert.ok(changes.length >= 3, "each change is logged");
  for (const entry of changes) {
    assert.equal(entry.cat, "display");
    const keys = Object.keys(entry.data).sort();
    assert.ok(keys.every((k) => ["preset", "name", "value"].includes(k)), `only values are logged, got ${keys}`);
    assert.doesNotMatch(JSON.stringify(entry.data), /graip_|workspace|token|key/);
  }
});

test("R9-06: invalid tuning input is refused or clamped, never stored raw", () => {
  const page = loadGlass();
  assert.equal(page.api.setTuning("nope", 1), false);
  assert.equal(page.api.setTuning("preset", "ultra"), false);
  assert.equal(page.api.setTuning("blur", "<img>"), false);
  assert.equal(page.api.setTuning("blur", 99), true);
  assert.equal(page.store.get("graip_liquidBlur"), "40", "a slider value above the range is clamped, not stored as typed");
});

test("R9-07: refraction is on in Balanced and High in Chromium, and off in Low, Firefox and Safari", () => {
  const balanced = loadGlass({});
  assert.equal(balanced.root.classList.contains("ws-liquid-refract"), true);
  assert.equal(balanced.props["--lg-blur"], "16px");
  assert.equal(balanced.props["--lg-tint"], "11%", "the tint is low by default");

  const high = loadGlass({ storage: { graip_workspace: JSON.stringify({ liquid: true }), graip_liquidPreset: "high" } });
  assert.equal(high.root.classList.contains("ws-liquid-refract"), true);

  const low = loadGlass({ storage: { graip_workspace: JSON.stringify({ liquid: true }), graip_liquidPreset: "low" } });
  assert.equal(low.root.classList.contains("ws-liquid-refract"), false, "Low has no refraction");
  assert.equal(low.root.classList.contains("ws-liquid-lite"), true, "Low is the lite look");

  assert.equal(loadGlass({ ua: FIREFOX }).root.classList.contains("ws-liquid-refract"), false, "Firefox keeps the blur only");
  assert.equal(loadGlass({ ua: SAFARI }).root.classList.contains("ws-liquid-refract"), false, "Safari keeps the blur only");
  assert.equal(loadGlass({ supportsUrl: false }).root.classList.contains("ws-liquid-refract"), false, "no url() support, no refraction");
  assert.equal(loadGlass({ filter: false }).root.classList.contains("ws-liquid-refract"), false, "no defs list in the page, no refraction");
});

test("R9-06: the glass is off unless the pref is on, and the controls say why they are disabled", () => {
  const off = loadGlass({ storage: { graip_workspace: JSON.stringify({ liquid: false }) } });
  assert.equal(off.api.adjustable(), false);
  assert.match(off.api.tuningReason(), /Turn on Liquid Glass/);
  assert.equal(off.root.classList.contains("ws-liquid"), false);

  const gated = loadGlass({ reducedMotion: true });
  assert.equal(gated.api.adjustable(), false);
  assert.match(gated.api.tuningReason(), /Reduce motion is on/);

  const on = loadGlass({});
  assert.equal(on.api.adjustable(), true);
  assert.equal(on.api.tuningReason(), "");
});

test("R9-06 backup: the four Liquid Glass keys are on the allowlist, and import accepts only valid values", () => {
  const ctx = { localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "assets", "js", "settings-io.js"), "utf8"), ctx);
  const api = ctx.GraipSettings;
  const find = (key) => api.SCHEMA.find((s) => s.key === key);

  for (const key of ["graip_liquidPreset", "graip_liquidTransparency", "graip_liquidBlur", "graip_liquidRefraction"]) {
    assert.ok(find(key), `${key} is in the backup schema`);
    assert.equal(find(key).group, "appearance");
  }
  assert.ok(api.types.includes("range"));

  const blur = find("graip_liquidBlur");
  assert.equal(api.sanitize(blur, "0").ok, true);
  assert.equal(api.sanitize(blur, "40").ok, true);
  assert.equal(api.sanitize(blur, "41").ok, false, "above the maximum is refused");
  assert.equal(api.sanitize(blur, "-1").ok, false, "a negative value is refused");
  assert.equal(api.sanitize(blur, "4.5").ok, false, "a fraction is refused");
  assert.equal(api.sanitize(blur, "<script>").ok, false, "markup is refused");

  const preset = find("graip_liquidPreset");
  assert.equal(api.sanitize(preset, "High").value, "high", "an enum matches case-insensitively to the offered value");
  assert.equal(api.sanitize(preset, "ultra").ok, false, "an unknown preset is refused");
});

test("Low is the static style (no backdrop-filter, no SVG filter), while Balanced and High keep the full glass", () => {
  const low = loadGlass({ storage: { graip_workspace: JSON.stringify({ liquid: true }), graip_liquidPreset: "low" } });
  assert.equal(low.root.classList.contains("ws-liquid-lite"), true, "Low selects the static style");
  assert.equal(low.root.classList.contains("ws-liquid-refract"), false, "Low never uses the SVG filter");
  assert.equal(low.api.tuning().preset, "low");

  const balanced = loadGlass({});
  assert.equal(balanced.root.classList.contains("ws-liquid-lite"), false, "Balanced keeps the live blur");
  assert.equal(balanced.root.classList.contains("ws-liquid-refract"), true, "Balanced keeps the live refraction");

  // A custom value keeps the full glass even when the blur is small: the static style is the Low preset only.
  const custom = loadGlass({ storage: { graip_workspace: JSON.stringify({ liquid: true }), graip_liquidPreset: "custom", graip_liquidBlur: "4" } });
  assert.equal(custom.root.classList.contains("ws-liquid-lite"), false, "Custom with a small blur still uses the full glass");
});

test("the static Low rule drops the backdrop-filter and keeps the baked rim and edge sheen", () => {
  const css = fs.readFileSync(path.join(ROOT, "assets", "css", "liquid-glass.css"), "utf8");
  const lite = css.indexOf("html.ws-liquid.ws-liquid-lite #ws-pill");
  assert.ok(lite > 0, "the Low rule exists");
  const block = css.slice(lite, css.indexOf("}", lite));
  assert.ok(block.includes("backdrop-filter: none"), "Low turns the live blur off");
  assert.ok(!block.includes("url(#"), "Low references no SVG filter");
  const rule = css.slice(lite, css.indexOf("}", css.indexOf("box-shadow", lite)) + 1);
  assert.ok(rule.includes("inset 0 1px 0"), "the lit top edge is baked in");
  assert.ok(rule.includes("inset 0 -10px"), "the inner shadow is baked in");
});

test("the tint is low in every preset and the default, and lowering Transparency adds tint", () => {
  const pure = loadGlass({}).pure;
  assert.equal(pure.tintPercent(pure.PRESETS.low.transparency), 9, "Low tint");
  assert.equal(pure.tintPercent(pure.PRESETS.balanced.transparency), 11, "Balanced tint (the default and Custom start)");
  assert.equal(pure.tintPercent(pure.PRESETS.high.transparency), 13, "High tint");
  assert.equal(pure.tintPercent(100), 6, "the clearest setting");
  assert.equal(pure.tintPercent(0), 40, "the strongest tint the slider reaches");
  const custom = loadGlass({ storage: { graip_workspace: JSON.stringify({ liquid: true }), graip_liquidPreset: "custom" } });
  assert.equal(custom.props["--lg-tint"], "11%", "Custom with no saved values starts at the Balanced tint");
  const raised = loadGlass({ storage: { graip_workspace: JSON.stringify({ liquid: true }), graip_liquidTransparency: "20" } });
  assert.equal(raised.props["--lg-tint"], "33%", "a lower Transparency value raises the tint");
});
