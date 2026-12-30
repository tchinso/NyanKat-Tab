"use strict";

(() => {

const FLOATING_SCROLL_DEFAULT_SETTINGS = {
  floatingScrollSettings: {
    ...NyanKatScrollPreferences.DEFAULT_FEATURE_SETTINGS,
    gestureDistances: NyanKatScrollPreferences.DEFAULT_GESTURE_DISTANCES,
    showPositionHandle: true,
    buttonSize: 72,
    opacity: 0.2,
    middleButtonGestures: false,
    position: { x: 1, y: 0.5 }
  },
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

const FLOATING_SCROLL_MIN_SIZE = 20;
const FLOATING_SCROLL_MAX_SIZE = 140;
const FLOATING_SCROLL_MIN_SPEED = 0.25;
const FLOATING_SCROLL_MAX_SPEED = 80;
// Cumulative retry times after the first bottom jump: 300, 750, 1500, 2500 ms.
const BOTTOM_RETRY_GAPS = [300, 450, 750, 1000];

let scrollSettings = null;
let container = null;
let detachGestures = null;
let scrollFrame = 0;
let scrollSpeed = 0;
let scrollSource = null;
let scrollAccumulator = 0;
let scrollTarget = null;
let lastScrollableElement = null;
let lastFrameTime = 0;
let dragState = null;
let fullscreenVisibilityFrame = 0;
let bottomRetryTimer = null;
let bottomRetryIndex = 0;
let bottomRetryUrl = "";
let bottomRetrySource = null;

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
  const defaultPosition = FLOATING_SCROLL_DEFAULT_SETTINGS.floatingScrollSettings.position;
  return {
    ...NyanKatScrollPreferences.normalizeFeatureSettings(value),
    gestureDistances: NyanKatScrollPreferences.normalizeStoredGestureDistances(value),
    showPositionHandle: !value || value.showPositionHandle !== false,
    buttonSize: clampNumber(
      value && value.buttonSize,
      FLOATING_SCROLL_MIN_SIZE,
      FLOATING_SCROLL_MAX_SIZE,
      FLOATING_SCROLL_DEFAULT_SETTINGS.floatingScrollSettings.buttonSize
    ),
    opacity: clampNumber(
      value && value.opacity,
      0,
      1,
      FLOATING_SCROLL_DEFAULT_SETTINGS.floatingScrollSettings.opacity
    ),
    middleButtonGestures: value?.middleButtonGestures === true,
    position: {
      x: clampNumber(value && value.position && value.position.x, 0, 1, defaultPosition.x),
      y: clampNumber(value && value.position && value.position.y, 0, 1, defaultPosition.y)
    }
  };
}

function normalizeDisabledSites(values) {
  if (!Array.isArray(values)) {
    return [];
  }

  return Array.from(new Set(values.map(normalizeHost).filter(Boolean)));
}

function matchesHost(currentHost, host) {
  return NyanKatScrollSites.matchesSite(currentHost, host);
}

function getScrollElement() {
  return document.scrollingElement || document.documentElement;
}

function getScrollTop() {
  const scrollElement = getScrollElement();
  return Math.max(
    window.scrollY || window.pageYOffset || 0,
    scrollElement ? scrollElement.scrollTop : 0,
    document.documentElement ? document.documentElement.scrollTop : 0,
    document.body ? document.body.scrollTop : 0
  );
}

function getMaxScrollTop() {
  const scrollElement = getScrollElement();
  const scrollHeight = Math.max(
    scrollElement ? scrollElement.scrollHeight : 0,
    document.documentElement ? document.documentElement.scrollHeight : 0,
    document.body ? document.body.scrollHeight : 0
  );

  return Math.max(0, scrollHeight - window.innerHeight);
}

function getElementMaxScrollTop(element) {
  return Math.max(0, element.scrollHeight - element.clientHeight);
}

function getScrollTargetTop(target) {
  return target && target.element ? target.element.scrollTop : getScrollTop();
}

function getScrollTargetMaxTop(target) {
  return target && target.element ? getElementMaxScrollTop(target.element) : getMaxScrollTop();
}

function canScrollTarget(target, speed) {
  const scrollTop = getScrollTargetTop(target);
  const maxScrollTop = getScrollTargetMaxTop(target);
  return speed > 0 ? scrollTop < maxScrollTop - 1 : scrollTop > 0;
}

function isScrollableElement(element, speed) {
  if (
    !(element instanceof Element) ||
    element === document.documentElement ||
    element === document.body ||
    (container && (element === container || container.contains(element))) ||
    element.isConnected === false
  ) {
    return false;
  }

  const maxScrollTop = getElementMaxScrollTop(element);
  if (maxScrollTop <= 1) {
    return false;
  }

  const style = window.getComputedStyle(element);
  if (!/(auto|scroll|overlay)/.test(style.overflowY)) {
    return false;
  }

  if (!speed) {
    return element.scrollTop > 0 || element.scrollTop < maxScrollTop - 1;
  }

  return speed > 0 ? element.scrollTop < maxScrollTop - 1 : element.scrollTop > 0;
}

function findClosestScrollableElement(target, speed) {
  let element = target instanceof Element ? target : target && target.parentElement;

  while (element && element !== document.documentElement) {
    if (isScrollableElement(element, speed)) {
      return element;
    }

    element = element.parentElement;
  }

  return null;
}

function findBestScrollableElement(speed, excludedElement = null) {
  let bestElement = null;
  let bestScore = 0;

  for (const element of document.querySelectorAll("body *")) {
    if (element === excludedElement || !isScrollableElement(element, speed)) {
      continue;
    }

    const rect = element.getBoundingClientRect();
    const visibleWidth = Math.min(window.innerWidth, rect.right) - Math.max(0, rect.left);
    const visibleHeight = Math.min(window.innerHeight, rect.bottom) - Math.max(0, rect.top);
    if (visibleWidth <= 0 || visibleHeight <= 0) {
      continue;
    }

    const visibleArea = visibleWidth * visibleHeight;
    const score = visibleArea + Math.min(getElementMaxScrollTop(element), 10000) * 10;
    if (score > bestScore) {
      bestScore = score;
      bestElement = element;
    }
  }

  return bestElement;
}

function findScrollableElementTarget(speed, excludedElement = null) {
  if (lastScrollableElement !== excludedElement && isScrollableElement(lastScrollableElement, speed)) {
    return { element: lastScrollableElement };
  }

  const activeScrollableElement = findClosestScrollableElement(document.activeElement, speed);
  if (activeScrollableElement && activeScrollableElement !== excludedElement) {
    return { element: activeScrollableElement };
  }

  const bestScrollableElement = findBestScrollableElement(speed, excludedElement);
  return bestScrollableElement ? { element: bestScrollableElement } : null;
}

function findScrollTarget(speed) {
  const documentTarget = { element: null };
  if (canScrollTarget(documentTarget, speed)) {
    return documentTarget;
  }

  return findScrollableElementTarget(speed) || documentTarget;
}

function isAtScrollLimit(speed) {
  if (!scrollTarget || !canScrollTarget(scrollTarget, speed)) {
    scrollTarget = findScrollTarget(speed);
  }

  return !canScrollTarget(scrollTarget, speed);
}

function scrollDocumentByAmount(scrollAmount) {
  const beforeScrollTop = getScrollTop();
  // A site's scroll-behavior:smooth defers numeric scrollBy/scrollTop changes.
  // Each animation frame must move immediately so the progress check is valid.
  window.scrollBy({ top: scrollAmount, left: 0, behavior: "instant" });

  if (getScrollTop() !== beforeScrollTop) {
    return true;
  }

  const scrollElements = [getScrollElement(), document.documentElement, document.body].filter(
    (element, index, elements) => element && elements.indexOf(element) === index
  );
  const nextScrollTop = clampNumber(beforeScrollTop + scrollAmount, 0, getMaxScrollTop(), beforeScrollTop);
  if (nextScrollTop === beforeScrollTop) {
    return false;
  }

  for (const scrollElement of scrollElements) {
    setScrollTopInstantly(scrollElement, nextScrollTop);
    if (getScrollTop() !== beforeScrollTop) {
      return true;
    }
  }

  return false;
}

function setScrollTopInstantly(element, top) {
  if (typeof element.scrollTo === "function") {
    element.scrollTo({ top, behavior: "instant" });
  } else {
    element.scrollTop = top;
  }
}

function scrollElementByAmount(element, scrollAmount) {
  const beforeScrollTop = element.scrollTop;
  const nextScrollTop = clampNumber(
    beforeScrollTop + scrollAmount,
    0,
    getElementMaxScrollTop(element),
    beforeScrollTop
  );
  if (nextScrollTop === beforeScrollTop) {
    return false;
  }

  setScrollTopInstantly(element, nextScrollTop);
  return element.scrollTop !== beforeScrollTop;
}

function scrollByAmount(scrollAmount) {
  if (!scrollTarget || !canScrollTarget(scrollTarget, scrollSpeed)) {
    scrollTarget = findScrollTarget(scrollSpeed);
  }

  if (scrollTarget && scrollTarget.element) {
    if (scrollElementByAmount(scrollTarget.element, scrollAmount)) {
      return true;
    }

    const alternativeTarget = findScrollableElementTarget(scrollSpeed, scrollTarget.element);
    if (alternativeTarget && scrollElementByAmount(alternativeTarget.element, scrollAmount)) {
      scrollTarget = alternativeTarget;
      return true;
    }

    scrollTarget = { element: null };
    return scrollDocumentByAmount(scrollAmount);
  }

  if (scrollDocumentByAmount(scrollAmount)) {
    return true;
  }

  const alternativeTarget = findScrollableElementTarget(scrollSpeed);
  if (alternativeTarget && scrollElementByAmount(alternativeTarget.element, scrollAmount)) {
    scrollTarget = alternativeTarget;
    return true;
  }

  return false;
}

function stopAutoScroll() {
  cancelBottomRetries();
  if (scrollFrame) {
    window.cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
  }

  scrollSpeed = 0;
  scrollSource = null;
  scrollAccumulator = 0;
  scrollTarget = null;
  lastFrameTime = 0;
}

function startAutoScroll(speed, startElement, source) {
  stopAutoScroll();
  const magnitude = clampNumber(Math.abs(speed), FLOATING_SCROLL_MIN_SPEED, FLOATING_SCROLL_MAX_SPEED, 0);
  scrollSpeed = Math.sign(speed) * magnitude;
  if (!scrollSpeed) {
    return;
  }
  scrollSource = source;

  const element = findClosestScrollableElement(startElement, scrollSpeed);
  scrollTarget = element ? { element } : findScrollTarget(scrollSpeed);

  const tick = (timestamp) => {
    if (!scrollSpeed || isAtScrollLimit(scrollSpeed)) {
      stopAutoScroll();
      return;
    }

    const elapsed = lastFrameTime ? Math.min(100, timestamp - lastFrameTime) : 1000 / 60;
    lastFrameTime = timestamp;
    scrollAccumulator += scrollSpeed * (elapsed / (1000 / 60));
    const scrollAmount = Math.trunc(scrollAccumulator);

    if (scrollAmount !== 0) {
      scrollAccumulator -= scrollAmount;
      if (!scrollByAmount(scrollAmount)) {
        stopAutoScroll();
        return;
      }
    }

    scrollFrame = window.requestAnimationFrame(tick);
  };

  scrollFrame = window.requestAnimationFrame(tick);
}

function setPageScrollTop(top) {
  const targetTop = Math.round(clampNumber(top, 0, getMaxScrollTop(), 0));
  try {
    window.scrollTo({ top: targetTop, behavior: "instant" });
  } catch {
    window.scrollTo(0, targetTop);
  }
}

function cancelBottomRetries() {
  if (bottomRetryTimer !== null) {
    window.clearTimeout(bottomRetryTimer);
    bottomRetryTimer = null;
  }
  bottomRetryIndex = 0;
  bottomRetryUrl = "";
  bottomRetrySource = null;
}

function scheduleBottomRetry(previousMaxScrollTop) {
  if (bottomRetryIndex >= BOTTOM_RETRY_GAPS.length || !bottomRetryUrl) {
    return;
  }
  const delay = BOTTOM_RETRY_GAPS[bottomRetryIndex];
  bottomRetryTimer = window.setTimeout(() => {
    bottomRetryTimer = null;
    if (!bottomRetryUrl || location.href !== bottomRetryUrl || !scrollSettings) {
      cancelBottomRetries();
      return;
    }
    const maxScrollTop = getMaxScrollTop();
    if (maxScrollTop > previousMaxScrollTop && maxScrollTop - getScrollTop() >= 1) {
      setPageScrollTop(maxScrollTop);
    }
    bottomRetryIndex += 1;
    if (bottomRetryIndex >= BOTTOM_RETRY_GAPS.length) {
      cancelBottomRetries();
      return;
    }
    scheduleBottomRetry(maxScrollTop);
  }, delay);
}

function scrollPageTo(top) {
  cancelBottomRetries();
  stopAutoScroll();
  setPageScrollTop(top);
}

function scrollPageToBottom(source) {
  cancelBottomRetries();
  stopAutoScroll();
  bottomRetryUrl = location.href;
  bottomRetrySource = source;
  bottomRetryIndex = 0;
  const maxScrollTop = getMaxScrollTop();
  setPageScrollTop(maxScrollTop);
  scheduleBottomRetry(maxScrollTop);
}

function getContainerBounds() {
  if (!container) {
    return null;
  }

  const rect = container.getBoundingClientRect();
  const gap = 12;
  const maxLeft = Math.max(gap, window.innerWidth - rect.width - gap);
  const maxTop = Math.max(gap, window.innerHeight - rect.height - gap);
  return {
    gap,
    maxLeft,
    maxTop,
    rangeX: Math.max(0, maxLeft - gap),
    rangeY: Math.max(0, maxTop - gap)
  };
}

function positionContainer() {
  if (!container || !scrollSettings) {
    return;
  }

  const bounds = getContainerBounds();
  if (!bounds) {
    return;
  }

  const position = scrollSettings.position;
  const left = bounds.gap + bounds.rangeX * position.x;
  const top = bounds.gap + bounds.rangeY * position.y;
  container.style.left = Math.round(left) + "px";
  container.style.top = Math.round(top) + "px";
}

function persistPosition() {
  if (!scrollSettings) {
    return;
  }

  const position = { ...scrollSettings.position };
  void chrome.runtime.sendMessage({
    type: "nyankat-scroll-update-settings", changes: { position }
  }).catch(() => {});
}

function beginPositionDrag(event) {
  if (
    dragState || !container || !scrollSettings || !scrollSettings.showPositionHandle ||
    event.button !== 0 || event.isPrimary === false
  ) {
    return;
  }

  if (scrollSource === "button" || bottomRetrySource === "button") stopAutoScroll();
  const rect = container.getBoundingClientRect();
  dragState = {
    handle: event.currentTarget,
    pointerId: event.pointerId,
    offsetX: event.clientX - rect.left,
    offsetY: event.clientY - rect.top
  };
  event.preventDefault();
  event.stopPropagation();
  dragState.handle.style.cursor = "grabbing";
  dragState.handle.setPointerCapture(event.pointerId);
}

function movePositionDrag(event) {
  if (!dragState || !container || event.pointerId !== dragState.pointerId || !scrollSettings) {
    return;
  }

  const bounds = getContainerBounds();
  if (!bounds) {
    return;
  }

  const left = clampNumber(event.clientX - dragState.offsetX, bounds.gap, bounds.maxLeft, bounds.gap);
  const top = clampNumber(event.clientY - dragState.offsetY, bounds.gap, bounds.maxTop, bounds.gap);
  scrollSettings.position = {
    x: bounds.rangeX ? (left - bounds.gap) / bounds.rangeX : 0,
    y: bounds.rangeY ? (top - bounds.gap) / bounds.rangeY : 0
  };
  positionContainer();
  event.preventDefault();
  event.stopPropagation();
}

function endPositionDrag(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) {
    return;
  }

  const handle = dragState.handle;
  dragState = null;
  handle.style.cursor = "grab";
  if (handle.hasPointerCapture(event.pointerId)) {
    handle.releasePointerCapture(event.pointerId);
  }
  event.preventDefault();
  event.stopPropagation();
  persistPosition();
}

function createPositionHandle() {
  const button = document.createElement("button");
  button.type = "button";
  button.title = "드래그해서 자동 스크롤 버튼 위치 조정";
  button.setAttribute("aria-label", button.title);
  button.setAttribute("data-nyankat-position-handle", "true");
  // Stay outside the grid layout so the four scroll buttons keep their size
  // and spacing. The larger circle fits in the space freed by thinner button backgrounds.
  button.style.cssText = [
    "all:initial",
    "background:#ef4444",
    "border:0",
    "border-radius:50%",
    "box-sizing:border-box",
    "cursor:grab",
    "display:block",
    "height:24px",
    "left:50%",
    "opacity:" + scrollSettings.opacity,
    "padding:0",
    "position:absolute",
    "top:50%",
    "touch-action:none",
    "transform:translate(-50%,-50%)",
    "width:24px",
    "z-index:1"
  ].join(";");
  button.addEventListener("pointerdown", beginPositionDrag);
  button.addEventListener("pointermove", movePositionDrag);
  button.addEventListener("pointerup", endPositionDrag);
  button.addEventListener("pointercancel", endPositionDrag);
  button.addEventListener("lostpointercapture", endPositionDrag);
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  return button;
}

function createButton(label, title, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.title = title;
  button.setAttribute("aria-label", title);
  button.style.cssText = [
    "align-items:center",
    "align-self:center",
    "justify-self:center",
    "box-sizing:border-box",
    "background:rgba(20,20,20,.84)",
    "border:1px solid rgba(255,255,255,.3)",
    "border-radius:10px",
    "box-shadow:0 6px 18px rgba(0,0,0,.22)",
    "color:white",
    "cursor:pointer",
    "display:flex",
    "font-family:'Segoe UI Emoji','Apple Color Emoji','Noto Color Emoji',sans-serif",
    "font-size:" + Math.max(14, Math.round(scrollSettings.buttonSize * 0.58)) + "px",
    "height:" + (scrollSettings.buttonSize - 6) + "px",
    "justify-content:center",
    "line-height:1",
    "opacity:" + scrollSettings.opacity,
    "padding:0",
    "touch-action:none",
    "width:" + (scrollSettings.buttonSize - 6) + "px"
  ].join(";");

  button.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
  });
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action();
  });

  return button;
}

