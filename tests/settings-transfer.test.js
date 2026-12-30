"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const plain = value => JSON.parse(JSON.stringify(value));

function harness(syncData = {}, localData = {}, options = {}) {
  const sync = { ...syncData };
  const local = { ...localData };
  const writes = [];
  function mergedStorageDefault(defaultValue, actualValue) {
    const plainObject = value => value && typeof value === "object" && !Array.isArray(value);
    if (!plainObject(defaultValue) || !plainObject(actualValue)) return actualValue;
    const result = { ...defaultValue };
    for (const [key, value] of Object.entries(actualValue)) {
      result[key] = key in result ? mergedStorageDefault(result[key], value) : value;
    }
    return result;
  }
  function storageArea(name, data) {
    return {
      async get(query) {
        if (Array.isArray(query)) return Object.fromEntries(query.filter(key => key in data).map(key => [key, data[key]]));
        if (typeof query === "string") return query in data ? { [query]: data[query] } : {};
        return Object.fromEntries(Object.entries(query).map(([key, value]) => [
          key, key in data ? mergedStorageDefault(value, data[key]) : value
        ]));
      },
      async set(values) {
        if (options.failSync && name === "sync") throw new Error("sync quota exceeded");
        if (options.failLocal && name === "local") throw new Error("local quota exceeded");
        Object.assign(data, plain(values));
        writes.push({ name, values: plain(values) });
      },
      async remove(keys) {
        for (const key of keys) delete data[key];
      }
    };
  }
  const window = {};
  const context = {
    window,
    URL,
    TextEncoder,
    document: { querySelector() { return null; } },
    chrome: { storage: { sync: storageArea("sync", sync), local: storageArea("local", local) } }
  };
  vm.runInNewContext(read("subtitle-style.js"), context);
  vm.runInNewContext(read("subtitle-dictionary.js"), context);
  vm.runInNewContext(read("subtitle-postprocess.js"), context);
  vm.runInNewContext(read("subtitle-glossary.js"), context);
  vm.runInNewContext(read("floating-scroll-sites.js"), context);
  vm.runInNewContext(read("floating-scroll-preferences.js"), context);
  vm.runInNewContext(read("settings-transfer.js"), context);
  return { transfer: window.NyanKatSettingsTransfer, sync, local, writes, style: window.NyanKatSubtitleStyle };
}

test("popup exposes JSON export and import controls", () => {
  const html = read("popup.html");
  for (const id of ["exportSettings", "importSettings", "settingsImportFile", "settingsTransferStatus"]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /<script src="settings-transfer\.js"><\/script>/);
});

test("source glossary and display options travel in backups without local subtitle history", async () => {
  const display = { showOriginal: true, hideSoundEffects: false, hideSpeakers: true };
  const sourceVisit = Date.UTC(2026, 10, 6);
  const h = harness({}, { subtitleSourceGlossary: "桜=사쿠라", subtitleDisplayOptions: display,
    subtitleSearchVerificationOpenedAt: sourceVisit,
    subtitleTranslationCache: { entries: [["hash", "private translated text"]] } });
  const exported = await h.transfer.buildExport();
  assert.equal(exported.local.subtitleSourceGlossary, "桜=사쿠라");
  assert.deepEqual(plain(exported.local.subtitleDisplayOptions), display);
  assert.equal(exported.local.subtitleTranslationCache, undefined);
  assert.equal(exported.local.subtitleSearchVerificationOpenedAt, undefined);
  exported.local.subtitleSearchVerificationOpenedAt = sourceVisit;
  const destinationVisit = Date.UTC(2026, 9, 2);
  const receiving = harness({}, { subtitleSearchVerificationOpenedAt: destinationVisit });
  await receiving.transfer.applyImport(receiving.transfer.parseImport(JSON.stringify(exported)));
  assert.deepEqual(receiving.local.subtitleDisplayOptions, display);
  assert.equal(receiving.local.subtitleSourceGlossary, "桜=사쿠라");
  assert.equal(receiving.local.subtitleSearchVerificationOpenedAt, destinationVisit);
  exported.local.subtitleDisplayOptions.showOriginal = "true";
  assert.throws(() => receiving.transfer.parseImport(JSON.stringify(exported)), /올바르지/);
});

