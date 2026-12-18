"use strict";

const web = require("../plugins/ai-features/copilot-web");
const { makePage, el } = require("./page-dom");

// ---------- A stand-in Copilot page ----------

function copilotPage(options) {
  const opts = options || {};
  const input = opts.noInput ? null : el("textarea", { attrs: { id: "userInput" } });
  const thread = el("div.thread");
  const send = el("button", { attrs: { "aria-label": "Send" } });
  const body = [thread];
  if (input) body.push(input);
  body.push(send);
  const page = makePage({ url: "https://copilot.cloud.microsoft/chat", body, clipboard: opts.clipboard });
  page.selection.toString = () => "";
  page.input = input;
  page.thread = thread;
  page.sendButton = send;
  page.addReply = (text) => {
    const reply = el("div", { attrs: { "data-content": "ai-message" }, text });
    thread.appendChild(reply);
    return reply;
  };
  return page;
}

describe("copilot-web sites", () => {
  test("defaults to Copilot with a work account", () => {
    const site = web.siteFor({});
    expect(site.key).toBe("copilot-work");
    expect(site.url).toBe("https://copilot.cloud.microsoft/chat");
    expect(site.maxPromptChars).toBe(16000);
  });

  test("a custom site needs an https address", () => {
    expect(web.siteFor({ aiWebSite: "custom", aiWebUrl: "https://chat.example.com/x" }).url).toBe("https://chat.example.com/x");
    expect(web.siteFor({ aiWebSite: "custom", aiWebUrl: "http://chat.example.com/" }).url).toBe("");
    expect(web.siteFor({ aiWebSite: "custom", aiWebUrl: "javascript:alert(1)" }).url).toBe("");
  });

  test("an unknown site falls back to the default", () => {
    expect(web.siteFor({ aiWebSite: "nope" }).key).toBe("copilot-work");
  });

  test("normalizeSiteUrl", () => {
    expect(web.normalizeSiteUrl("  https://copilot.microsoft.com ")).toBe("https://copilot.microsoft.com/");
    expect(web.normalizeSiteUrl("ftp://x")).toBeNull();
    expect(web.normalizeSiteUrl("")).toBeNull();
  });
});

describe("copilot-web page script", () => {
  test("probe finds the message box, replies and the Stop button", () => {
    const page = copilotPage();
    expect(page.run(web.pageScript("probe"))).toEqual({ hasInput: true, inputLength: 0, replyCount: 0, lastReply: "", lastMarkdown: "", busy: false, attachmentCount: 0, uploading: false });
    page.addReply("Hello! How can I help?");
    page.body.appendChild(el("button", { attrs: { "aria-label": "Stop responding" } }));
    const p = page.run(web.pageScript("probe"));
    expect(p.replyCount).toBe(1);
    expect(p.lastReply).toBe("Hello! How can I help?");
    expect(p.busy).toBe(true);
  });

  test("probe can read the reply as Markdown with its links and formatting", () => {
    const page = copilotPage();
    const reply = el("div", { attrs: { "data-content": "ai-message" } });
    reply.appendChild(el("h3", { text: "Fix" }));
    const p1 = el("p");
    p1.appendChild("Restart the ");
    p1.appendChild(el("strong", { text: "Print Spooler" }));
    p1.appendChild(", see ");
    p1.appendChild(el("a", { attrs: { href: "https://learn.microsoft.com/spooler" }, text: "this article" }));
    p1.appendChild(" and ");
    p1.appendChild(el("a", { attrs: { href: "javascript:alert(1)" }, text: "not this" }));
    p1.appendChild(".");
    reply.appendChild(p1);
    const list = el("ol");
    list.appendChild(el("li", { text: "Open services.msc" }));
    list.appendChild(el("li", { children: [el("code", { text: "net stop spooler" })] }));
    reply.appendChild(list);
    reply.appendChild(el("button", { text: "Copy" }));
    page.addReply("old");
    page.body.appendChild(reply);
    const p = page.run(web.pageScript("probe", "markdown"));
    expect(p.lastMarkdown).toBe(
      "### Fix\n\nRestart the **Print Spooler**, see [this article](https://learn.microsoft.com/spooler) and not this.\n\n" +
      "1. Open services.msc\n2. `net stop spooler`");
    // Plain probes don't build the Markdown.
    expect(page.run(web.pageScript("probe")).lastMarkdown).toBe("");
  });

  test("probe ignores hidden elements", () => {
    const page = copilotPage();
    page.input.style.display = "none";
    page.addReply("hidden").style.display = "none";
    const p = page.run(web.pageScript("probe"));
    expect(p.hasInput).toBe(false);
    expect(p.replyCount).toBe(0);
  });

  test("focus selects what's in the box so typing replaces it", () => {
    const page = copilotPage();
    page.input.value = "old draft";
    expect(page.run(web.pageScript("focus"))).toBe(true);
    expect(page.document.activeElement).toBe(page.input);
    expect([page.input.selectionStart, page.input.selectionEnd]).toEqual([0, 9]);
  });

  test("focus selects all in a contenteditable box", () => {
    const box = el("div", { attrs: { contenteditable: "true", role: "textbox" } });
    const page = makePage({ body: [box] });
    expect(page.run(web.pageScript("focus"))).toBe(true);
    expect(page.document.commands).toEqual([["selectAll", undefined]]);
  });

  test("focus fails without a message box", () => {
    const page = copilotPage({ noInput: true });
    expect(page.run(web.pageScript("focus"))).toBe(false);
  });

  test("send clicks the Send button, or one labelled send", () => {
    const page = copilotPage();
    let clicks = 0;
    page.sendButton.click = () => { clicks++; };
    expect(page.run(web.pageScript("send"))).toBe(true);
    expect(clicks).toBe(1);

    const other = el("button", { attrs: { "aria-label": "Submit message" } });
    let otherClicks = 0;
    other.click = () => { otherClicks++; };
    const page2 = makePage({ body: [el("textarea"), other] });
    expect(page2.run(web.pageScript("send"))).toBe(true);
    expect(otherClicks).toBe(1);
  });

  test("send refuses a disabled button", () => {
    const page = makePage({ body: [el("button", { attrs: { "aria-label": "Send" }, disabled: true })] });
    expect(page.run(web.pageScript("send"))).toBe(false);
  });

  test("selection returns the selected text", () => {
    const page = copilotPage();
    page.selection.toString = () => "  picked text ";
    expect(page.run(web.pageScript("selection"))).toBe("picked text");
  });
});

