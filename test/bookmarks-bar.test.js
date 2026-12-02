"use strict";

const bookmarks = require("../plugins/bookmarks-bar/main");
const { validateSettings, defaultSettings, MAX_BOOKMARKS } = bookmarks;

const ok = (over) => Object.assign({ id: "bm-1", title: "Example", url: "https://example.com/" }, over);

describe("bookmarks-bar validateSettings", () => {
  test("a bookmark may name the sign-in profile it opens in", () => {
    const item = (profile) => ({ bookmarksBarItems: [{ id: "a", title: "A", url: "https://a.example/", profile }] });
    expect(validateSettings(item("aaaa1111"))).toBe(true);
    expect(validateSettings(item("temp"))).toBe(true);
    expect(validateSettings(item(undefined))).toBe(true);
    expect(validateSettings(item(""))).toBe(false);
    expect(validateSettings(item("persist:profile-aaaa1111"))).toBe(false);
    expect(validateSettings(item(7))).toBe(false);
  });

  test("accepts the defaults and an empty object", () => {
    expect(validateSettings(defaultSettings)).toBe(true);
    expect(validateSettings({})).toBe(true);
  });

  test("bookmarksBarVisible must be a boolean", () => {
    expect(validateSettings({ bookmarksBarVisible: false })).toBe(true);
    expect(validateSettings({ bookmarksBarVisible: "no" })).toBe(false);
  });

  test("bookmarksBarClickBackground defaults on and must be a boolean", () => {
    expect(defaultSettings.bookmarksBarClickBackground).toBe(true);
    expect(validateSettings({ bookmarksBarClickBackground: false })).toBe(true);
    expect(validateSettings({ bookmarksBarClickBackground: "no" })).toBe(false);
  });

  test("accepts web bookmarks, with or without a name", () => {
    expect(validateSettings({ bookmarksBarItems: [ok(), ok({ id: "bm-2", title: "", url: "http://localhost:3000/x" })] })).toBe(true);
  });

  test("rejects anything that isn't an http(s) page", () => {
    for (const url of ["file:///C:/Windows/system32/cmd.exe", "javascript:alert(1)", "about:blank", "", "example.com"]) {
      expect(validateSettings({ bookmarksBarItems: [ok({ url })] })).toBe(false);
    }
  });

  test("rejects malformed entries, duplicate ids and oversized lists", () => {
    expect(validateSettings({ bookmarksBarItems: "x" })).toBe(false);
    expect(validateSettings({ bookmarksBarItems: [null] })).toBe(false);
    expect(validateSettings({ bookmarksBarItems: [ok({ id: "" })] })).toBe(false);
    expect(validateSettings({ bookmarksBarItems: [ok({ title: 5 })] })).toBe(false);
    expect(validateSettings({ bookmarksBarItems: [ok({ title: "x".repeat(201) })] })).toBe(false);
    expect(validateSettings({ bookmarksBarItems: [ok(), ok()] })).toBe(false);
    const many = Array.from({ length: MAX_BOOKMARKS + 1 }, (_, i) => ok({ id: "bm-" + i }));
    expect(validateSettings({ bookmarksBarItems: many })).toBe(false);
  });
});

