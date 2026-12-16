/* Liquid Glass (O1-23, rewritten in R8-01, tuned in R9-06, refraction in R9-07 and R9-08). Written from scratch for this project; no third-party code.
 * The glass is a CSS backdrop blur with a tinted, lit edge (assets/css/liquid-glass.css). Chromium also
 * bends the content behind it with an SVG displacement filter. This module builds one bezel filter per element
 * size (a displacement map drawn in a canvas, with the bend confined to a band along the rim) and points each
 * target at its own filter through --lg-refract. Other browsers keep the blur only.
 * This module decides whether the glass may be on, applies the performance preset and the sliders as CSS
 * variables, logs each change (values only), and tells the Settings controls why they are disabled.
 * High and Balanced run the full glass (live blur and refraction). Low runs the static style: no
 * backdrop-filter and no SVG filter, only translucency, a baked rim and an inner edge sheen.
 * Off under prefers-reduced-transparency (the system "Transparency effects" setting); the reason is shown. */
(function (global) {
  'use strict';

  // The Home search pill, the omnibox, the tab strip, the game bubble, the Settings panel.
  // .browser-controls is a fixed transparent wrapper, so it is not a target.
  const TARGETS = ['#ws-pill', '.searchathome', '.graip-bubble', '#searchbar', '.tabs .tab', '.tabs .newtab', '.settings-container'];
  const PREF_KEY = 'graip_workspace';
  const FILTER_ID = 'graip-lg';        // neutral fallback filter in index.html (no displacement, blur only)
  const DEFS_ID = 'graip-lg-defs';     // the inline svg that holds every filter
  const BEZEL_PREFIX = 'graip-lg-b';   // per-size bezel filters, built at run time
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // Performance presets (R9-06). Low is for Chromebooks and phone-class CPUs: a small blur and no refraction.
  // Balanced is the default (and the Custom starting point). High is the full look. Preset ids are stored; display
  // names live in Settings. Every preset keeps the tint low (mostly clear glass, enough tint for legibility). The
  // Transparency value sets the tint: higher is clearer, lower adds tint (see tintPercent).
  const PRESETS = {
    low: { transparency: 90, blur: 4, refraction: 0 },
    balanced: { transparency: 85, blur: 16, refraction: 60 },
    high: { transparency: 80, blur: 28, refraction: 100 },
  };
  const PRESET_NAMES = ['low', 'balanced', 'high', 'custom'];
  const DEFAULT_PRESET = 'balanced';
  const RANGES = { transparency: [0, 100], blur: [0, 40], refraction: [0, 100] };
  // Storage keys (graip_ prefix, listed in the settings-backup allowlist).
  const KEYS = { preset: 'graip_liquidPreset', transparency: 'graip_liquidTransparency', blur: 'graip_liquidBlur', refraction: 'graip_liquidRefraction' };
  // The refraction bezel (R9-08). The bend runs along the rim in a band whose width follows the element radius.
  // BEZEL_DEPTH is the largest move as a share of the band. BEZEL_POWER eases the move to flat at the band's
  // inner edge. With these values the content never folds over itself (the tests check the map bytes), so nothing tears.
  const BEZEL_MIN = 16;
  const BEZEL_MAX = 40;
  const BEZEL_RADIUS = 1.5;
  const BEZEL_DEPTH = 0.55;
  const BEZEL_POWER = 1.5;

  // Pure: a whole number in range, or the fallback. Non-integers and out-of-range text never pass.
  function clampInt(raw, name, fallback) {
    if (typeof raw !== 'string' || !/^-?\d{1,4}$/.test(raw.trim())) return fallback;
    const range = RANGES[name];
    return Math.min(range[1], Math.max(range[0], Number(raw.trim())));
  }
  // Pure: the tuning from stored text. `read(key)` returns the stored string or null.
  function tuningFrom(read) {
    const stored = typeof read === 'function' ? read(KEYS.preset) : null;
    const preset = PRESET_NAMES.includes(stored) ? stored : DEFAULT_PRESET;
    const base = PRESETS[preset] || PRESETS[DEFAULT_PRESET];
    const get = (name) => clampInt(typeof read === 'function' ? read(KEYS[name]) : null, name, base[name]);
    return { preset, transparency: get('transparency'), blur: get('blur'), refraction: get('refraction') };
  }
  // Pure: the preset whose three values match exactly, or 'custom'.
  function presetFor(t) {
    const hit = Object.keys(PRESETS).find((name) => PRESETS[name].transparency === t.transparency && PRESETS[name].blur === t.blur && PRESETS[name].refraction === t.refraction);
    return hit || 'custom';
  }
  // Pure: CSS tint percentage for a transparency value. 100 (clearest) gives 6%, 0 gives 40%. The presets sit at 9-13%.
  function tintPercent(transparency) { return Math.round(40 - transparency * 0.34); }
  // Pure: a blur declaration the browser accepts. Both spellings are tried, since older Chromium needs the prefix.
  function supportedBy(css) {
    return !!(css && css.supports && (css.supports('backdrop-filter', 'blur(2px)') || css.supports('-webkit-backdrop-filter', 'blur(2px)')));
  }
  // Pure: whether the browser can apply backdrop-filter: url(#filter). Only Chromium-based browsers are asked.
  function refractionSupportedBy(css, userAgent) {
    const chromium = /(Chrome|Chromium|Edg)\//.test(String(userAgent || '')) && !/Firefox\//.test(String(userAgent || ''));
    return chromium && !!(css && css.supports && (css.supports('backdrop-filter', 'url(#' + FILTER_ID + ')') || css.supports('-webkit-backdrop-filter', 'url(#' + FILTER_ID + ')')));
  }
  // Pure: the reason the glass is off, or '' when it can be on.
  function reasonOff(state) {
    if (!state.supported) return 'Liquid Glass needs a browser that can blur the page behind a control (Chrome or Edge).';
    if (state.reducedTransparency) return 'Windows "Transparency effects" is off, so the glass stays solid. Turn it on in Settings > Personalization > Colors.';
    return '';
  }
  // Pure: the reason the tuning controls are disabled, or '' when they can be used.
  function tuningReasonOff(state) {
    if (!state.wanted) return 'Turn on Liquid Glass above to adjust these.';
    const why = reasonOff(state);
    if (why) return why;
    if (state.reducedMotion) return 'Reduce motion is on, so the glass keeps its plain look. Turn it off in Settings to adjust it.';
    return '';
  }
  // Pure: the bend band (px) along the rim: 1.5 times the element radius, kept within 16 to 40 px and within half the short side.
  function bezelBand(radius, w, h) {
    const side = Math.min(Number(w) || 0, Number(h) || 0) / 2;
    const r = Math.max(0, Number(radius) || 0);
    return Math.max(0, Math.round(Math.min(Math.max(BEZEL_MIN, Math.min(BEZEL_MAX, r * BEZEL_RADIUS)), side)));
  }
  // Pure: the largest move in px at full refraction (the High maximum), for a band.
  function bezelDepth(band) { return BEZEL_DEPTH * band; }
  // Pure: how far a point s px inside the rim moves along the inward normal, in px. Zero from the band inward.
  function bezelOffset(s, band) {
    if (!(band > 0) || s >= band) return 0;
    return bezelDepth(band) * Math.pow(1 - Math.max(0, s) / band, BEZEL_POWER);
  }
  // Pure: the feDisplacementMap scale for a refraction value 0-100. The filter moves a pixel by scale * (channel - 0.5)
  // and the bezel channels span [-1, 1] of the depth at half range, so the largest move is scale / 2 px.
  function bezelScale(refraction, band) {
    const strength = Math.min(100, Math.max(0, Number(refraction) || 0)) / 100;
    return Math.round(2 * bezelDepth(band) * strength * 10) / 10;
  }
  // Pure: the RGBA bytes of the displacement map for a w x h element. R holds the x move and G the y move:
  // 127.5 is no move, 0 and 255 the full move along the inward normal. Flat past the band and at the centre.
  function bezelField(w, h, radius, band) {
    const out = new Uint8ClampedArray(w * h * 4);
    if (!(w > 0 && h > 0)) return out;
    const r = Math.min(Math.max(0, Number(radius) || 0), w / 2, h / 2);
    const hx = w / 2;
    const hy = h / 2;
    const bx = hx - r;
    const by = hy - r;
    // Signed distance to the rounded rectangle centred on the origin: negative inside.
    const sdf = (x, y) => {
      const qx = Math.abs(x) - bx;
      const qy = Math.abs(y) - by;
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
    };
    const e = 0.5;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const x = i + 0.5 - hx;
        const y = j + 0.5 - hy;
        const s = Math.max(0, -sdf(x, y));
        let vx = 0;
        let vy = 0;
        if (band > 0 && s < band) {
          const gx = sdf(x + e, y) - sdf(x - e, y);
          const gy = sdf(x, y + e) - sdf(x, y - e);
          const len = Math.hypot(gx, gy) || 1;
          const m = Math.pow(1 - s / band, BEZEL_POWER);
          vx = (-gx / len) * m; // the inward normal is -grad(sdf)
          vy = (-gy / len) * m;
        }
        const k = (j * w + i) * 4;
        out[k] = Math.round(127.5 + 127.5 * vx);
        out[k + 1] = Math.round(127.5 + 127.5 * vy);
        out[k + 2] = 128;
        out[k + 3] = 255;
      }
    }
    return out;
  }

  global.GraipLiquidGlass = {
    supportedBy, refractionSupportedBy, reasonOff, tuningReasonOff, tuningFrom, presetFor, tintPercent,
    bezelBand, bezelDepth, bezelOffset, bezelScale, bezelField,
    TARGETS, PRESETS, PRESET_NAMES, KEYS, RANGES, BEZEL: { MIN: BEZEL_MIN, MAX: BEZEL_MAX, RADIUS: BEZEL_RADIUS, DEPTH: BEZEL_DEPTH, POWER: BEZEL_POWER },
  };

  const doc = global.document;
  if (!doc || !doc.body) return;

  // override: the value passed to apply(); null means read the saved preference.
  const state = {
    override: null, wanted: false, supported: false, reducedTransparency: false, reducedMotion: false,
    on: false, lite: false, refract: false, targets: 0, tuning: null, signature: '',
  };
  // The bezel filters: one per element size and radius, built on demand and dropped when no element uses them.
  const bezel = { filters: new Map(), seq: 0, tracked: new Set(), observer: null, queued: false };

  const supported = () => supportedBy(global.CSS);
  const reducedTransparency = () => !!(global.matchMedia && global.matchMedia('(prefers-reduced-transparency: reduce)').matches);
  const reducedMotion = () => {
    const root = doc.documentElement;
    if (root && root.classList && root.classList.contains('reduce-motion')) return true;
    return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  };
  function wantsOn() {
    try { const prefs = JSON.parse(global.localStorage.getItem(PREF_KEY) || 'null'); return !!(prefs && prefs.liquid === true); }
    catch (_) { return false; }
  }
  function readStored(key) {
    try { return global.localStorage.getItem(key); } catch (_) { return null; }
  }
  function storedTuning() { return tuningFrom(readStored); }

  // A target is shown when it and every ancestor are displayed and not transparent.
  // The browser frame hides by opacity, so the element alone is not enough.
  function shown(el) {
    for (let n = el; n; n = n.parentElement) {
      const cs = global.getComputedStyle ? global.getComputedStyle(n) : null;
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0)) return false;
    }
    return !!(el.getClientRects && el.getClientRects().length);
  }

  function countTargets() {
    const seen = [];
    TARGETS.forEach((sel) => doc.querySelectorAll(sel).forEach((el) => {
      if (!seen.includes(el) && shown(el)) seen.push(el);
    }));
    return seen.length;
  }

  // Remember every target so its size is watched; a resize re-fits its bezel filter.
  function trackTargets() {
    TARGETS.forEach((sel) => {
      const list = doc.querySelectorAll(sel);
      if (!list || typeof list.forEach !== 'function') return;
      list.forEach((el) => {
        if (bezel.tracked.has(el)) return;
        bezel.tracked.add(el);
        if (bezel.observer) bezel.observer.observe(el);
      });
    });
  }

  // Build one bezel filter for a size and radius: the displacement map is drawn in a canvas at the element's size
  // and added to the inline svg. Returns null when the canvas or the defs list is missing (the blur stays).
  function buildBezel(w, h, radius) {
    const host = typeof doc.getElementById === 'function' ? doc.getElementById(DEFS_ID) : null;
    if (!host || !doc.createElementNS || !doc.createElement) return null;
    const list = (typeof host.querySelector === 'function' && host.querySelector('defs')) || host;
    const canvas = doc.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx2d = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx2d || !ctx2d.createImageData || !ctx2d.putImageData || typeof canvas.toDataURL !== 'function') return null;
    const image = ctx2d.createImageData(w, h);
    image.data.set(bezelField(w, h, radius, bezelBand(radius, w, h)));
    ctx2d.putImageData(image, 0, 0);
    const href = canvas.toDataURL('image/png');
    if (typeof href !== 'string' || href.indexOf('data:image/png') !== 0) return null;
    bezel.seq += 1;
    const id = BEZEL_PREFIX + bezel.seq;
    const filter = doc.createElementNS(SVG_NS, 'filter');
    filter.setAttribute('id', id);
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    filter.setAttribute('x', '0');
    filter.setAttribute('y', '0');
    filter.setAttribute('width', '1');
    filter.setAttribute('height', '1');
    const map = doc.createElementNS(SVG_NS, 'feImage');
    map.setAttribute('href', href);
    map.setAttribute('preserveAspectRatio', 'none');
    map.setAttribute('result', 'map');
    const displace = doc.createElementNS(SVG_NS, 'feDisplacementMap');
    displace.setAttribute('in', 'SourceGraphic');
    displace.setAttribute('in2', 'map');
    displace.setAttribute('xChannelSelector', 'R');
    displace.setAttribute('yChannelSelector', 'G');
    displace.setAttribute('scale', '0');
    filter.appendChild(map);
    filter.appendChild(displace);
    list.appendChild(filter);
    return { id, filter, displace };
  }

  // Remove every bezel filter (refraction is off, or the glass is off).
  function dropBezels() {
    bezel.filters.forEach((entry) => {
      if (entry.filter.parentNode) entry.filter.parentNode.removeChild(entry.filter);
    });
    bezel.filters.clear();
  }

  // R10-17: forget targets that are no longer in the document (also when refraction is off).
  function pruneTargets() {
    bezel.tracked.forEach((el) => {
      if (el.isConnected === false) {
        bezel.tracked.delete(el);
        if (bezel.observer && bezel.observer.unobserve) bezel.observer.unobserve(el);
      }
    });
  }

  function clearBezelVar(el) {
    if (el && el.style && typeof el.style.removeProperty === 'function') el.style.removeProperty('--lg-refract');
  }

  // Point every tracked target at the filter for its size and set the strength. Returns false when a filter
  // could not be built, so the caller falls back to the blur.
  function fitBezels() {
    const used = new Set();
    let ok = true;
    bezel.tracked.forEach((el) => {
      if (el.isConnected === false) {
        bezel.tracked.delete(el);
        if (bezel.observer && bezel.observer.unobserve) bezel.observer.unobserve(el);
        return;
      }
      const w = Math.round(el.offsetWidth || 0);
      const h = Math.round(el.offsetHeight || 0);
      if (!w || !h) { clearBezelVar(el); return; }
      const cs = global.getComputedStyle ? global.getComputedStyle(el) : null;
      const radius = Math.round(parseFloat(cs && cs.borderTopLeftRadius) || 0);
      const key = w + 'x' + h + 'r' + radius;
      let entry = bezel.filters.get(key);
      if (!entry) {
        entry = buildBezel(w, h, radius);
        if (!entry) { ok = false; clearBezelVar(el); return; }
        bezel.filters.set(key, entry);
      }
      used.add(key);
      entry.displace.setAttribute('scale', String(bezelScale(state.tuning.refraction, bezelBand(radius, w, h))));
      el.style.setProperty('--lg-refract', 'url("#' + entry.id + '")');
    });
    bezel.filters.forEach((entry, key) => {
      if (used.has(key)) return;
      if (entry.filter.parentNode) entry.filter.parentNode.removeChild(entry.filter);
      bezel.filters.delete(key);
    });
    return ok;
  }

  // Log the decision once per change, so the debug log shows why the glass is or is not visible.
  function logDecision(targets) {
    const signature = [state.wanted, state.supported, state.reducedTransparency, state.on, targets].join('|');
    if (signature === state.signature) return;
    state.signature = signature;
    if (global.GraipLog && typeof global.GraipLog.info === 'function') {
      global.GraipLog.info('display', 'liquid glass decision', {
        wanted: state.wanted, supported: state.supported, reducedTransparency: state.reducedTransparency,
        on: state.on, targets,
      });
    }
  }

  // Push the tuning into CSS variables and the classes.
  function applyTuning() {
    const t = state.tuning;
    const root = doc.documentElement;
    if (root && root.style && root.style.setProperty) {
      root.style.setProperty('--lg-blur', t.blur + 'px');
      root.style.setProperty('--lg-tint', tintPercent(t.transparency) + '%');
    }
    if (root && root.classList) {
      root.classList.toggle('ws-liquid-lite', state.lite);
      root.classList.toggle('ws-liquid-refract', state.refract);
    }
  }

  function refresh() {
    state.wanted = state.override === null ? wantsOn() : state.override;
    state.supported = supported();
    state.reducedTransparency = reducedTransparency();
    state.reducedMotion = reducedMotion();
    state.on = state.wanted && state.supported && !state.reducedTransparency;
    state.tuning = storedTuning();
    // Low is the static style: no live blur and no refraction, only translucency and baked edges.
    state.lite = state.tuning.preset === 'low';
    const capable = state.on && refractionSupportedBy(global.CSS, global.navigator && global.navigator.userAgent)
      && !!(typeof doc.getElementById === 'function' && doc.getElementById(DEFS_ID));
    state.refract = !!(capable && state.tuning.refraction > 0 && !state.lite);
    doc.documentElement.classList.toggle('ws-liquid', state.on);
    const targets = state.on ? countTargets() : 0;
    state.targets = targets;
    if (state.on) trackTargets();
    if (state.refract && !fitBezels()) state.refract = false;
    if (!state.refract) {
      pruneTargets();
      bezel.tracked.forEach(clearBezelVar);
      dropBezels();
    }
    applyTuning();
    logDecision(targets);
    return state.on;
  }

  // The reason shown under the Settings toggle; '' when the glass is on or allowed.
  function reason() {
    return reasonOff({ supported: supported(), reducedTransparency: reducedTransparency() });
  }
  // The reason the tuning controls are disabled; '' when they can be used.
  function tuningReason() {
    return tuningReasonOff({
      wanted: state.override === null ? wantsOn() : state.override,
      supported: supported(), reducedTransparency: reducedTransparency(), reducedMotion: reducedMotion(),
    });
  }

  function apply(enabled) {
    state.override = !!enabled;
    return refresh();
  }

  // Write one tuning value (R9-06). A preset writes all three values; a slider writes one value and marks
  // the preset Custom when the result matches no preset. Logs the values only, never storage contents.
  function setTuning(name, value) {
    const storage = global.localStorage;
    const write = (key, text) => { try { storage.setItem(key, text); } catch (_) { /* storage full or blocked */ } };
    if (name === 'preset') {
      if (!PRESETS[value]) return false;
      write(KEYS.preset, value);
      ['transparency', 'blur', 'refraction'].forEach((k) => write(KEYS[k], String(PRESETS[value][k])));
      if (global.GraipLog && global.GraipLog.info) global.GraipLog.info('display', 'liquid glass preset', { preset: value });
    } else if (RANGES[name]) {
      const number = clampInt(String(value), name, NaN);
      if (Number.isNaN(number)) return false;
      write(KEYS[name], String(number));
      const next = storedTuning();
      next[name] = number;
      write(KEYS.preset, presetFor(next));
      if (global.GraipLog && global.GraipLog.info) global.GraipLog.info('display', 'liquid glass setting', { name, value: number });
    } else {
      return false;
    }
    refresh();
    return true;
  }

  // Layout and visibility changes re-check the targets. Opacity transitions (browser frame) matter too.
  let resizeTimer = 0;
  global.addEventListener('resize', () => {
    global.clearTimeout(resizeTimer);
    resizeTimer = global.setTimeout(refresh, 150);
  });
  doc.addEventListener('transitionend', (e) => { if (e && e.propertyName === 'opacity') refresh(); });
  if (global.matchMedia) {
    const query = global.matchMedia('(prefers-reduced-transparency: reduce)');
    if (query && query.addEventListener) query.addEventListener('change', refresh);
    const motion = global.matchMedia('(prefers-reduced-motion: reduce)');
    if (motion && motion.addEventListener) motion.addEventListener('change', refresh);
  }
  // A target that changes size (a panel opening, a window resize) gets a bezel for its new size, once per frame at most.
  function scheduleRefresh() {
    if (bezel.queued) return;
    bezel.queued = true;
    const run = () => { bezel.queued = false; refresh(); };
    if (typeof global.requestAnimationFrame === 'function') global.requestAnimationFrame(run);
    else global.setTimeout(run, 0);
  }
  if (typeof global.ResizeObserver === 'function') bezel.observer = new global.ResizeObserver(() => scheduleRefresh());

  global.GraipLiquid = {
    supported, apply, refresh, reason, state,
    tuning: () => storedTuning(),
    tuningReason,
    adjustable: () => tuningReason() === '',
    setTuning,
    presets: () => PRESETS,
  };
  refresh();
})(typeof window !== 'undefined' ? window : globalThis);
