"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function harness(initial = {}) {
  const stored = structuredClone(initial);
  const writes = [];
  const elements = new Map();
  const timers = new Map();
  let nextTimer = 0;
  let failWrite = false;
  let heldWrite = null;
  const waitingWrites = [];
  const controlIds = [
    "inputMode", "showPositionHandle", "buttonSize", "opacity", "downSpeed", "fastDownSpeed",
    "gestureUpShort", "gestureUpLong", "gestureShort", "gestureMedium", "gestureLong"
  ];
  for (const id of [...controlIds, "enabled", "disabledSites", "gestureDisabledSites", "scrollControls", "status",
    "buttonControls", "gestureControls", "distanceError"]) {
    elements.set(id, { id, value: "", listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; } });
  }
  elements.get("scrollControls").querySelectorAll = () =>
    controlIds.map(id => elements.get(id));
  const chrome = { storage: { sync: {
    get(defaults, callback) {
      const result = structuredClone({ ...defaults, ...stored });
      if (callback) callback(result);
      else return Promise.resolve(result);
    },
    async set(values) {
      writes.push(structuredClone(values));
      if (failWrite) throw new Error("Storage quota exceeded");
      if (heldWrite) await new Promise(resolve => waitingWrites.push(resolve));
      Object.assign(stored, structuredClone(values));
    }
  } } };
  const context = vm.createContext({
    chrome, URL,
    document: { querySelector: selector => elements.get(selector.slice(1)) },
    window: {
      setTimeout(fn) { timers.set(++nextTimer, fn); return nextTimer; },
      clearTimeout(id) { timers.delete(id); }
    }
  });
  for (const filename of ["floating-scroll-sites.js", "floating-scroll-preferences.js", "scroll-settings.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", filename), "utf8"), context, { filename });
  }
  function change(id, value) {
    const target = elements.get(id);
    if (["enabled", "showPositionHandle"].includes(id)) target.checked = value;
    else target.value = String(value);
    (target.listeners.change || elements.get("scrollControls").listeners.input)({ target });
  }
  async function flush() {
    for (const [id, fn] of [...timers]) { timers.delete(id); fn(); }
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  }
  return {
    stored, writes, elements, change, flush,
    fail() { failWrite = true; },
    recover() { failWrite = false; },
    hold() { heldWrite = true; },
    release() { heldWrite = false; waitingWrites.splice(0).forEach(resolve => resolve()); }
  };
}

test("editing scroll speed preserves a newly moved position and external site exclusions", async () => {
  const h = harness();
  h.stored.floatingScrollSettings = { downSpeed: 7.5, opacity: 0.7, position: { x: 0.2, y: 0.8 } };
  h.stored.floatingScrollDisabledSites = ["new.example.com"];
  h.change("downSpeed", 12);
  await h.flush();
  assert.deepEqual(h.stored.floatingScrollSettings.position, { x: 0.2, y: 0.8 });
  assert.equal(h.stored.floatingScrollSettings.opacity, 0.7);
  assert.equal(h.stored.floatingScrollSettings.downSpeed, 12);
  assert.deepEqual(h.stored.floatingScrollDisabledSites, ["new.example.com"]);
  assert.deepEqual(Object.keys(h.writes[0]), ["floatingScrollSettings"]);
});

test("the position handle checkbox defaults on and saves without replacing current position", async () => {
  const h = harness();
  assert.equal(h.elements.get("showPositionHandle").checked, true);
  h.stored.floatingScrollSettings = { opacity: 0.65, position: { x: 0.3, y: 0.7 } };
  h.change("showPositionHandle", true);
  await h.flush();
  assert.equal(h.stored.floatingScrollSettings.showPositionHandle, true);
  assert.equal(h.stored.floatingScrollSettings.opacity, 0.65);
  assert.deepEqual(h.stored.floatingScrollSettings.position, { x: 0.3, y: 0.7 });

  h.change("showPositionHandle", false);
  await h.flush();
  assert.equal(h.stored.floatingScrollSettings.showPositionHandle, false);
});

test("the position handle checkbox restores its saved value and follows the enabled control", () => {
  const h = harness({ floatingScrollSettings: { enabled: false, showPositionHandle: true } });
  assert.equal(h.elements.get("showPositionHandle").checked, true);
  assert.equal(h.elements.get("showPositionHandle").disabled, true);
  h.change("enabled", true);
  assert.equal(h.elements.get("showPositionHandle").disabled, false);
});

test("editing exclusions does not overwrite scroll settings from another page", async () => {
  const h = harness();
  h.stored.floatingScrollSettings = { enabled: false, downSpeed: 19 };
  h.change("disabledSites", "example.com\nhttps://example.org/path");
  await h.flush();
  assert.deepEqual(h.stored.floatingScrollSettings, { enabled: false, downSpeed: 19 });
  assert.deepEqual(h.stored.floatingScrollDisabledSites, ["example.com", "example.org"]);
  assert.deepEqual(Object.keys(h.writes[0]), ["floatingScrollDisabledSites"]);
});

