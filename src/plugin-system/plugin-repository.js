"use strict";

// Third-party plugin repositories: the signed repository.json a developer
// publishes. scripts/build-plugin-repository.js writes it; nothing here reads
// the network or the disk.
//
// One file, so an index and its signature can never be out of step:
//   { "format": 1, "publicKey": "<Ed25519, base64 SPKI>",
//     "signature": "<base64, over the decoded payload bytes>",
//     "payload": "<base64 of the index JSON>" }
// The index is a normal plugin directory index plus
//   "repository": { "name", "homepage", "serial" }
// where serial is a whole number that goes up on every publish.
//
// A valid signature says the file came from whoever holds the key. It says
// nothing about what the plugins do, and the text in it is the developer's own:
// show it with textContent.

const crypto = require("crypto");

const FORMAT = 1;
const MAX_REPOSITORY_BYTES = 1.5 * 1024 * 1024;
const MAX_PLUGINS = 500;
// Ids in someone else's repository start with this, and MSP++'s own plugins
// never do, so the two can't clash.
const THIRD_PARTY_PREFIX = "x-";
const THIRD_PARTY_ID = /^x-[a-z0-9_-]{1,61}$/;

// The bytes of a strict base64 string, or null.
function fromBase64(value) {
  if (typeof value !== "string" || !value) return null;
  const buf = Buffer.from(value, "base64");
  return buf.toString("base64") === value ? buf : null;
}

function publicKeyObject(publicKey) {
  let key = null;
  const der = fromBase64(publicKey);
  try {
    if (der) key = crypto.createPublicKey({ key: der, format: "der", type: "spki" });
  } catch { /* not a key */ }
  // Node also reads a key with extra bytes after it. Only the exact form is
  // accepted, so one key is always the same string.
  if (!key || exportPublic(key) !== publicKey) throw new Error("The repository's public key can't be read");
  if (key.asymmetricKeyType !== "ed25519") throw new Error("The repository's key isn't an Ed25519 key");
  return key;
}

const exportPublic = (key) => key.export({ format: "der", type: "spki" }).toString("base64");

// SHA-256 of the public key, as hex: what a user can compare with what the
// developer says.
function fingerprint(publicKey) {
  const der = publicKeyObject(publicKey).export({ format: "der", type: "spki" });
  return crypto.createHash("sha256").update(der).digest("hex");
}

// A new key pair, both as base64 (the private one is PKCS8).
function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    publicKey: exportPublic(publicKey),
    privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
  };
}

// The envelope (the object to save as repository.json) for `index`, signed with
// a base64 PKCS8 private key. Errors never include the key.
function signIndex(index, privateKey) {
  let key = null;
  const der = fromBase64(String(privateKey || "").trim());
  try {
    if (der) key = crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  } catch { /* not a key */ }
  if (!key || key.asymmetricKeyType !== "ed25519") throw new Error("The private key isn't an Ed25519 key made with --new-key");
  const payload = Buffer.from(JSON.stringify(index));
  return {
    format: FORMAT,
    publicKey: exportPublic(crypto.createPublicKey(key)),
    signature: crypto.sign(null, payload, key).toString("base64"),
    payload: payload.toString("base64"),
  };
}

const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// One line of plain text: the name is shown in a native dialog, where line
// breaks and text-direction characters could rewrite what the question says.
const oneLine = (v, max) => text(typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ") : v, max);

function homepageUrl(value) {
  try {
    const url = new URL(text(value, 300));
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

// Drops entries a repository may not offer: an id without the x- prefix, or one
// that needs an x- plugin this repository doesn't have. (Anything it needs
// without the prefix is one of MSP++'s own.)
function allowedEntries(entries) {
  const skipped = [];
  let plugins = entries.filter((e) => {
    const ok = isObject(e) && typeof e.id === "string" && THIRD_PARTY_ID.test(e.id);
    if (!ok) skipped.push({ id: isObject(e) && typeof e.id === "string" ? e.id : "", why: `its id doesn't start with "${THIRD_PARTY_PREFIX}"` });
    return ok;
  });
  for (let again = true; again;) {
    const ids = new Set(plugins.map((e) => e.id));
    const before = plugins.length;
    plugins = plugins.filter((e) => {
      const needs = (Array.isArray(e.requires) ? e.requires : [])
        .concat(isObject(e.minPluginVersions) ? Object.keys(e.minPluginVersions) : []);
      const missing = needs.find((id) => typeof id === "string" && id.startsWith(THIRD_PARTY_PREFIX) && !ids.has(id));
      if (missing) skipped.push({ id: e.id, why: `it needs "${missing}", which isn't in this repository` });
      return !missing;
    });
    again = plugins.length !== before;
  }
  return { plugins, skipped };
}

// Reads and checks a repository.json (a Buffer). The signature is checked over
// the exact decoded bytes before they're parsed. Returns { publicKey,
// fingerprint, repository: { name, homepage, serial }, index, skipped }; throws
// with a readable message. `index` still needs parseIndex (plugin-directory.js).
function readEnvelope(bytes) {
  if (!Buffer.isBuffer(bytes)) throw new Error("Not a repository file");
  if (bytes.length > MAX_REPOSITORY_BYTES) throw new Error("The repository file is too large");
  let envelope;
  try { envelope = JSON.parse(bytes.toString("utf8")); } catch { throw new Error("The repository file isn't valid JSON"); }
  if (!isObject(envelope) || envelope.format !== FORMAT) {
    throw new Error("The repository file isn't in a format this version of MSP++ reads");
  }
  const key = publicKeyObject(envelope.publicKey);
  const signature = fromBase64(envelope.signature);
  const payload = fromBase64(envelope.payload);
  if (!signature || !payload) throw new Error("The repository file is damaged");
  if (!crypto.verify(null, payload, key, signature)) throw new Error("The repository file's signature doesn't match");

  let index;
  try { index = JSON.parse(payload.toString("utf8")); } catch { index = null; }
  const info = isObject(index) && isObject(index.repository) ? index.repository : null;
  if (!info || !Array.isArray(index.plugins)) throw new Error("The repository's index isn't in the expected format");
  // Before anything that looks entries up in each other.
  if (index.plugins.length > MAX_PLUGINS) throw new Error(`The repository lists more than ${MAX_PLUGINS} plugins`);
  const name = oneLine(info.name, 80);
  if (!name) throw new Error("The repository has no name");
  if (!Number.isSafeInteger(info.serial) || info.serial <= 0) throw new Error("The repository has no serial number");
  const { plugins, skipped } = allowedEntries(index.plugins);
  return {
    publicKey: envelope.publicKey,
    fingerprint: fingerprint(envelope.publicKey),
    repository: { name, homepage: homepageUrl(info.homepage), serial: info.serial },
    index: { schema: index.schema, plugins },
    skipped,
  };
}

module.exports = {
  MAX_REPOSITORY_BYTES,
  MAX_PLUGINS,
  THIRD_PARTY_PREFIX,
  THIRD_PARTY_ID,
  fingerprint,
  generateKeyPair,
  signIndex,
  readEnvelope,
};
