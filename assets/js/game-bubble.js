/* Game bubble (O1-34): a draggable gamepad button for mobile game pages.
 * Movement is transform-only. The spring runs in requestAnimationFrame only
 * while the bubble is settling. A tap posts the same alt-g message that Alt+G
 * sends, so it opens the same overlay. Shared logic is exported on
 * window.GraipBubble so tests can run it without a browser. */
(function (global) {
  'use strict';

  const SIZE = 56;
  const MARGIN = 12;
  const STORE_KEY = 'graip_gameBubble';
  const STIFFNESS = 600;
  const DAMPING = 2 * Math.sqrt(STIFFNESS) * 0.62;
  const MAX_DT = 1 / 30;
  const DRAG_SLOP = 6;
  const IDLE_MS = 3000;
  const FLING_MS = 200;
  const MAX_VELOCITY = 3; // px per ms
  const SAMPLE_COUNT = 5;
  const SAMPLE_STALE_MS = 100;
  const STEP_SMALL = 16;
  const STEP_LARGE = 64;
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  // One semi-implicit Euler step on one axis. Units: px and seconds.
  function springStep(pos, vel, target, dt) {
    const accel = -STIFFNESS * (pos - target) - DAMPING * vel;
    const nextVel = vel + accel * dt;
    return { pos: pos + nextVel * dt, vel: nextVel };
  }
  function isSettled(pos, vel, target) {
    return Math.abs(pos - target) < 0.5 && Math.abs(vel) < 10;
  }

  // Keep-inside rectangle for the bubble's top-left corner, minus safe-area insets.
  function bounds(vw, vh, insets) {
    const i = insets || {};
    const minX = MARGIN + (i.left || 0);
    const maxX = Math.max(minX, vw - SIZE - MARGIN - (i.right || 0));
    const minY = MARGIN + (i.top || 0);
    const maxY = Math.max(minY, vh - SIZE - MARGIN - (i.bottom || 0));
    return { minX, maxX, minY, maxY };
  }
  function edgeX(side, b) { return side === 'left' ? b.minX : b.maxX; }
  function yFromRatio(ratio, b) { return b.minY + clamp(ratio, 0, 1) * (b.maxY - b.minY); }
  function ratioFromY(y, b) {
    const span = b.maxY - b.minY;
    return span > 0 ? clamp((y - b.minY) / span, 0, 1) : 0;
  }

  // Release: project the position 200 ms ahead along the clamped velocity (px/ms),
  // pick the nearer side, and clamp the vertical target into bounds.
  // Returns the spring target and the start velocity in px/s.
  function releaseTarget(pos, vel, vw, b) {
    const vx = clamp(vel.x, -MAX_VELOCITY, MAX_VELOCITY);
    const vy = clamp(vel.y, -MAX_VELOCITY, MAX_VELOCITY);
    const projX = pos.x + vx * FLING_MS;
    const projY = pos.y + vy * FLING_MS;
    const side = projX < vw / 2 ? 'left' : 'right';
    return { side, x: edgeX(side, b), y: clamp(projY, b.minY, b.maxY), vx: vx * 1000, vy: vy * 1000 };
  }

  function parseStored(raw) {
    const m = /^(left|right)-(\d(?:\.\d{1,3})?)$/.exec(String(raw || ''));
    if (!m) return null;
    const ratio = Number(m[2]);
    return ratio >= 0 && ratio <= 1 ? { side: m[1], yRatio: ratio } : null;
  }
  function formatStored(side, yRatio) {
    return `${side}-${clamp(yRatio, 0, 1).toFixed(2)}`;
  }

  global.GraipBubble = {
    SIZE, MARGIN, STORE_KEY, STIFFNESS, DAMPING, DRAG_SLOP, IDLE_MS, SAMPLE_COUNT, SAMPLE_STALE_MS,
    springStep, isSettled, bounds, edgeX, yFromRatio, ratioFromY, releaseTarget, parseStored, formatStored,
  };

  // ---- DOM wiring: runs only where the bubble exists (the game page) ----
  const doc = global.document;
  const bubble = doc && doc.getElementById('graip-bubble');
  if (!bubble) return;

  const root = doc.documentElement;
  const overlay = doc.getElementById('gameOverlay');
  const phoneQuery = global.matchMedia ? global.matchMedia('(pointer: coarse), (max-width: 699px)') : null;
  const motionQuery = global.matchMedia ? global.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const origin = global.location && global.location.origin && global.location.origin !== 'null' ? global.location.origin : '*';

  const reduced = () => root.classList.contains('reduce-motion') || !!(motionQuery && motionQuery.matches);
  const overlayOpen = () => !!overlay && overlay.classList.contains('active');
  const log = (label, data) => { if (global.GraipLog) global.GraipLog.action('game-overlay', label, data); };

  const st = { side: 'right', yRatio: 0.7, x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, tucked: false, held: false, frame: 0 };
  let insets = { top: 0, right: 0, bottom: 0, left: 0 };
  let drag = null;
  let samples = [];
  let idleTimer = 0;
  let suppressClick = false;
  let lastFrame = 0;

  function viewport() {
    const vv = global.visualViewport;
    return { w: vv ? vv.width : global.innerWidth, h: vv ? vv.height : global.innerHeight };
  }
  // Safe-area insets come from env() through a probe element. Read on load and resize only.
  function readInsets() {
    const probe = doc.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;'
      + 'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    doc.body.appendChild(probe);
    const cs = global.getComputedStyle(probe);
    const px = (k) => parseFloat(cs[k]) || 0;
    const result = { top: px('paddingTop'), right: px('paddingRight'), bottom: px('paddingBottom'), left: px('paddingLeft') };
    probe.remove();
    return result;
  }
  function currentBounds() { const v = viewport(); return bounds(v.w, v.h, insets); }
  function restingX() {
    const edge = edgeX(st.side, currentBounds());
    if (!st.tucked) return edge;
    return edge + (st.side === 'left' ? -0.4 : 0.4) * SIZE; // tuck 40% off the edge
  }
  function restingY() { return yFromRatio(st.yRatio, currentBounds()); }

  function render() {
    bubble.style.transform = `translate3d(${st.x}px, ${st.y}px, 0)${st.held ? ' scale(1.06)' : ''}`;
  }
  function cancelSpring() {
    if (st.frame) global.cancelAnimationFrame(st.frame);
    st.frame = 0;
    lastFrame = 0;
  }
  function jumpTo(x, y) {
    cancelSpring();
    st.x = x; st.y = y; st.tx = x; st.ty = y; st.vx = 0; st.vy = 0;
    render();
  }
  function runSpring(now) {
    const dt = Math.min(MAX_DT, lastFrame ? (now - lastFrame) / 1000 : 1 / 60);
    lastFrame = now;
    const sx = springStep(st.x, st.vx, st.tx, dt);
    const sy = springStep(st.y, st.vy, st.ty, dt);
    st.x = sx.pos; st.vx = sx.vel; st.y = sy.pos; st.vy = sy.vel;
    if (isSettled(st.x, st.vx, st.tx) && isSettled(st.y, st.vy, st.ty)) {
      st.x = st.tx; st.y = st.ty; st.vx = 0; st.vy = 0;
      st.frame = 0; lastFrame = 0;
      render();
      return;
    }
    render();
    st.frame = global.requestAnimationFrame(runSpring);
  }
  // Interruptible: a new target keeps the current position and velocity.
  function settleTo(tx, ty, vx, vy) {
    st.tx = tx; st.ty = ty; st.vx = vx; st.vy = vy;
    if (reduced()) { jumpTo(tx, ty); return; }
    if (!st.frame) { lastFrame = 0; st.frame = global.requestAnimationFrame(runSpring); }
  }

  function save() {
    try { global.localStorage.setItem(STORE_KEY, formatStored(st.side, st.yRatio)); } catch (_) { /* storage blocked */ }
  }
  function readStored() {
    try { return parseStored(global.localStorage.getItem(STORE_KEY)); } catch (_) { return null; }
  }

  function armIdle() {
    global.clearTimeout(idleTimer);
    idleTimer = global.setTimeout(sleep, IDLE_MS);
  }
  function unsleep() {
    bubble.classList.remove('is-idle');
    if (st.tucked) {
      st.tucked = false;
      settleTo(restingX(), restingY(), st.vx, st.vy);
    }
  }
  function sleep() {
    idleTimer = 0;
    if (drag || overlayOpen()) return;
    bubble.classList.add('is-idle');
    if (!reduced()) {
      st.tucked = true;
      settleTo(restingX(), restingY(), st.vx, st.vy);
    }
  }

  function sampleVelocity(now) {
    if (samples.length < 2) return { x: 0, y: 0 };
    const first = samples[0];
    const last = samples[samples.length - 1];
    if (now - last.t > SAMPLE_STALE_MS) return { x: 0, y: 0 }; // paused before release
    const dt = Math.max(1, last.t - first.t);
    return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
  }

  bubble.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    suppressClick = false;
    bubble.classList.remove('is-idle');
    global.clearTimeout(idleTimer);
    cancelSpring();
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: st.x, oy: st.y, moved: false };
    samples = [{ x: e.clientX, y: e.clientY, t: e.timeStamp }];
    try { bubble.setPointerCapture(e.pointerId); } catch (_) { /* unsupported */ }
  });
  bubble.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.sx;
    const dy = e.clientY - drag.sy;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < DRAG_SLOP) return; // still a tap
      drag.moved = true;
      st.held = true;
    }
    samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    if (samples.length > SAMPLE_COUNT) samples.shift();
    const b = currentBounds();
    st.x = clamp(drag.ox + dx, b.minX - SIZE / 2, b.maxX + SIZE / 2);
    st.y = clamp(drag.oy + dy, b.minY - SIZE / 2, b.maxY + SIZE / 2);
    render();
  });
  function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    st.held = false;
    try { bubble.releasePointerCapture(e.pointerId); } catch (_) { /* already released */ }
    if (!moved) { render(); armIdle(); return; }
    suppressClick = true;
    const b = currentBounds();
    const rel = releaseTarget({ x: st.x, y: st.y }, sampleVelocity(e.timeStamp), viewport().w, b);
    st.side = rel.side;
    st.yRatio = ratioFromY(rel.y, b);
    st.tucked = false;
    bubble.classList.remove('is-idle');
    settleTo(rel.x, rel.y, rel.vx, rel.vy);
    save();
    log(`game bubble moved ${st.side}`);
    armIdle();
  }
  bubble.addEventListener('pointerup', endDrag);
  bubble.addEventListener('pointercancel', endDrag);

  // A click is a tap, or a keyboard Enter/Space (detail 0). Drags suppress it.
  bubble.addEventListener('click', (event) => {
    // R10-12: a keyboard activation (detail 0) is never the click left over from a drag.
    const keyboard = event.detail === 0;
    const dragLeftover = suppressClick && !keyboard;
    suppressClick = false;
    if (dragLeftover) return;
    unsleep();
    armIdle();
    if (!overlayOpen()) log('game bubble open');
    global.postMessage({ type: 'alt-g' }, origin);
  });
  bubble.addEventListener('focus', () => { unsleep(); armIdle(); });

  bubble.addEventListener('keydown', (e) => {
    const dir = ARROWS[e.key];
    if (!dir) return;
    e.preventDefault();
    const step = e.shiftKey ? STEP_LARGE : STEP_SMALL;
    const b = currentBounds();
    const x = clamp(st.x + dir[0] * step, b.minX, b.maxX);
    const y = clamp(st.y + dir[1] * step, b.minY, b.maxY);
    const side = x + SIZE / 2 < viewport().w / 2 ? 'left' : 'right';
    const sideChanged = side !== st.side;
    st.side = side;
    st.yRatio = ratioFromY(y, b);
    st.tucked = false;
    bubble.classList.remove('is-idle');
    jumpTo(x, y);
    save();
    if (sideChanged) log(`game bubble moved ${side}`);
    armIdle();
  });

  // Escape closes the overlay while it is open.
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlayOpen()) global.postMessage({ type: 'alt-g' }, origin);
  });

  // R10-11: a covered bubble is hidden, so focus moves off it first (to the overlay's hide control).
  function syncCovered() {
    const covered = overlayOpen();
    if (covered && doc.activeElement === bubble) {
      const hide = doc.getElementById('overlay-hide');
      if (hide && typeof hide.focus === 'function') hide.focus();
      else if (typeof bubble.blur === 'function') bubble.blur();
    }
    bubble.classList.toggle('is-covered', covered);
  }
  if (overlay && global.MutationObserver) {
    new global.MutationObserver(syncCovered).observe(overlay, { attributes: true, attributeFilter: ['class'] });
  }

  function reposition() {
    insets = readInsets();
    jumpTo(restingX(), restingY());
  }
  function syncVisibility() {
    const onPhone = !!(phoneQuery && phoneQuery.matches);
    // CR-27: the bubble opens the overlay, so it waits until play.html has installed the overlay handler.
    bubble.hidden = !onPhone || !doc.getElementById('gameframe') || global.GraipOverlayReady !== true;
    if (!bubble.hidden) reposition();
    // R7-08: a bubble that just appeared gets the Liquid Glass filter (no-op when it is off).
    if (!bubble.hidden && global.GraipLiquid) global.GraipLiquid.refresh();
  }
  global.addEventListener('graipOverlayReady', syncVisibility);
  global.addEventListener('resize', reposition);
  global.addEventListener('orientationchange', reposition);
  if (global.visualViewport) global.visualViewport.addEventListener('resize', reposition);
  if (phoneQuery) phoneQuery.addEventListener('change', syncVisibility);
  doc.addEventListener('visibilitychange', () => {
    if (doc.hidden) { cancelSpring(); jumpTo(st.tx, st.ty); }
  });

  const saved = readStored();
  if (saved) { st.side = saved.side; st.yRatio = saved.yRatio; }
  insets = readInsets();
  st.x = restingX(); st.y = restingY();
  syncVisibility();
  jumpTo(restingX(), restingY());
  syncCovered();
  armIdle();
})(typeof window !== 'undefined' ? window : globalThis);
