"use strict";

(() => {
  function supported(api) {
    return typeof api?.availability === "function" && typeof api.create === "function";
  }

  function hasExtensionDetector() {
    return typeof globalThis.chrome?.i18n?.detectLanguage === "function";
  }

  async function withTimeout(start, timeoutMs = 5000) {
    const controller = new AbortController();
    let timer;
    let restartTimer;
    const deadline = new Promise((_, reject) => {
      restartTimer = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const error = new Error("브라우저 응답 시간을 초과했습니다. 다시 시도해 주세요.");
          error.name = "TimeoutError";
          reject(error);
          controller.abort(error);
        }, timeoutMs);
      };
      restartTimer();
    });
    try {
      return await Promise.race([start(controller.signal, restartTimer), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  function createModel(api, options = {}, onProgress) {
    return withTimeout(async (signal, restartTimer) => {
      let downloaded = 0;
      const monitor = onProgress && (target => {
        target.addEventListener("downloadprogress", event => {
          if (signal.aborted || !onProgress) return;
          const fraction = Math.min(1, Number(event.loaded) / (Number(event.total) || 1));
          if (fraction > downloaded) {
            downloaded = fraction;
            restartTimer();
          }
          if (Number.isFinite(fraction)) onProgress(Math.max(0, Math.round(fraction * 100)));
        }, { signal });
      });
      try {
        const instance = await api.create({ ...options, signal, ...(monitor ? { monitor } : {}) });
        if (signal.aborted) instance.destroy();
        return instance;
      } finally {
        // The download monitor is only needed until create() settles.
        onProgress = null;
      }
    }, onProgress ? 30000 : 5000);
  }

  globalThis.NyanKatDragTranslation = { supported, hasExtensionDetector, withTimeout, createModel };
})();
