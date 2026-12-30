# Microsoft Store build

[Docs home](README.md) › Microsoft Store build

MSP++ can be published to the Microsoft Store as an MSIX/AppX package. The Store signs the package with Microsoft's own certificate, so there is no code-signing certificate to buy, and Windows (including Defender) trusts the signed app. The installer and portable builds stay as they are.

## How the package is built

- `npm run build-store` (Windows only) builds `dist/MSP-PlusPlus-Store-<version>.appx`.
- The **Build & Release** workflow builds it on every run and uploads it as the `windows-store` artifact. It is **not** attached to the GitHub release: it's unsigned, so it can't be installed from there. Download it from the run and upload it in Partner Center.
- Settings live in `package.json` under `build.appx`. The tile images are in `build/appx/`, made from `assets/icon.png` (transparent background, icon at about two thirds of the tile).
- The package version is the app version with `.0` added (0.8.9 → 0.8.9.0). The Store requires the last part to be 0.

### Partner Center identity

Partner Center gives each app three values under **Product management → Product identity**. They go in `package.json` → `build.appx`:

| Partner Center | `build.appx` field |
|---|---|
| Package/Identity/Name | `identityName` |
| Package/Identity/Publisher (starts `CN=`) | `publisher` |
| Package/Properties/PublisherDisplayName | `publisherDisplayName` |

MSP++ is reserved in Partner Center as `Esscey.MSP` (publisher `Esscey`, Store ID 9NVJX5HK84G2, package family name `Esscey.MSP_xj933ga3cdbrj`). Partner Center refuses a package whose identity doesn't match. If the fields ever say `PLACEHOLDER`, the workflow prints a warning.

## What's different in the Store copy

### Updates

