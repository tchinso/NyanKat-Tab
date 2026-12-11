"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const modelsScript = fs.readFileSync(path.join(__dirname, "..", "drag-hover-translation-models.js"), "utf8");
const script = fs.readFileSync(path.join(__dirname, "..", "drag-hover-translation-host.js"), "utf8");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

async function settle() {
  for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve));
}

function harness(options = {}) {
  const elements = new Map();
  for (const id of ["#result", "#prepare", "#close"]) {
    elements.set(id, {
      textContent: "", hidden: false, disabled: false, listeners: new Map(),
      addEventListener(name, callback) { this.listeners.set(name, callback); },
      click() { this.listeners.get("click")?.(); }
    });
  }
  const messages = [];
  const listeners = new Map();
  const parent = { postMessage(message) { messages.push(message); } };
  const state = {
    detectorReady: options.detectorReady !== false,
    translatorReady: options.translatorReady !== false,
    detectorCreate: 0,
    translatorCreate: 0,
    translatorAttempts: 0,
    detections: 0,
    extensionDetections: 0,
    translates: 0,
    activation: false,
    translated: options.translated || "안녕하세요",
    translationWait: options.translationWait || null
  };
  const LanguageDetector = {
    async availability() {
      return options.detectorAvailability?.() ?? (state.detectorReady ? "available" : "downloadable");
    },
    create() {
      if (!state.detectorReady) assert.equal(state.activation, true, "download starts in the iframe click");
      state.detectorReady = true;
      state.detectorCreate += 1;
      return Promise.resolve({
        async detect(input) { state.detections += 1; return [{ detectedLanguage: options.detectLanguage?.(input) || options.detectedLanguage || "en", confidence: 0.99 }]; },
        destroy() {}
      });
    }
  };
  const chrome = options.detectExtensionLanguage ? {
    i18n: {
      async detectLanguage(input) {
        state.extensionDetections += 1;
        return options.detectExtensionLanguage(input);
      }
    }
  } : undefined;
  const Translator = {
    async availability(pair) { return options.translatorAvailability?.(pair) || (state.translatorReady ? "available" : "downloadable"); },
    create(pair) {
      assert.equal(pair.targetLanguage, "ko");
      assert.ok(["en", "ja"].includes(pair.sourceLanguage));
      state.translatorAttempts += 1;
      if (options.translatorCreation) {
        const creation = options.translatorCreation(pair);
        if (creation) return creation;
      }
      if (!state.translatorReady && !options.allowDelayedCreate && !state.activation) {
        throw new Error("model download needs a fresh click");
      }
      state.translatorReady = true;
      state.translatorCreate += 1;
      return Promise.resolve({
        async translate(input) {
          state.translates += 1;
          return state.translationWait && input === "First sentence" ? state.translationWait.promise : state.translated;
        },
        destroy() {}
      });
    }
  };
  const document = {
    body: { scrollHeight: 80 },
    querySelector(id) { return elements.get(id); },
    permissionsPolicy: { allowsFeature(feature) { return feature !== options.blockedFeature; } }
  };
  const window = { addEventListener(type, callback) { listeners.set(type, callback); } };
  const timers = new Map();
  let nextTimerId = 0;
  const context = vm.createContext({
    window, document, parent, location: { hash: "#test-token" },
    LanguageDetector, Translator, chrome, ResizeObserver: class { observe() {} },
    requestAnimationFrame(callback) { callback(); }, AbortController, DOMException, Promise, Map, Error,
    setTimeout(callback, delay) {
      const id = ++nextTimerId;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); }
  });
  vm.runInContext(modelsScript, context);
  vm.runInContext(script, context);
  return {
    state, messages, elements,
    translate(text, language) {
      listeners.get("message")({
        source: parent,
        data: { channel: "nyankat-drag-hover-translation", token: "test-token", type: "translate", text, language }
      });
    },
    clickPrepare() { state.activation = true; try { elements.get("#prepare").click(); } finally { state.activation = false; } },
    expireDeadline(delay) {
      const matches = [...timers.entries()].filter(([, timer]) => timer.delay === delay);
      assert.equal(matches.length, 1);
      const [id, { callback }] = matches[0];
      timers.delete(id);
      callback();
    }
  };
}

