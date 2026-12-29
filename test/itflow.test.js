"use strict";

// The ITFlow plugin: the address setting, ticket detection, the page scripts
// (run against the stub page in test/page-dom.js with a fake TinyMCE), and the
// search and Quick Actions requests made in the ITFlow tab (with a fake fetch).
// None of this has run against a live ITFlow server.

const main = require("../plugins/itflow/main");
const itf = require("../plugins/itflow/renderer");
const { makePage, el } = require("./page-dom");

const ORIGIN = "https://itflow.example.com";
const TICKET_URL = ORIGIN + "/agent/ticket.php?client_id=3&ticket_id=57";

beforeEach(() => { itf.setSiteUrl(ORIGIN); });
afterEach(() => { delete global.fetch; delete global.DOMParser; });

describe("ITFlow address", () => {
  test.each([
    ["", ""],
    ["itflow.example.com", ORIGIN],
    ["https://ITFlow.example.com/", ORIGIN],
    ["https://itflow.example.com:8443", ORIGIN + ":8443"],
    ["http://itflow.example.com", null],
    ["https://itflow.example.com/agent", null],
    ["https://me@itflow.example.com", null],
    ["https://acme.freshservice.com", null],
    ["na.myconnectwise.net", null],
  ])("%p → %p", (raw, expected) => {
    expect(main.normalizeUrl(raw)).toBe(expected);
    expect(itf.normalizeUrl(raw)).toBe(expected);
  });

  test("only a saved, normalised address is accepted, and its host is claimed", () => {
    expect(main.validateSettings({ itflowUrl: ORIGIN })).toBe(true);
    expect(main.validateSettings({ itflowUrl: ORIGIN + "/" })).toBe(false);
    expect(main.siteHosts({ itflowUrl: ORIGIN + ":8443" })).toEqual(["itflow.example.com"]);
    expect(main.siteHosts({ itflowUrl: "" })).toEqual([]);
  });

  test("nothing matches until an address is set; look-alikes and other ports don't", () => {
    expect(itf.matchesUrl(TICKET_URL)).toBe(true);
    expect(itf.matchesUrl("https://itflow.example.com.evil.test/agent/")).toBe(false);
    expect(itf.matchesUrl("https://itflow.example.com:8443/agent/")).toBe(false);
    expect(itf.matchesUrl("http://itflow.example.com/agent/")).toBe(false);
    itf.setSiteUrl("");
    expect(itf.matchesUrl(TICKET_URL)).toBe(false);
    expect(itf.ticketUrl("ITF-1042", {})).toBeNull();
  });

  test("links and quick-open", () => {
    expect(itf.recordLink(TICKET_URL)).toBe(ORIGIN + "/agent/ticket.php?ticket_id=57");
    expect(itf.recordLink(ORIGIN + "/client/ticket.php?id=57&ticket_id=57")).toBeNull();
    expect(itf.ticketUrl("itf-1042", {})).toBe(ORIGIN + "/agent/global_search.php?query=%231042");
    expect(itf.ticketUrl("1042", { active: true })).toBe(ORIGIN + "/agent/global_search.php?query=%231042");
    expect(itf.ticketUrl("1042", {})).toBeNull();
  });
});

function ticketPage(opts) {
  const o = opts || {};
  const body = [el("div.ticket-layout")];
  if (o.reference !== null) {
    body.push(el("button", { attrs: { "data-copy-text": o.reference || "TCK-1042", "data-copy-said": "Ticket number copied - TCK-1042" } }));
  }
  return makePage({ body: body.concat(o.body || []), url: o.url || TICKET_URL, title: o.title, globals: o.globals });
}

describe("ITFlow ticket detection", () => {
  test("files notes under the ticket number, not ticket_id", () => {
    expect(ticketPage().run(itf.RECORD_SCRIPT)).toEqual({ ticket: "ITF-1042", kind: "ticket", id: "57", label: "TCK-1042", source: "copy-button" });
  });

  test("falls back to the page title, and finds nothing without a number", () => {
    expect(ticketPage({ reference: null, title: "TCK-88 - Printer" }).run(itf.RECORD_SCRIPT).ticket).toBe("ITF-88");
    expect(ticketPage({ reference: null, title: "Acme - Ticket" }).run(itf.RECORD_SCRIPT)).toBeNull();
  });

  test("ignores the client portal", () => {
    expect(ticketPage({ url: ORIGIN + "/client/ticket.php?ticket_id=57" }).run(itf.RECORD_SCRIPT)).toBeNull();
  });

  test("collects the request and replies, marking internal notes", () => {
    const msg = (cls, name, text) => el("article.ticket-msg." + cls, { children: [
      el("span.ticket-msg-name", { text: name }),
      el("div.ticket-msg-body", { text: text }),
    ] });
    const text = ticketPage({ body: [el("h1.ticket-subject", { text: "Printer" }), msg("ticket-msg-request", "Pat", "It jams"), msg("ticket-msg-internal", "Sam", "Ordered a roller")] })
      .run(itf.SCRAPE_SCRIPT);
    expect(text).toContain("Subject: Printer");
    expect(text).toContain("[Request - Pat]\nIt jams");
    expect(text).toContain("[Internal note - Sam]\nOrdered a roller");
  });

  test("reads the contact and subject for canned response placeholders", () => {
    const page = ticketPage({ body: [el("div", { attrs: { "data-ticket-contact": "" }, children: [el("a.fw-bold", { text: "Pat Lee" })] }), el("h1.ticket-subject", { text: "Printer" })] });
    expect(page.run(itf.REPLY_CONTEXT_SCRIPT)).toEqual({ requester: "Pat Lee", requesterFirstName: "Pat", subject: "Printer" });
  });
});

