// Edit this source first; keep mengzhan-baidu-controls-main.js in sync for the MAIN world.
(() => {
  const vipLabel = "使用VIP获取";
  const resourceLabel = "百度网盘下载";
  const permissionLabel = "下载权限";
  const providerPattern = /^下载方式[:：]?(?:百度网盘|百度盘)$/;
  const whitespacePattern = /[\s\u00A0\u3000]+/g;
  const contentBoundary = "article, [role='article'], main, [role='main'], .article, .article-content";
  const broadBoundary = "article, [role='article'], main, [role='main']";
  const nonContentRegion = "aside, [role='complementary'], nav, footer";
  const headingSelector = "h1, h2, h3, h4, h5, h6, [role='heading']";
  const ignoredHeadingLabels = new Set([
    permissionLabel, vipLabel, resourceLabel, "下载方式", "百度网盘", "百度盘"
  ]);
  const maxWalkedElements = 6000;
  const resourceExcludedRegion = "aside, [role='complementary'], nav, footer";
  const resourceActionSelector = "button, [role='button'], [role='link'], a[href]";
  const resourceActionPattern = /下载|(?:前往|访问|打开|进入)(?:百度)?(?:网盘|云盘)|download|(?:open|visit)(?:baidu|drive|link)/i;
  const resourceExcludedActionPattern = /复制|解压|教程|预览|返回|广告|推广|购买|支付|充值|举报|取消|copy|preview|tutorial|advert|purchase|cancel/i;
  const baiduProviderPattern = /百度(?:网盘|云盘|盘)|baidu(?:netdisk|drive|pan)/i;
  const otherProviderPattern = /阿里(?:云)?盘|夸克(?:网)?盘|天翼(?:云)?盘|蓝奏(?:云|网)?盘?|迅雷(?:云|网)?盘|115网盘|googledrive|onedrive|dropbox/i;
  const extractionLabelPattern = /提取码|提取密码|访问码|访问密码|网盘密码|分享密码/i;
  const extractionPattern = /^(?:复制)?(?:提取码|提取密码|访问码|访问密码|网盘密码|分享密码)(?:[（(](?:点击)?复制[）)])?[:：]?([A-Za-z0-9]{1,32})(?:(?:点击)?复制)?$/i;

  function normalizeLabel(value) {
    return typeof value === "string" ? value.replace(whitespacePattern, "") : "";
  }

  function isVisible(element) {
    if (!(element instanceof HTMLElement) || !element.isConnected) {
      return false;
    }
    for (let current = element; current; current = current.parentElement) {
      if (current.matches("[hidden], [inert], [aria-hidden='true']")) {
        return false;
      }
      const style = getComputedStyle(current);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") {
        return false;
      }
    }
    return element.getClientRects().length > 0;
  }

  function isReadyControl(control) {
    return control instanceof HTMLElement && control.isConnected &&
      typeof control.click === "function" && !control.matches(":disabled") &&
      String(control.getAttribute("aria-disabled") || "").trim().toLowerCase() !== "true" &&
      isVisible(control);
  }

  function isEligibleControl(control) {
    if (!(control instanceof HTMLElement) || !control.isConnected ||
        !control.matches("button, [role='button']") || typeof control.click !== "function") {
      return false;
    }
    return !control.matches("a[href], area[href], input, textarea, select, option") &&
      !control.closest("a[href], area[href], [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only']");
  }

  function getControlLabel(control) {
    const text = normalizeLabel(control.textContent);
    const aria = normalizeLabel(control.getAttribute("aria-label"));
    if (text && aria && text !== aria) {
      return null;
    }
    return text || aria || null;
  }

  function getArticleControl(target) {
    const element = target instanceof Element ? target :
      target?.parentElement instanceof Element ? target.parentElement : null;
    if (!element) {
      return null;
    }
    const control = element.closest("button, [role='button']");
    return isEligibleControl(control) ? control : null;
  }

  function walkElements(root, visit) {
    const walker = root.ownerDocument.createTreeWalker(root, 1, {
      acceptNode(node) {
        return node.matches && node.matches("script, style, template, noscript") ? 2 : 1;
      }
    });
    let visited = 0;
    let node;
    while ((node = walker.nextNode())) {
      if (++visited > maxWalkedElements || visit(node) === false) {
        break;
      }
    }
  }

  function dropOuter(matches) {
    return matches.filter((item) => !matches.some((other) =>
      other !== item && item.element.contains(other.element)));
  }

  function containsEvidenceText(scope) {
    const text = normalizeLabel(scope.textContent);
    return text.includes(permissionLabel) && text.includes("下载方式") &&
      (text.includes("百度网盘") || text.includes("百度盘"));
  }

  function findPermissionEvidence(scope) {
    const headings = [];
    const providers = [];
    walkElements(scope, (node) => {
      const text = normalizeLabel(node.textContent);
      if (text !== permissionLabel && !providerPattern.test(text)) {
        return;
      }
      if (!isVisible(node)) {
        return;
      }
      const item = { element: node, text };
      if (text === permissionLabel) {
        headings.push(item);
      } else {
        providers.push(item);
      }
    });
    return { headings: dropOuter(headings), providers: dropOuter(providers) };
  }

  function findTitle(scope) {
    const titles = [];
    for (const heading of scope.querySelectorAll(headingSelector)) {
      if (!isVisible(heading)) {
        continue;
      }
      const text = normalizeLabel(heading.textContent);
      if (text && !ignoredHeadingLabels.has(text)) {
        titles.push({ element: heading, text });
      }
    }
    const unique = new Map();
    for (const title of titles) {
      if (!unique.has(title.text)) {
        unique.set(title.text, title);
      }
    }
    return unique.size === 1 ? [...unique.values()][0] : null;
  }

  function collectActionControls(container) {
    if (!(container instanceof Element || container instanceof Document) || !container.isConnected) {
      return [];
    }
    const matches = [];
    const controls = container.querySelectorAll("button, [role='button']");
    for (const control of controls) {
      if (!isEligibleControl(control) || !isReadyControl(control)) {
        continue;
      }
      const label = getControlLabel(control);
      if (label === vipLabel || label === resourceLabel) {
        matches.push({ element: control, label });
      }
    }
    return dropOuter(matches);
  }

  function collectResourceControls(container) {
    return collectActionControls(container).filter((item) => item.label === resourceLabel)
      .map((item) => item.element);
  }

  function isUniqueInCurrentMaterial(control, context) {
    const container = context.row instanceof Element && context.row.isConnected
      ? context.row : context.scope;
    const controls = collectActionControls(container);
    return controls.length === 1 && controls[0].element === control;
  }

  function isSoleSemanticMaterial(control, boundary) {
    const root = control.closest("article, [role='article'], main, [role='main']") || boundary;
    const actions = collectActionControls(root);
    if (actions.length !== 1 || actions[0].element !== control || !containsEvidenceText(root)) {
      return false;
    }
    const evidence = findPermissionEvidence(root);
    return evidence.headings.length === 1 && evidence.providers.length === 1;
  }

  function semanticContext(control, kind) {
    const boundary = control.closest(contentBoundary);
    if (!boundary || control.closest(nonContentRegion)) {
      return null;
    }

    let ancestor = control.parentElement;
    while (ancestor) {
      if (containsEvidenceText(ancestor)) {
        const evidence = findPermissionEvidence(ancestor);
        if (evidence.headings.length || evidence.providers.length) {
          if (evidence.headings.length !== 1 || evidence.providers.length !== 1 ||
              ancestor.matches(broadBoundary) || ancestor.closest(nonContentRegion)) {
            return null;
          }

          let row = ancestor;
          let title = null;
          let titleElement = null;
          let current = control.parentElement;
          while (current) {
            const actions = collectActionControls(current);
            if (actions.length === 1 && actions[0].element === control) {
              const foundTitle = findTitle(current);
              if (foundTitle) {
                row = current;
                title = foundTitle.text;
                titleElement = foundTitle.element;
                break;
              }
            } else if (actions.length > 1) {
              return null;
            }
            if (current === ancestor) {
              break;
            }
            current = current.parentElement;
          }

          const scopeActions = collectActionControls(ancestor);
          if (!titleElement) {
            if (scopeActions.length !== 1 || scopeActions[0].element !== control) {
              return null;
            }
            row = ancestor;
          } else if (!titleElement || !ancestor.contains(titleElement)) {
            return null;
          }

          return {
            kind, control, scope: ancestor, row, title,
            sole: scopeActions.length === 1 && scopeActions[0].element === control &&
              isSoleSemanticMaterial(control, boundary)
          };
        }
      }
      if (ancestor === boundary) {
        break;
      }
      ancestor = ancestor.parentElement;
    }
    return null;
  }

  function getArticleContext(control) {
    if (!isEligibleControl(control) || !isReadyControl(control)) {
      return null;
    }
    const label = getControlLabel(control);
    if (label !== vipLabel && label !== resourceLabel) {
      return null;
    }
    const kind = label === vipLabel ? "vip" : "resource";

    const info = control.closest(".download-info");
    const row = info ? info.closest(".download-item") : null;
    if (info && row && row.contains(control)) {
      const title = findTitle(row);
      return {
        kind, control, scope: info, row, title: title ? title.text : null,
        sole: document.querySelectorAll(".download-info").length === 1
      };
    }
    if (info && !row && control.matches("button.el-button") &&
        (kind === "resource" || control.matches(".el-button--primary"))) {
      const title = findTitle(info);
      return {
        kind, control, scope: info, row: info, title: title ? title.text : null,
        sole: document.querySelectorAll(".download-info").length === 1
      };
    }

    return semanticContext(control, kind);
  }

  function findResourceControl(context) {
    if (!context || !(context.control instanceof HTMLElement)) {
      return null;
    }

    if (context.row instanceof Element && context.row.isConnected) {
      const candidates = collectResourceControls(context.row);
      if (candidates.length !== 1 || !isUniqueInCurrentMaterial(candidates[0], context)) {
        return null;
      }
      const candidate = candidates[0];
      const current = getArticleContext(candidate);
      if (current?.kind !== "resource" || current.control !== candidate ||
          !context.row.contains(candidate) || !isUniqueInCurrentMaterial(candidate, current) ||
          (context.title && current.title && context.title !== current.title)) {
        return null;
      }
      return candidate;
    }

    if (context.scope instanceof Element && context.scope.isConnected) {
      const candidates = collectResourceControls(context.scope);
      if (context.title) {
        const matching = [];
        for (const candidate of candidates) {
          const current = getArticleContext(candidate);
          if (current?.kind === "resource" && current.title === context.title) {
            matching.push({ candidate, current });
          }
        }
        if (matching.length === 1) {
          const { candidate, current } = matching[0];
          if (context.title && current.title && context.title !== current.title) {
            return null;
          }
          return isUniqueInCurrentMaterial(candidate, current) ? candidate : null;
        }
        if (matching.length > 1) {
          return null;
        }
      }

      if (context.sole && candidates.length === 1) {
        const candidate = candidates[0];
        const current = getArticleContext(candidate);
        if (current?.kind !== "resource" || !current.sole ||
            (context.title && current.title && context.title !== current.title) ||
            !isUniqueInCurrentMaterial(candidate, current)) {
          return null;
        }
        return candidate;
      }
      return null;
    }

    if (!context.sole) {
      return null;
    }
    const candidates = collectResourceControls(document);
    if (candidates.length !== 1) {
      return null;
    }
    const candidate = candidates[0];
    const current = getArticleContext(candidate);
    if (current?.kind !== "resource" || !current.sole ||
        (context.title && current.title && context.title !== current.title) ||
        !isUniqueInCurrentMaterial(candidate, current)) {
      return null;
    }
    return candidate;
  }

  function baiduLink(control) {
    if (!control.matches("a[href]")) return null;
    try {
      const url = new URL(control.getAttribute("href"), document.baseURI);
      if (url.username || url.password || url.origin !== "https://pan.baidu.com") return null;
      if (/^\/s\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) return url;
      const surl = url.searchParams.getAll("surl");
      return url.pathname === "/share/init" && surl.length === 1 &&
        /^[A-Za-z0-9_-]{1,128}$/.test(surl[0]) ? url : null;
    } catch {
      return null;
    }
  }

  function resourceAction(control) {
    if (!(control instanceof HTMLElement) || !control.isConnected || !isVisible(control) ||
        typeof control.click !== "function" ||
        control.closest(resourceExcludedRegion) ||
        control.closest("[contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only']")) {
      return null;
    }
    const parentLink = control.closest("a[href]");
    if (parentLink && parentLink !== control) return null;
    const destination = parentLink ? baiduLink(control) : null;
    if (parentLink && !destination) return null;
    const labels = [control.textContent, control.getAttribute("aria-label"), control.getAttribute("title")]
      .map(normalizeLabel).filter(Boolean);
    if (labels.some((label) => resourceExcludedActionPattern.test(label))) return null;
    if (!destination && !labels.some((label) => resourceActionPattern.test(label))) return null;
    return { control, destination, ready: isReadyControl(control) };
  }

  // Read visible text nodes, including text that shares an element with an icon or provider badge.
  function resourceEvidence(scope) {
    const walker = document.createTreeWalker(scope, 4);
    let text = "";
    let node;
    let visited = 0;
    while ((node = walker.nextNode()) && ++visited <= maxWalkedElements) {
      const parent = node.parentElement;
      if (!parent || parent.closest(resourceExcludedRegion) ||
          parent.closest("script, style, template, noscript") || !isVisible(parent)) continue;
      text += node.nodeValue + " ";
    }
    text = normalizeLabel(text);
    return {
      baidu: baiduProviderPattern.test(text),
      otherProvider: otherProviderPattern.test(text),
      extraction: extractionLabelPattern.test(text),
      archive: /解压(?:密码|码)/.test(text),
      permission: /已(?:取得|获得|获取)下载权限/.test(text),
      denied: /未(?:取得|获得|获取)下载权限|没有下载权限|无下载权限/.test(text),
      resource: /资源下载|下载资源/.test(text)
    };
  }

  function findResourceTitle(scope) {
    const unique = new Map();
    for (const heading of scope.querySelectorAll(headingSelector)) {
      if (!isVisible(heading) || heading.closest(resourceExcludedRegion)) continue;
      const text = normalizeLabel(heading.textContent);
      if (!text || /^(?:资源下载|下载资源|百度网盘|百度盘)$/.test(text)) continue;
      if (!unique.has(text)) unique.set(text, heading);
    }
    if (unique.size !== 1) return null;
    const [text, element] = [...unique.entries()][0];
    return { element, text };
  }

  function hasSeparateMaterial(scope, control) {
    const actionRegion = control.closest("section, article, [role='region'], [role='article']");
    for (const region of scope.querySelectorAll("section, article, [role='region'], [role='article']")) {
      if (region.contains(control) || region.closest(resourceExcludedRegion) || !isVisible(region)) continue;
      const text = normalizeLabel(region.textContent);
      if (!baiduProviderPattern.test(text) && !extractionLabelPattern.test(text)) continue;
      const evidence = resourceEvidence(region);
      if ((evidence.baidu && (evidence.extraction || evidence.permission || evidence.resource)) ||
          (evidence.extraction && (evidence.archive || evidence.permission || evidence.resource))) {
        // Some pages put the credentials and actions in adjacent semantic regions.
        // A second credential or permission in the action region indicates a different material.
        if (actionRegion?.contains(region)) continue;
        if (actionRegion && region.parentElement === actionRegion.parentElement) {
          const actionEvidence = resourceEvidence(actionRegion);
          if (!actionEvidence.extraction && !actionEvidence.permission &&
              !actionEvidence.resource && !actionEvidence.otherProvider) continue;
        }
        return true;
      }
    }
    return false;
  }

  function findResourcePageContext() {
    const matches = [...document.querySelectorAll(resourceActionSelector)].map(resourceAction).filter(Boolean);
    const candidates = matches.filter(({ control }) => !matches.some((other) =>
      other.control !== control && control.contains(other.control)));
    const contexts = [];
    for (const candidate of candidates) {
      if (!candidate.ready) continue;
      let best = null;
      for (let scope = candidate.control.parentElement; scope; scope = scope.parentElement) {
        // A disabled action in another region is still a boundary while the page loads.
        // Ignore only disabled duplicates beside the candidate itself.
        if (candidates.some((other) => other !== candidate && scope.contains(other.control) &&
            (other.ready || other.control.parentElement !== candidate.control.parentElement))) break;
        if (hasSeparateMaterial(scope, candidate.control)) break;
        const evidence = resourceEvidence(scope);
        if (evidence.denied || evidence.otherProvider) {
          best = null;
          break;
        }
        if (candidate.destination || evidence.baidu ||
            (evidence.extraction && (evidence.archive || evidence.permission || evidence.resource))) {
          const score = (candidate.destination ? 16 : 0) + (evidence.baidu ? 8 : 0) +
            (evidence.extraction ? 4 : 0) + (evidence.permission ? 1 : 0) + (evidence.resource ? 1 : 0);
          if (!best || score > best.score) best = { scope, score, baidu: evidence.baidu };
        }
        if (scope === document.body) break;
      }
      if (!best) continue;
      const title = findResourceTitle(best.scope);
      contexts.push({
        control: candidate.control, destination: candidate.destination?.href || null,
        scope: best.scope, mode: "semantic", title: title?.text || null,
        titleElement: title?.element || null, score: best.score, baidu: best.baidu
      });
    }
    if (contexts.length === 1) return contexts[0];
    const identified = contexts.filter((context) => context.baidu || context.destination);
    return identified.length === 1 ? identified[0] : null;
  }

  function extractionCode(value) {
    const match = extractionPattern.exec(normalizeLabel(value));
    return match ? match[1] : null;
  }

  function findExtractionCode(context) {
    if (!context || !(context.scope instanceof Element) || !context.scope.isConnected ||
        !context.control?.isConnected || !context.scope.contains(context.control) ||
        !isVisible(context.scope)) return null;
    if (context.titleElement && (!context.titleElement.isConnected ||
        normalizeLabel(context.titleElement.textContent) !== context.title)) return null;
    const current = findResourcePageContext();
    if (!current || current.control !== context.control ||
        (context.title && current.title !== context.title) ||
        (context.destination && current.destination !== context.destination)) return null;
    const codes = new Set();
    let visited = 0;
    for (const node of current.scope.querySelectorAll("*")) {
      if (++visited > maxWalkedElements) break;
      if (!isVisible(node) || node.closest(resourceExcludedRegion) ||
          node.closest("script, style, template, noscript")) continue;
      const matches = [extractionCode(node.textContent), extractionCode(node.getAttribute("aria-label"))]
        .filter(Boolean);
      if (new Set(matches).size > 1) return null;
      if (matches.length) codes.add(matches[0]);
    }
    return codes.size === 1 ? [...codes][0] : null;
  }

  globalThis.NyanKatMengzhanControls = Object.freeze({
    normalizeLabel, isReadyControl, getArticleControl, getArticleContext, findResourceControl,
    findResourcePageContext, findExtractionCode
  });
})();
