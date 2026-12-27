// Work Queue plugin — Settings window panel
(function () {
  const settingsAPI = window.pluginSettingsAPI;
  if (!settingsAPI) return;

  const MAX_INSTRUCTIONS = 1000;

  settingsAPI.addPanel("work-queue", "Work Queue", function (panel) {
    panel.innerHTML =
      '<div class="settings-section">' +
      '  <h3 class="settings-section-title">Work Queue</h3>' +
      '  <p class="settings-description settings-description-field">' +
      "    The <strong>📌 Queue</strong> tab in the side panel lists your open tickets in the order to work them. " +
      "    On Freshservice the tickets come from the API, so set up the domain and API key under <strong>Freshservice</strong> first. " +
      "    <strong>Sort with AI</strong> uses the provider chosen under <strong>AI Features</strong>, and sends nothing until you click it." +
      "  </p>" +
      '  <label class="settings-toggle settings-toggle-spaced">' +
      '    <input type="checkbox" id="plugin-wq-descriptions" />' +
      '    <span class="settings-toggle-slider"></span>' +
      '    <span class="settings-toggle-label">Send the start of each ticket\'s description to the AI</span>' +
      "  </label>" +
      '  <div class="settings-field">' +
      '    <label class="settings-field-label" for="plugin-wq-instructions">What matters most to you (added to the AI\'s instructions)</label>' +
      '    <textarea id="plugin-wq-instructions" class="settings-text-input" rows="4" maxlength="' + MAX_INSTRUCTIONS + '"' +
      '      placeholder="For example: VIP users first."></textarea>' +
      "  </div>" +
      "</div>";

    const descriptions = panel.querySelector("#plugin-wq-descriptions");
    const instructions = panel.querySelector("#plugin-wq-instructions");

    function populate(s) {
      descriptions.checked = s.workQueueAiDescriptions !== false;
      // Not while it's being typed in.
      if (document.activeElement !== instructions) instructions.value = s.workQueueAiInstructions || "";
    }
    populate(settingsAPI.getSettings());
    settingsAPI.onSettingsChanged(populate);

    descriptions.addEventListener("change", function () {
      settingsAPI.saveSettings({ workQueueAiDescriptions: descriptions.checked });
    });
    instructions.addEventListener("change", function () {
      settingsAPI.saveSettings({ workQueueAiInstructions: instructions.value.slice(0, MAX_INSTRUCTIONS) });
    });
  });
})();
