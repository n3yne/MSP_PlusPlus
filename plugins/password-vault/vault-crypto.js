"use strict";

// Password Vault: the cryptography and the vault file format. No Electron here,
// so all of it runs under plain Node in the tests.
//
// The model is Bitwarden's:
//   master password --Argon2id--> master key (32 bytes, never stored)
//   vault key: 32 random bytes, stored only wrapped (AES-256-GCM) by the master key
//   vault data: the whole vault as one JSON document, AES-256-GCM with the vault key
//
// The file header (format, version, Argon2 settings and salt) is bound to both
// ciphertexts as GCM additional data, with a different label for each, so
// editing the header or swapping the two blobs makes decryption fail.
//
// Security-key (passkey) slots: file version 2 adds a "passkeys" list. Each slot
// holds another wrapped copy of the same vault key, wrapped by a key made from a
// secret only that security key (after its PIN) can produce (WebAuthn
// hmac-secret). The slots sit beside the password's key wrap, outside the
// encrypted data, so a key can open the vault when MSP++ starts. A file with no
// slots stays version 1, so older plugin versions can still read it; one with
// slots is version 2, which they refuse rather than drop the slots on a save.

const crypto = require("crypto");
const { argon2id } = require("./argon2.min.js");

const FORMAT = "msp-pp-vault";
const VERSION = 1;
// The file version when passkey slots are present. The authenticated header
// always uses VERSION, so adding or removing slots never changes what the
// password's key wrap and the data are bound to.
const VERSION_WITH_PASSKEYS = 2;
const MAX_PASSKEYS = 8;
const PASSKEY_SALT_BYTES = 32;
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

// Bitwarden's Argon2id defaults: 64 MiB, 3 passes, 4 lanes.
const DEFAULT_KDF = Object.freeze({ alg: "argon2id", v: 19, m: 65536, t: 3, p: 4 });

// What a vault file may ask for. The floor stops a doctored header from
// silently weakening a new key; the ceiling stops one from tying the app up.
const KDF_LIMITS = Object.freeze({
  m: [19456, 1048576], // KiB: 19 MiB (OWASP minimum) .. 1 GiB
  t: [2, 20],
  p: [1, 16],
});

class VaultError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

function b64(buf) {
  return Buffer.from(buf).toString("base64");
}

function unb64(s, expectLen) {
  if (typeof s !== "string" || s.length > 50 * 1024 * 1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) {
    throw new VaultError("bad-file", "Not valid base64");
  }
  const buf = Buffer.from(s, "base64");
  if (expectLen !== undefined && buf.length !== expectLen) throw new VaultError("bad-file", "Wrong length");
  return buf;
}

function randomBytes(n) {
  return crypto.randomBytes(n);
}

function checkKdf(kdf) {
  if (!kdf || typeof kdf !== "object") throw new VaultError("bad-file", "No key settings");
  if (kdf.alg !== "argon2id" || kdf.v !== 19) throw new VaultError("bad-file", "Unknown key derivation");
  for (const k of ["m", "t", "p"]) {
    const v = kdf[k];
    const [lo, hi] = KDF_LIMITS[k];
    if (!Number.isInteger(v) || v < lo || v > hi) throw new VaultError("bad-file", "Key settings out of range");
  }
  if (kdf.m < 8 * kdf.p) throw new VaultError("bad-file", "Key settings out of range");
  return { alg: "argon2id", v: 19, m: kdf.m, t: kdf.t, p: kdf.p, salt: unb64(kdf.salt, SALT_BYTES) };
}

// Master password + salt → 32-byte master key (a Buffer the caller wipes).
async function deriveKey(password, kdf) {
  if (typeof password !== "string" || password.length === 0) throw new VaultError("bad-password");
  const k = checkKdf(kdf);
  const pw = Buffer.from(password.normalize("NFC"), "utf8");
  try {
    const out = await argon2id({
      password: pw,
      salt: k.salt,
      parallelism: k.p,
      iterations: k.t,
      memorySize: k.m,
      hashLength: KEY_BYTES,
      outputType: "binary",
    });
    return Buffer.from(out);
  } finally {
    pw.fill(0);
  }
}

