"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { filterGames, readList, writeList } = require("../assets/js/games-drawer.js");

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

test("solo games are pinned into the library and resolve to real pages", () => {
  const root = path.join(__dirname, "..");
  const drawer = fs.readFileSync(path.join(root, "assets/js/games-drawer.js"), "utf8");
  for (const [title, page] of [["Minesweeper", "minesweeper"], ["Daily Word", "daily-word"]]) {
    assert.ok(drawer.includes(`name: "${title}", page: "${page}"`));
    assert.ok(fs.existsSync(path.join(root, `pages/${page}.html`)));
  }
});
