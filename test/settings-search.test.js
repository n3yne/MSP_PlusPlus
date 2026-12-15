const { search, MAX_RESULTS } = require("../src/shared/settings-search");

const entries = [
  { label: "Light Mode", page: "General", section: "Appearance", description: "Switch between dark and light.", keywords: ["theme"] },
  { label: "Home URL", page: "General", section: "Start Page", description: "The page new tabs open.", keywords: [] },
  { label: "Side Panel Position", page: "Side Panel", section: "Side Panel", description: "Which side of the window." },
  { label: "Keep Running in the Tray", page: "General", section: "Tray and Startup", description: "Hide to the tray.", keywords: ["minimize", "close"] },
  { label: "Panel colour", page: "Plugins › Tickets › Time Tracker", section: "Timer", description: "" },
];

const labels = (r) => r.map((e) => e.label);

describe("search", () => {
  test("empty or blank query gives nothing", () => {
    expect(search(entries, "")).toEqual([]);
    expect(search(entries, "   ")).toEqual([]);
    expect(search(entries, null)).toEqual([]);
  });

  test("is case-insensitive", () => {
    expect(labels(search(entries, "LIGHT"))).toEqual(["Light Mode"]);
  });

  test("every word has to match", () => {
    expect(labels(search(entries, "side position"))).toEqual(["Side Panel Position"]);
    expect(search(entries, "light zebra")).toEqual([]);
  });

  test("finds by keyword, section, page and description", () => {
    expect(labels(search(entries, "theme"))).toEqual(["Light Mode"]);
    expect(labels(search(entries, "minimize"))).toEqual(["Keep Running in the Tray"]);
    expect(labels(search(entries, "start page"))).toEqual(["Home URL"]);
    expect(labels(search(entries, "new tabs"))).toEqual(["Home URL"]);
  });

  test("ranks label start, then label word, then label contains, then other fields", () => {
    const list = [
      { label: "Other", description: "mentions panel" },
      { label: "Enable subpanel" },
      { label: "Show the panel" },
      { label: "Panel colour" },
      { label: "Unrelated", keywords: ["panel"] },
      { label: "Unrelated page", page: "Side Panel" },
    ];
    expect(labels(search(list, "panel"))).toEqual([
      "Panel colour", "Show the panel", "Enable subpanel", "Unrelated page", "Unrelated", "Other",
    ]);
  });

  test("ties keep the given order", () => {
    const list = [{ label: "Alpha one" }, { label: "Alpha two" }, { label: "Alpha three" }];
    expect(labels(search(list, "alpha"))).toEqual(["Alpha one", "Alpha two", "Alpha three"]);
  });

  test("caps the results and keeps extra fields", () => {
    const many = Array.from({ length: 100 }, (_, i) => ({ label: "Setting " + i, el: i }));
    const r = search(many, "setting");
    expect(r).toHaveLength(MAX_RESULTS);
    expect(r[0].el).toBe(0);
  });

  test("skips missing entries and bad input", () => {
    expect(search([null, { label: "Home URL" }], "home")).toHaveLength(1);
    expect(search(undefined, "home")).toEqual([]);
  });
});
