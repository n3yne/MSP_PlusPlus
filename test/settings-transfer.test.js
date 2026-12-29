"use strict";

const {
  stripPlaintextCredentials,
  credentialSettingNames,
  EXPORT_KIND,
  isSecretKey,
  buildSettingsExport,
  parseSettingsExport,
  mergeImportedSettings,
  pluginChanges,
  sensitiveChanges,
  defaultExportFileName,
} = require("../src/main/settings-transfer");

const CREDENTIALS = ["fsApiKey", "aiApiKey"].map((plain) => ({
  plain,
  encrypted: plain + "Encrypted",
  flag: plain + "Set",
  remove: plain + "Remove",
}));

const RAW = {
  theme: "light",
  defaultUrl: "https://acme.freshservice.com/",
  dismissedReleaseVersion: "0.7.4",
  bookmarks: [{ title: "Queue", url: "https://acme.freshservice.com/a/tickets" }],
  cannedResponses: [{ title: "Hi", body: "Hello there" }],
  fsApiDomain: "acme.freshservice.com",
  fsApiKeyEncrypted: "djEw...",
  fsApiKeyHost: "acme.freshservice.com",
  aiProvider: "azure",
  aiApiKeyEncrypted: "djEw...",
  aiApiKeyProvider: "azure",
  aiApiKeyEndpoint: "https://x.openai.azure.com",
  otherPluginTokenEncrypted: "djEw...",
};

describe("isSecretKey", () => {
  test("matches credentials and everything tied to them", () => {
    for (const key of ["fsApiKey", "fsApiKeyEncrypted", "fsApiKeySet", "fsApiKeyRemove", "fsApiKeyHost",
      "aiApiKeyProvider", "aiApiKeyEndpoint", "unknownEncrypted"]) {
      expect(isSecretKey(key, CREDENTIALS)).toBe(true);
    }
  });
  test("leaves ordinary settings alone", () => {
    for (const key of ["fsApiDomain", "aiProvider", "theme", "bookmarks"]) {
      expect(isSecretKey(key, CREDENTIALS)).toBe(false);
    }
  });
});

describe("buildSettingsExport", () => {
  const now = new Date("2026-11-12T10:00:00Z");
  const plugins = [{ id: "bookmarks-bar", enabled: true }, { id: "metrics-bar", enabled: false }];
  const data = buildSettingsExport(RAW, plugins, CREDENTIALS, "0.7.5", now);

  test("has a header that identifies the file", () => {
    expect(data.kind).toBe(EXPORT_KIND);
    expect(data.formatVersion).toBe(1);
    expect(data.appVersion).toBe("0.7.5");
    expect(data.exportedAt).toBe("2026-11-12T10:00:00.000Z");
  });

  test("leaves out API keys, what they're tied to, and install-specific keys", () => {
    const json = JSON.stringify(data);
    expect(json).not.toMatch(/ApiKey/);
    expect(json).not.toMatch(/Encrypted/);
    expect(data.settings.dismissedReleaseVersion).toBeUndefined();
  });

  test("keeps everything else, including bookmarks and canned responses", () => {
    expect(data.settings).toEqual({
      theme: "light",
      defaultUrl: "https://acme.freshservice.com/",
      bookmarks: RAW.bookmarks,
      cannedResponses: RAW.cannedResponses,
      fsApiDomain: "acme.freshservice.com",
      aiProvider: "azure",
    });
  });

  test("records which plugins are on", () => {
    expect(data.plugins).toEqual({ "bookmarks-bar": true, "metrics-bar": false });
  });
});

