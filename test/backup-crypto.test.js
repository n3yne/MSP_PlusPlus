"use strict";

const crypto = require("crypto");
const { encryptBackup, isEncryptedBackup, decryptBackup, generatePassword } = require("../src/main/backup-crypto");
const Strength = require("../src/shared/password-strength");
const { buildSettingsExport, parseSettingsExport, defaultExportFileName } = require("../src/main/settings-transfer");

const PASSWORD = "correct horse battery staple";
const TEXT = JSON.stringify({ kind: "msp-pp-settings", formatVersion: 1, settings: { defaultUrl: "https://acme.example" }, plugins: { freshservice: true } });
const fields = [{ plain: "fsApiKey", encrypted: "fsApiKeyEncrypted", flag: "fsApiKeySet", remove: "fsApiKeyRemove", bindings: ["fsApiKeyHost"] }];

let file;
beforeAll(async () => { file = await encryptBackup(TEXT, PASSWORD); });

// Changes one byte of a base64 field.
function flip(value) {
  const bytes = Buffer.from(value, "base64");
  bytes[0] ^= 1;
  return bytes.toString("base64");
}

describe("encrypted backup", () => {
  test("decrypts with the password, in either Unicode form", async () => {
    expect(await decryptBackup(JSON.parse(file), PASSWORD)).toBe(TEXT);
    const accented = await encryptBackup(TEXT, "caf\u00e9 caf\u00e9 battery staple");
    expect(await decryptBackup(JSON.parse(accented), "cafe\u0301 cafe\u0301 battery staple")).toBe(TEXT);
  });

  test("shows nothing of what's inside, and differs every time", async () => {
    expect(file).not.toMatch(/freshservice|acme|defaultUrl|plugins|appVersion|exportedAt/);
    expect(isEncryptedBackup(JSON.parse(file))).toBe(true);
    expect(isEncryptedBackup(JSON.parse(TEXT))).toBe(false);
    expect(await encryptBackup(TEXT, PASSWORD)).not.toBe(file);
  });

  test("a wrong password or any changed byte is refused", async () => {
    await expect(decryptBackup(JSON.parse(file), PASSWORD + "!")).rejects.toMatchObject({ code: "wrong-password" });
    for (const change of [
      (e) => { e.data = flip(e.data); },
      (e) => { e.nonce = flip(e.nonce); },
      (e) => { e.kdf.salt = flip(e.kdf.salt); },
      (e) => { e.kdf.p = 2; },
    ]) {
      const parsed = JSON.parse(file);
      change(parsed.encryption);
      await expect(decryptBackup(parsed, PASSWORD)).rejects.toMatchObject({ code: "wrong-password" });
    }
  });

  test("out-of-range settings are refused before scrypt runs", async () => {
    const spy = jest.spyOn(crypto, "scrypt");
    for (const change of [
      (e) => { e.kdf.N = 2 ** 25; },
      (e) => { e.kdf.N = 2 ** 14; },
      (e) => { e.kdf.N = 131073; },
      (e) => { e.kdf.r = 64; },
      (e) => { e.kdf.p = 1000; },
      (e) => { e.kdf.salt = "AA=="; },
      (e) => { e.data = ""; },
      (e) => { e.cipher = "aes-128-cbc"; },
    ]) {
      const parsed = JSON.parse(file);
      change(parsed.encryption);
      await expect(decryptBackup(parsed, PASSWORD)).rejects.toMatchObject({ code: "bad-file" });
    }
    await expect(decryptBackup(Object.assign(JSON.parse(file), { formatVersion: 3 }), PASSWORD))
      .rejects.toMatchObject({ code: "newer-version" });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  // Released versions check kind, settings and formatVersion, in that order.
  test("an older version says the file is from a newer one", () => {
    expect(parseSettingsExport(file, fields).error).toMatch(/newer version/);
  });

  test("API keys are read only from a file that was encrypted", () => {
    const credentials = { fsApiKey: { plugin: "Freshservice", value: "k", bindings: { fsApiKeyHost: "a.freshservice.com" } } };
    const text = JSON.stringify(buildSettingsExport({ fsApiKeyEncrypted: "x" }, [], fields, "1", new Date(), {}, { credentials }));
    expect(parseSettingsExport(text, fields).data.credentials).toEqual({});
    expect(parseSettingsExport(text, fields, { encrypted: true }).data.credentials).toEqual(credentials);
    expect(parseSettingsExport(text, fields, { encrypted: true }).data.settings).toEqual({});
  });

  test("names the file as encrypted", () => {
    expect(defaultExportFileName(new Date(2026, 11, 24), true)).toBe("MSP++ settings 2026-12-24 (encrypted).json");
  });
});

describe("backup password rule", () => {
  test.each([
    "Password1234567!", "aaaaaaaaaaaaaaa", "qwertyuiop12345", "Summer2026Summer2026",
    "short words", "P@ssw0rdP@ssw0rdP@ssw0rd", "abababababababab",
    "Blue42!xBlue42!x", "iloveyouiloveyou1", "1q2w3e4r5t6y7u8i",
  ])("refuses %s", (password) => {
    expect(Strength.check(password).ok).toBe(false);
  });

  test("accepts a phrase and generated passwords", () => {
    expect(Strength.check("copper lantern drifts over quiet harbour").ok).toBe(true);
    for (let i = 0; i < 50; i++) {
      const p = generatePassword();
      expect(p).toMatch(/^[A-Za-z2-9]{5}(-[A-Za-z2-9]{5}){3}$/);
      expect(Strength.check(p).ok).toBe(true);
    }
  });

  test("refuses one that's too long", () => {
    expect(Strength.check("x7Qm".repeat(70)).ok).toBe(false);
  });
});
