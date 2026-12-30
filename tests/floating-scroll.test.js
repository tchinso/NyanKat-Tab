"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");

class FakeElement {
  constructor(tagName, rect = { left: 0, top: 0, width: 160, height: 160 }) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.style = {};
    this.attributes = new Map();
    this.attributes.set("class", "");
    this.rect = rect;
    this.listeners = new Map();
    this.isConnected = false;
    this.pointerCaptures = new Set();
    this._scrollTop = 0;
    this.scrollRequests = [];
    this.scrollHeight = rect.height;
    this.clientHeight = rect.height;
  }

  get scrollTop() { return this._scrollTop; }

  set scrollTop(value) {
    // Match CSS smooth scrolling: assigning scrollTop need not move immediately.
    if (this.style.scrollBehavior === "smooth") return;
    this._scrollTop = value;
  }

  scrollTo(options) {
    this.scrollRequests.push(options);
    if (options.behavior === "instant") this._scrollTop = options.top;
    else this.scrollTop = options.top;
  }

  get classList() {
    const element = this;
    return {
      contains(name) { return element.className.split(/\s+/).includes(name); },
      add(name) { element.className = [...new Set([...element.className.split(/\s+/).filter(Boolean), name])].join(" "); },
      remove(name) { element.className = element.className.split(/\s+/).filter((value) => value && value !== name).join(" "); }
    };
  }

  get className() {
    return this.attributes.get("class") || "";
  }

  set className(value) {
    this.attributes.set("class", String(value));
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "class") this.className = String(value);
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  append(...elements) {
    for (const element of elements) {
      element.parentElement = this;
      element.isConnected = this.isConnected;
      this.children.push(element);
    }
  }

  appendChild(element) { this.append(element); return element; }

  attachShadow() {
    this.shadow = new FakeElement("shadow-root");
    return this.shadow;
  }

  getContext() { return null; }

  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    this.parentElement = null;
    this.isConnected = false;
  }

  contains(candidate) {
    return candidate === this || this.children.some((child) => child.contains(candidate));
  }

  getBoundingClientRect() {
    return {
      ...this.rect,
      right: this.rect.left + this.rect.width,
      bottom: this.rect.top + this.rect.height
    };
  }

  addEventListener(name, listener) {
    const listeners = this.listeners.get(name) || [];
    listeners.push(listener);
    this.listeners.set(name, listeners);
  }

  dispatch(name, values = {}) {
    const event = {
      type: name, target: this, currentTarget: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      ...values
    };
    for (const listener of this.listeners.get(name) || []) listener(event);
    return event;
  }

  setPointerCapture(pointerId) {
    this.pointerCaptures.add(pointerId);
  }

  hasPointerCapture(pointerId) {
    return this.pointerCaptures.has(pointerId);
  }

  releasePointerCapture(pointerId) {
    this.pointerCaptures.delete(pointerId);
  }

  querySelectorAll(selector) {
    return this.descendants().filter((element) => element.matches(selector));
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  descendants() {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }

  matches(selector) {
    return selector.split(",").some((part) => {
      const item = part.trim();
      if (item === "body *") return this.tagName !== "BODY";
      if (item === ":fullscreen" || item === ":-webkit-full-screen") return false;
      const tag = item.match(/^[a-z][\w-]*/i)?.[0];
      const classes = [...item.matchAll(/\.([\w-]+)/g)].map((match) => match[1]);
      const attributes = [...item.matchAll(/\[([\w-]+)(?:=[^\]]+)?\]/g)].map((match) => match[1]);
      return (!tag || this.tagName.toLowerCase() === tag.toLowerCase()) &&
        classes.every((name) => this.classList.contains(name)) &&
        attributes.every((name) => this.hasAttribute(name));
    });
  }
}

