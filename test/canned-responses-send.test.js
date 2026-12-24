"use strict";

// Sending a canned response to tickets ticked in the list: the box's rules and
// the read and send loops (plugins/canned-responses/renderer.js).

const { needsDetails, ticketText, sendState, runSend, runRead, summary, MAX_SEND_TICKETS } = require("../plugins/canned-responses/renderer");

const details = (over) => Object.assign({ requester: "Dana Reyes", requesterFirstName: "Dana", requesterEmail: "dana@example.com" }, over);
const view = (id, over) => Object.assign({ id: String(id), details: details(), missing: [], recentMinutes: null }, over);
const views = (n) => Array.from({ length: n }, (_, i) => view(i + 1));
const read = { needsDetails: true, unreadable: 0, confirmed: false };

describe("canned responses: box rules", () => {
  test("details are needed for replies and requester or subject placeholders", () => {
    expect(needsDetails("Done.", "private")).toBe(false);
    expect(needsDetails("Done {{ticket}}", "public")).toBe(false);
    expect(needsDetails("Done.", "reply")).toBe(true);
    expect(needsDetails("Hi {{requester_first}}", "private")).toBe(true);
    expect(needsDetails("Re {{subject}}", "private")).toBe(true);
  });

  test("fills each ticket's own values and lists every placeholder left over", () => {
    const env = { agentName: "", siteName: "Freshservice", now: new Date() };
    const filled = ticketText("Hi {{requester_first}}, #{{ticket}} {{ agent }} {{ Oops }} {{a.b}}",
      { id: "7", subject: "x", details: details() }, env);
    expect(filled.text).toBe("Hi Dana, #7 {{ agent }} {{ Oops }} {{a.b}}");
    expect(filled.missing).toEqual(["agent", "oops", "a.b"]);
  });

  test("blocks over the limit, unreadable ticks and an empty list", () => {
    expect(sendState(views(MAX_SEND_TICKETS + 1), "private", read)).toMatchObject({ canSend: false, block: expect.stringContaining("31") });
    expect(sendState(views(MAX_SEND_TICKETS), "private", read).canSend).toBe(true);
    expect(sendState(views(1), "private", Object.assign({}, read, { unreadable: 2 }))).toMatchObject({ canSend: false, block: expect.stringContaining("2 of the ticked rows are") });
    expect(sendState([], "private", read).canSend).toBe(false);
  });

  test("waits for details, and blocks missing values, no email and gone tickets", () => {
    expect(sendState([view(1, { details: null })], "reply", read).canSend).toBe(false);
    expect(sendState([view(1, { details: null })], "private", { needsDetails: false }).canSend).toBe(true);
    expect(sendState([view(1, { missing: ["agent"] })], "private", read).problems["1"]).toContain("{{agent}}");
    const bad = [view(1, { details: details({ requesterEmail: "" }) }), view(2, { details: details({ gone: true }) })];
    expect(Object.keys(sendState(bad, "reply", Object.assign({}, read, { confirmed: true })).problems)).toEqual(["1", "2"]);
    expect(sendState(bad, "private", read).problems).toEqual({});
  });

  test("needs the tick box before two or more requesters can see it, or for a repeat", () => {
    expect(sendState(views(1), "reply", read)).toMatchObject({ needsConfirm: false, canSend: true, label: "Email the requester" });
    expect(sendState(views(5), "private", read)).toMatchObject({ needsConfirm: false, canSend: true, label: "Add 5 internal notes" });
    for (const kind of ["reply", "public"]) {
      expect(sendState(views(5), kind, read)).toMatchObject({ needsConfirm: true, canSend: false });
      expect(sendState(views(5), kind, Object.assign({}, read, { confirmed: true })).canSend).toBe(true);
    }
    expect(sendState([view(1, { recentMinutes: 0 })], "private", read)).toMatchObject({ needsConfirm: true, canSend: false, label: "Add internal note" });
  });
});

const items = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1), status: "waiting" }));

