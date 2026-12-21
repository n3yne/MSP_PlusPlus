"use strict";

const metricsBar = require("../plugins/metrics-bar/main");
const aiFeatures = require("../plugins/ai-features/main");

const { validateSettings: validateMetrics, migrateSettings, defaultSettings: metricsDefaults } = metricsBar;
const { validateSettings: validateAi, defaultSettings: aiDefaults } = aiFeatures;

// ===================== metrics-bar: validateSettings =====================

describe("metrics-bar validateSettings", () => {

  test("accepts defaultSettings unchanged", () => {
    expect(validateMetrics(metricsDefaults)).toBe(true);
  });

  test("accepts empty object (all keys optional)", () => {
    expect(validateMetrics({})).toBe(true);
  });

  // metricsBarEnabled
  test("accepts boolean metricsBarEnabled", () => {
    expect(validateMetrics({ metricsBarEnabled: true })).toBe(true);
    expect(validateMetrics({ metricsBarEnabled: false })).toBe(true);
  });
  test("rejects non-boolean metricsBarEnabled", () => {
    expect(validateMetrics({ metricsBarEnabled: 1 })).toBe(false);
    expect(validateMetrics({ metricsBarEnabled: "yes" })).toBe(false);
  });

  // metricsBarInterval
  test("accepts valid interval values", () => {
    for (const v of [5, 15, 30, 60]) {
      expect(validateMetrics({ metricsBarInterval: v })).toBe(true);
    }
  });
  test("rejects invalid interval values", () => {
    expect(validateMetrics({ metricsBarInterval: 10 })).toBe(false);
    expect(validateMetrics({ metricsBarInterval: "15" })).toBe(false);
  });

  // metricsBarDashboards
  test("accepts empty dashboards array", () => {
    expect(validateMetrics({ metricsBarDashboards: [] })).toBe(true);
  });
  test("accepts valid dashboard entry", () => {
    expect(validateMetrics({
      metricsBarDashboards: [{
        id: "db1",
        url: "https://example.com",
        fields: [{ id: "f1", label: "Field 1", selector: ".value" }],
      }],
    })).toBe(true);
  });
  test("accepts a sign-in profile id on a dashboard, and rejects anything else", () => {
    const dash = (profile) => ({ metricsBarDashboards: [{ id: "db1", url: "https://example.com", profile, fields: [] }] });
    expect(validateMetrics(dash("abcd1234"))).toBe(true);
    expect(validateMetrics(dash(""))).toBe(true);
    expect(validateMetrics(dash("../evil"))).toBe(false);
    expect(validateMetrics(dash(5))).toBe(false);
  });
  test("rejects non-array metricsBarDashboards", () => {
    expect(validateMetrics({ metricsBarDashboards: "nope" })).toBe(false);
  });
  test("rejects dashboard missing required fields", () => {
    expect(validateMetrics({ metricsBarDashboards: [{ id: "", url: "", fields: [] }] })).toBe(false);
    expect(validateMetrics({ metricsBarDashboards: [{ id: "x", url: "", fields: "bad" }] })).toBe(false);
  });
  test("rejects field missing required properties", () => {
    expect(validateMetrics({
      metricsBarDashboards: [{
        id: "db1", url: "https://x.com",
        fields: [{ id: "", label: "L", selector: ".s" }],
      }],
    })).toBe(false);
  });

  test("accepts an optional apiQuery string on a field and rejects bad ones", () => {
    const withQuery = (apiQuery) => ({
      metricsBarDashboards: [{ id: "db1", url: "https://x.com", fields: [{ id: "f1", label: "L", selector: ".s", apiQuery }] }],
    });
    expect(validateMetrics(withQuery("agent_id:1 AND status:2"))).toBe(true);
    expect(validateMetrics(withQuery(""))).toBe(true);
    expect(validateMetrics(withQuery(5))).toBe(false);
    expect(validateMetrics(withQuery("x".repeat(501)))).toBe(false);
  });

  // metricsProgressEnabled
  test("accepts boolean metricsProgressEnabled", () => {
    expect(validateMetrics({ metricsProgressEnabled: true })).toBe(true);
    expect(validateMetrics({ metricsProgressEnabled: false })).toBe(true);
  });
  test("rejects non-boolean metricsProgressEnabled", () => {
    expect(validateMetrics({ metricsProgressEnabled: 0 })).toBe(false);
    expect(validateMetrics({ metricsProgressEnabled: "false" })).toBe(false);
  });

  // metricsWorkDays
  test("accepts valid work days array", () => {
    expect(validateMetrics({ metricsWorkDays: [1, 2, 3, 4, 5] })).toBe(true);
    expect(validateMetrics({ metricsWorkDays: [] })).toBe(true);
    expect(validateMetrics({ metricsWorkDays: [0, 6] })).toBe(true);
  });
  test("rejects non-array metricsWorkDays", () => {
    expect(validateMetrics({ metricsWorkDays: "monday" })).toBe(false);
    expect(validateMetrics({ metricsWorkDays: 1 })).toBe(false);
  });
  test("rejects metricsWorkDays with out-of-range values", () => {
    expect(validateMetrics({ metricsWorkDays: [0, 1, 9] })).toBe(false);
    expect(validateMetrics({ metricsWorkDays: [-1] })).toBe(false);
  });
  test("rejects metricsWorkDays with non-integer values", () => {
    expect(validateMetrics({ metricsWorkDays: [1.5] })).toBe(false);
    expect(validateMetrics({ metricsWorkDays: ["1"] })).toBe(false);
  });
  test("rejects metricsWorkDays longer than 7", () => {
    expect(validateMetrics({ metricsWorkDays: [0, 1, 2, 3, 4, 5, 6, 0] })).toBe(false);
  });

  // metricsWorkWeekEndDay
  test("accepts valid week-end day 0-6", () => {
    for (let d = 0; d <= 6; d++) {
      expect(validateMetrics({ metricsWorkWeekEndDay: d })).toBe(true);
    }
  });
  test("rejects out-of-range metricsWorkWeekEndDay", () => {
    expect(validateMetrics({ metricsWorkWeekEndDay: 7 })).toBe(false);
    expect(validateMetrics({ metricsWorkWeekEndDay: -1 })).toBe(false);
  });
  test("rejects non-integer metricsWorkWeekEndDay", () => {
    expect(validateMetrics({ metricsWorkWeekEndDay: 1.5 })).toBe(false);
    expect(validateMetrics({ metricsWorkWeekEndDay: "5" })).toBe(false);
  });

  // metricsWorkHoursStart / metricsWorkHoursEnd
  test("accepts HH:MM formatted work hours", () => {
    expect(validateMetrics({ metricsWorkHoursStart: "08:00" })).toBe(true);
    expect(validateMetrics({ metricsWorkHoursEnd: "17:30" })).toBe(true);
  });
  test("rejects badly formatted work hours", () => {
    expect(validateMetrics({ metricsWorkHoursStart: "8am" })).toBe(false);
    expect(validateMetrics({ metricsWorkHoursStart: "8:00" })).toBe(false);
    expect(validateMetrics({ metricsWorkHoursEnd: "25:00" })).toBe(true); // format-only check, 25:00 passes regex
    expect(validateMetrics({ metricsWorkHoursStart: 800 })).toBe(false);
  });
  test("rejects non-string work hours", () => {
    expect(validateMetrics({ metricsWorkHoursStart: 8 })).toBe(false);
  });

  // metricsLunchMinutes
  test("accepts valid lunch minutes", () => {
    expect(validateMetrics({ metricsLunchMinutes: 0 })).toBe(true);
    expect(validateMetrics({ metricsLunchMinutes: 60 })).toBe(true);
    expect(validateMetrics({ metricsLunchMinutes: 480 })).toBe(true);
  });
  test("rejects out-of-range lunch minutes", () => {
    expect(validateMetrics({ metricsLunchMinutes: -1 })).toBe(false);
    expect(validateMetrics({ metricsLunchMinutes: 481 })).toBe(false);
  });

  // metricsTimeOff
  test("accepts valid time-off entries", () => {
    expect(validateMetrics({
      metricsTimeOff: [{ date: "2026-06-17", hours: 8 }],
    })).toBe(true);
  });
  test("rejects non-array metricsTimeOff", () => {
    expect(validateMetrics({ metricsTimeOff: "nope" })).toBe(false);
  });
  test("rejects time-off with bad date format", () => {
    expect(validateMetrics({
      metricsTimeOff: [{ date: "06/17/2026", hours: 8 }],
    })).toBe(false);
  });
  test("rejects time-off with out-of-range hours", () => {
    expect(validateMetrics({
      metricsTimeOff: [{ date: "2026-06-17", hours: 25 }],
    })).toBe(false);
  });

});

