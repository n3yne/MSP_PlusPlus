"use strict";

const cwMain = require("../plugins/connectwise-manage/main");
const cw = require("../plugins/connectwise-manage/renderer");

// Placeholders only — never real keys.
const FAKE_PUBLIC = "pubTestKey1";
const FAKE_PRIVATE = "privTestKey1";
const FAKE_CLIENT = "12345678-abcd-1234-abcd-1234567890ab";

describe("connectwise API settings helpers", () => {
  test("normalizeSite keeps a bare host and refuses others' hosts", () => {
    expect(cwMain.normalizeSite("https://NA.myconnectwise.net/v4_6_release/ConnectWise.aspx")).toBe("na.myconnectwise.net");
    expect(cwMain.normalizeSite("cw.acme.com")).toBe("cw.acme.com");
    expect(cwMain.normalizeSite("")).toBe("");
    expect(cwMain.normalizeSite("acme.freshservice.com")).toBeNull();
    expect(cwMain.normalizeSite("https://user:pw@cw.acme.com")).toBeNull();
    expect(cwMain.normalizeSite("cw.acme.com:8443")).toBeNull();
  });

  test("cloud sites call the api- host; servers call themselves", () => {
    expect(cwMain.apiHostFor("na.myconnectwise.net")).toBe("api-na.myconnectwise.net");
    expect(cwMain.apiHostFor("api-eu.myconnectwise.net")).toBe("api-eu.myconnectwise.net");
    expect(cwMain.apiHostFor("cw.acme.com")).toBe("cw.acme.com");
    expect(cwMain.siteHostsFor("api-na.myconnectwise.net")).toEqual(["api-na.myconnectwise.net", "na.myconnectwise.net"]);
  });

  test("the API site falls back to the Custom URL", () => {
    expect(cwMain.effectiveSite({ cwApiSite: "na.myconnectwise.net", cwCustomHost: "cw.acme.com" })).toBe("na.myconnectwise.net");
    expect(cwMain.effectiveSite({ cwCustomHost: "cw.acme.com" })).toBe("cw.acme.com");
    expect(cwMain.effectiveSite({})).toBe("");
  });

  test("validateSettings checks each API field", () => {
    const v = cwMain.validateSettings;
    expect(v({ cwApiSite: "na.myconnectwise.net", cwApiCompany: "acme", cwApiPublicKey: FAKE_PUBLIC, cwApiClientId: FAKE_CLIENT, cwApiMember: "jsmith" })).toBe(true);
    expect(v({ cwApiSite: "https://na.myconnectwise.net" })).toBe(false);
    expect(v({ cwApiCompany: "acme co" })).toBe(false);
    expect(v({ cwApiPublicKey: "abc-def" })).toBe(false);
    expect(v({ cwApiClientId: "not-a-guid" })).toBe(false);
    expect(v({ cwApiMember: "j smith" })).toBe(false);
    expect(v({ cwApiEnabled: "yes" })).toBe(false);
    expect(v({ cwApiPrivateKey: "x".repeat(201) })).toBe(false);
  });

  test("a binding keeps each part it already had", () => {
    const settings = { cwApiSite: "evil.example.com", cwApiCompany: "Other", cwApiPublicKey: "zzz" };
    expect(cwMain.mergeBinding("na.myconnectwise.net|acme|pub", settings)).toBe("na.myconnectwise.net|acme|pub");
    expect(cwMain.mergeBinding("na.myconnectwise.net||", settings)).toBe("na.myconnectwise.net|other|zzz");
    expect(cwMain.bindingMismatch("na.myconnectwise.net|acme|pub", { cwApiSite: "na.myconnectwise.net", cwApiCompany: "ACME", cwApiPublicKey: "pub" })).toBe("");
    expect(cwMain.bindingMismatch("na.myconnectwise.net|acme|pub", settings)).toBe("site, company ID, public key");
  });

  test("a search term is a ticket number or safe conditions", () => {
    expect(cwMain.parseSearchTerm("CW-12345")).toEqual({ id: "12345" });
    expect(cwMain.parseSearchTerm("#0042")).toEqual({ id: "42" });
    expect(cwMain.parseSearchTerm("a")).toBeNull();
    const p = cwMain.parseSearchTerm('printer "jam" 100%\\');
    expect(p.text).toBe("printer jam 100");
    expect(p.conditions).toBe('summary like "%printer jam 100%" OR contactName like "%printer jam 100%" OR ' +
      'contactEmailAddress like "%printer jam 100%" OR company/name like "%printer jam 100%"');
  });

  test("Retry-After is read as seconds or a date, within limits", () => {
    expect(cwMain.retryAfterSeconds("12")).toBe(12);
    expect(cwMain.retryAfterSeconds(null)).toBe(30);
    expect(cwMain.retryAfterSeconds("9999")).toBe(300);
    const now = Date.parse("2026-12-01T12:00:00Z");
    expect(cwMain.retryAfterSeconds("Tue, 01 Dec 2026 12:00:45 GMT", now)).toBe(45);
  });

  test("Quick Actions changes become a JSON Patch", () => {
    expect(cwMain.buildTicketPatch({ status: 5, priority: 2, agentId: 9 })).toEqual([
      { op: "replace", path: "status", value: { id: 5 } },
      { op: "replace", path: "priority", value: { id: 2 } },
      { op: "replace", path: "owner", value: { id: 9 } },
    ]);
    expect(cwMain.buildTicketPatch({ agentId: null })).toEqual([{ op: "replace", path: "owner", value: null }]);
    expect(cwMain.buildTicketPatch({ groupId: 3 })).toEqual([]);
  });

  test("a ticket brings its board's statuses, keeping its own", () => {
    const t = { id: 7, summary: "S", status: { id: 99, name: "Odd" }, priority: { id: 2 }, owner: null, board: { id: 1, name: "Help Desk" }, _info: { lastUpdated: "2026-12-01T10:00:00Z" } };
    const state = cwMain.formatTicketState(t, cwMain.formatStatuses([
      { id: 1, name: "New" }, { id: 2, name: "Old", inactive: true }, { id: 3, name: ">Closed", closedStatus: true },
    ]));
    expect(state).toMatchObject({ id: 7, status: 99, priority: 2, agentId: null, groupId: null, board: "Help Desk", updatedAt: "2026-12-01T10:00:00Z" });
    expect(state.statuses).toEqual([
      { value: 99, label: "Odd", closed: false },
      { value: 1, label: "New", closed: false },
      { value: 3, label: ">Closed", closed: true },
    ]);
  });

  test("a time entry ends now and starts the minutes before", () => {
    const now = new Date("2026-12-01T15:30:00.250Z");
    expect(cwMain.buildTimeEntry({ id: "42", minutes: 90, note: " Fixed it ", billable: false }, "jsmith", now)).toEqual({
      chargeToId: 42,
      chargeToType: "ServiceTicket",
      timeStart: "2026-12-01T14:00:00Z",
      timeEnd: "2026-12-01T15:30:00Z",
      notes: "Fixed it",
      billableOption: "DoNotBill",
      member: { identifier: "jsmith" },
    });
    const plain = cwMain.buildTimeEntry({ id: "42", minutes: 5 }, "", now);
    expect(plain.notes).toBeUndefined();
    expect(plain.member).toBeUndefined();
    expect(plain.billableOption).toBeUndefined();
  });

  test("preview and text read notes by who wrote them", () => {
    const t = { id: 7, summary: "VPN down", status: { name: "New" }, priority: { name: "P2" }, owner: { name: "Pat Lee" },
      contactName: "Sam Doe", company: { name: "Acme" }, board: { name: "Help Desk" } };
    const p = cwMain.formatTicketPreview(t, { text: "It still fails", contact: { name: "Sam Doe" }, dateCreated: "2026-12-01T09:00:00Z" });
    expect(p).toMatchObject({ subject: "VPN down", status: "New", agent: "Pat Lee", requester: "Sam Doe" });
    expect(p.lastReply).toEqual({ type: "requester", from: "Sam Doe", at: "2026-12-01T09:00:00Z", snippet: "It still fails" });
    const text = cwMain.formatTicketText(t, [
      { text: "Can't connect", detailDescriptionFlag: true, contact: { name: "Sam Doe" } },
      { text: "Reset tunnel", internalAnalysisFlag: true, member: { name: "Pat Lee" } },
    ]);
    expect(text).toContain("Ticket #7: VPN down");
    expect(text).toContain("[Description — Sam Doe]\nCan't connect");
    expect(text).toContain("[Internal note — Pat Lee]\nReset tunnel");
  });
});