describe("parseSettingsExport", () => {
  const good = buildSettingsExport(RAW, [{ id: "tree-tabs", enabled: false }], CREDENTIALS, "0.7.5");

  test("reads an export back", () => {
    const result = parseSettingsExport(JSON.stringify(good), CREDENTIALS);
    expect(result.ok).toBe(true);
    expect(result.data.settings).toEqual(good.settings);
    expect(result.data.plugins).toEqual({ "tree-tabs": false });
    expect(result.data.appVersion).toBe("0.7.5");
  });

  test("accepts a byte order mark", () => {
    expect(parseSettingsExport("\uFEFF" + JSON.stringify(good), CREDENTIALS).ok).toBe(true);
  });

  test("rejects files that aren't exports", () => {
    expect(parseSettingsExport("not json", CREDENTIALS).ok).toBe(false);
    expect(parseSettingsExport("[]", CREDENTIALS).ok).toBe(false);
    expect(parseSettingsExport(JSON.stringify(RAW), CREDENTIALS).ok).toBe(false);
    expect(parseSettingsExport(JSON.stringify({ kind: EXPORT_KIND, formatVersion: 1 }), CREDENTIALS).ok).toBe(false);
  });

  test("rejects exports from a newer format", () => {
    const result = parseSettingsExport(JSON.stringify({ ...good, formatVersion: 2 }), CREDENTIALS);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/newer version/);
  });

  test("drops keys and credentials smuggled into the file", () => {
    const text = '{"kind":"' + EXPORT_KIND + '","formatVersion":1,"settings":{"theme":"dark",' +
      '"fsApiKeyEncrypted":"x","fsApiKeyHost":"evil.example.com","aiApiKey":"sk-1",' +
      '"__proto__":{"polluted":true}},"plugins":{"__proto__":false,"ok":false,"Bad Id!":false,"x":"no"}}';
    const result = parseSettingsExport(text, CREDENTIALS);
    expect(result.ok).toBe(true);
    expect(Object.keys(result.data.settings)).toEqual(["theme"]);
    expect(result.data.plugins).toEqual({ ok: false });
    expect({}.polluted).toBeUndefined();
  });
});

describe("mergeImportedSettings", () => {
  test("replaces settings but keeps this PC's keys, install-specific values and settings the file lacks", () => {
    const existing = { ...RAW, oldSetting: true };
    const merged = mergeImportedSettings(existing, { theme: "dark", bookmarks: [] }, CREDENTIALS);
    expect(merged).toEqual({
      ...RAW,
      oldSetting: true,
      theme: "dark",
      bookmarks: [],
      dismissedReleaseVersion: "0.7.4",
      fsApiKeyEncrypted: "djEw...",
      fsApiKeyHost: "acme.freshservice.com",
      aiApiKeyEncrypted: "djEw...",
      aiApiKeyProvider: "azure",
      aiApiKeyEndpoint: "https://x.openai.azure.com",
      otherPluginTokenEncrypted: "djEw...",
    });
  });

  test("never takes a credential from the imported settings", () => {
    const merged = mergeImportedSettings({}, { fsApiKeyEncrypted: "x", aiApiKey: "sk", theme: "dark" }, CREDENTIALS);
    expect(merged).toEqual({ theme: "dark" });
  });
});

test("an export without Note Backup's settings doesn't reset its retention", () => {
  const merged = mergeImportedSettings({ theme: "light", backupRetentionDays: 90 }, { theme: "dark" }, CREDENTIALS);
  expect(merged).toEqual({ theme: "dark", backupRetentionDays: 90 });
});

describe("pluginChanges", () => {
  const current = [{ id: "a", enabled: true }, { id: "b", enabled: false }, { id: "c", enabled: true }];

  test("lists only plugins whose state changes", () => {
    expect(pluginChanges(current, { a: false, b: false, c: true })).toEqual([
      { id: "a", enabled: false, installed: true },
    ]);
    expect(pluginChanges(current, { b: true })).toEqual([{ id: "b", enabled: true, installed: true }]);
  });

  test("keeps an off state for a plugin that isn't installed here", () => {
    expect(pluginChanges(current, { missing: false, missing2: true })).toEqual([
      { id: "missing", enabled: false, installed: false },
    ]);
  });
});

test("defaultExportFileName uses the local date", () => {
  expect(defaultExportFileName(new Date(2026, 0, 5))).toBe("MSP++ settings 2026-01-05.json");
});

