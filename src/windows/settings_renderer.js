"use strict";

// ===================================================
// MSP++ — Settings Window Renderer
// Handles all settings form logic. Saves via backupAPI.saveSettings;
// main.js broadcasts settings-changed to the main window so it can
// update its UI without needing to reload.
// ===================================================

document.addEventListener("DOMContentLoaded", function () {

  // ==================== Category Navigation ====================
  // switchPanel queries the DOM live so plugin-added panels and nav items
  // (injected after DOMContentLoaded) are always included.
  let currentPanel = "general";
  function switchPanel(id) {
    if (searchInput && searchInput.value) clearSearch();
    document.querySelectorAll(".settings-nav-item").forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.panel === id);
    });
    document.querySelectorAll(".settings-panel").forEach(function (p) {
      p.classList.toggle("active", p.id === "panel-" + id);
    });
    // A new page starts at its top, not wherever the last one was scrolled to.
    if (id !== currentPanel) {
      const content = document.querySelector(".settings-content");
      if (content) content.scrollTop = 0;
      currentPanel = id;
    }
  }
  // Opening Settings at a given part (from the command palette, menus and
  // notices): { panel: <a page id from SettingsPages | "plugins" | "browse">,
  // section?: <a section id on that page> } or { plugin: id } for that plugin's
  // tab, which exists once the plugin settings scripts have run (pluginPanelsReady).
  let pluginPanelsReady = null;
  function scrollToSection(sectionId) {
    const section = sectionId && document.getElementById(sectionId);
    if (section) section.scrollIntoView({ block: "start" });
  }
  function showSettingsTarget(raw) {
    const target = window.SettingsPages.normalizeTarget(raw);
    if (!target) return;
    if (target.panel === "browse") { switchPanel("plugins"); showPluginView("browse"); return; }
    if (target.panel) {
      switchPanel(target.panel);
      scrollToSection(target.section);
      return;
    }
    if (typeof target.plugin !== "string" || !pluginPanelsReady) return;
    pluginPanelsReady.then(function () {
      const ids = pluginPanelIds.get(target.plugin);
      if (ids && ids.length) switchPanel("plugin-" + ids[0]);
    });
  }
  // In-page links: <a href="#" data-settings-target='{"panel":"updates"}'>.
  document.addEventListener("click", function (e) {
    const link = e.target.closest && e.target.closest("[data-settings-target]");
    if (!link) return;
    e.preventDefault();
    try { showSettingsTarget(JSON.parse(link.getAttribute("data-settings-target"))); } catch { /* bad target */ }
  });
  window.backupAPI.onSettingsShow(showSettingsTarget);
  // ==================== Search ====================
  // Searches every page, core and plugin: the settings are read off the page
  // each time (about 200 elements, so there's no index to keep in step), and
  // SettingsSearch ranks them. Plugin tabs are found through the core classes
  // (.settings-section-title, .settings-toggle-label, .settings-field-label,
  // .settings-description) and an optional data-search-keywords attribute.
  const searchInput = document.getElementById("settings-search");
  const searchResults = document.getElementById("settings-search-results");
  const searchPanel = document.getElementById("panel-search");
  let searchTimer = null;

  function elementText(el) {
    return el ? (el.textContent || "").replace(/\s+/g, " ").trim() : "";
  }

  // Hidden by [hidden] or an inline display: none between the element and its panel.
  function isHiddenIn(el, panel) {
    for (let n = el; n && n !== panel; n = n.parentElement) {
      if (n.hasAttribute("hidden") || (n.style && n.style.display === "none")) return true;
    }
    return false;
  }

  function descriptionAfter(el) {
    const next = el.nextElementSibling;
    if (!next || !next.classList.contains("settings-description")) return "";
    const text = elementText(next);
    return text.length > 140 ? text.slice(0, 137).trimEnd() + "…" : text;
  }

  function keywordsOf(el, extra) {
    const attr = el.getAttribute("data-search-keywords");
    const own = [];
    const input = el.querySelector && el.querySelector("[data-search-keywords]");
    if (attr) own.push(attr);
    if (input && input !== el) own.push(input.getAttribute("data-search-keywords"));
    return own.concat(extra || []);
  }

  function collectSettings() {
    const entries = [];
    const nav = document.querySelector(".settings-nav");
    document.querySelectorAll(".settings-panel").forEach(function (panel) {
      if (panel === searchPanel) return;
      const panelKey = panel.id.replace(/^panel-/, "");
      const navBtn = nav && nav.querySelector('.settings-nav-item[data-panel="' + panelKey + '"]');
      const plugin = panel.dataset.pluginId ? findPlugin(panel.dataset.pluginId) : null;
      let page = navBtn ? elementText(navBtn.firstChild && navBtn.firstChild.nodeType === 3 ? navBtn.firstChild : navBtn) : panelKey;
      if (plugin) page = "Plugins › " + window.PluginCategories.categoryOf(plugin) + " › " + (plugin.name || plugin.id);
      const corePage = window.SettingsPages.findPage(panelKey);
      function push(el, label, section, description, extraKeywords) {
        if (!label || isHiddenIn(el, panel)) return;
        const sectionEl = el.closest(".settings-section");
        const coreSection = corePage && sectionEl ? corePage.sections.find(function (c) { return c.id === sectionEl.id; }) : null;
        entries.push({
          label: label, page: page, section: section || "", description: description || "",
          keywords: keywordsOf(el, (extraKeywords || []).concat(coreSection ? coreSection.keywords : [])),
          panel: panelKey, el: el,
        });
      }
      panel.querySelectorAll(".settings-section-title, .settings-toggle, .settings-field, .plugin-import-row .btn, summary").forEach(function (el) {
        const sectionEl = el.closest(".settings-section");
        const title = sectionEl ? elementText(sectionEl.querySelector(".settings-section-title")) : "";
        if (el.classList.contains("settings-section-title")) {
          // A plugin's own name is already listed once, from the plugin list.
          if (!plugin || elementText(el) !== (plugin.name || plugin.id)) push(el, elementText(el), "", "");
          return;
        }
        if (el.classList.contains("settings-toggle")) { push(el, elementText(el.querySelector(".settings-toggle-label")), title, descriptionAfter(el)); return; }
        if (el.classList.contains("settings-field")) {
          const label = el.querySelector(".settings-field-label");
          const btn = el.querySelector("button");
          push(el, elementText(label) || elementText(btn), title, descriptionAfter(el));
          return;
        }
        // Listed below, whether or not Browse is the open view.
        if (el.id !== "btn-plugin-repository-add") push(el, elementText(el), title, "");
      });
    });
    const addRepository = document.getElementById("btn-plugin-repository-add");
    if (addRepository && directoryState && directoryState.repositoriesEnabled) {
      entries.push({
        label: "Add Repository", page: "Plugins", section: "Repositories",
        description: "Install plugins from another developer's repository.",
        keywords: ["third party", "third-party", "plugin repository", "repositories", "source", "remove repository"],
        panel: "plugins", view: "browse", el: addRepository,
      });
    }
    plugins.forEach(function (p) {
      const ids = pluginPanelIds.get(p.id);
      const panel = ids && ids.length ? document.getElementById("panel-plugin-" + ids[0]) : null;
      if (!panel) return;
      entries.push({
        label: p.name || p.id, page: "Plugins › " + window.PluginCategories.categoryOf(p),
        section: "", description: p.description || "", keywords: [p.id, p.enabled === false ? "off" : "on"],
        panel: "plugin-" + ids[0], el: panel,
      });
    });
    return entries;
  }

  function crumbOf(e) {
    return e.section && e.section !== e.page ? e.page + " › " + e.section : e.page;
  }

  function showSearchPanel(on) {
    document.querySelectorAll(".settings-panel").forEach(function (p) {
      p.classList.toggle("active", on ? p === searchPanel : p.id === "panel-" + currentPanel);
    });
  }

  function clearSearch() {
    clearTimeout(searchTimer);
    searchInput.value = "";
    searchResults.textContent = "";
    showSearchPanel(false);
  }

  function openSearchResult(entry) {
    clearSearch();
    switchPanel(entry.panel);
    if (entry.view) showPluginView(entry.view);
    const node = entry.el;
    for (let n = node; n; n = n.parentElement) { if (n.tagName === "DETAILS") n.open = true; }
    node.scrollIntoView({ block: "center" });
    node.classList.remove("settings-flash");
    void node.offsetWidth;
    node.classList.add("settings-flash");
    const focusable = node.matches("button, input, select, textarea, summary") ? node : node.querySelector("input, select, textarea, button");
    if (focusable && typeof focusable.focus === "function") focusable.focus({ preventScroll: true });
    node.addEventListener("animationend", function done() {
      node.classList.remove("settings-flash");
      node.removeEventListener("animationend", done);
    });
  }

  function renderSearch() {
    const query = searchInput.value;
    if (!query.trim()) { clearSearch(); return; }
    const found = window.SettingsSearch.search(collectSettings(), query);
    searchResults.textContent = "";
    if (!found.length) {
      const none = document.createElement("div");
      none.className = "settings-search-empty";
      none.textContent = "No settings match \u201C" + query.trim() + "\u201D.";
      searchResults.appendChild(none);
    }
    found.forEach(function (entry) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "settings-search-result";
      row.setAttribute("role", "listitem");
      const label = document.createElement("span");
      label.className = "settings-search-result-label";
      label.textContent = entry.label;
      const crumb = document.createElement("span");
      crumb.className = "settings-search-result-crumb";
      crumb.textContent = crumbOf(entry);
      row.appendChild(label);
      row.appendChild(crumb);
      if (entry.description) {
        const desc = document.createElement("span");
        desc.className = "settings-search-result-desc";
        desc.textContent = entry.description;
        row.appendChild(desc);
      }
      row.addEventListener("click", function () { openSearchResult(entry); });
      searchResults.appendChild(row);
    });
    showSearchPanel(true);
  }

  if (searchInput && searchResults && searchPanel) {
    searchInput.addEventListener("input", function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(renderSearch, 120);
    });
    searchInput.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.preventDefault(); clearSearch(); return; }
      if (e.key === "Enter") { e.preventDefault(); clearTimeout(searchTimer); renderSearch(); const first = searchResults.querySelector(".settings-search-result"); if (first) first.click(); return; }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        clearTimeout(searchTimer); renderSearch();
        const first = searchResults.querySelector(".settings-search-result");
        if (first) first.focus();
      }
    });
    searchResults.addEventListener("keydown", function (e) {
      const rows = Array.from(searchResults.querySelectorAll(".settings-search-result"));
      const i = rows.indexOf(document.activeElement);
      if (e.key === "ArrowDown" && i < rows.length - 1) { e.preventDefault(); rows[i + 1].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); if (i > 0) rows[i - 1].focus(); else searchInput.focus(); }
      else if (e.key === "Escape") { e.preventDefault(); clearSearch(); searchInput.focus(); }
    });
    // Ctrl+F jumps to the search box.
    document.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        searchInput.focus();
        searchInput.select();
      }
    });
  }

  // The part to show when the window opened, from its address (?panel= or ?plugin=).
  const startTarget = (function () {
    try {
      const q = new URLSearchParams(window.location.search);
      if (q.get("panel")) return { panel: q.get("panel"), section: q.get("section") || undefined };
      if (q.get("plugin")) return { plugin: q.get("plugin") };
    } catch { /* no query */ }
    return null;
  }());

  // Event delegation covers both core and plugin-added nav buttons.
  (function () {
    const nav = document.querySelector(".settings-nav");
    if (nav) {
      nav.addEventListener("click", function (e) {
        const btn = e.target.closest(".settings-nav-item");
        if (btn) switchPanel(btn.dataset.panel);
      });
    }
  }());

  // Core settings fallback — only keys used by applySettingsForm() before the async load resolves.
  // Plugin keys are omitted; plugins handle their own missing-value fallbacks via getSettings().
  let appSettings = {
    sidePanelEnabled: true,
    panelCollapsed: false,
    sidePanelTab: "",
    sidePanelTabScroll: false,
    sidePanelBottomTabs: [],
    sidePanelBottomTab: "",
    sidePanelSplit: 0.5,
    sidePanelSide: "right",
    sidePanelPanes: {},
    sidePanelActive: {},
    sidePanelSplits: {},
    sidePanelWidths: {},
    barStripWeights: {},
    defaultUrl: "about:blank",
    theme: "dark",
    dismissedReleaseVersion: "",
    autoUpdate: true,
    restoreTabs: true,
    unreadTabBadges: true,
    siteTabColors: true,
    pluginAutoUpdate: false,
    pluginUpdateStage: "beta",
    pluginUpdateStageOverrides: {},
    pluginShowDeprecated: false,
    linkClickBackground: false,
    popOutAlwaysOnTop: false,
    windowsDeviceSignOn: true,
    profiles: [],
    temporaryProfileDeviceSignOn: true,
    closeToTray: false,
    startWithWindows: false,
    startHiddenInTray: false,
    openLinksFromApps: false,
    linkHosts: [],
    linkOtherLinks: "browser",
    linkFollowRedirects: "likely",
    linkOtherBrowser: "",
    linkHandBack: false,
    notificationSoundsOn: true,
    notificationSoundVolume: 70,
    notificationSounds: {},
  };

  // Settings > Notifications (sound-settings.js).
  const soundSettings = window.SoundSettings.init({
    document,
    api: window.backupAPI,
    getSettings: function () { return appSettings; },
    save: function (patch) {
      appSettings = Object.assign({}, appSettings, patch);
      soundSettings.render();
      return saveSettings(patch);
    },
  });

  // ==================== Element References ====================
  const settingSidePanel      = document.getElementById("setting-side-panel");
  const settingTabScroll      = document.getElementById("setting-side-panel-tab-scroll");
  const settingSidePanelSide  = document.getElementById("setting-side-panel-side");
  const settingDefaultUrl     = document.getElementById("setting-default-url");
  const settingRestoreTabs    = document.getElementById("setting-restore-tabs");
  const settingUnreadBadges   = document.getElementById("setting-unread-tab-badges");
  const settingLinkBackground = document.getElementById("setting-link-click-background");
  const settingPopOutOnTop    = document.getElementById("setting-pop-out-on-top");
  const settingSiteColors     = document.getElementById("setting-site-tab-colors");
  const settingWindowsSso     = document.getElementById("setting-windows-sso");
  const settingCloseToTray    = document.getElementById("setting-close-to-tray");
  const settingStartWithWin   = document.getElementById("setting-start-with-windows");
  const settingStartHidden    = document.getElementById("setting-start-hidden");
  const startupState          = document.getElementById("startup-state");
  const startupSettingsRow    = document.getElementById("startup-settings-row");
  const btnStartupSettings    = document.getElementById("btn-startup-settings");
  const windowsSsoSection     = document.getElementById("windows-sso-section");
  const windowsSsoState       = document.getElementById("windows-sso-state");
  const siteColorList         = document.getElementById("site-tab-color-list");
  const profileList           = document.getElementById("profile-list");
  const btnAddProfile         = document.getElementById("btn-add-profile");
  const profileStatus         = document.getElementById("profile-status");
  const settingTheme          = document.getElementById("setting-theme");
  const settingAutoUpdate     = document.getElementById("setting-auto-update");
  const updateModeNote        = document.getElementById("update-mode-note");
  const btnCheckUpdates       = document.getElementById("btn-check-updates");
  const updateStatusEl        = document.getElementById("update-status");
  const pluginList            = document.getElementById("plugin-list");
  const pluginRestartNotice   = document.getElementById("plugin-restart-notice");
  const btnImportPlugin       = document.getElementById("btn-import-plugin");
  const pluginImportStatus    = document.getElementById("plugin-import-status");
  const pluginSummary         = document.getElementById("plugin-summary");
  const pluginFilterBtns      = document.querySelectorAll(".plugin-filter-btn:not(.plugin-browse-filter-btn)");
  const btnImportFolder       = document.getElementById("btn-import-plugin-folder");
  const pluginViewTabs        = document.querySelectorAll(".plugin-view-tab");
  const pluginBrowseList      = document.getElementById("plugin-browse-list");
  const pluginDirectoryStatus = document.getElementById("plugin-directory-status");
  const pluginBrowseStatus    = document.getElementById("plugin-browse-action-status");
  const pluginBrowseFilterBtns = document.querySelectorAll(".plugin-browse-filter-btn");
  const btnPluginUpdateAll    = document.getElementById("btn-plugin-update-all");
  const btnPluginDirCheck     = document.getElementById("btn-plugin-directory-check");
  const settingPluginAutoUpd  = document.getElementById("setting-plugin-auto-update");
  const settingPluginStage    = document.getElementById("setting-plugin-update-stage");
  const settingShowDeprecated = document.getElementById("setting-plugin-show-deprecated");
  const pluginMovedBox        = document.getElementById("plugin-moved");
  const pluginUpdateCounts    = [document.getElementById("plugin-update-count"), document.getElementById("nav-plugin-update-count")];

  // ==================== Utilities ====================
  function debounce(fn, ms) {
    let t = null;
    return function (...args) { clearTimeout(t); t = setTimeout(() => fn.apply(this, args), ms); };
  }

  // Sends only the keys that changed. Other windows and plugin panels save too,
  // so this window's copy can be out of date and is never sent whole.
  // A failed save (invalid value, or the file couldn't be written) shows a
  // banner instead of looking saved.
  function saveSettings(patch) {
    return Promise.resolve(window.backupAPI.saveSettings(patch)).then(function (result) {
      showSaveResult(result);
      return result;
    }, function (err) {
      showSaveResult({ success: false });
      throw err;
    });
  }

  function showSaveResult(result) {
    let banner = document.getElementById("settings-save-error");
    if (result && result.success === false) {
      if (!banner) {
        banner = document.createElement("div");
        banner.id = "settings-save-error";
        banner.className = "settings-save-error";
        banner.setAttribute("role", "alert");
        document.body.appendChild(banner);
      }
      banner.textContent = result.error || "That change couldn't be saved.";
      banner.hidden = false;
    } else if (banner) {
      banner.hidden = true;
    }
  }

  // ==================== Form Population ====================
  // Last pluginCategoriesCollapsed value the plugin lists were drawn with.
  let lastCollapsedKey = null;

  function applySettingsForm(settings) {
    appSettings = settings;
    settingSidePanel.checked = settings.sidePanelEnabled !== false;
    settingTabScroll.checked = settings.sidePanelTabScroll === true;
    settingSidePanelSide.value = settings.sidePanelSide === "left" ? "left" : "right";

    const theme = settings.theme || "dark";
    document.body.setAttribute("data-theme", theme);
    settingTheme.checked = theme === "light";
    settingAutoUpdate.checked = settings.autoUpdate !== false;
    if (settingPluginAutoUpd) settingPluginAutoUpd.checked = settings.pluginAutoUpdate === true;
    if (settingPluginStage) settingPluginStage.value = window.PluginStages.updateStageFor(settings, null);
    if (settingShowDeprecated) {
      const show = settings.pluginShowDeprecated === true;
      const changed = settingShowDeprecated.checked !== show;
      settingShowDeprecated.checked = show;
      if (changed) renderBrowseList();
    }
    refreshStageOverrideSelects();
    settingRestoreTabs.checked = settings.restoreTabs !== false;
    settingUnreadBadges.checked = settings.unreadTabBadges !== false;
    settingLinkBackground.checked = settings.linkClickBackground === true;
    settingPopOutOnTop.checked = settings.popOutAlwaysOnTop === true;
    settingWindowsSso.checked = settings.windowsDeviceSignOn !== false;
    renderTrayStartup();
    renderAppLinks();
    settingSiteColors.checked = settings.siteTabColors !== false;
    renderSiteColorList();
    renderProfileList();
    soundSettings.render();
    const collapsedKey = JSON.stringify(settings.pluginCategoriesCollapsed || null);
    if (collapsedKey !== lastCollapsedKey) {
      lastCollapsedKey = collapsedKey;
      renderPluginList();
      renderBrowseList();
      applyNavCollapsed();
    }

    if (document.activeElement !== settingDefaultUrl) {
      settingDefaultUrl.value = settings.defaultUrl && settings.defaultUrl !== "about:blank" ? settings.defaultUrl : "";
    }
  }

  // ==================== Settings Event Listeners ====================

  settingSidePanel.addEventListener("change", function () {
    appSettings.sidePanelEnabled = settingSidePanel.checked;
    saveSettings({ sidePanelEnabled: appSettings.sidePanelEnabled });
  });

  document.getElementById("btn-customize-layout").addEventListener("click", function () {
    window.backupAPI.startLayoutEdit();
  });

  settingSidePanelSide.addEventListener("change", function () {
    appSettings.sidePanelSide = settingSidePanelSide.value === "left" ? "left" : "right";
    saveSettings({ sidePanelSide: appSettings.sidePanelSide });
  });

  settingTabScroll.addEventListener("change", function () {
    appSettings.sidePanelTabScroll = settingTabScroll.checked;
    saveSettings({ sidePanelTabScroll: appSettings.sidePanelTabScroll });
  });

  settingRestoreTabs.addEventListener("change", function () {
    appSettings.restoreTabs = settingRestoreTabs.checked;
    saveSettings({ restoreTabs: appSettings.restoreTabs });
  });

  settingUnreadBadges.addEventListener("change", function () {
    appSettings.unreadTabBadges = settingUnreadBadges.checked;
    saveSettings({ unreadTabBadges: appSettings.unreadTabBadges });
  });

  settingLinkBackground.addEventListener("change", function () {
    appSettings.linkClickBackground = settingLinkBackground.checked;
    saveSettings({ linkClickBackground: appSettings.linkClickBackground });
  });

  settingPopOutOnTop.addEventListener("change", function () {
    appSettings.popOutAlwaysOnTop = settingPopOutOnTop.checked;
    saveSettings({ popOutAlwaysOnTop: appSettings.popOutAlwaysOnTop });
  });

  // ----- Tray and Startup (tray-startup.js) -----
  // null until the main process says what this install supports.
  let startupStatus = null;

  function renderTrayStartup() {
    settingCloseToTray.checked = appSettings.closeToTray === true;
    settingStartWithWin.checked = appSettings.startWithWindows === true;
    settingStartHidden.checked = appSettings.startHiddenInTray === true;
    const supported = !startupStatus || startupStatus.supported;
    settingStartWithWin.disabled = !supported;
    settingStartHidden.disabled = !supported || !(appSettings.closeToTray === true && appSettings.startWithWindows === true);
    const message = startupStatus ? startupStatus.message : "";
    startupState.textContent = message;
    startupState.hidden = !message;
    // .plugin-import-row sets display, which beats the hidden attribute.
    startupSettingsRow.style.display = startupStatus && startupStatus.blocked ? "" : "none";
  }

  function refreshStartupStatus() {
    if (!window.backupAPI.getStartupStatus) return Promise.resolve();
    return window.backupAPI.getStartupStatus()
      .then(function (st) {
        startupStatus = st || null;
        // The Store build's startup task can also be turned on or off in Windows'
        // Startup apps; Windows' answer wins.
        if (st && st.mode === "store" && st.supported && !st.blocked && st.enabled !== (appSettings.startWithWindows === true)) {
          appSettings.startWithWindows = st.enabled;
          saveSettings({ startWithWindows: st.enabled });
        }
        renderTrayStartup();
      })
      .catch(function () { /* keep what's shown */ });
  }

  settingCloseToTray.addEventListener("change", function () {
    appSettings.closeToTray = settingCloseToTray.checked;
    renderTrayStartup();
    saveSettings({ closeToTray: appSettings.closeToTray });
  });

  settingStartWithWin.addEventListener("change", function () {
    appSettings.startWithWindows = settingStartWithWin.checked;
    renderTrayStartup();
    Promise.resolve(saveSettings({ startWithWindows: appSettings.startWithWindows })).then(refreshStartupStatus);
  });

  settingStartHidden.addEventListener("change", function () {
    appSettings.startHiddenInTray = settingStartHidden.checked;
    saveSettings({ startHiddenInTray: appSettings.startHiddenInTray });
  });

  btnStartupSettings.addEventListener("click", function () {
    window.backupAPI.openStartupSettings();
  });

  refreshStartupStatus();

  // ----- Links from Other Apps (app-links.js) -----
  const settingLinksFromApps = document.getElementById("setting-links-from-apps");
  const settingLinkHosts     = document.getElementById("setting-link-hosts");
  const settingLinkOther     = document.getElementById("setting-link-other");
  const settingLinkBrowser   = document.getElementById("setting-link-browser");
  const settingLinkFollow    = document.getElementById("setting-link-follow");
  const btnAppLinksChoose    = document.getElementById("btn-app-links-choose");
  const appLinksState        = document.getElementById("app-links-state");
  // null until the main process says what this install supports.
  let appLinksStatus = null;

  function renderAppLinks() {
    const on = appSettings.openLinksFromApps === true;
    const supported = !appLinksStatus || appLinksStatus.supported;
    settingLinksFromApps.checked = on;
    settingLinksFromApps.disabled = !supported;
    // .plugin-import-row sets display, which beats the hidden attribute.
    document.getElementById("app-links-choose-row").style.display = supported && on && !(appLinksStatus && appLinksStatus.isDefault) ? "" : "none";
    document.getElementById("app-links-options").hidden = !(supported && on);
    let message = "";
    if (!supported) message = "Only available in the installed or Microsoft Store app.";
    else if (appLinksStatus && on) {
      message = appLinksStatus.isDefault ? "MSP++ is your Windows default browser." :
        "MSP++ isn't your default browser yet, so other apps' links don't reach it.";
    } else if (appLinksStatus && appLinksStatus.isDefault) {
      message = "MSP++ is your Windows default browser, but this is off, so links are passed to your other browser. Turn it on, or pick another default in Windows Settings.";
    }
    appLinksState.textContent = message;
    appLinksState.hidden = !message;

    if (document.activeElement !== settingLinkHosts) {
      settingLinkHosts.value = (appSettings.linkHosts || []).join("\n");
    }
    settingLinkOther.value = appSettings.linkOtherLinks === "app" ? "app" : "browser";
    document.getElementById("app-links-warning").hidden = settingLinkOther.value !== "app";
    const follow = appSettings.linkFollowRedirects;
    settingLinkFollow.value = follow === "off" || follow === "all" ? follow : "likely";
    // Everything opens here anyway, so there is nothing to follow.
    settingLinkFollow.disabled = settingLinkOther.value === "app";
    document.getElementById("app-links-follow-warning").hidden =
      settingLinkFollow.disabled || settingLinkFollow.value !== "all";

    const list = (appLinksStatus && appLinksStatus.browsers) || [];
    const chosen = appSettings.linkOtherBrowser || "";
    settingLinkBrowser.textContent = "";
    list.forEach(function (b) {
      const option = document.createElement("option");
      option.value = b.name;
      option.textContent = b.label;
      settingLinkBrowser.appendChild(option);
    });
    if (chosen && list.some(function (b) { return b.name === chosen; })) settingLinkBrowser.value = chosen;
  }

  function refreshAppLinksStatus() {
    if (!window.backupAPI.getAppLinksStatus) return Promise.resolve();
    return window.backupAPI.getAppLinksStatus()
      .then(function (st) {
        appLinksStatus = st || null;
        renderAppLinks();
      })
      .catch(function () { /* keep what's shown */ });
  }

  settingLinksFromApps.addEventListener("change", function () {
    const on = settingLinksFromApps.checked;
    settingLinksFromApps.disabled = true;
    // The main process saves it and sends the new settings back.
    window.backupAPI.setLinksFromApps(on).then(function (result) {
      if (!result || !result.ok) appSettings.openLinksFromApps = !on;
      else appSettings.openLinksFromApps = on;
      return refreshAppLinksStatus();
    }).catch(function () { return refreshAppLinksStatus(); });
  });

  btnAppLinksChoose.addEventListener("click", function () {
    window.backupAPI.chooseDefaultBrowser();
  });

  settingLinkHosts.addEventListener("change", function () {
    const hosts = [];
    settingLinkHosts.value.split(/[\n,]+/).forEach(function (line) {
      const host = window.LinkHosts.normalizeHost(line);
      if (host && hosts.indexOf(host) === -1 && hosts.length < window.LinkHosts.MAX_HOSTS) hosts.push(host);
    });
    appSettings.linkHosts = hosts;
    settingLinkHosts.value = hosts.join("\n");
    saveSettings({ linkHosts: hosts });
  });

  settingLinkOther.addEventListener("change", function () {
    appSettings.linkOtherLinks = settingLinkOther.value;
    renderAppLinks();
    saveSettings({ linkOtherLinks: appSettings.linkOtherLinks });
  });

  settingLinkFollow.addEventListener("change", function () {
    appSettings.linkFollowRedirects = settingLinkFollow.value;
    renderAppLinks();
    saveSettings({ linkFollowRedirects: appSettings.linkFollowRedirects });
  });

  settingLinkBrowser.addEventListener("change", function () {
    appSettings.linkOtherBrowser = settingLinkBrowser.value;
    saveSettings({ linkOtherBrowser: appSettings.linkOtherBrowser });
  });

  // The person picks the default in Windows Settings, then comes back.
  window.addEventListener("focus", refreshAppLinksStatus);
  refreshAppLinksStatus();

  settingWindowsSso.addEventListener("change", function () {
    appSettings.windowsDeviceSignOn = settingWindowsSso.checked;
    saveSettings({ windowsDeviceSignOn: appSettings.windowsDeviceSignOn });
    renderProfileList();
  });

  // Shows the device sign-on section only where it works, and whether this PC
  // has a proof to send. Each profile's device sign-on switch shows there too.
  let deviceSignOnSupported = false;
  Promise.resolve(window.backupAPI.getWindowsSsoStatus ? window.backupAPI.getWindowsSsoStatus() : null)
    .then(function (st) {
      if (!st || !st.supported) return;
      deviceSignOnSupported = true;
      renderProfileList();
      windowsSsoSection.hidden = false;
      windowsSsoState.textContent = st.available
        ? "This PC is registered with your organisation: device sign-on is available."
        : "No device sign-on on this PC. It needs a PC registered with your organisation (Entra ID) and Windows signed in with your work account.";
    })
    .catch(function () { /* leave the section hidden */ });

  settingSiteColors.addEventListener("change", function () {
    appSettings.siteTabColors = settingSiteColors.checked;
    saveSettings({ siteTabColors: appSettings.siteTabColors });
    renderSiteColorList();
  });

  // ==================== Sign-In Profiles ====================
  // One row per profile: colour, name, device sign-on (Windows only) and
  // Delete, then the built-in Temporary profile. Saved as profiles (see
  // profiles.js); deleting one also wipes its sign-ins.

  const Profiles = window.Profiles;
  let profileDeleting = null; // id of the profile whose Delete is being confirmed

  function saveProfiles(next) {
    appSettings.profiles = next;
    return saveSettings({ profiles: next });
  }

  function profileSignOnToggle(checked, label, onChange) {
    const wrap = document.createElement("label");
    wrap.className = "profile-sso";
    wrap.title = "Send Windows device sign-on to Microsoft sign-in pages in this profile's tabs. " +
      "Turn it off when this profile signs in as someone other than your Windows work account.";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = checked;
    box.disabled = appSettings.windowsDeviceSignOn === false;
    box.setAttribute("aria-label", label);
    box.addEventListener("change", function () { onChange(box.checked); });
    const text = document.createElement("span");
    text.textContent = "Device sign-on";
    wrap.appendChild(box);
    wrap.appendChild(text);
    return wrap;
  }

  function profileBadge(profile) {
    const badge = document.createElement("span");
    badge.className = "profile-badge" + (profile.temporary ? " profile-badge-temp" : "");
    badge.textContent = Profiles.initial(profile.name);
    badge.style.backgroundColor = profile.color;
    return badge;
  }

  function renderProfileList() {
    if (!profileList) return;
    // Don't rebuild under the user's typing or an open colour picker.
    const active = document.activeElement;
    if (profileList.contains(active) && (active.type === "color" || active.type === "text")) return;
    profileList.textContent = "";
    const list = Profiles.profilesOf(appSettings);

    list.forEach(function (p) {
      const row = document.createElement("div");
      row.className = "profile-row";
      row.dataset.profileId = p.id;

      const picker = document.createElement("input");
      picker.type = "color";
      picker.className = "site-color-picker";
      picker.value = p.color;
      picker.title = "Choose the colour for " + p.name + " tabs";
      picker.setAttribute("aria-label", p.name + " colour");
      picker.addEventListener("change", function () {
        picker.blur();
        saveProfiles(Profiles.withChanges(Profiles.profilesOf(appSettings), p.id, { color: picker.value }));
        renderProfileList();
      });

      const name = document.createElement("input");
      name.type = "text";
      name.className = "settings-text-input profile-name-input";
      name.value = p.name;
      name.maxLength = Profiles.MAX_NAME_LENGTH;
      name.spellcheck = false;
      name.setAttribute("aria-label", "Profile name");
      function commitName() {
        const clean = Profiles.cleanName(name.value);
        if (!clean) { name.value = p.name; return; }
        if (clean === p.name) return;
        saveProfiles(Profiles.withChanges(Profiles.profilesOf(appSettings), p.id, { name: clean }));
      }
      name.addEventListener("change", commitName);
      name.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); name.blur(); }
        if (e.key === "Escape") { name.value = p.name; name.blur(); }
      });
      name.addEventListener("blur", function () { renderProfileList(); });

      row.appendChild(picker);
      row.appendChild(profileBadge(p));
      row.appendChild(name);
      if (deviceSignOnSupported) {
        row.appendChild(profileSignOnToggle(p.deviceSignOn !== false, "Device sign-on for " + p.name, function (on) {
          saveProfiles(Profiles.withChanges(Profiles.profilesOf(appSettings), p.id, { deviceSignOn: on }));
        }));
      }

      if (profileDeleting === p.id) {
        const confirm = document.createElement("span");
        confirm.className = "profile-delete-confirm";
        const msg = document.createElement("span");
        msg.textContent = "Sign out and close its tabs?";
        const yes = document.createElement("button");
        yes.type = "button";
        yes.className = "btn btn-small btn-warning";
        yes.textContent = "Delete";
        yes.addEventListener("click", function () { deleteProfile(p); });
        const no = document.createElement("button");
        no.type = "button";
        no.className = "btn btn-small btn-secondary";
        no.textContent = "Cancel";
        no.addEventListener("click", function () { profileDeleting = null; renderProfileList(); });
        confirm.appendChild(msg);
        confirm.appendChild(yes);
        confirm.appendChild(no);
        row.appendChild(confirm);
      } else {
        const del = document.createElement("button");
        del.type = "button";
        del.className = "btn btn-small btn-secondary";
        del.textContent = "Delete";
        del.title = "Delete " + p.name + " and everything it is signed in to";
        del.addEventListener("click", function () { profileDeleting = p.id; renderProfileList(); });
        row.appendChild(del);
      }
      profileList.appendChild(row);
    });

    // The built-in Temporary profile: always there, only device sign-on to set.
    const temp = document.createElement("div");
    temp.className = "profile-row profile-row-builtin";
    const tempSpacer = document.createElement("span");
    tempSpacer.className = "profile-color-spacer";
    const tempName = document.createElement("span");
    tempName.className = "profile-builtin-name";
    tempName.textContent = "Temporary (built in, forgets its sign-ins when its last tab closes)";
    temp.appendChild(tempSpacer);
    temp.appendChild(profileBadge(Profiles.TEMP_PROFILE));
    temp.appendChild(tempName);
    if (deviceSignOnSupported) {
      temp.appendChild(profileSignOnToggle(appSettings.temporaryProfileDeviceSignOn !== false, "Device sign-on for Temporary", function (on) {
        appSettings.temporaryProfileDeviceSignOn = on;
        saveSettings({ temporaryProfileDeviceSignOn: on });
      }));
    }
    profileList.appendChild(temp);

    btnAddProfile.disabled = list.length >= Profiles.MAX_PROFILES;
    btnAddProfile.title = btnAddProfile.disabled ? "You can have up to " + Profiles.MAX_PROFILES + " profiles" : "";
  }

  function deleteProfile(p) {
    profileDeleting = null;
    const next = Profiles.without(Profiles.profilesOf(appSettings), p.id);
    saveProfiles(next).then(function (result) {
      if (!result || !result.success) return null;
      // Gone from the settings (its tabs close); now wipe its sign-ins.
      return window.backupAPI.forgetProfileData(p.id).then(function (res) {
        profileStatus.textContent = res && res.success ? "Deleted " + p.name + " and signed it out." : "";
      });
    }).catch(function (err) {
      console.error("[Profiles] Delete failed:", err);
    }).then(renderProfileList);
    renderProfileList();
  }

  btnAddProfile.addEventListener("click", function () {
    const list = Profiles.profilesOf(appSettings);
    if (list.length >= Profiles.MAX_PROFILES) return;
    const profile = Profiles.createProfile(list);
    profileStatus.textContent = "";
    saveProfiles(list.concat([profile])).then(function () {
      renderProfileList();
      // Ready to type the name.
      const input = profileList.querySelector('[data-profile-id="' + profile.id + '"] .profile-name-input');
      if (input) { input.focus(); input.select(); }
    });
    renderProfileList();
  });

  // ==================== Site Tab Colours ====================
  // One row per loaded site plugin: a colour picker, "No colour" and "Default"
  // (the plugin's own colour). Saved as siteTabColorOverrides; see site-colors.js.

  const FALLBACK_SITE_COLOR = "#7c8a9e"; // picker value for a site with no colour

  function saveSiteColor(siteId, color, reset) {
    const next = window.SiteColors.withOverride(appSettings.siteTabColorOverrides, siteId, color, reset);
    appSettings.siteTabColorOverrides = next;
    saveSettings({ siteTabColorOverrides: next });
    renderSiteColorList();
  }

  function renderSiteColorList() {
    if (!siteColorList) return;
    // Don't rebuild under an open colour picker; its own change handler re-renders.
    if (siteColorList.contains(document.activeElement) && document.activeElement.type === "color") return;
    siteColorList.innerHTML = "";
    const sites = plugins.filter(function (p) { return p.site; });
    siteColorList.hidden = sites.length === 0;
    const enabled = appSettings.siteTabColors !== false;
    siteColorList.classList.toggle("site-color-list-disabled", !enabled);
    const overrides = appSettings.siteTabColorOverrides || {};

    sites.forEach(function (p) {
      const defaultColor = window.SiteColors.normalizeColor(p.site.color);
      const color = window.SiteColors.colorForSite(p.id, defaultColor, { siteTabColorOverrides: overrides });
      const changed = Object.prototype.hasOwnProperty.call(overrides, p.id);

      const row = document.createElement("div");
      row.className = "site-color-row";

      const picker = document.createElement("input");
      picker.type = "color";
      picker.className = "site-color-picker";
      picker.value = color || defaultColor || FALLBACK_SITE_COLOR;
      picker.disabled = !enabled;
      picker.title = "Choose the colour for " + p.site.name + " tabs";
      picker.setAttribute("aria-label", p.site.name + " tab colour");
      picker.classList.toggle("site-color-none", !color);
      picker.addEventListener("change", function () {
        picker.blur();
        saveSiteColor(p.id, picker.value, false);
      });

      const name = document.createElement("span");
      name.className = "site-color-name";
      name.textContent = p.site.name + (color ? "" : " (no colour)");

      const off = document.createElement("button");
      off.type = "button";
      off.className = "btn btn-small btn-secondary";
      off.textContent = "No colour";
      off.disabled = !enabled || !color;
      off.addEventListener("click", function () { saveSiteColor(p.id, "", false); });

      const reset = document.createElement("button");
      reset.type = "button";
      reset.className = "btn btn-small btn-secondary";
      reset.textContent = "Default";
      reset.title = defaultColor ? "Use the colour " + p.site.name + " comes with" : "This site has no colour of its own";
      reset.disabled = !enabled || !changed;
      reset.addEventListener("click", function () { saveSiteColor(p.id, "", true); });

      row.appendChild(picker);
      row.appendChild(name);
      row.appendChild(off);
      row.appendChild(reset);
      siteColorList.appendChild(row);
    });
  }

  settingTheme.addEventListener("change", function () {
    appSettings.theme = settingTheme.checked ? "light" : "dark";
    document.body.setAttribute("data-theme", appSettings.theme);
    saveSettings({ theme: appSettings.theme });
  });

  settingAutoUpdate.addEventListener("change", function () {
    appSettings.autoUpdate = settingAutoUpdate.checked;
    saveSettings({ autoUpdate: appSettings.autoUpdate });
  });

  if (settingPluginAutoUpd) {
    settingPluginAutoUpd.addEventListener("change", function () {
      appSettings.pluginAutoUpdate = settingPluginAutoUpd.checked;
      saveSettings({ pluginAutoUpdate: appSettings.pluginAutoUpdate });
    });
  }

  if (settingShowDeprecated) {
    settingShowDeprecated.addEventListener("change", function () {
      appSettings.pluginShowDeprecated = settingShowDeprecated.checked;
      saveSettings({ pluginShowDeprecated: appSettings.pluginShowDeprecated });
      renderBrowseList();
    });
  }

  // ==================== Plugin release stages ====================
  // Stable first: the list reads from safest to least finished.
  const STAGES_SAFEST_FIRST = window.PluginStages.STAGES.slice().reverse();

  function fillStageOptions(select) {
    STAGES_SAFEST_FIRST.forEach(function (st) {
      const opt = document.createElement("option");
      opt.value = st.id;
      opt.textContent = st.minLabel;
      select.appendChild(opt);
    });
  }

  if (settingPluginStage) {
    fillStageOptions(settingPluginStage);
    settingPluginStage.value = window.PluginStages.DEFAULT_UPDATE_STAGE;
    settingPluginStage.addEventListener("change", function () {
      appSettings.pluginUpdateStage = settingPluginStage.value;
      saveSettings({ pluginUpdateStage: appSettings.pluginUpdateStage });
      refreshStageOverrideSelects();
    });
  }

  // A coloured badge for a plugin's release stage, with what it means on
  // hover. Every plugin gets one (no stage in the manifest means stable). A
  // deprecated plugin's last version gets a grey Deprecated badge instead.
  function stageBadge(stage, deprecated) {
    const info = deprecated ? window.PluginStages.displayInfo(window.PluginStages.DEPRECATED) : window.PluginStages.info(stage);
    const badge = document.createElement("span");
    badge.className = "plugin-badge plugin-badge-stage plugin-badge-stage-" + info.id;
    badge.textContent = info.label;
    badge.title = info.description;
    return badge;
  }

  function globalStageLabel() {
    const st = window.PluginStages.info(window.PluginStages.updateStageFor(appSettings, null));
    return "Use default (" + st.minLabel + ")";
  }

  // Per-plugin "Updates" choice in a directory plugin's settings tab. "" means
  // follow the global Update Plugins To setting.
  function buildStageOverrideRow(plugin) {
    const row = document.createElement("div");
    row.className = "plugin-stage-row";
    const id = "plugin-stage-override-" + plugin.id;
    const label = document.createElement("label");
    label.htmlFor = id;
    label.textContent = "Updates:";
    const select = document.createElement("select");
    select.id = id;
    select.className = "settings-select-input plugin-stage-override";
    select.dataset.pluginId = plugin.id;
    const def = document.createElement("option");
    def.value = "";
    def.textContent = globalStageLabel();
    select.appendChild(def);
    fillStageOptions(select);
    const overrides = appSettings.pluginUpdateStageOverrides || {};
    select.value = window.PluginStages.isStage(overrides[plugin.id]) ? overrides[plugin.id] : "";
    select.title = "The lowest release stage " + (plugin.name || plugin.id) + " updates to";
    select.addEventListener("change", function () {
      const next = Object.assign({}, appSettings.pluginUpdateStageOverrides || {});
      if (select.value) next[plugin.id] = select.value;
      else delete next[plugin.id];
      appSettings.pluginUpdateStageOverrides = next;
      saveSettings({ pluginUpdateStageOverrides: next });
    });
    row.appendChild(label);
    row.appendChild(select);
    return row;
  }

  function refreshStageOverrideSelects() {
    const overrides = appSettings.pluginUpdateStageOverrides || {};
    document.querySelectorAll("select.plugin-stage-override").forEach(function (select) {
      if (select.options[0]) select.options[0].textContent = globalStageLabel();
      const v = overrides[select.dataset.pluginId];
      select.value = window.PluginStages.isStage(v) ? v : "";
    });
  }

  // Takes this plugin's updates at `stage` from now on, as its Updates choice does.
  // Resolves false, with the old choice back, when it couldn't be saved.
  function setStageOverride(id, stage) {
    const before = appSettings.pluginUpdateStageOverrides || {};
    const next = Object.assign({}, before);
    next[id] = stage;
    appSettings.pluginUpdateStageOverrides = next;
    refreshStageOverrideSelects();
    const undo = function () {
      appSettings.pluginUpdateStageOverrides = before;
      refreshStageOverrideSelects();
      return false;
    };
    return saveSettings({ pluginUpdateStageOverrides: next }).then(function (result) {
      return result && result.success === false ? undo() : true;
    }, undo);
  }

  // ==================== Stay on this version ====================

  function isPinned(id) {
    return Boolean(directoryState && (directoryState.pinned || []).includes(id));
  }

  // Last failure per plugin, so it survives the row being redrawn.
  const pinErrors = new Map();

  function buildPinToggle(id, name) {
    const label = document.createElement("label");
    label.className = "plugin-pin-toggle";
    label.title = "Don't offer or automatically install newer versions of " + name;
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = isPinned(id);
    box.addEventListener("change", function () {
      const wanted = box.checked;
      box.disabled = true;
      const row = box.closest(".plugin-pin-row");
      const confirm = row && row.querySelector(".plugin-stage-confirm");
      if (confirm) confirm.remove();
      pinErrors.delete(id);
      window.backupAPI.setPluginPinned(id, wanted).then(function (result) {
        if (!result || !result.success) pinErrors.set(id, "Couldn't save that: " + ((result && result.error) || "unknown error"));
      }).catch(function (err) {
        pinErrors.set(id, "Couldn't save that: " + (err.message || err));
      }).then(refreshDirectoryState);
    });
    label.appendChild(box);
    label.appendChild(document.createTextNode(" Stay on this version"));
    return label;
  }

  // A plugin as listed: MSP++'s own, or one installed from a repository that
  // offers it.
  function directoryEntry(id) {
    if (!directoryState) return null;
    const match = function (p) { return p.id === id && p.status !== "elsewhere"; };
    let found = directoryState.plugins.find(match);
    (directoryState.repositories || []).forEach(function (repo) {
      if (!found) found = repo.plugins.find(match);
    });
    return found || null;
  }

  function installEntry(entry, replace) {
    return entry.repositoryId
      ? window.backupAPI.installFromRepository(entry.repositoryId, entry.id, replace === true)
      : window.backupAPI.installFromDirectory([entry.id]);
  }

  // The toggle in a plugin's settings tab, with "Update Anyway" when it's held
  // back from a newer version. Filled again whenever the directory changes.
  function fillPinRow(row) {
    const id = row.dataset.pluginId;
    const plugin = findPlugin(id);
    if (!plugin) return;
    const name = plugin.name || id;
    // Don't pull an open "update anyway?" question out from under the user.
    if (row.querySelector(".plugin-stage-confirm")) return;
    row.innerHTML = "";
    row.appendChild(buildPinToggle(id, name));
    if (pinErrors.has(id)) {
      const error = document.createElement("span");
      error.className = "plugin-import-status error";
      error.textContent = pinErrors.get(id);
      row.appendChild(error);
    }
    const entry = directoryEntry(id);
    if (!entry || !isPinned(id)) return;
    const state = document.createElement("span");
    state.className = "plugin-item-state";
    row.appendChild(state);
    if (entry.pendingAction === "update") {
      state.textContent = "Updates to v" + entry.pendingVersion + " on restart";
    } else if (entry.status === "update" && !entry.pendingAction) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-small btn-secondary";
      btn.textContent = "Update Anyway to v" + entry.version;
      const run = function () {
        btn.disabled = true;
        state.textContent = "Downloading…";
        pinErrors.delete(id);
        installEntry(entry).then(function (result) {
          if (result && result.success) showRestartNotice();
          else if (result && result.cancelled) return;
          else pinErrors.set(id, (result && result.error) || "Install failed.");
        }).catch(function (err) {
          pinErrors.set(id, "Install error: " + (err.message || err));
        }).then(refreshDirectoryState);
      };
      btn.addEventListener("click", function () {
        if (window.PluginStages.isStable(entry.stage)) run();
        else showStageConfirm(row, entry, "Update", run);
      });
      row.appendChild(btn);
    }
  }

  function buildPinRow(plugin) {
    const row = document.createElement("div");
    row.className = "plugin-stage-row plugin-pin-row";
    row.dataset.pluginId = plugin.id;
    fillPinRow(row);
    return row;
  }

  // Inline "this is an alpha, install anyway?" under a directory card, for
  // installing or updating to a version below stable.
  function showStageConfirm(item, entry, verb, onConfirm) {
    if (item.querySelector(".plugin-stage-confirm")) return;
    const row = document.createElement("div");
    row.className = "plugin-stage-confirm";
    const text = document.createElement("span");
    if (entry.deprecated === true && entry.status !== "update") {
      row.classList.add("plugin-stage-confirm-deprecated");
      text.textContent = deprecatedWarning(entry) + " " + verb + " anyway?";
    } else {
      const info = window.PluginStages.info(entry.stage);
      const meaning = info.description.replace(/^[^:]+:\s*/, "");
      text.textContent = entry.name + " v" + entry.version + " is marked " + info.label + ". " +
        meaning.charAt(0).toUpperCase() + meaning.slice(1) + " " + verb + " anyway?";
    }
    row.appendChild(text);
    const ok = document.createElement("button");
    ok.type = "button";
    ok.className = "btn btn-small btn-warning";
    ok.textContent = verb;
    const close = function () { row.remove(); item.classList.remove("confirming"); };
    ok.addEventListener("click", function () { close(); onConfirm(); });
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "btn btn-small btn-secondary";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", close);
    row.appendChild(ok);
    row.appendChild(cancel);
    item.classList.add("confirming");
    item.appendChild(row);
  }

  // "X is deprecated and not supported..." for installing a deprecated plugin.
  function deprecatedWarning(entry) {
    let msg = entry.name + " is deprecated and not supported. It won't get updates or fixes, and it may stop working.";
    if (entry.replacedBy) msg += " " + directoryName(entry.replacedBy) + " replaces it.";
    return msg;
  }

  // ==================== Updates ====================

  const UPDATE_MODE_NOTES = {
    portable: "This is the portable copy, which can't update itself. You'll get a notification with a link to the new version. Use the installer to get automatic updates.",
    mac: "The Mac app can't update itself yet. You'll get a notification with a link to the new version.",
    dev: "Running from source: updates aren't installed, you'll only be told about new releases.",
    "no-config": "This build has no update information, so it can't update itself. You'll get a notification with a link to the new version.",
    platform: "Automatic updates aren't available on this system. You'll get a notification with a link to the new version.",
    store: "Installed from the Microsoft Store. Windows installs MSP++ updates through the Store. MSP++ asks the Store about a new version at startup and every 6 hours.",
  };

  function showUpdateStatus(st) {
    if (!st) return;
    const note = st.mode === "auto" ? "" : (UPDATE_MODE_NOTES[st.reason] || "");
    updateModeNote.textContent = note;
    updateModeNote.hidden = !note;
    settingAutoUpdate.disabled = st.mode !== "auto";
    btnCheckUpdates.textContent = st.mode === "store" ? "Check in Microsoft Store" : "Check for Updates";

    let text;
    let cls = "";
    switch (st.state) {
      case "checking": text = "Checking…"; break;
      case "none":
        text = st.mode === "store"
          ? "No newer version in the Microsoft Store at the last check (v" + st.currentVersion + ")."
          : "You're on the latest version (v" + st.currentVersion + ").";
        cls = "success";
        break;
      case "available":
        text = st.mode === "store"
          ? "A new version is available in the Microsoft Store. You have v" + st.currentVersion + "."
          : "v" + st.version + " is available. You have v" + st.currentVersion + ".";
        break;
      case "downloading": text = "Downloading v" + st.version + (st.percent ? " (" + st.percent + "%)" : "") + "…"; break;
      case "downloaded": text = "v" + st.version + " is ready and installs when you close MSP++."; cls = "success"; break;
      case "error": text = (st.mode === "store" ? "Couldn't open the Microsoft Store: " : "Couldn't check for updates: ") + (st.error || "unknown error"); cls = "error"; break;
      default: text = "Version v" + st.currentVersion + ".";
    }
    updateStatusEl.textContent = text;
    updateStatusEl.className = "plugin-import-status" + (cls ? " " + cls : "");
  }

  window.backupAPI.onAppUpdateStatus(showUpdateStatus);
  window.backupAPI.getUpdateStatus().then(showUpdateStatus).catch(function () {});

  btnCheckUpdates.addEventListener("click", function () {
    btnCheckUpdates.disabled = true;
    window.backupAPI.checkForUpdates()
      .then(showUpdateStatus)
      .catch(function () {})
      .finally(function () { btnCheckUpdates.disabled = false; });
  });

  // ==================== Site Permissions ====================

  const btnClearSitePermissions = document.getElementById("btn-clear-site-permissions");
  const sitePermissionsStatus = document.getElementById("site-permissions-status");

  function showSitePermissions(info, justCleared) {
    const answers = info && info.answers ? info.answers : 0;
    const sites = info && info.sites ? info.sites : 0;
    btnClearSitePermissions.disabled = answers === 0;
    if (justCleared) sitePermissionsStatus.textContent = "Forgotten. Sites will ask again.";
    else if (answers === 0) sitePermissionsStatus.textContent = "No saved answers";
    else {
      sitePermissionsStatus.textContent =
        answers + (answers === 1 ? " answer" : " answers") + " saved for " +
        sites + (sites === 1 ? " site" : " sites");
    }
  }

  function refreshSitePermissions() {
    window.backupAPI.getSitePermissions().then(function (info) { showSitePermissions(info, false); }).catch(function () {});
  }

  btnClearSitePermissions.addEventListener("click", function () {
    window.backupAPI.clearSitePermissions()
      .then(function (info) { showSitePermissions(info, true); })
      .catch(function () { sitePermissionsStatus.textContent = "Could not forget the saved answers"; });
  });
  // A site may have been answered while this window was in the background.
  window.addEventListener("focus", refreshSitePermissions);
  refreshSitePermissions();

  // ==================== Settings Export / Import ====================

  const btnExportSettings = document.getElementById("btn-export-settings");
  const btnImportSettings = document.getElementById("btn-import-settings");
  const settingsTransferStatus = document.getElementById("settings-transfer-status");
  const settingsTransferData = document.getElementById("settings-transfer-data");
  const settingsTransferDataList = document.getElementById("settings-transfer-data-list");
  const OPEN_TABS = ":open-tabs"; // not a plugin id
  const API_KEYS = ":api-keys"; // nor this
  const SOUNDS = ":sounds"; // nor this
  const encryptBox = document.getElementById("transfer-encrypt");
  const passwordFields = document.getElementById("transfer-password-fields");
  const passwordInput = document.getElementById("transfer-password");
  const passwordConfirm = document.getElementById("transfer-password-confirm");
  const passwordMessage = document.getElementById("transfer-password-message");
  const btnShowPassword = document.getElementById("btn-transfer-show");
  const btnCopyPassword = document.getElementById("btn-transfer-copy");
  const unlockRow = document.getElementById("transfer-unlock");
  const unlockInput = document.getElementById("transfer-unlock-password");
  let apiKeysBox = null;
  let transferBusy = false;

  // A checkbox for the open tabs and for each plugin's data that can go in the
  // file (timers, saved notes and so on). Notes, chats and the like start
  // unticked: they can be large and hold customer details or passwords.
  function transferCheckbox(value, label, checked) {
    const item = document.createElement("label");
    item.className = "settings-transfer-data-item";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = value;
    box.checked = checked;
    item.appendChild(box);
    // "saved notes", but "AI Assistant chats" keeps its capitals.
    const word = /^[A-Z][A-Z]/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
    item.appendChild(document.createTextNode(" Include " + word));
    settingsTransferDataList.appendChild(item);
    return box;
  }

  document.getElementById("btn-transfer-select-all").addEventListener("click", function () {
    settingsTransferDataList.querySelectorAll("input").forEach(function (box) { if (!box.disabled) box.checked = true; });
  });

  window.backupAPI.getSettingsTransferOptions()
    .then(function (options) {
      const list = (options && options.pluginData) || [];
      settingsTransferDataList.textContent = "";
      soundsBox = null;
      transferCheckbox(OPEN_TABS, "Open tabs", true);
      list.forEach(function (p) { transferCheckbox(p.id, p.label, p.onByDefault === true); });
      showSoundsBox(options && options.sounds > 0);
      apiKeysBox = transferCheckbox(API_KEYS, "API keys (encrypted backups only)", false);
      updateTransferState();
      settingsTransferData.hidden = false;
    })
    .catch(function () { settingsTransferData.hidden = true; });

  // "Added sounds" is offered only while there are some.
  let soundsBox = null;
  function showSoundsBox(any) {
    if (any && !soundsBox) {
      soundsBox = transferCheckbox(SOUNDS, "Added sounds", true);
      if (apiKeysBox) settingsTransferDataList.appendChild(apiKeysBox.parentElement);
    } else if (!any && soundsBox) {
      soundsBox.parentElement.remove();
      soundsBox = null;
    }
  }
  window.backupAPI.onSoundsChanged(function () {
    window.backupAPI.listSounds().then(function (list) { showSoundsBox(list.length > 0); }).catch(function () {});
  });

  function chosenTransferData() {
    const values = Array.from(settingsTransferDataList.querySelectorAll("input:checked")).map(function (box) { return box.value; });
    return {
      pluginData: values.filter(function (v) { return v !== OPEN_TABS && v !== API_KEYS && v !== SOUNDS; }),
      openTabs: values.includes(OPEN_TABS),
      sounds: values.includes(SOUNDS),
      apiKeys: values.includes(API_KEYS),
      encrypt: encryptBox.checked,
      password: encryptBox.checked ? passwordInput.value : "",
    };
  }

  // The API keys box only works with encryption on, and Export waits for a
  // password that passes the rule (the main process checks it again).
  function updateTransferState() {
    const encrypt = encryptBox.checked;
    passwordFields.hidden = !encrypt;
    if (apiKeysBox) {
      apiKeysBox.disabled = !encrypt;
      if (!encrypt) apiKeysBox.checked = false;
    }
    let ready = true;
    let message = "";
    if (encrypt) {
      const strength = window.PasswordStrength.check(passwordInput.value);
      ready = strength.ok && passwordInput.value === passwordConfirm.value;
      message = strength.ok && !ready ? "The two passwords don't match yet." : strength.message;
    }
    passwordMessage.textContent = message;
    btnExportSettings.disabled = transferBusy || !ready;
  }

  function showPasswords(show) {
    passwordInput.type = passwordConfirm.type = show ? "text" : "password";
    btnShowPassword.textContent = show ? "Hide" : "Show";
  }

  function clearPasswords() {
    passwordInput.value = "";
    passwordConfirm.value = "";
    btnCopyPassword.hidden = true;
    btnCopyPassword.textContent = "Copy";
    showPasswords(false);
  }

  encryptBox.addEventListener("change", function () {
    if (!encryptBox.checked) clearPasswords();
    updateTransferState();
  });
  [passwordInput, passwordConfirm].forEach(function (input) {
    input.addEventListener("input", function () {
      btnCopyPassword.hidden = true;
      updateTransferState();
    });
  });
  btnShowPassword.addEventListener("click", function () { showPasswords(passwordInput.type === "password"); });
  document.getElementById("btn-transfer-generate").addEventListener("click", function () {
    window.backupAPI.generateBackupPassword().then(function (password) {
      if (!password || !encryptBox.checked) return;
      passwordInput.value = passwordConfirm.value = password;
      showPasswords(true);
      btnCopyPassword.hidden = false;
      btnCopyPassword.textContent = "Copy";
      updateTransferState();
    });
  });
  btnCopyPassword.addEventListener("click", function () {
    window.backupAPI.copyBackupPassword(passwordInput.value).then(function (ok) {
      if (ok) btnCopyPassword.textContent = "Copied";
    });
  });

  function runSettingsTransfer(action, done) {
    transferBusy = true;
    btnExportSettings.disabled = true;
    btnImportSettings.disabled = true;
    settingsTransferStatus.textContent = "";
    action()
      .then(function (result) {
        if (result && result.needsPassword) {
          unlockRow.hidden = false;
          unlockInput.value = "";
          unlockInput.focus();
          settingsTransferStatus.textContent = result.error || "This file is encrypted. Enter its password.";
          return;
        }
        closeUnlock();
        if (!result || result.cancelled) return;
        if (!result.success) {
          settingsTransferStatus.textContent = result.error || "Something went wrong.";
          return;
        }
        done(result);
      })
      .catch(function () { settingsTransferStatus.textContent = "Something went wrong."; })
      .finally(function () {
        transferBusy = false;
        btnImportSettings.disabled = false;
        updateTransferState();
      });
  }

  function closeUnlock() {
    unlockRow.hidden = true;
    unlockInput.value = "";
  }

  btnExportSettings.addEventListener("click", function () {
    // An encrypted file still waiting for its password is dropped.
    if (!unlockRow.hidden) {
      window.backupAPI.cancelImportSettings();
      closeUnlock();
    }
    const chosen = chosenTransferData();
    runSettingsTransfer(function () { return window.backupAPI.exportSettings(chosen); }, function (result) {
      const keys = result.keys || [];
      const parts = [result.encrypted ? "Exported and encrypted." : "Exported."];
      if (keys.length) parts.push("API keys included: " + keys.join(", ") + ".");
      else parts.push(result.keysAsked ? "No API keys were included." : "API keys weren't included.");
      parts.push.apply(parts, result.keysLeft || []);
      clearPasswords();
      if (result.included && result.included.length) parts.push("Included: " + result.included.join(", ") + ".");
      if (result.failed && result.failed.length) parts.push("Couldn't include: " + result.failed.join(", ") + ".");
      parts.push.apply(parts, result.reasons || []);
      settingsTransferStatus.textContent = parts.join(" ");
    });
  });

  btnImportSettings.addEventListener("click", function () {
    closeUnlock();
    importSettings();
  });

  function unlock() {
    const password = unlockInput.value;
    if (!password || transferBusy) return;
    importSettings({ password: password });
  }
  document.getElementById("btn-transfer-unlock").addEventListener("click", unlock);
  unlockInput.addEventListener("keydown", function (e) { if (e.key === "Enter") unlock(); });
  document.getElementById("btn-transfer-unlock-cancel").addEventListener("click", function () {
    window.backupAPI.cancelImportSettings();
    closeUnlock();
    settingsTransferStatus.textContent = "";
  });

  function importSettings(payload) {
    runSettingsTransfer(function () { return window.backupAPI.importSettings(payload); }, function (result) {
      settingsTransferStatus.textContent = (result.restartNeeded
        ? "Imported. Restart the app to finish."
        : "Imported.") + ((result.dataMessages || []).length ? " " + result.dataMessages.join(" ") : "");
      // Plugin on/off switches may have changed; the settings themselves arrive
      // through settings-changed like any other save.
      loadPluginInfo().then(function () {
        plugins.forEach(function (p) {
          (pluginToggles.get(p.id) || []).forEach(function (cb) { cb.checked = p.enabled; });
        });
        if (result.restartNeeded) showRestartNotice();
      });
    });
  }

  // ==================== Troubleshooting ====================

  const btnCopyDiagnostics = document.getElementById("btn-copy-diagnostics");
  const btnOpenLogFolder = document.getElementById("btn-open-log-folder");
  const diagnosticsStatus = document.getElementById("diagnostics-status");

  btnCopyDiagnostics.addEventListener("click", function () {
    btnCopyDiagnostics.disabled = true;
    diagnosticsStatus.textContent = "Collecting…";
    window.backupAPI.copyDiagnostics()
      .then(function (result) {
        diagnosticsStatus.textContent = result && result.ok
          ? "Copied. Paste it into your message or issue."
          : (result && result.error) || "Something went wrong.";
      })
      .catch(function () { diagnosticsStatus.textContent = "Something went wrong."; })
      .finally(function () { btnCopyDiagnostics.disabled = false; });
  });

  btnOpenLogFolder.addEventListener("click", function () {
    diagnosticsStatus.textContent = "";
    window.backupAPI.openLogFolder()
      .then(function (result) {
        if (!result || !result.ok) diagnosticsStatus.textContent = (result && result.error) || "Couldn't open the folder.";
      })
      .catch(function () { diagnosticsStatus.textContent = "Couldn't open the folder."; });
  });

  const defaultUrlSave = debounce(function () {
    const val = settingDefaultUrl.value.trim();
    try {
      const parsed = new URL(val);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        appSettings.defaultUrl = val;
        saveSettings({ defaultUrl: val });
      }
    } catch { /* Invalid URL — don't save */ }
  }, 800);
  settingDefaultUrl.addEventListener("input", defaultUrlSave);

  // ==================== Plugins ====================
  //
  // Every plugin gets a tab under Plugins in the nav. A plugin's settings.js fills
  // it in with pluginSettingsAPI.addPanel(); a plugin without one (or a disabled
  // plugin, whose settings.js isn't loaded) gets a default tab. Each tab starts
  // with the plugin's on/off switch, the same one shown in the Plugins list.

  let plugins = [];                 // from getPluginInfo()
  let pluginRestartPending = false;
  const pluginToggles = new Map();  // plugin id → Set of checkboxes showing its state
  const pluginPanelIds = new Map(); // plugin id → [panel ids added for it]

  function findPlugin(id) {
    return plugins.find(function (p) { return p.id === id; }) || null;
  }

  function showRestartNotice() {
    pluginRestartPending = true;
    if (pluginRestartNotice) pluginRestartNotice.classList.add("visible");
    document.querySelectorAll(".plugin-panel-restart").forEach(function (el) { el.classList.add("visible"); });
  }

  // Turned-off plugins stay in the nav, dimmed; links to a plugin's tab are
  // hidden when it isn't installed.
  function refreshNavState() {
    document.querySelectorAll(".settings-nav-subitem").forEach(function (btn) {
      const panel = document.getElementById("panel-" + btn.dataset.panel);
      const plugin = findPlugin(panel && panel.dataset.pluginId);
      const off = !!plugin && plugin.enabled === false;
      btn.classList.toggle("plugin-off", off);
      if (off) btn.title = "Turned off"; else btn.removeAttribute("title");
    });
    const seeAlso = document.getElementById("tabs-see-also-bookmarks");
    if (seeAlso) seeAlso.hidden = !findPlugin("bookmarks-bar");
  }

  function setPluginEnabled(plugin, enabled) {
    return window.backupAPI.setPluginEnabled(plugin.id, enabled).then(function () {
      plugin.enabled = enabled;
      refreshNavState();
      showRestartNotice();
      renderPluginList();
      (pluginToggles.get(plugin.id) || []).forEach(function (cb) { cb.checked = enabled; });
      document.querySelectorAll('.plugin-panel-header[data-plugin-id="' + plugin.id + '"]').forEach(updatePanelHeaderState);
    }).catch(function (err) {
      console.error("[Settings] Failed to change plugin state:", err);
      (pluginToggles.get(plugin.id) || []).forEach(function (cb) { cb.checked = plugin.enabled; });
    });
  }

  // An on/off switch for a plugin; every switch for the same plugin stays in step.
  function createPluginToggle(plugin, labelText) {
    const toggle = document.createElement("label");
    toggle.className = "settings-toggle";
    toggle.title = (plugin.enabled ? "Turn off " : "Turn on ") + (plugin.name || plugin.id);

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = plugin.enabled;
    checkbox.addEventListener("change", function () {
      setPluginEnabled(plugin, checkbox.checked);
    });
    if (!pluginToggles.has(plugin.id)) pluginToggles.set(plugin.id, new Set());
    pluginToggles.get(plugin.id).add(checkbox);

    const slider = document.createElement("span");
    slider.className = "settings-toggle-slider";

    toggle.appendChild(checkbox);
    toggle.appendChild(slider);
    if (labelText) {
      const label = document.createElement("span");
      label.className = "settings-toggle-label";
      label.textContent = labelText;
      toggle.appendChild(label);
    }
    return toggle;
  }

  function createBadges(plugin) {
    const frag = document.createDocumentFragment();
    if (plugin.version) {
      const ver = document.createElement("span");
      ver.className = "plugin-item-version";
      ver.textContent = "v" + plugin.version;
      frag.appendChild(ver);
    }
    const stage = stageBadge(plugin.stage, plugin.deprecated === true);
    if (stage) frag.appendChild(stage);
    const source = SOURCE_BADGES[plugin.source] || SOURCE_BADGES.user;
    const sourceBadge = document.createElement("span");
    sourceBadge.className = "plugin-badge " + source.className;
    const repositoryName = plugin.source === "repository" && plugin.repositoryName ? " (" + plugin.repositoryName + ")" : "";
    sourceBadge.textContent = source.label;
    sourceBadge.title = plugin.replacesBundled
      ? source.title + " It replaces the bundled v" + plugin.replacesBundled + "."
      : source.title + repositoryName;
    frag.appendChild(sourceBadge);
    const removed = (directoryState && directoryState.fromRemovedRepositories) || [];
    if (removed.some(function (p) { return p.id === plugin.id; })) {
      const gone = document.createElement("span");
      gone.className = "plugin-badge plugin-badge-disabled";
      gone.textContent = "Repository removed";
      gone.title = "It stays installed but gets no updates. Adding the repository again reconnects it.";
      frag.appendChild(gone);
    }

    const pendingLabel = pendingBadgeText(plugin.id);
    if (pendingLabel) {
      const pendingBadge = document.createElement("span");
      pendingBadge.className = "plugin-badge plugin-badge-pending";
      pendingBadge.textContent = pendingLabel;
      frag.appendChild(pendingBadge);
    }

    if (!plugin.enabled) {
      const disabledBadge = document.createElement("span");
      disabledBadge.className = "plugin-badge plugin-badge-disabled";
      disabledBadge.textContent = "Disabled";
      frag.appendChild(disabledBadge);
    } else if (plugin.loadError) {
      const errBadge = document.createElement("span");
      errBadge.className = "plugin-badge plugin-badge-error";
      errBadge.title = plugin.loadError;
      errBadge.textContent = "Error";
      frag.appendChild(errBadge);
    }
    return frag;
  }

  const SOURCE_BADGES = {
    bundled: { label: "Bundled", className: "plugin-badge-bundled", title: "Comes with MSP++." },
    directory: { label: "Directory", className: "plugin-badge-directory", title: "Installed from the plugin directory." },
    imported: { label: "Imported", className: "plugin-badge-user", title: "Imported from a file or folder." },
    repository: {
      label: "Third-party", className: "plugin-badge-thirdparty",
      title: "Installed from another developer's plugin repository. MSP++ doesn't check it.",
    },
    user: {
      label: "Imported", className: "plugin-badge-user",
      title: "Imported before MSP++ 0.8. Its code and saved data share one folder, so removing it removes its data too.",
    },
  };

  // "Removed on restart" etc. for a plugin with a change waiting for restart.
  function pendingBadgeText(id) {
    const pending = directoryState && directoryState.pending;
    if (!pending) return "";
    if (pending.remove.includes(id)) return "Removed on restart";
    if (pending.install.includes(id)) return "Updated on restart";
    return "";
  }

  // Which plugins the list shows: "all", "on" or "off" (the buttons above it).
  let pluginFilter = "all";

  pluginFilterBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      pluginFilter = btn.dataset.filter || "all";
      pluginFilterBtns.forEach(function (b) {
        const on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
      renderPluginList();
    });
  });

  function buildPluginItem(plugin) {
    const item = document.createElement("div");
    item.className = "plugin-list-item" + (plugin.enabled ? "" : " plugin-list-item-off");

    const info = document.createElement("div");
    info.className = "plugin-item-info";

    const header = document.createElement("div");
    header.className = "plugin-item-header";

    const nameBtn = document.createElement("button");
    nameBtn.type = "button";
    nameBtn.className = "plugin-item-name plugin-item-link";
    nameBtn.textContent = plugin.name || plugin.id;
    nameBtn.title = "Open " + (plugin.name || plugin.id) + " settings";
    nameBtn.addEventListener("click", function () {
      const ids = pluginPanelIds.get(plugin.id);
      if (ids && ids.length) switchPanel("plugin-" + ids[0]);
    });
    header.appendChild(nameBtn);
    header.appendChild(createBadges(plugin));
    info.appendChild(header);

    if (plugin.description) {
      const desc = document.createElement("div");
      desc.className = "plugin-item-desc";
      desc.textContent = plugin.description;
      info.appendChild(desc);
    }
    if (plugin.deprecated === true) info.appendChild(buildDeprecatedNote(plugin));

    item.appendChild(info);
    const actions = document.createElement("div");
    actions.className = "plugin-item-actions";
    if (plugin.source !== "bundled") {
      const pendingRemove = directoryState && directoryState.pending.remove.includes(plugin.id);
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn-link-danger";
      removeBtn.textContent = pendingRemove ? "Keep" : "Remove";
      removeBtn.title = pendingRemove
        ? "Don't remove " + (plugin.name || plugin.id)
        : "Remove " + (plugin.name || plugin.id) + " from MSP++";
      removeBtn.addEventListener("click", function () {
        if (pendingRemove) cancelPluginChange(plugin.id);
        else showRemoveConfirm(item, plugin);
      });
      actions.appendChild(removeBtn);
    }
    actions.appendChild(createPluginToggle(plugin));
    item.appendChild(actions);
    return item;
  }

  // "No longer supported. Replaced by X. [Switch to X]" under a deprecated plugin.
  function buildDeprecatedNote(plugin) {
    const note = document.createElement("div");
    note.className = "plugin-deprecated-note";
    const name = plugin.name || plugin.id;
    const pendingRemove = directoryState && directoryState.pending.remove.includes(plugin.id);
    const replacement = plugin.replacedBy ? replacementName(plugin) : "";
    const text = document.createElement("span");
    text.textContent = pendingRemove
      ? name + " is no longer supported and will be removed when MSP++ restarts."
      : name + " is no longer supported and won't get more updates." +
        (replacement ? " " + replacement + " replaces it." : " Remove it when you no longer need it.");
    note.appendChild(text);
    if (replacement && !pendingRemove && plugin.source !== "bundled") {
      const status = document.createElement("span");
      status.className = "plugin-deprecated-status";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-small btn-primary";
      btn.textContent = "Switch to " + replacement;
      btn.title = "Install " + replacement + " (or turn it on) and remove " + name + " at the next restart. " + name + "'s saved data is kept.";
      btn.addEventListener("click", function () {
        btn.disabled = true;
        status.className = "plugin-deprecated-status";
        status.textContent = "Switching…";
        switchToReplacement(plugin).then(function (res) {
          if (res.ok) {
            showRestartNotice();
            refreshDirectoryState();
            return;
          }
          status.className = "plugin-deprecated-status error";
          status.textContent = res.message;
          btn.disabled = false;
        });
      });
      note.appendChild(btn);
      note.appendChild(status);
    }
    return note;
  }

  // The listing of a plugin's replacement: in the repository the plugin came
  // from, or MSP++'s directory.
  function replacementEntry(plugin) {
    const target = plugin.replacedBy;
    const named = function (e) { return e.id === target; };
    const repo = ((directoryState && directoryState.repositories) || []).find(function (r) {
      return r.plugins.some(function (p) { return p.id === plugin.id && p.status !== "elsewhere"; });
    });
    return (repo && repo.plugins.find(named)) ||
      (directoryState && directoryState.plugins.find(named)) || null;
  }

  // The replacement's name, from what's installed or listed.
  function replacementName(plugin) {
    const installed = findPlugin(plugin.replacedBy);
    if (installed) return installed.name || plugin.replacedBy;
    const entry = replacementEntry(plugin);
    return entry ? entry.name : plugin.replacedBy;
  }

  // Installs the replacement (or turns it on) and stages the deprecated
  // plugin's removal, keeping its data. Resolves { ok, message }.
  function switchToReplacement(plugin) {
    const target = plugin.replacedBy;
    const pendingInstall = directoryState && directoryState.pending.install.includes(target);
    const have = findPlugin(target);
    let step;
    if (have || pendingInstall) {
      step = have && !have.enabled
        ? window.backupAPI.setPluginEnabled(target, true).then(function () { have.enabled = true; return { success: true }; })
        : Promise.resolve({ success: true });
    } else {
      const entry = replacementEntry(plugin);
      step = entry ? installEntry(entry) : window.backupAPI.installFromDirectory([target]);
    }
    return step.then(function (res) {
      // Said no to the question: nothing changes.
      if (res && res.cancelled) return { ok: false, message: "" };
      if (!res || !res.success) {
        return { ok: false, message: replacementName(plugin) + " couldn't be installed: " + ((res && res.error) || "unknown error") };
      }
      return window.backupAPI.removePlugin(plugin.id, false).then(function (removed) {
        if (!removed || !removed.success) {
          return { ok: false, message: (plugin.name || plugin.id) + " couldn't be removed: " + ((removed && removed.error) || "unknown error") };
        }
        return { ok: true, message: "" };
      });
    }).catch(function (err) {
      return { ok: false, message: (err && err.message) || String(err) };
    });
  }

  function cancelPluginChange(id) {
    window.backupAPI.cancelPluginChange(id).then(refreshDirectoryState);
  }

  // Inline "Remove X?" row under a plugin, with the "also delete its data" choice.
  function showRemoveConfirm(item, plugin) {
    if (item.querySelector(".plugin-remove-confirm")) return;
    item.classList.add("confirming");
    const row = document.createElement("div");
    row.className = "plugin-remove-confirm";
    const text = document.createElement("span");
    const name = plugin.name || plugin.id;
    text.textContent = plugin.source === "user"
      ? "Remove " + name + "? It was imported before MSP++ 0.8, so its saved data is removed with it."
      : "Remove " + name + " at the next restart?";
    row.appendChild(text);

    let dataBox = null;
    if (plugin.source !== "user") {
      const label = document.createElement("label");
      dataBox = document.createElement("input");
      dataBox.type = "checkbox";
      label.appendChild(dataBox);
      label.appendChild(document.createTextNode(" Also delete its saved data and API keys"));
      row.appendChild(label);
    }

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.className = "btn btn-small btn-warning";
    confirmBtn.textContent = "Remove";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-small btn-secondary";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", function () {
      row.remove();
      item.classList.remove("confirming");
    });
    confirmBtn.addEventListener("click", function () {
      confirmBtn.disabled = true;
      window.backupAPI.removePlugin(plugin.id, !!(dataBox && dataBox.checked)).then(function (result) {
        if (!result || !result.success) {
          text.textContent = (result && result.error) || "Couldn't remove the plugin.";
          confirmBtn.disabled = false;
          return;
        }
        if (result.neededBy && result.neededBy.length) {
          pluginImportStatus.textContent = name + " will be removed. " + result.neededBy.join(", ") +
            (result.neededBy.length === 1 ? " needs" : " need") + " it and may stop working.";
          pluginImportStatus.className = "plugin-import-status error";
        }
        if (!result.cancelled) showRestartNotice();
        refreshDirectoryState();
      });
    });
    row.appendChild(confirmBtn);
    row.appendChild(cancelBtn);
    item.appendChild(row);
  }

  // ---- Collapsible categories ----
  //
  // Each category in the Installed and Browse lists, and each category heading in
  // the nav, can be collapsed by clicking it. Saved as
  // pluginCategoriesCollapsed: { installed: [names], browse: [names], nav: [names] }.
  const MAX_COLLAPSED = 100;

  function collapsedCategories(view) {
    const all = appSettings && appSettings.pluginCategoriesCollapsed;
    const list = all && typeof all === "object" && Array.isArray(all[view]) ? all[view] : [];
    return new Set(list.filter(function (n) { return typeof n === "string"; }));
  }

  function setCategoryCollapsed(view, name, collapsed) {
    const set = collapsedCategories(view);
    if (collapsed) set.add(name); else set.delete(name);
    const prev = appSettings && appSettings.pluginCategoriesCollapsed;
    const next = Object.assign({}, prev && typeof prev === "object" && !Array.isArray(prev) ? prev : {});
    next[view] = Array.from(set).slice(0, MAX_COLLAPSED);
    appSettings = Object.assign({}, appSettings, { pluginCategoriesCollapsed: next });
    lastCollapsedKey = JSON.stringify(next);
    saveSettings({ pluginCategoriesCollapsed: next });
  }

  // A category section with a header button that collapses and expands it.
  // key: what its collapsed state is saved under, when not the name shown.
  function buildCategorySection(view, name, countText, countClass, key = name) {
    const section = document.createElement("section");
    section.className = "plugin-category";
    section.dataset.category = key;
    const collapsed = collapsedCategories(view).has(key);
    if (collapsed) section.classList.add("collapsed");

    const head = document.createElement("button");
    head.type = "button";
    head.className = "plugin-category-header";
    head.setAttribute("aria-expanded", collapsed ? "false" : "true");
    head.title = collapsed ? "Show " + name : "Hide " + name;

    const chevron = document.createElement("span");
    chevron.className = "plugin-category-chevron";
    chevron.setAttribute("aria-hidden", "true");
    head.appendChild(chevron);

    const title = document.createElement("h4");
    title.className = "plugin-category-title";
    title.textContent = name;
    head.appendChild(title);

    const count = document.createElement("span");
    count.className = "plugin-category-count" + (countClass ? " " + countClass : "");
    count.textContent = countText;
    head.appendChild(count);

    head.addEventListener("click", function () {
      const nowCollapsed = !section.classList.contains("collapsed");
      section.classList.toggle("collapsed", nowCollapsed);
      head.setAttribute("aria-expanded", nowCollapsed ? "false" : "true");
      head.title = nowCollapsed ? "Show " + name : "Hide " + name;
      setCategoryCollapsed(view, key, nowCollapsed);
    });
    section.appendChild(head);
    return section;
  }

  // The Plugins list, one section per category (see plugin-categories.js), each
  // with a count of how many of its plugins are on.
  function renderPluginList() {
    if (!pluginList) return;
    pluginList.innerHTML = "";

    const enabledTotal = plugins.filter(function (p) { return p.enabled; }).length;
    if (pluginSummary) {
      pluginSummary.textContent = plugins.length
        ? enabledTotal + " of " + plugins.length + " plugins on"
        : "";
    }

    if (plugins.length === 0) {
      const empty = document.createElement("p");
      empty.className = "plugin-list-empty";
      empty.textContent = "No plugins installed.";
      pluginList.appendChild(empty);
      return;
    }

    // The list is rebuilt on every change; drop its old switches from the registry.
    pluginToggles.forEach(function (set) {
      set.forEach(function (cb) { if (!cb.isConnected) set.delete(cb); });
    });

    let shown = 0;
    window.PluginCategories.groupPlugins(plugins).forEach(function (group) {
      const visible = group.plugins.filter(function (p) {
        if (pluginFilter === "on") return p.enabled;
        if (pluginFilter === "off") return !p.enabled;
        return true;
      });
      if (visible.length === 0) return;
      shown += visible.length;

      const section = buildCategorySection("installed", group.name,
        group.enabledCount + " of " + group.plugins.length + " on",
        group.enabledCount === group.plugins.length ? "all-on" : group.enabledCount === 0 ? "all-off" : "");

      if (group.description) {
        const desc = document.createElement("div");
        desc.className = "plugin-category-desc";
        desc.textContent = group.description;
        section.appendChild(desc);
      }

      const items = document.createElement("div");
      items.className = "plugin-category-items";
      visible.forEach(function (plugin) { items.appendChild(buildPluginItem(plugin)); });
      section.appendChild(items);
      pluginList.appendChild(section);
    });

    if (shown === 0) {
      const empty = document.createElement("p");
      empty.className = "plugin-list-empty";
      empty.textContent = pluginFilter === "on" ? "No plugins are on." : "Every plugin is on.";
      pluginList.appendChild(empty);
    }
  }

  function updatePanelHeaderState(header) {
    const plugin = findPlugin(header.dataset.pluginId);
    if (!plugin) return;
    const badges = header.querySelector(".plugin-panel-badges");
    if (badges) {
      badges.innerHTML = "";
      badges.appendChild(createBadges(plugin));
    }
  }

  // The bar at the top of each plugin tab: the on/off switch and the plugin's badges.
  function buildPanelHeader(plugin) {
    const header = document.createElement("div");
    header.className = "plugin-panel-header";
    header.dataset.pluginId = plugin.id;

    const row = document.createElement("div");
    row.className = "plugin-panel-header-row";
    row.appendChild(createPluginToggle(plugin, "Enabled"));
    const badges = document.createElement("span");
    badges.className = "plugin-item-header plugin-panel-badges";
    badges.appendChild(createBadges(plugin));
    row.appendChild(badges);
    header.appendChild(row);
    // Only plugins from the directory or a repository get updates.
    // A deprecated plugin gets no more updates, so no Updates choice.
    if ((plugin.source === "directory" || plugin.source === "repository") && plugin.deprecated !== true) header.appendChild(buildStageOverrideRow(plugin));
    if (plugin.source !== "bundled") header.appendChild(buildPinRow(plugin));

    const notice = document.createElement("div");
    notice.className = "plugin-restart-notice plugin-panel-restart" + (pluginRestartPending ? " visible" : "");
    const noticeText = document.createElement("span");
    noticeText.textContent = "Restart the app to apply plugin changes.";
    notice.appendChild(noticeText);
    notice.appendChild(createRestartButton());
    header.appendChild(notice);
    return header;
  }

  function addPluginNavItem(panelId, label) {
    const nav = document.querySelector(".settings-nav");
    if (!nav) return null;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "settings-nav-item settings-nav-subitem";
    btn.dataset.panel = "plugin-" + panelId;
    btn.textContent = label;
    nav.appendChild(btn);
    return btn;
  }

  function addPluginPanelElement(panelId, pluginId) {
    const content = document.querySelector(".settings-content");
    const panel = document.createElement("div");
    panel.className = "settings-panel";
    panel.id = "panel-plugin-" + panelId;
    if (pluginId) panel.dataset.pluginId = pluginId;
    if (content) content.appendChild(panel);
    return panel;
  }

  // Tabs for plugins that didn't add one: disabled plugins (their settings.js
  // doesn't load) and plugins with no settings of their own.
  function addDefaultPluginPanel(plugin) {
    const panelId = plugin.id;
    if (document.getElementById("panel-plugin-" + panelId)) return;
    addPluginNavItem(panelId, plugin.name || plugin.id);
    const panel = addPluginPanelElement(panelId, plugin.id);
    panel.appendChild(buildPanelHeader(plugin));

    const section = document.createElement("div");
    section.className = "settings-section";
    const title = document.createElement("h3");
    title.className = "settings-section-title";
    title.textContent = plugin.name || plugin.id;
    section.appendChild(title);
    if (plugin.description) {
      const desc = document.createElement("p");
      desc.className = "settings-description settings-description-field settings-description-field-spaced";
      desc.textContent = plugin.description;
      section.appendChild(desc);
    }
    const msg = document.createElement("p");
    msg.className = "settings-description settings-description-field plugin-panel-empty";
    if (!plugin.enabled) {
      msg.textContent = plugin.hasSettings
        ? "Turn this plugin on and restart the app to see its settings."
        : "This plugin is turned off. There's nothing to configure for it.";
    } else if (plugin.loadError) {
      msg.textContent = "This plugin couldn't load: " + plugin.loadError;
    } else {
      msg.textContent = "There's nothing to configure for this plugin.";
    }
    section.appendChild(msg);
    panel.appendChild(section);
    pluginPanelIds.set(plugin.id, [panelId]);
  }

  // Puts plugin tabs in the nav in the same order as the Plugins list, right after
  // Plugins, under a small heading for each category.
  function sortPluginNav() {
    const nav = document.querySelector(".settings-nav");
    const pluginsBtn = nav && nav.querySelector('[data-panel="plugins"]');
    if (!pluginsBtn) return;
    nav.querySelectorAll(".settings-nav-group").forEach(function (el) { el.remove(); });
    const rank = new Map(plugins.map(function (p, i) { return [p.id, i]; }));
    const items = Array.from(nav.querySelectorAll(".settings-nav-subitem")).map(function (btn, i) {
      const panel = document.getElementById("panel-" + btn.dataset.panel);
      const plugin = findPlugin(panel && panel.dataset.pluginId);
      return {
        btn, i,
        rank: plugin ? rank.get(plugin.id) : plugins.length,
        category: plugin ? window.PluginCategories.categoryOf(plugin) : "",
      };
    });
    items.sort(function (a, b) { return a.rank - b.rank || a.i - b.i; });
    let anchor = pluginsBtn;
    let lastCategory = null;
    items.forEach(function (item) {
      if (item.category && item.category !== lastCategory) {
        const heading = buildNavGroupHeading(item.category);
        anchor.after(heading);
        anchor = heading;
        lastCategory = item.category;
      }
      item.btn.dataset.navGroup = item.category || "";
      anchor.after(item.btn);
      anchor = item.btn;
    });
    applyNavCollapsed();
    refreshNavState();
  }

  // ---- Collapsible category headings in the nav ----
  //
  // Clicking a category heading in the left-hand list hides or shows that
  // category's plugin tabs. Saved with the Plugins page's collapsed categories,
  // as pluginCategoriesCollapsed.nav. The open tab stays visible even when its
  // category is collapsed, so you can always see where you are.
  function buildNavGroupHeading(name) {
    const heading = document.createElement("button");
    heading.type = "button";
    heading.className = "settings-nav-group";
    heading.dataset.category = name;
    const chevron = document.createElement("span");
    chevron.className = "plugin-category-chevron";
    chevron.setAttribute("aria-hidden", "true");
    heading.appendChild(chevron);
    const label = document.createElement("span");
    label.className = "settings-nav-group-label";
    label.textContent = name;
    heading.appendChild(label);
    heading.addEventListener("click", function () {
      const collapsed = !heading.classList.contains("collapsed");
      setCategoryCollapsed("nav", name, collapsed);
      applyNavCollapsed();
    });
    return heading;
  }

  function applyNavCollapsed() {
    const nav = document.querySelector(".settings-nav");
    if (!nav) return;
    const collapsed = collapsedCategories("nav");
    nav.querySelectorAll(".settings-nav-group").forEach(function (heading) {
      const name = heading.dataset.category;
      const isCollapsed = collapsed.has(name);
      heading.classList.toggle("collapsed", isCollapsed);
      heading.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
      heading.title = isCollapsed ? "Show " + name : "Hide " + name;
    });
    nav.querySelectorAll(".settings-nav-subitem").forEach(function (btn) {
      btn.classList.toggle("nav-group-hidden", Boolean(btn.dataset.navGroup) && collapsed.has(btn.dataset.navGroup));
    });
  }

  function loadPluginInfo() {
    return window.backupAPI.getPluginInfo().then(function (info) {
      // In category order, the same order as the Plugins list and the nav.
      plugins = window.PluginCategories.sortPlugins(Array.isArray(info) ? info : []);
      renderPluginList();
      renderSiteColorList();
      refreshNavState();
      if (pluginRestartPending && pluginRestartNotice) pluginRestartNotice.classList.add("visible");
      return plugins;
    }).catch(function (err) {
      console.error("[Settings] Failed to load plugin info:", err);
      plugins = [];
      return plugins;
    });
  }

  function importPlugin(kind) {
    pluginImportStatus.textContent = "";
    pluginImportStatus.className = "plugin-import-status";
    window.backupAPI.importPlugin(kind).then(function (result) {
      if (result.cancelled) return;
      if (result.success) {
        pluginImportStatus.textContent = "Imported \"" + (result.name || result.id) + "\". Restart to activate.";
        pluginImportStatus.className = "plugin-import-status success";
        showRestartNotice();
        refreshDirectoryState();
      } else {
        pluginImportStatus.textContent = result.error || "Import failed.";
        pluginImportStatus.className = "plugin-import-status error";
      }
    }).catch(function (err) {
      pluginImportStatus.textContent = "Import error: " + (err.message || err);
      pluginImportStatus.className = "plugin-import-status error";
    });
  }

  if (btnImportPlugin) btnImportPlugin.addEventListener("click", function () { importPlugin("file"); });
  if (btnImportFolder) btnImportFolder.addEventListener("click", function () { importPlugin("folder"); });

  // ==================== Plugin directory (Browse) ====================
  //
  // main.js (plugin-directory.js) fetches the directory's index and keeps track
  // of installs waiting for restart. This view lists the directory by category.

  let directoryState = null;
  let browseFilter = "all";
  let browseChecked = false;

  function createRestartButton() {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-small btn-secondary plugin-restart-now";
    btn.textContent = "Restart Now";
    btn.addEventListener("click", restartApp);
    return btn;
  }

  function restartApp() {
    window.backupAPI.restartApp();
  }
  document.querySelectorAll("#plugin-restart-notice .plugin-restart-now").forEach(function (btn) {
    btn.addEventListener("click", restartApp);
  });

  function showPluginView(view) {
    pluginViewTabs.forEach(function (tab) {
      const on = tab.dataset.view === view;
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll(".plugin-view").forEach(function (el) {
      const on = el.id === "plugin-view-" + view;
      el.classList.toggle("active", on);
      el.hidden = !on;
    });
    if (view === "browse" && !browseChecked) {
      browseChecked = true;
      const unchecked = ((directoryState && directoryState.repositories) || [])
        .some(function (repo) { return !repo.fetchedAt && !repo.error; });
      if (!directoryState || !directoryState.fetchedAt || unchecked) checkDirectory();
    }
  }

  pluginViewTabs.forEach(function (tab) {
    tab.addEventListener("click", function () { showPluginView(tab.dataset.view); });
  });

  pluginBrowseFilterBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      browseFilter = btn.dataset.filter || "all";
      pluginBrowseFilterBtns.forEach(function (b) {
        const on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
      renderBrowseList();
    });
  });

  function formatSize(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
    return Math.max(1, Math.round(bytes / 1024)) + " KB";
  }

  function formatAgo(ms) {
    const mins = Math.floor((Date.now() - ms) / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return mins + (mins === 1 ? " minute ago" : " minutes ago");
    const hours = Math.floor(mins / 60);
    if (hours < 24) return hours + (hours === 1 ? " hour ago" : " hours ago");
    return new Date(ms).toLocaleDateString();
  }

  function setDirectoryState(state) {
    if (!state) return;
    directoryState = state;
    const count = state.updates.length;
    const total = count + (state.repositoryUpdates || []).length;
    pluginUpdateCounts.forEach(function (el) {
      if (!el) return;
      el.hidden = total === 0;
      el.textContent = String(total);
      el.title = total + (total === 1 ? " plugin update" : " plugin updates");
    });
    if (btnPluginUpdateAll) {
      btnPluginUpdateAll.hidden = count === 0;
      btnPluginUpdateAll.textContent = count > 1 ? "Update All (" + count + ")" : "Update";
    }
    if (pluginDirectoryStatus) {
      if (state.error) pluginDirectoryStatus.textContent = "Can't reach the plugin directory: " + state.error;
      else if (state.fetchedAt) pluginDirectoryStatus.textContent = state.plugins.length + " plugins in the directory · checked " + formatAgo(state.fetchedAt);
      else pluginDirectoryStatus.textContent = "Not checked yet.";
    }
    if (state.pending.install.length || state.pending.remove.length) showRestartNotice();
    renderMovedBox();
    renderBrowseList();
    renderRepositories();
    renderPluginList();
    // Settings tabs show "Repository removed" too.
    document.querySelectorAll(".plugin-panel-header").forEach(updatePanelHeaderState);
    document.querySelectorAll(".plugin-pin-row").forEach(fillPinRow);
  }

  function refreshDirectoryState() {
    return Promise.all([window.backupAPI.getPluginDirectory(), loadPluginInfo()]).then(function (r) {
      setDirectoryState(r[0]);
    }).catch(function (err) {
      console.error("[Settings] Failed to load the plugin directory:", err);
    });
  }

  function checkDirectory() {
    if (btnPluginDirCheck) btnPluginDirCheck.disabled = true;
    if (pluginDirectoryStatus) pluginDirectoryStatus.textContent = "Checking the plugin directory…";
    return window.backupAPI.checkPluginDirectory().then(setDirectoryState).catch(function (err) {
      if (pluginDirectoryStatus) pluginDirectoryStatus.textContent = "Check failed: " + (err.message || err);
    }).finally(function () {
      if (btnPluginDirCheck) btnPluginDirCheck.disabled = false;
    });
  }

  if (btnPluginDirCheck) btnPluginDirCheck.addEventListener("click", checkDirectory);

  function reportInstall(promise, busyText) {
    pluginBrowseStatus.textContent = busyText;
    pluginBrowseStatus.className = "plugin-import-status";
    pluginBrowseList.querySelectorAll("button").forEach(function (b) { b.disabled = true; });
    if (btnPluginUpdateAll) btnPluginUpdateAll.disabled = true;
    return promise.then(function (result) {
      if (result && result.cancelled) {
        pluginBrowseStatus.textContent = "";
        return;
      }
      const names = (result && result.staged || []).map(function (s) { return s.name + " " + s.version; });
      if (result && result.success) {
        pluginBrowseStatus.textContent = names.length
          ? "Downloaded " + names.join(", ") + ". Restart to finish."
          : "Nothing to update.";
        pluginBrowseStatus.className = "plugin-import-status success";
        if (names.length) showRestartNotice();
      } else {
        pluginBrowseStatus.textContent = (names.length ? "Downloaded " + names.join(", ") + ", then: " : "") +
          ((result && result.error) || "Install failed.");
        pluginBrowseStatus.className = "plugin-import-status error";
        if (names.length) showRestartNotice();
      }
    }).catch(function (err) {
      pluginBrowseStatus.textContent = "Install error: " + (err.message || err);
      pluginBrowseStatus.className = "plugin-import-status error";
    }).finally(function () {
      if (btnPluginUpdateAll) btnPluginUpdateAll.disabled = false;
      refreshDirectoryState();
    });
  }

  if (btnPluginUpdateAll) {
    btnPluginUpdateAll.addEventListener("click", function () {
      reportInstall(window.backupAPI.updateAllPlugins(), "Downloading updates…");
    });
  }

  function directoryName(id) {
    const p = findPlugin(id);
    const e = directoryState && directoryState.plugins.find(function (x) { return x.id === id; });
    if (e) return e.name;
    if (p) return p.name || id;
    const other = directoryEntry(id);
    return other ? other.name : id;
  }

  // The button (or state text) on the right of a directory card.
  function buildBrowseAction(entry, item) {
    const wrap = document.createElement("div");
    wrap.className = "plugin-item-actions";
    function stateText(text) {
      const el = document.createElement("span");
      el.className = "plugin-item-state";
      el.textContent = text;
      wrap.appendChild(el);
    }
    function button(label, cls, onClick) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-small " + cls;
      btn.textContent = label;
      btn.addEventListener("click", onClick);
      wrap.appendChild(btn);
      return btn;
    }
    const doInstall = function () {
      const needs = entry.requires.filter(function (r) { return !findPlugin(r); });
      const label = needs.length
        ? "Downloading " + entry.name + " and " + needs.map(directoryName).join(", ") + "…"
        : "Downloading " + entry.name + "…";
      reportInstall(installEntry(entry, entry.status === "elsewhere"), label);
    };
    // Below stable, or deprecated, asks first.
    const install = function () {
      // A new repository plugin is asked about in a native dialog, stage and all.
      if (entry.repositoryId && entry.status !== "update") { doInstall(); return; }
      // (Updating a deprecated plugin you have to its last version doesn't.)
      const warnDeprecated = entry.deprecated === true && entry.status !== "update";
      if (!warnDeprecated && window.PluginStages.isStable(entry.stage)) { doInstall(); return; }
      showStageConfirm(item, entry, entry.status === "update" ? "Update" : "Install", doInstall);
    };

    if (entry.status === "elsewhere") {
      // The copy that's here (or waiting) isn't this repository's to change.
      stateText("Installed from somewhere else");
      if (entry.compatible) button("Replace", "btn-secondary", doInstall);
    } else if (entry.pendingAction === "remove") {
      stateText("Removed on restart");
      button("Keep", "btn-secondary", function () { cancelPluginChange(entry.id); });
    } else if (entry.pendingAction) {
      stateText((entry.pendingAction === "install" ? "Installs" : "Updates to v" + entry.pendingVersion) + " on restart");
      button("Cancel", "btn-secondary", function () { cancelPluginChange(entry.id); });
    } else if (entry.status === "incompatible") {
      stateText("Needs MSP++ " + entry.minAppVersion);
    } else if (entry.status === "update" && entry.pinned) {
      stateText("Staying on v" + entry.installedVersion);
      button("Update Anyway to v" + entry.version, "btn-secondary", install);
    } else if (entry.status === "update" && entry.belowUpdateStage) {
      const st = window.PluginStages.info(entry.stage);
      stateText("Below your update stage");
      const btn = button("Update to " + st.label + " v" + entry.version, "btn-secondary", install);
      const theirs = window.PluginStages.info(entry.updateStage).minLabel.toLowerCase();
      btn.title = "v" + entry.version + " is " + st.label.toLowerCase() +
        (entry.stageDropped
          ? ", less finished than the version you have, and your plugins update to "
          : ". Your plugins update to ") +
        theirs + ", so it isn't installed automatically. You can still install it yourself.";
      if (entry.stageDropped) {
        const keep = button("Keep Updating at " + st.label, "btn-secondary", function () {
          keep.disabled = true;
          setStageOverride(entry.id, entry.stage).then(function (saved) {
            if (!saved) keep.disabled = false;
          });
        });
        keep.title = "Set this plugin's Updates choice to " + st.minLabel.toLowerCase() +
          ", so this and later versions count as updates.";
      }
    } else if (entry.status === "update") {
      button("Update to v" + entry.version, "btn-primary", install);
    } else if (entry.status === "installed") {
      stateText("Installed");
    } else {
      button("Install", "btn-primary", install);
    }
    return wrap;
  }

  function buildBrowseItem(entry) {
    const item = document.createElement("div");
    item.className = "plugin-list-item plugin-browse-item";
    const info = document.createElement("div");
    info.className = "plugin-item-info";

    const header = document.createElement("div");
    header.className = "plugin-item-header";
    const name = document.createElement("span");
    name.className = "plugin-item-name";
    name.textContent = entry.name;
    header.appendChild(name);
    const ver = document.createElement("span");
    ver.className = "plugin-item-version";
    ver.textContent = entry.status === "update"
      ? "v" + entry.installedVersion + " → v" + entry.version
      : "v" + (entry.installedVersion && entry.status === "installed" ? entry.installedVersion : entry.version);
    header.appendChild(ver);
    // The stage of the version listed (the new one, for an update).
    const listedIsIndexVersion = entry.status !== "installed" || entry.installedVersion === entry.version;
    const stage = stageBadge(entry.status === "installed" && entry.installedStage ? entry.installedStage : entry.stage,
      entry.deprecated === true && listedIsIndexVersion);
    if (stage) header.appendChild(stage);
    if (entry.installedSource === "bundled") {
      const b = document.createElement("span");
      b.className = "plugin-badge plugin-badge-bundled";
      b.textContent = "Bundled";
      header.appendChild(b);
    }
    if (entry.repositoryId) {
      const third = document.createElement("span");
      third.className = "plugin-badge " + SOURCE_BADGES.repository.className;
      third.textContent = SOURCE_BADGES.repository.label;
      third.title = "From another developer's plugin repository. MSP++ doesn't check it.";
      header.appendChild(third);
    }
    info.appendChild(header);

    if (entry.description) {
      const desc = document.createElement("div");
      desc.className = "plugin-item-desc";
      desc.textContent = entry.description;
      info.appendChild(desc);
    }
    const meta = [formatSize(entry.size)];
    if (entry.requires.length) meta.push("Needs " + entry.requires.map(directoryName).join(", "));
    if (entry.minAppVersion) meta.push("MSP++ " + entry.minAppVersion + "+");
    const metaEl = document.createElement("div");
    metaEl.className = "plugin-item-meta";
    metaEl.textContent = meta.join(" · ");
    if (entry.changelog) metaEl.title = entry.changelog;
    info.appendChild(metaEl);
    function note(text) {
      const el = document.createElement("div");
      el.className = "plugin-item-note";
      el.textContent = text;
      info.appendChild(el);
    }
    if (entry.status === "update" && entry.changelog) note("What's new: " + entry.changelog);
    if (entry.blockedReason && !entry.pinned) note(entry.blockedReason);
    if (entry.installedVersion && entry.installedSource !== "bundled" && entry.pendingAction !== "remove" &&
      entry.status !== "elsewhere") {
      info.appendChild(buildPinToggle(entry.id, entry.name));
    }

    item.appendChild(info);
    item.appendChild(buildBrowseAction(entry, item));
    return item;
  }

  // The one-time offer to reinstall plugins that moved out of the app into the
  // directory. Plugins that look used are ticked.
  let movedChoices = null; // id -> ticked, kept while the box is open
  function renderMovedBox() {
    if (!pluginMovedBox) return;
    const moved = (directoryState && directoryState.moved) || [];
    pluginMovedBox.innerHTML = "";
    pluginMovedBox.hidden = moved.length === 0;
    if (moved.length === 0) return;
    if (!movedChoices) movedChoices = {};
    moved.forEach(function (m) { if (!(m.id in movedChoices)) movedChoices[m.id] = m.used; });

    const title = document.createElement("h4");
    title.className = "plugin-moved-title";
    title.textContent = "These plugins moved to the plugin directory";
    pluginMovedBox.appendChild(title);
    const intro = document.createElement("p");
    intro.className = "plugin-moved-desc";
    intro.textContent = "They used to come with MSP++. Reinstall the ones you want; your saved settings and data are still here. " +
      "The ticked ones look like you've used them.";
    pluginMovedBox.appendChild(intro);

    const list = document.createElement("div");
    list.className = "plugin-moved-list";
    moved.forEach(function (m) {
      const label = document.createElement("label");
      label.className = "plugin-moved-item";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = movedChoices[m.id];
      box.disabled = directoryState.fetchedAt > 0 && !m.available;
      box.addEventListener("change", function () { movedChoices[m.id] = box.checked; });
      label.appendChild(box);
      label.appendChild(document.createTextNode(" " + m.name + (m.used ? " (in use)" : "")));
      list.appendChild(label);
    });
    pluginMovedBox.appendChild(list);

    const row = document.createElement("div");
    row.className = "plugin-import-row";
    const reinstall = document.createElement("button");
    reinstall.type = "button";
    reinstall.className = "btn btn-small btn-primary";
    reinstall.textContent = "Reinstall Selected";
    reinstall.addEventListener("click", function () {
      const ids = moved.filter(function (m) { return movedChoices[m.id]; }).map(function (m) { return m.id; });
      if (ids.length === 0) {
        window.backupAPI.dismissMovedPlugins(moved.map(function (m) { return m.id; })).then(refreshDirectoryState);
        return;
      }
      reportInstall(window.backupAPI.installFromDirectory(ids), "Downloading " + ids.length + (ids.length === 1 ? " plugin…" : " plugins…"))
        .then(function () {
          // Only stop asking once the download worked; a failure keeps the offer.
          if (pluginBrowseStatus.classList.contains("success")) {
            return window.backupAPI.dismissMovedPlugins(moved.map(function (m) { return m.id; })).then(refreshDirectoryState);
          }
        });
    });
    const skip = document.createElement("button");
    skip.type = "button";
    skip.className = "btn btn-small btn-secondary";
    skip.textContent = "Don't Reinstall";
    skip.title = "You can still install any of them from the list below later.";
    skip.addEventListener("click", function () {
      window.backupAPI.dismissMovedPlugins(moved.map(function (m) { return m.id; })).then(refreshDirectoryState);
    });
    row.appendChild(reinstall);
    row.appendChild(skip);
    pluginMovedBox.appendChild(row);
  }

  // The same filter for both kinds of list.
  function browseShows(e) {
    // Deprecated plugins are only listed for people who have them, unless
    // Advanced settings > Show Deprecated Plugins is on.
    if (e.deprecated && appSettings.pluginShowDeprecated !== true && e.status !== "installed" &&
      e.status !== "update" && !e.pendingAction) return false;
    if (browseFilter === "available") return e.status === "available" || e.status === "incompatible";
    if (browseFilter === "updates") return e.status === "update";
    return true;
  }

  // Returns how many it listed.
  function appendRepositoryPlugins() {
    let count = 0;
    ((directoryState && directoryState.repositories) || []).forEach(function (repo) {
      // Nothing is offered from a changed key until it's accepted.
      if (repo.keyChange) return;
      const visible = repo.plugins.filter(browseShows);
      if (!visible.length) return;
      count += visible.length;
      const have = repo.plugins.filter(function (p) { return p.status === "installed" || p.status === "update"; }).length;
      const section = buildCategorySection("browse", "Third-party: " + repo.name,
        have + " of " + repo.plugins.length + " installed", have === 0 ? "all-off" : "", "repository:" + repo.id);
      section.classList.add("plugin-repository-plugins");
      const items = document.createElement("div");
      items.className = "plugin-category-items";
      visible.forEach(function (e) { items.appendChild(buildBrowseItem(e)); });
      section.appendChild(items);
      pluginBrowseList.appendChild(section);
    });
    return count;
  }

  function renderBrowseList() {
    if (!pluginBrowseList) return;
    pluginBrowseList.innerHTML = "";
    const entries = directoryState ? directoryState.plugins : [];
    if (entries.length === 0) {
      const empty = document.createElement("p");
      empty.className = "plugin-list-empty";
      empty.textContent = directoryState && directoryState.error
        ? "The plugin directory couldn't be loaded. Your installed plugins still work."
        : directoryState && directoryState.fetchedAt ? "The plugin directory is empty." : "Loading the plugin directory…";
      pluginBrowseList.appendChild(empty);
      appendRepositoryPlugins();
      return;
    }
    // groupPlugins counts "enabled"; here that means installed.
    const forGrouping = entries.map(function (e) {
      return Object.assign({}, e, { enabled: e.status === "installed" || e.status === "update" });
    });
    let shown = 0;
    window.PluginCategories.groupPlugins(forGrouping).forEach(function (group) {
      const visible = group.plugins.filter(browseShows);
      if (visible.length === 0) return;
      shown += visible.length;
      const section = buildCategorySection("browse", group.name,
        group.enabledCount + " of " + group.plugins.length + " installed",
        group.enabledCount === 0 ? "all-off" : "");
      const items = document.createElement("div");
      items.className = "plugin-category-items";
      visible.forEach(function (e) { items.appendChild(buildBrowseItem(e)); });
      section.appendChild(items);
      pluginBrowseList.appendChild(section);
    });
    shown += appendRepositoryPlugins();
    if (shown === 0) {
      const empty = document.createElement("p");
      empty.className = "plugin-list-empty";
      empty.textContent = browseFilter === "updates" ? "Your plugins are up to date." : "You've installed everything in the directory.";
      pluginBrowseList.appendChild(empty);
    }
  }

  // ---- Repositories ----

  const repositorySection = document.getElementById("plugin-repositories");
  const repositoryList = document.getElementById("plugin-repository-list");
  const repositoryAddress = document.getElementById("plugin-repository-address");
  const btnRepositoryAdd = document.getElementById("btn-plugin-repository-add");
  const repositoryStatus = document.getElementById("plugin-repository-status");

  function setRepositoryStatus(text, cls) {
    repositoryStatus.textContent = text;
    repositoryStatus.className = "plugin-import-status" + (cls ? " " + cls : "");
  }

  // Runs one repository change and says how it went. done: the message for success.
  function changeRepository(button, promise, done) {
    button.disabled = true;
    return promise.then(function (result) {
      if (result && result.success) setRepositoryStatus(done ? done(result) : "", "success");
      else if (result && result.cancelled) setRepositoryStatus("");
      else setRepositoryStatus((result && result.error) || "That didn't work.", "error");
      return result;
    }).catch(function (err) {
      setRepositoryStatus(err.message || String(err), "error");
    }).finally(function () {
      button.disabled = false;
      refreshDirectoryState();
    });
  }

  function repositoryRow(name, lines, error) {
    const row = document.createElement("div");
    row.className = "plugin-list-item";
    const info = document.createElement("div");
    info.className = "plugin-item-info";
    const title = document.createElement("span");
    title.className = "plugin-item-name";
    title.textContent = name;
    info.appendChild(title);
    lines.forEach(function (text) {
      const el = document.createElement("div");
      el.className = "plugin-item-meta";
      el.textContent = text;
      info.appendChild(el);
    });
    if (error) {
      const el = document.createElement("div");
      el.className = "plugin-item-note plugin-repository-error";
      el.textContent = error;
      info.appendChild(el);
    }
    row.appendChild(info);
    return row;
  }

  function renderRepositories() {
    if (!repositorySection) return;
    repositorySection.hidden = !(directoryState && directoryState.repositoriesEnabled);
    if (repositorySection.hidden) return;
    repositoryList.innerHTML = "";
    const checked = function (at) { return at ? "Checked " + formatAgo(at) : "Not checked yet"; };
    repositoryList.appendChild(repositoryRow("MSP++ plugin directory",
      ["Always here. " + checked(directoryState.fetchedAt)], directoryState.error));
    directoryState.repositories.forEach(function (repo) {
      const row = repositoryRow(repo.name, [repo.url, checked(repo.fetchedAt)], repo.error);
      const actions = document.createElement("div");
      actions.className = "plugin-item-actions";
      function button(label, onClick) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-small btn-secondary";
        btn.textContent = label;
        btn.addEventListener("click", function () { onClick(btn); });
        actions.appendChild(btn);
      }
      if (repo.keyChange) {
        button("Review New Key", function (btn) {
          changeRepository(btn, window.backupAPI.acceptRepositoryKey(repo.id));
        });
      }
      button("Remove", function (btn) {
        changeRepository(btn, window.backupAPI.removeRepository(repo.id), function () {
          return "Removed " + repo.name + ". Plugins you installed from it stay, without updates.";
        });
      });
      row.appendChild(actions);
      repositoryList.appendChild(row);
    });
  }

  function addRepositoryFromInput() {
    const address = repositoryAddress.value.trim();
    if (!address) { setRepositoryStatus("Enter the repository's address.", "error"); return; }
    setRepositoryStatus("Checking the repository…");
    changeRepository(btnRepositoryAdd, window.backupAPI.addRepository(address), function (result) {
      repositoryAddress.value = "";
      return "Added " + result.name + ".";
    });
  }

  if (btnRepositoryAdd) {
    btnRepositoryAdd.addEventListener("click", addRepositoryFromInput);
    repositoryAddress.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); addRepositoryFromInput(); }
    });
  }

  window.backupAPI.onPluginDirectoryStatus(function (state) {
    loadPluginInfo().then(function () { setDirectoryState(state); });
  });

  // ==================== Startup ====================

  window.backupAPI.onSettingsChanged(function (settings) {
    applySettingsForm(settings);
  });

  const pluginInfoLoaded = loadPluginInfo();
  window.backupAPI.getPluginDirectory().then(setDirectoryState).catch(function () { /* shown when Browse opens */ });

  window.backupAPI.loadSettings().then(function (settings) {
    applySettingsForm(settings);
    soundSettings.reload();

    // Plaintext keys and remove requests for plugin credentials (see "credentials"
    // in plugin manifests); filled in before plugin settings scripts run.
    const oneShotSettingKeys = [];

    // Build the pluginSettingsAPI before injecting plugin settings scripts so
    // plugins can call addPanel() synchronously during their top-level execution.
    window.pluginSettingsAPI = Object.freeze({
      addPanel: function (id, label, setupFn) {
        // Which plugin is adding this panel: the settings script running right now
        // (tagged with its plugin id when injected), else a plugin with the same id.
        const script = document.currentScript;
        const pluginId = (script && script.dataset && script.dataset.pluginId) ||
          (findPlugin(id) ? id : null);
        const plugin = pluginId ? findPlugin(pluginId) : null;

        addPluginNavItem(id, label);
        const panel = addPluginPanelElement(id, pluginId);
        if (plugin) {
          panel.appendChild(buildPanelHeader(plugin));
          if (!pluginPanelIds.has(plugin.id)) pluginPanelIds.set(plugin.id, []);
          pluginPanelIds.get(plugin.id).push(id);
        }
        // The plugin fills its own element, so replacing its innerHTML keeps the header.
        const body = document.createElement("div");
        body.className = "plugin-panel-body";
        panel.appendChild(body);

        // Let the plugin populate the panel
        if (typeof setupFn === "function") {
          try { setupFn(body); } catch (err) {
            console.error("[PluginSettings] Panel setup for \"" + id + "\" failed:", err);
          }
        }
      },
      getSettings: function () { return Object.assign({}, appSettings); },
      saveSettings: function (patch) {
        appSettings = Object.assign({}, appSettings, patch);
        const saved = saveSettings(Object.assign({}, patch));
        // A new API key (or a request to remove one) is sent once; the plaintext
        // is never kept in this window or resent with later saves.
        oneShotSettingKeys.forEach(function (key) { delete appSettings[key]; });
        return saved;
      },
      onSettingsChanged: function (fn) {
        window.backupAPI.onSettingsChanged(fn);
      },
      // Opens Settings at another part, e.g. { panel: "notifications" }.
      openPage: showSettingsTarget,
      // Plays the sound a notification of this type ("<plugin id>:<id>") would.
      playNotificationSound: function (typeKey) { return soundSettings.playType(typeKey); },
    });

    // Inject plugin settings scripts, then give every other plugin a default tab.
    pluginPanelsReady = pluginInfoLoaded.then(function () {
      plugins.forEach(function (p) {
        (p.credentials || []).forEach(function (name) {
          oneShotSettingKeys.push(name, name + "Remove");
        });
      });
      return window.backupAPI.getPluginSettingsScripts();
    }).then(function (scripts) {
      return Promise.all((scripts || []).map(function (entry) {
        return new Promise(function (resolve) {
          const s = document.createElement("script");
          s.src = entry.url;
          s.dataset.pluginId = entry.id;
          s.async = false;
          s.onload = resolve;
          s.onerror = function (e) {
            console.error("[Settings] Failed to load plugin settings script:", entry.url, e);
            resolve();
          };
          document.body.appendChild(s);
        });
      }));
    }).catch(function (err) {
      console.error("[Settings] Failed to load plugin settings scripts:", err);
    }).then(function () {
      plugins.forEach(function (p) {
        if (!pluginPanelIds.has(p.id)) addDefaultPluginPanel(p);
      });
      sortPluginNav();
      // Plugin tabs arrive after the window opens; refresh results that are showing.
      if (searchInput && searchInput.value.trim()) renderSearch();
    });
    showSettingsTarget(startTarget);

    // Inject stylesheets from installed plugins
    window.backupAPI.getPluginStylesheets().then(function (sheetPaths) {
      (sheetPaths || []).forEach(function (href) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = href;
        document.head.appendChild(link);
      });
    }).catch(function (err) {
      console.error("[Settings] Failed to load plugin stylesheets:", err);
    });
  }).catch(function (err) {
    console.error("[Settings] Error loading settings:", err);
  });

});