test("available browser models detect the selected language and show Korean locally", async () => {
  const h = harness({ detectExtensionLanguage: () => ({ isReliable: true, languages: [{ language: "ja", percentage: 100 }] }) });
  h.translate("Hello world");
  await settle();
  assert.equal(h.elements.get("#result").textContent, "안녕하세요");
  assert.equal(h.state.detectorCreate, 1);
  assert.equal(h.state.extensionDetections, 0);
  assert.equal(h.state.translatorCreate, 1);
  assert.equal(h.state.translates, 1);
  assert.equal(h.elements.get("#prepare").hidden, true);
});

test("the extension detects language without preparing a downloadable browser detector", async () => {
  const h = harness({
    detectorReady: false,
    detectExtensionLanguage(input) {
      assert.equal(input, "This English selection can be detected locally.");
      return { isReliable: true, languages: [{ language: "en", percentage: 100 }] };
    }
  });
  h.translate("This English selection can be detected locally.");
  await settle();
  assert.equal(h.state.detectorCreate, 0);
  assert.equal(h.state.extensionDetections, 1);
  assert.equal(h.state.translates, 1);
  assert.equal(h.elements.get("#result").textContent, "안녕하세요");
  assert.equal(h.elements.get("#prepare").hidden, true);
});

test("extension detection still prompts to prepare a downloadable translator", async () => {
  const h = harness({
    detectorReady: false,
    translatorReady: false,
    detectExtensionLanguage: () => ({ isReliable: true, languages: [{ language: "en", percentage: 100 }] })
  });
  h.translate("This English selection needs a translation model.");
  await settle();
  assert.equal(h.state.detectorCreate, 0);
  assert.equal(h.state.translatorAttempts, 0);
  assert.equal(h.elements.get("#prepare").textContent, "번역 모델 준비");
  assert.equal(h.elements.get("#prepare").disabled, false);
  h.clickPrepare();
  await settle();
  assert.equal(h.state.translatorCreate, 1);
  assert.equal(h.elements.get("#result").textContent, "안녕하세요");
});

test("short selections can use script or page language when extension detection is unreliable", async () => {
  const translatedLanguages = [];
  const h = harness({
    detectorReady: false,
    detectExtensionLanguage: () => ({ isReliable: false, languages: [{ language: "es", percentage: 100 }] }),
    translatorCreation(pair) { translatedLanguages.push(pair.sourceLanguage); }
  });
  h.translate("こんにちは", "en-US");
  await settle();
  assert.equal(h.elements.get("#result").textContent, "안녕하세요");

  h.translate("Hello world", "en-US");
  await settle();
  assert.equal(h.elements.get("#result").textContent, "안녕하세요");
  assert.deepEqual(translatedLanguages, ["ja", "en"]);
});

test("extension detection can run when the browser language detector is blocked", async () => {
  const h = harness({
    blockedFeature: "language-detector",
    detectExtensionLanguage: () => ({ isReliable: true, languages: [{ language: "en", percentage: 100 }] })
  });
  h.translate("This page has a language detector policy.");
  await settle();
  assert.equal(h.state.detectorCreate, 0);
  assert.equal(h.state.extensionDetections, 1);
  assert.equal(h.elements.get("#result").textContent, "안녕하세요");
});

test("extension detection can run when checking the browser language detector stalls", async () => {
  const wait = deferred();
  const h = harness({
    detectorAvailability: () => wait.promise,
    detectExtensionLanguage: () => ({ isReliable: true, languages: [{ language: "en", percentage: 100 }] })
  });
  h.translate("This text has a stalled detector status check.");
  await settle();
  h.expireDeadline(5000);
  await settle();
  assert.equal(h.state.detectorCreate, 0);
  assert.equal(h.state.extensionDetections, 1);
  assert.equal(h.elements.get("#result").textContent, "안녕하세요");
});

