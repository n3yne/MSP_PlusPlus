// Sign-in profiles: separate sets of sign-ins (cookies, site storage, saved
// logins) that each tab can use, so two accounts on the same site can be open
// at once, such as your own Microsoft 365 admin account in one tab and a
// customer's tenant in another.
//
//   Default    the shared sign-ins every tab used before profiles existed
//              (Electron's default session). Profile id "".
//   Profiles   the ones you add in Settings > Sign-In & Permissions > Sign-In Profiles, saved in the
//              settings as profiles: [{ id, name, color, deviceSignOn }]. Each
//              keeps its sign-ins on disk in the "persist:profile-<id>" session
//              (userData/Partitions/profile-<id>).
//   Temporary  built in, profile id "temp". Kept in memory only and forgotten
//              when its last tab closes. Its session is "msp-temp-<random>" and
//              a new one is started the next time a Temporary tab opens.
//
// Windows device sign-on is on for every profile unless turned off for one
// (deviceSignOn: false, or temporaryProfileDeviceSignOn: false for Temporary),
// and only while the app-wide "Use Windows Device Sign-On" is on.
//
// Shared by the main window, the settings window (script tags) and the main
// process and tests (require).
(function (root) {
  "use strict";

  const DEFAULT_ID = "";
  const TEMP_ID = "temp";
  const MAX_PROFILES = 20;
  const MAX_NAME_LENGTH = 40;
  const ID_PATTERN = /^[a-z0-9]{8}$/;
  const COLOR_PATTERN = /^#[0-9a-f]{6}$/;
  const PROFILE_PARTITION_PREFIX = "persist:profile-";
  const PROFILE_PARTITION_PATTERN = /^persist:profile-([a-z0-9]{8})$/;
  const TEMP_PARTITION_PATTERN = /^msp-temp-[a-z0-9]{8}$/;
  // The folder Electron keeps a "persist:profile-<id>" session in, under
  // userData/Partitions.
  const PROFILE_FOLDER_PATTERN = /^profile-([a-z0-9]{8})$/;

  const TEMP_COLOR = "#8a8f98";
  // Colours offered to new profiles in turn. Picked to stay readable as a
  // badge with white text in both themes.
  const COLORS = ["#2f80ed", "#9b51e0", "#eb5757", "#f2994a", "#27ae60", "#00a3a3", "#d6336c", "#795548"];

  function isPlainObject(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }

  function isProfileId(id) {
    return typeof id === "string" && ID_PATTERN.test(id);
  }

  // A fresh 8-character id. random() defaults to Math.random (tests pass their own).
  function randomId(random) {
    const rnd = typeof random === "function" ? random : Math.random;
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    let out = "";
    for (let i = 0; i < 8; i++) out += chars[Math.floor(rnd() * chars.length) % chars.length];
    return out;
  }

  // A new profile id not already in list.
  function newProfileId(list, random) {
    const taken = new Set((Array.isArray(list) ? list : []).map(function (p) { return p && p.id; }));
    for (let i = 0; i < 100; i++) {
      const id = randomId(random);
      if (!taken.has(id)) return id;
    }
    throw new Error("Couldn't pick a profile id");
  }

  function cleanName(name) {
    return typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH) : "";
  }

  function validProfile(p) {
    if (!isPlainObject(p)) return false;
    if (!isProfileId(p.id)) return false;
    if (typeof p.name !== "string" || !cleanName(p.name) || p.name.length > MAX_NAME_LENGTH) return false;
    if (typeof p.color !== "string" || !COLOR_PATTERN.test(p.color)) return false;
    if (p.deviceSignOn !== undefined && typeof p.deviceSignOn !== "boolean") return false;
    return true;
  }

  // The settings value: undefined (none yet) or up to MAX_PROFILES valid
  // profiles with different ids.
  function validProfiles(list) {
    if (list === undefined) return true;
    if (!Array.isArray(list) || list.length > MAX_PROFILES) return false;
    const ids = new Set();
    for (const p of list) {
      if (!validProfile(p) || ids.has(p.id)) return false;
      ids.add(p.id);
    }
    return true;
  }

  function profilesOf(settings) {
    const list = settings && settings.profiles;
    return Array.isArray(list) ? list.filter(validProfile) : [];
  }

  // The colour for the next new profile: the first one in COLORS no profile
  // uses yet, or the next in turn.
  function nextColor(list) {
    const used = new Set((Array.isArray(list) ? list : []).map(function (p) { return p && p.color; }));
    for (const c of COLORS) if (!used.has(c)) return c;
    return COLORS[(Array.isArray(list) ? list.length : 0) % COLORS.length];
  }

  // A new profile to add to list: { id, name, color, deviceSignOn: true }.
  // The name defaults to "Profile <n>".
  function createProfile(list, name, random) {
    const existing = Array.isArray(list) ? list : [];
    let n = existing.length + 1;
    const names = new Set(existing.map(function (p) { return p && p.name; }));
    while (names.has("Profile " + n)) n++;
    return {
      id: newProfileId(existing, random),
      name: cleanName(name) || "Profile " + n,
      color: nextColor(existing),
      deviceSignOn: true,
    };
  }

  // A copy of list with the profile id changed by patch (name, color,
  // deviceSignOn). Unknown ids and invalid values leave it as it was.
  function withChanges(list, id, patch) {
    return (Array.isArray(list) ? list : []).map(function (p) {
      if (!p || p.id !== id || !isPlainObject(patch)) return p;
      const next = Object.assign({}, p);
      if (patch.name !== undefined && cleanName(patch.name)) next.name = cleanName(patch.name);
      if (typeof patch.color === "string" && COLOR_PATTERN.test(patch.color.toLowerCase())) next.color = patch.color.toLowerCase();
      if (typeof patch.deviceSignOn === "boolean") next.deviceSignOn = patch.deviceSignOn;
      return next;
    });
  }

  function without(list, id) {
    return (Array.isArray(list) ? list : []).filter(function (p) { return p && p.id !== id; });
  }

  const TEMP_PROFILE = Object.freeze({ id: TEMP_ID, name: "Temporary", color: TEMP_COLOR, temporary: true });

  // What the tab bar and plugins see of a tab's profile: null for Default (or a
  // profile that no longer exists), otherwise { id, name, color, temporary }.
  function describe(settings, id) {
    if (id === TEMP_ID) return Object.assign({}, TEMP_PROFILE);
    if (!isProfileId(id)) return null;
    const p = profilesOf(settings).find(function (x) { return x.id === id; });
    return p ? { id: p.id, name: p.name, color: p.color, temporary: false } : null;
  }

  // Whether a tab may use this profile id now: Default, Temporary or a profile
  // in the settings.
  function exists(settings, id) {
    return id === DEFAULT_ID || id === TEMP_ID || describe(settings, id) !== null;
  }

  // The letter on a tab's profile badge.
  function initial(name) {
    const first = Array.from(cleanName(name))[0] || "?";
    return first.toUpperCase();
  }

  function newTempPartition(random) {
    return "msp-temp-" + randomId(random);
  }

  // The <webview> partition for a profile id: "" for Default (the default
  // session), the current Temporary session for "temp".
  function partitionFor(id, tempPartition) {
    if (id === TEMP_ID) return TEMP_PARTITION_PATTERN.test(tempPartition || "") ? tempPartition : "";
    return isProfileId(id) ? PROFILE_PARTITION_PREFIX + id : "";
  }

  function isProfilePartition(partition) {
    return typeof partition === "string" && PROFILE_PARTITION_PATTERN.test(partition);
  }

  function isTempPartition(partition) {
    return typeof partition === "string" && TEMP_PARTITION_PATTERN.test(partition);
  }

  // The only partitions a tab or pop-out page may use: "" (Default), a
  // profile's or a Temporary one.
  function isTabPartition(partition) {
    return partition === "" || partition === undefined || isProfilePartition(partition) || isTempPartition(partition);
  }

  // The profile id a partition belongs to ("" for Default and anything else).
  function idForPartition(partition) {
    if (isTempPartition(partition)) return TEMP_ID;
    const m = typeof partition === "string" ? PROFILE_PARTITION_PATTERN.exec(partition) : null;
    return m ? m[1] : DEFAULT_ID;
  }

  // Whether Windows device sign-on proofs go to Microsoft's sign-in page from
  // pages using this partition: the app-wide switch, then the profile's own.
  function deviceSignOnFor(settings, partition) {
    const s = settings || {};
    if (s.windowsDeviceSignOn === false) return false;
    if (isTempPartition(partition)) return s.temporaryProfileDeviceSignOn !== false;
    if (!isProfilePartition(partition)) return true;
    const id = idForPartition(partition);
    const p = profilesOf(s).find(function (x) { return x.id === id; });
    return !p || p.deviceSignOn !== false;
  }

  // Folders under userData/Partitions left by deleted profiles, to remove at
  // startup before any session uses them. Other folders are never touched.
  function staleProfileFolders(folderNames, settings) {
    const keep = new Set(profilesOf(settings).map(function (p) { return p.id; }));
    return (Array.isArray(folderNames) ? folderNames : []).filter(function (name) {
      const m = typeof name === "string" ? PROFILE_FOLDER_PATTERN.exec(name) : null;
      return !!m && !keep.has(m[1]);
    });
  }

  const api = {
    DEFAULT_ID,
    TEMP_ID,
    MAX_PROFILES,
    MAX_NAME_LENGTH,
    COLORS,
    TEMP_PROFILE,
    isProfileId,
    newProfileId,
    cleanName,
    validProfile,
    validProfiles,
    profilesOf,
    nextColor,
    createProfile,
    withChanges,
    without,
    describe,
    exists,
    initial,
    newTempPartition,
    partitionFor,
    isProfilePartition,
    isTempPartition,
    isTabPartition,
    idForPartition,
    deviceSignOnFor,
    staleProfileFolders,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Profiles = api;
})(typeof window !== "undefined" ? window : globalThis);
