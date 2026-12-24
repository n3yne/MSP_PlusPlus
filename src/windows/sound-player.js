// Plays notification sounds, in the main and Settings windows. Windows pop-ups
// can't play a file the person added, so the app plays every sound itself and
// plugins make their pop-ups silent.
/* global module, require */
(function (root) {
  "use strict";

  const Sounds = typeof module !== "undefined" && module.exports
    ? require("../shared/notification-sounds")
    : root.NotificationSounds;

  // How long after the last sound ends the audio stream is closed.
  const IDLE_MS = 500;
  const MAX_SECONDS = 30;

  // readSound(id) resolves to an added sound's bytes; getVolume() is 0-100.
  function createPlayer({ readSound, getVolume, createContext }) {
    let context = null;
    let playing = 0;
    let idleTimer = null;
    let cache = new Map(); // sound id -> Promise<AudioBuffer>

    function ctx() {
      if (!context) context = createContext ? createContext() : new root.AudioContext();
      return context;
    }

    // A context left running holds an audio stream open, which can keep Windows
    // from sleeping, so it is suspended whenever nothing is playing.
    function idleSoon() {
      clearTimeout(idleTimer);
      if (playing > 0) return;
      idleTimer = setTimeout(function () {
        if (playing === 0 && context) Promise.resolve(context.suspend()).catch(function () {});
      }, IDLE_MS);
    }

    function decode(bytes) {
      // decodeAudioData takes over the buffer it is given, so hand it a copy.
      const copy = new Uint8Array(bytes).slice().buffer;
      return ctx().decodeAudioData(copy);
    }

    async function load(soundId) {
      const sound = Sounds.builtIn(soundId);
      if (sound) {
        const rate = ctx().sampleRate;
        const samples = Sounds.render(sound, rate);
        const buffer = ctx().createBuffer(1, samples.length, rate);
        buffer.getChannelData(0).set(samples);
        return buffer;
      }
      const bytes = await readSound(soundId);
      if (!bytes) throw new Error("Sound not found");
      const buffer = await decode(bytes);
      // Add Sound refuses these; one from a backup file hasn't been checked.
      // null stays cached, so it isn't decoded again.
      return buffer.duration > MAX_SECONDS ? null : buffer;
    }

    function bufferFor(soundId) {
      let entry = cache.get(soundId);
      if (!entry) {
        entry = load(soundId);
        cache.set(soundId, entry);
        const stored = cache;
        entry.catch(function () { stored.delete(soundId); });
      }
      return entry;
    }

    // Never throws: a sound that fails must not stop the notification.
    async function play(soundId) {
      if (!soundId || soundId === Sounds.NONE) return;
      try {
        const buffer = await bufferFor(soundId);
        if (!buffer) { idleSoon(); return; }
        const c = ctx();
        clearTimeout(idleTimer);
        playing++;
        try {
          await c.resume();
          const source = c.createBufferSource();
          source.buffer = buffer;
          const gain = c.createGain();
          const volume = Math.min(100, Math.max(0, Number(getVolume()))) / 100;
          gain.gain.value = Number.isFinite(volume) ? volume * volume : 0.49;
          source.connect(gain);
          gain.connect(c.destination);
          source.onended = function () { playing--; idleSoon(); };
          source.start();
        } catch (err) {
          playing--;
          idleSoon();
          throw err;
        }
      } catch (err) {
        idleSoon(); // loading may have opened the audio stream
        console.warn("[Sounds] Couldn't play " + soundId + ":", err && err.message ? err.message : err);
      }
    }

    // Decodes a file that is about to be added; rejects if it can't be played.
    async function check(bytes) {
      try {
        const buffer = await decode(bytes);
        return { duration: buffer.duration };
      } finally {
        idleSoon();
      }
    }

    function clearCache() { cache = new Map(); }

    return { play, check, clearCache };
  }

  // Plays the sound for a notification type: looks up the settings, the types
  // loaded plugins declare and the added sounds, and keeps bursts to one sound.
  // getSettings and getPluginInfo and listSounds may return promises.
  function createNotifier({ player, getSettings, getPluginInfo, listSounds, now }) {
    const limiter = Sounds.createLimiter(now || Date.now);

    async function loadTypes() {
      try { return Sounds.listTypes(await getPluginInfo()); } catch { return Sounds.listTypes([]); }
    }
    async function customIds() {
      try { return (await listSounds()).map((s) => s.id); } catch { return []; }
    }
    async function soundFor(typeKey) {
      const [settings, types, ids] = await Promise.all([getSettings(), loadTypes(), customIds()]);
      return Sounds.resolve(typeKey, settings, types, ids);
    }

    async function notify(typeKey) {
      try {
        const id = await soundFor(typeKey);
        if (id !== Sounds.NONE && limiter()) await player.play(id);
      } catch (err) {
        console.warn("[Sounds] Notification sound failed:", err && err.message ? err.message : err);
      }
    }

    // For a plugin's ui.notify call (see NotificationSounds.pluginSoundType).
    async function notifyPlugin(opts, isNew) {
      const key = Sounds.pluginSoundType(opts, isNew, await loadTypes());
      if (key) await notify(key);
    }

    return { notify, notifyPlugin, soundFor, loadTypes };
  }

  const api = { createPlayer, createNotifier };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SoundPlayer = api;
})(typeof window !== "undefined" ? window : globalThis);