function fakeTinymce(content) {
  const handlers = {};
  const editor = {
    initialized: true,
    content: content || "",
    inserted: [],
    saved: 0,
    getContent: (o) => (o && o.format === "text" ? editor.content.replace(/<[^>]*>/g, "") : editor.content),
    setContent: (html) => { editor.content = html; editor.fire("change"); },
    insertContent: (html) => { editor.inserted.push(html); },
    save: () => { editor.saved++; },
    hasFocus: () => true,
    undoManager: { transact: (fn) => fn() },
    selection: { getRng: () => ({ collapsed: true, startOffset: 0 }) },
    on: (names, fn) => { names.split(" ").forEach((n) => { (handlers[n] = handlers[n] || []).push(fn); }); },
    fire: (name) => { (handlers[name] || []).forEach((fn) => fn()); },
  };
  return { editor, tinymce: { get: (id) => (id === "ticket_reply" ? editor : null) } };
}

describe("ITFlow reply box", () => {
  function withEditor(content, hidden) {
    const fake = fakeTinymce(content);
    const composer = el("div", { attrs: { id: "replyComposer" }, style: hidden ? { display: "none" } : {} });
    return { fake, composer, page: ticketPage({ body: [composer], globals: { tinymce: fake.tinymce } }) };
  }

  test("a hidden composer counts as no editor", () => {
    const { page } = withEditor("<p>draft</p>", true);
    expect(page.run(itf.NOTES_READ_SCRIPT)).toBeNull();
    expect(page.run(itf.buildPushScript("x"))).toBeNull();
    expect(page.run(itf.buildReplyInsertScript("x"))).toBeNull();
  });

  test("reads and writes through TinyMCE, escaping plain text", () => {
    const { page, fake } = withEditor("<p>Hello</p>");
    expect(page.run(itf.NOTES_READ_SCRIPT)).toEqual({ type: "editor", text: "Hello", html: "<p>Hello</p>" });
    expect(page.run(itf.buildPushScript("a <b>\nc\n\nd"))).toEqual({ type: "editor" });
    expect(fake.editor.content).toBe("<p>a &lt;b&gt;<br>c</p><p>d</p>");
    expect(fake.editor.saved).toBe(1);
    expect(page.window.__itflowSyncPushing).toBe(false);
  });

  test("inserts a canned response at the cursor without replacing", () => {
    const { page, fake } = withEditor("<p>Hi</p>");
    expect(page.run(itf.buildReplyInsertScript("Thanks <all>"))).toEqual({ type: "editor" });
    expect(fake.editor.inserted).toEqual(["Thanks &lt;all&gt;"]);
    expect(fake.editor.content).toBe("<p>Hi</p>");
  });

  test("the watcher reports typing and ignores a push", async () => {
    const { page, fake } = withEditor("<p>Hi</p>");
    page.document.addEventListener = () => {};
    page.run(itf.WATCHER_SCRIPT);
    page.run(itf.buildPushScript("pushed"));
    fake.editor.content = "<p>typed</p>";
    fake.editor.fire("input");
    await new Promise((r) => setTimeout(r, 200));
    expect(page.messages(itf.WATCHER_PREFIX)).toEqual([
      { kind: "fields", type: "editor" },
      { kind: "input", field: "editor", text: "typed", html: "<p>typed</p>" },
    ]);
  });
});

// A response as fetch gives it.
function reply(body, { status = 200, url = "" } = {}) {
  return { ok: status < 400, status, url, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) };
}

