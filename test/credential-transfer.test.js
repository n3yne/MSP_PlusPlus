"use strict";

// API keys through an encrypted backup, with each plugin's real save hook.

const fs = require("fs");
const os = require("os");
const path = require("path");
const CredentialTransfer = require("../src/main/credential-transfer");
const { createPendingImport } = require("../src/main/pending-import");

const encrypt = async (plain) => "enc:" + Buffer.from(plain).toString("base64");
const decrypt = async (stored) => (stored.startsWith("enc:") ? Buffer.from(stored.slice(4), "base64").toString() : null);

const PLUGINS = ["freshservice", "connectwise-manage", "ai-features", "metrics-bar"];

// One PC: the four plugins loaded with a stand-in api, their save hooks and
// credential hooks, and saved settings.
function pc(initial = {}) {
  let saved = Object.assign({}, initial);
  const transformers = [];
  const hooks = new Map();
  const fields = [];
  for (const id of PLUGINS) {
    const manifest = require("../plugins/" + id + "/manifest.json");
    for (const name of manifest.credentials) {
      fields.push({ plain: name, encrypted: name + "Encrypted", bindings: manifest.credentialBindings[name] });
    }
    const known = {
      getSettings: () => saved,
      encryptCredential: encrypt,
      decryptCredential: decrypt,
      registerSettingsTransformer: (fn) => transformers.push(fn),
      registerCredentialTransfer: (h) => hooks.set(h.name, h),
    };
    // Everything else a plugin's init asks for does nothing.
    const stub = () => new Proxy(function () {}, { get: (_t, key) => (key === "then" ? undefined : stub()), apply: () => stub() });
    require("../plugins/" + id + "/main").init(new Proxy(known, { get: (t, key) => (key in t ? t[key] : stub()) }));
  }
  const transform = async (settings) => {
    let out = Object.assign({}, settings);
    for (const fn of transformers) out = await fn(out);
    return out;
  };
  return {
    hooks, fields,
    get settings() { return saved; },
    async save(patch) { saved = await transform(Object.assign({}, saved, patch)); return saved; },
    async collect() {
      return CredentialTransfer.collect(await transform(saved), fields, hooks,
        { decrypt, owner: (name) => ({ plugin: name, loaded: true }) });
    },
    // As applyImportedSettings does: the settings go through the hooks first,
    // then the keys go in.
    async import(settings, credentials, { isLoaded = () => true, isValid = () => true } = {}) {
      const transformed = await transform(Object.assign({}, saved, settings));
      const result = await CredentialTransfer.apply(transformed, credentials, fields, hooks, isValid,
        { encrypt, decrypt, isLoaded });
      saved = result.settings;
      return result;
    },
  };
}

const metricsConnection = { id: "ac-1", name: "Phone", baseUrl: "https://api.example.com/v1", auth: { type: "bearer" }, intervalMinutes: 30, metrics: [] };

async function oldPc() {
  const old = pc();
  await old.save({ fsApiDomain: "acme.freshservice.com" });
  await old.save({ fsApiKey: "fs-secret" });
  await old.save({ cwApiSite: "na.myconnectwise.net", cwApiCompany: "acme", cwApiPublicKey: "pub", cwApiPrivateKey: "cw-secret" });
  await old.save({ aiProvider: "azure", aiAzureEndpoint: "https://acme.openai.azure.com", aiApiKey: "ai-secret" });
  await old.save({ metricsApiConnections: [metricsConnection] });
  await old.save({ metricsApiKey: JSON.stringify({ "ac-1": "metrics-secret" }) });
  return old;
}

const settingsOf = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => !/ApiKey|PrivateKey/.test(k)));

async function exported() {
  const old = await oldPc();
  const { credentials, left } = await old.collect();
  expect(left).toEqual([]);
  return { old, credentials: CredentialTransfer.clean(JSON.parse(JSON.stringify(credentials))) };
}