function rememberScrollableElement(event) {
  if (container && container.contains(event.target)) {
    return;
  }

  const scrollableElement = findClosestScrollableElement(event.target, 0);
  if (scrollableElement) {
    lastScrollableElement = scrollableElement;
  }
}

function removeContainer() {
  if (scrollSource === "button" || bottomRetrySource === "button") stopAutoScroll();
  dragState = null;
  if (container) {
    container.remove();
    container = null;
  }
}

function syncFullscreenVisibility() {
  if (!scrollSettings) {
    return;
  }

  const isYouTubeFullscreen = location.hostname === "www.youtube.com" && Boolean(
    document.querySelector("ytd-watch-flexy[fullscreen], .html5-video-player.ytp-fullscreen")
  );
  const isNativeVideoFullscreen = Array.from(document.querySelectorAll("video")).some(
    (video) => video.webkitDisplayingFullscreen
  );
  const isFullscreen = Boolean(
    document.fullscreenElement || document.webkitFullscreenElement ||
    isYouTubeFullscreen || isNativeVideoFullscreen
  );
  if (container) container.style.display = isFullscreen ? "none" : "grid";
  if (isFullscreen) {
    removeGestures();
    stopAutoScroll();
  } else {
    if (scrollSettings.gestureEnabled && !detachGestures) {
      detachGestures = NyanKatScrollGestures.attach({
        thresholds: scrollSettings.gestureDistances,
        middleButtonGestures: scrollSettings.middleButtonGestures,
        onAction: (action, target) => runScrollAction(action, target, "gesture")
      });
    }
    positionContainer();
  }
}

