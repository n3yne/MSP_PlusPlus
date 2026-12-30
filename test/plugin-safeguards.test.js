const fs = require("fs");
const os = require("os");
const path = require("path");
const pluginManager = require("../src/plugin-system/plugin-manager");
const { buildSettingsExport, parseSettingsExport, repositoryPluginLines, describeDataImport, sensitiveChanges } = require("../src/main/settings-transfer");
const { planPlugins, installable, enabledStates } = require("../src/main/setup-restore");
const SetupPicker = require("../src/shared/setup-picker");

describe("backups with a plugin from a repository", () => {
  const address = "https://example.test/repository.json";
  const installed = [{ id: "x-tool", name: "Tool", version: "1.0.0", source: "repository" }];
  const backup = () => {
    const out = buildSettingsExport({}, installed, [], "0.9.4", undefined, {},
      { repositories: { "x-tool": { name: "Someone's\nplugins", address } } });
    return parseSettingsExport(JSON.stringify(out), []).data;
  };

  test("records the repository's name and address", () => {
    expect(backup().pluginDetails["x-tool"].repository).toEqual({ name: "Someone's plugins", address });
  });

  test("the restore screen lists it and never installs it", () => {
    // Even if something with its id were offered.
    const plan = planPlugins(backup(), [{ id: "x-tool", name: "Other", version: "9.0.0", compatible: true }], []);
    expect(plan[0]).toMatchObject({ status: "repository", name: "Tool" });
    expect(installable(plan, ["x-tool"])).toEqual([]);
    expect(enabledStates(plan, [])).toEqual({});
    expect(SetupPicker.restoreChoices(plan)).toMatchObject({ entries: [], unavailable: [
      { name: "Tool", reason: "from another repository: add it in Settings first (" + address + ")" },
    ] });
  });

  test("Import Settings names it only when it isn't installed or waiting", () => {
    const { pluginDetails } = backup();
    const lines = (over) => repositoryPluginLines(pluginDetails, Object.assign({ installed: [], pending: [], added: [] }, over));
    expect(lines()).toEqual(["From another repository: add it in Settings first: Tool (" + address + ")."]);
    expect(lines({ added: [address + "?sig=abc"] })).toEqual(["From a repository you've added: install from Browse: Tool."]);
    expect(lines({ installed })).toEqual([]);
    expect(lines({ pending: ["x-tool"] })).toEqual([]);
  });

  test("where repositories are switched off, neither says to add one", () => {
    const { pluginDetails } = backup();
    expect(repositoryPluginLines(pluginDetails, { installed: [], pending: [], added: [], enabled: false })[0])
      .toContain("this copy of MSP++ can't add one");
    const plan = planPlugins(backup(), [], [], { repositoriesEnabled: false });
    expect(SetupPicker.restoreChoices(plan).unavailable[0].reason).toContain("this copy of MSP++ can't add");
  });

  test("leaves a signed link's secret out, both ways", () => {
    const file = buildSettingsExport({}, installed, [], "0.9.4", undefined, {},
      { repositories: { "x-tool": { name: "Dev", address: "https://u:p@example.test/r.json?sig=secret#a" } } });
    expect(file.pluginDetails["x-tool"].repository.address).toBe("https://example.test/r.json");
    file.pluginDetails["x-tool"].repository.address = address + "?sig=secret";
    expect(parseSettingsExport(JSON.stringify(file), []).data.pluginDetails["x-tool"].repository.address).toBe(address);
  });

  test("the import prompt keeps each setting on one line", () => {
    expect(sensitiveChanges({}, { aliasHost: "a\n• b" }, [{ key: "aliasHost", label: "Alias\nhost" }]))
      .toEqual([{ key: "aliasHost", label: "Alias host", display: "a • b" }]);
  });

  test("data for a plugin that was skipped says to restart", () => {
    expect(describeDataImport([{ id: "x-tool", ok: false }], {}, new Set(["x-tool"]))[0])
      .toMatch(/wasn't started this time. Restart MSP\+\+/);
  });
});

describe("a start that skips repository and imported plugins", () => {
  let userData;
  const add = (id, source) => {
    const dir = path.join(userData, "installed-plugins", id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ id, version: "1.0.0", main: "main.js" }));
    fs.writeFileSync(path.join(dir, "main.js"), "module.exports = function () {};");
    return [id, { source, version: "1.0.0" }];
  };

  beforeEach(() => {
    userData = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-skip-"));
    const registry = Object.fromEntries([add("official", "directory"), add("x-other", "repository"), add("by-hand", "imported")]);
    fs.writeFileSync(path.join(userData, "installed-plugins", "registry.json"), JSON.stringify(registry));
  });
  afterEach(() => fs.rmSync(userData, { recursive: true, force: true }));

  const load = async (options) => {
    await pluginManager.initPlugins(userData, {}, { handle: () => {}, on: () => {} }, undefined, options);
    return Object.fromEntries(pluginManager.getPluginInfo().map((p) => [p.id, p]));
  };

  test("leaves them on, for the next start", async () => {
    const skipped = await load({ skipThirdParty: true });
    expect(skipped.official).toMatchObject({ loaded: true, skipped: false });
    for (const id of ["x-other", "by-hand"]) {
      expect(skipped[id]).toMatchObject({ enabled: true, loaded: false, skipped: true });
    }
    const next = await load();
    for (const id of ["official", "x-other", "by-hand"]) expect(next[id]).toMatchObject({ loaded: true, skipped: false });
  });
});