test("fresh installs start in gesture mode with the requested thresholds and no gesture exclusions", () => {
  const h = harness();
  assert.equal(h.elements.get("inputMode").value, "gesture");
  assert.deepEqual(["gestureUpShort", "gestureUpLong", "gestureShort", "gestureMedium", "gestureLong"]
    .map(id => h.elements.get(id).value), ["6", "150", "24", "150", "330"]);
  assert.equal(h.elements.get("gestureDisabledSites").value, "");
  assert.ok(h.elements.get("disabledSites").value.includes("accounts.google.com"));
});

test("legacy settings start in button mode and switching modes retains both sets of controls", async () => {
  const h = harness({ floatingScrollSettings: { buttonSize: 50 } });
  assert.equal(h.elements.get("inputMode").value, "button");
  assert.equal(h.elements.get("gestureControls").hidden, true);
  h.change("inputMode", "gesture");
  assert.equal(h.elements.get("buttonControls").hidden, true);
  assert.equal(h.elements.get("gestureControls").hidden, false);
  h.change("gestureMedium", 120);
  await h.flush();
  assert.equal(h.stored.floatingScrollSettings.buttonSize, 50);
  assert.equal(h.stored.floatingScrollSettings.inputMode, "gesture");
  assert.deepEqual(h.stored.floatingScrollSettings.gestureDistances, { upShort: 6, upLong: 150, short: 24, medium: 120, long: 330 });
  const reopened = harness(h.stored);
  assert.equal(reopened.elements.get("gestureMedium").value, "120");
  reopened.change("inputMode", "button");
  await reopened.flush();
  assert.equal(reopened.stored.floatingScrollSettings.gestureDistances.medium, 120);
});

test("incomplete or overlapping thresholds are saved only after the full set is valid", async () => {
  const h = harness();
  h.change("gestureShort", "");
  await h.flush();
  assert.equal(h.writes.length, 0);
  assert.equal(h.elements.get("distanceError").hidden, false);
  h.change("gestureShort", 150);
  await h.flush();
  assert.equal(h.writes.length, 0);
  h.change("gestureMedium", 160);
  await h.flush();
  assert.equal(h.elements.get("distanceError").hidden, true);
  assert.deepEqual(h.stored.floatingScrollSettings.gestureDistances, { upShort: 6, upLong: 150, short: 150, medium: 160, long: 330 });
  h.change("gestureUpShort", 150);
  await h.flush();
  assert.equal(h.elements.get("distanceError").hidden, false);
  h.change("gestureUpLong", 200);
  await h.flush();
  assert.equal(h.stored.floatingScrollSettings.gestureDistances.upShort, 150);
  assert.equal(h.stored.floatingScrollSettings.gestureDistances.upLong, 200);
});

test("both exclusion lists can be edited together and retried independently after a failed save", async () => {
  const h = harness({ floatingScrollDisabledSites: ["old.example"], floatingScrollGestureDisabledSites: ["gesture.example"] });
  h.fail();
  h.change("disabledSites", "https://button.example/path");
  h.change("gestureDisabledSites", "gesture.example\nhttps://another.example/test");
  await h.flush();
  assert.equal(h.elements.get("status").textContent, "저장 실패");
  h.recover();
  h.change("gestureDisabledSites", "updated.example");
  await h.flush();
  assert.deepEqual(h.stored.floatingScrollDisabledSites, ["button.example"]);
  assert.deepEqual(h.stored.floatingScrollGestureDisabledSites, ["updated.example"]);
});

test("older custom downward thresholds are preserved while upward thresholds get defaults", () => {
  const h = harness({ floatingScrollSettings: { inputMode: "gesture", gestureDistances: { short: 31, medium: 91, long: 201 } } });
  assert.deepEqual(["gestureUpShort", "gestureUpLong", "gestureShort", "gestureMedium", "gestureLong"]
    .map(id => h.elements.get(id).value), ["6", "150", "31", "91", "201"]);
});

test("overlapping scroll saves merge into the preceding completed write", async () => {
  const h = harness();
  h.hold();
  h.change("downSpeed", 12);
  await h.flush();
  h.change("opacity", 0.6);
  await h.flush();
  assert.equal(h.writes.length, 1, "the later save waits for the earlier write");
  h.release();
  await h.flush();
  assert.equal(h.writes.length, 2);
  assert.equal(h.stored.floatingScrollSettings.downSpeed, 12);
  assert.equal(h.stored.floatingScrollSettings.opacity, 0.6);
});

test("storage failures remain visible instead of turning into a false saved status", async () => {
  const h = harness();
  h.fail();
  h.change("downSpeed", 12);
  await h.flush();
  assert.equal(h.elements.get("status").textContent, "저장 실패");
  await h.flush();
  assert.equal(h.elements.get("status").textContent, "저장 실패");
});

test("a later edit retries failed settings without discarding newer input", async () => {
  const h = harness();
  h.fail();
  h.change("downSpeed", 12);
  h.change("opacity", 0.6);
  await h.flush();
  h.recover();
  h.change("downSpeed", 15);
  await h.flush();
  assert.equal(h.stored.floatingScrollSettings.downSpeed, 15);
  assert.equal(h.stored.floatingScrollSettings.opacity, 0.6);
  assert.equal(h.elements.get("status").textContent, "저장됨");
});