function makePage(url = "https://www.youtube.com/watch?v=example", settings = {}) {
  const stored = structuredClone({ floatingScrollSettings: { inputMode: "button" }, ...settings });
  function mergedStorageDefault(defaultValue, actualValue) {
    const plain = value => value && typeof value === "object" && !Array.isArray(value);
    if (!plain(defaultValue) || !plain(actualValue)) return actualValue;
    const result = { ...defaultValue };
    for (const [key, value] of Object.entries(actualValue)) {
      result[key] = key in result ? mergedStorageDefault(result[key], value) : value;
    }
    return result;
  }
  const writes = [];
  const storageListeners = [];
  const scrolls = [];
  const observers = [];
  const animationFrames = new Map();
  let nextAnimationFrame = 0;
  let frameTime = 0;
  const timers = new Map();
  let nextTimer = 0;
  let virtualTime = 0;
  const documentListeners = new Map();
  const windowListeners = new Map();
  const html = new FakeElement("html", { left: 0, top: 0, width: 1280, height: 720 });
  html.isConnected = true;
  const body = new FakeElement("body", { left: 0, top: 0, width: 1280, height: 720 });
  html.append(body);
  const location = { href: url, hostname: new URL(url).hostname };

  const document = {
    documentElement: html,
    body,
    scrollingElement: html,
    readyState: "complete",
    fullscreenElement: null,
    webkitFullscreenElement: null,
    hidden: false,
    createElement(tagName) { return new FakeElement(tagName); },
    querySelector(selector) { return html.matches(selector) ? html : html.querySelector(selector); },
    querySelectorAll(selector) { return [html, ...html.descendants()].filter((element) => element.matches(selector)); },
    addEventListener(name, listener, options) {
      const listeners = documentListeners.get(name) || [];
      listeners.push(listener);
      documentListeners.set(name, listeners);
      options?.signal?.addEventListener("abort", () => listeners.splice(listeners.indexOf(listener), 1), { once: true });
    },
    dispatch(name) {
      for (const listener of documentListeners.get(name) || []) listener({ type: name, target: document });
    }
  };
  const window = {
    innerWidth: 1280,
    innerHeight: 720,
    scrollY: 0,
    pageYOffset: 0,
    scrollTo(value) {
      scrolls.push(value);
      html.scrollTo(value);
      this.scrollY = html.scrollTop;
    },
    scrollBy(options, amount) {
      const value = typeof options === "object" ? options : { top: amount };
      html.scrollTo({ ...value, top: html.scrollTop + value.top });
      this.scrollY = html.scrollTop;
    },
    getComputedStyle(element) {
      return { overflowY: "visible", position: element.style.position || "static", ...element.style };
    },
    requestAnimationFrame(callback) { animationFrames.set(++nextAnimationFrame, callback); return nextAnimationFrame; },
    cancelAnimationFrame(id) { animationFrames.delete(id); },
    setTimeout(callback, delay = 0) {
      const id = ++nextTimer;
      timers.set(id, { callback, due: virtualTime + Math.max(0, Number(delay) || 0) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    addEventListener(name, listener, options) {
      const listeners = windowListeners.get(name) || [];
      listeners.push(listener);
      windowListeners.set(name, listeners);
      options?.signal?.addEventListener("abort", () => listeners.splice(listeners.indexOf(listener), 1), { once: true });
    },
    dispatch(name, values = {}) {
      const event = {
      type: name, target: window,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
        stopImmediatePropagation() { this.stopped = true; },
        ...values
      };
      for (const listener of windowListeners.get(name) || []) {
        listener(event);
        if (event.stopped) break;
      }
      return event;
    }
  };
  const chrome = {
    storage: {
      sync: {
        get(query, callback) {
          const result = Array.isArray(query)
            ? Object.fromEntries(query.filter(key => key in stored).map(key => [key, stored[key]]))
            : Object.fromEntries(Object.entries(query).map(([key, value]) => [
              key, key in stored ? mergedStorageDefault(value, stored[key]) : value
            ]));
          callback(structuredClone(result));
        },
        set(settings, callback) {
          writes.push(structuredClone(settings));
          Object.assign(stored, structuredClone(settings));
          callback();
        }
      },
      onChanged: { addListener(listener) { storageListeners.push(listener); } }
    },
    runtime: {
      onMessage: { addListener() {} },
      sendMessage(message) {
        assert.equal(message.type, "nyankat-scroll-update-settings");
        const next = {
          ...stored.floatingScrollSettings,
          ...context.NyanKatScrollPreferences.normalizeFeatureSettings(stored.floatingScrollSettings),
          gestureDistances: context.NyanKatScrollPreferences.normalizeStoredGestureDistances(stored.floatingScrollSettings),
          ...message.changes
        };
        writes.push({ floatingScrollSettings: structuredClone(next) });
        stored.floatingScrollSettings = structuredClone(next);
        return Promise.resolve({ ok: true });
      }
    }
  };
  const context = vm.createContext({
    URL,
    AbortController,
    performance: { now: () => virtualTime },
    Element: FakeElement,
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe() {}
      disconnect() {}
    },
    window,
    document,
    location,
    chrome
  });
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const scrollScripts = manifest.content_scripts.find(entry => entry.js.includes("floating-scroll.js")).js;
  for (const filename of scrollScripts) {
    vm.runInContext(fs.readFileSync(path.join(root, filename), "utf8"), context, { filename });
  }
  function runFrames(count = 1) {
    for (let frame = 0; frame < count; frame += 1) {
      frameTime += 1000 / 60;
      const callbacks = [...animationFrames.values()];
      animationFrames.clear();
      for (const callback of callbacks) callback(frameTime);
    }
  }
  function advanceTime(ms) {
    const target = virtualTime + Math.max(0, Number(ms) || 0);
    while (true) {
      let nextId = null;
      let nextEntry = null;
      for (const [id, entry] of timers) {
        if (entry.due <= target && (!nextEntry || entry.due < nextEntry.due)) {
          nextId = id;
          nextEntry = entry;
        }
      }
      if (!nextEntry) break;
      timers.delete(nextId);
      virtualTime = nextEntry.due;
      nextEntry.callback();
    }
    virtualTime = target;
  }
  return {
    runScript(filename) {
      vm.runInContext(fs.readFileSync(path.join(root, filename), "utf8"), context, { filename });
    },
    document,
    window,
    body,
    location,
    stored,
    writes,
    scrolls,
    runFrames,
    advanceTime,
    pendingTimeouts() {
      return [...timers.values()].map(entry => entry.due - virtualTime).sort((a, b) => a - b);
    },
    documentScroll(height, smooth = false) {
      html.scrollHeight = body.scrollHeight = height;
      html.style.scrollBehavior = smooth ? "smooth" : "auto";
    },
    button() { return document.querySelector("[data-nyankat-floating-scroll]"); },
    handle() { return document.querySelector("[data-nyankat-position-handle]"); },
    updateSettings(settings) {
      Object.assign(stored, structuredClone(settings));
      for (const listener of storageListeners) {
        listener(Object.fromEntries(Object.entries(settings).map(([key, newValue]) => [key, { newValue }])), "sync");
      }
    },
    notifyDomChange(records = [{ type: "childList", target: body }]) {
      for (const observer of observers) observer.callback(records, observer);
      // A visibility check may be scheduled for the next animation frame.
      runFrames();
    }
  };
}

test("the floating button hides during native video fullscreen and returns on exit", () => {
  const page = makePage();
  assert.equal(page.button().style.display, "grid");

  page.document.fullscreenElement = new FakeElement("video");
  page.document.dispatch("fullscreenchange");
  assert.equal(page.button().style.display, "none");

  page.document.fullscreenElement = null;
  page.document.dispatch("fullscreenchange");
  assert.equal(page.button().style.display, "grid");
});

test("legacy settings are read without injecting new nested feature defaults", () => {
  const page = makePage("https://example.com", {
    floatingScrollSettings: { enabled: true, inputMode: "button", downSpeed: 7.5 }
  });
  page.documentScroll(20000);
  assert.ok(page.button(), "the old button mode remains enabled");
  rightPointer(page, "pointerdown", 200);
  rightPointer(page, "pointerup", 550);
  assert.equal(page.scrolls.length, 0, "gesture mode is not spuriously enabled by defaults");
});

function rightPointer(page, type, y, x = 100, target = page.body) {
  return page.window.dispatch(type, {
    target, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse",
    button: type === "pointermove" ? -1 : 2, buttons: type === "pointerup" ? 0 : 2
  });
}

test("custom gesture boundaries preview and execute each action, with ordinary right clicks preserved", () => {
  const page = makePage("https://example.com", {
    floatingScrollSettings: { inputMode: "gesture", gestureDistances: { upShort: 10, upLong: 90, short: 35, medium: 70, long: 140 } }
  });
  page.documentScroll(20000);
  assert.equal(page.button(), null);
  function preview() {
    const overlay = page.document.documentElement.children.find(child => child.shadow);
    return overlay?.shadow.children.find(child => child.tagName === "DIV" && !child.hidden)?.textContent;
  }
  function begin() { rightPointer(page, "pointerdown", 200); }
  function move(dy) { rightPointer(page, "pointermove", 200 + dy); }
  function release(dy) { rightPointer(page, "pointerup", 200 + dy); }
  function contextMenu() { return page.window.dispatch("contextmenu", { button: 2 }).defaultPrevented; }

  begin();
  move(34);
  assert.equal(preview(), undefined);
  release(34);
  assert.ok(!contextMenu());
  page.runFrames(8);
  assert.equal(page.window.scrollY, 0);

  begin();
  move(35);
  assert.match(preview(), /천천히/);
  move(70);
  assert.match(preview(), /빠르게/);
  move(105);
  assert.match(preview(), /매우 빠르게/);
  move(140);
  assert.match(preview(), /최하단/);
  assert.equal(page.scrolls.length, 0, "preview never runs the action");
  release(140);
  assert.equal(preview(), undefined);
  assert.ok(contextMenu());
  assert.equal(page.scrolls.at(-1).top, 20000 - 720);

  begin();
  move(-9);
  assert.equal(preview(), undefined);
  move(-10);
  assert.match(preview(), /천천히 위로/);
  move(-35);
  assert.match(preview(), /천천히 위로/);
  move(-50);
  assert.match(preview(), /빠르게 위로/);
  move(-89);
  assert.match(preview(), /빠르게 위로/);
  move(-90);
  assert.match(preview(), /최상단/);
  release(-90);
  assert.equal(page.scrolls.at(-1).top, 0);
  begin();
  release(0);
  assert.ok(!contextMenu());

  begin(); move(35); release(35);
  page.runFrames(8);
  const slowDistance = page.window.scrollY;
  page.window.dispatch("keydown");
  begin(); move(70); release(70);
  page.runFrames(8);
  assert.ok(slowDistance > 0 && page.window.scrollY - slowDistance > slowDistance);
});

test("switching modes or excluding the current site during a stroke cancels the gesture", () => {
  const page = makePage("https://example.com");
  const settings = { inputMode: "gesture" };
  page.documentScroll(20000);
  page.updateSettings({ floatingScrollSettings: settings });
  for (const change of [
    { floatingScrollSettings: { inputMode: "button" } },
    { floatingScrollGestureDisabledSites: ["example.com"] }
  ]) {
    page.updateSettings({ floatingScrollSettings: settings });
    assert.equal(page.button(), null);
    rightPointer(page, "pointerdown", 100);
    rightPointer(page, "pointermove", 400);
    page.updateSettings(change);
    rightPointer(page, "pointerup", 400);
    assert.equal(page.scrolls.length, 0);
    assert.ok(!page.document.documentElement.children.some(child => child.shadow));
    assert.equal(Boolean(page.button()), Boolean(change.floatingScrollSettings));
  }
});

test("gesture and button exclusions apply independently, including while switching modes", () => {
  const page = makePage("https://accounts.google.com", { floatingScrollSettings: { inputMode: "gesture" } });
  page.documentScroll(20000);
  rightPointer(page, "pointerdown", 200);
  rightPointer(page, "pointermove", 550);
  assert.ok(page.document.documentElement.children.some(child => child.shadow));
  page.updateSettings({ floatingScrollDisabledSites: ["accounts.google.com", "other.example"] });
  rightPointer(page, "pointerup", 550);
  assert.equal(page.scrolls.length, 1, "editing button exclusions does not cancel a gesture");
  page.updateSettings({ floatingScrollSettings: { inputMode: "button" } });
  assert.equal(page.button(), null, "existing button exclusions are retained");
  page.updateSettings({ floatingScrollDisabledSites: [] });
  assert.ok(page.button());
  page.updateSettings({ floatingScrollGestureDisabledSites: ["accounts.google.com"] });
  assert.ok(page.button(), "gesture exclusions do not hide the button");
  page.updateSettings({ floatingScrollSettings: { inputMode: "gesture" } });
  rightPointer(page, "pointerdown", 200);
  rightPointer(page, "pointermove", 550);
  rightPointer(page, "pointerup", 550);
  assert.equal(page.scrolls.length, 1, "the separate gesture exclusion disables the gesture");
  page.updateSettings({ floatingScrollGestureDisabledSites: [] });
  rightPointer(page, "pointerdown", 200);
  rightPointer(page, "pointerup", 550);
  assert.equal(page.scrolls.length, 2);
});

test("simultaneously enabled gestures and buttons keep separate speeds and settings", () => {
  const settings = {
    gestureEnabled: true, buttonEnabled: true,
    gestureDownSpeed: 2, gestureFastDownSpeed: 20, gestureExtraFastDownSpeed: 60,
    buttonDownSpeed: 8, buttonFastDownSpeed: 30
  };
  const page = makePage("https://example.com", { floatingScrollSettings: settings });
  page.documentScroll(20000);
  assert.ok(page.button());
  page.button().children[0].dispatch("click");
  page.runFrames(6);
  assert.ok(page.window.scrollY >= 45);
  const beforeGestureChange = page.window.scrollY;
  page.updateSettings({ floatingScrollSettings: { ...settings, gestureDownSpeed: 4 } });
  page.runFrames(4);
  assert.ok(page.window.scrollY - beforeGestureChange >= 30, "editing gestures does not stop button scrolling");

  rightPointer(page, "pointerdown", 200);
  rightPointer(page, "pointerup", 206);
  page.runFrames(5);
  const gestureBefore = page.window.scrollY;
  page.updateSettings({ floatingScrollSettings: { ...settings, gestureDownSpeed: 4, buttonSize: 90 } });
  page.runFrames(5);
  assert.ok(page.window.scrollY - gestureBefore >= 19 && page.window.scrollY - gestureBefore <= 21,
    "editing button appearance neither stops nor changes gesture speed");
  const beforeButtonExclusion = page.window.scrollY;
  page.updateSettings({ floatingScrollDisabledSites: ["example.com"] });
  assert.equal(page.button(), null);
  page.runFrames(5);
  assert.ok(page.window.scrollY > beforeButtonExclusion, "disabling buttons does not stop gestures");
  page.updateSettings({ floatingScrollGestureDisabledSites: ["example.com"] });
  const stopped = page.window.scrollY;
  page.runFrames(5);
  assert.equal(page.window.scrollY, stopped, "excluding gestures stops their own scrolling");
});

test("gestures never start on the extension's own buttons or position handle", () => {
  const page = makePage("https://example.com", {
    floatingScrollSettings: { gestureEnabled: true, buttonEnabled: true, middleButtonGestures: true }
  });
  page.documentScroll(20000);
  for (const target of [page.button(), page.button().children[0], page.handle()]) {
    rightPointer(page, "pointerdown", 200, 100, target);
    rightPointer(page, "pointermove", 550, 100, target);
    rightPointer(page, "pointerup", 550, 100, target);
    assert.equal(page.document.documentElement.children.some(child => child.shadow), false);
    assert.equal(page.scrolls.length, 0);
  }
  rightPointer(page, "pointerdown", 200);
  rightPointer(page, "pointerup", 550);
  assert.equal(page.scrolls.length, 1, "ordinary page gestures still work");
});

test("short upward gestures use the normal downward speed on pages and nested scrollers", () => {
  const page = makePage("https://example.com", { floatingScrollSettings: { inputMode: "gesture", downSpeed: 1.25 } });
  page.documentScroll(20000, true);
  page.window.scrollTo({ top: 1000, behavior: "instant" });
  rightPointer(page, "pointerdown", 200);
  rightPointer(page, "pointerup", 194);
  page.runFrames(8);
  const upwardDistance = 1000 - page.window.scrollY;
  assert.ok(upwardDistance >= 9 && upwardDistance <= 10);
  page.window.dispatch("keydown");
  const beforeDown = page.window.scrollY;
  rightPointer(page, "pointerdown", 200);
  rightPointer(page, "pointerup", 224);
  page.runFrames(8);
  const downwardDistance = page.window.scrollY - beforeDown;
  assert.ok(Math.abs(upwardDistance - downwardDistance) <= 1);

  page.window.dispatch("keydown");
  const scroller = new FakeElement("div", { left: 0, top: 0, width: 800, height: 500 });
  scroller.scrollHeight = 5000;
  scroller.scrollTop = 500;
  scroller.style = { overflowY: "auto", scrollBehavior: "smooth" };
  page.body.append(scroller);
  const documentTop = page.window.scrollY;
  rightPointer(page, "pointerdown", 200, 100, scroller);
  rightPointer(page, "pointerup", 194, 100, scroller);
  page.runFrames(8);
  assert.ok(Math.abs(500 - scroller.scrollTop - upwardDistance) <= 1);
  assert.equal(page.window.scrollY, documentTop);
  assert.ok(scroller.scrollRequests.every(request => request.behavior === "instant"));
});

test("an early contextmenu allows a second plain right click and supports a following gesture", () => {
  const page = makePage("https://example.com", { floatingScrollSettings: { inputMode: "gesture" } });
  page.documentScroll(20000);
  const menu = () => page.window.dispatch("contextmenu", { button: 2 }).defaultPrevented;
  rightPointer(page, "pointerdown", 200);
  assert.ok(menu());
  rightPointer(page, "pointerup", 200);
  rightPointer(page, "pointerdown", 200);
  assert.ok(!menu(), "quick second click can open the native menu");
  rightPointer(page, "pointerup", 200);
  assert.equal(page.scrolls.length, 0);

  rightPointer(page, "pointerdown", 200);
  assert.ok(menu());
  rightPointer(page, "pointermove", 550);
  rightPointer(page, "pointerup", 550);
  assert.equal(page.scrolls.length, 1);
  assert.equal(page.scrolls[0].top, 20000 - 720);
});

test("fullscreen and Escape clear an in-progress stroke and leave subsequent gestures available", () => {
  const page = makePage("https://example.com", { floatingScrollSettings: { inputMode: "gesture" } });
  page.documentScroll(20000);
  const overlay = () => page.document.documentElement.children.some(child => child.shadow);
  const drag = () => { rightPointer(page, "pointerdown", 200); rightPointer(page, "pointermove", 550); };
  drag();
  assert.ok(overlay());
  page.window.dispatch("keydown", { key: "Escape" });
  rightPointer(page, "pointerup", 550);
  assert.ok(!overlay());
  drag();
  assert.ok(overlay());
  page.document.fullscreenElement = new FakeElement("video");
  page.document.dispatch("fullscreenchange");
  rightPointer(page, "pointerup", 550);
  assert.ok(!overlay());
  drag();
  assert.ok(!overlay(), "no stroke starts in fullscreen");
  rightPointer(page, "pointerup", 550);
  assert.equal(page.scrolls.length, 0);
  page.document.fullscreenElement = null;
  page.document.dispatch("fullscreenchange");
  drag();
  rightPointer(page, "pointerup", 550);
  assert.equal(page.scrolls.length, 1);
});

function inlineStyles(element) {
  return Object.fromEntries(element.style.cssText.split(";").map((entry) => entry.split(":")));
}

test("enabling the red position handle preserves all four scroll button sizes, spacing, and actions", () => {
  const page = makePage("https://example.com", { floatingScrollSettings: { showPositionHandle: false } });
  assert.equal(page.handle(), null);
  const originalContainer = page.button().style.cssText;
  const originalButtons = page.button().children.map((button) => button.style.cssText);
  page.updateSettings({ floatingScrollSettings: { showPositionHandle: true, opacity: 0.65 } });
  const handle = page.handle();
  assert.ok(handle);
  assert.equal(page.button().style.cssText, originalContainer);
  assert.equal(page.button().children.length, 5);
  for (const [index, button] of page.button().children.slice(0, 4).entries()) {
    const original = Object.fromEntries(originalButtons[index].split(";").map((entry) => entry.split(":")));
    const current = inlineStyles(button);
    assert.deepEqual({ ...current, opacity: original.opacity }, original);
    assert.equal(current.opacity, "0.65");
  }
  const style = inlineStyles(handle);
  assert.equal(style.position, "absolute");
  assert.equal(style.left, "50%");
  assert.equal(style.top, "50%");
  assert.equal(style.transform, "translate(-50%,-50%)");
  assert.equal(style["border-radius"], "50%");
  assert.equal(style.background, "#ef4444");
  assert.equal(style.opacity, "0.65");
  assert.equal(style.width, "24px");
  assert.equal(style.height, "24px");
  page.button().children[1].dispatch("click");
  assert.equal(page.scrolls[0].top, 0, "scroll actions still run with the handle enabled");
  assert.equal(page.writes.length, 0);

  page.updateSettings({ floatingScrollSettings: { showPositionHandle: false } });
  assert.equal(page.handle(), null);
  assert.equal(page.button().style.cssText, originalContainer);
  assert.equal(page.button().children.length, 4);
});

test("dragging the handle clamps the group to the viewport and merges position with latest settings", () => {
  const page = makePage("https://example.com", {
    floatingScrollSettings: { showPositionHandle: true, opacity: 0.4 }
  });
  const handle = page.handle();
  const pointer = { pointerId: 7, button: 0, clientX: 50, clientY: 50 };
  const start = handle.dispatch("pointerdown", pointer);
  assert.equal(start.defaultPrevented, true);
  assert.equal(start.propagationStopped, true);
  assert.equal(handle.hasPointerCapture(7), true);
  handle.dispatch("pointerdown", { ...pointer, pointerId: 8, clientX: 200 });
  assert.equal(handle.hasPointerCapture(8), false, "another pointer cannot replace an active drag");
  handle.dispatch("pointermove", { ...pointer, pointerId: 8, clientX: 500 });
  assert.equal(page.writes.length, 0);
  handle.dispatch("pointermove", { ...pointer, clientX: 10000, clientY: -10000 });
  assert.equal(page.button().style.left, "1108px");
  assert.equal(page.button().style.top, "12px");
  assert.equal(page.writes.length, 0, "drag motion waits until release to save");
  page.stored.floatingScrollSettings.opacity = 0.75;
  page.stored.floatingScrollSettings.downSpeed = 19;
  handle.dispatch("pointerup", pointer);
  assert.equal(handle.hasPointerCapture(7), false);
  assert.deepEqual(page.stored.floatingScrollSettings.position, { x: 1, y: 0 });
  assert.equal(page.stored.floatingScrollSettings.opacity, 0.75);
  assert.equal(page.stored.floatingScrollSettings.downSpeed, 19);
  assert.equal(page.stored.floatingScrollSettings.showPositionHandle, true);
  assert.equal(page.writes.length, 1);
});

test("secondary clicks cannot start a position drag and cancelled drags release capture and save", () => {
  const page = makePage("https://example.com", { floatingScrollSettings: { showPositionHandle: true } });
  const handle = page.handle();
  const pointer = { pointerId: 1, button: 2, clientX: 20, clientY: 20 };
  handle.dispatch("pointerdown", pointer);
  assert.equal(handle.hasPointerCapture(1), false);
  handle.dispatch("pointermove", { ...pointer, clientX: 600, clientY: 200 });
  handle.dispatch("pointerup", pointer);
  assert.equal(page.writes.length, 0);

  handle.dispatch("pointerdown", { ...pointer, button: 0 });
  handle.dispatch("pointermove", { ...pointer, clientX: 600, clientY: 200 });
  handle.dispatch("pointercancel", pointer);
  assert.equal(handle.hasPointerCapture(1), false);
  assert.equal(page.writes.length, 1);
  assert.ok(page.stored.floatingScrollSettings.position.x > 0);
  assert.ok(page.stored.floatingScrollSettings.position.y > 0);
});

test("both auto-scroll speeds keep advancing on smooth-scrolling pages with the handle on or off", () => {
  for (const showPositionHandle of [false, true]) {
    for (const buttonIndex of [0, 2]) {
      const page = makePage("https://example.com", { floatingScrollSettings: { showPositionHandle } });
      page.documentScroll(20000, true);
      page.button().children[buttonIndex].dispatch("click");
      page.runFrames(5);
      const first = page.window.scrollY;
      page.runFrames(5);
      assert.ok(first > 0);
      assert.ok(page.window.scrollY > first, "scrolling must continue after its first few frames");
      assert.ok(page.document.documentElement.scrollRequests.every(request => request.behavior === "instant"));

      page.window.dispatch("mousedown", { target: page.body });
      const stopped = page.window.scrollY;
      page.runFrames(5);
      assert.equal(page.window.scrollY, stopped, "a click outside the controls stops scrolling");
    }
  }
});

test("auto scrolling continues in a nested element with CSS smooth scrolling", () => {
  const page = makePage("https://example.com");
  const scroller = new FakeElement("div", { left: 0, top: 0, width: 800, height: 500 });
  scroller.scrollHeight = 20000;
  scroller.style = { overflowY: "auto", scrollBehavior: "smooth" };
  page.body.append(scroller);
  page.button().children[0].dispatch("click");
  page.runFrames(5);
  const first = scroller.scrollTop;
  page.runFrames(5);
  assert.ok(first > 0);
  assert.ok(scroller.scrollTop > first);
  assert.equal(page.window.scrollY, 0);
  assert.ok(scroller.scrollRequests.every(request => request.behavior === "instant"));
  page.window.dispatch("keydown");
  const stopped = scroller.scrollTop;
  page.runFrames(5);
  assert.equal(scroller.scrollTop, stopped);
});

test("element blur does not stop auto scrolling but window blur does", () => {
  const page = makePage("https://example.com");
  page.documentScroll(20000);
  const button = page.button().children[0];
  button.dispatch("click");
  page.runFrames(3);
  const first = page.window.scrollY;
  page.window.dispatch("blur", { target: button });
  page.runFrames(3);
  assert.ok(page.window.scrollY > first);
  page.window.dispatch("blur");
  const stopped = page.window.scrollY;
  page.runFrames(3);
  assert.equal(page.window.scrollY, stopped);
});

test("dragging the position handle stops auto scrolling and the scroll button restarts it", () => {
  const page = makePage("https://example.com", { floatingScrollSettings: { showPositionHandle: true } });
  page.documentScroll(20000, true);
  page.button().children[0].dispatch("click");
  page.runFrames(3);
  const stopped = page.window.scrollY;
  assert.ok(stopped > 0);
  const handle = page.handle();
  const pointer = { pointerId: 1, button: 0, clientX: 20, clientY: 20 };
  handle.dispatch("pointerdown", pointer);
  page.runFrames(3);
  assert.equal(page.window.scrollY, stopped);
  handle.dispatch("pointermove", { ...pointer, clientX: 200, clientY: 200 });
  handle.dispatch("pointerup", pointer);
  page.button().children[2].dispatch("click");
  page.runFrames(3);
  assert.ok(page.window.scrollY > stopped);
  assert.equal(page.writes.length, 1);
});

test("the floating button hides during YouTube CSS fullscreen and returns on exit", () => {
  const page = makePage();
  const watch = new FakeElement("ytd-watch-flexy", { left: 0, top: 0, width: 1280, height: 720 });
  const player = new FakeElement("div", { left: 0, top: 0, width: 960, height: 540 });
  const video = new FakeElement("video", { left: 160, top: 90, width: 960, height: 540 });
  player.className = "html5-video-player";
  player.append(video);
  watch.append(player);
  page.body.append(watch);
  page.notifyDomChange();
  assert.equal(page.button().style.display, "grid");

  watch.setAttribute("fullscreen", "");
  player.classList.add("ytp-fullscreen");
  player.rect = { left: 0, top: 0, width: 1280, height: 720 };
  video.rect = { left: 0, top: 0, width: 1280, height: 720 };
  page.notifyDomChange([
    { type: "attributes", target: watch, attributeName: "fullscreen" },
    { type: "attributes", target: player, attributeName: "class" }
  ]);
  assert.equal(page.document.fullscreenElement, null);
  assert.equal(page.button().style.display, "none");

  watch.removeAttribute("fullscreen");
  player.classList.remove("ytp-fullscreen");
  player.rect = { left: 0, top: 0, width: 960, height: 540 };
  video.rect = { left: 160, top: 90, width: 960, height: 540 };
  page.notifyDomChange([
    { type: "attributes", target: watch, attributeName: "fullscreen" },
    { type: "attributes", target: player, attributeName: "class" }
  ]);
  assert.equal(page.button().style.display, "grid");
});


test("KONE decoder and floating scroll keep independent settings callbacks in the same frame", () => {
  const page = makePage("https://kone.gg/post/1", { enableKoneBase64AutoDecode: false });
  assert.ok(page.button());
  page.runScript("kone-base64-decoder.js");
  page.updateSettings({ floatingScrollSettings: { enabled: false } });
  assert.equal(page.button(), null, "scroll changes still reach the scroll settings handler");
  page.updateSettings({ floatingScrollSettings: { enabled: true } });
  assert.ok(page.button());
});

function middlePointer(page, type, y, x = 100, target = page.body) {
  return page.window.dispatch(type, {
    target, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse",
    button: type === "pointermove" ? -1 : 1,
    buttons: type === "pointerup" ? 0 : 4
  });
}

function gestureOverlay(page) {
  return page.document.documentElement.children.find(child => child.shadow);
}

function gesturePreview(page) {
  return gestureOverlay(page)?.shadow.children.find(child => child.tagName === "DIV" && !child.hidden)?.textContent;
}

test("fast upward and extra-fast downward gestures use their configured speeds", () => {
  const page = makePage("https://example.com", { floatingScrollSettings: {
    inputMode: "gesture", downSpeed: 1, fastDownSpeed: 10, extraFastDownSpeed: 20,
    gestureDistances: { upShort: 6, upMedium: 50, upLong: 150, short: 24, medium: 150, extra: 240, long: 330 }
  } });
  page.documentScroll(20000, true);
  function gesture(dy) {
    page.window.dispatch("keydown");
    page.window.scrollTo({ top: 5000, behavior: "instant" });
    const before = page.window.scrollY;
    rightPointer(page, "pointerdown", 200);
    rightPointer(page, "pointerup", 200 + dy);
    page.runFrames(8);
    return page.window.scrollY - before;
  }
  const slowUp = gesture(-6);
  const fastUp = gesture(-55);
  const fastDown = gesture(160);
  const extraFast = gesture(245);
  assert.ok(slowUp < 0);
  assert.ok(Math.abs(fastUp) > Math.abs(slowUp) * 5);
  assert.ok(Math.abs(Math.abs(fastUp) - fastDown) <= 1, "fastUp shares fastDownSpeed");
  assert.ok(extraFast > fastDown * 1.5);
  assert.ok(Math.abs(extraFast - fastDown * 2) <= 2, "extraFast uses extraFastDownSpeed");
});

test("horizontal-dominant drags are ignored and vertical gestures still work", () => {
  const page = makePage("https://example.com", { floatingScrollSettings: { inputMode: "gesture" } });
  page.documentScroll(20000);
  rightPointer(page, "pointerdown", 200, 100);
  page.window.dispatch("pointermove", {
    target: page.body, clientX: 500, clientY: 260, pointerId: 1, pointerType: "mouse",
    button: -1, buttons: 2
  });
  assert.equal(gesturePreview(page), undefined);
  rightPointer(page, "pointerup", 260, 500);
  assert.equal(page.scrolls.length, 0);
  page.window.scrollTo({ top: 1000, behavior: "instant" });
  rightPointer(page, "pointerdown", 200, 100);
  rightPointer(page, "pointerup", 194, 100);
  page.runFrames(4);
  assert.ok(page.window.scrollY < 1000, "a vertical gesture still scrolls");
});

test("optional wheel-button drag replaces native mousedown and only its auxclick", () => {
  const page = makePage("https://example.com", { floatingScrollSettings: {
    inputMode: "gesture", middleButtonGestures: false
  } });
  page.documentScroll(20000);
  middlePointer(page, "pointerdown", 200);
  const offDown = page.window.dispatch("mousedown", {
    target: page.body, button: 1, buttons: 4, cancelable: true
  });
  assert.equal(offDown.defaultPrevented, false);
  middlePointer(page, "pointerup", 550);
  assert.equal(page.scrolls.length, 0);
  assert.ok(!gestureOverlay(page));

  page.updateSettings({ floatingScrollSettings: { inputMode: "gesture", middleButtonGestures: true } });
  middlePointer(page, "pointerdown", 200);
  const pressed = page.window.dispatch("mousedown", {
    target: page.body, button: 1, buttons: 4, cancelable: true
  });
  assert.equal(pressed.defaultPrevented, true);
  middlePointer(page, "pointermove", 550);
  assert.match(gesturePreview(page), /최하단/);
  const released = middlePointer(page, "pointerup", 550);
  assert.equal(released.defaultPrevented, true);
  assert.equal(page.scrolls.at(-1).top, 20000 - 720);
  const firstAuxclick = page.window.dispatch("auxclick", {
    target: page.body, button: 1, cancelable: true
  });
  assert.equal(firstAuxclick.defaultPrevented, true);
  assert.equal(firstAuxclick.stopped, true);
  const secondAuxclick = page.window.dispatch("auxclick", {
    target: page.body, button: 1, cancelable: true
  });
  assert.equal(secondAuxclick.defaultPrevented, false);
  assert.equal(page.window.dispatch("contextmenu", { button: 2 }).defaultPrevented, false);
});

test("wheel-button gestures do not start on links, controls, or editable areas", () => {
  const page = makePage("https://example.com", { floatingScrollSettings: {
    inputMode: "gesture", middleButtonGestures: true
  } });
  page.documentScroll(20000);
  const link = new FakeElement("a");
  link.setAttribute("href", "/next");
  page.body.append(link);
  const span = new FakeElement("span");
  link.append(span);
  const input = new FakeElement("input");
  page.body.append(input);
  const editable = new FakeElement("div");
  editable.setAttribute("contenteditable", "true");
  page.body.append(editable);
  const button = new FakeElement("button");
  page.body.append(button);

  for (const [target, path] of [
    [span, [span, link, page.body]], [input, [input, page.body]],
    [editable, [editable, page.body]], [button, [button, page.body]]
  ]) {
    const base = {
      target, clientX: 100, clientY: 200, pointerId: 1, pointerType: "mouse",
      button: 1, buttons: 4, composedPath: () => path
    };
    page.window.dispatch("pointerdown", base);
    const pressed = page.window.dispatch("mousedown", { ...base, cancelable: true });
    assert.equal(pressed.defaultPrevented, false);
    page.window.dispatch("pointermove", { ...base, button: -1, clientY: 600 });
    const released = page.window.dispatch("pointerup", { ...base, buttons: 0, clientY: 600 });
    assert.equal(released.defaultPrevented, false);
    assert.equal(page.scrolls.length, 0);
    assert.ok(!gestureOverlay(page));
  }
});

test("wheel-button strokes stop on mixed buttons or pointer cancellation", () => {
  const page = makePage("https://example.com", { floatingScrollSettings: {
    inputMode: "gesture", middleButtonGestures: true
  } });
  page.documentScroll(20000);
  middlePointer(page, "pointerdown", 200);
  middlePointer(page, "pointermove", 550);
  assert.ok(gestureOverlay(page));
  page.window.dispatch("pointermove", {
    target: page.body, clientX: 100, clientY: 550, pointerId: 1, pointerType: "mouse",
    button: -1, buttons: 5
  });
  assert.ok(!gestureOverlay(page));
  middlePointer(page, "pointerup", 550);
  assert.equal(page.scrolls.length, 0);

  middlePointer(page, "pointerdown", 200);
  middlePointer(page, "pointermove", 550);
  assert.ok(gestureOverlay(page));
  const releasedWithOtherButton = page.window.dispatch("pointerup", {
    target: page.body, clientX: 100, clientY: 550, pointerId: 1, pointerType: "mouse",
    button: 1, buttons: 2
  });
  assert.equal(releasedWithOtherButton.defaultPrevented, false);
  assert.ok(!gestureOverlay(page));
  assert.equal(page.scrolls.length, 0);

  middlePointer(page, "pointerdown", 200);
  middlePointer(page, "pointermove", 550);
  assert.ok(gestureOverlay(page));
  page.window.dispatch("pointercancel", { pointerId: 1 });
  assert.ok(!gestureOverlay(page));
  middlePointer(page, "pointerup", 550);
  assert.equal(page.scrolls.length, 0);
  const auxclick = page.window.dispatch("auxclick", { button: 1, cancelable: true });
  assert.equal(auxclick.defaultPrevented, false);
});

test("top and bottom buttons use instant scrolling and keep the four-button layout", () => {
  const page = makePage("https://example.com", { floatingScrollSettings: {
    inputMode: "button", showPositionHandle: false
  } });
  page.documentScroll(20000, true);
  assert.equal(page.button().children.length, 4);
  assert.equal(page.button().children[3].title, "페이지 최하단으로 이동");
  page.button().children[3].dispatch("click");
  assert.equal(page.window.scrollY, 20000 - 720);
  assert.equal(page.document.documentElement.scrollRequests.at(-1).behavior, "instant");
  page.advanceTime(3000);
  assert.equal(page.scrolls.length, 1, "a stable page height is not scrolled again");
  page.button().children[1].dispatch("click");
  assert.equal(page.window.scrollY, 0);
  assert.equal(page.document.documentElement.scrollRequests.at(-1).behavior, "instant");
});

test("bottom retries recheck at bounded times only when the page grows", () => {
  const page = makePage("https://example.com");
  page.documentScroll(20000);
  page.button().children[3].dispatch("click");
  assert.equal(page.window.scrollY, 19280);
  assert.equal(page.scrolls.length, 1);
  page.advanceTime(300);
  assert.equal(page.window.scrollY, 19280);
  assert.equal(page.scrolls.length, 1);
  assert.deepEqual(page.pendingTimeouts(), [450]);

  page.documentScroll(22000);
  page.advanceTime(449);
  assert.equal(page.window.scrollY, 19280);
  page.advanceTime(1);
  assert.equal(page.window.scrollY, 21280);
  assert.equal(page.scrolls.length, 2);

  page.documentScroll(23000);
  page.advanceTime(749);
  assert.equal(page.window.scrollY, 21280);
  page.advanceTime(1);
  assert.equal(page.window.scrollY, 22280);
  assert.equal(page.scrolls.length, 3);

  page.documentScroll(24000);
  page.advanceTime(999);
  assert.equal(page.window.scrollY, 22280);
  page.advanceTime(1);
  assert.equal(page.window.scrollY, 23280);
  assert.equal(page.scrolls.length, 4);

  page.documentScroll(30000);
  page.advanceTime(10000);
  assert.equal(page.window.scrollY, 23280);
  assert.equal(page.scrolls.length, 4, "only four retries are scheduled");
  assert.deepEqual(page.pendingTimeouts(), []);
  assert.ok(page.document.documentElement.scrollRequests.every(request => request.behavior === "instant"));
});

test("bottom retries do not re-scroll when the page height is unchanged", () => {
  const page = makePage("https://example.com");
  page.documentScroll(20000);
  page.button().children[3].dispatch("click");
  assert.equal(page.window.scrollY, 19280);
  assert.equal(page.scrolls.length, 1);

  // The page's own script moves the viewport up without changing the height.
  page.window.scrollBy({ top: -1000, behavior: "instant" });
  assert.equal(page.window.scrollY, 18280);
  assert.equal(page.scrolls.length, 1);
  page.advanceTime(300);
  assert.equal(page.window.scrollY, 18280);
  assert.equal(page.scrolls.length, 1);
  assert.deepEqual(page.pendingTimeouts(), [450]);

  // A real height increase still follows the page.
  page.documentScroll(22000);
  page.advanceTime(450);
  assert.equal(page.window.scrollY, 21280);
  assert.equal(page.scrolls.length, 2);

  // Moving up again after the last growth keeps the page's new position.
  page.window.scrollBy({ top: -1000, behavior: "instant" });
  assert.equal(page.window.scrollY, 20280);
  page.advanceTime(10000);
  assert.equal(page.window.scrollY, 20280);
  assert.equal(page.scrolls.length, 2);
  assert.deepEqual(page.pendingTimeouts(), []);
});

test("bottom retries stop on new actions, manual input, settings, fullscreen, and URL changes", () => {
  const triggers = [
    ["new action", page => page.button().children[1].dispatch("click")],
    ["keydown", page => page.window.dispatch("keydown")],
    ["pointerdown", page => page.window.dispatch("pointerdown", {
      target: page.body, pointerType: "mouse", button: 0, buttons: 0, pointerId: 3
    })],
    ["wheel", page => page.window.dispatch("wheel", { target: page.body })],
    ["touchstart", page => page.window.dispatch("touchstart", { target: page.body })],
    ["window blur", page => page.window.dispatch("blur")],
    ["pagehide", page => page.window.dispatch("pagehide")],
    ["hidden document", page => {
      page.document.hidden = true;
      page.document.dispatch("visibilitychange");
    }],
    ["fullscreen", page => {
      page.document.fullscreenElement = new FakeElement("video");
      page.document.dispatch("fullscreenchange");
    }],
    ["disable setting", page => page.updateSettings({ floatingScrollSettings: { enabled: false } })],
    ["mode change", page => page.updateSettings({ floatingScrollSettings: { inputMode: "gesture" } })],
    ["site exclusion", page => page.updateSettings({ floatingScrollDisabledSites: ["example.com"] })]
  ];
  for (const [name, trigger] of triggers) {
    const page = makePage("https://example.com");
    page.documentScroll(20000);
    page.button().children[3].dispatch("click");
    assert.equal(page.window.scrollY, 19280);
    assert.deepEqual(page.pendingTimeouts(), [300]);
    trigger(page);
    const scrollsAfterTrigger = page.scrolls.length;
    assert.deepEqual(page.pendingTimeouts(), [], name + " clears the retry timer");
    page.documentScroll(30000);
    page.advanceTime(10000);
    assert.equal(page.scrolls.length, scrollsAfterTrigger, name + " leaves no stale retry");
  }

  const page = makePage("https://example.com");
  page.documentScroll(20000);
  page.button().children[3].dispatch("click");
  const beforeUrlChange = page.scrolls.length;
  page.location.href = "https://example.com/next";
  page.documentScroll(30000);
  page.advanceTime(3000);
  assert.equal(page.scrolls.length, beforeUrlChange);
  assert.deepEqual(page.pendingTimeouts(), []);
});
