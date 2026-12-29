"use strict";

// ITFlow plugin — main process
//
// ITFlow is self-hosted, so there are no fixed hosts: this declares the address
// setting and tells the app about its host, so those pages get what a listed
// site gets (the Chrome user agent and sign-in popups that open as windows).
// Everything else runs in the ITFlow tab itself (renderer.js).

// Hosts another site plugin owns: claiming one would take its tabs over.
const OTHER_SITE_HOST_PATTERN = /(?:^|\.)(?:freshservice|freshworks|myfreshworks|myconnectwise)\.(?:com|net)$/;

// A host name of one or more labels or an IPv4 address.
const HOST_PATTERN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

// The address as typed ("itflow.example.com", "https://itflow.example.com:8443/")
// → its https origin, "" when empty, or null when it can't be used: not https,
// a path, a user name, or another site's host. Mirrored in renderer.js and
// settings.js.
function normalizeUrl(raw) {
  let value = String(raw == null ? "" : raw).trim();
  if (!value) return "";
  if (value.length > 2048) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = "https://" + value;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if ((url.pathname && url.pathname !== "/") || url.search || url.hash) return null;
  const host = url.hostname.toLowerCase();
  if (!HOST_PATTERN.test(host) || OTHER_SITE_HOST_PATTERN.test(host)) return null;
  return url.origin;
}

// The hosts for api.setSiteHosts.
function siteHosts(settings) {
  const origin = normalizeUrl(settings && settings.itflowUrl);
  return origin ? [new URL(origin).hostname] : [];
}

function validateSettings(s) {
  if (s.itflowUrl === undefined) return true;
  return typeof s.itflowUrl === "string" && normalizeUrl(s.itflowUrl) === s.itflowUrl;
}

module.exports = {

  defaultSettings: {
    // The https origin of your ITFlow server, e.g. "https://itflow.example.com".
    itflowUrl: "",
  },

  validateSettings,
  normalizeUrl,
  siteHosts,

  init: function (api) {
    if (typeof api.setSiteHosts !== "function") return;
    let last = null;
    const apply = function (settings) {
      const hosts = siteHosts(settings);
      const key = JSON.stringify(hosts);
      if (key === last) return;
      last = key;
      api.setSiteHosts(hosts);
    };
    apply(api.getSettings());
    api.on("settings:changed", apply);
  },
};
