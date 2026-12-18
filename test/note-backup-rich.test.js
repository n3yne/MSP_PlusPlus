"use strict";

const rich = require("../plugins/note-backup/rich");
const strip = require("../plugins/note-backup/strip");
const noteBackup = require("../plugins/note-backup/main");

// ---------- A tiny DOM: just what rich.js walks ----------
const VOID = ["br", "hr", "img", "wbr"];
class Text {
  constructor(v) { this.nodeType = 3; this.nodeValue = v; }
  cloneNode() { return new Text(this.nodeValue); }
}
class Elem {
  constructor(tag, attrs, kids) {
    this.nodeType = 1;
    this.localName = tag;
    this.attrs = attrs || {};
    this.childNodes = [];
    (kids || []).forEach((k) => this.childNodes.push(typeof k === "string" ? new Text(k) : k));
  }
  get firstChild() { return this.childNodes[0] || null; }
  removeChild(c) { this.childNodes.splice(this.childNodes.indexOf(c), 1); return c; }
  cloneNode() { return new Elem(this.localName, Object.assign({}, this.attrs), this.childNodes.map((c) => c.cloneNode(true))); }
}
function h(tag, a, b) {
  const attrs = Array.isArray(a) || typeof a === "string" ? {} : a;
  const kids = Array.isArray(a) ? a : typeof a === "string" ? [a] : (Array.isArray(b) ? b : b !== undefined ? [b] : []);
  return new Elem(tag, attrs, kids);
}
function ser(node) {
  return node.childNodes.map((n) => {
    if (n.nodeType === 3) return n.nodeValue;
    const attrs = Object.entries(n.attrs).map(([k, v]) => " " + k + "=\"" + v + "\"").join("");
    return VOID.includes(n.localName) ? "<" + n.localName + attrs + ">" : "<" + n.localName + attrs + ">" + ser(n) + "</" + n.localName + ">";
  }).join("");
}
// The page's innerText, roughly: a line break for <br> and after each block.
function innerText(node) {
  return node.childNodes.map((n) => {
    if (n.nodeType === 3) return n.nodeValue;
    if (n.localName === "br") return "\n";
    if (n.localName === "img") return "";
    const inner = innerText(n);
    return ["p", "div", "li", "tr"].includes(n.localName) ? inner + "\n" : inner;
  }).join("");
}
function normalize(text) {
  return text.replace(/\u00a0/g, " ").trim().replace(/\n{3,}/g, "\n\n");
}

const SIG = "Sean Example\nIT Support | Example Co";
function matchers(lines, literals) {
  const user = strip.compilePatterns(lines || []).sources;
  const lit = (literals || []).map(strip.literalSource).filter(Boolean);
  return strip.buildMatchers(lit.concat(user));
}
// The parser hands rich.js a <body> holding the field's HTML.
function inBody(makeTree) { return () => h("body", [makeTree()]); }
// Splits a tree the way Note Backup does: text through strip.js, then the HTML.
function splitTree(makeTree, lines, literals) {
  const text = normalize(innerText(makeTree()));
  const parts = strip.split(text, matchers(lines, literals));
  return { parts, html: rich.splitHtml("ignored", parts, inBody(makeTree), ser) };
}

// A Freshservice-style reply: greeting, notes with formatting and a picture,
// then a signature with a logo and a link.
function reply() {
  return h("div", [
    h("p", ["Hi John,"]),
    h("p", [h("br")]),
    h("p", [h("strong", ["Reset"]), " the password."]),
    h("p", [h("img", { src: "/helpdesk/attachments/9" })]),
    h("ul", [h("li", ["Tested sign-in"]), h("li", [h("em", ["All good"])])]),
    h("p", [h("br")]),
    h("div", { class: "fr-signature" }, [
      h("p", [h("b", ["Sean Example"])]),
      h("p", ["IT Support | ", h("a", { href: "https://example.test" }, ["Example Co"])]),
      h("p", [h("img", { src: "https://cdn.example.test/logo.png" })]),
    ]),
  ]);
}