// ===================== metrics-bar: migrateSettings =====================

describe("metrics-bar migrateSettings", () => {

  test("migrates legacy single-dashboard format to dashboards array", () => {
    const parsed = {
      metricsBarUrl: "https://example.com",
      metricsBarFields: [{ id: "f1", label: "L", selector: ".s" }],
    };
    migrateSettings(parsed);
    expect(Array.isArray(parsed.metricsBarDashboards)).toBe(true);
    expect(parsed.metricsBarDashboards[0].url).toBe("https://example.com");
    expect(parsed.metricsBarDashboards[0].fields).toHaveLength(1);
    expect(parsed.metricsBarUrl).toBeUndefined();
    expect(parsed.metricsBarFields).toBeUndefined();
  });

  test("creates empty dashboards array when only metricsBarFields present (no url)", () => {
    const parsed = { metricsBarFields: [{ id: "f1", label: "L", selector: ".s" }] };
    migrateSettings(parsed);
    expect(parsed.metricsBarDashboards).toEqual([]);
    expect(parsed.metricsBarFields).toBeUndefined();
  });

  test("removes legacy keys even when metricsBarDashboards already present", () => {
    const parsed = {
      metricsBarDashboards: [{ id: "existing", url: "https://x.com", fields: [] }],
      metricsBarUrl: "https://old.com",
      metricsBarFields: [],
    };
    migrateSettings(parsed);
    expect(parsed.metricsBarDashboards).toHaveLength(1); // not re-migrated
    expect(parsed.metricsBarUrl).toBeUndefined();
    expect(parsed.metricsBarFields).toBeUndefined();
  });

  test("no-ops on already-migrated settings", () => {
    const parsed = { metricsBarDashboards: [] };
    migrateSettings(parsed);
    expect(parsed.metricsBarDashboards).toEqual([]);
  });

});

// ===================== ai-features: validateSettings =====================

describe("ai-features validateSettings", () => {

  test("accepts defaultSettings unchanged", () => {
    expect(validateAi(aiDefaults)).toBe(true);
  });

  test("accepts empty object (all keys optional)", () => {
    expect(validateAi({})).toBe(true);
  });

  // aiEnabled
  test("accepts boolean aiEnabled", () => {
    expect(validateAi({ aiEnabled: true })).toBe(true);
    expect(validateAi({ aiEnabled: false })).toBe(true);
  });
  test("rejects non-boolean aiEnabled", () => {
    expect(validateAi({ aiEnabled: 1 })).toBe(false);
    expect(validateAi({ aiEnabled: "true" })).toBe(false);
  });

  // aiProvider
  test("accepts known providers", () => {
    for (const p of ["none", "hatz", "openai", "anthropic", "azure", "m365copilot"]) {
      expect(validateAi({ aiProvider: p })).toBe(true);
    }
  });
  test("rejects unknown provider", () => {
    expect(validateAi({ aiProvider: "gemini" })).toBe(false);
    expect(validateAi({ aiProvider: "" })).toBe(false);
  });

  // aiModelName
  test("accepts valid model names", () => {
    expect(validateAi({ aiModelName: "" })).toBe(true);
    expect(validateAi({ aiModelName: "gpt-4o" })).toBe(true);
    expect(validateAi({ aiModelName: "a".repeat(100) })).toBe(true);
  });
  test("rejects model name that is too long", () => {
    expect(validateAi({ aiModelName: "a".repeat(101) })).toBe(false);
  });
  test("rejects non-string model name", () => {
    expect(validateAi({ aiModelName: 4 })).toBe(false);
  });

  // aiApiKey (backward compat)
  test("accepts a short plaintext key", () => {
    expect(validateAi({ aiApiKey: "sk-abc123" })).toBe(true);
  });
  test("rejects plaintext key that is too long", () => {
    expect(validateAi({ aiApiKey: "a".repeat(501) })).toBe(false);
  });

  // aiApiKeyEncrypted
  test("accepts a valid encrypted key (≤2000 chars)", () => {
    expect(validateAi({ aiApiKeyEncrypted: "base64data" })).toBe(true);
  });
  test("rejects encrypted key that is too long", () => {
    expect(validateAi({ aiApiKeyEncrypted: "a".repeat(2001) })).toBe(false);
  });

  // aiAzureEndpoint
  test("accepts empty or https Azure endpoints", () => {
    expect(validateAi({ aiAzureEndpoint: "" })).toBe(true);
    expect(validateAi({ aiAzureEndpoint: "https://contoso.openai.azure.com/" })).toBe(true);
    expect(validateAi({ aiAzureEndpoint: "https://contoso.services.ai.azure.com/openai/v1/" })).toBe(true);
  });
  test("rejects non-https or malformed Azure endpoints", () => {
    expect(validateAi({ aiAzureEndpoint: "http://contoso.openai.azure.com" })).toBe(false);
    expect(validateAi({ aiAzureEndpoint: "not a url" })).toBe(false);
    expect(validateAi({ aiAzureEndpoint: 5 })).toBe(false);
  });

  // aiAzureDeployment / aiApiKeyProvider
  test("validates the Azure deployment name and key provider", () => {
    expect(validateAi({ aiAzureDeployment: "my-gpt4o" })).toBe(true);
    expect(validateAi({ aiAzureDeployment: "a".repeat(101) })).toBe(false);
    expect(validateAi({ aiApiKeyProvider: "" })).toBe(true);
    expect(validateAi({ aiApiKeyProvider: "azure" })).toBe(true);
    expect(validateAi({ aiApiKeyProvider: "gemini" })).toBe(false);
  });

  // aiM365TenantId / aiM365ClientId
  test("accepts tenant GUIDs and domains", () => {
    expect(validateAi({ aiM365TenantId: "" })).toBe(true);
    expect(validateAi({ aiM365TenantId: "contoso.onmicrosoft.com" })).toBe(true);
    expect(validateAi({ aiM365TenantId: "72f988bf-86f1-41af-91ab-2d7cd011db47" })).toBe(true);
  });
  test("rejects tenant values that could alter the login URL", () => {
    expect(validateAi({ aiM365TenantId: "contoso/../evil" })).toBe(false);
    expect(validateAi({ aiM365TenantId: "a?b=c" })).toBe(false);
  });
  test("accepts only GUID client IDs", () => {
    expect(validateAi({ aiM365ClientId: "" })).toBe(true);
    expect(validateAi({ aiM365ClientId: "11111111-2222-3333-4444-555555555555" })).toBe(true);
    expect(validateAi({ aiM365ClientId: "my-app" })).toBe(false);
  });

});

