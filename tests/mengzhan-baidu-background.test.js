"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "..", "mengzhan-baidu-background.js"), "utf8");
const article = {
  id: "extension",
  url: "https://mirror.example/article/1234567",
  documentId: "article-document",
  frameId: 0,
  tab: { id: 1, windowId: 2 }
};
const resourceUrl = "https://mirror.example/resource/file-123";

function harness() {
  const messages = [];
  const creates = [];
  const updates = [];
  const frames = new Map([[1, { url: article.url, documentId: article.documentId }]]);
  const tabs = new Map();
  const stored = {};
  let enabled = true;

  const event = listeners => ({ addListener: listener => listeners.push(listener) });
  const chrome = {
    runtime: { id: "extension", onMessage: event(messages) },
    tabs: {
      onRemoved: event([]),
      async create(options) {
        creates.push(options);
        const tab = { ...options, id: creates.length + 1 };
        tabs.set(tab.id, tab);
        return tab;
      },
      async query({ windowId }) { return [...tabs.values()].filter(tab => tab.windowId === windowId); },
      async update(tabId, options) {
        updates.push({ tabId, ...options });
        Object.assign(tabs.get(tabId), options);
        if (options.url) frames.set(tabId, { url: options.url, documentId: "resource-" + tabId });
      },
      async remove() {}
    },
    storage: {
      sync: { async get() { return { mengzhanBaiduEnabled: enabled }; } },
      session: {
        async set(values) { Object.assign(stored, values); },
        async get(key) {
          return Object.fromEntries([key].flat().map(name => [name, stored[name]]));
        },
        async remove(key) { delete stored[key]; }
      }
    },
    webNavigation: {
      async getFrame({ tabId }) { return frames.get(tabId); },
      onErrorOccurred: event([])
    }
  };
  vm.runInNewContext(script, { chrome, URL });

  function send(type, sender, fields = {}) {
    return new Promise(resolve => messages[0]({ type: "nyankat-mengzhan-" + type, ...fields }, sender,
      response => resolve(response.ok)));
  }

  function resource(tabId) {
    return { ...article, ...frames.get(tabId), tab: { id: tabId, windowId: 2 } };
  }

  return { creates, updates, frames, send, resource, disable() { enabled = false; } };
}

test("independent resource tabs keep their own code and existing Baidu pwd", async () => {
  const h = harness();
  assert.equal(await h.send("open-resource", article, { url: resourceUrl }), true);
  assert.equal(await h.send("open-resource", article, { url: resourceUrl + "-other" }), true);
  assert.equal(h.creates.length, 2);
  assert.ok(h.creates.every(tab => !tab.active && tab.openerTabId === article.tab.id));

  const first = h.resource(2);
  const second = h.resource(3);
  assert.equal(await h.send("get-resource", first), true);
  assert.equal(await h.send("get-resource", second), true);

  assert.equal(await h.send("open-baidu", second, {
    url: "https://pan.baidu.com/s/abcd?pwd=kept", code: "other"
  }), true);
  const destination = { url: "https://pan.baidu.com/s/wxyz?from=share#preview", code: "0123" };
  const duplicate = await Promise.all([
    h.send("open-baidu", first, destination),
    h.send("open-baidu", first, destination)
  ]);
  assert.deepEqual(duplicate.sort(), [false, true]);
  assert.deepEqual(h.updates.slice(2).map(({ tabId, url, active }) => [tabId, url, active]), [
    [3, "https://pan.baidu.com/s/abcd?pwd=kept", true],
    [2, "https://pan.baidu.com/s/wxyz?from=share&pwd=0123#preview", true]
  ]);
});

test("only enabled, current top-level article and paired resource can move tabs", async () => {
  const h = harness();
  assert.equal(await h.send("open-resource", article, { url: "https://different.example/resource/123" }), false);
  assert.equal(await h.send("open-resource", { ...article, frameId: 1 }, { url: resourceUrl }), false);
  assert.equal(await h.send("open-resource", { ...article, documentId: "old-document" }, { url: resourceUrl }), false);
  assert.equal(await h.send("open-resource", article, { url: resourceUrl }), true);

  const resource = h.resource(2);
  assert.equal(await h.send("open-baidu", resource, { url: "https://pan.baidu.com.lookalike.example/s/abcd" }), false);
  assert.equal(await h.send("open-baidu", { ...resource, tab: { id: 9 } }, {
    url: "https://pan.baidu.com/s/abcd", code: "0123"
  }), false);
  h.frames.set(2, { url: resourceUrl + "-other", documentId: "replacement" });
  assert.equal(await h.send("open-baidu", resource, { url: "https://pan.baidu.com/s/abcd" }), false);

  h.frames.set(2, { url: resource.url, documentId: resource.documentId });
  h.disable();
  assert.equal(await h.send("open-resource", article, { url: resourceUrl }), false);
  assert.equal(await h.send("get-resource", resource), false);
  assert.equal(h.updates.length, 2);
  assert.equal(h.updates[1].active, true);
  assert.equal(h.updates[1].url, undefined);
});

test("repeated opens from one article reuse its pending and completed destination", async () => {
  const h = harness();
  const open = () => h.send("open-resource", article, { url: resourceUrl });

  assert.deepEqual(await Promise.all([open(), open()]), [true, true]);
  assert.equal(await open(), true);
  assert.equal(h.creates.length, 1);
  assert.equal(h.updates.length, 1, "the resource is loaded once");

  assert.equal(await h.send("open-baidu", h.resource(2), {
    url: "https://pan.baidu.com/s/share", code: "0123"
  }), true);
  assert.equal(await open(), true);
  assert.equal(h.creates.length, 1);
  assert.deepEqual(h.updates.map(({ tabId, url, active }) => [tabId, url, active]), [
    [2, resourceUrl, undefined],
    [2, "https://pan.baidu.com/s/share?pwd=0123", true],
    [2, undefined, true]
  ]);
});

test("direct Baidu share initialization preserves the share ID and fills a missing code", async () => {
  const h = harness();
  assert.equal(await h.send("open-resource", article, { url: resourceUrl }), true);
  const resource = h.resource(2);
  for (const url of [
    "https://pan.baidu.com/share/init",
    "https://pan.baidu.com/share/init?surl=",
    "https://pan.baidu.com/share/init?surl=one&surl=two",
    "https://pan.baidu.com/share/init?surl=bad%2Fpath",
    "https://pan.baidu.com.lookalike.example/share/init?surl=valid"
  ]) {
    assert.equal(await h.send("open-baidu", resource, { url, code: "0123" }), false, url);
  }
  assert.equal(await h.send("open-baidu", resource, {
    url: "https://pan.baidu.com/share/init?surl=Share_1-ab&from=fixture#preview", code: "0123"
  }), true);
  assert.equal(h.updates.at(-1).url,
    "https://pan.baidu.com/share/init?surl=Share_1-ab&from=fixture&pwd=0123#preview");
  assert.equal(await h.send("open-resource", article, { url: resourceUrl }), true);
  assert.equal(h.creates.length, 1);
});
