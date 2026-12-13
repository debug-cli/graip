(function (root) {
  "use strict";
  if (!root.document || !root.GraipSoloGames) return;
  const document = root.document;
  const logic = root.GraipSoloGames;
  const boardEl = document.getElementById("mine-board");
  const difficultyEl = document.getElementById("mine-difficulty");
  const counterEl = document.getElementById("mine-count");
  const timerEl = document.getElementById("mine-timer");
  const bestEl = document.getElementById("mine-best");
  const messageEl = document.getElementById("mine-message");
  const newGameButton = document.getElementById("mine-new-game");
  if (!boardEl || !difficultyEl || !counterEl || !timerEl || !bestEl || !messageEl || !newGameButton) return;

  let board = null;
  let finished = false;
  let startedAt = 0;
  let elapsed = 0;
  let timerId = null;
  let suppressClickIndex = -1;
  let suppressTimer = null;

  function logAction(description) {
    if (root.GraipLog && typeof root.GraipLog.action === "function") root.GraipLog.action("games", description);
  }

  function currentDifficulty() { return logic.DIFFICULTIES[difficultyEl.value] || logic.DIFFICULTIES.beginner; }
  function storageKey() { return `graip_mines_best_${difficultyEl.value}`; }
  function formatTime(value) {
    const minutes = Math.floor(value / 60).toString().padStart(2, "0");
    const seconds = (value % 60).toString().padStart(2, "0");
    return `${minutes}:${seconds}`;
  }
  function readBest() {
    try {
      const value = Number(root.localStorage.getItem(storageKey()));
      return Number.isFinite(value) && value > 0 ? value : null;
    } catch (_) { return null; }
  }
  function updateBest() { const best = readBest(); bestEl.textContent = best ? formatTime(best) : "—"; }

  function stopTimer() {
    if (timerId !== null) root.clearInterval(timerId);
    timerId = null;
  }
  function startTimer() {
    if (startedAt) return;
    startedAt = Date.now();
    timerId = root.setInterval(() => {
      elapsed = Math.floor((Date.now() - startedAt) / 1000);
      timerEl.textContent = formatTime(elapsed);
    }, 250);
  }

  function render() {
    const settings = currentDifficulty();
    const total = settings.rows * settings.columns;
    boardEl.style.gridTemplateColumns = `repeat(${settings.columns}, var(--mine-cell-size))`;
    boardEl.replaceChildren();
    for (let index = 0; index < total; index++) {
      const cell = board && board[index] ? board[index] : { mine: false, adjacent: 0, revealed: false, flagged: false };
      const row = Math.floor(index / settings.columns) + 1;
      const column = index % settings.columns + 1;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "mine-cell";
      button.setAttribute("aria-label", `Row ${row}, column ${column}, ${cell.revealed ? cell.mine ? "mine" : cell.adjacent ? `${cell.adjacent} adjacent mines` : "empty" : cell.flagged ? "flagged" : "covered"}`);
      button.setAttribute("aria-rowindex", String(row));
      button.setAttribute("aria-colindex", String(column));
      if (cell.revealed) {
        button.classList.add("is-open");
        if (cell.mine) { button.classList.add("is-mine"); button.textContent = "✹"; }
        else if (cell.adjacent) { button.dataset.number = String(cell.adjacent); button.textContent = String(cell.adjacent); }
      } else if (cell.flagged) {
        button.classList.add("is-flagged");
        button.textContent = "⚑";
      }
      if (finished) button.disabled = true;
      button.addEventListener("click", () => {
        if (suppressClickIndex === index) {
          suppressClickIndex = -1;
          root.clearTimeout(suppressTimer);
          return;
        }
        activate(index);
      });
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        flag(index);
      });
      button.addEventListener("keydown", (event) => {
        if (event.key.toLowerCase() === "f") {
          event.preventDefault();
          event.stopPropagation();
          flag(index);
        }
      });
      let pressTimer = null;
      button.addEventListener("pointerdown", (event) => {
        if (event.pointerType === "mouse" || finished) return;
        pressTimer = root.setTimeout(() => {
          pressTimer = null;
          suppressClickIndex = index;
          root.clearTimeout(suppressTimer);
          suppressTimer = root.setTimeout(() => { suppressClickIndex = -1; }, 1000);
          flag(index);
        }, 480);
      });
      ["pointerup", "pointerleave", "pointercancel"].forEach((type) => button.addEventListener(type, () => {
        if (pressTimer !== null) root.clearTimeout(pressTimer);
        pressTimer = null;
      }));
      boardEl.appendChild(button);
    }
    const flags = board ? board.filter((cell) => cell.flagged).length : 0;
    counterEl.textContent = String(settings.mines - flags);
    updateBest();
  }

  function finish(status) {
    finished = true;
    if (startedAt) elapsed = Math.floor((Date.now() - startedAt) / 1000);
    timerEl.textContent = formatTime(elapsed);
    stopTimer();
    if (status === "won") {
      const best = readBest();
      if (!best || elapsed < best) {
        try { root.localStorage.setItem(storageKey(), String(Math.max(1, elapsed))); }
        catch (_) { if (root.GraipLog && root.GraipLog.warn) root.GraipLog.warn("games", "could not save Minesweeper best time"); }
        messageEl.textContent = `Board cleared in ${formatTime(elapsed)}. New best!`;
      } else messageEl.textContent = `Board cleared in ${formatTime(elapsed)}.`;
      logAction("win Minesweeper game");
    } else {
      board.forEach((cell) => { if (cell.mine) cell.revealed = true; });
      messageEl.textContent = "A mine! Start a new game to try again.";
      logAction("lose Minesweeper game");
    }
    render();
  }

  function checkWin() {
    if (logic.hasWon(board)) finish("won");
  }

  function activate(index) {
    if (finished) return;
    const settings = currentDifficulty();
    if (!board) {
      board = logic.createMinesBoard(settings.rows, settings.columns, settings.mines, index);
      startTimer();
      messageEl.textContent = "Find every safe square.";
    }
    const cell = board[index];
    if (cell.revealed) {
      const result = logic.chordReveal(board, settings.columns, index);
      if (result.exploded) { finish("lost"); return; }
    } else {
      const result = logic.revealCell(board, settings.columns, index);
      if (result.exploded) { finish("lost"); return; }
    }
    if (logic.hasWon(board)) { finish("won"); return; }
    render();
  }

  function flag(index) {
    if (finished || !board || !logic.toggleFlag(board, index)) return;
    logAction("toggle Minesweeper flag");
    render();
  }

  function newGame() {
    board = null;
    finished = false;
    startedAt = 0;
    elapsed = 0;
    stopTimer();
    timerEl.textContent = "00:00";
    messageEl.textContent = "Choose a square to start.";
    logAction("start Minesweeper game");
    render();
  }

  newGameButton.addEventListener("click", newGame);
  difficultyEl.addEventListener("change", newGame);
  document.getElementById("mine-back").addEventListener("click", () => {
    try {
      if (root.parent && root.parent !== root && typeof root.parent.navTo === "function") {
        root.parent.navTo("home?launch=1");
        root.setTimeout(() => { if (typeof root.parent.toggleGames === "function") root.parent.toggleGames(); }, 0);
        return;
      }
    } catch (_) { /* a standalone page falls through to its home link */ }
    root.location.href = "/";
  });

  render();
})(typeof window !== "undefined" ? window : globalThis);
