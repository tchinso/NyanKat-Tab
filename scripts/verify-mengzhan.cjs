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

function articleHtml({ resourcePath, initialLabel, owned, duplicateResourceOpen, buttonClasses = true,
  omitDownloadItem = false }) {
  const rowOpen = omitDownloadItem
    ? '<div class="download-info" data-fixture-row data-vip-clicks="0" data-resource-clicks="0">'
    : '<div class="download-item b2-radius ' + (owned ? 'allow-down' : 'not-allow-down') +
      '" data-fixture-row data-vip-clicks="0" data-resource-clicks="0"><div class="download-info">';
  const rowClose = omitDownloadItem ? '</div>' : '</div></div>';
  return `<!doctype html><meta charset="utf-8"><title>Article fixture</title>
    <div id="app"><div class="article"><div class="article-container">
      <div class="article-content"><div class="download-box mg-b">
        <div class="b2-single-content wrapper"><div class="download-list">
          ${rowOpen}
              <button type="button"${buttonClasses ? (owned ? ' class="el-button"' : ' class="el-button el-button--primary"') : ""}>
                <span>${initialLabel}</span>
              </button>
          ${rowClose}
        </div></div>
      </div></div>
    </div></div></div>
    <script>
      const root = document.documentElement;
      root.dataset.vipClicks = "0";
      root.dataset.resourceClicks = "0";
      root.dataset.siteClicks = "0";
      root.dataset.siteTransitions = "0";
      const row = document.querySelector("[data-fixture-row]");
      const info = document.querySelector(".download-info");
      function bump(name) {
        row.dataset[name] = String(Number(row.dataset[name] || 0) + 1);
        root.dataset[name] = String(Number(root.dataset[name] || 0) + 1);
      }
      info.addEventListener("click", event => {
        root.dataset.siteClicks = String(Number(root.dataset.siteClicks) + 1);
        const label = event.target.closest("button")?.textContent.trim();
        if (label === ${JSON.stringify(downloadLabel)}) {
          bump("resourceClicks");
          const openResource = () => window.open(${JSON.stringify(resourcePath)}, "_blank");
          setTimeout(openResource, 300);
          if (${Boolean(duplicateResourceOpen)}) setTimeout(openResource, 550);
          return;
        }
        if (!event.isTrusted || label !== ${JSON.stringify(initialLabel)}) return;
        bump("vipClicks");
        setTimeout(() => {
          row.classList.replace("not-allow-down", "allow-down");
          info.innerHTML = '<span>您已获得下载权限</span>' +
            '<button type="button"${buttonClasses ? ' class="el-button"' : ''}><span>${downloadLabel}</span></button>';
          root.dataset.siteTransitions = String(Number(root.dataset.siteTransitions) + 1);
        }, 400);
      });
    </script>`;
}

const observedTitle = "【Zenless Zone Zero MMD】【JU FUFU】 Tell Me (Camera DL)";

function semanticControl(label, options = {}) {
  const { roleButton = false, spacedLabels = false, disabled = false, hidden = false, marker = "" } = options;
  let content = label;
  if (spacedLabels && label === vipLabel) {
    content = '使用<span> VIP </span>获取';
  } else if (spacedLabels && label === downloadLabel) {
    content = '百度<span> 网盘 </span>下载';
  }
  const extra = marker ? ' ' + marker : '';
  if (roleButton) {
    return '<div role="button" tabindex="0"' + (disabled ? ' aria-disabled="true"' : '') +
      (hidden ? ' hidden' : '') + extra + '>' + content + '</div>';
  }
  return '<button type="button"' + (disabled ? ' disabled' : '') +
    (hidden ? ' hidden' : '') + extra + '>' + content + '</button>';
}

function semanticRowContent(row, options = {}) {
  const { title = 'Fixture Material', owned = false } = row;
  const label = row.label || (owned ? downloadLabel : vipLabel);
  const action = row.actionHtml || semanticControl(label, options);
  return '<h2>' + title + '</h2>' +
    (owned ? '<div>您已获得下载权限</div><div>当前可前往下载</div>'
      : '<div>您是测试会员用户</div><div>当前每日可享受免费下载资源 3 次</div>') +
    '<div data-action>' + action + '</div>';
}

function semanticRowHtml(row, options = {}) {
  return '<div data-fixture-row="' + row.id + '" data-row-id="' + row.id + '"' +
    ' data-vip-clicks="0" data-resource-clicks="0">' + semanticRowContent(row, options) +
    '</div>';
}

function semanticPanelHtml(rows, options = {}) {
  const provider = options.provider || '百度网盘';
  return '<div data-download-panel>' +
    '<div data-permission-list>' +
      '<h2>下载权限</h2><ul>' +
        '<li>正式用户：￥0.5</li>' +
        '<li>VIP用户组：免费下载</li>' +
        '<li>下载方式：' + provider + '</li>' +
      '</ul>' +
    '</div>' +
    '<div data-materials>' + rows.map(row => semanticRowHtml(row, options)).join('') + '</div>' +
    '</div>';
}