describe("note-backup rich: splitHtml", () => {
  test("keeps the notes' formatting and pictures, and cuts the greeting and signature as HTML", () => {
    const { parts, html } = splitTree(reply, ["^Hi .*,$"], [SIG]);
    expect(parts.header).toBe("Hi John,");
    expect(parts.footer).toBe(SIG);
    expect(html.body).toBe(
      "<div><p><strong>Reset</strong> the password.</p><p><img src=\"/helpdesk/attachments/9\"></p>" +
      "<ul><li>Tested sign-in</li><li><em>All good</em></li></ul></div>");
    expect(html.header).toBe("<div><p>Hi John,</p><p><br></p></div>");
    // The signature keeps its bold, link and logo, and the blank line above it.
    expect(html.footer).toBe(
      "<div><p><br></p><div class=\"fr-signature\"><p><b>Sean Example</b></p>" +
      "<p>IT Support | <a href=\"https://example.test\">Example Co</a></p>" +
      "<p><img src=\"https://cdn.example.test/logo.png\"></p></div></div>");
  });

  test("header + body + footer put back together hold everything the field had", () => {
    const { html } = splitTree(reply, ["^Hi .*,$"], [SIG]);
    const joined = rich.wrapHtml(html.body, html.header, html.footer);
    const count = (s, re) => (s.match(re) || []).length;
    expect(count(joined, /<img /g)).toBe(2);
    expect(rich.compact(joined.replace(/<[^>]+>/g, ""))).toBe(rich.compact(innerText(reply())));
  });

  test("with nothing cut, the body is the whole field", () => {
    const { html } = splitTree(reply, [], []);
    expect(html).toEqual({ header: "", body: ser(h("body", [reply()])), footer: "" });
  });

  test("a single paragraph with <br> breaks (what plain-text pushes wrote) splits too", () => {
    const tree = () => h("p", ["Hi John,", h("br"), h("br"), "Done.", h("br"), h("br"), "Sean Example", h("br"), "IT Support | Example Co"]);
    const { html } = splitTree(tree, ["^Hi .*,$"], [SIG]);
    expect(html.header).toBe("<p>Hi John,<br><br></p>");
    expect(html.body).toBe("<p>Done.</p>");
    expect(html.footer).toBe("<p><br><br>Sean Example<br>IT Support | Example Co</p>");
  });

  test("a picture between the notes and the signature stays with the notes", () => {
    const tree = () => h("div", [h("p", ["Screenshot below"]), h("p", [h("img", { src: "a.png" })]), h("p", ["Sean Example"]), h("p", ["IT Support | Example Co"])]);
    const { html } = splitTree(tree, [], [SIG]);
    expect(html.body).toContain("a.png");
    expect(html.footer).not.toContain("img");
  });

  test("a note that is only pictures between header and footer keeps them", () => {
    const tree = () => h("div", [h("p", ["Hi John,"]), h("p", [h("img", { src: "a.png" })]), h("p", ["Sean Example"]), h("p", ["IT Support | Example Co"])]);
    const { parts, html } = splitTree(tree, ["^Hi .*,$"], [SIG]);
    expect(parts.body).toBe("");
    expect(html.body).toBe("<div><p><img src=\"a.png\"></p></div>");
  });

  test("text cut in the middle of an element keeps both halves' formatting", () => {
    const tree = () => h("p", [h("b", ["Hi John, thanks"])]);
    const parts = { header: "Hi John,", body: "thanks", footer: "" };
    const out = rich.splitHtml("", parts, inBody(tree), ser);
    expect(out.header).toBe("<p><b>Hi John, </b></p>");
    expect(out.body).toBe("<p><b>thanks</b></p>");
  });

  test("zero-width caret markers don't throw the count off", () => {
    const tree = () => h("div", [h("p", ["Hi John,\u200B"]), h("p", ["\uFEFFNotes"])]);
    const out = rich.splitHtml("", { header: "Hi John,", body: "Notes", footer: "" }, inBody(tree), ser);
    expect(out.body).toBe("<div><p>Notes</p></div>");
  });

  test("null when the HTML's text doesn't match the text that was split (hidden text, text-transform...)", () => {
    const tree = () => h("div", [h("p", ["Hi John,"]), h("p", ["notes"]), h("span", ["hidden"])]);
    expect(rich.splitHtml("", { header: "Hi John,", body: "notes", footer: "" }, tree, ser)).toBeNull();
    expect(rich.splitHtml("", { header: "", body: "NOTES", footer: "" }, () => h("p", ["notes"]), ser)).toBeNull();
  });

  test("null for odd input or a parser that throws", () => {
    expect(rich.splitHtml(null, { body: "" }, () => h("p"), ser)).toBeNull();
    expect(rich.splitHtml("", null, () => h("p"), ser)).toBeNull();
    expect(rich.splitHtml("", { body: "" }, () => { throw new Error("bad"); }, ser)).toBeNull();
  });
});

