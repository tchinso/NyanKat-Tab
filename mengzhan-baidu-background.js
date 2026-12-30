"use strict";

(() => {
  const ARTICLE_PATH = /^\/article\/[0-9]{6,7}\/?$/;
  const RESOURCE_PATH = /^\/resource\/[A-Za-z0-9_-]+\/?$/;
  const BAIDU_SHARE_PATH = /^\/s\/[A-Za-z0-9_-]+\/?$/;
  const RESOURCE_LIFETIME_MS = 120_000;
  const resourceStorageKey = tabId => "nyankatMengzhanResource:" + tabId;
  const openingResources = new Map();
  const finishingTabs = new Set();

  function parseWebUrl(value) {
    if (typeof value !== "string") return null;
    try {
      const url = new URL(value);
      if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url;
    } catch {
      // An unparseable URL cannot be a navigation in this flow.
    }
    return null;
  }

  async function enabled() {
    const { mengzhanBaiduEnabled = true } = await chrome.storage.sync.get("mengzhanBaiduEnabled");
    return mengzhanBaiduEnabled === true;
  }

  async function isCurrentDocument(sender, url) {
    const frame = await chrome.webNavigation.getFrame({ tabId: sender.tab.id, frameId: 0 });
    const current = parseWebUrl(frame?.url);
    return !frame?.errorOccurred && frame?.documentId === sender.documentId &&
      current?.origin === url.origin && current.pathname === url.pathname;
  }

  async function openResource(message, sender, article) {
    const resource = parseWebUrl(message.url);
    if (!ARTICLE_PATH.test(article.pathname) || resource?.origin !== article.origin ||
        !RESOURCE_PATH.test(resource.pathname) || !await enabled() ||
        !await isCurrentDocument(sender, article)) return false;

    const flowKey = JSON.stringify([sender.tab.id, article.origin, article.pathname, resource.pathname]);
    const existing = openingResources.get(flowKey);
    if (existing) return existing;
    const opening = findOrCreateResource(sender.tab, article, resource);
    openingResources.set(flowKey, opening);
    try {
      return await opening;
    } finally {
      openingResources.delete(flowKey);
    }
  }

  async function findOrCreateResource(sourceTab, article, resource) {
    const children = (await chrome.tabs.query({ windowId: sourceTab.windowId }))
      .filter(tab => tab.openerTabId === sourceTab.id);
    if (children.length) {
      const stored = await chrome.storage.session.get(children.map(tab => resourceStorageKey(tab.id)));
      for (const child of children) {
        const entry = stored[resourceStorageKey(child.id)];
        if (entry?.origin !== resource.origin || entry.path !== resource.pathname ||
            entry.articlePath !== article.pathname || entry.expiresAt < Date.now()) continue;

        const current = parseWebUrl(child.pendingUrl || child.url);
        const sameResource = current?.origin === entry.origin && current.pathname === entry.path;
        if (sameResource || (!current && !child.pendingUrl && child.url === "about:blank")) return true;
        if (entry.sharePath && current?.origin === "https://pan.baidu.com" &&
            (current.pathname === entry.sharePath || current.pathname === "/share/init")) {
          await chrome.tabs.update(child.id, { active: true });
          return true;
        }
      }
    }

    // Reserve the destination before its content script can check session storage.
    const tab = await chrome.tabs.create({
      url: "about:blank", active: false, openerTabId: sourceTab.id, windowId: sourceTab.windowId
    });
    const key = resourceStorageKey(tab.id);
    try {
      await chrome.storage.session.set({
        [key]: {
          origin: resource.origin, path: resource.pathname, articlePath: article.pathname,
          expiresAt: Date.now() + RESOURCE_LIFETIME_MS
        }
      });
      await chrome.tabs.update(tab.id, { url: resource.href });
      return true;
    } catch (error) {
      await Promise.allSettled([chrome.storage.session.remove(key), chrome.tabs.remove(tab.id)]);
      throw error;
    }
  }

  async function matchingPendingResource(tabId, url) {
    if (!RESOURCE_PATH.test(url.pathname)) return null;
    const key = resourceStorageKey(tabId);
    const entry = (await chrome.storage.session.get(key))[key];
    if (!entry) return null;
    if (entry.expiresAt < Date.now()) {
      await chrome.storage.session.remove(key);
      return null;
    }
    return !entry.sharePath && entry.origin === url.origin && entry.path === url.pathname ? entry : null;
  }

  async function finishResource(tabId, resource, share, stillCurrent = () => true) {
    if (finishingTabs.has(tabId)) return false;
    finishingTabs.add(tabId);
    try {
      const entry = await matchingPendingResource(tabId, resource);
      if (!entry || !await stillCurrent()) return false;
      const key = resourceStorageKey(tabId);
      if (share && await enabled()) {
        // Keep the pairing briefly for repeated clicks from the same article.
        await chrome.storage.session.set({
          [key]: { ...entry, sharePath: share.pathname, expiresAt: Date.now() + RESOURCE_LIFETIME_MS }
        });
        try {
          await chrome.tabs.update(tabId, { url: share.href, active: true });
        } catch (error) {
          await chrome.storage.session.remove(key);
          throw error;
        }
      } else {
        await chrome.storage.session.remove(key);
        await chrome.tabs.update(tabId, { active: true });
      }
      return true;
    } finally {
      finishingTabs.delete(tabId);
    }
  }

  async function getResource(_message, sender, resource) {
    if (!await matchingPendingResource(sender.tab.id, resource)) return false;
    if (await enabled()) return true;
    await finishResource(sender.tab.id, resource, null, () => isCurrentDocument(sender, resource));
    return false;
  }

  function openBaidu(message, sender, resource) {
    const share = parseWebUrl(message.url);
    if (share?.origin !== "https://pan.baidu.com") return false;
    const surls = share.searchParams.getAll("surl");
    const shareInit = share.pathname === "/share/init" && surls.length === 1 &&
      /^[A-Za-z0-9_-]{1,128}$/.test(surls[0]);
    if (!BAIDU_SHARE_PATH.test(share.pathname) && !shareInit) return false;

    const code = typeof message.code === "string" ? message.code.trim() : "";
    if (!share.searchParams.getAll("pwd").some(Boolean) && /^[A-Za-z0-9]{1,32}$/.test(code)) {
      share.searchParams.set("pwd", code);
    }
    return finishResource(sender.tab.id, resource, share, () => isCurrentDocument(sender, resource));
  }

  const handlers = {
    "nyankat-mengzhan-open-resource": openResource,
    "nyankat-mengzhan-get-resource": getResource,
    "nyankat-mengzhan-open-baidu": openBaidu,
    "nyankat-mengzhan-resource-failed": (_message, sender, resource) =>
      finishResource(sender.tab.id, resource, null, () => isCurrentDocument(sender, resource))
  };

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!Object.hasOwn(handlers, message?.type)) return;
    const url = parseWebUrl(sender.url);
    if (!url || sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id)) {
      respond({ ok: false });
      return;
    }
    Promise.resolve().then(() => handlers[message.type](message, sender, url)).then(
      ok => respond({ ok }),
      () => respond({ ok: false })
    );
    return true;
  });

  chrome.tabs.onRemoved.addListener(tabId => {
    void Promise.resolve().then(() => chrome.storage.session.remove(resourceStorageKey(tabId))).catch(() => {});
  });

  chrome.webNavigation.onErrorOccurred.addListener(details => {
    if (details.frameId !== 0 || details.error === "net::ERR_ABORTED") return;
    const resource = parseWebUrl(details.url);
    if (resource) void finishResource(details.tabId, resource, null).catch(() => {});
  }, { url: [{ pathPrefix: "/resource/" }] });
})();
