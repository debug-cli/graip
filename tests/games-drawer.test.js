"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { filterGames, readList, writeList, gameKeyFor, logGameLaunch, logRecentAdded, openGamePage, rememberWorkspaceGame } = require("../assets/js/games-drawer.js");

test("drawer event logging records state and catalog identity without URL data", () => {
  const events = [];
  const logger = { action: (...args) => events.push(args) };
  logGameLaunch(logger, { id: "daily-word", name: "Daily Word", url: "/pages/daily-word.html?secret=value" });
  logGameLaunch(logger, { id: "https://host/path?secret=value", name: "Daily Word" });
  logRecentAdded(logger, "daily-word");
  logRecentAdded(logger, "https://host/path?secret=value");
  assert.deepEqual(events, [
    ["games", "launch game", { id: "daily-word" }],
    ["games", "launch game", { id: "Daily Word" }],
    ["games", "recent added", { id: "daily-word" }],
  ]);
  assert.doesNotMatch(JSON.stringify(events), /https?:|secret|daily-word\.html/);
});

test("shell owns the single drawer-state and catalog-launch log call", () => {
  const shell = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const drawer = fs.readFileSync(path.join(__dirname, "..", "assets/js/games-drawer.js"), "utf8");
  assert.equal((shell.match(/action\("nav", gamesHolder\.classList\.contains\("settings-hidden"\)/g) || []).length, 1);
  assert.equal((shell.match(/action\("nav", "launch game"/g) || []).length, 1);
  assert.equal((drawer.match(/logGameLaunch\(root\.GraipLog/g) || []).length, 1); // pinned solo game only
  assert.doesNotMatch(drawer, /logDrawerState/);
});

test("page-targeted game recents open the page name directly, not a play overlay URL", () => {
  const calls = [];
  openGamePage({ openPage: (page) => calls.push(["openPage", page]) }, "daily-word", (page) => calls.push(["fallback", page]));
  const workspace = { rememberGame: (game) => calls.push(["remember", game]) };
  assert.equal(rememberWorkspaceGame(workspace, { name: "Daily Word", url: "/pages/daily-word.html" }), false);
  assert.equal(rememberWorkspaceGame(workspace, { name: "Arcade", url: "/games/arcade/index.html" }), true);
  assert.deepEqual(calls, [["openPage", "daily-word"], ["remember", { name: "Arcade", url: "/games/arcade/index.html" }]]);
});

test("game views filter case-insensitively and preserve favorites/recent selections", () => {
  const games = [
    { name: "Tile Match", key: "game:tile match" },
    { name: "Word Quest", key: "game:word quest" },
  ];
  assert.deepEqual(filterGames(games, "TILE", "all", [], []).map((game) => game.name), ["Tile Match"]);
  assert.deepEqual(filterGames(games, "", "favorites", ["game:word quest"], []).map((game) => game.name), ["Word Quest"]);
  assert.deepEqual(filterGames(games, "", "recent", [], ["game:tile match"]).map((game) => game.name), ["Tile Match"]);
  assert.deepEqual(filterGames(games, "missing", "all", [], []), []);
});

test("same-name games use their URL identities for favorites and recents", () => {
  const first = gameKeyFor({ name: "Cut the Rope", url: "/play/cut-rope.html" });
  const second = gameKeyFor({ name: "Cut the Rope", url: "/play/cut-rope-time.html" });
  assert.notEqual(first, second);
  assert.equal(gameKeyFor({ pinnedId: "solo-minesweeper", name: "Minesweeper" }), "pinned:solo-minesweeper");
});

test("the default catalog renders 97 games plus two unique pinned tiles", () => {
  const root = path.join(__dirname, "..");
  const catalog = JSON.parse(fs.readFileSync(path.join(root, "assets/json/classplay.json"), "utf8"));
  const drawer = fs.readFileSync(path.join(root, "assets/js/games-drawer.js"), "utf8");
  const shell = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.equal(catalog.length, 97);
  assert.match(drawer, /tile\.dataset\.graipGameUrl === pinnedUrl/);
  assert.equal((drawer.match(/id: "solo-(?:minesweeper|daily-word)"/g) || []).length, 2);
  assert.ok(shell.indexOf("document.dispatchEvent(new CustomEvent(\"graipGamesReady\"") > shell.indexOf("aCont.appendChild(newAppContainer)"));
});

test("drawer controls expose a linked tablist and tabpanel", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "assets/js/games-drawer.js"), "utf8");
  assert.match(source, /tabGroup\.setAttribute\("role", "tablist"\)/);
  assert.match(source, /button\.setAttribute\("role", "tab"\)/);
  assert.match(source, /button\.setAttribute\("aria-controls", "games-panel"\)/);
  assert.match(source, /container\.setAttribute\("role", "tabpanel"\)/);
  assert.match(source, /container\.setAttribute\("aria-labelledby", button\.id\)/);
  assert.doesNotMatch(source, /settings-hidden.*toggleGames/);
});

