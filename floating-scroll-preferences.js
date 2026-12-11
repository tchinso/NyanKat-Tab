"use strict";

(() => {
  const DEFAULT_GESTURE_DISTANCES = Object.freeze({ short: 24, medium: 100, long: 220 });

  function isValidGestureDistances(value) {
    if (!value || ![value.short, value.medium, value.long].every(Number.isSafeInteger)) return false;
    return value.short > 0 && value.short < value.medium && value.medium < value.long;
  }

  function normalizeGestureDistances(value) {
    const { short, medium, long } = isValidGestureDistances(value) ? value : DEFAULT_GESTURE_DISTANCES;
    return { short, medium, long };
  }

  function normalizeInputMode(value) {
    return value === "gesture" ? "gesture" : "button";
  }

  globalThis.NyanKatScrollPreferences = Object.freeze({
    DEFAULT_GESTURE_DISTANCES, isValidGestureDistances, normalizeGestureDistances, normalizeInputMode
  });
})();
