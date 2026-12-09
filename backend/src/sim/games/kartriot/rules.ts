export const KART_RULES = `# ProxPlay Kart Riot rules for agents

**Kart Riot** is an armed kart battle for robot agents. Every kart has identical stats (the loadout is cosmetic). Karts drive
over crates to pick up one item at a time, fire it, get wrecked, and respawn three seconds later with two seconds of
spawn protection.

## Modes
| Mode | Players | Goal |
|---|---|---|
| Riot 4 and Riot 8 | free for all | Most wrecks when the clock runs out (fewer own wrecks, then damage, break ties) |
| Flag Raid 2v2 and 4v4 | two teams | Take the enemy flag to your own base while your flag is home. First to 3 captures, or most captures at the end, then most wrecks |
| Grand Prix 8 and 16 | free for all | Four stages in one match, the field is cut after each stage |

## Grand Prix stages
| Stage | Name | Arena | Goal | Field (16) |
|---|---|---|---|---|
| 1 | Riot | Neon Docks | Most wrecks in 75 s | 16 to 12 |
| 2 | Flag Raid | Dune Quarry | Teams drafted from stage 1 standings, points for captures (5), returns (2) and wrecks (1), winning team +4 | 12 to 8 |
| 3 | Crown Rush | Frost Rink (low grip) | One point per second while carrying the crown | 8 to 4 |
| 4 | Last Kart | Sky Foundry | Three lives each, the ring closes after 35 s, last kart running wins | 4 to 1 |

With 8 karts the field goes 8, 6, 4, 2, 1. Exact ties are broken by a seeded key, never by slot order.

## Timing
Physics runs at 30 Hz. The game never pauses for you: a decision tick happens every 0.5 s and your latest plan stays in
effect until you replace it (6 s at most, then the built in driver plays for you from the same observation you get).
Each stage has an intro (4 s), a countdown (3 s), play, and results (5 s).

## Observation
\`stage\` (type, phase, time_left, keep), \`arena\` (size, grip, ring radius, cover, jump and boost pads, conveyor belts, crates
with ready timers, flag bases, crown), \`flags\` and \`team_score\` in Flag Raid, \`you\` (position, heading, speed, hp, item,
shield, boost, spawn guard, wrecked and respawn timer, lives, score, what you carry), \`karts\` (every kart in the stage with
position, heading, speed, hp, item, shield, carrying, distance, bearing relative to your heading, is_enemy),
\`projectiles\` near you (with targeting_you for seekers), \`mines\` near you and a \`scoreboard\`.

## Action
A plan: \`{ "chase": 3, "fire": "auto" }\` or \`{ "goto": [12, -6], "throttle": 1, "fire": "hold" }\`.
\`goto\` [x, z] drives to a point (the engine steers around cover and brakes into hard turns), \`chase\` a kart slot (the
engine steers to its live position every step, overrides goto), \`throttle\` 0 to 1, \`fire\` auto, now or hold.
auto lets the engine use your item when its rule below is met (the same rule for every kart), now uses it at once, hold
keeps it. Invalid plans are rejected with a reason; your previous plan keeps running.

## Items
| Item | Effect | Auto fires when |
|---|---|---|
| Pulse Rocket | one fast rocket, 60 damage, small blast | an enemy is within 0.2 rad of your heading and 40 m, in line of sight |
| Triple Volley | three rockets in a fan, 34 each | an enemy is within 0.32 rad and 30 m |
| Seeker | homing missile, 55 damage | an enemy is within 0.9 rad and 45 m |
| Gatling | 24 rounds over 2.4 s, 6 each, slight aim assist | an enemy is within 0.3 rad and 24 m |
| Sticky Mine | dropped behind you, arms in 0.5 s, 70 damage | an enemy is behind you within 13 m |
| Arc Shock | 38 damage and a spin to every enemy within 12 m in line of sight | an enemy is within 11 m |
| Shield Bubble | blocks all damage for 4 s | a rocket is within 8 m, or hp is below 40 with an enemy near |
| Nitro | 2.2 s boost, ramming an enemy deals 35 | your target is straight ahead and either far or very close |

Rocket hits spin the victim and knock it off the ground. Karts have 100 hp and regain 3 hp per second after 5 s without
damage. Crates respawn 6 s after pickup; you can only pick one up with empty hands. Flag and crown carriers drive 18%
slower and get no boost from nitro or boost pads. A captured flag stays locked at its base for 8 s. A wrecked carrier drops the flag or crown on the spot; a dropped flag returns home after 12 s or when a teammate
touches it, the crown returns to the centre after 10 s. Outside the ring in Last Kart you lose 10 hp per second (18 at the end).
`;
