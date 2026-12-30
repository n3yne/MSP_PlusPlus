// ===================================================
// MSP++ - Renderer (UI Logic)
// ===================================================

document.addEventListener("DOMContentLoaded", function () {
  // --- Element References ---
  const btnExpand = document.getElementById("btn-expand-panel");

  const btnDownloads = document.getElementById("btn-downloads");
  const downloadsPanel = document.getElementById("downloads-panel");
  const downloadsList = document.getElementById("downloads-list");
  const btnCloseDownloads = document.getElementById("btn-close-downloads");
  let newCompletedCount = 0;
  const downloadSeenStates = new Map();
  const btnClearDownloads = document.getElementById("btn-clear-downloads");
  const btnNotifications = document.getElementById("btn-notifications");
  const notificationsPanel = document.getElementById("notifications-panel");
  const notificationsList = document.getElementById("notifications-list");
  const btnCloseNotifications = document.getElementById("btn-close-notifications");
  const notificationsFooter = document.getElementById("notifications-footer");
  const btnDismissAllNotifications = document.getElementById("btn-dismiss-all-notifications");
  const notificationsTitle = document.getElementById("notifications-title");
  const btnViewDismissed = document.getElementById("btn-view-dismissed-notifications");
  const btnBackNotifications = document.getElementById("btn-back-notifications");
  const btnClearDismissed = document.getElementById("btn-clear-dismissed-notifications");

  // --- Tab Management Elements ---
  const tabList = document.getElementById("tab-list");
  const webviewContainer = document.getElementById("webview-container");
  const btnNewTab = document.getElementById("btn-new-tab");
  const btnNewTabProfile = document.getElementById("btn-new-tab-profile");
  const profileMenu = document.getElementById("profile-menu");
  const btnBack = document.getElementById("btn-back");
  const btnForward = document.getElementById("btn-forward");
  const btnRefresh = document.getElementById("btn-refresh");
  const addressBar = document.getElementById("address-bar");
  const addressInput = document.getElementById("address-input");

  // --- Find Bar Elements ---
  const findBar = document.getElementById("find-bar");
  const findInput = document.getElementById("find-input");
  const findMatchCount = document.getElementById("find-match-count");
  const btnFindPrev = document.getElementById("find-prev");
  const btnFindNext = document.getElementById("find-next");
  const btnFindClose = document.getElementById("find-close");

  // --- Confirm Dialog Elements (declared early — referenced by Escape handler) ---
  const confirmOverlay = document.getElementById("confirm-overlay");
  const confirmMessage = document.getElementById("confirm-message");
  const confirmYes = document.getElementById("confirm-yes");
  const confirmNo = document.getElementById("confirm-no");
  let confirmResolve = null;

  // ==================== Plugin Event Bus ====================
  const _pluginBus = new Map();
  function _busOn(name, fn) {
    if (!_pluginBus.has(name)) _pluginBus.set(name, new Set());
    _pluginBus.get(name).add(fn);
    return () => _pluginBus.get(name)?.delete(fn);
  }
  function _busOff(name, fn) { _pluginBus.get(name)?.delete(fn); }
  function _busEmit(name, data) {
    (_pluginBus.get(name) || []).forEach(function (fn) {
      try { fn(data); } catch (e) { console.error("[PluginBus]", name, e); }
    });
  }
  window.backupAPI.onPluginEvent(function (payload) {
    if (payload && typeof payload.name === "string") _busEmit(payload.name, payload.data);
  });

  // ==================== Constants ====================
  const MENU_EDGE_PADDING = 4; // px — context menu window-edge padding
  const TAB_HISTORY_MAX = 50; // max entries in tab history stack

  // ==================== Settings ====================
  // Core settings fallback — only keys used by applySettings() before the async load resolves.
  // Plugin keys are omitted; plugins handle their own missing-value fallbacks via getSettings().
  let appSettings = {
    sidePanelEnabled: true,
    panelCollapsed: false,
    sidePanelTab: "",
    sidePanelTabScroll: false,
    sidePanelSide: "right",
    sidePanelPanes: {},
    sidePanelActive: {},
    sidePanelSplits: {},
    sidePanelWidths: {},
    defaultUrl: "about:blank",
    theme: "dark",
    dismissedReleaseVersion: "",
    autoUpdate: true,
    unreadTabBadges: true,
    siteTabColors: true,
    profiles: [],
    notificationSoundsOn: true,
    notificationSoundVolume: 70,
    notificationSounds: {},
  };

  // The bar strip's slots (see "Bar Strip" below); declared here because
  // applySettings can run before that section does.
  const barStripEl = document.getElementById("bar-strip");
  let barStripDragging = null;
  let layoutEditor = null; // Customize Layout (see "Customize Layout" below)
  const barSlots = []; // { id, label, order, minWidth, defaultWeight, el, visible, resizeListeners }

  function applySettings(settings) {
    const previous = appSettings;
    // While Customize Layout is open, its draft stays on screen.
    if (layoutEditor && layoutEditor.isActive()) settings = Object.assign({}, settings, layoutEditor.draft());
    appSettings = settings;
    panelCollapsed = settings.panelCollapsed || false;
    document.body.setAttribute("data-theme", settings.theme || "dark");
    applySidePanelSide();
    applySidePanelWidths();
    updateSidePanelVisibility();
    applySidePanelTabLayout();
    if (!unreadBadgesEnabled()) tabs.forEach(function (t) { setTabUnread(t, false); });
    refreshTabSiteColors();
    applyProfileSettings(previous);
    if (previous.barStripWeights !== settings.barStripWeights || previous.barStripOrder !== settings.barStripOrder) layoutBarStrip();
  }

  // ==================== Sign-in Profiles ====================
  // Each tab uses Default, a profile from Settings > Sign-In & Permissions > Sign-In Profiles or the
  // built-in Temporary profile (see profiles.js). A tab's profile is its
  // webview's partition, fixed when the tab opens; "Reopen in Profile" opens
  // the page again in a new tab.

  const Profiles = window.Profiles;
  // The current Temporary session. A new one starts once its last tab closes.
  let tempPartition = Profiles.newTempPartition();

  function partitionForProfile(profileId) {
    return Profiles.partitionFor(profileId, tempPartition);
  }

  // The profile id a new tab may use: Default, Temporary or a profile that exists.
  function usableProfile(profileId) {
    return typeof profileId === "string" && Profiles.exists(appSettings, profileId) ? profileId : Profiles.DEFAULT_ID;
  }

  // The profile id for a page in partition (a link from a pop-out or popup).
  function profileForPartition(partition) {
    const id = Profiles.idForPartition(partition);
    return id === Profiles.TEMP_ID ? id : usableProfile(id);
  }

  // The badge before a tab's title: the profile's initial in its colour.
  function applyTabProfile(tab) {
    const profile = Profiles.describe(appSettings, tab.profileId);
    const badge = tab.profileBadge;
    badge.hidden = !profile;
    tab.tabEl.classList.toggle("tab-has-profile", !!profile);
    if (!profile) return;
    badge.textContent = Profiles.initial(profile.name);
    badge.style.backgroundColor = profile.color;
    badge.classList.toggle("profile-badge-temp", profile.temporary);
    badge.title = profile.temporary
      ? "Temporary profile: its sign-ins are forgotten when you close its last tab"
      : "Profile: " + profile.name;
  }

  // After a settings change: redraw badges (a renamed or recoloured profile)
  // and close the tabs of profiles that were deleted, whose sign-ins are gone.
  function applyProfileSettings(previous) {
    tabs.forEach(applyTabProfile);
    const before = Profiles.profilesOf(previous).map(function (p) { return p.id; });
    const removed = before.filter(function (id) { return !Profiles.describe(appSettings, id); });
    if (!removed.length) return;
    const doomed = tabs.filter(function (t) { return removed.indexOf(t.profileId) !== -1; }).map(function (t) { return t.id; });
    for (let i = doomed.length - 1; i >= 0; i--) {
      const tab = tabs.find(function (t) { return t.id === doomed[i]; });
      if (tab && tab.pinned) unpinTab(tab.id);
      closeTab(doomed[i]);
    }
  }

  // The profile picker menu at (x, y). current: the profile id to tick (or
  // null); onPick(profileId) runs with the one chosen.
  function showProfileMenu(x, y, current, onPick) {
    hideTabContextMenu();
    profileMenu.textContent = "";
    function item(label, profile, id) {
      const el = document.createElement("div");
      el.className = "context-menu-item profile-menu-item";
      el.setAttribute("role", "menuitem");
      const badge = document.createElement("span");
      badge.className = "profile-badge" + (profile && profile.temporary ? " profile-badge-temp" : "") + (profile ? "" : " profile-badge-default");
      badge.textContent = profile ? Profiles.initial(profile.name) : "";
      if (profile) badge.style.backgroundColor = profile.color;
      const text = document.createElement("span");
      text.textContent = label;
      el.appendChild(badge);
      el.appendChild(text);
      if (id === current) {
        el.classList.add("disabled", "profile-menu-current");
        el.title = "This tab's profile";
      } else {
        el.addEventListener("click", function (e) {
          e.stopPropagation();
          hideProfileMenu();
          onPick(id);
        });
      }
      profileMenu.appendChild(el);
    }
    item("Default", null, Profiles.DEFAULT_ID);
    Profiles.profilesOf(appSettings).forEach(function (p) {
      item(p.name, Profiles.describe(appSettings, p.id), p.id);
    });
    item("Temporary", Profiles.TEMP_PROFILE, Profiles.TEMP_ID);
    const sep = document.createElement("div");
    sep.className = "context-menu-separator";
    profileMenu.appendChild(sep);
    const manage = document.createElement("div");
    manage.className = "context-menu-item";
    manage.setAttribute("role", "menuitem");
    manage.textContent = "⚙ Manage Profiles…";
    manage.addEventListener("click", function (e) {
      e.stopPropagation();
      hideProfileMenu();
      window.backupAPI.openSettingsWindow({ panel: "sign-in", section: "profiles-section" });
    });
    profileMenu.appendChild(manage);

    profileMenu.style.left = x + "px";
    profileMenu.style.top = y + "px";
    profileMenu.classList.add("visible");
    const rect = profileMenu.getBoundingClientRect();
    if (rect.right > window.innerWidth) profileMenu.style.left = Math.max(MENU_EDGE_PADDING, window.innerWidth - rect.width - MENU_EDGE_PADDING) + "px";
    if (rect.bottom > window.innerHeight) profileMenu.style.top = Math.max(MENU_EDGE_PADDING, window.innerHeight - rect.height - MENU_EDGE_PADDING) + "px";
  }

  function hideProfileMenu() {
    profileMenu.classList.remove("visible");
  }

  // ==================== Site Tab Colours ====================
  // A coloured stripe on tabs whose page belongs to a site plugin (see site-colors.js).
  // The plugin suggests a colour (manifest "site.color"); Settings can change it.

  const siteDefaultColors = new Map(); // site plugin id → manifest colour
  window.backupAPI.getPluginInfo().then(function (info) {
    (info || []).forEach(function (p) {
      if (p && p.site && p.site.color) siteDefaultColors.set(p.id, p.site.color);
    });
    refreshTabSiteColors();
  }).catch(function (e) { console.warn("[SiteColors] Plugin info unavailable:", e); });

  function applyTabSiteColor(tab) {
    const site = siteForWebview(tab.webview);
    const color = site ? window.SiteColors.colorForSite(site.id, siteDefaultColors.get(site.id), appSettings) : "";
    if ((tab.tabEl.dataset.siteColor || "") === color) return;
    if (color) {
      tab.tabEl.dataset.siteColor = color;
      tab.tabEl.style.setProperty("--site-color", color);
      tab.tabEl.classList.add("tab-site-colored");
    } else {
      delete tab.tabEl.dataset.siteColor;
      tab.tabEl.style.removeProperty("--site-color");
      tab.tabEl.classList.remove("tab-site-colored");
    }
  }

  function refreshTabSiteColors() {
    tabs.forEach(applyTabSiteColor);
  }

  // ==================== Unread Tab Badges ====================
  // A dot on a background tab whose page changed on its own (see unread-tabs.js).

  function unreadBadgesEnabled() {
    return appSettings.unreadTabBadges !== false;
  }

  function setTabUnread(tab, unread) {
    unread = !!unread;
    if (!unread) window.UnreadTabs.viewed(tab.unread);
    else tab.unread.unread = true;
    if (tab.tabEl.classList.contains("tab-unread") === unread) return;
    tab.tabEl.classList.toggle("tab-unread", unread);
    if (tabs.indexOf(tab) !== -1) _busEmit("tab:updated", describeTab(tab));
  }

  // Records a title or favicon change and badges the tab if it's in the background.
  function noteTabChange(tab, key, value) {
    const isActive = tab.id === activeTabId;
    const madeUnread = window.UnreadTabs.changed(tab.unread, key, value, isActive, Date.now());
    if (madeUnread && unreadBadgesEnabled()) setTabUnread(tab, true);
    else if (madeUnread) tab.unread.unread = false;
  }

  // ==================== Download Manager ====================

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.min(Math.floor(Math.log2(bytes) / 10), units.length - 1);
    return (bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0) + " " + units[i];
  }

  function renderDownloadItem(dl) {
    function escAttr(s) {
      return String(s == null ? "" : s)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }
    function escText(s) {
      return String(s == null ? "" : s)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }

    const pct =
      dl.totalBytes > 0 ? Math.round((dl.receivedBytes / dl.totalBytes) * 100) : 0;
    const isComplete = dl.state === "completed";
    const isFailed = dl.state === "interrupted" || dl.state === "cancelled";
    const inProgress = dl.state === "progressing";

    const stateLabel = isComplete
      ? "Complete"
      : isFailed
        ? escText(dl.state.charAt(0).toUpperCase() + dl.state.slice(1))
        : pct + "%";

    const progressBar = inProgress
      ? `<div class="dl-progress-track"><div class="dl-progress-fill" style="width:${pct}%"></div></div>`
      : "";

    const sizeInfo =
      dl.totalBytes > 0
        ? isComplete
          ? formatBytes(dl.totalBytes)
          : formatBytes(dl.receivedBytes) + " / " + formatBytes(dl.totalBytes)
        : "";

    const safePath = escAttr(dl.savePath);
    const safeFilename = escText(dl.filename);
    const safeTitle = escAttr(dl.savePath || dl.filename);

    return `<div class="dl-item" data-dl-id="${escAttr(dl.id)}">
      <div class="dl-item-name" title="${safeTitle}">${safeFilename}</div>
      <div class="dl-item-meta">
        <span class="dl-state ${isComplete ? "dl-complete" : isFailed ? "dl-failed" : "dl-active"}">${stateLabel}</span>
        ${sizeInfo ? `<span class="dl-size">${sizeInfo}</span>` : ""}
      </div>
      ${progressBar}
      <div class="dl-item-actions">
        ${isComplete ? `<button class="btn btn-small dl-btn-open" data-path="${safePath}">Open File</button>` : ""}
        ${isComplete ? `<button class="btn btn-small dl-btn-folder" data-path="${safePath}">Open Folder</button>` : ""}
      </div>
    </div>`;
  }

  async function openDownloadsPanel() {
    const items = await window.backupAPI.getDownloads();
    if (items.length === 0) {
      downloadsList.innerHTML = '<div class="downloads-empty">No downloads yet</div>';
    } else {
      downloadsList.innerHTML = items.map(renderDownloadItem).join("");
    }
    // Align the panel's right edge with the button's right edge so it opens leftward
    const btnRect = btnDownloads.getBoundingClientRect();
    downloadsPanel.style.top = (btnRect.bottom + 4) + "px";
    downloadsPanel.style.right = (window.innerWidth - btnRect.right) + "px";

    downloadsPanel.classList.add("visible");
    newCompletedCount = 0;
    updateDownloadBadge();
  }

  function closeDownloadsPanel() {
    downloadsPanel.classList.remove("visible");
  }

  function updateDownloadBadge() {
    btnDownloads.setAttribute("data-badge", newCompletedCount > 0 ? String(newCompletedCount) : "");
  }

  btnDownloads.addEventListener("click", () => {
    if (downloadsPanel.classList.contains("visible")) {
      closeDownloadsPanel();
    } else {
      openDownloadsPanel();
    }
  });

  btnCloseDownloads.addEventListener("click", closeDownloadsPanel);

  btnClearDownloads.addEventListener("click", async () => {
    await window.backupAPI.clearDownloads();
    downloadsList.innerHTML = '<div class="downloads-empty">No downloads yet</div>';
    newCompletedCount = 0;
    downloadSeenStates.clear();
    updateDownloadBadge();
  });

  downloadsList.addEventListener("click", function (e) {
    const openBtn = e.target.closest(".dl-btn-open");
    const folderBtn = e.target.closest(".dl-btn-folder");
    if (openBtn) window.backupAPI.openDownloadFile(openBtn.dataset.path);
    if (folderBtn) window.backupAPI.showDownloadFolder(folderBtn.dataset.path);
  });

  window.backupAPI.onDownloadUpdate(function (dl) {
    const prev = downloadSeenStates.get(dl.id);
    downloadSeenStates.set(dl.id, dl.state);

    if (dl.state === "completed" && prev !== "completed" && !downloadsPanel.classList.contains("visible")) {
      newCompletedCount++;
      updateDownloadBadge();
    }

    if (!downloadsPanel.classList.contains("visible")) return;
    const existing = downloadsList.querySelector(`[data-dl-id="${CSS.escape(String(dl.id))}"]`);
    const html = renderDownloadItem(dl);
    if (existing) {
      existing.outerHTML = html;
    } else {
      downloadsList.insertAdjacentHTML("afterbegin", html);
      const empty = downloadsList.querySelector(".downloads-empty");
      if (empty) empty.remove();
    }
  });

  // ==================== Notifications ====================
  // Notification shape: { id, type, title, desc, action?: { label, kind, url? } }
  //   action.kind: "open-url" | "callback" (plugin notifications, via pluginAPI.ui.notify)
  //                | "download-update" | "install-update" | "open-store" (app updates)
  //   type === "update" also has a `version` field for "don't remind me" persistence,
  //   and `ready: true` once the update is downloaded (no "don't remind me" then,
  //   since it installs when the app closes anyway)

  const pendingNotifications = [];
  let notifNextId = 1;
  // Dismissed ones can be seen again until MSP++ closes (dismissed-notifications.js).
  const dismissedNotifications = window.DismissedNotifications.create();
  let notificationsView = "active"; // or "dismissed"

  // Returns true when the entry was added (false: one of its type is listed).
  // The app's own notices pass their sound type, "app:..."; plugin notices are
  // sounded by ui.notify.
  function addUniqueNotification(notif, soundType) {
    if (pendingNotifications.some((n) => n.type === notif.type)) return false;
    pendingNotifications.push(notif);
    // A new app notice replaces a dismissed one of its kind, whose button may be
    // out of date. Each plugin notice is its own message, so those stay.
    if (!notif.type.startsWith("plugin:")) dismissedNotifications.dropType(notif.type);
    // Keeps Put back hidden for the kind that just arrived.
    if (notificationsView === "dismissed") renderNotifications();
    updateNotificationsBadge();
    if (notif.type === "update") openNotificationsPanel();
    if (soundType) notifier.notify(soundType);
    return true;
  }

  // Sounds wait for the saved settings, so one that is turned off never plays
  // during startup.
  let markSettingsLoaded;
  const settingsLoaded = new Promise(function (resolve) { markSettingsLoaded = resolve; });
  const soundPlayer = window.SoundPlayer.createPlayer({
    readSound: function (id) { return window.backupAPI.readSound(id); },
    getVolume: function () { return appSettings.notificationSoundVolume; },
  });
  const notifier = window.SoundPlayer.createNotifier({
    player: soundPlayer,
    getSettings: function () { return settingsLoaded.then(function () { return appSettings; }); },
    getPluginInfo: function () { return window.backupAPI.getPluginInfo(); },
    listSounds: function () { return window.backupAPI.listSounds(); },
  });
  window.backupAPI.onSoundsChanged(function () { soundPlayer.clearCache(); });

  function updateNotificationsBadge() {
    const count = pendingNotifications.length;
    btnNotifications.setAttribute("data-badge", count > 0 ? String(count) : "");
  }

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function isPending(type) {
    return pendingNotifications.some((n) => n.type === type);
  }

  // The time alone for today, with the date for older ones (the app can sit in
  // the tray for days).
  function dismissedTime(at) {
    const when = new Date(at);
    const time = when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (when.toDateString() === new Date().toDateString()) return time;
    return when.toLocaleDateString([], { month: "short", day: "numeric" }) + ", " + time;
  }

  function notificationHtml(n, buttons, meta) {
    const actionBtn = n.action
      ? `<button class="btn btn-small btn-primary notif-btn-open" data-notif-id="${n.id}">${esc(n.action.label)}</button>`
      : "";
    return `<div class="notif-item" data-notif-id="${n.id}">
  <div class="notif-icon">&#128276;</div>
  <div class="notif-body">
    <div class="notif-title">${esc(n.title)}</div>
    <div class="notif-desc">${esc(n.desc)}</div>
    ${meta ? `<div class="notif-time">${esc(meta)}</div>` : ""}
    <div class="notif-actions">
      ${actionBtn}
      ${buttons}
    </div>
  </div>
</div>`;
  }

  function activeNotificationHtml(n) {
    const remindable = n.type === "update" && !n.ready;
    const dismissLabel = remindable ? "Don't remind me" : n.type === "update" ? "Later" : "Dismiss";
    const hideBtn = remindable
      ? `<button class="btn btn-small notif-btn-hide" data-notif-id="${n.id}">Hide for now</button>`
      : "";
    return notificationHtml(n, `${hideBtn}
      <button class="btn btn-small notif-btn-dismiss" data-notif-id="${n.id}">${esc(dismissLabel)}</button>`);
  }

  function dismissedNotificationHtml(entry) {
    const n = entry.notif;
    const putBack = isPending(n.type)
      ? ""
      : `<button class="btn btn-small notif-btn-restore" data-notif-id="${n.id}">Put back</button>`;
    return notificationHtml(n, putBack, "Dismissed " + dismissedTime(entry.at));
  }

  // Draws whichever view is current. Never switches it.
  function renderNotifications() {
    const dismissed = notificationsView === "dismissed";
    const items = dismissed
      ? dismissedNotifications.list().map(dismissedNotificationHtml)
      : pendingNotifications.map(activeNotificationHtml);
    const dismissedCount = dismissedNotifications.size();

    notificationsTitle.textContent = dismissed ? "Dismissed" : "Notifications";
    btnViewDismissed.textContent = `View dismissed (${dismissedCount})`;
    btnViewDismissed.hidden = dismissed || dismissedCount === 0;
    btnDismissAllNotifications.hidden = dismissed || pendingNotifications.length === 0;
    btnBackNotifications.hidden = !dismissed;
    btnClearDismissed.hidden = !dismissed || dismissedCount === 0;
    notificationsFooter.hidden = !dismissed && pendingNotifications.length === 0 && dismissedCount === 0;

    notificationsList.innerHTML = items.length
      ? items.join("")
      : `<div class="downloads-empty">${dismissed ? "No dismissed notifications" : "No notifications"}</div>`;
  }

  function showNotificationsView(view) {
    notificationsView = view;
    renderNotifications();
    notificationsList.scrollTop = 0;
  }

  btnViewDismissed.addEventListener("click", () => showNotificationsView("dismissed"));
  btnBackNotifications.addEventListener("click", () => showNotificationsView("active"));
  btnClearDismissed.addEventListener("click", () => {
    dismissedNotifications.clear();
    renderNotifications();
  });

  function openNotificationsPanel() {
    // Some notices open the panel on their own: don't pull the user out of the
    // dismissed list when it is already showing.
    if (!notificationsPanel.classList.contains("visible")) notificationsView = "active";
    renderNotifications();
    const btnRect = btnNotifications.getBoundingClientRect();
    notificationsPanel.style.top = btnRect.bottom + 4 + "px";
    notificationsPanel.style.right = window.innerWidth - btnRect.right + "px";
    notificationsPanel.classList.add("visible");
    updateNotificationsBadge();
  }

  function closeNotificationsPanel() {
    notificationsPanel.classList.remove("visible");
  }

  btnNotifications.addEventListener("click", () => {
    if (notificationsPanel.classList.contains("visible")) {
      closeNotificationsPanel();
    } else {
      openNotificationsPanel();
    }
  });

  btnCloseNotifications.addEventListener("click", closeNotificationsPanel);

  notificationsList.addEventListener("click", function (e) {
    const openBtn = e.target.closest(".notif-btn-open");
    const hideBtn = e.target.closest(".notif-btn-hide");
    const dismissBtn = e.target.closest(".notif-btn-dismiss");
    const restoreBtn = e.target.closest(".notif-btn-restore");

    if (openBtn) {
      const id = parseInt(openBtn.dataset.notifId, 10);
      const notif = pendingNotifications.find((n) => n.id === id) || dismissedNotifications.find(id);
      if (notif?.action?.kind === "open-url" && notif.action.url) {
        window.backupAPI.openInBrowser(notif.action.url);
      } else if (notif?.action?.kind === "callback" && typeof notif.action.onClick === "function") {
        try { notif.action.onClick(); } catch (err) { console.error("[Notifications] Action failed:", err); }
      } else if (notif?.action?.kind === "download-update") {
        // Asking for it undoes "Don't remind me", so a failed download is listed again.
        forgetDontRemind(notif);
        removeUpdateNotification();
        window.backupAPI.downloadAppUpdate().catch(() => {});
      } else if (notif?.action?.kind === "install-update") {
        window.backupAPI.installAppUpdate().catch(() => {});
      } else if (notif?.action?.kind === "open-store") {
        // In the Store app a manual check opens MSP++'s Store page.
        window.backupAPI.checkForUpdates().then((st) => {
          if (!st || st.state !== "error") return;
          notif.desc = `Couldn't open the Microsoft Store: ${st.error || "unknown error"}`;
          renderNotifications();
        }).catch(() => {});
      }
    }

    if (hideBtn) {
      const id = parseInt(hideBtn.dataset.notifId, 10);
      const idx = pendingNotifications.findIndex((n) => n.id === id);
      if (idx !== -1) {
        dismissedNotifications.add(pendingNotifications[idx], Date.now());
        pendingNotifications.splice(idx, 1);
      }
      renderNotifications();
      updateNotificationsBadge();
    }

    if (dismissBtn) {
      const id = parseInt(dismissBtn.dataset.notifId, 10);
      dismissNotification(pendingNotifications.find((n) => n.id === id));
      renderNotifications();
      updateNotificationsBadge();
    }

    if (restoreBtn) {
      restoreNotification(parseInt(restoreBtn.dataset.notifId, 10));
      renderNotifications();
      updateNotificationsBadge();
    }
  });

  // Back into the bell without a sound, forgetting what dismissing it remembered.
  // The caller re-renders.
  function restoreNotification(id) {
    const found = dismissedNotifications.find(id);
    if (!found || isPending(found.type)) return;
    const notif = dismissedNotifications.take(id);
    if (notif.type === "plugin-updates" && dismissedPluginUpdates === notif.key) dismissedPluginUpdates = "";
    forgetDontRemind(notif);
    pendingNotifications.push(notif);
  }

  // Turns reminders for an update notice's version back on.
  function forgetDontRemind(notif) {
    if (notif.type !== "update" || appSettings.dismissedReleaseVersion !== notif.version) return;
    appSettings.dismissedReleaseVersion = "";
    window.backupAPI.saveSettings({ dismissedReleaseVersion: "" });
  }

  // Remembers what the notification needs remembered, then removes it. The
  // caller re-renders.
  function dismissNotification(notif) {
    if (!notif) return;
    if (notif.type === "plugin-updates") dismissedPluginUpdates = notif.key;
    if (notif.type.startsWith("stage-dropped:")) rememberStageDropped(notif);
    if (notif.type === "update" && !notif.ready) {
      appSettings.dismissedReleaseVersion = notif.version;
      window.backupAPI.saveSettings({ dismissedReleaseVersion: notif.version });
    }
    const idx = pendingNotifications.indexOf(notif);
    if (idx === -1) return;
    pendingNotifications.splice(idx, 1);
    dismissedNotifications.add(notif, Date.now());
  }

  btnDismissAllNotifications.addEventListener("click", function () {
    pendingNotifications.slice().forEach(dismissNotification);
    renderNotifications();
    updateNotificationsBadge();
  });

  // ==================== App Updates ====================
  // main.js (updater.js) checks for updates on startup and every few hours and
  // sends its status here. The installed Windows build downloads and installs
  // updates itself; the Store app asks the Store and links to its Store page;
  // other builds only get a link to the release.

  function removeUpdateNotification() {
    dismissedNotifications.dropType("update");
    const idx = pendingNotifications.findIndex((n) => n.type === "update");
    if (idx !== -1) pendingNotifications.splice(idx, 1);
    renderNotifications();
    updateNotificationsBadge();
  }

  const NOTIFY_ONLY_HINTS = {
    portable: "This portable copy can't update itself: download the new version from the release page.",
    mac: "Download the new .dmg from the release page and drag it to Applications.",
  };

  // The Store only says whether there is a newer version, not its number, so
  // "Don't remind me" lasts until the installed version changes.
  // "Hide for now" then the next check lists an update again: sound it once.
  const soundedAppUpdates = new Set();
  function updateSoundType(key) {
    if (soundedAppUpdates.has(key)) return null;
    soundedAppUpdates.add(key);
    return "app:update";
  }

  function showStoreUpdateStatus(st) {
    if (st.state === "none") removeUpdateNotification();
    if (st.state !== "available") return;
    const version = "store:" + st.currentVersion;
    if (appSettings.dismissedReleaseVersion === version) return;
    addUniqueNotification({
      id: notifNextId++,
      type: "update",
      version,
      title: "Update Available",
      desc: `A new version is available in the Microsoft Store. You have v${st.currentVersion}.`,
      action: { label: "Open Microsoft Store", kind: "open-store" },
    }, updateSoundType(version));
  }

  function showUpdateStatus(st) {
    if (st && st.mode === "store") return showStoreUpdateStatus(st);
    if (!st || !st.version) return;
    if (st.state === "downloaded") {
      const existing = pendingNotifications.find((n) => n.type === "update");
      if (existing && existing.ready && existing.version === st.version) return;
      removeUpdateNotification();
      addUniqueNotification({
        id: notifNextId++,
        type: "update",
        version: st.version,
        ready: true,
        title: `Update Ready: v${st.version}`,
        desc: `MSP++ v${st.version} has been downloaded. Restart now to install it, or it installs the next time you close MSP++.`,
        action: { label: "Restart to Update", kind: "install-update" },
      }, updateSoundType("ready:" + st.version));
      return;
    }
    if (st.state !== "available") return;
    if (appSettings.dismissedReleaseVersion === st.version) return;
    if (pendingNotifications.some((n) => n.type === "update" && n.version === st.version)) return;
    removeUpdateNotification();
    const notif = {
      id: notifNextId++,
      type: "update",
      version: st.version,
      title: `Update Available: v${st.version}`,
    };
    if (st.mode === "auto") {
      notif.desc = `A newer version is available. You are running v${st.currentVersion}. Download it now and restart when it's ready.`;
      notif.action = { label: "Download Update", kind: "download-update" };
    } else {
      const hint = NOTIFY_ONLY_HINTS[st.reason];
      notif.desc = `A newer version is available. You are running v${st.currentVersion}.` + (hint ? " " + hint : "");
      notif.action = { label: "View Release", kind: "open-url", url: st.releaseUrl };
    }
    addUniqueNotification(notif, updateSoundType(st.version));
  }

  window.backupAPI.onAppUpdateStatus(showUpdateStatus);

  // ==================== Plugin Updates ====================
  // main.js checks the plugin directory (plugin-directory.js) after startup and
  // once a day. Updates for installed plugins show up here until installed.

  let dismissedPluginUpdates = "";
  const soundedPluginUpdates = new Set(); // "id@version"

  let movedSounded = false;

  function showMovedPlugins(state) {
    const moved = state && Array.isArray(state.moved) ? state.moved : [];
    const idx = pendingNotifications.findIndex((n) => n.type === "plugins-moved");
    if (moved.length === 0) {
      dismissedNotifications.dropType("plugins-moved");
      if (idx !== -1) pendingNotifications.splice(idx, 1);
      renderNotifications();
      updateNotificationsBadge();
      return;
    }
    if (idx !== -1) return;
    // Dismissed and listed again by a later check: don't sound it twice.
    const soundType = movedSounded ? null : "app:plugins";
    movedSounded = true;
    const used = moved.filter((m) => m.used).map((m) => m.name);
    addUniqueNotification({
      id: notifNextId++,
      type: "plugins-moved",
      title: "Some plugins moved to the plugin directory",
      desc: (used.length
        ? `You were using ${used.join(", ")}. `
        : "") + "Plugins that used to come with MSP++ now install from Settings > Plugins > Browse. Choose which ones to reinstall; your settings and data are kept.",
      action: {
        label: "Choose Plugins",
        kind: "callback",
        onClick: () => window.backupAPI.openSettingsWindow({ panel: "browse" }),
      },
    }, soundType);
    openNotificationsPanel();
  }

  // ==================== Deprecated plugins ====================
  // A reminder, at most once a week per plugin, for each installed plugin whose
  // version is marked deprecated (plugin-stages.js), pointing to Settings >
  // Plugins, where it has a Switch button for its replacement.
  const DEPRECATED_REMIND_MS = 7 * 24 * 60 * 60 * 1000;

  function deprecatedReminderDue(id, now) {
    let last = 0;
    try { last = Number(localStorage.getItem("msp:deprecated-reminded:" + id)) || 0; } catch { /* remind */ }
    return !(last > 0 && last <= now && now - last < DEPRECATED_REMIND_MS);
  }

  function remindDeprecatedPlugins() {
    Promise.all([
      window.backupAPI.getPluginInfo(),
      window.backupAPI.getPluginDirectory().catch(() => null),
    ]).then(([info, dir]) => {
      const list = Array.isArray(info) ? info : [];
      const pendingRemove = dir && dir.pending ? dir.pending.remove : [];
      const nameOf = (id) => {
        const p = list.find((x) => x.id === id) || (dir && Array.isArray(dir.plugins) ? dir.plugins.find((x) => x.id === id) : null);
        return p ? p.name || id : id;
      };
      const now = Date.now();
      for (const p of list) {
        if (!p.deprecated || !p.enabled || pendingRemove.includes(p.id) || !deprecatedReminderDue(p.id, now)) continue;
        try { localStorage.setItem("msp:deprecated-reminded:" + p.id, String(now)); } catch { /* reminded next start */ }
        const name = p.name || p.id;
        addUniqueNotification({
          id: notifNextId++,
          type: "deprecated-plugin:" + p.id,
          title: `${name} is no longer supported`,
          desc: p.replacedBy
            ? `${nameOf(p.replacedBy)} replaces it. Open Settings > Plugins and click Switch to ${nameOf(p.replacedBy)}.`
            : `It won't get more updates. You can remove it in Settings > Plugins.`,
          action: {
            label: "Open Plugins",
            kind: "callback",
            onClick: () => window.backupAPI.openSettingsWindow({ panel: "plugins" }),
          },
        }, "app:plugins");
      }
      renderNotifications();
      updateNotificationsBadge();
    }).catch((err) => console.error("[Plugins] Deprecated plugin check failed:", err));
  }

  // " (Beta)" for an update below stable, so people know what they're getting.
  function stageSuffix(stage) {
    const Stages = window.PluginStages;
    if (!Stages || Stages.isStable(stage)) return "";
    return ` (${Stages.info(stage).label})`;
  }

  // A plugin whose new version is at a less finished stage than the copy the
  // user has, and below their update stage (plugin-directory.js stageDropped):
  // said once per plugin and version, so updates don't just stop. It counts as
  // said once dismissed or acted on, so one nobody saw comes back.
  function rememberStageDropped(notif) {
    try { localStorage.setItem("msp:" + notif.type, notif.key); } catch { /* told again next start */ }
  }

  function showStageDropped(state) {
    const dropped = state && Array.isArray(state.stageDropped) ? state.stageDropped : [];
    const current = new Map(dropped.map((p) => ["stage-dropped:" + p.id, p]));
    // Drop notices that no longer hold (updated, pinned, a newer version),
    // dismissed ones too, so they can't be put back.
    const stale = (n) => n.type.startsWith("stage-dropped:") &&
      (!current.has(n.type) || current.get(n.type).version !== n.key);
    let changed = false;
    for (let i = pendingNotifications.length - 1; i >= 0; i--) {
      if (!stale(pendingNotifications[i])) continue;
      pendingNotifications.splice(i, 1);
      changed = true;
    }
    for (const entry of dismissedNotifications.list()) {
      if (!stale(entry.notif)) continue;
      dismissedNotifications.dropType(entry.notif.type);
      changed = true;
    }
    for (const p of dropped) {
      const type = "stage-dropped:" + p.id;
      try { if (localStorage.getItem("msp:" + type) === p.version) continue; } catch { /* tell them */ }
      const stage = window.PluginStages.info(p.stage).label;
      const notif = {
        id: notifNextId++,
        type,
        key: p.version,
        title: `${p.name} v${p.version} is now ${stage}`,
        desc: `${p.name} v${p.version} is now ${stage}, so it isn't installed automatically.`,
      };
      notif.action = {
        label: "Open Plugins",
        kind: "callback",
        onClick: () => {
          rememberStageDropped(notif);
          window.backupAPI.openSettingsWindow({ panel: "browse" });
        },
      };
      if (addUniqueNotification(notif, "app:plugins")) changed = true;
    }
    // Here, because showPluginDirectoryStatus can return before it draws.
    if (changed) {
      renderNotifications();
      updateNotificationsBadge();
    }
  }

  // The first 140 characters of an update's change note, for its notification.
  function changeNote(changelog) {
    if (!changelog) return "";
    return " " + (changelog.length > 140 ? changelog.slice(0, 139).trimEnd() + "…" : changelog);
  }

  function showPluginDirectoryStatus(state) {
    showMovedPlugins(state);
    showStageDropped(state);
    const official = state && Array.isArray(state.updates) ? state.updates : [];
    // Updates from other developers' repositories are named with the repository.
    const updates = official.concat(state && Array.isArray(state.repositoryUpdates) ? state.repositoryUpdates : []);
    const from = (u) => (u.repository ? ` from ${u.repository}` : "");
    const key = updates.map((u) => u.id + "@" + u.version).sort().join(",");
    // A dismissed notice for a different set of updates is out of date.
    if (dismissedNotifications.list().some((e) => e.notif.type === "plugin-updates" && e.notif.key !== key)) {
      dismissedNotifications.dropType("plugin-updates");
      renderNotifications();
    }
    const idx = pendingNotifications.findIndex((n) => n.type === "plugin-updates");
    if (idx !== -1) {
      if (pendingNotifications[idx].key === key) return;
      pendingNotifications.splice(idx, 1);
    }
    if (key && key !== dismissedPluginUpdates) {
      // Installing one of several shortens the list: only something new sounds.
      const found = updates.map((u) => u.id + "@" + u.version);
      const soundType = found.some((u) => !soundedPluginUpdates.has(u)) ? "app:plugins" : null;
      found.forEach((u) => soundedPluginUpdates.add(u));
      const names = updates.map((u) => u.name);
      addUniqueNotification({
        id: notifNextId++,
        type: "plugin-updates",
        key,
        title: updates.length === 1 ? `Plugin Update: ${names[0]} v${updates[0].version}${stageSuffix(updates[0].stage)}` : `${updates.length} Plugin Updates`,
        desc: updates.length === 1
          ? `A newer version of ${names[0]} is in ${updates[0].repository || "the plugin directory"}.${changeNote(updates[0].changelog)}`
          : `New versions of ${updates.map((u) => u.name + stageSuffix(u.stage) + from(u)).join(", ")} are available.`,
        action: {
          label: "Open Plugins",
          kind: "callback",
          onClick: () => {
            dismissedPluginUpdates = key;
            window.backupAPI.openSettingsWindow({ panel: "browse" });
          },
        },
      }, soundType);
    }
    renderNotifications();
    updateNotificationsBadge();
  }

  // After two failed starts, other developers' plugins sit this one out.
  function showSkippedPlugins(plugins) {
    const names = (Array.isArray(plugins) ? plugins : []).filter((p) => p.skipped).map((p) => p.name);
    if (!names.length) return;
    addUniqueNotification({
      id: notifNextId++,
      type: "plugins-skipped",
      key: names.join(","),
      title: "Some Plugins Weren't Started",
      desc: `MSP++ didn't start properly twice in a row, so ${names.join(", ")} ${names.length === 1 ? "was" : "were"} ` +
        "skipped this time. They'll start again next time unless you turn them off or remove them.",
      action: {
        label: "Installed Plugins",
        kind: "callback",
        onClick: () => window.backupAPI.openSettingsWindow({ panel: "plugins" }),
      },
    }, "app:plugins");
    renderNotifications();
    updateNotificationsBadge();
  }

  window.backupAPI.getPluginInfo().then(showSkippedPlugins);
  window.backupAPI.onPluginDirectoryStatus(showPluginDirectoryStatus);
  // Moved plugins are known right after startup, before the first directory check.
  setTimeout(() => {
    window.backupAPI.getPluginDirectory().then(showPluginDirectoryStatus).catch(() => {});
  }, 3000);

  // ==================== Side Panel Host ====================
  //
  // The side panel holds one tab per plugin view (pluginAPI.ui.addSidePanelTab).
  // It is shown when the "Side Panel" setting is on and at least one tab exists.
  //
  // Split view: right-clicking a tab offers "Move Tab to Bottom" (or "to Top").
  // While any tab is in the bottom half, the panel shows two halves, each with
  // its own tab strip and selected tab, and a bar between them that drags to
  // share out the height. Placement, each half's selected tab and the split are
  // saved (sidePanelPanes, sidePanelActive, sidePanelSplits, sidePanelWidths;
  // see panel-layout.js and side-panel-split.js).

  const SidePanelSplit = window.SidePanelSplit;
  const sidePanelTabs = []; // { id, order, button, view, pane, onShow: Set, onHide: Set }, in display order
  const SIDE_PANEL_TAB_ID = /^[a-z0-9][a-z0-9_-]{0,62}$/;
  // Two side panels ("docks"): main (on sidePanelSide) and second (on the other
  // side), each with a top and a bottom half, so four panes. See panel-layout.js.
  const PanelLayout = window.PanelLayout;
  function makeDock(name) {
    const second = name === "second";
    const sfx = second ? "-second" : "";
    const el = document.getElementById("side-panel" + sfx);
    const dock = {
      name: name,
      el: el,
      handle: document.getElementById("resize-handle" + sfx),
      toggle: document.getElementById("btn-toggle-panel" + sfx),
      splitHandle: document.getElementById("side-panel" + sfx + "-split-handle"),
      topEl: document.getElementById("side-panel" + sfx + "-top"),
      bottomEl: document.getElementById("side-panel" + sfx + "-bottom"),
    };
    ["top", "bottom"].forEach(function (half) {
      const b = half === "bottom" ? "-bottom" : "";
      const id = "side-panel" + sfx;
      const tabsSuffix = half === "bottom" ? "-tabs-bottom" : "-tabs";
      dock[half] = {
        id: PanelLayout.paneId(name, half),
        dock: dock,
        half: half,
        header: document.getElementById(half === "bottom" ? "panel-header-bottom" + sfx : "panel-header" + sfx),
        tabsEl: document.getElementById(id + tabsSuffix),
        body: document.getElementById(id + (half === "bottom" ? "-body-bottom" : "-body")),
        scrollLeft: document.getElementById(id + b + "-scroll-left"),
        scrollRight: document.getElementById(id + b + "-scroll-right"),
        active: null,
      };
    });
    return dock;
  }
  const docks = { main: makeDock("main"), second: makeDock("second") };
  const DOCK_LIST = [docks.main, docks.second];
  const sidePanes = {};
  DOCK_LIST.forEach(function (dock) {
    sidePanes[dock.top.id] = dock.top;
    sidePanes[dock.bottom.id] = dock.bottom;
  });
  const SIDE_PANE_LIST = [docks.main.top, docks.main.bottom, docks.second.top, docks.second.bottom];
  // Whether the window is wide enough for the second panel; when it isn't, its
  // tabs show in the main panel (the saved layout is not changed).
  let secondDockFits = true;
  function measureSecondDockFits() {
    const width = document.getElementById("app-container").clientWidth;
    return width <= 0 || PanelLayout.secondDockFits(width, appSettings.sidePanelWidths);
  }
  // The side of the window a panel is on: the main one follows sidePanelSide.
  function dockSide(dock) {
    const side = PanelLayout.sideOf(appSettings);
    return dock.name === "main" ? side : PanelLayout.otherSide(side);
  }
  function dockHasTabs(dock) {
    return sidePanelTabs.some(function (t) { return t.pane && t.pane.dock === dock; });
  }
  let visibleSidePanelTabs = new Set(); // tabs whose view is showing in any pane
  let resizingDock = null; // the panel whose edge is being dragged
  let splitDragging = null; // the panel whose halves divider is being dragged
  // Puts the main side panel on the left or right of the window (sidePanelSide);
  // the second one is on the other side.
  function applySidePanelSide() {
    document.getElementById("app-container").classList.toggle("panel-left", PanelLayout.sideOf(appSettings) === "left");
    updateSidePanelVisibility();
  }

  function toggleSidePanelSide() {
    const side = PanelLayout.otherSide(PanelLayout.sideOf(appSettings));
    appSettings.sidePanelSide = side;
    applySidePanelSide();
    window.backupAPI.saveSettings({ sidePanelSide: side });
  }

  // The saved width of each panel (the default width when none is saved).
  function applySidePanelWidths() {
    const widths = appSettings.sidePanelWidths || {};
    DOCK_LIST.forEach(function (dock) {
      if (resizingDock === dock) return;
      dock.el.style.width = widths[dock.name] ? PanelLayout.widthOf(widths, dock.name) + "px" : "";
    });
  }

  function updateSidePanelVisibility() {
    const enabled = appSettings.sidePanelEnabled !== false && sidePanelTabs.length > 0;
    let expandSide = null;
    DOCK_LIST.forEach(function (dock) {
      const show = enabled && dockHasTabs(dock);
      const side = dockSide(dock);
      dock.el.classList.toggle("edge-right", side === "right");
      dock.el.classList.toggle("edge-left", side === "left");
      dock.el.style.display = show ? "" : "none";
      dock.el.classList.toggle("collapsed", show && panelCollapsed);
      // Customize Layout shows both panels, unless the panel is off or the window too narrow.
      dock.el.classList.toggle("layout-hidden", appSettings.sidePanelEnabled === false || (dock.name === "second" && !secondDockFits));
      dock.handle.style.display = show && !panelCollapsed ? "" : "none";
      if (show && expandSide === null) expandSide = side;
    });
    btnExpand.classList.toggle("visible", enabled && panelCollapsed);
    if (expandSide) {
      btnExpand.classList.toggle("left", expandSide === "left");
      const arrow = btnExpand.querySelector(".expand-arrow");
      if (arrow) arrow.textContent = expandSide === "left" ? "\u25C0" : "\u25B6";
    }
  }

  function findSidePanelTab(id) {
    return sidePanelTabs.find(function (t) { return t.id === id; }) || null;
  }

  // Puts nodes into parent in this order, moving only the ones out of place
  // (moving a node resets its scroll position, so untouched views keep theirs).
  function placeChildrenInOrder(parent, nodes) {
    nodes.forEach(function (node, i) {
      const at = parent.children[i];
      if (at !== node) parent.insertBefore(node, at || null);
    });
  }

  function fireSidePanelTabCallbacks(tab, which) {
    tab[which].forEach(function (fn) { try { fn(); } catch (e) { console.error("[SidePanel]", e); } });
  }

  // Lays the tabs out in the four panes from the saved settings, picks each pane's
  // selected tab, and tells plugins whose views appeared or went away.
  function layoutSidePanel() {
    secondDockFits = measureSecondDockFits();
    const placed = PanelLayout.placeTabs(
      PanelLayout.applySavedOrder(sidePanelTabs.map(function (t) { return t.id; }), appSettings.sidePanelTabOrder),
      appSettings.sidePanelPanes,
      { secondFits: secondDockFits }
    );
    const activeMap = appSettings.sidePanelActive || {};
    const nowVisible = new Set();
    SIDE_PANE_LIST.forEach(function (pane) {
      const list = placed[pane.id].map(findSidePanelTab);
      list.forEach(function (t) { t.pane = pane; });
      placeChildrenInOrder(pane.tabsEl, list.map(function (t) { return t.button; }));
      placeChildrenInOrder(pane.body, list.map(function (t) { return t.view; }));
      pane.active = findSidePanelTab(SidePanelSplit.chooseActive(placed[pane.id], activeMap[pane.id]));
      list.forEach(function (t) {
        const on = t === pane.active;
        t.button.classList.toggle("active", on);
        t.button.setAttribute("aria-selected", on ? "true" : "false");
        t.button.tabIndex = on ? 0 : -1;
        t.view.classList.toggle("active", on);
      });
      if (pane.active) nowVisible.add(pane.active);
    });
    DOCK_LIST.forEach(function (dock) {
      const split = PanelLayout.splitOf(appSettings.sidePanelSplits, dock.name);
      dock.el.classList.toggle("split", placed[dock.bottom.id].length > 0);
      dock.el.style.setProperty("--side-panel-split", String(split));
      dock.splitHandle.setAttribute("aria-valuenow", String(Math.round(split * 100)));
    });
    updateSidePanelVisibility();
    if (layoutEditor) layoutEditor.wireRegions();

    const before = visibleSidePanelTabs;
    visibleSidePanelTabs = nowVisible;
    before.forEach(function (t) { if (!nowVisible.has(t) && sidePanelTabs.indexOf(t) !== -1) fireSidePanelTabCallbacks(t, "onHide"); });
    nowVisible.forEach(function (t) { if (!before.has(t)) fireSidePanelTabCallbacks(t, "onShow"); });

    SIDE_PANE_LIST.forEach(function (pane) {
      if (pane.active) revealSidePanelTab(pane.active);
      updateSidePanelScrollButtons(pane);
    });
  }

  // Selects a tab in whichever pane it is in, and remembers it for that pane.
  function activateSidePanelTab(id) {
    const tab = findSidePanelTab(id);
    if (!tab) return;
    const pane = tab.pane || docks.main.top;
    const active = Object.assign({}, appSettings.sidePanelActive);
    if (active[pane.id] !== id) {
      active[pane.id] = id;
      appSettings.sidePanelActive = active;
      window.backupAPI.saveSettings({ sidePanelActive: active });
    }
    layoutSidePanel();
  }

  // Moves a tab to a pane ("main-top", "second-bottom", ...) and selects it there.
  function moveSidePanelTab(id, paneId) {
    if (!findSidePanelTab(id) || !PanelLayout.parsePane(paneId)) return;
    const panes = PanelLayout.moveTab(appSettings.sidePanelPanes, id, paneId);
    const active = Object.assign({}, appSettings.sidePanelActive, { [paneId]: id });
    appSettings.sidePanelPanes = panes;
    appSettings.sidePanelActive = active;
    window.backupAPI.saveSettings({ sidePanelPanes: panes, sidePanelActive: active });
    layoutSidePanel();
  }

  // opts: { id, label, icon?, title?, order? } → handle { id, element, activate, isActive, onShow, onHide }
  function addSidePanelTab(opts) {
    const id = opts && String(opts.id || "");
    if (!SIDE_PANEL_TAB_ID.test(id)) throw new Error("addSidePanelTab: invalid id");
    if (findSidePanelTab(id)) throw new Error("addSidePanelTab: duplicate id \"" + id + "\"");

    const button = document.createElement("button");
    button.type = "button";
    button.className = "side-panel-tab";
    button.id = "side-panel-tab-" + id;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", "side-panel-view-" + id);
    button.setAttribute("draggable", "true");
    button.title = opts.title || opts.label || id;
    if (opts.icon) {
      const icon = document.createElement("span");
      icon.className = "side-panel-tab-icon";
      icon.textContent = opts.icon;
      button.appendChild(icon);
    }
    const label = document.createElement("span");
    label.className = "side-panel-tab-label";
    label.textContent = opts.label || id;
    button.appendChild(label);

    const view = document.createElement("div");
    view.className = "side-panel-view";
    view.id = "side-panel-view-" + id;
    view.setAttribute("role", "tabpanel");
    view.setAttribute("aria-labelledby", button.id);

    const tab = {
      id,
      order: typeof opts.order === "number" ? opts.order : 100,
      button,
      view,
      pane: null,
      onShow: new Set(),
      onHide: new Set(),
    };

    // Keep tabs sorted by order, then by the order they were added.
    let index = sidePanelTabs.findIndex(function (t) { return t.order > tab.order; });
    if (index === -1) index = sidePanelTabs.length;
    sidePanelTabs.splice(index, 0, tab);

    button.addEventListener("click", function () { activateSidePanelTab(id); });

    layoutSidePanel();
    updateSidePanelVisibility();

    return Object.freeze({
      id,
      element: view,
      activate: function () {
        activateSidePanelTab(id);
        if (panelCollapsed) togglePanel();
      },
      isActive: function () { return !!tab.pane && tab.pane.active === tab; },
      onShow: function (fn) { if (typeof fn === "function") tab.onShow.add(fn); },
      onHide: function (fn) { if (typeof fn === "function") tab.onHide.add(fn); },
    });
  }

  // Arrow keys move between the tabs of the same half.
  SIDE_PANE_LIST.forEach(function (pane) {
    pane.tabsEl.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const list = Array.from(pane.tabsEl.children).map(function (b) {
        return sidePanelTabs.find(function (t) { return t.button === b; });
      }).filter(Boolean);
      const idx = list.indexOf(pane.active);
      if (idx === -1) return;
      const next = list[(idx + (e.key === "ArrowRight" ? 1 : list.length - 1)) % list.length];
      activateSidePanelTab(next.id);
      next.button.focus();
      e.preventDefault();
    });
  });

  // ==================== Side Panel Tab Menu ====================
  //
  // Right-click a side panel tab: "Move Tab to Bottom" in the top half, "Move
  // Tab to Top" in the bottom half. The last tab in the top half can't move down.

  const sidePanelTabMenu = document.getElementById("side-panel-tab-menu");
  const sidePanelMenuMoveBottom = sidePanelTabMenu.querySelector('[data-action="move-bottom"]');
  const sidePanelMenuMoveTop = sidePanelTabMenu.querySelector('[data-action="move-top"]');
  const sidePanelMenuMoveDock = sidePanelTabMenu.querySelector('[data-action="move-dock"]');
  let sidePanelMenuTabId = null;

  function hideSidePanelTabMenu() {
    sidePanelTabMenu.classList.remove("visible");
    sidePanelMenuTabId = null;
  }

  function showSidePanelTabMenu(e, tab) {
    e.preventDefault();
    e.stopPropagation();
    hideTabContextMenu();
    sidePanelMenuTabId = tab.id;
    const dock = tab.pane.dock;
    const inBottom = tab.pane === dock.bottom;
    const topCount = sidePanelTabs.filter(function (t) { return t.pane === dock.top; }).length;
    sidePanelMenuMoveBottom.style.display = inBottom ? "none" : "";
    sidePanelMenuMoveTop.style.display = inBottom ? "" : "none";
    const lastTop = !inBottom && topCount <= 1;
    sidePanelMenuMoveBottom.classList.toggle("disabled", lastTop);
    sidePanelMenuMoveBottom.title = lastTop ? "The top half needs at least one tab" : "";
    // Moving to the other panel: named by the side of the window it is on.
    const otherDock = dock === docks.main ? docks.second : docks.main;
    const targetSide = dockSide(otherDock);
    sidePanelMenuMoveDock.textContent = "\u21C6 Move Tab to " + (targetSide === "left" ? "Left" : "Right") + " Panel";
    sidePanelMenuMoveDock.classList.toggle("disabled", !secondDockFits);
    sidePanelMenuMoveDock.title = secondDockFits ? "" : "The window is too narrow for two side panels";

    sidePanelTabMenu.style.left = e.clientX + "px";
    sidePanelTabMenu.style.top = e.clientY + "px";
    sidePanelTabMenu.classList.add("visible");
    const rect = sidePanelTabMenu.getBoundingClientRect();
    if (rect.right > window.innerWidth) sidePanelTabMenu.style.left = window.innerWidth - rect.width - MENU_EDGE_PADDING + "px";
    if (rect.bottom > window.innerHeight) sidePanelTabMenu.style.top = window.innerHeight - rect.height - MENU_EDGE_PADDING + "px";
  }

  SIDE_PANE_LIST.forEach(function (pane) {
    pane.tabsEl.addEventListener("contextmenu", function (e) {
      const button = e.target.closest(".side-panel-tab");
      const tab = button && sidePanelTabs.find(function (t) { return t.button === button; });
      if (tab) showSidePanelTabMenu(e, tab);
    });
  });

  sidePanelTabMenu.addEventListener("click", function (e) {
    const item = e.target.closest(".context-menu-item");
    if (!item || !sidePanelMenuTabId || item.classList.contains("disabled")) return;
    const id = sidePanelMenuTabId;
    const tab = findSidePanelTab(id);
    hideSidePanelTabMenu();
    if (item.dataset.action === "customize-layout") { startLayoutEdit(); return; }
    if (!tab || !tab.pane) return;
    const dock = tab.pane.dock;
    const action = item.dataset.action;
    if (action === "move-dock") moveSidePanelTab(id, PanelLayout.paneId(dock === docks.main ? "second" : "main", "top"));
    else moveSidePanelTab(id, PanelLayout.paneId(dock.name, action === "move-bottom" ? "bottom" : "top"));
  });

  document.addEventListener("mousedown", function (e) {
    if (!e.target.closest("#side-panel-tab-menu")) hideSidePanelTabMenu();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") hideSidePanelTabMenu();
  });
  window.addEventListener("blur", hideSidePanelTabMenu);

  // ==================== Side Panel Split Divider ====================
  //
  // Drag the bar between the halves to share out the height (each half keeps
  // room for its tab strip). Double-click evens them out; arrow keys nudge it.

  const SPLIT_MIN_PANE_PX = 90;

  function setDockSplit(dock, value, save) {
    const split = SidePanelSplit.clampSplit(value);
    const splits = Object.assign({}, appSettings.sidePanelSplits);
    splits[dock.name] = Math.round(split * 1000) / 1000;
    appSettings.sidePanelSplits = splits;
    dock.el.style.setProperty("--side-panel-split", String(split));
    dock.splitHandle.setAttribute("aria-valuenow", String(Math.round(split * 100)));
    if (save) window.backupAPI.saveSettings({ sidePanelSplits: splits });
  }

  function splitFromEvent(dock, e) {
    const top = dock.topEl.getBoundingClientRect();
    const bottom = dock.bottomEl.getBoundingClientRect();
    const handleHeight = dock.splitHandle.offsetHeight;
    return SidePanelSplit.splitFromPointer(e.clientY - handleHeight / 2, top.top, top.height + bottom.height, SPLIT_MIN_PANE_PX);
  }

  DOCK_LIST.forEach(function (dock) {
    const handle = dock.splitHandle;
    handle.setAttribute("aria-valuemin", String(Math.round(SidePanelSplit.MIN_SPLIT * 100)));
    handle.setAttribute("aria-valuemax", String(Math.round(SidePanelSplit.MAX_SPLIT * 100)));

    handle.addEventListener("mousedown", function (e) {
      if (e.button !== 0) return;
      splitDragging = dock;
      handle.classList.add("dragging");
      document.body.classList.add("side-panel-split-dragging");
      tabs.forEach(function (t) { t.webview.style.pointerEvents = "none"; });
      e.preventDefault();
    });

    handle.addEventListener("dblclick", function () {
      setDockSplit(dock, SidePanelSplit.DEFAULT_SPLIT, true);
    });

    handle.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      const current = PanelLayout.splitOf(appSettings.sidePanelSplits, dock.name);
      setDockSplit(dock, current + (e.key === "ArrowUp" ? -0.05 : 0.05), true);
      e.preventDefault();
    });
  });

  document.addEventListener("mousemove", function (e) {
    if (splitDragging) setDockSplit(splitDragging, splitFromEvent(splitDragging, e), false);
  });

  document.addEventListener("mouseup", function () {
    if (!splitDragging) return;
    const dock = splitDragging;
    splitDragging = null;
    dock.splitHandle.classList.remove("dragging");
    document.body.classList.remove("side-panel-split-dragging");
    tabs.forEach(function (t) { t.webview.style.pointerEvents = ""; });
    setDockSplit(dock, PanelLayout.splitOf(appSettings.sidePanelSplits, dock.name), true);
  });

  // ==================== Bar Strip ====================
  //
  // The row above the tab bar. Plugins ask for a slot with
  // pluginAPI.ui.addStripSlot() and draw into its element (the Metrics Bar, the
  // Time Tracker's running timer). Visible slots share the width by weight; a
  // draggable divider sits between neighbours, and the weights are saved
  // (barStripWeights). The strip is hidden while no slot is visible. The rules
  // are in src/shared/bar-strip.js.

  // The slots in display order: the plugins' order, rearranged by Customize Layout.
  function orderedBarSlots() {
    const natural = window.BarStrip.orderSlots(barSlots);
    const ids = PanelLayout.applySavedOrder(natural.map(function (s) { return s.id; }), appSettings.barStripOrder);
    return ids.map(function (id) { return natural.find(function (s) { return s.id === id; }); });
  }

  function visibleBarSlots() {
    return orderedBarSlots().filter(function (s) { return s.visible; });
  }

  function layoutBarStrip() {
    const visible = visibleBarSlots();
    barStripEl.hidden = visible.length === 0;
    const weights = appSettings.barStripWeights || {};
    // Lay the children out in order: slot, divider, slot, ... (hidden slots stay in the row, unseen).
    const nodes = [];
    orderedBarSlots().forEach(function (s) {
      s.el.hidden = !s.visible;
      s.el.style.flexGrow = String(window.BarStrip.weightOf(weights, s));
      s.el.style.minWidth = s.minWidth + "px";
      if (s.visible) {
        if (nodes.some(function (n) { return n.classList.contains("bar-strip-slot") && !n.hidden; })) nodes.push(makeBarDivider());
      }
      nodes.push(s.el);
    });
    barStripEl.textContent = "";
    nodes.forEach(function (n) { barStripEl.appendChild(n); });
    barSlots.forEach(function (s) {
      s.resizeListeners.forEach(function (fn) { try { fn(s.el.clientWidth); } catch (e) { console.error("[BarStrip]", e); } });
    });
  }

  function makeBarDivider() {
    const d = document.createElement("div");
    d.className = "bar-strip-divider";
    d.setAttribute("role", "separator");
    d.setAttribute("aria-orientation", "vertical");
    d.setAttribute("aria-label", "Resize bar strip sections");
    d.tabIndex = 0;
    d.title = "Drag to resize (double-click to reset)";
    return d;
  }

  // The visible slots on either side of a divider.
  function slotsAround(divider) {
    const a = divider.previousElementSibling;
    const b = divider.nextElementSibling;
    const find = function (el) { return barSlots.find(function (s) { return s.el === el; }); };
    return a && b ? { a: find(a), b: find(b) } : null;
  }

  function saveBarWeights(weights) {
    appSettings.barStripWeights = weights;
    window.backupAPI.saveSettings({ barStripWeights: weights });
  }

  function moveBarDivider(divider, deltaPx, save) {
    const pair = slotsAround(divider);
    if (!pair || !pair.a || !pair.b) return;
    const weights = Object.assign({}, appSettings.barStripWeights);
    const moved = window.BarStrip.movePair(
      window.BarStrip.weightOf(weights, pair.a), window.BarStrip.weightOf(weights, pair.b),
      pair.a.el.getBoundingClientRect().width, pair.b.el.getBoundingClientRect().width,
      deltaPx, pair.a.minWidth, pair.b.minWidth);
    weights[pair.a.id] = moved.a;
    weights[pair.b.id] = moved.b;
    if (save) saveBarWeights(weights);
    else { pair.a.el.style.flexGrow = String(moved.a); pair.b.el.style.flexGrow = String(moved.b); }
  }

  barStripEl.addEventListener("mousedown", function (e) {
    const d = e.target.closest && e.target.closest(".bar-strip-divider");
    if (!d || e.button !== 0) return;
    barStripDragging = { divider: d, startX: e.clientX };
    d.classList.add("dragging");
    document.body.classList.add("bar-strip-dragging");
    tabs.forEach(function (t) { t.webview.style.pointerEvents = "none"; });
    e.preventDefault();
  });

  document.addEventListener("mousemove", function (e) {
    if (!barStripDragging) return;
    // Resize from the layout at the start of the drag, not from the last move.
    const d = barStripDragging;
    d.delta = e.clientX - d.startX;
    layoutPreviewBarStrip(d);
  });

  // Previews a drag without saving: the pair gets weights for the pointer's place.
  function layoutPreviewBarStrip(d) {
    const pair = slotsAround(d.divider);
    if (!pair || !pair.a || !pair.b) return;
    if (!d.start) {
      d.start = { a: pair.a.el.getBoundingClientRect().width, b: pair.b.el.getBoundingClientRect().width };
      const w = appSettings.barStripWeights;
      d.weights = { a: window.BarStrip.weightOf(w, pair.a), b: window.BarStrip.weightOf(w, pair.b) };
    }
    const moved = window.BarStrip.movePair(d.weights.a, d.weights.b, d.start.a, d.start.b, d.delta, pair.a.minWidth, pair.b.minWidth);
    d.result = { a: pair.a, b: pair.b, wa: moved.a, wb: moved.b };
    pair.a.el.style.flexGrow = String(moved.a);
    pair.b.el.style.flexGrow = String(moved.b);
  }

  document.addEventListener("mouseup", function () {
    if (!barStripDragging) return;
    const d = barStripDragging;
    barStripDragging = null;
    d.divider.classList.remove("dragging");
    document.body.classList.remove("bar-strip-dragging");
    tabs.forEach(function (t) { t.webview.style.pointerEvents = ""; });
    if (d.result) {
      const weights = Object.assign({}, appSettings.barStripWeights);
      weights[d.result.a.id] = d.result.wa;
      weights[d.result.b.id] = d.result.wb;
      saveBarWeights(weights);
      layoutBarStrip();
    }
  });

  barStripEl.addEventListener("dblclick", function (e) {
    const d = e.target.closest && e.target.closest(".bar-strip-divider");
    const pair = d && slotsAround(d);
    if (!pair || !pair.a || !pair.b) return;
    saveBarWeights(window.BarStrip.resetPair(appSettings.barStripWeights, pair.a.id, pair.b.id));
    layoutBarStrip();
  });

  barStripEl.addEventListener("keydown", function (e) {
    const d = e.target.closest && e.target.closest(".bar-strip-divider");
    if (!d || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    moveBarDivider(d, e.key === "ArrowLeft" ? -20 : 20, true);
    layoutBarStrip();
    e.preventDefault();
  });

  window.addEventListener("resize", function () {
    barSlots.forEach(function (s) {
      if (s.visible) s.resizeListeners.forEach(function (fn) { try { fn(s.el.clientWidth); } catch (e) { console.error("[BarStrip]", e); } });
    });
  });

  // pluginAPI.ui.addStripSlot: see docs/plugins.md.
  function addStripSlot(opts) {
    const spec = window.BarStrip.normalizeSlot(opts);
    if (barSlots.some(function (s) { return s.id === spec.id; })) throw new Error("addStripSlot: duplicate id \"" + spec.id + "\"");
    if (barSlots.length >= window.BarStrip.MAX_SLOTS) throw new Error("addStripSlot: too many slots");
    const el = document.createElement("div");
    el.className = "bar-strip-slot";
    el.id = "bar-strip-slot-" + spec.id;
    el.hidden = true;
    const slot = Object.assign(spec, { el: el, visible: false, resizeListeners: [] });
    barSlots.push(slot);
    layoutBarStrip();
    return Object.freeze({
      element: el,
      setVisible: function (on) {
        const v = !!on;
        if (slot.visible === v || barSlots.indexOf(slot) === -1) return;
        slot.visible = v;
        layoutBarStrip();
      },
      isVisible: function () { return slot.visible; },
      onResize: function (fn) {
        if (typeof fn === "function") slot.resizeListeners.push(fn);
      },
      remove: function () {
        const i = barSlots.indexOf(slot);
        if (i === -1) return;
        barSlots.splice(i, 1);
        layoutBarStrip();
      },
    });
  }

  // ==================== Side Panel Tab Strip Layout ====================
  //
  // By default the tabs wrap onto more rows so every tab is visible. With the
  // "Scroll Side Panel Tabs" setting they stay on one row that scrolls sideways:
  // arrow buttons appear at either end while tabs are cut off, the mouse wheel
  // scrolls the row, and the active tab is scrolled into view. Each half of a
  // split panel has its own strip and behaves the same way.

  function isSidePanelTabScroll() {
    return appSettings.sidePanelTabScroll === true;
  }

  function applySidePanelTabLayout() {
    layoutSidePanel();
    SIDE_PANE_LIST.forEach(function (pane) {
      pane.header.classList.toggle("tabs-scroll", isSidePanelTabScroll());
      pane.header.classList.toggle("tabs-wrap", !isSidePanelTabScroll());
      if (pane.active) revealSidePanelTab(pane.active);
      updateSidePanelScrollButtons(pane);
    });
  }

  function updateSidePanelScrollButtons(pane) {
    const el = pane.tabsEl;
    const overflow = isSidePanelTabScroll() && el.scrollWidth - el.clientWidth > 1;
    pane.scrollLeft.classList.toggle("visible", overflow);
    pane.scrollRight.classList.toggle("visible", overflow);
    pane.scrollLeft.disabled = !overflow || el.scrollLeft <= 0;
    pane.scrollRight.disabled = !overflow || el.scrollLeft >= el.scrollWidth - el.clientWidth - 1;
  }

  function revealSidePanelTab(tab) {
    if (!isSidePanelTabScroll() || !tab || !tab.pane) return;
    const el = tab.pane.tabsEl;
    const left = tab.button.offsetLeft - el.offsetLeft;
    const right = left + tab.button.offsetWidth;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
  }

  SIDE_PANE_LIST.forEach(function (pane) {
    const el = pane.tabsEl;
    const update = function () { updateSidePanelScrollButtons(pane); };
    const scrollBy = function (direction) {
      el.scrollBy({ left: direction * Math.max(60, el.clientWidth * 0.7), behavior: "smooth" });
    };
    pane.scrollLeft.addEventListener("click", function () { scrollBy(-1); });
    pane.scrollRight.addEventListener("click", function () { scrollBy(1); });
    el.addEventListener("scroll", update, { passive: true });

    // The mouse wheel (or a touchpad's vertical swipe) scrolls the row sideways.
    el.addEventListener("wheel", function (e) {
      if (!isSidePanelTabScroll()) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!delta) return;
      el.scrollLeft += e.deltaMode === 1 ? delta * 20 : delta;
      e.preventDefault();
    }, { passive: false });

    // The panel can be resized and tabs change, so recheck whether the row overflows.
    if (typeof ResizeObserver === "function") new ResizeObserver(update).observe(el);
    new MutationObserver(update).observe(el, { childList: true, subtree: true, characterData: true });
  });
  applySidePanelTabLayout();

  // ==================== Notes Facade ====================
  //
  // pluginAPI.notes is backed by whichever plugin registers as the notes provider
  // (the bundled Note Backup plugin). Without one, reads return empty values and
  // writes do nothing, so other plugins can check isAvailable() and hide note actions.

  let notesProvider = null;
  const notesReadyCallbacks = [];

  const notesFacade = Object.freeze({
    isAvailable:  function () { return !!notesProvider; },
    getContent:   function () { return notesProvider ? notesProvider.getContent() : ""; },
    setContent:   function (html) { if (notesProvider) notesProvider.setContent(html); },
    getTicketId:  function () { return notesProvider ? notesProvider.getTicketId() : null; },
    getPlainText: function () { return notesProvider ? notesProvider.getPlainText() : ""; },
    saveSnapshot: function (incomingText, options) {
      return notesProvider ? Promise.resolve(notesProvider.saveSnapshot(incomingText, options)) : Promise.resolve();
    },
    // Runs fn(provider) once a notes provider is registered (straight away if one is).
    onReady: function (fn) {
      if (typeof fn !== "function") return;
      if (notesProvider) {
        try { fn(notesProvider); } catch (e) { console.error("[Notes]", e); }
      } else {
        notesReadyCallbacks.push(fn);
      }
    },
    // Called once by the plugin that owns the note editor.
    registerProvider: function (provider) {
      if (notesProvider) throw new Error("A notes provider is already registered");
      const required = ["getContent", "setContent", "getTicketId", "getPlainText", "saveSnapshot"];
      if (!provider || required.some(function (k) { return typeof provider[k] !== "function"; })) {
        throw new Error("registerProvider: provider is missing required methods");
      }
      notesProvider = Object.freeze(Object.assign({}, provider));
      notesReadyCallbacks.splice(0).forEach(function (fn) {
        try { fn(notesProvider); } catch (e) { console.error("[Notes]", e); }
      });
    },
  });

  // ==================== Sites ====================
  //
  // pluginAPI.sites: site plugins (Freshservice, ConnectWise Manage, …) register an
  // adapter that knows their pages: which URLs are theirs, how to find the open
  // record, how to read and write the page's notes field, and how to read a record
  // for the AI features. Feature plugins look the adapter up per tab by URL, so
  // several sites can be open side by side. The full contract is in docs/sites.md.

  const siteAdapters = [];
  const siteRegisteredCallbacks = new Set();
  const SITE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,62}$/;

  function isPageScript(v) { return typeof v === "string" && v.length > 0; }

  function validateSiteAdapter(a) {
    if (!a || typeof a !== "object") return "adapter must be an object";
    if (typeof a.id !== "string" || !SITE_ID_PATTERN.test(a.id)) return "id must be a plugin-style id";
    if (typeof a.name !== "string" || !a.name.trim()) return "name is required";
    if (typeof a.matchesUrl !== "function") return "matchesUrl(url) is required";
    if (a.recordScript !== undefined && !isPageScript(a.recordScript)) return "recordScript must be a script string";
    if (a.scrapeScript !== undefined && !isPageScript(a.scrapeScript)) return "scrapeScript must be a script string";
    if (a.readRecord !== undefined && typeof a.readRecord !== "function") return "readRecord must be a function";
    if (a.formatTitle !== undefined && typeof a.formatTitle !== "function") return "formatTitle must be a function";
    if (a.recordLink !== undefined && typeof a.recordLink !== "function") return "recordLink must be a function";
    if (a.ticketUrl !== undefined && typeof a.ticketUrl !== "function") return "ticketUrl must be a function";
    if (a.notes !== undefined) {
      const n = a.notes;
      if (!n || typeof n !== "object") return "notes must be an object";
      if (!isPageScript(n.readScript)) return "notes.readScript is required";
      if (typeof n.buildPushScript !== "function") return "notes.buildPushScript(text) is required";
      if (!isPageScript(n.watcherScript)) return "notes.watcherScript is required";
      if (typeof n.watcherPrefix !== "string" || n.watcherPrefix.length < 3) return "notes.watcherPrefix is required";
      if (!Array.isArray(n.fieldTypes) || !n.fieldTypes.length || n.fieldTypes.some(function (t) { return typeof t !== "string"; })) {
        return "notes.fieldTypes must list the field type names";
      }
      for (const k of ["fieldTypeLabel", "pushDelay", "onWatcherMessage", "boilerplate"]) {
        if (n[k] !== undefined && typeof n[k] !== "function") return "notes." + k + " must be a function";
      }
    }
    if (a.reply !== undefined) {
      const r = a.reply;
      if (!r || typeof r !== "object") return "reply must be an object";
      if (typeof r.buildInsertScript !== "function") return "reply.buildInsertScript(text) is required";
      if (r.readContext !== undefined && typeof r.readContext !== "function") return "reply.readContext must be a function";
      if (r.label !== undefined && typeof r.label !== "string") return "reply.label must be a string";
    }
    if (a.ticketSearch !== undefined) {
      const ts = a.ticketSearch;
      if (!ts || typeof ts !== "object" || typeof ts.search !== "function") return "ticketSearch needs search(term, options)";
      if (ts.placeholder !== undefined && typeof ts.placeholder !== "string") return "ticketSearch.placeholder must be a string";
    }
    if (a.ticketActions !== undefined) {
      const ta = a.ticketActions;
      if (!ta || typeof ta !== "object" || ["options", "get", "update"].some(function (k) { return typeof ta[k] !== "function"; })) {
        return "ticketActions needs options(), get(ctx) and update(ctx, changes)";
      }
    }
    if (a.ticketPreview !== undefined) {
      const tp = a.ticketPreview;
      if (!tp || typeof tp !== "object" || typeof tp.preview !== "function") return "ticketPreview needs preview(ref)";
      if (tp.supports !== undefined && typeof tp.supports !== "function") return "ticketPreview.supports must be a function";
    }
    if (a.timeEntry !== undefined) {
      const te = a.timeEntry;
      if (!te || typeof te !== "object" || typeof te.log !== "function") return "timeEntry needs log(ctx)";
      if (te.label !== undefined && typeof te.label !== "string") return "timeEntry.label must be a string";
    }
    return null;
  }

  function freezeSiteAdapter(a) {
    const out = Object.assign({}, a, { shortName: a.shortName || a.name });
    if (a.notes) {
      out.notes = Object.freeze(Object.assign({}, a.notes, {
        fieldTypes: Object.freeze(a.notes.fieldTypes.slice()),
        fieldTypeLabel: typeof a.notes.fieldTypeLabel === "function"
          ? a.notes.fieldTypeLabel
          : function (type) { return String(type || "notes field"); },
      }));
    }
    if (a.reply) out.reply = Object.freeze(Object.assign({ label: "reply box" }, a.reply));
    if (a.ticketSearch) {
      out.ticketSearch = Object.freeze(Object.assign({ placeholder: "Search " + (a.shortName || a.name) + " tickets" }, a.ticketSearch));
    }
    if (a.ticketActions) out.ticketActions = Object.freeze(Object.assign({}, a.ticketActions));
    if (a.ticketPreview) out.ticketPreview = Object.freeze(Object.assign({}, a.ticketPreview));
    if (a.timeEntry) {
      out.timeEntry = Object.freeze(Object.assign({}, a.timeEntry, {
        label: a.timeEntry.label || "Log in " + (a.shortName || a.name),
        billable: a.timeEntry.billable === true,
      }));
    }
    return Object.freeze(out);
  }

  function siteMatches(site, url) {
    try { return site.matchesUrl(url) === true; } catch (e) {
      console.error("[Sites] " + site.id + " matchesUrl:", e);
      return false;
    }
  }

  // The adapter for a web page URL, or null. Sites are asked in registration order.
  // If none claims the URL but it is on the configured home page's host (a custom
  // helpdesk domain, say) and only one site is installed, that site is used.
  function siteForUrl(url) {
    let parsed;
    try { parsed = new URL(url); } catch { return null; }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const hit = siteAdapters.find(function (si) { return siteMatches(si, url); });
    if (hit) return hit;
    if (siteAdapters.length === 1) {
      try {
        if (parsed.hostname === new URL(appSettings.defaultUrl).hostname) return siteAdapters[0];
      } catch { /* no usable home page */ }
    }
    return null;
  }

  function siteForWebview(webview) {
    if (!webview) return null;
    try { return siteForUrl(webview.getURL()); } catch { return null; }
  }

  // Reads the open record in the active tab: { site, record, text, source, label }
  // or null when the tab isn't on a known site. text comes from the site's
  // readRecord() (e.g. its REST API) when that returns something, else from its
  // scrapeScript.
  async function readActiveRecord() {
    const webview = getActiveWebview();
    const site = siteForWebview(webview);
    if (!site) return null;
    let url;
    try { url = webview.getURL(); } catch { return null; }
    let record = null;
    if (site.recordScript) {
      try { record = await webview.executeJavaScript(site.recordScript); } catch { record = null; }
    }
    let text = "";
    let source = "page";
    if (site.readRecord) {
      try {
        const res = await site.readRecord({ webview: webview, url: url, record: record });
        if (res && typeof res.text === "string" && res.text.trim()) {
          text = res.text;
          source = res.source === "api" ? "api" : "page";
        }
      } catch (e) { console.warn("[Sites] " + site.id + " readRecord:", e); }
    }
    if (!text && site.scrapeScript) {
      try { text = String(await webview.executeJavaScript(site.scrapeScript) || ""); } catch { text = ""; }
      source = "page";
    }
    const label = record && (record.label || record.ticket) ? String(record.label || record.ticket) : "";
    return { site: site, record: record, text: text, source: source, label: label };
  }

  // The shared ticket preview hover card (pluginAPI.ui.attachTicketPreview).
  const ticketPreviewCard = window.TicketPreview
    ? window.TicketPreview.create(function (id) { return siteAdapters.find(function (si) { return si.id === id; }) || null; })
    : null;

  const sitesFacade = Object.freeze({
    register: function (adapter) {
      const problem = validateSiteAdapter(adapter);
      if (problem) throw new Error("sites.register: " + problem);
      if (siteAdapters.some(function (si) { return si.id === adapter.id; })) {
        throw new Error("sites.register: a site with id \"" + adapter.id + "\" is already registered");
      }
      const site = freezeSiteAdapter(adapter);
      siteAdapters.push(site);
      siteRegisteredCallbacks.forEach(function (fn) {
        try { fn(site); } catch (e) { console.error("[Sites]", e); }
      });
      _busEmit("site:registered", { siteId: site.id });
      refreshTabSiteColors();
      return site;
    },
    list: function () { return siteAdapters.slice(); },
    get: function (id) { return siteAdapters.find(function (si) { return si.id === id; }) || null; },
    forUrl: siteForUrl,
    forWebview: siteForWebview,
    forActiveTab: function () {
      const tab = tabs.find(function (t) { return t.id === activeTabId; });
      if (!tab) return null;
      const site = siteForWebview(tab.webview);
      return site ? { site: site, tabId: tab.id, webview: tab.webview } : null;
    },
    readActiveRecord: readActiveRecord,
    // Runs fn(site) for every site already registered and each one registered later.
    // Returns a function that stops future calls.
    onRegistered: function (fn) {
      if (typeof fn !== "function") return function () {};
      siteAdapters.forEach(function (si) {
        try { fn(si); } catch (e) { console.error("[Sites]", e); }
      });
      siteRegisteredCallbacks.add(fn);
      return function () { siteRegisteredCallbacks.delete(fn); };
    },
  });

  // Plugins' events.emit(): ticket:changed is also forwarded to main-process plugins.
  const RENDERER_TO_MAIN_EVENTS = new Set(["ticket:changed"]);
  function emitFromPlugin(name, data) {
    _busEmit(name, data);
    if (RENDERER_TO_MAIN_EVENTS.has(name)) window.backupAPI.emitPluginEvent(name, data);
  }

  // Open settings window from menu bar
  window.backupAPI.onOpenSettings(function () {
    window.backupAPI.openSettingsWindow();
  });

  // Listen for menu bar "Edit > Find..."
  window.backupAPI.onFindInPage(function () {
    showFindBar();
  });

  // View > Reload Tab (Ctrl+R) and Hard Reload Tab (Ctrl+Shift+R)
  window.backupAPI.onReloadActiveTab(function (options) {
    const wv = getActiveWebview();
    if (!wv) return;
    try {
      if (options && options.ignoreCache) wv.reloadIgnoringCache();
      else wv.reload();
    } catch { /* tab not ready */ }
  });

  window.backupAPI.onRefreshAllTabs(function () {
    tabs.forEach(function (t) {
      try { t.webview.reload(); } catch { /* ignore */ }
    });
  });

  // Listen for settings changed from main process
  window.backupAPI.onSettingsChanged(function (settings) {
    applySettings(settings);
    _busEmit("settings:changed", settings);
  });

  // Load settings on startup
  window.backupAPI
    .loadSettings()
    .then(function (settings) {
      applySettings(settings);
      markSettingsLoaded();
      // Catch up on a check that finished before this listener was ready.
      window.backupAPI.getUpdateStatus().then(showUpdateStatus).catch(() => {});

      // Construct the frozen plugin API surface (depends on element refs + helpers
      // defined above, so it must be built here inside DOMContentLoaded).
      window.pluginAPI = Object.freeze({
        events: Object.freeze({ on: _busOn, off: _busOff, emit: emitFromPlugin }),

        // Present (app 0.8.20 and later) when the power:suspend, power:resume,
        // power:lock and power:unlock events are delivered on events.
        power: Object.freeze({ supported: true }),

        invoke: function (pluginId, action, data) {
          return window.backupAPI.pluginInvoke("plugin:" + pluginId + ":" + action, data);
        },

        // Fire-and-forget message to a main-process handler registered with
        // api.onMessage(). Unlike invoke() it is delivered even while the window
        // is closing, so it suits beforeunload saves.
        send: function (pluginId, action, data) {
          window.backupAPI.pluginSend("plugin-msg:" + pluginId + ":" + action, data);
        },

        browser: Object.freeze({
          // options: { activate?, profile? } — profile is a sign-in profile id
          // from getProfiles() ("" Default, "temp" Temporary); one that doesn't
          // exist opens on Default.
          newTab: function (url, options) {
            const o = options || {};
            createTab(url, { activate: o.activate !== false, profile: usableProfile(o.profile) });
          },
          // Opens url in a plain child window (no tabs, side panel or plugins).
          // options: { profile? } as for newTab.
          newWindow: function (url, options) {
            if (!isWebUrl(url)) return Promise.resolve(false);
            const profile = usableProfile(options && options.profile);
            return window.backupAPI.openInNewWindow(url, partitionForProfile(profile)).then(function (res) { return !!(res && res.success); });
          },
          // The sign-in profiles a tab can use, Default first and Temporary
          // last: [{ id, name, color, temporary }] (Default: id "", color "").
          getProfiles: function () {
            return [{ id: Profiles.DEFAULT_ID, name: "Default", color: "", temporary: false }]
              .concat(Profiles.profilesOf(appSettings).map(function (p) { return Profiles.describe(appSettings, p.id); }))
              .concat([Object.assign({}, Profiles.TEMP_PROFILE)]);
          },
          // Opens the tab's page again in another profile, in its place.
          // Returns false when no tab has that id or the profile doesn't exist.
          reopenInProfile: function (tabId, profileId) {
            if (!tabs.some(function (t) { return t.id === tabId; })) return false;
            if (!Profiles.exists(appSettings, profileId)) return false;
            reopenTabInProfile(tabId, profileId);
            return true;
          },
          // Loads url in the active tab (or a new tab if none is open).
          navigate: function (url) { navigateActiveTab(url); },
          executeInActiveTab: function (script) {
            const webview = getActiveWebview();
            if (!webview) return Promise.reject(new Error("No active tab"));
            return webview.executeJavaScript(script);
          },
          getActiveTab: function () {
            const tab = tabs.find(function (t) { return t.id === activeTabId; });
            return tab ? describeTab(tab) : null;
          },
          getTabs: function () {
            return tabs.map(describeTab);
          },
          // Switches to the tab. Returns false when no tab has that id.
          activateTab: function (tabId) {
            if (!tabs.some(function (t) { return t.id === tabId; })) return false;
            activateTab(tabId);
            return true;
          },
          // Puts the unread dot on a background tab, for news the page itself
          // doesn't show. Returns false for the active tab, an unknown id, or
          // with Unread Badge on Tabs off. (0.9.3+)
          markTabUnread: function (tabId) {
            const tab = tabs.find(function (t) { return t.id === tabId; });
            if (!tab || tab.id === activeTabId || !unreadBadgesEnabled()) return false;
            setTabUnread(tab, true);
            return true;
          },
          // Closes the tab like its × button (pinned tabs stay open). Returns
          // false when no tab has that id or the tab is pinned.
          closeTab: function (tabId) {
            const tab = tabs.find(function (t) { return t.id === tabId; });
            if (!tab || tab.pinned) return false;
            closeTab(tabId);
            return true;
          },
        }),

        ui: Object.freeze({
          addSidePanelTab: addSidePanelTab,
          addStripSlot: addStripSlot,
          addTabMenuItem: addTabMenuItem,
          addToolbarButton: function (opts) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "toolbar-btn plugin-toolbar-btn";
            btn.id = "plugin-btn-" + (opts.id || Math.random().toString(36).slice(2));
            btn.textContent = opts.label || "";
            if (opts.title) btn.title = opts.title;
            btn.addEventListener("click", function () {
              try { opts.onClick(); } catch (e) { console.error("[PluginUI]", e); }
            });
            // The toolbar belongs to the notes provider (the Note Backup plugin),
            // which may load after the plugin adding the button.
            notesFacade.onReady(function (provider) {
              if (provider.toolbar) provider.toolbar.appendChild(btn);
            });
            return btn;
          },
          notify: function (opts) {
            if (!opts || typeof opts.title !== "string") return;
            const action = opts.action && typeof opts.action.onClick === "function"
              ? { label: String(opts.action.label || "Open"), kind: "callback", onClick: opts.action.onClick }
              : undefined;
            const added = addUniqueNotification({
              id: notifNextId++,
              type: "plugin:" + String(opts.type || opts.title),
              title: opts.title,
              desc: String(opts.desc || ""),
              action,
            });
            notifier.notifyPlugin(opts, added);
          },
          // ui.notify plays notification sounds and takes { sound, quiet }.
          notificationSounds: true,
          confirm: function (message, options) {
            return showConfirm(String(message || ""), !!(options && options.defaultYes));
          },
          // Shows a hover card with the ticket's status, requester and latest
          // reply (from the site adapter's ticketPreview) when the mouse rests
          // on el. Returns a function that detaches it. See ticket-preview.js.
          attachTicketPreview: function (el, opts) {
            return ticketPreviewCard ? ticketPreviewCard.attach(el, opts) : function () {};
          },
        }),

        notes: notesFacade,

        sites: sitesFacade,

        commands: makeCommandsFacade(),

        getSettings: function () { return Object.assign({}, appSettings); },

        // What this app does for plugins, so a plugin can skip doing it itself.
        //   deprecatedPluginNotices: the app reminds people about installed
        //   deprecated plugins (0.8.13+; see remindDeprecatedPlugins).
        //   profiles: tabs have sign-in profiles (0.8.13+): tab.profile,
        //   browser.getProfiles, newTab/newWindow { profile }, reopenInProfile.
        features: Object.freeze({ deprecatedPluginNotices: true, profiles: true }),
      });

      remindDeprecatedPlugins();

      // Notify the plugin bus that the app is ready
      _busEmit("app:ready", {});
      window.backupAPI.emitPluginEvent("app:ready", {});

      // Inject renderer scripts from installed plugins
      window.backupAPI.getPluginScripts().then(function (scriptPaths) {
        if (!Array.isArray(scriptPaths)) return;
        scriptPaths.forEach(function (scriptPath) {
          if (typeof scriptPath !== "string") return;
          const s = document.createElement("script");
          s.src = scriptPath;
          // Run in the listed order, so a plugin can rely on ones loaded before it.
          s.async = false;
          s.onerror = function (e) {
            console.error("[Plugin loader] Failed to load:", scriptPath, e);
          };
          document.body.appendChild(s);
        });
      }).catch(function (err) {
        console.error("[Plugin loader]", err);
      });

      // Inject stylesheets from installed plugins
      window.backupAPI.getPluginStylesheets().then(function (sheetPaths) {
        if (!Array.isArray(sheetPaths)) return;
        sheetPaths.forEach(function (sheetPath) {
          if (typeof sheetPath !== "string") return;
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = sheetPath;
          document.head.appendChild(link);
        });
      }).catch(function (err) {
        console.error("[Plugin loader]", err);
      });
    })
    .catch(function (err) {
      console.error("[Settings] Error loading settings:", err);
    });

  // ==================== Tab Management ======================================
  const tabs = []; // Array of { id, webview, tabEl, titleSpan, title }
  let activeTabId = null;
  let useCounter = 0; // order tabs were last looked at, for links from other apps
  let tabIdCounter = 0;
  let tabHistory = []; // Stack of previously active tab IDs (most recent last, capped at TAB_HISTORY_MAX)
  const closedTabHistory = []; // Stack of recently closed {url, pinned} — for "Reopen Closed Tab"
  const CLOSED_TAB_HISTORY_MAX = 10;
  let findActive = false;

  function isWebUrl(url) {
    try {
      const p = new URL(url);
      return p.protocol === "http:" || p.protocol === "https:";
    } catch { return false; }
  }

  // --- Title cleanup: the tab's site plugin may shorten the page title ---
  function cleanTitle(raw, webview) {
    if (!raw) return "Untitled";
    let cleaned = raw;
    const site = siteForWebview(webview);
    if (site && typeof site.formatTitle === "function") {
      try {
        const out = site.formatTitle(raw);
        if (typeof out === "string") cleaned = out.trim();
      } catch (e) { console.error("[Sites] formatTitle:", e); }
    }
    return cleaned || "Untitled";
  }

  function generateTabId() {
    return "tab-" + ++tabIdCounter;
  }

  function getActiveWebview() {
    const tab = tabs.find(function (t) {
      return t.id === activeTabId;
    });
    return tab ? tab.webview : null;
  }

  // --- Persist open tabs (debounced) ---
  let saveTabsTimer = null;
  // The tabs to save for next time. A tab whose page hasn't loaded yet can't
  // report its URL, so its src attribute (the URL it was opened with) is used:
  // closing soon after start must not drop the tabs that were still loading.
  // Nothing is saved until the last session's tabs have been reopened.
  let tabsRestored = false;
  function sessionTabs() {
    return window.SessionTabs.sessionTabEntries(tabs.map(function (t) {
      return {
        liveUrl: function () { return t.webview.getURL(); },
        lastUrl: t.lastUrl || "",
        srcUrl: (function () { try { return t.webview.getAttribute("src") || ""; } catch { return ""; } })(),
        contentsId: (function () { try { return t.webview.getWebContentsId(); } catch { return t.contentsId; } })(),
        pinned: t.pinned,
        profileId: t.profileId,
      };
    }), Profiles.TEMP_ID);
  }

  function saveTabSession() {
    clearTimeout(saveTabsTimer);
    saveTabsTimer = setTimeout(function () {
      if (!tabsRestored) return;
      // An empty list is saved too, so closing every tab doesn't bring back old ones.
      window.backupAPI.saveTabs(sessionTabs());
    }, 1000);
  }

  // What plugins see of a tab (pluginAPI.browser.getTabs and the tab:* events).
  function describeTab(tab) {
    let url = "";
    try { url = tab.webview.getURL() || ""; } catch { /* not attached yet */ }
    if (!url) url = tab.webview.getAttribute("src") || "";
    return {
      tabId: tab.id,
      webview: tab.webview,
      title: tab.title,
      url: url,
      pinned: !!tab.pinned,
      active: tab.id === activeTabId,
      unread: tab.tabEl.classList.contains("tab-unread"),
      // The tab's sign-in profile: null for Default, otherwise
      // { id, name, color, temporary }.
      profile: Profiles.describe(appSettings, tab.profileId),
    };
  }

  // opts: { activate?, pinned?, openerTabId?, profile? } — openerTabId is the
  // tab whose link or window.open() asked for this one; profile is the sign-in
  // profile id ("" Default, "temp" Temporary or a profile's id). Callers check
  // the profile exists (usableProfile); restored tabs were checked by main.js.
  function createTab(url, opts = {}) {
    const id = generateTabId();
    const profileId = opts.profile === Profiles.TEMP_ID || Profiles.isProfileId(opts.profile) ? opts.profile : Profiles.DEFAULT_ID;
    const activate = opts.activate !== false; // default: activate
    const startPinned = opts.pinned || false;
    const _listeners = [];
    function on(target, event, fn) {
      target.addEventListener(event, fn);
      _listeners.push({ target, event, fn });
    }

    // Create webview element
    const webview = document.createElement("webview");
    // The profile's session. Must be set before the first page loads: a
    // webview can't change session afterwards.
    const partition = partitionForProfile(profileId);
    if (partition) webview.setAttribute("partition", partition);
    webview.setAttribute("src", isWebUrl(url) ? url : appSettings.defaultUrl);
    webview.setAttribute("allowpopups", "");
    webview.style.width = "100%";
    webview.style.height = "100%";
    webviewContainer.appendChild(webview);

    // Clicks inside a webview don't bubble to document, so close floating panels on webview focus
    on(webview, "focus", function () {
      closeDownloadsPanel();
      closeNotificationsPanel();
      hideTabContextMenu();
    });

    // A page whose process died leaves a blank tab with no explanation. Say what
    // happened and offer to reload it.
    on(webview, "render-process-gone", function (e) {
      const reason = (e && e.details && e.details.reason) || "unknown";
      if (reason === "clean-exit") return;
      const lastTitle = titleSpan.textContent;
      const tabTitleForNotice = function () { return lastTitle && lastTitle !== "Page stopped" ? lastTitle.slice(0, 60) : ""; };
      console.error("[Tabs] Page process gone:", reason);
      titleSpan.textContent = "Page stopped";
      addUniqueNotification({
        id: notifNextId++,
        // One notice per tab, so a second crashed tab gets its own Reload button.
        type: "tab-crashed-" + id,
        title: "A tab stopped working",
        desc: "The page in a tab" + (tabTitleForNotice() ? " (" + tabTitleForNotice() + ")" : "") +
          " closed unexpectedly (" + reason + "). Reload the tab to carry on.",
        action: {
          label: "Reload tab",
          kind: "callback",
          onClick: function () { try { webview.reload(); } catch { /* tab closed */ } },
        },
      }, "app:tab-stopped");
      openNotificationsPanel();
    });

    // Create tab button
    const tabEl = document.createElement("div");
    tabEl.className = "tab-item";
    tabEl.dataset.tabId = id;

    const titleSpan = document.createElement("span");
    titleSpan.className = "tab-title";
    titleSpan.textContent = "Loading...";

    const profileBadge = document.createElement("span");
    profileBadge.className = "profile-badge tab-profile-badge";
    profileBadge.hidden = true;

    const unreadDot = document.createElement("span");
    unreadDot.className = "tab-unread-dot";
    unreadDot.title = "Changed since you last looked";

    const closeBtn = document.createElement("button");
    closeBtn.className = "tab-close";
    closeBtn.innerHTML = "&times;";
    closeBtn.title = "Close tab";

    tabEl.appendChild(unreadDot);
    tabEl.appendChild(profileBadge);
    tabEl.appendChild(titleSpan);
    tabEl.appendChild(closeBtn);
    tabList.appendChild(tabEl);

    const tabData = {
      id: id,
      webview: webview,
      tabEl: tabEl,
      titleSpan: titleSpan,
      profileBadge: profileBadge,
      profileId: profileId,
      title: "Loading...",
      pinned: false,
      lastUrl: "", // the last page URL seen, kept for saving the session after the page is gone
      pendingAddress: null, // URL typed in the address bar that hasn't committed yet
      unread: window.UnreadTabs.createUnreadState(),
      _listeners: _listeners,
    };
    tabs.push(tabData);
    applyTabProfile(tabData);

    if (startPinned) {
      tabData.pinned = true;
      tabEl.classList.add("tab-pinned");
      closeBtn.style.display = "none";
    }

    // click (not mousedown) to avoid activating the tab while the user is starting a drag
    on(tabEl, "click", function (e) {
      if (e.target.closest(".tab-close")) return;
      activateTab(id);
    });

    on(tabEl, "auxclick", function (e) {
      if (e.button === 1) {
        e.preventDefault();
        closeTab(id);
      }
    });

    on(closeBtn, "click", function (e) {
      e.stopPropagation();
      closeTab(id);
    });

    on(tabEl, "contextmenu", function (e) {
      showTabContextMenu(e, id);
    });

    tabEl.setAttribute("draggable", "true");

    on(tabEl, "dragstart", function (e) {
      draggedTabId = id;
      tabEl.classList.add("tab-dragging");
      e.dataTransfer.effectAllowed = "move";
      // Set minimal drag data (required for Firefox compatibility)
      e.dataTransfer.setData("text/plain", id);
    });

    on(tabEl, "dragend", function () {
      draggedTabId = null;
      tabEl.classList.remove("tab-dragging");
      clearTabDragIndicators();
    });

    on(tabEl, "dragover", function (e) {
      if (!draggedTabId || draggedTabId === id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";

      // Determine if cursor is on left or right half of the tab
      const rect = tabEl.getBoundingClientRect();
      const midpoint = rect.left + rect.width / 2;
      const onLeft = e.clientX < midpoint;

      // Only update classes if the indicator position actually changed
      const hasLeft = tabEl.classList.contains("tab-drag-over-left");
      const hasRight = tabEl.classList.contains("tab-drag-over-right");
      if (onLeft && !hasLeft) {
        clearTabDragIndicators();
        tabEl.classList.add("tab-drag-over-left");
      } else if (!onLeft && !hasRight) {
        clearTabDragIndicators();
        tabEl.classList.add("tab-drag-over-right");
      }
    });

    on(tabEl, "dragleave", function () {
      tabEl.classList.remove("tab-drag-over-left", "tab-drag-over-right");
    });

    on(tabEl, "drop", function (e) {
      e.preventDefault();
      if (!draggedTabId || draggedTabId === id) return;

      const rect = tabEl.getBoundingClientRect();
      const midpoint = rect.left + rect.width / 2;
      const insertAfter = e.clientX >= midpoint;

      moveTab(draggedTabId, id, insertAfter);
      clearTabDragIndicators();
      draggedTabId = null;
    });

    function updateTabTitle() {
      try {
        const raw = webview.getTitle();
        if (raw && raw !== "") {
          const display = cleanTitle(raw, webview);
          tabData.title = display;
          titleSpan.textContent = display;
          noteTabChange(tabData, "title", display);
        }
      } catch {
        // webview may have been removed
      }
      applyTabSiteColor(tabData);
      emitTabUpdated();
    }

    // Tells plugins the tab's title or address changed. Skipped once the tab has closed.
    function emitTabUpdated() {
      if (tabs.indexOf(tabData) === -1) return;
      _busEmit("tab:updated", describeTab(tabData));
    }

    // Remembers the tab's address as it changes: at quit the page may be gone
    // before the session is saved, and the tab must not come back on its start URL.
    function noteUrl(url) {
      if (typeof url === "string" && url && url !== "about:blank") tabData.lastUrl = url;
    }

    // Kept for saving the session after the page is gone (main adds its history).
    on(webview, "dom-ready", function () {
      try { tabData.contentsId = webview.getWebContentsId(); } catch { /* already gone */ }
    });

    on(webview, "did-stop-loading", function () {
      try { noteUrl(webview.getURL()); } catch { /* not attached */ }
      if (tabData.pendingAddress) {
        tabData.pendingAddress = null;
        if (activeTabId === id) updateAddressBar();
      }
      window.UnreadTabs.loadStopped(tabData.unread, Date.now());
      updateTabTitle();
      saveTabSession();
    });

    on(webview, "page-title-updated", function (e) {
      if (e.title && e.title !== "") {
        const display = cleanTitle(e.title, webview);
        tabData.title = display;
        titleSpan.textContent = display;
        noteTabChange(tabData, "title", display);
        emitTabUpdated();
      }
    });

    on(webview, "page-favicon-updated", function (e) {
      noteTabChange(tabData, "favicon", window.UnreadTabs.faviconKey(e && e.favicons));
    });

    on(webview, "did-start-loading", function () {
      window.UnreadTabs.loadStarted(tabData.unread, activeTabId === id);
      titleSpan.textContent = "Loading...";
    });

    on(webview, "did-navigate", function (e) {
      noteUrl(e && e.url);
      tabData.pendingAddress = null;
      updateTabTitle();
      saveTabSession();
      if (activeTabId === id) { updateNavButtons(); updateAddressBar(); updateZoomBadge(); }
    });

    on(webview, "did-navigate-in-page", function (e) {
      if (e.isMainFrame !== false) noteUrl(e.url);
      updateTabTitle();
      saveTabSession();
      if (activeTabId === id) {
        updateNavButtons();
        if (e.isMainFrame !== false) updateAddressBar();
      }
    });

    on(webview, "found-in-page", function (e) {
      if (findActive && activeTabId === id) {
        if (e.result.matches > 0) {
          findMatchCount.textContent =
            e.result.activeMatchOrdinal + " of " + e.result.matches;
        } else {
          findMatchCount.textContent = "No results";
        }
      }
    });

    // Pages that call window.close() (e.g. a popped-out record) close their tab.
    on(webview, "close", function () {
      console.log("[Tab] Webview requested close for tab:", id);
      closeTab(id);
    });

    // Plugins attach their own webview listeners (navigation, console messages…).
    const opener = opts.openerTabId && tabs.find(function (t) { return t.id === opts.openerTabId; });
    _busEmit("tab:created", Object.assign(describeTab(tabData), { openerTabId: opener ? opener.id : null }));

    if (activate) {
      activateTab(id);
    }

    return tabData;
  }

  function updateNavButtons() {
    const wv = getActiveWebview();
    try {
      btnBack.disabled = wv ? !wv.canGoBack() : true;
      btnForward.disabled = wv ? !wv.canGoForward() : true;
    } catch {
      btnBack.disabled = true;
      btnForward.disabled = true;
    }
  }

  // ==================== Address Bar ====================
  // Shows the active tab's URL. While the user is typing in it, navigation in
  // the tab doesn't overwrite what they typed.
  function updateAddressBar(force) {
    if (!force && document.activeElement === addressInput) return;
    const tab = tabs.find(function (t) { return t.id === activeTabId; });
    const wv = tab ? tab.webview : null;
    let url = "";
    if (tab && tab.pendingAddress) {
      // Until a URL typed here commits, keep showing it rather than the old page.
      url = tab.pendingAddress;
    } else if (wv) {
      try { url = wv.getURL(); } catch { /* webview not ready yet */ }
    }
    addressInput.value = window.AddressBar.displayAddress(url);
    addressInput.classList.remove("invalid");
  }

  function focusAddressBar() {
    const wv = getActiveWebview();
    if (wv) try { wv.blur(); } catch { /* ignore */ }
    window.focus();
    addressInput.focus();
    addressInput.select();
  }

  function navigateFromAddressBar() {
    const url = window.AddressBar.parseAddress(addressInput.value) || ticketAddressFor(addressInput.value);
    if (!url) {
      addressInput.classList.add("invalid");
      addressInput.select();
      return;
    }
    navigateActiveTab(url);
  }

  // Ticket quick-open: "12345" or "CW-12345" typed in the address bar becomes a
  // link to that ticket. The site plugins build the link (ticketUrl in
  // docs/sites.md) from the open tabs, active tab first, so they know which
  // instance to use.
  function ticketAddressFor(text) {
    const active = tabs.find(function (t) { return t.id === activeTabId; });
    const ordered = active ? [active].concat(tabs.filter(function (t) { return t !== active; })) : tabs.slice();
    const tabUrls = ordered.map(function (t) { return getTabUrl(t.id); }).filter(isWebUrl);
    const hit = window.AddressBar.ticketAddress(text, siteAdapters, {
      activeSite: active ? siteForWebview(active.webview) : null,
      tabUrls: tabUrls,
      homeUrl: appSettings.defaultUrl || "",
    });
    return hit ? hit.url : null;
  }

  // Loads url (an http/https address) in the active tab, or a new tab if none is open.
  function navigateActiveTab(url) {
    if (!isWebUrl(url)) return;
    const tab = tabs.find(function (t) { return t.id === activeTabId; });
    if (!tab) { createTab(url, { activate: true }); return; }
    const wv = tab.webview;
    addressInput.classList.remove("invalid");
    addressInput.value = url;
    tab.pendingAddress = url;
    try {
      const loading = wv.loadURL(url);
      // loadURL rejects when a load is cut short (e.g. a redirect); the page
      // still navigates, so only log it.
      if (loading && typeof loading.catch === "function") {
        loading.catch(function (err) { console.warn("[Address] loadURL:", err && err.message); });
      }
    } catch (err) { console.warn("[Address] loadURL:", err && err.message); }
    wv.focus();
  }

  addressInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      navigateFromAddressBar();
    } else if (e.key === "Escape") {
      // Put back the tab's URL and hand focus back to the page.
      e.stopPropagation();
      updateAddressBar(true);
      const wv = getActiveWebview();
      if (wv) wv.focus(); else addressInput.blur();
    }
  });

  addressInput.addEventListener("input", function () {
    addressInput.classList.remove("invalid");
  });

  // Clicking in the box selects the whole URL the first time, like a browser.
  let addressSelectOnClick = false;
  addressInput.addEventListener("mousedown", function () {
    addressSelectOnClick = document.activeElement !== addressInput;
  });
  addressInput.addEventListener("mouseup", function (e) {
    if (addressSelectOnClick && addressInput.selectionStart === addressInput.selectionEnd) {
      e.preventDefault();
      addressInput.select();
    }
    addressSelectOnClick = false;
  });

  addressInput.addEventListener("blur", function () {
    updateAddressBar();
  });

  // As with the side panel: a focused webview keeps keyboard focus unless the
  // window explicitly takes it back before the click lands.
  addressBar.addEventListener("mousedown", function (e) {
    if (e.target !== addressInput) return;
    const wv = getActiveWebview();
    if (wv && document.activeElement === wv) {
      try { wv.blur(); } catch { /* ignore */ }
      window.focus();
    }
  });

  window.backupAPI.onFocusAddressBar(focusAddressBar);

  // --- Page zoom (Ctrl+wheel, Ctrl+=/-/0, View menu) ---
  // Chromium keeps zoom per site, so other tabs on the same site follow along,
  // like a normal browser.
  function updateZoomBadge() {
    const zoomBadge = document.getElementById("btn-zoom-reset");
    if (!zoomBadge) return;
    const wv = getActiveWebview();
    let factor = 1;
    if (wv) try { factor = wv.getZoomFactor(); } catch { /* webview not ready yet */ }
    const off = Math.abs(factor - 1) > 0.001;
    zoomBadge.hidden = !off;
    zoomBadge.textContent = window.PageZoom.zoomPercent(factor);
  }

  function zoomWebview(wv, action) {
    if (!wv) return;
    try {
      wv.setZoomFactor(window.PageZoom.nextZoomFactor(wv.getZoomFactor(), action));
    } catch { /* webview not ready yet */ }
    updateZoomBadge();
  }

  function findWebviewByContentsId(webContentsId) {
    for (let i = 0; i < tabs.length; i++) {
      try {
        if (tabs[i].webview.getWebContentsId() === webContentsId) return tabs[i].webview;
      } catch { /* webview may not be ready */ }
    }
    return null;
  }

  window.backupAPI.onPageZoom(function (data) {
    if (!data) return;
    // From a page (wheel or keys): zoom that page. From the menu: the active tab.
    const wv = typeof data.webContentsId === "number"
      ? findWebviewByContentsId(data.webContentsId)
      : getActiveWebview();
    zoomWebview(wv, data.action);
  });

  document.getElementById("btn-zoom-reset").addEventListener("click", function () {
    zoomWebview(getActiveWebview(), "reset");
  });

  function activateTab(id) {
    // Stop an active find so it doesn't persist in a background tab.
    if (findActive && activeTabId && activeTabId !== id) {
      const prevTab = tabs.find(function (t) { return t.id === activeTabId; });
      if (prevTab) {
        try { prevTab.webview.stopFindInPage("clearSelection"); } catch { /* ignore */ }
      }
    }

    if (activeTabId && activeTabId !== id) {
      // Deduplicate so the stack always tracks the most-recent visit order.
      tabHistory = tabHistory.filter(function (hId) { return hId !== activeTabId; });
      tabHistory.push(activeTabId);
      if (tabHistory.length > TAB_HISTORY_MAX) {
        tabHistory = tabHistory.slice(tabHistory.length - TAB_HISTORY_MAX);
      }
    }
    const leaving = activeTabId && activeTabId !== id ? tabs.find(function (t) { return t.id === activeTabId; }) : null;
    if (leaving) window.UnreadTabs.left(leaving.unread, Date.now());
    activeTabId = id;

    tabs.forEach(function (t) {
      if (t.id === id) {
        t.lastUsed = ++useCounter;
        t.webview.classList.add("active-webview");
        t.tabEl.classList.add("active");
      } else {
        t.webview.classList.remove("active-webview");
        t.tabEl.classList.remove("active");
      }
    });

    updateNavButtons();
    updateAddressBar(true);
    updateZoomBadge();
    const activated = tabs.find(function (t) { return t.id === id; });
    if (activated) {
      setTabUnread(activated, false);
      _busEmit("tab:activated", describeTab(activated));
    }

    if (findActive && findInput.value) {
      const wv = getActiveWebview();
      if (wv) {
        findMatchCount.textContent = "";
        try { wv.findInPage(findInput.value); } catch { /* ignore */ }
      }
    }
  }

  function closeTab(id) {
    const idx = tabs.findIndex(function (t) {
      return t.id === id;
    });
    if (idx === -1) return;

    if (tabs[idx].pinned) return;

    // Closing the last tab navigates home instead of leaving an empty window.
    // A last tab in a sign-in profile is replaced by a Default one instead, so
    // closing it really leaves that profile (and ends a Temporary session).
    if (tabs.length === 1) {
      if (!tabs[0].profileId) {
        tabs[0].webview.setAttribute("src", appSettings.defaultUrl);
        return;
      }
      createTab(appSettings.defaultUrl, { activate: true });
    }

    const tab = tabs[idx];

    if (activeTabId === id) {
      let nextId = null;
      // Walk back through history — stale IDs accumulate so we scan until finding one that still exists.
      while (tabHistory.length > 0) {
        const candidate = tabHistory.pop();
        if (
          candidate !== id &&
          tabs.some(function (t) {
            return t.id === candidate;
          })
        ) {
          nextId = candidate;
          break;
        }
      }
      if (!nextId) {
        const newIdx = idx > 0 ? idx - 1 : idx + 1;
        nextId = tabs[newIdx] ? tabs[newIdx].id : null;
      }
      if (nextId) activateTab(nextId);
    }

    tabHistory = tabHistory.filter(function (hId) { return hId !== id; });

    try {
      const closedUrl = tab.webview.getURL() || tab.webview.getAttribute("src");
      if (closedUrl) {
        closedTabHistory.push({ url: closedUrl, pinned: tab.pinned, index: idx, profile: tab.profileId });
        if (closedTabHistory.length > CLOSED_TAB_HISTORY_MAX) closedTabHistory.shift();
      }
    } catch { /* webview may not be ready */ }

    _busEmit("tab:closed", { tabId: id, webview: tab.webview });
    (tab._listeners || []).forEach(function (l) {
      try { l.target.removeEventListener(l.event, l.fn); } catch { /* ignore */ }
    });
    tab._listeners = [];
    tab.webview.remove();
    tab.tabEl.remove();
    tabs.splice(idx, 1);
    saveTabSession();
    // The last Temporary tab closed: forget its sign-ins (once any pop-out
    // from it has closed too) and start afresh next time.
    if (tab.profileId === Profiles.TEMP_ID && !tabs.some(function (t) { return t.profileId === Profiles.TEMP_ID; })) {
      window.backupAPI.endTemporaryProfile(tempPartition);
      tempPartition = Profiles.newTempPartition();
    }
  }

  // ==================== Tab Drag & Drop ======================================
  let draggedTabId = null;

  function clearTabDragIndicators() {
    for (let i = 0; i < tabs.length; i++) {
      tabs[i].tabEl.classList.remove(
        "tab-drag-over-left",
        "tab-drag-over-right",
      );
    }
  }

  function moveTab(fromId, toId, insertAfter) {
    if (fromId === toId) return;

    const fromIdx = tabs.findIndex(function (t) {
      return t.id === fromId;
    });
    const toIdx = tabs.findIndex(function (t) {
      return t.id === toId;
    });
    if (fromIdx === -1 || toIdx === -1) return;

    const movedTab = tabs.splice(fromIdx, 1)[0];

    // Re-find the target index after splicing out the moved tab; offset by 1 if inserting after.
    let newIdx = tabs.findIndex(function (t) { return t.id === toId; });
    if (insertAfter) newIdx = newIdx + 1;
    tabs.splice(newIdx, 0, movedTab);

    for (let i = 0; i < tabs.length; i++) {
      tabList.appendChild(tabs[i].tabEl);
    }

    saveTabSession();
  }

  // ==================== Tab Pin / Unpin ====================

  function pinTab(id) {
    const tab = tabs.find(function (t) { return t.id === id; });
    if (!tab || tab.pinned) return;
    tab.pinned = true;
    tab.tabEl.classList.add("tab-pinned");
    const closeBtn = tab.tabEl.querySelector(".tab-close");
    if (closeBtn) closeBtn.style.display = "none";

    const idx = tabs.indexOf(tab);
    if (idx > 0) {
      tabs.splice(idx, 1);
      let insertIdx = 0;
      while (insertIdx < tabs.length && tabs[insertIdx].pinned) insertIdx++;
      tabs.splice(insertIdx, 0, tab);
      for (let i = 0; i < tabs.length; i++) tabList.appendChild(tabs[i].tabEl);
    }

    saveTabSession();
    _busEmit("tab:updated", describeTab(tab));
  }

  function unpinTab(id) {
    const tab = tabs.find(function (t) { return t.id === id; });
    if (!tab || !tab.pinned) return;
    tab.pinned = false;
    tab.tabEl.classList.remove("tab-pinned");
    const closeBtn = tab.tabEl.querySelector(".tab-close");
    if (closeBtn) closeBtn.style.display = "";
    saveTabSession();
    _busEmit("tab:updated", describeTab(tab));
  }

  // Puts a tab at `index` in the tab bar, kept after the pinned tabs unless it
  // is pinned itself and before them otherwise.
  function placeTabAt(tab, index) {
    const from = tabs.indexOf(tab);
    if (from === -1) return;
    tabs.splice(from, 1);
    let pinnedCount = 0;
    while (pinnedCount < tabs.length && tabs[pinnedCount].pinned) pinnedCount++;
    let to = Math.max(0, Math.min(index, tabs.length));
    to = tab.pinned ? Math.min(to, pinnedCount) : Math.max(to, pinnedCount);
    tabs.splice(to, 0, tab);
    for (let i = 0; i < tabs.length; i++) tabList.appendChild(tabs[i].tabEl);
    saveTabSession();
  }

  // Ctrl+Shift+T and the tab menu: opens the most recently closed tab where it was.
  function reopenClosedTab() {
    const closed = closedTabHistory.pop();
    if (!closed) return;
    const tab = createTab(closed.url, { activate: true, pinned: closed.pinned, profile: usableProfile(closed.profile) });
    if (typeof closed.index === "number") placeTabAt(tab, closed.index);
  }

  // Opens a copy of a tab's page right after it, as browsers do. The copy
  // starts unpinned so it can be closed.
  function duplicateTab(tabId) {
    const url = getTabUrl(tabId);
    if (!url) return;
    const source = tabs.find(function (t) { return t.id === tabId; });
    const copy = createTab(url, { activate: true, profile: source ? source.profileId : "" });
    if (source) placeTabAt(copy, tabs.indexOf(source) + 1);
  }

  // Opens a tab's page again in another sign-in profile, in its place (same
  // position, pinned state and focus), and closes the old one.
  function reopenTabInProfile(tabId, profileId) {
    const source = tabs.find(function (t) { return t.id === tabId; });
    if (!source || source.profileId === profileId) return;
    const url = getTabUrl(tabId) || source.webview.getAttribute("src") || appSettings.defaultUrl;
    const wasActive = activeTabId === tabId;
    const wasPinned = source.pinned;
    const index = tabs.indexOf(source);
    const copy = createTab(url, { activate: wasActive, pinned: wasPinned, profile: usableProfile(profileId) });
    placeTabAt(copy, index);
    if (wasPinned) unpinTab(tabId);
    closeTab(tabId);
  }

  // ==================== Tab Context Menu ====================
  const tabContextMenu = document.getElementById("tab-context-menu");
  let contextMenuTabId = null; // which tab was right-clicked

  function getTabUrl(tabId) {
    const tab = tabs.find(function (t) {
      return t.id === tabId;
    });
    if (!tab) return null;
    try {
      return tab.webview.getURL();
    } catch {
      return null;
    }
  }

  // "Copy Ticket Link" in the tab menu. Shown for pages on a site plugin's hosts
  // or the Home URL's host; the site's recordLink(url) turns the page URL into a
  // clean link to the open record (no view or filter parameters). Returns
  // { show, link } where link is null when no record is open there.
  function recordLinkForUrl(url) {
    let parsed;
    try { parsed = new URL(url); } catch { return { show: false, link: null }; }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return { show: false, link: null };
    let onHomeHost = false;
    try { onHomeHost = parsed.hostname === new URL(appSettings.defaultUrl).hostname; } catch { /* no home page */ }
    const site = siteForUrl(url);
    if (!site && !onHomeHost) return { show: false, link: null };
    let link = null;
    if (site && typeof site.recordLink === "function") {
      try {
        const out = site.recordLink(url);
        if (typeof out === "string" && isWebUrl(out)) link = out;
      } catch (err) { console.error("[Sites] " + site.id + " recordLink:", err); }
    }
    return { show: true, link: link };
  }

  // Items plugins add to the tab menu (pluginAPI.ui.addTabMenuItem). They show
  // after Pin/Unpin; onClick gets { tabId, webview, url, title } for the tab.
  const tabMenuPluginItems = document.getElementById("tab-menu-plugin-items");
  const pluginTabMenuItems = new Map();

  function addTabMenuItem(opts) {
    if (!opts || typeof opts.onClick !== "function") throw new Error("addTabMenuItem: onClick is required");
    const id = String(opts.id || "");
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(id)) throw new Error("addTabMenuItem: invalid id \"" + id + "\"");
    if (pluginTabMenuItems.has(id)) throw new Error("addTabMenuItem: duplicate id \"" + id + "\"");
    const el = document.createElement("div");
    el.className = "context-menu-item";
    el.dataset.action = "plugin";
    el.dataset.pluginItem = id;
    el.textContent = (opts.icon ? String(opts.icon) + " " : "") + String(opts.label || id);
    if (opts.title) el.title = String(opts.title);
    if (!tabMenuPluginItems.childElementCount) {
      const sep = document.createElement("div");
      sep.className = "context-menu-separator";
      tabMenuPluginItems.appendChild(sep);
    }
    tabMenuPluginItems.appendChild(el);
    tabMenuPluginItems.hidden = false;
    pluginTabMenuItems.set(id, { el: el, onClick: opts.onClick, isVisible: opts.isVisible });
    return {
      remove: function () {
        el.remove();
        pluginTabMenuItems.delete(id);
        if (!pluginTabMenuItems.size) { tabMenuPluginItems.textContent = ""; tabMenuPluginItems.hidden = true; }
      },
    };
  }

  function tabInfo(tabId) {
    const tab = tabs.find(function (t) { return t.id === tabId; });
    return tab ? describeTab(tab) : null;
  }

  function showTabContextMenu(e, tabId) {
    e.preventDefault();
    contextMenuTabId = tabId;

    const ctxTab = tabs.find(function (t) { return t.id === tabId; });
    const isTabPinned = ctxTab && ctxTab.pinned;
    const pinItem = tabContextMenu.querySelector('[data-action="pin"]');
    const unpinItem = tabContextMenu.querySelector('[data-action="unpin"]');
    if (pinItem) pinItem.style.display = isTabPinned ? "none" : "";
    if (unpinItem) unpinItem.style.display = isTabPinned ? "" : "none";
    const info = tabInfo(tabId);
    pluginTabMenuItems.forEach(function (item) {
      let show = true;
      if (typeof item.isVisible === "function") {
        try { show = item.isVisible(info) !== false; } catch (err) { console.error("[TabMenu]", err); }
      }
      item.el.style.display = show ? "" : "none";
    });

    const linkItem = tabContextMenu.querySelector('[data-action="copy-record-link"]');
    if (linkItem) {
      const rl = recordLinkForUrl(getTabUrl(tabId));
      linkItem.style.display = rl.show ? "" : "none";
      linkItem.classList.toggle("disabled", !rl.link);
      linkItem.title = rl.link ? rl.link : "No ticket is open in this tab";
    }

    // While MSP++ handles links, "default browser" would be MSP++ itself.
    const browserItem = tabContextMenu.querySelector('[data-action="open-browser"]');
    if (browserItem) {
      window.backupAPI.getLinkBrowserName().then(function (name) {
        browserItem.textContent = "\u{1F310} Open in " + (name || "Default Browser");
      }).catch(function () { /* keep the label */ });
    }

    tabContextMenu.style.left = e.clientX + "px";
    tabContextMenu.style.top = e.clientY + "px";
    tabContextMenu.classList.add("visible");

    const rect = tabContextMenu.getBoundingClientRect();
    if (rect.right > window.innerWidth) {
      tabContextMenu.style.left =
        window.innerWidth - rect.width - MENU_EDGE_PADDING + "px";
    }
    if (rect.bottom > window.innerHeight) {
      tabContextMenu.style.top =
        window.innerHeight - rect.height - MENU_EDGE_PADDING + "px";
    }
  }

  function hideTabContextMenu() {
    tabContextMenu.classList.remove("visible");
    contextMenuTabId = null;
  }

  document.addEventListener("click", function (e) {
    if (!e.target.closest("#tab-context-menu")) {
      hideTabContextMenu();
    }
    if (!e.target.closest("#profile-menu") && !e.target.closest("#btn-new-tab-profile") &&
        !(e.target.closest(".context-menu-item") && e.target.closest("#tab-context-menu"))) {
      hideProfileMenu();
    }
    if (!e.target.closest("#downloads-panel") && !e.target.closest("#btn-downloads")) {
      closeDownloadsPanel();
    }
    // A click on a Dismiss button re-renders the list, so its target is already
    // detached by now and closest() can't find the panel. Ignore those.
    if (e.target.isConnected !== false && !e.target.closest("#notifications-panel") && !e.target.closest("#btn-notifications")) {
      closeNotificationsPanel();
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      hideTabContextMenu();
      hideProfileMenu();
      closeDownloadsPanel();
      closeNotificationsPanel();
      if (findActive) hideFindBar();
      if (confirmOverlay.classList.contains("visible")) closeConfirm(false);
    }
  });

  tabContextMenu.addEventListener("click", function (e) {
    const item = e.target.closest(".context-menu-item");
    if (!item || !contextMenuTabId) return;
    if (item.classList.contains("disabled")) return;

    const action = item.dataset.action;
    const targetTabId = contextMenuTabId;
    const menuRect = tabContextMenu.getBoundingClientRect();
    const menuX = menuRect.left;
    const menuY = menuRect.top;
    hideTabContextMenu();

    if (action === "plugin") {
      const entry = pluginTabMenuItems.get(item.dataset.pluginItem);
      const info = tabInfo(targetTabId);
      if (entry && info) {
        try {
          const result = entry.onClick(info);
          if (result && typeof result.catch === "function") result.catch(function (err) { console.error("[TabMenu]", err); });
        } catch (err) { console.error("[TabMenu]", err); }
      }
      return;
    }

    switch (action) {
      case "refresh": {
        const tab = tabs.find(function (t) { return t.id === targetTabId; });
        if (tab) try { tab.webview.reload(); } catch { /* ignore */ }
        break;
      }

      case "reopen-closed":
        reopenClosedTab();
        break;

      case "copy-url": {
        const urlToCopy = getTabUrl(targetTabId);
        if (urlToCopy) navigator.clipboard.writeText(urlToCopy).catch(() => {});
        break;
      }

      case "copy-record-link": {
        const link = recordLinkForUrl(getTabUrl(targetTabId)).link;
        if (link) navigator.clipboard.writeText(link).catch(() => {});
        break;
      }

      case "open-browser": {
        const url = getTabUrl(targetTabId);
        if (url) {
          window.backupAPI.openInBrowser(url);
        }
        break;
      }

      case "open-window": {
        const url = getTabUrl(targetTabId);
        const tab = tabs.find(function (t) { return t.id === targetTabId; });
        if (isWebUrl(url)) window.backupAPI.openInNewWindow(url, tab ? partitionForProfile(tab.profileId) : "");
        break;
      }

      case "reopen-profile": {
        const tab = tabs.find(function (t) { return t.id === targetTabId; });
        if (tab) {
          showProfileMenu(menuX, menuY, tab.profileId, function (profileId) {
            reopenTabInProfile(targetTabId, profileId);
          });
        }
        break;
      }

      case "duplicate":
        duplicateTab(targetTabId);
        break;

      case "pin":
        pinTab(targetTabId);
        break;

      case "unpin":
        unpinTab(targetTabId);
        break;

      case "close":
        closeTab(targetTabId);
        break;

      case "close-others": {
        const otherIds = tabs
          .filter(function (t) {
            return t.id !== targetTabId;
          })
          .map(function (t) {
            return t.id;
          });
        // Close in reverse order so index shifting doesn't skip tabs,
        // and the kept tab never becomes the "last tab" mid-loop.
        for (let i = otherIds.length - 1; i >= 0; i--) {
          closeTab(otherIds[i]);
        }
        break;
      }

      case "close-right": {
        const targetIdx = tabs.findIndex(function (t) {
          return t.id === targetTabId;
        });
        if (targetIdx !== -1) {
          const rightIds = tabs.slice(targetIdx + 1).map(function (t) {
            return t.id;
          });
          // Close in reverse order so index shifting doesn't skip tabs
          for (let j = rightIds.length - 1; j >= 0; j--) {
            closeTab(rightIds[j]);
          }
        }
        break;
      }
    }
  });

  btnNewTab.addEventListener("click", function () {
    createTab(appSettings.defaultUrl, { activate: true });
  });

  // New tab in a sign-in profile: the ▾ beside + or right-click on +.
  function newTabInProfile(profileId) {
    createTab(appSettings.defaultUrl, { activate: true, profile: usableProfile(profileId) });
  }
  function showNewTabProfileMenu(anchor) {
    const r = anchor.getBoundingClientRect();
    showProfileMenu(r.left, r.bottom + 2, null, newTabInProfile);
  }
  btnNewTabProfile.addEventListener("click", function (e) {
    e.stopPropagation();
    if (profileMenu.classList.contains("visible")) { hideProfileMenu(); return; }
    showNewTabProfileMenu(btnNewTabProfile);
  });
  btnNewTab.addEventListener("contextmenu", function (e) {
    e.preventDefault();
    showNewTabProfileMenu(btnNewTab);
  });
  // Clicks inside a page don't reach this document; close the menu when a page takes focus.
  window.addEventListener("blur", hideProfileMenu);

  // Double-clicking an empty part of the tab bar opens a new tab, like a browser.
  document.getElementById("tab-bar").addEventListener("dblclick", function (e) {
    if (e.target.closest(".tab-item, button")) return;
    createTab(appSettings.defaultUrl, { activate: true });
  });

  // openerWebContentsId: the page that opened the link, when it was a tab's page.
  // background: the link was middle-clicked or Ctrl+clicked. Those open behind
  // the current tab only with Settings > Tabs & Windows > "Middle-Click Opens Links in
  // Background"; by default every new tab is switched to.
  // partition: the sign-in profile of the page the link came from. The new tab
  // stays in the opener tab's profile, or that page's when it was a pop-out.
  window.backupAPI.onOpenInNewTab(function (url, openerWebContentsId, background, partition, invert) {
    console.log("[Tab] Opening in new tab:", url);
    let opener = null;
    if (openerWebContentsId) {
      for (let i = 0; i < tabs.length; i++) {
        try {
          if (tabs[i].webview.getWebContentsId() === openerWebContentsId) { opener = tabs[i]; break; }
        } catch { /* webview may not be ready */ }
      }
    }
    const profile = opener ? opener.profileId : profileForPartition(partition);
    const stayHere = window.LinkClick.opensInBackground(background, invert, appSettings.linkClickBackground) && tabs.length > 0;
    createTab(url, { activate: !stayHere, openerTabId: opener ? opener.id : null, profile: profile });
  });

  // A link clicked in another app: always a new tab in front, in the profile of
  // the most recently used tab on that site (never Temporary).
  window.backupAPI.onOpenExternalLink(function (link) {
    if (!link || !isWebUrl(link.url)) return;
    createTab(link.url, { activate: true, profile: window.LinkClick.profileForHost(tabs.map(function (t) {
      let url;
      try { url = t.webview.getURL(); } catch { url = t.webview.getAttribute("src") || ""; }
      return { url: url, profile: t.profileId, lastUsed: t.lastUsed || 0 };
    }), link.host, Profiles.TEMP_ID) });
  });

  window.backupAPI.onWebviewClose(function (webContentsId) {
    console.log(
      "[Tab] Webview close request for webContentsId:",
      webContentsId,
    );
    for (let i = 0; i < tabs.length; i++) {
      try {
        if (tabs[i].webview.getWebContentsId() === webContentsId) {
          console.log("[Tab] Closing tab:", tabs[i].id);
          closeTab(tabs[i].id);
          return;
        }
      } catch {
        /* webview may not be ready */
      }
    }
  });

  async function initTabs() {
    try {
      await reopenSavedTabs();
    } finally {
      tabsRestored = true;
    }
  }

  async function reopenSavedTabs() {
    try {
      // { tabs: [{ url, pinned, profile? }], openHome, homeUrl } — see tabsToRestore
      // in utils.js. main.js has dropped profiles that no longer exist.
      const saved = await window.backupAPI.loadTabs();
      const list = (saved && Array.isArray(saved.tabs)) ? saved.tabs : [];
      const openHome = !saved || saved.openHome !== false || list.length === 0;
      list.forEach(function (item, i) {
        createTab(item.url, { activate: !openHome && i === 0, pinned: !!item.pinned, profile: item.profile || "" });
      });
      if (list.length) console.log("[Tab] Restored " + list.length + " tab(s) from previous session");
      if (openHome) createTab((saved && saved.homeUrl) || appSettings.defaultUrl);
      return;
    } catch (err) {
      console.error("[Tab] Error loading saved tabs:", err);
    }
    createTab(appSettings.defaultUrl);
  }

  // Links from other apps are held until the saved tabs are back.
  initTabs().then(function () { window.backupAPI.externalLinksReady(); });

  // ==================== Back / Forward Navigation ====================
  btnBack.addEventListener("click", function () {
    const wv = getActiveWebview();
    if (wv) try { wv.goBack(); } catch { /* ignore */ }
  });

  btnForward.addEventListener("click", function () {
    const wv = getActiveWebview();
    if (wv) try { wv.goForward(); } catch { /* ignore */ }
  });

  // Right-click or hold Back/Forward for the tab's page history.
  window.NavHistory.attach({
    backBtn: btnBack,
    forwardBtn: btnForward,
    getHistory: function () {
      const wv = getActiveWebview();
      return wv ? window.backupAPI.getNavHistory(wv.getWebContentsId()) : null;
    },
    goToIndex: function (i) {
      const wv = getActiveWebview();
      if (wv) wv.goToIndex(i);
    },
  });

  btnRefresh.addEventListener("click", function () {
    const wv = getActiveWebview();
    if (wv) try { wv.reload(); } catch { /* ignore */ }
  });

  // ==================== Find in Page ====================
  // Ctrl+F on an open bar selects its text again, as in browsers; Escape or ✕ closes it.
  function showFindBar() {
    // A page in a tab holds focus apart from the app window, so take it back first.
    const wv = getActiveWebview();
    if (wv) try { wv.blur(); } catch { /* ignore */ }
    window.focus();
    if (findActive) { findInput.focus(); findInput.select(); return; }
    findBar.classList.add("visible");
    findInput.focus();
    findInput.select();
    findActive = true;
    if (findInput.value) runFind(false);
  }

  function hideFindBar() {
    findBar.classList.remove("visible");
    findMatchCount.textContent = "";
    findActive = false;
    const wv = getActiveWebview();
    if (wv) try { wv.stopFindInPage("clearSelection"); } catch { /* ignore */ }
  }

  function runFind(findNext) {
    const text = findInput.value;
    const wv = getActiveWebview();
    if (!wv) return;
    if (!text) {
      findMatchCount.textContent = "";
      try { wv.stopFindInPage("clearSelection"); } catch { /* ignore */ }
      return;
    }
    try { wv.findInPage(text, { forward: true, findNext }); } catch { /* ignore */ }
  }

  findInput.addEventListener("input", function () {
    runFind(false);
  });

  findInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) {
        const wv = getActiveWebview();
        if (wv && findInput.value) {
          try { wv.findInPage(findInput.value, { forward: false, findNext: true }); } catch { /* ignore */ }
        }
      } else {
        runFind(true);
      }
    } else if (e.key === "Escape") {
      hideFindBar();
    }
  });

  btnFindPrev.addEventListener("click", function () {
    const wv = getActiveWebview();
    if (wv && findInput.value) {
      try { wv.findInPage(findInput.value, { forward: false, findNext: true }); } catch { /* ignore */ }
    }
  });

  btnFindNext.addEventListener("click", function () { runFind(true); });
  btnFindClose.addEventListener("click", hideFindBar);

  // ==================== Customize Layout ====================
  //
  // Edit Mode: drag side panel tabs between the four panes and bar strip slots into
  // a new order, then Done (saves) or Cancel. The rules and the controller are in
  // panel-layout.js and layout-editor.js; this connects them to the page.
  const layoutOverlay = document.getElementById("layout-edit-overlay");

  // Draws a layout without saving it.
  function previewLayout(layout) {
    PanelLayout.LAYOUT_KEYS.forEach(function (k) { appSettings[k] = layout[k]; });
    applySidePanelSide();
    applySidePanelWidths();
    layoutSidePanel();
    layoutBarStrip();
  }

  function paneItems(pane) {
    return Array.from(pane.tabsEl.children).map(function (b) {
      const tab = sidePanelTabs.find(function (t) { return t.button === b; });
      return tab ? { id: tab.id, el: tab.button } : null;
    }).filter(Boolean);
  }

  function stripItems() {
    return Array.from(barStripEl.children).map(function (node) {
      const slot = barSlots.find(function (s) { return s.el === node; });
      return slot && slot.visible ? { id: slot.id, el: slot.el } : null;
    }).filter(Boolean);
  }

  let tabDragTimer = null;
  layoutEditor = window.LayoutEditor.create({
    doc: document,
    getLayout: function () { return appSettings; },
    previewLayout: previewLayout,
    saveLayout: function (changes) {
      Object.assign(appSettings, changes);
      window.backupAPI.saveSettings(changes);
    },
    getRegions: function () {
      const panes = [];
      if (appSettings.sidePanelEnabled !== false) {
        SIDE_PANE_LIST.forEach(function (pane) {
          if (pane.dock === docks.second && !secondDockFits) return;
          panes.push({ id: pane.id, el: pane.header, items: function () { return paneItems(pane); } });
        });
      }
      return {
        panes: panes,
        strip: visibleBarSlots().length ? { el: barStripEl, items: stripItems } : null,
        allTabIds: function () { return PanelLayout.applySavedOrder(sidePanelTabs.map(function (t) { return t.id; }), appSettings.sidePanelTabOrder); },
        allSlotIds: function () { return orderedBarSlots().map(function (s) { return s.id; }); },
      };
    },
    setEditing: function (on) {
      document.body.classList.toggle("layout-editing", on);
      layoutOverlay.hidden = !on;
      tabs.forEach(function (t) { t.webview.style.pointerEvents = on ? "none" : ""; });
      hideSidePanelTabMenu();
      updateSidePanelVisibility();
    },
    setTabDragging: function (on) {
      // Changing the page inside dragstart makes Chromium drop the drag, so show the
      // drop places just after it.
      clearTimeout(tabDragTimer);
      if (!on) document.body.classList.remove("side-tab-dragging");
      else tabDragTimer = setTimeout(function () { document.body.classList.add("side-tab-dragging"); }, 0);
    },
    canUseSecondPanel: function () { return secondDockFits; },
    sidePanelOn: function () { return appSettings.sidePanelEnabled !== false; },
  });

  layoutEditor.wireRegions(); // tabs added before now can be dragged too

  function startLayoutEdit() {
    layoutEditor.enter();
  }
  window.backupAPI.onLayoutEdit(startLayoutEdit);

  // ==================== Panel Toggle ====================
  let panelCollapsed = false;

  function togglePanel() {
    if (appSettings.sidePanelEnabled === false || sidePanelTabs.length === 0) return;

    panelCollapsed = !panelCollapsed;
    updateSidePanelVisibility();

    appSettings.panelCollapsed = panelCollapsed;
    window.backupAPI.saveSettings({ panelCollapsed: panelCollapsed });
  }

  DOCK_LIST.forEach(function (dock) { dock.toggle.addEventListener("click", togglePanel); });
  btnExpand.addEventListener("click", togglePanel);

  // ==================== Panel Resize ====================
  // Each panel has its own drag bar on the edge facing the page; its width is saved
  // when the drag ends.
  DOCK_LIST.forEach(function (dock) {
    dock.handle.addEventListener("mousedown", function (e) {
      resizingDock = dock;
      document.body.style.cursor = "col-resize";
      tabs.forEach(function (t) { t.webview.style.pointerEvents = "none"; });
      e.preventDefault();
    });
  });

  document.addEventListener("mousemove", function (e) {
    if (!resizingDock) return;
    const rect = document.getElementById("app-container").getBoundingClientRect();
    const width = PanelLayout.widthFromPointer(dockSide(resizingDock), e.clientX, rect.left, rect.right);
    resizingDock.el.style.width = width + "px";
    resizingDock.liveWidth = width;
  });

  document.addEventListener("mouseup", function () {
    if (!resizingDock) return;
    const dock = resizingDock;
    resizingDock = null;
    document.body.style.cursor = "";
    tabs.forEach(function (t) { t.webview.style.pointerEvents = ""; });
    if (typeof dock.liveWidth === "number") {
      const widths = Object.assign({}, appSettings.sidePanelWidths, { [dock.name]: dock.liveWidth });
      appSettings.sidePanelWidths = widths;
      window.backupAPI.saveSettings({ sidePanelWidths: widths });
      dock.liveWidth = undefined;
      layoutSidePanel(); // a wider panel can leave no room for the second one
    }
  });

  // The window got narrower or wider: the second panel folds into the main one
  // when there is no room for both (see secondDockFits).
  let secondFitFrame = 0;
  window.addEventListener("resize", function () {
    if (secondFitFrame) return;
    secondFitFrame = requestAnimationFrame(function () {
      secondFitFrame = 0;
      if (measureSecondDockFits() !== secondDockFits) layoutSidePanel();
    });
  });

  // ==================== Focus Management ======================================
  // The <webview> guest process holds OS-level focus independently of the renderer.
  // Native confirm()/alert() hand focus to the guest and never return it, which is
  // why we use a custom in-page confirm dialog instead of the native one.

  // Mousedown on the panel explicitly reclaims focus before the user's click lands,
  // so inputs and the contenteditable respond immediately without a second click.
  DOCK_LIST.forEach(function (dock) {
    dock.el.addEventListener("mousedown", function () {
      const webview = getActiveWebview();
      if (webview) webview.blur();
      window.focus();
    });
  });

  // Elements declared at the top of DOMContentLoaded so the Escape keydown handler can access them.
  function showConfirm(message, defaultYes = false) {
    return new Promise(function (resolve) {
      confirmResolve = resolve;
      confirmMessage.textContent = message;
      confirmOverlay.classList.add("visible");
      (defaultYes ? confirmYes : confirmNo).focus();
    });
  }

  function closeConfirm(result) {
    confirmOverlay.classList.remove("visible");
    if (confirmResolve) {
      confirmResolve(result);
      confirmResolve = null;
    }
  }

  confirmYes.addEventListener("click", function () {
    closeConfirm(true);
  });
  confirmNo.addEventListener("click", function () {
    closeConfirm(false);
  });
  confirmOverlay.addEventListener("click", function (e) {
    if (e.target === confirmOverlay) closeConfirm(false);
  });

  // ==================== Command Palette (Ctrl+K) ====================
  // One search box for open tabs, ticket numbers, addresses, side panel tabs,
  // app commands and settings. Plugins add commands and search providers with
  // pluginAPI.commands (docs/plugins.md); the Bookmarks Bar adds bookmarks.
  // Matching and the list itself are in command-palette.js.
  const paletteCommands = new Map();   // id → command (plugin-registered)
  const paletteProviders = new Map();  // id → { group, items(query) }
  let palettePlugins = [];             // from getPluginInfo, for the Settings items
  const PALETTE_PROVIDER_TIMEOUT_MS = 3000;

  window.backupAPI.getPluginInfo().then(function (info) {
    palettePlugins = (Array.isArray(info) ? info : []).filter(function (p) {
      return p && typeof p.id === "string";
    });
  }).catch(function () { /* the Settings items just leave plugins out */ });

  function openSettingsAt(target) {
    window.backupAPI.openSettingsWindow(target);
  }

  // The app's own commands. Shortcuts are shown beside them.
  function coreCommands() {
    const hasTab = !!activeTabId;
    const list = [
      { id: "tab.new", title: "New Tab", shortcut: "Ctrl+T", keywords: ["open tab"], run: function () { runTabShortcut({ action: "new-tab" }); } },
      hasTab && { id: "tab.close", title: "Close Tab", shortcut: "Ctrl+W", run: function () { runTabShortcut({ action: "close-tab" }); } },
      { id: "tab.reopen", title: "Reopen Closed Tab", shortcut: "Ctrl+Shift+T", keywords: ["undo close", "restore tab"], run: reopenClosedTab },
      hasTab && { id: "tab.reload", title: "Reload Tab", shortcut: "Ctrl+R", keywords: ["refresh"], run: function () { const wv = getActiveWebview(); if (wv) try { wv.reload(); } catch { /* ignore */ } } },
      hasTab && { id: "tab.hard-reload", title: "Hard Reload Tab", shortcut: "Ctrl+Shift+R", keywords: ["refresh", "clear cache"], run: function () { const wv = getActiveWebview(); if (wv) try { wv.reloadIgnoringCache(); } catch { /* ignore */ } } },
      { id: "tab.refresh-all", title: "Refresh All Tabs", shortcut: "Ctrl+Alt+R", keywords: ["reload all"], run: function () { tabs.forEach(function (t) { try { t.webview.reload(); } catch { /* ignore */ } }); } },
      hasTab && { id: "tab.back", title: "Go Back", shortcut: "Alt+Left", run: function () { const wv = getActiveWebview(); if (wv) try { wv.goBack(); } catch { /* ignore */ } } },
      hasTab && { id: "tab.forward", title: "Go Forward", shortcut: "Alt+Right", run: function () { const wv = getActiveWebview(); if (wv) try { wv.goForward(); } catch { /* ignore */ } } },
      { id: "tab.new-temp", title: "New Temporary Tab", shortcut: "Ctrl+Shift+N", keywords: ["profile", "private", "incognito", "sign in"], run: function () { runTabShortcut({ action: "new-temp-tab" }); } },
      hasTab && { id: "tab.new-window", title: "Open Tab in New Window", keywords: ["pop out", "window"], run: function () {
        const url = getTabUrl(activeTabId);
        const tab = tabs.find(function (t) { return t.id === activeTabId; });
        if (isWebUrl(url)) window.backupAPI.openInNewWindow(url, tab ? partitionForProfile(tab.profileId) : "");
      } },
      hasTab && { id: "page.find", title: "Find in Page", shortcut: "Ctrl+F", keywords: ["search page"], run: showFindBar },
      { id: "app.address", title: "Focus Address Bar", shortcut: "Ctrl+L", keywords: ["url", "location"], run: focusAddressBar },
      sidePanelTabs.length > 0 && appSettings.sidePanelEnabled !== false && {
        id: "panel.toggle", title: panelCollapsed ? "Show Side Panel" : "Hide Side Panel", shortcut: "Ctrl+Shift+B",
        keywords: ["toggle side panel", "sidebar"], run: togglePanel,
      },
      sidePanelTabs.length > 0 && appSettings.sidePanelEnabled !== false && {
        id: "panel.side",
        title: dockHasTabs(docks.second) ? "Swap Side Panels" : (PanelLayout.sideOf(appSettings) === "left" ? "Move Side Panel to the Right" : "Move Side Panel to the Left"),
        keywords: ["side panel", "sidebar", "left", "right", "position", "dock", "layout"], run: toggleSidePanelSide,
      },
      { id: "layout.customize", title: "Customize Layout", keywords: ["edit mode", "rearrange", "move tabs", "move side panel", "layout", "second side panel"], run: startLayoutEdit },
      hasTab && { id: "zoom.in", title: "Zoom In", shortcut: "Ctrl+=", keywords: ["bigger", "larger"], run: function () { zoomWebview(getActiveWebview(), "in"); } },
      hasTab && { id: "zoom.out", title: "Zoom Out", shortcut: "Ctrl+-", keywords: ["smaller"], run: function () { zoomWebview(getActiveWebview(), "out"); } },
      hasTab && { id: "zoom.reset", title: "Actual Size", shortcut: "Ctrl+0", keywords: ["reset zoom", "100%"], run: function () { zoomWebview(getActiveWebview(), "reset"); } },
      { id: "app.updates", title: "Check for Updates", keywords: ["update", "version"], run: function () {
        window.backupAPI.checkForUpdates().catch(function (err) { console.warn("[Palette] Update check:", err && err.message); });
      } },
    ];
    return list.filter(Boolean).concat(profileCommands()).map(function (c) { return Object.assign({ group: "Commands" }, c); });
  }

  // "New Tab in <profile>" and "Reopen Tab in <profile>" for each sign-in profile.
  function profileCommands() {
    const list = [];
    const active = tabs.find(function (t) { return t.id === activeTabId; });
    const choices = [{ id: Profiles.DEFAULT_ID, name: "Default" }].concat(Profiles.profilesOf(appSettings));
    choices.forEach(function (p) {
      if (p.id) {
        list.push({ id: "profile.new." + p.id, title: "New Tab in " + p.name, subtitle: "Sign-in profile", keywords: ["profile", "account", "sign in"], run: function () { newTabInProfile(p.id); } });
      }
      if (active && active.profileId !== p.id) {
        list.push({ id: "profile.reopen." + (p.id || "default"), title: "Reopen Tab in " + p.name, subtitle: "Sign-in profile", keywords: ["profile", "account", "sign in", "switch"], run: function () { reopenTabInProfile(active.id, p.id); } });
      }
    });
    if (active && active.profileId !== Profiles.TEMP_ID) {
      list.push({ id: "profile.reopen.temp", title: "Reopen Tab in Temporary", subtitle: "Sign-in profile", keywords: ["profile", "private", "incognito"], run: function () { reopenTabInProfile(active.id, Profiles.TEMP_ID); } });
    }
    list.push({ id: "settings.profiles", title: "Settings: Profiles", keywords: ["sign-in profiles", "accounts", "tenants"], run: function () { openSettingsAt({ panel: "sign-in", section: "profiles-section" }); } });
    return list;
  }

  function settingsCommands() {
    const list = [
      { id: "settings.open", title: "Open Settings", shortcut: "Ctrl+,", keywords: ["preferences", "options"], run: function () { openSettingsAt(); } },
      { id: "settings.plugins", title: "Settings: Manage Plugins", keywords: ["turn plugins on or off", "import plugin"], run: function () { openSettingsAt({ panel: "plugins" }); } },
      { id: "settings.browse-plugins", title: "Settings: Browse Plugins", keywords: ["plugin directory", "install plugin", "update plugins"], run: function () { openSettingsAt({ panel: "browse" }); } },
    ];
    // One command per Settings page, and one for each part of a page.
    window.SettingsPages.PAGES.slice().reverse().forEach(function (page) {
      list.splice(1, 0, { id: "settings." + page.id, title: "Settings: " + page.label, keywords: page.keywords.slice(), run: function () { openSettingsAt({ panel: page.id }); } });
      page.sections.forEach(function (section) {
        if (section.title === page.label) return;
        list.push({ id: "settings." + page.id + "." + section.id, title: "Settings: " + section.title, subtitle: page.label, keywords: section.keywords.slice(), run: function () { openSettingsAt({ panel: page.id, section: section.id }); } });
      });
    });
    palettePlugins.forEach(function (p) {
      list.push({
        id: "settings.plugin." + p.id,
        title: "Settings: " + (p.name || p.id),
        subtitle: p.enabled === false ? "Plugin is turned off" : (p.description || ""),
        keywords: [p.id],
        run: function () { openSettingsAt({ plugin: p.id }); },
      });
    });
    return list.map(function (c) { return Object.assign({ group: "Settings" }, c); });
  }

  function tabItems() {
    return tabs.map(function (t) {
      const url = getTabUrl(t.id) || "";
      let host = "";
      try { host = new URL(url).hostname; } catch { /* blank tab */ }
      return {
        id: "tab:" + t.id,
        group: "Tabs",
        title: t.title || host || "New Tab",
        subtitle: url && url !== "about:blank" ? url : "",
        keywords: host ? [host] : [],
        shortcut: t.id === activeTabId ? "Current tab" : (t.pinned ? "Pinned" : ""),
        run: function () { activateTab(t.id); },
      };
    });
  }

  function sidePanelItems() {
    if (appSettings.sidePanelEnabled === false) return [];
    return sidePanelTabs.map(function (t) {
      const label = t.button.querySelector(".side-panel-tab-label");
      const name = (label && label.textContent) || t.id;
      return {
        id: "panel:" + t.id,
        group: "Side Panel",
        title: "Show " + name,
        keywords: [name, "side panel " + name],
        run: function () {
          activateSidePanelTab(t.id);
          if (panelCollapsed) togglePanel();
        },
      };
    });
  }

  // "12345", "CW-12345" or an address typed in the palette: open it right away.
  function typedItems(query) {
    const out = [];
    if (!query) return out;
    const ticket = ticketAddressFor(query);
    if (ticket) {
      out.push({
        id: "go:ticket", pinned: true, group: "Go to",
        title: "Open ticket " + query, subtitle: ticket, shortcut: "Ticket",
        run: function () { navigateActiveTab(ticket); },
        runInNewTab: function () { createTab(ticket, { activate: true }); },
      });
    }
    const url = window.AddressBar.parseAddress(query);
    if (url && url !== ticket) {
      out.push({
        id: "go:url", pinned: true, group: "Go to",
        title: "Go to " + url, subtitle: "Ctrl+Enter opens it in a new tab",
        run: function () { navigateActiveTab(url); },
        runInNewTab: function () { createTab(url, { activate: true }); },
      });
    }
    return out;
  }

  // Asks each plugin provider for its items. Arrays count now; promises are
  // added when they answer (or dropped after the provider's timeout,
  // PALETTE_PROVIDER_TIMEOUT_MS unless it asked for longer).
  function providerItems(query) {
    const now = [];
    const more = [];
    paletteProviders.forEach(function (p) {
      let res;
      try { res = p.items(query); } catch (err) {
        console.error("[Palette] Provider " + p.id + " failed:", err);
        return;
      }
      const clean = function (items) {
        return (Array.isArray(items) ? items : []).slice(0, 100).map(function (it, i) {
          const c = window.CommandPalette.sanitizeCommand(Object.assign({ id: "item-" + i, group: p.group }, it), p.id + ":");
          return c;
        }).filter(Boolean);
      };
      if (res && typeof res.then === "function") {
        more.push(Promise.race([
          res,
          new Promise(function (resolve) { setTimeout(function () { resolve([]); }, p.timeout || PALETTE_PROVIDER_TIMEOUT_MS); }),
        ]).then(clean));
      } else {
        now.push.apply(now, clean(res));
      }
    });
    return { now, more };
  }

  function paletteItems(query) {
    const fromProviders = providerItems(query);
    const items = typedItems(query)
      .concat(tabItems())
      .concat(fromProviders.now)
      .concat(sidePanelItems())
      .concat(coreCommands())
      .concat(Array.from(paletteCommands.values()))
      .concat(settingsCommands());
    return { items: items, more: fromProviders.more };
  }

  const palette = window.CommandPalette.create({
    overlay: document.getElementById("command-palette"),
    input: document.getElementById("command-palette-input"),
    list: document.getElementById("command-palette-list"),
  }, paletteItems);

  function openPalette(text) {
    // A page in a tab holds focus apart from the app window, so take it back first.
    const wv = getActiveWebview();
    if (wv) try { wv.blur(); } catch { /* ignore */ }
    window.focus();
    hideTabContextMenu();
    palette.open(text);
  }

  // pluginAPI.commands: see docs/plugins.md.
  function makeCommandsFacade() {
    return Object.freeze({
      // { id, title, subtitle?, group?, keywords?, shortcut?, run, runInNewTab? }
      // → a function that removes it. A second command with the same id replaces the first.
      register: function (opts) {
        const cmd = window.CommandPalette.sanitizeCommand(opts, "plugin:");
        if (!cmd) throw new Error("commands.register: needs an id ([a-z0-9:_.-]), a title and a run function");
        paletteCommands.set(cmd.id, cmd);
        palette.refresh();
        return function () {
          if (paletteCommands.get(cmd.id) === cmd) paletteCommands.delete(cmd.id);
        };
      },
      // { id, group?, items(query), timeout? } where items returns an array of
      // commands (or a promise of one) for what is typed, "" when nothing is.
      // timeout: ms to wait for a promise (1000 to 15000, default 3000).
      // → a function that removes it.
      addProvider: function (opts) {
        const id = opts && typeof opts.id === "string" ? opts.id : "";
        if (!/^[a-z0-9][a-z0-9_-]{0,62}$/i.test(id)) throw new Error("commands.addProvider: invalid id");
        if (typeof opts.items !== "function") throw new Error("commands.addProvider: items must be a function");
        const timeout = Number.isFinite(opts.timeout) ? Math.min(15000, Math.max(1000, opts.timeout)) : 0;
        const provider = { id, group: typeof opts.group === "string" && opts.group ? opts.group.slice(0, 40) : "Results", items: opts.items, timeout };
        paletteProviders.set(id, provider);
        palette.refresh();
        return function () {
          if (paletteProviders.get(id) === provider) paletteProviders.delete(id);
        };
      },
      // Opens the palette, optionally with text already typed.
      open: function (text) { openPalette(typeof text === "string" ? text : ""); },
      close: function () { palette.close(); },
    });
  }

  // ==================== Keyboard Shortcuts ====================
  // Runs a tab shortcut from tab-shortcuts.js, whether pressed in the app's own
  // window or in a page (relayed by the main process).
  function runTabShortcut(shortcut) {
    if (!shortcut) return;
    switch (shortcut.action) {
      case "new-tab": createTab(appSettings.defaultUrl, { activate: true }); return;
      case "new-temp-tab": createTab(appSettings.defaultUrl, { activate: true, profile: Profiles.TEMP_ID }); return;
      case "close-tab": if (activeTabId) closeTab(activeTabId); return;
      case "reopen-closed": reopenClosedTab(); return;
      case "find": showFindBar(); return;
      case "command-palette": if (palette.isOpen()) palette.close(); else openPalette(""); return;
    }
    const activeIdx = tabs.findIndex(function (t) { return t.id === activeTabId; });
    const target = window.TabShortcuts.targetTabIndex(shortcut, activeIdx, tabs.length);
    if (target !== -1) activateTab(tabs[target].id);
  }

  document.addEventListener("keydown", function (e) {
    if (e.ctrlKey && e.shiftKey && (e.key === "B" || e.key === "b")) {
      e.preventDefault();
      togglePanel();
    }
    if (e.ctrlKey && !e.shiftKey && e.key === ",") {
      e.preventDefault();
      window.backupAPI.openSettingsWindow();
    }
    if (e.altKey && e.key === "ArrowLeft") {
      e.preventDefault();
      const wv = getActiveWebview();
      if (wv) try { wv.goBack(); } catch { /* ignore */ }
    }
    if (e.altKey && e.key === "ArrowRight") {
      e.preventDefault();
      const wv = getActiveWebview();
      if (wv) try { wv.goForward(); } catch { /* ignore */ }
    }
    if (e.key === "F5" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      const wv = getActiveWebview();
      if (wv) try { wv.reload(); } catch { /* ignore */ }
    }
    const shortcut = window.TabShortcuts.tabShortcutForKey(e);
    if (shortcut) {
      // preventDefault also keeps the Window menu's Ctrl+W from closing the app.
      e.preventDefault();
      // Ctrl+W does nothing while typing in the side panel, so a slip doesn't close the tab.
      if (shortcut.action === "close-tab" && isTypingInSidePanel()) return;
      runTabShortcut(shortcut);
    }
  });

  // Shortcuts pressed while a page in a tab has focus come from the main process.
  window.backupAPI.onTabShortcut(runTabShortcut);

  function isTypingInSidePanel() {
    const el = document.activeElement;
    if (!el || !el.closest || !el.closest(".side-dock")) return false;
    return el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
  }

  window.addEventListener("beforeunload", function () {
    if (!tabsRestored) return;
    clearTimeout(saveTabsTimer);
    // ipcRenderer.send (not invoke) because the renderer may be destroyed before an async
    // round-trip completes; main writes the file synchronously.
    window.backupAPI.saveTabsSync(sessionTabs());
  });
});
