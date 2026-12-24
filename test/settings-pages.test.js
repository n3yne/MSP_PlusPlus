const fs = require("fs");
const path = require("path");
const SettingsPages = require("../src/shared/settings-pages");

const { PAGES, normalizeTarget, pageIds, findPage } = SettingsPages;
const html = fs.readFileSync(path.join(__dirname, "../src/windows/settings.html"), "utf-8");

describe("PAGES", () => {
  test("page and section ids are unique", () => {
    const ids = PAGES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    const sections = PAGES.flatMap((p) => p.sections.map((s) => s.id));
    expect(new Set(sections).size).toBe(sections.length);
  });

  test("has the seven pages in order", () => {
    expect(pageIds()).toEqual(["general", "tabs", "side-panel", "notifications", "sign-in", "updates", "backup"]);
  });

  test("every page has a panel and nav button in settings.html", () => {
    PAGES.forEach((p) => {
      expect(html).toContain('id="panel-' + p.id + '"');
      expect(html).toContain('data-panel="' + p.id + '"');
    });
  });

  test("every section exists inside its page's panel", () => {
    PAGES.forEach((p) => {
      const start = html.indexOf('id="panel-' + p.id + '"');
      const next = html.indexOf('class="settings-panel', start + 10);
      const body = html.slice(start, next === -1 ? html.length : next);
      p.sections.forEach((s) => expect(body).toContain('id="' + s.id + '"'));
    });
  });
});

describe("normalizeTarget", () => {
  test("accepts every page and the plugin panels", () => {
    pageIds().concat(["plugins", "browse"]).forEach((id) => {
      expect(normalizeTarget({ panel: id })).toEqual({ panel: id });
    });
  });

  test("keeps a section that belongs to the page", () => {
    expect(normalizeTarget({ panel: "general", section: "section-tray" })).toEqual({ panel: "general", section: "section-tray" });
    expect(normalizeTarget({ panel: "updates", section: "section-plugin-updates" })).toEqual({ panel: "updates", section: "section-plugin-updates" });
  });

  test("drops a section from another page", () => {
    expect(normalizeTarget({ panel: "general", section: "section-transfer" })).toEqual({ panel: "general" });
    expect(normalizeTarget({ panel: "plugins", section: "section-tray" })).toEqual({ panel: "plugins" });
  });

  test("maps the old General > Profiles target to Sign-In", () => {
    expect(normalizeTarget({ panel: "general", section: "profiles" })).toEqual({ panel: "sign-in", section: "profiles-section" });
  });

  test("accepts a valid plugin id only", () => {
    expect(normalizeTarget({ plugin: "ticket-search" })).toEqual({ plugin: "ticket-search" });
    expect(normalizeTarget({ plugin: "../x" })).toBeNull();
    expect(normalizeTarget({ plugin: "" })).toBeNull();
    expect(normalizeTarget({ plugin: 5 })).toBeNull();
  });

  test("rejects unknown panels and junk", () => {
    expect(normalizeTarget({ panel: "nope" })).toBeNull();
    expect(normalizeTarget({ panel: "__proto__" })).toBeNull();
    expect(normalizeTarget(null)).toBeNull();
    expect(normalizeTarget("general")).toBeNull();
    expect(normalizeTarget({})).toBeNull();
  });

  test("findPage", () => {
    expect(findPage("tabs").label).toBe("Tabs & Windows");
    expect(findPage("x")).toBeNull();
  });
});

describe("section headings", () => {
  test("no section title is repeated directly after itself", () => {
    const titles = [...html.matchAll(/<h3 class="settings-section-title">([^<]*)<\/h3>/g)].map((m) => m[1]);
    titles.forEach((t, i) => {
      if (i > 0) expect(t).not.toBe(titles[i - 1]);
    });
  });
});