function semanticArticleHtml(testCase) {
  const options = {
    roleButton: testCase.roleButton === true,
    spacedLabels: testCase.spacedLabels === true
  };
  const provider = testCase.provider || '百度网盘';
  const delay = testCase.delay || 400;
  const sourcePanels = testCase.panels || [testCase.rows || [{
    title: observedTitle, owned: testCase.owned === true, label: testCase.initialLabel
  }]];
  let nextId = 0;
  const panels = sourcePanels.map((panelRows, panelIndex) => panelRows.map(row => ({
    ...row, id: nextId++, panelIndex
  })));
  const rows = panels.flat();
  const transitions = {};
  for (const row of rows) {
    if (row.owned) continue;
    const label = row.label || vipLabel;
    if (label !== vipLabel) continue;
    const transition = { label };
    if (row.removePanelAfterVip) {
      transition.removePanel = true;
      transition.panelIndex = row.panelIndex;
    } else if (row.replaceRowAfterVip) {
      transition.rowReplaceHtml = semanticRowHtml({
        id: row.id, title: row.title, owned: true
      }, options);
    } else if (row.nextTitle) {
      transition.rowHtml = semanticRowContent({
        id: row.id, title: row.nextTitle, owned: true
      }, options);
    } else {
      let actionHtml = semanticControl(downloadLabel, options);
      if (row.next === 'removed') {
        actionHtml = '<div>暂无下载权限</div>';
      } else if (row.next === 'deadDuplicates') {
        actionHtml = semanticControl(downloadLabel, { ...options, hidden: true }) +
          semanticControl(downloadLabel, { ...options, disabled: true });
      }
      transition.actionHtml = actionHtml;
    }
    transitions[row.id] = transition;
  }
  let replacePanelHtml = null;
  if (testCase.replacePanelRows) {
    replacePanelHtml = semanticPanelHtml(testCase.replacePanelRows.map((row, index) => ({
      id: index, ...row
    })), { ...options, provider });
  }
  const changePath = testCase.changePathAfterVip || null;
  for (const transition of Object.values(transitions)) {
    if (replacePanelHtml) transition.panelHtml = replacePanelHtml;
    if (changePath) transition.changePath = changePath;
  }
  const outside = testCase.outsideLabel ? '<div><button type="button" data-site-only>' +
    testCase.outsideLabel + '</button></div>' : '';
  const panelsHtml = panels.map(panelRows => semanticPanelHtml(panelRows, { ...options, provider })).join('');
  return '<!doctype html><meta charset="utf-8"><title>Semantic article fixture</title>' +
    '<main><article><header><h1>' + observedTitle + '</h1></header>' +
    '<figure>Fixture media</figure>' + outside + panelsHtml +
    '<aside aria-label="评论区"><p>Fixture comments</p></aside>' +
    '</article></main>' +
    '<script>' +
      'const root = document.documentElement;' +
      'root.dataset.vipClicks = "0";' +
      'root.dataset.resourceClicks = "0";' +
      'root.dataset.siteClicks = "0";' +
      'root.dataset.siteTransitions = "0";' +
      'root.dataset.siteDefaultClicks = "0";' +
      'const config = ' + JSON.stringify({
        resourcePath: testCase.resourcePath,
        duplicateResourceOpen: testCase.duplicateResourceOpen === true,
        delay, transitions
      }) + ';' +
      'function bump(name, row) {' +
        'row.dataset[name] = String(Number(row.dataset[name] || 0) + 1);' +
        'root.dataset[name] = String(Number(root.dataset[name] || 0) + 1);' +
      '}' +
      'document.addEventListener("click", event => {' +
        'const control = event.target instanceof Element && event.target.closest("button, [role=\'button\']");' +
        'if (!control) return;' +
        'if (control.matches("[data-site-only]")) {' +
          'root.dataset.siteDefaultClicks = String(Number(root.dataset.siteDefaultClicks) + 1);' +
          'return;' +
        '}' +
        'const row = event.target instanceof Element && event.target.closest("[data-fixture-row]");' +
        'if (!row) return;' +
        'root.dataset.siteClicks = String(Number(root.dataset.siteClicks || 0) + 1);' +
        'const label = control.textContent.replace(/\\s+/g, "");' +
        'if (label === ' + JSON.stringify(downloadLabel) + ') {' +
          'bump("resourceClicks", row);' +
          'const openResource = () => window.open(' + JSON.stringify(testCase.resourcePath) + ', "_blank");' +
          'setTimeout(openResource, 300);' +
          'if (config.duplicateResourceOpen) setTimeout(openResource, 550);' +
          'return;' +
        '}' +
        'const transition = config.transitions[row.dataset.rowId];' +
        'if (!transition || !event.isTrusted || label !== transition.label) return;' +
        'bump("vipClicks", row);' +
        'setTimeout(() => {' +
          'let handled = false;' +
          'if (transition.panelHtml) {' +
            'const panel = row.closest("[data-download-panel]");' +
            'if (panel) { panel.outerHTML = transition.panelHtml; handled = true; }' +
          '} else if (transition.removePanel) {' +
            'const panel = document.querySelectorAll("[data-download-panel]")[transition.panelIndex];' +
            'if (panel) { panel.remove(); handled = true; }' +
          '} else if (transition.rowReplaceHtml) {' +
            'row.outerHTML = transition.rowReplaceHtml; handled = true;' +
          '} else if (transition.rowHtml) {' +
            'row.innerHTML = transition.rowHtml; handled = true;' +
          '} else if (transition.actionHtml) {' +
            'const action = row.querySelector("[data-action]");' +
            'if (action) { action.innerHTML = transition.actionHtml; handled = true; }' +
          '}' +
          'if (transition.changePath) history.pushState({}, "", transition.changePath);' +
          'if (handled) root.dataset.siteTransitions = String(Number(root.dataset.siteTransitions || 0) + 1);' +
        '}, config.delay);' +
      '});' +
    '</script>';
}

