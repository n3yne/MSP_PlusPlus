"use strict";

// Password Vault security-key (passkey) slots: crypto, file format and the
// session. A fake security key stands in for the native addon: like a real
// FIDO2 key it returns HMAC-SHA256(its own secret, salt) for a credential it made.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const C = require("../plugins/password-vault/vault-crypto");
const V = require("../plugins/password-vault/vault-session");
const { PasskeyError } = require("../src/main/windows-passkey");

const FAST_KDF = { m: 19456, t: 2, p: 1 };
const PW = "correct horse battery";
const PW2 = "another long passphrase";

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-vault-pk-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function vaultFile() {
  return path.join(dir, "vault.json");
}

// One physical key. Several keys can be plugged in by sharing one `keys` array.
function fakeKey() {
  const secret = crypto.randomBytes(32);
  const creds = new Set();
  return { secret, creds };
}

// The api.windowsPasskey stand-in over a set of keys plugged in.
function fakePasskey(keys) {
  const p = {
    keys: keys || [fakeKey()],
    plugged: true,
    answer: "ok", // or an error code to throw
    createCalls: 0,
    getCalls: 0,
    lastExclude: null,
    async create(opts) {
      p.createCalls++;
      if (p.answer !== "ok") throw new PasskeyError(p.answer);
      if (!p.plugged) throw new PasskeyError("passkey-not-found");
      p.lastExclude = opts.exclude;
      const key = p.keys[0];
      for (const id of opts.exclude || []) {
        if (key.creds.has(id.toString("hex"))) throw new PasskeyError("passkey-already-registered");
      }
      const id = crypto.randomBytes(32);
      key.creds.add(id.toString("hex"));
      return { credentialId: id, hmacSecret: true };
    },
    async getSecret(credentials) {
      p.getCalls++;
      if (p.answer !== "ok") throw new PasskeyError(p.answer);
      if (!p.plugged) throw new PasskeyError("passkey-not-found");
      for (const key of p.keys) {
        for (const c of credentials) {
          if (key.creds.has(c.id.toString("hex"))) {
            return { credentialId: c.id, secret: crypto.createHmac("sha256", key.secret).update(c.salt).digest() };
          }
        }
      }
      throw new PasskeyError("passkey-not-found");
    },
  };
  return p;
}

function makeSession(extra) {
  const clock = { t: Date.parse("2026-12-07T12:00:00Z") };
  const s = new V.VaultSession(Object.assign({ filePath: vaultFile(), now: () => clock.t, kdf: FAST_KDF }, extra || {}));
  s.clock = clock;
  return s;
}

async function created(extra) {
  const s = makeSession(extra);
  await s.init();
  await s.create(PW);
  return s;
}

async function rejectsCode(promise, code) {
  let err = null;
  try { await promise; } catch (e) { err = e; }
  expect(err).not.toBeNull();
  expect(err.code).toBe(code);
  return err;
}

function readFile() {
  return JSON.parse(fs.readFileSync(vaultFile(), "utf8"));
}

