"use strict";

// API keys in an encrypted settings export. A stored key is encrypted with this
// PC's operating system protection, so on export it is decrypted into the
// export (which is then encrypted with the backup password), and on import it
// is encrypted again with the new PC's protection before anything is written.
//
// A key travels with the settings that tie it to a server ("bindings", such as
// fsApiKeyHost), and on import those come from the file, never from this PC's
// settings, so a key is never sent anywhere it wasn't saved for.
//
// In the export: { [name]: { plugin, value, bindings } }, or { plugin, data }
// for a plugin whose stored credential isn't a single key and registers its own
// hook (api.registerCredentialTransfer). A hook can also give only isBound, to
// say whether bindings really tie the key to a server.
//
//   fields  pluginManager.getCredentialFields()
//   hooks   pluginManager.getCredentialTransfers()  Map name → { exportCredential, importCredential, isBound }
//   crypt   { encrypt(plain) → string|null, decrypt(encrypted) → string|null }

const MAX_VALUE = 4096;
const MAX_DATA = 256 * 1024;
const MAX_NAMES = 100;
const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function safeName(name) {
  return typeof name === "string" && NAME_PATTERN.test(name) && !UNSAFE.has(name);
}

// Only the declared binding names, only non-empty strings.
function pickBindings(source, names) {
  const out = {};
  for (const b of names || []) {
    const v = isPlainObject(source) ? source[b] : undefined;
    if (typeof v === "string" && v && v.length <= MAX_VALUE) out[b] = v;
    else if (isPlainObject(v) && Object.keys(v).length && JSON.stringify(v).length <= MAX_DATA) out[b] = v;
  }
  return out;
}

// Whether bindings tie a key to a server. A "site|company|key" binding needs
// its first part (the site): a blank part is filled in from whatever the next
// PC has. A plugin knows the rest (isBound).
function tied(bindings, field, hook) {
  if (!field.bindings || !field.bindings.length) return true;
  const named = Object.values(bindings).some((v) => typeof v !== "string" || v.split("|")[0].trim() !== "");
  if (!named) return false;
  if (!hook || typeof hook.isBound !== "function") return true;
  try {
    return hook.isBound(Object.assign({}, bindings)) === true;
  } catch {
    return false;
  }
}

// Every saved key, for the export. owner(name) → { plugin, loaded, enabled }.
// Returns { credentials, left: [{ name, plugin, reason }] }.
async function collect(settings, fields, hooks, { decrypt, owner }) {
  const credentials = {};
  const left = [];
  for (const field of fields || []) {
    const stored = settings[field.encrypted];
    if (typeof stored !== "string" || !stored) continue;
    const info = owner(field.plain);
    const plugin = info.plugin || field.plain;
    const leave = (reason) => left.push({ name: field.plain, plugin, reason });
    const hook = hooks.get(field.plain);
    const bindings = pickBindings(settings, field.bindings);
    if (hook && hook.exportCredential) {
      let data;
      try {
        data = await hook.exportCredential(stored);
      } catch (err) {
        console.warn("[Export] " + plugin + " couldn't export its keys:", err && err.message);
      }
      if (!isPlainObject(data)) { leave("its keys couldn't be read on this PC"); continue; }
      const { leftOut, ...rest } = data;
      if (leftOut > 0) left.push({ name: field.plain, plugin, reason: leftOut + " of its keys couldn't be read on this PC" });
      if (JSON.stringify(rest).length > MAX_DATA) { leave("its keys are too large"); continue; }
      credentials[field.plain] = { plugin, data: rest };
      continue;
    }
    // A JSON value is several keys that only the plugin itself can read.
    if (stored.trim().startsWith("{")) {
      leave(info.loaded ? "update " + plugin + " to include its keys" : "turn on " + plugin + " to include its keys");
      continue;
    }
    const value = await decrypt(stored);
    if (typeof value !== "string" || !value || value.length > MAX_VALUE) {
      leave("the saved key couldn't be read on this PC");
      continue;
    }
    // A key tied to nothing would attach itself to whatever server comes next.
    if (!tied(bindings, field, hook)) {
      leave("it isn't tied to a server yet; turn on " + plugin + ", set the server and enter the key again");
      continue;
    }
    credentials[field.plain] = { plugin, value, bindings };
  }
  return { credentials, left };
}

// The credentials of a decrypted export (or of the staged file), shape checked.
function clean(raw) {
  const out = {};
  for (const [name, c] of Object.entries(isPlainObject(raw) ? raw : {}).slice(0, MAX_NAMES)) {
    if (!safeName(name) || !isPlainObject(c)) continue;
    const plugin = typeof c.plugin === "string" ? c.plugin.trim().slice(0, 80) : "";
    if (typeof c.value === "string") {
      if (!c.value || c.value.length > MAX_VALUE) continue;
      const bindings = {};
      for (const [b, v] of Object.entries(isPlainObject(c.bindings) ? c.bindings : {}).slice(0, 20)) {
        if (!safeName(b) || !b.startsWith(name)) continue;
        if (typeof v === "string" && v && v.length <= MAX_VALUE) bindings[b] = v;
      }
      out[name] = { plugin, value: c.value, bindings };
    } else if (isPlainObject(c.data) && JSON.stringify(c.data).length <= MAX_DATA) {
      out[name] = { plugin, data: c.data };
    }
  }
  return out;
}

