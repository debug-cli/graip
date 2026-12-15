"use strict";

// R9-08: the Liquid Glass refraction bezel. The real assets/js/liquid-glass.js runs in a VM with stubs for the
// page, the defs list and the canvas. The map bytes are checked directly: geometry, falloff and no folding.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const CHROME = "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const plain = (value) => JSON.parse(JSON.stringify(value));

function classList() {
  const set = new Set();
  return {
    toggle(name, force) { const on = force === undefined ? !set.has(name) : !!force; if (on) set.add(name); else set.delete(name); return on; },
    contains: (name) => set.has(name),
  };
}

function styleStub() {
  return {
    props: {},
    setProperty(k, v) { this.props[k] = String(v); },
    removeProperty(k) { delete this.props[k]; },
  };
}

/** Loads the real module with a page of pills (`pills`: [{ w, h, radius }]). `noCanvas` removes the canvas. */
function loadBezelPage(o) {
  const opts = o || {};
  const store = new Map(Object.entries(opts.storage || { graip_workspace: JSON.stringify({ liquid: true }) }));
  const logs = [];
  const root = { classList: classList(), style: { setProperty() {} } };
  const pills = (opts.pills || []).map((p) => ({
    offsetWidth: p.w, offsetHeight: p.h, radius: p.radius, isConnected: true,
    getClientRects: () => [1], style: styleStub(),
  }));
  const defsChildren = [];
  const makeNode = (tag) => {
    const attrs = {};
    const node = {
      tag, attrs, parentNode: null, children: [],
      setAttribute(k, v) { attrs[k] = String(v); },
      appendChild(child) { node.children.push(child); child.parentNode = node; },
    };
    return node;
  };
  const defs = {
    querySelector: (sel) => (sel === "defs" ? defs : null),
    appendChild(child) { defsChildren.push(child); child.parentNode = defs; },
    removeChild(child) { defsChildren.splice(defsChildren.indexOf(child), 1); child.parentNode = null; },
  };
  const ctx2d = {
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(image) { ctx2d.last = image; },
  };
  const doc = {
    body: {},
    documentElement: root,
    getElementById: (id) => (id === "graip-lg-defs" ? defs : null),
    createElementNS: (ns, tag) => makeNode(tag),
    createElement: (tag) => {
      if (tag !== "canvas") return {};
      return { width: 0, height: 0, getContext: () => (opts.noCanvas ? null : ctx2d), toDataURL: () => "data:image/png;base64,QUJD" };
    },
    querySelectorAll: (sel) => (sel === ".searchathome" ? pills : []),
    addEventListener() {},
  };
  const ctx = {
    document: doc,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
    },
    CSS: { supports: (prop, value) => (String(value).includes("url(") ? true : true) },
    navigator: { userAgent: opts.ua || CHROME },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: (el) => (el && el.tag === undefined
      ? { display: "block", visibility: "visible", opacity: "1", borderTopLeftRadius: (el.radius || 0) + "px" }
      : { display: "block", visibility: "visible", opacity: "1" }),
    GraipLog: { info: (cat, msg, data) => logs.push({ cat, msg, data }) },
    addEventListener() {},
    setTimeout: () => 0,
    clearTimeout() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "assets", "js", "liquid-glass.js"), "utf8"), ctx);
  return { api: ctx.GraipLiquid, pure: ctx.GraipLiquidGlass, root, pills, defsChildren, store, logs, ctx2d };
}

function loadPure() { return loadBezelPage({}).pure; }

test("R9-08: the bend band follows the element radius, kept between 12 and 20 px and inside the short side", () => {
  const pure = loadPure();
  assert.equal(pure.bezelBand(28, 500, 56), 28, "a pill (radius 28, 56 px tall) is capped at half its height");
  assert.equal(pure.bezelBand(16, 300, 200), 24, "the band is 1.5 times the radius");
  assert.equal(pure.bezelBand(8, 120, 30), 15, "a small radius is capped at half the 30 px height");
  assert.equal(pure.bezelBand(0, 300, 200), 16, "a square corner still gets the 16 px minimum");
  assert.equal(pure.bezelBand(40, 300, 300), 40, "a large radius gets the 40 px maximum");
  assert.equal(pure.bezelBand(40, 20, 20), 10, "the band never passes half the short side");
  assert.equal(pure.bezelBand(0, 0, 0), 0, "an empty element has no band");
  assert.deepEqual(plain(pure.BEZEL), { MIN: 16, MAX: 40, RADIUS: 1.5, DEPTH: 0.55, POWER: 1.5 });
});

