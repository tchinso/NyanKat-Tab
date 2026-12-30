"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function harness(initial = {}) {
  const stored = structuredClone(initial);
  const writes = [];
  const messages = [];
  const elements = new Map();
  const timers = new Map();
  let nextTimer = 0;
  let failSettings = false;
  let failSites = false;
  let held = false;
  const waiting = [];
  const ids = [
    "gestureEnabled", "buttonEnabled", "gestureControls", "buttonControls",
    "showPositionHandle", "buttonSize", "opacity", "middleButtonGestures",
    "gestureDownSpeed", "gestureFastDownSpeed", "gestureExtraFastDownSpeed",
    "buttonDownSpeed", "buttonFastDownSpeed",
    "gestureUpShort", "gestureUpMedium", "gestureUpLong",
    "gestureShort", "gestureMedium", "gestureExtra", "gestureLong",
    "disabledSites", "gestureDisabledSites", "distanceError", "status"
  ];
  for (const id of ids) {
    elements.set(id, {
      id, value: "", listeners: {}, dataset: {}, attributes: {},
      addEventListener(type, fn) { this.listeners[type] = fn; },
      setAttribute(name, value) { this.attributes[name] = String(value); },
      removeAttribute(name) { delete this.attributes[name]; }
    });
  }
  elements.get("distanceError").hidden = true;
  const documentElement = { dataset: {} };
  let context;
  const chrome = {
    runtime: {
      async sendMessage(message) {
        assert.equal(message.type, "nyankat-scroll-update-settings");
        messages.push(structuredClone(message));
        if (failSettings) throw new Error("Storage quota exceeded");
        if (held) await new Promise(resolve => waiting.push(resolve));
        const prior = stored.floatingScrollSettings || {
          ...context.NyanKatScrollPreferences.DEFAULT_FEATURE_SETTINGS,
          gestureDistances: context.NyanKatScrollPreferences.DEFAULT_GESTURE_DISTANCES,
          showPositionHandle: true, buttonSize: 72, opacity: 0.2,
          middleButtonGestures: false, position: { x: 1, y: 0.5 }
        };
        stored.floatingScrollSettings = structuredClone({
          ...prior,
          ...context.NyanKatScrollPreferences.normalizeFeatureSettings(prior),
          gestureDistances: context.NyanKatScrollPreferences.normalizeStoredGestureDistances(prior),
          ...message.changes
        });
        return { ok: true };
      }
    },
    storage: { sync: {
      get(keys, callback) {
        assert.ok(Array.isArray(keys), "settings must be read without nested object defaults");
        const result = structuredClone(Object.fromEntries(
          keys.filter(key => Object.hasOwn(stored, key)).map(key => [key, stored[key]])
        ));
        if (callback) callback(result);
        else return Promise.resolve(result);
      },
      async set(values) {
        writes.push(structuredClone(values));
        if (failSites) throw new Error("Storage quota exceeded");
        Object.assign(stored, structuredClone(values));
      }
    } }
  };
  context = vm.createContext({
    chrome, URL,
    document: { documentElement, querySelector: selector => elements.get(selector.slice(1)) },
    window: {
      setTimeout(fn) { timers.set(++nextTimer, fn); return nextTimer; },
      clearTimeout(id) { timers.delete(id); }
    }
  });
  for (const filename of ["floating-scroll-sites.js", "floating-scroll-preferences.js", "scroll-settings.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", filename), "utf8"), context, { filename });
  }

  const gestureIds = new Set([
    "middleButtonGestures", "gestureDownSpeed", "gestureFastDownSpeed", "gestureExtraFastDownSpeed",
    "gestureUpShort", "gestureUpMedium", "gestureUpLong", "gestureShort", "gestureMedium", "gestureExtra",
    "gestureLong", "gestureDisabledSites"
  ]);
  const checkboxes = new Set(["gestureEnabled", "buttonEnabled", "showPositionHandle", "middleButtonGestures"]);

  function change(id, value, type = "change") {
    const target = elements.get(id);
    if (checkboxes.has(id)) target.checked = value;
    else target.value = String(value);
    const handler = target.listeners[type] ||
      elements.get(gestureIds.has(id) ? "gestureControls" : "buttonControls").listeners[type];
    assert.ok(handler, "no " + type + " handler for " + id);
    handler({ target, type });
  }

  async function flush() {
    for (const [id, fn] of [...timers]) { timers.delete(id); fn(); }
    for (let i = 0; i < 24; i += 1) await Promise.resolve();
  }

  return {
    stored, writes, messages, elements, documentElement, change, flush,
    failSettings() { failSettings = true; },
    recoverSettings() { failSettings = false; },
    failSites() { failSites = true; },
    recoverSites() { failSites = false; },
    hold() { held = true; },
    release() { held = false; waiting.splice(0).forEach(resolve => resolve()); }
  };
}

