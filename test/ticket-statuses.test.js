"use strict";

const fsApi = require("../plugins/freshservice/main");
const fsTools = require("../plugins/freshservice/assistant-tools");

// Placeholder only — never a real key.
const FAKE_KEY = "test-key-not-real";

describe("freshservice status name helpers", () => {
  test("cleanStatusNames accepts a number → name map and drops empty names", () => {
    expect(fsApi.cleanStatusNames(undefined)).toEqual({});
    expect(fsApi.cleanStatusNames({ 7: "  Awaiting   Vendor ", 8: " " })).toEqual({ 7: "Awaiting Vendor" });
    expect(fsApi.cleanStatusNames({ x: "Bad" })).toBeNull();
    expect(fsApi.cleanStatusNames({ 0: "Zero" })).toBeNull();
    expect(fsApi.cleanStatusNames({ 7: 5 })).toBeNull();
    expect(fsApi.cleanStatusNames({ 7: "x".repeat(101) })).toBeNull();
    expect(fsApi.cleanStatusNames(["Open"])).toBeNull();
  });

  test("validateSettings checks fsStatusNames", () => {
    expect(fsApi.validateSettings({ fsStatusNames: { 7: "Awaiting Vendor" } })).toBe(true);
    expect(fsApi.validateSettings({ fsStatusNames: "Awaiting Vendor" })).toBe(false);
  });

  test("statusName never leaves a status blank", () => {
    const labels = fsApi.choicesToLabels({ status: [{ value: 2, label: "Open" }, { value: 7, label: "Awaiting Vendor" }] });
    expect(fsApi.statusName(labels, 7)).toBe("Awaiting Vendor");
    expect(fsApi.statusName(labels, 9)).toBe("Status 9");
    expect(fsApi.statusName(null, 3)).toBe("Pending");
    expect(fsApi.statusName(labels, null)).toBe("");
    expect(fsApi.statusName(labels, "7")).toBe("Awaiting Vendor");
  });

  test("applyStatusNames lays typed names over the API's", () => {
    const labels = fsApi.choicesToLabels({});
    const out = fsApi.applyStatusNames(labels, { fsStatusNames: { 3: "Waiting on customer", 8: "Awaiting Vendor" } });
    expect(out.status[3]).toBe("Waiting on customer");
    expect(out.status[8]).toBe("Awaiting Vendor");
    expect(out.status[2]).toBe("Open");
    expect(labels.status[3]).toBe("Pending");
    expect(fsApi.applyStatusNames(labels, {})).toBe(labels);
  });

  test("statusList merges the API list, typed names and unnamed numbers", () => {
    const api = { 2: "Open", 3: "Pending", 4: "Resolved", 5: "Closed", 7: "Awaiting Vendor" };
    const fromAccount = Object.assign({}, api);
    const list = fsApi.statusList(api, fromAccount, { 9: "On Hold" }, [2, 9, 12]);
    expect(list.map((s) => s.value)).toEqual([2, 3, 4, 5, 7, 9, 12]);
    expect(list.find((s) => s.value === 7)).toMatchObject({ label: "Awaiting Vendor", apiName: "Awaiting Vendor", source: "account", closed: false });
    expect(list.find((s) => s.value === 9)).toMatchObject({ label: "On Hold", apiName: "", source: "typed" });
    expect(list.find((s) => s.value === 12)).toMatchObject({ label: "Status 12", apiName: "", source: "unnamed" });
    expect(list.find((s) => s.value === 4).closed).toBe(true);
    const standard = fsApi.statusList(fsApi.choicesToLabels({}).status, {}, {}, []);
    expect(standard.every((s) => s.source === "standard")).toBe(true);
  });

  test("cleanPausedStatuses and validateSettings check fsSlaPausedStatuses", () => {
    expect(fsApi.cleanPausedStatuses(undefined)).toBeUndefined();
    expect(fsApi.cleanPausedStatuses(null)).toBeUndefined();
    expect(fsApi.cleanPausedStatuses([7, 3, 7])).toEqual([3, 7]);
    expect(fsApi.cleanPausedStatuses([])).toEqual([]);
    expect(fsApi.cleanPausedStatuses([0])).toBeNull();
    expect(fsApi.cleanPausedStatuses(["3"])).toBeNull();
    expect(fsApi.cleanPausedStatuses({ 3: true })).toBeNull();
    expect(fsApi.validateSettings({ fsSlaPausedStatuses: [3, 7] })).toBe(true);
    expect(fsApi.validateSettings({ fsSlaPausedStatuses: null })).toBe(true);
    expect(fsApi.validateSettings({ fsSlaPausedStatuses: [1.5] })).toBe(false);
  });

  test("statusList says which statuses stop the SLA clock, guessed or ticked", () => {
    const api = { 2: "Open", 3: "Pending", 4: "Resolved", 5: "Closed", 7: "Awaiting Vendor", 8: "In Progress" };
    const guessed = fsApi.statusList(api, api, {}, []);
    expect(guessed.filter((s) => s.slaPaused).map((s) => s.value)).toEqual([3, 7]);
    expect(guessed.every((s) => s.slaPaused === s.slaPausedGuess)).toBe(true);
    const ticked = fsApi.statusList(api, api, {}, [], [5, 8]);
    expect(ticked.filter((s) => s.slaPaused).map((s) => s.value)).toEqual([8]);
    expect(ticked.filter((s) => s.slaPausedGuess).map((s) => s.value)).toEqual([3, 7]);
    // A typed name counts for the guess.
    const typed = fsApi.statusList(api, api, { 8: "Waiting on customer" }, []);
    expect(typed.find((s) => s.value === 8).slaPaused).toBe(true);
  });

  test("customStatusRangeQuery covers every number above 5 the list doesn't name", () => {
    expect(fsApi.customStatusRangeQuery([2, 3, 4, 5])).toBe("(status:>6)");
    expect(fsApi.customStatusRangeQuery([2, 3, 4, 5, 7, 8])).toBe("(status:6 OR status:>9)");
    expect(fsApi.customStatusRangeQuery([])).toBe("(status:>6)");
  });

  test("the AI filter tool lists the account's statuses", () => {
    const desc = (tools) => tools.find((t) => t.name === "filter_tickets").description;
    expect(desc(fsTools.toolsFor("", { 2: "Open", 7: "Awaiting Vendor" }))).toContain("status (2 Open, 7 Awaiting Vendor)");
    expect(desc(fsTools.toolsFor(""))).toContain("2 Open, 3 Pending, 4 Resolved, 5 Closed, or a custom status number");
    expect(desc(fsTools.TOOLS)).not.toMatch(/\{STATUS_HINT\}/);
    expect(fsTools.formatTicketRow({ id: 1, status: 9 }, fsApi.choicesToLabels({})).status).toBe("Status 9");
  });
});

