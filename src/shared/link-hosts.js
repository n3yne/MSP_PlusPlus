// The site list of Settings > Tabs & Windows > Links from Other Apps: entries
// are "host" or "host:port", matched exactly. Shared by the Settings window
// (script tag), the main process (link-router.js) and tests.
(function (root) {
  "use strict";

  const MAX_HOSTS = 50;
  // No scheme, path, wildcard or credentials.
  const HOST_PATTERN = /^(?=.{1,253}(?::\d{1,5})?$)[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?)*(?::\d{1,5})?$/;

  // A parsed http(s) address, or null.
  function toWebUrl(text, maxLength) {
    if (typeof text !== "string" || !text || (maxLength && text.length > maxLength)) return null;
    try {
      const url = new URL(text);
      return url.protocol === "http:" || url.protocol === "https:" ? url : null;
    } catch {
      return null;
    }
  }

  // The list's form of a URL's host: lower case, no trailing dot.
  function hostKey(url) {
    const name = url.hostname.toLowerCase().replace(/\.+$/, "");
    return url.port ? name + ":" + url.port : name;
  }

  // One entry of the list, tidied, or "". A pasted address becomes its host.
  function normalizeHost(value) {
    let text = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (!text) return "";
    if (text.includes("://")) {
      const url = toWebUrl(text);
      if (!url || url.username || url.password) return "";
      text = hostKey(url);
    } else {
      text = text.replace(/\/+$/, "").replace(/\.+(?=:\d+$|$)/, "");
    }
    return HOST_PATTERN.test(text) ? text : "";
  }

  function normalizeHosts(list) {
    const out = [];
    for (const value of Array.isArray(list) ? list : []) {
      const host = normalizeHost(value);
      if (host && !out.includes(host) && out.length < MAX_HOSTS) out.push(host);
    }
    return out;
  }

  function validHosts(list) {
    return Array.isArray(list) && list.length <= MAX_HOSTS &&
      list.every((h) => typeof h === "string" && HOST_PATTERN.test(h));
  }

  const api = { MAX_HOSTS, HOST_PATTERN, toWebUrl, hostKey, normalizeHost, normalizeHosts, validHosts };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.LinkHosts = api;
})(typeof window !== "undefined" ? window : globalThis);