describe("password-vault passkey crypto", () => {
  function slotFor(vaultKey, secret) {
    const slot = {
      id: crypto.randomBytes(8).toString("hex"),
      name: "Blue key",
      credentialId: C.b64(crypto.randomBytes(32)),
      salt: C.b64(C.randomBytes(C.PASSKEY_SALT_BYTES)),
      added: "2026-12-07T12:00:00.000Z",
      blob: null,
    };
    const key = C.passkeyKeyFromSecret(secret, C.unb64(slot.salt, C.PASSKEY_SALT_BYTES));
    slot.blob = C.wrapWithPasskeyKey(key, vaultKey, slot);
    return { slot, key };
  }

  test("a slot wraps the vault key and the same secret unwraps it", () => {
    const vaultKey = crypto.randomBytes(32);
    const secret = crypto.randomBytes(32);
    const { slot, key } = slotFor(vaultKey, secret);
    expect(C.unwrapWithPasskeyKey(key, slot).equals(vaultKey)).toBe(true);
    const other = C.passkeyKeyFromSecret(crypto.randomBytes(32), C.unb64(slot.salt, 32));
    expect(() => C.unwrapWithPasskeyKey(other, slot)).toThrow();
  });

  test("a slot is bound to its id, credential and salt", () => {
    const { slot, key } = slotFor(crypto.randomBytes(32), crypto.randomBytes(32));
    for (const patch of [{ id: "aaaaaaaa" }, { credentialId: C.b64(crypto.randomBytes(32)) }, { salt: C.b64(crypto.randomBytes(32)) }]) {
      expect(() => C.unwrapWithPasskeyKey(key, Object.assign({}, slot, patch))).toThrow();
    }
  });

  test("the secret and salt must be 32 bytes", () => {
    expect(() => C.passkeyKeyFromSecret(Buffer.alloc(31), Buffer.alloc(32))).toThrow();
    expect(() => C.passkeyKeyFromSecret(Buffer.alloc(32), Buffer.alloc(16))).toThrow();
  });

  test("a file with no slots stays version 1, one with slots is version 2", () => {
    const header = C.newHeader(FAST_KDF);
    const vaultKey = crypto.randomBytes(32);
    const base = { header, keyWrap: { nonce: C.b64(crypto.randomBytes(12)), ct: C.b64(crypto.randomBytes(48)) }, data: { nonce: C.b64(crypto.randomBytes(12)), ct: C.b64(crypto.randomBytes(32)) } };
    expect(JSON.parse(C.serializeFile(Object.assign({ passkeys: [] }, base))).version).toBe(1);
    const { slot } = slotFor(vaultKey, crypto.randomBytes(32));
    const text = C.serializeFile(Object.assign({ passkeys: [slot] }, base));
    expect(JSON.parse(text).version).toBe(2);
    expect(C.parseFile(text).passkeys).toEqual([slot]);
    // The authenticated header is the same either way.
    expect(C.headerAad(C.parseFile(text).header, "key").equals(C.headerAad(header, "key"))).toBe(true);
  });

  test("a version 1 file can't carry slots, and bad slots are refused", () => {
    const header = C.newHeader(FAST_KDF);
    const { slot } = slotFor(crypto.randomBytes(32), crypto.randomBytes(32));
    const file = { format: C.FORMAT, version: 1, kdf: header.kdf, keyWrap: {}, passkeys: [slot], data: {} };
    expect(() => C.parseFile(JSON.stringify(file))).toThrow(expect.objectContaining({ code: "bad-file" }));
    for (const bad of [{ id: "x" }, { salt: "AAAA" }, { credentialId: "AAAA" }, { blob: null }, { blob: { nonce: "AAAA", ct: "AAAA" } }]) {
      const f = Object.assign({}, file, { version: 2, passkeys: [Object.assign({}, slot, bad)] });
      expect(() => C.parseFile(JSON.stringify(f))).toThrow(expect.objectContaining({ code: "bad-file" }));
    }
    const dup = Object.assign({}, file, { version: 2, passkeys: [slot, slot] });
    expect(() => C.parseFile(JSON.stringify(dup))).toThrow(expect.objectContaining({ code: "bad-file" }));
    const many = Object.assign({}, file, { version: 2, passkeys: Array.from({ length: 9 }, (_, i) => Object.assign({}, slot, { id: "abcdef0" + i })) });
    expect(() => C.parseFile(JSON.stringify(many))).toThrow(expect.objectContaining({ code: "bad-file" }));
    const v3 = Object.assign({}, file, { version: 3, passkeys: [] });
    expect(() => C.parseFile(JSON.stringify(v3))).toThrow(expect.objectContaining({ code: "bad-version" }));
  });
});

