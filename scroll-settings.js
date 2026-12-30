"use strict";

const DEFAULT_SCROLL_SETTINGS = {
  ...NyanKatScrollPreferences.DEFAULT_FEATURE_SETTINGS,
  gestureDistances: NyanKatScrollPreferences.DEFAULT_GESTURE_DISTANCES,
  showPositionHandle: true,
  buttonSize: 72,
  opacity: 0.2,
  middleButtonGestures: false,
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

const gestureEnabledInput = document.querySelector("#gestureEnabled");
const buttonEnabledInput = document.querySelector("#buttonEnabled");
const buttonControls = document.querySelector("#buttonControls");
const gestureControls = document.querySelector("#gestureControls");
const distanceError = document.querySelector("#distanceError");
const distanceInputs = {
  upShort: document.querySelector("#gestureUpShort"),
  upMedium: document.querySelector("#gestureUpMedium"),
  upLong: document.querySelector("#gestureUpLong"),
  short: document.querySelector("#gestureShort"),
  medium: document.querySelector("#gestureMedium"),
  extra: document.querySelector("#gestureExtra"),
  long: document.querySelector("#gestureLong")
};
const checkboxInputs = {
  gestureEnabled: gestureEnabledInput,
  buttonEnabled: buttonEnabledInput,
  showPositionHandle: document.querySelector("#showPositionHandle"),
  middleButtonGestures: document.querySelector("#middleButtonGestures")
};
const numericInputs = {
  gestureDownSpeed: { input: document.querySelector("#gestureDownSpeed"), min: 0.25, max: 80 },
  gestureFastDownSpeed: { input: document.querySelector("#gestureFastDownSpeed"), min: 0.25, max: 80 },
  gestureExtraFastDownSpeed: { input: document.querySelector("#gestureExtraFastDownSpeed"), min: 0.25, max: 80 },
  buttonDownSpeed: { input: document.querySelector("#buttonDownSpeed"), min: 0.25, max: 80 },
  buttonFastDownSpeed: { input: document.querySelector("#buttonFastDownSpeed"), min: 0.25, max: 80 },
  buttonSize: { input: document.querySelector("#buttonSize"), min: 20, max: 140 },
  opacity: { input: document.querySelector("#opacity"), min: 0, max: 1 }
};
const disabledSitesInput = document.querySelector("#disabledSites");
const gestureDisabledSitesInput = document.querySelector("#gestureDisabledSites");
const statusElement = document.querySelector("#status");
let saveTimer = 0;
let pendingSettings = {};
let pendingSites = {};
let saveQueue = Promise.resolve();
const invalidNumbers = new Set();

function clampNumber(value, min, max, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) return fallback;
  return Math.min(max, Math.max(min, numberValue));
}

function normalizeScrollSettings(value) {
  const settings = value && typeof value === "object" ? value : {};
  return {
    ...NyanKatScrollPreferences.normalizeFeatureSettings(settings),
    gestureDistances: NyanKatScrollPreferences.normalizeStoredGestureDistances(settings),
    showPositionHandle: settings.showPositionHandle !== false,
    buttonSize: clampNumber(settings.buttonSize, 20, 140, DEFAULT_SCROLL_SETTINGS.buttonSize),
    opacity: clampNumber(settings.opacity, 0, 1, DEFAULT_SCROLL_SETTINGS.opacity),
    middleButtonGestures: settings.middleButtonGestures === true
  };
}

function normalizeDisabledSites(value) {
  const lines = Array.isArray(value) ? value : String(value || "").split(/\r?\n/);
  return Array.from(new Set(lines.map(NyanKatScrollSites.normalizeSite).filter(Boolean)));
}

function setStatus(text) {
  statusElement.textContent = text;
  statusElement.dataset.state = text === "저장 실패" || text === "거리 확인" || text === "값 확인"
    ? "error" : "";
}

