"use strict";

// Replies and notes sent from the ticket list: the page script that reads the
// ticked tickets and the adapter's ticketList part (renderer.js), and the
// get-reply-target / add-conversation handlers (main.js).

const fs = require("fs");
const path = require("path");
const { makePage, el } = require("./page-dom");
const fsApi = require("../plugins/freshservice/main");

const SOURCE = fs.readFileSync(path.join(__dirname, "../plugins/freshservice/renderer.js"), "utf-8");
const HOST = "acme.freshservice.com";

function loadAdapter(invoke) {
  let adapter = null;
  const calls = [];
  global.window = {
    pluginAPI: {
      sites: { register: (a) => { adapter = a; return a; }, list: () => [] },
      getSettings: () => ({}),
      events: { on: () => {} },
      invoke: async (plugin, action, data) => { calls.push([action, data]); return invoke ? invoke(action, data) : {}; },
    },
  };
  try { new Function(SOURCE)(); } finally { delete global.window; }
  return { adapter, calls };
}

// ---------- Reading the ticks ----------

const box = (checked, spec) => {
  const c = el("input", Object.assign({ attrs: { type: "checkbox" } }, spec));
  c.checked = checked;
  return c;
};
const link = (href, text) => el("a", { attrs: { href }, text });
const row = (...children) => el("tr", { children: children.map((c) => el("td", { children: [c] })) });
const ticketRow = (id, subject, checked) => row(box(checked), link("/a/tickets/" + id, subject));
const table = (...rows) => el("table", { children: [el("tbody", { children: rows })] });

function select(body, url = "https://" + HOST + "/a/tickets") {
  const page = makePage({ url, body });
  return page.run(loadAdapter().adapter.ticketList.selectionScript);
}