const distanceIds = ["gestureUpShort", "gestureUpMedium", "gestureUpLong",
  "gestureShort", "gestureMedium", "gestureExtra", "gestureLong"];
const values = (h, ids) => ids.map(id => h.elements.get(id).value);
const plain = value => JSON.parse(JSON.stringify(value));

test("new settings show independent controls and requested default distances and speeds", () => {
  const h = harness();
  assert.equal(h.documentElement.dataset.settingsReady, "true");
  assert.equal(h.elements.get("gestureEnabled").checked, true);
  assert.equal(h.elements.get("buttonEnabled").checked, false);
  assert.equal(h.elements.get("gestureControls").disabled, false);
  assert.equal(h.elements.get("buttonControls").disabled, true);
  assert.deepEqual(values(h, distanceIds), ["6", "150", "330", "6", "120", "240", "330"]);
  assert.deepEqual(values(h, ["gestureDownSpeed", "gestureFastDownSpeed", "gestureExtraFastDownSpeed",
    "buttonDownSpeed", "buttonFastDownSpeed"]), ["2", "20", "60", "2", "20"]);
  assert.equal(h.elements.get("middleButtonGestures").checked, false);
  assert.equal(h.elements.get("gestureDisabledSites").value, "");
  assert.ok(h.elements.get("disabledSites").value.includes("accounts.google.com"));
});

test("legacy mode and customized values are restored without coupling the controls", () => {
  const h = harness({ floatingScrollSettings: {
    enabled: true, inputMode: "button", downSpeed: 11, fastDownSpeed: 36, extraFastDownSpeed: 55,
    gestureDistances: { short: 31, medium: 91, long: 201 }, position: { x: 0.3, y: 0.7 }
  } });
  assert.equal(h.elements.get("gestureEnabled").checked, false);
  assert.equal(h.elements.get("buttonEnabled").checked, true);
  assert.deepEqual(values(h, ["gestureDownSpeed", "gestureFastDownSpeed", "gestureExtraFastDownSpeed",
    "buttonDownSpeed", "buttonFastDownSpeed"]), ["11", "36", "55", "11", "36"]);
  assert.deepEqual(values(h, distanceIds), ["6", "150", "330", "31", "91", "146", "201"]);
});

test("legacy default distances and speeds migrate without losing the active gesture mode", () => {
  const h = harness({ floatingScrollSettings: {
    enabled: true, inputMode: "gesture", downSpeed: 7.5, fastDownSpeed: 45, extraFastDownSpeed: 70,
    gestureDistances: {
      upShort: 6, upMedium: 78, upLong: 150, short: 24, medium: 150, extra: 240, long: 330
    }
  } });
  assert.equal(h.elements.get("gestureEnabled").checked, true);
  assert.equal(h.elements.get("buttonEnabled").checked, false);
  assert.deepEqual(values(h, distanceIds), ["6", "150", "330", "6", "120", "240", "330"]);
  assert.deepEqual(values(h, ["gestureDownSpeed", "gestureFastDownSpeed", "gestureExtraFastDownSpeed",
    "buttonDownSpeed", "buttonFastDownSpeed"]), ["2", "20", "60", "2", "20"]);
});

test("legacy distance-only settings retain customized downward thresholds", () => {
  const h = harness({ floatingScrollSettings: {
    gestureDistances: { short: 31, medium: 91, long: 201 }
  } });
  assert.deepEqual(values(h, distanceIds), ["6", "150", "330", "31", "91", "146", "201"]);
  assert.equal(h.elements.get("gestureEnabled").checked, false);
  assert.equal(h.elements.get("buttonEnabled").checked, true);
});

