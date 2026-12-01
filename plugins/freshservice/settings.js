(function () {
  const settingsAPI = window.pluginSettingsAPI;
  if (!settingsAPI) return;

  settingsAPI.addPanel("freshservice", "Freshservice", function (panel) {

    const section = document.createElement("div");
    section.className = "settings-section";

    section.innerHTML =
      '<h3 class="settings-section-title">Freshservice API</h3>' +

      '<div class="settings-field">' +
      '  <label class="settings-toggle">' +
      '    <input type="checkbox" id="fsapi-plugin-enabled" />' +
      '    <span class="settings-toggle-slider"></span>' +
      '    <span class="settings-toggle-label">Read ticket details through the API</span>' +
      "  </label>" +
      "</div>" +

      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="fsapi-plugin-domain">Freshservice Domain</label>' +
      '  <input type="text" id="fsapi-plugin-domain" class="settings-text-input"' +
      '    placeholder="yourcompany.freshservice.com" maxlength="300" spellcheck="false" autocomplete="off" />' +
      '  <p id="fsapi-plugin-domain-error" class="settings-description" role="alert"' +
      '    style="display:none; color: var(--warning, #e94560); margin: 4px 0 0;"></p>' +
      "</div>" +

      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="fsapi-plugin-key">API Key</label>' +
      '  <input type="password" id="fsapi-plugin-key" class="settings-text-input"' +
      '    placeholder="Paste your API key here" maxlength="200" autocomplete="off" />' +
      "</div>" +

      '<div class="settings-field">' +
      '  <div class="settings-field-row">' +
      '    <button type="button" id="fsapi-plugin-test" class="btn btn-small btn-primary">Test connection</button>' +
      '    <button type="button" id="fsapi-plugin-remove" class="btn btn-small btn-secondary">Remove key</button>' +
      '    <span id="fsapi-plugin-status" class="settings-description"></span>' +
      "  </div>" +
      "</div>" +

      '<p class="settings-description settings-description-field">' +
      "Find your key in Freshservice under your profile → Profile Settings → API Key. " +
      "Summarize and Suggest read tickets through the API when this is set up, and read the page as before " +
      "when it isn't, or for changes, problems and releases. The domain must be your *.freshservice.com host " +
      "(not an alias such as service.yourcompany.com). The key is stored encrypted and only sent to the domain above." +
      "</p>";

    panel.appendChild(section);

    const aliasSection = document.createElement("div");
    aliasSection.className = "settings-section";
    aliasSection.innerHTML =
      '<h3 class="settings-section-title">Alias Host</h3>' +

      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="fsapi-plugin-alias">Alias host</label>' +
      '  <input type="text" id="fsapi-plugin-alias" class="settings-text-input"' +
      '    placeholder="service.yourcompany.com" maxlength="300" spellcheck="false" autocomplete="off" />' +
      "</div>" +

      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="fsapi-plugin-alias-target">Freshservice host</label>' +
      '  <input type="text" id="fsapi-plugin-alias-target" class="settings-text-input"' +
      '    placeholder="yourcompany.freshservice.com" maxlength="300" spellcheck="false" autocomplete="off" />' +
      "</div>" +

      '<p class="settings-description settings-description-field">' +
      "If your company reaches Freshservice through its own address, enter it as the alias host. " +
      "Any page opened on the alias host loads from the Freshservice host instead, with the rest of the " +
      "address (path, query and #) unchanged. Form posts to the alias, such as a sign-in response, and " +
      "API calls to the domain above are left as they are. Needs MSP++ 0.8.2 or newer." +
      "</p>";
    panel.appendChild(aliasSection);

    // ===== Ticket statuses =====
    // Every status the plugins know, with a box to name it. Freshservice's API
    // may leave custom statuses unnamed; a name typed here is used by Ticket
    // Search, previews, Quick Actions, SLA Countdown and the AI features.
    const statusSection = document.createElement("div");
    statusSection.className = "settings-section";
    statusSection.innerHTML =
      '<h3 class="settings-section-title">Ticket Statuses</h3>' +
      '<p class="settings-description settings-description-field">' +
      "The statuses on your Freshservice account. Type a name for any that say <em>not named</em> " +
      "(custom statuses Freshservice's API didn't name), or to show a status under another name. " +
      "Leave a box empty to use Freshservice's name. Needs the API key above." +
      "</p>" +
      '<p class="settings-description settings-description-field">' +
      "Tick <strong>Stops SLA</strong> for the statuses your SLA policies don't count, so the SLA Countdown plugin shows " +
      "<strong>Hold</strong> instead of counting down. Until you tick or untick one, Pending and statuses named " +
      "On Hold, Awaiting… or Waiting… stop it." +
      "</p>" +
      '<div id="fsapi-status-list" class="settings-field settings-field-column"></div>' +
      '<div class="settings-field">' +
      '  <div class="settings-field-row">' +
      '    <button type="button" id="fsapi-status-scan" class="btn btn-small btn-secondary">Look for other statuses</button>' +
      '    <button type="button" id="fsapi-sla-auto" class="btn btn-small btn-secondary">Guess which stop the SLA again</button>' +
      '    <span id="fsapi-status-note" class="settings-description"></span>' +
      "  </div>" +
      "</div>";
    panel.appendChild(statusSection);

    const elStatusList = statusSection.querySelector("#fsapi-status-list");
    const elStatusScan = statusSection.querySelector("#fsapi-status-scan");
    const elStatusNote = statusSection.querySelector("#fsapi-status-note");
    const elSlaAuto = statusSection.querySelector("#fsapi-sla-auto");
    let statusRows = [];

    function typedNames() {
      const raw = settingsAPI.getSettings().fsStatusNames;
      return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    }

    // The ticked "Stops SLA" statuses, or null while nothing has been ticked
    // (main.js then guesses by name, as slaPausedGuess does).
    function chosenPaused() {
      const raw = settingsAPI.getSettings().fsSlaPausedStatuses;
      return Array.isArray(raw) ? raw : null;
    }

    function stopsSla(st) {
      if (st.closed) return false;
      const chosen = chosenPaused();
      return chosen ? chosen.indexOf(st.value) !== -1 : !!st.slaPausedGuess;
    }

    function renderStatuses(list) {
      statusRows = list;
      // Keep the keyboard on a Stops SLA box that was just changed.
      const focused = elStatusList.contains(document.activeElement) ? document.activeElement.dataset.slaStatus : "";
      elStatusList.textContent = "";
      const typed = typedNames();
      list.forEach(function (st) {
        const row = document.createElement("div");
        row.className = "settings-field-row fsapi-status-row";
        row.style.alignItems = "center";
        row.style.gap = "8px";
        row.style.marginBottom = "4px";

        const num = document.createElement("span");
        num.className = "settings-description";
        num.style.minWidth = "3.5em";
        num.textContent = "#" + st.value;

        const input = document.createElement("input");
        input.type = "text";
        input.className = "settings-text-input";
        input.maxLength = 100;
        input.spellcheck = false;
        input.dataset.status = String(st.value);
        input.value = typeof typed[st.value] === "string" ? typed[st.value] : "";
        input.placeholder = st.apiName || "Status " + st.value;
        input.setAttribute("aria-label", "Name for status " + st.value);
        input.style.flex = "1";

        const note = document.createElement("span");
        note.className = "settings-description";
        if (!st.apiName) note.textContent = "not named by Freshservice";
        else if (st.closed) note.textContent = "finished";

        // Stops SLA: the first change saves the whole list as shown, so the
        // guess for every other status is kept as it was.
        const slaLabel = document.createElement("label");
        slaLabel.className = "settings-description fsapi-status-sla";
        slaLabel.style.display = "flex";
        slaLabel.style.alignItems = "center";
        slaLabel.style.gap = "4px";
        slaLabel.style.whiteSpace = "nowrap";
        const sla = document.createElement("input");
        sla.type = "checkbox";
        sla.dataset.slaStatus = String(st.value);
        sla.checked = stopsSla(st);
        sla.disabled = !!st.closed;
        sla.setAttribute("aria-label", "Status " + st.value + " stops the SLA clock");
        slaLabel.title = st.closed ? "A finished ticket has no SLA clock running" : "Tickets in this status don't count toward the SLA";
        slaLabel.appendChild(sla);
        slaLabel.appendChild(document.createTextNode("Stops SLA"));
        sla.addEventListener("change", function () {
          const paused = statusRows.filter(function (other) {
            return other.value === st.value ? sla.checked : stopsSla(other);
          }).map(function (other) { return other.value; });
          // Keep ticked statuses that aren't in this list right now.
          (chosenPaused() || []).forEach(function (n) {
            if (n !== st.value && paused.indexOf(n) === -1 && !statusRows.some(function (o) { return o.value === n; })) paused.push(n);
          });
          paused.sort(function (a, b) { return a - b; });
          settingsAPI.saveSettings({ fsSlaPausedStatuses: paused });
        });

        input.addEventListener("change", function () {
          const names = Object.assign({}, typedNames());
          const value = input.value.replace(/\s+/g, " ").trim();
          if (value) names[st.value] = value;
          else delete names[st.value];
          input.value = value;
          settingsAPI.saveSettings({ fsStatusNames: names });
        });

        note.style.minWidth = "11em";

        row.appendChild(num);
        row.appendChild(input);
        row.appendChild(slaLabel);
        row.appendChild(note);
        elStatusList.appendChild(row);
      });
      elSlaAuto.style.display = chosenPaused() ? "" : "none";
      if (focused) {
        const again = elStatusList.querySelector('input[data-sla-status="' + focused + '"]');
        if (again) again.focus();
      }
    }

    elSlaAuto.addEventListener("click", function () {
      settingsAPI.saveSettings({ fsSlaPausedStatuses: null });
    });

    async function loadStatuses(scan) {
      elStatusNote.textContent = scan ? "Looking through tickets…" : "";
      elStatusScan.disabled = true;
      try {
        const res = await window.backupAPI.pluginInvoke("plugin:freshservice:ticket-statuses", { scan: !!scan });
        if (res && Array.isArray(res.statuses)) renderStatuses(res.statuses);
        const notes = [];
        if (res && res.error) notes.push(res.error);
        (res && res.warnings || []).forEach(function (w) { notes.push(w); });
        if (!notes.length && scan) {
          const unnamed = (res.statuses || []).filter(function (st) { return !st.apiName; }).length;
          notes.push(unnamed
            ? unnamed + " status" + (unnamed === 1 ? " isn't" : "es aren't") + " named by Freshservice."
            : "No other statuses found.");
        }
        elStatusNote.textContent = notes.join(" ");
      } catch {
        elStatusNote.textContent = "Couldn't load the statuses.";
      } finally {
        elStatusScan.disabled = false;
      }
    }

    elStatusScan.addEventListener("click", function () { loadStatuses(true); });
    loadStatuses(false);

    const elEnabled = panel.querySelector("#fsapi-plugin-enabled");
    const elDomain  = panel.querySelector("#fsapi-plugin-domain");
    const elKey     = panel.querySelector("#fsapi-plugin-key");
    const elTest    = panel.querySelector("#fsapi-plugin-test");
    const elRemove  = panel.querySelector("#fsapi-plugin-remove");
    const elStatus  = panel.querySelector("#fsapi-plugin-status");
    const elAlias   = panel.querySelector("#fsapi-plugin-alias");
    const elAliasTo = panel.querySelector("#fsapi-plugin-alias-target");
    const elDomainError = panel.querySelector("#fsapi-plugin-domain-error");

    // Mirrors the Freshservice host pattern in main.js.
    const FRESHWORKS_HOST = /(?:^|\.)(?:freshservice|freshworks|myfreshworks)\.com$/i;

    // Mirrors normalizeDomain in main.js.
    function normalizeDomain(raw) {
      let value = String(raw || "").trim();
      if (!value) return null;
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = "https://" + value;
      let url;
      try { url = new URL(value); } catch { return null; }
      if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
      const host = url.hostname.toLowerCase();
      return /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ? host : null;
    }

    // Mirrors API_HOSTNAME_PATTERN and apiDomainError in main.js: "" when host
    // can be the API domain, else why not (pointing an alias at its target).
    const API_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+freshservice\.com$/i;
    function apiDomainError(host, s) {
      if (!host || API_HOST.test(host)) return "";
      const alias = normalizeDomain(s.fsAliasHost);
      const target = normalizeDomain(s.fsAliasTarget);
      if (alias && target && alias === host && FRESHWORKS_HOST.test(target)) {
        return "Use your *.freshservice.com host here. " + host + " is your alias host: enter " + target + " instead.";
      }
      return "Use your *.freshservice.com host here, such as yourcompany.freshservice.com, not " + host + ".";
    }

    // The saved domain, if it isn't allowed any more (saved by an older version
    // or imported), gets a standing error under the box. The API isn't used with it.
    function showSavedDomainError(s) {
      const saved = normalizeDomain(s.fsApiDomain || "");
      const error = saved ? apiDomainError(saved, s) : "";
      elDomainError.textContent = error ? error + " The API isn't used until this is changed." : "";
      elDomainError.style.display = error ? "" : "none";
    }

    function applyForm(s) {
      elEnabled.checked = s.fsApiEnabled !== false;
      if (document.activeElement !== elDomain) elDomain.value = s.fsApiDomain || "";
      if (document.activeElement !== elAlias) elAlias.value = s.fsAliasHost || "";
      if (document.activeElement !== elAliasTo) elAliasTo.value = s.fsAliasTarget || "";
      elKey.value = "";
      // A saved key only works with the domain it was entered for (main.js keyHost).
      const keyForOtherDomain = Boolean(
        s.fsApiKeySet && s.fsApiKeyHost && s.fsApiDomain && s.fsApiKeyHost !== s.fsApiDomain
      );
      elKey.placeholder = keyForOtherDomain
        ? "Enter the API key again for this domain"
        : (s.fsApiKeySet ? "••••••••  (saved)" : "Paste your API key here");
      elRemove.style.display = s.fsApiKeySet ? "" : "none";
      showSavedDomainError(s);
      if (keyForOtherDomain) {
        elStatus.textContent = "The saved API key was entered for " + s.fsApiKeyHost +
          ". Enter it again to use it with " + s.fsApiDomain + ".";
      }
    }

    applyForm(settingsAPI.getSettings());
    settingsAPI.onSettingsChanged(applyForm);
    // A new domain or key means a different status list; typed names changed
    // elsewhere (Import Settings) show in the boxes.
    const accountKey = function (s) { return String(s.fsApiDomain || "") + "|" + (s.fsApiKeySet ? "key" : ""); };
    let lastAccount = accountKey(settingsAPI.getSettings());
    settingsAPI.onSettingsChanged(function (s) {
      const now = accountKey(s || settingsAPI.getSettings());
      if (now !== lastAccount) { lastAccount = now; loadStatuses(false); return; }
      // Re-draw unless a name is being typed (a ticked box is already right).
      const typing = elStatusList.contains(document.activeElement) && document.activeElement.type === "text";
      if (!typing) renderStatuses(statusRows);
      else elSlaAuto.style.display = chosenPaused() ? "" : "none";
    });

    elEnabled.addEventListener("change", function () {
      settingsAPI.saveSettings({ fsApiEnabled: elEnabled.checked });
    });

    elDomain.addEventListener("change", function () {
      const raw = elDomain.value.trim();
      const domain = raw ? normalizeDomain(raw) : "";
      const error = domain === null
        ? "Enter your Freshservice host name, e.g. yourcompany.freshservice.com"
        : apiDomainError(domain, settingsAPI.getSettings());
      if (error) {
        elDomain.setCustomValidity(error);
        elDomain.reportValidity();
        elDomainError.textContent = error;
        elDomainError.style.display = "";
        return;
      }
      elDomain.setCustomValidity("");
      elDomain.value = domain;
      settingsAPI.saveSettings({ fsApiDomain: domain });
    });
    elDomain.addEventListener("input", function () {
      elDomain.setCustomValidity("");
      showSavedDomainError(settingsAPI.getSettings());
    });

    // Saves an alias field after checking it; check(host) returns an error or "".
    function bindHostField(el, key, check) {
      el.addEventListener("change", function () {
        const raw = el.value.trim();
        const host = raw ? normalizeDomain(raw) : "";
        const error = host === null ? "Enter a host name, e.g. " + el.placeholder : (host ? check(host) : "");
        if (error) {
          el.setCustomValidity(error);
          el.reportValidity();
          return;
        }
        el.setCustomValidity("");
        el.value = host;
        const patch = {};
        patch[key] = host;
        settingsAPI.saveSettings(patch);
      });
      el.addEventListener("input", function () { el.setCustomValidity(""); });
    }

    bindHostField(elAlias, "fsAliasHost", function (host) {
      if (FRESHWORKS_HOST.test(host)) return "The alias host is your company's own address, not a Freshservice one.";
      if (host === elAliasTo.value.trim().toLowerCase()) return "The alias host and Freshservice host must differ.";
      return "";
    });
    bindHostField(elAliasTo, "fsAliasTarget", function (host) {
      return FRESHWORKS_HOST.test(host) ? "" : "Enter your Freshservice host, e.g. yourcompany.freshservice.com";
    });

    elKey.addEventListener("change", async function () {
      const val = elKey.value.trim();
      if (!val) return;
      elKey.value = "";
      const result = await settingsAPI.saveSettings({ fsApiKey: val });
      if (!result || !result.success) {
        elKey.setCustomValidity((result && result.error) || "The API key could not be saved.");
        elKey.reportValidity();
        return;
      }
      elKey.placeholder = "••••••••  (saved)";
      elRemove.style.display = "";
      elStatus.textContent = "";
    });
    elKey.addEventListener("input", function () { elKey.setCustomValidity(""); });

    elRemove.addEventListener("click", async function () {
      const result = await settingsAPI.saveSettings({ fsApiKeyRemove: true });
      if (!result || !result.success) {
        elStatus.textContent = "The API key could not be removed.";
        return;
      }
      elKey.placeholder = "Paste your API key here";
      elRemove.style.display = "none";
      elStatus.textContent = "API key removed";
    });

    elTest.addEventListener("click", async function () {
      elTest.disabled = true;
      elStatus.textContent = "Testing…";
      try {
        const result = await window.backupAPI.pluginInvoke("plugin:freshservice:test-connection", {});
        elStatus.textContent = result && result.ok
          ? "Connected to " + result.domain
          : ((result && result.error) || "Connection failed");
      } catch {
        elStatus.textContent = "Connection failed";
      } finally {
        elTest.disabled = false;
      }
    });
  });

}());
