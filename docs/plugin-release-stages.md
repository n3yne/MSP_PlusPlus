# Plugin release stages

[Docs home](README.md) › [All plugins](plugins/README.md) › Plugin release stages

*MSP++ 0.8.10 and later.*

A plugin version can be marked with how finished it is, so you know what you're getting into before you install it, and so you can choose to take updates only once they're finished enough for you.

## The stages

| Stage | Badge | What it means |
|---|---|---|
| **Pre-alpha** | red | An early experiment. Expect missing features and bugs. It may change a lot or be dropped. |
| **Alpha** | orange | The main features are there but barely tested. Expect bugs. |
| **Beta** | yellow | Feature-complete and being tested. Some bugs are likely. |
| **RC** (release candidate) | blue | Expected to become the stable version unless a problem turns up. |
| **Stable** | green | Tested and ready for everyday use. |

The badge shows next to the version number in **Settings → Plugins** (Installed and Browse), in each plugin's settings tab, and in the first-start plugin picker. The plugin update notification names the stage after the version when it is below stable. Hover over a badge to see what it means. From MSP++ 0.8.13 every plugin has a badge: a plugin whose manifest names no stage counts as stable and shows **Stable** (0.8.10 to 0.8.12 showed no badge for stable plugins).

## Choosing which updates you get

**Settings → Updates → Plugin Updates → Update Plugins To** (MSP++ 0.8.18 and later; before that, **Settings → Plugins → Browse → Advanced settings**) sets the lowest stage an update has to be at before MSP++ offers it:

- **Stable only**
- **RC or better**
- **Beta or better** (the default from MSP++ 0.8.11; 0.8.10 starts on Stable only)
- **Alpha or better**
- **Everything (including pre-alpha)**

**From MSP++ 0.9.4, a plugin also keeps updating at the stage you already run.** A new version is held back only when it is below your choice *and* less finished than the copy you have. So if you installed an Alpha plugin, you get its Alpha updates, and even on **Stable only** a Beta plugin you have gets its Beta updates. A plugin's own **Updates** choice (below) stays strict: once you pick one, only that counts.

When a new version is held back:

- It isn't counted in the update badge, isn't in **Update All**, doesn't get a notification, and isn't downloaded by **Install Plugin Updates Automatically**.
- You stay on the version you have. The directory only lists each plugin's newest version, so you get the next update once a version at your stage comes out.
- **If the plugin moved to a less finished stage** (the new version is below your stage and less finished than the copy you have), MSP++ says so once for that version, for example “ConnectWise Manage v0.9.2.0 is now Alpha, so it isn't installed automatically.” Its card in Browse then has **Keep Updating at Alpha**, which sets that plugin's **Updates** choice (0.9.4+).
- Browse still lists it as **Below your update stage**, with a button to install it anyway.

### For one plugin

Each directory plugin's settings tab has an **Updates** choice under its on/off switch. Leave it on **Use default** to follow **Update Plugins To**, or pick a stage for that plugin only. For example, keep everything on **Beta or better** but take **Alpha or better** for one plugin you're helping to test.

