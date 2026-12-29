// Addresses known to send the browser on to another one: link shorteners, email
// click trackers and email security wrappers. With "Likely redirects" these are
// checked (link-router.js), and only these may be asked with GET when HEAD gives
// no redirect (link-resolver.js). A wrapper that shows a page or uses JavaScript
// can't be followed.
(function (root) {
  "use strict";

  const HOSTS = [
    // shorteners
    "bit.ly", "tinyurl.com", "t.co", "ow.ly", "buff.ly", "rebrand.ly", "is.gd",
    "lnkd.in", "aka.ms", "go.microsoft.com",
    // security wrappers
    "urldefense.com", "urldefense.proofpoint.com", "linkprotect.cudasvc.com", "secure-web.cisco.com",
  ];
  // Any host under these.
  const SUFFIXES = [
    ".ct.sendgrid.net", ".awstrack.me", ".list-manage.com", ".mimecast.com", ".mimecastprotect.com",
  ];
  const PATHS = [{ host: "www.google.com", path: "/url" }];

  function isKnownRedirect(address) {
    let url;
    try { url = new URL(address); } catch { return false; }
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (url.port) return false;
    const host = url.hostname.toLowerCase().replace(/\.+$/, "");
    return HOSTS.includes(host) || SUFFIXES.some((s) => host.endsWith(s)) ||
      PATHS.some((p) => p.host === host && p.path === url.pathname);
  }

  const api = { isKnownRedirect };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RedirectHosts = api;
})(typeof window !== "undefined" ? window : globalThis);
