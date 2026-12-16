(function (root) {
  "use strict";

  const ANSWER_WORDS = Object.freeze(Array.from(new Set((
    "abide about above actor acute adapt admit adopt adult after again agent agile agree ahead alarm album alert alien alike alive allow alone along alter amber angel angry ankle apart apple apply arena argue arise armor aroma array aside asset atlas audio audit avoid awake award aware awful bacon badge badly baker basic beach began begin being below bench berry birth black blade blame blank blast blaze bleak blend bless blind block blood bloom board boost booth bound brain brave bread break breed brief bring broad broke brown brush build bunch burst buyer cabin cable carry catch cause chain chair chalk charm chart chase cheap check cheek chest chief child chill china choir chose civil claim class clean clear clerk click climb clock close cloud coach coast color coral could count court cover crane crash cream crime crisp cross crowd crown crude curve cycle daily dance dealt death decay delay depth diner dirty doubt dozen draft drama dream dress drink drive dusty eager early earth eight elder elect elite empty enemy enjoy enter entry equal equip erupt essay event exact exist extra faith false fancy fault feast fence fewer field fifth fifty fight final first flame flash fleet floor fluid focus force forth found frame frank fresh front fruit funny giant given glass glove glory grade grant grape grass grave great green greet grief grill gross group guard guess guest guide habit happy harsh heart heavy hello honey honor horse hotel house human humor idea image index inner input issue ivory judge juice joint jolly judge kayak kneel knife knock known label labor laser later laugh layer learn leave legal lemon level light limit local logic loose lucky lunch magic major maker march match maybe medal mercy metal might minor model money month moral motor mount mouse movie music naive naval never night noble noise north novel nurse occur ocean offer often olive onion onset orbit order other owner paint paper party peace peach phase phone photo piano piece pilot pitch place plain plane plant plate plead point pound power press price pride prime print prize proof proud prove quick quiet radio raise reach react ready realm rebel refer relax reply reset rider right river roast robot rough round route royal ruler rural sadder salad scale scare scene scope score sense serve seven shade shake shall share sharp sheet shelf shell shift shine shirt shock shore short shown sight since skill sleep slice slide slope small smart smile smoke solid solve sorry sound south space spare speak speed spend spice spice split sport stack staff stage stain stare start state steam steel stick still stock stone storm story strip style sugar super sweet table taken taste teach thank theme there these thick thing think third those three throw tiger tight timer title today token topic touch tough tower trace track trade train treat trend trial trick truck truly trust truth under union unite until upper upset urban usage usual value video visit vital voice waste watch water wheel where which while white whole woman world worry worse would write wrong young youth "
  ).trim().split(/\s+/).filter((word) => /^[a-z]{5}$/.test(word)))));
  let allowedGuesses = Object.freeze(Array.from(new Set([...(Array.isArray(root.GraipDailyWordGuesses) ? root.GraipDailyWordGuesses : []), ...ANSWER_WORDS])));
  function setAllowedGuesses(words) {
    const clean = Array.isArray(words) ? words.filter((word) => typeof word === "string" && /^[a-z]{5}$/.test(word)) : [];
    allowedGuesses = Object.freeze(Array.from(new Set([...ANSWER_WORDS, ...clean])));
    return allowedGuesses;
  }

  const DIFFICULTIES = Object.freeze({
    beginner: Object.freeze({ label: "Beginner", rows: 9, columns: 9, mines: 10 }),
    intermediate: Object.freeze({ label: "Intermediate", rows: 16, columns: 16, mines: 40 }),
    expert: Object.freeze({ label: "Expert", rows: 16, columns: 30, mines: 99 }),
  });

  function neighbors(rows, columns, row, column) {
    const positions = [];
    for (let y = Math.max(0, row - 1); y <= Math.min(rows - 1, row + 1); y++) {
      for (let x = Math.max(0, column - 1); x <= Math.min(columns - 1, column + 1); x++) {
        if (x !== column || y !== row) positions.push(y * columns + x);
      }
    }
    return positions;
  }

  function createMinesBoard(rows, columns, mineCount, safeIndex, random) {
    const total = rows * columns;
    if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 1 || columns < 1 || !Number.isInteger(mineCount) || mineCount < 0 || mineCount >= total) {
      throw new RangeError("Invalid board dimensions or mine count");
    }
    const safe = Number.isInteger(safeIndex) && safeIndex >= 0 && safeIndex < total ? safeIndex : -1;
    const board = Array.from({ length: total }, () => ({ mine: false, adjacent: 0, revealed: false, flagged: false }));
    const available = Array.from({ length: total }, (_, index) => index).filter((index) => index !== safe);
    const rand = typeof random === "function" ? random : Math.random;
    for (let i = 0; i < mineCount; i++) {
      const selected = i + Math.floor(rand() * (available.length - i));
      [available[i], available[selected]] = [available[selected], available[i]];
      board[available[i]].mine = true;
    }
    for (let index = 0; index < total; index++) {
      if (!board[index].mine) {
        const row = Math.floor(index / columns);
        const column = index % columns;
        board[index].adjacent = neighbors(rows, columns, row, column).filter((neighbor) => board[neighbor].mine).length;
      }
    }
    return board;
  }

  function floodReveal(board, columns, startIndex) {
    if (!Array.isArray(board) || !board[startIndex] || board[startIndex].mine || board[startIndex].flagged) return [];
    const rows = Math.ceil(board.length / columns);
    const queue = [startIndex];
    const queued = new Set(queue);
    const revealed = [];
    while (queue.length) {
      const index = queue.shift();
      const cell = board[index];
      if (!cell || cell.revealed || cell.flagged || cell.mine) continue;
      cell.revealed = true;
      revealed.push(index);
      if (cell.adjacent === 0) {
        const row = Math.floor(index / columns);
        const column = index % columns;
        neighbors(rows, columns, row, column).forEach((next) => {
          if (!queued.has(next) && !board[next].revealed && !board[next].flagged) {
            queued.add(next);
            queue.push(next);
          }
        });
      }
    }
    return revealed;
  }

  function revealCell(board, columns, index) {
    const cell = board && board[index];
    if (!cell || cell.revealed || cell.flagged) return { changed: [], exploded: false };
    if (cell.mine) {
      cell.revealed = true;
      return { changed: [index], exploded: true };
    }
    return { changed: floodReveal(board, columns, index), exploded: false };
  }

  function toggleFlag(board, index) {
    const cell = board && board[index];
    if (!cell || cell.revealed) return false;
    cell.flagged = !cell.flagged;
    return true;
  }

  function chordReveal(board, columns, index) {
    const cell = board && board[index];
    if (!cell || !cell.revealed || cell.mine || cell.adjacent === 0) return { changed: [], exploded: false };
    const rows = Math.ceil(board.length / columns);
    const row = Math.floor(index / columns);
    const column = index % columns;
    const around = neighbors(rows, columns, row, column);
    if (around.filter((next) => board[next].flagged).length !== cell.adjacent) return { changed: [], exploded: false };
    const changed = [];
    let exploded = false;
    around.forEach((next) => {
      const result = revealCell(board, columns, next);
      changed.push(...result.changed);
      if (result.exploded) exploded = true;
    });
    return { changed: Array.from(new Set(changed)), exploded };
  }

  function hasWon(board) {
    return Array.isArray(board) && board.length > 0 && board.every((cell) => cell.mine || cell.revealed);
  }

  function returnToGames(host) {
    if (!host || typeof host.navTo !== "function") return false;
    // CR-25: navigate first. Opening the drawer before navTo() let navTo() close it again.
    host.navTo("home?launch=1");
    try {
      const drawer = host.document && host.document.querySelector && host.document.querySelector(".games-wrapper");
      if (drawer && !drawer.classList.contains("settings-shown") && typeof host.toggleGames === "function") host.toggleGames();
    } catch (_) { /* a standalone page may not share the shell DOM */ }
    return true;
  }

  function utcDateStamp(date) {
    const value = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(value.getTime())) throw new TypeError("Invalid date");
    return value.toISOString().slice(0, 10);
  }

  function dailyWordFor(date, words) {
    const pool = words || ANSWER_WORDS;
    if (!pool.length) throw new Error("The daily word list is empty");
    const stamp = utcDateStamp(date);
    const day = Math.floor((Date.parse(`${stamp}T00:00:00.000Z`) - Date.UTC(2026, 0, 1)) / 86400000);
    const stride = 7919;
    return pool[(((day * stride) % pool.length) + pool.length) % pool.length];
  }

  function evaluateGuess(guess, answer) {
    const candidate = String(guess).toLowerCase();
    const target = String(answer).toLowerCase();
    if (candidate.length !== 5 || target.length !== 5) throw new TypeError("Guess and answer must be five letters");
    const result = Array(5).fill("absent");
    const remaining = Object.create(null);
    for (let i = 0; i < 5; i++) {
      if (candidate[i] === target[i]) result[i] = "correct";
      else remaining[target[i]] = (remaining[target[i]] || 0) + 1;
    }
    for (let i = 0; i < 5; i++) {
      if (result[i] !== "correct" && remaining[candidate[i]]) {
        result[i] = "present";
        remaining[candidate[i]]--;
      }
    }
    return result;
  }

  function shareGrid(guesses, answer, date) {
    const stamp = utcDateStamp(date);
    const tried = Array.isArray(guesses) ? guesses.slice(0, 6) : [];
    const wonAt = tried.findIndex((guess) => String(guess).toLowerCase() === String(answer).toLowerCase());
    const score = wonAt >= 0 ? `${wonAt + 1}/6` : tried.length >= 6 ? "X/6" : `${tried.length}/6`;
    const rows = tried.map((guess) => evaluateGuess(guess, answer).map((status) => status === "correct" ? "🟩" : status === "present" ? "🟨" : "⬛").join(""));
    return [`Daily Word ${stamp} ${score}`, ...rows].join("\n");
  }

  const api = { WORDS: ANSWER_WORDS, ANSWER_WORDS, get ALLOWED_GUESSES() { return allowedGuesses; }, setAllowedGuesses, DIFFICULTIES, neighbors, createMinesBoard, floodReveal, revealCell, toggleFlag, chordReveal, hasWon, utcDateStamp, dailyWordFor, evaluateGuess, shareGrid, returnToGames };
  root.GraipSoloGames = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