describe("copilot-web replyFinished", () => {
  const base = { replyCount: 0, lastReply: "" };

  test("needs a new, stable reply with no Stop button", () => {
    const p = { replyCount: 1, lastReply: "Answer", busy: false };
    expect(web.replyFinished(base, p, 1000, 1000 + web.STABLE_MS)).toBe(true);
    expect(web.replyFinished(base, p, 1000, 1500)).toBe(false);
    expect(web.replyFinished(base, Object.assign({}, p, { busy: true }), 0, 1e9)).toBe(false);
    expect(web.replyFinished(base, { replyCount: 0, lastReply: "", busy: false }, 0, 1e9)).toBe(false);
  });

  test("a greeting already on the page doesn't count", () => {
    const greeting = { replyCount: 1, lastReply: "Hi there" };
    expect(web.replyFinished(greeting, { replyCount: 1, lastReply: "Hi there", busy: false }, 0, 1e9)).toBe(false);
    expect(web.replyFinished(greeting, { replyCount: 2, lastReply: "Answer", busy: false }, 0, 1e9)).toBe(true);
  });
});

describe("copilot-web pickReply", () => {
  const base = { replyCount: 0, lastReply: "" };
  const probe = { replyCount: 1, lastReply: "From the page" };

  test("selection first, then the page, then a changed clipboard", () => {
    expect(web.pickReply({ selection: "Selected", probe, base, clipboard: "c", clipboardAtStart: "", prompt: "p" })).toBe("Selected");
    expect(web.pickReply({ selection: "", probe, base, clipboard: "c", clipboardAtStart: "", prompt: "p" })).toBe("From the page");
    expect(web.pickReply({ selection: "", probe: base, base, clipboard: "Copied reply from the site", clipboardAtStart: "old", prompt: "p" })).toBe("Copied reply from the site");
  });

  test("never takes a password-like clipboard (no spaces, or short) as the reply", () => {
    expect(web.pickReply({ selection: "", probe: base, base, clipboard: "Xk7#pQ2!vLm9@wR4zT", clipboardAtStart: "", prompt: "p" })).toBe("");
    expect(web.pickReply({ selection: "", probe: base, base, clipboard: "able-Boat-cake-dark-edge-7", clipboardAtStart: "", prompt: "p" })).toBe("");
    expect(web.pickReply({ selection: "", probe: base, base, clipboard: "ok then", clipboardAtStart: "", prompt: "p" })).toBe("");
  });

  test("never hands back the prompt or an unchanged clipboard", () => {
    expect(web.pickReply({ selection: "the prompt", probe: base, base, clipboard: "the prompt", clipboardAtStart: "", prompt: "the prompt" })).toBe("");
    expect(web.pickReply({ selection: "", probe: base, base, clipboard: "same", clipboardAtStart: "same", prompt: "p" })).toBe("");
  });
});

describe("copilot-web speaker label", () => {
  test("removes the site's \"Copilot said:\" label and its variants", () => {
    expect(web.stripSpeakerLabel("Copilot said:\nRestarted the print spooler.")).toBe("Restarted the print spooler.");
    expect(web.stripSpeakerLabel("Copilot said: Restarted the spooler.")).toBe("Restarted the spooler.");
    expect(web.stripSpeakerLabel("  copilot says:\n\nHi")).toBe("Hi");
    expect(web.stripSpeakerLabel("Microsoft 365 Copilot said:\nHi")).toBe("Hi");
    expect(web.stripSpeakerLabel("Microsoft Copilot wrote: Hi")).toBe("Hi");
    expect(web.stripSpeakerLabel("Copilot: Hi")).toBe("Hi");
  });

  test("handles localized labels", () => {
    expect(web.stripSpeakerLabel("Copilot a dit :\nBonjour")).toBe("Bonjour");
    expect(web.stripSpeakerLabel("Copilot sagte:\nHallo")).toBe("Hallo");
    expect(web.stripSpeakerLabel("Copilot dijo: Hola")).toBe("Hola");
    expect(web.stripSpeakerLabel("Copilot ha detto: Ciao")).toBe("Ciao");
    expect(web.stripSpeakerLabel("Copilot zei: Hoi")).toBe("Hoi");
    expect(web.stripSpeakerLabel("Copilot сказал: Привет")).toBe("Привет");
    expect(web.stripSpeakerLabel("Copilot said：Hi")).toBe("Hi");
  });

  test("keeps replies that only mention Copilot", () => {
    expect(web.stripSpeakerLabel("Copilot can help: try a reboot")).toBe("Copilot can help: try a reboot");
    expect(web.stripSpeakerLabel("Restarted. Copilot said: done")).toBe("Restarted. Copilot said: done");
    expect(web.stripSpeakerLabel("Copiloting the change: done")).toBe("Copiloting the change: done");
    expect(web.stripSpeakerLabel("")).toBe("");
  });

  test("replyText prefers the Markdown and strips the label from it", () => {
    expect(web.replyText({ lastReply: "Copilot said:\nHi there", lastMarkdown: "## Copilot said:\n\n**Hi** there" })).toBe("**Hi** there");
    expect(web.replyText({ lastReply: "Copilot said:\nHi there", lastMarkdown: "" })).toBe("Hi there");
  });

  test("pickReply strips the label from the page, a selection and the clipboard", () => {
    const base = { replyCount: 0, lastReply: "" };
    const probe = { replyCount: 1, lastReply: "Copilot said:\nFrom the page" };
    expect(web.pickReply({ selection: "", probe, base, clipboard: "", clipboardAtStart: "", prompt: "p" })).toBe("From the page");
    expect(web.pickReply({ selection: "Copilot said: Selected text", probe, base, clipboard: "", clipboardAtStart: "", prompt: "p" })).toBe("Selected text");
    expect(web.pickReply({ selection: "", probe: base, base, clipboard: "Copilot said:\nCopied reply from the site", clipboardAtStart: "", prompt: "p" }))
      .toBe("Copied reply from the site");
    // Only the label so far (still writing): not a reply yet.
    expect(web.pickReply({ selection: "", probe: { replyCount: 1, lastReply: "Copilot said:" }, base, clipboard: "", clipboardAtStart: "", prompt: "p" })).toBe("");
  });
});