function removeGestures() {
  if (detachGestures) {
    detachGestures();
    detachGestures = null;
  }
}

function runScrollAction(action, startElement, source) {
  if (!scrollSettings) return;
  const normal = source === "button" ? scrollSettings.buttonDownSpeed : scrollSettings.gestureDownSpeed;
  const fast = source === "button" ? scrollSettings.buttonFastDownSpeed : scrollSettings.gestureFastDownSpeed;
  switch (action) {
    case "slowUp": startAutoScroll(-normal, startElement, source); break;
    case "fastUp": startAutoScroll(-fast, startElement, source); break;
    case "slow": startAutoScroll(normal, startElement, source); break;
    case "fast": startAutoScroll(fast, startElement, source); break;
    case "extraFast": startAutoScroll(scrollSettings.gestureExtraFastDownSpeed, startElement, source); break;
    case "top": scrollPageTo(0); break;
    case "bottom": scrollPageToBottom(source); break;
  }
}

function scheduleFullscreenVisibility() {
  if (fullscreenVisibilityFrame) {
    return;
  }

  fullscreenVisibilityFrame = window.requestAnimationFrame(() => {
    fullscreenVisibilityFrame = 0;
    syncFullscreenVisibility();
  });
}

function renderContainer() {
  removeContainer();
  if (!scrollSettings?.buttonEnabled || !document.documentElement) {
    return;
  }
  const size = scrollSettings.buttonSize;
  container = document.createElement("div");
  container.setAttribute("data-nyankat-floating-scroll", "true");
  container.setAttribute("aria-label", "자동 스크롤 버튼");
  container.style.cssText = [
    "display:grid",
    "gap:6px",
    "grid-template-columns:repeat(2, " + size + "px)",
    "grid-template-rows:repeat(2, " + size + "px)",
    "position:fixed",
    "z-index:2147483647",
    "user-select:none",
    "touch-action:none"
  ].join(";");

  container.append(
    createButton("🔽", "아래로 자동 스크롤", () => runScrollAction("slow", null, "button")),
    createButton("⬆️", "페이지 최상단으로 이동", () => runScrollAction("top", null, "button")),
    createButton("⏬", "빠르게 아래로 자동 스크롤", () => runScrollAction("fast", null, "button")),
    createButton("⬇️", "페이지 최하단으로 이동", () => runScrollAction("bottom", null, "button"))
  );
  if (scrollSettings.showPositionHandle) container.append(createPositionHandle());

  document.documentElement.append(container);
  positionContainer();
  syncFullscreenVisibility();
}

