/* Liquid Glass (O1-23, rewritten in R8-01, tuned in R9-06, refraction in R9-07). Written from scratch for this project; no third-party code.
 * The glass is a CSS backdrop blur with a tinted, lit edge (assets/css/liquid-glass.css). Chromium also
 * bends the content behind it with an SVG displacement filter (inline <svg id="graip-lg-defs"> in index.html),
 * applied through backdrop-filter: url(#graip-lg). Other browsers keep the blur only.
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
  const FILTER_ID = 'graip-lg';
  const DISPLACE_ID = 'graip-lg-displace';

  // Performance presets (R9-06). Low is for Chromebooks and phone-class CPUs: a small blur and no refraction.
  // Balanced is the default. High is the full look. Preset ids are stored; display names live in Settings.
  const PRESETS = {
    low: { transparency: 30, blur: 4, refraction: 0 },
    balanced: { transparency: 50, blur: 16, refraction: 60 },
    high: { transparency: 70, blur: 28, refraction: 100 },
  };
  const PRESET_NAMES = ['low', 'balanced', 'high', 'custom'];
  const DEFAULT_PRESET = 'balanced';
  const RANGES = { transparency: [0, 100], blur: [0, 40], refraction: [0, 100] };
  // Storage keys (graip_ prefix, listed in the settings-backup allowlist).
  const KEYS = { preset: 'graip_liquidPreset', transparency: 'graip_liquidTransparency', blur: 'graip_liquidBlur', refraction: 'graip_liquidRefraction' };
  // The Low preset uses the static style (no backdrop-filter, no SVG filter): see liquid-glass.css.
  // The displacement scale per point of refraction strength (feDisplacementMap scale is in pixels).
  const REFRACTION_SCALE = 0.6;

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
  // Pure: CSS tint percentage for a transparency value (more transparency, lighter tint).
  function tintPercent(transparency) { return Math.round(44 - transparency * 0.3); }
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

  global.GraipLiquidGlass = {
    supportedBy, refractionSupportedBy, reasonOff, tuningReasonOff, tuningFrom, presetFor, tintPercent,
    TARGETS, PRESETS, PRESET_NAMES, KEYS, RANGES, REFRACTION_SCALE,
  };

  const doc = global.document;
  if (!doc || !doc.body) return;

  // override: the value passed to apply(); null means read the saved preference.
  const state = {
    override: null, wanted: false, supported: false, reducedTransparency: false, reducedMotion: false,
    on: false, lite: false, refract: false, targets: 0, tuning: null, signature: '',
  };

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

  // Push the tuning into CSS variables, the classes and the displacement filter.
  function applyTuning() {
    const t = state.tuning;
    const root = doc.documentElement;
    if (root && root.style && root.style.setProperty) {
      root.style.setProperty('--lg-blur', t.blur + 'px');
      root.style.setProperty('--lg-tint', tintPercent(t.transparency) + '%');
    }
    const displace = typeof doc.getElementById === 'function' ? doc.getElementById(DISPLACE_ID) : null;
    if (displace && displace.setAttribute) displace.setAttribute('scale', String(Math.round(t.refraction * REFRACTION_SCALE)));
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
      && !!(typeof doc.getElementById === 'function' && doc.getElementById(DISPLACE_ID));
    state.refract = !!(capable && state.tuning.refraction > 0 && !state.lite);
    doc.documentElement.classList.toggle('ws-liquid', state.on);
    const targets = state.on ? countTargets() : 0;
    state.targets = targets;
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
