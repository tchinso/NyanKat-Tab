"use strict";

const DEFAULT_SCROLL_SETTINGS = {
  enabled: true,
  inputMode: "gesture",
  gestureDistances: NyanKatScrollPreferences.DEFAULT_GESTURE_DISTANCES,
  showPositionHandle: true,
  buttonSize: 72,
  opacity: 0.2,
  downSpeed: 7.5,
  fastDownSpeed: 45,
  position: { x: 1, y: 0.5 }
};

const DEFAULT_SETTINGS = {
  floatingScrollSettings: DEFAULT_SCROLL_SETTINGS,
  floatingScrollGestureDisabledSites: [],
  floatingScrollDisabledSites: [
    "12tw.pages.dev",
    "accounts.google.com",
    "easysign.anyid.go.kr",
    "fav.ju.mp",
    "jp.pornhub.com",
    "kio.ac",
    "kmcert.com",
    "localhost",
    "nkmm.pages.dev",
    "pan.baidu.com",
    "tchinso.github.io",
    "video.twimg.com",
    "discord.com"
  ]
};

const enabledInput = document.querySelector("#enabled");
const inputModeSelect = document.querySelector("#inputMode");
const buttonControls = document.querySelector("#buttonControls");
const gestureControls = document.querySelector("#gestureControls");
const distanceError = document.querySelector("#distanceError");
const distanceInputs = {
  upShort: document.querySelector("#gestureUpShort"),
  upLong: document.querySelector("#gestureUpLong"),
  short: document.querySelector("#gestureShort"),
  medium: document.querySelector("#gestureMedium"),
  long: document.querySelector("#gestureLong")
};
const showPositionHandleInput = document.querySelector("#showPositionHandle");
const buttonSizeInput = document.querySelector("#buttonSize");
const opacityInput = document.querySelector("#opacity");
const downSpeedInput = document.querySelector("#downSpeed");
const fastDownSpeedInput = document.querySelector("#fastDownSpeed");
const disabledSitesInput = document.querySelector("#disabledSites");
const gestureDisabledSitesInput = document.querySelector("#gestureDisabledSites");
const scrollControls = document.querySelector("#scrollControls");
const statusElement = document.querySelector("#status");
let position = { ...DEFAULT_SCROLL_SETTINGS.position };
let saveTimer = 0;
let statusTimer = 0;
let pendingSettings = {};
let pendingSites = {};
let saveQueue = Promise.resolve();

function normalizeHost(value) {
  return NyanKatScrollSites.normalizeSite(value);
}

function clampNumber(value, min, max, fallback) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, numberValue));
}

function normalizeScrollSettings(value) {
  return {
    enabled: !value || value.enabled !== false,
    inputMode: NyanKatScrollPreferences.normalizeInputMode(value?.inputMode),
    gestureDistances: NyanKatScrollPreferences.normalizeGestureDistances(value?.gestureDistances),
    showPositionHandle: !value || value.showPositionHandle !== false,
    buttonSize: clampNumber(value && value.buttonSize, 20, 140, DEFAULT_SCROLL_SETTINGS.buttonSize),
    opacity: clampNumber(value && value.opacity, 0, 1, DEFAULT_SCROLL_SETTINGS.opacity),
    downSpeed: clampNumber(value && value.downSpeed, 0.25, 80, DEFAULT_SCROLL_SETTINGS.downSpeed),
    fastDownSpeed: clampNumber(
      value && value.fastDownSpeed,
      0.25,
      80,
      DEFAULT_SCROLL_SETTINGS.fastDownSpeed
    ),
    position: {
      x: clampNumber(
        value && value.position && value.position.x,
        0,
        1,
        DEFAULT_SCROLL_SETTINGS.position.x
      ),
      y: clampNumber(
        value && value.position && value.position.y,
        0,
        1,
        DEFAULT_SCROLL_SETTINGS.position.y
      )
    }
  };
}

function normalizeDisabledSites(value) {
  const lines = Array.isArray(value) ? value : String(value || "").split(/\r?\n/);
  return Array.from(new Set(lines.map(normalizeHost).filter(Boolean)));
}

function setStatus(text) {
  window.clearTimeout(statusTimer);
  statusElement.textContent = text;
  if (text === "저장 실패") return;
  statusTimer = window.setTimeout(() => {
    statusElement.textContent = "저장됨";
  }, 1200);
}

function setControlsEnabled(enabled) {
  for (const control of scrollControls.querySelectorAll("input, select")) {
    control.disabled = !enabled;
  }
}