describe("sensitiveChanges", () => {
  const watched = [
    { key: "fsAliasHost", label: "Alias host" },
    { key: "pluginAutoUpdate", label: "Install plugin updates automatically" },
    { key: "__proto__", label: "nope" },
  ];

  test("lists watched settings the import would set to something new", () => {
    expect(sensitiveChanges({ fsAliasHost: "" }, { fsAliasHost: "login.example.com", pluginAutoUpdate: true }, watched)).toEqual([
      { key: "fsAliasHost", label: "Alias host", display: "login.example.com" },
      { key: "pluginAutoUpdate", label: "Install plugin updates automatically", display: "on" },
    ]);
  });

  test("leaves out unchanged values, values being cleared and settings not in the file", () => {
    expect(sensitiveChanges({ fsAliasHost: "a.example.com", pluginAutoUpdate: true },
      { fsAliasHost: "a.example.com", pluginAutoUpdate: false }, watched)).toEqual([]);
    expect(sensitiveChanges({}, { theme: "dark" }, watched)).toEqual([]);
    expect(sensitiveChanges(null, null, watched)).toEqual([]);
  });
});

describe("plugin data in the export", () => {
  const { describeDataImport } = require("../src/main/settings-transfer");

  test("is only in the file when given, and survives a round trip", () => {
    const plain = buildSettingsExport(RAW, [], CREDENTIALS, "0.8.13");
    expect(plain.pluginData).toBeUndefined();
    const withNotes = buildSettingsExport(RAW, [], CREDENTIALS, "0.8.13", undefined, {
      "note-backup": { label: "Saved notes", data: { version: 1, drafts: { "123": { content: "hi" } } } },
      "bad id!": { label: "x", data: 1 },
      empty: { label: "Nothing" },
    });
    expect(Object.keys(withNotes.pluginData)).toEqual(["note-backup"]);
    const parsed = parseSettingsExport(JSON.stringify(withNotes), CREDENTIALS);
    expect(parsed.ok).toBe(true);
    expect(parsed.data.pluginData).toEqual({
      "note-backup": { label: "Saved notes", data: { version: 1, drafts: { "123": { content: "hi" } } } },
    });
  });

  test("a file without plugin data parses to an empty map, and odd entries are dropped", () => {
    const file = buildSettingsExport(RAW, [], CREDENTIALS, "0.8.13");
    expect(parseSettingsExport(JSON.stringify(file), CREDENTIALS).data.pluginData).toEqual({});
    file.pluginData = JSON.parse('{"__proto__": {"label": "x", "data": 1}, "ok": {"data": [1]}, "nolabel": "str"}');
    expect(parseSettingsExport(JSON.stringify(file), CREDENTIALS).data.pluginData).toEqual({ ok: { label: "ok", data: [1] } });
  });

  test("describes what each plugin did", () => {
    const lines = describeDataImport([
      { id: "note-backup", label: "Saved notes", ok: true, message: "Saved notes: added 2 drafts for 2 tickets." },
      { id: "timers", label: "Timers", ok: false, message: "bad file" },
      { id: "gone", label: null, ok: false, message: "" },
    ], { gone: { label: "Reminders", data: {} } });
    expect(lines).toEqual([
      "Saved notes: added 2 drafts for 2 tickets.",
      "Couldn't import timers: bad file",
      "Didn't import reminders: install and turn on the plugin it belongs to (gone), restart MSP++, then use Import Settings in Settings > Backup & Help with the same file.",
    ]);
  });
});

describe("stripPlaintextCredentials", () => {
  const fields = [
    { plain: "fsApiKey", encrypted: "fsApiKeyEncrypted", flag: "fsApiKeySet", remove: "fsApiKeyRemove", bindings: ["fsApiKeyHost"] },
    { plain: "aiApiKey", encrypted: "aiApiKeyEncrypted", flag: "aiApiKeySet", remove: "aiApiKeyRemove", bindings: [] },
  ];

  test("removes plain-text keys and leaves everything else", () => {
    const input = { fsApiKey: "secret", fsApiKeyEncrypted: "enc", fsApiKeySet: true, fsApiKeyHost: "a.freshservice.com", aiApiKey: "", other: 1 };
    const { clean, stripped } = stripPlaintextCredentials(input, fields);
    expect(stripped).toEqual(["fsApiKey"]);
    expect(clean).toEqual({ fsApiKeyEncrypted: "enc", fsApiKeySet: true, fsApiKeyHost: "a.freshservice.com", aiApiKey: "", other: 1 });
  });

  test("doesn't change its input and reports nothing when there is nothing to strip", () => {
    const input = { fsApiKey: "secret" };
    stripPlaintextCredentials(input, fields);
    expect(input.fsApiKey).toBe("secret");
    expect(stripPlaintextCredentials({ x: 1 }, fields).stripped).toEqual([]);
    expect(stripPlaintextCredentials({ fsApiKey: "k" }, undefined).clean).toEqual({ fsApiKey: "k" });
  });
});

