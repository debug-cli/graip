"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const solo = require("../assets/js/solo-game-logic.js");
const allowedWords = read("assets/json/daily-word-allowed.txt").trim().split(/\s+/);
solo.setAllowedGuesses(allowedWords);

function read(file) { return fs.readFileSync(path.join(__dirname, "..", file), "utf8"); }

test("solo game pages load mobile-friendly markup and their local scripts", () => {
  const minesweeper = read("pages/minesweeper.html");
  const dailyWord = read("pages/daily-word.html");
  assert.match(minesweeper, /\/assets\/css\/mobile\.css/);
  assert.match(minesweeper, /\/assets\/js\/minesweeper\.js/);
  assert.match(minesweeper, /value="beginner"[\s\S]*value="intermediate"[\s\S]*value="expert"/);
  assert.match(minesweeper, /--mine-cell-size: clamp\(40px, calc\(100vw \/ 9\), 44px\)/);
  assert.match(read("assets/js/minesweeper.js"), /pointerdown/);
  assert.match(read("assets/js/minesweeper.js"), /event\.key\.toLowerCase\(\) !== "f"/);
  assert.match(read("assets/js/minesweeper.js"), /hoveredIndex >= 0 \? hoveredIndex : focusedIndex/);
  assert.match(dailyWord, /\/assets\/css\/mobile\.css/);
  assert.match(dailyWord, /\/assets\/js\/daily-word\.js/);
  assert.match(read("assets/js/daily-word.js"), /daily-word-allowed\.txt/);
  assert.match(dailyWord, /id="word-keyboard"/);
  assert.match(dailyWord, /id="word-share-result"/);
});

test("Minesweeper keyboard flagging keeps focus and supports pre-reveal flags", () => {
  const source = read("assets/js/minesweeper.js");
  assert.match(source, /if \(!board\)[\s\S]*pendingFlags\.has\(index\)/);
  assert.match(source, /button\.tabIndex = index === 0 \? 0 : -1/);
  assert.match(source, /boardEl\.addEventListener\("keydown"/);
  assert.match(source, /event\.key\.toLowerCase\(\) !== "f"/);
  assert.match(source, /role", "gridcell"/);
  assert.match(source, /boardEl\.addEventListener\("click"/);
  assert.doesNotMatch(source, /button\.addEventListener\("click"/);
});

test("Daily Word Enter keyboard handling leaves focused controls to native activation", () => {
  const source = read("assets/js/daily-word.js");
  assert.match(source, /target\.closest\("button, a, input, textarea, select"\)/);
  assert.match(source, /if \(event\.key === "Enter" \|\| event\.key === " "\) return/);
});

test("bundled daily dictionary contains unique five-letter words", () => {
  assert.ok(solo.WORDS.length >= 400);
  assert.equal(new Set(solo.WORDS).size, solo.WORDS.length);
  assert.ok(solo.WORDS.every((word) => /^[a-z]{5}$/.test(word)));
});

test("allowed guesses are a larger separate list and accept common words", () => {
  assert.ok(solo.ALLOWED_GUESSES.length > solo.ANSWER_WORDS.length * 10);
  assert.ok(solo.ALLOWED_GUESSES.includes("slate"));
  assert.ok(solo.ALLOWED_GUESSES.includes("adieu"));
  assert.ok(solo.ANSWER_WORDS.length < solo.ALLOWED_GUESSES.length);
  assert.ok(solo.ALLOWED_GUESSES.includes("crane"));
  assert.equal(solo.ANSWER_WORDS.includes("teamy"), false);
  assert.equal(solo.ALLOWED_GUESSES.includes("teamy"), false);
});

test("mine placement protects the first cell and calculates adjacent counts", () => {
  const board = solo.createMinesBoard(4, 4, 4, 5, () => 0.5);
  assert.equal(board[5].mine, false);
  board.forEach((cell, index) => {
    if (cell.mine) return;
    const row = Math.floor(index / 4);
    const column = index % 4;
    const count = solo.neighbors(4, 4, row, column).filter((near) => board[near].mine).length;
    assert.equal(cell.adjacent, count);
  });
  assert.throws(() => solo.createMinesBoard(2, 2, 4, 0), RangeError);
  assert.throws(() => solo.createMinesBoard(3, 3, 2.5, 0), RangeError);
});

test("mine reveal flood-fills empty areas and flags prevent reveal", () => {
  const board = solo.createMinesBoard(4, 4, 1, 0, () => 0.9);
  const mine = board.findIndex((cell) => cell.mine);
  const safe = board.findIndex((cell, index) => index !== mine && cell.adjacent === 0);
  assert.notEqual(safe, -1);
  board[safe].flagged = true;
  assert.deepEqual(solo.revealCell(board, 4, safe), { changed: [], exploded: false });
  board[safe].flagged = false;
  const result = solo.revealCell(board, 4, safe);
  assert.ok(result.changed.length > 1);
  assert.equal(result.exploded, false);
  assert.equal(solo.hasWon(board), false);
});

test("mine flagging, chording, and win detection follow classic rules", () => {
  const board = solo.createMinesBoard(3, 3, 1, 0, () => 0);
  const first = 0;
  solo.revealCell(board, 3, first);
  const mine = board.findIndex((cell) => cell.mine);
  solo.toggleFlag(board, mine);
  const chord = solo.chordReveal(board, 3, first);
  assert.equal(chord.exploded, false);
  board.forEach((cell) => { if (!cell.mine) cell.revealed = true; });
  assert.equal(solo.hasWon(board), true);
  assert.equal(solo.toggleFlag(board, first), false);
});

test("daily word picks are identical for a UTC date and rotate by date", () => {
  assert.equal(solo.dailyWordFor("2026-12-13"), solo.dailyWordFor(new Date("2026-12-14T01:00:00+05:00")));
  const today = solo.dailyWordFor("2026-12-13");
  const tomorrow = solo.dailyWordFor("2026-12-14");
  assert.notEqual(today, tomorrow);
  assert.ok(Math.abs(solo.ANSWER_WORDS.indexOf(today) - solo.ANSWER_WORDS.indexOf(tomorrow)) > 1, "stride should avoid alphabetical neighbors");
  let a = 7919, b = solo.ANSWER_WORDS.length;
  while (b) [a, b] = [b, a % b];
  assert.equal(a, 1, "daily stride must visit the full answer pool");
  assert.match(solo.dailyWordFor("2026-12-13"), /^[a-z]{5}$/);
  assert.throws(() => solo.dailyWordFor("invalid-date"), /Invalid date/);
});

test("guess scoring handles duplicate letters without over-crediting", () => {
  assert.deepEqual(solo.evaluateGuess("allee", "apple"), ["correct", "present", "absent", "absent", "correct"]);
  assert.deepEqual(solo.evaluateGuess("cigar", "cigar"), Array(5).fill("correct"));
  assert.throws(() => solo.evaluateGuess("four", "cigar"), /five letters/);
});

test("daily sharing emits only the emoji grid and a spoiler-free score", () => {
  const result = solo.shareGrid(["zzzzz", "cigar"], "cigar", "2026-12-13");
  assert.equal(result, "Daily Word 2026-12-13 2/6\n⬛⬛⬛⬛⬛\n🟪🟪🟪🟪🟪");
  assert.doesNotMatch(result, /cigar/i);
  assert.ok(solo.shareGrid(["crane"], "cigar", "2026-12-13").includes("🟪🟦🟦⬛⬛"));
});