async function run(n, answers, over) {
  const list = items(n);
  const sent = [];
  const waits = [];
  await runSend(list, Object.assign({
    send: async (item) => {
      sent.push(item.id);
      const answer = answers[sent.length - 1] || { ok: true };
      if (answer instanceof Error) throw answer;
      return answer;
    },
    wait: async (s) => { waits.push(s); },
    onUpdate: () => {},
  }, over));
  return { list, sent, waits, statuses: list.map((i) => i.status) };
}

const notSent = (over) => Object.assign({ error: "no", outcome: "not-sent" }, over);

describe("canned responses: sending", () => {
  test("sends in order", async () => {
    const r = await run(3, []);
    expect(r.sent).toEqual(["1", "2", "3"]);
    expect(summary(r.list)).toBe("Sent to 3 of 3.");
  });

  test("carries on after a refusal and stops when told to", async () => {
    expect((await run(3, [{ ok: true }, notSent()])).statuses).toEqual(["sent", "failed", "sent"]);
    const r = await run(3, [notSent({ stop: true })]);
    expect(r.statuses).toEqual(["failed", "notstarted", "notstarted"]);
    expect(summary(r.list)).toBe("Sent to 0 of 3. 1 failed, 2 not started.");
  });

  test("waits out one rate limit and stops at the second, or a long one", async () => {
    const once = await run(2, [notSent({ retryAfter: 20 })]);
    expect(once).toMatchObject({ waits: [20], sent: ["1", "1", "2"], statuses: ["sent", "sent"] });
    const twice = await run(2, [notSent({ retryAfter: 20 }), notSent({ retryAfter: 20 })]);
    expect(twice).toMatchObject({ sent: ["1", "1"], statuses: ["failed", "notstarted"] });
    const long = await run(2, [notSent({ retryAfter: 61 })]);
    expect(long).toMatchObject({ waits: [], sent: ["1"], statuses: ["failed", "notstarted"] });
  });

  test("never resends what may have gone", async () => {
    for (const answer of [{ error: "timeout", outcome: "unknown", stop: true }, new Error("ipc"), { error: "odd" }]) {
      const r = await run(3, [{ ok: true }, answer]);
      expect(r.sent).toEqual(["1", "2"]);
      expect(r.statuses).toEqual(["sent", "check", "notstarted"]);
    }
  });

  test("Stop ends after the ticket in progress, also during a rate limit wait", async () => {
    let stop = false;
    const r = await run(3, [], { onUpdate: () => { stop = true; }, shouldStop: () => stop });
    expect(r.statuses).toEqual(["sent", "notstarted", "notstarted"]);
    let halt = false;
    const waiting = await run(2, [notSent({ retryAfter: 5 })], { wait: async () => { halt = true; }, shouldStop: () => halt });
    expect(waiting).toMatchObject({ sent: ["1"], statuses: ["failed", "notstarted"] });
  });

  test("a second run sends only what was set back to waiting", async () => {
    const list = [{ id: "1", status: "sent" }, { id: "2", status: "check" }, { id: "3", status: "waiting" }];
    const sent = [];
    await runSend(list, { send: async (i) => { sent.push(i.id); return { ok: true }; }, wait: async () => {}, onUpdate: () => {} });
    expect(sent).toEqual(["3"]);
  });
});

describe("canned responses: reading tickets", () => {
  const blank = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1), details: null }));
  const reader = (answers) => {
    let n = 0;
    return { read: async () => answers[n++] || { ticket: details() }, wait: async () => {}, onUpdate: () => {} };
  };

  test("keeps what it has, and carries on past one bad ticket", async () => {
    const list = blank(3);
    expect(await runRead(list, reader([{ error: "not found" }]))).toBe(true);
    expect(list.map((i) => !!i.details)).toEqual([false, true, true]);
    expect(list[0].readError).toBe("not found");
  });

  test("gives up on a stop or a second rate limit", async () => {
    expect(await runRead(blank(2), reader([{ error: "key", stop: true }]))).toBe(false);
    const list = blank(2);
    expect(await runRead(list, reader([{ error: "429", retryAfter: 1 }, { error: "429", retryAfter: 1 }]))).toBe(false);
    expect(list[1].details).toBeNull();
  });
});