test("each toggle changes only its own feature and section", async () => {
  const h = harness();
  h.change("buttonEnabled", true);
  assert.equal(h.elements.get("buttonControls").disabled, false);
  assert.equal(h.elements.get("gestureControls").disabled, false);
  h.change("gestureEnabled", false);
  assert.equal(h.elements.get("gestureControls").disabled, true);
  assert.equal(h.elements.get("buttonControls").disabled, false);
  await h.flush();
  assert.deepEqual(h.messages[0].changes, { buttonEnabled: true, gestureEnabled: false });
  assert.equal(h.stored.floatingScrollSettings.buttonEnabled, true);
  assert.equal(h.stored.floatingScrollSettings.gestureEnabled, false);
});

test("gesture and button speeds save independently without overwriting position or unknown fields", async () => {
  const h = harness({ floatingScrollSettings: {
    gestureEnabled: true, buttonEnabled: true, gestureDownSpeed: 3, buttonDownSpeed: 9,
    position: { x: 0.3, y: 0.7 }, futureSetting: "keep"
  } });
  h.stored.floatingScrollSettings.position = { x: 0.2, y: 0.8 };
  h.change("gestureDownSpeed", 12);
  await h.flush();
  assert.deepEqual(h.messages[0].changes, { gestureDownSpeed: 12 });
  assert.equal(h.stored.floatingScrollSettings.buttonDownSpeed, 9);
  assert.deepEqual(h.stored.floatingScrollSettings.position, { x: 0.2, y: 0.8 });
  assert.equal(h.stored.floatingScrollSettings.futureSetting, "keep");

  h.change("buttonDownSpeed", 16);
  await h.flush();
  assert.equal(h.stored.floatingScrollSettings.buttonDownSpeed, 16);
  assert.equal(h.stored.floatingScrollSettings.gestureDownSpeed, 12);
  const reopened = harness(h.stored);
  assert.equal(reopened.elements.get("gestureDownSpeed").value, "12");
  assert.equal(reopened.elements.get("buttonDownSpeed").value, "16");
});

test("gesture distance errors do not block the other feature or exclusions", async () => {
  const h = harness();
  h.change("buttonEnabled", true);
  h.change("gestureMedium", 5);
  assert.equal(h.elements.get("distanceError").hidden, false);
  assert.equal(h.elements.get("gestureMedium").attributes["aria-invalid"], "true");
  h.change("buttonDownSpeed", 11);
  h.change("gestureDisabledSites", "https://gesture.example/path");
  await h.flush();
  assert.equal(h.stored.floatingScrollSettings.buttonDownSpeed, 11);
  assert.deepEqual(h.stored.floatingScrollGestureDisabledSites, ["gesture.example"]);
  assert.equal(Object.hasOwn(h.messages[0].changes, "gestureDistances"), false);
  assert.equal(h.elements.get("status").textContent, "거리 확인");

  h.change("gestureMedium", 130);
  await h.flush();
  assert.equal(h.elements.get("distanceError").hidden, true);
  assert.equal(h.elements.get("gestureMedium").attributes["aria-invalid"], undefined);
  assert.deepEqual(h.stored.floatingScrollSettings.gestureDistances, {
    upShort: 6, upMedium: 150, upLong: 330, short: 6, medium: 130, extra: 240, long: 330
  });
  assert.equal(h.elements.get("status").textContent, "저장됨");
});

test("separate exclusion lists save without touching the other feature or its settings", async () => {
  const h = harness({ floatingScrollDisabledSites: ["old.example"],
    floatingScrollGestureDisabledSites: ["gesture.example"] });
  h.stored.floatingScrollSettings = { buttonEnabled: false, gestureDownSpeed: 19 };
  h.change("disabledSites", "https://button.example/path");
  h.change("gestureDisabledSites", "gesture.example\nhttps://another.example/test");
  await h.flush();
  assert.deepEqual(h.stored.floatingScrollSettings, { buttonEnabled: false, gestureDownSpeed: 19 });
  assert.deepEqual(h.stored.floatingScrollDisabledSites, ["button.example"]);
  assert.deepEqual(h.stored.floatingScrollGestureDisabledSites, ["gesture.example", "another.example"]);
  assert.equal(h.messages.length, 0);
});

