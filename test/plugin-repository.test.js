"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const Repository = require("../src/plugin-system/plugin-repository");
const PluginPackage = require("../src/plugin-system/plugin-package");
const { checkManifests } = require("../scripts/build-plugin-directory");
const { buildRepository, signRepository, newKey } = require("../scripts/build-plugin-repository");
const { planUploads } = require("../scripts/upload-plugin-packages");

const keys = Repository.generateKeyPair();
const index = (more = {}) => Object.assign({
  schema: 1,
  repository: { name: "Dev", homepage: "https://dev.example/", serial: 5 },
  plugins: [{ id: "x-a", version: "1.0.0" }],
}, more);
const file = (envelope) => Buffer.from(JSON.stringify(envelope));
const signed = (value = index()) => Repository.signIndex(value, keys.privateKey);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "mspp-repo-"));

describe("readEnvelope", () => {
  test("reads a good file", () => {
    const read = Repository.readEnvelope(file(signed()));
    expect(read.repository).toEqual({ name: "Dev", homepage: "https://dev.example/", serial: 5 });
    expect(read.index.plugins.map((p) => p.id)).toEqual(["x-a"]);
    expect(read.fingerprint).toBe(Repository.fingerprint(keys.publicKey));
    expect(read.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(read.skipped).toEqual([]);
  });

  test("refuses one changed byte, and another key", () => {
    const envelope = signed();
    const payload = Buffer.from(envelope.payload, "base64");
    payload[payload.indexOf("Dev")] ^= 1;
    expect(() => Repository.readEnvelope(file(Object.assign({}, envelope, { payload: payload.toString("base64") })))).toThrow(/signature/);
    const other = Repository.generateKeyPair().publicKey;
    expect(() => Repository.readEnvelope(file(Object.assign({}, envelope, { publicKey: other })))).toThrow(/signature/);
  });

  test("refuses a key that isn't Ed25519", () => {
    const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const publicKey = rsa.publicKey.export({ format: "der", type: "spki" }).toString("base64");
    expect(() => Repository.readEnvelope(file(Object.assign(signed(), { publicKey })))).toThrow(/Ed25519/);
    const privateKey = rsa.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
    expect(() => Repository.signIndex(index(), privateKey)).toThrow(/Ed25519/);
  });

  test("refuses an oversized file, bad base64 and other formats", () => {
    expect(() => Repository.readEnvelope(Buffer.alloc(Repository.MAX_REPOSITORY_BYTES + 1))).toThrow(/too large/);
    for (const field of ["publicKey", "signature", "payload"]) {
      expect(() => Repository.readEnvelope(file(Object.assign(signed(), { [field]: "not base64!" })))).toThrow(/damaged|public key/);
    }
    expect(() => Repository.readEnvelope(file(Object.assign(signed(), { format: 2 })))).toThrow(/format/);
    expect(() => Repository.readEnvelope(Buffer.from("nope"))).toThrow(/JSON/);
  });

  test("wants a name and a serial", () => {
    expect(() => Repository.readEnvelope(file(signed(index({ repository: { serial: 1 } }))))).toThrow(/name/);
    expect(() => Repository.readEnvelope(file(signed(index({ repository: { name: "D", serial: 1.5 } }))))).toThrow(/serial/);
    const read = Repository.readEnvelope(file(signed(index({ repository: { name: "D", serial: 1, homepage: "javascript:alert(1)" } }))));
    expect(read.repository.homepage).toBe("");
  });

  test("refuses too many entries before looking at them, and a padded key", () => {
    const plugins = Array.from({ length: Repository.MAX_PLUGINS + 1 }, (_, i) => ({ id: "x-p" + i }));
    expect(() => Repository.readEnvelope(file(signed(index({ plugins }))))).toThrow(/more than 500/);
    const padded = Buffer.concat([Buffer.from(keys.publicKey, "base64"), Buffer.from([0, 0, 0])]).toString("base64");
    expect(() => Repository.readEnvelope(file(Object.assign(signed(), { publicKey: padded })))).toThrow(/public key/);
  });

  test("skips a bad id, and keeps the name to one plain line", () => {
    const read = Repository.readEnvelope(file(signed(index({
      repository: { name: "A\n\u202eB", serial: 1 }, plugins: [{ id: { toString: 1 } }],
    }))));
    expect(read.repository.name).toBe("A B");
    expect(read.skipped).toHaveLength(1);
  });

  test("drops ids without x-, and whatever needs a plugin that isn't there", () => {
    const read = Repository.readEnvelope(file(signed(index({ plugins: [
      { id: "freshservice" },
      { id: "x-a", requires: ["freshservice"], minPluginVersions: { "work-queue": "1.0.0" } },
      { id: "x-b", requires: ["x-gone"] },
      { id: "x-c", minPluginVersions: { "x-b": "1.0.0" } },
      null,
    ] }))));
    expect(read.index.plugins.map((p) => p.id)).toEqual(["x-a"]);
    expect(read.skipped).toHaveLength(4);
  });
});

test("MSP++'s own plugins can't use the x- prefix", () => {
  const manifest = { id: "x-mine" };
  expect(checkManifests([{ folder: "x-mine", manifest, distribution: "bundled" }]).join()).toMatch(/kept for other developers/);
});

describe("buildRepository", () => {
  function source(plugins) {
    const root = tmp();
    fs.writeFileSync(path.join(root, "repository-info.json"), JSON.stringify({ name: "Dev" }));
    for (const [id, more] of Object.entries(plugins)) {
      const dir = path.join(root, "plugins", id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(Object.assign(
        { id, name: id, description: "d", category: "Tools", version: "1.0.0", changelog: "First." }, more)));
    }
    return root;
  }
  const build = (root, more = {}) => {
    const outDir = more.outDir || path.join(root, "out");
    buildRepository({ source: root, outDir });
    return signRepository(Object.assign({ outDir, privateKey: keys.privateKey, now: 1000000 }, more));
  };
  const output = (root) => fs.readFileSync(path.join(root, "out", "repository.json"));

  test("writes packages and a file readEnvelope reads back", () => {
    const root = source({ "x-a": { requires: ["freshservice"], minPluginVersions: { freshservice: "99.0.0" } } });
    expect(build(root)).toMatchObject({ serial: 1000, keyChanged: false });
    const read = Repository.readEnvelope(output(root));
    expect(read.index.plugins).toHaveLength(1);
    const entry = read.index.plugins[0];
    const buf = fs.readFileSync(path.join(root, "out", entry.url));
    expect(crypto.createHash("sha256").update(buf).digest("hex")).toBe(entry.sha256);
    expect(PluginPackage.readPackage(buf).manifest.id).toBe("x-a");
    expect(fs.readdirSync(path.join(root, "out")).sort()).toEqual(["index.json", "repository.json", "x-a-1.0.0.mspplugin"]);
    expect(output(root).toString()).not.toContain(keys.privateKey);
  });

  test("refuses an id without x-, and needing something that isn't anywhere", () => {
    expect(() => build(source({ mine: {} }))).toThrow(/must start with "x-"/);
    expect(() => build(source({ "x-a": { requires: ["x-nope"] } }))).toThrow(/x-nope/);
    expect(() => build(source({ "x-a": { minPluginVersions: { nope: "1.0.0" } } }))).toThrow(/nope/);
  });

  test("checks the published file, and raises the serial above it", () => {
    const root = source({ "x-a": {} });
    build(root);
    const published = output(root);
    expect(build(root, { published }).serial).toBe(1001);
    const manifest = path.join(root, "plugins", "x-a", "manifest.json");
    const changed = Object.assign(JSON.parse(fs.readFileSync(manifest, "utf8")), { version: "1.0.1" });
    fs.writeFileSync(manifest, JSON.stringify(changed));
    expect(() => build(root, { published })).toThrow(/changelog/);
    fs.writeFileSync(manifest, JSON.stringify(Object.assign(changed, { changelog: "Fixed." })));
    const other = Repository.generateKeyPair().privateKey;
    expect(build(root, { published, privateKey: other }).keyChanged).toBe(true);
  });

  test("never empties a folder that holds something else", () => {
    const root = source({ "x-a": {} });
    expect(() => build(root, { outDir: root })).toThrow(/source folder/);
    expect(() => build(root, { outDir: path.join(root, "plugins", "x-a") })).toThrow(/inside its plugins/);
    const other = tmp();
    fs.writeFileSync(path.join(other, "keep.txt"), "x");
    expect(() => build(root, { outDir: other })).toThrow(/keep\.txt/);
    expect(fs.existsSync(path.join(other, "keep.txt"))).toBe(true);
    const keyFile = path.join(tmp(), "repository-key.txt");
    fs.writeFileSync(keyFile, "secret");
    expect(() => build(root, { outDir: keyFile })).toThrow(/output folder/);
    expect(fs.readFileSync(keyFile, "utf8")).toBe("secret");
    const folder = tmp();
    fs.mkdirSync(path.join(folder, "z.mspplugin"));
    fs.writeFileSync(path.join(folder, "z.mspplugin", "keep.txt"), "x");
    expect(() => build(root, { outDir: folder })).toThrow(/z\.mspplugin/);
    expect(fs.existsSync(path.join(folder, "z.mspplugin", "keep.txt"))).toBe(true);
  });

  test("refuses an empty id after x-, a long name, and a key left in a plugin", () => {
    expect(() => build(source({ "x-": {} }))).toThrow(/after "x-"/);
    const long = source({ "x-a": {} });
    fs.writeFileSync(path.join(long, "repository-info.json"), JSON.stringify({ name: "n".repeat(81) }));
    expect(() => build(long)).toThrow(/at most 80/);
    const leaky = source({ "x-a": {} });
    fs.writeFileSync(path.join(leaky, "plugins", "x-a", "repository-key.txt"), keys.privateKey + "\n");
    expect(() => build(leaky)).toThrow(/holds your private key/);
    expect(fs.existsSync(path.join(leaky, "out", "repository.json"))).toBe(false);
  });

  test("signs only what build made", () => {
    const root = source({ "x-a": {} });
    const outDir = path.join(root, "out");
    buildRepository({ source: root, outDir });
    fs.appendFileSync(path.join(outDir, "x-a-1.0.0.mspplugin"), "x");
    expect(() => signRepository({ outDir, privateKey: keys.privateKey })).toThrow(/doesn't match/);
  });

  test("signing never runs a plugin's code, and building doesn't need the key", () => {
    const ran = path.join(tmp(), "ran");
    const root = source({ "x-a": { main: "main.js", sensitiveSettings: { host: "Host" } } });
    fs.writeFileSync(path.join(root, "plugins", "x-a", "main.js"),
      `require("fs").appendFileSync(${JSON.stringify(ran)}, "x");\nmodule.exports = function () {};\n`);
    const script = path.join(__dirname, "..", "scripts", "build-plugin-repository.js");
    const out = path.join(root, "out");
    execFileSync(process.execPath, [script, "build", root, out]);
    expect(fs.readFileSync(ran, "utf8")).toBe("x");
    const log = execFileSync(process.execPath, [script, "sign", out, "--published", path.join(root, "nope.json")],
      { encoding: "utf8", env: Object.assign({}, process.env, { MSPP_REPOSITORY_KEY: keys.privateKey }) });
    expect(log).toMatch(/version checks are skipped/);
    expect(fs.readFileSync(ran, "utf8")).toBe("x");
  });

  test("--new-key writes a usable key once, and never prints it", () => {
    const root = source({ "x-a": {} });
    const keyFile = path.join(root, "key.txt");
    const script = path.join(__dirname, "..", "scripts", "build-plugin-repository.js");
    const log = execFileSync(process.execPath, [script, "--new-key", keyFile], { encoding: "utf8" });
    const key = fs.readFileSync(keyFile, "utf8").trim();
    expect(log).not.toContain(key);
    expect(() => newKey(keyFile)).toThrow();
    execFileSync(process.execPath, [script, "build", root, path.join(root, "out")]);
    const built = execFileSync(process.execPath, [script, "sign", path.join(root, "out")],
      { encoding: "utf8", env: Object.assign({}, process.env, { MSPP_REPOSITORY_KEY: key }) });
    expect(built).not.toContain(key);
    expect(Repository.readEnvelope(output(root)).repository.name).toBe("Dev");
  });
});

describe("the template", () => {
  const template = path.join(__dirname, "..", "docs", "plugin-repository-template");
  const yml = fs.readFileSync(path.join(template, ".github", "workflows", "publish.yml"), "utf8").replace(/\r\n/g, "\n");

  test("builds", () => {
    const out = tmp();
    buildRepository({ source: template, outDir: out });
    const result = signRepository({ outDir: out, privateKey: keys.privateKey });
    expect(result.plugins.map((p) => p.id)).toEqual(["x-example"]);
  });

  test("pins its actions and the MSP++ it takes the scripts from", () => {
    const uses = yml.match(/uses: \S+/g);
    expect(uses.length).toBeGreaterThan(0);
    for (const u of uses) expect(u).toMatch(/@[a-f0-9]{40}$/);
    expect(yml.match(/repository: n3yne\/MSP_PlusPlus\n {10}ref: v\d+\.\d+\.\d+\n/g)).toHaveLength(2);
    expect(yml.match(/secrets\.MSPP_REPOSITORY_KEY/g)).toHaveLength(1);
  });

  test("builds in a job without the key, and signs in one that runs no plugin code", () => {
    const [build, publish] = yml.slice(yml.indexOf("\n  build:")).split("\n  publish:");
    expect(build).not.toMatch(/secrets\.|contents: write/);
    expect(build).toMatch(/build-plugin-repository\.js build /);
    expect(publish).toMatch(/needs: build\n/);
    expect(publish).toMatch(/build-plugin-repository\.js sign /);
    expect(publish).not.toMatch(/repository\.js build |Checkout your plugins/);
  });

  test("uploads repository.json last, replacing only it", () => {
    expect(yml).toMatch(/upload-plugin-packages\.js dist-repository --index repository\.json/);
    const assets = [{ name: "repository.json", digest: "sha256:old" }];
    expect(planUploads([{ name: "repository.json", sha256: "new" }], assets, "repository.json").replace).toEqual(["repository.json"]);
  });
});