function applySettings(settings) {
  const currentHost = location.href;
  const normalizedSettings = normalizeScrollSettings(settings.floatingScrollSettings);
  normalizedSettings.gestureEnabled &&= !normalizeDisabledSites(settings.floatingScrollGestureDisabledSites)
    .some((host) => matchesHost(currentHost, host));
  normalizedSettings.buttonEnabled &&= !normalizeDisabledSites(settings.floatingScrollDisabledSites)
    .some((host) => matchesHost(currentHost, host));
  const previous = scrollSettings;
  const buttonChanged = !previous || previous.buttonEnabled !== normalizedSettings.buttonEnabled ||
    previous.buttonSize !== normalizedSettings.buttonSize || previous.opacity !== normalizedSettings.opacity ||
    previous.showPositionHandle !== normalizedSettings.showPositionHandle ||
    previous.position.x !== normalizedSettings.position.x || previous.position.y !== normalizedSettings.position.y;
  const gestureChanged = !previous || previous.gestureEnabled !== normalizedSettings.gestureEnabled ||
    previous.middleButtonGestures !== normalizedSettings.middleButtonGestures ||
    JSON.stringify(previous.gestureDistances) !== JSON.stringify(normalizedSettings.gestureDistances);
  scrollSettings = normalizedSettings;
  if (gestureChanged) {
    removeGestures();
    if (!scrollSettings.gestureEnabled && (scrollSource === "gesture" || bottomRetrySource === "gesture")) {
      stopAutoScroll();
    }
  }
  if (buttonChanged) renderContainer();
  syncFullscreenVisibility();
}