describe("freshservice ticked tickets", () => {
  test("one and several ticks, in page order, with their subjects", () => {
    expect(select([table(ticketRow(5, "VPN", true), ticketRow(6, "Printer", false), ticketRow(7, "Mail", true))])).toEqual({
      onList: true, editorOpen: false, unreadable: 0,
      tickets: [{ id: "5", subject: "VPN" }, { id: "7", subject: "Mail" }],
    });
  });

  test("reads ARIA check boxes, and takes the longest link text as the subject", () => {
    const aria = el("span", { attrs: { role: "checkbox", "aria-checked": "true" } });
    const found = select([table(row(aria, link("/a/tickets/9", "#INC-9"), link("/a/tickets/9?tab=x", "Laptop will not start")))]);
    expect(found.tickets).toEqual([{ id: "9", subject: "Laptop will not start" }]);
  });

  test("ignores a header select all and a filter check box", () => {
    const head = el("thead", { children: [el("tr", { children: [el("th", { children: [box(true)] })] })] });
    const list = el("table", { children: [head, el("tbody", { children: [ticketRow(5, "A", true), ticketRow(6, "B", true)] })] });
    const filter = el("div", { children: [box(true)] });
    const found = select([filter, list]);
    expect(found.tickets.map((t) => t.id)).toEqual(["5", "6"]);
    expect(found.unreadable).toBe(0);
  });

  test("a select all or filter never counts as the only ticket on the page", () => {
    const head = el("thead", { children: [el("tr", { children: [el("th", { children: [box(true)] })] })] });
    const list = el("table", { children: [head, el("tbody", { children: [ticketRow(5, "A", false)] })] });
    const found = select([el("div", { children: [el("div", { children: [box(true)] }), list] })]);
    expect(found).toMatchObject({ tickets: [], unreadable: 0 });
    const filterList = el("ul", { children: [el("li", { children: [box(true)] })] });
    expect(select([filterList, table(ticketRow(5, "A", false))])).toMatchObject({ tickets: [], unreadable: 0 });
  });

  test("counts ticked rows that don't match exactly one ticket", () => {
    const two = row(box(true), link("/a/tickets/1", "One"), link("/a/tickets/2", "Two"));
    const none = row(box(true), el("span", { text: "frozen column" }));
    const elsewhere = row(box(true), link("https://other.example.com/a/tickets/3", "Other host"));
    const found = select([table(two, none, elsewhere)]);
    expect(found).toMatchObject({ tickets: [], unreadable: 3 });
  });

  test("never takes a number from data- attributes, ids or values", () => {
    const c = box(true, { attrs: { type: "checkbox", "data-ticket-id": "12345", id: "ticket-12345", value: "12345" } });
    expect(select([table(row(c, el("span", { text: "x" })))])).toMatchObject({ tickets: [], unreadable: 1 });
  });

  describe("outside plain table rows", () => {
    const div = (...children) => el("div", { children });
    const card = (checked, ...links) => div(box(checked), ...links);
    const ids = (found) => [found.tickets.map((t) => t.id), found.unreadable];

    test("div cards: each needs exactly one ticket of its own", () => {
      expect(ids(select([div(card(true, link("/a/tickets/6", "B")))]))).toEqual([["6"], 0]);
      const two = card(true, link("/a/tickets/1", "Own"), link("/a/tickets/2", "Parent"));
      expect(ids(select([div(two), div(card(true, link("/a/tickets/6", "B")))]))).toEqual([["6"], 1]);
      expect(ids(select([div(card(true)), div(card(true, link("/a/tickets/6", "B")))]))).toEqual([["6"], 1]);
    });

    test("a ticked filter box never picks the only ticket", () => {
      const found = select([div(div(box(true)), div(card(false, link("/a/tickets/5", "A"))))]);
      expect(ids(found)).toEqual([[], 1]);
      const panel = div(box(true), link("/a/tickets/99", "Recent"));
      expect(ids(select([table(ticketRow(5, "A", true)), panel]))).toEqual([["5"], 0]);
    });

    test("ignores a labelled select all", () => {
      const all = box(true, { attrs: { type: "checkbox", "aria-label": "Select all" } });
      const list = div(all, div(card(true, link("/a/tickets/5", "A"))), div(card(true, link("/a/tickets/6", "B"))));
      expect(ids(select([list]))).toEqual([["5", "6"], 0]);
    });

    test("a frozen pane with row headers is unreadable, not skipped", () => {
      const frozen = el("tr", { children: [el("th", { attrs: { scope: "row" }, children: [box(true)] })] });
      expect(ids(select([table(frozen)]))).toEqual([[], 1]);
    });

    test("a box in a list item inside a row belongs to the row", () => {
      const inner = el("ul", { children: [el("li", { children: [box(true)] })] });
      expect(ids(select([table(row(inner, link("/a/tickets/5", "A")))]))).toEqual([["5"], 0]);
    });

    test("reads a row that has no box of its own (display: contents)", () => {
      const tr = ticketRow(5, "A", true);
      tr.getClientRects = () => [];
      expect(ids(select([table(tr)]))).toEqual([["5"], 0]);
    });
  });

  test("skips hidden rows", () => {
    const hidden = ticketRow(8, "Gone", true);
    hidden.style.display = "none";
    expect(select([table(hidden)]).tickets).toEqual([]);
  });

  test("only reads ticket list pages", () => {
    const body = () => [table(ticketRow(5, "A", true))];
    expect(select(body(), "https://" + HOST + "/a/tickets/5")).toMatchObject({ onList: false, tickets: [] });
    expect(select(body(), "https://" + HOST + "/a/dashboard")).toMatchObject({ onList: false, tickets: [] });
    expect(select(body(), "https://" + HOST + "/a/tickets/filters/new_and_my_open")).toMatchObject({ onList: true });
    expect(select(body(), "https://" + HOST + "/helpdesk/tickets").tickets).toHaveLength(1);
  });

  test("says when a bulk reply editor is open", () => {
    const editor = el("div.fr-element", { attrs: { contenteditable: "true" } });
    expect(select([table(ticketRow(5, "A", true)), editor]).editorOpen).toBe(true);
  });
});

