"use strict";

// Password encryption of a settings export (Export Settings > Encrypt this
// backup with a password). The whole export is encrypted with AES-256-GCM; the
// key comes from the password through scrypt.
//
// The file keeps the outer shape of an export with formatVersion 2 and empty
// settings, so older versions of MSP++ say it was made by a newer version. It
// holds nothing readable: no app version, date or plugin names.

const crypto = require("crypto");
const Strength = require("../shared/password-strength");

const KIND = "msp-pp-settings";
const ENCRYPTED_VERSION = 2;
const CIPHER = "aes-256-gcm";
// OWASP's first scrypt choice.
const N = 2 ** 17;
const R = 8;
const P = 1;
const MAX_N = 2 ** 19;
const MAX_P = 4;
const MAX_MEMORY = 512 * 1024 * 1024;
const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
// No 0/O or 1/l/I, so a generated password can be typed from paper.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

function backupError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

// What OpenSSL needs for these scrypt settings, plus a little.
function memoryFor(n, r, p) {
  return 128 * r * (n + p + 2) + 1024 * 1024;
}

function deriveKey(password, salt, n, r, p) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(Buffer.from(String(password).normalize("NFC"), "utf-8"), salt, KEY_BYTES,
      { N: n, r, p, maxmem: memoryFor(n, r, p) },
      (err, key) => (err ? reject(err) : resolve(key)));
  });
}

// The header, in a fixed order: GCM's additional data, so changing any of it is noticed.
function headerBytes(e) {
  return Buffer.from(JSON.stringify([KIND, ENCRYPTED_VERSION, CIPHER, "scrypt", e.kdf.N, e.kdf.r, e.kdf.p, e.kdf.salt, e.nonce]), "utf-8");
}

// The text of the encrypted file.
async function encryptBackup(text, password) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const encryption = {
    cipher: CIPHER,
    kdf: { alg: "scrypt", N, r: R, p: P, salt: salt.toString("base64") },
    nonce: nonce.toString("base64"),
  };
  const key = await deriveKey(password, salt, N, R, P);
  const cipher = crypto.createCipheriv(CIPHER, key, nonce);
  cipher.setAAD(headerBytes(encryption));
  encryption.data = Buffer.concat([cipher.update(text, "utf-8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
  return JSON.stringify({ kind: KIND, formatVersion: ENCRYPTED_VERSION, settings: {}, encryption });
}

function isEncryptedBackup(parsed) {
  return Boolean(parsed && typeof parsed === "object" && parsed.kind === KIND &&
    parsed.encryption && typeof parsed.encryption === "object");
}

// The limits are checked before scrypt runs, so a doctored file can't make the
// app take all the memory or hang.
function readHeader(parsed) {
  if (parsed.formatVersion !== ENCRYPTED_VERSION) {
    throw backupError("newer-version", "This export was made by a newer version of MSP++. Update MSP++ on this PC and try again.");
  }
  const bad = () => backupError("bad-file", "The file is damaged or isn't an MSP++ settings export.");
  const e = parsed.encryption;
  const kdf = e.kdf;
  if (e.cipher !== CIPHER || !kdf || kdf.alg !== "scrypt") throw bad();
  const { N: n, r, p } = kdf;
  if (!Number.isInteger(n) || n < N || n > MAX_N || (n & (n - 1)) !== 0) throw bad();
  if (r !== R || !Number.isInteger(p) || p < 1 || p > MAX_P || 128 * n * r > MAX_MEMORY) throw bad();
  if (typeof kdf.salt !== "string" || typeof e.nonce !== "string" || typeof e.data !== "string") throw bad();
  const salt = Buffer.from(kdf.salt, "base64");
  const nonce = Buffer.from(e.nonce, "base64");
  const data = Buffer.from(e.data, "base64");
  if (salt.length !== SALT_BYTES || nonce.length !== NONCE_BYTES || data.length < TAG_BYTES) throw bad();
  return { e, n, r, p, salt, nonce, data };
}

// The export's text. Throws an error whose code is "wrong-password" (also when
// the file was changed), "bad-file" or "newer-version".
async function decryptBackup(parsed, password) {
  const { e, n, r, p, salt, nonce, data } = readHeader(parsed);
  const key = await deriveKey(password, salt, n, r, p);
  try {
    const decipher = crypto.createDecipheriv(CIPHER, key, nonce);
    decipher.setAAD(headerBytes(e));
    decipher.setAuthTag(data.subarray(data.length - TAG_BYTES));
    return Buffer.concat([decipher.update(data.subarray(0, data.length - TAG_BYTES)), decipher.final()]).toString("utf-8");
  } catch {
    throw backupError("wrong-password", "Wrong password, or the file is damaged.");
  }
}

// 20 random letters and digits in four groups.
function generatePassword() {
  for (;;) {
    const chars = Array.from({ length: 20 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("");
    const password = chars.match(/.{5}/g).join("-");
    if (Strength.check(password).ok) return password;
  }
}

module.exports = { encryptBackup, isEncryptedBackup, decryptBackup, generatePassword };
