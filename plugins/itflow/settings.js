(function () {
  const settingsAPI = window.pluginSettingsAPI;
  if (!settingsAPI) return;

  settingsAPI.addPanel("itflow", "ITFlow", function (panel) {

    const section = document.createElement("div");
    section.className = "settings-section";
    section.innerHTML =
      '<h3 class="settings-section-title">ITFlow address</h3>' +

      '<div class="settings-field settings-field-column">' +
      '  <label class="settings-field-label" for="itflow-url">Address</label>' +
      '  <input type="text" id="itflow-url" class="settings-text-input"' +
      '    placeholder="https://itflow.yourcompany.com" maxlength="2048" spellcheck="false" autocomplete="off" />' +
      "</div>" +

      '<p class="settings-description settings-description-field">' +
      "The address of your own ITFlow server. Pages there are treated as ITFlow. It must start with https " +
      "and be just the server, with no folder after it. Reload any ITFlow tabs that are already open." +
      "</p>" +
      '<p class="settings-description settings-description-field"><a id="itflow-open" target="_blank" rel="noopener">Open ITFlow</a></p>';
    panel.appendChild(section);

    const elUrl = panel.querySelector("#itflow-url");
    const elOpen = panel.querySelector("#itflow-open");

    // Mirrors normalizeUrl in main.js.
    const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
    const OTHER_SITE_HOST = /(?:^|\.)(?:freshservice|freshworks|myfreshworks|myconnectwise)\.(?:com|net)$/;
    function normalizeUrl(raw) {
      let value = String(raw || "").trim();
      if (!value) return "";
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = "https://" + value;
      let url;
      try { url = new URL(value); } catch { return null; }
      if (url.protocol !== "https:" || url.username || url.password) return null;
      if ((url.pathname && url.pathname !== "/") || url.search || url.hash) return null;
      const host = url.hostname.toLowerCase();
      return HOST.test(host) && !OTHER_SITE_HOST.test(host) ? url.origin : null;
    }

    function applyForm(s) {
      if (document.activeElement !== elUrl) elUrl.value = s.itflowUrl || "";
      const origin = normalizeUrl(s.itflowUrl);
      if (origin) elOpen.href = origin + "/agent/";
      else elOpen.removeAttribute("href");
      elOpen.style.display = origin ? "" : "none";
    }
    applyForm(settingsAPI.getSettings());
    settingsAPI.onSettingsChanged(applyForm);

    elUrl.addEventListener("change", async function () {
      const origin = normalizeUrl(elUrl.value);
      if (origin === null) {
        elUrl.setCustomValidity("Enter your ITFlow address, e.g. https://itflow.yourcompany.com (https only, no folder).");
        elUrl.reportValidity();
        return;
      }
      elUrl.setCustomValidity("");
      elUrl.value = origin;
      const result = await settingsAPI.saveSettings({ itflowUrl: origin });
      if (result && result.success === false) {
        elUrl.setCustomValidity(result.error || "The address could not be saved.");
        elUrl.reportValidity();
      }
    });
    elUrl.addEventListener("input", function () { elUrl.setCustomValidity(""); });
  });
})();
