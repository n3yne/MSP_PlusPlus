// Solutions Chat plugin — Settings window panel
// Solutions Chat has no settings of its own: it uses AI Features for the AI and
// a site plugin's knowledge base for articles (the Freshservice plugin's Solutions). This panel shows whether both are
// ready and lets you test a Solutions search with the saved API key.
//
// Deprecated (0.8.10.2): the top of the panel says so and has a one-click
// switch that installs AI Assistant (if needed) and removes Solutions Chat at
// the next restart, through the Settings window's own plugin calls.
(function () {
  const settingsAPI = window.pluginSettingsAPI;
  if (!settingsAPI) return;

  const PROVIDER_NAMES = {
    hatz: "Hatz AI",
    openai: "OpenAI",
    anthropic: "Anthropic",
    azure: "Azure OpenAI",
    m365copilot: "Microsoft 365 Copilot",
  };

  // Installs AI Assistant (or turns it on) and stages Solutions Chat's removal.
  // Returns { ok, message }.
  async function switchToAssistant() {
    const b = window.backupAPI;
    if (!b || typeof b.installFromDirectory !== "function" || typeof b.removePlugin !== "function") {
      return { ok: false, message: "This version of MSP++ can't switch plugins from here. Use Plugins → Browse to install AI Assistant, then remove Solutions Chat." };
    }
    // What's installed comes from the plugin list, which works even when the
    // directory couldn't be reached; a staged install counts too.
    let have = null;
    try {
      const info = typeof b.getPluginInfo === "function" ? await b.getPluginInfo() : [];
      have = Array.isArray(info) ? info.find(function (p) { return p.id === "ai-assistant"; }) || null : null;
    } catch { /* treated as not installed */ }
    let state = null;
    try { state = await b.getPluginDirectory(); } catch { /* no directory state */ }
    const pendingInstall = !!(state && state.pending && state.pending.install.includes("ai-assistant"));
    if (have) {
      if (have.enabled === false && typeof b.setPluginEnabled === "function") {
        try { await b.setPluginEnabled("ai-assistant", true); } catch { /* left as it is */ }
      }
    } else if (!pendingInstall) {
      const res = await b.installFromDirectory(["ai-assistant"]);
      if (!res || !res.success) {
        return { ok: false, message: "AI Assistant couldn't be installed: " + ((res && res.error) || "unknown error") + ". Solutions Chat was left as it is." };
      }
    }
    const removed = await b.removePlugin("solutions-chat", false);
    if (!removed || !removed.success) {
      return { ok: false, message: "AI Assistant is ready, but Solutions Chat couldn't be removed: " + ((removed && removed.error) || "unknown error") + ". Remove it under Plugins." };
    }
    return { ok: true, message: "Done. AI Assistant will be ready and Solutions Chat removed when MSP++ restarts." };
  }

  settingsAPI.addPanel("solutions-chat", "Solutions Chat", function (panel) {
    const notice = document.createElement("div");
    notice.className = "settings-section";
    notice.innerHTML =
      '<div class="sc-deprecated" role="note">' +
      "  <p><strong>Solutions Chat is no longer supported</strong> and won't get more updates. " +
      "  <strong>AI Assistant</strong> replaces it: ask it in the 🤖 Assistant tab and it searches your Solutions " +
      "  articles and reads them in full. It uses the same AI Features and Freshservice setup.</p>" +
      '  <button type="button" id="sc-settings-switch" class="btn btn-small btn-primary">Switch to AI Assistant</button>' +
      '  <p id="sc-settings-switch-status" class="sc-deprecated-status" aria-live="polite"></p>' +
      '  <button type="button" id="sc-settings-restart" class="btn btn-small btn-secondary" style="display: none">Restart now</button>' +
      "</div>";
    panel.appendChild(notice);
    const elSwitch = notice.querySelector("#sc-settings-switch");
    const elSwitchStatus = notice.querySelector("#sc-settings-switch-status");
    const elRestart = notice.querySelector("#sc-settings-restart");
    elSwitch.title = "Install AI Assistant (if it isn't already) and remove Solutions Chat at the next restart";
    elSwitch.addEventListener("click", async function () {
      elSwitch.disabled = true;
      elSwitchStatus.className = "sc-deprecated-status";
      elSwitchStatus.textContent = "Switching…";
      let res;
      try { res = await switchToAssistant(); } catch (err) { res = { ok: false, message: (err && err.message) || String(err) }; }
      elSwitchStatus.textContent = res.message;
      elSwitchStatus.className = "sc-deprecated-status" + (res.ok ? "" : " sc-error");
      if (res.ok) {
        elSwitch.style.display = "none";
        if (typeof window.backupAPI.restartApp === "function") elRestart.style.display = "";
      } else {
        elSwitch.disabled = false;
      }
    });
    elRestart.addEventListener("click", function () { window.backupAPI.restartApp(); });
    // Already switched (removal waiting for restart): say so instead.
    if (window.backupAPI && typeof window.backupAPI.getPluginDirectory === "function") {
      window.backupAPI.getPluginDirectory().then(function (state) {
        if (state && state.pending && state.pending.remove.includes("solutions-chat")) {
          elSwitch.style.display = "none";
          elSwitchStatus.textContent = "Solutions Chat will be removed when MSP++ restarts.";
        }
      }).catch(function () {});
    }

    const section = document.createElement("div");
    section.className = "settings-section";
    section.innerHTML =
      '<h3 class="settings-section-title">Solutions Chat</h3>' +
      '<p class="settings-description settings-description-field">' +
      "Open the <strong>📚 Solutions</strong> tab in the side panel to use the chat. It answers from your Freshservice " +
      "Solutions articles using the AI provider from <strong>AI Features</strong> and the domain and API key from " +
      "<strong>Freshservice</strong>, so it has no settings of its own. Both need to be set up:" +
      "</p>" +
      '<ul class="sc-settings-checklist">' +
      '  <li id="sc-settings-ai"></li>' +
      '  <li id="sc-settings-fs"></li>' +
      "</ul>" +
      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="sc-settings-term">Test a Solutions search</label>' +
      '  <div class="settings-field-row">' +
      '    <input type="text" id="sc-settings-term" class="settings-text-input" placeholder="e.g. password reset"' +
      '      maxlength="200" spellcheck="false" autocomplete="off" />' +
      '    <button type="button" id="sc-settings-test" class="btn btn-small btn-primary">Search</button>' +
      "  </div>" +
      '  <p id="sc-settings-result" class="settings-description"></p>' +
      "</div>" +
      '<p class="settings-description settings-description-field">' +
      "The search checks that your Freshservice API key is allowed to read Solutions articles." +
      "</p>";
    panel.appendChild(section);

    const elAi = panel.querySelector("#sc-settings-ai");
    const elFs = panel.querySelector("#sc-settings-fs");
    const elTerm = panel.querySelector("#sc-settings-term");
    const elTest = panel.querySelector("#sc-settings-test");
    const elResult = panel.querySelector("#sc-settings-result");

    function setLine(el, ok, text) {
      el.textContent = (ok ? "✓ " : "✗ ") + text;
      el.className = ok ? "sc-ok" : "sc-missing";
    }

    async function m365SignedIn() {
      try {
        const res = await window.backupAPI.pluginInvoke("plugin:ai-features:m365-status", {});
        return !!(res && res.account);
      } catch { return false; }
    }

    let renderSeq = 0;
    async function render(s) {
      const seq = ++renderSeq;
      const provider = s.aiProvider;
      const name = PROVIDER_NAMES[provider];
      if (!name) {
        setLine(elAi, false, "AI Features: choose a provider in Plugins → AI Features.");
      } else if (provider === "m365copilot") {
        const ok = await m365SignedIn();
        if (seq !== renderSeq) return;
        setLine(elAi, ok, ok
          ? "AI Features: using Microsoft 365 Copilot."
          : "AI Features: Microsoft 365 Copilot is selected but not signed in.");
      } else {
        // aiApiKeySet says a key is saved; AI Features only uses it for the provider it was entered for.
        const keyed = s.aiApiKeySet && (!s.aiApiKeyProvider || s.aiApiKeyProvider === provider);
        setLine(elAi, !!keyed, keyed
          ? "AI Features: using " + name + "."
          : "AI Features: " + name + " is selected but has no API key.");
      }

      if (s.fsApiEnabled === false) {
        setLine(elFs, false, "Freshservice API: turned off. Turn it on in Plugins → Freshservice.");
      } else if (!s.fsApiDomain) {
        setLine(elFs, false, "Freshservice API: enter your domain in Plugins → Freshservice.");
      } else if (!s.fsApiKeySet) {
        setLine(elFs, false, "Freshservice API: enter your API key in Plugins → Freshservice.");
      } else if (s.fsApiKeyHost && s.fsApiKeyHost !== s.fsApiDomain) {
        setLine(elFs, false, "Freshservice API: the saved API key was entered for " + s.fsApiKeyHost + ". Enter it again in Plugins → Freshservice.");
      } else {
        setLine(elFs, true, "Freshservice API: connected to " + s.fsApiDomain + ".");
      }
    }

    render(settingsAPI.getSettings());
    settingsAPI.onSettingsChanged(render);

    async function testSearch() {
      const term = elTerm.value.trim();
      if (!term) { elTerm.focus(); return; }
      elTest.disabled = true;
      elResult.textContent = "Searching…";
      try {
        const res = await window.backupAPI.pluginInvoke("plugin:freshservice:search-solutions", { term });
        if (!res || res.error) {
          elResult.textContent = (res && res.error) || "The search failed.";
        } else if (!res.articles.length) {
          elResult.textContent = "The search worked but found no articles for “" + term + "”.";
        } else {
          const titles = res.articles.slice(0, 3).map(function (a) { return "“" + a.title + "”"; }).join(", ");
          elResult.textContent = "Found " + res.articles.length + " article" + (res.articles.length === 1 ? "" : "s") +
            ", including " + titles + ".";
        }
      } catch {
        elResult.textContent = "The Freshservice plugin isn't available. Turn it on under Plugins and restart.";
      } finally {
        elTest.disabled = false;
      }
    }

    elTest.addEventListener("click", testSearch);
    elTerm.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); testSearch(); }
    });
  });
}());