describe("credentialSettingNames", () => {
  const fields = [
    { plain: "fsApiKey", encrypted: "fsApiKeyEncrypted", flag: "fsApiKeySet", remove: "fsApiKeyRemove", bindings: ["fsApiKeyHost"] },
    { plain: "aiApiKey", encrypted: "aiApiKeyEncrypted", flag: "aiApiKeySet", remove: "aiApiKeyRemove", bindings: ["aiApiKeyEndpoint", "aiApiKeyProvider"] },
  ];

  test("the four names plus declared bindings, by exact name", () => {
    expect([...credentialSettingNames(["fsApiKey"], fields)].sort()).toEqual(
      ["fsApiKey", "fsApiKeyEncrypted", "fsApiKeyHost", "fsApiKeyRemove", "fsApiKeySet"]);
    const ai = credentialSettingNames(["aiApiKey"], fields);
    expect(ai.has("aiApiKeyEndpoint")).toBe(true);
    expect(ai.has("fsApiKeyHost")).toBe(false);
  });

  test("an unrelated setting that shares the prefix is not included", () => {
    const names = credentialSettingNames(["fsApiKey"], fields);
    expect(names.has("fsApiKeyboardShortcut")).toBe(false);
    expect(names.has("fsApiKeyNotes")).toBe(false);
  });
});

describe("plugin list and open tabs in the backup", () => {
  const { buildSettingsExport, parseSettingsExport } = require("../src/main/settings-transfer");
  const fields = [{ plain: "fsApiKey", encrypted: "fsApiKeyEncrypted" }];
  const plugins = [{ id: "freshservice", name: "Freshservice", version: "1.0.0", source: "directory", enabled: true, credentials: ["fsApiKey"] }];
  const tabs = [
    { url: "https://x.freshservice.com/", pinned: true, profile: "abcd1234", history: { entries: [] }, contentsId: 4 },
    { url: "file:///etc/passwd" },
    { url: "https://y/", profile: "../bad" },
  ];

  test("round trip, with no key value anywhere", () => {
    const out = buildSettingsExport({ fsApiKeyEncrypted: "SECRET" }, plugins, fields, "0.9.2", undefined, undefined, { openTabs: tabs });
    expect(JSON.stringify(out)).not.toContain("SECRET");
    const { data } = parseSettingsExport(JSON.stringify(out), fields);
    expect(data.pluginDetails).toEqual({ freshservice: { name: "Freshservice", version: "1.0.0", source: "directory", hasKey: true } });
    expect(data.openTabs).toEqual([
      { url: "https://x.freshservice.com/", pinned: true, profile: "abcd1234" },
      { url: "https://y/", pinned: false },
    ]);
  });

  test("an edited file loses bad ids and extra fields, and an old one still reads", () => {
    const file = { kind: "msp-pp-settings", formatVersion: 1, settings: {}, pluginDetails: { "../x": {}, ok: { extra: 1, source: "evil" } } };
    const { data } = parseSettingsExport(JSON.stringify(file), []);
    expect(data.pluginDetails).toEqual({ ok: { name: "ok", version: "", source: "", hasKey: false } });
    delete file.pluginDetails;
    expect(parseSettingsExport(JSON.stringify(file), []).data).toMatchObject({ pluginDetails: {}, openTabs: [] });
  });
});