// A fake ITFlow ticket: state the requests change, and the page showing it.
function fakeServer({ status = 2, openTasks = false, closed = false, badField = "", deadAfterWrite = false } = {}) {
  const state = { status, priority: "Low", agent: "0" };
  const calls = [];
  global.fetch = async (path, init) => {
    calls.push([path, init]);
    if (path.startsWith("/agent/ticket.php")) {
      if (deadAfterWrite && calls.length > 1) throw new Error("offline");
      return reply("page");
    }
    if (path.startsWith("/agent/post.php?resolve_ticket")) { if (!openTasks) state.status = 4; return reply("ok"); }
    if (path.startsWith("/agent/post.php?reopen_ticket")) { state.status = 2; return reply("ok"); }
    const form = init.body;
    if (form.get("field") === badField) return reply("<html>oops</html>");
    const key = { priority: "priority", assignee: "agent", status: "status" }[form.get("field")];
    state[key] = key === "status" ? Number(form.get("value")) : form.get("value");
    return reply({ records: {} });
  };
  global.DOMParser = class {
    parseFromString() {
      const picker = (field, value) => el("button", { attrs: { "data-quick-pick": field, "data-quick-id": "57", "data-quick-current": value, "data-csrf": "tok3n" } });
      const body = [el("h1.ticket-subject", { text: "Printer" }), el("span", { text: "Open", attrs: { "data-ticket-status-for": "57", "data-status-id": String(state.status) } })];
      if (!closed) body.push(picker("priority", state.priority), picker("assignee", state.agent));
      return makePage({ body }).document;
    }
  };
  return { state, calls };
}

function scriptPage() {
  return makePage({ url: TICKET_URL });
}

