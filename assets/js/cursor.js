const useCursor = localStorage.getItem("graip_customCursor") ?? "yes";

let animationId = null;
let mouseMoveHandler = null;
let messageHandler = null;
let touchHandler = null;

// R8-03: the orb is a phone-tier element. It follows the phone width used by mobile.css (640px).
function phoneTier() {
  try {
    return !!(window.matchMedia && window.matchMedia("(max-width: 640px)").matches);
  } catch (_) { return false; }
}

function cursor() {
  // R8-03: above the phone width the orb is not created or moved.
  if (!phoneTier()) return;
  // Pages ship a static orb with this id. Adopt it rather than adding a second one,
  // so there is exactly one orb per page and it is the element that moves.
  const existing = document.getElementById("cursor-thank-you-zxs");
  const cursor = existing || document.createElement("div");
  if (!existing) {
  cursor.style.position = "fixed";
  cursor.style.top = "0";
  cursor.style.left = "0";
  cursor.style.width = "16px";
  cursor.style.height = "16px";
  cursor.style.borderRadius = "50%";
  cursor.style.background = "white";
  cursor.style.pointerEvents = "none";
  cursor.style.zIndex = "9999";
  cursor.style.transform = "translate(-50%, -50%)";
  cursor.style.transition =
    "width 0.15s ease, height 0.15s ease, opacity 0.15s ease, 0.0412s transform";
  cursor.style.mixBlendMode = "difference";
  cursor.id = "cursor-thank-you-zxs";
  document.body.appendChild(cursor);
  }
  // O1-01: z-index cannot beat the top layer, so the orb is a manual popover (top layer).
  // It is re-raised after every showModal()/show() so it stays above every dialog.
  cursor.setAttribute("popover", "manual");
  cursor.style.margin = "0";
  cursor.style.right = "auto";
  cursor.style.bottom = "auto";
  cursor.style.border = "0";
  cursor.style.padding = "0";
  cursor.style.overflow = "visible";
  cursor.style.pointerEvents = "none";
  raiseOrb();

  // R8-03 (update): on a phone the orb is visible at rest from the start. A phone has no mouse, so the
  // old "show on first mousemove, hide after 500 ms idle" rule left the orb hidden for touch users.
  // It rests at the centre, follows touch and mouse, and does not fade. Reduced Motion and the
  // custom-cursor setting still switch it off before this runs.
  let cursorVisible = true;
  let mouseX = (window.innerWidth || 360) / 2;
  let mouseY = (window.innerHeight || 640) / 2;
  let displayX = mouseX;
  let displayY = mouseY;
  cursor.style.opacity = "1";

  function animate() {
    displayX += (mouseX - displayX) * 0.25;
    displayY += (mouseY - displayY) * 0.25;
    cursor.style.transform = `translate(${displayX - 8}px, ${displayY - 8}px)`;
    animationId = requestAnimationFrame(animate);
  }
  animate();

  function updateCursor(x, y) {
    mouseX = x;
    mouseY = y;
    if (!cursorVisible) showCursor();
  }

  mouseMoveHandler = (e) => updateCursor(e.clientX, e.clientY);
  window.addEventListener("mousemove", mouseMoveHandler);

  // Touch: the orb follows the finger (passive, so scrolling is not blocked).
  touchHandler = (e) => {
    const t = e.touches && e.touches[0];
    if (t) updateCursor(t.clientX, t.clientY);
  };
  window.addEventListener("touchstart", touchHandler, { passive: true });
  window.addEventListener("touchmove", touchHandler, { passive: true });

  messageHandler = (e) => {
    const data = e.data;
    if (!data || typeof data !== "object") return;

    const iframe = Array.from(document.querySelectorAll("iframe")).find(
      (f) => f.contentWindow === e.source
    );
    let offsetX = 0,
      offsetY = 0;
    if (iframe) {
      const rect = iframe.getBoundingClientRect();
      offsetX = rect.left;
      offsetY = rect.top;
    }

    if (data.type === "cursorMove")
      updateCursor(data.x + offsetX, data.y + offsetY);
  };
  window.addEventListener("message", messageHandler);

  const hideCursorStyle = document.createElement("style");
  hideCursorStyle.textContent = `* { cursor: none !important; }`;
  hideCursorStyle.id = "cursor-style-zxs";
  document.head.appendChild(hideCursorStyle);


  function hideCursor() {
    cursor.style.opacity = "0";
    cursorVisible = false;
  }

  function showCursor() {
    cursor.style.opacity = "1";
    cursorVisible = true;
  }
}

function raiseOrb() {
  const el = document.getElementById("cursor-thank-you-zxs");
  if (!el || typeof el.showPopover !== "function") return;
  try {
    if (el.matches(":popover-open")) el.hidePopover();
    el.showPopover();
  } catch (_) { /* top layer unavailable: the z-index fallback still applies */ }
}

// Wrap the two dialog openers once so every dialog, including the welcome tour, the
// palette and Settings, opens beneath the orb.
if (typeof HTMLDialogElement !== "undefined") {
  ["showModal", "show"].forEach((name) => {
    const original = HTMLDialogElement.prototype[name];
    if (typeof original !== "function" || original.graipOrb) return;
    const wrapped = function (...args) {
      const result = original.apply(this, args);
      raiseOrb();
      return result;
    };
    wrapped.graipOrb = true;
    HTMLDialogElement.prototype[name] = wrapped;
  });
}

function removeCursor() {
  if (animationId) {
    cancelAnimationFrame(animationId);
    animationId = null;
  }
  if (mouseMoveHandler) {
    window.removeEventListener("mousemove", mouseMoveHandler);
    mouseMoveHandler = null;
  }
  if (touchHandler) {
    window.removeEventListener("touchstart", touchHandler);
    window.removeEventListener("touchmove", touchHandler);
    touchHandler = null;
  }
  if (messageHandler) {
    window.removeEventListener("message", messageHandler);
    messageHandler = null;
  }
  const cursorEl = document.getElementById("cursor-thank-you-zxs");
  const cursorStyle = document.getElementById("cursor-style-zxs");
  if (cursorEl) cursorEl.style.opacity = "0";
  if (cursorStyle) cursorStyle.remove();
}

if (useCursor === "yes" && localStorage.getItem("graip_reduceMotion") !== "yes") {
  cursor();
  // R10-10: the phone tier can change while the page is open (a resize or a rotation).
  if (window.matchMedia) {
    const phoneQuery = window.matchMedia("(max-width: 640px)");
    const followTier = () => { if (phoneTier()) cursor(); else removeCursor(); };
    if (phoneQuery && phoneQuery.addEventListener) phoneQuery.addEventListener("change", followTier);
  }
}