test("export includes all persistent settings and omits a PC-installed subtitle font", async () => {
  const h = harness({
    enableDragHoverTranslation: true,
    floatingScrollSettings: { enabled: false, downSpeed: 3, fastDownSpeed: 30, buttonSize: 80, opacity: 0.4, position: { x: 0.2, y: 0.7 } },
    floatingScrollDisabledSites: ["example.com"],
    linkPreviewSettings: { enabled: true, trigger: "longHover", longClickMs: 450, longHoverMs: 1250, closeOnOutsideClick: true }
  }, {
    subtitleStyle: { ...harnessStyle(), font: '"My Installed Font"', fontSize: 62, color: "#123456" },
    subtitleFont: '"My Installed Font"',
    subtitlePostprocessDictionary: "hello=안녕하세요"
  });
  const exported = plain(await h.transfer.buildExport());
  assert.equal(exported.format, "nyankatx3-tab-settings");
  assert.equal(exported.schemaVersion, 1);
  assert.deepEqual(Object.keys(exported.sync).sort(), [
    "disableNewTabFavoritesRedirect", "enableDragHoverTranslation", "enableKoneBase64AutoDecode",
    "floatingScrollDisabledSites", "floatingScrollGestureDisabledSites", "floatingScrollSettings", "linkPreviewSettings", "mengzhanBaiduEnabled", "sendZeroOnYouTube"
  ].sort());
  assert.equal(exported.sync.mengzhanBaiduEnabled, true);
  assert.equal(exported.sync.enableDragHoverTranslation, true);
  assert.equal(exported.sync.linkPreviewSettings.trigger, "longHover");
  assert.equal(exported.local.subtitleStyle.font, undefined);
  assert.equal(exported.local.subtitleStyle.fontSize, 62);
  assert.equal(exported.local.subtitlePostprocessDictionary, "hello=안녕하세요");
  assert.equal(exported.local.subtitleFont, undefined);
  assert.deepEqual(exported.local.subtitleStylePresets, []);
  assert.equal(exported.local.subtitleStylePresetId, "");
  assert.deepEqual(plain(h.transfer.parseImport(JSON.stringify(exported))).sync, exported.sync);
});

test("the Mengzhan Baidu setting round-trips and older backups preserve it", async () => {
  const source = harness({ mengzhanBaiduEnabled: false });
  const file = await source.transfer.buildExport();
  assert.equal(file.sync.mengzhanBaiduEnabled, false);

  const receiving = harness();
  await receiving.transfer.applyImport(receiving.transfer.parseImport(JSON.stringify(file)));
  assert.equal(receiving.sync.mengzhanBaiduEnabled, false);

  delete file.sync.mengzhanBaiduEnabled;
  await receiving.transfer.applyImport(receiving.transfer.parseImport(JSON.stringify(file)));
  assert.equal(receiving.sync.mengzhanBaiduEnabled, false);

  file.sync.mengzhanBaiduEnabled = "false";
  assert.throws(() => receiving.transfer.parseImport(JSON.stringify(file)), /mengzhanBaiduEnabled/);
});

test("settings transfers use the default when a preview trigger is unsupported", async () => {
  const stored = { enabled: false, trigger: "linkDrag", longClickMs: 450, longHoverMs: 1250, closeOnOutsideClick: true };
  const h = harness({ linkPreviewSettings: stored });
  const file = await h.transfer.buildExport();
  const expected = { ...stored, trigger: "longClick" };
  assert.deepEqual(plain(file.sync.linkPreviewSettings), expected);
  assert.equal(h.sync.linkPreviewSettings.trigger, "linkDrag");

  file.sync.linkPreviewSettings = stored;
  const imported = h.transfer.parseImport(JSON.stringify(file));
  assert.deepEqual(plain(imported.sync.linkPreviewSettings), expected);
});

