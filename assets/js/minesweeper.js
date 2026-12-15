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
  let focusedIndex = -1;
  let hoveredIndex = -1;
  const pendingFlags = new Set();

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

  function render(focusIndex) {
    const settings = currentDifficulty();
    const total = settings.rows * settings.columns;
    boardEl.setAttribute("role", "grid");
    boardEl.setAttribute("aria-label", "Minesweeper board");
    boardEl.style.setProperty("--mine-cols", String(settings.columns));
    boardEl.style.gridTemplateColumns = "minmax(0, max-content)";
    let cells = Array.from(boardEl.querySelectorAll(".mine-cell"));
    if (cells.length !== total) {
      boardEl.replaceChildren();
      for (let rowIndex = 0; rowIndex < settings.rows; rowIndex++) {
        const row = document.createElement("div");
        row.className = "mine-row";
        row.setAttribute("role", "row");
        row.style.gridTemplateColumns = `repeat(${settings.columns}, var(--mine-cell-size))`;
        for (let columnIndex = 0; columnIndex < settings.columns; columnIndex++) {
          const index = rowIndex * settings.columns + columnIndex;
          const button = document.createElement("button");
          button.type = "button";
          button.className = "mine-cell";
          button.dataset.index = String(index);
          button.setAttribute("role", "gridcell");
          button.setAttribute("aria-rowindex", String(rowIndex + 1));
          button.setAttribute("aria-colindex", String(columnIndex + 1));
          button.tabIndex = index === 0 ? 0 : -1;
          row.appendChild(button);
        }
        boardEl.appendChild(row);
      }
      cells = Array.from(boardEl.querySelectorAll(".mine-cell"));
    }
    for (let index = 0; index < total; index++) {
      const button = cells[index];
      const cell = board && board[index] ? board[index] : { mine: false, adjacent: 0, revealed: false, flagged: pendingFlags.has(index) };
      const row = Math.floor(index / settings.columns) + 1;
      const column = index % settings.columns + 1;
      button.setAttribute("aria-label", `Row ${row}, column ${column}, ${cell.revealed ? cell.mine ? "mine" : cell.adjacent ? `${cell.adjacent} adjacent mines` : "empty" : cell.flagged ? "flagged" : "covered"}`);
      button.classList.toggle("is-open", !!cell.revealed);
      button.classList.toggle("is-mine", !!(cell.revealed && cell.mine));
      button.classList.toggle("is-flagged", !!(!cell.revealed && cell.flagged));
      button.dataset.number = cell.revealed && cell.adjacent ? String(cell.adjacent) : "";
      button.textContent = cell.revealed ? cell.mine ? "✹" : cell.adjacent ? String(cell.adjacent) : "" : cell.flagged ? "⚑" : "";
      button.disabled = finished;
      button.tabIndex = index === (Number.isInteger(focusIndex) ? focusIndex : focusedIndex >= 0 ? focusedIndex : 0) ? 0 : -1;
    }
    const flags = board ? board.filter((cell) => cell.flagged).length : pendingFlags.size;
    counterEl.textContent = String(settings.mines - flags);
    updateBest();
    if (Number.isInteger(focusIndex) && !finished) {
      const focusTarget = cells[focusIndex];
      if (focusTarget) focusTarget.focus();
    }
  }

  function cellIndex(event) {
    const cell = event.target && event.target.closest ? event.target.closest(".mine-cell") : null;
    return cell && boardEl.contains(cell) ? Number(cell.dataset.index) : -1;
  }
  let pressTimer = null;
  function cancelPress() { if (pressTimer !== null) root.clearTimeout(pressTimer); pressTimer = null; }
  boardEl.addEventListener("focusin", (event) => { focusedIndex = cellIndex(event); });
  boardEl.addEventListener("focusout", (event) => { const index = cellIndex(event); if (focusedIndex === index) focusedIndex = -1; });
  boardEl.addEventListener("pointerover", (event) => { hoveredIndex = cellIndex(event); });
  boardEl.addEventListener("pointerout", (event) => {
    const index = cellIndex(event);
    if (index === hoveredIndex) hoveredIndex = -1;
    const nextCell = event.relatedTarget && event.relatedTarget.closest ? event.relatedTarget.closest(".mine-cell") : null;
    if (index >= 0 && (!nextCell || Number(nextCell.dataset.index) !== index)) cancelPress();
  });
  boardEl.addEventListener("click", (event) => {
    const index = cellIndex(event); if (index < 0) return;
    if (suppressClickIndex === index) { suppressClickIndex = -1; root.clearTimeout(suppressTimer); return; }
    activate(index);
  });
  boardEl.addEventListener("contextmenu", (event) => {
    const index = cellIndex(event); if (index < 0) return;
    event.preventDefault();
    if (suppressClickIndex === index) return;
    flag(index);
  });
  boardEl.addEventListener("pointerdown", (event) => {
    const index = cellIndex(event);
    if (index < 0 || event.pointerType === "mouse" || finished) return;
    cancelPress();
    pressTimer = root.setTimeout(() => {
      pressTimer = null;
      suppressClickIndex = index;
      root.clearTimeout(suppressTimer);
      suppressTimer = root.setTimeout(() => { suppressClickIndex = -1; }, 1000);
      flag(index);
    }, 480);
  });
  ["pointerup", "pointerleave", "pointercancel"].forEach((type) => boardEl.addEventListener(type, cancelPress));
  boardEl.addEventListener("keydown", (event) => {
    const index = cellIndex(event);
    if (index < 0 || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const { rows, columns } = currentDifficulty();
    const cells = boardEl.querySelectorAll(".mine-cell");
    const row = Math.floor(index / columns), column = index % columns;
    const next = event.key === "ArrowUp" ? Math.max(0, row - 1) * columns + column
      : event.key === "ArrowDown" ? Math.min(rows - 1, row + 1) * columns + column
      : event.key === "ArrowLeft" ? row * columns + Math.max(0, column - 1)
      : row * columns + Math.min(columns - 1, column + 1);
    event.preventDefault();
    if (next === index) { cells[index].tabIndex = 0; return; }
    cells[next].tabIndex = 0;
    cells[index].tabIndex = -1;
    cells[next].focus();
  });

  function finish(status, focusIndex) {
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
    render(focusIndex);
  }

  function checkWin() {
    if (logic.hasWon(board)) finish("won");
  }

  function activate(index) {
    if (finished) return;
    if (!board && pendingFlags.has(index)) return;  // CR-24: a flagged square is not revealed by a normal click
    const settings = currentDifficulty();
    if (!board) {
      board = logic.createMinesBoard(settings.rows, settings.columns, settings.mines, index);
      pendingFlags.delete(index);
      pendingFlags.forEach((flaggedIndex) => { board[flaggedIndex].flagged = true; });
      pendingFlags.clear();
      startTimer();
      messageEl.textContent = "Find every safe square.";
    }
    const cell = board[index];
    if (cell.revealed) {
      const result = logic.chordReveal(board, settings.columns, index);
      if (result.exploded) { finish("lost", index); return; }
    } else {
      const result = logic.revealCell(board, settings.columns, index);
      if (result.exploded) { finish("lost", index); return; }
    }
    if (logic.hasWon(board)) { finish("won", index); return; }
    render(index);
  }

  function flag(index) {
    if (finished) return;
    if (!board) {
      if (pendingFlags.has(index)) pendingFlags.delete(index);
      else pendingFlags.add(index);
      logAction("toggle Minesweeper flag");
      render(index);
      return;
    }
    if (!logic.toggleFlag(board, index)) return;
    logAction("toggle Minesweeper flag");
    render(index);
  }

  document.addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() !== "f" || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    const eventCell = target && target.closest ? target.closest(".mine-cell") : null;
    if (target && target.closest && target.closest("input, select, textarea, button") && !eventCell) return;
    const index = eventCell ? Number(eventCell.dataset.index) : hoveredIndex >= 0 ? hoveredIndex : focusedIndex;
    if (!Number.isInteger(index) || index < 0) return;
    event.preventDefault();
    flag(index);
  });

  function newGame() {
    board = null;
    pendingFlags.clear();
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
  const backButton = document.getElementById("mine-back");
  if (backButton) backButton.addEventListener("click", () => {
    try {
      const host = root.top && root.top !== root ? root.top : root.parent;
      if (host && host !== root && logic.returnToGames(host)) return;
    } catch (_) { /* a standalone page falls through to its home link */ }
    root.location.href = "/";
  });

  render();
})(typeof window !== "undefined" ? window : globalThis);