// ---------- The window and requests, with a fake Electron ----------

function fakeElectron(page) {
  const state = { clipboard: "", windows: [], loads: [], cleared: 0, inserted: [], shown: [], userData: require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "mspcw-")) };
  const listeners = {};

  function webContents(extra) {
    const handlers = {};
    return Object.assign({
      on(name, fn) { (handlers[name] = handlers[name] || []).push(fn); },
      once(name, fn) { (handlers[name] = handlers[name] || []).push(fn); },
      emit(name, ...args) { (handlers[name] || []).forEach((fn) => fn(...args)); },
      setWindowOpenHandler(fn) { this.openHandler = fn; },
      setUserAgent(ua) { this.ua = ua; },
      isDestroyed: () => false,
      isLoading: () => false,
      bar: null,
      executeJavaScript(script) {
        if (script.startsWith("window.setBar")) {
          this.bar = JSON.parse(script.slice("window.setBar && window.setBar(".length, -1));
          return Promise.resolve();
        }
        return Promise.resolve(page.run(script));
      },
    }, extra);
  }

  class BrowserWindow {
    constructor(opts) {
      this.opts = opts;
      this.destroyed = false;
      this.visible = false;
      this.handlers = {};
      this.webContents = webContents({ loadFile: () => Promise.resolve() });
      this.contentView = { addChildView: (v) => { this.child = v; } };
      state.windows.push(this);
    }
    on(name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; (this.handlers.closed || []).forEach((fn) => fn()); }
    close() { this.destroy(); }
    loadFile() { return Promise.resolve(); }
    getContentSize() { return [560, 820]; }
    isMinimized() { return false; }
    restore() {}
    show() { this.visible = true; }
    hide() { this.visible = false; }
    focus() { this.focused = true; }
    getParentWindow() { return null; }
    static getAllWindows() { return state.windows.filter((w) => !w.destroyed); }
    static getFocusedWindow() { return null; }
  }

  class WebContentsView {
    constructor(opts) {
      this.opts = opts;
      this.webContents = webContents({
        loadURL(url) { state.loads.push(url); return Promise.resolve(); },
        insertText(text) {
          state.inserted.push(text);
          const active = page.document.activeElement;
          if (active && active.value !== undefined) active.value = text;
        },
      });
    }
    setBounds(b) { this.bounds = b; }
  }

  const ses = {
    setUserAgent() {},
    setPermissionRequestHandler(fn) { ses.permissionHandler = fn; },
    clearStorageData() { state.cleared++; return Promise.resolve(); },
  };

  return {
    state,
    electron: {
      BrowserWindow,
      WebContentsView,
      session: { fromPartition: (name) => { state.partition = name; return ses; } },
      clipboard: { readText: async () => state.clipboard, writeText: async (t) => { state.clipboard = t; } },
      app: { on(name, fn) { (listeners[name] = listeners[name] || []).push(fn); }, getPath: () => state.userData },
      shell: { showItemInFolder: (f) => { state.shown.push(f); } },
    },
    ses,
    bar: () => state.windows[0] && state.windows[0].webContents.bar,
    win: () => state.windows[0],
  };
}

// A fake clock: sleep() moves time on and yields, so polling loops run instantly.
function clock() {
  let t = 0;
  return {
    now: () => t,
    sleep: (ms) => { t += ms; return new Promise((r) => setImmediate(r)); },
  };
}

