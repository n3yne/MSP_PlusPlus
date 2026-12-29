"use strict";

// Follows a link's redirects to see whether it ends on a site in "Open These
// Sites in MSP++" (link-router.js picks which links). Headers only, one hop at a
// time, without cookies or a referrer, and the destination is never asked: the
// walk stops at the first listed address. The log gets the first host, the
// result and the hop count, never an address (links can hold tokens).

const { toWebUrl, hostKey, normalizeHosts } = require("../shared/link-hosts");
const { isKnownRedirect } = require("../shared/redirect-hosts");
const { MAX_LINK_LENGTH } = require("./link-router");

const MAX_HOPS = 5;
const TOTAL_TIMEOUT_MS = 3000;

// Never contacted: IP addresses, localhost, single-word and .local names.
function contactable(url) {
  const name = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (name.startsWith("[") || /^\d+(\.\d+){3}$/.test(name)) return false;
  return name.includes(".") && !name.endsWith(".localhost") && !name.endsWith(".local");
}

const hasSignIn = (url) => Boolean(url.username || url.password);

// fetch: (url, { method, redirect: "manual", timeoutMs }) => Promise of a
// response; a redirect has redirectUrl.
function createLinkResolver({ fetch, now = Date.now, logger = console }) {
  // { url, host } of the listed address the link leads to, or null. Never throws.
  async function resolve(address, settings) {
    const hosts = normalizeHosts(settings && settings.linkHosts);
    let url = toWebUrl(address);
    if (!url || hasSignIn(url)) return null;
    const first = hostKey(url);
    const deadline = now() + TOTAL_TIMEOUT_MS;
    const seen = new Set();
    let hops = 0;
    const done = (found) => {
      logger.log("[Links] " + first + ": " + (found ? "redirects to a listed site" : "no redirect to a listed site") +
        " (" + hops + " redirect" + (hops === 1 ? "" : "s") + ")");
      return found;
    };
    const ask = async (method) => {
      const timeoutMs = deadline - now();
      if (timeoutMs <= 0) return null;
      const resp = await fetch(url.href, { method, redirect: "manual", timeoutMs });
      // The body is never read.
      if (resp.body && resp.body.cancel) await resp.body.cancel().catch(() => {});
      return resp.redirectUrl ? resp : null;
    };
    try {
      while (hops < MAX_HOPS) {
        if (!contactable(url)) return done(null);
        seen.add(url.href);
        const answer = (await ask("HEAD")) || (isKnownRedirect(url.href) ? await ask("GET") : null);
        if (!answer) return done(null);
        const next = toWebUrl(new URL(answer.redirectUrl, url).href);
        if (!next || hasSignIn(next)) return done(null);
        hops += 1;
        const host = hostKey(next);
        // As a browser does: the fragment stays unless the redirect has its own.
        if (!next.hash) next.hash = url.hash;
        // Too long to open here, so the original link goes on.
        if (next.href.length > MAX_LINK_LENGTH) return done(null);
        if (hosts.includes(host)) {
          if (next.protocol === "http:" && !next.port) next.protocol = "https:";
          return done({ url: next.href, host });
        }
        if (seen.has(next.href)) return done(null);
        url = next;
      }
    } catch {
      // Offline, too slow, a bad certificate: the link goes on as it is.
    }
    return done(null);
  }

  return { resolve };
}

module.exports = { createLinkResolver, MAX_HOPS, TOTAL_TIMEOUT_MS };