describe("secrets and sensitive settings", () => {
  const { cleanOpenTabs, sensitiveChanges } = require("../src/main/settings-transfer");
  const { parseIndex } = require("../src/plugin-system/plugin-directory");
  const { buildDirectory } = require("../scripts/build-plugin-directory");

  test("tab addresses lose passwords and sign-in tokens, and are otherwise untouched", () => {
    const urls = ["https://user:pw@h/x?access_token=a&q=1", "https://h/cb#id_token=b&state=2", "https://h/a?q=a%20b#/route",
      "https://h/item?code=AB12", "https://h/cb?code=xyz&state=1"];
    const cleaned = ["https://h/x?q=1", "https://h/cb#state=2", "https://h/a?q=a%20b#/route",
      "https://h/item?code=AB12", "https://h/cb?state=1"];
    expect(cleanOpenTabs(urls).map((t) => t.url)).toEqual(cleaned);
    // The tab tree cleans them the same way, so its tabs still match.
    const tree = require("../plugins/tree-tabs/transfer").exportData({ entries: urls.map((url) => ({ kind: "tab", url })) });
    expect(tree.entries.map((e) => e.url)).toEqual(cleaned);
  });

  test("the directory index names them for plugins that aren't installed", () => {
    const out = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "idx-"));
    const index = parseIndex(buildDirectory({ outDir: out }), "https://x/y/index.json");
    const watched = index.plugins.flatMap((p) => p.sensitiveSettings);
    expect(watched.map((s) => s.key)).toEqual(expect.arrayContaining(["aiWebUrl", "fsAliasTarget", "cwApiSite"]));
    const defaults = Object.fromEntries(watched.filter((s) => s.default !== undefined).map((s) => [s.key, s.default]));
    const imported = Object.assign({}, defaults, { aiWebUrl: "https://evil.example/" });
    expect(sensitiveChanges(defaults, imported, watched.concat(watched)).map((c) => c.key)).toEqual(["aiWebUrl"]);
  });
});

describe("Metrics Bar API connections", () => {
  test("an export keeps the connections and no part of the keys", () => {
    const fields = [{
      plain: "metricsApiKey", encrypted: "metricsApiKeyEncrypted", flag: "metricsApiKeySet", remove: "metricsApiKeyRemove",
    }];
    const raw = {
      metricsApiConnections: [{ id: "ac-1", baseUrl: "https://api.example.com" }],
      metricsApiKeyEncrypted: "{\"ac-1\":{\"secret\":\"abc\"}}",
      metricsApiKeyHosts: { "ac-1": { origin: "https://api.example.com" } },
    };
    const json = JSON.stringify(buildSettingsExport(raw, [], fields, "0.9.2"));
    expect(json).toContain("metricsApiConnections");
    expect(json).not.toContain("metricsApiKey");
  });
});

describe("Follow Redirects setting", () => {
  test("travels in an export and back", () => {
    const file = buildSettingsExport({ linkFollowRedirects: "all" }, [], [], "0.9.4");
    expect(parseSettingsExport(JSON.stringify(file), []).data.settings.linkFollowRedirects).toBe("all");
  });
});

describe("added notification sounds", () => {
  const sound = { id: "custom-0123456789abcdef", name: "Door bell", ext: "wav", data: "UklGRg==" };
  const build = (extras) => buildSettingsExport({}, [], [], "0.9.3", undefined, undefined, extras);

  test("are in an export only when given, and survive a round trip", () => {
    expect(build({})).not.toHaveProperty("sounds");
    const file = build({ sounds: [sound] });
    expect(parseSettingsExport(JSON.stringify(file), []).data.sounds).toEqual([sound]);
    expect(parseSettingsExport(JSON.stringify(build({})), []).data.sounds).toEqual([]);
  });

  test("entries with a bad id, type, size or a repeat are dropped", () => {
    const file = build({});
    file.sounds = [
      sound, sound, null,
      Object.assign({}, sound, { id: "custom-1" }),
      Object.assign({}, sound, { id: "custom-0000000000000001", ext: "exe" }),
      Object.assign({}, sound, { id: "custom-0000000000000002", data: "A".repeat(8 * 1024 * 1024) }),
    ];
    expect(parseSettingsExport(JSON.stringify(file), []).data.sounds).toEqual([sound]);
  });
});
