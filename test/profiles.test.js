"use strict";

const Profiles = require("../src/shared/profiles");
const { createProfileSessions } = require("../src/main/profile-sessions");
const { validateSettings, DEFAULT_SETTINGS, tabsToRestore } = require("../src/main/utils");
const { tabShortcutForKey } = require("../src/shared/tab-shortcuts");

function seq(values) {
  let i = 0;
  return () => values[i++ % values.length];
}

const contoso = { id: "aaaa1111", name: "Contoso", color: "#2f80ed", deviceSignOn: true };
const fabrikam = { id: "bbbb2222", name: "Fabrikam", color: "#eb5757", deviceSignOn: false };

describe("sign-in profiles (shared/profiles.js)", () => {
  test("validProfiles accepts a list of distinct, well-formed profiles", () => {
    expect(Profiles.validProfiles(undefined)).toBe(true);
    expect(Profiles.validProfiles([])).toBe(true);
    expect(Profiles.validProfiles([contoso, fabrikam])).toBe(true);
    expect(Profiles.validProfiles([contoso, Object.assign({}, fabrikam, { id: contoso.id })])).toBe(false);
    expect(Profiles.validProfiles([Object.assign({}, contoso, { id: "Bad id!" })])).toBe(false);
    expect(Profiles.validProfiles([Object.assign({}, contoso, { name: "   " })])).toBe(false);
    expect(Profiles.validProfiles([Object.assign({}, contoso, { name: "x".repeat(41) })])).toBe(false);
    expect(Profiles.validProfiles([Object.assign({}, contoso, { color: "blue" })])).toBe(false);
    expect(Profiles.validProfiles([Object.assign({}, contoso, { deviceSignOn: "yes" })])).toBe(false);
    expect(Profiles.validProfiles("nope")).toBe(false);
    const many = [];
    for (let i = 0; i < Profiles.MAX_PROFILES + 1; i++) many.push({ id: "p" + String(i).padStart(7, "0"), name: "P" + i, color: "#000000" });
    expect(Profiles.validProfiles(many.slice(0, Profiles.MAX_PROFILES))).toBe(true);
    expect(Profiles.validProfiles(many)).toBe(false);
  });

  test("core settings validate profiles and the Temporary device sign-on switch", () => {
    expect(DEFAULT_SETTINGS.profiles).toEqual([]);
    expect(DEFAULT_SETTINGS.temporaryProfileDeviceSignOn).toBe(true);
    expect(validateSettings(Object.assign({}, DEFAULT_SETTINGS, { profiles: [contoso] }))).toBe(true);
    expect(validateSettings(Object.assign({}, DEFAULT_SETTINGS, { profiles: [{ id: "x" }] }))).toBe(false);
    expect(validateSettings(Object.assign({}, DEFAULT_SETTINGS, { temporaryProfileDeviceSignOn: "no" }))).toBe(false);
  });

  test("createProfile picks a free id, a name and an unused colour, with device sign-on on", () => {
    const first = Profiles.createProfile([], "", seq([0]));
    expect(first).toEqual({ id: "aaaaaaaa", name: "Profile 1", color: Profiles.COLORS[0], deviceSignOn: true });
    const second = Profiles.createProfile([first], "  Customer   A ", seq([0, 0, 0, 0, 0, 0, 0, 0, 0.99]));
    expect(second.id).not.toBe(first.id);
    expect(second.name).toBe("Customer A");
    expect(second.color).toBe(Profiles.COLORS[1]);
    expect(Profiles.validProfile(second)).toBe(true);
    // "Profile 2" is taken, so the next default name skips it.
    const third = Profiles.createProfile([first, Object.assign({}, second, { name: "Profile 2" })]);
    expect(third.name).toBe("Profile 3");
  });

  test("withChanges and without edit a copy of the list", () => {
    const list = [contoso, fabrikam];
    const renamed = Profiles.withChanges(list, contoso.id, { name: " Contoso Ltd ", color: "#ABCDEF", deviceSignOn: false });
    expect(renamed[0]).toEqual({ id: contoso.id, name: "Contoso Ltd", color: "#abcdef", deviceSignOn: false });
    expect(renamed[1]).toBe(fabrikam);
    expect(list[0].name).toBe("Contoso");
    // Empty names and bad colours are ignored.
    expect(Profiles.withChanges(list, contoso.id, { name: "  ", color: "red" })[0]).toEqual(contoso);
    expect(Profiles.without(list, contoso.id)).toEqual([fabrikam]);
  });

  test("describe and exists know Default, Temporary and the saved profiles", () => {
    const settings = { profiles: [contoso] };
    expect(Profiles.describe(settings, "")).toBeNull();
    expect(Profiles.describe(settings, "zzzz9999")).toBeNull();
    expect(Profiles.describe(settings, contoso.id)).toEqual({ id: contoso.id, name: "Contoso", color: "#2f80ed", temporary: false });
    expect(Profiles.describe(settings, "temp")).toEqual({ id: "temp", name: "Temporary", color: Profiles.TEMP_PROFILE.color, temporary: true });
    expect(Profiles.exists(settings, "")).toBe(true);
    expect(Profiles.exists(settings, "temp")).toBe(true);
    expect(Profiles.exists(settings, contoso.id)).toBe(true);
    expect(Profiles.exists(settings, fabrikam.id)).toBe(false);
    expect(Profiles.exists(settings, undefined)).toBe(false);
  });

  test("initial is the first letter of the name, upper-cased", () => {
    expect(Profiles.initial("contoso")).toBe("C");
    expect(Profiles.initial("  émile")).toBe("É");
    expect(Profiles.initial("")).toBe("?");
  });

  test("partitions map to and from profile ids", () => {
    const temp = Profiles.newTempPartition(seq([0.5]));
    expect(temp).toMatch(/^msp-temp-[a-z0-9]{8}$/);
    expect(Profiles.partitionFor("", temp)).toBe("");
    expect(Profiles.partitionFor(contoso.id, temp)).toBe("persist:profile-aaaa1111");
    expect(Profiles.partitionFor("temp", temp)).toBe(temp);
    expect(Profiles.partitionFor("temp", "persist:evil")).toBe("");
    expect(Profiles.partitionFor("../x", temp)).toBe("");

    expect(Profiles.idForPartition("persist:profile-aaaa1111")).toBe(contoso.id);
    expect(Profiles.idForPartition(temp)).toBe("temp");
    expect(Profiles.idForPartition("")).toBe("");
    expect(Profiles.idForPartition("persist:msp-copilot-web")).toBe("");

    expect(Profiles.isTabPartition("")).toBe(true);
    expect(Profiles.isTabPartition(undefined)).toBe(true);
    expect(Profiles.isTabPartition("persist:profile-aaaa1111")).toBe(true);
    expect(Profiles.isTabPartition(temp)).toBe(true);
    // Other sessions of the app (the Copilot window's) are never a tab's.
    expect(Profiles.isTabPartition("persist:msp-copilot-web")).toBe(false);
    expect(Profiles.isTabPartition("persist:profile-AAAA1111")).toBe(false);
    expect(Profiles.isTabPartition("msp-temp-x")).toBe(false);
    expect(Profiles.isTabPartition(null)).toBe(false);
  });

  test("device sign-on: the app-wide switch, then each profile's own", () => {
    const settings = { windowsDeviceSignOn: true, profiles: [contoso, fabrikam] };
    expect(Profiles.deviceSignOnFor(settings, "")).toBe(true);
    expect(Profiles.deviceSignOnFor(settings, "persist:profile-aaaa1111")).toBe(true);
    expect(Profiles.deviceSignOnFor(settings, "persist:profile-bbbb2222")).toBe(false);
    // A profile without the field (or one not found) keeps the default: on.
    expect(Profiles.deviceSignOnFor({ profiles: [{ id: "cccc3333", name: "C", color: "#000000" }] }, "persist:profile-cccc3333")).toBe(true);
    expect(Profiles.deviceSignOnFor(settings, "msp-temp-abcdefgh")).toBe(true);
    expect(Profiles.deviceSignOnFor(Object.assign({}, settings, { temporaryProfileDeviceSignOn: false }), "msp-temp-abcdefgh")).toBe(false);
    const off = Object.assign({}, settings, { windowsDeviceSignOn: false });
    expect(Profiles.deviceSignOnFor(off, "")).toBe(false);
    expect(Profiles.deviceSignOnFor(off, "persist:profile-aaaa1111")).toBe(false);
    expect(Profiles.deviceSignOnFor(off, "msp-temp-abcdefgh")).toBe(false);
  });

  test("staleProfileFolders lists only folders of profiles that are gone", () => {
    const names = ["profile-aaaa1111", "profile-bbbb2222", "msp-copilot-web", "profile-bad", "Cookies"];
    expect(Profiles.staleProfileFolders(names, { profiles: [contoso] })).toEqual(["profile-bbbb2222"]);
    expect(Profiles.staleProfileFolders(names, {})).toEqual(["profile-aaaa1111", "profile-bbbb2222"]);
    expect(Profiles.staleProfileFolders(null, {})).toEqual([]);
  });
});