describe("note-backup rich: helpers", () => {
  test("sameText ignores spacing and line breaks only", () => {
    expect(rich.sameText("a\n\nb", "a\nb")).toBe(true);
    expect(rich.sameText("a  b\u200B", "a b")).toBe(true);
    expect(rich.sameText("ab", "a b")).toBe(false);
    expect(rich.sameText("a", null)).toBe(false);
  });

  test("isSafeDataImage takes common bitmaps as base64 only, within the size limit", () => {
    expect(rich.isSafeDataImage("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(rich.isSafeDataImage("data:image/jpeg;base64,/9j/4AAQ")).toBe(true);
    expect(rich.isSafeDataImage("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(rich.isSafeDataImage("data:image/png,<svg>")).toBe(false);
    expect(rich.isSafeDataImage("https://x.test/a.png")).toBe(false);
    expect(rich.isSafeDataImage("data:image/png;base64,AAAA", 10)).toBe(false);
    expect(rich.isSafeDataImage(null)).toBe(false);
  });
});

describe("note-backup main: fetchImageAsDataUrl", () => {
  function fakeFetch(status, type, body, length) {
    return jest.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (n) => (n === "content-type" ? type : n === "content-length" ? (length === undefined ? null : String(length)) : null) },
      arrayBuffer: async () => Buffer.from(body),
    }));
  }

  test("returns a picture as a data: address, without cookies", async () => {
    const f = fakeFetch(200, "image/png; charset=binary", "PNGDATA");
    const res = await noteBackup.fetchImageAsDataUrl("https://cdn.example.test/a.png", f);
    expect(res).toEqual({ dataUrl: "data:image/png;base64," + Buffer.from("PNGDATA").toString("base64") });
    expect(f.mock.calls[0][1].credentials).toBe("omit");
  });

  test("refuses other schemes, non-pictures, SVG, errors and oversize pictures", async () => {
    expect((await noteBackup.fetchImageAsDataUrl("file:///C:/x.png", fakeFetch(200, "image/png", "x"))).error).toBeTruthy();
    expect((await noteBackup.fetchImageAsDataUrl("not a url", fakeFetch(200, "image/png", "x"))).error).toBeTruthy();
    expect((await noteBackup.fetchImageAsDataUrl("https://x.test/a", fakeFetch(200, "text/html", "<html>"))).error).toBe("not a picture");
    expect((await noteBackup.fetchImageAsDataUrl("https://x.test/a", fakeFetch(200, "image/svg+xml", "<svg>"))).error).toBe("not a picture");
    expect((await noteBackup.fetchImageAsDataUrl("https://x.test/a", fakeFetch(403, "image/png", "x"))).error).toMatch(/403/);
    expect((await noteBackup.fetchImageAsDataUrl("https://x.test/a", fakeFetch(200, "image/png", "x", 6 * 1024 * 1024))).error).toBe("picture too large");
    expect((await noteBackup.fetchImageAsDataUrl("https://x.test/a", fakeFetch(200, "image/png", Buffer.alloc(6 * 1024 * 1024)))).error).toBe("picture too large");
    const throwing = jest.fn(async () => { throw new Error("offline"); });
    expect((await noteBackup.fetchImageAsDataUrl("https://x.test/a", throwing)).error).toMatch(/offline/);
  });

  test("the setting is on by default and must be a boolean", () => {
    expect(noteBackup.defaultSettings.noteRichSyncEnabled).toBe(true);
    expect(noteBackup.validateSettings({ noteRichSyncEnabled: false })).toBe(true);
    expect(noteBackup.validateSettings({ noteRichSyncEnabled: "yes" })).toBe(false);
  });
});

describe("note-backup fetch-image handler uses api.fetch when the app has it", () => {
  test("api.fetch is used and gets a size limit; Node's fetch is not", async () => {
    const realFetch = global.fetch;
    global.fetch = jest.fn(() => { throw new Error("Node fetch must not be used"); });
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] }); // init schedules a delayed clean-up
    try {
      const handlers = {};
      const apiFetch = jest.fn(async () => ({
        ok: true, status: 200,
        headers: { get: (n) => (n === "content-type" ? "image/png" : null) },
        arrayBuffer: async () => Buffer.from("PNG"),
      }));
      const dir = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "nb-fetch-"));
      noteBackup.init({
        handle: (name, fn) => { handlers[name] = fn; },
        getSettings: () => ({}), getDataPath: () => dir, on: () => {}, log: () => {},
        registerSettingsTransformer: () => {}, registerMigration: () => {}, registerTransferProvider: () => {},
        addMenuItem: () => {}, onMessage: () => {}, fetch: apiFetch,
      });
      const res = await handlers["fetch-image"]("https://cdn.example.test/a.png");
      expect(res.dataUrl).toMatch(/^data:image\/png;base64,/);
      expect(apiFetch.mock.calls[0][1]).toMatchObject({ credentials: "omit", maxBytes: 5 * 1024 * 1024 + 1 });
      expect(global.fetch).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
      global.fetch = realFetch;
    }
  });
});
