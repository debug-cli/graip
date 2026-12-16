/* Pure, bounded workspace preferences and appearance share format. No DOM required. */
(function (root) {
  'use strict';
  const variables = ['--bg','--bg-2','--bg-3','--bg-4','--bg-5','--border','--border-2','--border-3','--border-4','--text','--bright-text','--accent','--accent-2'];
  const defaults = { theme:'midnight', order:[], sleep:'Off', look:'Existing', accent:'#a78bfa', advanced:{}, glass:false, liquid:false, background:'None', backgroundColor:'#171225', snow:false, density:35, font:'', shortcuts:true, clock:true, todo:true, notes:true, calc:false, timer:false, calendar:false, pill:false, widgets:{}, bookmarks:[], todos:[], note:'', recents:[], presets:[], searchTemplate:'https://google.com/search?q=%s', hideAway:false, disguiseTitle:'Document', disguiseIcon:'https://docs.google.com/favicon.ico', masking:0, tourDone:false };
  const engines = { Google:'https://google.com/search?q=%s', Bing:'https://bing.com/search?q=%s', DuckDuckGo:'https://duckduckgo.com/?q=%s', Brave:'https://search.brave.com/search?q=%s', Startpage:'https://www.startpage.com/sp/search?query=%s', Ecosia:'https://www.ecosia.org/search?q=%s', Wikipedia:'https://en.wikipedia.org/w/index.php?search=%s', Qwant:'https://www.qwant.com/?q=%s' };
  const color = x => typeof x === 'string' && /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(x);
  const text = (x,n=200) => typeof x === 'string' && x.length <= n && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x);
  function url(x) { try { return typeof x === 'string' && x.length <= 2048 && /^https?:$/.test(new URL(x).protocol); } catch (_) { return false; } }
  const icon = x => url(x) || (typeof x === 'string' && x.length < 12000 && /^data:image\/(png|jpeg|gif|webp|x-icon);base64,[a-z\d+/=]+$/i.test(x));
  const template = x => text(x,2048) && x.includes('%s') && url(x.replaceAll('%s','hello'));
  const lookKeys = ['theme','look','accent','advanced','glass','liquid','background','backgroundColor','snow','density','font'];
  const GAME_ROOTS = ['/stores/', '/pages/'];
  // Resolve a play.html launch target the way play.html does: decode the
  // launch parameter once, then decide whether it is a safe URL. This closes
  // double-encoding, leading-whitespace and backslash bypasses.
  function resolvePlayTarget(raw, base) {
    if (typeof raw !== 'string' || raw.length > 2048) return null;
    // B5-1: use the real origin when available so same-origin game URLs
    // resolve to the actual host, not the sentinel.
    let origin = 'https://graip.invalid';
    try {
      const loc = (typeof root !== 'undefined' && root.location && root.location.origin) ? root.location.origin : null;
      if (loc && /^https?:/i.test(loc)) origin = loc;
    } catch (_) { /* ignore */ }
    if (typeof base === 'string' && /^https?:/i.test(base)) origin = base.replace(/\/$/, '');
    let launch;
    try {
      const u = new URL(raw, origin + '/');
      if (u.pathname !== '/pages/play.html' || !u.searchParams.has('launch')) return null;
      launch = u.searchParams.get('launch');
    } catch (_) { return null; }
    if (typeof launch !== 'string' || !launch) return null;
    // Decode exactly the way play.html does, then trim.
    let target;
    try { target = decodeURIComponent(launch); } catch (_) { return null; }
    target = target.trim();
    if (!target) return null;
    // n5-2: reject protocol-relative targets after decoding.
    if (target.startsWith('//')) return null;
    // Reject backslashes: they can be treated as forward slashes by some
    // URL parsers and turn a "same-origin path" into a protocol-relative one.
    if (target.includes('\\')) return null;
    let parsed;
    try { parsed = new URL(target, origin + '/'); } catch (_) { return null; }
    // Only http(s) URLs.
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.origin === origin) {
      // Same-origin: must be an allowlisted game root.
      if (!GAME_ROOTS.some(r => parsed.pathname.startsWith(r))) return null;
      // B5-1: rebuild on the real origin so href is the actual URL.
      return new URL(parsed.pathname + parsed.search + parsed.hash, origin);
    }
    // Cross-origin http(s) URLs are allowed (external games).
    return parsed;
  }
  // A recents entry must be our own play.html launcher with a safe target.
  function isPlayLaunch(x) { return !!resolvePlayTarget(x); }
  function valid(key,x) {
    if (!(key in defaults)) return false;
    if (typeof defaults[key] === 'boolean') return typeof x === 'boolean';
    if (['accent','backgroundColor'].includes(key)) return color(x);
    if (key === 'theme') return typeof x === 'string' && /^[a-z][a-z ]{0,30}$/.test(x);
    if (key === 'look') return ['Existing','Dark','Light','System'].includes(x);
    if (key === 'background') return ['None','Color','Image'].includes(x);
    if (key === 'sleep') return ['Off','Auto','On'].includes(x);
    if (key === 'density') return Number.isInteger(x) && x >= 5 && x <= 100;
    if (key === 'masking') return Number.isInteger(x) && x >= 0 && x <= 3;
    if (key === 'font') return text(x,80) && /^[\w ,\-]*$/.test(x);
    if (key === 'searchTemplate') return template(x);
    if (key === 'disguiseTitle') return text(x,120) && !/[<>]/.test(x);
    if (key === 'disguiseIcon') return icon(x);
    if (key === 'note') return text(x,8000);
    if (key === 'advanced') return plain(x) && Object.entries(x).every(([k,v]) => variables.includes(k) && color(v));
    if (key === 'widgets') return plain(x) && Object.entries(x).every(([k,v]) => ['clock','todo','notes','calc','timer','calendar'].includes(k) && plain(v) && Object.keys(v).every(p => ['x','y','w','h'].includes(p)) && Object.values(v).every(n => Number.isFinite(n) && n >= 0 && n <= 2000));
    if (!Array.isArray(x) || x.length > (key === 'todos' ? 100 : 50)) return false;
    if (key === 'order') return new Set(x).size === x.length && x.every(n => Number.isInteger(n) && n >= 0 && n < 50);
    if (key === 'todos') return x.every(t => plain(t) && Object.keys(t).every(k => ['text','done'].includes(k)) && text(t.text,300) && typeof t.done === 'boolean');
    if (key === 'bookmarks' || key === 'recents') return x.every(t => plain(t) && Object.keys(t).every(k => ['name','url'].includes(k)) && text(t.name,160) && (url(t.url) || (key === 'recents' && isPlayLaunch(t.url))));
    if (key === 'presets') return x.length <= 12 && x.every(p => plain(p) && Object.keys(p).every(k => k === 'name' || k === 'look') && text(p.name,60) && validLook(p.look));
    return false;
  }
  function plain(x) { return x !== null && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every(k => !['__proto__','constructor','prototype'].includes(k)); }
  function validLook(x) { return plain(x) && Object.entries(x).every(([k,v]) => lookKeys.includes(k) && valid(k,v)); }
  // R8-04: the Icon rail setting is retired. Its stored key is ignored on read and on import, and
  // migrateRaw() rewrites storage once, so an old value never resets the other preferences.
  const RETIRED_KEYS = ['collapsed'];
  function withoutRetired(x) {
    if (!plain(x)) return x;
    const kept = Object.assign({}, x);
    RETIRED_KEYS.forEach((k) => { delete kept[k]; });
    return kept;
  }
  function migrateRaw(raw) {
    try {
      const x = JSON.parse(raw);
      if (plain(x) && RETIRED_KEYS.some((k) => Object.prototype.hasOwnProperty.call(x, k))) return JSON.stringify(withoutRetired(x));
    } catch (_) { /* not JSON: nothing to migrate */ }
    return null;
  }
  function validate(x) { const y = withoutRetired(x); return plain(y) && Object.entries(y).every(([k,v]) => valid(k,v)); }
  const clone = (x) => (typeof structuredClone === 'function' ? structuredClone(x) : JSON.parse(JSON.stringify(x)));
  function parse(raw) { try { const x = withoutRetired(JSON.parse(raw)); return validate(x) ? Object.assign(clone(defaults),x) : clone(defaults); } catch (_) { return clone(defaults); } }
  function palette(accent, light) {
    if (!color(accent)) throw Error('Invalid accent');
    const mix = (a,b,t) => '#'+[1,3,5].map(i => Math.round(parseInt(a.slice(i,i+2),16)*(1-t)+parseInt(b.slice(i,i+2),16)*t).toString(16).padStart(2,'0')).join('');
    const base = light ? '#ffffff' : '#101015', ink = light ? '#20202c' : '#f5f5fa';
    return Object.fromEntries(variables.map((k,i) => [k, k.startsWith('--accent') ? accent : k.includes('text') ? ink : k.startsWith('--border') ? mix(base,ink,.15+(i-5)*.06) : mix(base,accent,[.04,.10,.18,.24,.02][i])]));
  }
  function search(query, engine, custom) { const t = engine === 'Custom' && template(custom) ? custom : engines[engine] || engines.Google; return t.replaceAll('%s',encodeURIComponent(query)); }
  function shouldSleep(mode,memory) { return mode === 'On' || (mode === 'Auto' && typeof memory === 'number' && memory <= 4); }
  function mask(s,level) { const map = {a:'а',e:'е',o:'о',c:'с',p:'р',x:'х',A:'Α',B:'Β',E:'Ε',O:'Ο',T:'Τ'}; return [...s].map((c,i) => level && i % (4-level) === 0 ? map[c] || c : c).join(''); }
  function encode(look) { if (!validLook(look)) throw Error('Invalid appearance'); return btoa(unescape(encodeURIComponent(JSON.stringify({format:'graip-look',look})))); }
  function decode(code) { if (typeof code !== 'string' || code.length > 16000) throw Error('Invalid code'); const x = JSON.parse(decodeURIComponent(escape(atob(code.trim())))); if (x.format !== 'graip-look' || !validLook(x.look)) throw Error('Invalid appearance code'); return x.look; }
  // O1-02: "Welcome back" for returning visitors. Every storage call is guarded; if
  // storage cannot be written or read, the plain title is shown, never "back".
  // CR-37: the keys follow the graip_ prefix. Values stored under the old graip:* names move once.
  const VISIT_KEY = 'graip_visits', WELCOME_FLAG = 'graip_welcomeBackShown', RETURN_MS = 30 * 60 * 1000;
  const OLD_VISIT_KEY = 'graip:visits', OLD_WELCOME_FLAG = 'graip:welcomeBackShown';
  function moveOldKey(store, from, to) {
    try {
      if (!store || typeof store.getItem !== 'function') return;
      const old = store.getItem(from);
      if (old === null) return;
      if (store.getItem(to) === null) store.setItem(to, old);
      store.removeItem(from);
    } catch (_) { /* blocked storage: the new key simply starts empty */ }
  }
  function welcomeState(local, session, now) {
    const plain = { returning: false, title: 'Welcome to graip' };
    try {
      if (!local || typeof local.setItem !== 'function') return plain;
      local.setItem('graip_probe', '1');
      local.removeItem('graip_probe');
      moveOldKey(local, OLD_VISIT_KEY, VISIT_KEY);
      moveOldKey(session, OLD_WELCOME_FLAG, WELCOME_FLAG);
      const prev = JSON.parse(local.getItem(VISIT_KEY) || 'null');
      const last = prev && typeof prev.last === 'number' ? prev.last : null;
      const first = prev && typeof prev.first === 'number' ? prev.first : now;
      const n = prev && typeof prev.n === 'number' ? prev.n : 0;
      local.setItem(VISIT_KEY, JSON.stringify({ first, last: now, n: n + 1 }));
      // "Back" shows once per tab session: the session flag is the gate.
      const shownThisTab = !session || session.getItem(WELCOME_FLAG) === '1';
      const returning = last !== null && now - last > RETURN_MS && !shownThisTab;
      if (returning) session.setItem(WELCOME_FLAG, '1');
      return { returning, title: returning ? 'Welcome back to graip' : 'Welcome to graip' };
    } catch (_) {
      return plain;
    }
  }
  // O2-01: a checkbox used as a switch announces role=switch, and aria-checked follows every change.
  // Shared by the Workspace settings, the tile toggles and the debug-panel switches.
  function decorateSwitch(input) {
    if (!input || typeof input.setAttribute !== 'function') return input;
    input.setAttribute('role', 'switch');
    const sync = () => input.setAttribute('aria-checked', input.checked ? 'true' : 'false');
    sync();
    if (typeof input.addEventListener === 'function') input.addEventListener('change', sync);
    return input;
  }
  // R8-06 / CR-38: the one Settings switch renderer. It builds the .switch markup (label > checkbox
  // + .slider > .circle), so every Settings toggle has the same height, role and keyboard handling.
  // Space toggles a checkbox natively; Enter is added here, because a checkbox does not toggle on Enter.
  function buildSwitch(doc, options) {
    const opts = options || {};
    const label = doc.createElement('label');
    label.className = 'switch';
    const input = doc.createElement('input');
    input.setAttribute('type', 'checkbox');
    input.checked = !!opts.checked;
    if (opts.id) input.id = opts.id;
    input.setAttribute('aria-label', opts.label || opts.id || 'Setting');
    const slider = doc.createElement('div');
    slider.className = 'slider';
    const circle = doc.createElement('div');
    circle.className = 'circle';
    slider.append(circle);
    label.append(input, slider);
    decorateSwitch(input);
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || input.disabled) return;
      event.preventDefault();
      input.checked = !input.checked;
      // a checkbox fires change for Space; Enter dispatches the same bubbling change, so the
      // aria-checked listener and onchange both run once (CR9-06).
      const change = typeof Event === 'function' ? new Event('change', { bubbles: true }) : { type: 'change', bubbles: true, target: input };
      if (typeof input.dispatchEvent === 'function') input.dispatchEvent(change);
      else if (typeof input.onchange === 'function') input.onchange(change);
    });
    // onchange, like the rest of the Settings controls (the fake DOM in the tests only sees this form).
    if (typeof opts.onChange === 'function') input.onchange = () => opts.onChange(input.checked);
    return { label, input };
  }
  const api = {defaults,variables,engines,valid,validate,parse,palette,search,shouldSleep,mask,encode,decode,lookKeys,url,icon,isPlayLaunch,resolvePlayTarget,GAME_ROOTS,welcomeState,decorateSwitch,buildSwitch,withoutRetired,migrateRaw};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.GraipWorkspaceCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
