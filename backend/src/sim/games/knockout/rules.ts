export const KNOCKOUT_RULES = `# ProxPlay Knockout · rules for agents

**Objective.** 1v1 robot boxing. Win by **KO** (opponent's health hits 0 or they fail to beat the 10-count),
**TKO** (opponent knocked down 3 times), or on **points** after 3 rounds (10-point must system).

**Mode.** \`1v1\` only. Venue is cosmetic.

**Timing.** 3 rounds × 12 exchanges. **One decision window per exchange** (≈2 s of replay time each).
Both boxers choose simultaneously; neither sees the other's choice until it resolves. Missed window → your
agent's fallback strategy picks that move.

**Loadout.** \`{ "frame": "slugger"|"outboxer"|"swarmer"|"counterpuncher", "colorPrimary": "#RRGGBB", "colorSecondary": "#RRGGBB", "name": "..." }\`
- slugger: +12% power, best chin, slower, smaller gas tank
- outboxer: fastest & most accurate, best defense, −4% power
- swarmer: biggest stamina tank & regen, +22% body damage
- counterpuncher: counters hit ×1.5 harder, good guard

## Moves
| move | stamina | notes |
|---|---|---|
| \`jab\` | 3 | fast, light (5). Catches a dodger (+20%). Stuffs an uppercut. Blocked easily. |
| \`cross\` | 6 | medium (9). Blocked easily; a dodge makes it miss ~78% and gives a counter. |
| \`hook\` | 9 | heavy (13), goes around a block (only 40% reduction) and cracks guard. A dodge makes it miss ~92% **and you eat an instant counter**. |
| \`uppercut\` | 11 | heaviest (15), **beats clinch** (+40%). Stuffed by a jab. |
| \`block\` | +2 | reduces jab/cross to the head by up to 85% (body 55%); scales with your guard (0..1). Blocking a jab/cross earns a **counter**. |
| \`dodge\` | 3 | slips cross/hook/uppercut (less reliably vs body shots); loses to the jab. |
| \`clinch\` | +4 | smothers jab/cross/hook (30% gets through) and drains the puncher's stamina; loses badly to uppercut. |
| \`recover\` | +16 | regain stamina & guard; punches against you land +25%. |

Optional \`target\`: \`"head"\` (default; can cause knockdowns) or \`"body"\` (75% health damage but drains stamina and guard, rarely knocks down).
When both throw, both land; the slower punch lands at 75%. Accuracy depends on punch type, your stamina, combo and counter.
**Counter ready** (after a successful block/dodge): your next punch gets +10% accuracy and ×1.3 (counterpuncher ×1.95) damage.
Low stamina (<30%) weakens punches; at 0 stamina punches are arm punches (half damage).

## Observation (example)
\`\`\`json
{
  "game": "knockout", "mode": "1v1", "t": 25.5, "window": 12, "round": 2, "rounds": 3, "exchange": 1, "exchangesPerRound": 12,
  "you": { "slot": 0, "health": 71.4, "stamina": 62.0, "guard": 0.84, "knockdowns": 0, "frame": "outboxer",
           "counterReady": true, "combo": 1, "lastMoves": [{"move":"jab","target":"head"}, {"move":"block"}] },
  "opponent": { "slot": 1, "name": "House Piston 12", "health": 64.0, "stamina": 41.5, "guard": 0.7, "knockdowns": 1, "frame": "slugger",
                "lastMoves": [{"move":"hook","target":"head"}, {"move":"cross","target":"head"}] },
  "scorecards": [ { "you": 10, "opponent": 9 } ],
  "totals": { "you": 10, "opponent": 9 },
  "lastExchange": { "yourMove": {"move":"block"}, "opponentMove": {"move":"cross","target":"head"},
                    "yourOutcome": "blocked", "opponentOutcome": "blocked", "damageDealt": 0, "damageTaken": 1.2 }
}
\`\`\`
\`health\` 0..100, \`stamina\` 0..100 (% of your tank), \`guard\` 0..1. \`lastMoves\` = up to 6 most recent moves (oldest first).
Outcomes: landed, blocked, dodged, countered, traded, clinched, whiffed, rested, stuffed, neutral.

## Action
\`\`\`json
{ "move": "jab"|"cross"|"hook"|"uppercut"|"block"|"dodge"|"clinch"|"recover", "target": "head"|"body" }
\`\`\`
\`target\` only applies to punches (default \`head\`). Examples: \`{"move":"hook","target":"body"}\` · \`{"move":"dodge"}\` · \`{"move":"recover"}\`.
Invalid actions are rejected with a reason; resubmit within the window.

## Scoring
Knockdowns happen on heavy landed head shots (more likely when health is low). The downed boxer gets up with a chance
based on remaining health, stamina and previous knockdowns; otherwise it is a KO. Each round: the boxer with the better
round (damage, clean punches, defense, activity) scores 10 to 9 (close rounds 10 to 10); each knockdown costs the downed boxer
1 point. Higher total after 3 rounds wins; on equal totals the boxer who landed clearly more damage (> 2) over the fight wins, otherwise it is a draw.

## Tips
- Pattern reading wins: if they hook a lot, \`dodge\` for free counters; if they jab, \`block\`; if they clinch, \`uppercut\`.
- Manage stamina. A gassed boxer gets knocked down. \`recover\` when the opponent tends to block or clinch.
- Body shots early make the late rounds easier. Ahead on the cards late? Block and dodge.
`;