test("settings failures stay visible and a later edit retries without losing newer values", async () => {
  const h = harness();
  h.failSettings();
  h.change("gestureDownSpeed", 12);
  h.change("opacity", 0.6);
  await h.flush();
  assert.equal(h.elements.get("status").textContent, "저장 실패");
  h.recoverSettings();
  h.change("gestureDownSpeed", 15);
  await h.flush();
  assert.equal(h.stored.floatingScrollSettings.gestureDownSpeed, 15);
  assert.equal(h.stored.floatingScrollSettings.opacity, 0.6);
  assert.equal(h.elements.get("status").textContent, "저장됨");
});

test("a failed site save does not retry a successful settings edit over later changes", async () => {
  const h = harness();
  h.failSites();
  h.change("gestureDownSpeed", 3);
  h.change("disabledSites", "first.example");
  await h.flush();
  assert.equal(h.elements.get("status").textContent, "저장 실패");
  h.stored.floatingScrollSettings.gestureDownSpeed = 9;
  h.recoverSites();
  h.change("opacity", 0.5);
  await h.flush();
  assert.deepEqual(h.messages.at(-1).changes, { opacity: 0.5 });
  assert.equal(h.stored.floatingScrollSettings.gestureDownSpeed, 9);
  assert.deepEqual(h.stored.floatingScrollDisabledSites, ["first.example"]);
});

test("overlapping edits are saved in order", async () => {
  const h = harness();
  h.hold();
  h.change("gestureDownSpeed", 12);
  await h.flush();
  h.change("opacity", 0.6);
  await h.flush();
  assert.equal(h.messages.length, 1);
  h.release();
  await h.flush();
  assert.equal(h.messages.length, 2);
  assert.equal(h.stored.floatingScrollSettings.gestureDownSpeed, 12);
  assert.equal(h.stored.floatingScrollSettings.opacity, 0.6);
});

test("an empty numeric input remains visibly unsaved after a pending save completes", async () => {
  const h = harness();
  h.hold();
  h.change("gestureDownSpeed", 12, "input");
  await h.flush();
  h.change("gestureDownSpeed", "", "input");
  assert.equal(h.elements.get("status").textContent, "값 확인");
  assert.equal(h.elements.get("gestureDownSpeed").attributes["aria-invalid"], "true");
  h.release();
  await h.flush();
  assert.equal(h.elements.get("status").textContent, "값 확인");
  h.change("gestureDownSpeed", 100, "input");
  await h.flush();
  assert.equal(h.stored.floatingScrollSettings.gestureDownSpeed, 12);
  assert.equal(h.elements.get("gestureDownSpeed").value, "100");
  assert.equal(h.elements.get("gestureDownSpeed").attributes["aria-invalid"], "true");
  assert.equal(h.elements.get("status").textContent, "값 확인");
  h.change("gestureDownSpeed", 80);
  await h.flush();
  assert.equal(h.stored.floatingScrollSettings.gestureDownSpeed, 80);
  assert.equal(h.elements.get("gestureDownSpeed").value, "80");
  assert.equal(h.elements.get("gestureDownSpeed").attributes["aria-invalid"], undefined);
  assert.equal(h.elements.get("status").textContent, "저장됨");
});

test("an out-of-range edit cannot silently save a different value", async () => {
  const h = harness();
  h.change("buttonDownSpeed", 12, "input");
  h.change("buttonDownSpeed", 999, "input");
  await h.flush();
  assert.equal(h.messages.length, 0);
  assert.equal(h.elements.get("buttonDownSpeed").value, "999");
  assert.equal(h.elements.get("buttonDownSpeed").attributes["aria-invalid"], "true");
  assert.equal(h.elements.get("status").textContent, "값 확인");
  h.change("buttonDownSpeed", 20, "input");
  await h.flush();
  assert.equal(h.stored.floatingScrollSettings.buttonDownSpeed, 20);
  assert.equal(h.elements.get("status").textContent, "저장됨");
});

