// Settings search: ranks the settings in the Settings window against what the
// user typed. Pure (no page access): the Settings window collects an entry for
// each setting from its own page and passes them in.
//
// An entry is { label, page, section, description, keywords } (all optional
// strings, keywords an array); any other fields ride along untouched.
//
// Every word of the query has to match somewhere in the entry. Ranking, best
// first: the label starts with the word, a word in the label starts with it,
// the label contains it, the section or page name, the keywords, the
// description. Ties keep the order the entries were given in.
//
// Shared by the settings window (script tag) and tests (require).
(function (root) {
  "use strict";

  const MAX_RESULTS = 30;

  function words(query) {
    return String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  }

  function lower(v) {
    return typeof v === "string" ? v.toLowerCase() : "";
  }

  // Score of one word against an entry, 0 for no match.
  function scoreWord(word, e) {
    const label = lower(e.label);
    if (label) {
      if (label.startsWith(word)) return 50;
      if (label.split(/[^a-z0-9]+/).some(function (w) { return w.startsWith(word); })) return 40;
      if (label.indexOf(word) !== -1) return 30;
    }
    if (lower(e.section).indexOf(word) !== -1 || lower(e.page).indexOf(word) !== -1) return 20;
    if ((Array.isArray(e.keywords) ? e.keywords : []).some(function (k) { return lower(k).indexOf(word) !== -1; })) return 10;
    if (lower(e.description).indexOf(word) !== -1) return 5;
    return 0;
  }

  function search(entries, query) {
    const ws = words(query);
    if (!ws.length || !Array.isArray(entries)) return [];
    const scored = [];
    entries.forEach(function (e, i) {
      if (!e) return;
      let total = 0;
      for (let k = 0; k < ws.length; k++) {
        const s = scoreWord(ws[k], e);
        if (!s) return;
        total += s;
      }
      scored.push({ e, i, total });
    });
    scored.sort(function (a, b) { return b.total - a.total || a.i - b.i; });
    return scored.slice(0, MAX_RESULTS).map(function (s) { return s.e; });
  }

  const api = { search, MAX_RESULTS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SettingsSearch = api;
})(typeof window !== "undefined" ? window : globalThis);