describe("password-vault security keys", () => {
  test("adding a key needs the master password and the vault unlocked", async () => {
    const pk = fakePasskey();
    const s = await created({ passkey: pk });
    await rejectsCode(s.addPasskey("wrong password!", "Blue"), "wrong-password");
    expect(pk.createCalls).toBe(0);
    s.lock();
    await rejectsCode(s.addPasskey(PW, "Blue"), "locked");
  });

  test("a registered key opens the vault after a restart, with the master password never typed", async () => {
    const pk = fakePasskey();
    const s = await created({ passkey: pk });
    await s.saveEntry({ name: "Router", username: "admin", password: "hunter2-hunter2" });
    const st = await s.addPasskey(PW, "Blue key");
    expect(st.passkeys).toHaveLength(1);
    expect(st.passkeys[0]).toMatchObject({ name: "Blue key" });
    expect(readFile().version).toBe(2);
    expect(readFile().passkeys).toHaveLength(1);

    const s2 = makeSession({ passkey: pk });
    await s2.init();
    expect(s2.status()).toMatchObject({ state: "locked", passkeyReady: true, helloReady: false });
    await s2.unlockWithPasskey();
    expect(s2.status().state).toBe("unlocked");
    expect(s2.listEntries().map((e) => e.name)).toEqual(["Router"]);
    expect(s2.getField(s2.listEntries()[0].id, "password")).toBe("hunter2-hunter2");
  });

  test("two keys: either opens the vault, and a removed key no longer does", async () => {
    const a = fakeKey();
    const b = fakeKey();
    const pkA = fakePasskey([a]);
    const s = await created({ passkey: pkA });
    await s.addPasskey(PW, "A");
    const pkB = fakePasskey([b]);
    s.passkey = pkB;
    const st = await s.addPasskey(PW, "B");
    expect(st.passkeys.map((p) => p.name)).toEqual(["A", "B"]);
    s.lock();

    for (const keys of [[a], [b]]) {
      const s2 = makeSession({ passkey: fakePasskey(keys) });
      await s2.init();
      await s2.unlockWithPasskey();
      expect(s2.status().state).toBe("unlocked");
    }

    const s3 = makeSession({ passkey: fakePasskey([a]) });
    await s3.init();
    await s3.unlock(PW);
    const idA = s3.status().passkeys[0].id;
    await rejectsCode(s3.removePasskey(idA, "wrong password!!"), "wrong-password");
    expect(s3.status().passkeys).toHaveLength(2);
    const res = await s3.removePasskey(idA, PW);
    // The vault key changed, so B's slot (which wrapped the old key) went too.
    expect(res.passkeysRemoved).toBe(2);
    expect(s3.status().passkeys).toEqual([]);
    await rejectsCode(s3.removePasskey(idA, PW), "not-found");
    s3.lock();
    // Every key's slot is gone.
    await rejectsCode(s3.unlockWithPasskey(), "passkey-none");
    expect(s3.status().state).toBe("locked");
    // The master password still works.
    await s3.unlock(PW);
    expect(s3.status().state).toBe("unlocked");
  });

  test("removing a key changes the vault key and replaces the .bak, so the key can't open any copy", async () => {
    const s = await created({ passkey: fakePasskey() });
    await s.addPasskey(PW, "A");
    const before = readFile();
    await s.saveEntry({ name: "Router", url: "", username: "u", password: "hunter2-hunter2" });
    await s.removePasskey(s.status().passkeys[0].id, PW);
    const after = readFile();
    expect(after.keyWrap).not.toEqual(before.keyWrap);
    expect(after.passkeys === undefined || after.passkeys.length === 0).toBe(true);
    // The .bak is the new file, not the old one with the removed key's slot.
    expect(fs.readFileSync(vaultFile() + ".bak", "utf8")).toBe(fs.readFileSync(vaultFile(), "utf8"));
    s.lock();
    await s.unlock(PW);
    expect(s.listEntries().map((e) => e.name)).toEqual(["Router"]);
  });

  test("the same key can't be registered twice", async () => {
    const pk = fakePasskey();
    const s = await created({ passkey: pk });
    await s.addPasskey(PW, "A");
    await rejectsCode(s.addPasskey(PW, "A again"), "passkey-already-registered");
    expect(s.status().passkeys).toHaveLength(1);
    expect(pk.lastExclude).toHaveLength(1);
  });

  test("up to 8 keys", async () => {
    const keys = Array.from({ length: 9 }, () => fakeKey());
    const pk = fakePasskey(keys);
    const s = await created({ passkey: pk });
    for (let i = 0; i < 8; i++) {
      pk.keys = [keys[i]];
      await s.addPasskey(PW, "key " + i);
    }
    pk.keys = [keys[8]];
    await rejectsCode(s.addPasskey(PW, "ninth"), "too-many-passkeys");
  });

  test("a cancelled or missing key changes nothing", async () => {
    const pk = fakePasskey();
    const s = await created({ passkey: pk });
    pk.answer = "passkey-cancelled";
    await rejectsCode(s.addPasskey(PW, "A"), "passkey-cancelled");
    expect(s.status().passkeys).toHaveLength(0);
    expect(readFile().version).toBe(1);
    pk.answer = "ok";
    await s.addPasskey(PW, "A");
    s.lock();
    pk.plugged = false;
    await rejectsCode(s.unlockWithPasskey(), "passkey-not-found");
    pk.answer = "passkey-cancelled";
    pk.plugged = true;
    await rejectsCode(s.unlockWithPasskey(), "passkey-cancelled");
    expect(s.status().state).toBe("locked");
    pk.answer = "ok";
    await s.unlockWithPasskey();
    expect(s.status().state).toBe("unlocked");
  });

  test("a key that answers with another secret is a mismatch, not a crash", async () => {
    const key = fakeKey();
    const pk = fakePasskey([key]);
    const s = await created({ passkey: pk });
    await s.addPasskey(PW, "A");
    s.lock();
    key.secret = crypto.randomBytes(32); // as if the key had been reset
    await rejectsCode(s.unlockWithPasskey(), "passkey-mismatch");
    expect(s.status().state).toBe("locked");
  });

  test("a key also answers a re-prompt, alongside Windows Hello", async () => {
    const pk = fakePasskey();
    const s = await created({ passkey: pk });
    await s.addPasskey(PW, "A");
    s.reprompt();
    expect(s.status()).toMatchObject({ state: "locked", passkeyReady: true });
    await s.unlockWithPasskey();
    expect(s.status().state).toBe("unlocked");
  });

  test("changing the master password removes the keys, because they opened the old vault key", async () => {
    const pk = fakePasskey();
    const s = await created({ passkey: pk });
    await s.addPasskey(PW, "A");
    const res = await s.changePassword(PW, PW2);
    expect(res.passkeysRemoved).toBe(1);
    expect(s.status().passkeys).toEqual([]);
    expect(readFile().version).toBe(1);
    expect(readFile().passkeys).toBeUndefined();
    s.lock();
    expect(s.status().passkeyReady).toBe(false);
    await rejectsCode(s.unlockWithPasskey(), "passkey-none");
    await s.unlock(PW2);
    expect(s.status().state).toBe("unlocked");
  });

  test("saving entries keeps the slots, even from a session that has no security key support", async () => {
    const pk = fakePasskey();
    const s = await created({ passkey: pk });
    await s.addPasskey(PW, "A");
    s.lock();
    const plain = makeSession(); // an older app: no api.windowsPasskey
    await plain.init();
    expect(plain.status().passkeyReady).toBe(false);
    await rejectsCode(plain.unlockWithPasskey(), "passkey-unavailable");
    await plain.unlock(PW);
    await plain.saveEntry({ name: "New", password: "pw-pw-pw-pw" });
    expect(readFile().passkeys).toHaveLength(1);
    const s2 = makeSession({ passkey: pk });
    await s2.init();
    await s2.unlockWithPasskey();
    expect(s2.listEntries().map((e) => e.name)).toEqual(["New"]);
  });

  test("a vault with no keys offers none, and deleting the vault forgets them", async () => {
    const pk = fakePasskey();
    const s = await created({ passkey: pk });
    expect(s.status().passkeys).toEqual([]);
    s.lock();
    expect(s.status().passkeyReady).toBe(false);
    await s.unlock(PW);
    await s.addPasskey(PW, "A");
    await s.deleteVault(PW);
    expect(s.status()).toMatchObject({ state: "none", passkeyReady: false });
  });

  test("the key's name is trimmed, defaulted and capped", async () => {
    const pk = fakePasskey();
    const s = await created({ passkey: pk });
    await s.addPasskey(PW, "   ");
    expect(s.status().passkeys[0].name).toBe("Security key");
    pk.keys = [fakeKey()];
    await s.addPasskey(PW, "x".repeat(500));
    expect(s.status().passkeys[1].name.length).toBe(100);
  });
});
