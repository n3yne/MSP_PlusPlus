// Which tabs to save for the next start (open-tabs.json). Shared by the renderer
// (loaded as a plain script) and tests.
(function (root) {
  "use strict";

  // The URL to save for one tab: { liveUrl(), lastUrl, srcUrl }. The page's own
  // URL is best. When the app is closing, the page may already be gone, so the
  // last URL the tab navigated to is next. The src it was opened with is only a
  // last resort: it is the Home URL for a tab that was opened blank, so saving it
  // for a tab that has since moved on sends the tab home on the next start.
  function pickTabUrl(tab) {
    let live = "";
    try { live = tab.liveUrl() || ""; } catch { /* not attached yet, or already closed */ }
    if (live === "about:blank") live = ""; // a tab whose history is still being restored
    return live || tab.lastUrl || tab.srcUrl || "";
  }

  function sessionTabEntries(tabs, tempProfileId) {
    const entries = [];
    for (const tab of tabs) {
      const url = pickTabUrl(tab);
      if (!url || url === "about:blank") continue;
      // Temporary tabs aren't saved: their sign-ins are gone once the app closes.
      if (tempProfileId && tab.profileId === tempProfileId) continue;
      const entry = { url, pinned: tab.pinned || false };
      if (tab.profileId) entry.profile = tab.profileId;
      if (tab.contentsId) entry.contentsId = tab.contentsId;
      entries.push(entry);
    }
    return entries;
  }

  const api = { pickTabUrl, sessionTabEntries };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SessionTabs = api;
})(typeof window !== "undefined" ? window : globalThis);
