// The first-start plugin picker: MSP++ comes with no plugins, so when no site
// plugin is installed (a new install, or an update from a version that bundled
// Freshservice) the main window asks which site plugin(s) and which optional
// plugins to install from the plugin directory. Installing restarts the app.
//
// main.js decides whether to open it (plugin-setup-status) and does the work
// (plugin-setup-refresh / -install / -skip / -restart). The plugin lists below
// are kept free of the DOM so the tests can require this file.
(function (root) {
  "use strict";

  // Directory entries, split into site plugins and the rest (grouped by category).
  //   plugins    plugin-directory getState().plugins
  //   preselect  ids to tick (plugins that were in use before the update)
  //   Stages     plugin-stages.js, when loaded: plugins below the default update
  //              stage (beta) start unticked
  function buildChoices(plugins, preselect, Categories, Stages) {
    const list = (Array.isArray(plugins) ? plugins : []).filter(function (p) {
      // Deprecated plugins aren't offered to new installs.
      return p && p.status !== "installed" && p.status !== "update" && p.deprecated !== true;
    });
    const isSite = function (p) { return p.site === true || p.category === "Sites"; };
    const sites = list.filter(isSite).sort(function (a, b) { return a.name.localeCompare(b.name); });
    const others = list.filter(function (p) { return !isSite(p); });
    const groups = Categories && typeof Categories.groupPlugins === "function"
      ? Categories.groupPlugins(others)
      : [{ name: "Plugins", plugins: others.slice().sort(function (a, b) { return a.name.localeCompare(b.name); }) }];
    const selected = new Set();
    const pre = Array.isArray(preselect) ? preselect : [];
    for (const p of list) {
      const finished = !Stages || Stages.meetsStage(p.stage, Stages.DEFAULT_UPDATE_STAGE);
      if (pre.includes(p.id) && p.compatible !== false && finished) selected.add(p.id);
    }
    return { sites: sites, groups: groups, selected: closeOver(selected, list) };
  }

  // Adds everything the ticked plugins require (when it's in the list).
  function closeOver(selected, list) {
    const byId = new Map(list.map(function (p) { return [p.id, p]; }));
    const out = new Set(selected);
    const queue = Array.from(out);
    while (queue.length) {
      const p = byId.get(queue.shift());
      for (const r of (p && p.requires) || []) {
        if (byId.has(r) && !out.has(r)) { out.add(r); queue.push(r); }
      }
    }
    return out;
  }

  // Ticking a plugin ticks what it needs; unticking one unticks what needs it.
  function toggle(selected, id, on, list) {
    let out = new Set(selected);
    if (on) {
      out.add(id);
      out = closeOver(out, list);
    } else {
      out.delete(id);
      let changed = true;
      while (changed) {
        changed = false;
        for (const p of list) {
          if (out.has(p.id) && (p.requires || []).some(function (r) { return !out.has(r) && list.some(function (x) { return x.id === r; }); })) {
            out.delete(p.id);
            changed = true;
          }
        }
      }
    }
    return out;
  }

  // Names of what a plugin needs, for "Also installs …".
  function requiredNames(plugin, list) {
    return (plugin.requires || []).map(function (r) {
      const p = list.find(function (x) { return x.id === r; });
      return p ? p.name : null;
    }).filter(Boolean);
  }

  // What the restore screen lists, from the plugin rows of a backup
  // (setup-restore.js planPlugins): the ones to install (one per plugin, all
  // ticked), those already here, and those that can't be installed, with why.
  function restoreChoices(rows) {
    const entries = [];
    const here = [];
    const unavailable = [];
    for (const r of Array.isArray(rows) ? rows : []) {
      if (r.status === "installed") {
        here.push(r.name);
      } else if (r.status === "repository") {
        const address = r.repository && r.repository.address;
        unavailable.push({ name: r.name, reason: "from another repository" +
          (r.repositoriesOff ? ", which this copy of MSP++ can't add" : ": add it in Settings first") +
          (address ? " (" + address + ")" : "") });
      } else if (r.status === "missing") {
        unavailable.push({ name: r.name, reason: r.source === "imported"
          ? "it was added from a file, so add it again by hand"
          : "it isn't in the plugin directory" });
      } else if (r.status === "incompatible") {
        unavailable.push({ name: r.name, reason: "it needs a newer version of MSP++" +
          (r.minAppVersion ? " (" + r.minAppVersion + ")" : "") });
      } else {
        let e = entries.find(function (x) { return x.id === r.installId; });
        if (!e) {
          e = { id: r.installId, name: r.name, version: r.version, stage: r.stage, description: r.description,
            requires: r.requires, site: r.site, compatible: true, notes: [] };
          entries.push(e);
        }
        if (r.status === "replaced") e.notes.push("Replaces " + r.replacedName);
        if (!r.enabled) e.notes.push("Was turned off, so it stays off");
      }
    }
    const selected = closeOver(new Set(entries.map(function (e) { return e.id; })), entries);
    return { entries: entries, here: here, unavailable: unavailable, selected: selected };
  }

  const api = { buildChoices: buildChoices, toggle: toggle, requiredNames: requiredNames, restoreChoices: restoreChoices };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
    return;
  }
  root.SetupPicker = api;

  // ==================== The dialog ====================

  const backup = root.backupAPI;
  if (!backup || typeof backup.getPluginSetup !== "function") return;

  function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  let status = null;      // from plugin-setup-status
  let entries = [];       // every directory entry offered
  let selected = new Set();
  const imported = [];    // names imported from files, waiting for restart
  let busy = false;

  const overlay = document.getElementById("plugin-setup");
  if (!overlay) return;
  const intro = document.getElementById("plugin-setup-intro");
  const body = document.getElementById("plugin-setup-list");
  const message = document.getElementById("plugin-setup-message");
  const btnInstall = document.getElementById("plugin-setup-install");
  const btnSkip = document.getElementById("plugin-setup-skip");
  const btnFile = document.getElementById("plugin-setup-file");
  const dontAsk = document.getElementById("plugin-setup-dont-ask");
  const restoreBar = document.getElementById("plugin-setup-restore-bar");
  const btnRestore = document.getElementById("plugin-setup-restore");
  const btnBack = document.getElementById("plugin-setup-back");
  const btnRun = document.getElementById("plugin-setup-run");
  const btnContinue = document.getElementById("plugin-setup-continue");
  const title = document.getElementById("plugin-setup-title");
  let restore = null; // the restore screen, while it's open

  function setMessage(text, kind) {
    message.textContent = text || "";
    message.className = "plugin-setup-message" + (kind ? " " + kind : "");
  }

  function updateFooter() {
    const n = selected.size;
    if (n > 0) btnInstall.textContent = n === 1 ? "Install 1 plugin" : "Install " + n + " plugins";
    else btnInstall.textContent = imported.length ? "Restart now" : "Install";
    btnInstall.disabled = busy || (n === 0 && imported.length === 0);
    btnSkip.disabled = busy;
    btnFile.disabled = busy;
    btnRestore.disabled = busy;
    const siteTicked = entries.some(function (p) { return (p.site === true || p.category === "Sites") && selected.has(p.id); });
    if (!busy && !message.classList.contains("error")) {
      if (imported.length) setMessage("Imported " + imported.join(", ") + ". It loads when MSP++ restarts.");
      else if (entries.length && !siteTicked) setMessage("Without a site plugin, MSP++ works as a plain tabbed browser.", "hint");
      else setMessage("");
    }
  }

  function checkRow(checked, disabled, onChange) {
    const label = el("label", "plugin-setup-row");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = checked;
    box.disabled = disabled;
    box.addEventListener("change", function () { onChange(box.checked); });
    label.appendChild(box);
    return label;
  }

  // checked, onChange and list: the plugin screen's by default, or the restore screen's.
  function row(p, checked, onChange, list) {
    const label = checkRow(checked, busy || p.compatible === false, onChange);
    const text = el("span", "plugin-setup-text");
    const title = el("span", "plugin-setup-name", p.name);
    if (p.version) title.appendChild(el("span", "plugin-setup-version", " v" + p.version));
    const Stages = root.PluginStages;
    // Every plugin gets a stage badge; no stage in the manifest is stable.
    if (Stages) {
      const st = Stages.info(p.stage);
      const badge = el("span", "plugin-badge plugin-badge-stage plugin-badge-stage-" + st.id, st.label);
      badge.title = st.description;
      title.appendChild(document.createTextNode(" "));
      title.appendChild(badge);
    }
    text.appendChild(title);
    if (p.description) text.appendChild(el("span", "plugin-setup-desc", p.description));
    const needs = requiredNames(p, list);
    if (p.compatible === false) {
      text.appendChild(el("span", "plugin-setup-note", "Needs a newer version of MSP++" + (p.minAppVersion ? " (" + p.minAppVersion + ")" : "")));
    } else if (needs.length) {
      text.appendChild(el("span", "plugin-setup-note", "Also installs " + needs.join(", ")));
    }
    for (const note of p.notes || []) text.appendChild(el("span", "plugin-setup-note", note));
    label.appendChild(text);
    return label;
  }

  function section(title, hint, plugins) {
    const wrap = el("section", "plugin-setup-section");
    const head = el("h3", "plugin-setup-heading", title);
    if (hint) head.appendChild(el("span", "plugin-setup-heading-hint", hint));
    wrap.appendChild(head);
    for (const p of plugins) {
      wrap.appendChild(row(p, selected.has(p.id), function (on) {
        selected = toggle(selected, p.id, on, entries);
        if (message.classList.contains("error")) setMessage("");
        render();
      }, entries));
    }
    return wrap;
  }

  let choices = null;

  function render() {
    if (restore) return;
    body.replaceChildren();
    if (!choices) return;
    if (choices.sites.length) {
      body.appendChild(section("Sites", "Pick the site(s) you work in", choices.sites));
    }
    const groups = choices.groups.filter(function (g) { return g.plugins.length; });
    if (groups.length) {
      body.appendChild(el("h2", "plugin-setup-part", "Optional plugins"));
      for (const g of groups) body.appendChild(section(g.name, "", g.plugins));
    }
    updateFooter();
  }

  function showLoading(text) {
    body.replaceChildren(el("div", "plugin-setup-loading", text));
  }

  function showOffline(error, onRetry) {
    body.replaceChildren();
    const box = el("div", "plugin-setup-offline");
    box.appendChild(el("p", "plugin-setup-offline-title", "Couldn't reach the plugin directory"));
    const hint = "Check the internet connection and try again.";
    // Network errors come through as Chromium codes such as net::ERR_INTERNET_DISCONNECTED.
    const detail = !error ? hint : /^net::/.test(error) ? hint + " (" + error + ")" : error;
    box.appendChild(el("p", "plugin-setup-offline-detail", detail));
    box.appendChild(el("p", "plugin-setup-offline-detail",
      "You can also install a plugin from a .mspplugin file, or skip for now and install plugins later from Settings > Plugins > Browse."));
    const retry = el("button", "btn btn-primary", "Try again");
    retry.type = "button";
    retry.addEventListener("click", onRetry || load);
    box.appendChild(retry);
    body.appendChild(box);
    updateFooter();
  }

  async function load() {
    showLoading("Loading the plugin directory…");
    setMessage("");
    let state;
    try {
      state = await backup.refreshPluginSetup();
    } catch (err) {
      if (!restore) showOffline(err && err.message);
      return;
    }
    // The backup screen was opened meanwhile: Back loads this again.
    if (restore) return;
    if (!state || (state.error && !(state.plugins || []).length)) {
      showOffline(state && state.error);
      return;
    }
    // On an update, keep ticks the user already changed on a retry.
    const keep = choices ? Array.from(selected) : status.preselect;
    // A retry keeps whatever the user ticked, below beta or not.
    choices = buildChoices(state.plugins, keep, root.PluginCategories, choices ? null : root.PluginStages);
    entries = [].concat(choices.sites, ...choices.groups.map(function (g) { return g.plugins; }));
    selected = choices.selected;
    if (!entries.length) {
      body.replaceChildren(el("div", "plugin-setup-loading", "The plugin directory is empty right now."));
      updateFooter();
      return;
    }
    render();
  }

  function setBusy(on) {
    busy = on;
    for (const box of body.querySelectorAll("input[type=checkbox]")) box.disabled = on;
    updateFooter();
  }

  btnInstall.addEventListener("click", async function () {
    if (busy) return;
    if (selected.size === 0) {
      if (imported.length) {
        setBusy(true);
        setMessage("Restarting MSP++…");
        backup.restartAfterPluginSetup();
      }
      return;
    }
    setBusy(true);
    setMessage("Downloading " + (selected.size === 1 ? "1 plugin" : selected.size + " plugins") + "…");
    let result;
    try {
      result = await backup.installPluginSetup(Array.from(selected));
    } catch (err) {
      result = { success: false, error: (err && err.message) || String(err) };
    }
    if (result && result.success) {
      setMessage("Installed. Restarting MSP++…", "ok");
      return; // main.js restarts the app
    }
    busy = false;
    setMessage((result && result.error) || "The plugins couldn't be installed.", "error");
    render();
  });

  btnSkip.addEventListener("click", async function () {
    if (busy) return;
    setBusy(true);
    try { await backup.skipPluginSetup(dontAsk.checked); } catch { /* close anyway */ }
    overlay.classList.remove("visible");
  });

  btnFile.addEventListener("click", async function () {
    if (busy) return;
    setBusy(true);
    let result;
    try { result = await backup.importPlugin("file"); } catch (err) { result = { success: false, error: err && err.message }; }
    busy = false;
    if (result && result.success) {
      imported.push(result.name || result.id);
      setMessage("");
    } else if (result && !result.cancelled) {
      setMessage((result && result.error) || "That file couldn't be imported.", "error");
    }
    if (choices) render(); else updateFooter();
  });

  // ==================== Import settings from backup ====================

  function showMode(restoring) {
    title.textContent = restoring ? "Restore from backup" : "Choose your plugins";
    restoreBar.hidden = restoring;
    intro.hidden = restoring;
    for (const e of [btnInstall, btnSkip, btnFile, dontAsk.parentElement]) e.hidden = restoring;
    btnBack.hidden = !restoring;
    btnRun.hidden = !restoring;
    btnContinue.hidden = true;
  }

  function restoreButtons() {
    btnBack.disabled = busy;
    btnRun.disabled = busy || !restore || !restore.ready;
    btnContinue.disabled = busy;
  }

  function renderRestore() {
    body.replaceChildren();
    const made = [];
    if (restore.appVersion) made.push("MSP++ " + restore.appVersion);
    if (restore.exportedAt && !isNaN(Date.parse(restore.exportedAt))) made.push("on " + new Date(restore.exportedAt).toLocaleString());
    body.appendChild(el("p", "plugin-setup-intro",
      (made.length ? "Backup from " + made.join(" ") + ". " : "") +
      "Your settings are restored, the ticked plugins are installed and MSP++ restarts."));
    if (restore.locked) { renderLocked(); return; }
    const c = restore.choices;
    if (c.entries.length) {
      const wrap = el("section", "plugin-setup-section");
      wrap.appendChild(el("h3", "plugin-setup-heading", "Plugins to install"));
      for (const p of c.entries) {
        wrap.appendChild(row(p, restore.selected.has(p.id), function (on) {
          restore.selected = toggle(restore.selected, p.id, on, c.entries);
          restore.failed = false;
          setMessage("");
          renderRestore();
        }, c.entries));
      }
      body.appendChild(wrap);
    }
    if (c.here.length) body.appendChild(el("p", "plugin-setup-intro", "Already installed: " + c.here.join(", ") + "."));
    for (const u of c.unavailable) {
      body.appendChild(el("p", "plugin-setup-note", u.name + " won't be installed: " + u.reason + "."));
    }
    if (restore.data.length) {
      const wrap = el("section", "plugin-setup-section");
      wrap.appendChild(el("h3", "plugin-setup-heading", "Data in the backup"));
      wrap.appendChild(el("p", "plugin-setup-intro",
        "Only what was ticked and could be read when the backup was made is listed."));
      for (const d of restore.data) {
        const label = checkRow(restore.wanted.has(d.id), busy, function (on) {
          if (on) restore.wanted.add(d.id); else restore.wanted.delete(d.id);
        });
        const text = el("span", "plugin-setup-text", d.label);
        for (const line of d.details || []) text.appendChild(el("span", "plugin-setup-desc", line));
        label.appendChild(text);
        wrap.appendChild(label);
      }
      body.appendChild(wrap);
    }
    btnContinue.hidden = !restore.failed;
    btnRun.textContent = restore.failed ? "Try again" : "Restore and restart";
    restoreButtons();
  }

  const OPEN_TABS = ":open-tabs"; // not a plugin id
  const API_KEYS = ":api-keys"; // nor this
  const SOUNDS = ":sounds"; // nor this

  // The password screen for an encrypted backup.
  function renderLocked() {
    const wrap = el("section", "plugin-setup-section");
    wrap.appendChild(el("p", "plugin-setup-intro", "This backup is encrypted. Enter its password."));
    const input = document.createElement("input");
    input.type = "password";
    input.className = "plugin-setup-password";
    input.placeholder = "Password";
    input.disabled = busy;
    const unlock = el("button", "btn btn-secondary", "Unlock");
    unlock.type = "button";
    unlock.disabled = busy;
    const go = function () { if (input.value) pickBackup(false, input.value); };
    unlock.addEventListener("click", go);
    input.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
    wrap.appendChild(input);
    wrap.appendChild(unlock);
    body.appendChild(wrap);
    btnRun.hidden = true;
    btnContinue.hidden = true;
    restoreButtons();
    if (!busy) input.focus();
  }

  async function pickBackup(retry, password) {
    if (busy) return;
    setBusy(true);
    if (restore) restoreButtons();
    if (password) setMessage("Unlocking…");
    let result;
    try {
      result = await backup.pickSetupBackup(retry, password);
    } catch (err) {
      result = { success: false, error: (err && err.message) || String(err) };
    }
    setBusy(false);
    if (!result || result.cancelled) return;
    if (result.needsPassword) {
      restore = { ready: false, locked: true };
      setMessage(result.error || "", result.error ? "error" : "");
      showMode(true);
      renderRestore();
      return;
    }
    if (result.offline) {
      restore = { ready: false };
      showMode(true);
      showOffline(result.error, function () { pickBackup(true); });
      setMessage("");
      restoreButtons();
      return;
    }
    if (!result.success) {
      setMessage(result.error || "That file couldn't be read.", "error");
      return;
    }
    const c = restoreChoices(result.plugins);
    const data = (result.openTabs ? [{ id: OPEN_TABS, label: "Open tabs" }] : []).concat(result.data || []);
    if (result.sounds) data.push({ id: SOUNDS, label: "Added sounds" });
    if ((result.apiKeys || []).length) data.push({ id: API_KEYS, label: "API keys", details: result.apiKeys });
    restore = {
      ready: true, failed: false, choices: c, selected: c.selected, data: data,
      wanted: new Set(data.map(function (d) { return d.id; })),
      appVersion: result.appVersion, exportedAt: result.exportedAt,
    };
    setMessage("");
    showMode(true);
    renderRestore();
  }

  async function runRestore(skipFailed) {
    if (busy || !restore || !restore.ready) return;
    busy = true;
    for (const box of body.querySelectorAll("input[type=checkbox]")) box.disabled = true;
    restoreButtons();
    setMessage("Restoring…");
    let result;
    try {
      result = await backup.restoreSetupBackup({
        pluginIds: Array.from(restore.selected),
        dataIds: Array.from(restore.wanted).filter(function (id) { return id !== OPEN_TABS && id !== API_KEYS && id !== SOUNDS; }),
        openTabs: restore.wanted.has(OPEN_TABS),
        sounds: restore.wanted.has(SOUNDS),
        apiKeys: restore.wanted.has(API_KEYS),
        skipFailed: skipFailed === true,
      });
    } catch (err) {
      result = { success: false, error: (err && err.message) || String(err) };
    }
    if (result && result.success) {
      setMessage("Restored. Restarting MSP++…", "ok");
      return; // main.js restarts the app
    }
    busy = false;
    if (result && result.cancelled) {
      setMessage("Nothing was restored.");
    } else {
      restore.failed = Boolean(result && result.failed && result.failed.length);
      setMessage(restore.failed
        ? "Couldn't download " + result.failed.join(", ") + ". " + (result.error || "") + " Nothing has been restored yet."
        : (result && result.error) || "The backup couldn't be restored.", "error");
    }
    renderRestore();
  }

  btnRestore.addEventListener("click", function () { pickBackup(false); });
  btnRun.addEventListener("click", function () { runRestore(false); });
  btnContinue.addEventListener("click", function () { runRestore(true); });
  btnBack.addEventListener("click", async function () {
    if (busy) return;
    try { await backup.cancelSetupBackup(); } catch { /* nothing was staged */ }
    restore = null;
    setMessage("");
    showMode(false);
    if (choices) render(); else load();
  });

  async function start() {
    try {
      status = await backup.getPluginSetup();
    } catch {
      return;
    }
    if (!status || !status.show) return;
    intro.textContent = status.existingInstall
      ? "MSP++ no longer comes with plugins built in, so choose the ones to install. The ones you were using are already ticked, and your settings, notes and other data are kept."
      : "MSP++ works through plugins. Choose the site you work in and any extras you'd like. You can add or remove plugins any time in Settings > Plugins.";
    overlay.classList.add("visible");
    load();
  }

  start();
})(typeof window !== "undefined" ? window : globalThis);