test("R9-08: the largest move stays below two thirds of the band, and the falloff is flat at the inner edge", () => {
  const pure = loadPure();
  for (const band of [12, 16, 20]) {
    assert.ok(pure.bezelDepth(band) < (2 / 3) * band, "the depth is under two thirds of the band");
    assert.equal(pure.bezelOffset(band, band), 0, "the move is zero at the inner edge of the band");
    assert.equal(pure.bezelOffset(band + 5, band), 0, "the move is zero past the band");
    const edge = pure.bezelOffset(0, band);
    assert.equal(edge, pure.bezelDepth(band), "the move is largest at the rim");
    let prev = edge;
    for (let s = 0.25; s < band; s += 0.25) {
      const here = pure.bezelOffset(s, band);
      assert.ok(here <= prev, "the move eases off going inward");
      prev = here;
    }
  }
});

test("R9-08: the scale follows the strength; Balanced (60) is 60% of the High bend (100)", () => {
  const pure = loadPure();
  assert.equal(pure.bezelScale(100, 20), 22, "High moves a 20 px band by 11 px at the rim");
  assert.equal(pure.bezelScale(60, 20), 13.2, "Balanced is 60% of High");
  assert.equal(pure.bezelScale(0, 20), 0, "no refraction, no move");
  assert.equal(pure.bezelScale(250, 20), 22, "a strength above 100 is clamped");
  assert.equal(pure.bezelScale(100, 12), 13.2, "a narrow band gets a smaller scale");
  assert.equal(pure.bezelScale(100, 40), 44, "a 40 px band moves 22 px at the rim at High");
});

test("R9-08: the map is a bezel: flat in the centre, pointing inward at each edge, diagonal at a corner", () => {
  const pure = loadPure();
  const w = 300;
  const h = 56;
  const band = pure.bezelBand(28, w, h);
  const map = pure.bezelField(w, h, 28, band);
  assert.equal(map.length, w * h * 4, "one RGBA pixel per element pixel");
  const at = (i, j) => { const k = (j * w + i) * 4; return [map[k], map[k + 1]]; };
  const mid = Math.floor(h / 2);
  const centre = at(Math.floor(w / 2), mid);
  assert.ok(Math.abs(centre[0] - 128) <= 1 && Math.abs(centre[1] - 128) <= 1, "the centre does not move");
  assert.ok(at(0, mid)[0] >= 250, "the left rim moves right, inward");
  assert.ok(at(w - 1, mid)[0] <= 5, "the right rim moves left, inward");
  assert.ok(at(Math.floor(w / 2), 0)[1] >= 250, "the top rim moves down, inward");
  assert.ok(at(Math.floor(w / 2), h - 1)[1] <= 5, "the bottom rim moves up, inward");

  const cornerW = 300;
  const cornerH = 56;
  const cornerMap = pure.bezelField(cornerW, cornerH, 12, pure.bezelBand(12, cornerW, cornerH));
  assert.ok(cornerMap[0] > 128 && cornerMap[1] > 128, "the top-left corner moves diagonally inward");
  const lastK = ((cornerH - 1) * cornerW + (cornerW - 1)) * 4;
  assert.ok(cornerMap[lastK] < 128 && cornerMap[lastK + 1] < 128, "the bottom-right corner moves diagonally inward");

  const tall = pure.bezelField(300, 120, 28, pure.bezelBand(28, 300, 120));
  const deepK = (60 * 300 + 150) * 4;
  assert.ok(Math.abs(tall[deepK] - 128) <= 1 && Math.abs(tall[deepK + 1] - 128) <= 1, "past the band the map is flat");
});

test("R9-08: the bend never folds: along a rim, the sampled positions keep their order on the real map bytes", () => {
  const pure = loadPure();
  for (const [w, h, r] of [[300, 56, 28], [120, 30, 8], [400, 240, 16], [200, 200, 0]]) {
    const band = pure.bezelBand(r, w, h);
    const map = pure.bezelField(w, h, r, band);
    const depth = pure.bezelDepth(band);
    // Left rim, middle row: content is sampled at x + move, and the move is positive (inward).
    const row = Math.floor(h / 2);
    let prev = -Infinity;
    for (let i = 0; i < Math.min(w, band + 4); i++) {
      const k = (row * w + i) * 4;
      const pos = i + 0.5 + ((map[k] - 127.5) / 127.5) * depth;
      assert.ok(pos > prev, `left rim keeps its order at pixel ${i} (${w}x${h} r${r})`);
      prev = pos;
    }
    // Top rim, middle column: the same check along y.
    const col = Math.floor(w / 2);
    prev = -Infinity;
    for (let j = 0; j < Math.min(h, band + 4); j++) {
      const k = (j * w + col) * 4;
      const pos = j + 0.5 + ((map[k + 1] - 127.5) / 127.5) * depth;
      assert.ok(pos > prev, `top rim keeps its order at pixel ${j} (${w}x${h} r${r})`);
      prev = pos;
    }
  }
});

