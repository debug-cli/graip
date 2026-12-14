"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { webcrypto } = require("node:crypto");
const test = require("node:test");
const tools = require("../assets/js/tools.js");

test("Base64 is UTF-8 safe and malformed UTF-8 is rejected", () => {
  const text = "Graip café 🌱";
  assert.equal(tools.base64Decode(tools.base64Encode(text)), text);
  assert.equal(tools.base64Decode(tools.base64Encode("\uFEFFleading BOM")), "\uFEFFleading BOM");
  assert.throws(() => tools.base64Decode("/w=="), /encoded data|encoding/i);
});

test("passwords use secure randomness and include selected character classes", () => {
  const deterministicCrypto = { getRandomValues(array) { array.fill(0); return array; } };
  const password = tools.generatePassword(24, { lower: true, upper: true, numbers: true, symbols: true }, deterministicCrypto);
  assert.equal(password.length, 24);
  assert.match(password, /[a-z]/);
  assert.match(password, /[A-Z]/);
  assert.match(password, /\d/);
  assert.match(password, /[!@#$%^&*()\-_=+\[\]{};:,.?/]/);
  assert.throws(() => tools.generatePassword(12, { lower: false }, deterministicCrypto), /at least one/);
  assert.throws(() => tools.generatePassword(12, { lower: true }, null), /Secure randomness/);
});

test("MD5 padding handles 55, 56 and 64 byte boundaries", () => {
  assert.equal(tools.md5("a".repeat(55)), "ef1772b6dff9a122358552954ad0df65");
  assert.equal(tools.md5("a".repeat(56)), "3b0c8ac703f828b04c6c197006d17218");
  assert.equal(tools.md5("a".repeat(64)), "014842d480b571495a4a0363793f7367");
});

test("MD5 implementation matches known ASCII and UTF-8 vectors", () => {
  assert.equal(tools.md5(""), "d41d8cd98f00b204e9800998ecf8427e");
  assert.equal(tools.md5("abc"), "900150983cd24fb0d6963f7d28e17f72");
  assert.equal(tools.md5("message digest"), "f96b697d7cb7938d525a2f31aaf161d0");
  assert.equal(tools.md5("😀"), "2a02eac39d716a70ecf37579185927b6");
});

test("JSON formatter warns before unsafe or lexically changed numbers can be rounded", () => {
  assert.throws(() => tools.formatJson('{"n":9007199254740993}'), /outside JavaScript's safe range/);
  assert.throws(() => tools.formatJson('{"n":1e309}'), /outside JavaScript's safe range/);
  assert.throws(() => tools.formatJson('{"n":1.0}'), /number token/);
  assert.throws(() => tools.formatJson('{"n":1e2}'), /number token/);
  assert.equal(tools.formatJson('{"note":"9007199254740993","n":12}'), '{\n  "note": "9007199254740993",\n  "n": 12\n}');
});

test("tool run logs identify the tool only and never include sensitive errors", () => {
  const events = [];
  const logger = { action: (...args) => events.push(args), warn: (...args) => events.push(args) };
  tools.logToolRun(logger, "json", null);
  tools.logToolRun(logger, "base64-decode", new Error("private input payload"));
  assert.deepEqual(events, [["tools", "run json"], ["tools", "base64-decode failed"]]);
  assert.doesNotMatch(JSON.stringify(events), /private input payload/);
});

test("color conversion validates channels and preserves alpha", () => {
  assert.deepEqual(tools.colorConvert("#f008"), { hex: "#FF000088", rgb: "rgba(255, 0, 0, 0.533)", hsl: "hsla(0, 100%, 50%, 0.533)" });
  assert.equal(tools.colorConvert("rgba(10, 20, 30, 0.25)").hex, "#0A141E40");
  assert.throws(() => tools.colorConvert("rgba(., 0, 0, .5)"), /RGB channels/);
  assert.throws(() => tools.colorConvert("rgba(1, 2, 3, 2)"), /Alpha/);
});

test("latest-request gate suppresses stale async results", () => {
  const gate = tools.createRequestGate();
  const older = gate.next();
  const newer = gate.next();
  assert.equal(gate.isCurrent(older), false);
  assert.equal(gate.isCurrent(newer), true);
});

test("SHA-1 and SHA-256 use Web Crypto and return lowercase hexadecimal", async () => {
  assert.equal(await tools.hash("abc", "SHA-1", webcrypto), "a9993e364706816aba3e25717850c26c9cd0d89d");
  assert.equal(await tools.hash("abc", "SHA-256", webcrypto), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  await assert.rejects(tools.hash("abc", "SHA-512", webcrypto), /Unsupported/);
});

test("UUID v4 sets version and variant bits", () => {
  const deterministicCrypto = { getRandomValues(array) { array.fill(0); return array; } };
  assert.match(tools.uuidV4(deterministicCrypto), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.throws(() => tools.uuidV4(null), /Secure randomness/);
});

test("JSON, URL and color utilities handle valid values and reject invalid input", () => {
  assert.equal(tools.formatJson('{"a":1}'), '{\n  "a": 1\n}');
  assert.throws(() => tools.formatJson("{"), SyntaxError);
  assert.equal(tools.urlDecode(tools.urlEncode("a & café")), "a & café");
  assert.deepEqual(tools.colorConvert("#f00"), { hex: "#FF0000", rgb: "rgb(255, 0, 0)", hsl: "hsl(0, 100%, 50%)" });
  assert.equal(tools.colorConvert("hsl(120, 100%, 50%)").hex, "#00FF00");
  assert.throws(() => tools.colorConvert("not a color"), /Enter a HEX/);
});

test("lorem ipsum generator clamps output and respects the requested word count", () => {
  const words = tools.loremIpsum(17).split(/\s+/);
  assert.equal(words.length, 17);
  assert.equal(words.at(-1), "dolore.");
  assert.equal(tools.loremIpsum(0).split(/\s+/).length, 1);
});

test("tools toast sits bottom-right on desktop and clears the phone navigation", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "pages/tools.html"), "utf8");
  assert.match(page, /\.tools-toast \{[^}]*right: 24px; bottom: 24px/);
  assert.match(page, /@media \(max-width: 640px\)[^}]*\.tools-toast \{ left: 50%; right: auto; bottom: calc\(64px \+ env\(safe-area-inset-bottom\)\)/);
});

test("Tools page has one sidebar route and eight correctly categorized utilities", () => {
  const root = path.join(__dirname, "..");
  const page = fs.readFileSync(path.join(root, "pages/tools.html"), "utf8");
  const shell = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const cards = Array.from(page.matchAll(/<article class="tool-card" data-category="(\w+)">/g), (match) => match[1]);
  assert.equal(cards.length, 8);
  assert.deepEqual(cards.reduce((counts, category) => {
    counts[category] = (counts[category] || 0) + 1;
    return counts;
  }, {}), { generators: 4, encoders: 2, converters: 2 });
  assert.match(page, /All <span>\(8\)<\/span>/);
  assert.match(page, /Generators <span>\(4\)<\/span>/);
  assert.match(shell, /onclick="navTo\('tools'\)"[^>]*aria-label="Tools"/);
});

// O1-41 (review 6b): the password generator runs on load, not only on click.
// The real tools.js runs in a vm with stub controls, so no browser is needed.
test("the password generator fills a result when the page loads", () => {
  const vm = require("node:vm");
  const make = (extra = {}) => ({ value: "", checked: true, dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, textContent: "", addEventListener() {}, setAttribute() {}, querySelectorAll: () => [], querySelector: () => null, ...extra });
  const els = {
    "password-length": make({ value: "20" }),
    "password-length-range": make({ value: "20" }),
    "password-upper": make(), "password-lower": make(), "password-numbers": make(), "password-symbols": make({ checked: false }),
    "password-output": make(),
  };
  const runButtons = {};
  const doc = {
    querySelector(sel) {
      if (sel === ".tools-grid") return make({ querySelectorAll: () => [] });
      if (sel === ".tools-toast") return make();
      const m = /^\[data-run="(.+)"\]$/.exec(sel);
      if (m) { runButtons[m[1]] = make(); return runButtons[m[1]]; }
      return null;
    },
    querySelectorAll: () => [],
    getElementById: (id) => els[id] || null,
  };
  const context = { window: {}, document: doc, crypto: globalThis.crypto, console };
  context.window.document = doc; context.window.crypto = globalThis.crypto;
  context.window.clearTimeout = clearTimeout; context.window.setTimeout = setTimeout;
  context.window.navigator = {}; context.window.GraipLog = undefined;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "assets", "js", "tools.js"), "utf8"), context);
  const first = els["password-output"].value;
  assert.equal(first.length, 20, "a 20-character password is ready before any click");
  assert.match(first, /^[a-zA-Z0-9]+$/, "symbols were off, so only letters and digits");
  assert.ok(runButtons.password, "Regenerate is still wired to the same operation");
});
