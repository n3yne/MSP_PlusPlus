// The notifications the user dismissed from the bell, kept until MSP++ closes
// so an accidental Dismiss can be undone. Kept in memory only: they hold ticket
// subjects, and a plugin's action button is a live function.
(function (root) {
  "use strict";

  const MAX = 50;

  function create(max = MAX) {
    let entries = []; // { notif, at }, newest first

    function find(id) {
      const entry = entries.find((e) => e.notif.id === id);
      return entry ? entry.notif : undefined;
    }

    return {
      add(notif, now) {
        entries.unshift({ notif, at: now });
        if (entries.length > max) entries.length = max;
      },
      list() { return entries.slice(); },
      size() { return entries.length; },
      find,
      take(id) {
        const notif = find(id);
        if (notif) entries = entries.filter((e) => e.notif !== notif);
        return notif;
      },
      dropType(type) { entries = entries.filter((e) => e.notif.type !== type); },
      clear() { entries = []; },
    };
  }

  const api = { MAX, create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.DismissedNotifications = api;
})(typeof window !== "undefined" ? window : globalThis);
