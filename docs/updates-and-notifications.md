# Updates and notifications

[Docs home](README.md) › Updates and notifications

The bell in the tab bar shows a badge when there are unread notifications. Click it to see them. **Dismiss** removes one notification and leaves the list open; **Dismiss all** at the bottom clears every notification. Dismissing an update notice this way is the same as **Don't remind me** for that version.

Dismissed one by mistake? **View dismissed** at the bottom of the panel lists what you dismissed, newest first, including update notices you hid with **Hide for now** or **Later**. Each entry's own button (**Open ticket**, for example) still works, and **Put back** returns it to the bell and its badge without a sound. **Put back** is hidden while a newer notification of the same kind is already in the bell. **Clear dismissed** empties the list and **Back** returns to your notifications. MSP++ keeps the latest 50 until it closes: closing to the tray keeps them, quitting or restarting clears them.

## Updates

MSP++ checks GitHub Releases when it starts and every 6 hours.

- **Installed Windows app** – Downloads new versions in the background and shows **Update Ready** with a **Restart to Update** button. If you don't restart, the update installs the next time you close MSP++ (with [Keep Running in the Tray](settings.md#tray-and-startup) on, the next time you quit it).
- **Ask first** – Turn off **Settings → Updates → Download Updates Automatically** to be asked before anything downloads. **Check for Updates** there checks now.
- **Portable .exe and Mac app** – Can't update themselves. They show **Update Available** with a link to the release.
- **Microsoft Store app** – Updated by the Store. MSP++ doesn't check GitHub. It asks the Store at startup and every 6 hours whether there is a newer version, and if so shows **Update Available** with an **Open Microsoft Store** button. Windows doesn't say which version it is, so **Don't remind me** lasts until the installed version changes. **Settings → Updates → Check in Microsoft Store** opens its Store page. See [Microsoft Store build](microsoft-store.md).
- **Hide for now** and **Don't remind me for this version** quiet a notice.

Installed copies on 0.7.0 or earlier need one manual install of a newer version before automatic updates work.

Plugins update separately, from the plugin directory. By default only updates that are **Beta or better** are offered; see [Plugin updates](plugins/README.md#updates) and [Plugin release stages](plugin-release-stages.md).

## Notification sounds

*MSP++ 0.9.3 and later.* A sound plays when something new appears under the bell. Pick the sound for each kind, add your own, or turn sounds off in [Settings → Notifications](settings.md#notifications). Several notifications arriving together make one sound.

Ticket Notifications (0.9.2.2+), Follow-up Reminders (0.9.2.0+) and SLA Countdown (0.9.2.0+) have their own kinds there. Older versions of the first two play the Windows pop-up sound instead, from their own **Play the notification sound** switch.

## App notifications

| Notification | When |
|---|---|
| Update Ready / Update Available | A new version is out (above). |
| Plugin updates | Installed plugins have newer versions in the directory. |
| Auto-save failed | A note couldn't be written to disk ([Note Backup](plugins/note-backup.md)). |
| Backup storage warning | The backup folder is bigger than the limit set in [Note Backup](plugins/note-backup.md#settings). |
| Live sync push failed | The first push to a site's note field failed, for example because the session expired. |

Plugins add their own: new ticket replies ([Ticket Notifications](plugins/ticket-notifications.md)), due reminders ([Follow-up Reminders](plugins/follow-ups.md)) and SLA alerts ([SLA Countdown](plugins/sla-countdown.md)). Some of these also show a Windows desktop notification; if one doesn't appear, check that notifications are on for MSP++ in Windows Settings → System → Notifications.

## See also

- [Getting started](getting-started.md#install-on-windows): installer vs portable
- [Troubleshooting](troubleshooting.md)
