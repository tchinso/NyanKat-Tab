"use strict";

// Requires playwright-core on NODE_PATH and Chromium (NYANKAT_CHROMIUM_EXECUTABLE).
// Run against an isolated extension profile and a locally fulfilled test page.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");

const root = path.resolve(__dirname, "..");
const fixtureHost = "scroll-fixture.test";
const fixtureUrl = "https://" + fixtureHost + "/page";
const expectedDistances = {
  upShort: 6, upMedium: 150, upLong: 330,
  short: 6, medium: 120, extra: 240, long: 330
};

async function poll(read, matches, description, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let value;
  do {
    value = await read();
    if (matches(value)) return value;
    await sleep(50);
  } while (Date.now() < deadline);
  assert.fail(description + " (last value: " + JSON.stringify(value) + ")");
}

async function readSync(worker, key) {
  return worker.evaluate(async name => (await chrome.storage.sync.get(name))[name], key);
}

async function setSync(worker, update) {
  await worker.evaluate(async values => chrome.storage.sync.set(values), update);
}

async function updateScrollSettings(worker, update) {
  await worker.evaluate(async changes => {
    const { floatingScrollSettings = {} } = await chrome.storage.sync.get("floatingScrollSettings");
    await chrome.storage.sync.set({ floatingScrollSettings: { ...floatingScrollSettings, ...changes } });
  }, update);
}

async function waitForScrollSettings(worker, matches, description) {
  return poll(() => readSync(worker, "floatingScrollSettings"), matches, description);
}

async function openSettings(context, worker) {
  const options = await context.newPage();
  await options.goto(new URL("/scroll-settings.html", worker.url()).href);
  await options.waitForFunction(() => document.documentElement.dataset.settingsReady === "true");
  return options;
}

async function resetPageScroll(page) {
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.scrollTo({ top: 8000, behavior: "instant" }));
  await page.waitForFunction(() => Math.abs(window.scrollY - 8000) < 2);
}

async function drawGesture(page, distance) {
  const startY = distance < 0 ? 500 : 80;
  await page.mouse.move(100, startY);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(100, startY + distance);
  await page.mouse.up({ button: "right" });
}

async function sampleGesture(page, distance, durationMs = 250) {
  await resetPageScroll(page);
  const start = await page.evaluate(() => window.scrollY);
  await drawGesture(page, distance);
  await sleep(durationMs);
  const end = await page.evaluate(() => window.scrollY);
  await page.keyboard.press("Escape");
  return end - start;
}

async function sampleButton(page, durationMs = 250) {
  await resetPageScroll(page);
  const start = await page.evaluate(() => window.scrollY);
  await page.locator("[data-nyankat-floating-scroll] button").first().click();
  await sleep(durationMs);
  const end = await page.evaluate(() => window.scrollY);
  await page.keyboard.press("Escape");
  return end - start;
}