function harnessStyle() {
  const h = harness();
  return plain(h.style.DEFAULT_STYLE);
}

test("import preserves the receiving PC font while applying other subtitle style settings", async () => {
  const source = harness({}, { subtitleStyle: { ...harnessStyle(), font: '"Source PC Font"', fontSize: 70 } });
  const file = await source.transfer.buildExport();
  const destination = harness({}, {
    subtitleStyle: { ...harnessStyle(), font: '"Destination PC Font"', fontSize: 30 },
    subtitleFont: '"Destination PC Font"'
  });
  await destination.transfer.applyImport(destination.transfer.parseImport(JSON.stringify(file)));
  assert.equal(destination.local.subtitleStyle.font, '"Destination PC Font"');
  assert.equal(destination.local.subtitleFont, '"Destination PC Font"');
  assert.equal(destination.local.subtitleStyle.fontSize, 70);
  assert.equal(destination.sync.sendZeroOnYouTube, true);
  assert.equal(destination.sync.enableDragHoverTranslation, false);
});

test("gesture settings round-trip and older backups migrate to seven distances", async () => {
  const legacyFive = { upShort: 4, upLong: 90, short: 8, medium: 55, long: 132 };
  const gestureDistances = { upShort: 4, upMedium: 47, upLong: 90, short: 8, medium: 55, extra: 93, long: 132 };
  const source = harness({ floatingScrollSettings: { inputMode: "gesture", gestureDistances: legacyFive } });
  const file = await source.transfer.buildExport();
  const destination = harness();
  await destination.transfer.applyImport(destination.transfer.parseImport(JSON.stringify(file)));
  assert.equal(destination.sync.floatingScrollSettings.inputMode, "gesture");
  assert.deepEqual(destination.sync.floatingScrollSettings.gestureDistances, gestureDistances);
  delete file.sync.floatingScrollSettings.inputMode;
  delete file.sync.floatingScrollSettings.gestureDistances;
  const legacy = destination.transfer.parseImport(JSON.stringify(file)).sync.floatingScrollSettings;
  assert.equal(legacy.inputMode, "button");
  assert.deepEqual(plain(legacy.gestureDistances), {
    upShort: 6, upMedium: 150, upLong: 330, short: 6, medium: 120, extra: 240, long: 330
  });
  file.sync.floatingScrollSettings.gestureDistances = { short: 8, medium: 55, long: 132 };
  assert.deepEqual(plain(destination.transfer.parseImport(JSON.stringify(file)).sync.floatingScrollSettings.gestureDistances),
    { upShort: 6, upMedium: 150, upLong: 330, short: 8, medium: 55, extra: 93, long: 132 });
  for (const partial of [
    { short: 8, medium: 55, long: 132, upMedium: 47 },
    { short: 8, medium: 55, long: 132, extra: 93 },
    { upShort: 4, upLong: 90, short: 8, medium: 55, extra: 93, long: 132 }
  ]) {
    file.sync.floatingScrollSettings.gestureDistances = partial;
    assert.throws(() => destination.transfer.parseImport(JSON.stringify(file)), /제스처 거리/);
  }
  file.sync.floatingScrollSettings.gestureDistances = { short: 8, medium: 8, long: 30 };
  assert.throws(() => destination.transfer.parseImport(JSON.stringify(file)), /제스처 거리/);
  file.sync.floatingScrollSettings.gestureDistances = {
    upShort: 4, upMedium: 47, upLong: 90, short: 8, medium: 55, extra: 93, long: 132
  };
  assert.deepEqual(plain(destination.transfer.parseImport(JSON.stringify(file)).sync.floatingScrollSettings.gestureDistances),
    gestureDistances);
});

