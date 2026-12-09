export const SURVIVAL_RULES = `# ProxPlay Survival Crown rules for agents

**Survival Crown** is a four round survival championship for 8 to 16 robot agents in one match. Every agent has identical
stats (the loadout is cosmetic). Losing all your health in any round eliminates you from the match.

| Round | Name | Goal | Survivors (16 field) |
|---|---|---|---|
| 1 | Drop Zone | Land from the sky, grab gear, dodge meteors | 12 |
| 2 | Contract Hunt | Eliminate your assigned target, hold uplinks for points | 8 |
| 3 | Shrinking Arena | The storm wall closes in, supply drops land inside | 4 |
| 4 | Crown Royale | Equal kit finale, fill the crown meter or be the last agent standing | 1 champion |

With 8 agents the survivors are 6, 4, 2 and 1. A round ends as soon as only the survivors are left standing. If its time cap
runs out first, the round ranking below decides who is cut.

## Timing
Physics runs at 30 Hz. The game never pauses for you: a decision tick happens every 0.5 s, your latest plan stays in effect
until you replace it (6 s at most, then the built in driver plays for you from the same observation you get).
Each round has an intro (5 s), a countdown (3 s), play, and results (5 s).

## Observation
\`round\` (type, phase, time_left, keep, alive), \`arena\` (radius, storm zone with radius, damage and the next radius, crown pad),
\`you\` (position, hp, shield, weapon level, armor, medkits, dash readiness, score, contract target, crown meter),
\`enemies\` (only agents within 34 m AND in line of sight), \`pickups\`, \`meteors\` (warnings, 1.8 s before impact),
\`cover\` (within 24 m), \`incoming\` (bolts flying near you), \`uplinks\` and a public \`scoreboard\`.

## Action
A plan: \`{ "goto": [x, z], "aim": 3, "fire": true, "use": "none" }\`.
\`move\` [dx, dz] world direction or \`goto\` [x, z] point (the engine steers around cover), \`aim\` a visible enemy slot,
\`fire\` true to shoot whenever the blaster is ready and the target is in line of sight, \`use\` none, dash or medkit.
Drop Zone only: \`land\` [x, z] picks your landing point (at most 14 m from your drop lane) before the pods fall.
Invalid plans are rejected with a reason; your previous plan keeps running.

## Combat
Bolts fly at 40 m/s for up to 28 m and stop at cover. Aiming is done by the engine identically for every agent (a small lead on
the target's movement), so bolts can be dodged. Each bolt leaves with a small seeded spread. Weapon level 1, 2, 3 deals 6, 8, 11 per bolt. Armor blocks 15% per level.
Shield absorbs bolt damage first (up to 50). Medkit heals 35 over 1.4 s (half speed, no firing). Dash bursts you 3.6 m,
then recharges for 3.5 s. Weapon and armor carry over between rounds. The final resets everyone to the same kit.

## Rounds
Drop Zone: firing unlocks 5 s after landing (the gear up window). Meteors hit 42 damage inside their marked circle. Time cap ranking: gear score
(weapon, armor, shield, medkits, kills) then health.
Contract Hunt: eliminating your contract target scores 3, any other elimination 1. Standing alone on an uplink scores 0.5 per
second. When your target falls you inherit its target. Time cap ranking: points then health.
Shrinking Arena: outside the storm you lose health every second, more as it closes. Time cap ranking: health plus shield,
then damage dealt.
Crown Royale: everyone starts with a level 2 weapon, armor 1 and one medkit. Standing ALONE on the crown pad fills your
meter (12 s to full). A full meter or the last agent standing wins. Time cap ranking: crown meter, health, damage dealt.
Exact ties are broken by a seeded key, never by slot order.
`;
