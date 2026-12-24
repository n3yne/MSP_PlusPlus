// Notification sounds: the built-in sounds, the notification types and the
// rules for which sound plays. The sounds are made here from short note lists,
// so there are no audio files to license or package.
//
// Shared by the main and Settings windows (script tag), the main process and
// tests (require). Playing is in windows/sound-player.js.
(function (root) {
  "use strict";

  const NONE = "none";
  const PEAK = 0.8;
  const ATTACK = 0.005;
  const RELEASE = 0.02; // every note fades to zero over its last 20 ms
  const LIMIT_MS = 2000;
  const MAX_CHOICES = 200;

  // Each note: { freq (Hz), at (s), length (s), gain (0-1), shape }.
  function note(freq, at, length, gain, shape) {
    return { freq, at, length, gain, shape: shape || "sine" };
  }

  const BUILT_IN = [
    { id: "chime", name: "Chime", notes: [note(880, 0, 0.5, 0.6), note(1318.5, 0.14, 0.7, 0.5)] },
    { id: "bell", name: "Bell", notes: [note(1046.5, 0, 1.1, 0.55), note(2093, 0, 0.6, 0.2), note(2794, 0, 0.35, 0.1)] },
    { id: "two-tone", name: "Two-tone", notes: [note(659.3, 0, 0.28, 0.7, "triangle"), note(880, 0.24, 0.45, 0.7, "triangle")] },
    { id: "alert", name: "Alert", notes: [
      note(987.8, 0, 0.16, 0.7, "triangle"), note(987.8, 0.2, 0.16, 0.7, "triangle"), note(1318.5, 0.4, 0.4, 0.7, "triangle"),
    ] },
    { id: "knock", name: "Knock", notes: [note(180, 0, 0.14, 0.8, "triangle"), note(180, 0.18, 0.18, 0.8, "triangle")] },
    { id: "ping", name: "Ping", notes: [note(1760, 0, 0.35, 0.55)] },
    { id: "soft", name: "Soft", notes: [note(523.3, 0, 0.8, 0.4), note(659.3, 0.05, 0.8, 0.3)] },
    { id: "rise", name: "Rise", notes: [
      note(523.3, 0, 0.25, 0.5), note(659.3, 0.12, 0.25, 0.5), note(784, 0.24, 0.25, 0.5), note(1046.5, 0.36, 0.55, 0.5),
    ] },
  ];

  function builtIn(id) {
    return BUILT_IN.find((s) => s.id === id) || null;
  }

  // The app's own notification types. "app:other" is any plugin message that
  // names no type of its own.
  const CORE_TYPES = Object.freeze([
    Object.freeze({ key: "app:tab-stopped", label: "A tab stopped working", default: "knock" }),
    Object.freeze({ key: "app:update", label: "MSP++ update", default: "rise" }),
    Object.freeze({ key: "app:plugins", label: "Plugin updates and changes", default: "soft" }),
    Object.freeze({ key: "app:other", label: "Other plugin messages", default: "ping" }),
  ]);

  // Ticket Notifications and Follow-up Reminders versions from before
  // notification sounds name no sound type and play the Windows pop-up sound
  // themselves, so the app adds none. Delete once those versions are gone.
  const OLD_PLUGIN_TYPE_PREFIXES = ["ticket-reply-", "follow-up-"];

  const TYPE_KEY = /^[a-z0-9][a-z0-9_-]{0,63}:[a-z0-9-]{1,40}$/;
  const CUSTOM_ID = /^custom-[0-9a-f]{16}$/;

  function isCustomId(id) {
    return typeof id === "string" && CUSTOM_ID.test(id);
  }

  // The samples of a built-in sound, for an AudioBuffer: starts and ends at
  // zero, never louder than PEAK.
  function render(sound, sampleRate) {
    const end = sound.notes.reduce((max, n) => Math.max(max, n.at + n.length), 0);
    const out = new Float32Array(Math.ceil(end * sampleRate));
    for (const n of sound.notes) {
      const start = Math.round(n.at * sampleRate);
      const count = Math.min(Math.round(n.length * sampleRate), out.length - start);
      for (let i = 0; i < count; i++) {
        const t = i / sampleRate;
        const cycle = (n.freq * t) % 1;
        const wave = n.shape === "triangle"
          ? (cycle < 0.25 ? 4 * cycle : cycle < 0.75 ? 2 - 4 * cycle : 4 * cycle - 4)
          : Math.sin(2 * Math.PI * cycle);
        const attack = Math.min(1, t / ATTACK);
        const release = Math.min(1, (count - 1 - i) / (RELEASE * sampleRate));
        out[start + i] += wave * n.gain * attack * release * Math.exp((-4 * t) / n.length);
      }
    }
    let peak = 0;
    for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
    if (peak > PEAK) for (let i = 0; i < out.length; i++) out[i] *= PEAK / peak;
    return out;
  }

  // The app's types plus those the loaded plugins declare (from getPluginInfo).
  function listTypes(pluginInfo) {
    const types = CORE_TYPES.slice();
    for (const p of Array.isArray(pluginInfo) ? pluginInfo : []) {
      if (p && p.loaded && Array.isArray(p.notificationSounds)) types.push(...p.notificationSounds);
    }
    return types;
  }

  function findType(types, key) {
    return types.find((t) => t.key === key) || null;
  }

  // The sound id (or "none") a notification of this type plays. customIds are
  // the added sounds that exist now.
  function resolve(typeKey, settings, types, customIds) {
    const s = settings || {};
    if (s.notificationSoundsOn === false) return NONE;
    const type = findType(types, typeKey) || findType(types, "app:other");
    if (!type) return NONE;
    const choices = s.notificationSounds || {};
    const choice = Object.prototype.hasOwnProperty.call(choices, type.key) ? choices[type.key] : "";
    if (choice === NONE || builtIn(choice)) return choice;
    if (isCustomId(choice) && (customIds || []).includes(choice)) return choice;
    // A plugin's old "Play the notification sound" switch, turned off.
    if (!choice && type.offSetting && s[type.offSetting] === false) return NONE;
    return type.default;
  }

  // The notificationSounds setting: { "<type key>": "<sound id>" }. A well-formed
  // id this version doesn't know is kept, so a newer version's choice survives.
  function validChoices(value) {
    if (value === undefined) return true;
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const entries = Object.entries(value);
    if (entries.length > MAX_CHOICES) return false;
    return entries.every(([key, id]) =>
      TYPE_KEY.test(key) && typeof id === "string" &&
      (id === NONE || /^[a-z0-9-]{1,30}$/.test(id) || CUSTOM_ID.test(id)));
  }

  // The type to sound for a plugin's ui.notify call, or null for no sound.
  // isNew: the bell entry didn't exist yet. A declared sound plays either way
  // (a second reply on a ticket still counts); anything else only once, so a
  // repeating save error doesn't beep each time.
  function pluginSoundType(opts, isNew, types) {
    if (!opts || opts.quiet === true) return null;
    // The app's own kinds aren't for plugins to play.
    if (typeof opts.sound === "string" && !opts.sound.startsWith("app:") && findType(types, opts.sound)) return opts.sound;
    if (opts.sound === undefined) {
      const type = String(opts.type || "");
      if (OLD_PLUGIN_TYPE_PREFIXES.some((p) => type.startsWith(p))) return null;
    }
    return isNew ? "app:other" : null;
  }

  // One sound per two seconds; the first wins.
  function createLimiter(now) {
    let last = -Infinity;
    return function () {
      const t = now();
      if (t - last < LIMIT_MS && t >= last) return false;
      last = t;
      return true;
    };
  }

  const api = {
    NONE, BUILT_IN, CORE_TYPES, builtIn, isCustomId, render, listTypes, findType,
    resolve, validChoices, pluginSoundType, createLimiter,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NotificationSounds = api;
})(typeof window !== "undefined" ? window : globalThis);