describe("freshservice ticketList adapter", () => {
  const url = "https://" + HOST + "/a/tickets";

  test("prepare and send pass the ticket and the page's host", async () => {
    const { adapter, calls } = loadAdapter((action) => (action === "add-conversation"
      ? { ok: true } : { ticketId: "5", subject: "VPN", requester: "Dana" }));
    const prepared = await adapter.ticketList.prepare({ url, id: "5", kind: "reply" });
    expect(prepared.ticket).toMatchObject({ id: "5", subject: "VPN" });
    await adapter.ticketList.send({ url, id: "5", kind: "private", text: "hi", signature: false });
    expect(calls).toEqual([
      ["get-reply-target", { ticketId: "5", host: HOST }],
      ["add-conversation", { ticketId: "5", host: HOST, kind: "private", text: "hi", signature: false }],
    ]);
  });

  test("sender gives the API key agent's name, or the error", async () => {
    expect(await loadAdapter(() => ({ agent: { name: "Sam Lee" } })).adapter.ticketList.sender()).toEqual({ name: "Sam Lee" });
    expect(await loadAdapter(() => ({ error: "No key", skipped: true })).adapter.ticketList.sender())
      .toEqual({ error: "No key", skipped: true });
  });
});

// ---------- API handlers ----------

function setup(respond) {
  const handlers = {};
  const logs = [];
  const requests = [];
  fsApi.init({
    handle: (name, fn) => { handlers[name] = fn; },
    getSettings: () => ({ fsApiDomain: HOST, fsApiKeyEncrypted: "enc:test-key-not-real" }),
    encryptCredential: (v) => "enc:" + v,
    decryptCredential: (v) => v.replace(/^enc:/, ""),
    registerSettingsTransformer: () => {},
    log: (...args) => logs.push(args.join(" ")),
    fetch: async (url, init) => {
      const request = { path: url.replace("https://" + HOST + "/api/v2", ""), method: init.method, body: init.body && JSON.parse(init.body) };
      if (init.redirect) Object.defineProperty(request, "redirect", { value: init.redirect });
      requests.push(request);
      const res = await respond(request);
      return {
        ok: res.status < 300, status: res.status,
        headers: { get: (n) => (res.headers || {})[n] || null },
        json: async () => { if (res.json === undefined) throw new Error("no JSON"); return res.json; },
      };
    },
  });
  return { handlers, logs, requests };
}
const created = () => ({ status: 201, json: {} });
const send = (handlers, over) => handlers["add-conversation"](Object.assign({ ticketId: "5", host: HOST, kind: "private", text: "Hello" }, over));

