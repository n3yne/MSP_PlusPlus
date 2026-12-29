// Settings pages: the one list of the app's own Settings pages and their
// sections. The Settings window, the main process (which checks where Settings
// should open) and the Ctrl+K palette all read it, so a page or section is
// added in one place.
//
// Plugin tabs are not here: they are added to the window as plugins load, and
// are opened with { plugin: "<id>" }.
//
// Shared by the settings window and main window (script tag), the main process
// and tests (require).
(function (root) {
  "use strict";

  // A section id is the id of an element in settings.html.
  const PAGES = [
    { id: "general", label: "General", keywords: ["home page", "start", "theme", "tray"], sections: [
      { id: "section-start", title: "Start Page", keywords: ["home url", "home page", "restore tabs", "session"] },
      { id: "section-appearance", title: "Appearance", keywords: ["theme", "dark mode", "light mode"] },
      { id: "section-tray", title: "Tray and Startup", keywords: ["start with windows", "minimize", "background", "close to tray"] },
    ] },
    { id: "tabs", label: "Tabs & Windows", keywords: ["links", "pop-out", "tab bar"], sections: [
      { id: "section-links", title: "Links and Pop-Outs", keywords: ["middle-click", "background", "new window", "on top"] },
      { id: "section-app-links", title: "Links from Other Apps", keywords: ["default browser", "teams", "outlook", "ticket links", "safe links", "redirect", "short link", "bit.ly", "proofpoint", "mimecast"] },
      { id: "section-tab-bar", title: "Tab Bar", keywords: ["unread badge", "colour", "color", "site colours"] },
    ] },
    { id: "side-panel", label: "Side Panel", keywords: ["panel position", "layout"], sections: [
      { id: "section-side-panel", title: "Side Panel", keywords: ["position", "left", "right", "scroll tabs"] },
      { id: "section-layout", title: "Layout", keywords: ["customize layout", "edit mode", "rearrange"] },
    ] },
    { id: "notifications", label: "Notifications", keywords: ["sound", "mute", "volume", "alert", "chime"], sections: [
      { id: "section-notification-sounds", title: "Notification Sounds", keywords: ["sound", "mute", "volume", "alert", "chime", "bell"] },
      { id: "section-your-sounds", title: "Your Sounds", keywords: ["add sound", "custom", "mp3", "wav", "m4a"] },
    ] },
    { id: "sign-in", label: "Sign-In & Permissions", keywords: ["accounts", "profiles", "microphone", "camera"], sections: [
      { id: "profiles-section", title: "Sign-In Profiles", keywords: ["profiles", "accounts", "tenants", "temporary"] },
      { id: "windows-sso-section", title: "Microsoft Sign-In", keywords: ["device sign-on", "windows hello", "passkey", "conditional access"] },
      { id: "section-permissions", title: "Site Permissions", keywords: ["microphone", "camera", "location", "notifications", "forget saved answers"] },
    ] },
    { id: "updates", label: "Updates", keywords: ["update", "version"], sections: [
      { id: "section-app-updates", title: "App Updates", keywords: ["check for updates", "download", "version"] },
      { id: "section-plugin-updates", title: "Plugin Updates", keywords: ["update plugins to", "stage", "beta", "automatic"] },
    ] },
    { id: "backup", label: "Backup & Help", keywords: ["export", "import", "diagnostics"], sections: [
      { id: "section-transfer", title: "Move Settings to Another PC", keywords: ["export", "import", "backup", "transfer", "encrypt", "password", "api keys"] },
      { id: "section-troubleshooting", title: "Troubleshooting", keywords: ["diagnostics", "log", "help", "support"] },
    ] },
  ];

  // Pages that aren't in PAGES but are valid targets.
  const EXTRA_PANELS = ["plugins", "browse"];

  // Old targets that moved: "<panel>/<section>" -> where it is now.
  const LEGACY = {
    "general/profiles": { panel: "sign-in", section: "profiles-section" },
  };

  const PLUGIN_ID = /^[a-z0-9][a-z0-9_-]{0,62}$/;

  function findPage(id) {
    for (let i = 0; i < PAGES.length; i++) if (PAGES[i].id === id) return PAGES[i];
    return null;
  }

  function pageIds() {
    return PAGES.map(function (p) { return p.id; });
  }

  // A target for the Settings window, tidied and checked, or null:
  //   { panel: <page id | "plugins" | "browse">, section?: <section id of that page> }
  //   { plugin: "<plugin id>" }
  // A section that isn't on the page is dropped (the page still opens).
  function normalizeTarget(target) {
    if (!target || typeof target !== "object") return null;
    if (typeof target.plugin === "string" && !target.panel) {
      return PLUGIN_ID.test(target.plugin) ? { plugin: target.plugin } : null;
    }
    const panel = target.panel;
    const section = typeof target.section === "string" ? target.section : "";
    if (typeof panel !== "string") return null;
    const legacy = Object.prototype.hasOwnProperty.call(LEGACY, panel + "/" + section) ? LEGACY[panel + "/" + section] : null;
    if (legacy) return { panel: legacy.panel, section: legacy.section };
    if (EXTRA_PANELS.indexOf(panel) !== -1) return { panel };
    const page = findPage(panel);
    if (!page) return null;
    if (section && page.sections.some(function (s) { return s.id === section; })) return { panel, section };
    return { panel };
  }

  const api = { PAGES, EXTRA_PANELS, LEGACY, findPage, pageIds, normalizeTarget };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SettingsPages = api;
})(typeof window !== "undefined" ? window : globalThis);