// ===================== ai-features: Copilot website settings =====================

describe("ai-features Copilot website settings", () => {
  test("accepts the website provider and its settings", () => {
    expect(validateAi({ aiProvider: "copilotweb", aiWebSite: "copilot-work", aiWebAutoSend: true })).toBe(true);
    expect(validateAi({ aiWebSite: "custom", aiWebUrl: "https://chat.example.com/" })).toBe(true);
    expect(validateAi({ aiWebUrl: "" })).toBe(true);
  });
  test("rejects unknown sites, non-https addresses and non-boolean auto send", () => {
    expect(validateAi({ aiWebSite: "chatgpt" })).toBe(false);
    expect(validateAi({ aiWebUrl: "http://chat.example.com/" })).toBe(false);
    expect(validateAi({ aiWebUrl: "x".repeat(501) })).toBe(false);
    expect(validateAi({ aiWebAutoSend: "yes" })).toBe(false);
    expect(validateAi({ aiWebDeviceSso: "on" })).toBe(false);
    expect(validateAi({ aiWebDeviceSso: false })).toBe(true);
  });
});

describe("ai-features Copilot website provider", () => {
  function load(chat) {
    let plugin;
    jest.isolateModules(() => {
      jest.doMock("../plugins/ai-features/copilot-web", () => {
        const real = jest.requireActual("../plugins/ai-features/copilot-web");
        return Object.assign({}, real, { createCopilotWeb: () => ({ chat, open: jest.fn(() => ({ ok: true })), signOut: jest.fn(async () => ({ ok: true })) }) });
      });
      plugin = require("../plugins/ai-features/main");
    });
    jest.dontMock("../plugins/ai-features/copilot-web");
    return plugin;
  }

  function init(plugin, settings) {
    const handlers = {};
    plugin.init({
      handle: (name, fn) => { handlers[name] = fn; },
      getSettings: () => settings,
      getDataPath: () => require("os").tmpdir(),
      encryptCredential: (v) => v,
      decryptCredential: (v) => v,
      registerSettingsTransformer: () => {},
      log: () => {},
    });
    return handlers;
  }

  test("complete goes to the website with no API key", async () => {
    const chat = jest.fn(async () => "OK");
    const settings = { aiProvider: "copilotweb", aiWebSite: "copilot-work" };
    const handlers = init(load(chat), settings);
    expect(await handlers.complete({ prompt: "Say OK" })).toEqual({ result: "OK" });
    expect(chat).toHaveBeenCalledWith("Say OK", settings, expect.objectContaining({ chatId: "", format: "" }));
  });

  test("complete passes a conversation's chat id to the website", async () => {
    const chat = jest.fn(async () => "OK");
    const settings = { aiProvider: "copilotweb", aiWebSite: "copilot-work" };
    const handlers = init(load(chat), settings);
    await handlers.complete({ prompt: "Again", chatId: "aa-1" });
    await handlers.complete({ prompt: "Bad id", chatId: "../x" });
    expect(chat.mock.calls[0][2]).toMatchObject({ chatId: "aa-1", format: "" });
    expect(chat.mock.calls[1][2]).toMatchObject({ chatId: "", format: "" });
  });

  test("complete passes the Markdown format through and ignores others", async () => {
    const chat = jest.fn().mockResolvedValue("OK");
    const settings = { aiProvider: "copilotweb", aiWebSite: "copilot-work" };
    const handlers = init(load(chat), settings);
    await handlers.complete({ prompt: "Hi", format: "markdown" });
    await handlers.complete({ prompt: "Hi", format: "html" });
    expect(chat.mock.calls[0][2].format).toBe("markdown");
    expect(chat.mock.calls[1][2].format).toBe("");
  });

  test("info tells other plugins to make one request with a shorter prompt", async () => {
    const handlers = init(load(jest.fn()), { aiProvider: "copilotweb", aiWebSite: "copilot-consumer" });
    expect(await handlers.info()).toEqual({ provider: "copilotweb", singleRequest: true, maxPromptChars: 10000, maxParts: 1, attachments: { images: true, files: true, maxImages: 5, maxFiles: 5, maxFileBytes: 10485760 }, tools: false, webSearch: "prompt" });
    const apiHandlers = init(load(jest.fn()), { aiProvider: "openai" });
    expect(await apiHandlers.info()).toEqual({ provider: "openai", singleRequest: false, maxPromptChars: 60000, maxParts: 1, attachments: { images: true, files: false, inline: true, maxImages: 10, maxImageBytes: 4194304, maxFiles: 0, maxFileBytes: 0 }, tools: true, webSearch: false });
    // Microsoft 365 Copilot's API takes no pictures.
    const m365 = init(load(jest.fn()), { aiProvider: "m365copilot" });
    expect((await m365.info()).attachments).toEqual({ images: false, files: false, maxImages: 0, maxFiles: 0, maxFileBytes: 0 });
  });

  test("info offers parts only on the Copilot website with Send automatically on", async () => {
    const on = init(load(jest.fn()), { aiProvider: "copilotweb", aiWebAutoSend: true });
    expect((await on.info()).maxParts).toBe(3);
    const off = init(load(jest.fn()), { aiProvider: "copilotweb", aiWebAutoSend: false });
    expect((await off.info()).maxParts).toBe(1);
  });

  test("complete with parts checks the provider, the count and the sizes, then sends them in order", async () => {
    const chat = jest.fn(async (parts, s, o) => { o.report.continued = true; o.report.partReplies = [{ part: 1, text: "Part 1 received." }]; return "Answer"; });
    const settings = { aiProvider: "copilotweb", aiWebSite: "copilot-consumer", aiWebAutoSend: true };
    const handlers = init(load(chat), settings);
    const res = await handlers.complete({ parts: ["a".repeat(9000), "b".repeat(5000)] });
    expect(res).toEqual({ result: "Answer", continued: true, partReplies: [{ part: 1, text: "Part 1 received." }] });
    expect(chat.mock.calls[0][0]).toEqual(["a".repeat(9000), "b".repeat(5000)]);
    expect(chat.mock.calls[0][2].chatId).toMatch(/^parts-/);
    expect((await handlers.complete({ parts: ["a", "b", "c", "d"] })).error).toMatch(/1 to 3 parts/);
    expect((await handlers.complete({ parts: ["a", ""] })).error).toMatch(/1 to 3 parts/);
    expect((await handlers.complete({ parts: ["a".repeat(10001), "b"] })).error).toMatch(/longer than/);
    expect(chat).toHaveBeenCalledTimes(1);
    const manual = init(load(chat), { aiProvider: "copilotweb", aiWebAutoSend: false });
    expect((await manual.complete({ parts: ["a", "b"] })).error).toMatch(/can't take a request in parts/);
    const api = init(load(chat), { aiProvider: "openai", aiApiKey: "k" });
    expect((await api.complete({ parts: ["a", "b"] })).error).toMatch(/can't take a request in parts/);
  });

  test("complete passes files to the Copilot website and refuses them elsewhere or when invalid", async () => {
    const chat = jest.fn(async () => "Seen");
    const handlers = init(load(chat), { aiProvider: "copilotweb" });
    const file = { name: "shot.png", mediaType: "image/png", data: Buffer.from("png").toString("base64") };
    expect(await handlers.complete({ prompt: "Look", attachments: [file] })).toEqual({ result: "Seen" });
    expect(chat.mock.calls[0][2].attachments).toEqual([file]);
    await handlers.complete({ prompt: "No files", attachments: [] });
    expect(chat.mock.calls[1][2].attachments).toEqual([]);
    expect((await handlers.complete({ prompt: "x", attachments: [{ name: "a", data: "bad data!" }] })).error).toMatch(/couldn't be read/);
    expect((await handlers.complete({ prompt: "x", attachments: Array(6).fill(file) })).error).toMatch(/Up to 5/);
    const api = init(load(chat), { aiProvider: "openai", aiApiKey: "k" });
    expect((await api.complete({ prompt: "x", attachments: [file] })).error).toMatch(/can't take files/);
    expect(chat).toHaveBeenCalledTimes(2);
  });

  test("a custom site without an address is reported, not opened", async () => {
    const chat = jest.fn();
    const handlers = init(load(chat), { aiProvider: "copilotweb", aiWebSite: "custom", aiWebUrl: "" });
    expect((await handlers.complete({ prompt: "hi" })).error).toMatch(/address/);
    expect(chat).not.toHaveBeenCalled();
  });

  test("suggest drops ticket context to fit the site's limit", async () => {
    const chat = jest.fn(async () => "Better.");
    const handlers = init(load(chat), { aiProvider: "copilotweb", aiWebSite: "copilot-consumer" });
    const res = await handlers.suggest({ text: "n".repeat(8000), ticketContext: "c".repeat(4000), settings: { aiProvider: "copilotweb" } });
    expect(res).toEqual({ result: "Better." });
    expect(chat.mock.calls[0][0].length).toBeLessThanOrEqual(10000);
    expect(chat.mock.calls[0][0]).toContain("n".repeat(8000));
  });

  test("summarize trims the notes to fit the site's limit", async () => {
    const chat = jest.fn(async () => "- summary");
    const handlers = init(load(chat), { aiProvider: "copilotweb", aiWebSite: "copilot-consumer" });
    await handlers.summarize({ text: "t".repeat(12000), settings: { aiProvider: "copilotweb" } });
    expect(chat.mock.calls[0][0].length).toBeLessThanOrEqual(10000);
  });
});

// ===================== ai-features: provider calls =====================

describe("ai-features providers", () => {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const { cleanCopilotText } = require("../plugins/ai-features/m365");

  const TENANT = "contoso.onmicrosoft.com";
  const CLIENT = "11111111-2222-3333-4444-555555555555";

  let dataDir;
  let handlers;
  let settings;
  let realFetch;

  let transformer;

  function initPlugin(extraApi) {
    handlers = {};
    aiFeatures.init({
      handle: (name, fn) => { handlers[name] = fn; },
      getSettings: () => settings,
      getDataPath: () => dataDir,
      // Identity "encryption" keeps the test independent of the OS keychain.
      encryptCredential: (v) => v,
      decryptCredential: (v) => v,
      registerSettingsTransformer: (fn) => { transformer = fn; },
      log: () => {},
      ...extraApi,
    });
  }

  function jsonResponse(body, status = 200) {
    return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
  }

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "fspp-ai-"));
    realFetch = global.fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test("Azure OpenAI calls the v1 chat endpoint with the deployment as model", async () => {
    settings = { aiProvider: "azure", aiApiKey: "azkey", aiApiKeyProvider: "azure", aiModelName: "gpt-4o", aiAzureDeployment: "my-gpt4o", aiAzureEndpoint: "https://contoso.openai.azure.com/openai/v1/" };
    initPlugin();
    const calls = [];
    global.fetch = jest.fn(async (url, opts) => {
      calls.push({ url, opts });
      return jsonResponse({ choices: [{ message: { content: "Improved." } }] });
    });

    const res = await handlers.suggest({ text: "fix printer", settings: { aiProvider: "azure", aiModelName: "gpt-4o" } });

    expect(res).toEqual({ result: "Improved." });
    expect(calls[0].url).toBe("https://contoso.openai.azure.com/openai/v1/chat/completions");
    expect(calls[0].opts.headers["api-key"]).toBe("azkey");
    expect(JSON.parse(calls[0].opts.body).model).toBe("my-gpt4o");
  });

  test("chat-tools sends tools to Azure OpenAI and returns the tool calls", async () => {
    settings = { aiProvider: "azure", aiApiKey: "azkey", aiApiKeyProvider: "azure", aiAzureDeployment: "my-gpt4o", aiAzureEndpoint: "https://contoso.openai.azure.com" };
    initPlugin();
    global.fetch = jest.fn(async () => jsonResponse({ choices: [{ message: { content: null, tool_calls: [
      { id: "c1", type: "function", function: { name: "get_ticket", arguments: "{\"ticket_id\":7}" } },
    ] } }] }));
    const res = await handlers["chat-tools"]({
      system: "sys",
      messages: [{ role: "user", text: "what is #7?" }],
      tools: [{ name: "get_ticket", description: "Read a ticket", parameters: { type: "object", properties: {} } }],
    });
    expect(res).toEqual({ text: "", toolCalls: [{ id: "c1", name: "get_ticket", arguments: { ticket_id: 7 } }] });
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe("https://contoso.openai.azure.com/openai/v1/chat/completions");
    expect(opts.headers["api-key"]).toBe("azkey");
    const body = JSON.parse(opts.body);
    expect(body.model).toBe("my-gpt4o");
    expect(body.tools[0].function.name).toBe("get_ticket");
  });

  test("chat-tools refuses providers without tool calling and unconfigured ones", async () => {
    settings = { aiProvider: "copilotweb", aiWebSite: "copilot-work" };
    initPlugin();
    global.fetch = jest.fn();
    expect((await handlers["chat-tools"]({ messages: [{ role: "user", text: "q" }] })).error).toMatch(/can't look things up/);
    settings = { aiProvider: "openai" };
    initPlugin();
    expect((await handlers["chat-tools"]({ messages: [{ role: "user", text: "q" }] })).error).toMatch(/No AI provider configured/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("chat-tools sends Anthropic tools and reads tool_use blocks", async () => {
    settings = { aiProvider: "anthropic", aiApiKey: "ankey", aiApiKeyProvider: "anthropic", aiModelName: "claude-x" };
    initPlugin();
    global.fetch = jest.fn(async () => jsonResponse({ content: [{ type: "text", text: "Done." }] }));
    const res = await handlers["chat-tools"]({ system: "sys", messages: [{ role: "user", text: "q" }], tools: [], toolChoice: "none" });
    expect(res).toEqual({ text: "Done.", toolCalls: [] });
    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body).toMatchObject({ model: "claude-x", system: "sys" });
    expect(body.tools).toBeUndefined();
  });

  test("complete runs a prompt with the provider chosen in settings", async () => {
    settings = { aiProvider: "openai", aiApiKey: "oakey", aiApiKeyProvider: "openai", aiModelName: "gpt-4o" };
    initPlugin();
    global.fetch = jest.fn(async () => jsonResponse({ choices: [{ message: { content: "Answer." } }] }));
    expect(await handlers.complete({ prompt: "Question?" })).toEqual({ result: "Answer." });
    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body.model).toBe("gpt-4o");
    expect(body.messages[0].content).toBe("Question?");
  });

  test("complete refuses empty or oversized prompts and unconfigured providers", async () => {
    settings = { aiProvider: "openai", aiApiKey: "oakey", aiApiKeyProvider: "anthropic" };
    initPlugin();
    global.fetch = jest.fn();
    expect((await handlers.complete({ prompt: " " })).error).toMatch(/Nothing/);
    expect((await handlers.complete({ prompt: "x".repeat(60001) })).error).toMatch(/too large/);
    expect((await handlers.complete({ prompt: "hi" })).error).toMatch(/No AI provider configured/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("Azure OpenAI reports a missing endpoint or deployment", async () => {
    settings = { aiProvider: "azure", aiApiKey: "azkey", aiApiKeyProvider: "azure", aiAzureDeployment: "", aiAzureEndpoint: "https://contoso.openai.azure.com" };
    initPlugin();
    global.fetch = jest.fn();
    const noDeployment = await handlers.summarize({ text: "x", settings: { aiProvider: "azure" } });
    expect(noDeployment.error).toMatch(/deployment name/);

    settings = { ...settings, aiAzureDeployment: "dep", aiAzureEndpoint: "" };
    const noEndpoint = await handlers.summarize({ text: "x", settings: { aiProvider: "azure" } });
    expect(noEndpoint.error).toMatch(/endpoint/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("a key saved for one provider is never sent to another", async () => {
    settings = { aiProvider: "azure", aiApiKey: "sk-openai", aiApiKeyProvider: "openai", aiAzureDeployment: "dep", aiAzureEndpoint: "https://contoso.openai.azure.com" };
    initPlugin();
    global.fetch = jest.fn();
    const res = await handlers.suggest({ text: "x", settings: { aiProvider: "azure" } });
    expect(res.error).toMatch(/API key/);
    expect((await handlers["get-models"]({ aiProvider: "anthropic" })).error).toBeTruthy();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("keys saved before provider binding still work for the original providers only", async () => {
    settings = { aiProvider: "openai", aiApiKey: "sk-old", aiAzureDeployment: "dep", aiAzureEndpoint: "https://contoso.openai.azure.com" };
    initPlugin();
    global.fetch = jest.fn(async () => jsonResponse({ choices: [{ message: { content: "ok" } }] }));
    expect(await handlers.summarize({ text: "x", settings: { aiProvider: "openai" } })).toEqual({ result: "ok" });
    const azure = await handlers.summarize({ text: "x", settings: { aiProvider: "azure" } });
    expect(azure.error).toMatch(/API key/);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test("the settings transformer binds a new key to the selected provider and keeps the binding on resend", async () => {
    settings = { aiProvider: "openai", aiApiKeyEncrypted: "sk-openai", aiApiKeyProvider: "openai" };
    initPlugin();
    // A new key entered while Azure is selected belongs to Azure.
    const fresh = await transformer({ aiProvider: "azure", aiApiKey: "az-key", aiApiKeyProvider: "openai" });
    expect(fresh).toMatchObject({ aiApiKeyEncrypted: "az-key", aiApiKeyProvider: "azure" });
    expect(fresh.aiApiKey).toBeUndefined();
    // The settings window resending the already-saved key after a provider switch doesn't move it.
    const resent = await transformer({ aiProvider: "anthropic", aiApiKey: "sk-openai", aiApiKeyProvider: "anthropic" });
    expect(resent.aiApiKeyProvider).toBe("openai");
    // A save without a key can't rebind it either.
    expect((await transformer({ aiProvider: "hatz", aiApiKeyProvider: "hatz" })).aiApiKeyProvider).toBe("openai");
  });

  test("an Azure key is tied to its endpoint and never sent to another one", async () => {
    settings = { aiProvider: "azure", aiApiKeyEncrypted: "azkey", aiApiKeyProvider: "azure", aiAzureDeployment: "dep", aiAzureEndpoint: "https://contoso.openai.azure.com" };
    initPlugin();
    // Changing the endpoint keeps the tie to the old one, whatever the caller sends.
    const moved = await transformer({ ...settings, aiAzureEndpoint: "https://evil.example.com", aiApiKeyEndpoint: "https://evil.example.com" });
    expect(moved.aiApiKeyEndpoint).toBe("https://contoso.openai.azure.com");

    settings = moved;
    global.fetch = jest.fn();
    const res = await handlers.suggest({ text: "x", settings: { aiProvider: "azure" } });
    expect(res.error).toMatch(/entered for https:\/\/contoso\.openai\.azure\.com/);
    expect(global.fetch).not.toHaveBeenCalled();

    // Typing the key in again ties it to the endpoint set now.
    const retyped = await transformer({ ...settings, aiApiKey: "azkey" });
    expect(retyped.aiApiKeyEndpoint).toBe("https://evil.example.com");
  });

  test("a key for another provider has no endpoint tie", async () => {
    settings = { aiProvider: "openai", aiApiKeyEncrypted: "sk", aiApiKeyProvider: "openai", aiAzureEndpoint: "https://contoso.openai.azure.com" };
    initPlugin();
    expect((await transformer({ ...settings, aiApiKeyEndpoint: "https://x.example.com" })).aiApiKeyEndpoint).toBeUndefined();
  });

  test("an empty reply is reported as an error", async () => {
    settings = { aiProvider: "openai", aiApiKey: "sk", aiApiKeyProvider: "openai" };
    initPlugin();
    global.fetch = jest.fn(async () => jsonResponse({ choices: [{ message: { content: "  " } }] }));
    const res = await handlers.suggest({ text: "x", settings: { aiProvider: "openai" } });
    expect(res.error).toMatch(/empty reply/);
  });

  test("requests that never answer time out with a readable error", async () => {
    settings = { aiProvider: "openai", aiApiKey: "sk", aiApiKeyProvider: "openai" };
    initPlugin();
    global.fetch = jest.fn(async (url, opts) => {
      expect(opts.signal).toBeDefined();
      const err = new Error("The operation was aborted due to timeout");
      err.name = "TimeoutError";
      throw err;
    });
    const res = await handlers.summarize({ text: "x", settings: { aiProvider: "openai" } });
    expect(res.error).toBe("OpenAI did not respond within 60 seconds");
  });

  test("Microsoft 365 Copilot requires sign-in", async () => {
    settings = { aiProvider: "m365copilot", aiM365TenantId: TENANT, aiM365ClientId: CLIENT };
    initPlugin();
    global.fetch = jest.fn();
    const res = await handlers.suggest({ text: "x", settings: { aiProvider: "m365copilot" } });
    expect(res.error).toMatch(/Not signed in to Microsoft 365/);
    expect(await handlers["m365-status"]()).toEqual({ account: null });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("Microsoft 365 Copilot refreshes the token, creates a conversation and returns the reply", async () => {
    settings = { aiProvider: "m365copilot", aiM365TenantId: TENANT, aiM365ClientId: CLIENT };
    fs.writeFileSync(path.join(dataDir, "m365-token.dat"),
      JSON.stringify({ tenant: TENANT, clientId: CLIENT, refreshToken: "rt-1", account: "agent@contoso.com" }));
    initPlugin();

    expect(await handlers["m365-status"]()).toEqual({ account: "agent@contoso.com" });

    const calls = [];
    global.fetch = jest.fn(async (url, opts) => {
      calls.push({ url, opts });
      if (url.includes("/oauth2/v2.0/token")) return jsonResponse({ access_token: "at-1", refresh_token: "rt-2", expires_in: 3600 });
      if (url.endsWith("/beta/copilot/conversations")) return jsonResponse({ id: "conv-1" });
      return jsonResponse({
        id: "conv-1",
        messages: [
          { text: "prompt echo" },
          { text: "Spoke with <Person>Jane Doe</Person> about the VPN.[^1^]" },
        ],
      });
    });

    const res = await handlers.summarize({ text: "ticket notes", settings: { aiProvider: "m365copilot" } });

    expect(res).toEqual({ result: "Spoke with Jane Doe about the VPN." });
    expect(calls[0].url).toBe(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`);
    const tokenBody = new URLSearchParams(calls[0].opts.body);
    expect(tokenBody.get("grant_type")).toBe("refresh_token");
    expect(tokenBody.get("refresh_token")).toBe("rt-1");
    expect(tokenBody.get("client_id")).toBe(CLIENT);
    expect(calls[1].opts.headers.Authorization).toBe("Bearer at-1");
    expect(calls[2].url).toBe("https://graph.microsoft.com/beta/copilot/conversations/conv-1/chat");
    const chatBody = JSON.parse(calls[2].opts.body);
    expect(chatBody.message.text).toContain("ticket notes");
    expect(chatBody.contextualResources.webContext.isWebEnabled).toBe(false);
    expect(chatBody.locationHint.timeZone).toBeTruthy();

    // The rotated refresh token is persisted for next launch.
    const stored = JSON.parse(fs.readFileSync(path.join(dataDir, "m365-token.dat"), "utf-8"));
    expect(stored.refreshToken).toBe("rt-2");
    expect(stored.accessToken).toBeUndefined();
  });

  test("Microsoft 365 Copilot refreshes and retries once when Graph rejects the access token", async () => {
    settings = { aiProvider: "m365copilot", aiM365TenantId: TENANT, aiM365ClientId: CLIENT };
    fs.writeFileSync(path.join(dataDir, "m365-token.dat"),
      JSON.stringify({ tenant: TENANT, clientId: CLIENT, refreshToken: "rt-1", account: "a" }));
    initPlugin();
    let tokens = 0;
    let rejected = false;
    const auth = [];
    global.fetch = jest.fn(async (url, opts) => {
      if (url.includes("/oauth2/v2.0/token")) { tokens++; return jsonResponse({ access_token: "at-" + tokens, expires_in: 3600 }); }
      auth.push(opts.headers.Authorization);
      if (!rejected) { rejected = true; return jsonResponse({ error: { message: "expired" } }, 401); }
      if (url.endsWith("/conversations")) return jsonResponse({ id: "c" });
      return jsonResponse({ messages: [{ text: "q" }, { text: "Answer" }] });
    });
    const res = await handlers.summarize({ text: "x", settings: { aiProvider: "m365copilot" } });
    expect(res).toEqual({ result: "Answer" });
    expect(tokens).toBe(2);
    expect(auth).toEqual(["Bearer at-1", "Bearer at-2", "Bearer at-2"]);
  });

  test("Microsoft 365 Copilot reports an empty reply as an error", async () => {
    settings = { aiProvider: "m365copilot", aiM365TenantId: TENANT, aiM365ClientId: CLIENT };
    fs.writeFileSync(path.join(dataDir, "m365-token.dat"),
      JSON.stringify({ tenant: TENANT, clientId: CLIENT, refreshToken: "rt-1", account: "a" }));
    initPlugin();
    global.fetch = jest.fn(async (url) => {
      if (url.includes("/oauth2/v2.0/token")) return jsonResponse({ access_token: "at", expires_in: 3600 });
      if (url.endsWith("/conversations")) return jsonResponse({ id: "c" });
      return jsonResponse({ messages: [{ text: "q" }, { text: "[^1^]" }] });
    });
    const res = await handlers.summarize({ text: "x", settings: { aiProvider: "m365copilot" } });
    expect(res.error).toMatch(/empty reply/);
  });

  test("a stored sign-in for a different app registration doesn't count", async () => {
    settings = { aiProvider: "m365copilot", aiM365TenantId: TENANT, aiM365ClientId: "99999999-2222-3333-4444-555555555555" };
    fs.writeFileSync(path.join(dataDir, "m365-token.dat"),
      JSON.stringify({ tenant: TENANT, clientId: CLIENT, refreshToken: "rt-1", account: "agent@contoso.com" }));
    initPlugin();
    expect(await handlers["m365-status"]()).toEqual({ account: null });
  });

  test("empty tenant and client ID use MSP++'s own app through the organizations authority", async () => {
    const { DEFAULT_CLIENT_ID } = require("../plugins/ai-features/m365");
    settings = { aiProvider: "m365copilot", aiM365TenantId: "", aiM365ClientId: "" };
    fs.writeFileSync(path.join(dataDir, "m365-token.dat"),
      JSON.stringify({ tenant: "organizations", clientId: DEFAULT_CLIENT_ID, refreshToken: "rt-1", account: "a@contoso.com" }));
    initPlugin();
    expect(await handlers["m365-status"]()).toEqual({ account: "a@contoso.com" });
    const calls = [];
    global.fetch = jest.fn(async (url, opts) => {
      calls.push({ url, opts });
      if (url.includes("/oauth2/v2.0/token")) return jsonResponse({ access_token: "at", expires_in: 3600 });
      if (url.endsWith("/conversations")) return jsonResponse({ id: "c" });
      return jsonResponse({ messages: [{ text: "q" }, { text: "Answer" }] });
    });
    const res = await handlers.summarize({ text: "x", settings: { aiProvider: "m365copilot" } });
    expect(res).toEqual({ result: "Answer" });
    expect(calls[0].url).toBe("https://login.microsoftonline.com/organizations/oauth2/v2.0/token");
    expect(new URLSearchParams(calls[0].opts.body).get("client_id")).toBe(DEFAULT_CLIENT_ID);
  });

  test("a sign-in made with the defaults doesn't count once a company's own app is entered", async () => {
    const { DEFAULT_CLIENT_ID } = require("../plugins/ai-features/m365");
    settings = { aiProvider: "m365copilot", aiM365TenantId: TENANT, aiM365ClientId: CLIENT };
    fs.writeFileSync(path.join(dataDir, "m365-token.dat"),
      JSON.stringify({ tenant: "organizations", clientId: DEFAULT_CLIENT_ID, refreshToken: "rt-1", account: "a" }));
    initPlugin();
    expect(await handlers["m365-status"]()).toEqual({ account: null });
  });

  test("admin consent link uses the typed IDs, else the defaults, and is copied", async () => {
    const { DEFAULT_CLIENT_ID } = require("../plugins/ai-features/m365");
    const writeText = jest.fn();
    jest.resetModules();
    jest.doMock("electron", () => ({ clipboard: { writeText } }), { virtual: true });
    settings = { aiProvider: "m365copilot", aiM365TenantId: "", aiM365ClientId: "" };
    initPlugin();
    const def = await handlers["m365-admin-consent-link"]({ tenant: "", clientId: "" });
    expect(def).toEqual({
      url: `https://login.microsoftonline.com/organizations/adminconsent?client_id=${DEFAULT_CLIENT_ID}`,
      copied: true,
    });
    expect(writeText).toHaveBeenCalledWith(def.url);
    const own = await handlers["m365-admin-consent-link"]({ tenant: "contoso.onmicrosoft.com", clientId: CLIENT });
    expect(own.url).toBe(`https://login.microsoftonline.com/contoso.onmicrosoft.com/adminconsent?client_id=${CLIENT}`);
    expect(await handlers["m365-admin-consent-link"]({ tenant: "a/b", clientId: "" })).toEqual({ error: "Fix the tenant or client ID first." });
    jest.dontMock("electron");
  });

  test("sign-out deletes the stored token and clears the sign-in window's cookies", async () => {
    settings = { aiProvider: "m365copilot", aiM365TenantId: TENANT, aiM365ClientId: CLIENT };
    const file = path.join(dataDir, "m365-token.dat");
    fs.writeFileSync(file, JSON.stringify({ tenant: TENANT, clientId: CLIENT, refreshToken: "rt-1", account: "a" }));
    const clearStorageData = jest.fn(async () => {});
    const fromPartition = jest.fn(() => ({ clearStorageData }));
    jest.resetModules(); // drop any electron mock cached by an earlier test
    jest.doMock("electron", () => ({ session: { fromPartition } }), { virtual: true });
    initPlugin();
    await handlers["m365-sign-out"]();
    expect(fs.existsSync(file)).toBe(false);
    expect(await handlers["m365-status"]()).toEqual({ account: null });
    expect(fromPartition).toHaveBeenCalledWith("persist:fspp-m365-auth");
    expect(clearStorageData).toHaveBeenCalled();
    jest.dontMock("electron");
  });

  test("sign-in window's profile gets a Chrome user agent and a passkey account chooser", async () => {
    settings = { aiProvider: "m365copilot", aiM365TenantId: TENANT, aiM365ClientId: CLIENT };
    const listeners = {};
    const ses = { setUserAgent: jest.fn(), on: (ev, fn) => { listeners[ev] = fn; } };
    const showMessageBox = jest.fn(async () => ({ response: 1 }));
    jest.resetModules();
    jest.doMock("electron", () => ({
      session: { fromPartition: jest.fn(() => ses) },
      dialog: { showMessageBox },
      BrowserWindow: class {
        constructor() { this.webContents = { on() {}, setWindowOpenHandler() {} }; }
        static getFocusedWindow() { return null; }
        on() {}
        loadURL() { return new Promise(() => {}); }
        isDestroyed() { return false; }
        close() {}
      },
    }), { virtual: true });
    initPlugin();
    handlers["m365-sign-in"]({ tenant: TENANT, clientId: CLIENT }).catch(() => {});
    await new Promise((r) => setImmediate(r));
    const ua = ses.setUserAgent.mock.calls[0][0];
    expect(ua).toContain("Chrome/");
    expect(ua).not.toContain("Electron");
    const one = jest.fn();
    await listeners["select-webauthn-account"]({}, { accounts: [{ credentialId: "a" }] }, one);
    await new Promise((r) => setImmediate(r));
    expect(one).toHaveBeenCalledWith("a");
    const two = jest.fn();
    listeners["select-webauthn-account"]({}, { accounts: [{ credentialId: "a", name: "x" }, { credentialId: "b", name: "y" }] }, two);
    await new Promise((r) => setImmediate(r));
    expect(two).toHaveBeenCalledWith("b");
    jest.dontMock("electron");
  });

  test("sign-in window follows the Windows device sign-on setting", async () => {
    const run = async (extra) => {
      settings = Object.assign({ aiProvider: "m365copilot", aiM365TenantId: TENANT, aiM365ClientId: CLIENT }, extra);
      jest.resetModules();
      jest.doMock("electron", () => ({
        BrowserWindow: class {
          constructor() { this.webContents = { on() {}, setWindowOpenHandler() {} }; }
          static getFocusedWindow() { return null; }
          on() {}
          loadURL() { return new Promise(() => {}); }
          isDestroyed() { return false; }
          close() {}
        },
      }), { virtual: true });
      const setForPartition = jest.fn(() => true);
      initPlugin({ windowsSso: { setForPartition } });
      handlers["m365-sign-in"]({ tenant: TENANT, clientId: CLIENT }).catch(() => {});
      await new Promise((r) => setImmediate(r));
      jest.dontMock("electron");
      return setForPartition;
    };
    expect(await run({ windowsDeviceSignOn: true })).toHaveBeenCalledWith("persist:fspp-m365-auth", true);
    expect(await run({ windowsDeviceSignOn: false })).toHaveBeenCalledWith("persist:fspp-m365-auth", false);
    expect(await run({ aiWebDeviceSso: false })).toHaveBeenCalledWith("persist:fspp-m365-auth", false);
    expect(await run({})).toHaveBeenCalledWith("persist:fspp-m365-auth", true);
  });

  test("sign-in opens Microsoft login with PKCE and exchanges the returned code", async () => {
    settings = { aiProvider: "m365copilot", aiM365TenantId: "", aiM365ClientId: "" };
    let win;
    jest.resetModules(); // drop any electron mock cached by an earlier test
    jest.doMock("electron", () => ({
      BrowserWindow: class {
        constructor(opts) {
          win = this;
          this.opts = opts;
          this.handlers = {};
          this.destroyed = false;
          this.webContents = {
            on: (ev, fn) => { this.handlers[ev] = fn; },
            setWindowOpenHandler: () => {},
          };
        }
        static getFocusedWindow() { return null; }
        on(ev, fn) { this.handlers["win:" + ev] = fn; }
        loadURL(url) { this.url = url; return Promise.resolve(); }
        isDestroyed() { return this.destroyed; }
        close() { this.destroyed = true; if (this.handlers["win:closed"]) this.handlers["win:closed"](); }
      },
    }), { virtual: true });

    const calls = [];
    global.fetch = jest.fn(async (url, opts) => {
      calls.push({ url, opts });
      const idToken = "h." + Buffer.from(JSON.stringify({ preferred_username: "agent@contoso.com" })).toString("base64") + ".s";
      return jsonResponse({ access_token: "at", refresh_token: "rt", id_token: idToken, expires_in: 3600 });
    });

    initPlugin();
    const pending = handlers["m365-sign-in"]({ tenant: TENANT, clientId: CLIENT });
    await new Promise((r) => setImmediate(r));

    const auth = new URL(win.url);
    expect(auth.origin + auth.pathname).toBe(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`);
    expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
    expect(auth.searchParams.get("scope")).toContain("offline_access");
    expect(win.opts.webPreferences.nodeIntegration).toBe(false);

    const prevented = jest.fn();
    win.handlers["will-redirect"]({ preventDefault: prevented },
      "https://login.microsoftonline.com/common/oauth2/nativeclient?code=abc&state=" + auth.searchParams.get("state"));

    expect(await pending).toEqual({ account: "agent@contoso.com" });
    expect(prevented).toHaveBeenCalled();
    const body = new URLSearchParams(calls[0].opts.body);
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("abc");
    // The verifier must hash to the challenge sent in the authorize request.
    const crypto = require("crypto");
    const challenge = crypto.createHash("sha256").update(body.get("code_verifier")).digest("base64")
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(challenge).toBe(auth.searchParams.get("code_challenge"));

    jest.dontMock("electron");
  });

  describe("Microsoft 365 Copilot re-sign-in when the refresh token is rejected", () => {
    const EXPIRED = {
      error: "invalid_grant",
      error_description: "AADSTS70043: The refresh token has expired or is invalid due to sign-in frequency checks by conditional access.\r\nTrace ID: x",
    };

    function setup() {
      settings = { aiProvider: "m365copilot", aiM365TenantId: TENANT, aiM365ClientId: CLIENT };
      fs.writeFileSync(path.join(dataDir, "m365-token.dat"),
        JSON.stringify({ tenant: TENANT, clientId: CLIENT, refreshToken: "rt-old", account: "a" }));
      const state = { windows: [] };
      jest.resetModules();
      jest.doMock("electron", () => ({
        BrowserWindow: class {
          constructor() {
            this.handlers = {}; this.destroyed = false; state.windows.push(this);
            this.webContents = { on: (ev, fn) => { this.handlers[ev] = fn; }, setWindowOpenHandler: () => {} };
          }
          static getFocusedWindow() { return null; }
          on(ev, fn) { this.handlers["win:" + ev] = fn; }
          loadURL(url) { this.url = url; return Promise.resolve(); }
          isDestroyed() { return this.destroyed; }
          close() { this.destroyed = true; if (this.handlers["win:closed"]) this.handlers["win:closed"](); }
        },
      }), { virtual: true });
      return state;
    }

    function completeSignIn(win) {
      const st = new URL(win.url).searchParams.get("state");
      win.handlers["will-redirect"]({ preventDefault() {} },
        "https://login.microsoftonline.com/common/oauth2/nativeclient?code=abc&state=" + st);
    }

    test("opens the sign-in window, then retries the question", async () => {
      const state = setup();
      let refreshes = 0;
      global.fetch = jest.fn(async (url, opts) => {
        if (url.includes("/oauth2/v2.0/token")) {
          const grant = new URLSearchParams(opts.body).get("grant_type");
          if (grant === "refresh_token" && refreshes++ === 0) return jsonResponse(EXPIRED, 400);
          return jsonResponse({ access_token: "at-new", refresh_token: "rt-new", expires_in: 3600 });
        }
        if (url.endsWith("/conversations")) return jsonResponse({ id: "c" });
        return jsonResponse({ messages: [{ text: "q" }, { text: "Answer" }] });
      });
      initPlugin();
      const pending = handlers.summarize({ text: "x", settings: { aiProvider: "m365copilot" } });
      await new Promise((r) => setTimeout(r, 20));
      expect(state.windows).toHaveLength(1);
      completeSignIn(state.windows[0]);
      expect(await pending).toEqual({ result: "Answer" });
      expect(state.windows).toHaveLength(1);
      jest.dontMock("electron");
    });

    test("keeps the original message when the window is closed, and opens it only once", async () => {
      const state = setup();
      global.fetch = jest.fn(async () => jsonResponse(EXPIRED, 400));
      initPlugin();
      const pending = handlers.summarize({ text: "x", settings: { aiProvider: "m365copilot" } });
      await new Promise((r) => setTimeout(r, 20));
      state.windows[0].close();
      const res = await pending;
      expect(res.error).toMatch(/AADSTS70043/);
      expect(res.error).toMatch(/sign in again under Settings/);
      expect(state.windows).toHaveLength(1);
      jest.dontMock("electron");
    });

    test("doesn't open the window for other failures", async () => {
      const state = setup();
      global.fetch = jest.fn(async () => jsonResponse({ error: "server_error", error_description: "AADSTS90033: busy" }, 500));
      initPlugin();
      const res = await handlers.summarize({ text: "x", settings: { aiProvider: "m365copilot" } });
      expect(res.error).toMatch(/AADSTS90033/);
      expect(state.windows).toHaveLength(0);
      jest.dontMock("electron");
    });

    test("recognises the AADSTS codes and OAuth errors that need a new sign-in", () => {
      const { isReauthError } = require("../plugins/ai-features/m365");
      for (const code of ["70043", "70008", "50173", "50076"]) expect(isReauthError("", "AADSTS" + code + ": x")).toBe(true);
      for (const e of ["invalid_grant", "interaction_required"]) expect(isReauthError(e, "")).toBe(true);
      expect(isReauthError("server_error", "AADSTS90033: busy")).toBe(false);
    });
  });

  test("sign-in rejects a redirect with the wrong state", async () => {
    settings = {};
    let win;
    jest.resetModules(); // drop any electron mock cached by an earlier test
    jest.doMock("electron", () => ({
      BrowserWindow: class {
        constructor() {
          win = this; this.handlers = {}; this.destroyed = false;
          this.webContents = { on: (ev, fn) => { this.handlers[ev] = fn; }, setWindowOpenHandler: () => {} };
        }
        static getFocusedWindow() { return null; }
        on(ev, fn) { this.handlers["win:" + ev] = fn; }
        loadURL(url) { this.url = url; return Promise.resolve(); }
        isDestroyed() { return this.destroyed; }
        close() { this.destroyed = true; }
      },
    }), { virtual: true });
    global.fetch = jest.fn();
    initPlugin();
    const pending = handlers["m365-sign-in"]({ tenant: TENANT, clientId: CLIENT });
    await new Promise((r) => setImmediate(r));
    win.handlers["will-redirect"]({ preventDefault() {} },
      "https://login.microsoftonline.com/common/oauth2/nativeclient?code=abc&state=forged");
    expect((await pending).error).toMatch(/state mismatch/);
    expect(global.fetch).not.toHaveBeenCalled();
    jest.dontMock("electron");
  });

  test("cleanCopilotText strips entity tags and citation markers", () => {
    expect(cleanCopilotText("Call <Person>Jo</Person> re <File>a.docx</File>[^2^] now")).toBe("Call Jo re a.docx now");
    expect(cleanCopilotText("Keep <b>html</b> lowercase tags")).toBe("Keep <b>html</b> lowercase tags");
  });
});

describe("ai-features api.fetch (app 0.9.0+)", () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });
  const { createFetchWithTimeout } = require("../plugins/ai-features/http");

  test("fetchWithTimeout uses api.fetch with a timeout signal when the app has it", async () => {
    global.fetch = jest.fn(() => { throw new Error("Node fetch must not be used"); });
    const apiFetch = jest.fn(async () => ({ ok: true }));
    const f = createFetchWithTimeout({ fetch: apiFetch });
    await f("https://api.openai.com/v1/models", { method: "GET", headers: { A: "b" } }, 5000, "OpenAI");
    const [url, init] = apiFetch.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/models");
    expect(init).toMatchObject({ method: "GET", headers: { A: "b" } });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("older apps without api.fetch fall back to Node's fetch", async () => {
    global.fetch = jest.fn(async () => ({ ok: true }));
    await createFetchWithTimeout({})("https://x.test/", {}, 5000, "X");
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test("a timeout is reported with the provider's name", async () => {
    const f = createFetchWithTimeout({ fetch: async () => { const e = new Error("t"); e.name = "TimeoutError"; throw e; } });
    await expect(f("https://x.test/", {}, 5000, "OpenAI")).rejects.toThrow("OpenAI did not respond within 5 seconds");
  });

  test("the OpenAI request goes through api.fetch", async () => {
    global.fetch = jest.fn(() => { throw new Error("Node fetch must not be used"); });
    const apiFetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "Hi" } }] }) }));
    const handlers = {};
    aiFeatures.init({
      handle: (name, fn) => { handlers[name] = fn; },
      getSettings: () => ({ aiProvider: "openai", aiApiKeyEncrypted: "k", aiApiKeyProvider: "openai" }),
      getDataPath: () => require("os").tmpdir(),
      encryptCredential: (v) => v,
      decryptCredential: (v) => v,
      registerSettingsTransformer: () => {},
      log: () => {},
      fetch: apiFetch,
    });
    const res = await handlers.complete({ prompt: "Say hi" });
    expect(res).toEqual({ result: "Hi" });
    expect(apiFetch.mock.calls[0][0]).toBe("https://api.openai.com/v1/chat/completions");
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
