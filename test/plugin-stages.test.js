"use strict";

const PluginStages = require("../src/shared/plugin-stages");

describe("plugin-stages", () => {
  test("lists the five stages from least to most finished", () => {
    expect(PluginStages.STAGES.map((s) => s.id)).toEqual(["pre-alpha", "alpha", "beta", "rc", "stable"]);
    expect(PluginStages.STAGES.map((s) => s.rank)).toEqual([0, 1, 2, 3, 4]);
  });

  test("normalizeStage: missing or unknown is stable; tolerant spellings", () => {
    expect(PluginStages.normalizeStage(undefined)).toBe("stable");
    expect(PluginStages.normalizeStage("nightly")).toBe("stable");
    expect(PluginStages.normalizeStage(" Beta ")).toBe("beta");
    expect(PluginStages.normalizeStage("RC")).toBe("rc");
    expect(PluginStages.normalizeStage("Release Candidate")).toBe("rc");
    expect(PluginStages.normalizeStage("prealpha")).toBe("pre-alpha");
  });

  test("meetsStage compares by how finished", () => {
    expect(PluginStages.meetsStage("beta", "beta")).toBe(true);
    expect(PluginStages.meetsStage("rc", "beta")).toBe(true);
    expect(PluginStages.meetsStage("alpha", "beta")).toBe(false);
    expect(PluginStages.meetsStage("stable", "stable")).toBe(true);
    expect(PluginStages.meetsStage(undefined, "stable")).toBe(true);
    expect(PluginStages.meetsStage("pre-alpha", "pre-alpha")).toBe(true);
  });

  test("updateStageFor: per-plugin override, then global, then beta", () => {
    expect(PluginStages.updateStageFor({}, "x")).toBe("beta");
    expect(PluginStages.updateStageFor({ pluginUpdateStage: "beta" }, "x")).toBe("beta");
    expect(PluginStages.updateStageFor({ pluginUpdateStage: "beta", pluginUpdateStageOverrides: { x: "alpha" } }, "x")).toBe("alpha");
    expect(PluginStages.updateStageFor({ pluginUpdateStage: "beta", pluginUpdateStageOverrides: { x: "alpha" } }, "y")).toBe("beta");
    expect(PluginStages.updateStageFor({ pluginUpdateStage: "bogus", pluginUpdateStageOverrides: { x: "bogus" } }, "x")).toBe("beta");
    expect(PluginStages.updateStageFor(null, "x")).toBe("beta");
  });

  test("hasOverride: only a known stage picked for that plugin", () => {
    const settings = { pluginUpdateStageOverrides: { x: "alpha", y: "bogus" } };
    expect(PluginStages.hasOverride(settings, "x")).toBe(true);
    expect(PluginStages.hasOverride(settings, "y")).toBe(false);
    expect(PluginStages.hasOverride(settings, "constructor")).toBe(false);
    expect(PluginStages.hasOverride(null, "x")).toBe(false);
  });

  test("validOverrides", () => {
    expect(PluginStages.validOverrides(undefined)).toBe(true);
    expect(PluginStages.validOverrides({})).toBe(true);
    expect(PluginStages.validOverrides({ "time-tracker": "beta" })).toBe(true);
    expect(PluginStages.validOverrides({ "time-tracker": "Beta" })).toBe(false);
    expect(PluginStages.validOverrides({ "Bad Id": "beta" })).toBe(false);
    expect(PluginStages.validOverrides([])).toBe(false);
    expect(PluginStages.validOverrides("beta")).toBe(false);
  });

  test("info gives a label and a description for every stage", () => {
    for (const s of PluginStages.STAGES) {
      const info = PluginStages.info(s.id);
      expect(info.label).toBeTruthy();
      expect(info.description).toMatch(/:/);
      expect(info.minLabel).toBeTruthy();
    }
  });
});

describe("deprecated", () => {
  test("isn't an update stage, ranks as stable, and has its own label", () => {
    expect(PluginStages.isStage("deprecated")).toBe(false);
    expect(PluginStages.isDeprecated(" Deprecated ")).toBe(true);
    expect(PluginStages.isDeprecated("beta")).toBe(false);
    expect(PluginStages.normalizeStage("deprecated")).toBe("stable");
    expect(PluginStages.meetsStage("deprecated", "stable")).toBe(true);
    expect(PluginStages.displayInfo("deprecated").label).toBe("Deprecated");
    expect(PluginStages.displayInfo("beta").label).toBe("Beta");
    expect(PluginStages.updateStageFor({ pluginUpdateStage: "deprecated" }, "x")).toBe("beta");
  });
});

describe("plugin docs show each plugin's stage", () => {
  const fs = require("fs");
  const path = require("path");
  const root = path.join(__dirname, "..");
  const plugins = fs.readdirSync(path.join(root, "plugins"), { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(root, "plugins", e.name, "manifest.json")))
    .map((e) => JSON.parse(fs.readFileSync(path.join(root, "plugins", e.name, "manifest.json"), "utf8")));
  const readme = fs.readFileSync(path.join(root, "docs", "plugins", "README.md"), "utf8");
  const stagesPage = fs.readFileSync(path.join(root, "docs", "plugin-release-stages.md"), "utf8");

  test.each(plugins.map((m) => [m.id, m]))("%s", (id, m) => {
    const label = PluginStages.displayInfo(m.stage).label;
    const page = fs.readFileSync(path.join(root, "docs", "plugins", id + ".md"), "utf8");
    expect(page).toContain("**Stage:** [" + label + "](../plugin-release-stages.md)");
    expect(readme).toMatch(new RegExp("\\(" + id + "\\.md\\) \\| " + label + " \\|"));
    const row = stagesPage.split("\n").find((l) => l.startsWith("| " + label + " |"));
    expect(row).toContain("(plugins/" + id + ".md)");
  });
});