The Store installs updates. The Store copy never checks GitHub and never downloads an installer (`src/main/updater.js`, mode `"store"`, detected with Electron's `process.windowsStore`).

At startup and every 6 hours it asks the Store whether there is a newer version, with `StoreContext.GetAppAndOptionalStorePackageUpdatesAsync` (`native/windows-store`, `src/main/store-updates.js`). If there is, it shows **Update Available** with an **Open Microsoft Store** button. The API answers only yes or no, not which version. Windows makes at most one real check per 30 minutes and ten per day. Beta testers should be told about newer flight versions. A failed check (offline, or the Store blocked) is only logged, and the first check after starting is retried once after 31 minutes. Right after an app update the first check waits until 31 minutes after the old version's last one, so Windows' saved answer isn't mistaken for a newer version. **Not tested in a package yet.**

**Settings → Updates** says "Installed from the Microsoft Store", and its **Check in Microsoft Store** button (like **Check for Updates** in the command palette) opens MSP++'s page in the Store app, which shows **Update** when there is a newer version. Plugins still update from the plugin directory as usual.

### Install folder

Windows installs the package read-only under `C:\Program Files\WindowsApps\`. Nothing in MSP++ writes to its own install folder, so this needs no changes.

### The data folder (AppData)

The Store copy runs with Windows' AppData redirection (Windows 10 1903 and later):

- **Files that already exist** in `%APPDATA%\msp-pp\` (or the old `Freshservice++` folder) are read and changed in place. So a Store copy installed on a PC that had the installer build picks up the same settings, plugins and note backups.
- **New files and folders** are written to a private per-app folder, `%LOCALAPPDATA%\Packages\Esscey.MSP_xj933ga3cdbrj\LocalCache\Roaming\msp-pp\`, but MSP++ still sees them at the normal path. Explorer, other programs and the installer build don't see them at `%APPDATA%\msp-pp\`. MSP++'s own buttons that open a folder or show a file (**Open Folder**, **Open Log Folder** and the like) open the private folder when it has one (app 0.9.3+, `src/main/store-paths.js`, which covers plugins using `shell.openPath` or `shell.showItemInFolder`). On a PC that had the installer build first, older files can still be in `%APPDATA%`.
- **Uninstalling the Store app deletes the private folder.** That includes any note backups, plugin data and settings files created by the Store copy. Before uninstalling, use **Settings → Backup & Help → Export Settings** (tick **Include saved notes** to take your notes along), and copy anything you need from the private folder.
- Running the Store copy and the installer build on the same PC isn't recommended: they share the files that existed before, but each keeps its own new ones.

### Start with Windows

Store apps can't add themselves to the Windows startup list (`HKCU\...\Run`), so the package declares a startup task, `MSPPlusPlusStartup`, from `build/appx-extensions.xml` (`appx.customExtensionsPath` in `package.json`). It's declared `Enabled="false"`, so nothing starts with Windows until the user ticks **Start with Windows**; MSP++ then turns it on or off with `Windows.ApplicationModel.StartupTask` through PowerShell (`src/main/tray-startup.js`). If the user turned it off in Windows' Startup apps, only they can turn it back on there. See [Tray and startup](settings.md#tray-and-startup). **Not tested in a package yet.**

The same file declares the `http` and `https` protocols (`uap3:Protocol`, passing `--msp-link "%1"`), so Windows offers the Store app as a default browser to every user, even with [Links from Other Apps](settings.md#links-from-other-apps) off. Windows may show its "new app can open this" prompt once. MSP++ never sets itself as the default: the user does that in Windows Settings, as Store policy 10.2.8 requires. **Not tested in a package yet.**

### Windows Hello (Password Vault)

The vault key is made with Windows' `KeyCredentialManager`. Windows keeps a packaged app's Hello keys separate from other apps, so the Store copy most likely can't use a vault key made by the installer build. Set the vault up again in the Store copy, or keep using one build. **Not tested yet.**

### Native modules

`windows-hello`, `windows-sso` (device sign-on, `IProofOfPossessionCookieInfoManager`) and `windows-clipboard` are ordinary documented Windows APIs and load from the package like any other file. They should behave the same, but **haven't been tested in a package yet**.

## Store policy notes

From Microsoft Store Policies 7.20 (October 2026). These shape the listing and the certification notes.

- **Plugins (10.2.2).** Downloading code is allowed. Using it to change what the app does beyond its listing description is not. The description must say that features come as optional plugins from the MSP++ plugin directory. Plugins published later count as part of the app.
- **Plugin repositories (app 0.9.4+).** Before releasing 0.9.4, add this to the Store listing description: *"You can also add plugin repositories from other developers. Their plugins aren't made or checked by MSP++."* A reviewer has the final say. If they object, set `REPOSITORIES_IN_STORE` to `false` in `src/main/main.js`: the Store copy then hides the Repositories section, checks no repository and offers none of their plugins. Plugins already installed from one stay.
- **Testable (10.3).** Reviewers need a working sign-in. Give them a Freshservice trial account (made for the review) in **Notes for certification**, and say the app works with the customer's own Freshservice or ConnectWise Manage.
- **Privacy policy (10.5).** Every desktop app needs a privacy policy URL in Partner Center. Use <https://github.com/n3yne/MSP_PlusPlus/blob/main/docs/privacy.md> ([privacy.md](privacy.md)). Keep it up to date when a feature sends data somewhere new.
- **Web engine (10.2.1).** Apps that browse the web must stay within two major versions of current Chromium. Keep Electron up to date.
- **Naming (10.1).** Say "for Freshservice and ConnectWise Manage" and don't suggest any connection with Freshworks or ConnectWise.
- **Capabilities.** The package declares `runFullTrust`, which every Electron app needs. Partner Center asks why: "Desktop app (Electron) that needs full trust to run."

## First submission (done by hand in Partner Center)

1. Publish a release (or run **Build & Release** by hand).
2. Download the `windows-store` artifact and unzip it to get the `.appx`.
3. In Partner Center, open the app → **Start your submission**. Set pricing (free), properties (category Business or Productivity), age rating, then **Packages** → upload the `.appx`.
4. **Store listing**: description (mention plugins and the sites it works with), at least one screenshot, privacy policy URL.
5. **Submission options → Notes for certification**: the review sign-in and a line on what to look at first.
6. To try it before anyone else sees it, set **Visibility** to *Private audience* (or use a package flight) and install from the Store link Partner Center gives you. That copy is signed by the Store, so no certificate is needed.

## Automatic Store updates

Once the four Partner Center secrets below are set, every full release (a tag like `v0.8.11`) is also sent to the Store, to everyone, and to the Beta flight as well if the flight is on an older version. Betas go to testers only: see [Betas in the Store](#betas-in-the-store). The `store-submit` job in **Build & Release** runs after the GitHub release is made. It uploads the Store package as a new submission, copying the listing, screenshots and notes from the live one, and commits it for certification. Microsoft usually certifies it in 1 to 3 days. After that, Windows updates installed copies through the Store.

Without the secrets the job does nothing and prints a notice, so releases work as before.

The release notes on GitHub link to the Store page, <https://apps.microsoft.com/detail/9NVJX5HK84G2>. On a beta the link says it's for flight testers only, and **Promote beta** changes it to the everyone line (or adds it, for a beta built before the link existed).

### One-time setup

1. **Give Partner Center a Microsoft Entra tenant.** In [Partner Center](https://partner.microsoft.com/dashboard), open **Settings (gear) → Account settings → Organization profile → Tenants**. If nothing is listed, choose **Create** to make a free new tenant (an individual developer account usually has none). If you already have one, use **Associate** instead.
2. **Create the Entra app for GitHub.** Go to **Account settings → User management → Microsoft Entra applications** and choose **Create Microsoft Entra application** (or **Add Microsoft Entra application** to use an existing app registration). Give it the **Manager** role.
3. **Make a key.** Open that app in the same list and choose **Add new key**. Partner Center shows the **Tenant ID**, **Client ID** and **Key** (the secret). Copy the key now, because it isn't shown again. Keys expire (1 or 2 years). Make a new one before then and update the secret.
4. **Find the Seller ID** under **Account settings → Legal info** (it may be labelled Seller ID or Publisher ID).
5. **Add the secrets in GitHub.** Open the repository's **Settings → Environments → New environment**, name it `microsoft-store`, and add these environment secrets. Repository secrets (**Settings → Secrets and variables → Actions**) work too.

| Secret | Value |
|---|---|
| `PARTNER_CENTER_TENANT_ID` | Tenant ID |
| `PARTNER_CENTER_SELLER_ID` | Seller ID |
| `PARTNER_CENTER_CLIENT_ID` | Client ID |
| `PARTNER_CENTER_CLIENT_SECRET` | Key |

To check the secrets without releasing, run **Check Store credentials** from the Actions tab. It signs in and reads the app's status, and changes nothing.

To approve each Store submission by hand, add yourself as a **Required reviewer** on the `microsoft-store` environment. The job then waits for your OK on the run's page.

### When a submission fails

- **"Retrieved a submission that was created in Partner Center."** The workflow can't add a package to a draft submission someone started in Partner Center, and creating a package flight there can start one. In Partner Center, open MSP++, find the draft (under **Package flights → Beta** for a beta, or the app's own pending submission for a full release), open it and choose **Delete submission**. Then open the run and choose **Re-run failed jobs**. After that, leave submissions to the workflow.
- **A submission is still in certification.** The Store allows one at a time. Wait for it to finish, then open the run and choose **Re-run failed jobs**.
- **Version already used.** Each Store package needs a higher version than the last. Release a new patch version.
- **Certification fails.** Partner Center emails a report. Fix the problem and make a new release.

The Store product ID (9NVJX5HK84G2) is set in the workflow, not a secret. The job uses Microsoft's `microsoft-store-apppublisher` action and the Store CLI (`msstore publish`).

## Betas in the Store

**Plan for 0.8.15 onward:** every remaining 0.8 build is released as a beta (for example `v0.8.15-beta`, then `v0.8.16-beta` if fixes are needed) and these lead up to the 0.9.0 release. Only a beta that has been tried is promoted.

A beta is a GitHub pre-release tagged with the coming version plus `-beta`, such as `v0.8.11-beta`. Its Store package goes to the **Beta package flight**, so only the people in its flight group get it. Everyone else keeps the current version. When the testers are happy, **Promote beta** releases that same build to everyone.

### Version numbers

- The tag must match `package.json`: `v0.8.11-beta` needs version `0.8.11`. Build & Release fails if they differ.
- A beta is built as plain 0.8.11, and it shows that version in the app. That's what lets the same files become the full release without a rebuild.
- **One beta per patch number.** The Store only takes whole version numbers (0.8.11.0) and never accepts the same one twice, so `v0.8.11-beta.2` would be refused. If a beta needs a fix, bump to 0.8.12 and tag `v0.8.12-beta`. The skipped 0.8.11 is never released, and that's fine.
- Installed copies from the GitHub installer only update to full releases, never to betas, as before.

### One-time setup for betas

1. **Create a flight group.** In Partner Center, open MSP++ → **Package flights → New package flight → Create a flight group**. Name it, for example, *MSP++ Beta testers*, and add the testers' Microsoft account email addresses. These must be the accounts they use in the Microsoft Store.
2. **Create the package flight.** Back in **New package flight**, name it *Beta* and pick that group. Then **Create flight**. You don't need to upload anything: the next beta release does that.
3. **Find the flight ID.** Run **Check Store credentials** from the Actions tab. Its last step lists the package flights with their IDs. You can also copy it from the flight's page address in Partner Center (the long number after `/flights/`).
4. **Save it in GitHub** as a repository *variable*, not a secret: **Settings → Secrets and variables → Actions → Variables → New repository variable**, named `STORE_BETA_FLIGHT_ID`.

Without the variable, betas are still built and released on GitHub, but not sent to the Store.

### Full releases and the flight

People in the flight group only ever get the flight's package, never the one sent to everyone, even when that one has a higher version. So after sending a full release to everyone, `store-submit` compares it with the highest version the flight has (published or in certification) and, if the release is higher, sends the same package to the flight too. A promoted beta is already on the flight, so it isn't sent again. Each of the two submissions is certified on its own. Both checks skip a version that's already published or in certification, so **Re-run failed jobs** only sends what's still missing. A submission that failed, was canceled or was never committed doesn't count. The same check runs in **Check Store credentials**.

### Releasing a beta

1. Merge the version bump (for example to 0.8.11).
2. Publish a GitHub release with tag `v0.8.11-beta` and tick **Set as a pre-release**.
3. Build & Release builds it, attaches the files and sends the Store package to the Beta flight. Testers get it once Microsoft certifies it.

### Promoting a beta to everyone

1. In GitHub, open **Actions → Promote beta → Run workflow** and type the beta tag (`v0.8.11-beta`).
2. It checks the beta (a pre-release with a successful build, built as 0.8.11, and no `v0.8.11` yet). The run's summary then gives you a link to publish `v0.8.11` on the beta's commit.
3. Open the link, leave **Set as a pre-release** unticked and choose **Publish release**. The notes can stay empty.
4. Publishing starts **Build & Release**. It sees that `v0.8.11` is on the same commit as a beta that built successfully, so it doesn't rebuild. It attaches the beta's own files (installer, portable, Mac, `latest.yml`) and notes to `v0.8.11`, marks it latest (installed copies then update to it), and sends the beta's Store package to everyone. People in the flight group already have this version, so nothing changes for them.

The beta's pre-release (`v0.8.11-beta`) stays next to the full release. You can delete the pre-release afterwards if you like, but keep its tag until the promotion has finished.

Why you publish it: GitHub doesn't let a workflow create a release on a commit whose workflow files differ from the main branch's, and a beta's commit is usually behind main.

The Store package comes from the beta's Build & Release run, and GitHub keeps run files for 90 days, so promote within that time. After that, release a new version instead. If the Store step fails (for example because a submission is still in certification), re-run just that job from the run page.

A beta tagged before this way of promoting existed (v0.8.12-beta) carries an older Build & Release, which rebuilds instead.

## See also

- [Updates and notifications](updates-and-notifications.md)
- [Files and folders](data-files.md)
- [Building from source](building.md)
