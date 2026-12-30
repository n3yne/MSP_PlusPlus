"use strict";

// "Import settings from backup" on the first-run plugin picker: works out which
// of the backup's plugins can be installed here. main.js does the downloading
// and stages the rest for the next start (pending-import.js).

function isSite(p) {
  return Boolean(p) && (p.site === true || Boolean(p.site) || p.category === "Sites");
}

// One row per plugin in the backup:
//   { id, installId, name, version, stage, description, requires, site, compatible,
//     minAppVersion, enabled, status }
// status: "available" (in the directory), "replaced" (deprecated: its
// replacement is installed instead), "installed" (already here), "incompatible"
// (needs a newer MSP++), "missing" (not in the directory) or "repository" (from
// another developer's repository, which a backup never adds or installs from).
//   backup     parseSettingsExport().data
//   directory  pluginDirectory.getState().plugins
//   installed  pluginManager.getPluginInfo()
function planPlugins(backup, directory, installed, { repositoriesEnabled = true } = {}) {
  const byId = new Map((directory || []).map((p) => [p.id, p]));
  const here = new Set((installed || []).map((p) => p.id));
  const details = (backup && backup.pluginDetails) || {};
  const states = (backup && backup.plugins) || {};
  const ids = Array.from(new Set(Object.keys(details).concat(Object.keys(states))));
  const rows = ids.map((id) => {
    const saved = details[id] || {};
    let entry = byId.get(id);
    let status = "available";
    let installId = id;
    let replacedName = "";
    if (here.has(id)) status = "installed";
    else if (saved.source === "repository") {
      status = "repository";
      entry = undefined;
    } else if (!entry) status = "missing";
    else if (entry.deprecated && entry.replacedBy && (byId.has(entry.replacedBy) || here.has(entry.replacedBy))) {
      replacedName = entry.name;
      installId = entry.replacedBy;
      entry = byId.get(installId) || entry;
      status = here.has(installId) ? "installed" : "replaced";
    }
    if ((status === "available" || status === "replaced") && entry.compatible === false) status = "incompatible";
    return {
      id,
      installId,
      name: (entry && entry.name) || saved.name || id,
      replacedName,
      version: (entry && entry.version) || saved.version || "",
      stage: (entry && entry.stage) || "",
      description: (entry && entry.description) || "",
      requires: (entry && entry.requires) || [],
      site: isSite(entry),
      compatible: status === "available" || status === "replaced",
      minAppVersion: (entry && entry.minAppVersion) || "",
      enabled: states[id] !== false,
      source: saved.source || "",
      repository: saved.repository || null,
      repositoriesOff: !repositoriesEnabled,
      status,
    };
  });
  return rows.sort((a, b) => Number(b.site) - Number(a.site) || a.name.localeCompare(b.name));
}

// The ids of `chosen` that can be installed from the plan.
function installable(plan, chosen) {
  const wanted = new Set(Array.isArray(chosen) ? chosen : []);
  return Array.from(new Set(plan
    .filter((r) => (r.status === "available" || r.status === "replaced") && wanted.has(r.installId))
    .map((r) => r.installId)));
}

// The on/off choices to save: { id: enabled } for the plugins being installed
// and those already here. A replacement is on if any plugin it replaces was.
function enabledStates(plan, staged) {
  const coming = new Set(staged);
  const out = {};
  for (const r of plan) {
    if (r.status !== "installed" && !coming.has(r.installId)) continue;
    out[r.installId] = Boolean(out[r.installId]) || r.enabled;
  }
  return out;
}

// Names of loaded plugins that had an API key on the old PC and have none here.
//   details          backup pluginDetails
//   installed        pluginManager.getPluginInfo()
//   settings         the raw settings.json
//   credentialFields pluginManager.getCredentialFields()
function missingKeys(details, installed, settings, credentialFields) {
  const names = [];
  for (const p of installed || []) {
    if (!details || !details[p.id] || !details[p.id].hasKey) continue;
    const own = new Set(p.credentials || []);
    const saved = (credentialFields || []).some((c) => own.has(c.plain) && settings && settings[c.encrypted]);
    if (own.size && !saved) names.push(p.name || p.id);
  }
  return names;
}

module.exports = { planPlugins, installable, enabledStates, missingKeys, isSite };
