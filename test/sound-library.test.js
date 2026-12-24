const fs = require("fs");
const os = require("os");
const path = require("path");
const L = require("../src/main/sound-library");

const WAV = Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVE"), Buffer.alloc(20)]);
const MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(20)]);
const M4A = Buffer.concat([Buffer.from("\0\0\0\x20ftypM4A "), Buffer.alloc(20)]);

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "sounds-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("inspect", () => {
  test("accepts WAV, MP3 (tag or frame) and M4A", () => {
    expect(L.inspect(WAV, "wav")).toBe("");
    expect(L.inspect(MP3, "mp3")).toBe("");
    expect(L.inspect(Buffer.concat([Buffer.from([0xff, 0xfb]), Buffer.alloc(20)]), "mp3")).toBe("");
    expect(L.inspect(M4A, "m4a")).toBe("");
  });

  test("refuses other extensions, wrong contents and big files", () => {
    expect(L.inspect(WAV, "ogg")).toBe(L.MESSAGES.type);
    expect(L.inspect(WAV, "mp3")).toBe(L.MESSAGES.unplayable);
    expect(L.inspect(Buffer.alloc(5), "wav")).toBe(L.MESSAGES.unplayable);
    expect(L.inspect(Buffer.alloc(L.MAX_FILE_BYTES + 1), "wav")).toBe(L.MESSAGES.size);
  });
});

describe("the library", () => {
  test("adds, lists, reads, renames and removes", async () => {
    const library = L.createSoundLibrary(dir);
    const { sound } = await library.add(WAV, "  Door bell  ", "wav");
    expect(sound).toEqual({ id: expect.stringMatching(/^custom-[0-9a-f]{16}$/), name: "Door bell", ext: "wav", size: WAV.length });
    expect(await library.list()).toEqual([sound]);
    expect(await library.read(sound.id)).toEqual(WAV);
    await library.rename(sound.id, "x".repeat(80));
    expect((await library.list())[0].name).toHaveLength(60);
    await library.remove(sound.id);
    expect(await library.list()).toEqual([]);
    expect(fs.existsSync(path.join(dir, sound.id + ".wav"))).toBe(false);
  });

  test("two adds at once both stay", async () => {
    const library = L.createSoundLibrary(dir);
    await Promise.all([library.add(WAV, "a", "wav"), library.add(MP3, "b", "mp3")]);
    expect((await library.list()).map((s) => s.name).sort()).toEqual(["a", "b"]);
  });

  test("only ids in the list reach a file", async () => {
    const library = L.createSoundLibrary(dir);
    fs.writeFileSync(path.join(dir, "secret.wav"), WAV);
    expect(await library.read("secret")).toBeNull();
    expect(await library.read("../sounds.json")).toBeNull();
    expect((await library.remove("secret")).error).toBeTruthy();
    fs.writeFileSync(path.join(dir, "sounds.json"), JSON.stringify({ sounds: [{ id: "../x", name: "x", ext: "wav", size: 1 }] }));
    expect(await library.list()).toEqual([]);
  });

  test("a listed file that is gone is left out", async () => {
    const library = L.createSoundLibrary(dir);
    const { sound } = await library.add(WAV, "a", "wav");
    fs.unlinkSync(path.join(dir, sound.id + ".wav"));
    expect(await library.list()).toEqual([]);
  });

  test("a damaged list is kept aside and the last good one used", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    const library = L.createSoundLibrary(dir);
    const { sound } = await library.add(WAV, "a", "wav");
    fs.writeFileSync(path.join(dir, "sounds.json"), "{ nope");
    expect(await library.list()).toEqual([sound]);
    expect(fs.readdirSync(dir).some((f) => f.startsWith("sounds.corrupt-"))).toBe(true);
    error.mockRestore();
  });

  test("stops at the number and total size limits", async () => {
    const library = L.createSoundLibrary(dir);
    const big = Buffer.concat([WAV, Buffer.alloc(L.MAX_FILE_BYTES - WAV.length)]);
    for (let i = 0; i < 10; i++) expect((await library.add(big, "s" + i, "wav")).error).toBeUndefined();
    expect((await library.add(WAV, "more", "wav")).error).toBe(L.MESSAGES.total);

    const many = L.createSoundLibrary(path.join(dir, "many"));
    for (let i = 0; i < L.MAX_SOUNDS; i++) await many.add(WAV, "s" + i, "wav");
    expect((await many.add(WAV, "more", "wav")).error).toBe(L.MESSAGES.count);
  });
});

describe("backups", () => {
  test("sounds move to another PC with their ids, and one already there is left alone", async () => {
    const from = L.createSoundLibrary(path.join(dir, "from"));
    const to = L.createSoundLibrary(path.join(dir, "to"));
    const { sound } = await from.add(WAV, "Door bell", "wav");
    const { sounds: backup, unread } = await from.exportAll();
    expect(unread).toEqual([]);
    expect(await to.importAll(backup)).toEqual({ added: 1, failed: [] });
    expect(await to.list()).toEqual([sound]);
    expect(await to.read(sound.id)).toEqual(WAV);
    await to.rename(sound.id, "Mine");
    expect(await to.importAll(backup)).toEqual({ added: 0, failed: [] });
    expect((await to.list())[0].name).toBe("Mine");
  });

  test("a sound whose file is gone is named", async () => {
    const library = L.createSoundLibrary(dir);
    const { sound } = await library.add(WAV, "Lost", "wav");
    fs.unlinkSync(path.join(dir, sound.id + ".wav"));
    expect(await library.exportAll()).toEqual({ sounds: [], unread: ["Lost"] });
  });

  test("a bad entry is named and the rest still added", async () => {
    const library = L.createSoundLibrary(dir);
    const result = await library.importAll([
      { id: "custom-0000000000000001", name: "junk", ext: "wav", data: Buffer.from("not a sound at all").toString("base64") },
      { id: "../../x", name: "path", ext: "wav", data: WAV.toString("base64") },
      { id: "custom-0000000000000002", name: "ok", ext: "wav", data: WAV.toString("base64") },
    ]);
    expect(result).toEqual({ added: 1, failed: [{ name: "junk", error: L.MESSAGES.unplayable }] });
    expect(L.describeImport(result)).toEqual([
      "Added 1 notification sound.",
      "Couldn't add the sound junk: " + L.MESSAGES.unplayable,
    ]);
  });
});
