"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const I = require("../plugins/password-vault/vault-import");
const V = require("../plugins/password-vault/vault-session");
const R = require("../plugins/password-vault/renderer");

const FAST_KDF = { m: 19456, t: 2, p: 1 };
const PW = "correct horse battery";

describe("parseCsv", () => {
  test("quoted fields with commas, quotes and line breaks", () => {
    const rows = I.parseCsv('a,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n');
    expect(rows).toEqual([["a", "b", "c"], ["x, y", 'say "hi"', "line1\nline2"]]);
  });
  test("byte order mark, \\n and \\r line ends, blank lines, no final newline", () => {
    expect(I.parseCsv("﻿a,b\n\n1,2\r3,4")).toEqual([["a", "b"], ["1", "2"], ["3", "4"]]);
  });
  test("empty trailing fields are kept", () => {
    expect(I.parseCsv("a,b,c\n1,,\n")).toEqual([["a", "b", "c"], ["1", "", ""]]);
  });
});

describe("parseExport", () => {
  test("Bitwarden: logins only, first web address, folders", () => {
    const csv = [
      "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp",
      'Customers/Acme,,login,Acme portal,"some\nnotes",,0,"androidapp://x,https://portal.acme.com/login",tech@acme.com,s3cret,',
      ",,note,A secure note,text,,0,,,,",
      ",1,login,Router,,,0,192.168.1.1,admin,pw,",
    ].join("\n");
    const r = I.parseExport(csv);
    expect(r.format).toBe("bitwarden");
    expect(r.label).toBe("Bitwarden");
    expect(r.skipped).toEqual({ notLogin: 1, empty: 0 });
    expect(r.entries).toEqual([
      { name: "Acme portal", username: "tech@acme.com", password: "s3cret", url: "https://portal.acme.com/login", notes: "some\nnotes", folder: "Customers/Acme" },
      { name: "Router", username: "admin", password: "pw", url: "192.168.1.1", notes: "", folder: "" },
    ]);
  });

  test("Chrome and Edge", () => {
    const r = I.parseExport("name,url,username,password,note\nexample.com,https://example.com/,me,pw1,hello\n,https://www.contoso.com/a,you,pw2,\n");
    expect(r.label).toBe("Chrome or Edge");
    expect(r.entries[0]).toMatchObject({ name: "example.com", url: "https://example.com/", username: "me", password: "pw1", notes: "hello" });
    // No name: the site's host, without www.
    expect(r.entries[1].name).toBe("contoso.com");
  });

  test("KeePassXC: group path loses its root", () => {
    const csv = '"Group","Title","Username","Password","URL","Notes","TOTP","Icon","Last Modified","Created"\n' +
      '"Root/Customers","Fabrikam","bob","pw","https://fabrikam.com","","","0","2026-01-01","2026-01-01"\n' +
      '"Root","Top","amy","pw2","","","","0","",""\n';
    const r = I.parseExport(csv);
    expect(r.label).toBe("KeePassXC");
    expect(r.entries.map((e) => [e.name, e.folder])).toEqual([["Fabrikam", "Customers"], ["Top", ""]]);
  });

  test("KeePass 2 (KeePass CSV 1.x)", () => {
    const r = I.parseExport('"Account","Login Name","Password","Web Site","Comments"\n"Mail","sam","pw","https://mail.example.org","note"\n');
    expect(r.label).toBe("KeePass");
    expect(r.entries[0]).toEqual({ name: "Mail", username: "sam", password: "pw", url: "https://mail.example.org", notes: "note", folder: "" });
  });

  test("Firefox", () => {
    const r = I.parseExport('"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n' +
      '"https://login.example.net","kim","pw","","https://login.example.net","{x}","1","1","1"\n');
    expect(r.label).toBe("Firefox");
    expect(r.entries[0]).toMatchObject({ name: "login.example.net", username: "kim", password: "pw" });
  });

  test("other CSVs by column names; rows with no username or password are skipped", () => {
    const r = I.parseExport("Title,E-mail,Pass,Website,Category\nShop,a@b.c,pw,shop.example,Personal\nEmpty,,,x.example,\n");
    expect(r.label).toBe("CSV");
    expect(r.entries).toEqual([{ name: "Shop", username: "a@b.c", password: "pw", url: "shop.example", notes: "", folder: "Personal" }]);
    expect(r.skipped.empty).toBe(1);
  });

  test("not a password export", () => {
    expect(() => I.parseExport("")).toThrow(expect.objectContaining({ code: "import-bad-file" }));
    expect(() => I.parseExport("name,url\nA,https://a\n")).toThrow(expect.objectContaining({ code: "import-bad-file" }));
    expect(() => I.parseExport("password\n")).toThrow(expect.objectContaining({ code: "import-bad-file" }));
  });

  test("too many rows", () => {
    const big = "name,username,password\n" + "a,b,c\n".repeat(I.MAX_ROWS + 5);
    expect(() => I.parseExport(big)).toThrow(expect.objectContaining({ code: "import-too-big" }));
  });
});

