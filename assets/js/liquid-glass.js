/* Liquid Glass (O1-23). Written from scratch for this project; no third-party code.
 * Technique: a displacement map per chrome element (canvas PNG) feeds an SVG
 * feDisplacementMap, used as backdrop-filter:url(#lg-filter-N) blur(3px) saturate(1.5).
 * Static maps only: no rAF loop, no WebGL, no page snapshot. Chrome only.
 * Off under prefers-reduced-transparency; hidden targets lose their filter. */
(function (global) {
  'use strict';

  // The omnibox, the tab strip and the game bubble are the surfaces that show the glass.
  // .browser-controls is a fixed 200 px transparent wrapper, so it is not a target.
  // Order is priority: the Home and bubble surfaces come before the tabs, so many tabs never push them out.
  const TARGETS = ['#ws-pill', '.searchathome', '.graip-bubble', '#searchbar', '.tabs .tab.active', '.tabs .newtab', '.tabs .tab'];
  const MAX_TARGETS = 6;   // counts visible targets only
  const BEZEL = 24;          // px band near each edge that bends the backdrop
  const MAP_MAX = 640;       // cap on the map resolution (CSS px)
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const PREF_KEY = 'graip_workspace';
  const RESIZE_MS = 150;

  // Each pixel's push along one axis: 0 at the middle, strongest at the edge.
  function edgePush(i, n, bezel) {
    const edge = Math.min(i, n - 1 - i);
    const t = Math.max(0, Math.min(1, 1 - edge / bezel));
    return t * t;
  }
  // Pure: the RGBA of one displacement-map pixel. R = x push, G = y push, 128 = none.
  function pixelDisplacement(x, y, w, h, bezel) {
    const b = Math.max(4, Math.min(bezel || BEZEL, Math.min(w, h) / 2));
    const cx = w > 1 ? (x - (w - 1) / 2) / ((w - 1) / 2) : 0;   // -1 left .. 1 right
    const cy = h > 1 ? (y - (h - 1) / 2) / ((h - 1) / 2) : 0;   // -1 top .. 1 bottom
    const dx = -cx * edgePush(x, w, b);  // the left edge samples from inside (rightwards)
    const dy = -cy * edgePush(y, h, b);
    const enc = (v) => Math.round(128 + 127 * Math.max(-1, Math.min(1, v)));
    return [enc(dx), enc(dy), 128, 255];
  }
  function passesFor(deviceMemory) { return deviceMemory >= 8 ? 3 : 1; }
  function supportedBy(css) {
    return !!(css && css.supports && css.supports('backdrop-filter', 'url(#x)'));
  }

  global.GraipLiquidGlass = { pixelDisplacement, passesFor, supportedBy, BEZEL, MAX_TARGETS };

  const doc = global.document;
  if (!doc || !doc.body) return;

  const state = { enabled: false, filters: new Map(), defs: null, seq: 0, observer: null, timer: 0, passes: 1 };

  const supported = () => supportedBy(global.CSS);
  const reducedTransparency = () => !!(global.matchMedia && global.matchMedia('(prefers-reduced-transparency: reduce)').matches);
  function wantsOn() {
    try { const prefs = JSON.parse(global.localStorage.getItem(PREF_KEY) || 'null'); return !!(prefs && prefs.liquid === true); }
    catch (_) { return false; }
  }

  function mapURL(w, h) {
    const canvas = doc.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = pixelDisplacement(x, y, w, h, BEZEL);
        const i = (y * w + x) * 4;
        img.data[i] = p[0]; img.data[i + 1] = p[1]; img.data[i + 2] = p[2]; img.data[i + 3] = p[3];
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }

  function ensureDefs() {
    if (state.defs) return state.defs;
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'absolute';
    svg.style.left = '-9999px';
    state.defs = doc.createElementNS(SVG_NS, 'defs');
    svg.append(state.defs);
    doc.body.append(svg);
    return state.defs;
  }

  function buildFilter(id, w, h, url) {
    const f = doc.createElementNS(SVG_NS, 'filter');
    f.setAttribute('id', id);
    f.setAttribute('x', '0'); f.setAttribute('y', '0');
    f.setAttribute('width', '1'); f.setAttribute('height', '1');
    f.setAttribute('color-interpolation-filters', 'sRGB'); // set via setAttribute, not a property
    const img = doc.createElementNS(SVG_NS, 'feImage');
    img.setAttribute('href', url);
    img.setAttribute('x', '0'); img.setAttribute('y', '0');
    img.setAttribute('width', String(w)); img.setAttribute('height', String(h));
    img.setAttribute('preserveAspectRatio', 'none');
    img.setAttribute('result', 'map');
    f.append(img);
    let input = 'SourceGraphic';
    for (let p = 0; p < state.passes; p++) {
      const disp = doc.createElementNS(SVG_NS, 'feDisplacementMap');
      disp.setAttribute('in', input);
      disp.setAttribute('in2', 'map');
      disp.setAttribute('scale', String(p === 0 ? 18 : 10));
      disp.setAttribute('xChannelSelector', 'R');
      disp.setAttribute('yChannelSelector', 'G');
      disp.setAttribute('result', 'out' + p);
      f.append(disp);
      input = 'out' + p;
    }
    return f;
  }

  // Box of a target in CSS px, or null when it has no layout box.
  function boxOf(el) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { rw: r.width, rh: r.height, w: Math.max(1, Math.min(MAP_MAX, Math.round(r.width))), h: Math.max(1, Math.min(MAP_MAX, Math.round(r.height))) };
  }

  // A target is shown only when it and every ancestor are displayed and visible at opacity above 0.
  // The browser frame hides by opacity, so checking the element alone is not enough.
  function shown(el) {
    for (let n = el; n; n = n.parentElement) {
      const cs = global.getComputedStyle ? global.getComputedStyle(n) : null;
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0)) return false;
    }
    return !!el.getClientRects().length;
  }

  // Put a fresh filter on el. An old filter for el is removed first, so the element keeps its observation.
  function build(el, box) {
    const old = state.filters.get(el);
    if (old) old.node.remove();
    const url = mapURL(box.w, box.h);
    if (!url) { detach(el); return; }
    state.seq += 1;
    const id = 'lg-filter-' + state.seq;
    const node = buildFilter(id, box.rw, box.rh, url);
    ensureDefs().append(node);
    const css = `url(#${id}) blur(3px) saturate(1.5)`;
    el.style.backdropFilter = css;
    el.style.webkitBackdropFilter = css;
    state.filters.set(el, { node, w: box.w, h: box.h });
    if (!old && state.observer) state.observer.observe(el);
  }

  function detach(el) {
    const old = state.filters.get(el);
    if (old) old.node.remove();
    el.style.backdropFilter = '';
    el.style.webkitBackdropFilter = '';
    state.filters.delete(el);
    if (state.observer) state.observer.unobserve(el);
  }
  function detachAll() { [...state.filters.keys()].forEach(detach); }

  function refresh() {
    const on = state.enabled && supported() && !reducedTransparency();
    doc.documentElement.classList.toggle('ws-liquid', on);
    if (!on) { detachAll(); return; }
    state.passes = passesFor(global.navigator && global.navigator.deviceMemory);
    const candidates = [];
    TARGETS.forEach((sel) => doc.querySelectorAll(sel).forEach((el) => { if (!candidates.includes(el)) candidates.push(el); }));
    const keep = [];
    const boxes = new Map();
    for (const el of candidates) {
      if (keep.length >= MAX_TARGETS) break;
      const box = boxOf(el);
      if (!box || !shown(el)) continue;   // hidden targets use no slot and no filter
      keep.push(el);
      boxes.set(el, box);
    }
    [...state.filters.keys()].forEach((el) => { if (!keep.includes(el)) detach(el); });
    keep.forEach((el) => {
      const box = boxes.get(el);
      const old = state.filters.get(el);
      if (old && old.w === box.w && old.h === box.h) return;  // same rounded size: keep the filter
      build(el, box);
    });
  }

  function apply(enabled) {
    state.enabled = !!enabled;
    refresh();
  }

  if (global.ResizeObserver) {
    // Only a size change matters. refresh() rebuilds the targets whose rounded size moved, in place.
    state.observer = new global.ResizeObserver(() => {
      global.clearTimeout(state.timer);
      state.timer = global.setTimeout(refresh, RESIZE_MS);
    });
  }
  doc.addEventListener('visibilitychange', () => {
    if (doc.hidden) detachAll(); else refresh();
  });
  // Opacity transitions (browser frame open and close) change what is shown.
  doc.addEventListener('transitionend', (e) => { if (e && e.propertyName === 'opacity') refresh(); });

  global.GraipLiquid = { supported, apply, refresh };
  state.enabled = wantsOn();
  refresh();
})(typeof window !== 'undefined' ? window : globalThis);