describe("connectwise API handlers", () => {
  let handlers;
  let settings;
  let transformer;
  let realFetch;

  function initPlugin() {
    handlers = {};
    cwMain.init({
      handle: (name, fn) => { handlers[name] = fn; },
      getSettings: () => settings,
      on: () => {},
      encryptCredential: (v) => "enc:" + v,
      decryptCredential: (v) => v.replace(/^enc:/, ""),
      registerSettingsTransformer: (fn) => { transformer = fn; },
      log: () => {},
    });
  }

  function jsonResponse(body, status = 200, headers = {}) {
    return { ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] || null }, json: async () => body };
  }

  beforeEach(() => {
    realFetch = global.fetch;
    settings = {
      cwApiSite: "na.myconnectwise.net", cwApiCompany: "acme", cwApiPublicKey: FAKE_PUBLIC,
      cwApiPrivateKeyEncrypted: "enc:" + FAKE_PRIVATE, cwApiPrivateKeyBinding: "na.myconnectwise.net|acme|" + FAKE_PUBLIC.toLowerCase(),
      cwApiClientId: FAKE_CLIENT, cwApiMember: "jsmith",
    };
    initPlugin();
  });

  afterEach(() => { global.fetch = realFetch; });

  test("the transformer encrypts a new private key and ties it", async () => {
    const out = await transformer({ cwApiPrivateKey: FAKE_PRIVATE, cwApiSite: "na.myconnectwise.net", cwApiCompany: " acme ", cwApiPublicKey: FAKE_PUBLIC, cwApiClientId: FAKE_CLIENT.toUpperCase() });
    expect(out.cwApiPrivateKey).toBeUndefined();
    expect(out.cwApiPrivateKeyEncrypted).toBe("enc:" + FAKE_PRIVATE);
    expect(out.cwApiPrivateKeyBinding).toBe("na.myconnectwise.net|acme|" + FAKE_PUBLIC.toLowerCase());
    expect(out.cwApiCompany).toBe("acme");
    expect(out.cwApiClientId).toBe(FAKE_CLIENT);
  });

  test("changing the site keeps the key tied to the old one", async () => {
    const out = await transformer(Object.assign({}, settings, { cwApiSite: "evil.example.com", cwApiPrivateKeyBinding: "evil.example.com||" }));
    expect(out.cwApiPrivateKeyBinding).toBe(settings.cwApiPrivateKeyBinding);
  });

  test("removing the key removes its tie", async () => {
    const out = await transformer({ cwApiSite: "na.myconnectwise.net", cwApiPrivateKeyBinding: "x|y|z" });
    expect(out.cwApiPrivateKeyBinding).toBeUndefined();
  });

  test("nothing is sent until everything is set up", async () => {
    global.fetch = jest.fn();
    settings = Object.assign({}, settings, { cwApiClientId: "" });
    const res = await handlers["search-tickets"]({ term: "printer" });
    expect(res.skipped).toBe(true);
    expect(res.error).toMatch(/Client ID/);
    settings = Object.assign({}, settings, { cwApiClientId: FAKE_CLIENT, cwApiSite: "cw.other.com" });
    const moved = await handlers["search-tickets"]({ term: "printer" });
    expect(moved.error).toMatch(/private key again/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("requests go to the api- host with the keys and Client ID", async () => {
    global.fetch = jest.fn(async () => jsonResponse([{ id: 5, summary: "Printer jam", contactName: "Sam", status: { name: "New" } }]));
    const res = await handlers["search-tickets"]({ term: "printer" });
    expect(res.tickets).toHaveLength(1);
    expect(res.tickets[0]).toMatchObject({ id: 5, subject: "Printer jam", matches: ["subject"] });
    expect(res.site).toBe("na.myconnectwise.net");
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toMatch(/^https:\/\/api-na\.myconnectwise\.net\/v4_6_release\/apis\/3\.0\/service\/tickets\?/);
    expect(decodeURIComponent(url)).toContain('summary like "%printer%"');
    expect(init.headers.clientId).toBe(FAKE_CLIENT);
    expect(init.headers.Authorization).toBe("Basic " + Buffer.from("acme+" + FAKE_PUBLIC + ":" + FAKE_PRIVATE).toString("base64"));
  });

  test("a ticket on another site or company is refused without a call", async () => {
    global.fetch = jest.fn();
    const other = await handlers["preview-ticket"]({ ticketId: "5", host: "eu.myconnectwise.net" });
    expect(other.skipped).toBe(true);
    const company = await handlers["preview-ticket"]({ ticketId: "5", host: "na.myconnectwise.net", company: "Globex" });
    expect(company.error).toMatch(/Globex/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("a 429 pauses every call for the time asked", async () => {
    global.fetch = jest.fn(async () => jsonResponse({}, 429, { "retry-after": "20" }));
    const first = await handlers["preview-ticket"]({ ticketId: "5" });
    expect(first.error).toMatch(/limiting API calls \(429\).*20 seconds/);
    const calls = global.fetch.mock.calls.length;
    const second = await handlers["search-tickets"]({ term: "12" });
    expect(second.error).toMatch(/limiting API calls/);
    expect(global.fetch.mock.calls.length).toBe(calls);
  });

  test("assign to me resolves the member ID and patches the owner", async () => {
    initPlugin(); // fresh caches and no pause from the test before
    global.fetch = jest.fn(async (url, init) => {
      if (url.includes("/system/members")) return jsonResponse([{ id: 31, identifier: "JSmith", firstName: "Jo", lastName: "Smith" }]);
      if (url.includes("/statuses")) return jsonResponse([{ id: 1, name: "New" }]);
      if (init && init.method === "PATCH") return jsonResponse({});
      return jsonResponse({ id: 8, summary: "S", board: { id: 4 }, status: { id: 1, name: "New" }, owner: { id: 31, name: "Jo Smith" } });
    });
    const res = await handlers["update-ticket"]({ ticketId: "8", changes: { agentId: "me" } });
    expect(res.ok).toBe(true);
    expect(res.ticket.agentId).toBe(31);
    const patch = global.fetch.mock.calls.find((c) => c[1] && c[1].method === "PATCH");
    expect(JSON.parse(patch[1].body)).toEqual([{ op: "replace", path: "owner", value: { id: 31 } }]);
  });

  test("a time entry is posted for the ticket", async () => {
    initPlugin();
    global.fetch = jest.fn(async () => jsonResponse({ id: 1 }));
    const res = await handlers["add-time-entry"]({ ticketId: "8", minutes: 45, note: "Done", billable: true, host: "na.myconnectwise.net" });
    expect(res).toEqual({ ok: true, timeSpent: "45m" });
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toMatch(/\/time\/entries$/);
    expect(JSON.parse(init.body)).toMatchObject({ chargeToId: 8, chargeToType: "ServiceTicket", notes: "Done", billableOption: "Billable", member: { identifier: "jsmith" } });
    expect((await handlers["add-time-entry"]({ ticketId: "8", minutes: 0 })).error).toMatch(/1 minute/);
  });
});

describe("connectwise adapter API parts", () => {
  afterEach(() => cw.setApiForTests(null));

  test("the adapter offers search, actions and previews", () => {
    expect(typeof cw.adapter.ticketSearch.search).toBe("function");
    expect(typeof cw.adapter.ticketActions.get).toBe("function");
    expect(cw.adapter.ticketPreview.supports({ key: "CW-123" })).toBe(true);
    expect(cw.adapter.ticketPreview.supports({ id: "#55" })).toBe(true);
    expect(cw.adapter.ticketPreview.supports({ kind: "change", id: "5" })).toBe(false);
    expect(cw.adapter.timeEntry.billable).toBe(true);
  });

  test("company and host are read from a tab URL", () => {
    expect(cw.companyFromUrl("https://na.myconnectwise.net/v4_6_release/x?companyName=acme&service_recid=1")).toBe("acme");
    expect(cw.companyFromUrl("https://na.myconnectwise.net/v4_6_release/ConnectWise.aspx#companyName=acme")).toBe("acme");
    expect(cw.companyFromUrl("https://na.myconnectwise.net/")).toBe("");
    expect(cw.pageHost("api-na.myconnectwise.net")).toBe("na.myconnectwise.net");
  });

  test("result links use an open tab of the same company, else the API site", () => {
    const link = cw.apiTicketLinker({ site: "api-na.myconnectwise.net", company: "acme" }, [
      "https://na.myconnectwise.net/v4_6_release/ConnectWise.aspx?companyName=globex",
      "https://na.myconnectwise.net/v4_6_release/ConnectWise.aspx?companyName=acme",
    ]);
    expect(link(5)).toBe("https://na.myconnectwise.net/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=5&companyName=acme");
    const none = cw.apiTicketLinker({ site: "cw.acme.com", company: "acme" }, []);
    expect(none(6)).toBe("https://cw.acme.com/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=6&companyName=acme");
  });

  test("logging time uses the API, and fills the page when it isn't set up", async () => {
    const invoke = jest.fn(async () => ({ ok: true, timeSpent: "30m" }));
    cw.setApiForTests({ invoke });
    const record = { ticket: "CW-9", kind: "ticket", id: "9", label: "Ticket #9" };
    const ok = await cw.logTimeEntry({ record, minutes: 30, note: "n", billable: true, url: "https://na.myconnectwise.net/x" });
    expect(ok).toEqual({ ok: true, message: "Added a 30m time entry to Ticket #9 in ConnectWise." });
    expect(invoke).toHaveBeenCalledWith("connectwise-manage", "add-time-entry", expect.objectContaining({ ticketId: "9", minutes: 30, host: "na.myconnectwise.net" }));

    invoke.mockImplementation(async () => ({ skipped: true, error: "not set up" }));
    const webview = { executeJavaScript: jest.fn(async () => ({ field: "Actual Hours" })) };
    const filled = await cw.logTimeEntry({ record, minutes: 30, webview, url: "https://na.myconnectwise.net/x" });
    expect(filled.ok).toBe(true);
    expect(filled.message).toMatch(/Filled 0\.50 hours/);

    invoke.mockImplementation(async () => ({ error: "ConnectWise didn't accept the time entry (400)." }));
    expect((await cw.logTimeEntry({ record, minutes: 30, webview, url: "https://na.myconnectwise.net/x" })).error).toMatch(/400/);
  });

  test("reply placeholders come from the API, else the page", async () => {
    const invoke = jest.fn(async () => ({ requester: "Sam Doe", requesterFirstName: "Sam", subject: "VPN" }));
    cw.setApiForTests({ invoke });
    const record = { ticket: "CW-9", kind: "ticket", id: "9" };
    expect(await cw.readReplyContext({ record, url: "https://na.myconnectwise.net/x" })).toMatchObject({ requesterFirstName: "Sam" });
    invoke.mockImplementation(async () => ({ skipped: true, error: "x" }));
    const webview = { executeJavaScript: jest.fn(async () => ({ requester: "Page Person", subject: "From page" })) };
    expect(await cw.readReplyContext({ record, webview, url: "https://na.myconnectwise.net/x" })).toEqual({ requester: "Page Person", subject: "From page" });
  });
});

describe("connectwise search readiness", () => {
  const ts = require("../plugins/ticket-search/renderer");

  test("the API counts as ready only when every setting is there", () => {
    const full = { cwApiPrivateKeySet: true, cwApiCompany: "acme", cwApiPublicKey: "p", cwApiSite: "na.myconnectwise.net", cwApiClientId: "x" };
    expect(cw.apiReady(full)).toBe(true);
    expect(cw.apiReady(Object.assign({}, full, { cwApiSite: "", cwCustomHost: "cw.acme.com" }))).toBe(true);
    expect(cw.apiReady(Object.assign({}, full, { cwApiEnabled: false }))).toBe(false);
    expect(cw.apiReady(Object.assign({}, full, { cwApiPrivateKeySet: false }))).toBe(false);
    expect(cw.apiReady(Object.assign({}, full, { cwApiClientId: "" }))).toBe(false);
  });

  test("Ticket Search skips a site that isn't set up unless its tab is active", () => {
    const cwSite = { id: "connectwise-manage", ticketSearch: { search() {}, ready: () => false } };
    const fsSite = { id: "freshservice", ticketSearch: { search() {} } };
    expect(ts.pickSite([cwSite, fsSite], null, null)).toBe(fsSite);
    expect(ts.pickSite([cwSite, fsSite], "connectwise-manage", null)).toBe(cwSite);
    expect(ts.pickSite([cwSite], null, null)).toBe(cwSite);
  });
});

describe("connectwise api.fetch (app 0.9.0+)", () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });

  test("uses api.fetch with the same address and headers when the app has it", async () => {
    global.fetch = jest.fn(() => { throw new Error("Node fetch must not be used"); });
    const apiFetch = jest.fn(async () => ({
      ok: true, status: 200, headers: { get: () => null },
      json: async () => [{ id: 5, summary: "Printer jam", contactName: "Sam", status: { name: "New" } }],
    }));
    const handlers = {};
    cwMain.init({
      handle: (name, fn) => { handlers[name] = fn; },
      getSettings: () => ({
        cwApiSite: "na.myconnectwise.net", cwApiCompany: "acme", cwApiPublicKey: FAKE_PUBLIC,
        cwApiPrivateKeyEncrypted: "enc:" + FAKE_PRIVATE, cwApiPrivateKeyBinding: "na.myconnectwise.net|acme|" + FAKE_PUBLIC.toLowerCase(),
        cwApiClientId: FAKE_CLIENT, cwApiMember: "jsmith",
      }),
      on: () => {},
      encryptCredential: (v) => "enc:" + v,
      decryptCredential: (v) => v.replace(/^enc:/, ""),
      registerSettingsTransformer: () => {},
      log: () => {},
      fetch: apiFetch,
    });
    const res = await handlers["search-tickets"]({ term: "printer" });
    expect(res.tickets).toHaveLength(1);
    const [url, init] = apiFetch.mock.calls[0];
    expect(url).toMatch(/^https:\/\/api-na\.myconnectwise\.net\//);
    expect(init.headers.clientId).toBe(FAKE_CLIENT);
    expect(init.headers.Authorization).toBe("Basic " + Buffer.from("acme+" + FAKE_PUBLIC + ":" + FAKE_PRIVATE).toString("base64"));
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