test("export migrates legacy settings without merging new nested defaults first", async () => {
  const h = harness({ floatingScrollSettings: {
    enabled: true, inputMode: "button", downSpeed: 7.5, fastDownSpeed: 45, extraFastDownSpeed: 70,
    gestureDistances: { upShort: 6, upMedium: 78, upLong: 150, short: 24, medium: 150, extra: 240, long: 330 }
  } });
  const exported = (await h.transfer.buildExport()).sync.floatingScrollSettings;
  assert.equal(exported.gestureEnabled, false);
  assert.equal(exported.buttonEnabled, true);
  assert.equal(exported.gestureDownSpeed, 2);
  assert.equal(exported.gestureFastDownSpeed, 20);
  assert.equal(exported.gestureExtraFastDownSpeed, 60);
  assert.deepEqual(plain(exported.gestureDistances),
    { upShort: 6, upMedium: 150, upLong: 330, short: 6, medium: 120, extra: 240, long: 330 });
});

test("extra-fast speed and wheel-button option round-trip with conservative legacy defaults", async () => {
  const gestureDistances = {
    upShort: 4, upMedium: 47, upLong: 90, short: 8, medium: 55, extra: 93, long: 132
  };
  const source = harness({ floatingScrollSettings: {
    inputMode: "gesture", gestureDistances, extraFastDownSpeed: 62.25, middleButtonGestures: true
  } });
  const file = await source.transfer.buildExport();
  assert.deepEqual(plain(file.sync.floatingScrollSettings.gestureDistances), gestureDistances);
  assert.equal(file.sync.floatingScrollSettings.extraFastDownSpeed, 62.25);
  assert.equal(file.sync.floatingScrollSettings.middleButtonGestures, true);
  const destination = harness();
  await destination.transfer.applyImport(destination.transfer.parseImport(JSON.stringify(file)));
  assert.deepEqual(destination.sync.floatingScrollSettings.gestureDistances, gestureDistances);
  assert.equal(destination.sync.floatingScrollSettings.extraFastDownSpeed, 62.25);
  assert.equal(destination.sync.floatingScrollSettings.middleButtonGestures, true);

  delete file.sync.floatingScrollSettings.extraFastDownSpeed;
  delete file.sync.floatingScrollSettings.gestureExtraFastDownSpeed;
  delete file.sync.floatingScrollSettings.middleButtonGestures;
  file.sync.floatingScrollSettings.gestureDistances = { short: 8, medium: 55, long: 132 };
  const legacy = destination.transfer.parseImport(JSON.stringify(file)).sync.floatingScrollSettings;
  assert.equal(legacy.gestureExtraFastDownSpeed, 60);
  assert.equal(legacy.middleButtonGestures, false);
  assert.deepEqual(plain(legacy.gestureDistances), {
    upShort: 6, upMedium: 150, upLong: 330, short: 8, medium: 55, extra: 93, long: 132
  });

  file.sync.floatingScrollSettings.extraFastDownSpeed = "62";
  assert.throws(() => destination.transfer.parseImport(JSON.stringify(file)), /extraFastDownSpeed/);
  file.sync.floatingScrollSettings.extraFastDownSpeed = 80.25;
  assert.throws(() => destination.transfer.parseImport(JSON.stringify(file)), /extraFastDownSpeed/);
  file.sync.floatingScrollSettings.extraFastDownSpeed = 0.2;
  assert.throws(() => destination.transfer.parseImport(JSON.stringify(file)), /extraFastDownSpeed/);
  file.sync.floatingScrollSettings.extraFastDownSpeed = 62;
  file.sync.floatingScrollSettings.middleButtonGestures = "true";
  assert.throws(() => destination.transfer.parseImport(JSON.stringify(file)), /휠 버튼 제스처/);
});

