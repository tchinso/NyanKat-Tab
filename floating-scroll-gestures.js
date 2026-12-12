"use strict";

(() => {
  const labels = {
    top: "↑ 페이지 최상단으로 이동",
    slowUp: "↑ 천천히 위로 스크롤",
    slow: "↓ 천천히 아래로 스크롤",
    fast: "↓ 빠르게 아래로 스크롤",
    nearBottom: "↓ 페이지 95% 지점으로 이동"
  };

  function getAction(dx, dy, thresholds) {
    if (Math.abs(dy) <= Math.abs(dx)) return null;
    if (dy <= -thresholds.upLong) return "top";
    if (dy <= -thresholds.upShort) return "slowUp";
    if (dy >= thresholds.long) return "nearBottom";
    if (dy >= thresholds.medium) return "fast";
    if (dy >= thresholds.short) return "slow";
    return null;
  }

  function createOverlay() {
    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "all: initial !important; display: block !important; position: fixed !important; inset: 0 !important; pointer-events: none !important; z-index: 2147483647 !important;";
    const shadow = host.attachShadow({ mode: "closed" });
    const canvas = document.createElement("canvas");
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    canvas.style.cssText = "position:absolute; inset:0; width:100%; height:100%;";
    const label = document.createElement("div");
    label.style.cssText = "position:absolute; left:50%; bottom:12%; transform:translateX(-50%); padding:8px 14px; border-radius:8px; background:#202332; color:white; font:600 16px/1.45 system-ui,sans-serif; white-space:nowrap;";
    label.hidden = true;
    shadow.append(canvas, label);
    document.documentElement.appendChild(host);
    const context = canvas.getContext("2d");
    if (context) {
      context.lineWidth = 4;
      context.lineCap = "round";
      context.strokeStyle = "#785bdf";
      context.shadowColor = "#fff";
      context.shadowBlur = 2;
    }
    return { host, label, context };
  }

  function attach({ thresholds, onAction }) {
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    let stroke = null;
    let overlay = null;
    let suppressMenuUntil = 0;
    let allowNextMenuUntil = 0;

    function clearStroke() {
      const previous = stroke;
      stroke = null;
      overlay?.host.remove();
      overlay = null;
      if (previous?.target.hasPointerCapture?.(previous.id)) {
        previous.target.releasePointerCapture(previous.id);
      }
    }

    function updateStroke(event) {
      const x = event.clientX;
      const y = event.clientY;
      const dx = x - stroke.startX;
      const dy = y - stroke.startY;
      const action = getAction(dx, dy, thresholds);
      if (!overlay && (action || Math.hypot(dx, dy) >= 4)) {
        overlay = createOverlay();
        // Keep tracking an established stroke when the pointer crosses a frame.
        if (stroke.target.isConnected && stroke.target.setPointerCapture && event.buttons === 2) {
          try { stroke.target.setPointerCapture(stroke.id); } catch { /* Pointer already released. */ }
        }
      }
      if (overlay) {
        const { context, label } = overlay;
        if (context && (x !== stroke.x || y !== stroke.y)) {
          context.beginPath();
          context.moveTo(stroke.x, stroke.y);
          context.lineTo(x, y);
          context.stroke();
        }
        if (stroke.action !== action) {
          label.textContent = labels[action] || "";
          label.hidden = !action;
        }
        stroke.x = x;
        stroke.y = y;
      }
      stroke.action = action;
    }

    window.addEventListener("pointerdown", (event) => {
      clearStroke();
      suppressMenuUntil = 0;
      const allowMenu = performance.now() < allowNextMenuUntil;
      allowNextMenuUntil = 0;
      if (event.pointerType !== "mouse" || event.button !== 2 || event.buttons !== 2) return;
      if (allowMenu) return;
      stroke = {
        id: event.pointerId, target: event.target,
        startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
        action: null, hadEarlyMenu: false
      };
    }, options);

    window.addEventListener("pointermove", (event) => {
      if (!stroke || stroke.id !== event.pointerId) return;
      if (event.buttons !== 2) return clearStroke();
      updateStroke(event);
    }, options);

    window.addEventListener("pointerup", (event) => {
      if (!stroke || stroke.id !== event.pointerId) return;
      if (event.button !== 2) return clearStroke();
      updateStroke(event);
      const { action, target, hadEarlyMenu } = stroke;
      clearStroke();
      if (action) {
        suppressMenuUntil = performance.now() + 500;
        event.preventDefault();
        onAction(action, target);
      } else if (hadEarlyMenu) {
        // Some browsers open the native menu on press. Reserve the next quick
        // right click for that menu after an unrecognized first click.
        allowNextMenuUntil = performance.now() + 750;
      }
    }, options);

    window.addEventListener("contextmenu", (event) => {
      if (event.button !== 2 || (!stroke && performance.now() >= suppressMenuUntil)) return;
      if (stroke) stroke.hadEarlyMenu = true;
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressMenuUntil = 0;
    }, options);

    for (const type of ["lostpointercapture", "pointercancel"]) {
      window.addEventListener(type, (event) => {
        if (stroke?.id === event.pointerId) clearStroke();
      }, options);
    }
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") clearStroke();
    }, options);
    window.addEventListener("blur", (event) => {
      if (event.target === window) clearStroke();
    }, options);
    window.addEventListener("pagehide", clearStroke, options);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) clearStroke();
    }, options);
    return () => {
      controller.abort();
      clearStroke();
    };
  }

  globalThis.NyanKatScrollGestures = Object.freeze({ attach });
})();
