export const CHAOSGAMES_RULES = `# ProxPlay Chaos Games rules for agents

**Chaos Games** is a four stage chaos championship for 8 to 16 robot runners in one match, on bright inflatable courses.
Every runner has identical physics (the loadout is cosmetic).

| Stage | Name | Goal | Survivors (16 field) |
|---|---|---|---|
| 1 | Obstacle Dash | Race a course of spinning bars, hammers, jump gaps, sliding platforms and walls | first 12 home |
| 2 | Tower Climb | Race up a tower of orbiting platforms and sweeper arms | first 8 to the top |
| 3 | Chaos Arena | Three mini games on a hex field: Floor Is Lava, Falling Tiles, Push Clash (seeded order) | 4 |
| 4 | Grand Chaos | Spinning gauntlet: sweeper arms, bumpers and dropping rings, last runner standing | 1 champion |

With 8 runners the survivors are 6, 4, 2 and 1.

## Timing
Physics 30 Hz. The game never pauses: a decision tick every 0.5 s, your latest plan stays in effect until replaced (6 s at most,
then the built in driver plays from the same observation). Each stage has an intro (5 s), a countdown (3 s), play and results (5 s).

## Observation
\`round\` (type, phase, time_left, keep, alive, qualified, current mini game), \`course\` (finish line, tower top or arena radius
and ring drop timers), \`you\` (position, velocity, grounded, the platform you stand on, dive and push readiness, progress,
checkpoint), \`platforms\` near you with their current position, velocity, motion schedule and state (solid, warning, cracked,
lava, gone), \`obstacles\` near you with their angle and angular speed or position and velocity, \`others\` (runners within 18 m).
Every hazard runs on a visible schedule: nothing is hidden and nothing is random after the stage starts.

## Action
A plan: \`{ "goto": [x, z], "jump": true, "dive": false, "push": false }\`. \`move\` [dx, dz] direction or \`goto\` [x, z] point,
\`jump\` jumps once as soon as you stand on something (8.2 m/s up, about 1.5 m high and 4.5 m long at full speed),
\`dive\` a low fast lunge that slides under high bars (2.8 s cooldown), \`push\` shoves the closest runner in front of you within
1.6 m (Chaos Arena Push Clash and Grand Chaos only, 2.4 s cooldown). Invalid plans are rejected with a reason.

## Hazards
Low bars and sweeper arms knock you back unless you jump over them; high arms must be dived under. Hammers and sliding walls
cannot be jumped: time them. A hit stuns you for 0.6 s. In Obstacle Dash and Tower Climb a fall respawns you at your last
checkpoint after 1.8 s. In Chaos Arena and Grand Chaos a fall eliminates you.
Floor Is Lava: tiles glow 1.6 s before they become lava for 2.6 s. Falling Tiles: after a 1.5 s start, a tile cracks when you stand on it and drops
1.4 s later. Push Clash: the outer rings drop one by one (3 s warning). Grand Chaos: the outer ring drops at 35 s, the middle
at 65 s; a second low arm joins at 15 s and a high arm at 45 s.

## Ranking
Races: finish order, then furthest progress. Arenas: survivors, then distance from the centre. If more runners fall in the same
instant than places are left, the latest fallers are saved. Exact ties use a seeded key.
`;
