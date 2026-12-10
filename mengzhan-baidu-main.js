(() => {
  const requestEvent = "nyankat-mengzhan-popup-request";
  const resultEvent = "nyankat-mengzhan-popup-result";
  const cancelEvent = "nyankat-mengzhan-popup-cancel";
  const captureTimeout = 15_000;
  const articleDuplicateGrace = 1_000;
  let activeCapture;

  function getDestination(rawUrl, action) {
    if (typeof rawUrl !== "string" && !(rawUrl instanceof URL)) {
      return null;
    }

    let url;
    try {
      url = new URL(rawUrl, document.baseURI);
    } catch {
      return null;
    }
    if (url.username || url.password) {
      return null;
    }

    if (action === "resource") {
      return url.origin === location.origin && /^\/resource\/[A-Za-z0-9_-]+\/?$/.test(url.pathname) ? url : null;
    }
    return url.origin === "https://pan.baidu.com" && /^\/s\/[A-Za-z0-9_-]+\/?$/.test(url.pathname) ? url : null;
  }

  function matchesControl(button, action) {
    if (!(button instanceof HTMLButtonElement) || !button.isConnected || button.disabled) {
      return false;
    }
    const label = button.textContent.trim();
    if (action === "resource") {
      return /^\/article\/[0-9]{6,7}\/?$/.test(location.pathname) &&
        button.matches(".download-info button.el-button") && label === "百度网盘下载";
    }
    return action === "baidu" && /^\/resource\/[A-Za-z0-9_-]+\/?$/.test(location.pathname) &&
      button.matches(".download-page-box button.el-button--primary") && label === "前往下载";
  }

  document.addEventListener(requestEvent, (event) => {
    const { action, token, invoke } = event.detail || {};
    const button = event.target;
    if (typeof token !== "string" || !matchesControl(button, action)) {
      return;
    }
    if (activeCapture?.destination) {
      activeCapture.restore();
    }
    if (activeCapture) {
      return;
    }

    const originalOpen = window.open;
    const pathname = location.pathname;
    const capture = { destination: null, restore };
    let timer;

    function restore() {
      if (activeCapture !== capture) {
        return;
      }
      activeCapture = null;
      clearTimeout(timer);
      button.removeEventListener(cancelEvent, cancel);
      window.removeEventListener("pagehide", restore);
      if (window.open === captureOpen) {
        window.open = originalOpen;
      }
    }

    function cancel(event) {
      if (event.detail === token) {
        restore();
      }
    }

    function captureOpen(...args) {
      const destination = activeCapture === capture && pathname === location.pathname && getDestination(args[0], action);
      if (!destination) {
        return Reflect.apply(originalOpen, this, args);
      }

      // A site retry can add query parameters to the same destination. Forward its first open only.
      const key = destination.origin + destination.pathname.replace(/\/$/, "");
      if (capture.destination) {
        return key === capture.destination ? null : Reflect.apply(originalOpen, this, args);
      }
      capture.destination = key;
      if (action === "resource") {
        clearTimeout(timer);
        timer = setTimeout(restore, articleDuplicateGrace);
      }
      button.dispatchEvent(new CustomEvent(resultEvent, { detail: { token, destination: destination.href } }));
      return null;
    }

    try {
      window.open = captureOpen;
    } catch {
      return;
    }
    if (window.open !== captureOpen) {
      return;
    }

    // Keep the capture armed for an asynchronous site handler. Normal popups retain the native behavior.
    activeCapture = capture;
    timer = setTimeout(restore, captureTimeout);
    button.addEventListener(cancelEvent, cancel);
    window.addEventListener("pagehide", restore);
    event.preventDefault();
    if (invoke === true) {
      button.click();
    }
  }, true);
})();
