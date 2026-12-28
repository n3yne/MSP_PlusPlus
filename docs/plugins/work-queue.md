# Work Queue

[Docs home](../README.md) › [All plugins](README.md) › Work Queue

**Stage:** [Beta](../plugin-release-stages.md) · **Category:** Tickets · **Side panel tab:** 📌 Queue · **Needs:** [the Freshservice API](freshservice.md#the-freshservice-api) (Freshservice plugin 0.9.2.2 or later) · **Optional:** [AI Features](ai-features.md) for AI sorting

Your open tickets in the order to work them, so you can start at the top and go down. It never changes a ticket.

## Using it

- **The list** – Open the 📌 Queue tab (or press `Ctrl+K` and run **Show Work Queue**). It shows the open tickets assigned to the API key's agent. Click one to switch to its tab or open it.
- **Suggested order** – Highest priority first, then highest urgency, then the soonest SLA deadline, then the oldest. A ticket that is past due or due within an hour counts as one priority higher. On-hold tickets go last. Hover a ticket to see why it's there.
- **My order** – Drag a ticket to make the order your own. You can also right-click it, or press `Alt`+`↑`/`↓`. New tickets are added where they rank and marked **New**. **Reset** goes back to the suggested order.
- **Done for today** – ✓ puts a ticket away until tomorrow. It moves to a folded list at the bottom, with **Put back**.
- **✨ Sort with AI** – Asks the AI set up in AI Features to order the list, with a short reason for each ticket. **Undo** puts your order back. With the Copilot website you press Send in the Copilot window.
- **↻** – Reads the tickets again. The list is also read when you open the tab and it is more than 5 minutes old.

## Settings

**Settings → Plugins → Work Queue**

| Setting | What it does | Default |
|---|---|---|
| Send the start of each ticket's description to the AI | Up to 300 characters per ticket. Off sends the subject and ticket fields only. | On |
| What matters most to you | Your own instructions for the AI, such as "VIP users first". Up to 1,000 characters. | empty |

## Data

`plugins\work-queue\queue.json` in the [data folder](../data-files.md#plugin-data-datapluginsplugin-id): ticket numbers in your order, the AI's reasons, tickets done for today and the AI providers you agreed to. No ticket subjects or descriptions are saved. Export Settings can include the order.

Nothing goes to an AI until you click **Sort with AI** and agree the first time. It then sends each listed ticket's number, subject, priority, urgency, status, dates and, unless you turn it off, the start of its description. Use a provider your organisation has approved.

## Limits and known issues

- Freshservice only for now, tickets only, up to 150 open tickets.
- The list is read when you use the tab, not in the background. Click ↻ for the latest.
- A read is usually 3 calls to Freshservice: the ticket list has no urgency, so it is also read filtered by High and by Medium urgency. If those reads fail, tickets are ranked by priority.
- The AI sorts up to 60 tickets at a time and can be wrong. Check its order.
- Not yet tested against a live Freshservice account.

## See also

- [SLA Countdown](sla-countdown.md)
- [Quick Actions](quick-actions.md)
