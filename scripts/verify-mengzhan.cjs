"use strict";
// Requires playwright-core on NODE_PATH and Chromium (MENGZHAN_CHROMIUM_EXECUTABLE).
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");

const setting = "mengzhanBaiduEnabled";
const checkboxLabel = "mengzhan에서 바이두 링크까지 바로 이동";
const vipLabel = "使用VIP获取";
const downloadLabel = "百度网盘下载";
const readyLabel = "前往下载";
const credentials = { extraction: "0123", archive: "archive-only" };

function articleHtml({ resourcePath, initialLabel, owned, duplicateResourceOpen }) {
  return `<!doctype html><meta charset="utf-8"><title>Article fixture</title>
    <div id="app"><div class="article"><div class="article-container">
      <div class="article-content"><div class="download-box mg-b">
        <div class="b2-single-content wrapper"><div class="download-list">
          <div class="download-item b2-radius ${owned ? "allow-down" : "not-allow-down"}">
            <div class="download-info">
              <button type="button" class="el-button ${owned ? "" : "el-button--primary"}">
                <span>${initialLabel}</span>
              </button>
            </div>
          </div>
        </div></div>
      </div></div>
    </div></div></div>
    <script>
      const info = document.querySelector(".download-info");
      info.dataset.vipClicks = "0";
      info.dataset.resourceClicks = "0";
      info.addEventListener("click", event => {
        const label = event.target.closest("button")?.textContent.trim();
        if (label === ${JSON.stringify(downloadLabel)}) {
          info.dataset.resourceClicks = String(Number(info.dataset.resourceClicks) + 1);
          const openResource = () => window.open(${JSON.stringify(resourcePath)}, "_blank");
          setTimeout(openResource, 300);
          if (${Boolean(duplicateResourceOpen)}) setTimeout(openResource, 550);
          return;
        }
        if (!event.isTrusted || label !== ${JSON.stringify(initialLabel)}) return;
        info.dataset.vipClicks = String(Number(info.dataset.vipClicks) + 1);
        setTimeout(() => {
          const row = info.closest(".download-item");
          row.classList.replace("not-allow-down", "allow-down");
          info.innerHTML = '<span>您已获得下载权限</span>' +
            '<button type="button" class="el-button"><span>${downloadLabel}</span></button>';
        }, 400);
      });
    </script>`;
}

function resourceHtml({ baiduUrl, duplicateBaiduOpen, repeatArticleClick }) {
  return `<!doctype html><meta charset="utf-8"><title>Resource fixture</title>
    <main class="download-page-box box b2-radius"><div class="el-card__body"></div></main>
    <script>
      setTimeout(() => {
        document.querySelector(".el-card__body").innerHTML =
          '<button type="button" class="el-button el-button--info"><span>解压密码(点击复制):${credentials.archive}</span></button>' +
          '<button type="button" class="el-button el-button--info"><span>提取码(点击复制):${credentials.extraction}</span></button>' +
          '<button type="button" class="el-button el-button--primary"><span>${readyLabel}</span></button>';
        document.querySelector(".el-button--primary").addEventListener("click", () => {
          setTimeout(() => {
            const destination = ${JSON.stringify(baiduUrl)};
            window.open(destination, "_blank");
            if (${Boolean(duplicateBaiduOpen)}) window.open(destination, "_blank");
          }, 300);
        });
      }, ${repeatArticleClick ? 1200 : 400});
    </script>`;
}

async function waitForTabs(worker, predicate) {
  const deadline = Date.now() + 10000;
  do {
    const tabs = await worker.evaluate(() => chrome.tabs.query({}));
    if (predicate(tabs)) return tabs;
    await sleep(50);
  } while (Date.now() < deadline);
  assert.fail("Expected browser tabs did not appear");
}