function seal(key, plaintext, aad) {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return { nonce: b64(nonce), ct: b64(ct) };
}

// Throws VaultError("decrypt-failed") for a wrong key or any change to the data.
function open(key, box, aad) {
  if (!box || typeof box !== "object") throw new VaultError("bad-file", "Missing data");
  const nonce = unb64(box.nonce, NONCE_BYTES);
  const all = unb64(box.ct);
  if (all.length < TAG_BYTES) throw new VaultError("bad-file", "Data too short");
  const ct = all.subarray(0, all.length - TAG_BYTES);
  const tag = all.subarray(all.length - TAG_BYTES);
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    throw new VaultError("decrypt-failed");
  }
}

// The header as it is authenticated: a fixed key order, so the bytes are stable.
function headerAad(header, label) {
  const k = header.kdf;
  return Buffer.from(JSON.stringify([label, header.format, VERSION, k.alg, k.v, k.m, k.t, k.p, k.salt]), "utf8");
}

function newHeader(kdfOverrides) {
  const kdf = Object.assign({}, DEFAULT_KDF, kdfOverrides || {});
  kdf.salt = b64(randomBytes(SALT_BYTES));
  return { format: FORMAT, version: VERSION, kdf };
}

// Checks the passkey slots of a file. Throws bad-file for anything malformed.
function checkPasskeys(list) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list) || list.length > MAX_PASSKEYS) throw new VaultError("bad-file", "Bad passkey list");
  const seen = new Set();
  return list.map((p) => {
    if (!p || typeof p !== "object") throw new VaultError("bad-file", "Bad passkey");
    if (typeof p.id !== "string" || !/^[a-z0-9]{8,32}$/.test(p.id) || seen.has(p.id)) throw new VaultError("bad-file", "Bad passkey id");
    seen.add(p.id);
    unb64(p.credentialId); // base64, length checked below
    const credLen = Buffer.from(p.credentialId, "base64").length;
    if (credLen < 16 || credLen > 1024) throw new VaultError("bad-file", "Bad credential id");
    unb64(p.salt, PASSKEY_SALT_BYTES);
    unb64(p.blob && p.blob.nonce, NONCE_BYTES);
    unb64(p.blob && p.blob.ct);
    const t = typeof p.added === "string" && p.added.length <= 40 ? Date.parse(p.added) : NaN;
    return {
      id: p.id,
      name: typeof p.name === "string" ? p.name.substring(0, 100) : "",
      credentialId: p.credentialId,
      salt: p.salt,
      added: Number.isFinite(t) ? new Date(t).toISOString() : "",
      blob: { nonce: p.blob.nonce, ct: p.blob.ct },
    };
  });
}

// Parses and checks a vault file's text. Returns the header + the two boxes
// (+ the passkey slots, an empty list when there are none).
function parseFile(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new VaultError("bad-file", "Not a vault file");
  }
  if (!obj || obj.format !== FORMAT) throw new VaultError("bad-file", "Not a vault file");
  if (obj.version !== VERSION && obj.version !== VERSION_WITH_PASSKEYS) throw new VaultError("bad-version", "Made by a newer version of the plugin");
  checkKdf(obj.kdf);
  // Slots only belong in a version 2 file; a version 1 file claiming some is not ours.
  if (obj.version === VERSION && obj.passkeys !== undefined) throw new VaultError("bad-file", "Unexpected passkeys");
  return {
    header: { format: obj.format, version: VERSION, kdf: { alg: obj.kdf.alg, v: obj.kdf.v, m: obj.kdf.m, t: obj.kdf.t, p: obj.kdf.p, salt: obj.kdf.salt } },
    keyWrap: obj.keyWrap,
    passkeys: checkPasskeys(obj.passkeys),
    data: obj.data,
  };
}

function serializeFile(file) {
  const passkeys = file.passkeys && file.passkeys.length ? file.passkeys : null;
  const out = {
    format: file.header.format,
    version: passkeys ? VERSION_WITH_PASSKEYS : VERSION,
    kdf: file.header.kdf,
    keyWrap: file.keyWrap,
  };
  if (passkeys) out.passkeys = passkeys;
  out.data = file.data;
  return JSON.stringify(out, null, 1);
}