async function verify(context) {
  await context.route("**/*", async route => {
    const url = route.request().url();
    if (url.startsWith("https://" + fixtureHost + "/")) {
      await route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: "<!doctype html><meta charset='utf-8'><title>Scroll fixture</title>" +
          "<style>html,body{margin:0;min-height:24000px}</style><main>Test page</main>"
      });
    } else if (/^https?:/i.test(url)) {
      await route.abort();
    } else {
      await route.continue();
    }
  });

  const worker = context.serviceWorkers().find(item => item.url().endsWith("/background.js")) ||
    await context.waitForEvent("serviceworker", {
      predicate: item => item.url().endsWith("/background.js"), timeout: 10000
    });
  const initial = await waitForScrollSettings(worker, value => value && "gestureEnabled" in value,
    "fresh settings were not initialized");
  assert.equal(initial.gestureEnabled, true);
  assert.equal(initial.buttonEnabled, false);
  assert.deepEqual(initial.gestureDistances, expectedDistances);
  assert.deepEqual(
    [initial.gestureDownSpeed, initial.gestureFastDownSpeed, initial.gestureExtraFastDownSpeed,
      initial.buttonDownSpeed, initial.buttonFastDownSpeed],
    [2, 20, 60, 2, 20]
  );
  console.log("Passed: fresh independent defaults");

  const page = await context.newPage();
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto(fixtureUrl);
  await page.bringToFront();
  await sleep(250);
  assert.equal(await page.locator("[data-nyankat-floating-scroll]").count(), 0);

  const below = await sampleGesture(page, 5);
  const slow = await sampleGesture(page, 6);
  const fast = await sampleGesture(page, 120);
  const extraFast = await sampleGesture(page, 240);
  const slowUp = await sampleGesture(page, -6);
  const fastUp = await sampleGesture(page, -150);
  const top = await sampleGesture(page, -330);
  const bottom = await sampleGesture(page, 330);
  assert.equal(below, 0, "a stroke below 6 px does not scroll");
  assert.ok(slow > 2 && slow < 100, "6 px selects normal downward scrolling: " + slow);
  assert.ok(fast > slow * 3, "120 px selects fast downward scrolling: " + fast);
  assert.ok(extraFast > fast * 1.5, "240 px selects very fast downward scrolling: " + extraFast);
  assert.ok(slowUp < -2 && slowUp > -100, "6 px selects normal upward scrolling: " + slowUp);
  assert.ok(fastUp < slowUp * 3, "150 px selects fast upward scrolling: " + fastUp);
  assert.equal(top, -8000, "330 px upward jumps to the top");
  assert.ok(bottom > 10000, "330 px downward jumps to the bottom");
  console.log("Passed: default gesture thresholds and speeds");

  await updateScrollSettings(worker, { buttonEnabled: true, gestureEnabled: true });
  await page.locator("[data-nyankat-floating-scroll]").waitFor({ state: "visible" });
  assert.ok(await sampleGesture(page, 6) > 2, "gesture stays active with buttons enabled");
  assert.ok(await sampleButton(page) > 2, "buttons work while gestures are enabled");
  await resetPageScroll(page);
  const buttonBounds = await page.locator("[data-nyankat-floating-scroll] button").first().boundingBox();
  assert.ok(buttonBounds, "button bounds are available");
  const buttonX = buttonBounds.x + buttonBounds.width / 2;
  const buttonY = buttonBounds.y + buttonBounds.height / 2;
  await page.mouse.move(buttonX, buttonY);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(buttonX, buttonY + 120);
  await page.mouse.up({ button: "right" });
  await sleep(250);
  assert.equal(await page.evaluate(() => window.scrollY), 8000,
    "a right-drag beginning on a scroll button is not a page gesture");
  await page.keyboard.press("Escape");
  console.log("Passed: buttons and gestures can operate together");

  await updateScrollSettings(worker, {
    gestureDownSpeed: 1, gestureFastDownSpeed: 12, gestureExtraFastDownSpeed: 40,
    buttonDownSpeed: 18, buttonFastDownSpeed: 35
  });
  await sleep(250);
  const distinctGesture = await sampleGesture(page, 6);
  const distinctButton = await sampleButton(page);
  assert.ok(distinctGesture > 0 && distinctButton > distinctGesture * 5,
    "separate speed values control their own input methods");
  console.log("Passed: speeds are independent");

  // Updating the other feature's settings must not stop an ongoing scroll.
  await resetPageScroll(page);
  await drawGesture(page, 6);
  await sleep(100);
  const gestureBefore = await page.evaluate(() => window.scrollY);
  await updateScrollSettings(worker, { buttonFastDownSpeed: 33 });
  await sleep(250);
  assert.ok(await page.evaluate(() => window.scrollY) > gestureBefore + 2,
    "button setting changes do not stop gesture scrolling");
  const beforeButtonDisabled = await page.evaluate(() => window.scrollY);
  await updateScrollSettings(worker, { buttonEnabled: false });
  await page.locator("[data-nyankat-floating-scroll]").waitFor({ state: "detached" });
  await sleep(250);
  assert.ok(await page.evaluate(() => window.scrollY) > beforeButtonDisabled + 2,
    "disabling buttons does not stop gesture scrolling");
  await updateScrollSettings(worker, { buttonEnabled: true });
  await page.locator("[data-nyankat-floating-scroll]").waitFor({ state: "visible" });
  await resetPageScroll(page);
  await page.locator("[data-nyankat-floating-scroll] button").first().click();
  await sleep(100);
  const buttonBefore = await page.evaluate(() => window.scrollY);
  await updateScrollSettings(worker, { gestureFastDownSpeed: 11 });
  await sleep(250);
  assert.ok(await page.evaluate(() => window.scrollY) > buttonBefore + 2,
    "gesture setting changes do not stop button scrolling");
  const beforeGestureDisabled = await page.evaluate(() => window.scrollY);
  await updateScrollSettings(worker, { gestureEnabled: false });
  await sleep(250);
  assert.ok(await page.evaluate(() => window.scrollY) > beforeGestureDisabled + 2,
    "disabling gestures does not stop button scrolling");
  await page.keyboard.press("Escape");
  console.log("Passed: changing one feature does not stop the other");

  await updateScrollSettings(worker, { buttonEnabled: false, gestureEnabled: true });
  await page.locator("[data-nyankat-floating-scroll]").waitFor({ state: "detached" });
  assert.ok(await sampleGesture(page, 6) > 0, "disabling buttons leaves gestures active");
  await updateScrollSettings(worker, { buttonEnabled: true, gestureEnabled: false });
  await page.locator("[data-nyankat-floating-scroll]").waitFor({ state: "visible" });
  await sleep(150);
  assert.equal(await sampleGesture(page, 6), 0, "disabling gestures leaves no gesture scrolling");
  assert.ok(await sampleButton(page) > 2, "disabling gestures leaves buttons active");
  console.log("Passed: feature switches are independent");

  await updateScrollSettings(worker, { buttonEnabled: true, gestureEnabled: true });
  await page.locator("[data-nyankat-floating-scroll]").waitFor({ state: "visible" });
  await resetPageScroll(page);
  await drawGesture(page, 6);
  await sleep(100);
  const beforeButtonExclusion = await page.evaluate(() => window.scrollY);
  await setSync(worker, {
    floatingScrollDisabledSites: [fixtureHost], floatingScrollGestureDisabledSites: []
  });
  await page.locator("[data-nyankat-floating-scroll]").waitFor({ state: "detached" });
  await sleep(250);
  assert.ok(await page.evaluate(() => window.scrollY) > beforeButtonExclusion + 2,
    "button site exclusion does not stop ongoing gesture scrolling");
  assert.ok(await sampleGesture(page, 6) > 0, "button site exclusion does not exclude gestures");
  await setSync(worker, {
    floatingScrollDisabledSites: [], floatingScrollGestureDisabledSites: []
  });
  await page.locator("[data-nyankat-floating-scroll]").waitFor({ state: "visible" });
  await resetPageScroll(page);
  await page.locator("[data-nyankat-floating-scroll] button").first().click();
  await sleep(100);
  const beforeGestureExclusion = await page.evaluate(() => window.scrollY);
  await setSync(worker, {
    floatingScrollDisabledSites: [], floatingScrollGestureDisabledSites: [fixtureHost]
  });
  await sleep(250);
  assert.ok(await page.evaluate(() => window.scrollY) > beforeGestureExclusion + 2,
    "gesture site exclusion does not stop ongoing button scrolling");
  assert.equal(await sampleGesture(page, 6), 0, "gesture site exclusion blocks only gestures");
  assert.ok(await sampleButton(page) > 2, "gesture site exclusion does not exclude buttons");
  console.log("Passed: site exclusions are independent");

  await setSync(worker, {
    floatingScrollDisabledSites: [], floatingScrollGestureDisabledSites: [],
    floatingScrollSettings: {
      enabled: true, inputMode: "gesture",
      gestureDistances: {
        upShort: 6, upMedium: 78, upLong: 150,
        short: 24, medium: 150, extra: 240, long: 330
      },
      downSpeed: 7.5, fastDownSpeed: 45, extraFastDownSpeed: 70
    }
  });
  const options = await openSettings(context, worker);
  assert.equal(await options.locator("#gestureEnabled").isChecked(), true);
  assert.equal(await options.locator("#buttonEnabled").isChecked(), false);
  for (const [id, value] of Object.entries({
    gestureUpShort: 6, gestureUpMedium: 150, gestureUpLong: 330,
    gestureShort: 6, gestureMedium: 120, gestureExtra: 240, gestureLong: 330,
    gestureDownSpeed: 2, gestureFastDownSpeed: 20, gestureExtraFastDownSpeed: 60
  })) assert.equal(await options.locator("#" + id).inputValue(), String(value), id);
  const popup = await context.newPage();
  await popup.goto(new URL("/popup.html", worker.url()).href);
  await popup.waitForFunction(() => Boolean(window.NyanKatSettingsTransfer));
  const previousExport = await popup.evaluate(() => window.NyanKatSettingsTransfer.buildExport());
  assert.deepEqual(previousExport.sync.floatingScrollSettings.gestureDistances, expectedDistances);
  assert.equal(previousExport.sync.floatingScrollSettings.gestureDownSpeed, 2);

  await setSync(worker, { floatingScrollSettings: { enabled: false, inputMode: "gesture" } });
  await options.reload();
  await options.waitForFunction(() => document.documentElement.dataset.settingsReady === "true");
  assert.equal(await options.locator("#gestureEnabled").isChecked(), false);
  assert.equal(await options.locator("#buttonEnabled").isChecked(), false);

  const customDistances = {
    upShort: 8, upMedium: 88, upLong: 230, short: 7, medium: 70, extra: 130, long: 260
  };
  await setSync(worker, {
    floatingScrollSettings: {
      enabled: true, inputMode: "button", gestureDistances: customDistances,
      downSpeed: 4, fastDownSpeed: 30, extraFastDownSpeed: 66
    }
  });
  await options.reload();
  await options.waitForFunction(() => document.documentElement.dataset.settingsReady === "true");
  assert.equal(await options.locator("#gestureEnabled").isChecked(), false);
  assert.equal(await options.locator("#buttonEnabled").isChecked(), true);
  assert.equal(await options.locator("#gestureDownSpeed").inputValue(), "4");
  assert.equal(await options.locator("#buttonDownSpeed").inputValue(), "4");
  assert.equal(await options.locator("#gestureExtraFastDownSpeed").inputValue(), "66");
  assert.equal(await options.locator("#gestureUpMedium").inputValue(), "88");
  assert.equal(await options.locator("#gestureMedium").inputValue(), "70");
  const customExport = await popup.evaluate(() => window.NyanKatSettingsTransfer.buildExport());
  assert.deepEqual(customExport.sync.floatingScrollSettings.gestureDistances, customDistances);
  assert.equal(customExport.sync.floatingScrollSettings.buttonDownSpeed, 4);
  assert.equal(customExport.sync.floatingScrollSettings.buttonEnabled, true);
  console.log("Passed: previous defaults migrate and custom settings survive");

  await options.locator("#gestureEnabled").check();
  await waitForScrollSettings(worker, value => value?.gestureEnabled === true,
    "gesture toggle was not saved");
  const secondOptions = await openSettings(context, worker);
  await Promise.all([
    options.locator("#gestureDownSpeed").fill("7"),
    secondOptions.locator("#buttonDownSpeed").fill("13")
  ]);
  await waitForScrollSettings(worker, value => value?.gestureEnabled === true &&
    value.gestureDownSpeed === 7 && value.buttonDownSpeed === 13,
  "independent settings edited from two tabs were not saved");
  await secondOptions.close();
  await options.reload();
  await options.waitForFunction(() => document.documentElement.dataset.settingsReady === "true");
  assert.equal(await options.locator("#gestureEnabled").isChecked(), true);
  assert.equal(await options.locator("#buttonEnabled").isChecked(), true);
  assert.equal(await options.locator("#gestureDownSpeed").inputValue(), "7");
  assert.equal(await options.locator("#buttonDownSpeed").inputValue(), "13");
  console.log("Passed: independent edits from two tabs survive reopening");
  await options.locator("#gestureDownSpeed").fill("");
  await options.locator("#buttonDownSpeed").fill("14");
  await waitForScrollSettings(worker, value => value?.buttonDownSpeed === 14 &&
    value.gestureDownSpeed === 7, "a separate valid setting was not saved");
  assert.notEqual(await options.locator("#status").textContent(), "저장됨",
    "an invalid gesture value is not reported as saved after another setting changes");
  await options.locator("#gestureDownSpeed").fill("7");
  await options.waitForFunction(() => document.querySelector("#status").textContent === "저장됨");
  console.log("Passed: invalid input does not block or misreport an independent edit");
  const independentExport = await popup.evaluate(() => window.NyanKatSettingsTransfer.buildExport());
  await updateScrollSettings(worker, { gestureEnabled: false, buttonEnabled: false, gestureDownSpeed: 1 });
  await popup.evaluate(async data => {
    const transfer = window.NyanKatSettingsTransfer;
    await transfer.applyImport(transfer.parseImport(JSON.stringify(data)));
  }, independentExport);
  await waitForScrollSettings(worker, value => value?.gestureEnabled === true &&
    value.buttonEnabled === true && value.gestureDownSpeed === 7 && value.buttonDownSpeed === 14,
  "settings backup did not restore the independent values");
  console.log("Passed: settings backup restores both independent features");
  await popup.close();
  await options.close();
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "nyankat-scroll-browser-"));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium", headless: true,
      executablePath: process.env.NYANKAT_CHROMIUM_EXECUTABLE || undefined,
      args: [
        "--disable-extensions-except=" + root, "--load-extension=" + root,
        "--disable-background-networking"
      ]
    });
    await verify(context);
  } finally {
    await context?.close();
    const resolved = fs.realpathSync(profile);
    if (path.dirname(resolved) === fs.realpathSync(os.tmpdir()) &&
        path.basename(resolved).startsWith("nyankat-scroll-browser-")) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
