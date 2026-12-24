# Ticket Notifications

[Docs home](../README.md) › [All plugins](README.md) › Ticket Notifications

**Stage:** [Beta](../plugin-release-stages.md) · **Category:** Tickets · **Needs:** the [Freshservice](freshservice.md) plugin with [its API](freshservice.md#the-freshservice-api) set up

A desktop notification when a Freshservice ticket assigned to you, or one you watch, gets a new reply.

## Setting it up

1. Set up [the Freshservice API](freshservice.md#the-freshservice-api).
2. In **Settings → Plugins → Ticket Notifications**, tell it who you are:
   - **Use my API key** picks the agent the API key belongs to, with no email needed, or
   - enter **Your Freshservice email** and click **Find me**, or
   - type your agent ID (the number at the end of your agent profile's address in Freshservice), if looking up emails isn't allowed for your key.
3. Click **Show a test notification** to check Windows shows it.

The first check runs about 15 seconds after MSP++ starts.

## Using it

- **Which tickets** – Those assigned to you, and (Ticket Notifications 0.9.2.1+, Freshservice 0.9.2.0+) those you watch. Watched means watched by the agent your API key belongs to.
- **What notifies** – Replies from the requester always. Replies and private notes from other agents unless you turn that off. Never your own replies.
- **Unread dot** (app 0.9.3+, Ticket Notifications 0.9.2.0+) – A background tab showing the ticket gets the [unread dot](../browser.md) until you switch to it.
- **Click a notification** to bring MSP++ forward and open the ticket in a new tab. Each one also stays under the bell, with an **Open ticket** button.
- No popup for the ticket you're already looking at.
- More than three tickets at once (after a break, say) show one summary popup instead.

## Settings

| Setting | What it does | Default |
|---|---|---|
| Your Freshservice email / agent ID | Whose assigned tickets to check. | empty |
| Also tickets you watch | Off: only tickets assigned to you. | On |
| Also replies and private notes from other agents | Off: requester replies only. | On |
| Show desktop notifications | Off: no popup; new replies still show under the bell. | On |
| Play the notification sound | Older apps only: sound with the desktop notification. With app 0.9.3+ and Ticket Notifications 0.9.2.2+, pick the sounds in [Settings → Notifications](../settings.md#notifications) instead, with one for your tickets and one for tickets you watch. They play with desktop notifications off too. | On |
| Check for replies | Every 1, 2, 5, 10, 15 or 30 minutes. | 2 minutes |

## Data

`plugins\ticket-notifications\state.json` in the [data folder](../data-files.md#plugin-data-datapluginsplugin-id): which tickets and updates have already been seen. The last good save is also kept as `state.json.bak`. If the file is damaged, MSP++ keeps a copy of it (`state.corrupt-<time>.json`) and uses the backup, so replies you have already seen aren't announced again.

With app 0.9.2+ and Ticket Notifications 0.9.1.0+, [Export Settings](../settings.md#move-settings-to-another-pc) includes which replies you've already seen (**Include seen ticket notifications**, ticked by default). A new PC then doesn't announce them again. If the PC already watches a different agent, its list is left alone.

## Limits and known issues

- Freshservice only. Tickets count as yours when you're the assigned agent or a watcher, not when you're in the assigned group.
- Watched tickets add one API call to each check.
- Each check uses API calls, so a very short interval uses more of your Freshservice API rate limit.
- No checks run while the screen is locked or the computer is asleep (app 0.8.20 and later). One check runs as soon as you unlock or wake it and catches up on everything since the last one.
- If no desktop notification appears, check that notifications are on for MSP++ in Windows Settings → System → Notifications.
- Checks only run while MSP++ is running. Turn on [Keep Running in the Tray and Start with Windows](../settings.md#tray-and-startup) (app 0.8.13+) to keep it running when the window is closed.

## See also

- [SLA Countdown](sla-countdown.md)
- [Updates and notifications](../updates-and-notifications.md)
