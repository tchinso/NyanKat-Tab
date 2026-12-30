(() => {
  const controls = globalThis.NyanKatMengzhanControls;
  if (!controls) {
    return;
  }
  const settingKey = "mengzhanBaiduEnabled";
  const requestEvent = "nyankat-mengzhan-popup-request";
  const resultEvent = "nyankat-mengzhan-popup-result";
  const cancelEvent = "nyankat-mengzhan-popup-cancel";
  const articlePath = /^\/article\/[0-9]{6,7}\/?$/;
  const resourcePath = /^\/resource\/[A-Za-z0-9_-]+\/?$/;
  const sharePath = /^\/s\/[A-Za-z0-9_-]+\/?$/;
  const vipTimeout = 30_000;
  const resourceTimeout = 35_000;
  const captureTimeout = 15_000;
  const codeTimeout = 8_000;
  let enabled = false;
  let settingChanged = false;
  let articleController;
  let activeArticleButton;
  let resourceController;

  function waitFor(find, timeout, signal) {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve(null);
        return;
      }
      const observer = new MutationObserver(check);
      const timer = setTimeout(cancel, timeout);

      function finish(value) {
        clearTimeout(timer);
        observer.disconnect();
        signal.removeEventListener("abort", cancel);
        resolve(value);
      }

      function cancel() {
        finish(null);
      }

      function check() {
        const value = find();
        if (value) {
          finish(value);
        }
      }

      signal.addEventListener("abort", cancel, { once: true });
      observer.observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          "class", "disabled", "aria-disabled", "hidden", "style",
          "role", "aria-label", "aria-hidden", "inert", "aria-level", "href", "title"
        ],
      });
      check();
    });
  }

  function validDestination(rawUrl, action) {
    if (typeof rawUrl !== "string") {
      return null;
    }
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      return null;
    }
    if (url.username || url.password) {
      return null;
    }
    if (action === "resource") {
      return url.origin === location.origin && resourcePath.test(url.pathname) ? url : null;
    }
    const surls = url.searchParams.getAll("surl");
    const shareInit = url.pathname === "/share/init" && surls.length === 1 &&
      /^[A-Za-z0-9_-]{1,128}$/.test(surls[0]);
    return url.origin === "https://pan.baidu.com" &&
      (sharePath.test(url.pathname) || shareInit) ? url : null;
  }

  function capturePopup(button, action, invoke, signal) {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve(null);
        return;
      }
      const token = crypto.getRandomValues(new Uint32Array(4)).join("-");
      const timer = setTimeout(cancel, captureTimeout);

      function release() {
        button.dispatchEvent(new CustomEvent(cancelEvent, { detail: token }));
      }

      function finish(destination) {
        clearTimeout(timer);
        button.removeEventListener(resultEvent, onResult);
        signal.removeEventListener("abort", cancel);
        if (!destination) {
          release();
        }
        resolve(destination ? { destination, release } : null);
      }

      function cancel() {
        finish(null);
      }

      function onResult(event) {
        if (event.detail?.token === token) {
          finish(validDestination(event.detail.destination, action));
        }
      }

      button.addEventListener(resultEvent, onResult);
      signal.addEventListener("abort", cancel, { once: true });
      const request = new CustomEvent(requestEvent, {
        bubbles: true,
        cancelable: true,
        detail: { action, token, invoke },
      });
      if (button.dispatchEvent(request)) {
        cancel();
      }
    });
  }

  async function followArticle(context, signal) {
    const pathname = location.pathname;
    const downloadButton = context.kind === "vip" ? await waitFor(() => {
      if (location.pathname !== pathname) {
        return null;
      }
      return controls.findResourceControl(context);
    }, vipTimeout, signal) : context.control;

    if (!downloadButton || location.pathname !== pathname) {
      return;
    }
    activeArticleButton = downloadButton;
    const captured = await capturePopup(downloadButton, "resource", context.kind === "vip", signal);
    if (!captured) {
      return;
    }
    let opened = false;
    try {
      if (!signal.aborted && location.pathname === pathname) {
        const response = await chrome.runtime.sendMessage({
          type: "nyankat-mengzhan-open-resource", url: captured.destination.href,
        });
        opened = response?.ok === true;
      }
    } finally {
      if (!opened) {
        captured.release();
      }
    }
  }

  async function followResource() {
    const pathname = location.pathname;
    const reservation = await chrome.runtime.sendMessage({ type: "nyankat-mengzhan-get-resource" });
    if (!reservation?.ok) {
      return;
    }

    const controller = new AbortController();
    resourceController = controller;
    const { signal } = controller;
    let captured;
    let success = false;
    try {
      const context = await waitFor(() => location.pathname === pathname &&
        controls.findResourcePageContext(), resourceTimeout, signal);
      if (!context) {
        return;
      }
      let target;
      if (context.destination) {
        // Direct share links do not need a synthetic click or popup interception.
        target = validDestination(context.destination, "baidu");
      } else {
        captured = await capturePopup(context.control, "baidu", true, signal);
        target = captured?.destination;
      }
      if (!target || signal.aborted) {
        return;
      }
      let code = null;
      if (!target.searchParams.getAll("pwd").some(Boolean)) {
        code = controls.findExtractionCode(context);
        if (!code) {
          code = await waitFor(() => location.pathname === pathname &&
            controls.findExtractionCode(context), codeTimeout, signal);
        }
      }
      if (!signal.aborted && location.pathname === pathname) {
        const response = await chrome.runtime.sendMessage({ type: "nyankat-mengzhan-open-baidu", url: target.href, code });
        success = response?.ok === true;
      }
    } finally {
      resourceController = null;
      if (!success) {
        captured?.release();
        await chrome.runtime.sendMessage({ type: "nyankat-mengzhan-resource-failed" });
      }
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && Object.hasOwn(changes, settingKey)) {
      settingChanged = true;
      const { newValue = true } = changes[settingKey];
      enabled = newValue === true;
      if (!enabled) {
        articleController?.abort();
        resourceController?.abort();
      }
    }
  });
  chrome.storage.sync.get({ [settingKey]: true }).then((settings) => {
    if (!settingChanged) {
      enabled = settings[settingKey] === true;
    }
  }).catch(() => {});

  document.addEventListener("click", (event) => {
    if (!enabled || !event.isTrusted || !articlePath.test(location.pathname)) {
      return;
    }
    const button = controls.getArticleControl(event.target);
    if (!button || !controls.isReadyControl(button)) {
      return;
    }
    const context = controls.getArticleContext(button);
    if (!context) {
      return;
    }
    if (articleController) {
      if (button === activeArticleButton) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      return;
    }

    articleController = new AbortController();
    followArticle(context, articleController.signal).catch(() => {}).finally(() => {
      articleController = null;
      activeArticleButton = null;
    });
  }, true);

  window.addEventListener("pagehide", () => {
    articleController?.abort();
    resourceController?.abort();
  });

  if (resourcePath.test(location.pathname)) {
    followResource().catch(() => {});
  }
})();
