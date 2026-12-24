(function () {
  const settingsAPI = window.pluginSettingsAPI;
  if (!settingsAPI) return;

  settingsAPI.addPanel("connectwise-manage", "ConnectWise Manage", function (panel) {

    const section = document.createElement("div");
    section.className = "settings-section";
    section.innerHTML =
      '<h3 class="settings-section-title">Custom URL</h3>' +

      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="cw-plugin-custom-url">Custom URL</label>' +
      '  <input type="text" id="cw-plugin-custom-url" class="settings-text-input"' +
      '    placeholder="https://connectwise.yourcompany.com" maxlength="2048" spellcheck="false" autocomplete="off" />' +
      "</div>" +

      '<p class="settings-description settings-description-field">' +
      "If your ConnectWise Manage runs on your own server or domain instead of myconnectwise.net, " +
      "enter its address here. Pages on that host are then treated as ConnectWise Manage. " +
      "Only the host name is kept. Reload any ConnectWise tabs that are already open. " +
      "With MSP++ 0.8.3 or newer the host also gets the Chrome user agent and sign-in popup windows. " +
      "Leave it empty if you use a myconnectwise.net address." +
      "</p>";
    panel.appendChild(section);

    const elUrl = panel.querySelector("#cw-plugin-custom-url");

    // Mirrors normalizeCustomHost in renderer.js and validCustomHost in main.js.
    const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
    const OTHER_SITE_HOST = /(?:^|\.)(?:freshservice|freshworks|myfreshworks)\.com$/;
    function normalizeCustomHost(raw) {
      let value = String(raw || "").trim();
      if (!value) return "";
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = "https://" + value;
      let url;
      try { url = new URL(value); } catch { return null; }
      if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
      const host = url.hostname.toLowerCase().replace(/\.$/, "");
      return HOST.test(host) ? host : null;
    }

    function applyForm(s) {
      if (document.activeElement !== elUrl) elUrl.value = s.cwCustomHost || "";
    }
    applyForm(settingsAPI.getSettings());
    settingsAPI.onSettingsChanged(applyForm);

    elUrl.addEventListener("change", async function () {
      const host = normalizeCustomHost(elUrl.value);
      let error = "";
      if (host === null) error = "Enter your ConnectWise Manage address, e.g. https://connectwise.yourcompany.com";
      else if (OTHER_SITE_HOST.test(host)) error = "That is a Freshservice address, not a ConnectWise Manage one.";
      if (error) {
        elUrl.setCustomValidity(error);
        elUrl.reportValidity();
        return;
      }
      elUrl.setCustomValidity("");
      elUrl.value = host;
      const result = await settingsAPI.saveSettings({ cwCustomHost: host });
      if (result && result.success === false) {
        elUrl.setCustomValidity(result.error || "The address could not be saved.");
        elUrl.reportValidity();
      }
    });
    elUrl.addEventListener("input", function () { elUrl.setCustomValidity(""); });

    // ==================== REST API ====================

    const apiSection = document.createElement("div");
    apiSection.className = "settings-section";
    apiSection.innerHTML =
      '<h3 class="settings-section-title">API</h3>' +
      '<p class="settings-description settings-description-field">' +
      "Optional. With API keys, Ticket Search, ticket previews, Quick Actions and the Time Tracker work on ConnectWise tickets, " +
      "and AI Summarize reads tickets through the API. Create the keys in ConnectWise under <strong>My Account → API Keys</strong> " +
      "(or for an API member, under System → Members → API Members). The keys act with that member's security role. " +
      "MSP++ only calls the API when you search, hover over a ticket, use Quick Actions or log time; it never polls in the background." +
      "</p>" +

      '<div class="settings-field">' +
      '  <label class="settings-toggle">' +
      '    <input type="checkbox" id="cw-api-enabled" />' +
      '    <span class="settings-toggle-slider"></span>' +
      '    <span class="settings-toggle-label">Use the ConnectWise API</span>' +
      "  </label>" +
      "</div>" +

      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="cw-api-site">Site</label>' +
      '  <input type="text" id="cw-api-site" class="settings-text-input" placeholder="na.myconnectwise.net" maxlength="2048" spellcheck="false" autocomplete="off" />' +
      "</div>" +
      '<p class="settings-description settings-description-field">The address you sign in to ConnectWise at, such as na.myconnectwise.net, eu.myconnectwise.net or your own server. ' +
      "Empty uses the Custom URL above.</p>" +

      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="cw-api-company">Company ID</label>' +
      '  <input type="text" id="cw-api-company" class="settings-text-input" placeholder="The company you sign in with" maxlength="50" spellcheck="false" autocomplete="off" />' +
      "</div>" +

      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="cw-api-public">Public key</label>' +
      '  <input type="text" id="cw-api-public" class="settings-text-input" maxlength="64" spellcheck="false" autocomplete="off" />' +
      "</div>" +

      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="cw-api-private">Private key</label>' +
      '  <input type="password" id="cw-api-private" class="settings-text-input" maxlength="200" spellcheck="false" autocomplete="off" />' +
      "</div>" +
      '<p class="settings-description settings-description-field">The private key is stored encrypted, only goes into a settings export you encrypt with a password (MSP++ 0.9.3+), ' +
      "and only works with the site, company ID and public key it was saved with.</p>" +

      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="cw-api-client">Client ID</label>' +
      '  <input type="text" id="cw-api-client" class="settings-text-input" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" maxlength="36" spellcheck="false" autocomplete="off" />' +
      "</div>" +
      '<p class="settings-description settings-description-field">ConnectWise asks every integration for a Client ID. ' +
      "Get one free at developer.connectwise.com (ClientID under your profile) and paste it here.</p>" +

      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="cw-api-member">Your member ID</label>' +
      '  <input type="text" id="cw-api-member" class="settings-text-input" placeholder="Your ConnectWise username, e.g. jsmith" maxlength="60" spellcheck="false" autocomplete="off" />' +
      "</div>" +
      '<p class="settings-description settings-description-field">Used for <strong>Assign to me</strong> in Quick Actions and as the member on time entries. ' +
      "Empty leaves time entries to the member the keys belong to.</p>" +

      '<div class="settings-field">' +
      '  <div class="settings-field-row">' +
      '    <button type="button" id="cw-api-test" class="btn btn-small btn-primary">Test connection</button>' +
      '    <button type="button" id="cw-api-remove" class="btn btn-small btn-secondary">Remove private key</button>' +
      '    <span id="cw-api-status" class="settings-description"></span>' +
      "  </div>" +
      "</div>";
    panel.appendChild(apiSection);

    const el = {
      enabled: panel.querySelector("#cw-api-enabled"),
      site: panel.querySelector("#cw-api-site"),
      company: panel.querySelector("#cw-api-company"),
      pub: panel.querySelector("#cw-api-public"),
      priv: panel.querySelector("#cw-api-private"),
      client: panel.querySelector("#cw-api-client"),
      member: panel.querySelector("#cw-api-member"),
      test: panel.querySelector("#cw-api-test"),
      remove: panel.querySelector("#cw-api-remove"),
      status: panel.querySelector("#cw-api-status"),
    };

    // Mirror the patterns in main.js.
    const COMPANY = /^[A-Za-z0-9_.-]{1,50}$/;
    const PUBLIC_KEY = /^[A-Za-z0-9]{1,64}$/;
    const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const MEMBER = /^[A-Za-z0-9_.@-]{1,60}$/;

    function applyApiForm(s) {
      el.enabled.checked = s.cwApiEnabled !== false;
      [["site", "cwApiSite"], ["company", "cwApiCompany"], ["pub", "cwApiPublicKey"], ["client", "cwApiClientId"], ["member", "cwApiMember"]].forEach(function (pair) {
        if (document.activeElement !== el[pair[0]]) el[pair[0]].value = s[pair[1]] || "";
      });
      el.priv.value = "";
      el.priv.placeholder = s.cwApiPrivateKeySet ? "••••••••  (saved)" : "Paste your private key here";
      el.remove.style.display = s.cwApiPrivateKeySet ? "" : "none";
    }
    applyApiForm(settingsAPI.getSettings());
    settingsAPI.onSettingsChanged(applyApiForm);

    async function save(input, patch) {
      const result = await settingsAPI.saveSettings(patch);
      if (result && result.success === false) {
        input.setCustomValidity(result.error || "This couldn't be saved.");
        input.reportValidity();
        return false;
      }
      return true;
    }

    // Saves a text field after cleaning and checking it; check returns the
    // value to save, or null when it isn't valid.
    function bindText(input, key, check, message) {
      input.addEventListener("change", function () {
        const value = check(input.value.trim());
        if (value === null) {
          input.setCustomValidity(message);
          input.reportValidity();
          return;
        }
        input.setCustomValidity("");
        input.value = value;
        const patch = {};
        patch[key] = value;
        save(input, patch);
      });
      input.addEventListener("input", function () { input.setCustomValidity(""); });
    }

    function pattern(re, lower) {
      return function (v) {
        const value = lower ? v.toLowerCase() : v;
        return !value || re.test(value) ? value : null;
      };
    }

    bindText(el.site, "cwApiSite", function (v) {
      const host = normalizeCustomHost(v);
      return host === null || OTHER_SITE_HOST.test(host || "") ? null : host;
    }, "Enter the address you sign in to ConnectWise at, e.g. na.myconnectwise.net");
    bindText(el.company, "cwApiCompany", pattern(COMPANY), "The company ID is letters, digits, dots, dashes or underscores.");
    bindText(el.pub, "cwApiPublicKey", pattern(PUBLIC_KEY), "The public key is letters and digits only.");
    bindText(el.client, "cwApiClientId", pattern(CLIENT_ID, true), "The Client ID looks like 12345678-abcd-1234-abcd-1234567890ab.");
    bindText(el.member, "cwApiMember", pattern(MEMBER), "Enter your ConnectWise member ID (username), e.g. jsmith.");

    el.enabled.addEventListener("change", function () {
      settingsAPI.saveSettings({ cwApiEnabled: el.enabled.checked });
    });

    el.priv.addEventListener("change", async function () {
      const value = el.priv.value.trim();
      if (!value) return;
      el.priv.value = "";
      if (await save(el.priv, { cwApiPrivateKey: value })) el.status.textContent = "";
    });
    el.priv.addEventListener("input", function () { el.priv.setCustomValidity(""); });

    el.remove.addEventListener("click", async function () {
      const result = await settingsAPI.saveSettings({ cwApiPrivateKeyRemove: true });
      el.status.textContent = result && result.success ? "Private key removed" : "The private key could not be removed.";
    });

    el.test.addEventListener("click", async function () {
      el.test.disabled = true;
      el.status.textContent = "Testing…";
      try {
        const result = await window.backupAPI.pluginInvoke("plugin:connectwise-manage:test-connection", {});
        el.status.textContent = result && result.ok
          ? "Connected to " + result.site + (result.note || "")
          : ((result && result.error) || "Connection failed");
      } catch {
        el.status.textContent = "Connection failed";
      } finally {
        el.test.disabled = false;
      }
    });
  });
})();
