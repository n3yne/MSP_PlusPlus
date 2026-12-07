"use strict";

const WP = require("../src/main/windows-passkey");

function addon(overrides) {
  const calls = { create: [], get: [] };
  const native = Object.assign({
    passkeyInfo: async () => ({ status: "Success", apiVersion: 9 }),
    passkeyCreate: async (o) => {
      calls.create.push(o);
      return { status: "Success", credentialId: Buffer.alloc(32, 1), hmacSecret: true };
    },
    passkeyGet: async (o) => {
      calls.get.push(o);
      return { status: "Success", credentialId: o.credentials[0].id, secret: Buffer.alloc(32, 7) };
    },
  }, overrides || {});
  return { native, calls, loader: () => ({ available: true, native }) };
}

function make(a, extra) {
  return WP.createWindowsPasskey(Object.assign({ platform: "win32", loader: a.loader, getWindowHandle: () => Buffer.alloc(8, 5) }, extra || {}));
}

const CRED = { id: Buffer.alloc(32, 1), salt: Buffer.alloc(32, 2) };

async function code(promise) {
  try { await promise; } catch (e) { return e.code; }
  return null;
}

describe("windows-passkey", () => {
  test("not supported off Windows, without the addon, or on an older Windows", async () => {
    const a = addon();
    expect(await make(a, { platform: "linux" }).isSupported()).toBe(false);
    expect(await WP.createWindowsPasskey({ platform: "win32", loader: () => ({ available: false, loadError: new Error("x") }) }).isSupported()).toBe(false);
    expect(await make(addon({ passkeyInfo: async () => ({ status: "Success", apiVersion: 3 }) })).isSupported()).toBe(false);
    expect(await make(addon({ passkeyInfo: async () => ({ status: "Unavailable", apiVersion: 0 }) })).isSupported()).toBe(false);
    expect(await make(addon({ passkeyInfo: async () => { throw new Error("boom"); } })).isSupported()).toBe(false);
    expect(await make(a).isSupported()).toBe(true);
  });

  test("an addon built before passkeys existed counts as unavailable", async () => {
    const old = { available: true, native: { isSupported: async () => true, sign: async () => ({}), remove: async () => {} } };
    const wp = WP.createWindowsPasskey({ platform: "win32", loader: () => old });
    expect(await wp.isSupported()).toBe(false);
    expect(await code(wp.getSecret("p", [CRED]))).toBe("passkey-unavailable");
    expect(await code(wp.create("p", {}))).toBe("passkey-unavailable");
  });

  test("create passes a per-plugin relying party, a random user and challenge, and the window", async () => {
    const a = addon();
    const res = await make(a).forPlugin("password-vault").create({ name: "  Blue key ", exclude: [Buffer.alloc(32, 9)] });
    expect(res.credentialId.equals(Buffer.alloc(32, 1))).toBe(true);
    expect(res.hmacSecret).toBe(true);
    const o = a.calls.create[0];
    expect(o.rpId).toBe("password-vault.msp-plusplus.local");
    expect(o.userName).toBe("Blue key");
    expect(o.userId.length).toBe(16);
    expect(o.challenge.length).toBe(32);
    expect(o.exclude).toHaveLength(1);
    expect(o.hwnd.length).toBe(8);
    await make(a).forPlugin("password-vault").create({});
    expect(a.calls.create[1].userName).toBe("Password Vault");
    expect(a.calls.create[1].challenge.equals(o.challenge)).toBe(false);
  });

  test("two plugins get different relying parties", () => {
    expect(WP.rpIdFor("password-vault")).not.toBe(WP.rpIdFor("other-plugin"));
    expect(WP.rpIdFor("Weird_Id!")).toBe("weird-id-.msp-plusplus.local");
  });

  test("getSecret returns the key's secret and which credential answered", async () => {
    const a = addon();
    const res = await make(a).forPlugin("password-vault").getSecret([CRED]);
    expect(res.secret.equals(Buffer.alloc(32, 7))).toBe(true);
    expect(res.credentialId.equals(CRED.id)).toBe(true);
    expect(a.calls.get[0].credentials).toEqual([{ id: CRED.id, salt: CRED.salt }]);
    expect(a.calls.get[0].challenge.length).toBe(32);
  });

  test("bad arguments are refused before Windows is asked", async () => {
    const a = addon();
    const p = make(a).forPlugin("x");
    expect(await code(p.getSecret([]))).toBe("passkey-failed");
    expect(await code(p.getSecret("nope"))).toBe("passkey-failed");
    expect(await code(p.getSecret([{ id: Buffer.alloc(4), salt: CRED.salt }]))).toBe("passkey-failed");
    expect(await code(p.getSecret([{ id: CRED.id, salt: Buffer.alloc(4) }]))).toBe("passkey-failed");
    expect(await code(p.getSecret(Array.from({ length: 33 }, () => CRED)))).toBe("passkey-failed");
    expect(await code(p.create({ exclude: ["x"] }))).toBe("passkey-failed");
    expect(a.calls.get).toHaveLength(0);
    expect(a.calls.create).toHaveLength(0);
  });

  test("native statuses become error codes", async () => {
    for (const [status, expected] of [
      ["Cancelled", "passkey-cancelled"], ["NotFound", "passkey-not-found"], ["NotSupported", "passkey-not-supported"],
      ["NoSecret", "passkey-not-supported"], ["AlreadyRegistered", "passkey-already-registered"],
      ["Unavailable", "passkey-unavailable"], ["Failed", "passkey-failed"], ["Strange", "passkey-failed"],
    ]) {
      const p = make(addon({
        passkeyGet: async () => ({ status, hresult: 0x80090036 }),
        passkeyCreate: async () => ({ status }),
      })).forPlugin("x");
      expect(await code(p.getSecret([CRED]))).toBe(expected);
      expect(await code(p.create({}))).toBe(expected);
    }
  });

  test("a throw from the addon is a failure, a short secret is refused", async () => {
    expect(await code(make(addon({ passkeyGet: async () => { throw new Error("native"); } })).forPlugin("x").getSecret([CRED]))).toBe("passkey-failed");
    expect(await code(make(addon({ passkeyGet: async () => ({ status: "Success", credentialId: CRED.id, secret: Buffer.alloc(8) }) })).forPlugin("x").getSecret([CRED]))).toBe("passkey-failed");
    expect(await code(make(addon({ passkeyCreate: async () => ({ status: "Success", credentialId: Buffer.alloc(2) }) })).forPlugin("x").create({}))).toBe("passkey-failed");
  });

  test("only one prompt at a time", async () => {
    let release;
    const a = addon({ passkeyGet: () => new Promise((r) => { release = () => r({ status: "Success", credentialId: CRED.id, secret: Buffer.alloc(32, 3) }); }) });
    const p = make(a).forPlugin("x");
    const first = p.getSecret([CRED]);
    expect(await code(p.getSecret([CRED]))).toBe("passkey-busy");
    expect(await code(p.create({}))).toBe("passkey-busy");
    release();
    expect((await first).secret.length).toBe(32);
    // And the lock is released afterwards.
    expect(await code(p.create({}))).toBe(null);
  });

  test("a failing window lookup doesn't stop the prompt", async () => {
    const a = addon();
    await make(a, { getWindowHandle: () => { throw new Error("no window"); } }).forPlugin("x").getSecret([CRED]);
    expect(a.calls.get[0].hwnd).toBeUndefined();
  });
});
