/* Mobile home tiles (O1-29/O1-36). Below 700px the Home widgets become a
 * Comet-style grid of square tiles. A tap opens the real widget node in one
 * shared bottom sheet. The node is moved, not cloned, so its handlers keep
 * working. Desktop is untouched. Motion uses transform and opacity only. */
(function (global) {
  'use strict';

  const OPEN_MS = 240;
  const CLOSE_MS = 168; // ~70% of the enter time
  const ENTER = 'cubic-bezier(0.05,0.7,0.1,1)'; // --ease-emph
  const EXIT = 'cubic-bezier(0.3,0,0.8,0.15)';  // --ease-in
  const SHEET_ID = 'ws-tile-sheet';
  const SCRIM_ID = 'ws-tile-scrim';

  // Column count for the tile grid: 4 columns, 3 under 380px.
  function columnsFor(width) { return width < 380 ? 3 : 4; }

  // FLIP: a transform that maps a box onto another box, origin top-left.
  function flipTransform(from, to) {
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    const sx = from.width / to.width;
    const sy = from.height / to.height;
    return `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
  }

  function reducedMotion(doc, global) {
    return doc.documentElement.classList.contains('reduce-motion')
      || !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  global.GraipTileSheet = { columnsFor, flipTransform, phoneQuery: () => !!(global.matchMedia && global.matchMedia('(max-width: 699px)').matches) };

  const doc = global.document;
  if (!doc || !doc.body) return;

  let grid = null;
  let sheet = null;
  let scrim = null;
  let body = null;
  let title = null;
  let closeBtn = null;
  let current = null;   // { item, tile }
  let busy = false;     // true while an open or close animation runs
  let anims = [];
  let pushed = false;
  let inerted = [];
  let savedOverflow = '';

  const log = (type) => {
    if (global.GraipLog) global.GraipLog.action('home', type.label, { type: type.key });
  };

  function ensureSheet() {
    if (sheet) return;
    scrim = doc.createElement('div');
    scrim.id = SCRIM_ID;
    scrim.hidden = true;
    scrim.addEventListener('click', () => closeSheet());
    sheet = doc.createElement('section');
    sheet.id = SHEET_ID;
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-labelledby', 'ws-tile-title');
    sheet.hidden = true;
    const head = doc.createElement('header');
    title = doc.createElement('h2');
    title.id = 'ws-tile-title';
    title.tabIndex = -1;
    closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ws-tile-close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.innerHTML = '<i class="ri-close-line" aria-hidden="true"></i>';
    closeBtn.addEventListener('click', () => closeSheet());
    head.append(title, closeBtn);
    body = doc.createElement('div');
    body.className = 'ws-tile-body';
    sheet.append(head, body);
    doc.body.append(scrim, sheet);
    doc.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && current) { e.preventDefault(); closeSheet(); }
    });
  }

  function cancelAnims() {
    anims.forEach((a) => { try { a.commitStyles(); } catch (_) { /* not committable */ } a.cancel(); });
    anims = [];
  }
  function setInert(on) {
    if (on) {
      inerted = [];
      [...doc.body.children].forEach((node) => {
        if (node === sheet || node === scrim || node.tagName === 'SCRIPT') return;
        if (!node.inert) { node.inert = true; inerted.push(node); }
      });
      savedOverflow = doc.body.style.overflow;
      doc.body.style.overflow = 'hidden';
    } else {
      inerted.forEach((node) => { node.inert = false; });
      inerted = [];
      doc.body.style.overflow = savedOverflow;
    }
  }
  function layoutBox(node) {
    return { left: node.offsetLeft, top: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight };
  }
  function animate(node, frames, options) {
    if (!node.animate) return null;
    node.style.willChange = 'transform, opacity';
    const a = node.animate(frames, { fill: 'none', ...options });
    anims.push(a);
    a.onfinish = () => { node.style.willChange = ''; };
    a.oncancel = () => { node.style.willChange = ''; };
    return a;
  }

  function openSheet(item, tile) {
    if (busy || current) return;
    ensureSheet();
    current = { item, tile };
    title.textContent = item.label;
    body.replaceChildren(item.node);
    item.node.hidden = false;
    sheet.hidden = false;
    scrim.hidden = false;
    tile.setAttribute('aria-expanded', 'true');
    setInert(true);
    if (!pushed && global.history && global.history.pushState) {
      global.history.pushState({ graipTile: item.key }, '');
      pushed = true;
    }
    log({ key: item.key, label: 'tile open' });
    const reduced = reducedMotion(doc, global);
    const firstRect = tile.getBoundingClientRect();
    const last = layoutBox(sheet);
    // Final values live inline, so the open animation never leaves them at its start value.
    body.style.opacity = '1';
    scrim.style.opacity = '0.4';
    if (reduced || !sheet.animate) {
      title.focus({ preventScroll: true });
      return;
    }
    busy = true;
    cancelAnims();
    const from = flipTransform(firstRect, last);
    const main = animate(sheet, [{ transform: from, opacity: 1 }, { transform: 'none', opacity: 1 }], { duration: OPEN_MS, easing: ENTER });
    animate(body, [{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], { duration: OPEN_MS });
    animate(scrim, [{ opacity: 0 }, { opacity: 0.4 }], { duration: OPEN_MS });
    title.focus({ preventScroll: true });
    const done = () => { busy = false; };
    if (main) main.onfinish = done; else done();
  }

  function finishClose(item, tile) {
    sheet.hidden = true;
    scrim.hidden = true;
    body.style.opacity = '';
    scrim.style.opacity = '';
    sheet.style.transform = '';
    item.node.hidden = true;
    if (item.homeAnchor && item.homeAnchor.parentNode) item.homeAnchor.parentNode.insertBefore(item.node, item.homeAnchor.nextSibling);
    current = null;
    busy = false;
    tile.setAttribute('aria-expanded', 'false');
    setInert(false);
    tile.focus({ preventScroll: true });
  }

  function closeSheet(fromPop) {
    if (!current) return;
    if (busy) {
      // CR-10: Back during the open or close animation ends the sheet at once. A close button press waits.
      if (!fromPop) return;
      const { item, tile } = current;
      pushed = false;
      cancelAnims();
      finishClose(item, tile);
      return;
    }
    const { item, tile } = current;
    log({ key: item.key, label: 'tile close' });
    if (pushed && !fromPop && global.history) {
      pushed = false;
      global.history.back();
    } else {
      pushed = false;
    }
    if (!tile.isConnected) {
      // The tile was removed by a re-render: just reset state.
      finishClose(item, { focus() {}, setAttribute() {} });
      return;
    }
    const reduced = reducedMotion(doc, global);
    const tileRect = tile.getBoundingClientRect();
    const vw = doc.documentElement.clientWidth;
    const vh = doc.documentElement.clientHeight;
    const onScreen = tileRect.bottom > 0 && tileRect.right > 0 && tileRect.top < vh && tileRect.left < vw;
    if (reduced || !sheet.animate) { finishClose(item, tile); return; }
    busy = true;
    const cur = getComputedStyle(sheet).transform;
    const layout = layoutBox(sheet);
    cancelAnims();
    animate(body, [{ opacity: parseFloat(getComputedStyle(body).opacity) || 1 }, { opacity: 0 }], { duration: Math.round(CLOSE_MS * 0.4), easing: EXIT });
    const target = onScreen ? flipTransform(tileRect, layout) : 'scale(0.96)';
    const fromT = cur === 'none' ? 'none' : cur;
    const frames = onScreen
      ? [{ transform: fromT, opacity: 1 }, { transform: target, opacity: 1 }]
      : [{ transform: fromT, opacity: 1 }, { transform: target, opacity: 0 }];
    const main = animate(sheet, frames, { duration: CLOSE_MS, easing: EXIT });
    animate(scrim, [{ opacity: parseFloat(getComputedStyle(scrim).opacity) || 0.4 }, { opacity: 0 }], { duration: CLOSE_MS, easing: EXIT });
    if (main) main.onfinish = () => { anims = []; finishClose(item, tile); };
    else finishClose(item, tile);
  }

  global.addEventListener('popstate', () => {
    if (current) closeSheet(true);
  });

  // Build the tile grid inside `area`. `items` = [{key, label, icon, node}].
  // Nodes stay in the home flow, hidden, until their tile opens them.
  function render(area, items) {
    reset();
    if (!area || !items || !items.length || !global.GraipTileSheet.phoneQuery()) return;
    ensureSheet();
    grid = doc.createElement('div');
    grid.className = 'ws-tile-grid';
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', 'Home tiles');
    items.forEach((item) => {
      const tile = doc.createElement('button');
      tile.type = 'button';
      tile.className = 'ws-tile';
      tile.dataset.tile = item.key;
      tile.setAttribute('aria-expanded', 'false');
      tile.setAttribute('aria-controls', SHEET_ID);
      tile.setAttribute('aria-label', item.label);
      tile.innerHTML = `<i class="${item.icon}" aria-hidden="true"></i><span class="ws-tile-label"></span>`;
      tile.querySelector('.ws-tile-label').textContent = item.label;
      // Remember where the node lives so it can go back after the sheet closes.
      item.homeAnchor = doc.createComment('tile-anchor:' + item.key);
      item.node.parentNode && item.node.parentNode.insertBefore(item.homeAnchor, item.node);
      item.node.hidden = true;
      item.node.setAttribute('data-tile-home', '');
      tile.addEventListener('click', () => openSheet(item, tile));
      grid.append(tile);
    });
    const bar = area.querySelector('.ws-tiles-bar');
    if (bar) bar.after(grid); else area.prepend(grid);
    area.classList.add('ws-tiles-mode');
  }

  // Close without animation and undo the grid. Called before every re-render.
  function reset() {
    if (current) {
      const { item } = current;
      cancelAnims();
      sheet.hidden = true;
      scrim.hidden = true;
      // CR-09: drop any inline transform or opacity left by an animation, as finishClose() does.
      sheet.style.transform = '';
      sheet.style.opacity = '';
      body.style.opacity = '';
      scrim.style.opacity = '';
      // R10-20: a widget whose Home was rebuilt is obsolete, so it is disconnected, not kept hidden.
      if (item.node.parentNode === body) {
        if (item.homeAnchor && item.homeAnchor.parentNode) {
          item.homeAnchor.parentNode.insertBefore(item.node, item.homeAnchor.nextSibling);
          item.node.hidden = true;
        } else {
          item.node.remove();
        }
      }
      // R10-19: the history entry belongs to the sheet that was open; a new one starts unclaimed.
      pushed = false;
      current = null;
      busy = false;
      setInert(false);
    }
    if (grid) { grid.remove(); grid = null; }
    doc.querySelectorAll('.ws-tiles-mode').forEach((n) => n.classList.remove('ws-tiles-mode'));
    doc.querySelectorAll('[data-tile-home]').forEach((n) => { n.hidden = false; n.removeAttribute('data-tile-home'); });
  }

  global.GraipTileSheet.render = render;
  global.GraipTileSheet.reset = reset;
  global.GraipTileSheet.close = closeSheet;
})(typeof window !== 'undefined' ? window : globalThis);
