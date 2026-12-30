"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function harness(trigger = "longClick", deferSettings = false, options = {}) {
  let initialSettings;
  let settingsListener;
  let now = 0;
  let nextTimer = 0;
  const runtimeId = options.runtimeId ?? "abcdefghijklmnopabcdefghijklmnop";
  const ancestorOrigins = options.ancestorOrigins ?? [];
  const isTopFrame = options.isTopFrame ?? false;
  const timers = new Map();
  const listeners = new Map();
  const windowListeners = new Map();
  const requests = [];
  class Element {
    constructor() { this.href = "https://example.com/preview"; this.isConnected = true; }
    closest() { return this; }
    hasAttribute() { return false; }
    contains(node) { return node === this; }
  }
  const link = new Element();
  const document = {
    baseURI: "https://example.com/",
    addEventListener(type, fn) { listeners.set(type, fn); }
  };
  const window = {
    location: options.omitAncestorOrigins ? {} : { ancestorOrigins },
    addEventListener(type, fn, listenerOptions) {
      const entries = windowListeners.get(type) || [];
      entries.push({ fn, options: listenerOptions });
      windowListeners.set(type, entries);
    },
    setTimeout(fn, delay) { timers.set(++nextTimer, { fn, due: now + delay }); return nextTimer; },
    clearTimeout(id) { timers.delete(id); }
  };
  window.top = isTopFrame ? window : {};
  const chrome = {
    runtime: {
      id: runtimeId,
      onMessage: { addListener() {} },
      sendMessage(message, callback) { requests.push(message); callback({ ok: true }); }
    },
    storage: {
      sync: { get(defaults, callback) {
        initialSettings = () => callback({ linkPreviewSettings: { ...defaults.linkPreviewSettings, trigger } });
        if (!deferSettings) initialSettings();
      } },
      onChanged: { addListener(callback) { settingsListener = callback; } }
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "link-preview.js"), "utf8"), {
    window, document, chrome, Element, URL, Date: { now: () => now }
  });
  function makeEvent(overrides = {}) {
    return {
      isTrusted: true, button: 0, buttons: 0, cancelable: true, clientX: 50, clientY: 50,
      composedPath: () => [link],
      preventDefault() { this.prevented = true; },
      stopImmediatePropagation() { this.stopped = true; },
      ...overrides
    };
  }
  function emit(type, overrides = {}) {
    const event = makeEvent(overrides);
    listeners.get(type)?.(event);
    return event;
  }
  function emitWindow(type, overrides = {}) {
    const event = makeEvent(overrides);
    for (const entry of windowListeners.get(type) || []) entry.fn(event);
    return event;
  }
  function advance(ms) {
    now += ms;
    for (const [id, timer] of timers) {
      if (timer.due <= now) { timers.delete(id); timer.fn(); }
    }
  }
  return { emit, emitWindow, advance, requests,
    windowListeners: type => windowListeners.get(type) || [],
    blur: () => emitWindow("blur"),
    initialSettings: () => initialSettings(),
    changeSettings: value => settingsListener({ linkPreviewSettings: { newValue: value } }, "sync") };
}

test("late startup settings cannot re-enable a disabled preview", () => {
  const h = harness("longClick", true);
  h.changeSettings({ enabled: false });
  h.initialSettings();
  h.emit("pointerdown", { buttons: 1 });
  h.advance(500);
  assert.equal(h.requests.length, 0);
});

test("holding a link after the preview opens still suppresses release navigation", () => {
  const h = harness();
  h.emit("pointerdown", { buttons: 1 });
  h.advance(400);
  assert.equal(h.requests.length, 1);
  h.advance(5000);
  h.emit("pointerup");
  const click = h.emit("click");
  assert.equal(click.prevented, true);
  assert.equal(click.stopped, true);
  assert.equal(h.emit("click").prevented, undefined, "suppression consumes only the release click");
});

test("a new short click on a previously previewed link navigates normally", () => {
  const h = harness();
  h.emit("pointerdown", { buttons: 1 });
  h.advance(400);
  h.emit("pointerup");
  // A browser can omit the click after a drag or a changed target.
  h.emit("pointerdown", { buttons: 1 });
  h.advance(50);
  h.emit("pointerup");
  assert.equal(h.emit("click").prevented, undefined);
  assert.equal(h.requests.length, 1);
});