test("independent activation and speeds survive backup and restore", async () => {
  const settings = {
    gestureEnabled: true, buttonEnabled: true,
    gestureDownSpeed: 4, gestureFastDownSpeed: 25, gestureExtraFastDownSpeed: 65,
    buttonDownSpeed: 7, buttonFastDownSpeed: 36,
    gestureDistances: { upShort: 6, upMedium: 150, upLong: 330, short: 6, medium: 120, extra: 240, long: 330 }
  };
  const source = harness({ floatingScrollSettings: settings });
  const file = await source.transfer.buildExport();
  const destination = harness();
  await destination.transfer.applyImport(destination.transfer.parseImport(JSON.stringify(file)));
  for (const [key, expected] of Object.entries(settings)) {
    assert.deepEqual(destination.sync.floatingScrollSettings[key], expected, key);
  }
  const imported = file.sync.floatingScrollSettings;
  imported.gestureEnabled = "true";
  assert.throws(() => destination.transfer.parseImport(JSON.stringify(file)), /gestureEnabled/);
  imported.gestureEnabled = true;
  imported.buttonFastDownSpeed = 81;
  assert.throws(() => destination.transfer.parseImport(JSON.stringify(file)), /buttonFastDownSpeed/);
});

test("button and gesture exclusions round-trip separately and older backups preserve gesture exclusions", async () => {
  const source = harness({ floatingScrollDisabledSites: ["button.example"], floatingScrollGestureDisabledSites: ["gesture.example"] });
  const file = await source.transfer.buildExport();
  const destination = harness();
  await destination.transfer.applyImport(destination.transfer.parseImport(JSON.stringify(file)));
  assert.deepEqual(destination.sync.floatingScrollDisabledSites, ["button.example"]);
  assert.deepEqual(destination.sync.floatingScrollGestureDisabledSites, ["gesture.example"]);
  delete file.sync.floatingScrollGestureDisabledSites;
  destination.sync.floatingScrollGestureDisabledSites = ["local.example"];
  await destination.transfer.applyImport(destination.transfer.parseImport(JSON.stringify(file)));
  assert.deepEqual(destination.sync.floatingScrollGestureDisabledSites, ["local.example"]);
  file.sync.floatingScrollGestureDisabledSites = ["https://invalid.example/"];
  assert.throws(() => destination.transfer.parseImport(JSON.stringify(file)), /제외 사이트/);
});

test("position handle visibility transfers and older backups default to visible", async () => {
  const source = harness({ floatingScrollSettings: { enabled: true, showPositionHandle: true } });
  const file = await source.transfer.buildExport();
  assert.equal(file.sync.floatingScrollSettings.showPositionHandle, true);
  const destination = harness();
  await destination.transfer.applyImport(destination.transfer.parseImport(JSON.stringify(file)));
  assert.equal(destination.sync.floatingScrollSettings.showPositionHandle, true);
  delete file.sync.floatingScrollSettings.showPositionHandle;
  const legacy = destination.transfer.parseImport(JSON.stringify(file));
  assert.equal(legacy.sync.floatingScrollSettings.showPositionHandle, true);
  file.sync.floatingScrollSettings.showPositionHandle = "true";
  assert.throws(() => destination.transfer.parseImport(JSON.stringify(file)), /위치 조정 버튼 표시/);
});

test("bundled subtitle fonts can travel with a settings file", async () => {
  const source = harness();
  const bundled = source.style.fontValue(source.style.FONT_GROUPS[0].fonts[0].family);
  source.local.subtitleStyle = { ...harnessStyle(), font: bundled };
  const file = await source.transfer.buildExport();
  assert.equal(file.local.subtitleStyle.font, bundled);
  const destination = harness({}, { subtitleStyle: { ...harnessStyle(), font: '"PC Font"' } });
  await destination.transfer.applyImport(destination.transfer.parseImport(JSON.stringify(file)));
  assert.equal(destination.local.subtitleStyle.font, bundled);
  assert.equal(destination.local.subtitleFont, bundled);
});