function init() {
  refreshForPageUrl();
}

function refreshForPageUrl() {
  // Object defaults are recursively merged by Chrome, which would inject new
  // feature fields into legacy settings before the migration can inspect them.
  chrome.storage.sync.get(Object.keys(FLOATING_SCROLL_DEFAULT_SETTINGS), (stored) => {
    applySettings({ ...FLOATING_SCROLL_DEFAULT_SETTINGS, ...stored });
  });
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (
    areaName !== "sync" ||
    !changes.floatingScrollSettings && !changes.floatingScrollGestureDisabledSites &&
      !changes.floatingScrollDisabledSites
  ) {
    return;
  }

  refreshForPageUrl();
});

// YouTube changes between watch, Shorts, channel, and general pages without
// reloading the document. Recheck the current route when its navigation ends.
document.addEventListener("yt-navigate-finish", refreshForPageUrl);
window.addEventListener("popstate", refreshForPageUrl);

window.addEventListener("pointerdown", (event) => {
  if (!container || !container.contains(event.target)) cancelBottomRetries();
}, true);
window.addEventListener("touchstart", cancelBottomRetries, { capture: true, passive: true });
window.addEventListener("mousedown", (event) => {
  cancelBottomRetries();
  if (!container || !container.contains(event.target)) {
    rememberScrollableElement(event);
    stopAutoScroll();
  }
}, true);
window.addEventListener("wheel", (event) => {
  cancelBottomRetries();
  rememberScrollableElement(event);
}, { capture: true, passive: true });
window.addEventListener("keydown", stopAutoScroll, true);
window.addEventListener("blur", (event) => {
  // Element focus changes within a page must not cancel auto scrolling.
  if (event.target === window) stopAutoScroll();
});
window.addEventListener("resize", positionContainer);
document.addEventListener("fullscreenchange", syncFullscreenVisibility);
document.addEventListener("webkitfullscreenchange", syncFullscreenVisibility);
document.addEventListener("webkitbeginfullscreen", syncFullscreenVisibility, true);
document.addEventListener("webkitendfullscreen", syncFullscreenVisibility, true);
if (location.hostname === "www.youtube.com") {
  const youtubeFullscreenObserver = new MutationObserver((mutations) => {
    if (mutations.some((mutation) =>
      mutation.type === "attributes" &&
      (mutation.target.matches("ytd-watch-flexy") ||
        mutation.target.matches(".html5-video-player"))
    )) {
      scheduleFullscreenVisibility();
    }
  });
  const observeYouTubeFullscreen = () => {
    youtubeFullscreenObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "fullscreen"],
      subtree: true
    });
    syncFullscreenVisibility();
  };
  if (document.documentElement) {
    observeYouTubeFullscreen();
  } else {
    document.addEventListener("DOMContentLoaded", observeYouTubeFullscreen, { once: true });
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopAutoScroll();
  }
});
window.addEventListener("pagehide", () => {
  cancelBottomRetries();
  stopAutoScroll();
});

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}

})();
