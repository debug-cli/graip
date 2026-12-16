(function (root) {
  "use strict";

  const FAVORITES_KEY = "graip_gamesFavorites";
  const FAVORITES_MAX = 500;  // the settings backup keeps at most 500 favorites; more would be dropped on export
  const RECENT_KEY = "graip_gamesRecent";

  function readList(storage, key) {
    try {
      const value = JSON.parse(storage.getItem(key) || "[]");
      return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
    } catch (_) {
      return [];
    }
  }

  function writeList(storage, key, list) {
    try {
      storage.setItem(key, JSON.stringify(list));
      return true;
    } catch (_) {
      return false;
    }
  }

  function logGameLaunch(logger, game) {
    if (!logger || typeof logger.action !== "function") return;
    const rawId = game && typeof game.id === "string" ? game.id : "";
    const safeId = rawId && !/^https?:/i.test(rawId) && !/[/?#]/.test(rawId) ? rawId : "";
    const id = safeId || (game && typeof game.name === "string" ? game.name : "unknown");
    logger.action("games", "launch game", { id });
  }

  function logRecentAdded(logger, id) {
    if (logger && typeof logger.action === "function" && typeof id === "string" && /^[a-z0-9][a-z0-9_-]*$/i.test(id)) logger.action("games", "recent added", { id });
  }

  function openGamePage(workspace, page, fallback) {
    if (workspace && typeof workspace.openPage === "function") workspace.openPage(page);
    else if (typeof fallback === "function") fallback(page);
  }

  function rememberWorkspaceGame(workspace, game) {
    if (!workspace || typeof workspace.rememberGame !== "function" || !game || typeof game.url !== "string") return false;
    if (/^\/pages\/[a-z-]+\.html$/.test(game.url)) return false;
    workspace.rememberGame({ name: game.name, url: game.url });
    return true;
  }

  function gameKeyFor(game) {
    if (!game || typeof game !== "object") return "";
    if (game.pinnedId) return `pinned:${game.pinnedId}`;
    const identity = game.id || game.url || String(game.name || "").trim().toLocaleLowerCase();
    return identity ? `game:${identity}` : "";
  }

  function filterGames(games, query, view, favorites, recent) {
    const normalized = String(query || "").trim().toLocaleLowerCase();
    return games.filter((game) => {
      const name = String(game.name || "").toLocaleLowerCase();
      if (normalized && !name.includes(normalized)) return false;
      if (view === "favorites" && !favorites.includes(game.key)) return false;
      if (view === "recent" && !recent.includes(game.key)) return false;
      return true;
    });
  }

  const logic = { readList, writeList, filterGames, gameKeyFor, logGameLaunch, logRecentAdded, openGamePage, rememberWorkspaceGame };
  root.GraipGamesDrawerLogic = logic;
  if (typeof module !== "undefined" && module.exports) module.exports = logic;
  if (!root.document) return;

  const document = root.document;
  const gamesRoot = document.querySelector(".games-wrapper");
  const input = document.getElementById("games-search");
  const container = document.querySelector(".games-container");
  if (!gamesRoot || !input || !container) return;

  let view = "all";
  let activeQuery = "";
  let initialized = false;
  let containerObserver = null;
  let openObserver = null;
  const pinned = [];
  const tabs = new Map();

  function storage() {
    try { return root.localStorage; } catch (_) { return null; }
  }

  function currentGames() {
    return Array.from(container.querySelectorAll(".game-launch-card")).map((tile) => {
      const heading = tile.querySelector(".app-title-h2");
      return { tile, name: heading ? heading.textContent : "", key: tile.dataset.graipGameKey || "" };
    });
  }

  function gameKey(tile) { return tile.dataset.graipGameKey || ""; }
  function stateList(key) {
    const store = storage();
    return store ? readList(store, key) : [];
  }
  function setStateList(key, values) {
    const store = storage();
    if (!store || !writeList(store, key, values)) {
      if (root.GraipLog && typeof root.GraipLog.warn === "function") root.GraipLog.warn("games", "could not save library preference");
    }
  }
  function logAction(description) {
    if (root.GraipLog && typeof root.GraipLog.action === "function") root.GraipLog.action("games", description);
  }
  function rememberRecent(key) {
    if (!key) return;
    const list = stateList(RECENT_KEY).filter((entry) => entry !== key);
    list.unshift(key);
    setStateList(RECENT_KEY, list.slice(0, 30));
    const tile = currentGames().find((entry) => entry.key === key);
    const pin = pinned.find((entry) => `pinned:${entry.id}` === key);
    const tileNode = tile && tile.tile;
    const recentId = pin ? pin.id : tileNode && tileNode.dataset.graipGameId;
    if (recentId) logRecentAdded(root.GraipLog, recentId);
    const catalog = Array.isArray(root.graipGames) ? root.graipGames : [];
    const tileUrl = tile && tile.tile.dataset.graipGameUrl;
    const game = pin ? { name: pin.name, url: `/pages/${pin.page}.html` }
      : tile ? catalog.find((entry) => entry && (tileUrl ? entry.url === tileUrl : String(entry.name).toLocaleLowerCase() === tile.name.trim().toLocaleLowerCase())) : null;
    if (game) rememberWorkspaceGame(root.GraipWorkspace, game);
  }

  function refresh() {
    const favorites = stateList(FAVORITES_KEY);
    const recent = stateList(RECENT_KEY);
    const games = currentGames();
    const shown = new Set(filterGames(games, activeQuery, view, favorites, recent).map((game) => game.key));
    games.forEach(({ tile, key }) => {
      tile.hidden = !shown.has(key);
      const button = tile.querySelector(".game-favorite-toggle");
      if (button) {
        const saved = favorites.includes(key);
        const pressed = String(saved);
        const label = `${saved ? "Remove" : "Add"} ${button.dataset.gameName} ${saved ? "from" : "to"} favorites`;
        if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
        if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
        const glyph = saved ? "★" : "☆";
        if (button.textContent !== glyph) button.textContent = glyph;
      }
    });
    const placeholder = `Filter ${games.length} games`;
    if (input.placeholder !== placeholder) input.placeholder = placeholder;
    if (input.getAttribute("aria-label") !== placeholder) input.setAttribute("aria-label", placeholder);
    const empty = gamesRoot.querySelector(".games-empty-state");
    if (empty) {
      const nothing = empty.querySelector(".games-empty-message");
      const clear = empty.querySelector("button");
      empty.hidden = shown.size > 0;
      const message = view === "all" && !activeQuery && games.length === 0 ? "No games loaded yet" : `Nothing matches ${activeQuery ? `“${activeQuery}”` : view === "favorites" ? "your favorites" : "your recent games"}`;
      if (nothing && nothing.textContent !== message) nothing.textContent = message;
      if (clear) clear.hidden = !activeQuery;
    }
    const random = gamesRoot.querySelector("[data-games-random]");
    if (random) random.disabled = shown.size === 0;
    const randomNote = gamesRoot.querySelector(".games-random-note");
    if (randomNote) randomNote.hidden = shown.size > 0;
  }

  function addTileFavorite(tile) {
    if (!tile || tile.querySelector(".game-favorite-toggle")) return;
    const name = (tile.querySelector(".app-title-h2") || {}).textContent || "game";
    const key = tile.dataset.graipGameKey;
    if (!key) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "game-favorite-toggle";
    button.dataset.gameName = name;
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-label", `Add ${name} to favorites`);
    button.title = "Toggle favorite";
    button.addEventListener("keydown", (event) => event.stopPropagation());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const list = stateList(FAVORITES_KEY);
      if (!list.includes(key) && list.length >= FAVORITES_MAX) {
        const toast = root.showToast || (root.parent && root.parent.showToast);
        if (typeof toast === "function") toast("error", "Favorites are full (500). Remove one to add another.");
        logAction("favorites full");
        return;
      }
      const next = list.includes(key) ? list.filter((entry) => entry !== key) : [key, ...list];
      setStateList(FAVORITES_KEY, next);
      logAction("toggle game favorite");
      refresh();
    });
    tile.appendChild(button);
  }

  function seedTiles() {
    ensurePinned();  // CR-19: create pinned cards first, so the loop below decorates them too
    container.querySelectorAll(".game-launch-card").forEach((tile) => {
      const heading = tile.querySelector(".app-title-h2");
      if (!heading) return;
      if (!tile.dataset.graipGameName) {
        const label = tile.getAttribute("aria-label") || "";
        const labelName = label.replace(/ details$/, "").replace(/^Open /, "");
        tile.dataset.graipGameName = labelName || heading.textContent.trim();
      }
      const name = tile.dataset.graipGameName;
      if (heading.textContent !== name) heading.textContent = name;
      if (!tile.dataset.graipGameKey) {
        tile.dataset.graipGameKey = gameKeyFor({
          pinnedId: tile.dataset.graipPinned,
          id: tile.dataset.graipGameId,
          url: tile.dataset.graipGameUrl,
          name,
        });
      }
      addTileFavorite(tile);
      const art = tile.querySelector(".bg-img");
      if (art && (art.classList.contains("app-image-missing") || art.dataset.graipMissing === "1")) {
        const initial = (name.trim().charAt(0) || "?").toLocaleUpperCase();
        if (art.textContent !== initial) art.textContent = initial;
        if (art.getAttribute("aria-hidden") !== "true") art.setAttribute("aria-hidden", "true");
      }
    });
    refresh();
  }

  function ensurePinned() {
    pinned.slice().reverse().forEach((entry) => {
      const pinnedUrl = `/pages/${entry.page}.html`;
      const exists = Array.from(container.querySelectorAll(".game-launch-card")).some((tile) =>
        tile.dataset.graipPinned === entry.id || tile.dataset.graipGameUrl === pinnedUrl
      );
      if (exists) return;
      const card = document.createElement("div");
      card.className = "app game-launch-card graip-pinned-game";
      card.dataset.graipPinned = entry.id;
      card.dataset.graipGameKey = `pinned:${entry.id}`;
      card.dataset.graipGameName = entry.name;
      card.setAttribute("role", "button");
      card.setAttribute("tabindex", "0");
      card.setAttribute("aria-label", `Open ${entry.name}`);
      const art = document.createElement("div");
      art.className = "bg-img app-image-missing";
      art.textContent = entry.name.charAt(0).toLocaleUpperCase();
      art.setAttribute("aria-hidden", "true");
      const titleWrap = document.createElement("div");
      titleWrap.className = "app-title-cont";
      const title = document.createElement("h2");
      title.className = "app-title-h2";
      title.textContent = entry.name;
      titleWrap.appendChild(title);
      card.append(art, titleWrap);
      const open = () => {
        logGameLaunch(root.GraipLog, { id: entry.id, name: entry.name });
        openGamePage(root.GraipWorkspace, entry.page, (page) => {
          if (typeof root.toggleGames === "function") root.toggleGames();
          if (typeof root.navTo === "function") root.navTo(page);
        });
      };
      card.addEventListener("click", open);
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          card.click();
        }
      });
      container.prepend(card);
    });
  }

  function buildControls() {
    if (gamesRoot.querySelector(".games-drawer-controls")) return;
    const controls = document.createElement("div");
    controls.className = "games-drawer-controls";
    controls.setAttribute("aria-label", "Game library filters");
    const tabGroup = document.createElement("div");
    tabGroup.className = "games-drawer-tabs";
    tabGroup.setAttribute("role", "tablist");
    tabGroup.setAttribute("aria-label", "Game views");
    tabGroup.setAttribute("aria-orientation", "horizontal");
    container.id = "games-panel";
    container.setAttribute("role", "tabpanel");
    container.tabIndex = 0;
    ["all", "favorites", "recent"].forEach((name) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name === "all" ? "All" : name === "favorites" ? "Favorites" : "Recent";
      button.dataset.gameView = name;
      button.id = `games-tab-${name}`;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-controls", "games-panel");
      button.setAttribute("aria-selected", String(name === view));
      button.tabIndex = name === view ? 0 : -1;
      if (name === view) container.setAttribute("aria-labelledby", button.id);
      button.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const names = Array.from(tabs.keys());
        const delta = event.key === "ArrowRight" ? 1 : -1;
        const next = (names.indexOf(name) + delta + names.length) % names.length;
        tabs.get(names[next]).focus();
        tabs.get(names[next]).click();
      });
      button.addEventListener("click", () => {
        view = name;
        logAction("change game library view");
        tabs.forEach((tab, tabName) => {
          const selected = tabName === view;
          tab.setAttribute("aria-selected", String(selected));
          tab.tabIndex = selected ? 0 : -1;
          if (selected) container.setAttribute("aria-labelledby", tab.id);
        });
        refresh();
      });
      tabs.set(name, button);
      tabGroup.appendChild(button);
    });
    const random = document.createElement("button");
    random.type = "button";
    random.textContent = "Random";
    random.dataset.gamesRandom = "";
    random.addEventListener("click", () => {
      const candidates = currentGames().filter(({ tile }) => !tile.hidden);
      if (!candidates.length) return;
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      logAction("play random game");
      picked.tile.click();
      rememberRecent(picked.key);
    });
    controls.append(tabGroup, random);
    gamesRoot.insertBefore(controls, container);
    const randomNote = document.createElement("p");
    randomNote.className = "games-random-note";
    randomNote.id = "games-random-note";
    randomNote.textContent = "Add favorites or select All to use Random.";
    randomNote.hidden = true;
    random.setAttribute("aria-describedby", randomNote.id);
    gamesRoot.insertBefore(randomNote, container);

    const empty = document.createElement("div");
    empty.className = "games-empty-state";
    empty.hidden = true;
    const message = document.createElement("p");
    message.className = "games-empty-message";
    const clear = document.createElement("button");
    clear.type = "button";
    clear.textContent = "Clear filter";
    clear.addEventListener("click", () => {
      activeQuery = "";
      input.value = "";
      input.focus();
      refresh();
    });
    empty.append(message, clear);
    gamesRoot.appendChild(empty);
  }

  const OBSERVE = { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "data-graip-missing"] };
  let scheduled = false;
  function seedBatched() {
    if (containerObserver) containerObserver.disconnect();
    try { seedTiles(); }
    finally { if (containerObserver && container.isConnected) containerObserver.observe(container, OBSERVE); }
  }
  function observeContainer() {
    if (containerObserver || typeof root.MutationObserver !== "function") return;
    containerObserver = new root.MutationObserver((records) => {
      const relevant = records.some((record) => {
        if (record.type === "attributes") {
          const target = record.target;
          return target.closest && target.closest(".game-launch-card");
        }
        return Array.from(record.addedNodes).concat(Array.from(record.removedNodes)).some((node) => {
          if (node.nodeType !== 1) return false;
          return (node.matches && node.matches(".game-launch-card")) || (node.querySelector && node.querySelector(".game-launch-card"));
        });
      });
      if (relevant && !scheduled) {
        scheduled = true;
        const schedule = typeof root.requestAnimationFrame === "function" ? root.requestAnimationFrame.bind(root) : (callback) => root.setTimeout(callback, 0);
        schedule(() => { scheduled = false; seedBatched(); });
      }
    });
    containerObserver.observe(container, OBSERVE);
  }

  function initialize() {
    if (initialized) return true;
    if (!document.body || !gamesRoot.isConnected || !input.isConnected || !container.isConnected) return false;
    initialized = true;
    if (openObserver) openObserver.disconnect();
    buildControls();
    input.placeholder = "Filter games";
    input.oninput = null;
    input.removeAttribute("oninput");
    input.addEventListener("input", () => {
      activeQuery = input.value;
      refresh();
    });
    // R10-18: recorded in the bubble phase, after the tile has started its launch.
    document.addEventListener("click", (event) => {
      const tile = event.target.closest && event.target.closest(".games-container .game-launch-card");
      if (tile && !event.target.closest(".game-favorite-toggle")) {
        rememberRecent(gameKey(tile));
      }
    }, false);
    observeContainer();
    seedTiles();
    return true;
  }

  function onSlashShortcut(event) {
    const target = event.target;
    const typing = target && (target.matches("input, textarea, select") || target.isContentEditable);
    if (event.defaultPrevented || event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || typing || !gamesRoot.classList.contains("settings-shown")) return;
    event.preventDefault();
    initialize();
    input.focus();
    input.select();
  }
  document.addEventListener("keydown", onSlashShortcut);
  input.addEventListener("focus", initialize, { once: true });
  document.addEventListener("click", (event) => {
    const opener = event.target.closest && event.target.closest('nav a[data-page="games"]');
    if (opener) root.setTimeout(() => {
      if (gamesRoot.classList.contains("settings-shown")) initialize();
    }, 0);
  });

  if (typeof root.MutationObserver === "function") {
    openObserver = new root.MutationObserver(() => {
      if (gamesRoot.classList.contains("settings-shown")) initialize();
    });
    openObserver.observe(gamesRoot, { attributes: true, attributeFilter: ["class"] });
  }

  document.addEventListener("graipGamesReady", () => {
    if (!Array.isArray(root.graipGames)) return;
    pinned.forEach((entry) => {
      if (!root.graipGames.some((game) => game && (game.id === entry.id || String(game.name).toLocaleLowerCase() === entry.name.toLocaleLowerCase()))) {
        root.graipGames.push({ id: entry.id, name: entry.name, url: `/pages/${entry.page}.html` });
      }
    });
  });
  root.GraipGamesDrawer = {
    initialize,
    get pinned() { return pinned.slice(); },
    prependPinnedGames(entries) {
      if (!Array.isArray(entries)) return;
      entries.forEach((entry) => {
        if (!entry || !entry.id || !entry.name || !entry.page || pinned.some((item) => item.id === entry.id)) return;
        pinned.push({ id: String(entry.id), name: String(entry.name), page: String(entry.page) });
      });
      if (initialized) seedBatched();
      const gameCatalog = Array.isArray(root.graipGames) ? root.graipGames : null;
      if (gameCatalog) entries.forEach((entry) => { if (entry && entry.id && entry.name && entry.page && !gameCatalog.some((game) => game && game.id === entry.id)) gameCatalog.push({ id: entry.id, name: entry.name, url: `/pages/${entry.page}.html` }); });
    },
  };
  root.GraipGamesDrawer.prependPinnedGames([
    { id: "solo-minesweeper", name: "Minesweeper", page: "minesweeper" },
    { id: "solo-daily-word", name: "Daily Word", page: "daily-word" },
  ]);
  if (gamesRoot.classList.contains("settings-shown")) initialize();
})(typeof window !== "undefined" ? window : globalThis);