async function verify(context) {
  const alpha = "https://alpha-download-fixture.test";
  const beta = "https://beta-download-fixture.test";
  const baidu = "https://pan.baidu.com/s";
  const cases = [
    {
      name: "default on with delayed VIP flow and a missing pwd",
      article: `${alpha}/article/310002`,
      initialLabel: vipLabel,
      resourcePath: "/resource/410002",
      baiduUrl: `${baidu}/delayedVip?from=fixture#jump`,
      expected: `${baidu}/delayedVip?from=fixture&pwd=0123#jump`
    },
    {
      name: "duplicate native Baidu opens from one resource click",
      article: `${alpha}/article/310006`,
      initialLabel: vipLabel,
      resourcePath: "/resource/410006",
      baiduUrl: `${baidu}/duplicateNative`,
      duplicateBaiduOpen: true,
      expected: `${baidu}/duplicateNative?pwd=0123`
    },
    {
      name: "duplicate native resource opens from one article click",
      article: `${alpha}/article/310007`,
      initialLabel: vipLabel,
      resourcePath: "/resource/410007",
      duplicateResourceOpen: true,
      baiduUrl: `${baidu}/duplicateResource`,
      expected: `${baidu}/duplicateResource?pwd=0123`
    },
    {
      name: "repeated article clicks during and after a resource handoff",
      article: `${alpha}/article/310008`,
      initialLabel: downloadLabel,
      owned: true,
      resourcePath: "/resource/410008",
      repeatArticleClick: true,
      baiduUrl: `${baidu}/pendingResource`,
      expected: `${baidu}/pendingResource?pwd=0123`
    },
    {
      name: "explicitly switched off",
      article: `${alpha}/article/310001`,
      initialLabel: vipLabel,
      settingBefore: false,
      resourcePath: "/resource/410001",
      baiduUrl: `${baidu}/switchedOff`
    },
    {
      name: "already unlocked on a second domain with a 7-digit article ID",
      article: `${beta}/article/3100003`,
      initialLabel: downloadLabel,
      owned: true,
      settingBefore: true,
      resourcePath: "/resource/410003",
      baiduUrl: `${baidu}/existingPassword?pwd=A7x2`,
      expected: `${baidu}/existingPassword?pwd=A7x2`
    },
    {
      name: "similar content with a different button label",
      article: `${beta}/article/310004`,
      initialLabel: "使用VIP获取预览",
      resourcePath: "/resource/410004",
      baiduUrl: `${baidu}/differentLabel`
    },
    {
      name: "real button label on a noncandidate article path",
      article: `${beta}/article/31005`,
      initialLabel: vipLabel,
      resourcePath: "/resource/410005",
      baiduUrl: `${baidu}/differentPath`
    }
  ].map(testCase => ({
    ...testCase,
    resource: new URL(testCase.resourcePath, testCase.article).href
  }));

  const navigationRequests = [];
  await context.route("**/*", async route => {
    const request = route.request();
    const url = request.url();
    const article = cases.find(testCase => testCase.article === url);
    const resource = cases.find(testCase => testCase.resource === url);
    if (request.isNavigationRequest()) navigationRequests.push(url);
    if (article || resource || url.startsWith(`${baidu}/`)) {
      await route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: article ? articleHtml(article) : resource ? resourceHtml(resource)
          : '<!doctype html><meta charset="utf-8"><title>Baidu fixture</title>'
      });
    } else if (url.startsWith("http:") || url.startsWith("https:")) {
      await route.abort();
    } else {
      await route.continue();
    }
  });

  const worker = context.serviceWorkers().find(candidate => candidate.url().endsWith("/background.js"))
    || await context.waitForEvent("serviceworker", {
      predicate: candidate => candidate.url().endsWith("/background.js"),
      timeout: 10000
    });
  const popup = await context.newPage();
  await popup.goto(new URL("/popup.html", worker.url()).href);
  const checkbox = popup.getByRole("checkbox", { name: checkboxLabel, exact: true });
  const enabledCheckbox = checkbox.and(popup.locator(":checked"));
  await enabledCheckbox.waitFor({ timeout: 5000 });

  for (const testCase of cases) {
    if (testCase.settingBefore !== undefined) {
      await checkbox.setChecked(testCase.settingBefore);
      await popup.waitForFunction(({ key, expected }) => chrome.storage.sync.get(key)
        .then(value => value[key] === expected), { key: setting, expected: testCase.settingBefore });
      if (testCase.settingBefore) {
        await popup.reload();
        await enabledCheckbox.waitFor({ timeout: 5000 });
      }
    }

    const page = await context.newPage();
    await page.goto(testCase.article);
    const initialTabs = await worker.evaluate(() => chrome.tabs.query({}));
    const initialIds = new Set(initialTabs.map(tab => tab.id));
    const requestStart = navigationRequests.length;
    if (testCase.owned) {
      await sleep(500);
      assert.equal(navigationRequests.slice(requestStart).includes(testCase.resource), false, "loading an unlocked article waits for a click");
    }
    const articleButton = page.getByRole("button", { name: testCase.initialLabel, exact: true });
    await articleButton.click();
    if (testCase.repeatArticleClick) {
      await waitForTabs(worker, tabs =>
        tabs.some(tab => tab.url === testCase.resource && tab.status === "complete")
      );
      await articleButton.click();
    }
    if (!testCase.owned) {
      await page.getByRole("button", { name: downloadLabel, exact: true }).waitFor();
      assert.equal(await page.locator(".download-info").getAttribute("data-vip-clicks"), "1");
    }

    if (testCase.expected) {
      let finishedTabs = await waitForTabs(worker, tabs =>
        tabs.some(tab => tab.url === testCase.expected && tab.active)
      );
      if (testCase.repeatArticleClick) {
        const originalBaidu = finishedTabs.find(tab => tab.url === testCase.expected && tab.active);
        await page.bringToFront();
        await waitForTabs(worker, tabs => tabs.some(tab => tab.url === testCase.article && tab.active));
        await articleButton.click();
        finishedTabs = await waitForTabs(worker, tabs => tabs.some(tab => tab.id === originalBaidu.id && tab.active));
      }
      if (testCase.duplicateResourceOpen || testCase.duplicateBaiduOpen || testCase.repeatArticleClick) {
        await sleep(350);
        finishedTabs = await worker.evaluate(() => chrome.tabs.query({}));
      }
      const newTabs = finishedTabs.filter(tab => !initialIds.has(tab.id));
      assert.equal(newTabs.length, 1, `${testCase.name} uses a single new tab`);
      assert.equal(newTabs[0].url, testCase.expected);
      assert.equal(newTabs[0].active, true);
      assert.equal(page.url(), testCase.article, "the original article remains open");
      assert.equal(await page.locator(".download-info").getAttribute("data-resource-clicks"),
        testCase.repeatArticleClick ? "3" : "1");
      const seen = navigationRequests.slice(requestStart);
      assert.equal(seen.filter(url => url === testCase.resource).length, 1, "load the resource once");
      const baiduRequests = seen.filter(url => url.startsWith(`${baidu}/`));
      assert.equal(baiduRequests.length, 1);
      assert.equal(new URL(baiduRequests[0]).searchParams.get("pwd"), new URL(testCase.expected).searchParams.get("pwd"));
      await worker.evaluate(tabId => chrome.tabs.remove(tabId), newTabs[0].id);
    } else {
      await sleep(850);
      const seen = navigationRequests.slice(requestStart);
      assert.equal(seen.includes(testCase.resource), false);
      assert.equal(seen.some(url => url.startsWith(`${baidu}/`)), false);
      assert.equal(await page.locator(".download-info").getAttribute("data-resource-clicks"), "0");
      const finalTabs = await worker.evaluate(() => chrome.tabs.query({}));
      assert.ok(finalTabs.every(tab => initialIds.has(tab.id)), "an ignored click opens no new tab");
    }
    await page.close();
    console.log(`Passed: ${testCase.name}`);
  }
  await popup.close();
}

(async () => {
  const root = path.resolve(__dirname, "..");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "nyankat-mengzhan-browser-"));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      executablePath: process.env.MENGZHAN_CHROMIUM_EXECUTABLE || undefined,
      // Let leaked site popups open so the tab-count assertions can detect an escaped duplicate.
      args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`,
        "--disable-background-networking", "--disable-popup-blocking"]
    });
    await verify(context);
  } finally {
    await context?.close();
    const resolved = fs.realpathSync(profile);
    if (path.dirname(resolved) === fs.realpathSync(os.tmpdir()) &&
        path.basename(resolved).startsWith("nyankat-mengzhan-browser-")) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
