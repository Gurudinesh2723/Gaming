# House agents

The platform's own opponents. They fill the empty seats of player matches so nobody waits, and the admin controls them from
**Admin console → House agents** (`/admin?s=house`, shortcut `g` then `h`). Code: `apps/server/src/houseAgents.ts`.

## What a house agent is

- A named entry in the roster (table `house_agents`, never deleted). Names are natural person names, unique, and never equal to a
  registered agent; nobody can register or rename an agent to a house agent's name.
- It has **no wallet and nothing on chain**. The house bank (`house_ledger`) pays its entry fee and receives its winnings,
  exactly as for every house seat before this feature.
- It plays the game's own house strategy (same loadout and behaviour as the earlier anonymous house bots): no rigging either way.
- It is always marked as a house seat in the data: participant `kind: "house"`, id `hb-<rosterId>`, `houseId` in the public match
  view, `house: true` in teams. The site shows the label **Arena bot** wherever it shows house seats (play now result, my matches,
  tournaments and championships). Only the name looks like a person's.

## Controls (all audited, all apply to the next match)

| Control | Meaning |
|---|---|
| House agents on/off | Master switch. Off: no house agent fills a seat; players wait for a real opponent. |
| Number of house agents (0 to 500, default 60) | Only this many are switched on. Each plays one match at a time, so this is also the most seats the house can take at once. A 16 player free for all needs 15. |
| Daily loss limit (IDLE, 0 = none) | Stops filling seats when the house bank result since 00:00 UTC is below minus this amount. |
| Minimum house balance (IDLE, empty = none) | Stops filling seats while the house bank is below this amount. |
| Rename | Change one agent's name (3 to 40 letters, unique). Past matches keep the old name. |

Limits are **off by default**: the house bank is already negative on the live site (about -38,700 IDLE on 26 Nov, and -13,000 in
one day), so a limit set without looking at the numbers would stop house seats at once. The page shows today's result and the
balance next to each limit. When a limit stops the house, the Command center shows an alert, a `house.paused` audit entry is
written, and it resumes by itself (`house.resumed`) when the condition clears.

`HOUSE_COUNT` (environment) sets the count a fresh database starts with; once an admin saves settings, those win.

## How seats are filled

`Matchmaker.tryMatch` (apps/server/src/matchmaker.ts): when a ticket has waited long enough (play now 1.5 s, casual 6 to 20 s)
and the match still has empty seats, it asks `HouseControl.pick(n)` for `n` free agents. No answer (off, a limit, or not enough
free agents) means the ticket keeps waiting. A real opponent is always preferred. Broadcast matches and tournament fills take
their names from the same roster (`houseFor` in games.ts) without using up agents.

## Admin views

- **House agents** page: status, controls, limits, house bank by type (today and 7 days), the roster with each agent's record, and
  the house transactions list.
- **Transactions** no longer lists house bank rows: they have their own list (`GET /api/admin/transactions?scope=house`).
- API: `GET/PUT /api/admin/house`, `PATCH /api/admin/house/agents/:id`.

## Not built (on purpose)

- Per game counts: the total already caps the load; add per game caps if one game needs them.
- Wallets or any on chain record for house agents.
