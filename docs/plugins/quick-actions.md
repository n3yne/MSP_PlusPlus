# Quick Actions

[Docs home](../README.md) › [All plugins](README.md) › Quick Actions

**Stage:** [Beta](../plugin-release-stages.md) · **Category:** Tickets · **Side panel tab:** ⚡ Actions · **Needs:** [the Freshservice API](freshservice.md#the-freshservice-api), [the ConnectWise Manage API](connectwise-manage.md#api) or a signed-in [ITFlow](itflow.md) tab

Change the open ticket's status, priority, group and agent without opening the ticket form.

## Using it

- **One click** – **👤 Assign to me**, **⏸ Pending** and **✔ Resolve** save straight away. Resolve asks first, since the site may email the requester.
- **Status, priority, group, agent** – Pick new values and press **Save changes** (or **Undo**). Custom statuses from your Freshservice form are listed, with any names typed in [Freshservice → Ticket statuses](freshservice.md#ticket-statuses). Agents and groups come from the API and are kept for 10 minutes; **↻** reloads them. On ConnectWise Manage the statuses are the ones on the ticket's board, the agent is the ticket owner, and there is no Group box.
- **The page catches up** – After a change the ticket's tab reloads so it shows the new values (ITFlow redraws its own page instead). If you've typed something on the page, you get a **Reload tab** button instead, so nothing is lost.
- **Command palette** – `Ctrl+K` has **Assign Ticket to Me**, **Resolve Ticket**, and **Set Ticket Status: …** / **Set Ticket Priority: …** for the ticket in the active tab. Type at least three letters (for example `pend` or `set st`) to see the status and priority items; they show once the ⚡ Actions tab has loaded the ticket's choices. Before Quick Actions 0.8.10.2 these status and priority items never appeared.

## Settings

**Settings → Plugins → Quick Actions**

| Setting | What it does | Default |
|---|---|---|
| Reload the ticket's tab after a change | Reload so the page shows the new values. | On |
| Ask before resolving a ticket | Confirm before **Resolve**. | On |

## Data

Settings only, in `settings.json`. Agent and group lists are kept in memory.

## Limits and known issues

- Freshservice, ConnectWise Manage and ITFlow, tickets only (not Freshservice changes, problems or releases, or ConnectWise project tickets).
- On ConnectWise Manage, **⏸ Pending** only works when the board has a status named Pending, and **✔ Resolve** uses the first closed status (such as `>Closed`) unless one is named Resolved. See [ConnectWise Manage → Limits](connectwise-manage.md#limits-and-known-issues).
- The API key's agent needs permission to edit tickets and list agents and groups.
- If you turn reloading off, saving the ticket form on a page that still shows the old values can put them back.

## See also

- [SLA Countdown](sla-countdown.md)
- [Ticket Search](ticket-search.md)