describe("freshservice add-conversation", () => {
  test("posts the right path and body for each kind", async () => {
    const { handlers, requests } = setup(created);
    for (const kind of ["reply", "public", "private"]) expect(await send(handlers, { kind })).toEqual({ ok: true });
    expect(requests).toEqual([
      { method: "POST", path: "/tickets/5/reply", body: { body: "<p>Hello</p>" } },
      { method: "POST", path: "/tickets/5/notes", body: { body: "<p>Hello</p>", private: false } },
      { method: "POST", path: "/tickets/5/notes", body: { body: "<p>Hello</p>", private: true } },
    ]);
  });

  test("escapes the text and keeps its line breaks", () => {
    expect(fsApi.textToHtml("Hi <img src=x onerror=a()> & \"co\"\r\nline\n\nnext"))
      .toBe("<p>Hi &lt;img src=x onerror=a()&gt; &amp; &quot;co&quot;<br>line</p><p>next</p>");
  });

  test("adds the signature to replies only, and sends nothing when it can't be read", async () => {
    const { handlers, requests } = setup((r) => (r.path === "/agents/me"
      ? { status: 200, json: { agent: { signature: "<div>Sam</div>" } } } : created()));
    await send(handlers, { kind: "reply", signature: true });
    await send(handlers, { kind: "private", signature: true });
    expect(requests.filter((r) => r.method === "POST").map((r) => r.body.body))
      .toEqual(["<p>Hello</p><div>Sam</div>", "<p>Hello</p>"]);

    const broken = setup((r) => (r.path === "/agents/me" ? { status: 500 } : created()));
    expect(await send(broken.handlers, { kind: "reply", signature: true })).toMatchObject({ outcome: "not-sent", stop: true });
    expect(broken.requests.some((r) => r.method === "POST")).toBe(false);
  });

  test("refuses bad input and pages on another account without a call", async () => {
    const { handlers, requests } = setup(created);
    for (const bad of [{ ticketId: "5/notes" }, { kind: "forward" }, { text: "  " }, { text: "x".repeat(20001) }, { host: "" }, { host: "other.freshservice.com" }]) {
      expect(await send(handlers, bad)).toMatchObject({ outcome: "not-sent" });
    }
    expect(requests).toEqual([]);
  });

  test.each([
    [400, { outcome: "not-sent" }],
    [404, { outcome: "not-sent" }],
    [401, { outcome: "not-sent", stop: true }],
    [403, { outcome: "not-sent" }],
    [429, { outcome: "not-sent", retryAfter: 30 }],
    [500, { outcome: "unknown", stop: true }],
    [504, { outcome: "unknown", stop: true }],
  ])("status %i", async (status, expected) => {
    const { handlers } = setup(() => ({ status, headers: { "retry-after": "30" }, json: {} }));
    const res = await send(handlers);
    expect(Object.assign({}, res, { error: undefined })).toEqual(Object.assign({ error: undefined }, expected));
    expect(res.error).toBeTruthy();
  });

  test("a 429 with no Retry-After stops; no answer is unknown; a 2xx with no JSON was sent", async () => {
    expect(await send(setup(() => ({ status: 429 })).handlers)).toMatchObject({ outcome: "not-sent", stop: true });
    const lost = setup(() => { throw Object.assign(new Error("aborted"), { name: "TimeoutError" }); });
    expect(await send(lost.handlers)).toMatchObject({ outcome: "unknown", stop: true });
    expect(lost.requests).toHaveLength(1);
    expect(await send(setup(() => ({ status: 201 })).handlers)).toEqual({ ok: true });
    // A 200 that isn't JSON (a sign-in or proxy page) doesn't prove anything.
    expect(await send(setup(() => ({ status: 200 })).handlers)).toMatchObject({ outcome: "unknown", stop: true });
  });

  test("never follows a redirect on a write", async () => {
    const { handlers, requests } = setup(created);
    await send(handlers);
    expect(requests[0].redirect).toBe("error");
  });

  test("names replies and notes in the refusal, and logs no message text", async () => {
    const { handlers, logs } = setup(() => ({ status: 403 }));
    expect((await send(handlers, { kind: "reply", text: "secret words" })).error).toMatch(/reply/);
    expect((await send(handlers, { kind: "public", text: "secret words" })).error).toMatch(/notes/);
    expect(logs.join("\n")).not.toContain("secret words");
  });
});

describe("freshservice get-reply-target", () => {
  test("returns what the box needs", async () => {
    const { handlers } = setup(() => ({ status: 200, json: { ticket: {
      subject: "VPN", spam: true, cc_emails: ["a@x.com", "b@x.com"],
      requester: { name: "Dana Reyes", email: "dana@example.com" },
    } } }));
    expect(await handlers["get-reply-target"]({ ticketId: "5", host: HOST })).toEqual({
      ticketId: "5", subject: "VPN", requester: "Dana Reyes", requesterFirstName: "Dana",
      requesterEmail: "dana@example.com", ccCount: 2, gone: true,
    });
  });

  test("stops for a wrong key or page, not for one missing ticket", async () => {
    const read = (h, over) => h["get-reply-target"](Object.assign({ ticketId: "5", host: HOST }, over));
    expect(await read(setup(() => ({ status: 401 })).handlers)).toMatchObject({ stop: true });
    expect((await read(setup(() => ({ status: 404 })).handlers)).stop).toBeUndefined();
    expect((await read(setup(() => ({ status: 500 })).handlers)).stop).toBeUndefined();
    const wrong = setup(created);
    expect(await read(wrong.handlers, { host: "other.freshservice.com" })).toMatchObject({ stop: true });
    expect(wrong.requests).toEqual([]);
  });
});