function showModeControls() {
  const gestures = inputModeSelect.value === "gesture";
  buttonControls.hidden = gestures;
  gestureControls.hidden = !gestures;
}

function collectSettings() {
  return normalizeScrollSettings({
    enabled: enabledInput.checked,
    inputMode: inputModeSelect.value,
    showPositionHandle: showPositionHandleInput.checked,
    buttonSize: buttonSizeInput.value,
    opacity: opacityInput.value,
    downSpeed: downSpeedInput.value,
    fastDownSpeed: fastDownSpeedInput.value,
    position
  });
}

function saveSoon(event) {
  if (event.target === disabledSitesInput || event.target === gestureDisabledSitesInput) {
    const key = event.target === disabledSitesInput ? "floatingScrollDisabledSites" : "floatingScrollGestureDisabledSites";
    pendingSites[key] = normalizeDisabledSites(event.target.value);
  } else if (Object.values(distanceInputs).includes(event.target)) {
    const distances = Object.fromEntries(
      Object.entries(distanceInputs).map(([key, input]) => [key, Number(input.value)])
    );
    distanceError.hidden = NyanKatScrollPreferences.isValidGestureDistances(distances);
    if (!distanceError.hidden) {
      delete pendingSettings.gestureDistances;
      return;
    }
    pendingSettings.gestureDistances = distances;
  } else {
    if (event.target === inputModeSelect) showModeControls();
    const key = event.target.id;
    const settings = collectSettings();
    if (Object.hasOwn(settings, key) && key !== "position") pendingSettings[key] = settings[key];
  }
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveQueue = saveQueue.then(async () => {
      const changedSettings = pendingSettings;
      const changedSites = pendingSites;
      pendingSettings = {};
      pendingSites = {};
      if (!Object.keys(changedSettings).length && !Object.keys(changedSites).length) return;
      try {
        const update = {};
        if (Object.keys(changedSettings).length) {
          // The page can stay open while a position drag or another settings page
          // changes storage. Merge only edited controls into the latest values.
          const stored = await chrome.storage.sync.get({ floatingScrollSettings: DEFAULT_SCROLL_SETTINGS });
          update.floatingScrollSettings = {
            ...normalizeScrollSettings(stored.floatingScrollSettings), ...changedSettings
          };
        }
        Object.assign(update, changedSites);
        await chrome.storage.sync.set(update);
        setStatus("저장됨");
      } catch {
        // Retain failed edits for the next attempt without replacing newer input.
        pendingSettings = { ...changedSettings, ...pendingSettings };
        pendingSites = { ...changedSites, ...pendingSites };
        setStatus("저장 실패");
      }
    });
  }, 200);
}

function render(settings, disabledSites, gestureDisabledSites) {
  const normalizedSettings = normalizeScrollSettings(settings);
  position = normalizedSettings.position;
  enabledInput.checked = normalizedSettings.enabled;
  inputModeSelect.value = normalizedSettings.inputMode;
  for (const [key, input] of Object.entries(distanceInputs)) {
    input.value = String(normalizedSettings.gestureDistances[key]);
  }
  showModeControls();
  showPositionHandleInput.checked = normalizedSettings.showPositionHandle;
  buttonSizeInput.value = String(normalizedSettings.buttonSize);
  opacityInput.value = String(normalizedSettings.opacity);
  downSpeedInput.value = String(normalizedSettings.downSpeed);
  fastDownSpeedInput.value = String(normalizedSettings.fastDownSpeed);
  disabledSitesInput.value = normalizeDisabledSites(disabledSites).join("\n");
  gestureDisabledSitesInput.value = normalizeDisabledSites(gestureDisabledSites).join("\n");
  setControlsEnabled(normalizedSettings.enabled);
}

enabledInput.addEventListener("change", (event) => {
  setControlsEnabled(enabledInput.checked);
  saveSoon(event);
});
scrollControls.addEventListener("input", saveSoon);
scrollControls.addEventListener("change", saveSoon);
disabledSitesInput.addEventListener("input", saveSoon);
disabledSitesInput.addEventListener("change", saveSoon);
gestureDisabledSitesInput.addEventListener("input", saveSoon);
gestureDisabledSitesInput.addEventListener("change", saveSoon);

chrome.storage.sync.get(DEFAULT_SETTINGS, (settings) => {
  render(settings.floatingScrollSettings, settings.floatingScrollDisabledSites, settings.floatingScrollGestureDisabledSites);
});
