/* Liquid Glass (O1-23, rewritten in R8-01). Written from scratch for this project; no third-party code.
 * The glass is a CSS backdrop blur with a tinted, lit edge (assets/css/liquid-glass.css). An earlier
 * version drew the refraction with an SVG url() filter per element; Chrome on Windows accepted the
 * declaration but drew nothing, so the owner saw no effect. This module now only decides whether
 * the glass is allowed, logs that decision, and tells the Settings toggle why it is off.
 * Off under prefers-reduced-transparency (the system "Transparency effects" setting); the reason is shown. */
(function (global) {
  'use strict';

  // The Home search pill, the omnibox, the tab strip, the game bubble, the Settings panel (R9-02).
  // .browser-controls is a fixed transparent wrapper, so it is not a target.
  const TARGETS = ['#ws-pill', '.searchathome', '.graip-bubble', '#searchbar', '.tabs .tab', '.tabs .newtab', '.settings-container'];
  const PREF_KEY = 'graip_workspace';

  // Pure: a blur declaration the browser accepts. Both spellings are tried, since older Chromium needs the prefix.
  function supportedBy(css) {
    return !!(css && css.supports && (css.supports('backdrop-filter', 'blur(2px)') || css.supports('-webkit-backdrop-filter', 'blur(2px)')));
  }
  // Pure: the reason the glass is off, or '' when it can be on.
  function reasonOff(state) {
    if (!state.supported) return 'Liquid Glass needs a browser that can blur the page behind a control (Chrome or Edge).';
    if (state.reducedTransparency) return 'Windows "Transparency effects" is off, so the glass stays solid. Turn it on in Settings > Personalization > Colors.';
    return '';
  }

  global.GraipLiquidGlass = { supportedBy, reasonOff, TARGETS };

  const doc = global.document;
  if (!doc || !doc.body) return;

  // override: the value passed to apply(); null means read the saved preference.
  const state = { override: null, wanted: false, supported: false, reducedTransparency: false, on: false, targets: 0, signature: '' };

  const supported = () => supportedBy(global.CSS);
  const reducedTransparency = () => !!(global.matchMedia && global.matchMedia('(prefers-reduced-transparency: reduce)').matches);
  function wantsOn() {
    try { const prefs = JSON.parse(global.localStorage.getItem(PREF_KEY) || 'null'); return !!(prefs && prefs.liquid === true); }
    catch (_) { return false; }
  }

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

  function refresh() {
    state.wanted = state.override === null ? wantsOn() : state.override;
    state.supported = supported();
    state.reducedTransparency = reducedTransparency();
    state.on = state.wanted && state.supported && !state.reducedTransparency;
    doc.documentElement.classList.toggle('ws-liquid', state.on);
    const targets = state.on ? countTargets() : 0;
    state.targets = targets;
    logDecision(targets);
    return state.on;
  }

  // The reason shown under the Settings toggle; '' when the glass is on or allowed.
  function reason() {
    return reasonOff({ supported: supported(), reducedTransparency: reducedTransparency() });
  }

  function apply(enabled) {
    state.override = !!enabled;
    return refresh();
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
  }

  global.GraipLiquid = { supported, apply, refresh, reason, state };
  refresh();
})(typeof window !== 'undefined' ? window : globalThis);
