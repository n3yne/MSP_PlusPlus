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