// Puts the imported keys into settings that have already been merged, migrated
// and transformed. A key this PC already has wins. isLoaded(name): the plugin
// that declares the credential is running here. Returns
// { settings, added: [name], kept: [name], failed: [{ name, reason }] }.
async function apply(settings, credentials, fields, hooks, isValid, { encrypt, decrypt, isLoaded }) {
  let result = Object.assign({}, settings);
  const added = [];
  const kept = [];
  const failed = [];
  for (const [name, c] of Object.entries(clean(credentials))) {
    const fail = (reason) => failed.push({ name, plugin: c.plugin, reason });
    const field = (fields || []).find((f) => f.plain === name);
    if (!field || !isLoaded(name)) {
      fail("its plugin isn't installed and turned on; turn it on, restart, then import the same file again");
      continue;
    }
    const current = typeof result[field.encrypted] === "string" ? result[field.encrypted] : "";
    const next = Object.assign({}, result);
    let outcome = "added";
    try {
      if (c.data) {
        const hook = hooks.get(name);
        if (!hook || !hook.importCredential) { fail("update its plugin, then import the same file again"); continue; }
        const done = await hook.importCredential(c.data, current || null);
        if (done && done.dropped > 0) fail(done.dropped + " of its keys were refused or couldn't be saved");
        if (!done || !done.added) {
          if (done && done.kept) kept.push(name);
          else if (!(done && done.dropped > 0)) fail("there was nothing usable in the backup");
          continue;
        }
        if (typeof done.encrypted !== "string" || !done.encrypted) { fail("it couldn't be saved"); continue; }
        next[field.encrypted] = done.encrypted;
        replaceBindings(next, field, pickBindings(done.bindings, field.bindings));
        if (done.kept) kept.push(name);
      } else {
        const hook = hooks.get(name);
        if (hook && hook.importCredential) { fail("it isn't in a form its plugin understands"); continue; }
        if (current && await decrypt(current)) { kept.push(name); continue; }
        const bindings = pickBindings(c.bindings, field.bindings);
        if (!tied(bindings, field, hook)) {
          fail("the backup doesn't say which server it belongs to");
          continue;
        }
        const encrypted = await encrypt(c.value);
        if (!encrypted) { fail("secure credential storage isn't available on this computer"); continue; }
        next[field.encrypted] = encrypted;
        replaceBindings(next, field, bindings);
      }
    } catch (err) {
      console.warn("[Import] Couldn't add the key for " + name + ":", err && err.message);
      outcome = "";
    }
    delete next[field.plain];
    if (!outcome || !isValid(next)) { fail("it isn't valid on this PC"); continue; }
    result = next;
    added.push(name);
  }
  return { settings: result, added, kept, failed };
}

// The file's bindings replace whatever the save hooks worked out here.
function replaceBindings(settings, field, bindings) {
  for (const b of field.bindings || []) delete settings[b];
  Object.assign(settings, bindings);
}

// The server addresses a hook's data names. Its secrets are never read, even
// one that is itself an address.
function addresses(value, out = new Set(), depth = 0) {
  if (typeof value === "string" && /^https?:\/\/\S+$/i.test(value)) out.add(value);
  else if (depth < 4 && value && typeof value === "object") {
    for (const [key, v] of Object.entries(value)) {
      if (key !== "secret") addresses(v, out, depth + 1);
    }
  }
  return out;
}

// One line of plain text for a prompt. A long one keeps both ends, since the
// end of an address says whose server it is.
function oneLine(text) {
  const s = String(text).replace(/[\s\p{C}]+/gu, " ").trim();
  return s.length > 200 ? s.slice(0, 90) + "…" + s.slice(-90) : s;
}

// [{ name, plugin, servers }] for the import prompts: where each key will be
// used. names(name) → the local plugin name, or "" to use the file's label.
// Nothing is left off: every binding that could be applied is in servers. When
// the plugin isn't loaded (first run) its declared bindings aren't known, so
// every one the file has is listed.
function describe(credentials, names = () => "", fields = []) {
  return Object.entries(clean(credentials)).map(([name, c]) => {
    const field = fields.find((f) => f.plain === name);
    const values = c.data ? Array.from(addresses(c.data)) : Object.entries(c.bindings)
      .filter(([b]) => !field || (field.bindings || []).includes(b))
      // "site|company|public key": the server is the first part.
      .map(([, v]) => v.split("|")[0]);
    const all = Array.from(new Set(values.map(oneLine).filter(Boolean)));
    // "azure" and the like go after the address they belong with.
    const hosts = all.filter((v) => v.includes("."));
    const words = all.filter((v) => !v.includes(".")).join(", ");
    let servers = hosts.length ? hosts.map((h) => (words ? h + " (" + words + ")" : h)) : [words];
    if (!servers[0]) servers = ["no server named"];
    return { name, plugin: oneLine(names(name) || c.plugin || name), servers };
  });
}

// "Plugin: server", one for each server of each key.
function serverLines(list) {
  return list.flatMap((k) => k.servers.map((s) => k.plugin + ": " + s));
}

// The sentences after an import. names(name) as above; a plugin that isn't
// here goes by the file's label.
function summary(result, names) {
  const lines = [];
  const label = (name) => names(name) || name;
  if (result.added.length) lines.push("API keys added: " + result.added.map(label).join(", ") + ".");
  if (result.kept.length) lines.push("Kept the API key already on this PC for: " + result.kept.map(label).join(", ") + ".");
  for (const f of result.failed) lines.push("Didn't add the API key for " + (names(f.name) || f.plugin || f.name) + ": " + f.reason + ".");
  return lines;
}

module.exports = { collect, clean, apply, describe, serverLines, summary };
