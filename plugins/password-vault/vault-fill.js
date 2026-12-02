"use strict";

// Login auto-fill helpers for the Password Vault (main process).
//
// Filling only happens when the user asks (a Fill button or Ctrl+Shift+F),
// only on an HTTPS page whose site matches the entry's website, and the
// password goes from main.js straight into the page: it never passes through
// the side panel. The script runs in an isolated world, so the page's own
// scripts can't change how it finds the fields, and it checks the page's
// origin again just before it fills, in case the tab moved on meanwhile.
//
// Sign-in boxes inside a frame (an embedded sign-in widget, or a portal that
// puts its login form in an iframe) are filled too, but only when the frame's
// own address matches the entry: a matching frame on another site's page
// gets the login, the page around it never does. The tab itself must still
// be HTTPS, and so must the frame.

const MATCH_MODES = ["host", "domain"]; // host: this site only; domain: this site and its subdomains

// Parses an entry's website or a page address into { protocol, host, port }.
// A website saved without "https://" is read as https.
function parseSite(u) {
  let s = typeof u === "string" ? u.trim() : "";
  if (!s || s.length > 2048) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
  let url;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return null;
  return { protocol: url.protocol, host, port: url.port };
}

// Names where anyone can have a subdomain, so "this site and its subdomains"
// would fill on other people's sites: country second levels (co.uk, com.au)
// and shared hosting or tenant domains. Entries on these match their exact
// host only. Not a full public suffix list; it covers the common cases.
const SHARED_SUFFIXES = new Set([
  "github.io", "gitlab.io", "azurewebsites.net", "azurestaticapps.net", "cloudapp.net", "cloudapp.azure.com",
  "blob.core.windows.net", "web.core.windows.net", "cloudfront.net", "amazonaws.com", "s3.amazonaws.com",
  "herokuapp.com", "netlify.app", "vercel.app", "pages.dev", "workers.dev", "web.app", "firebaseapp.com",
  "appspot.com", "blogspot.com", "wordpress.com", "wixsite.com", "squarespace.com", "myshopify.com",
  "sharepoint.com", "onmicrosoft.com", "freshservice.com", "myfreshworks.com", "freshworks.com",
  "atlassian.net", "zendesk.com", "service-now.com", "my.salesforce.com", "force.com", "ngrok.io", "ngrok-free.app",
]);

function isSharedSuffix(host) {
  const h = String(host || "").toLowerCase();
  if (SHARED_SUFFIXES.has(h)) return true;
  const labels = h.split(".");
  // Two short labels such as co.uk, com.au, or.jp: a country's second level.
  return labels.length === 2 && labels[0].length <= 3 && labels[1].length === 2;
}

function stripWww(host) {
  return host.startsWith("www.") ? host.slice(4) : host;
}

// Does an entry (its website and match mode) fit this page? The page must be
// HTTPS. "host" needs the same host (www. ignored) and port; "domain" also
// accepts any subdomain of the entry's host.
function siteMatches(entryUrl, pageUrl, match) {
  const page = parseSite(pageUrl);
  const entry = parseSite(entryUrl);
  if (!page || !entry || page.protocol !== "https:") return false;
  if (entry.port !== page.port) return false;
  const eh = stripWww(entry.host);
  const ph = stripWww(page.host);
  if (eh === ph) return true;
  // A bare word like "com" or "localhost" never matches other sites' subdomains.
  // Nor does a name where anyone can have a subdomain (co.uk, github.io).
  return match === "domain" && eh.includes(".") && !isSharedSuffix(eh) && ph.endsWith("." + eh);
}

function originOf(pageUrl) {
  try {
    return new URL(pageUrl).origin;
  } catch {
    return null;
  }
}