test("a stalled translation model preparation can be retried", async () => {
  const wait = deferred();
  let attempts = 0;
  let firstSignal;
  let lateDestroyed = false;
  const h = harness({
    translatorReady: false,
    translatorCreation(pair) {
      attempts += 1;
      if (attempts !== 1) return null;
      firstSignal = pair.signal;
      return wait.promise;
    }
  });
  h.translate("This translation model can be retried.");
  await settle();
  h.clickPrepare();
  assert.equal(h.elements.get("#prepare").disabled, true);

  h.expireDeadline(30000);
  await settle();
  assert.equal(firstSignal.aborted, true);
  assert.equal(h.elements.get("#prepare").hidden, false);
  assert.equal(h.elements.get("#prepare").disabled, false);
  h.clickPrepare();
  await settle();
  assert.equal(attempts, 2);
  assert.equal(h.elements.get("#result").textContent, "안녕하세요");

  wait.resolve({ destroy() { lateDestroyed = true; } });
  await settle();
  assert.equal(lateDestroyed, true);
  assert.equal(h.elements.get("#result").textContent, "안녕하세요");
});

test("a delayed translator download falls back to a direct click", async () => {
  const h = harness({ detectorReady: false, translatorReady: false });
  h.translate("Hello world");
  await settle();
  assert.equal(h.elements.get("#prepare").textContent, "언어 감지 모델 준비");
  assert.equal(h.state.detectorCreate, 0);
  h.clickPrepare();
  await settle();
  assert.equal(h.elements.get("#prepare").textContent, "번역 모델 준비");
  assert.equal(h.state.translatorCreate, 0);
  assert.equal(h.state.translatorAttempts, 1);
  h.clickPrepare();
  await settle();
  assert.equal(h.elements.get("#result").textContent, "안녕하세요");
});

test("detector preparation also attempts the detected translation pair", async () => {
  const h = harness({ detectorReady: false, translatorReady: false, allowDelayedCreate: true });
  h.translate("Hello world");
  await settle();
  h.clickPrepare();
  await settle();
  assert.equal(h.state.detectorCreate, 1);
  assert.equal(h.state.translatorCreate, 1);
  assert.equal(h.elements.get("#result").textContent, "안녕하세요");
  assert.equal(h.elements.get("#prepare").hidden, true);
});

test("a stale translation cannot replace the current selection", async () => {
  const wait = deferred();
  const h = harness({ translationWait: wait, translated: "둘째 문장" });
  h.translate("First sentence");
  await settle();
  h.translate("Second sentence");
  await settle();
  wait.resolve("첫 문장");
  await settle();
  assert.equal(h.elements.get("#result").textContent, "둘째 문장");
});

test("progress and failure from an older model download do not replace a newer translation", async () => {
  const wait = deferred();
  let downloadProgress;
  const h = harness({
    translated: "새 문장의 번역",
    detectLanguage: input => input === "Old English sentence" ? "en" : "ja",
    translatorAvailability: pair => pair.sourceLanguage === "en" ? "downloadable" : "available",
    translatorCreation(pair) {
      if (pair.sourceLanguage !== "en") return null;
      pair.monitor({ addEventListener(_name, callback) { downloadProgress = callback; } });
      return wait.promise;
    }
  });
  h.translate("Old English sentence");
  await settle();
  h.clickPrepare();
  h.translate("New Japanese sentence");
  await settle();
  assert.equal(h.elements.get("#result").textContent, "새 문장의 번역");

  downloadProgress({ loaded: 0.5, total: 1 });
  assert.equal(h.elements.get("#result").textContent, "새 문장의 번역");
  wait.reject(new Error("download failed"));
  await settle();
  assert.equal(h.elements.get("#result").textContent, "새 문장의 번역");
  assert.equal(h.elements.get("#prepare").hidden, true);
});

test("an older failed model download releases preparation for the current selected language", async () => {
  const wait = deferred();
  const h = harness({
    detectLanguage: input => input === "Old English sentence" ? "en" : "ja",
    translatorAvailability: () => "downloadable",
    translatorCreation: pair => pair.sourceLanguage === "en" ? wait.promise : null
  });
  h.translate("Old English sentence");
  await settle();
  h.clickPrepare();
  h.translate("New Japanese sentence");
  await settle();
  assert.equal(h.elements.get("#prepare").disabled, true);
  wait.reject(new Error("download failed"));
  await settle();
  assert.equal(h.elements.get("#prepare").hidden, false);
  assert.equal(h.elements.get("#prepare").disabled, false);
  h.clickPrepare();
  await settle();
  assert.equal(h.elements.get("#result").textContent, "안녕하세요");
});