describe("bookmarks-bar folders", () => {
  const folder = (over) => Object.assign({ id: "f-1", title: "Customers", type: "folder", children: [] }, over);

  test("accepts folders, nested folders and empty folders", () => {
    expect(validateSettings({ bookmarksBarItems: [folder({ children: [ok(), folder({ id: "f-2", children: [ok({ id: "bm-2" })] })] }), folder({ id: "f-3" })] })).toBe(true);
  });

  test("ids must be unique across the whole tree", () => {
    expect(validateSettings({ bookmarksBarItems: [ok(), folder({ children: [ok()] })] })).toBe(false);
  });

  test("rejects malformed folders", () => {
    expect(validateSettings({ bookmarksBarItems: [folder({ children: "x" })] })).toBe(false);
    expect(validateSettings({ bookmarksBarItems: [folder({ url: "https://example.com/" })] })).toBe(false);
    expect(validateSettings({ bookmarksBarItems: [folder({ type: "group" })] })).toBe(false);
    expect(validateSettings({ bookmarksBarItems: [ok({ children: [] })] })).toBe(false);
    expect(validateSettings({ bookmarksBarItems: [folder({ children: [ok({ url: "javascript:alert(1)" })] })] })).toBe(false);
  });

  test("limits folder depth", () => {
    const nest = (levels) => {
      let node = folder({ id: "f-" + levels });
      for (let i = levels - 1; i > 0; i--) node = folder({ id: "f-" + i, children: [node] });
      return node;
    };
    expect(validateSettings({ bookmarksBarItems: [nest(bookmarks.MAX_DEPTH)] })).toBe(true);
    expect(validateSettings({ bookmarksBarItems: [nest(bookmarks.MAX_DEPTH + 1)] })).toBe(false);
  });

  test("counts folders and bookmarks together against the limit", () => {
    const half = Array.from({ length: MAX_BOOKMARKS / 2 }, (_, i) => ok({ id: "a-" + i }));
    const other = Array.from({ length: MAX_BOOKMARKS / 2 - 1 }, (_, i) => ok({ id: "b-" + i }));
    expect(validateSettings({ bookmarksBarItems: half.concat([folder({ children: other })]) })).toBe(true);
    expect(validateSettings({ bookmarksBarItems: half.concat([folder({ children: other.concat([ok({ id: "c" })]) })]) })).toBe(false);
    expect(bookmarks._countItems(half.concat([folder({ children: other })]))).toBe(MAX_BOOKMARKS);
  });
});

