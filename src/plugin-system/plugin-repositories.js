"use strict";

// The repositories a user has added: which ones, checking what they publish,
// and fetching from them. plugin-directory.js installs from them; the signed
// file they publish is read by plugin-repository.js.
//
//   installed-plugins/repositories.json
//     { repositories: [{ id, url, name, homepage, publicKey, serial, added }] }
//
// Not settings.json: every window can save settings, and settings travel in
// backups. `id` is the start of the key's fingerprint when it was added, and
// stays the same if the key later changes. `serial` is the highest one seen.
//
// What a repository publishes is kept in memory only, so after a restart there
// is nothing from it until the next check. Names and descriptions in it are the
// developer's own text: show them with textContent.

const crypto = require("crypto");
const path = require("path");

const PluginRepository = require("./plugin-repository");

const MAX_REPOSITORIES = 20;
const MAX_REDIRECTS = 5;
const MAX_PREVIEWS = 5;
const ID_PATTERN = /^[a-f0-9]{16}$/;
const SHORTCUT_PATTERN = /^([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})$/;

// The repository file's address for what the user typed: an https address, or
// "owner/repo" for that GitHub repository's plugin-directory release. A file:
// address is for development (allowFile). Throws with a readable message.
function normalizeAddress(input, { allowFile = false } = {}) {
  const text = typeof input === "string" ? input.trim() : "";
  const short = text.match(SHORTCUT_PATTERN);
  if (short && !/^\.+$/.test(short[2])) {
    return `https://github.com/${short[1]}/${short[2]}/releases/download/plugin-directory/repository.json`;
  }
  let url = null;
  try { url = new URL(text); } catch { /* not an address */ }
  const scheme = url && (url.protocol === "https:" || (allowFile && url.protocol === "file:"));
  if (!url || !scheme || url.username || url.password || url.href.includes("#") || url.href.length > 500) {
    throw new Error("Enter an https address, or a GitHub repository as owner/name");
  }
  return url.href;
}

// Whether `url` is inside the release folder of the index at `indexUrl`.
function sameFolder(url, indexUrl) {
  const folder = indexUrl.slice(0, indexUrl.lastIndexOf("/") + 1).toLowerCase();
  return url.toLowerCase().startsWith(folder);
}

