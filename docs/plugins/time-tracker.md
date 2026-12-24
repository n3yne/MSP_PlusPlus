# Time Tracker

[Docs home](../README.md) › [All plugins](README.md) › Time Tracker

**Stage:** [Beta](../plugin-release-stages.md) · **Category:** Time & Reminders · **Side panel tab:** ⏱ Time · **Needs:** [the Freshservice API](freshservice.md#the-freshservice-api) or [ConnectWise Manage](connectwise-manage.md) (with or without [its API](connectwise-manage.md#api)) to log time (Copy works anywhere)

A timer per ticket. When you're done, it logs the time as a time entry on the ticket, or copies it for anywhere else.

## Using it

- **Start** – Open a ticket and press **Start** in the ⏱ Time tab, or right-click its tab and choose **⏱ Start Timer for This Ticket**. Each ticket has its own timer; starting one pauses the others unless you turn that off. **Start a timer when I open a ticket** does it for you.
- **Adjust** – **−5** and **+5** fix a timer you forgot to start or stop. The list shows every timer, and the header shows the total not yet logged.
- **Log to Ticket** – Press **Log to Ticket** (with [sync](#sync-with-freshservice-timers) on, there is no such button: the time is already on the ticket). The text always sits inside the button; if the side panel is too narrow for the buttons to stay on one line, the button reads just **Log**. Enter a note and:
  - **Freshservice (sync off):** press **Log in Freshservice** to add a time entry through the API, as the agent the API key belongs to. Works on tickets, changes, problems and releases. Tick or untick **Billable** for this entry.
  - **ConnectWise Manage:** press **Log in ConnectWise**. With [the API](connectwise-manage.md#api) set up, that adds a time entry to the ticket (under your member ID, or the keys' member), with the note and **Billable** (*Billable* or *Do Not Bill*). Without it, open a new time entry on the ticket first: the button puts the hours in, then you save it in ConnectWise, and the note comes from the [Notes tab's live sync](note-backup.md#live-sync).
  - **Anywhere else, or if logging fails:** **Copy** puts the time (h:mm and decimal hours), ticket and note on the clipboard, and **Mark logged** resets the timer.
- **Logged today** – A summary of the time you logged today, per ticket, with the day's total. Expand a ticket to see each entry. **‹** and **›** go back through earlier days (90 days are kept). **📋 Copy** puts the summary on the clipboard for a timesheet or stand-up. **⬇ Day CSV** and **⬇ Week CSV** save the entries as a CSV file for a timesheet or billing check: one row per entry (date, time, site, ticket, title, time as h:mm and decimal hours, how it was logged, note, link) for the day shown, or for its week (Monday to Sunday). You pick where to save it; it opens in Excel with accents intact, and nothing is sent anywhere. Both **Log** and **Mark logged** count; removing an entry from the summary (✕) doesn't change the time entry on the site.
- **Safe on close** – Running timers are paused when MSP++ closes, and saved every minute, so a crash loses at most a minute.

## Sync with Freshservice timers

Turn on **Sync timers with Freshservice timers** to run the timer on the Freshservice ticket along with the one in MSP++. It needs [the Freshservice API](freshservice.md#the-freshservice-api), and the timer is the API key's agent's. Works on tickets, changes, problems and releases.

- **Running timers first** – In the ⏱ Time list, running timers are listed at the top (with a green edge), and the list heading says how many are running. The rest keep their order.
- **Filtering the list** – Two checkboxes above the list: **Running only** hides timers that aren't running, and **This ticket only** hides timers for any ticket other than the one open in the current tab (with no ticket open, it shows none). They can be used together, and MSP++ remembers them. Hidden timers keep their time and still count toward **Unlogged**.
- **Start, Pause, Resume** – Starting a timer starts your timer on the ticket in Freshservice (a time entry with its timer running). If you already have one running there **for today**, that one is used instead of adding another; if there's none for today, a new time entry dated today is added. Pausing stops it (if you started the Freshservice timer in the ticket after the MSP++ one and it hasn't been noticed yet, Pause looks for it and stops that one too), and resuming starts the same entry again (if that entry is dated today; after midnight, resuming adds a new entry for the new day). With **Run one timer at a time**, starting a timer stops the Freshservice timer of the one it pauses. The ⏱ Time list shows **⟳ Freshservice timer running** on a timer whose Freshservice timer is running.
- **Nothing to log** – With sync on, the Freshservice time entry already holds the time, so the **Log to Ticket** button is hidden (and **Mark logged** with it) for timers on sites that have synced timers. MSP++ counts those timers as logged: they're left out of the **Unlogged** total, each pause adds the new minutes to **Logged today** (as sent to the site), and **Clear logged** removes any that aren't running. Timers on a site without synced timers (ConnectWise) still show the button.
- **Opening a ticket** – With **Pick up a Freshservice timer when I open a ticket**, opening a ticket where your Freshservice timer is running starts the MSP++ timer for it, at the Freshservice time if that's more than the MSP++ timer has. If the MSP++ timer still thinks a Freshservice timer it started is running but Freshservice says it isn't, it forgets it. The panel also says when other agents have a timer running on the ticket; theirs are never touched.
- **While a ticket is open** – With pick-up on, MSP++ looks again every 30 seconds while it is the focused window and a ticket is open, and when you switch back to it. A timer you start in the ticket's own timer starts the MSP++ timer within about 30 seconds, and one you stop there pauses it. You don't have to leave the tab.
- **Closing MSP++** – Your Freshservice timers are stopped when MSP++ closes. If MSP++ quits before Freshservice answers, or crashes, they're stopped the next time it starts.
- **If Freshservice says no** – The MSP++ timer keeps running, and the panel says the Freshservice timer didn't start (or may still be running) and why.

Freshservice is only asked when you start, pause, log or delete a timer, open a ticket, or (with pick-up on) once every 30 seconds for the ticket that's open while MSP++ is focused. Opening a ticket is one request, and the same ticket isn't asked about again for a minute (or at all while its timers are running in both places). The first start on a ticket is two requests: one to look for a running timer and one to add it.

### Each day starts at zero

A synced timer only holds one day's time. If a timer was last used on an earlier day, starting or resuming it (or opening a ticket where your Freshservice timer is running) begins again from zero, on a new Freshservice time entry, instead of carrying the earlier day's time over. Before this fix, the MSP++ clock could resume at yesterday's time while Freshservice added a new entry at zero. A timer saved by an older version has no last-used day, so there MSP++ also starts from zero whenever Freshservice adds a new entry instead of resuming the one the timer knew.

### Only today's timers

Sync only looks at Freshservice time entries dated **today**, by your PC's local date. A timer from an earlier day (still running or not) is never picked up, resumed, counted under "other agents", or adopted for its time. When you start a timer and there's none for today, a new time entry dated today is added, and the old one is left as it is. MSP++ never stops or edits a timer from an earlier day that it didn't start.

- **Across midnight** – A timer MSP++ started keeps running on its own entry. Pausing, logging or closing MSP++ still finishes that entry (it's found by its ID). Only starting again after midnight makes a new entry for the new day, and the time logged on the old entry stays on its own day.
- **Timers left running from another day** – They're ignored. Stop them in Freshservice if you don't want them.

## Settings

**Settings → Plugins → Time Tracker**

| Setting | What it does | Default |
|---|---|---|
| Round logged time up to | The next 1, 5, 6 (0.1 h), 10, 15 or 30 minutes. The timer itself keeps the exact time. | the next minute |
| Run one timer at a time | Starting a timer pauses the others. | On |
| Start a timer when I open a ticket | Starts a timer automatically. | Off |
| Mark time entries billable by default | The starting value of **Billable** when logging to Freshservice or through the ConnectWise API. | On |
| Show the running timer in the bar above the tabs | Shows the timer you started last, with its clock and a **Pause** button, in the bar strip beside the [Metrics Bar](metrics-bar.md) (MSP++ 0.8.14 and later). Click its name to go to that ticket's tab. It hides when no timer is running, and a `+2` shows when other timers run too. Drag the divider between the two to resize them. | Off |
| Pause running timers when the computer goes to sleep | Pauses timers when the computer goes to sleep (and stops the Freshservice timer when synced), and leaves them paused when it wakes up. Resume them yourself. When off, a timer keeps running but the time asleep is left out. MSP++ 0.8.20 and later are told when the computer sleeps; on older versions it is only noticed when the computer wakes (after a sleep of about 5 minutes or more), as of the last half minute before it slept, and a synced Freshservice timer is stopped then. Screen lock doesn't pause timers. | On |
| Sync timers with Freshservice timers | Starts, stops and finishes your timer on the Freshservice ticket with the MSP++ one. See [Sync with Freshservice timers](#sync-with-freshservice-timers). | Off |
| Pick up a Freshservice timer when I open a ticket | When sync is on: opening a ticket where your Freshservice timer is running starts the MSP++ timer. | On |

## Data

`plugins\time-tracker\timers.json` in the [data folder](../data-files.md#plugin-data-datapluginsplugin-id): timers (with the ID of the Freshservice time entry a synced timer runs, and the day it was last used) and the last 90 days of logged time. If it can't be read, it's kept as `timers.json.corrupt-<time>` and a new list is started.

With app 0.9.2+ and Time Tracker 0.9.1.0+, [Export Settings](../settings.md#move-settings-to-another-pc) includes timers and the time log (**Include timers and time log**, ticked by default). Importing keeps a ticket's timer if this PC already has one (the two are never added together). A running timer arrives paused with its time so far, and a synced timer still finishes the same Freshservice time entry.

## Limits and known issues

- Freshservice logging needs the key's agent to have permission to add time entries, and entries are always added for that agent.
- On ConnectWise Manage without the API, the plugin fills in the hours but doesn't save the time entry.
- Timers and the daily summary are on this PC only, apart from moving them with Export Settings.
- Timer sync hasn't been tried against a live Freshservice yet. It assumes Freshservice starts and stops a timer when a time entry's `timer_running` is changed, and adds the running time to the entry when it stops.
- A Freshservice timer you start on another ticket, outside MSP++, is only noticed when you open that ticket (only the open ticket is watched). With *Pause running timers when the computer goes to sleep* off, the MSP++ timer leaves out time the computer was asleep but the Freshservice timer doesn't (with it on, the Freshservice timer is stopped with the time MSP++ had when the computer went to sleep, sent once the PC is awake and online again, so the sleep isn't counted; on an older MSP++ it's stopped when the computer wakes); logging sets the entry to the MSP++ time.
- Picking up (and resuming a timer) looks at the first 100 time entries on a ticket. Starting a timer is now always two requests when resuming, too: one to look at the ticket's entries and one to start it.
- "Today" is the PC's local date; the date a Freshservice entry is for is its date field (`executed_at`), else when it started.

## See also

- [Follow-up Reminders](follow-ups.md)
- [Freshservice → The Freshservice API](freshservice.md#the-freshservice-api)