test("a short click never opens a link preview", () => {
  const h = harness();
  h.emit("pointerdown", { buttons: 1 });
  h.advance(50);
  h.emit("pointerup");
  h.advance(500);
  assert.equal(h.requests.length, 0);
  assert.equal(h.emit("click").prevented, undefined);
});

test("losing window focus cancels a pending long click", () => {
  const h = harness();
  h.emit("pointerdown", { buttons: 1 });
  h.blur();
  h.advance(500);
  assert.equal(h.requests.length, 0);
});

test("long hover does not arm while dragging across a link", () => {
  const h = harness("longHover");
  h.emit("pointerover", { buttons: 1 });
  h.advance(1500);
  assert.equal(h.requests.length, 0);
  h.emit("pointerover");
  h.advance(1200);
  assert.equal(h.requests.length, 1);
});

test("native link dragging opens no preview with a retired trigger", () => {
  const h = harness("linkDrag");
  h.emit("pointerdown", { buttons: 1 });
  h.emit("dragstart");
  h.emit("drag");
  h.advance(500);
  assert.equal(h.requests.length, 0);

  h.emit("pointerdown", { buttons: 1 });
  h.advance(400);
  assert.equal(h.requests.length, 1);
});

const PREVIEW_RUNTIME_ID = "abcdefghijklmnopabcdefghijklmnop";
const PREVIEW_ORIGIN = `chrome-extension://${PREVIEW_RUNTIME_ID}`;

test("middle-button presses inside preview content cancel browser auto-scroll", () => {
  for (const ancestorOrigins of [[PREVIEW_ORIGIN], ["https://example.com", PREVIEW_ORIGIN]]) {
    // Settings have not arrived yet, but the guard must already be active.
    const h = harness("longClick", true, {
      runtimeId: PREVIEW_RUNTIME_ID, isTopFrame: false, ancestorOrigins
    });
    const registered = h.windowListeners("mousedown");
    assert.equal(registered.length, 1);
    assert.equal(registered[0].options.capture, true);
    assert.equal(registered[0].options.passive, false);

    const press = h.emitWindow("mousedown", { button: 1, buttons: 4 });
    assert.equal(press.prevented, true);
    assert.equal(press.stopped, undefined, "other handlers still observe the press");

    h.initialSettings();
    for (const type of ["wheel", "auxclick"]) {
      const event = h.emitWindow(type, { button: 1, buttons: 0 });
      assert.equal(event.prevented, undefined, type + " stays untouched");
    }
    assert.equal(h.windowListeners("wheel").length, 0);
    assert.equal(h.windowListeners("auxclick").length, 0);

    // A middle-button drag must not arm the long-click preview request either.
    h.emit("pointerdown", { button: 1, buttons: 4 });
    h.advance(1000);
    assert.equal(h.requests.length, 0);
  }
});

test("middle-button auto-scroll protection only applies to trusted preview presses", () => {
  const otherCases = [
    ["top-level page", { isTopFrame: true, ancestorOrigins: [PREVIEW_ORIGIN] }],
    ["ordinary subframe", { isTopFrame: false, ancestorOrigins: ["https://example.com"] }],
    ["other extension frame", { isTopFrame: false, ancestorOrigins: ["chrome-extension://otherid"] }],
    ["missing ancestor info", { isTopFrame: false, omitAncestorOrigins: true }]
  ];
  for (const [name, options] of otherCases) {
    const h = harness("longClick", false, { runtimeId: PREVIEW_RUNTIME_ID, ...options });
    assert.equal(h.windowListeners("mousedown").length, 0, name + " registers no guard");
    assert.equal(h.emitWindow("mousedown", { button: 1, buttons: 4 }).prevented, undefined, name);
  }

  const h = harness("longClick", false, {
    runtimeId: PREVIEW_RUNTIME_ID, isTopFrame: false, ancestorOrigins: [PREVIEW_ORIGIN]
  });
  const ignoredEvents = [
    ["untrusted", { isTrusted: false, button: 1, buttons: 4 }],
    ["non-cancelable", { button: 1, buttons: 4, cancelable: false }],
    ["left button", { button: 0, buttons: 1 }],
    ["right button", { button: 2, buttons: 2 }]
  ];
  for (const [name, overrides] of ignoredEvents) {
    assert.equal(h.emitWindow("mousedown", overrides).prevented, undefined, name);
  }
});
