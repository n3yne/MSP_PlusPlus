// Settings > Notifications: the sound each kind of notification plays, and the
// sound files the person added.
/* global module, require */
(function (root) {
  "use strict";

  const node = typeof module !== "undefined" && module.exports;
  const Sounds = node ? require("../shared/notification-sounds") : root.NotificationSounds;
  const SoundPlayer = node ? require("./sound-player") : root.SoundPlayer;

  const MAX_SECONDS = 30;
  const CANT_PLAY = "This file can’t be played. Try saving it as MP3 or a standard WAV.";
  const TOO_LONG = "Sounds can be up to 30 seconds long.";

  // api is window.backupAPI; getSettings() returns this window's settings and
  // save(patch) saves a change.
  function init({ document, api, getSettings, save, createContext }) {
    const toggle = document.getElementById("setting-notification-sounds");
    const volume = document.getElementById("setting-notification-volume");
    const volumeValue = document.getElementById("notification-volume-value");
    const typeList = document.getElementById("sound-type-list");
    const soundList = document.getElementById("sound-list");
    const addButton = document.getElementById("btn-add-sound");
    const status = document.getElementById("sound-status");

    const player = SoundPlayer.createPlayer({
      readSound: (id) => api.readSound(id),
      getVolume: () => getSettings().notificationSoundVolume,
      createContext,
    });
    const notifier = SoundPlayer.createNotifier({
      player,
      getSettings,
      getPluginInfo: () => api.getPluginInfo(),
      listSounds: () => api.listSounds(),
    });

    let types = Sounds.listTypes([]);
    let sounds = [];
    let renaming = null; // sound id
    let removing = null; // sound id
    let renameDraft = "";
    let drawnTypes = "";
    const selects = new Map(); // type key -> its menu
    const rowButtons = new Map(); // "<sound id>:rename|remove" -> the button

    function element(tag, className, text) {
      const el = document.createElement(tag);
      if (className) el.className = className;
      if (text !== undefined) el.textContent = text;
      return el;
    }

    function button(text, label, onClick, style) {
      const el = element("button", "btn btn-small " + (style || "btn-secondary"), text);
      el.type = "button";
      if (label) el.setAttribute("aria-label", label);
      el.addEventListener("click", onClick);
      return el;
    }

    function option(value, text) {
      const el = element("option", "", text);
      el.value = value;
      return el;
    }

    // What the dropdown shows: the sound this type would play with sounds on.
    function selectedFor(typeKey) {
      const settings = Object.assign({}, getSettings(), { notificationSoundsOn: true });
      return Sounds.resolve(typeKey, settings, types, sounds.map((s) => s.id));
    }

    function choose(typeKey, soundId) {
      const choices = Object.assign({}, getSettings().notificationSounds);
      choices[typeKey] = soundId;
      save({ notificationSounds: choices });
    }

    function renderTypes() {
      const signature = JSON.stringify([
        types.map((t) => [t.key, t.label]),
        sounds.map((s) => [s.id, s.name]),
      ]);
      // A changed choice only moves the menu: rebuilding the rows would lose
      // the keyboard's place.
      if (signature === drawnTypes) {
        selects.forEach((select, key) => {
          const value = selectedFor(key);
          if (select.value !== value) select.value = value;
        });
        return;
      }
      drawnTypes = signature;
      typeList.textContent = "";
      selects.clear();
      types.forEach((type) => {
        const row = element("div", "settings-field sound-type-row");
        const id = "sound-type-" + type.key.replace(/[^a-z0-9_-]/g, "-");
        const label = element("label", "settings-field-label", type.label);
        label.setAttribute("for", id);
        const select = element("select", "settings-select-input");
        select.id = id;
        select.setAttribute("aria-label", "Sound for " + type.label);
        select.appendChild(option(Sounds.NONE, "None"));
        Sounds.BUILT_IN.forEach((s) => select.appendChild(option(s.id, s.name)));
        sounds.forEach((s) => select.appendChild(option(s.id, s.name + " (added)")));
        select.value = selectedFor(type.key);
        selects.set(type.key, select);
        select.addEventListener("change", () => { choose(type.key, select.value); });
        const controls = element("span", "settings-field-row");
        controls.appendChild(select);
        controls.appendChild(button("Play", "Play the sound for " + type.label, () => { player.play(select.value); }));
        row.appendChild(label);
        row.appendChild(controls);
        typeList.appendChild(row);
      });
    }

    function typesUsing(soundId) {
      const choices = getSettings().notificationSounds || {};
      return types.filter((t) => choices[t.key] === soundId);
    }

    async function removeSound(sound) {
      const result = await api.removeSound(sound.id);
      removing = null;
      if (result && result.error) {
        status.textContent = result.error;
      } else {
        status.textContent = "Removed " + sound.name + ".";
        // Types that used it go back to their defaults.
        const choices = Object.assign({}, getSettings().notificationSounds);
        const used = Object.keys(choices).filter((key) => choices[key] === sound.id);
        used.forEach((key) => { delete choices[key]; });
        if (used.length) await save({ notificationSounds: choices });
      }
      await reload();
      focus(addButton);
    }

    async function renameSound(sound) {
      const name = renameDraft.trim();
      renaming = null;
      if (name && name !== sound.name) {
        const result = await api.renameSound(sound.id, name);
        status.textContent = result && result.error ? result.error : "";
      }
      await reload();
      focus(rowButtons.get(sound.id + ":rename"));
    }

    function focus(el) {
      if (el && el.focus) el.focus();
    }

    // Ends a rename or remove question and puts focus back on its button.
    function cancel(sound, action) {
      renaming = null;
      removing = null;
      renderSounds();
      focus(rowButtons.get(sound.id + ":" + action));
    }

    // Returns the element to focus.
    function renameRow(row, sound) {
      const input = element("input", "settings-number-input sound-name-input");
      input.type = "text";
      input.maxLength = 60;
      input.value = renameDraft;
      input.setAttribute("aria-label", "New name for " + sound.name);
      input.addEventListener("input", () => { renameDraft = input.value; });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); renameDraft = input.value; renameSound(sound); }
        if (e.key === "Escape") cancel(sound, "rename");
      });
      row.appendChild(input);
      row.appendChild(button("Save", "Save the new name", () => { renameDraft = input.value; renameSound(sound); }));
      row.appendChild(button("Cancel", "", () => { cancel(sound, "rename"); }));
      return input;
    }

    // Draws the added sounds; returns what a rename or remove question should focus.
    function renderSounds() {
      soundList.textContent = "";
      rowButtons.clear();
      let question = null;
      if (!sounds.length) {
        soundList.appendChild(element("p", "settings-description", "No added sounds yet."));
        return question;
      }
      sounds.forEach((sound) => {
        const row = element("div", "sound-row");
        soundList.appendChild(row);
        if (renaming === sound.id) {
          question = renameRow(row, sound);
          return;
        }
        row.appendChild(element("span", "sound-name", sound.name));
        if (removing === sound.id) {
          const used = typesUsing(sound.id).map((t) => t.label);
          row.appendChild(element("span", "sound-confirm", used.length
            ? "Used by " + used.join(", ") + ". They go back to their default settings."
            : "Remove this sound?"));
          question = button("Remove", "Remove " + sound.name, () => { removeSound(sound); }, "btn-warning");
          row.appendChild(question);
          row.appendChild(button("Cancel", "", () => { cancel(sound, "remove"); }));
          return;
        }
        const rename = button("Rename", "Rename " + sound.name, () => {
          renaming = sound.id;
          renameDraft = sound.name;
          removing = null;
          focus(renderSounds());
        });
        const remove = button("Remove", "Remove " + sound.name, () => {
          removing = sound.id;
          renaming = null;
          focus(renderSounds());
        });
        rowButtons.set(sound.id + ":rename", rename);
        rowButtons.set(sound.id + ":remove", remove);
        row.appendChild(button("Play", "Play " + sound.name, () => { player.play(sound.id); }));
        row.appendChild(rename);
        row.appendChild(remove);
      });
      return question;
    }

    async function addSound() {
      addButton.disabled = true;
      status.textContent = "";
      try {
        const picked = await api.pickSound();
        if (!picked || picked.cancelled) return;
        if (picked.error) { status.textContent = picked.error; return; }
        let checked;
        try { checked = await player.check(picked.bytes); } catch { status.textContent = CANT_PLAY; return; }
        if (checked.duration > MAX_SECONDS) { status.textContent = TOO_LONG; return; }
        const result = await api.addSound(picked.token);
        if (result && result.error) { status.textContent = result.error; return; }
        status.textContent = "Added " + picked.name + ".";
        await reload();
      } catch (err) {
        console.warn("[Sounds] Add failed:", err);
        status.textContent = "That sound couldn’t be added.";
      } finally {
        addButton.disabled = false;
      }
    }

    // Updates the controls after a settings change.
    function render() {
      const settings = getSettings();
      toggle.checked = settings.notificationSoundsOn !== false;
      const level = Number.isInteger(settings.notificationSoundVolume) ? settings.notificationSoundVolume : 70;
      volume.value = String(level);
      volumeValue.textContent = level + "%";
      renderTypes();
    }

    // Reads the types and added sounds again.
    async function reload() {
      try {
        const [info, list] = await Promise.all([api.getPluginInfo(), api.listSounds()]);
        types = Sounds.listTypes(info);
        sounds = Array.isArray(list) ? list : [];
      } catch (err) {
        console.warn("[Sounds] Couldn't load sounds:", err);
      }
      render();
      renderSounds();
    }

    toggle.addEventListener("change", () => { save({ notificationSoundsOn: toggle.checked }); });
    volume.addEventListener("input", () => { volumeValue.textContent = volume.value + "%"; });
    volume.addEventListener("change", () => { save({ notificationSoundVolume: Math.round(Number(volume.value)) }); });
    addButton.addEventListener("click", addSound);
    api.onSoundsChanged(() => { player.clearCache(); reload(); });

    // For plugin settings panels: plays what a notification of this type would.
    async function playType(typeKey) {
      await player.play(await notifier.soundFor(typeKey));
    }

    return { render, reload, playType, addSound };
  }

  const exported = { init };
  if (node) module.exports = exported;
  else root.SoundSettings = exported;
})(typeof window !== "undefined" ? window : globalThis);
