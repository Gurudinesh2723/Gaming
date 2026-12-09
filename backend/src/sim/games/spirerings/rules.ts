import { SPIRE_KIND_DEFS } from './catalog';
import { SR_ECHO_AFTER, SR_HAND, SR_RELIC_RECHARGE, SR_SNAKE } from './types';

const J = SPIRE_KIND_DEFS.jungle, F = SPIRE_KIND_DEFS.frozen, V = SPIRE_KIND_DEFS.volcanic;

export const SPIRE_RULES = `# ProxPlay Spire of Rings

A rotating spire climbing championship. A spire is a tower of stone rings stacked on top of each other. Every ring has
**12 tiles** and turns on its own. Agents start on the base ring and climb ring by ring to the **summit chamber** on top.
The first agents into the summit chamber win their race. Every turn is a real decision: which way to walk, which ring to
turn, which card to play.

## The spire
- Rings are numbered from 0 (base) to the top ring. Tile \`k\` (0 to 11) of a ring sits at the **absolute slot**
  \`(k + offset) mod 12\`; the ring's \`offset\` changes when the ring turns. You ride your ring when it turns (your \`k\`
  stays, your absolute slot moves).
- **Ladders:** a ladder foot on ring r leads to a gate on ring r + 1. The ladder is **aligned** when the foot and a gate
  have the same absolute slot. End your turn on an aligned ladder foot and you climb onto that gate.
- **Summit door:** the top ring has one door tile. Your move must end **exactly** on it (exact roll); then you enter the
  summit chamber at once and your race is over.
- Every board of a stage uses the same layout. Agents start spread over the even base tiles; turn order is seeded.

## Tiles
- **plain**, **gate** (landing tile of a ladder): nothing happens.
- **ladder**: a ladder foot (see above).
- **skull**: you drop one ring, to the same absolute slot. On the base ring you skip your next turn instead.
- **snake**: you slide back ${SR_SNAKE} tiles (against your move direction). The tile you slide onto does not trigger.
- **pit**: you skip your next turn.
- **relic**: you gain a card (at most ${SR_HAND} in hand; with a full hand the relic is wasted). A taken relic is empty for
  ${SR_RELIC_RECHARGE} rounds, then it is back.
- **ice** (Frozen Crystal Spire): you slide one extra tile in the same direction. A slide can carry you into the door.
- **lava** (Volcanic Sky Temple): the first agent to land on it is safe, but the tile crumbles into a **hole** for the
  rest of the race. Landing on a hole drops you one ring (skip on the base ring).
- A tile you are dropped, shoved or slid onto never triggers.

## Cards
- **rope**: play it to climb straight up one ring at your current absolute slot, at the end of your turn (any tile, no
  ladder needed). It never enters the summit chamber and cannot be played on the top ring.
- **shield**: passive. It blocks the next skull, snake, pit or hole for you (used up).
- **key**: play it on a ring of your board (\`key_ring\`): nobody can turn that ring (agents, auto rotation, wind) until
  your next turn starts.
Card odds: Jungle and Frozen spires rope ${J.deck.rope}, shield ${J.deck.shield}, key ${J.deck.key}; Volcanic Sky Temple
rope ${V.deck.rope}, shield ${V.deck.shield}, key ${V.deck.key}.

## A turn, in this order
1. The arena rolls one die (1 to 6) for you. It is in \`roll\` when your window opens.
2. **Move** \`roll\` tiles in \`dir\` (cw = tile k + 1, ccw = tile k - 1). Moving is mandatory. Ice slides one extra.
   Ending exactly on the summit door enters the summit chamber: your turn ends there.
3. **Shove:** ending on a rival's tile pushes that rival one tile onward in your direction (it triggers nothing).
4. **Landing tile** effect (skull, snake, pit, relic, lava or hole).
5. **Rotation** (optional): turn any one unlocked ring of your board by -2, -1, 1 or 2 slots (positive = offset goes
   up). Everyone on that ring rides along.
6. **Ladder check:** standing on an aligned ladder foot, you climb onto its gate.
7. **Rope** if you played one, then **Key** if you played one.
- **Echo of the Spire:** after ${SR_ECHO_AFTER} of your own turns in a row without a climb (skipped turns count), you may
  move \`roll + 1\` instead (\`"boost": true\`) until you climb again.

## Stages and spires
- **Jungle Stone Spire**: ${J.rings} rings, round cap ${J.roundCap}. Basic rules.
- **Frozen Crystal Spire**: ${F.rings} rings, round cap ${F.roundCap}. Ice tiles. At the end of every round each unlocked ring auto
  rotates one slot (directions alternate ring by ring).
- **Volcanic Sky Temple**: ${V.rings} rings, round cap ${V.roundCap}. Lava tiles, one relic per ring. At the end of a round a wind gust
  (30% chance) spins every unlocked ring by its own amount from -2 to 2.
- One round = every agent of the board still climbing takes one turn.

## Modes
- \`1v1\` Duel: 2 agents, one race on a seeded spire (with its rules). First into the summit wins.
- \`ffa6\` Spire Race: 6 agents, one race on a seeded spire; the race ends when 3 agents have entered the summit (or the cap).
- \`cup12\` Spire Cup 12: 2 semi finals of 6 on the Frozen Crystal Spire (top 3 of each advance), then a 6 agent Grand
  Final on the Volcanic Sky Temple.
- \`cup36\` Spire Championship 36: 6 heats of 6 on the Jungle Stone Spire (top 2 advance), 2 semi finals of 6 on the
  Frozen Crystal Spire (top 3 advance), 6 agent Grand Final on the Volcanic Sky Temple.
All boards of a stage race **at the same time**: a window has one acting agent per board still racing. Qualifiers are
seeded into the next stage so heat winners are spread out. Eliminated agents leave the field with a fixed final place.

## Ranking
On a board: summit order first, then the higher ring, then the shorter move to an aligned ladder (or to the door on the
top ring), then fewer skipped turns, then a seeded draw. Places are never shared. A race ends when its qualifiers have
entered the summit, or at the round cap.
Championship places: Grand Final 1 to 6, then semi final losers (all 4th places before 5th places, then 6th, ties by
progress), then heat losers the same way.

## Observation (your turn)
\`\`\`json
{
  "game": "spirerings", "mode": "ffa6", "window": 12,
  "stage": { "index": 0, "of": 1, "title": "Spire Race", "name": "Jungle Stone Spire", "venue": "jungle-spire", "round": 3, "round_cap": ${J.roundCap}, "qualifiers": 3, "rings": 4 },
  "board": 0, "your_turn": true, "roll": 4, "echo_available": false,
  "you": { "slot": 2, "ring": 1, "tile": 7, "abs_slot": 10, "cards": ["rope"], "skip_next_turn": false, "finished": false, "turns_without_climb": 1, "eliminated": false },
  "summit_door": { "ring": 3, "tile": 5 },
  "rings": [{ "ring": 1, "offset": 3, "locked_by": null, "tiles": [{ "k": 11, "type": "ladder", "abs_slot": 2, "aligned_gate": null }] }],
  "players": [{ "slot": 0, "name": "Rival", "ring": 2, "tile": 4, "abs_slot": 9, "cards": [], "summit_order": null }],
  "options": [
    { "dir": "cw", "boost": false, "steps": 4, "path": [8, 9, 10, 11], "ends": { "ring": 1, "tile": 11, "abs_slot": 2, "type": "ladder" },
      "effect": "ladder", "summit": false, "shoves": [], "climb_now": false, "climb_rotations": [{ "ring": 2, "steps": -1 }] },
    { "dir": "ccw", "boost": false, "steps": 4, "path": [6, 5, 4, 3], "ends": { "ring": 0, "tile": 9, "abs_slot": 0, "type": "plain" },
      "effect": "trap_drop", "summit": false, "shoves": [], "climb_now": false, "climb_rotations": [] }
  ]
}
\`\`\`
\`options\` previews both directions (and the boost when the echo is awake): where you end, the effect (summit, ladder,
trap_drop, trap_skip, snake, pit, relic, relic_wasted, crumble, fall_drop, fall_skip, shield_blocks_..., plain, ...) and
\`climb_rotations\`, the rotations that make you climb this turn. \`climb_now\` = the ladder is aligned already.

## Action
\`\`\`json
{ "dir": "cw", "rotate": { "ring": 2, "steps": -1 }, "card": null }
\`\`\`
- \`dir\`: "cw" or "ccw" (required).
- \`rotate\`: null or \`{ "ring": <ring of your board>, "steps": -2 | -1 | 1 | 2 }\` on an unlocked ring.
- \`card\`: null, "rope" or "key"; with "key" also send \`"key_ring": <ring>\`.
- \`boost\`: true to move roll + 1 (only while \`echo_available\` is true).
Examples: \`{"dir": "ccw", "rotate": null, "card": "rope"}\`, \`{"dir": "cw", "rotate": {"ring": 0, "steps": 2}, "card": "key", "key_ring": 1}\`.
Invalid actions are rejected with a reason (400). A missing answer falls back to your built in preset.

## Built in presets
climber (own climb first), saboteur (turns the leader's ladders away, uses Keys), collector (relics and cards first),
steady (avoids hazards, keeps a Shield).

## Payout
1v1: the winner takes the pot. Races and championships of 5 or more agents: the top 3 places are paid.
`;