describe("tab sessions (main/profile-sessions.js)", () => {
  function make() {
    const made = [];
    const setups = [];
    const defaultSession = { name: "default" };
    const sessions = createProfileSessions({
      defaultSession,
      fromPartition: (name) => { const s = { name }; made.push(s); return s; },
      setup: (ses, partition) => setups.push([ses.name, partition]),
    });
    return { sessions, made, setups, defaultSession };
  }

  test("sets up the default session at once and each profile session on first use", () => {
    const { sessions, made, setups, defaultSession } = make();
    expect(setups).toEqual([["default", ""]]);
    expect(sessions.ensure("")).toBe(defaultSession);
    const a = sessions.ensure("persist:profile-aaaa1111");
    expect(sessions.ensure("persist:profile-aaaa1111")).toBe(a);
    expect(made).toHaveLength(1);
    expect(setups).toEqual([["default", ""], ["persist:profile-aaaa1111", "persist:profile-aaaa1111"]]);
    expect(sessions.partitionOf(a)).toBe("persist:profile-aaaa1111");
    expect(sessions.partitionOf(defaultSession)).toBe("");
    expect(sessions.partitionOf({})).toBeNull();
    const seen = [];
    sessions.forEach((ses, partition) => seen.push(partition));
    expect(seen).toEqual(["", "persist:profile-aaaa1111"]);
  });

  test("refuses sessions that aren't a tab's", () => {
    const { sessions, made } = make();
    expect(() => sessions.ensure("persist:msp-copilot-web")).toThrow(/Not a tab partition/);
    expect(made).toHaveLength(0);
  });

  test("forget drops a profile's session but never the default one", () => {
    const { sessions, defaultSession } = make();
    const t = sessions.ensure("msp-temp-abcdefgh");
    expect(sessions.forget("msp-temp-abcdefgh")).toBe(t);
    expect(sessions.get("msp-temp-abcdefgh")).toBeNull();
    expect(sessions.partitionOf(t)).toBeNull();
    expect(sessions.forget("")).toBeNull();
    expect(sessions.get("")).toBe(defaultSession);
  });

  test("a setup that throws doesn't stop the session being used", () => {
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    const sessions = createProfileSessions({
      defaultSession: {},
      fromPartition: () => ({}),
      setup: () => { throw new Error("boom"); },
    });
    expect(sessions.ensure("persist:profile-aaaa1111")).toBeTruthy();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("restoring tabs in their profiles", () => {
  test("tabsToRestore keeps a valid profile id and drops anything else", () => {
    const saved = [
      { url: "https://a.example/", pinned: false, profile: "aaaa1111" },
      { url: "https://b.example/", pinned: true, profile: "../../evil" },
      { url: "https://c.example/" },
      "https://d.example/",
    ];
    expect(tabsToRestore(saved, true).tabs).toEqual([
      { url: "https://a.example/", pinned: false, profile: "aaaa1111" },
      { url: "https://b.example/", pinned: true },
      { url: "https://c.example/", pinned: false },
      { url: "https://d.example/", pinned: false },
    ]);
  });
});

describe("Ctrl+Shift+N", () => {
  test("opens a Temporary tab", () => {
    expect(tabShortcutForKey({ control: true, shift: true, key: "N" })).toEqual({ action: "new-temp-tab" });
    expect(tabShortcutForKey({ ctrlKey: true, shiftKey: true, key: "n" })).toEqual({ action: "new-temp-tab" });
    expect(tabShortcutForKey({ control: true, key: "n" })).toBeNull();
  });
});