test("settings markup groups controls by feature with direction labels and separate exclusions", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "scroll-settings.html"), "utf8");
  const gestureStart = html.indexOf('aria-labelledby="gestureTitle"');
  const buttonStart = html.indexOf('aria-labelledby="buttonTitle"');
  const gesture = html.slice(gestureStart, buttonStart);
  const button = html.slice(buttonStart);
  assert.ok(gestureStart >= 0 && buttonStart > gestureStart);
  for (const id of ["gestureEnabled", "gestureDownSpeed", "gestureFastDownSpeed",
    "gestureExtraFastDownSpeed", ...distanceIds, "gestureDisabledSites"]) {
    assert.match(gesture, new RegExp('id="' + id + '"'));
  }
  for (const id of ["buttonEnabled", "buttonDownSpeed", "buttonFastDownSpeed",
    "buttonSize", "opacity", "showPositionHandle", "disabledSites"]) {
    assert.match(button, new RegExp('id="' + id + '"'));
  }
  assert.match(gesture, /↑ 위로/);
  assert.match(gesture, /↓ 아래로/);
  assert.match(button, /🔽 일반/);
  assert.match(button, /⏬ 빠르게/);
  assert.match(button, /⬆️ 맨 위 · ⬇️ 맨 아래/);
  assert.equal((html.match(/<summary>제외 사이트<\/summary>/g) || []).length, 2);
  assert.doesNotMatch(html, /id="inputMode"|95% 지점|95%로/);
});

function preferences() {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "floating-scroll-preferences.js"), "utf8"), context);
  return context.NyanKatScrollPreferences;
}

test("gesture distance validation accepts complete legacy or seven-value shapes", () => {
  const { DEFAULT_GESTURE_DISTANCES, isValidGestureDistances, normalizeGestureDistances } = preferences();
  const three = { short: 24, medium: 150, long: 330 };
  const five = { upShort: 4, upLong: 90, short: 8, medium: 55, long: 132 };
  const seven = { upShort: 4, upMedium: 47, upLong: 90, short: 8, medium: 55, extra: 93, long: 132 };
  assert.equal(isValidGestureDistances(three), true);
  assert.equal(isValidGestureDistances(five), true);
  assert.equal(isValidGestureDistances(seven), true);
  assert.deepEqual(plain(normalizeGestureDistances(three)), {
    upShort: 6, upMedium: 150, upLong: 330, short: 24, medium: 150, extra: 240, long: 330
  });
  assert.deepEqual(plain(normalizeGestureDistances(five)), seven);
  assert.deepEqual(plain(normalizeGestureDistances(seven)), seven);
  for (const invalid of [
    { ...three, upShort: 2 }, { ...three, upMedium: 2 }, { ...three, extra: 2 },
    { ...five, upMedium: 47 }, { ...five, extra: 93 }, { ...seven, upMedium: 4 },
    { ...seven, extra: 140 }, { short: 0, medium: 1, long: 2 },
    { short: 1.5, medium: 2, long: 3 }, { ...three, short: "24" }
  ]) assert.equal(isValidGestureDistances(invalid), false);
  assert.deepEqual(plain(normalizeGestureDistances({ short: 1, medium: 2 })), plain(DEFAULT_GESTURE_DISTANCES));
});

test("legacy migration expands adjacent boundaries within safe integer limits", () => {
  const { normalizeGestureDistances } = preferences();
  const max = Number.MAX_SAFE_INTEGER;
  assert.deepEqual(plain(normalizeGestureDistances({ upShort: 4, upLong: 5, short: 1, medium: 2, long: 3 })), {
    upShort: 4, upMedium: 5, upLong: 6, short: 1, medium: 2, extra: 3, long: 4
  });
  assert.deepEqual(plain(normalizeGestureDistances({
    upShort: max - 1, upLong: max, short: 1, medium: max - 1, long: max
  })), {
    upShort: max - 2, upMedium: max - 1, upLong: max,
    short: 1, medium: max - 2, extra: max - 1, long: max
  });
  assert.deepEqual(plain(normalizeGestureDistances({ short: max - 2, medium: max - 1, long: max })), {
    upShort: 6, upMedium: 150, upLong: 330,
    short: max - 3, medium: max - 2, extra: max - 1, long: max
  });
});
