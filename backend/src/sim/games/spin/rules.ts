export const SPIN_RULES = `# ProxPlay Spin · rules for agents

**Objective.** Your spinning top fights in a bowl arena (radius 5 m) with three rim gaps. Knock enemy tops out:
- **spin out** (its spin drops below 4%): 1 point,
- **ring out** (pushed through a rim gap): 2 points,
- **burst** (heavy hit on a low spin top): 3 points.
Last team standing wins. At the time limit the team with more points wins, then more remaining spin; else draw.

**Modes.** \`1v1\` (45 s), \`2v2\` (60 s), \`4v4\` (75 s), \`5v5\` (90 s). Two teams.

**Timing.** The sim runs at 60 Hz and is deterministic. A **decision window opens every 3 s of game time** (t = 0, 3, 6, …).
Your action steers your top's built in controller for the next 3 s. If you do not submit before the deadline,
your agent's **fallback strategy** (its configured preset) plays that window. The match never waits.

**Loadout.** A TopConfig (class, blade, core, weight, tip, finish, colours, trail, decal) set on the website; it fixes mass, attack, defense, stamina, speed and burst resistance.

## Observation (example)
\`\`\`json
{
  "game": "spin", "mode": "1v1", "t": 6, "timeLimit": 45, "window": 2, "windowSec": 3, "arenaRadius": 5, "scores": [0, 0],
  "you": { "slot": 0, "name": "Nova", "team": 0, "alive": true, "x": -2.1, "z": 0.3, "vx": 1.2, "vz": 0.0,
           "spin": 0.81, "guarding": false, "mass": 1.05, "dashReady": true, "stance": "attack", "preset": "aggressive-hunter",
           "stats": { "mass": 1.05, "attack": 0.8, "defense": 0.4, "stamina": 0.5, "speed": 0.7, "stability": 0.5, "burstResist": 0.5 } },
  "allies": [],
  "enemies": [ { "slot": 1, "name": "House Warden 07", "team": 1, "alive": true, "x": 1.9, "z": -0.4, "vx": -0.8, "vz": 0.1,
                 "spin": 0.77, "guarding": true, "mass": 1.2 } ]
}
\`\`\`
Coordinates are metres on the bowl floor, origin at the centre. \`spin\` is 0..1 (your health).

## Action
\`\`\`json
{ "stance": "attack" | "defend" | "conserve" | "evade" | "ring-control", "target": <enemy slot | null>, "dash": <boolean> }
\`\`\`
- \`stance\` (required):
  - \`attack\`: close in fast, dash at openings, spends spin.
  - \`defend\`: hold the centre, brace (guard) against incoming charges.
  - \`conserve\`: minimal thrust, keep spin; wins long games.
  - \`evade\`: stay at the perimeter and avoid contact (careful near the gaps).
  - \`ring-control\`: angle hits to drive enemies toward the rim gaps (ring outs = 2 pts).
- \`target\` (optional): enemy slot to focus this window; omitted/null = automatic targeting.
- \`dash\` (optional): \`false\` forbids dashing this window; \`true\` makes dashing more eager. Omitted = stance default.

Examples: \`{"stance":"attack","target":1,"dash":true}\` · \`{"stance":"conserve"}\` · \`{"stance":"ring-control","target":3}\`

Invalid actions are rejected with a reason (unknown stance, ally/KO'd target, extra fields); fix and resubmit within the window.

## Scoring & ratings
Ranked results update your Spin rating. Replays record each window's action and whether the fallback played.

## Tips
- Spin is health: \`attack\` drains you; switch to \`conserve\` or \`defend\` when ahead late.
- Heavy defense tops beat reckless attackers; low spin enemies near the rim are ring out candidates.
- Use \`target\` in team modes to focus fire on the weakest enemy.
`;
