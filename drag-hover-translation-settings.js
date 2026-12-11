"use strict";

(() => {
  const { withTimeout, createModel, supported, hasExtensionDetector } = NyanKatDragTranslation;
  const CHANNEL = "nyankat-drag-hover-translation-settings";
  const token = location.hash.slice(1);
  document.querySelector("#close").addEventListener("click", () => {
    if (parent === window) window.close();
    else parent.postMessage({ channel: CHANNEL, token, type: "dismiss" }, "*");
  });
  const enabled = document.querySelector("#enabled");
  const settingStatus = document.querySelector("#settingStatus");
  const detectorStatus = document.querySelector("#detectorStatus");
  const translatorStatus = document.querySelector("#translatorStatus");
  const prepareButton = document.querySelector("#prepareModels");
  const language = document.querySelector("#language");
  const useExtensionDetector = hasExtensionDetector();
  let preparing = false;
  let detectorState = "checking";
  let translatorState = "checking";
  let detectorCheckId = 0;
  let translatorCheckId = 0;
  let savedEnabled = false;

  function canPrepareDetector() {
    return !useExtensionDetector && supported(window.LanguageDetector) && detectorState !== "unavailable";
  }

  function updatePrepareButton() {
    const translatorCanPrepare = supported(window.Translator) && translatorState !== "unavailable";
    prepareButton.disabled = preparing || (!canPrepareDetector() && !translatorCanPrepare);
  }

  function progress(element, label, current = () => true) {
    return percent => {
      if (current()) element.textContent = label + " 다운로드 중… " + percent + "%";
    };
  }

  function preparationError(error) {
    return error?.name === "TimeoutError" ? "모델 다운로드가 지연되었습니다. 다시 시도해 주세요."
      : "모델을 준비하지 못했습니다. 브라우저의 AI 설정과 인터넷 연결을 확인해 주세요.";
  }

  async function checkDetector() {
    const id = ++detectorCheckId;
    if (preparing) return;
    if (useExtensionDetector) {
      detectorStatus.textContent = "언어 감지: 바로 사용할 수 있습니다.";
      return;
    }
    if (!supported(window.LanguageDetector)) {
      detectorState = "unavailable";
      detectorStatus.textContent = "언어 감지: 이 브라우저에서 API를 사용할 수 없습니다.";
      updatePrepareButton();
      return;
    }
    try {
      const state = await withTimeout(() => LanguageDetector.availability());
      if (preparing || id !== detectorCheckId) return;
      detectorState = state;
      detectorStatus.textContent = state === "available" ? "언어 감지: 모델이 준비되었습니다."
        : state === "unavailable" ? "언어 감지: 이 기기에서 모델을 사용할 수 없습니다."
        : "언어 감지: 모델 다운로드가 필요합니다.";
    } catch {
      if (preparing || id !== detectorCheckId) return;
      detectorState = "unknown";
      detectorStatus.textContent = "언어 감지: 모델 상태를 확인하지 못했습니다.";
    }
    updatePrepareButton();
  }

  async function checkTranslator() {
    const id = ++translatorCheckId;
    if (preparing) return;
    if (!supported(window.Translator)) {
      translatorState = "unavailable";
      translatorStatus.textContent = "번역: 이 브라우저에서 API를 사용할 수 없습니다.";
      updatePrepareButton();
      return;
    }
    try {
      const pair = { sourceLanguage: language.value, targetLanguage: "ko" };
      const state = await withTimeout(() => Translator.availability(pair));
      if (preparing || id !== translatorCheckId) return;
      translatorState = state;
      translatorStatus.textContent = state === "available" ? "번역: 선택한 언어의 모델이 준비되었습니다."
        : state === "unavailable" ? "번역: 이 언어쌍은 브라우저에서 지원하지 않습니다."
        : "번역: 선택한 언어의 모델 다운로드가 필요합니다.";
    } catch {
      if (preparing || id !== translatorCheckId) return;
      translatorState = "unknown";
      translatorStatus.textContent = "번역: 모델 상태를 확인하지 못했습니다.";
    }
    updatePrepareButton();
  }

  prepareButton.addEventListener("click", () => {
    if (preparing) return;
    preparing = true;
    detectorCheckId += 1;
    translatorCheckId += 1;
    updatePrepareButton();
    const selected = language.value;
    const tasks = [];

    // Start any needed downloads during this click to keep user activation.
    if (canPrepareDetector()) {
      detectorStatus.textContent = "언어 감지: 모델 준비 중…";
      tasks.push(createModel(LanguageDetector, {}, progress(detectorStatus, "언어 감지 모델")).then(instance => {
        instance.destroy();
        detectorState = "available";
        detectorStatus.textContent = "언어 감지: 모델이 준비되었습니다.";
      }).catch(error => {
        detectorState = "unknown";
        detectorStatus.textContent = "언어 감지: " + preparationError(error);
      }));
    }

    if (supported(window.Translator) && translatorState !== "unavailable") {
      translatorStatus.textContent = "번역: 모델 준비 중…";
      tasks.push(createModel(Translator, { sourceLanguage: selected, targetLanguage: "ko" },
        progress(translatorStatus, "번역 모델", () => language.value === selected)).then(instance => {
        instance.destroy();
        if (language.value === selected) {
          translatorState = "available";
          translatorStatus.textContent = "번역: 선택한 언어의 모델이 준비되었습니다.";
        }
      }).catch(error => {
        if (language.value === selected) {
          translatorState = "unknown";
          translatorStatus.textContent = "번역: " + preparationError(error);
        }
      }));
    }

    void Promise.all(tasks).finally(() => {
      preparing = false;
      updatePrepareButton();
      if (language.value !== selected) void checkTranslator();
    });
  });

  language.addEventListener("change", () => {
    translatorState = "checking";
    translatorStatus.textContent = "번역: 상태 확인 중…";
    void checkTranslator();
  });
  enabled.disabled = true;
  chrome.storage.sync.get({ enableDragHoverTranslation: false }, values => {
    if (chrome.runtime.lastError) {
      settingStatus.textContent = "설정을 불러오지 못했습니다. 다시 열어 주세요.";
      return;
    }
    savedEnabled = values.enableDragHoverTranslation === true;
    enabled.checked = savedEnabled;
    enabled.disabled = false;
  });
  enabled.addEventListener("change", () => {
    const value = enabled.checked;
    enabled.disabled = true;
    chrome.storage.sync.set({ enableDragHoverTranslation: value }, () => {
      if (chrome.runtime.lastError) {
        enabled.checked = savedEnabled;
        settingStatus.textContent = "저장 실패";
      } else {
        savedEnabled = value;
        settingStatus.textContent = "저장됨";
      }
      enabled.disabled = false;
    });
  });
  void checkDetector();
  void checkTranslator();
})();