function wrapVaultKey(masterKey, vaultKey, header) {
  return seal(masterKey, vaultKey, headerAad(header, "key"));
}

function unwrapVaultKey(masterKey, keyWrap, header) {
  const k = open(masterKey, keyWrap, headerAad(header, "key"));
  if (k.length !== KEY_BYTES) {
    k.fill(0);
    throw new VaultError("bad-file", "Bad key length");
  }
  return k;
}

function encryptPayload(vaultKey, payload, header) {
  const plain = Buffer.from(JSON.stringify(payload), "utf8");
  try {
    return seal(vaultKey, plain, headerAad(header, "data"));
  } finally {
    plain.fill(0);
  }
}

function decryptPayload(vaultKey, box, header) {
  const plain = open(vaultKey, box, headerAad(header, "data"));
  try {
    return JSON.parse(plain.toString("utf8"));
  } catch {
    throw new VaultError("bad-file", "Damaged vault data");
  } finally {
    plain.fill(0);
  }
}

// Windows Hello: a signature from the Hello key (deterministic RSA) is turned
// into a wrapping key with HKDF. The challenge is the salt, so a new challenge
// gives a new key.
function helloKeyFromSignature(signature, challenge) {
  if (!Buffer.isBuffer(signature) || signature.length < 64) throw new VaultError("hello-failed", "Short signature");
  return Buffer.from(crypto.hkdfSync("sha256", signature, challenge, "msp-pp vault hello v1", KEY_BYTES));
}

function wrapWithHelloKey(helloKey, vaultKey) {
  return seal(helloKey, vaultKey, Buffer.from("msp-pp-vault-hello-1", "utf8"));
}

function unwrapWithHelloKey(helloKey, box) {
  const k = open(helloKey, box, Buffer.from("msp-pp-vault-hello-1", "utf8"));
  if (k.length !== KEY_BYTES) {
    k.fill(0);
    throw new VaultError("decrypt-failed");
  }
  return k;
}

// Security key: the 32-byte hmac-secret output (the salt is the slot's own) is
// turned into a wrapping key with HKDF.
function passkeyKeyFromSecret(secret, salt) {
  if (!Buffer.isBuffer(secret) || secret.length !== KEY_BYTES) throw new VaultError("passkey-failed", "Bad secret");
  if (!Buffer.isBuffer(salt) || salt.length !== PASSKEY_SALT_BYTES) throw new VaultError("passkey-failed", "Bad salt");
  return Buffer.from(crypto.hkdfSync("sha256", secret, salt, "msp-pp vault passkey v1", KEY_BYTES));
}

// What a slot's wrap is bound to: its own id, credential and salt.
function passkeyAad(slot) {
  return Buffer.from(JSON.stringify(["passkey", slot.id, slot.credentialId, slot.salt]), "utf8");
}

function wrapWithPasskeyKey(passkeyKey, vaultKey, slot) {
  return seal(passkeyKey, vaultKey, passkeyAad(slot));
}

function unwrapWithPasskeyKey(passkeyKey, slot) {
  const k = open(passkeyKey, slot.blob, passkeyAad(slot));
  if (k.length !== KEY_BYTES) {
    k.fill(0);
    throw new VaultError("decrypt-failed");
  }
  return k;
}

module.exports = {
  FORMAT,
  VERSION,
  VERSION_WITH_PASSKEYS,
  MAX_PASSKEYS,
  PASSKEY_SALT_BYTES,
  KEY_BYTES,
  NONCE_BYTES,
  TAG_BYTES,
  DEFAULT_KDF,
  KDF_LIMITS,
  VaultError,
  b64,
  unb64,
  randomBytes,
  checkKdf,
  deriveKey,
  seal,
  open,
  headerAad,
  newHeader,
  parseFile,
  serializeFile,
  wrapVaultKey,
  unwrapVaultKey,
  encryptPayload,
  decryptPayload,
  helloKeyFromSignature,
  wrapWithHelloKey,
  unwrapWithHelloKey,
  checkPasskeys,
  passkeyKeyFromSecret,
  wrapWithPasskeyKey,
  unwrapWithPasskeyKey,
};