test("twenty named subtitle styles transfer and PC fonts remain local to each computer", async () => {
  const presets = Array.from({ length: 20 }, (_, index) => ({
    id: "preset-" + (index + 1), name: "스타일 " + (index + 1),
    style: { ...harnessStyle(), font: '"Source PC Font"', fontSize: 20 + index }
  }));
  const source = harness({}, {
    subtitleStyle: { ...harnessStyle(), font: '"Source PC Font"' },
    subtitleStylePresets: presets, subtitleStylePresetId: "preset-20"
  });
  const file = plain(await source.transfer.buildExport());
  assert.equal(file.local.subtitleStylePresets.length, 20);
  assert.equal(file.local.subtitleStylePresets[0].style.font, undefined);
  const destination = harness({}, {
    subtitleStyle: { ...harnessStyle(), font: '"Destination PC Font"' }
  });
  await destination.transfer.applyImport(destination.transfer.parseImport(JSON.stringify(file)));
  assert.equal(destination.local.subtitleStylePresets.length, 20);
  assert.equal(destination.local.subtitleStylePresets[0].style.font, '"Destination PC Font"');
  assert.equal(destination.local.subtitleStylePresets[19].style.fontSize, 39);
  assert.equal(destination.local.subtitleStylePresetId, "preset-20");
});

test("importing a selected preset alone also applies it as the current style", async () => {
  const destination = harness({}, {
    subtitleStyle: { ...harnessStyle(), font: '"Destination PC Font"', fontSize: 28 }
  });
  const file = { format: "nyankatx3-tab-settings", schemaVersion: 1, sync: {}, local: {
    subtitleStylePresets: [{ id: "preset-1", name: "영화", style: { fontSize: 67 } }],
    subtitleStylePresetId: "preset-1"
  } };
  await destination.transfer.applyImport(destination.transfer.parseImport(JSON.stringify(file)));
  assert.equal(destination.local.subtitleStylePresetId, "preset-1");
  assert.equal(destination.local.subtitleStyle.fontSize, 67);
  assert.equal(destination.local.subtitleStyle.font, '"Destination PC Font"');
  assert.equal(destination.local.subtitleFont, '"Destination PC Font"');
});

test("old backup styles with visibility disabled migrate to shown subtitles", async () => {
  const h = harness({}, {
    subtitleStylePresets: [{ id: "preset-1", name: "기존", style: harnessStyle() }],
    subtitleStylePresetId: "preset-1"
  });
  const file = { format: "nyankatx3-tab-settings", schemaVersion: 1,
    sync: {}, local: { subtitleStyle: { fontSize: 55, visible: false } } };
  await h.transfer.applyImport(h.transfer.parseImport(JSON.stringify(file)));
  assert.equal(h.local.subtitleStyle.visible, true);
  assert.equal(h.local.subtitleStylePresetId, "", "an imported working style is detached from older presets");
  assert.equal(h.local.subtitleStylePresets.length, 1);
});

test("malformed files and unsupported values are rejected before storage changes", async () => {
  const h = harness();
  assert.throws(() => h.transfer.parseImport("{oops"), /JSON/);
  assert.throws(() => h.transfer.parseImport(JSON.stringify({ format: "other", schemaVersion: 1, sync: {}, local: {} })), /설정 파일/);
  const document = { format: "nyankatx3-tab-settings", schemaVersion: 1, sync: { sendZeroOnYouTube: "false" }, local: {} };
  assert.throws(() => h.transfer.parseImport(JSON.stringify(document)), /sendZeroOnYouTube/);
  document.sync = {};
  document.local = { subtitleStyle: { font: '"Uninstalled PC Font"' } };
  assert.throws(() => h.transfer.parseImport(JSON.stringify(document)), /자막 글꼴/);
  document.local = { subtitlePostprocessDictionary: "invalid rule" };
  assert.throws(() => h.transfer.parseImport(JSON.stringify(document)), /치환 목록/);
  document.local = { subtitleStylePresets: Array.from({ length: 21 }, (_, index) => ({
    id: "preset-" + index, name: "스타일 " + index, style: {}
  })) };
  assert.throws(() => h.transfer.parseImport(JSON.stringify(document)), /스타일 목록/);
  assert.equal(h.writes.length, 0);
});