// The script that fills the page. Runs in the page's main frame (isolated
// world) or in a matching frame. Returns
// { filled: "both" | "username" | "password" | "none", reason? }.
// With probe set it only says what it would fill and changes nothing; main.js
// probes with placeholder values, so no login goes to a frame it doesn't pick.
/* eslint-disable no-undef */
function pageFill(expectedOrigin, username, password, probe) {
  if (location.origin !== expectedOrigin) return { filled: "none", reason: "moved" };
  const TEXTISH = ["text", "email", "tel", "url", ""];
  const USERISH = /user|email|e-mail|login|logon|account|identifier|upn|signin/i;
  function visible(el) {
    if (!el || el.disabled || el.readOnly) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) !== 0;
  }
  function textish(el) {
    return TEXTISH.indexOf((el.getAttribute("type") || "").toLowerCase()) !== -1 && el.type !== "password";
  }
  function looksLikeUser(el) {
    const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
    if (ac.indexOf("username") !== -1 || ac.indexOf("email") !== -1) return 3;
    if (el.type === "email") return 2;
    const hint = [el.name, el.id, el.getAttribute("placeholder"), el.getAttribute("aria-label")].join(" ");
    return USERISH.test(hint) ? 1 : 0;
  }
  function setValue(el, value) {
    el.focus();
    // The native setter, so frameworks that track the value (React) see a change.
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    desc.set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  const inputs = Array.prototype.filter.call(document.querySelectorAll("input"), visible);
  const passwords = inputs.filter(function (el) { return el.type === "password"; });
  let pwField = null;
  if (passwords.length) {
    pwField = passwords.find(function (el) {
      return (el.getAttribute("autocomplete") || "").toLowerCase().indexOf("current-password") !== -1;
    }) || passwords[0];
  }

  let userField = null;
  if (username) {
    let candidates = inputs.filter(textish);
    if (pwField) {
      // The text box just before the password box, in the same form if it has one.
      candidates = candidates.filter(function (el) {
        return (el.compareDocumentPosition(pwField) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      });
      const sameForm = candidates.filter(function (el) { return el.form === pwField.form; });
      if (sameForm.length) candidates = sameForm;
      const best = candidates.filter(function (el) { return looksLikeUser(el) >= 2; });
      userField = (best.length ? best : candidates).pop() || null;
    } else {
      // An "email first" page: only a box that looks like a username, or the only text box.
      let bestScore = 0;
      candidates.forEach(function (el) {
        const score = looksLikeUser(el);
        if (score > bestScore) { bestScore = score; userField = el; }
      });
      if (!userField && candidates.length === 1) userField = candidates[0];
    }
  }

  const didUser = !!(userField && username);
  const didPassword = !!(pwField && password);
  if (probe) {
    return { filled: didUser && didPassword ? "both" : didUser ? "username" : didPassword ? "password" : "none" };
  }
  if (didUser) setValue(userField, username);
  if (didPassword) setValue(pwField, password);
  if (didPassword) pwField.focus();
  if (didUser && didPassword) return { filled: "both" };
  if (didUser) return { filled: "username" };
  if (didPassword) return { filled: "password" };
  return { filled: "none", reason: "no-fields" };
}
/* eslint-enable no-undef */

// The JavaScript string sent to the page. Values go in as JSON literals.
function buildFillScript(expectedOrigin, username, password, probe) {
  return "(" + pageFill.toString() + ")(" +
    JSON.stringify(String(expectedOrigin)) + "," +
    JSON.stringify(String(username || "")) + "," +
    JSON.stringify(String(password || "")) + "," +
    (probe ? "true" : "false") + ")";
}

// The places in a tab that could be filled: its main frame and every frame
// inside it (nested ones too), each as { frame, url, origin, main }. Only
// HTTPS frames that are still attached and whose real origin is the one their
// address says (a sandboxed frame has an opaque "null" origin and is left out).
// The main frame comes first. A tab without frame details (older Electron)
// gives just its main frame.
function fillTargets(wc) {
  const out = [];
  const top = wc.mainFrame || null;
  const frames = top && Array.isArray(top.framesInSubtree) ? top.framesInSubtree : [];
  if (!frames.length) {
    const url = wc.getURL();
    const origin = originOf(url);
    if (origin && origin.startsWith("https:")) out.push({ frame: null, url, origin, main: true });
    return out;
  }
  frames.forEach((f) => {
    try {
      if (!f || f.detached || (typeof f.isDestroyed === "function" && f.isDestroyed())) return;
      const main = f === top;
      const url = main ? wc.getURL() : f.url;
      const origin = originOf(url);
      if (!origin || !origin.startsWith("https:")) return;
      if (typeof f.origin === "string" && f.origin && f.origin !== origin) return;
      out.push({ frame: f, url, origin, main });
    } catch {
      // The frame went away while we looked.
    }
  });
  out.sort((a, b) => (b.main ? 1 : 0) - (a.main ? 1 : 0));
  return out;
}

// How good a fill is, for choosing between frames.
const FILL_RANK = { both: 3, password: 2, username: 1, none: 0 };
function fillRank(res) {
  return res && FILL_RANK[res.filled] ? FILL_RANK[res.filled] : 0;
}

// Picks which matching entry the shortcut fills. Pressing it again on the same
// page within CYCLE_MS moves on to the next match. lastUsed maps id → time.
// profile: the tab's sign-in profile id ("" for Default). Logins for that
// profile come first, then logins for any profile, then other profiles' logins.
const CYCLE_MS = 10000;
function profileRank(entry, profile) {
  const own = (entry && entry.profile) || "";
  if (own === (profile || "")) return 0;
  return own ? 2 : 1;
}
function orderMatches(matches, lastUsed, profile) {
  return matches.slice().sort(function (a, b) {
    const pa = profileRank(a, profile);
    const pb = profileRank(b, profile);
    if (pa !== pb) return pa - pb;
    const ua = lastUsed.get(a.id) || 0;
    const ub = lastUsed.get(b.id) || 0;
    if (ua !== ub) return ub - ua;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

module.exports = {
  MATCH_MODES,
  CYCLE_MS,
  parseSite,
  isSharedSuffix,
  siteMatches,
  originOf,
  pageFill,
  buildFillScript,
  fillTargets,
  fillRank,
  orderMatches,
};
