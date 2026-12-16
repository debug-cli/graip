(function (root) {
  "use strict";

  const encoder = () => new TextEncoder();

  function base64Encode(value) {
    const bytes = encoder().encode(String(value));
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  function base64Decode(value) {
    const binary = atob(String(value).replace(/\s+/g, ""));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  }

  function randomIndex(max, cryptoObject) {
    if (!cryptoObject || typeof cryptoObject.getRandomValues !== "function") throw new Error("Secure randomness is unavailable");
    const range = 0x100000000;
    const cutoff = range - (range % max);
    const value = new Uint32Array(1);
    do { cryptoObject.getRandomValues(value); } while (value[0] >= cutoff);
    return value[0] % max;
  }

  function generatePassword(length, options, cryptoObject) {
    const parsedLength = Number(length);
    const size = Math.max(4, Math.min(128, Number.isFinite(parsedLength) ? Math.floor(parsedLength) : 16));
    const sets = [];
    if (options.lower !== false) sets.push("abcdefghijklmnopqrstuvwxyz");
    if (options.upper) sets.push("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    if (options.numbers) sets.push("0123456789");
    if (options.symbols) sets.push("!@#$%^&*()-_=+[]{};:,.?/");
    if (!sets.length) throw new Error("Choose at least one character set");
    const all = sets.join("");
    const chars = [];
    // Seed one character from each selected class, then shuffle to avoid a weak prefix pattern.
    sets.slice(0, size).forEach((set) => chars.push(set[randomIndex(set.length, cryptoObject)]));
    while (chars.length < size) chars.push(all[randomIndex(all.length, cryptoObject)]);
    for (let i = chars.length - 1; i > 0; i--) {
      const j = randomIndex(i + 1, cryptoObject);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join("");
  }

  function md5(input) {
    const bytes = encoder().encode(String(input));
    const bitLength = bytes.length * 8;
    const paddedLength = (((bytes.length + 8) >>> 6) + 1) * 64;
    const data = new Uint8Array(paddedLength);
    data.set(bytes);
    data[bytes.length] = 0x80;
    const view = new DataView(data.buffer);
    view.setUint32(paddedLength - 8, bitLength >>> 0, true);
    view.setUint32(paddedLength - 4, Math.floor(bitLength / 0x100000000), true);

    const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    const constants = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);
    let a0 = 0x67452301;
    let b0 = 0xefcdab89;
    let c0 = 0x98badcfe;
    let d0 = 0x10325476;
    const rotate = (value, amount) => (value << amount) | (value >>> (32 - amount));

    for (let offset = 0; offset < data.length; offset += 64) {
      let a = a0, b = b0, c = c0, d = d0;
      const words = Array.from({ length: 16 }, (_, i) => view.getUint32(offset + i * 4, true));
      for (let i = 0; i < 64; i++) {
        let f, g, shiftGroup;
        if (i < 16) { f = (b & c) | (~b & d); g = i; shiftGroup = 0; }
        else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; shiftGroup = 4; }
        else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; shiftGroup = 8; }
        else { f = c ^ (b | ~d); g = (7 * i) % 16; shiftGroup = 12; }
        const sum = (a + f + constants[i] + words[g]) | 0;
        const rotated = rotate(sum, shifts[shiftGroup + (i % 4)]);
        [a, d, c, b] = [d, c, b, (b + rotated) | 0];
      }
      a0 = (a0 + a) | 0;
      b0 = (b0 + b) | 0;
      c0 = (c0 + c) | 0;
      d0 = (d0 + d) | 0;
    }
    return [a0, b0, c0, d0].map((word) => [0, 8, 16, 24].map((shift) => ((word >>> shift) & 255).toString(16).padStart(2, "0")).join("")).join("");
  }

  function createRequestGate() {
    let latest = 0;
    return { next() { return ++latest; }, isCurrent(request) { return request === latest; } };
  }

  function logToolRun(logger, id, error) {
    if (!logger) return;
    if (error) {
      if (typeof logger.warn === "function") logger.warn("tools", `${id} failed`);
    } else if (typeof logger.action === "function") logger.action("tools", `run ${id}`);
  }

  async function hash(value, algorithm, cryptoObject) {
    const name = String(algorithm).toUpperCase();
    if (name === "MD5") return md5(value);
    if (!["SHA-1", "SHA-256"].includes(name)) throw new Error("Unsupported hash algorithm");
    const provider = cryptoObject || (root.crypto && root.crypto.subtle ? root.crypto : null);
    if (!provider || !provider.subtle) throw new Error("Web Crypto is unavailable in this context");
    const digest = await provider.subtle.digest(name, encoder().encode(String(value)));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function uuidV4(cryptoObject) {
    if (!cryptoObject || typeof cryptoObject.getRandomValues !== "function") throw new Error("Secure randomness is unavailable");
    const bytes = new Uint8Array(16);
    cryptoObject.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function formatJson(value) {
    const source = String(value);
    let inString = false, escaped = false;
    for (let index = 0; index < source.length; index++) {
      const char = source[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') { inString = true; continue; }
      if (char === "-" || /[0-9]/.test(char)) {
        const match = source.slice(index).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
        if (match) {
          const number = Number(match[0]);
          if (!Number.isFinite(number) || Math.abs(number) > Number.MAX_SAFE_INTEGER) {
            throw new Error("JSON contains a number outside JavaScript's safe range; formatting could change its value.");
          }
          index += match[0].length - 1;
        }
      }
    }
    const numberTokens = (text) => {
      const tokens = [];
      let string = false, escapedString = false;
      for (let index = 0; index < text.length; index++) {
        const char = text[index];
        if (string) {
          if (escapedString) escapedString = false;
          else if (char === "\\") escapedString = true;
          else if (char === '"') string = false;
          continue;
        }
        if (char === '"') { string = true; continue; }
        if (char === "-" || /[0-9]/.test(char)) {
          const match = text.slice(index).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
          if (match) { tokens.push(match[0]); index += match[0].length - 1; }
        }
      }
      return tokens;
    };
    const formatted = JSON.stringify(JSON.parse(source), null, 2);
    const sameNumbers = (a, b) => {
      if (a.length !== b.length) return false;
      const x = [...a].sort(), y = [...b].sort();
      return x.every((token, index) => token === y[index]);
    };
    if (!sameNumbers(numberTokens(source), numberTokens(formatted))) {
      throw new Error("JSON number formatting would change a number token; formatting was stopped to preserve it.");
    }
    return formatted;
  }

  function urlEncode(value) { return encodeURIComponent(String(value)); }
  function urlDecode(value) { return decodeURIComponent(String(value)); }

  function colorConvert(value) {
    const input = String(value).trim();
    let r, g, b, alpha = 1, hasAlpha = false;
    const hex = input.match(/^#?([\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i);
    const rgb = input.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+%?)\s*)?\)$/i);
    const hsl = input.match(/^hsla?\(\s*([\d.-]+)(?:deg)?\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%(?:\s*,\s*([\d.]+%?)\s*)?\)$/i);
    const setAlpha = (raw) => {
      if (raw === undefined) return;
      hasAlpha = true;
      alpha = raw.endsWith("%") ? Number(raw.slice(0, -1)) / 100 : Number(raw);
      if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) throw new Error("Alpha must be between 0 and 1 (or 0% and 100%)");
    };
    if (hex) {
      let digits = hex[1];
      if (digits.length === 3 || digits.length === 4) digits = digits.split("").map((digit) => digit + digit).join("");
      hasAlpha = digits.length === 8;
      [r, g, b] = digits.slice(0, 6).match(/.{2}/g).map((part) => parseInt(part, 16));
      if (hasAlpha) alpha = parseInt(digits.slice(6, 8), 16) / 255;
    } else if (rgb) {
      [r, g, b] = rgb.slice(1, 4).map(Number);
      if ([r, g, b].some((channel) => !Number.isFinite(channel) || channel < 0 || channel > 255)) throw new Error("RGB channels must be between 0 and 255");
      setAlpha(rgb[4]);
    } else if (hsl) {
      const rawHue = Number(hsl[1]);
      const hue = ((rawHue % 360) + 360) % 360 / 360;
      const sat = Number(hsl[2]) / 100;
      const light = Number(hsl[3]) / 100;
      if (![rawHue, sat, light].every(Number.isFinite) || sat < 0 || sat > 1 || light < 0 || light > 1) throw new Error("HSL hue and percentages must be valid; saturation and lightness must be 0–100");
      setAlpha(hsl[4]);
      if (sat === 0) r = g = b = Math.round(light * 255);
      else {
        const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
        const p = 2 * light - q;
        const hueToRgb = (t) => {
          if (t < 0) t += 1;
          if (t > 1) t -= 1;
          if (t < 1 / 6) return p + (q - p) * 6 * t;
          if (t < 1 / 2) return q;
          if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
          return p;
        };
        r = Math.round(hueToRgb(hue + 1 / 3) * 255);
        g = Math.round(hueToRgb(hue) * 255);
        b = Math.round(hueToRgb(hue - 1 / 3) * 255);
      }
    } else throw new Error("Enter a HEX, RGB, or HSL color");

    const channels = [r, g, b].map((channel) => Math.round(channel));
    if (channels.some((channel) => !Number.isFinite(channel) || channel < 0 || channel > 255)) throw new Error("Color channels must be finite values between 0 and 255");
    const alphaText = Number(alpha.toFixed(3)).toString();
    const hexOut = `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("").toUpperCase()}${hasAlpha ? Math.round(alpha * 255).toString(16).padStart(2, "0").toUpperCase() : ""}`;
    const max = Math.max(...channels) / 255;
    const min = Math.min(...channels) / 255;
    const delta = max - min;
    const light = (max + min) / 2;
    let hue = 0, sat = 0;
    if (delta) {
      sat = delta / (1 - Math.abs(2 * light - 1));
      if (max === channels[0] / 255) hue = ((channels[1] - channels[2]) / 255 / delta) % 6;
      else if (max === channels[1] / 255) hue = (channels[2] - channels[0]) / 255 / delta + 2;
      else hue = (channels[0] - channels[1]) / 255 / delta + 4;
      hue = Math.round(hue * 60);
      if (hue < 0) hue += 360;
    }
    const rgbText = hasAlpha ? `rgba(${channels.join(", ")}, ${alphaText})` : `rgb(${channels.join(", ")})`;
    const hslText = hasAlpha ? `hsla(${hue}, ${Math.round(sat * 100)}%, ${Math.round(light * 100)}%, ${alphaText})` : `hsl(${hue}, ${Math.round(sat * 100)}%, ${Math.round(light * 100)}%)`;
    return { hex: hexOut, rgb: rgbText, hsl: hslText };
  }

  const LOREM = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.";
  function loremIpsum(count) {
    const words = LOREM.replace(/[.,]/g, "").split(/\s+/);
    const parsedCount = Number(count);
    const amount = Math.max(1, Math.min(500, Number.isFinite(parsedCount) ? Math.floor(parsedCount) : 50));
    return Array.from({ length: amount }, (_, index) => words[index % words.length]).join(" ") + ".";
  }

  const logic = { base64Encode, base64Decode, generatePassword, md5, hash, createRequestGate, logToolRun, uuidV4, formatJson, urlEncode, urlDecode, colorConvert, loremIpsum };
  root.GraipTools = logic;
  if (typeof module !== "undefined" && module.exports) module.exports = logic;

  if (!root.document) return;
  const document = root.document;
  const toolGrid = document.querySelector(".tools-grid");
  const toast = document.querySelector(".tools-toast");
  if (!toolGrid || !toast) return;

  let toastTimer;
  function showToast(message, isError) {
    toast.textContent = message;
    toast.classList.toggle("is-error", Boolean(isError));
    toast.classList.add("is-visible");
    root.clearTimeout(toastTimer);
    toastTimer = root.setTimeout(() => toast.classList.remove("is-visible"), 2200);
  }

  function logWarning(message) {
    if (root.GraipLog && typeof root.GraipLog.warn === "function") root.GraipLog.warn("tools", message);
  }

  async function copy(value) {
    try {
      if (!root.navigator || !root.navigator.clipboard || !root.navigator.clipboard.writeText) throw new Error("Clipboard permission unavailable");
      await root.navigator.clipboard.writeText(value);
      showToast("Copied to clipboard");
    } catch (_) {
      logWarning("clipboard copy failed");
      showToast("Could not copy. Select and copy the result.", true);
    }
  }

  document.querySelectorAll("[data-tool-category]").forEach((button) => {
    button.addEventListener("click", () => {
      const category = button.dataset.toolCategory;
      document.querySelectorAll("[data-tool-category]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
      toolGrid.querySelectorAll("[data-category]").forEach((card) => {
        card.hidden = category !== "all" && card.dataset.category !== category;
      });
    });
  });

  document.querySelectorAll("[data-copy]").forEach((button) => {
    button.addEventListener("click", () => {
      const output = document.getElementById(button.dataset.copy);
      if (output && output.value) copy(output.value);
      else { logWarning("copy with nothing to copy"); showToast("There is nothing to copy yet", true); }
    });
  });

  function value(id) { return document.getElementById(id).value; }
  function output(id, text) { document.getElementById(id).value = text; }
  function run(id, operation) {
    const button = document.querySelector(`[data-run="${id}"]`);
    if (!button) return;
    button.addEventListener("click", async () => {
      try {
        await operation();
        logToolRun(root.GraipLog, id);
      } catch (error) {
        logToolRun(root.GraipLog, id, error);
        showToast(error.message || "Could not complete this action", true);
      }
    });
  }

  const makePassword = () => output("password-output", generatePassword(value("password-length"), {
    lower: document.getElementById("password-lower").checked,
    upper: document.getElementById("password-upper").checked,
    numbers: document.getElementById("password-numbers").checked,
    symbols: document.getElementById("password-symbols").checked,
  }, root.crypto));
  run("password", makePassword);
  // O1-41: a password is ready as soon as the page opens; Regenerate makes a new one.
  try { makePassword(); } catch (error) { logWarning("password not ready at startup"); /* the Regenerate button reports any error */ }
  // O1-41: the length slider and the number box stay in step.
  const lengthBox = document.getElementById("password-length");
  const lengthRange = document.getElementById("password-length-range");
  if (lengthBox && lengthRange) {
    lengthRange.addEventListener("input", () => { lengthBox.value = lengthRange.value; });
    lengthBox.addEventListener("input", () => { lengthRange.value = lengthBox.value; });
  }
  run("base64-encode", () => output("base64-output", base64Encode(value("base64-input"))));
  run("base64-decode", () => output("base64-output", base64Decode(value("base64-input"))));
  const hashRequests = createRequestGate();
  run("hash", async () => {
    const request = hashRequests.next();
    const input = value("hash-input");
    const algorithm = value("hash-algorithm");
    const digest = await hash(input, algorithm, root.crypto);
    if (hashRequests.isCurrent(request)) output("hash-output", digest);
  });
  run("uuid", () => output("uuid-output", uuidV4(root.crypto)));
  run("json", () => output("json-output", formatJson(value("json-input"))));
  run("url-encode", () => output("url-output", urlEncode(value("url-input"))));
  run("url-decode", () => output("url-output", urlDecode(value("url-input"))));
  run("color", () => {
    // O1-44: the swatch stays hidden until the input is a valid color.
    const preview = document.querySelector(".color-preview");
    if (preview) preview.hidden = true;
    const converted = colorConvert(value("color-input"));
    output("color-hex", converted.hex);
    output("color-rgb", converted.rgb);
    output("color-hsl", converted.hsl);
    if (preview) {
      preview.style.backgroundColor = converted.hex;
      preview.hidden = false;
    }
  });
  run("lorem", () => output("lorem-output", loremIpsum(value("lorem-count"))));
})(typeof window !== "undefined" ? window : globalThis);
