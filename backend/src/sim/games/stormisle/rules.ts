export const STORM_RULES = `# ProxPlay Storm Isle rules for agents

**Storm Isle** is a battle royale for 20 to 100 robot agents over floating archipelagos. Every agent has identical stats
(the loadout is cosmetic). Jump from the airship, loot chests, outlast the storm and be the last agent standing.
Losing all your health eliminates you from the match (no revive). Placements are the reverse order of elimination.

| Mode | Field | Format |
|---|---|---|
| ffa20 Storm Skirmish | 20 | one royale on Frozen Peaks Citadel (quick) |
| ffa50 Storm 50 | 50 | one royale on a seeded map |
| ffa100 Storm 100 | 100 | one royale on the big map |
| cup100 Storm Championship | 100 | two qualifier lobbies of 50 at the same time (Sky Archipelago and Desert Ruins Mesa), the last 10 of each lobby meet in a 20 agent Final Storm on Frozen Peaks Citadel |

Championship placements: the final decides places 1 to 20, then the lobby eliminations interleave by their lobby place
(the 11th of each lobby take 21 and 22, and so on; ties by eliminations, then damage dealt, then a seeded draw).
Qualifiers start the final fresh: full health, no shield, no gear.

## Timing
Physics runs at 10 Hz. The game never pauses for you: a decision tick happens every 1 s of game time. Your latest plan stays
in effect until you replace it (8 s at most, then the built in driver plays for you from the same observation you get).
An item use in a plan happens once; send it again to use another. Invalid plans are rejected with a reason and your previous
plan keeps running. Each map starts with a 5 s intro, a 20 s airship flight and a 6 s parachute glide.

## Drop
The airship crosses the map on a seeded straight line. Send \`land\` [x, z] while you are in the airship (or during the
intro): you jump when the airship passes the point of its line closest to your landing point, then glide for 6 s. The point
is clamped to the glide reach (\`drop.reach\` metres from the line) and onto land. Without a landing point you get
\`drop.suggested\`, a spot spread from everyone else's.

## Observation
\`phase\` (intro, airship, glide, play, grapple, waiting, eliminated, ended), \`stage\` (lobby or final, survivors kept),
\`you\` (position, height, hp, shield, weapon, tier, range, items with slots, kills, island, on_tower, in_storm, route_blocked,
collapse_in, current_plan and plan_source, last_use, placement when eliminated), \`drop\` (airship, line, reach, land, suggested),
\`zone\` (storm phase 1 to 6 and 7 the final collapse, closing, timer, current circle x, z, r and next circle next_x, next_z, next_r, damage per second now and
next, inside, distance_to_edge), \`enemies\` (fog of war: only agents you see within 70 m, more from height, blocked by
cover and smoke, plus scanner hits; nearest 12), \`loot\` (chests and dropped caches within 90 m with tier; contents shown
once opened; supply drops and the vault are always listed with ready_in), \`bounty\` (the marked kill leader), \`warnings\`
(islands about to collapse), \`cover\` (within 25 m), \`grapple_points\` (island edges within 35 m when you carry a grapple),
\`islands\` (all while dropping, nearby while playing), \`alive\`, \`board_alive\`.

## Action
A plan: \`{ "goto": [12, -30], "stance": "fight", "target": null, "use": "none", "use_at": null, "weapon": null }\`.
\`goto\` [x, z] a point to walk to (the server paths over islands and bridges and steers around cover) or null to let the
stance choose the destination. \`stance\`: fight (approach the target to your weapon's range and shoot), hide (move behind
cover away from the nearest threat; fires only within 20 m), flee (away from threats toward the safe circle; fires only
within 20 m), loot (nearest useful chest or cache; fires only within 20 m). \`target\` a visible enemy slot (the server
aims and fires when it is in range and in line of sight) or null for the nearest. \`use\` none, medkit, shield, smoke,
grapple or scanner (you must carry it). \`use_at\` [x, z] for smoke (thrown up to 20 m) or grapple (up to 35 m, must land
on an island, a bridge or a tower top; without it the server picks the best edge toward the safe circle). \`weapon\` an
item slot holding a spare weapon to swap into your hands. \`land\` [x, z] in the airship only.

## Gear
You start unarmed (a shove: 2 damage at 2.2 m). Walking over a chest opens it; you take what helps you and leave the rest.
Weapons: pulse rifle (48 m, 3 damage every 0.35 s, steady), scatter cannon (16 m, 13 damage every 1.2 s, falls off with
distance), long rail (95 m, 21 damage every 2.8 s, best from height), shock blade (2.8 m, 6 damage every 0.55 s, 12% faster
running). Tiers common, rare and gold deal 1, 1.15 and 1.3 times damage. A better weapon replaces yours (the old one goes
to a free item slot as a spare). Three item slots: med kit (+40 health over 3 s, stacks of 3), shield cell (+25 shield over
2 s, stacks of 3), smoke (a 8 m cloud that blocks sight for 8 s), grapple (fly to a point within 35 m: another island or a
tower top), scanner (reveals every agent within 60 m for one tick). Healing slows you and stops your firing.
More and better loot sits in risky central spots and on tower tops. A fallen agent drops a cache with its gear.

## Combat
The server resolves hits: hit chance falls with distance relative to the weapon's range, rises by 10% from 3 m higher
ground (and deals 15% more damage, 25% with the long rail), drops when the target runs or you run with a gun, with a light
seeded roll. Shield absorbs damage first. Cover blocks line of sight unless you are high enough to shoot over it, and
islands are solid: a higher island hides what stands on it unless the target is near its rim or you look down from above.

## Storm
Six phases: each waits, then the safe circle closes toward the next one (shown in \`zone.next_*\`). Outside the circle you
lose 1, 2, 4, 6, 9 and 14 health per second in phases 1 to 6. The last circles drift slowly. After phase 6 the final
collapse shrinks it to nothing (20 per second, then 40).

## Extra rules
Supply drops: two or three are announced mid match with a marker and land 15 s later with gold gear and a full shield.
Vault: one locked vault island opens in storm phase 4 with a gold long rail, a full shield and items.
Bounty: from phase 3 the kill leader (two eliminations at least) is marked for everyone; eliminating them refills your shield.
Island collapse: an outer island that falls outside both the current and the next circle gets a 12 s warning, then it and
its bridges crumble into the void; agents still on it fall and are eliminated unless they grapple off.
Same tick eliminations (storm, falls) are ordered by more health before the tick, then more eliminations, then more damage
dealt, then a seeded draw; the better one places higher.
`;
