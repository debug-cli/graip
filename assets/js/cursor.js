const useCursor = localStorage.getItem("graip_customCursor") ?? "yes";

let animationId = null;
let mouseMoveHandler = null;
let messageHandler = null;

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

  // CR-12: an adopted orb that starts at opacity 0 is hidden until the first move shows it.
  const adoptedHidden = !!existing && !!window.getComputedStyle && Number(window.getComputedStyle(existing).opacity) === 0;
  let cursorVisible = !adoptedHidden;
  let lastMove = Date.now();
  let mouseX = 0;
  let mouseY = 0;
  let displayX = 0;
  let displayY = 0;

  function animate() {
    displayX += (mouseX - displayX) * 0.25;
    displayY += (mouseY - displayY) * 0.25;
    cursor.style.transform = `translate(${displayX - 8}px, ${displayY - 8}px)`;
    // Hide after 500 ms idle inside the same frame loop (no setInterval).
    if (cursorVisible && Date.now() - lastMove > 500) hideCursor();
    animationId = requestAnimationFrame(animate);
  }
  animate();

  function updateCursor(x, y) {
    mouseX = x;
    mouseY = y;
    lastMove = Date.now();
    if (!cursorVisible) showCursor();
  }

  mouseMoveHandler = (e) => updateCursor(e.clientX, e.clientY);
  window.addEventListener("mousemove", mouseMoveHandler);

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
}