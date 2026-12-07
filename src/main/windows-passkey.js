"use strict";

// Passkeys (FIDO2 security keys such as a YubiKey) for plugins
// (api.windowsPasskey).
//
// Wraps native/windows-hello, which drives Windows' own passkey API
// (webauthn.dll). It asks a security key for its hmac-secret output: 32 bytes
// that only that key, and only after its PIN, can recreate for a given salt.
// A plugin can use that as an encryption key (Password Vault does).
//
// Each plugin gets its own relying party, "<plugin id>.msp-plusplus.local", and
// keys are made without a stored account (not discoverable), so a plugin can
// only use credentials it was given the id of, and the key's limited passkey
// slots aren't used up. The PIN is always required. Only security keys are
// used (not Windows Hello's own passkeys, which don't give a secret).
//
// Errors carry a code: passkey-unavailable, passkey-cancelled,
// passkey-not-found (the key isn't plugged in, or isn't one that was
// registered), passkey-not-supported (Windows or the key can't do it),
// passkey-already-registered, passkey-busy, passkey-failed.

const crypto = require("crypto");

const RP_SUFFIX = ".msp-plusplus.local";
// Windows needs Windows 11 22H2 or later (API version 4) to take an hmac-secret salt.
const MIN_API_VERSION = 4;

class PasskeyError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

// Native status name → error code.
function statusToCode(status) {
  switch (status) {
    case "Cancelled":
      return "passkey-cancelled";
    case "NotFound":
      return "passkey-not-found";
    case "NotSupported":
    case "NoSecret":
      return "passkey-not-supported";
    case "AlreadyRegistered":
      return "passkey-already-registered";
    case "Unavailable":
      return "passkey-unavailable";
    default:
      return "passkey-failed";
  }
}

function rpIdFor(pluginId) {
  return String(pluginId).toLowerCase().replace(/[^a-z0-9-]/g, "-") + RP_SUFFIX;
}

function isBuf(b, min, max) {
  return Buffer.isBuffer(b) && b.length >= min && b.length <= max;
}

