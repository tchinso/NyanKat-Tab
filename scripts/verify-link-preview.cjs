"use strict";

// Requires playwright-core on NODE_PATH and Chromium/Edge (NYANKAT_CHROMIUM_EXECUTABLE).
// Verifies the middle-button guard inside link preview frames on an isolated profile.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");

const root = path.resolve(__dirname, "..");
const providerHost = "preview-provider.test";
const providerUrl = "https://" + providerHost + "/page";
const plainPageUrl = "https://" + providerHost + "/plain";
const targetUrl = "https://preview-target.test/tall";
const nestedUrl = "https://frames.preview-target.test/nested";
const plainFrameUrl = "https://frames.preview-provider.test/plain-frame";
const linkTargetUrl = "https://preview-link.test/destination";

function observerMarkup() {
  return "<script>(() => {" +
    "const log = []; window.__mouseLog = log; window.__wheelCount = 0; window.__auxCount = 0;" +
    "window.addEventListener('mousedown', (event) => {" +
    "  const entry = { button: event.button, buttons: event.buttons, trusted: event.isTrusted," +
    "    cancelable: event.cancelable, defaultPrevented: event.defaultPrevented," +
    "    x: event.clientX, y: event.clientY, target: event.target?.id || event.target?.tagName };" +
    "  log.push(entry);" +
    "  setTimeout(() => { entry.defaultPrevented = event.defaultPrevented; }, 0);" +
    "}, true);" +
    "window.addEventListener('wheel', () => { window.__wheelCount += 1; }, true);" +
    "window.addEventListener('auxclick', () => { window.__auxCount += 1; }, true);" +
    "})();</script>";
}

const targetBody = "<!doctype html><meta charset='utf-8'><title>Tall preview fixture</title>" +
  "<style>html,body{margin:0;height:6000px;background:#fff;font-family:sans-serif}" +
  "#target-link{position:absolute;left:20px;top:24px;display:inline-block;padding:10px 16px;background:#d1fae5}" +
  "#nested{position:absolute;left:20px;top:400px;width:calc(100% - 40px);height:150px;border:1px solid #94a3b8}</style>" +
  "<a id='target-link' href='" + linkTargetUrl + "'>Preview target link</a>" +
  "<p style='position:absolute;left:20px;top:110px'>Tall preview page for middle-button verification.</p>" +
  "<iframe id='nested' src='" + nestedUrl + "'></iframe>" + observerMarkup();

const nestedBody = "<!doctype html><meta charset='utf-8'><title>Nested fixture</title>" +
  "<style>html,body{margin:0;height:100%;background:#eef2ff;font-family:sans-serif}</style>" +
  "<p>Nested frame inside the preview target.</p>" + observerMarkup();

const providerBody = "<!doctype html><meta charset='utf-8'><title>Preview provider</title>" +
  "<style>html,body{margin:0;min-height:2000px;background:#fff;font-family:sans-serif}" +
  "#preview-link{position:absolute;left:80px;top:110px;display:inline-block;padding:12px 18px;background:#dbeafe}</style>" +
  "<a id='preview-link' href='" + targetUrl + "'>Open tall preview</a>" +
  "<div style='position:absolute;left:20px;top:700px'>Preview provider fixture</div>" + observerMarkup();

const plainBody = "<!doctype html><meta charset='utf-8'><title>Plain page</title>" +
  "<style>html,body{margin:0;min-height:2000px;background:#fff;font-family:sans-serif}" +
  "#plain-link{position:absolute;left:80px;top:80px;display:inline-block;padding:10px 16px;background:#fee2e2}" +
  "#plain-frame{position:absolute;left:380px;top:100px;width:420px;height:220px;border:1px solid #94a3b8}</style>" +
  "<a id='plain-link' href='" + linkTargetUrl + "'>Plain link</a>" +
  "<iframe id='plain-frame' src='" + plainFrameUrl + "'></iframe>" + observerMarkup();

const plainFrameBody = "<!doctype html><meta charset='utf-8'><title>Plain frame</title>" +
  "<style>html,body{margin:0;height:100%;background:#ecfdf5;font-family:sans-serif}</style>" +
  "<a id='frame-link' href='" + linkTargetUrl + "'>Frame link</a>" + observerMarkup();

const destinationBody = "<!doctype html><meta charset='utf-8'><title>Destination</title><p>Destination page</p>";

async function poll(read, matches, description, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  let value;
  do {
    value = await read();
    if (matches(value)) return value;
    await sleep(50);
  } while (Date.now() < deadline);
  let rendered;
  try { rendered = JSON.stringify(value); } catch { rendered = String(value); }
  assert.fail(description + " (last value: " + rendered + ")");
}