async function until(fn) {
  for (let i = 0; i < 500; i++) {
    if (fn()) return;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error("condition never became true");
}

function setup(pageOptions) {
  const page = copilotPage(pageOptions);
  const fake = fakeElectron(page);
  const c = clock();
  const api = { log: jest.fn() };
  const client = web.createCopilotWeb(api, { electron: fake.electron, now: c.now, sleep: c.sleep });
  return { page, fake, client, api };
}

describe("copilot-web one-click requests", () => {
  test("types the prompt, waits for the user, and returns the reply on Use this reply", async () => {
    const { page, fake, client } = setup();
    const result = client.chat("Summarize this ticket", {});
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    expect(fake.state.loads).toEqual(["https://copilot.cloud.microsoft/chat"]);
    expect(page.input.value).toBe("Summarize this ticket");
    expect(fake.win().visible).toBe(true);
    expect(fake.state.partition).toBe(web.PARTITION);

    page.addReply("Here is the summary.");
    await client._onBarAction("use");
    await expect(result).resolves.toBe("Here is the summary.");
    expect(fake.win().visible).toBe(false);
  });

  test("Use this reply without a reply keeps waiting", async () => {
    const { page, fake, client } = setup();
    const result = client.chat("Prompt", {});
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    await client._onBarAction("use");
    expect(fake.bar().text).toMatch(/Couldn't find a reply yet/);
    expect(client._pending()).not.toBeNull();
    page.selection.toString = () => "Selected answer";
    await client._onBarAction("use");
    await expect(result).resolves.toBe("Selected answer");
  });

  test("falls back to the clipboard when there's no message box", async () => {
    const { fake, client } = setup({ noInput: true });
    const result = client.chat("Prompt text", {});
    await until(() => fake.bar() && fake.bar().mode === "fallback");
    expect(fake.state.clipboard).toBe("Prompt text");
    // The user pastes, sends, and clicks Copilot's Copy button.
    fake.state.clipboard = "Copied answer from Copilot";
    await client._onBarAction("use");
    await expect(result).resolves.toBe("Copied answer from Copilot");
  });

  test("Cancel rejects the request", async () => {
    const { fake, client } = setup();
    const result = client.chat("Prompt", {});
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    await client._onBarAction("cancel");
    await expect(result).rejects.toThrow(/Cancelled/);
  });

  test("closing the window rejects the request", async () => {
    const { fake, client } = setup();
    const result = client.chat("Prompt", {});
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    fake.win().destroy();
    await expect(result).rejects.toThrow(/window was closed/);
  });

  test("a newer request replaces one still waiting", async () => {
    const { fake, client } = setup();
    const first = client.chat("First", {});
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    const second = client.chat("Second", {});
    await expect(first).rejects.toThrow(/newer/);
    await client._onBarAction("cancel");
    await expect(second).rejects.toThrow(/Cancelled/);
  });

  test("refuses a prompt longer than the site takes", async () => {
    const { client } = setup();
    await expect(client.chat("x".repeat(10001), { aiWebSite: "copilot-consumer" })).rejects.toThrow(/10,001 characters/);
  });

  test("a custom site needs an address", async () => {
    const { client } = setup();
    await expect(client.chat("hi", { aiWebSite: "custom" })).rejects.toThrow(/address/);
  });

  test("pop-ups get the same https-only rules, down to their own pop-ups", () => {
    const { fake, client } = setup();
    client.open({});
    const view = fake.state.windows[0].child;
    expect(view.webContents.openHandler({ url: "http://example.com/" }).action).toBe("deny");
    expect(view.webContents.openHandler({ url: "https://login.microsoftonline.com/" }).action).toBe("allow");
    const handlers = {};
    const popup = { webContents: { setWindowOpenHandler(fn) { this.openHandler = fn; }, on(n, fn) { handlers[n] = fn; } } };
    view.webContents.emit("did-create-window", popup);
    expect(popup.webContents.openHandler({ url: "file:///C:/x" }).action).toBe("deny");
    const ev = { prevented: false, preventDefault() { this.prevented = true; } };
    handlers["will-navigate"](ev, "file:///C:/x");
    expect(ev.prevented).toBe(true);
  });

  test("only clipboard writes are allowed for the site", () => {
    const { fake, client } = setup();
    client.open({});
    const answers = [];
    fake.ses.permissionHandler(null, "media", (ok) => answers.push(ok));
    fake.ses.permissionHandler(null, "clipboard-sanitized-write", (ok) => answers.push(ok));
    expect(answers).toEqual([false, true]);
  });

  test("pop-ups and navigation are limited to https", () => {
    const { fake, client } = setup();
    client.open({});
    const view = fake.win().child.webContents;
    expect(view.openHandler({ url: "https://login.microsoftonline.com/x" }).action).toBe("allow");
    expect(view.openHandler({ url: "file:///etc/passwd" }).action).toBe("deny");
    const navEvent = { preventDefault: jest.fn() };
    view.emit("will-navigate", navEvent, "file:///c:/x");
    expect(navEvent.preventDefault).toHaveBeenCalled();
  });

  test("bar links are caught, never loaded", async () => {
    const { fake, client } = setup();
    const result = client.chat("Prompt", {});
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    const navEvent = { preventDefault: jest.fn() };
    fake.win().webContents.emit("will-navigate", navEvent, "https://msp-copilot.invalid/cancel");
    expect(navEvent.preventDefault).toHaveBeenCalled();
    await expect(result).rejects.toThrow(/Cancelled/);
  });

  test("sign out clears the site's session", async () => {
    const { fake, client } = setup();
    client.open({});
    await client.signOut();
    expect(fake.state.cleared).toBe(1);
    expect(fake.win().destroyed).toBe(true);
  });
});

describe("copilot-web hands-off requests", () => {
  test("sends by itself and returns the finished reply without showing the window", async () => {
    const { page, fake, client } = setup();
    page.sendButton.click = () => { page.addReply("Automatic answer"); };
    const reply = await client.chat("Prompt", { aiWebAutoSend: true });
    expect(reply).toBe("Automatic answer");
    expect(fake.win().visible).toBe(false);
  });

  test("hands back Markdown only when asked for it", async () => {
    const { page, client } = setup();
    page.sendButton.click = () => {
      const r = page.addReply("");
      r.appendChild("See ");
      r.appendChild(el("a", { attrs: { href: "https://example.com/kb" }, text: "the KB" }));
      r._text = undefined;
    };
    await expect(client.chat("Prompt", { aiWebAutoSend: true }, { format: "markdown" })).resolves.toBe("See [the KB](https://example.com/kb)");
    await expect(client.chat("Prompt 2", { aiWebAutoSend: true })).resolves.toBe("See the KB");
  });

  test("leaves out the site's \"Copilot said:\" label", async () => {
    const { page, client } = setup();
    page.sendButton.click = () => { page.addReply("Copilot said:\nAutomatic answer"); };
    await expect(client.chat("Prompt", { aiWebAutoSend: true })).resolves.toBe("Automatic answer");
  });

  test("hands over to the user when it can't send", async () => {
    const { page, fake, client } = setup();
    page.sendButton.disabled = true;
    const result = client.chat("Prompt", { aiWebAutoSend: true });
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    expect(fake.bar().text).toMatch(/Couldn't send automatically/);
    expect(fake.win().visible).toBe(true);
    page.addReply("Manual answer");
    await client._onBarAction("use");
    await expect(result).resolves.toBe("Manual answer");
  });

  test("hands over to the user when the page never loads (signed out)", async () => {
    const { fake, client } = setup({ noInput: true });
    const result = client.chat("Prompt", { aiWebAutoSend: true });
    await until(() => fake.bar() && fake.bar().mode === "fallback");
    expect(fake.bar().text).toMatch(/didn't load/);
    expect(fake.state.clipboard).toBe("Prompt");
    expect(fake.win().visible).toBe(true);
    await client._onBarAction("cancel");
    await expect(result).rejects.toThrow(/Cancelled/);
  });
});

describe("copilot-web requests in parts", () => {
  const auto = { aiWebAutoSend: true };

  function answers(page, list) {
    let i = 0;
    page.sendButton.click = () => { page.addReply(list[Math.min(i++, list.length - 1)]); };
    return () => i;
  }

  test("sends each part in the same chat, waits for each reply, and returns the last one", async () => {
    const { page, fake, client } = setup();
    const sent = answers(page, ["Part 1 received.", "Part 2 received.", "The answer"]);
    const report = {};
    const result = await client.chat(["First part", "Second part", "Last part"], auto, { chatId: "aa-1", report });
    expect(result).toBe("The answer");
    expect(sent()).toBe(3);
    expect(fake.state.loads).toHaveLength(1);
    expect(report.partReplies).toEqual([{ part: 1, text: "Part 1 received." }, { part: 2, text: "Part 2 received." }]);
    expect(report.continued).toBe(false);
    expect(fake.win().visible).toBe(false);
  });

  test("reports that the request continued the open chat", async () => {
    const { page, client } = setup();
    answers(page, ["One", "Ack", "Two"]);
    await client.chat("First", auto, { chatId: "aa-1" });
    const report = {};
    await client.chat(["a", "b"], auto, { chatId: "aa-1", report });
    expect(report.continued).toBe(true);
  });

  test("keeps going when an earlier part gets a long answer", async () => {
    const { page, client } = setup();
    answers(page, ["x".repeat(900) + " LOOKUP [{}]", "Part 2 received.", "Done"]);
    await expect(client.chat(["a", "b", "c"], auto, { chatId: "aa-1" })).resolves.toBe("Done");
  });

  test("refuses parts without Send automatically, and a part over the site's limit", async () => {
    const { client } = setup();
    await expect(client.chat(["a", "b"], {}, {})).rejects.toThrow(/Send automatically/);
    await expect(client.chat(["a", "x".repeat(16001)], auto, {})).rejects.toThrow(/more than/);
  });

  test("a part Copilot never confirms fails naming the part and shows the window", async () => {
    const { page, fake, client } = setup();
    page.sendButton.click = () => { /* no reply */ };
    const result = client.chat(["a", "b", "c"], auto, { chatId: "aa-1" });
    await expect(result).rejects.toThrow(/part 1 of 3/);
    expect(fake.win().visible).toBe(true);
    // The chat holds half a message: the next request opens a new one.
    const again = setup();
    again.page.sendButton.click = () => { again.page.addReply("ok"); };
    await again.client.chat("hi", auto, { chatId: "aa-1" });
    expect(again.fake.state.loads).toHaveLength(1);
  });

  test("restarts once from part 1 in a new chat when the chat is lost, then gives up", async () => {
    const { page, fake, client } = setup();
    let clicks = 0;
    // After each Send the page loses its message box (the chat was reloaded).
    page.sendButton.click = () => { clicks++; page.addReply("Part 1 received."); page.input.style.display = "none"; };
    const result = client.chat(["a", "b"], auto, { chatId: "aa-1" });
    result.catch(() => {});
    await until(() => fake.state.loads.length === 2);
    page.input.style.display = "";
    await expect(result).rejects.toThrow(/lost the earlier parts/);
    expect(clicks).toBe(2);
    expect(fake.state.loads).toHaveLength(2);
  });

  test("cancelling mid-sequence stops sending", async () => {
    const { page, client } = setup();
    let clicks = 0;
    page.sendButton.click = () => { clicks++; page.addReply(clicks === 1 ? "Part 1 received." : "x"); };
    const result = client.chat(["a", "b", "c"], auto, { chatId: "aa-1" });
    await until(() => clicks === 1);
    await client._onBarAction("cancel");
    await expect(result).rejects.toThrow(/Cancelled/);
    expect(clicks).toBe(1);
  });
});

describe("copilot-web files and pictures", () => {
  const fs = require("fs");
  const path = require("path");
  const auto = { aiWebAutoSend: true };
  const PNG = Buffer.from("fake png bytes").toString("base64");
  const files = () => [{ name: "shot.png", mediaType: "image/png", data: PNG }];

  const chip = (name) => el("div.fai-AttachmentItem", { text: name });
  // Copilot's page can take files by paste, by a file input, or by a drop; each test turns one on.
  function onPaste(page, handler) { page.input.addEventListener("paste", (e) => { if (e.clipboardData.files.length) handler(e); }); }

  function addChips(page, list) {
    for (const f of list) page.thread.appendChild(chip(f.name));
  }

  test("cleanFiles keeps up to 5 safe, uniquely named files and refuses the rest", () => {
    const ok = web.cleanFiles([{ name: "a b.png", mediaType: "image/png", data: PNG }, { name: "a b.png", mediaType: "bad", data: PNG }, { name: "../x?.log", data: PNG }]);
    expect(ok.map((f) => f.name)).toEqual(["a b.png", "2-a b.png", ".._x_.log"]);
    expect(ok[1].mediaType).toBe("application/octet-stream");
    expect(web.cleanFiles(undefined)).toEqual([]);
    expect(() => web.cleanFiles(Array(6).fill({ name: "a", data: PNG }))).toThrow(/Up to 5/);
    expect(() => web.cleanFiles([{ name: "a", data: "not base64!" }])).toThrow(/couldn't be read/);
    expect(() => web.cleanFiles([{ name: "a", data: "A".repeat(15 * 1024 * 1024) }])).toThrow(/over 10 MB/);
  });

  test("the page script builds files inside the page and pastes, picks or drops them", () => {
    const page = copilotPage();
    const seen = {};
    onPaste(page, (e) => { seen.paste = e.clipboardData.files.map((f) => f.name); });
    expect(page.run(web.pageScript("attach-paste", files()))).toBe(true);
    expect(seen.paste).toEqual(["shot.png"]);
    expect(page.run(web.pageScript("attach-input", files()))).toBe(false);
    const fileInput = el("input", { attrs: { type: "file" } });
    page.body.appendChild(fileInput);
    fileInput.addEventListener("change", () => { seen.input = fileInput.files.map((f) => f.name); });
    expect(page.run(web.pageScript("attach-input", files()))).toBe(true);
    expect(seen.input).toEqual(["shot.png"]);
    expect(fileInput.eventTypes()).toEqual(["input", "change"]);
    page.body.addEventListener("drop", (e) => { seen.drop = e.dataTransfer.files.map((f) => f.name); });
    expect(page.run(web.pageScript("attach-drop", files()))).toBe(true);
    expect(seen.drop).toEqual(["shot.png"]);
    expect(page.run(web.pageScript("attach-open"))).toBe(false);
  });

  test("probe counts attachment chips and spots an upload in progress", () => {
    const page = copilotPage();
    page.thread.appendChild(chip("a.png"));
    page.body.appendChild(el("div", { attrs: { role: "progressbar" } }));
    const p = page.run(web.pageScript("probe"));
    expect(p.attachmentCount).toBe(1);
    expect(p.uploading).toBe(true);
  });

  test("attaches by paste before typing, and sends only after the upload has finished", async () => {
    const { page, client } = setup();
    const order = [];
    onPaste(page, (e) => {
      order.push("attach");
      addChips(page, e.clipboardData.files);
      const bar = el("div", { attrs: { role: "progressbar" } });
      page.body.appendChild(bar);
      page.uploadBar = bar;
    });
    const realRun = page.run.bind(page);
    let probesWhileUploading = 0;
    page.run = (script) => {
      if (page.uploadBar && /"probe"/.test(script)) { if (++probesWhileUploading === 4) { page.uploadBar.remove(); page.uploadBar = null; } }
      return realRun(script);
    };
    page.sendButton.click = () => {
      order.push(page.uploadBar ? "send while uploading" : "send");
      page.addReply("Saw the picture");
    };
    const typedAt = () => page.input.value;
    const result = await client.chat("Prompt text", auto, { attachments: files() });
    expect(result).toBe("Saw the picture");
    expect(order).toEqual(["attach", "send"]);
    expect(typedAt()).toBeDefined();
  });

  test("falls back to the file input when pasting does nothing, opening the attach button if needed", async () => {
    const { page, client } = setup();
    const attach = el("button", { attrs: { "aria-label": "Attach files" } });
    page.body.appendChild(attach);
    attach.click = () => {
      const input = el("input", { attrs: { type: "file" } });
      input.addEventListener("change", () => addChips(page, input.files));
      page.body.appendChild(input);
    };
    page.sendButton.click = () => { page.addReply("Got the file"); };
    await expect(client.chat("Prompt", auto, { attachments: files() })).resolves.toBe("Got the file");
    expect(page.thread.children.some((c) => c.textContent === "shot.png")).toBe(true);
  });

  test("falls back to a drop when paste and the file input do nothing", async () => {
    const { page, client } = setup();
    page.body.addEventListener("drop", (e) => addChips(page, e.dataTransfer.files));
    page.sendButton.click = () => { page.addReply("Dropped fine"); };
    await expect(client.chat("Prompt", auto, { attachments: files() })).resolves.toBe("Dropped fine");
  });

  test("when Copilot takes nothing, the request is left in the box, nothing is sent, and the files are left to drag in", async () => {
    const { page, fake, client } = setup();
    let sent = 0;
    page.sendButton.click = () => { sent++; page.addReply("should not happen"); };
    const result = client.chat("Prompt", auto, { attachments: [{ name: "a.log", mediaType: "text/plain", data: Buffer.from("log").toString("base64") }] });
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    expect(fake.bar().text).toMatch(/Copilot didn't take the files/);
    expect(fake.bar().files).toBe(true);
    expect(fake.win().visible).toBe(true);
    expect(sent).toBe(0);
    expect(page.input.value).toBe("Prompt");
    const dir = path.join(fake.state.userData, "ai-attachments");
    const staged = fs.readdirSync(dir)[0];
    expect(fs.readFileSync(path.join(dir, staged, "a.log"), "utf-8")).toBe("log");
    await client._onBarAction("files");
    expect(fake.state.shown[0]).toBe(path.join(dir, staged, "a.log"));
    page.addReply("Manual answer");
    await client._onBarAction("use");
    await expect(result).resolves.toBe("Manual answer");
    // The files are deleted once the request is over.
    expect(fs.existsSync(path.join(dir, staged))).toBe(false);
  });

  test("a request with parts attaches the files first and gives up with a message when they aren't taken", async () => {
    const { page, fake, client } = setup();
    let sent = 0;
    page.sendButton.click = () => { sent++; page.addReply("x"); };
    await expect(client.chat(["a", "b"], auto, { attachments: files() })).rejects.toThrow(/didn't take the files/);
    expect(sent).toBe(0);
    expect(fake.win().visible).toBe(true);
  });

  test("a request with parts uploads once, with part 1", async () => {
    const { page, client } = setup();
    let pastes = 0;
    onPaste(page, (e) => { pastes++; addChips(page, e.clipboardData.files); });
    let n = 0;
    page.sendButton.click = () => { page.addReply(++n < 2 ? "Part 1 received." : "Done"); };
    await expect(client.chat(["a", "b"], auto, { attachments: files() })).resolves.toBe("Done");
    expect(pastes).toBe(1);
  });
});

describe("copilot-web conversations", () => {
  async function ask(fake, page, client, prompt, options, reply) {
    const result = client.chat(prompt, {}, options);
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    page.addReply(reply);
    await client._onBarAction("use");
    return result;
  }

  test("requests with the same chat id continue one chat; others open a new one", async () => {
    const { page, fake, client } = setup();
    await expect(ask(fake, page, client, "First", { chatId: "aa-1" }, "One")).resolves.toBe("One");
    await expect(ask(fake, page, client, "Second", { chatId: "aa-1" }, "Two")).resolves.toBe("Two");
    expect(fake.state.loads).toHaveLength(1);
    await expect(ask(fake, page, client, "Other", { chatId: "aa-2" }, "Three")).resolves.toBe("Three");
    expect(fake.state.loads).toHaveLength(2);
    await expect(ask(fake, page, client, "Suggest", undefined, "Four")).resolves.toBe("Four");
    expect(fake.state.loads).toHaveLength(3);
    // The chat open now isn't aa-2's any more.
    await expect(ask(fake, page, client, "Back", { chatId: "aa-2" }, "Five")).resolves.toBe("Five");
    expect(fake.state.loads).toHaveLength(4);
  });

  test("opens a new chat when the open one has no message box", async () => {
    const { page, fake, client } = setup();
    await ask(fake, page, client, "First", { chatId: "aa-1" }, "One");
    page.input.style.display = "none";
    const result = client.chat("Second", {}, { chatId: "aa-1" });
    await until(() => fake.state.loads.length === 2);
    page.input.style.display = "";
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    page.addReply("Two");
    await client._onBarAction("use");
    await expect(result).resolves.toBe("Two");
  });
});

describe("copilot-web multi-line prompts", () => {
  test("pastes the prompt so its line breaks stay and nothing is sent early", async () => {
    const { page, fake, client } = setup();
    const prompt = "You are an assistant.\n\nData:\nTicket #1\n\nQuestion:\nWhat next?";
    let early = false;
    page.input.addEventListener("keydown", (e) => { if (e.key === "Enter") early = true; });
    const result = client.chat(prompt, {});
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    expect(page.input.value).toBe(prompt);
    expect(early).toBe(false);
    page.addReply("Done.");
    await client._onBarAction("use");
    await expect(result).resolves.toBe("Done.");
  });

  test("flattenPrompt joins lines and marks paragraphs", () => {
    expect(web.flattenPrompt("A\nB\n\n  C\r\nD  ")).toBe("A B | C D");
    expect(web.promptLength(" a \n\n b ")).toBe(3);
  });

  test("a reply that repeats the prompt with other line breaks counts as an echo", () => {
    expect(web.isPromptEcho("You are an assistant for an IT service desk agent working in Freshservice. Today", "You are an assistant for an IT service desk agent\nworking in Freshservice.")).toBe(true);
  });
});

describe("copilot-web hands-off on a changed page", () => {
  test("types from inside the page when Electron's typing doesn't land (hidden window)", async () => {
    const { page, fake, client } = setup();
    const result = client.chat("Prompt", { aiWebAutoSend: true });
    // Electron's insertText reaches nothing while the window is hidden.
    await until(() => fake.state.windows[0] && fake.state.windows[0].child);
    fake.state.windows[0].child.webContents.insertText = () => {};
    page.sendButton.click = () => { page.addReply("Answer"); };
    await expect(result).resolves.toBe("Answer");
    expect(page.input.value).toBe("Prompt");
  });

  test("types and presses Enter through DevTools in the hidden window", async () => {
    const { page, fake, client } = setup();
    const sent = [];
    let editorHasText = false;
    const result = client.chat("Prompt", { aiWebAutoSend: true });
    await until(() => fake.state.windows[0] && fake.state.windows[0].child);
    const wc = fake.state.windows[0].child.webContents;
    wc.insertText = () => {}; // Electron's typing doesn't reach a hidden window
    let attached = false;
    wc.debugger = {
      isAttached: () => attached,
      attach: () => { attached = true; },
      sendCommand: async (method, params) => {
        sent.push(method);
        if (method === "Input.insertText") { page.input.value = params.text; editorHasText = true; }
        if (method === "Input.dispatchKeyEvent" && params.type === "keyDown" && params.key === "Enter" && (editorHasText || page.input.value)) {
          page.addReply("Answer via DevTools");
        }
      },
    };
    page.sendButton.click = () => {}; // Copilot's Send ignores the click here
    await expect(result).resolves.toBe("Answer via DevTools");
    expect(sent[0]).toBe("Emulation.setFocusEmulationEnabled");
    expect(page.input.value).toBe("Prompt");
  });

  test("types through DevTools when the page has no paste support", async () => {
    const { page, fake, client } = setup({ clipboard: false });
    const sent = [];
    const result = client.chat("Line one\nLine two", { aiWebAutoSend: true });
    await until(() => fake.state.windows[0] && fake.state.windows[0].child);
    const wc = fake.state.windows[0].child.webContents;
    wc.insertText = () => {};
    let attached = false;
    wc.debugger = {
      isAttached: () => attached,
      attach: () => { attached = true; },
      sendCommand: async (method, params) => {
        sent.push(method);
        if (method === "Input.insertText") page.input.value = params.text;
        if (method === "Input.dispatchKeyEvent" && params.type === "keyDown" && params.key === "Enter" && page.input.value) {
          page.addReply("Answer via DevTools");
        }
      },
    };
    page.sendButton.click = () => {};
    await expect(result).resolves.toBe("Answer via DevTools");
    expect(sent).toContain("Input.insertText");
    // Typed line breaks would press Enter, so the prompt goes in on one line.
    expect(page.input.value).toBe("Line one Line two");
  });

  test("presses Enter when the Send button does nothing", async () => {
    const { page, client } = setup();
    page.sendButton.click = () => {};
    page.input.addEventListener("keydown", (e) => { if (e.key === "Enter") page.addReply("Sent with Enter"); });
    await expect(client.chat("Prompt", { aiWebAutoSend: true })).resolves.toBe("Sent with Enter");
  });

  test("finds replies by their Copy buttons when no reply selector matches", async () => {
    const { page, client } = setup();
    const message = (who, text) => {
      const box = el("div.msg", { children: [el("p", { text }), el("button", { attrs: { "aria-label": "Copy" } })] });
      page.thread.appendChild(box);
    };
    message("bot", "Hi there");
    page.sendButton.click = () => {
      message("user", "Prompt");
      message("bot", "Reply from a redesigned page");
    };
    await expect(client.chat("Prompt", { aiWebAutoSend: true })).resolves.toBe("Reply from a redesigned page");
  });

  test("never takes the user's own message for the reply", () => {
    expect(web.isPromptEcho("Prompt", " Prompt ")).toBe(true);
    expect(web.isPromptEcho("A".repeat(50) + " shown shortened", "A".repeat(80))).toBe(true);
    expect(web.isPromptEcho("Answer", "Prompt")).toBe(false);
    expect(web.pickReply({ selection: "", probe: { replyCount: 1, lastReply: "Prompt" }, base: { replyCount: 0, lastReply: "" }, clipboard: "", clipboardAtStart: "", prompt: "Prompt" })).toBe("");
  });

  test("logs the page's layout, without message text, when it can't send", async () => {
    const { page, fake, client, api } = setup();
    page.sendButton.disabled = true;
    page.addReply("Secret ticket text");
    const result = client.chat("Prompt", { aiWebAutoSend: true });
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    const line = api.log.mock.calls.map((c) => c.join(" ")).find((l) => /couldn't send/.test(l));
    expect(line).toMatch(/aria-label=\\"Send\\"/);
    expect(line).not.toMatch(/Secret ticket text/);
    await client._onBarAction("details");
    expect(JSON.parse(fake.state.clipboard).page).toBe("copilot.cloud.microsoft/chat");
    expect(fake.bar().text).toMatch(/Page details copied/);
    await client._onBarAction("cancel");
    await expect(result).rejects.toThrow(/Cancelled/);
  });
});

describe("copilot-web Windows device sign-on", () => {
  function withSso(available) {
    const page = copilotPage();
    const fake = fakeElectron(page);
    const c = clock();
    const windowsSso = {
      setForPartition: jest.fn((partition, on) => !!on),
      isAvailable: jest.fn(async () => available),
    };
    const client = web.createCopilotWeb({ log: jest.fn(), windowsSso }, { electron: fake.electron, now: c.now, sleep: c.sleep });
    return { client, windowsSso, fake };
  }

  test("is turned on for the Copilot session by default when opening", () => {
    const { client, windowsSso } = withSso(true);
    client.open({});
    expect(windowsSso.setForPartition).toHaveBeenCalledWith(web.PARTITION, true);
  });

  test("is never turned on for Other chat site", () => {
    const { client, windowsSso } = withSso(true);
    client.open({ aiWebSite: "custom", aiWebUrl: "https://chat.example.com/" });
    expect(windowsSso.setForPartition).toHaveBeenCalledWith(web.PARTITION, false);
    expect(windowsSso.setForPartition).not.toHaveBeenCalledWith(web.PARTITION, true);
  });

  test("the setting turns it off", async () => {
    const { client, windowsSso, fake } = withSso(true);
    const result = client.chat("Prompt", { aiWebDeviceSso: false });
    expect(windowsSso.setForPartition).toHaveBeenCalledWith(web.PARTITION, false);
    await until(() => fake.bar() && fake.bar().mode === "waiting");
    await client._onBarAction("cancel");
    await expect(result).rejects.toThrow(/Cancelled/);
  });

  test("follows General's windowsDeviceSignOn when the app has it (0.8.9+)", () => {
    const { client, windowsSso } = withSso(true);
    client.applyDeviceSso({ windowsDeviceSignOn: false, aiWebDeviceSso: true });
    expect(windowsSso.setForPartition).toHaveBeenLastCalledWith(web.PARTITION, false);
    client.applyDeviceSso({ windowsDeviceSignOn: true, aiWebDeviceSso: false });
    expect(windowsSso.setForPartition).toHaveBeenLastCalledWith(web.PARTITION, true);
  });

  test("reports whether this MSP++ and this PC have it", async () => {
    expect(await withSso(true).client.deviceSsoStatus()).toEqual({ supported: true, available: true });
    expect(await withSso(false).client.deviceSsoStatus()).toEqual({ supported: true, available: false });
    const { client } = setup();
    expect(await client.deviceSsoStatus()).toEqual({ supported: false, available: false });
    expect(client.applyDeviceSso({})).toBe(false);
  });

  test("an error from the app is logged, not thrown", () => {
    const page = copilotPage();
    const fake = fakeElectron(page);
    const api = { log: jest.fn(), windowsSso: { setForPartition: () => { throw new Error("belongs to another plugin"); }, isAvailable: async () => false } };
    const client = web.createCopilotWeb(api, { electron: fake.electron });
    expect(client.applyDeviceSso({})).toBe(false);
    expect(api.log).toHaveBeenCalled();
  });
});

describe("copilot-web files left behind", () => {
  test("clears the staged-files folder when it starts (after a crash)", () => {
    const fs = require("fs");
    const path = require("path");
    const page = copilotPage();
    const fake = fakeElectron(page);
    const stale = path.join(fake.state.userData, "ai-attachments", "deadbeef0000");
    fs.mkdirSync(stale, { recursive: true });
    fs.writeFileSync(path.join(stale, "screenshot.png"), "x");
    const c = clock();
    web.createCopilotWeb({ log: jest.fn() }, { electron: fake.electron, now: c.now, sleep: c.sleep });
    expect(fs.existsSync(path.join(fake.state.userData, "ai-attachments"))).toBe(false);
  });
});