function setInvalid(input, invalid) {
  if (invalid) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

function validateDistances(distances) {
  const directions = [
    ["upShort", "upMedium", "upLong"],
    ["short", "medium", "extra", "long"]
  ];
  for (const direction of directions) {
    let previous = 0;
    for (const key of direction) {
      const input = distanceInputs[key];
      const value = distances[key];
      setInvalid(input, !input.value.trim() || !Number.isSafeInteger(value) || value <= previous);
      previous = value;
    }
  }
  const valid = NyanKatScrollPreferences.isValidGestureDistances(distances);
  distanceError.hidden = valid;
  return valid;
}

function idleStatus() {
  if (!distanceError.hidden) return "거리 확인";
  if (invalidNumbers.size) return "값 확인";
  return "저장됨";
}

function setControlsEnabled() {
  gestureControls.disabled = !gestureEnabledInput.checked;
  buttonControls.disabled = !buttonEnabledInput.checked;
}

async function flushPending() {
  const changedSettings = pendingSettings;
  const changedSites = pendingSites;
  pendingSettings = {};
  pendingSites = {};
  let failed = false;

  if (Object.keys(changedSettings).length) {
    try {
      // Background serializes these edits with a simultaneous button-position drag.
      const response = await chrome.runtime.sendMessage({
        type: "nyankat-scroll-update-settings", changes: changedSettings
      });
      if (!response?.ok) throw new Error("Could not save scroll settings");
    } catch {
      pendingSettings = { ...changedSettings, ...pendingSettings };
      failed = true;
    }
  }

  if (Object.keys(changedSites).length) {
    try {
      await chrome.storage.sync.set(changedSites);
    } catch {
      pendingSites = { ...changedSites, ...pendingSites };
      failed = true;
    }
  }

  if (failed) {
    setStatus("저장 실패");
  } else if (Object.keys(pendingSettings).length || Object.keys(pendingSites).length) {
    setStatus("저장 중");
  } else {
    setStatus(idleStatus());
  }
}

function scheduleSave() {
  window.clearTimeout(saveTimer);
  setStatus("저장 중");
  saveTimer = window.setTimeout(() => {
    saveQueue = saveQueue.then(flushPending);
  }, 200);
}

function saveSoon(event) {
  const target = event.target;
  if (target === disabledSitesInput || target === gestureDisabledSitesInput) {
    const key = target === disabledSitesInput ? "floatingScrollDisabledSites" : "floatingScrollGestureDisabledSites";
    pendingSites[key] = normalizeDisabledSites(target.value);
  } else if (Object.values(distanceInputs).includes(target)) {
    const distances = Object.fromEntries(
      Object.entries(distanceInputs).map(([key, input]) => [key, Number(input.value)])
    );
    if (!validateDistances(distances)) {
      delete pendingSettings.gestureDistances;
      setStatus("거리 확인");
      return;
    }
    pendingSettings.gestureDistances = distances;
  } else if (Object.hasOwn(checkboxInputs, target.id)) {
    pendingSettings[target.id] = target.checked;
  } else if (Object.hasOwn(numericInputs, target.id)) {
    const { min, max } = numericInputs[target.id];
    const value = Number(target.value);
    if (!target.value.trim() || !Number.isFinite(value) || value < min || value > max) {
      delete pendingSettings[target.id];
      invalidNumbers.add(target.id);
      setInvalid(target, true);
      setStatus("값 확인");
      return;
    }
    invalidNumbers.delete(target.id);
    setInvalid(target, false);
    pendingSettings[target.id] = value;
  } else {
    return;
  }
  scheduleSave();
}

function render(settings, disabledSites, gestureDisabledSites) {
  const normalized = normalizeScrollSettings(settings);
  for (const [key, input] of Object.entries(checkboxInputs)) input.checked = normalized[key];
  for (const [key, { input }] of Object.entries(numericInputs)) input.value = String(normalized[key]);
  for (const [key, input] of Object.entries(distanceInputs)) input.value = String(normalized.gestureDistances[key]);
  disabledSitesInput.value = normalizeDisabledSites(disabledSites).join("\n");
  gestureDisabledSitesInput.value = normalizeDisabledSites(gestureDisabledSites).join("\n");
  gestureEnabledInput.disabled = false;
  buttonEnabledInput.disabled = false;
  setControlsEnabled();
  setStatus("저장됨");
  document.documentElement.dataset.settingsReady = "true";
}

for (const input of [gestureEnabledInput, buttonEnabledInput]) {
  input.addEventListener("change", (event) => {
    setControlsEnabled();
    saveSoon(event);
  });
}
for (const container of [gestureControls, buttonControls]) {
  container.addEventListener("input", saveSoon);
  container.addEventListener("change", saveSoon);
}

chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS), (stored) => {
  if (chrome.runtime.lastError) {
    setStatus("저장 실패");
    return;
  }
  // Object defaults can be merged into nested stored values by Chrome. Apply
  // defaults only to missing top-level keys so legacy settings remain intact.
  const settings = { ...DEFAULT_SETTINGS, ...stored };
  render(settings.floatingScrollSettings, settings.floatingScrollDisabledSites, settings.floatingScrollGestureDisabledSites);
});