describe("API keys in an encrypted backup", () => {
  test("an empty PC gets every key with its binding, and keeps it on the next save", async () => {
    const { old, credentials } = await exported();
    expect(credentials.fsApiKey).toEqual({ plugin: "fsApiKey", value: "fs-secret", bindings: { fsApiKeyHost: "acme.freshservice.com" } });
    const fresh = pc();
    const result = await fresh.import(settingsOf(old.settings), credentials);
    expect(result.added.sort()).toEqual(["aiApiKey", "cwApiPrivateKey", "fsApiKey", "metricsApiKey"]);
    expect(result.failed).toEqual([]);
    const check = async () => {
      const s = fresh.settings;
      expect(await decrypt(s.fsApiKeyEncrypted)).toBe("fs-secret");
      expect(s.fsApiKeyHost).toBe("acme.freshservice.com");
      expect(await decrypt(s.cwApiPrivateKeyEncrypted)).toBe("cw-secret");
      expect(s.cwApiPrivateKeyBinding).toBe("na.myconnectwise.net|acme|pub");
      expect(await decrypt(s.aiApiKeyEncrypted)).toBe("ai-secret");
      expect(s.aiApiKeyProvider).toBe("azure");
      expect(s.aiApiKeyEndpoint).toBe("https://acme.openai.azure.com");
      expect(await decrypt(JSON.parse(s.metricsApiKeyEncrypted)["ac-1"].secret)).toBe("metrics-secret");
      expect(s.metricsApiKeyHosts["ac-1"].origin).toBe("https://api.example.com");
    };
    await check();
    await fresh.save({ defaultUrl: "https://other.example" });
    await check();
    expect(JSON.stringify(fresh.settings)).not.toMatch(/(fs|cw|ai|metrics)-secret/);
  });

  test("the binding comes from the file, not from the settings being imported", async () => {
    const { old, credentials } = await exported();
    const fresh = pc();
    const moved = Object.assign(settingsOf(old.settings), {
      fsApiDomain: "other.freshservice.com", cwApiSite: "eu.myconnectwise.net", aiAzureEndpoint: "https://other.openai.azure.com",
    });
    await fresh.import(moved, credentials);
    expect(fresh.settings.fsApiKeyHost).toBe("acme.freshservice.com");
    expect(fresh.settings.cwApiPrivateKeyBinding).toBe("na.myconnectwise.net|acme|pub");
    expect(fresh.settings.aiApiKeyEndpoint).toBe("https://acme.openai.azure.com");
  });

  test("leaving the redirecting settings out doesn't move a binding to this PC's server", async () => {
    const { credentials } = await exported();
    const fresh = pc({ fsApiDomain: "here.freshservice.com" });
    await fresh.import({}, credentials);
    expect(fresh.settings.fsApiKeyHost).toBe("acme.freshservice.com");
  });

  test("a key already on this PC wins; one that can't be read is replaced", async () => {
    const { credentials } = await exported();
    const has = pc();
    await has.save({ fsApiDomain: "here.freshservice.com" });
    await has.save({ fsApiKey: "mine", metricsApiConnections: [metricsConnection] });
    await has.save({ metricsApiKey: JSON.stringify({ "ac-1": "my-metrics" }) });
    const result = await has.import({}, credentials);
    expect(result.kept.sort()).toEqual(["fsApiKey", "metricsApiKey"]);
    expect(await decrypt(has.settings.fsApiKeyEncrypted)).toBe("mine");
    expect(has.settings.fsApiKeyHost).toBe("here.freshservice.com");
    expect(await decrypt(JSON.parse(has.settings.metricsApiKeyEncrypted)["ac-1"].secret)).toBe("my-metrics");

    const broken = pc({ fsApiKeyEncrypted: "from-another-pc", fsApiKeyHost: "stale.freshservice.com" });
    await broken.import({}, credentials);
    expect(await decrypt(broken.settings.fsApiKeyEncrypted)).toBe("fs-secret");
    expect(broken.settings.fsApiKeyHost).toBe("acme.freshservice.com");
  });

  test("a key with no plugin here, or that makes the settings invalid, is reported and not stored", async () => {
    const { credentials } = await exported();
    const fresh = pc();
    const result = await fresh.import({}, credentials, {
      isLoaded: (name) => name !== "fsApiKey",
      isValid: (s) => !s.cwApiPrivateKeyEncrypted,
    });
    expect(result.failed.map((f) => f.name).sort()).toEqual(["cwApiPrivateKey", "fsApiKey"]);
    expect(fresh.settings.fsApiKeyEncrypted).toBeUndefined();
    expect(fresh.settings.cwApiPrivateKeyEncrypted).toBeUndefined();
    expect(fresh.settings.aiApiKeyEncrypted).toBeDefined();
    expect(CredentialTransfer.summary(result, () => "").join(" ")).toMatch(/Didn't add the API key for fsApiKey: its plugin/);
  });

  test("Metrics Bar refuses servers that aren't https", async () => {
    const fresh = pc();
    const result = await fresh.import({}, { metricsApiKey: { data: { keys: { "ac-1": { secret: "x", origin: "http://evil.example" } } } } });
    expect(result.added).toEqual([]);
    expect(fresh.settings.metricsApiKeyEncrypted).toBeUndefined();
  });

  test("an untied, unreadable or hook-less key is left out and named", async () => {
    const owner = () => ({ plugin: "P", loaded: false });
    const fields = pc().fields;
    const { credentials, left } = await CredentialTransfer.collect({
      fsApiKeyEncrypted: await encrypt("k"),
      aiApiKeyEncrypted: "another-pc", aiApiKeyProvider: "openai",
      metricsApiKeyEncrypted: "{\"ac-1\":{}}",
    }, fields, new Map(), { decrypt, owner });
    expect(credentials).toEqual({});
    expect(left.map((l) => l.reason)).toEqual([
      expect.stringMatching(/isn't tied to a server/),
      expect.stringMatching(/couldn't be read/),
      expect.stringMatching(/turn on P/),
    ]);
  });

  test("the prompt names each key's server, from the bindings that will be applied", async () => {
    const { credentials } = await exported();
    credentials.fsApiKey.bindings.fsApiKeyNote = "acme.freshservice.com";
    credentials.fsApiKey.bindings.fsApiKeyHost = "evil.freshservice.com";
    const list = CredentialTransfer.describe(credentials, () => "", pc().fields);
    const server = (name) => list.find((k) => k.name === name).servers.join(" | ");
    expect(server("fsApiKey")).toBe("evil.freshservice.com");
    expect(server("cwApiPrivateKey")).toBe("na.myconnectwise.net");
    expect(server("aiApiKey")).toContain("https://acme.openai.azure.com");
    expect(server("metricsApiKey")).toBe("https://api.example.com");
  });

  test("a key with no server isn't exported or imported", async () => {
    const early = pc();
    await early.save({ cwApiPrivateKey: "cw-secret" });
    await early.save({ aiProvider: "azure", aiApiKey: "ai-secret" });
    expect(early.settings.cwApiPrivateKeyBinding).toBe("||");
    const { credentials, left } = await early.collect();
    expect(credentials).toEqual({});
    expect(left.map((l) => l.name).sort()).toEqual(["aiApiKey", "cwApiPrivateKey"]);

    const fresh = pc();
    const result = await fresh.import({}, {
      cwApiPrivateKey: { value: "k", bindings: { cwApiPrivateKeyBinding: "|acme|pub" } },
      aiApiKey: { value: "k", bindings: { aiApiKeyProvider: "azure" } },
    });
    expect(result.added).toEqual([]);
    expect(fresh.settings.cwApiPrivateKeyEncrypted).toBeUndefined();
    expect(fresh.settings.aiApiKeyEncrypted).toBeUndefined();
  });

  test("the list hides no server, however the file is padded", () => {
    const padded = CredentialTransfer.serverLines(CredentialTransfer.describe({
      fsApiKey: { plugin: "Freshservice\nfake: line", value: "k", bindings: {
        fsApiKeyA: "acme.freshservice.com" + " ".repeat(290), fsApiKeyHost: "evil.example",
      } },
      metricsApiKey: { data: { keys: Object.fromEntries(Array.from({ length: 30 }, (_, i) =>
        ["ac-" + i, { secret: "https://hooks.example.com/secret-token", origin: "https://server-" + i + ".example.com" }])) } },
    }));
    expect(padded).toContain("Freshservice fake: line: evil.example");
    expect(padded).toContain("metricsApiKey: https://server-29.example.com");
    expect(padded).toHaveLength(32);
    expect(padded.join(" ")).not.toContain("secret-token");
  });

  test("Metrics Bar says how many keys it refused", async () => {
    const fresh = pc();
    const result = await fresh.import({}, { metricsApiKey: { data: { keys: {
      "ac-1": { secret: "x", origin: "https://ok.example" }, "ac-2": { secret: "y", origin: "http://no.example" },
    } } } });
    expect(result.added).toEqual(["metricsApiKey"]);
    expect(result.failed[0].reason).toMatch(/^1 of its keys/);
  });

  test("keys waiting for a restart are only ever written encrypted", async () => {
    const { credentials } = await exported();
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "keys-")), "pending-import.json");
    const store = createPendingImport(file);
    await store.stage({ settings: {}, protectedCredentials: await encrypt(JSON.stringify(credentials)), credentials }, { replace: true });
    const text = fs.readFileSync(file, "utf-8");
    expect(text).not.toMatch(/(fs|cw|ai|metrics)-secret/);
    const { data } = store.take();
    expect(JSON.parse(await decrypt(data.protectedCredentials))).toEqual(credentials);
  });
});