// opts:
//   userData      the app's data folder
//   officialUrls  MSP++'s own index addresses, which can't be added
//   fetchImpl     fetch-compatible; asked not to follow redirects
//   readLimited   (response, max, message) => Buffer (plugin-directory.js)
//   readJson/writeJson
function createRepositories({ userData, officialUrls, fetchImpl, readLimited, readJson, writeJson, userAgent, logger = console, timeoutMs = 20000, downloadTimeoutMs = 60000 }) {
  const file = path.join(userData, "installed-plugins", "repositories.json");
  const allowFile = officialUrls.some((u) => u.startsWith("file:"));
  const cache = new Map();    // id -> { entries, error, fetchedAt, keyChange }
  const checking = new Map(); // id -> promise
  const previews = new Map(); // token -> { record, entries }
  const generations = new Map(); // id -> counts each add and remove
  const changed = (id) => generations.set(id, (generations.get(id) || 0) + 1);

  function list() {
    const saved = readJson(file, {}).repositories;
    const out = [];
    for (const r of Array.isArray(saved) ? saved.slice(0, MAX_REPOSITORIES) : []) {
      if (!r || !ID_PATTERN.test(r.id) || out.some((o) => o.id === r.id)) continue;
      try {
        normalizeAddress(r.url, { allowFile });
        out.push({
          id: r.id,
          url: r.url,
          name: typeof r.name === "string" ? r.name.slice(0, 80) : r.id,
          homepage: typeof r.homepage === "string" ? r.homepage : "",
          publicKey: r.publicKey,
          fingerprint: PluginRepository.fingerprint(r.publicKey),
          serial: Number.isSafeInteger(r.serial) ? r.serial : 0,
          added: typeof r.added === "string" ? r.added : "",
        });
      } catch (err) {
        logger.warn(`[PluginRepositories] Skipped saved repository ${r.id}:`, err.message);
      }
    }
    return out;
  }

  const find = (id) => list().find((r) => r.id === id) || null;

  function save(records) {
    // The fingerprint is worked out from the key each time, not saved.
    writeJson(file, { repositories: records.map((r) => Object.assign({}, r, { fingerprint: undefined })) });
  }

  // GETs `url`, following up to 5 redirects, every one of them https, and reads
  // at most `max` bytes. The whole thing has `ms` to finish.
  async function fetchBytes(url, max, tooLarge, ms = downloadTimeoutMs) {
    const abort = new AbortController();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => { abort.abort(); reject(new Error("The server didn't answer in time")); }, ms);
    });
    const get = async () => {
      let address = url;
      for (let hop = 0; ; hop++) {
        const resp = await fetchImpl(address, { headers: { "User-Agent": userAgent }, redirect: "manual", signal: abort.signal });
        if (resp.status >= 300 && resp.status < 400) {
          const to = resp.redirectUrl || (resp.headers && resp.headers.get("location"));
          let next = null;
          try { next = new URL(String(to), address); } catch { /* no address */ }
          if (!to || !next) throw new Error(`The server answered with error ${resp.status}`);
          if (next.protocol !== "https:") throw new Error("The server redirected to an address that isn't https");
          if (hop >= MAX_REDIRECTS) throw new Error("The server redirected too many times");
          address = next.href;
          continue;
        }
        if (!resp.ok) throw new Error(`The server answered with error ${resp.status}`);
        return readLimited(resp, max, tooLarge);
      }
    };
    try {
      return await Promise.race([get(), timeout]);
    } finally {
      clearTimeout(timer);
      // Close whatever is still open: too large, an error status or a timeout.
      abort.abort();
    }
  }

  async function read(url, parse) {
    const bytes = await fetchBytes(url, PluginRepository.MAX_REPOSITORY_BYTES, "The repository file is too large", timeoutMs);
    const envelope = PluginRepository.readEnvelope(bytes);
    for (const s of envelope.skipped) logger.warn(`[PluginRepositories] Skipped "${s.id}" from ${url}: ${s.why}`);
    return Object.assign(envelope, { entries: parse(envelope.index, url) });
  }

  // Fetches and checks a repository, saving nothing. Returns what to ask the
  // user about, with a token for add().
  async function preview(address, parse) {
    const url = normalizeAddress(address, { allowFile });
    if (officialUrls.some((u) => sameFolder(url, u))) {
      throw new Error("That's the MSP++ plugin directory, which is always there");
    }
    const records = list();
    if (records.some((r) => r.url === url)) throw new Error("That repository is already added");
    const found = await read(url, parse);
    const id = found.fingerprint.slice(0, 16);
    if (records.some((r) => r.publicKey === found.publicKey || r.id === id)) {
      throw new Error("A repository with that signing key is already added");
    }
    const record = {
      id,
      url,
      name: found.repository.name,
      homepage: found.repository.homepage,
      publicKey: found.publicKey,
      serial: found.repository.serial,
    };
    const token = crypto.randomBytes(16).toString("hex");
    previews.set(token, { record, entries: found.entries });
    while (previews.size > MAX_PREVIEWS) previews.delete(previews.keys().next().value);
    return {
      token,
      address: url,
      name: record.name,
      homepage: record.homepage,
      fingerprint: found.fingerprint,
      plugins: found.entries.map((e) => ({ id: e.id, name: e.name, version: e.version, description: e.description })),
    };
  }

  // Saves exactly what preview() showed; nothing is fetched again.
  function add(token) {
    const seen = previews.get(token);
    if (!seen) throw new Error("Check the repository again before adding it");
    const records = list();
    const { record } = seen;
    if (records.some((r) => r.url === record.url || r.id === record.id || r.publicKey === record.publicKey)) {
      throw new Error("That repository is already added");
    }
    if (records.length >= MAX_REPOSITORIES) throw new Error(`You can add at most ${MAX_REPOSITORIES} repositories`);
    save(records.concat(Object.assign({ added: new Date().toISOString() }, record)));
    previews.delete(token);
    changed(record.id);
    cache.set(record.id, { entries: seen.entries, error: "", fetchedAt: Date.now(), keyChange: null });
    return record.id;
  }

  function remove(id) {
    save(list().filter((r) => r.id !== id));
    changed(id);
    cache.delete(id);
    checking.delete(id);
  }

  const state = (id) => cache.get(id) || { entries: [], error: "", fetchedAt: 0, keyChange: null };

  async function check(record, parse) {
    const generation = generations.get(record.id);
    let found = null;
    let error = "";
    try {
      found = await read(record.url, parse);
    } catch (err) {
      error = err.message || String(err);
    }
    // Removed (maybe added again), or given a new key, while this was on its way.
    const records = list();
    const now = records.find((r) => r.id === record.id);
    if (!now || now.publicKey !== record.publicKey || generations.get(record.id) !== generation) return;
    const last = state(now.id);
    // On anything but a good file, the last good list stays as it is.
    if (found && found.publicKey !== now.publicKey) {
      cache.set(now.id, Object.assign({}, last, {
        error: "Its signing key has changed",
        keyChange: { fingerprint: found.fingerprint, publicKey: found.publicKey, repository: found.repository, entries: found.entries },
      }));
      return;
    }
    if (found && found.repository.serial < now.serial) error = "What it sent is older than the last one";
    if (error) {
      logger.warn(`[PluginRepositories] ${now.url}: ${error}`);
      cache.set(now.id, Object.assign({}, last, { error }));
      return;
    }
    now.serial = found.repository.serial;
    now.name = found.repository.name;
    now.homepage = found.repository.homepage;
    save(records);
    cache.set(now.id, { entries: found.entries, error: "", fetchedAt: Date.now(), keyChange: null });
  }

  // Checks every repository, each on its own: one that's slow or broken holds
  // nothing else up. onChange runs as each one finishes. Never rejects.
  function refresh(parse, onChange = () => {}) {
    return Promise.all(list().map((record) => {
      let running = checking.get(record.id);
      if (!running) {
        running = check(record, parse)
          .catch((err) => logger.warn(`[PluginRepositories] Couldn't check ${record.url}:`, err.message || err))
          .then(() => {
            checking.delete(record.id);
            onChange();
          });
        checking.set(record.id, running);
      }
      return running;
    })).then(() => {});
  }

  // The user accepted the new key with this fingerprint (the one they were
  // shown; a different one since then has to be asked about again).
  function acceptKey(id, fingerprint) {
    const { keyChange } = state(id);
    const records = list();
    const record = records.find((r) => r.id === id);
    if (!record || !keyChange || keyChange.fingerprint !== fingerprint) {
      throw new Error("Check the repository again before accepting its key");
    }
    if (records.some((r) => r.publicKey === keyChange.publicKey)) {
      throw new Error("Another repository you added already uses that key");
    }
    Object.assign(record, keyChange.repository, { publicKey: keyChange.publicKey });
    save(records);
    cache.set(id, { entries: keyChange.entries, error: "", fetchedAt: Date.now(), keyChange: null });
  }

  return { list, find, state, preview, add, remove, refresh, acceptKey, fetchBytes };
}

module.exports = { MAX_REPOSITORIES, MAX_REDIRECTS, normalizeAddress, createRepositories };