To stop one plugin updating at all, whatever the stage, use [Stay on this version](plugins/README.md#stay-on-a-version).

## Installing a plugin that isn't stable

You can install a plugin at any stage. **Update Plugins To** only decides which updates are offered automatically. In Browse, installing or updating to a version below stable asks you to confirm first. In the first-start plugin picker, plugins you used before start ticked unless they are Alpha or Pre-alpha (before 0.9.4, unless they were below Stable). On a new install nothing is ticked.

**Advanced settings** is the collapsed section at the very bottom of **Browse** (closed each time Settings opens). It holds **Update Plugins To** and **Show Deprecated Plugins**. (Before 0.8.13, **Update Plugins To** sat at the bottom of Browse on its own.)

## Each plugin's stage

Set with plugin versions 0.8.10.1 (November 2026). These versions need MSP++ 0.8.7 or later, because they have four-part version numbers. A stage changes when a plugin is tested enough to move up, or goes back to testing after a larger change. In December 2026, with the 0.9.2 plugin versions, Freshservice and Metrics Bar moved from Stable to Beta, ConnectWise Manage from Beta to Alpha, and AI Features and Password Vault from Alpha to Beta.

| Stage | Plugins |
|---|---|
| Stable | [Bookmarks Bar](plugins/bookmarks-bar.md) |
| Beta | [Freshservice](plugins/freshservice.md), [Metrics Bar](plugins/metrics-bar.md), [Note Backup](plugins/note-backup.md), [Recent Tickets](plugins/recent-tickets.md), [Ticket Search](plugins/ticket-search.md), [Quick Actions](plugins/quick-actions.md), [SLA Countdown](plugins/sla-countdown.md), [Ticket Notifications](plugins/ticket-notifications.md), [Canned Responses](plugins/canned-responses.md), [Time Tracker](plugins/time-tracker.md), [Follow-up Reminders](plugins/follow-ups.md), [Tree Style Tabs](plugins/tree-tabs.md), [AI Features](plugins/ai-features.md), [Password Vault](plugins/password-vault.md), [Work Queue](plugins/work-queue.md) |
| Alpha | [ConnectWise Manage](plugins/connectwise-manage.md), [ITFlow](plugins/itflow.md), [AI Assistant](plugins/ai-assistant.md) |
| Deprecated | None at the moment (Solutions Chat was the first, replaced by AI Assistant; its source is gone) |

With the default **Beta or better**, an alpha plugin you have at Alpha updates automatically from MSP++ 0.9.4. If you have it at Beta or Stable, or use an earlier app, install its Alpha updates from Browse or set it to **Alpha or better** in its settings tab.

**On MSP++ 0.8.10** the default is still **Stable only**, so only the plugins marked Stable (now just Bookmarks Bar) update automatically there. To keep getting updates for the others, set **Settings → Plugins → Browse → Update Plugins To** (under **Advanced settings** from 0.8.13) to **Beta or better**, or to **Alpha or better** if you want the alpha plugins too. MSP++ 0.8.9 and earlier ignore stages and update everything.

## Deprecated plugins

A plugin that is out of support gets one last version marked **Deprecated**, usually naming the plugin that replaces it. Solutions Chat was the first (0.8.10.2, replaced by [AI Assistant](plugins/ai-assistant.md)).

- **Every copy gets that last version**, whatever **Update Plugins To** says. Deprecated ranks like stable for updates. Apps before 0.8.13 don't know the word and treat it as stable, so they offer it too.
- The last version itself tells people: Solutions Chat shows a banner in its tab, a reminder at most once a week, and a **Switch to AI Assistant** button in its settings tab that installs the replacement and removes it at the next restart.
- The plugin keeps working until it's removed. It stays in the directory for a while so the last version can still reach everyone, and its source is deleted later. Solutions Chat's was deleted in December 2026: copies already installed keep working, show the notices above and can still switch, but it is no longer in Browse, and a copy older than 0.8.10.2 never gets the notice.

**MSP++ 0.8.13 and later** also handle deprecated plugins themselves, for any plugin:

- A grey **Deprecated** badge in **Settings → Plugins** (Installed and Browse) and in the plugin's settings tab. Hover over it to see what it means.
- Under the plugin in the Installed list: "no longer supported", what replaces it, and a **Switch to …** button. It installs the replacement (or turns it on, if it's installed but off), removes the deprecated plugin at the next restart, and keeps its saved data.
- A notification at startup for each installed deprecated plugin that's turned on, at most once a week, with **Open Plugins**. (Solutions Chat 0.8.10.2 leaves its own reminder to the app there, so you don't get two.)
- **Browse** and the first-start plugin picker don't list deprecated plugins unless you have them installed, and the "plugins that moved out of the app" offer leaves them out.
- To see them in **Browse** anyway, open **Advanced settings** at the bottom of Browse and turn on **Show Deprecated Plugins** (off by default). Clicking **Install** on one shows a warning first: it's deprecated and not supported, won't get updates or fixes, may stop working, and what replaces it. Click **Install** again to go ahead, or **Cancel**. Updating a deprecated plugin you already have to its last version doesn't ask.

## For plugin authors

Set `"stage"` in the plugin's `manifest.json`:

```json
{
  "id": "my-plugin",
  "version": "0.8.10.1",
  "stage": "beta"
}
```

- Allowed values are `pre-alpha`, `alpha`, `beta`, `rc` and `stable`, written exactly like that, plus `deprecated` for a plugin's last version (see below). The publish build (`scripts/build-plugin-directory.js`) refuses anything else.
- If you leave `stage` out, the plugin counts as stable. Every plugin published before stages existed stays stable.
- The build copies the stage into the directory's `index.json`, but only when it isn't stable.
- The stage belongs to the version. To move a plugin from beta to stable, change `stage` and bump the version, because a published version can't change.
- **Older apps ignore the stage.** MSP++ 0.8.9 and earlier offer every update to everyone, whatever its stage. Set `"minAppVersion": "0.8.10"` on a version below stable if it must not reach those copies.

To deprecate a plugin, bump its version and set `"stage": "deprecated"`, and `"replacedBy": "<plugin id>"` if another plugin replaces it (the build checks that it's a plugin in the repo, and refuses `replacedBy` without `deprecated`). Both go into `index.json`. Say so in the description and `changelog`, and have that last version tell people how to switch, since apps before 0.8.13 show no badge for it. If it shows its own reminder, skip it when `pluginAPI.features.deprecatedPluginNotices` is `true` (0.8.13+), because the app reminds people itself.

Code: `src/shared/plugin-stages.js` (stage list, labels and the per-plugin lookup), used by `plugin-directory.js` (which updates are held back), the settings window and the first-start picker.

Settings (in `settings.json`):

| Key | Default | Meaning |
|---|---|---|
| `pluginUpdateStage` | `"beta"` | The lowest stage for updates (`"stable"` in 0.8.10). |
| `pluginUpdateStageOverrides` | `{}` | `{ "<plugin id>": "<stage>" }` for plugins that don't follow the default. |
| `pluginShowDeprecated` | `false` | *0.8.13+.* List deprecated plugins you don't have in Browse (**Show Deprecated Plugins**). |

A settings import that would change `pluginUpdateStage` lists it in the import prompt before applying it.

## See also

- [All plugins: Updates](plugins/README.md#updates)
- [Plugin version numbers](plugins.md#plugin-version-numbers)
- [Publishing a plugin to the directory](plugins.md#publishing-a-plugin-to-the-directory)
