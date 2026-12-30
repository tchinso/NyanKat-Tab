"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const canonical = path.join(root, "mengzhan-baidu-controls.js");
const mainCopy = path.join(root, "mengzhan-baidu-controls-main.js");
const copyCommand = "Copy-Item -LiteralPath .\\mengzhan-baidu-controls.js -Destination .\\mengzhan-baidu-controls-main.js";

function normalized(filePath) {
  return fs.readFileSync(filePath, "utf8").replace(/\r\n?/g, "\n");
}

test("MAIN helper copy stays synchronized with the canonical matcher", () => {
  assert.equal(normalized(mainCopy), normalized(canonical),
    "mengzhan-baidu-controls-main.js is stale; run: " + copyCommand);
});

test("manifest loads a distinct helper before each Mengzhan world consumer", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const groups = manifest.content_scripts || [];
  const mainEntry = groups.find(group => (group.js || []).includes("mengzhan-baidu-main.js"));
  const isolatedEntry = groups.find(group => (group.js || []).includes("mengzhan-baidu.js"));

  assert.ok(mainEntry, "MAIN consumer entry is missing");
  assert.ok(isolatedEntry, "isolated consumer entry is missing");
  const mainHelperIndex = mainEntry.js.indexOf("mengzhan-baidu-controls-main.js");
  const mainConsumerIndex = mainEntry.js.indexOf("mengzhan-baidu-main.js");
  const isolatedHelperIndex = isolatedEntry.js.indexOf("mengzhan-baidu-controls.js");
  const isolatedConsumerIndex = isolatedEntry.js.indexOf("mengzhan-baidu.js");

  assert.notEqual(mainHelperIndex, -1, "MAIN helper is missing from the MAIN entry");
  assert.ok(mainHelperIndex < mainConsumerIndex, "MAIN helper must load before its consumer");
  assert.notEqual(isolatedHelperIndex, -1, "isolated helper is missing from the isolated entry");
  assert.ok(isolatedHelperIndex < isolatedConsumerIndex, "isolated helper must load before its consumer");
  assert.notEqual(mainEntry.js[mainHelperIndex], isolatedEntry.js[isolatedHelperIndex],
    "both worlds must use physically distinct helper files");
  assert.equal(mainEntry.world, "MAIN");
  assert.ok(!isolatedEntry.world || isolatedEntry.world === "ISOLATED", "isolated entry must stay in the default world");
  assert.equal(mainEntry.run_at, "document_start");
  assert.equal(isolatedEntry.run_at, "document_start");
});