test("R9-08: the largest map move in pixels matches the bezel depth", () => {
  const pure = loadPure();
  const band = 20;
  const w = 300;
  const h = 56;
  const map = pure.bezelField(w, h, 28, band);
  const k = (Math.floor(h / 2) * w) * 4;
  const move = ((map[k] - 127.5) / 127.5) * pure.bezelDepth(band);
  const tolerance = pure.bezelDepth(band) / 127;
  assert.ok(Math.abs(move - pure.bezelOffset(0.5, band)) <= tolerance, "the first pixel moves as the falloff says");
});

test("R9-08: each pill gets a bezel filter sized to it, at the Balanced strength", () => {
  const page = loadBezelPage({ pills: [{ w: 300, h: 56, radius: 28 }] });
  const pill = page.pills[0];
  assert.equal(page.root.classList.contains("ws-liquid-refract"), true, "Balanced refracts in Chromium");
  assert.equal(pill.style.props["--lg-refract"], 'url("#graip-lg-b1")', "the pill points at its own filter");
  assert.equal(page.defsChildren.length, 1, "one filter is built for the one size");
  const filter = page.defsChildren[0];
  assert.equal(filter.attrs.id, "graip-lg-b1");
  assert.equal(filter.attrs["color-interpolation-filters"], "sRGB", "the map is read as raw values, not converted");
  assert.equal(filter.attrs.width, "1", "the filter region is the element box");
  assert.ok(filter.children[0].attrs.href.startsWith("data:image/png"), "the map is a PNG built from the element size");
  assert.equal(filter.children[1].attrs.scale, "18.5", "Balanced is 60% of the High scale on the 28 px pill band");
});

test("R9-08: elements of one size share a filter, and a strength change rescales it live", () => {
  const page = loadBezelPage({ pills: [{ w: 300, h: 56, radius: 28 }, { w: 300, h: 56, radius: 28 }] });
  assert.equal(page.pills[0].style.props["--lg-refract"], page.pills[1].style.props["--lg-refract"], "the same filter");
  assert.equal(page.defsChildren.length, 1, "one filter for two elements of one size");
  assert.equal(page.api.setTuning("refraction", 100), true);
  assert.equal(page.defsChildren[0].children[1].attrs.scale, "30.8", "the High strength applies on the next refresh");
  assert.equal(page.store.get("graip_liquidPreset"), "custom", "a slider change is Custom when no preset matches");
});

test("R9-08: a tab with a small radius gets its own narrow band, and the filters follow the sizes on screen", () => {
  const page = loadBezelPage({ pills: [{ w: 300, h: 56, radius: 28 }, { w: 120, h: 30, radius: 8 }] });
  assert.equal(page.defsChildren.length, 2, "one filter per size");
  assert.equal(page.defsChildren[1].children[1].attrs.scale, "9.9", "the 15 px band at Balanced");
  assert.notEqual(page.pills[0].style.props["--lg-refract"], page.pills[1].style.props["--lg-refract"]);
});

test("R9-08: Low drops every bezel: the filters are removed and the elements keep only the blur", () => {
  const page = loadBezelPage({ pills: [{ w: 300, h: 56, radius: 28 }] });
  assert.equal(page.defsChildren.length, 1);
  page.api.setTuning("preset", "low");
  assert.equal(page.root.classList.contains("ws-liquid-refract"), false, "Low has no refraction");
  assert.equal(page.pills[0].style.props["--lg-refract"], undefined, "the element no longer points at a filter");
  assert.equal(page.defsChildren.length, 0, "the unused filter is removed");
});

test("R9-08: without a canvas the refraction turns off and the glass stays a blur", () => {
  const page = loadBezelPage({ pills: [{ w: 300, h: 56, radius: 28 }], noCanvas: true });
  assert.equal(page.root.classList.contains("ws-liquid"), true, "the glass is on");
  assert.equal(page.root.classList.contains("ws-liquid-refract"), false, "no bezel, so no refraction");
  assert.equal(page.pills[0].style.props["--lg-refract"], undefined, "the element uses the neutral fallback");
});

test("R9-08: Firefox keeps the blur only and never builds a bezel", () => {
  const page = loadBezelPage({ pills: [{ w: 300, h: 56, radius: 28 }], ua: "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0" });
  assert.equal(page.root.classList.contains("ws-liquid-refract"), false);
  assert.equal(page.defsChildren.length, 0);
});
