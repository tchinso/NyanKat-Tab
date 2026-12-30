"use strict";

(() => {
  const MAX_SAFE = Number.MAX_SAFE_INTEGER;
  const DEFAULT_GESTURE_DISTANCES = Object.freeze({
    upShort: 6, upMedium: 150, upLong: 330,
    short: 6, medium: 120, extra: 240, long: 330
  });
  const DEFAULT_FEATURE_SETTINGS = Object.freeze({
    gestureEnabled: true, buttonEnabled: false,
    gestureDownSpeed: 2, gestureFastDownSpeed: 20, gestureExtraFastDownSpeed: 60,
    buttonDownSpeed: 2, buttonFastDownSpeed: 20
  });

  function has(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
  }

  function isPositiveInteger(value) {
    return Number.isSafeInteger(value) && value > 0;
  }

  function increasing(values) {
    return values.every(isPositiveInteger) &&
      values.every((value, index) => index === 0 || values[index - 1] < value);
  }

  function isValidGestureDistances(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    if (!increasing([value.short, value.medium, value.long])) return false;
    const hasPartialFields = has(value, "upShort") || has(value, "upLong") ||
      has(value, "upMedium") || has(value, "extra");
    if (!hasPartialFields) return true;
    const hasNewUp = has(value, "upMedium");
    const hasNewDown = has(value, "extra");
    if (hasNewUp || hasNewDown) {
      return hasNewUp && hasNewDown &&
        increasing([value.upShort, value.upMedium, value.upLong]) &&
        increasing([value.short, value.medium, value.extra, value.long]);
    }
    return has(value, "upShort") && has(value, "upLong") &&
      increasing([value.upShort, value.upLong]);
  }

  function insertUpMedium(upShort, upLong) {
    if (upLong - upShort === 1) {
      if (upLong < MAX_SAFE) {
        upLong += 1;
      } else {
        upShort -= 1;
      }
    }
    return { upShort, upMedium: upShort + Math.floor((upLong - upShort) / 2), upLong };
  }

  function insertExtra(short, medium, long) {
    if (long - medium === 1) {
      if (long < MAX_SAFE) {
        long += 1;
      } else {
        medium -= 1;
        if (medium <= short) short = medium - 1;
      }
    }
    return { short, medium, extra: medium + Math.floor((long - medium) / 2), long };
  }

  function normalizeGestureDistances(value) {
    if (!isValidGestureDistances(value)) {
      return { ...DEFAULT_GESTURE_DISTANCES };
    }
    const downSource = has(value, "extra")
      ? { short: value.short, medium: value.medium, extra: value.extra, long: value.long }
      : insertExtra(value.short, value.medium, value.long);
    const upSource = has(value, "upMedium")
      ? { upShort: value.upShort, upMedium: value.upMedium, upLong: value.upLong }
      : !has(value, "upShort") && !has(value, "upLong")
      ? { upShort: DEFAULT_GESTURE_DISTANCES.upShort, upMedium: DEFAULT_GESTURE_DISTANCES.upMedium,
        upLong: DEFAULT_GESTURE_DISTANCES.upLong }
      : insertUpMedium(
        has(value, "upShort") ? value.upShort : DEFAULT_GESTURE_DISTANCES.upShort,
        has(value, "upLong") ? value.upLong : DEFAULT_GESTURE_DISTANCES.upLong
      );
    return {
      upShort: upSource.upShort, upMedium: upSource.upMedium, upLong: upSource.upLong,
      short: downSource.short, medium: downSource.medium, extra: downSource.extra, long: downSource.long
    };
  }

  function normalizeInputMode(value) {
    return value === "gesture" ? "gesture" : "button";
  }

  function normalizeFeatureSettings(value) {
    const input = value && typeof value === "object" ? value : null;
    const legacyEnabled = input?.enabled !== false;
    const legacyMode = input ? normalizeInputMode(input.inputMode) : "gesture";
    const readSpeed = (key, oldKey, previousDefault, fallback) => {
      const oldValue = input?.[oldKey];
      const chosen = input && has(input, key) ? input[key] :
        oldValue === previousDefault ? fallback : oldValue;
      return typeof chosen === "number" && Number.isFinite(chosen)
        ? Math.min(80, Math.max(0.25, chosen)) : fallback;
    };
    return {
      gestureEnabled: input && has(input, "gestureEnabled")
        ? input.gestureEnabled === true : legacyEnabled && legacyMode === "gesture",
      buttonEnabled: input && has(input, "buttonEnabled")
        ? input.buttonEnabled === true : legacyEnabled && legacyMode === "button",
      gestureDownSpeed: readSpeed("gestureDownSpeed", "downSpeed", 7.5, 2),
      gestureFastDownSpeed: readSpeed("gestureFastDownSpeed", "fastDownSpeed", 45, 20),
      gestureExtraFastDownSpeed: readSpeed("gestureExtraFastDownSpeed", "extraFastDownSpeed", 70, 60),
      buttonDownSpeed: readSpeed("buttonDownSpeed", "downSpeed", 7.5, 2),
      buttonFastDownSpeed: readSpeed("buttonFastDownSpeed", "fastDownSpeed", 45, 20)
    };
  }

  function normalizeStoredGestureDistances(value) {
    const input = value && typeof value === "object" ? value : {};
    const distances = input.gestureDistances;
    const hasIndependentFields = Object.keys(DEFAULT_FEATURE_SETTINGS).some((key) => has(input, key));
    if (!hasIndependentFields && distances && isValidGestureDistances(distances) &&
        distances.short === 24 && distances.medium === 150 && distances.long === 330 &&
        (!has(distances, "extra") || distances.extra === 240) &&
        (!has(distances, "upShort") || distances.upShort === 6) &&
        (!has(distances, "upMedium") || distances.upMedium === 78) &&
        (!has(distances, "upLong") || distances.upLong === 150)) {
      return { ...DEFAULT_GESTURE_DISTANCES };
    }
    return normalizeGestureDistances(distances);
  }

  globalThis.NyanKatScrollPreferences = Object.freeze({
    DEFAULT_GESTURE_DISTANCES, DEFAULT_FEATURE_SETTINGS, isValidGestureDistances,
    normalizeGestureDistances, normalizeStoredGestureDistances, normalizeFeatureSettings, normalizeInputMode
  });
})();
