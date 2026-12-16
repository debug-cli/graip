(function (root) {
  "use strict";
  if (!root.document || !root.GraipSoloGames) return;
  const document = root.document;
  const logic = root.GraipSoloGames;
  const grid = document.getElementById("word-grid");
  const keyboard = document.getElementById("word-keyboard");
  const message = document.getElementById("word-message");
  const shareButton = document.getElementById("word-share");
  const shareOutput = document.getElementById("word-share-result");
  const shareLabel = document.getElementById("word-share-label");
  const shareLegend = document.querySelector(".word-share-legend");
  const dateEl = document.getElementById("word-date");
  const backButton = document.getElementById("word-back");
  if (!grid || !keyboard || !message || !shareButton || !shareOutput || !shareLabel || !dateEl) return;
  const date = logic.utcDateStamp(new Date());
  const answer = logic.dailyWordFor(date);
  const saveKey = `graip_daily_word_${date}`;
  let guesses = [];
  let current = "";
  let completed = false;
  let dictionaryState = "loading";

  function logAction(description) {
    if (root.GraipLog && typeof root.GraipLog.action === "function") root.GraipLog.action("games", description);
  }
  function save() {
    try { root.localStorage.setItem(saveKey, JSON.stringify({ guesses })); }
    catch (_) { if (root.GraipLog && root.GraipLog.warn) root.GraipLog.warn("games", "could not save Daily Word progress"); }
  }
  function cleanupOldProgress() {
    try {
      const cutoff = new Date(); cutoff.setUTCDate(cutoff.getUTCDate() - 30);
      for (let index = root.localStorage.length - 1; index >= 0; index--) {
        const key = root.localStorage.key(index);
        const match = /^graip_daily_word_(\d{4}-\d{2}-\d{2})$/.exec(key || "");
        if (match && match[1] < cutoff.toISOString().slice(0, 10)) root.localStorage.removeItem(key);
      }
    } catch (_) { /* storage may be unavailable */ }
  }
  function restore() {
    try {
      const parsed = JSON.parse(root.localStorage.getItem(saveKey) || "null");
      if (parsed && Array.isArray(parsed.guesses)) {
        guesses = parsed.guesses.map((word) => String(word).toLowerCase()).filter((word) => /^[a-z]{5}$/.test(word)).slice(0, 6);
      }
    } catch (_) { guesses = []; }
    completed = guesses.includes(answer) || guesses.length >= 6;
  }

  function statusForKey(letter) {
    let best = "";
    const rank = { absent: 1, present: 2, correct: 3 };
    guesses.forEach((guess) => logic.evaluateGuess(guess, answer).forEach((status, index) => {
      if (guess[index] === letter && (rank[status] || 0) > (rank[best] || 0)) best = status;
    }));
    return best;
  }

  function renderGrid() {
    grid.replaceChildren();
    for (let row = 0; row < 6; row++) {
      const line = document.createElement("div");
      line.className = "word-row";
      line.setAttribute("role", "group");
      line.setAttribute("aria-label", `Guess ${row + 1}`);
      const guess = guesses[row] || (row === guesses.length && !completed ? current : "");
      const statuses = guesses[row] ? logic.evaluateGuess(guesses[row], answer) : [];
      for (let column = 0; column < 5; column++) {
        const tile = document.createElement("div");
        tile.className = "word-tile";
        const letter = guess[column] || "";
        tile.textContent = letter;
        if (letter) tile.classList.add("is-filled");
        if (statuses[column]) tile.classList.add(`is-${statuses[column]}`);
        tile.setAttribute("aria-label", letter ? `${letter.toUpperCase()}${statuses[column] ? `, ${statuses[column]}` : ""}` : "blank");
        line.appendChild(tile);
      }
      grid.appendChild(line);
    }
  }

  function renderKeyboard() {
    keyboard.dataset.logPrivate = "true";
    keyboard.replaceChildren();
    ["qwertyuiop", "asdfghjkl"].forEach((letters) => {
      const row = document.createElement("div");
      row.className = "word-key-row";
      for (const letter of letters) addKey(row, letter, letter.toUpperCase(), false);
      keyboard.appendChild(row);
    });
    const bottom = document.createElement("div");
    bottom.className = "word-key-row word-key-actions";
    addKey(bottom, "enter", "Enter", true);
    for (const letter of "zxcvbnm") addKey(bottom, letter, letter.toUpperCase(), false);
    addKey(bottom, "backspace", "Backspace", true);
    keyboard.appendChild(bottom);
  }

  function addKey(row, key, label, wide) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "word-key";
    button.textContent = label;
    button.dataset.key = key;
    button.dataset.logLabel = "word key";
    if (wide) button.dataset.wide = "true";
    if (key.length === 1) {
      const status = statusForKey(key);
      if (status) button.classList.add(`is-${status}`);
      button.setAttribute("aria-label", `Letter ${key.toUpperCase()}${status ? `, ${status}` : ""}`);
    } else button.setAttribute("aria-label", key === "enter" ? "Enter guess" : "Delete last letter");
    button.disabled = completed;
    button.addEventListener("click", () => handleKey(key));
    row.appendChild(button);
  }

  function render() {
    renderGrid();
    renderKeyboard();
    shareButton.disabled = guesses.length === 0;
    if (completed) {
      message.textContent = guesses.includes(answer) ? `You got it in ${guesses.indexOf(answer) + 1} of 6.` : `The word was ${answer.toUpperCase()}.`;
      shareButton.disabled = guesses.length === 0;
    }
  }

  function handleKey(key) {
    if (completed) return;
    if (key === "enter") { submitGuess(); return; }
    if (key === "backspace") { current = current.slice(0, -1); renderGrid(); return; }
    if (/^[a-z]$/.test(key) && current.length < 5) { current += key; renderGrid(); }
  }

  function submitGuess() {
    if (completed) return;
    if (dictionaryState === "loading") { message.textContent = "The guess list is still loading. Your current word is saved on screen."; return; }
    const keyboardHadFocus = document.activeElement && document.activeElement.classList.contains("word-key");
    if (current.length !== 5) { message.textContent = "Enter a five-letter word."; return; }
    if (!logic.ALLOWED_GUESSES.includes(current)) { message.textContent = "That word is not in the allowed guess list."; return; }
    guesses.push(current);
    current = "";
    completed = guesses[guesses.length - 1] === answer || guesses.length >= 6;
    save();
    logAction("submit Daily Word guess");
    render();
    if (!completed) {
      message.textContent = "Keep going. The color clues update after each guess.";
      if (keyboardHadFocus) keyboard.querySelector('[data-key="enter"]').focus();
    } else {
      logAction("finish Daily Word puzzle");
      if (keyboardHadFocus) shareButton.focus();
    }
  }

  document.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    const target = event.target;
    if (target && target.closest && target.closest("button, a, input, textarea, select")) {
      if (event.key === "Enter" || event.key === " ") return;
    }
    if (target && target.closest && target.closest("textarea, input")) return;
    if (event.key === "Enter") { event.preventDefault(); handleKey("enter"); }
    else if (event.key === "Backspace") { event.preventDefault(); handleKey("backspace"); }
    else if (/^[a-zA-Z]$/.test(event.key)) handleKey(event.key.toLowerCase());
  });

  shareButton.addEventListener("click", async () => {
    if (!guesses.length) return;
    const result = logic.shareGrid(guesses, answer, date);
    shareOutput.value = result;
    shareOutput.hidden = false;
    shareLabel.hidden = false;
    if (shareLegend) shareLegend.hidden = false;
    try {
      if (!root.navigator || !root.navigator.clipboard || !root.navigator.clipboard.writeText) throw new Error("Clipboard unavailable");
      await root.navigator.clipboard.writeText(result);
      message.textContent = "Result copied. Share your emoji grid!";
      logAction("copy Daily Word result");
    } catch (_) { message.textContent = "Could not copy. Select and copy the result manually."; }
  });

  if (backButton) backButton.addEventListener("click", () => {
    try {
      const host = root.top && root.top !== root ? root.top : root.parent;
      if (host && host !== root && logic.returnToGames(host)) return;
    } catch (_) { /* a standalone page falls through to its home link */ }
    root.location.href = "/";
  });

  dateEl.textContent = `Puzzle for ${date} (UTC)`;
  cleanupOldProgress();
  restore();
  render();
  if (!completed) message.textContent = "Loading the guess list…";
  function dictionaryFailed() {
    dictionaryState = "unavailable";
    if (root.GraipLog && typeof root.GraipLog.warn === "function") root.GraipLog.warn("games", "daily word list unavailable");
    logic.setAllowedGuesses([]);
    if (!completed) message.textContent = "Guess list unavailable. Saved guesses were kept; only built-in answers can be submitted.";
  }
  if (typeof root.fetch !== "function") dictionaryFailed();
  else root.fetch("/assets/json/daily-word-allowed.txt", { cache: "force-cache" })
    .then((response) => { if (!response.ok) throw new Error("Word list unavailable"); return response.text(); })
    .then((text) => {
      const words = text.split(/\r?\n/).filter((line) => !line.trim().startsWith("#")).join(" ").trim().split(/\s+/);
      logic.setAllowedGuesses(words);
      dictionaryState = "ready";
      if (!completed) message.textContent = guesses.length ? "Progress restored. Keep going." : "Type a word, then press Enter.";
    })
    .catch(dictionaryFailed);
})(typeof window !== "undefined" ? window : globalThis);
