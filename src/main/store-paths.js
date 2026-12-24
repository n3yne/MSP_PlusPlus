// Folders and files to hand to Explorer from the Microsoft Store copy.
//
// Windows redirects what a Store app newly creates under AppData to
//   %LOCALAPPDATA%\Packages\<package family>\LocalCache\{Roaming,Local}\…
// while the app keeps seeing it at the normal path. Explorer runs outside the
// package, so it has to be given the real location. Things that were already in
// AppData (left by the installer build) stay where they are.

const fs = require("fs");
const path = require("path");

const win = path.win32;

// "Name_Publisher" from the install path, or null. The folder under WindowsApps
// is named Name_Version_Architecture_ResourceId_Publisher.
function packageFamilyName(execPath) {
  const m = /\\WindowsApps\\([^\\_]+)_[^\\_]*_[^\\_]*_[^\\_]*_([^\\_]+)\\/i.exec(String(execPath || ""));
  return m ? m[1] + "_" + m[2] : null;
}

// The path inside the package's private folder when it exists there, else `target`.
function realPath(target, { family, appData, localAppData, exists }) {
  if (!family || typeof target !== "string" || !win.isAbsolute(target)) return target;
  const packages = win.join(localAppData, "Packages");
  for (const [name, root] of [["Roaming", appData], ["Local", localAppData]]) {
    const rel = win.relative(root, target);
    if (!rel || rel === ".." || rel.startsWith("..\\") || win.isAbsolute(rel)) continue;
    // Already a package folder.
    if (name === "Local" && /^packages(\\|$)/i.test(rel)) return target;
    const redirected = win.join(packages, family, "LocalCache", name, rel);
    return exists(redirected) ? redirected : target;
  }
  return target;
}

// Makes shell.openPath and shell.showItemInFolder use the real location. It
// wraps the shared `shell` object, so plugins (installed ones too) get it
// without changes. Does nothing outside a Store install.
function install({ shell, app, windowsStore, execPath, env, exists = fs.existsSync }) {
  if (!windowsStore) return false;
  const family = packageFamilyName(execPath);
  if (!family) {
    console.warn("[App] Store copy: couldn't tell the package name, so folders may open in the wrong place.");
    return false;
  }
  const resolve = (target) => {
    const appData = app.getPath("appData");
    const localAppData = env.LOCALAPPDATA || win.join(win.dirname(appData), "Local");
    return realPath(target, { family, appData, localAppData, exists });
  };
  const openPath = shell.openPath.bind(shell);
  const showItemInFolder = shell.showItemInFolder.bind(shell);
  shell.openPath = (target) => openPath(resolve(target));
  shell.showItemInFolder = (target) => showItemInFolder(resolve(target));
  return true;
}

module.exports = { packageFamilyName, realPath, install };