async function configure(worker, { middleButtonGestures, previewEnabled }) {
  await worker.evaluate(async values => {
    const { floatingScrollSettings = {} } = await chrome.storage.sync.get("floatingScrollSettings");
    await chrome.storage.sync.set({
      linkPreviewSettings: {
        enabled: values.previewEnabled, trigger: "longClick", longClickMs: 400,
        longHoverMs: 1200, closeOnOutsideClick: false
      },
      floatingScrollSettings: {
        ...floatingScrollSettings, gestureEnabled: true, buttonEnabled: false,
        middleButtonGestures: values.middleButtonGestures
      },
      floatingScrollDisabledSites: [],
      floatingScrollGestureDisabledSites: []
    });
  }, { middleButtonGestures, previewEnabled });
  await sleep(250);
}

async function middleDrag(page, x, y) {
  await page.mouse.move(x, y);
  await page.mouse.down({ button: "middle" });
  await sleep(60);
  await page.mouse.move(x, y + 60, { steps: 3 });
  await sleep(60);
  await page.mouse.move(x, y + 160, { steps: 5 });
  await sleep(120);
  await page.mouse.up({ button: "middle" });
  await sleep(180);
}

async function verify(context) {
  const unexpected = [];
  const intendedCloses = new Set();
  const worker = context.serviceWorkers().find(item => item.url().endsWith("/background.js")) ||
    await context.waitForEvent("serviceworker", {
      predicate: item => item.url().endsWith("/background.js"), timeout: 10000
    });
  const extensionOrigin = "chrome-extension://" + new URL(worker.url()).host;
  await poll(() => worker.evaluate(async () => (await chrome.storage.sync.get("floatingScrollSettings")).floatingScrollSettings),
    value => value && "gestureEnabled" in value, "fresh scroll settings were not initialized");

  const browser = context.browser();
  browser?.on("disconnected", () => unexpected.push("browser disconnected"));
  context.on("close", () => unexpected.push("context closed unexpectedly"));

  function track(page) {
    page.on("crash", () => unexpected.push("page crashed: " + page.url()));
    page.on("close", () => {
      if (!intendedCloses.has(page)) unexpected.push("page closed unexpectedly: " + page.url());
    });
  }
  async function closePage(page) {
    if (!page || page.isClosed()) return;
    intendedCloses.add(page);
    await page.close();
  }
  async function confirmNewTabTarget(opened, description) {
    // A middle-click tab can navigate before Playwright attaches its route.
    // Retrying the navigation from that tab makes the local route serve it.
    await opened.waitForLoadState("domcontentloaded").catch(() => {});
    await opened.bringToFront();
    await opened.reload({ waitUntil: "domcontentloaded" });
    await poll(() => opened.url(), url => url === linkTargetUrl, description);
  }
  function assertHealthy(page, label) {
    assert.deepEqual(unexpected, [], label + ": unexpected browser failure");
    assert.equal(page.isClosed(), false, label + ": page is still open");
  }

  await context.route("**/*", async route => {
    const url = route.request().url();
    if (url === providerUrl) {
      await route.fulfill({ contentType: "text/html; charset=utf-8", body: providerBody });
    } else if (url === plainPageUrl) {
      await route.fulfill({ contentType: "text/html; charset=utf-8", body: plainBody });
    } else if (url === targetUrl) {
      await route.fulfill({ contentType: "text/html; charset=utf-8", body: targetBody });
    } else if (url === nestedUrl) {
      await route.fulfill({ contentType: "text/html; charset=utf-8", body: nestedBody });
    } else if (url === plainFrameUrl) {
      await route.fulfill({ contentType: "text/html; charset=utf-8", body: plainFrameBody });
    } else if (url === linkTargetUrl) {
      await route.fulfill({ contentType: "text/html; charset=utf-8", body: destinationBody });
    } else if (/^https?:/i.test(url)) {
      await route.abort();
    } else {
      await route.continue();
    }
  });

  async function verifyPreviewCase(middleButtonGestures) {
    const label = "middleButtonGestures=" + middleButtonGestures;
    await configure(worker, { middleButtonGestures, previewEnabled: true });
    const page = await context.newPage();
    track(page);
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.goto(providerUrl);
    await page.bringToFront();
    await sleep(250);

    const linkBox = await page.locator("#preview-link").boundingBox();
    assert.ok(linkBox, "preview link is visible");
    await page.mouse.move(linkBox.x + linkBox.width / 2, linkBox.y + linkBox.height / 2);
    await page.mouse.down({ button: "left" });
    await sleep(650);
    await page.mouse.up({ button: "left" });

    const wrapper = await poll(
      () => page.frames().find(frame => frame.url().startsWith(extensionOrigin + "/link-preview-frame.html")),
      Boolean, "preview wrapper frame did not open");
    assert.ok(wrapper.url().includes(encodeURIComponent(targetUrl)), "wrapper embeds the requested URL");
    const target = await poll(() => page.frames().find(frame => frame.url() === targetUrl),
      Boolean, "preview target frame did not load");
    const nested = await poll(() => page.frames().find(frame => frame.url() === nestedUrl),
      Boolean, "nested preview frame did not load");
    await poll(() => target.evaluate(() => document.readyState),
      state => state === "complete", "target did not finish loading");
    await poll(() => nested.evaluate(() => Array.isArray(window.__mouseLog)),
      Boolean, "nested observer did not initialize");
    assert.equal(await page.evaluate(() => Boolean(document.getElementById("nyankat-link-preview-root"))),
      true, "preview root is in the provider page");

    const targetOrigins = await target.evaluate(() => Array.from(location.ancestorOrigins));
    const nestedOrigins = await nested.evaluate(() => Array.from(location.ancestorOrigins));
    const referrer = await target.evaluate(() => document.referrer);
    console.log("Observed preview frames:", JSON.stringify({
      targetOrigins, nestedOrigins, referrer, wrapper: wrapper.url(), target: target.url()
    }));
    assert.ok(targetOrigins.includes(extensionOrigin), "target ancestorOrigins include extension origin");
    assert.ok(nestedOrigins.includes(extensionOrigin), "nested ancestorOrigins include extension origin");
    assert.ok(nestedOrigins.includes("https://preview-target.test"),
      "nested ancestorOrigins include its direct parent");

    const targetBox = await (await target.frameElement()).boundingBox();
    assert.ok(targetBox, "target frame bounds are available");
    const targetPoint = { x: targetBox.x + 500, y: targetBox.y + 200 };
    await middleDrag(page, targetPoint.x, targetPoint.y);
    assertHealthy(page, label + " target drag");
    const targetPress = (await target.evaluate(() => window.__mouseLog)).at(-1);
    assert.ok(targetPress, "target page observed the middle-button mousedown");
    assert.equal(targetPress.button, 1);
    assert.equal(targetPress.trusted, true);
    assert.equal(targetPress.cancelable, true);
    assert.equal(targetPress.defaultPrevented, true, label + ": target default action is canceled");

    const nestedBox = await (await nested.frameElement()).boundingBox();
    assert.ok(nestedBox, "nested frame bounds are available");
    await middleDrag(page, nestedBox.x + nestedBox.width / 2, nestedBox.y + nestedBox.height / 2);
    assertHealthy(page, label + " nested drag");
    const nestedPress = (await nested.evaluate(() => window.__mouseLog)).at(-1);
    assert.ok(nestedPress, "nested frame observed the middle-button mousedown");
    assert.equal(nestedPress.button, 1);
    assert.equal(nestedPress.trusted, true);
    assert.equal(nestedPress.defaultPrevented, true, label + ": nested default action is canceled");

    assert.ok(page.frames().includes(wrapper), "preview wrapper survives middle-button drags");
    assert.ok(page.frames().includes(target), "preview target survives middle-button drags");
    assert.equal(page.url(), providerUrl, "provider tab stays on its page");

    await page.mouse.move(targetPoint.x, targetPoint.y);
    await page.mouse.wheel(0, 400);
    await poll(() => target.evaluate(() => window.scrollY), value => value > 0,
      "wheel did not scroll the preview target");
    assert.ok(await target.evaluate(() => window.__wheelCount > 0), "target observed wheel input");
    await target.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await poll(() => target.evaluate(() => window.scrollY), value => value === 0,
      "preview target did not return to the top");

    const targetLinkBox = await target.locator("#target-link").boundingBox();
    assert.ok(targetLinkBox, "target link bounds are available");
    const previewTabEvent = context.waitForEvent("page", { timeout: 5000 });
    await page.mouse.move(targetLinkBox.x + targetLinkBox.width / 2,
      targetLinkBox.y + targetLinkBox.height / 2);
    await page.mouse.down({ button: "middle" });
    await page.mouse.up({ button: "middle" });
    const previewTab = await previewTabEvent;
    track(previewTab);
    const previewLinkPress = (await target.evaluate(() => window.__mouseLog)).at(-1);
    assert.ok(previewLinkPress, "preview link observed the middle-button press");
    assert.equal(previewLinkPress.target, "target-link");
    assert.equal(previewLinkPress.button, 1);
    assert.equal(previewLinkPress.trusted, true);
    assert.equal(previewLinkPress.defaultPrevented, true,
      label + ": preview link middle press is canceled for autoscroll");
    await confirmNewTabTarget(previewTab,
      "middle-clicking a link in the preview did not open the target in a new tab");
    await closePage(previewTab);
    await page.bringToFront();
    assert.equal(await target.evaluate(() => location.href), targetUrl,
      "preview target stays on its page after middle click");
    assertHealthy(page, label + " preview link middle click");

    await page.mouse.click(targetLinkBox.x + targetLinkBox.width / 2,
      targetLinkBox.y + targetLinkBox.height / 2);
    await poll(() => page.frames().find(frame => frame.url() === linkTargetUrl), Boolean,
      "clicking a link in the preview did not navigate");
    assertHealthy(page, label + " preview link click");
    assert.ok(page.frames().some(frame => frame.url().startsWith(extensionOrigin + "/link-preview-frame.html")),
      "preview wrapper stays after link click");

    await closePage(page);
    console.log("Passed: preview middle-button guard with " + label);
  }

  async function verifyPlainPage() {
    await configure(worker, { middleButtonGestures: false, previewEnabled: false });
    const page = await context.newPage();
    track(page);
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.goto(plainPageUrl);
    await page.bringToFront();
    await sleep(250);

    const plainFrame = await poll(() => page.frames().find(frame => frame.url() === plainFrameUrl),
      Boolean, "plain iframe did not load");
    await poll(() => plainFrame.evaluate(() => Array.isArray(window.__mouseLog)),
      Boolean, "plain frame observer did not initialize");
    const plainAncestors = await plainFrame.evaluate(() => Array.from(location.ancestorOrigins));
    assert.deepEqual(plainAncestors, ["https://" + providerHost],
      "ordinary iframe only has its provider ancestor");

    await middleDrag(page, 300, 600);
    assertHealthy(page, "plain page drag");
    const pagePress = (await page.evaluate(() => window.__mouseLog)).at(-1);
    assert.ok(pagePress, "plain page observed the mousedown");
    assert.equal(pagePress.button, 1);
    assert.equal(pagePress.trusted, true);
    assert.equal(pagePress.defaultPrevented, false, "plain page mousedown is not canceled");

    // Native middle-button autoscroll may have moved the page; measure from the top.
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await poll(() => page.evaluate(() => window.scrollY), value => value === 0,
      "plain page did not return to the top");
    await sleep(100);
    const frameBox = await (await plainFrame.frameElement()).boundingBox();
    assert.ok(frameBox, "plain iframe bounds are available");
    await middleDrag(page, frameBox.x + frameBox.width - 70, frameBox.y + frameBox.height - 60);
    assertHealthy(page, "plain iframe drag");
    const framePress = (await plainFrame.evaluate(() => window.__mouseLog)).at(-1);
    assert.ok(framePress, "plain iframe observed the mousedown");
    assert.equal(framePress.button, 1);
    assert.equal(framePress.trusted, true);
    assert.equal(framePress.defaultPrevented, false, "ordinary iframe mousedown is not canceled");

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await poll(() => page.evaluate(() => window.scrollY), value => value === 0,
      "plain page did not stay at the top");
    await sleep(100);
    const plainLinkBox = await page.locator("#plain-link").boundingBox();
    assert.ok(plainLinkBox, "plain link bounds are available");
    const newTab = context.waitForEvent("page", { timeout: 5000 });
    await page.mouse.move(plainLinkBox.x + plainLinkBox.width / 2,
      plainLinkBox.y + plainLinkBox.height / 2);
    await page.mouse.down({ button: "middle" });
    await page.mouse.up({ button: "middle" });
    const opened = await newTab;
    track(opened);
    await confirmNewTabTarget(opened,
      "middle-clicking a link did not open the target in a new tab");
    const linkPress = (await page.evaluate(() => window.__mouseLog)).at(-1);
    assert.ok(linkPress, "link press observed");
    assert.equal(linkPress.button, 1);
    assert.equal(linkPress.defaultPrevented, false, "middle click on a regular link is not canceled");
    assertHealthy(page, "plain middle-click link");
    await closePage(opened);
    assert.equal(page.isClosed(), false);
    await closePage(page);
    console.log("Passed: plain page and ordinary iframe keep native middle-button behavior");
  }

  await verifyPreviewCase(false);
  await verifyPreviewCase(true);
  await verifyPlainPage();
  assert.deepEqual(unexpected, [], "no crashes, disconnects, or unexpected page closes occurred");
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "nyankat-link-preview-browser-"));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: process.env.NYANKAT_CHROMIUM_EXECUTABLE ? undefined : "chromium",
      headless: process.env.NYANKAT_HEADED !== "1",
      executablePath: process.env.NYANKAT_CHROMIUM_EXECUTABLE || undefined,
      args: [
        "--disable-extensions-except=" + root,
        "--load-extension=" + root,
        "--disable-background-networking",
        ...(process.env.NYANKAT_HEADED === "1" ? ["--force-device-scale-factor=1"] : [])
      ]
    });
    await verify(context);
    console.log("All link preview middle-button checks passed.");
  } finally {
    await context?.close();
    const resolved = fs.realpathSync(profile);
    if (path.dirname(resolved) === fs.realpathSync(os.tmpdir()) &&
        path.basename(resolved).startsWith("nyankat-link-preview-browser-")) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
