"use strict";

(() => {
  const DEFAULT_GESTURE_DISTANCES = Object.freeze({ upShort: 6, upLong: 150, short: 24, medium: 150, long: 330 });

  function isValidGestureDistances(value) {
    if (!value || ![value.short, value.medium, value.long].every(Number.isSafeInteger)) return false;
    if (!(value.short > 0 && value.short < value.medium && value.medium < value.long)) return false;
    // Older installations only have the three downward thresholds.
    if (value.upShort === undefined && value.upLong === undefined) return true;
    return Number.isSafeInteger(value.upShort) && Number.isSafeInteger(value.upLong) &&
      value.upShort > 0 && value.upShort < value.upLong;
  }

  function normalizeGestureDistances(value) {
    const distances = isValidGestureDistances(value) ? value : DEFAULT_GESTURE_DISTANCES;
    return {
      upShort: distances.upShort ?? DEFAULT_GESTURE_DISTANCES.upShort,
      upLong: distances.upLong ?? DEFAULT_GESTURE_DISTANCES.upLong,
      short: distances.short, medium: distances.medium, long: distances.long
    };
  }

  function normalizeInputMode(value) {
    return value === "gesture" ? "gesture" : "button";
  }

  globalThis.NyanKatScrollPreferences = Object.freeze({
    DEFAULT_GESTURE_DISTANCES, isValidGestureDistances, normalizeGestureDistances, normalizeInputMode
  });
})();