test("keyboard launch activation bubbles through the recent-games click delegate", () => {
  const shell = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const drawer = fs.readFileSync(path.join(__dirname, "..", "assets/js/games-drawer.js"), "utf8");
  assert.match(shell, /newAppContainer\.click\(\)/);
  assert.match(drawer, /document\.addEventListener\("click", \(event\) => \{[\s\S]*?rememberRecent\(gameKey\(tile\)\)/);
});

test("favorite and recent storage tolerate corrupt or unavailable values", () => {
  const data = new Map([["list", "{bad"]]);
  const storage = {
    getItem(key) { return data.get(key) || null; },
    setItem(key, value) { data.set(key, value); },
  };
  assert.deepEqual(readList(storage, "list"), []);
  assert.equal(writeList(storage, "list", ["a", "b"]), true);
  assert.deepEqual(readList(storage, "list"), ["a", "b"]);
  assert.equal(writeList({ setItem() { throw new Error("blocked"); } }, "x", []), false);
  assert.deepEqual(readList({ getItem() { throw new Error("blocked"); } }, "x"), []);
});

test("drawer initialization is lazy and observer-owned text updates are idempotent", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "assets/js/games-drawer.js"), "utf8");
  assert.match(source, /let initialized = false/);
  assert.match(source, /if \(initialized\) return true/);
  assert.match(source, /openObserver\.observe\(gamesRoot, \{ attributes: true, attributeFilter: \["class"\] \}\)/);
  assert.match(source, /if \(button\.textContent !== glyph\) button\.textContent = glyph/);
  assert.match(source, /if \(nothing && nothing\.textContent !== message\) nothing\.textContent = message/);
  assert.match(source, /const OBSERVE = \{ childList: true, subtree: true, attributes: true, attributeFilter:/);
  assert.match(source, /containerObserver\.disconnect\(\);[\s\S]*?seedTiles\(\);[\s\S]*?containerObserver\.observe\(container, OBSERVE\)/);
  assert.match(source, /if \(relevant && !scheduled\)/);
  assert.match(source, /get pinned\(\) \{ return pinned\.slice\(\); \}/);
  assert.match(source, /rememberWorkspaceGame\(root\.GraipWorkspace, game\)/);
  assert.match(source, /event\.defaultPrevented[\s\S]*?!gamesRoot\.classList\.contains\("settings-shown"\)/);
});

test("drawer stylesheet lives with the launcher layout section", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "styles/index.css"), "utf8");
  assert.ok(css.indexOf("/* Games drawer extensions") < css.indexOf("/* Shared launcher layout"));
});

test("solo games are pinned into the library and resolve to real pages", () => {
  const root = path.join(__dirname, "..");
  const drawer = fs.readFileSync(path.join(root, "assets/js/games-drawer.js"), "utf8");
  for (const [title, page] of [["Minesweeper", "minesweeper"], ["Daily Word", "daily-word"]]) {
    assert.ok(drawer.includes(`name: "${title}", page: "${page}"`));
    assert.ok(fs.existsSync(path.join(root, `pages/${page}.html`)));
  }
});
