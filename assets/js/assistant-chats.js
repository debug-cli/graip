/*
 * O1-16 / O1-17: local assistant chats (new, rename, archive, restore).
 * Stored under graip_assistantChats on this device only.
 *
 * Pure model with no DOM. The caller passes `storage` (localStorage or a stub)
 * and `log`. Every log call uses a neutral label and never carries message text,
 * titles, or replies, so the debug log cannot record what was said.
 */
(function (global) {
  "use strict";

  var KEY = "graip_assistantChats";
  var VERSION = 1;
  var MAX_CHATS = 200;
  var MAX_MESSAGES = 500;
  var MAX_TEXT = 20000;
  // The chat list must fit the Backup export (settings-io.js CHAT_LIST_MAX_BYTES), or Export chats
  // would leave it out. Counted the way the file holds it: the JSON text, escaped once more.
  var MAX_STORE_BYTES = 1800000;
  var MAX_TITLE = 60;
  var MAX_SRC = 2048;
  var IMAGE_HOST = "https://image.pollinations.ai/";
  var DEFAULT_TITLE = "New chat";

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function cleanTitle(value) {
    var text = typeof value === "string" ? value : "";
    text = text.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, MAX_TITLE);
    return text || DEFAULT_TITLE;
  }

  function titleFrom(text) {
    var line = String(text || "").replace(/\s+/g, " ").trim();
    return line.length > 40 ? line.slice(0, 40).trim() + "…" : line || DEFAULT_TITLE;
  }

  function validMessage(message) {
    if (!isObject(message) || (message.role !== "user" && message.role !== "ai")) return null;
    if (message.kind === "image") {
      if (typeof message.src !== "string" || message.src.length > MAX_SRC) return null;
      if (message.src.indexOf(IMAGE_HOST) !== 0) return null;
      return {
        role: message.role,
        kind: "image",
        src: message.src,
        text: typeof message.text === "string" ? message.text.slice(0, 300) : "",
      };
    }
    if (message.kind !== undefined && message.kind !== "text") return null;
    if (typeof message.text !== "string" || message.text.length > MAX_TEXT) return null;
    return { role: message.role, kind: "text", text: message.text };
  }

  /** Accepts a JSON string or an object. Returns a clean state, or null when the shape is wrong. */
  function validate(raw) {
    var data = raw;
    if (typeof raw === "string") {
      try { data = JSON.parse(raw); } catch (_) { return null; }
    }
    if (!isObject(data) || data.v !== VERSION || !Array.isArray(data.chats)) return null;
    if (data.chats.length > MAX_CHATS) return null;

    var ids = new Set();
    var chats = [];
    for (var i = 0; i < data.chats.length; i++) {
      var chat = data.chats[i];
      if (!isObject(chat) || typeof chat.id !== "string" || !/^[a-z0-9]{4,40}$/.test(chat.id)) return null;
      if (ids.has(chat.id)) return null;
      if (!Array.isArray(chat.messages) || chat.messages.length > MAX_MESSAGES) return null;
      var messages = [];
      for (var j = 0; j < chat.messages.length; j++) {
        var clean = validMessage(chat.messages[j]);
        if (!clean) return null;
        messages.push(clean);
      }
      ids.add(chat.id);
      chats.push({
        id: chat.id,
        title: cleanTitle(chat.title),
        archived: chat.archived === true,
        updated: Number.isFinite(chat.updated) ? chat.updated : 0,
        messages: messages,
      });
    }
    var active = typeof data.active === "string" && ids.has(data.active) ? data.active : null;
    return { v: VERSION, active: active, chats: chats };
  }

  function cleanPrompt(prompt) {
    return String(prompt == null ? "" : prompt).trim().slice(0, MAX_TEXT);
  }

  function storedBytes(model) {
    var text = JSON.stringify(JSON.stringify(model));
    if (typeof TextEncoder === "function") return new TextEncoder().encode(text).length;
    return unescape(encodeURIComponent(text)).length;
  }

  function empty() {
    return { v: VERSION, active: null, chats: [] };
  }

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function create(options) {
    var opts = options || {};
    var storage = opts.storage || null;
    var log = typeof opts.log === "function" ? opts.log : function () {};
    var now = typeof opts.now === "function" ? opts.now : function () { return Date.now(); };
    var state = read();
    // Set when a write was refused. The chats then stay in this window, and sync() does not
    // reload storage, which would drop them.
    var unsaved = false;
    // Why the last send or new chat was refused: "limit", "full", "size" or "empty". Null otherwise.
    var lastRefusal = null;

    function read() {
      var raw = null;
      try { raw = storage ? storage.getItem(KEY) : null; } catch (_) { return empty(); }
      if (!raw) return empty();
      return validate(raw) || empty();
    }

    function save() {
      if (!storage) return false;
      try {
        storage.setItem(KEY, JSON.stringify(state));
        unsaved = false;
        return true;
      } catch (_) {
        unsaved = true;  // storage full or blocked: the chat stays for this page only
        return false;
      }
    }

    function fitsStore() {
      return storedBytes(state) <= MAX_STORE_BYTES;
    }

    function find(id) {
      for (var i = 0; i < state.chats.length; i++) if (state.chats[i].id === id) return state.chats[i];
      return null;
    }

    // Apply each change to the record as it is stored now, not to the copy this window loaded.
    // Another window may have added or changed chats since, and saving the stale copy would drop them.
    // This window keeps its own open chat when that chat still exists.
    function sync() {
      if (!storage || unsaved) return;
      var latest = read();
      var active = state.active;
      state = latest;
      if (active && find(active)) state.active = active;
    }

    function newId() {
      return "c" + now().toString(36) + Math.random().toString(36).slice(2, 8);
    }

    // Adds an empty chat and makes it active. Returns null when the list is full or too large.
    // The caller saves. A refusal is also recorded in lastRefusal.
    function startChat() {
      sync();
      if (state.chats.length >= MAX_CHATS) { lastRefusal = "limit"; return null; }
      var chat = { id: newId(), title: DEFAULT_TITLE, archived: false, updated: now(), messages: [] };
      var before = state.active;
      state.chats.push(chat);
      state.active = chat.id;
      if (!fitsStore()) {
        state.chats.pop();
        state.active = before;
        lastRefusal = "size";
        return null;
      }
      return chat;
    }

    var api = {
      /** A deep copy of every chat, so callers cannot change the model directly. */
      snapshot: function () { return copy(state); },

      active: function () {
        var chat = state.active ? find(state.active) : null;
        return chat ? copy(chat) : null;
      },

      activeId: function () { return state.active; },

      /** Chats in the list: archived or not, newest first. */
      list: function (archived) {
        return state.chats
          .filter(function (chat) { return chat.archived === !!archived; })
          .sort(function (a, b) { return b.updated - a.updated; })
          .map(function (chat) { return { id: chat.id, title: chat.title, archived: chat.archived, count: chat.messages.length }; });
      },

      messages: function (id) {
        var chat = find(id);
        return chat ? copy(chat.messages) : [];
      },

      newChat: function () {
        sync();
        var reuse = state.active ? find(state.active) : null;
        if (reuse && !reuse.archived && reuse.messages.length === 0) {
          log("open chat", { reused: true });
          return reuse.id;
        }
        lastRefusal = null;
        var chat = startChat();
        if (!chat) {
          log("new chat", { ok: false, reason: lastRefusal });
          return null;
        }
        save();
        log("new chat", { ok: true });
        return chat.id;
      },

      /** The text a prompt is stored and sent as. Callers send this exact string. */
      normalize: function (prompt) { return cleanPrompt(prompt); },

      /** Why the last send or new chat was refused, or null. */
      refusal: function () { return lastRefusal; },

      select: function (id) {
        sync();
        if (!find(id)) return false;
        state.active = id;
        save();
        log("open chat", {});
        return true;
      },

      rename: function (id, title) {
        sync();
        var chat = find(id);
        var text = typeof title === "string" ? title.replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "";
        if (!chat || !text) return false;
        chat.title = cleanTitle(text);
        save();
        log("rename chat", {});
        return true;
      },

      setArchived: function (id, on) {
        sync();
        var chat = find(id);
        if (!chat) return false;
        chat.archived = !!on;
        if (chat.archived && state.active === id) state.active = null;
        save();
        log(chat.archived ? "archive chat" : "restore chat", {});
        return true;
      },

      /** Records the user's prompt in the active chat (or a new one). Returns the chat id, or null. */
      send: function (prompt, kind) {
        var text = cleanPrompt(prompt);
        lastRefusal = null;
        if (!text) { lastRefusal = "empty"; return null; }
        sync();
        var chat = state.active ? find(state.active) : null;
        if (!chat || chat.archived) {
          chat = startChat();
          if (!chat) { log("send message", { ok: false, reason: lastRefusal }); return null; }
        }
        if (chat.messages.length >= MAX_MESSAGES) {
          lastRefusal = "full";
          log("send message", { ok: false, reason: "chat full" });
          return null;
        }
        var before = { title: chat.title, updated: chat.updated };
        chat.messages.push({ role: "user", kind: "text", text: text });
        if (chat.messages.length === 1) chat.title = titleFrom(text);
        chat.updated = now();
        if (!fitsStore()) {
          chat.messages.pop();
          chat.title = before.title;
          chat.updated = before.updated;
          lastRefusal = "size";
          log("send message", { ok: false, reason: "size" });
          return null;
        }
        save();
        log("send message", { kind: kind === "image" ? "image" : "text" });
        return chat.id;
      },

      /** Stores an assistant reply in the chat it was asked from, even if another chat is open now. */
      reply: function (id, message) {
        sync();
        var chat = find(id);
        var clean = validMessage(Object.assign({}, message, { role: "ai" }));
        if (!chat || !clean || chat.messages.length >= MAX_MESSAGES) return false;
        var previous = chat.updated;
        chat.messages.push(clean);
        chat.updated = now();
        if (!fitsStore()) {
          chat.messages.pop();
          chat.updated = previous;
          return false;
        }
        save();
        log("assistant reply", { kind: clean.kind });
        return true;
      },

      /** Non-empty chats, for the backup panel. */
      count: function () {
        return state.chats.filter(function (chat) { return chat.messages.length > 0; }).length;
      },
    };
    return api;
  }

  global.GraipAssistantChats = {
    KEY: KEY,
    VERSION: VERSION,
    DEFAULT_TITLE: DEFAULT_TITLE,
    validate: validate,
    titleFrom: titleFrom,
    create: create,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
