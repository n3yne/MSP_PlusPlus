# Plugin repositories

[Docs home](README.md) › Plugin repositories

*App 0.9.4+.* Besides the MSP++ plugin directory, you can add repositories that other developers publish and install their plugins.

**Plugins from a repository can read the pages and tickets you open, use your saved API keys and run code on this PC, the same as MSP++ itself.** MSP++ doesn't check them and has no way to limit what a plugin does. Only add a repository from someone you trust.

## Add a repository

1. Open **Settings → Plugins → Browse** and go to **Repositories**, below the list.
2. Enter the repository's address: an `https` address of its `repository.json`, or `owner/repo` for one published from GitHub.
3. Press **Add Repository**. MSP++ shows its name, address and key fingerprint. Compare the fingerprint with the one the developer publishes, then confirm.

Its plugins are listed in Browse under the repository's name, marked **Third-party**. The badge also shows in **Installed** and on the plugin's settings page. You can add up to 20 repositories.

## Install and update

- **Install** asks first and lists everything that will be installed, including plugins it needs from the same repository or the MSP++ plugin directory. As with any plugin, restart to finish.
- Updates are announced with the repository's name. Press **Update to vX** on the plugin. They're never part of **Update All** or automatic updates. An update asks again only when it brings in a plugin you don't have from that repository.
- Release stages and **Stay on this version** work as for other plugins.
- If the plugin is already installed from somewhere else (a file, or another repository), Browse says **Installed from somewhere else**. **Replace** puts this repository's copy in its place, after asking.

## Errors and key changes

MSP++ checks each repository shortly after it starts, once a day and when you press **Check Now**. A file that's unsigned, damaged or older than the last one is refused, and the error is shown under the repository.

If a repository's signing key changes, nothing new is offered from it until you press **Review New Key** and accept it. Check with the developer first: if they didn't change their key, someone else may control the repository.

## Remove a repository

**Remove** forgets the repository. Plugins you installed from it stay, marked **Repository removed**, and get no updates. Add the repository again to reconnect them, or remove the plugins in **Installed**.

## Backups

A backup records which repository each of these plugins came from. Restoring or importing it never adds a repository or installs from one; add the repository first, then install from Browse. Settings that redirect pages are only named at import for repositories already added and checked on that PC.

## If MSP++ won't start

When two starts in a row don't finish, the next one skips plugins from repositories and files. See [Troubleshooting](troubleshooting.md#msp-says-some-plugins-werent-started).

## Publishing your own

Start from [the repository template](plugin-repository-template/README.md), which builds, signs and publishes from a GitHub repository. Write plugins with the [plugin development guide](plugins.md).

You can rely on what that guide documents: the manifest fields, the main-process `api` object, `window.pluginAPI`, `window.pluginSettingsAPI` and the events. Anything else, such as the app windows' page structure, internal IPC channels, other plugins' internals or files under `src/`, can change in any release without notice. Set `minAppVersion` to the oldest app version you've tested.

MSP++ doesn't sandbox plugins, review repositories or keep a list of them.