describe("VaultSession.importEntries", () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-vault-import-")); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  async function created() {
    const s = new V.VaultSession({ filePath: path.join(dir, "vault.json"), kdf: FAST_KDF });
    await s.init();
    await s.create(PW);
    return s;
  }

  test("adds entries in one save, leaves out duplicates, survives a reopen", async () => {
    const s = await created();
    await s.saveEntry({ name: "Existing", username: "me", password: "pw", url: "https://a.example/" });
    const res = await s.importEntries([
      { name: "Same as existing", username: "me", password: "pw", url: "HTTPS://A.EXAMPLE" },
      { name: "New", username: "you", password: "pw2", url: "https://b.example", folder: "F", notes: "n" },
      { name: "New again", username: "you", password: "pw2", url: "https://b.example" },
      { name: "", username: "x", password: "y" }, // no name: unusable
    ], I.sameLoginKey);
    expect(res).toEqual({ added: 1, duplicates: 2, overLimit: 0, bad: 1 });

    s.lock();
    await s.unlock(PW);
    const list = s.listEntries();
    expect(list.map((e) => e.name).sort()).toEqual(["Existing", "New"]);
    const added = s.getEntry(list.find((e) => e.name === "New").id);
    expect(added).toMatchObject({ username: "you", password: "pw2", folder: "F", notes: "n", match: "host" });
  });

  test("stops at the entry limit", async () => {
    const s = await created();
    s._payload.entries = Array.from({ length: V.MAX_ENTRIES - 1 }, (_, i) => ({
      id: "e" + i, name: "n" + i, username: "", password: "p" + i, url: "", match: "host", notes: "", folder: "", created: "", updated: "",
    }));
    const res = await s.importEntries([
      { name: "a", password: "1" }, { name: "b", password: "2" }, { name: "c", password: "3" },
    ], I.sameLoginKey);
    expect(res).toMatchObject({ added: 1, overLimit: 2 });
  });

  test("needs the vault unlocked", async () => {
    const s = await created();
    s.lock();
    await expect(s.importEntries([{ name: "a", password: "1" }], I.sameLoginKey)).rejects.toMatchObject({ code: "locked" });
  });
});

describe("importSummary", () => {
  test("says what happened and reminds about the file", () => {
    expect(R.importSummary({ added: 1, duplicates: 0, overLimit: 0, bad: 0, fileDeleted: true }))
      .toBe("Imported 1 login. The CSV file was deleted.");
    expect(R.importSummary({ added: 2, duplicates: 3, overLimit: 1, bad: 0, fileDeleted: false }))
      .toMatch(/^Imported 2 logins\. 3 were already in the vault.*1 didn't fit.*Delete the CSV file now/);
  });
  test("every import error has a message", () => {
    ["import-bad-file", "import-too-big", "import-expired"].forEach((c) => expect(R.MESSAGES[c]).toBeTruthy());
  });
});