describe("ITFlow requests in the signed-in tab", () => {
  test("search keeps only ticket results on this server", async () => {
    global.fetch = async () => reply({ groups: [{ key: "tickets", items: [
      { ref: "TCK-1042", title: "Printer jam", context: "Acme", badge: { text: "Open" }, url: "/agent/ticket.php?client_id=3&ticket_id=57" },
      { ref: "X", title: "Elsewhere", url: "https://evil.test/agent/ticket.php?ticket_id=1" },
    ] }] });
    const res = await scriptPage().run(itf.buildSearchScript(ORIGIN, "printer"));
    expect(itf.formatSearchResults(res.items, "printer", ORIGIN)).toEqual([{
      id: "57", label: "TCK-1042", subject: "Printer jam", requester: "Acme", requesterEmail: "", status: "Open",
      priority: "", updatedAt: "", matches: ["subject"], url: ORIGIN + "/agent/ticket.php?client_id=3&ticket_id=57",
    }]);
  });

  test("a sign-in page, another shape or another server is an error", async () => {
    global.fetch = async () => reply('<input type="password">', { url: ORIGIN + "/login.php" });
    expect((await scriptPage().run(itf.buildSearchScript(ORIGIN, "a"))).error).toMatch(/Sign in/);
    global.fetch = async () => reply({ results: [] });
    expect((await scriptPage().run(itf.buildSearchScript(ORIGIN, "a"))).error).toMatch(/answers differently/);
    global.fetch = async () => { throw new Error("should not be called"); };
    expect((await makePage({ url: "https://evil.test/" }).run(itf.buildSearchScript(ORIGIN, "a"))).error).toMatch(/no longer on ITFlow/);
  });

  test("changes priority and agent, and never hands the token back", async () => {
    const server = fakeServer();
    const res = await scriptPage().run(itf.buildUpdateScript(ORIGIN, "57", { priority: "High", agentId: 7 }));
    expect(res.ok).toBe(true);
    expect(res.state).toMatchObject({ priority: "High", agentId: 7 });
    expect(JSON.stringify(res)).not.toContain("tok3n");
    const posts = server.calls.filter((c) => c[1] && c[1].method === "POST");
    expect(posts.map((c) => c[1].body.get("csrf_token"))).toEqual(["tok3n", "tok3n"]);
  });

  test("resolves with the page's link, and says so when open tasks refuse it", async () => {
    fakeServer();
    expect((await scriptPage().run(itf.buildUpdateScript(ORIGIN, "57", { status: 4 }))).state.status).toBe(4);
    fakeServer({ openTasks: true });
    expect((await scriptPage().run(itf.buildUpdateScript(ORIGIN, "57", { status: 4 }))).error).toMatch(/open tasks/);
  });

  test("reopens a resolved ticket before setting another status", async () => {
    const server = fakeServer({ status: 4 });
    const res = await scriptPage().run(itf.buildUpdateScript(ORIGIN, "57", { status: 3 }));
    expect(res.state.status).toBe(3);
    expect(server.calls.some((c) => c[0].startsWith("/agent/post.php?reopen_ticket=57&csrf_token=tok3n"))).toBe(true);
  });

  test("never says nothing was changed once something was written", async () => {
    fakeServer({ badField: "assignee" });
    const partial = await scriptPage().run(itf.buildUpdateScript(ORIGIN, "57", { priority: "High", agentId: 7 }));
    expect(partial.error).toMatch(/^Saved the priority only\. /);
    expect(partial.error).not.toMatch(/nothing was changed/);
    expect(partial.state.priority).toBe("High");

    fakeServer({ deadAfterWrite: true });
    const unread = await scriptPage().run(itf.buildUpdateScript(ORIGIN, "57", { status: 4 }));
    expect(unread.error).toMatch(/may have been saved/);
    expect(unread.error).not.toMatch(/nothing was changed/);
  });

  test("says what saved when resolve is refused", async () => {
    fakeServer({ openTasks: true });
    const res = await scriptPage().run(itf.buildUpdateScript(ORIGIN, "57", { priority: "High", status: 4 }));
    expect(res.error).toMatch(/^Saved the priority only\. ITFlow did not resolve/);
    expect(res.state).toMatchObject({ priority: "High", status: 2 });
  });

  test("the panel gets the visible ticket number, this tab's own agent and the refresh flag", async () => {
    const tab = (me, refreshed) => ({
      getURL: () => TICKET_URL,
      executeJavaScript: async (script) => {
        if (script.includes("quick_pick_options=1")) return { statuses: [], agents: [{ value: String(me), label: "A (me)" }] };
        const state = { status: 2, priority: "Low", agentId: me, subject: "x" };
        return script.includes("quick_pick_set") ? { ok: true, state, refreshed } : { state };
      },
    });
    itf.setApiForTests({ browser: { getTabs: () => [] } });
    const actions = itf.adapter.ticketActions;
    const record = { id: "57", label: "TCK-1042" };
    expect((await actions.get({ webview: tab(7), record })).ticket).toMatchObject({ id: 57, label: "TCK-1042", me: 7 });
    expect((await actions.get({ webview: tab(8), record })).ticket.me).toBe(8);
    expect((await actions.update({ webview: tab(7, false), record }, { priority: 1 })).pageRefreshed).toBe(false);
    expect((await actions.update({ webview: tab(7, true), record }, { priority: 1 })).pageRefreshed).toBe(true);
  });

  test("searches ITF- and one-digit numbers in the form ITFlow knows", async () => {
    const asked = [];
    const webview = { executeJavaScript: async (script) => { asked.push(/encodeURIComponent\(("[^"]*")\)/.exec(script)[1]); return { items: [] }; } };
    itf.setApiForTests({ browser: { getTabs: () => [{ url: TICKET_URL, webview, active: true }] } });
    for (const term of ["ITF-7", "itf1042", "7", "1042", "TCK-1042", "printer"]) await itf.adapter.ticketSearch.search(term);
    expect(asked.map((a) => JSON.parse(a))).toEqual(["#7", "#1042", "#7", "1042", "TCK-1042", "printer"]);
  });

  test("a closed ticket has nothing to change", async () => {
    fakeServer({ closed: true });
    expect((await scriptPage().run(itf.buildStateScript(ORIGIN, "57"))).error).toMatch(/closed or read only/);
  });

  test("changes nothing when the tab moved to another ticket", async () => {
    const server = fakeServer();
    const res = await scriptPage().run(itf.buildUpdateScript(ORIGIN, "99", { priority: "High" }));
    expect(res.error).toMatch(/moved/);
    expect(server.calls).toHaveLength(0);
  });
});

describe("ITFlow choices", () => {
  test("adds Resolved, drops Unassigned and finds me", () => {
    const options = itf.formatOptions({
      statuses: [{ value: "2", label: "Open" }, { value: "3", label: "On Hold" }],
      agents: [{ value: "0", label: "Unassigned" }, { value: "7", label: "Sam (me)" }, { value: "8", label: "Pat" }],
    });
    expect(options.statuses.map((s) => s.label)).toEqual(["Open", "On Hold", "Resolved"]);
    expect(options.agents).toEqual([{ id: 7, name: "Sam", email: "" }, { id: 8, name: "Pat", email: "" }]);
    expect(options.me).toBe(7);
    expect(itf.formatTicket("57", { status: 1, statusName: "New", priority: "Urgent", agentId: null, subject: "x" }, options))
      .toMatchObject({ id: 57, priority: 4, status: 1, statuses: expect.arrayContaining([{ value: 1, label: "New" }]) });
  });

  test("search needs an open ITFlow tab and never opens one", async () => {
    itf.setApiForTests({ browser: { getTabs: () => [] } });
    expect(itf.adapter.ticketSearch.ready()).toBe(false);
    expect(await itf.adapter.ticketSearch.search("printer")).toEqual({ error: "Open an ITFlow tab and sign in first." });
  });
});
