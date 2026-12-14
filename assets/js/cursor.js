const useCursor = localStorage.getItem("graip_customCursor") ?? "yes";

let animationId = null;
let mouseMoveHandler = null;
let messageHandler = null;

function cursor() {
  const cursor = document.createElement("div");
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
  // O1-01: z-index cannot beat the top layer, so the orb is a manual popover (top layer).
  // It is re-raised after every showModal()/show() so it stays above every dialog.
  cursor.setAttribute("popover", "manual");
  cursor.style.margin = "0";
  cursor.style.right = "auto";
  cursor.style.bottom = "auto";
  cursor.style.border = "0";
  cursor.style.padding = "0";
  cursor.style.overflow = "visible";
  document.body.appendChild(cursor);
  raiseOrb();

  let cursorVisible = true;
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