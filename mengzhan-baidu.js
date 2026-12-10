(() => {
  const settingKey = "mengzhanBaiduEnabled";
  const requestEvent = "nyankat-mengzhan-popup-request";
  const resultEvent = "nyankat-mengzhan-popup-result";
  const cancelEvent = "nyankat-mengzhan-popup-cancel";
  const articlePath = /^\/article\/[0-9]{6,7}\/?$/;
  const resourcePath = /^\/resource\/[A-Za-z0-9_-]+\/?$/;
  const sharePath = /^\/s\/[A-Za-z0-9_-]+\/?$/;
  const vipLabel = "使用VIP获取";
  const resourceLabel = "百度网盘下载";
  const downloadLabel = "前往下载";
  const vipTimeout = 30_000;
  const resourceTimeout = 35_000;
  const captureTimeout = 15_000;
  const codeTimeout = 8_000;
  let enabled = false;
  let settingChanged = false;
  let articleController;
  let activeArticleButton;
  let resourceController;

  function isReadyButton(button) {
    return !button.matches(":disabled, [aria-disabled='true']") &&
      button.getClientRects().length > 0 && getComputedStyle(button).visibility === "visible";
  }

  function findButton(scope, selector, label) {
    return Array.from(scope.querySelectorAll(selector)).find((button) =>
      button.textContent.trim() === label && isReadyButton(button));
  }

  function findCode() {
    for (const button of document.querySelectorAll(".download-page-box button.el-button--info")) {
      if (!isReadyButton(button)) {
        continue;
      }
      const match = button.textContent.trim().match(/^提取码\s*(?:[（(]\s*点击复制\s*[）)])?\s*[:：]\s*([A-Za-z0-9]+)\s*$/);
      if (match) {
        return match[1];
      }
    }
    return null;
  }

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
        attributeFilter: ["class", "disabled", "aria-disabled", "hidden", "style"],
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
    return url.origin === "https://pan.baidu.com" && sharePath.test(url.pathname) ? url : null;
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

  async function followArticle(button, isVip, signal) {
    const pathname = location.pathname;
    const info = button.closest(".download-info");
    const row = info.closest(".download-item") || info;
    const onlyDownload = document.querySelectorAll(".download-info").length === 1;
    const downloadButton = isVip ? await waitFor(() => {
      if (location.pathname !== pathname) {
        return null;
      }
      if (row.isConnected) {
        return findButton(row, ".download-info button.el-button", resourceLabel);
      }
      // Also handle a complete rerender of the sole download row.
      if (onlyDownload && document.querySelectorAll(".download-info").length === 1) {
        return findButton(document, ".download-info button.el-button", resourceLabel);
      }
      return null;
    }, vipTimeout, signal) : button;

    if (!downloadButton || location.pathname !== pathname) {
      return;
    }
    activeArticleButton = downloadButton;
    const captured = await capturePopup(downloadButton, "resource", isVip, signal);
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
      const button = await waitFor(() => location.pathname === pathname &&
        findButton(document, ".download-page-box button.el-button--primary", downloadLabel), resourceTimeout, signal);
      if (!button) {
        return;
      }
      captured = await capturePopup(button, "baidu", true, signal);
      if (!captured || signal.aborted) {
        return;
      }
      const target = captured.destination;
      let code = findCode();
      if (!code && !target.searchParams.getAll("pwd").some(Boolean)) {
        code = await waitFor(findCode, codeTimeout, signal);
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
    const button = event.target instanceof Element && event.target.closest(".download-info button.el-button");
    if (!button || !isReadyButton(button)) {
      return;
    }
    const label = button.textContent.trim();
    const isVip = label === vipLabel && button.classList.contains("el-button--primary");
    if (!isVip && label !== resourceLabel) {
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
    followArticle(button, isVip, articleController.signal).catch(() => {}).finally(() => {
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