describe("freshservice ticket-statuses handler", () => {
  let handlers;
  let settings;
  let realFetch;
  const jsonResponse = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body });
  const FORM = { ticket_fields: [{ name: "status", choices: [
    { id: 2, value: "Open" }, { id: 3, value: "Pending" }, { id: 4, value: "Resolved" }, { id: 5, value: "Closed" },
  ] }] };

  beforeEach(() => {
    realFetch = global.fetch;
    settings = { fsApiEnabled: true, fsApiDomain: "acme.freshservice.com", fsApiKeyEncrypted: "enc:" + FAKE_KEY };
    handlers = {};
    fsApi.init({
      handle: (name, fn) => { handlers[name] = fn; },
      getSettings: () => settings,
      encryptCredential: (v) => "enc:" + v,
      decryptCredential: (v) => v.replace(/^enc:/, ""),
      registerSettingsTransformer: () => {},
      log: () => {},
    });
  });
  afterEach(() => { global.fetch = realFetch; });

  test("lists the account's statuses, and a scan finds unnamed ones", async () => {
    const filterUrls = [];
    global.fetch = jest.fn(async (url) => {
      if (url.includes("/ticket_form_fields")) return jsonResponse(FORM);
      if (url.includes("/tickets/filter")) {
        filterUrls.push(decodeURIComponent(url));
        return jsonResponse({ total: 2, tickets: [{ id: 1, status: 7 }, { id: 2, status: 8 }] });
      }
      return jsonResponse({}, 404);
    });
    const plain = await handlers["ticket-statuses"]({});
    expect(plain.fromAccount).toBe(true);
    expect(plain.statuses.map((s) => s.value)).toEqual([2, 3, 4, 5]);
    expect(filterUrls).toEqual([]);

    const scanned = await handlers["ticket-statuses"]({ scan: true });
    expect(filterUrls[0]).toContain("(status:>6)");
    expect(scanned.statuses.filter((s) => s.source === "unnamed").map((s) => s.value)).toEqual([7, 8]);
  });

  test("a scan survives Freshservice refusing a status id the account doesn't have", async () => {
    const filterUrls = [];
    global.fetch = jest.fn(async (url) => {
      if (url.includes("/ticket_form_fields")) return jsonResponse(FORM);
      if (url.includes("/tickets/filter")) {
        filterUrls.push(decodeURIComponent(url));
        if (filterUrls.length === 1) return jsonResponse({ errors: [{ field: "status", message: "It should be one of these values: '6,10,7,2,3,4,5'" }] }, 400);
        return jsonResponse({ total: 1, tickets: [{ id: 1, status: 7 }] });
      }
      return jsonResponse({}, 404);
    });
    const scanned = await handlers["ticket-statuses"]({ scan: true });
    expect(scanned.warnings).toEqual([]);
    expect(filterUrls[1]).toContain("(status:6 OR status:10 OR status:7)");
    expect(scanned.statuses.filter((s) => s.source === "unnamed").map((s) => s.value)).toEqual([6, 7, 10]);
  });

  test("typed names reach previews, search results and quick actions", async () => {
    settings.fsStatusNames = { 7: "Awaiting Vendor" };
    global.fetch = jest.fn(async (url) => {
      if (url.includes("/ticket_form_fields")) return jsonResponse(FORM);
      if (url.includes("/conversations")) return jsonResponse({ conversations: [] });
      if (url.includes("/tickets/42")) return jsonResponse({ ticket: { id: 42, subject: "Printer", status: 7 } });
      if (url.includes("/agents/me")) return jsonResponse({ agent: { id: 9 } });
      if (url.includes("/agents?") || url.includes("/groups?")) return jsonResponse({ agents: [], groups: [] });
      return jsonResponse({}, 404);
    });
    const preview = await handlers["preview-ticket"]({ ticketId: "42" });
    expect(preview.preview.status).toBe("Awaiting Vendor");
    const options = await handlers["get-ticket-options"]({});
    expect(options.statuses.find((s) => s.value === 7)).toEqual({ value: 7, label: "Awaiting Vendor" });

    // A name changed in Settings isn't hidden by the cached options.
    settings.fsStatusNames = { 7: "With vendor" };
    const again = await handlers["get-ticket-options"]({});
    expect(again.statuses.find((s) => s.value === 7).label).toBe("With vendor");

    // The status seen on the preview is listed even without a scan.
    settings.fsStatusNames = {};
    const list = await handlers["ticket-statuses"]({});
    expect(list.statuses.find((s) => s.value === 7)).toMatchObject({ source: "unnamed", label: "Status 7" });
  });

  test("ticked statuses reach the status list and SLA Countdown", async () => {
    settings.fsSlaPausedStatuses = [2];
    global.fetch = jest.fn(async (url) => {
      if (url.includes("/ticket_form_fields")) return jsonResponse(FORM);
      if (url.includes("/tickets/42")) return jsonResponse({ ticket: { id: 42, subject: "Printer", status: 2 } });
      if (url.includes("/tickets/43")) return jsonResponse({ ticket: { id: 43, subject: "Mouse", status: 3 } });
      return jsonResponse({}, 404);
    });
    const list = await handlers["ticket-statuses"]({});
    expect(list.slaPausedChosen).toBe(true);
    expect(list.statuses.filter((s) => s.slaPaused).map((s) => s.value)).toEqual([2]);
    expect((await handlers["ticket-sla"]({ ticketId: "42" })).ticket.state).toBe("paused");
    expect((await handlers["ticket-sla"]({ ticketId: "43" })).ticket.state).toBe("running");

    settings.fsSlaPausedStatuses = null;
    expect((await handlers["ticket-statuses"]({})).slaPausedChosen).toBe(false);
    expect((await handlers["ticket-sla"]({ ticketId: "43" })).ticket.state).toBe("paused");
  });

  test("without an API key it still lists the standard statuses", async () => {
    settings.fsApiKeyEncrypted = "";
    const res = await handlers["ticket-statuses"]({});
    expect(res.error).toBeTruthy();
    expect(res.statuses.map((s) => s.label)).toEqual(["Open", "Pending", "Resolved", "Closed"]);
  });
});