test("sync write failure does not change local subtitle settings", async () => {
  const h = harness({}, { subtitleStyle: { ...harnessStyle(), fontSize: 20 } }, { failSync: true });
  const file = { format: "nyankatx3-tab-settings", schemaVersion: 1,
    sync: { sendZeroOnYouTube: false }, local: { subtitleStyle: { fontSize: 55 } } };
  await assert.rejects(h.transfer.applyImport(h.transfer.parseImport(JSON.stringify(file))), /quota/);
  assert.equal(h.local.subtitleStyle.fontSize, 20);
  assert.equal(h.writes.length, 0);
});

test("local write failure restores existing and newly created sync settings", async () => {
  const h = harness({ sendZeroOnYouTube: true }, {}, { failLocal: true });
  const file = { format: "nyankatx3-tab-settings", schemaVersion: 1,
    sync: { sendZeroOnYouTube: false, enableKoneBase64AutoDecode: false },
    local: { subtitlePostprocessDictionary: "hello=안녕하세요" } };
  await assert.rejects(h.transfer.applyImport(h.transfer.parseImport(JSON.stringify(file))), /local quota/);
  assert.equal(h.sync.sendZeroOnYouTube, true);
  assert.equal(Object.hasOwn(h.sync, "enableKoneBase64AutoDecode"), false);
  assert.equal(Object.hasOwn(h.local, "subtitlePostprocessDictionary"), false);
});


test("persistent sync-menu visibility round-trips while older backups preserve the setting", async () => {
  const source = harness({}, { subtitleHideSyncControls: true });
  const file = await source.transfer.buildExport();
  assert.equal(file.local.subtitleHideSyncControls, true);
  const destination = harness();
  await destination.transfer.applyImport(destination.transfer.parseImport(JSON.stringify(file)));
  assert.equal(destination.local.subtitleHideSyncControls, true);
  delete file.local.subtitleHideSyncControls;
  await destination.transfer.applyImport(destination.transfer.parseImport(JSON.stringify(file)));
  assert.equal(destination.local.subtitleHideSyncControls, true);
  file.local.subtitleHideSyncControls = "true";
  assert.throws(() => destination.transfer.parseImport(JSON.stringify(file)), /싱크 메뉴/);
});

test("dictionary backup quota counts combined UTF-8 bytes and preserves partial-import peers", async () => {
  const h = harness({}, { subtitleSourceGlossary: "term=" + "한".repeat(2000) });
  const file = { format: "nyankatx3-tab-settings", schemaVersion: 1,
    sync: { sendZeroOnYouTube: false }, local: { subtitlePostprocessDictionary: "term=" + "글".repeat(1600) } };
  const parsed = h.transfer.parseImport(JSON.stringify(file));
  await assert.rejects(h.transfer.applyImport(parsed), /10 KiB/);
  assert.equal(h.writes.length, 0, "reject before either storage area changes");
  file.local.subtitleSourceGlossary = h.local.subtitleSourceGlossary;
  assert.throws(() => h.transfer.parseImport(JSON.stringify(file)), /10 KiB/);
  file.local.subtitleSourceGlossary = "";
  await h.transfer.applyImport(h.transfer.parseImport(JSON.stringify(file)));
  assert.equal(h.local.subtitleSourceGlossary, "");
  assert.equal(h.local.subtitlePostprocessDictionary, file.local.subtitlePostprocessDictionary);
});