// options (for tests): { platform, loader: () => ({ available, native, loadError }), getWindowHandle: () => Buffer|null }
function createWindowsPasskey(options) {
  const o = options || {};
  const platform = o.platform || process.platform;
  const load = o.loader || (() => require("../../native/windows-hello"));
  const getWindowHandle = o.getWindowHandle || defaultWindowHandle;
  let mod = null;
  let busy = false;

  function getNative() {
    if (platform !== "win32") return null;
    if (!mod) {
      try {
        mod = load();
      } catch (e) {
        mod = { available: false, loadError: e };
      }
      if (!mod.available && mod.loadError) console.warn("[WindowsPasskey] Not available:", mod.loadError.message || mod.loadError);
    }
    // An addon built before passkeys were added has no passkeyGet.
    return mod.available && mod.native && typeof mod.native.passkeyGet === "function" ? mod.native : null;
  }

  function handleFor() {
    try {
      const h = getWindowHandle();
      return Buffer.isBuffer(h) && h.length >= 4 && h.length <= 8 ? h : undefined;
    } catch {
      return undefined;
    }
  }

  async function isSupported() {
    const native = getNative();
    if (!native) return false;
    try {
      const info = await native.passkeyInfo();
      return !!info && info.status === "Success" && info.apiVersion >= MIN_API_VERSION;
    } catch (e) {
      console.warn("[WindowsPasskey] passkeyInfo failed:", e.message);
      return false;
    }
  }

  async function run(fn) {
    if (busy) throw new PasskeyError("passkey-busy");
    busy = true;
    try {
      return await fn();
    } finally {
      busy = false;
    }
  }

  // Registers a security key: Windows asks for the key (touch) and its PIN.
  // opts: { name: string, exclude?: Buffer[] } (ids of this plugin's credentials
  // to refuse, so one key isn't registered twice). Resolves to
  // { credentialId: Buffer, hmacSecret: boolean } (hmacSecret false means the
  // key didn't confirm hmac-secret; getSecret() will say for sure).
  async function create(pluginId, opts) {
    const native = getNative();
    if (!native) throw new PasskeyError("passkey-unavailable");
    const name = opts && typeof opts.name === "string" && opts.name.trim() ? opts.name.trim().slice(0, 100) : "Password Vault";
    const exclude = opts && Array.isArray(opts.exclude) ? opts.exclude : [];
    if (exclude.length > 32 || !exclude.every((b) => isBuf(b, 16, 1024))) throw new PasskeyError("passkey-failed", "Bad exclude list");
    return run(async () => {
      let res;
      try {
        res = await native.passkeyCreate({
          rpId: rpIdFor(pluginId),
          userName: name,
          userId: crypto.randomBytes(16),
          challenge: crypto.randomBytes(32),
          exclude,
          hwnd: handleFor(),
        });
      } catch (e) {
        throw new PasskeyError("passkey-failed", e && e.message);
      }
      if (!res || res.status !== "Success") throw new PasskeyError(statusToCode(res && res.status), describe(res));
      if (!isBuf(res.credentialId, 16, 1024)) throw new PasskeyError("passkey-failed", "No credential id");
      return { credentialId: res.credentialId, hmacSecret: !!res.hmacSecret };
    });
  }

  // Asks the plugged-in key for its secret. credentials: [{ id: Buffer, salt: Buffer }]
  // (salt 16-64 bytes, kept by the plugin): any one of them may answer.
  // Resolves to { credentialId, secret } (Buffers; wipe the secret when done).
  async function getSecret(pluginId, credentials) {
    const native = getNative();
    if (!native) throw new PasskeyError("passkey-unavailable");
    const list = Array.isArray(credentials) ? credentials : [];
    if (list.length < 1 || list.length > 32 || !list.every((c) => c && isBuf(c.id, 16, 1024) && isBuf(c.salt, 16, 64))) {
      throw new PasskeyError("passkey-failed", "Bad credential list");
    }
    return run(async () => {
      let res;
      try {
        res = await native.passkeyGet({
          rpId: rpIdFor(pluginId),
          challenge: crypto.randomBytes(32),
          credentials: list.map((c) => ({ id: c.id, salt: c.salt })),
          hwnd: handleFor(),
        });
      } catch (e) {
        throw new PasskeyError("passkey-failed", e && e.message);
      }
      if (!res || res.status !== "Success") throw new PasskeyError(statusToCode(res && res.status), describe(res));
      if (!isBuf(res.secret, 32, 32) || !isBuf(res.credentialId, 16, 1024)) throw new PasskeyError("passkey-failed", "No secret");
      return { credentialId: res.credentialId, secret: res.secret };
    });
  }

  function describe(res) {
    if (!res) return undefined;
    const bits = [res.status];
    if (res.errorName) bits.push(res.errorName);
    if (typeof res.hresult === "number") bits.push("0x" + (res.hresult >>> 0).toString(16));
    return bits.join(" ");
  }

  // The object a plugin sees as api.windowsPasskey, bound to its id.
  function forPlugin(pluginId) {
    return Object.freeze({
      isSupported: () => isSupported(),
      create: (opts) => create(pluginId, opts),
      getSecret: (credentials) => getSecret(pluginId, credentials),
    });
  }

  return { isSupported, create, getSecret, forPlugin };
}

// The window the Windows security-key prompt should open over: the focused
// MSP++ window, or any other.
function defaultWindowHandle() {
  const { BrowserWindow } = require("electron");
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  return win ? win.getNativeWindowHandle() : null;
}

let shared = null;
function getShared() {
  if (!shared) shared = createWindowsPasskey();
  return shared;
}

module.exports = { createWindowsPasskey, getShared, statusToCode, rpIdFor, PasskeyError, MIN_API_VERSION, RP_SUFFIX };
