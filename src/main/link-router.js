"use strict";

// Links clicked in other apps (Settings > Tabs & Windows > Links from Other
// Apps). With MSP++ as the Windows default browser it receives every web link,
// and these pure helpers decide which open in a tab here and which go to the
// person's other browser.

// The registered command line is `"MSP++.exe" --msp-link "<url>"`, URL last.
const LINK_ARG = "--msp-link";
const MAX_LINK_LENGTH = 8192;
const { MAX_HOSTS, toWebUrl, hostKey, normalizeHost, normalizeHosts, validHosts } =
  require("../shared/link-hosts");
const OTHER_LINKS = ["browser", "app"];
const { isKnownRedirect } = require("../shared/redirect-hosts");
// Which links are checked for a redirect to a listed site.
const FOLLOW_MODES = ["off", "likely", "all"];
const followMode = (settings) => {
  const mode = settings && settings.linkFollowRedirects;
  return FOLLOW_MODES.includes(mode) ? mode : "likely";
};

// Microsoft's Safe Links wrappers, which carry the real address in ?url=.
const SAFE_LINKS_SUFFIX = ".safelinks.protection.outlook.com";
const TEAMS_SAFE_LINKS_HOSTS = ["statics.teams.cdn.office.net", "teams.public.onecdn.static.microsoft"];
const TEAMS_SAFE_LINKS_PATH = "/evergreen-assets/safelinks/";

function linkFromArgv(argv) {
  const list = Array.isArray(argv) ? argv : [];
  const at = list.indexOf(LINK_ARG);
  return at >= 0 && typeof list[at + 1] === "string" ? list[at + 1] : null;
}

const toUrl = (text) => toWebUrl(text, MAX_LINK_LENGTH);

// The normalized address of an http(s) link, or null for anything else.
function parseLink(text) {
  const url = toUrl(text);
  return url && url.href.length <= MAX_LINK_LENGTH ? url.href : null;
}

function isSafeLinksWrapper(url) {
  const host = url.hostname.toLowerCase();
  if (host.endsWith(SAFE_LINKS_SUFFIX)) return true;
  return TEAMS_SAFE_LINKS_HOSTS.includes(host) && url.pathname.startsWith(TEAMS_SAFE_LINKS_PATH);
}

// The address inside a Safe Links wrapper (two levels at most), or null. Only
// used to decide where a link goes: the wrapped link is what gets opened, so
// Microsoft's check still runs.
function innerLink(text) {
  let url = toUrl(text);
  let inner = null;
  for (let depth = 0; depth < 2 && url && isSafeLinksWrapper(url); depth++) {
    const next = toUrl(url.searchParams.get("url"));
    if (!next) break;
    inner = next.href;
    url = next;
  }
  return inner;
}

// Where a link goes: { target: "app" | "browser", url, host }, or null when it
// isn't a web link at all. url stays wrapped when it was wrapped.
function decide(text, settings) {
  const href = parseLink(text);
  if (!href) return null;
  const outer = new URL(href);
  const inner = innerLink(href);
  const real = inner ? new URL(inner) : outer;
  const host = hostKey(real);
  // A link carrying a user name or password never opens in MSP++.
  if (outer.username || outer.password || real.username || real.password) {
    return { target: "browser", url: href, host };
  }
  if (normalizeHosts(settings && settings.linkHosts).includes(host)) {
    let url = href;
    if (!inner && outer.protocol === "http:" && !outer.port) url = "https:" + href.slice("http:".length);
    return { target: "app", url, host };
  }
  const other = settings && settings.linkOtherLinks === "app" ? "app" : "browser";
  return { target: other, url: href, host };
}

// Whether a listed host name appears anywhere in the address (also percent
// encoded, up to twice), as a whole name. Only a reason to check the link, never
// proof of where it goes: anyone can put a name in an address.
function mentionsHost(address, hosts) {
  let text = address.toLowerCase();
  for (let pass = 0; pass < 3; pass++) {
    for (const host of hosts) {
      for (let at = text.indexOf(host); at >= 0; at = text.indexOf(host, at + 1)) {
        const before = text.charAt(at - 1);
        const after = text.slice(at + host.length, at + host.length + 2);
        if (!/[a-z0-9_.-]/.test(before) && !/^(?:[a-z0-9_-]|\.[a-z0-9_])/.test(after)) return true;
      }
    }
    text = text.replace(/%([0-9a-f]{2})/g, (m, hex) => String.fromCharCode(parseInt(hex, 16))).toLowerCase();
  }
  return false;
}

// The address to follow to see whether a link redirects to a listed site, or
// null when there is nothing to check (it already opens in MSP++, or the setting
// doesn't cover it). The inner address of a Safe Links wrapper is followed.
function checkAddress(text, settings) {
  const mode = followMode(settings);
  if (mode === "off") return null;
  const hosts = normalizeHosts(settings && settings.linkHosts);
  const where = decide(text, settings);
  if (!hosts.length || !where || where.target !== "browser" || hosts.includes(where.host)) return null;
  const outer = new URL(where.url);
  const address = innerLink(where.url) || where.url;
  const real = new URL(address);
  if (outer.username || outer.password || real.username || real.password) return null;
  if (mode === "likely" && !isKnownRedirect(address) && !mentionsHost(address, hosts)) return null;
  return address;
}

// The first site list: the addresses of site plugins this setup already uses
// (the Home URL, hosts plugins add, and open tabs).
function suggestHosts({ homeUrl, siteExtraHosts, openTabUrls, findSiteForUrl }) {
  const found = [];
  for (const text of [homeUrl].concat(openTabUrls || [])) {
    const url = toUrl(text);
    if (url && findSiteForUrl(url.href)) found.push(hostKey(url));
  }
  return normalizeHosts(found.concat(siteExtraHosts || []));
}

module.exports = {
  LINK_ARG,
  MAX_LINK_LENGTH,
  MAX_HOSTS,
  OTHER_LINKS,
  FOLLOW_MODES,
  checkAddress,
  linkFromArgv,
  parseLink,
  innerLink,
  hostKey,
  normalizeHost,
  normalizeHosts,
  validHosts,
  decide,
  suggestHosts,
};