function fixtureHtml(testCase) {
  return testCase.layout === 'semantic' ? semanticArticleHtml(testCase) : articleHtml(testCase);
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

function resourceButtonMarkup(content, options = {}) {
  const { roleButton = false, className = "", disabled = false, hidden = false,
    ariaLabel = "", attributes = "" } = options;
  const attrs = [roleButton ? 'role="button" tabindex="0"' : 'type="button"'];
  if (className) attrs.push('class="' + className + '"');
  if (disabled) attrs.push(roleButton ? 'aria-disabled="true"' : 'disabled');
  if (hidden) attrs.push('hidden');
  if (ariaLabel) attrs.push('aria-label="' + ariaLabel + '"');
  if (attributes) attrs.push(attributes);
  const tag = roleButton ? "div" : "button";
  return "<" + tag + " " + attrs.join(" ") + ">" + content + "</" + tag + ">";
}

function semanticResourceHtml(testCase) {
  const options = testCase.resourceOptions || {};
  const title = options.title || observedTitle;
  const provider = options.provider || "百度网盘";
  const permission = options.permission || "已获得下载权限";
  const actionLabel = options.actionLabel || readyLabel;
  const code = options.code !== undefined ? options.code : credentials.extraction;
  const archive = options.archive !== undefined ? options.archive : "Archive123";
  const roleButton = options.roleButton === true;
  const className = options.legacyClasses ? "el-button el-button--primary" : "";
  const copyClass = options.legacyClasses ? "el-button el-button--info" : "";
  const actionDelayMs = options.actionDelayMs || 0;
  const actionInitiallyDisabled = !options.linkAction;
  const codeMode = options.codeMode || "card";
  const codeDelayMs = codeMode === "delayed" ? (options.codeDelayMs || 900) : 0;
  const baiduUrl = testCase.baiduUrl || "https://pan.baidu.com/s/directFixture";

  const actionContent = options.titleOnly ? '<span aria-hidden="true"></span>' : actionLabel !== readyLabel
    ? "<span>" + actionLabel + "</span>"
    : '<span class="icon" aria-hidden="true"></span><span> 前往 </span><span>下载</span>';
  const primaryAction = options.linkAction
    ? '<a href="' + (options.linkHrefDelayMs ? "#" : (options.linkHref || "/opened")) +
      '" role="button" data-action="download">' + actionContent + '</a>'
    : resourceButtonMarkup(actionContent, {
      roleButton, className, disabled: actionInitiallyDisabled,
      attributes: 'data-action="download" data-real-action="true"'
    });
  const duplicateActions = options.duplicates
    ? resourceButtonMarkup(actionContent, { roleButton, className, hidden: true,
        attributes: 'data-action="download"' }) +
      resourceButtonMarkup(actionContent, { roleButton, className, disabled: true,
        attributes: 'data-action="download"' })
    : "";
  const secondAction = options.secondAction
    ? resourceButtonMarkup(actionContent, { roleButton, className, attributes: 'data-action="download"' })
    : "";
  const copyLink = resourceButtonMarkup("<span>复制链接</span>", {
    roleButton: options.copyLinkRoleButton === true,
    className: options.legacyClasses ? "el-button" : "",
    attributes: 'data-secondary="copyLink"'
  });
  const footer = '<footer><a href="https://www.mengzhan34.xyz/article/381704" data-secondary="resourceDetails">返回资源详情</a>' +
    '<a href="https://www.mengzhan34.xyz/article/999999" data-secondary="tutorial">查看解压教程</a></footer>';

  function extractionButton(content, extra = {}) {
    return resourceButtonMarkup(content, {
      roleButton: options.copyRoleButton === true, className: copyClass,
      hidden: extra.hidden === true, ariaLabel: extra.ariaLabel || "",
      attributes: 'data-copy="' + (extra.kind || "extraction") + '"'
    });
  }
  const cardContent = "<span>提取码</span><span> " + code + " </span><span>复制</span>";
  let codeCard = "";
  let delayedCodeHtml = "";
  if (codeMode === "concatenated") {
    codeCard = extractionButton("<span>提取码" + code + "复制</span>");
  } else if (codeMode === "legacy") {
    codeCard = extractionButton("<span>提取码(点击复制):" + code + "</span>");
  } else if (codeMode === "aria") {
    codeCard = extractionButton("<span>复制</span>", { ariaLabel: "提取码 " + code + " 复制" });
  } else if (codeMode === "ariaSame") {
    codeCard = extractionButton(cardContent, { ariaLabel: "提取码 " + code + " 复制" });
  } else if (codeMode === "ariaConflict") {
    codeCard = extractionButton(cardContent, { ariaLabel: "提取码 9999 复制" });
  } else if (codeMode === "conflict") {
    codeCard = extractionButton(cardContent) +
      extractionButton("<span>提取码</span><span> 9999 </span><span>复制</span>", { kind: "conflict" });
  } else if (codeMode === "hiddenDuplicate") {
    codeCard = extractionButton(cardContent) +
      extractionButton("<span>提取码</span><span> 9999 </span><span>复制</span>", { kind: "hidden", hidden: true });
  } else if (codeMode === "observed") {
    codeCard = extractionButton('<span>提取码<strong>' + code + '</strong></span><span class="copy">复制</span>');
  } else if (codeMode === "separate") {
    codeCard = '<div><span>访问码</span><strong>' + code + '</strong>' +
      extractionButton('<span>复制</span>') + '</div>';
  } else if (codeMode === "delayed") {
    codeCard = '<div data-code-slot></div>';
    delayedCodeHtml = extractionButton(cardContent);
  } else if (codeMode !== "archiveOnly" && codeMode !== "absent") {
    codeCard = extractionButton(cardContent);
  }
  let archiveCard = "";
  if (codeMode !== "absent") {
    const archiveContent = codeMode === "legacy"
      ? "<span>解压密码(点击复制):" + archive + "</span>"
      : "<span>解压密码</span><span> " + archive + " </span><span>复制</span>";
    archiveCard = extractionButton(archiveContent, { kind: "archive" });
  }

  const headerParts = [];
  if (options.observedSource) {
    headerParts.push('<div class="source"><i></i>资源下载 <span class="provider">' + provider + '</span></div>');
  } else {
    if (!options.missingHeaderLabel) headerParts.push("<span>" + (options.headerLabel || "资源下载") + "</span>");
    if (!options.noProvider) headerParts.push("<span>" + provider + "</span>");
  }
  if (!options.missingTitle) {
    if (options.titleAsH2) {
      headerParts.push("<h2>" + title + "</h2>");
    } else if (options.headingRoleOnly) {
      headerParts.push('<div role="heading" aria-level="1">' + title + '</div>');
    } else {
      headerParts.push("<h1>" + title + "</h1>");
    }
  }
  if (!options.missingPermission) headerParts.push("<span>" + permission + "</span>");
  const headerHtml = options.scatterHeader
    ? headerParts.join("")
    : (options.headerAsDiv
      ? '<div data-card-head>' + headerParts.join("") + '</div>'
      : options.headerAsSection
        ? '<section data-card-head>' + headerParts.join("") + '</section>'
        : '<header data-card-head>' + headerParts.join("") + '</header>');

  const cardTag = options.cardTag || "section";
  const cardClass = options.legacyClasses ? ' class="download-page-box"' : "";
  const credentialArea = '<div data-code-cards>' + codeCard + archiveCard + '</div>';
  const actionArea = '<div data-actions>' + duplicateActions +
    (options.actionInsertDelayMs ? "" : primaryAction) + secondAction + copyLink + '</div>';
  const card = options.omitCard ? ""
    : options.siblingSections
      ? '<div><section>' + headerHtml + credentialArea + '</section><section>' + actionArea + '</section>' + footer + '</div>'
      : "<" + cardTag + cardClass + ">" + headerHtml + credentialArea + actionArea + footer + "</" + cardTag + ">";
  const secondCard = options.secondCard
    ? '<section><header><span>资源下载</span><span>百度网盘</span><h1>' + title +
      ' B</h1><span>已获得下载权限</span></header>' +
      '<div><button type="button" data-action="download">前往下载</button></div></section>'
    : "";
  const outsideTag = options.outsideAsSection ? "section" : "div";
  const outside = options.outsideDecoys
    ? '<' + outsideTag + ' data-outside><button type="button" data-outside-action>前往下载</button>' +
      (options.outsideDecoyNoCode ? "" : '<button type="button" data-copy="outside">提取码 9999 复制</button>') +
      '</' + outsideTag + '>'
    : "";
 const config = JSON.stringify({
   baiduUrl, duplicateBaiduOpen: testCase.duplicateBaiduOpen === true,
    actionDelayMs, actionDisabled: options.actionDisabled === true,
    codeDelayMs, delayedCodeHtml,
    linkHref: options.linkHref || "/opened", linkHrefDelayMs: options.linkHrefDelayMs || 0,
    titleDelayMs: options.titleDelayMs || 0,
    actionInsertDelayMs: options.actionInsertDelayMs || 0, delayedActionHtml: primaryAction
 });
  const rootTag = options.withoutMain ? "div" : "main";
  return '<!doctype html><meta charset="utf-8"><title>Semantic resource fixture</title>' +
    '<' + rootTag + '>' + card + secondCard + outside + '</' + rootTag + '>' +
    '<script>' +
      'const config = ' + config + ';' +
      'function record(type, extra) {' +
        'if (typeof window.recordResourceEvent === "function") window.recordResourceEvent({ type, ...(extra || {}) });' +
      '}' +
      'document.addEventListener("click", event => {' +
        'const control = event.target instanceof Element && event.target.closest("button, [role=\'button\'], a[href]");' +
        'if (!control) return;' +
        'const label = control.textContent.replace(/\\s+/g, "");' +
        'if (control.matches("[data-outside-action]")) { record("outsideDownload"); return; }' +
        'if (control.matches("[data-action=\'download\']")) {' +
          'record("download", { label });' +
          'const open = () => {' +
            'window.open(config.baiduUrl, "_blank");' +
            'if (config.duplicateBaiduOpen) window.open(config.baiduUrl, "_blank");' +
          '};' +
          'setTimeout(open, 300);' +
          'return;' +
        '}' +
        'if (control.matches("[data-copy]")) { record("copy", { kind: control.dataset.copy || "" }); return; }' +
        'if (control.matches("[data-secondary]")) { record("secondary", { label }); return; }' +
      '});' +
      'const enableAction = () => {' +
        'const action = document.querySelector("[data-real-action=\'true\']");' +
        'if (!action) return;' +
        'if (action.tagName === "BUTTON") action.disabled = false; else action.removeAttribute("aria-disabled");' +
      '};' +
      'if (!config.actionDisabled) {' +
        'if (config.actionDelayMs > 0) setTimeout(enableAction, config.actionDelayMs); else enableAction();' +
      '}' +
      'if (config.actionInsertDelayMs > 0) setTimeout(() => {' +
        'document.querySelector("[data-actions]").insertAdjacentHTML("afterbegin", config.delayedActionHtml);' +
        'if (!config.actionDisabled) enableAction();' +
      '}, config.actionInsertDelayMs);' +
      'if (config.codeDelayMs > 0 && config.delayedCodeHtml) setTimeout(() => {' +
        'const slot = document.querySelector("[data-code-slot]");' +
        'if (slot) slot.outerHTML = config.delayedCodeHtml;' +
      '}, config.codeDelayMs);' +
      'if (config.linkHrefDelayMs > 0) setTimeout(() => {' +
        'document.querySelector("a[data-action=\'download\']").setAttribute("href", config.linkHref);' +
      '}, config.linkHrefDelayMs);' +
      'if (config.titleDelayMs > 0) setTimeout(() => {' +
        'document.querySelector("[data-real-action=\'true\']").setAttribute("title", "前往下载");' +
      '}, config.titleDelayMs);' +
    '</script>';
}

function resourceFixtureHtml(testCase) {
  return testCase.resourceLayout === "semantic" ? semanticResourceHtml(testCase) : resourceHtml(testCase);
}

async function waitForTabs(worker, predicate, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  do {
    const tabs = await worker.evaluate(() => chrome.tabs.query({}));
    if (predicate(tabs)) return tabs;
    await sleep(50);
  } while (Date.now() < deadline);
  const tabs = await worker.evaluate(() => chrome.tabs.query({}));
  assert.fail(`Expected browser tabs did not appear within ${timeoutMs}ms: ${JSON.stringify(tabs.map(({ url, active }) => ({ url, active })))}`);
}

function articleButtonLocator(page, testCase) {
  if (testCase.clickTarget === "outside") {
    return page.locator("[data-site-only]");
  }
  const row = page.locator("[data-fixture-row]").nth(testCase.clickRow || 0);
  if (testCase.layout === "semantic" || testCase.rows) {
    return row.locator("button, [role='button']").first();
  }
  return row.getByRole("button", { name: testCase.initialLabel, exact: true });
}

async function clickCounts(page) {
  return page.evaluate(() => {
    const root = document.documentElement.dataset;
    return {
      vip: Number(root.vipClicks || 0),
      resource: Number(root.resourceClicks || 0),
      siteDefault: Number(root.siteDefaultClicks || 0),
      rows: [...document.querySelectorAll("[data-fixture-row]")].map(row => ({
        vip: Number(row.dataset.vipClicks || 0),
        resource: Number(row.dataset.resourceClicks || 0)
      }))
    };
  });
}

function expectsRowTransition(testCase) {
  if (testCase.clickTarget === "outside") return false;
  if (testCase.layout !== "semantic") return !testCase.owned;
  const rows = testCase.panels ? testCase.panels.flat() : testCase.rows;
  if (rows) {
    const row = rows[testCase.clickRow || 0];
    const label = row.label || (row.owned ? downloadLabel : vipLabel);
    return !row.owned && label === vipLabel;
  }
  const label = testCase.initialLabel || (testCase.owned ? downloadLabel : vipLabel);
  return !testCase.owned && label === vipLabel;
}

function resourceEventSummary(events) {
  return {
    download: events.filter(event => event.type === "download").length,
    outsideDownload: events.filter(event => event.type === "outsideDownload").length,
    copy: events.filter(event => event.type === "copy").length,
    secondary: events.filter(event => event.type === "secondary").length
  };
}

async function verify(context) {
  const alpha = "https://alpha-download-fixture.test";
  const beta = "https://beta-download-fixture.test";
  const baiduOrigin = "https://pan.baidu.com";
  const baidu = `${baiduOrigin}/s`;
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
    },
    {
      name: "legacy material classes survive without Element button classes",
      article: `${alpha}/article/320001`,
      layout: "legacy",
      buttonClasses: false,
      initialLabel: vipLabel,
      resourcePath: "/resource/420001",
      baiduUrl: `${baidu}/noButtonClasses`,
      expected: `${baidu}/noButtonClasses?pwd=0123`
    },
    {
      name: "two-column semantic layout without dedicated classes",
      article: `${alpha}/article/320002`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420002",
      baiduUrl: `${baidu}/semanticLayout`,
      expected: `${baidu}/semanticLayout?pwd=0123`
    },
    {
      name: "semantic nested label whitespace with a role button",
      article: `${alpha}/article/320003`,
      layout: "semantic",
      roleButton: true,
      spacedLabels: true,
      initialLabel: vipLabel,
      resourcePath: "/resource/420003",
      baiduUrl: `${baidu}/semanticRoleButton`,
      expected: `${baidu}/semanticRoleButton?pwd=0123`
    },
    {
      name: "semantic delayed button replacement after VIP",
      article: `${alpha}/article/320004`,
      layout: "semantic",
      initialLabel: vipLabel,
      delay: 1200,
      resourcePath: "/resource/420004",
      baiduUrl: `${baidu}/semanticDelayed`,
      expected: `${baidu}/semanticDelayed?pwd=0123`
    },
    {
      name: "semantic sole material block replacement after VIP",
      article: `${alpha}/article/320005`,
      layout: "semantic",
      initialLabel: vipLabel,
      replacePanelRows: [{ title: observedTitle, owned: true }],
      resourcePath: "/resource/420005",
      baiduUrl: `${baidu}/semanticBlockReplacement`,
      expected: `${baidu}/semanticBlockReplacement?pwd=0123`
    },
    {
      name: "semantic already-owned direct click without Element classes",
      article: `${beta}/article/3200006`,
      layout: "semantic",
      owned: true,
      initialLabel: downloadLabel,
      resourcePath: "/resource/420006",
      baiduUrl: `${baidu}/semanticOwned?pwd=A7x2`,
      expected: `${baidu}/semanticOwned?pwd=A7x2`
    },
    {
      name: "semantic multi-material row follows only the clicked material",
      article: `${alpha}/article/320007`,
      layout: "semantic",
      clickRow: 1,
      rows: [
        { title: "Fixture Material A", owned: true },
        { title: "Fixture Material B", owned: false }
      ],
      resourcePath: "/resource/420007",
      baiduUrl: `${baidu}/semanticMultiRow`,
      expected: `${baidu}/semanticMultiRow?pwd=0123`
    },
    {
      name: "same download label outside the permission region is ignored",
      article: `${alpha}/article/320008`,
      layout: "semantic",
      clickTarget: "outside",
      outsideLabel: downloadLabel,
      rows: [{ title: observedTitle, owned: false }],
      resourcePath: "/resource/420008",
      baiduUrl: `${baidu}/outsidePermission`
    },
    {
      name: "semantic material with a different provider is ignored",
      article: `${alpha}/article/320009`,
      layout: "semantic",
      provider: "阿里云盘",
      initialLabel: vipLabel,
      resourcePath: "/resource/420009",
      baiduUrl: `${baidu}/otherProvider`
    },
    {
      name: "semantic preview label is ignored",
      article: `${alpha}/article/320010`,
      layout: "semantic",
      initialLabel: "使用VIP获取预览",
      resourcePath: "/resource/420010",
      baiduUrl: `${baidu}/semanticPreviewLabel`
    },
    {
      name: "hidden and disabled download duplicates are ignored",
      article: `${alpha}/article/320011`,
      layout: "semantic",
      initialLabel: vipLabel,
      rows: [{ title: observedTitle, owned: false, next: "deadDuplicates" }],
      resourcePath: "/resource/420011",
      baiduUrl: `${baidu}/deadDuplicates`
    },
    {
      name: "separate material's existing download button is never used",
      article: `${alpha}/article/320012`,
      layout: "semantic",
      clickRow: 1,
      rows: [
        { title: "Fixture Material A", owned: true },
        { title: "Fixture Material B", owned: false, next: "removed" }
      ],
      resourcePath: "/resource/420012",
      baiduUrl: `${baidu}/leadingOtherMaterial`
    },
    {
      name: "ambiguous whole-block rerender with two materials is not followed",
      article: `${alpha}/article/320013`,
      layout: "semantic",
      clickRow: 0,
      rows: [
        { title: "Fixture Material A", owned: false },
        { title: "Fixture Material B", owned: false }
      ],
      replacePanelRows: [
        { title: "Fixture Material A", owned: true },
        { title: "Fixture Material B", owned: true }
      ],
      resourcePath: "/resource/420013",
      baiduUrl: `${baidu}/ambiguousRerender`
    },
    {
      name: "document path change after VIP cancels follow-up",
      article: `${alpha}/article/320014`,
      layout: "semantic",
      initialLabel: vipLabel,
      changePathAfterVip: "/article/999999",
      resourcePath: "/resource/420014",
      baiduUrl: `${baidu}/pathChanged`
    },
    {
      name: "legacy .download-info alone keeps the old Element button contract",
      article: `${alpha}/article/320015`,
      layout: "legacy",
      omitDownloadItem: true,
      initialLabel: vipLabel,
      resourcePath: "/resource/420015",
      baiduUrl: `${baidu}/downloadInfoOnly`,
      expected: `${baidu}/downloadInfoOnly?pwd=0123`
    },
    {
      name: "reused material row with a different title is rejected",
      article: `${alpha}/article/320016`,
      layout: "semantic",
      initialLabel: vipLabel,
      rows: [{ title: "Fixture Material A", owned: false, nextTitle: "Fixture Material B" }],
      resourcePath: "/resource/420016",
      baiduUrl: `${baidu}/differentTitleInSameRow`
    },
    {
      name: "clicked permission panel removed while another material remains is not followed",
      article: `${alpha}/article/320017`,
      layout: "semantic",
      clickRow: 0,
      panels: [
        [{ title: "Fixture Material A", owned: false, removePanelAfterVip: true }],
        [{ title: "Fixture Material B", owned: true }]
      ],
      resourcePath: "/resource/420017",
      baiduUrl: `${baidu}/otherPanelRemains`
    },
    {
      name: "same-title row replacement within the same panel is followed",
      article: `${alpha}/article/320018`,
      layout: "semantic",
      initialLabel: vipLabel,
      rows: [{ title: observedTitle, owned: false, replaceRowAfterVip: true }],
      resourcePath: "/resource/420018",
      baiduUrl: `${baidu}/sameScopeRowReplacement`,
      expected: `${baidu}/sameScopeRowReplacement?pwd=0123`
    },
    {
      name: "new semantic resource card supplies a missing pwd",
      article: `${alpha}/article/320019`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420019",
      resourceLayout: "semantic",
      resourceOptions: {},
      baiduUrl: `${baidu}/semanticCard`,
      expected: `${baidu}/semanticCard?pwd=0123`
    },
    {
      name: "already-owned semantic article and role button resource keep query and fragment",
      article: `${beta}/article/3200020`,
      layout: "semantic",
      owned: true,
      initialLabel: downloadLabel,
      resourcePath: "/resource/420020",
      resourceLayout: "semantic",
      resourceOptions: { roleButton: true, codeMode: "concatenated", code: "A7x2" },
      baiduUrl: `${baidu}/roleAndCode?from=fixture#jump`,
      expected: `${baidu}/roleAndCode?from=fixture&pwd=A7x2#jump`
    },
    {
      name: "existing pwd is preserved without waiting for delayed extraction code",
      article: `${alpha}/article/320021`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420021",
      resourceLayout: "semantic",
      resourceOptions: { codeMode: "delayed", codeDelayMs: 9000 },
      baiduUrl: `${baidu}/existingPwd?from=fixture&pwd=K9z1#jump`,
      expected: `${baidu}/existingPwd?from=fixture&pwd=K9z1#jump`,
      maxFlowMs: 4500
    },
    {
      name: "empty pwd is filled from the same resource card code",
      article: `${alpha}/article/320022`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420022",
      resourceLayout: "semantic",
      resourceOptions: {},
      baiduUrl: `${baidu}/emptyPwd?from=fixture&pwd=`,
      expected: `${baidu}/emptyPwd?from=fixture&pwd=0123`
    },
    {
      name: "delayed resource action and delayed extraction code are handled once",
      article: `${alpha}/article/320023`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420023",
      resourceLayout: "semantic",
      resourceOptions: { actionDelayMs: 400, codeMode: "delayed", codeDelayMs: 1200 },
      baiduUrl: `${baidu}/delayedResource`,
      expected: `${baidu}/delayedResource?pwd=0123`
    },
    {
      name: "hidden duplicates and outside resource controls are ignored",
      article: `${alpha}/article/320024`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420024",
      resourceLayout: "semantic",
      resourceOptions: {
        duplicates: true, outsideDecoys: true, codeMode: "hiddenDuplicate", code: "3456"
      },
      baiduUrl: `${baidu}/hiddenAndOutside`,
      expected: `${baidu}/hiddenAndOutside?pwd=3456`
    },
    {
      name: "mixed legacy classes with new card semantics prefer semantic validation",
      article: `${alpha}/article/320025`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420025",
      resourceLayout: "semantic",
      resourceOptions: {
        legacyClasses: true, provider: "百度盘", permission: "已取得下载权限",
        headerAsDiv: true, codeMode: "legacy", code: "B7x9"
      },
      baiduUrl: `${baidu}/mixedLegacyCard`,
      expected: `${baidu}/mixedLegacyCard?pwd=B7x9`
    },
    {
      name: "archive password alone never fills pwd after the code timeout",
      article: `${alpha}/article/320026`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420026",
      resourceLayout: "semantic",
      resourceOptions: { codeMode: "archiveOnly" },
      baiduUrl: `${baidu}/noExtractionCode?from=fixture#jump`,
      expected: `${baidu}/noExtractionCode?from=fixture#jump`,
      waitTimeoutMs: 15000,
      minFlowMs: 7500
    },
    {
      name: "invalid semantic resource times out without clicks and activates the resource tab",
      article: `${alpha}/article/320027`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420027",
      resourceLayout: "semantic",
      resourceOptions: { provider: "阿里云盘" },
      baiduUrl: `${baidu}/otherProviderResource`,
      resourceFlow: "timeout"
    },
    {
      name: "disabling the setting during resource wait cancels without clicks",
      article: `${alpha}/article/320028`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420028",
      resourceLayout: "semantic",
      resourceOptions: { actionDelayMs: 8000 },
      baiduUrl: `${baidu}/disabledDuringResourceWait`,
      resourceFlow: "disableDuringWait"
    },
    {
      name: "observed source text with nested provider and credential still follows",
      article: `${alpha}/article/320029`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420029",
      resourceLayout: "semantic",
      resourceOptions: { observedSource: true, codeMode: "observed", code: "0071" },
      baiduUrl: `${baidu}/observedResource`,
      expected: `${baidu}/observedResource?pwd=0071`
    },
    {
      name: "new action wording and code in a non-button card need no main landmark",
      article: `${alpha}/article/320030`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420030",
      resourceLayout: "semantic",
      resourceOptions: { actionLabel: "立即打开网盘", withoutMain: true, scatterHeader: true,
        codeMode: "separate", code: "0AB2" },
      baiduUrl: `${baidu}/flexibleResource`,
      expected: `${baidu}/flexibleResource?pwd=0AB2`
    },
    {
      name: "direct Baidu anchor is followed without clicking it",
      article: `${alpha}/article/320031`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420031",
      resourceLayout: "semantic",
      resourceOptions: { linkAction: true, linkHref: `${baidu}/directResource?from=card#file`,
        codeMode: "separate", code: "0072" },
      baiduUrl: `${baidu}/directResource?from=card#file`,
      expected: `${baidu}/directResource?from=card&pwd=0072#file`,
      directResourceLink: true
    },
    {
      name: "window.open accepts a validated Baidu share initialization URL",
      article: `${alpha}/article/320032`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420032",
      resourceLayout: "semantic",
      resourceOptions: { observedSource: true, codeMode: "observed", code: "0073" },
      baiduUrl: `${baiduOrigin}/share/init?surl=share_123&from=fixture#file`,
      expected: `${baiduOrigin}/share/init?surl=share_123&from=fixture&pwd=0073#file`
    },
    {
      name: "direct validated Baidu share initialization anchor is followed",
      article: `${alpha}/article/320033`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420033",
      resourceLayout: "semantic",
      resourceOptions: { linkAction: true, linkHref: `${baiduOrigin}/share/init?surl=anchor_123`,
        code: "0074" },
      baiduUrl: `${baiduOrigin}/share/init?surl=anchor_123`,
      expected: `${baiduOrigin}/share/init?surl=anchor_123&pwd=0074`,
      directResourceLink: true
    },
    {
      name: "direct anchor reads a delayed credential outside its initial narrow scope",
      article: `${alpha}/article/320034`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420034",
      resourceLayout: "semantic",
      resourceOptions: { linkAction: true, linkHref: `${baidu}/delayedAnchor`,
        noProvider: true, missingHeaderLabel: true, missingTitle: true, missingPermission: true,
        codeMode: "delayed", codeDelayMs: 1000, code: "0A03" },
      baiduUrl: `${baidu}/delayedAnchor`,
      expected: `${baidu}/delayedAnchor?pwd=0A03`,
      directResourceLink: true
    },
    {
      name: "outside control is ignored while the real action is disabled",
      article: `${alpha}/article/320035`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420035",
      resourceLayout: "semantic",
      resourceOptions: { outsideDecoys: true, duplicates: true, actionDelayMs: 1000, code: "0A05" },
      baiduUrl: `${baidu}/disabledAction`,
      expected: `${baidu}/disabledAction?pwd=0A05`
    },
    {
      name: "outside control is ignored before the real action is inserted",
      article: `${alpha}/article/320036`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420036",
      resourceLayout: "semantic",
      resourceOptions: { outsideDecoys: true, actionInsertDelayMs: 1000, code: "0A06" },
      baiduUrl: `${baidu}/insertedAction`,
      expected: `${baidu}/insertedAction?pwd=0A06`
    },
    {
      name: "direct link is followed when only its href changes later",
      article: `${alpha}/article/320037`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420037",
      resourceLayout: "semantic",
      resourceOptions: { linkAction: true, linkHref: `${baidu}/delayedHref`, linkHrefDelayMs: 1000, code: "0A07" },
      baiduUrl: `${baidu}/delayedHref`,
      expected: `${baidu}/delayedHref?pwd=0A07`,
      directResourceLink: true
    },
    {
      name: "action is recognized when only its title changes later",
      article: `${alpha}/article/320038`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420038",
      resourceLayout: "semantic",
      resourceOptions: { titleOnly: true, titleDelayMs: 1000, code: "0A08" },
      baiduUrl: `${baidu}/delayedTitle`,
      expected: `${baidu}/delayedTitle?pwd=0A08`
    },
    {
      name: "sibling semantic regions can hold credentials and the action separately",
      article: `${alpha}/article/320039`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420039",
      resourceLayout: "semantic",
      resourceOptions: { siblingSections: true, observedSource: true, code: "0A09" },
      baiduUrl: `${baidu}/siblingSections`,
      expected: `${baidu}/siblingSections?pwd=0A09`
    },
    {
      name: "nested semantic header belongs to the surrounding material",
      article: `${alpha}/article/320040`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420040",
      resourceLayout: "semantic",
      resourceOptions: { headerAsSection: true, code: "0A10" },
      baiduUrl: `${baidu}/nestedSection`,
      expected: `${baidu}/nestedSection?pwd=0A10`
    },
    {
      name: "separate material with its own extraction code is not a sibling action area",
      article: `${alpha}/article/320041`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420041",
      resourceLayout: "semantic",
      resourceOptions: { outsideDecoys: true, outsideAsSection: true, actionInsertDelayMs: 1000, code: "0A11" },
      baiduUrl: `${baidu}/separateMaterial`,
      expected: `${baidu}/separateMaterial?pwd=0A11`
    },
    {
      name: "outside action cannot borrow material evidence before insertion even without a code",
      article: `${alpha}/article/320042`,
      layout: "semantic",
      initialLabel: vipLabel,
      resourcePath: "/resource/420042",
      resourceLayout: "semantic",
      resourceOptions: { outsideDecoys: true, outsideDecoyNoCode: true, actionInsertDelayMs: 1000, code: "0A12" },
      baiduUrl: `${baidu}/outsideNoCode`,
      expected: `${baidu}/outsideNoCode?pwd=0A12`
    }
  ].map(testCase => ({
    ...testCase,
    resource: new URL(testCase.resourcePath, testCase.article).href
  }));

  const resourceMatcherCases = [
    {
      name: "aria-label code with legacy provider wording and heading role",
      resourceOptions: { provider: "百度盘", permission: "已取得下载权限", headerAsDiv: true,
        headingRoleOnly: true, codeMode: "aria", code: "A7x2" },
      expected: { matched: true, mode: "semantic", code: "A7x2" }
    },
    {
      name: "inner card container with concatenated code and leading zeros",
      resourceOptions: { cardTag: "div", codeMode: "concatenated", code: "007a" },
      expected: { matched: true, mode: "semantic", code: "007a" }
    },
    {
      name: "visible text and aria-label agree on the same code",
      resourceOptions: { codeMode: "ariaSame", code: "K9z1" },
      expected: { matched: true, mode: "semantic", code: "K9z1" }
    },
    {
      name: "hidden duplicate code and outside code are ignored",
      resourceOptions: { codeMode: "hiddenDuplicate", outsideDecoys: true, code: "3456" },
      expected: { matched: true, mode: "semantic", code: "3456" }
    },
    {
      name: "archive password alone leaves extraction code unknown",
      resourceOptions: { codeMode: "archiveOnly" },
      expected: { matched: true, mode: "semantic", code: null }
    },
    {
      name: "conflicting visible extraction codes are rejected",
      resourceOptions: { codeMode: "conflict" },
      expected: { matched: true, mode: "semantic", code: null }
    },
    {
      name: "conflicting aria-label and text codes are rejected",
      resourceOptions: { codeMode: "ariaConflict" },
      expected: { matched: true, mode: "semantic", code: null }
    },
    {
      name: "valid resource page without reservation is not clicked automatically",
      resourceOptions: {},
      expected: { matched: true, mode: "semantic", code: "0123" },
      waitMs: 850, assertNoEvents: true
    },
    {
      name: "other provider resource is rejected",
      resourceOptions: { provider: "阿里云盘" },
      expected: { matched: false }
    },
    {
      name: "unacquired permission is rejected",
      resourceOptions: { permission: "未获得下载权限" },
      expected: { matched: false }
    },
    {
      name: "provider and credential suffice without the old resource label",
      resourceOptions: { missingHeaderLabel: true },
      expected: { matched: true, mode: "semantic", code: "0123" }
    },
    {
      name: "provider and credential suffice without a title",
      resourceOptions: { missingTitle: true },
      expected: { matched: true, mode: "semantic", code: "0123", title: null }
    },
    {
      name: "the title can use a different heading level",
      resourceOptions: { titleAsH2: true },
      expected: { matched: true, mode: "semantic", code: "0123" }
    },
    {
      name: "preview action label is rejected",
      resourceOptions: { actionLabel: "前往下载预览" },
      expected: { matched: false }
    },
    {
      name: "generic download label is accepted with provider evidence",
      resourceOptions: { actionLabel: "下载" },
      expected: { matched: true, mode: "semantic", code: "0123" }
    },
    {
      name: "link-role action is rejected",
      resourceOptions: { linkAction: true },
      expected: { matched: false }
    },
    {
      name: "header markers need no separate shared header element",
      resourceOptions: { scatterHeader: true },
      expected: { matched: true, mode: "semantic", code: "0123" }
    },
    {
      name: "observed direct text and nested provider are recognized",
      resourceOptions: { observedSource: true, codeMode: "observed", code: "0075" },
      expected: { matched: true, mode: "semantic", code: "0075" }
    },
    {
      name: "changed action and separate access code work without a main landmark",
      resourceOptions: { actionLabel: "立即打开网盘", withoutMain: true, scatterHeader: true,
        codeMode: "separate", code: "0AB2" },
      expected: { matched: true, mode: "semantic", code: "0AB2" }
    },
    {
      name: "sibling semantic regions share one material",
      resourceOptions: { siblingSections: true, observedSource: true, code: "0A09" },
      expected: { matched: true, mode: "semantic", code: "0A09" }
    },
    {
      name: "nested semantic header shares the surrounding material",
      resourceOptions: { headerAsSection: true, code: "0A10" },
      expected: { matched: true, mode: "semantic", code: "0A10" }
    },
    {
      name: "lookalike Baidu anchor is rejected",
      resourceOptions: { linkAction: true, linkHref: "https://pan.baidu.com.example/s/fake" },
      expected: { matched: false }
    },
    {
      name: "share initialization without a single valid surl is rejected",
      resourceOptions: { linkAction: true, linkHref: "https://pan.baidu.com/share/init?surl=one&surl=two" },
      expected: { matched: false }
    },
    {
      name: "share initialization with an overlong surl is rejected",
      resourceOptions: { linkAction: true, linkHref: "https://pan.baidu.com/share/init?surl=" + "a".repeat(129) },
      expected: { matched: false }
    },
    {
      name: "multiple valid resource cards are rejected",
      resourceOptions: { secondCard: true },
      expected: { matched: false }
    },
    {
      name: "multiple active actions in one card are rejected",
      resourceOptions: { secondAction: true },
      expected: { matched: false }
    },
    {
      name: "legacy classes cannot bypass a mismatched provider",
      resourceOptions: { legacyClasses: true, provider: "阿里云盘" },
      expected: { matched: false }
    },
    {
      name: "disabled resource action is rejected",
      resourceOptions: { actionDisabled: true },
      expected: { matched: false }
    },
    {
      name: "outside-only labels are rejected",
      resourceOptions: { omitCard: true, outsideDecoys: true },
      expected: { matched: false }
    }
  ].map((testCase, index) => {
    const id = String(index + 1).padStart(2, "0");
    return {
      ...testCase, id,
      url: `https://direct-resource-fixture.test/resource/direct${id}`,
      html: semanticResourceHtml({
        ...testCase, resourceLayout: "semantic", baiduUrl: "https://pan.baidu.com/s/directFixture"
      })
    };
  });

  resourceMatcherCases.push(
    {
      id: "mutation-title",
      name: "extraction code is rejected after the card title changes",
      url: "https://direct-resource-fixture.test/resource/mutationTitle",
      mutation: "title",
      html: semanticResourceHtml({
        resourceOptions: { codeMode: "delayed", codeDelayMs: 700 },
        resourceLayout: "semantic", baiduUrl: "https://pan.baidu.com/s/directFixture"
      })
    },
    {
      id: "mutation-removed",
      name: "extraction code is rejected after the card is removed",
      url: "https://direct-resource-fixture.test/resource/mutationRemoved",
      mutation: "removed",
      html: semanticResourceHtml({
        resourceOptions: { codeMode: "delayed", codeDelayMs: 700 },
        resourceLayout: "semantic", baiduUrl: "https://pan.baidu.com/s/directFixture"
      })
    }
  );

  const resourceEvents = [];
  await context.exposeBinding("recordResourceEvent", (_source, event) => {
    resourceEvents.push(event);
  });

  const navigationRequests = [];
  await context.route("**/*", async route => {
    const request = route.request();
    const url = request.url();
    const article = cases.find(testCase => testCase.article === url);
    const resource = cases.find(testCase => testCase.resource === url);
    const directResource = resourceMatcherCases.find(testCase => testCase.url === url);
    if (request.isNavigationRequest()) navigationRequests.push(url);
    if (article || resource || directResource || url.startsWith(`${baiduOrigin}/`)) {
      await route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: article ? fixtureHtml(article) : directResource ? directResource.html : resource ? resourceFixtureHtml(resource)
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

  const onlyCases = (process.env.MENGZHAN_CASE_FILTER || "").toLowerCase().split("|").filter(Boolean);
  const selectedCase = (testCase) => !onlyCases.length ||
    onlyCases.some((value) => testCase.name.toLowerCase().includes(value));
  for (const testCase of cases) {
    if (!selectedCase(testCase)) continue;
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
    const flowStart = Date.now();
    const resourceEventStart = resourceEvents.length;
    const articleButton = articleButtonLocator(page, testCase);
    await articleButton.click();
    if (testCase.repeatArticleClick) {
      await waitForTabs(worker, tabs =>
        tabs.some(tab => tab.url === testCase.resource && tab.status === "complete")
      );
      await articleButton.click();
    }

    if (testCase.resourceFlow === "timeout") {
      const finishedTabs = await waitForTabs(worker, tabs =>
        tabs.some(tab => tab.url === testCase.resource && tab.active), 45000);
      const newTabs = finishedTabs.filter(tab => !initialIds.has(tab.id));
      assert.equal(newTabs.length, 1, `${testCase.name} opens one resource tab`);
      assert.equal(newTabs[0].url, testCase.resource);
      assert.equal(newTabs[0].active, true);
      assert.equal(page.url(), testCase.article, "the original article remains open");
      const events = resourceEventSummary(resourceEvents.slice(resourceEventStart));
      assert.deepEqual(events, { download: 0, outsideDownload: 0, copy: 0, secondary: 0 });
      const seen = navigationRequests.slice(requestStart);
      assert.equal(seen.some(url => url.startsWith(`${baiduOrigin}/`)), false);
      await worker.evaluate(tabId => chrome.tabs.remove(tabId), newTabs[0].id);
      await page.close();
      console.log(`Passed: ${testCase.name}`);
      continue;
    }
    if (testCase.resourceFlow === "disableDuringWait") {
      await waitForTabs(worker, tabs => {
        const tab = tabs.find(candidate => candidate.url === testCase.resource);
        return tab && tab.status === "complete" ? tabs : false;
      }, 10000);
      await sleep(250);
      await checkbox.setChecked(false);
      await popup.waitForFunction(({ key }) => chrome.storage.sync.get(key)
        .then(value => value[key] === false), { key: setting });
      const finishedTabs = await waitForTabs(worker, tabs =>
        tabs.some(tab => tab.url === testCase.resource && tab.active), 5000);
      const newTabs = finishedTabs.filter(tab => !initialIds.has(tab.id));
      assert.equal(newTabs.length, 1, `${testCase.name} opens one resource tab`);
      assert.equal(newTabs[0].url, testCase.resource);
      assert.equal(page.url(), testCase.article, "the original article remains open");
      const events = resourceEventSummary(resourceEvents.slice(resourceEventStart));
      assert.deepEqual(events, { download: 0, outsideDownload: 0, copy: 0, secondary: 0 });
      const seen = navigationRequests.slice(requestStart);
      assert.equal(seen.some(url => url.startsWith(`${baiduOrigin}/`)), false);
      await worker.evaluate(tabId => chrome.tabs.remove(tabId), newTabs[0].id);
      await checkbox.setChecked(true);
      await popup.waitForFunction(({ key }) => chrome.storage.sync.get(key)
        .then(value => value[key] === true), { key: setting });
      await popup.reload();
      await enabledCheckbox.waitFor({ timeout: 5000 });
      await page.close();
      console.log(`Passed: ${testCase.name}`);
      continue;
    }

    if (testCase.expected) {
      let finishedTabs = await waitForTabs(worker, tabs =>
        tabs.some(tab => tab.url === testCase.expected && tab.active),
        testCase.waitTimeoutMs || 10000);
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
      if (testCase.maxFlowMs) {
        assert.ok(Date.now() - flowStart <= testCase.maxFlowMs,
          `${testCase.name} completes without waiting for delayed code`);
      }
      if (testCase.minFlowMs) {
        assert.ok(Date.now() - flowStart >= testCase.minFlowMs,
          `${testCase.name} exercises the code timeout`);
      }
      if (testCase.resourceLayout === "semantic") {
        const events = resourceEventSummary(resourceEvents.slice(resourceEventStart));
        assert.equal(events.download, testCase.directResourceLink ? 0 : 1,
          "only a resource action without a direct link is clicked");
        assert.equal(events.outsideDownload, 0);
        assert.equal(events.copy, 0);
        assert.equal(events.secondary, 0);
      }
      const counts = await clickCounts(page);
      assert.equal(counts.resource, testCase.repeatArticleClick ? 3 : 1);
      assert.equal(counts.vip, testCase.owned ? 0 : 1);
      if (testCase.rows?.length > 1) {
        const clicked = testCase.clickRow || 0;
        testCase.rows.forEach((_, index) => {
          assert.equal(counts.rows[index]?.resource, index === clicked ? (testCase.repeatArticleClick ? 3 : 1) : 0,
            "only the clicked material row is used");
        });
      }
      const seen = navigationRequests.slice(requestStart);
      assert.equal(seen.filter(url => url === testCase.resource).length, 1, "load the resource once");
      const baiduRequests = seen.filter(url => url.startsWith(`${baiduOrigin}/`));
      assert.equal(baiduRequests.length, 1);
      assert.equal(new URL(baiduRequests[0]).searchParams.get("pwd"), new URL(testCase.expected).searchParams.get("pwd"));
      await worker.evaluate(tabId => chrome.tabs.remove(tabId), newTabs[0].id);
    } else {
      if (testCase.clickTarget === "outside") {
        await page.waitForFunction(() => document.documentElement.dataset.siteDefaultClicks === "1",
          null, { timeout: 5000 });
      } else if (expectsRowTransition(testCase)) {
        await page.waitForFunction(() => Number(document.documentElement.dataset.siteTransitions || 0) >= 1,
          null, { timeout: 5000 });
      } else {
        await page.waitForFunction(() => Number(document.documentElement.dataset.siteClicks || 0) >= 1,
          null, { timeout: 5000 });
      }
      await sleep(850);
      const seen = navigationRequests.slice(requestStart);
      assert.equal(seen.includes(testCase.resource), false);
      assert.equal(seen.some(url => url.startsWith(`${baiduOrigin}/`)), false);
      const counts = await clickCounts(page);
      assert.equal(counts.resource, 0, "no download control is clicked");
      if (testCase.clickTarget === "outside") {
        assert.equal(counts.siteDefault, 1, "the site's own click handler still runs");
        assert.equal(counts.vip, 0, "the extension does not activate another control");
      }
      if (testCase.changePathAfterVip) {
        assert.equal(page.url(), new URL(testCase.changePathAfterVip, testCase.article).href);
      }
      const finalTabs = await worker.evaluate(() => chrome.tabs.query({}));
      assert.ok(finalTabs.every(tab => initialIds.has(tab.id)), "an ignored click opens no new tab");
    }
    await page.close();
    console.log(`Passed: ${testCase.name}`);
  }

  for (const testCase of resourceMatcherCases.filter(item => !item.mutation)) {
    if (!selectedCase(testCase)) continue;
    const page = await context.newPage();
    const eventStart = resourceEvents.length;
    await page.goto(testCase.url);
    if (testCase.waitMs) await sleep(testCase.waitMs);
    const result = await page.evaluate(() => {
      const controls = globalThis.NyanKatMengzhanControls;
      const context = controls.findResourcePageContext();
      return {
        context: context ? { mode: context.mode, title: context.title } : null,
        code: context ? controls.findExtractionCode(context) : null
      };
    });
    assert.equal(Boolean(result.context), testCase.expected.matched, testCase.name);
    if (testCase.expected.matched) {
      assert.equal(result.context.mode, testCase.expected.mode, testCase.name);
      if (Object.hasOwn(testCase.expected, "title")) {
        assert.equal(result.context.title, testCase.expected.title, testCase.name);
      } else {
        assert.ok(result.context.title, testCase.name);
      }
      assert.equal(result.code, testCase.expected.code ?? null, testCase.name);
    }
    if (testCase.assertNoEvents) {
      assert.deepEqual(resourceEventSummary(resourceEvents.slice(eventStart)),
        { download: 0, outsideDownload: 0, copy: 0, secondary: 0 });
    }
    await page.close();
    console.log(`Passed: ${testCase.name}`);
  }

  for (const testCase of resourceMatcherCases.filter(item => item.mutation)) {
    if (!selectedCase(testCase)) continue;
    const page = await context.newPage();
    const eventStart = resourceEvents.length;
    await page.goto(testCase.url);
    const matched = await page.evaluate(() => {
      const controls = globalThis.NyanKatMengzhanControls;
      const context = controls.findResourcePageContext();
      window.__resourceContext = context;
      return Boolean(context);
    });
    assert.equal(matched, true, testCase.name);
    await page.evaluate((mutation) => {
      if (mutation === "title") {
        document.querySelector("h1").textContent = "Fixture Material Changed";
      } else {
        document.querySelector("main > section").remove();
      }
    }, testCase.mutation);
    await sleep(900);
    const code = await page.evaluate(() => {
      const controls = globalThis.NyanKatMengzhanControls;
      return controls.findExtractionCode(window.__resourceContext);
    });
    assert.equal(code, null, testCase.name);
    assert.deepEqual(resourceEventSummary(resourceEvents.slice(eventStart)),
      { download: 0, outsideDownload: 0, copy: 0, secondary: 0 });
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
