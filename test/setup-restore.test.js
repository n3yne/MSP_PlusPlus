"use strict";

const { planPlugins, installable, enabledStates, missingKeys } = require("../src/main/setup-restore");
const SetupPicker = require("../src/shared/setup-picker");

const entry = (id, over) => Object.assign({ id, name: id.toUpperCase(), version: "1.0.0", requires: [], compatible: true }, over);
const directory = [
  entry("site", { site: true }),
  entry("needs-site", { requires: ["site"] }),
  entry("old", { deprecated: true, replacedBy: "new" }),
  entry("new"),
  entry("future", { compatible: false, minAppVersion: "9.0.0" }),
];
const backup = {
  plugins: { site: true, "needs-site": false, old: true, future: true, mine: true, here: false },
  pluginDetails: { mine: { name: "My Plugin", source: "imported" } },
};
const plan = () => planPlugins(backup, directory, [{ id: "here" }]);
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));

test("each plugin in the backup gets a status, site plugins first", () => {
  const rows = plan();
  expect(rows[0].id).toBe("site");
  const r = byId(rows);
  expect([r.site.status, r["needs-site"].status, r.old.status, r.future.status, r.mine.status, r.here.status])
    .toEqual(["available", "available", "replaced", "incompatible", "missing", "installed"]);
  expect(r.old.installId).toBe("new");
  expect(r["needs-site"].enabled).toBe(false);
});

test("an older backup with no plugin details still lists what was installed", () => {
  expect(planPlugins({ plugins: { site: true } }, directory, [])[0]).toMatchObject({ id: "site", status: "available" });
});

test("only plugins that can be installed are installed, and off ones stay off", () => {
  const ids = installable(plan(), ["site", "needs-site", "new", "future", "mine", "other"]);
  expect(ids.sort()).toEqual(["needs-site", "new", "site"]);
  expect(enabledStates(plan(), ["site", "needs-site"])).toEqual({ site: true, "needs-site": false, here: false });
});

test("the restore screen ticks everything installable and explains the rest", () => {
  const c = SetupPicker.restoreChoices(plan());
  expect(Array.from(c.selected).sort()).toEqual(["needs-site", "new", "site"]);
  expect(c.here).toEqual(["here"]);
  expect(c.unavailable.map((u) => u.name)).toEqual(["FUTURE", "My Plugin"]);
  expect(c.entries.find((e) => e.id === "new").notes).toEqual(["Replaces OLD"]);
  // Unticking a required plugin unticks what needs it.
  expect(Array.from(SetupPicker.toggle(c.selected, "site", false, c.entries))).toEqual(["new"]);
});

test("names the plugins whose API key has to be entered again", () => {
  const installed = [{ id: "fs", name: "Freshservice", credentials: ["fsApiKey"] }, { id: "ai", name: "AI", credentials: ["aiApiKey"] }];
  const fields = [{ plain: "fsApiKey", encrypted: "fsApiKeyEncrypted" }, { plain: "aiApiKey", encrypted: "aiApiKeyEncrypted" }];
  const details = { fs: { hasKey: true }, ai: { hasKey: true } };
  expect(missingKeys(details, installed, { aiApiKeyEncrypted: "x" }, fields)).toEqual(["Freshservice"]);
});