describe("bookmarks-bar import", () => {
  const chrome = {
    roots: {
      bookmark_bar: { name: "Bookmarks bar", type: "folder", children: [
        { type: "url", name: "Portal", url: "https://portal.example.com/" },
        { type: "folder", name: "Customers", children: [
          { type: "url", name: "Acme  365", url: "https://admin.microsoft.com/?tenant=acme" },
          { type: "url", name: "Bookmarklet", url: "javascript:void(0)" },
          { type: "folder", name: "Empty", children: [] },
        ] },
        { type: "url", name: "Settings", url: "chrome://settings" },
      ] },
      other: { name: "Other bookmarks", type: "folder", children: [{ type: "url", name: "Docs", url: "https://docs.example.com/" }] },
      synced: { name: "Mobile bookmarks", type: "folder", children: [] },
    },
  };

  test("reads a Chrome or Edge Bookmarks file: bar first, Other as a folder", () => {
    const loose = bookmarks._fromChromeJson(chrome);
    expect(loose.map((n) => n.title)).toEqual(["Portal", "Customers", "Settings", "Other bookmarks"]);
  });

  test("keeps only web pages, drops empty folders, gives fresh ids", () => {
    const r = bookmarks._normalizeImport(bookmarks._fromChromeJson(chrome), 100, 7);
    expect(r.bookmarks).toBe(3);
    expect(r.folders).toBe(2);
    expect(r.skipped).toBe(2);
    expect(r.dropped).toBe(0);
    const customers = r.nodes[1];
    expect(customers).toMatchObject({ type: "folder", title: "Customers" });
    expect(customers.children).toEqual([expect.objectContaining({ title: "Acme 365", url: "https://admin.microsoft.com/?tenant=acme" })]);
    // The result is a valid saved tree.
    expect(validateSettings({ bookmarksBarItems: [{ id: "imp", title: "Chrome", type: "folder", children: r.nodes }] })).toBe(true);
  });

  test("stops at the room left and reports what didn't fit", () => {
    const r = bookmarks._normalizeImport(bookmarks._fromChromeJson(chrome), 2, 7);
    expect(bookmarks._countItems(r.nodes)).toBeLessThanOrEqual(2);
    expect(r.dropped).toBeGreaterThan(0);
  });

  test("opens out folders that are too deep instead of losing their bookmarks", () => {
    const deep = [{ title: "A", children: [{ title: "B", children: [{ title: "C", children: [{ title: "x", url: "https://x.example/" }] }] }] }];
    const r = bookmarks._normalizeImport(deep, 100, 2);
    expect(r.nodes[0].title).toBe("A");
    expect(r.nodes[0].children[0].title).toBe("B");
    expect(r.nodes[0].children[0].children[0]).toMatchObject({ url: "https://x.example/" });
  });

  test("rejects files that aren't bookmarks", () => {
    expect(() => bookmarks._parseBookmarksFile('{"a":1}')).toThrow();
    expect(() => bookmarks._parseBookmarksFile("hello")).toThrow();
    expect(() => bookmarks._parseBookmarksFile("{not json")).toThrow();
  });

  test("parses an exported HTML bookmarks file, opening out the bar folder", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1" PERSONAL_TOOLBAR_FOLDER="true">Favorites bar</H3>
    <DL><p>
        <DT><A HREF="https://portal.example.com/" ADD_DATE="1" ICON="data:image/png;base64,AAA">Portal &amp; more</A>
        <DT><H3>Customers</H3>
        <DL><p>
            <DT><A HREF="https://acme.example.com/a?x=1&amp;y=2">Acme</A>
            <DT><A HREF="javascript:alert(1)">Bad</A>
        </DL><p>
    </DL><p>
    <DT><A HREF='https://other.example.com/'>Other &#39;one&#39;</A>
    <DT><H3>Work</H3>
    <DL><p>
        <DT><A HREF="https://work.example.com/">Work</A>
    </DL><p>
</DL><p>`;
    const loose = bookmarks._parseBookmarksFile(html);
    expect(loose.map((n) => n.title)).toEqual(["Portal & more", "Customers", "Other 'one'", "Work"]);
    expect(loose[1].children[0]).toEqual({ title: "Acme", url: "https://acme.example.com/a?x=1&y=2" });
    const r = bookmarks._normalizeImport(loose, 100, 7);
    expect(r.bookmarks).toBe(4);
    expect(r.skipped).toBe(1);
  });

  test("a Chrome Bookmarks file picked by hand reads the same as found on disk", () => {
    expect(bookmarks._parseBookmarksFile("\uFEFF" + JSON.stringify(chrome))).toEqual(bookmarks._fromChromeJson(chrome));
  });
});

describe("bookmarks-bar finding Chrome and Edge", () => {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  let dir;

  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "bm-")); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  function profile(browserDir, name, data) {
    fs.mkdirSync(path.join(browserDir, name), { recursive: true });
    if (data !== undefined) fs.writeFileSync(path.join(browserDir, name, "Bookmarks"), typeof data === "string" ? data : JSON.stringify(data));
  }

  test("lists profiles with a Bookmarks file, named from Local State", () => {
    const chromeDir = path.join(dir, "chrome");
    profile(chromeDir, "Default", { roots: { bookmark_bar: { children: [{ type: "url", name: "a", url: "https://a.example/" }, { type: "url", name: "js", url: "javascript:1" }] } } });
    profile(chromeDir, "Profile 1", { roots: { bookmark_bar: { children: [] }, other: { children: [{ type: "url", name: "b", url: "https://b.example/" }, { type: "url", name: "c", url: "https://c.example/" }] } } });
    profile(chromeDir, "System Profile"); // no Bookmarks file
    profile(chromeDir, "Broken", "{nope");
    fs.writeFileSync(path.join(chromeDir, "Local State"), JSON.stringify({ profile: { info_cache: { "Profile 1": { name: "Work" } } } }));
    const found = bookmarks._findBrowserProfiles([
      { key: "chrome", browser: "Chrome", dir: chromeDir },
      { key: "edge", browser: "Edge", dir: path.join(dir, "missing") },
    ]);
    expect(found.map((p) => [p.id, p.profile, p.count])).toEqual([["chrome:Default", "Default", 1], ["chrome:Profile 1", "Work", 2]]);
  });

  test("knows where Chrome and Edge keep their profiles on Windows", () => {
    const src = bookmarks._defaultSources("win32", { LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local" }, "C:\\Users\\me");
    expect(src.map((s) => s.key)).toEqual(["chrome", "edge"]);
    expect(src[0].dir).toContain(path.join("Google", "Chrome", "User Data"));
    expect(src[1].dir).toContain(path.join("Microsoft", "Edge", "User Data"));
  });

  test("the import handler only takes profile ids, never paths", async () => {
    const handlers = {};
    bookmarks.init({ handle: (name, fn) => { handlers[name] = fn; }, log: () => {} });
    expect(await handlers["import-browser"]({ id: "C:\\Windows\\win.ini" })).toEqual({ error: "Unknown browser profile." });
    expect(await handlers["import-browser"]({ id: "chrome:../../x" })).toEqual({ error: "Unknown browser profile." });
    const r = await handlers["import-file"]({ text: '<DL><p><DT><A HREF="https://a.example/">A</A></DL>', room: 5 });
    expect(r.bookmarks).toBe(1);
    expect(await handlers["import-file"]({ text: "" })).toEqual({ error: "The file is empty." });
  });
});
