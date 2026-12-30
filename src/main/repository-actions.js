"use strict";

// What Settings does with plugin repositories from other developers, and the
// native dialogs that ask first. Names come from the repository, already cut to
// one line (plugin-directory.js).

const PluginStages = require("../shared/plugin-stages");

const WARNING = "Plugins from this repository can read the pages and tickets you open, use your saved API keys " +
  "and run code on this PC, the same as MSP++ itself. MSP++ doesn't check them. " +
  "Only add a repository from someone you trust.";

const MAX_LISTED = 15;

// getDirectory()  the plugin directory service
// ask(options)    electron.dialog.showMessageBox on the Settings window
// changed()       tells the windows the state changed
function createRepositoryActions({ getDirectory, ask, changed }) {
  let asking = false;
  const failed = (error) => ({ success: false, staged: [], error });

  // One at a time, and every failure comes back as { success: false, error }.
  async function one(run) {
    if (asking) return failed("Wait for the current change to finish");
    asking = true;
    try {
      return await run(getDirectory());
    } catch (err) {
      return failed(err.message || String(err));
    } finally {
      asking = false;
    }
  }

  // Cancel is the default in every one of these.
  async function confirmed(title, button, message, detail) {
    const answer = await ask({
      type: "warning", buttons: [button, "Cancel"], defaultId: 1, cancelId: 1, noLink: true, title, message, detail,
    });
    return answer.response === 0;
  }

  const find = (directory, id) => directory.getState().repositories.find((r) => r.id === id);

  const add = (address) => one(async (directory) => {
    if (typeof address !== "string" || !address.trim()) return failed("Enter the repository's address");
    const seen = await directory.previewRepository(address.trim().slice(0, 2000));
    const count = seen.plugins.length;
    const ok = await confirmed("Add Plugin Repository", "Add Repository", `Add ${seen.name}?`,
      `Address: ${seen.address}\nKey fingerprint: ${seen.fingerprint}\n` +
      `It offers ${count} ${count === 1 ? "plugin" : "plugins"}.\n\n${WARNING}`);
    if (!ok) return { cancelled: true };
    directory.addRepository(seen.token);
    changed();
    return { success: true, name: seen.name };
  });

  const remove = (id) => one(async (directory) => {
    const result = directory.removeRepository(id);
    changed();
    return result;
  });

  const acceptKey = (id) => one(async (directory) => {
    const repo = find(directory, id);
    if (!repo || !repo.keyChange) return failed("There's no new key to accept");
    const next = repo.keyChange.fingerprint;
    const ok = await confirmed("Repository Key Changed", "Accept New Key",
      `Accept the new signing key of ${repo.name}?`,
      `Address: ${repo.url}\nOld fingerprint: ${repo.fingerprint}\nNew fingerprint: ${next}\n\n` +
      "Check with the developer before accepting it. If they didn't change their key, " +
      `someone else may control this repository.\n\n${WARNING}`);
    if (!ok) return { cancelled: true };
    directory.acceptRepositoryKey(id, next);
    changed();
    return { success: true };
  });

  const line = (item, repositoryName) => {
    const stage = PluginStages.isStable(item.stage) ? "" : `, ${PluginStages.info(item.stage).label}`;
    return `• ${item.name} v${item.version}${stage}${item.deprecated ? ", deprecated" : ""}` +
      `, from ${item.repository ? repositoryName : "the MSP++ plugin directory"}`;
  };

  // Asks when the repository would put a plugin in that isn't installed from it
  // yet. Updating doesn't ask again.
  const install = (repositoryId, id, replace) => one(async (directory) => {
    const planned = await directory.planRepositoryInstall(repositoryId, id, { replace });
    if (planned.error) return failed(planned.error);
    const { repository, plugin, items } = planned;
    if (items.some((i) => i.repository && i.isNew)) {
      const ok = await confirmed("Install Third-party Plugin", plugin.replaces ? "Replace Plugin" : "Install Plugin",
        `Install ${plugin.name} from ${repository.name}?`,
        // The warning first: a long list can't push it off the screen.
        `${WARNING}\n\nRepository address: ${repository.url}\n\n` +
        (plugin.replaces ? `It replaces the copy of ${plugin.name} installed from somewhere else.\n\n` : "") +
        "This installs:\n" +
        items.slice(0, MAX_LISTED).map((i) => line(i, repository.name)).join("\n") +
        (items.length > MAX_LISTED ? `\n• and ${items.length - MAX_LISTED} more` : ""));
      if (!ok) return { cancelled: true };
    }
    // Asked or not, only what was planned here goes in.
    const result = await directory.installFromRepository(repositoryId, id, { replace, expect: planned.key });
    changed();
    return result;
  });

  return { add, remove, acceptKey, install };
}

module.exports = { createRepositoryActions, WARNING };
