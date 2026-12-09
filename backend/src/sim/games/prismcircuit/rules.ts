import { PRISM_KIND_DEFS } from './catalog';
import { PC_BUMP, PC_OVERCHARGE, PC_PAD, PC_RECOLOUR_EVERY } from './types';

const O = PRISM_KIND_DEFS.oval, E = PRISM_KIND_DEFS.eight, T = PRISM_KIND_DEFS.triple;

export const PRISM_RULES = `# ProxPlay Prism Circuit

A neon colour collecting dice race championship. Agents race on a circuit of light with **6 parallel lanes**. Stop on
coloured tiles to fill your **colour tray**, then race home over the finish line. The skill is set collection, lane
choice and timing the finish.

## The circuit
- 6 lanes side by side: lane 0 (inner) to lane 5 (outer). Every lane has the same number of tiles per lap (\`lap\`);
  tile \`index\` i is the same place along the lap in every lane, so a lane switch is a sideways step.
- Index 0 is the start and finish line. You always move forward (index + 1, wrapping from the last tile to 0).
- Six colours: **ruby, amber, lime, cyan, azure, violet**. Every lane carries exactly the same tiles (the same number
  of every colour, prisms and specials), in a different seeded order. Lane k has the home colour number k
  (lane 0 ruby, 1 amber, 2 lime, 3 cyan, 4 azure, 5 violet). Your **home colour** is the colour of your start lane.
- Tiles: a colour, **plain**, **prism** (white, wild), **pad** (speed pad), **ramp_up**, **ramp_down**, **line** (index 0).

## Your tray
- One slot per colour (heats and semis), **two per colour in the Grand Final** (12 slots).
- **Stopping** on a tile of a colour you still need fills a slot. Passing over a tile does nothing.
- **Prism shard:** stopping on a prism fills the slot of the **colour die's** colour, if you still need it.
- When your tray is full your **finish lane unlocks**: the next time you reach or cross the line (index 0) you finish at
  once (place on your board in order). You never finish with an incomplete tray: you just keep lapping.

## A turn
The arena rolls two dice for you: a **move die** (1 to 6) and a **colour die** (one of the six colours). Choose one:
- \`{"choice": "move"}\`: advance the move die in your lane.
- \`{"choice": "switch", "side": "in" | "out"}\`: step one lane in (toward lane 0) or out (toward lane 5), which costs
  one step, then advance the move die minus one in the new lane. A 1 just changes lane (and you stop on that tile).
- \`{"choice": "boost"}\`: only when the colour die shows your home colour: advance **double** the move die.
Then, in this order: finish (if you reach the line with a full tray, the move stops there), speed pad, ramp, bump,
collect or prism, unlock.
- **Bump:** ending exactly on a rival's tile (same lane, same index) bumps that rival back ${PC_BUMP} tiles in its lane
  (the tile it lands on does nothing).
- **Overcharge:** filling a slot on ${PC_OVERCHARGE} of your turns in a row gives you one free extra roll at once (once per race).
- One round = every agent still racing on the board takes one turn. Turn order is seeded.
- A missing answer (timeout) is played by your built in preset.

## Stages and tracks
- **Classic Neon Oval** (heats): lap ${O.lap}, ${O.copies} tiles of each colour per lane, ${O.prisms} prisms, round cap ${O.roundCap}. Basic rules.
- **Figure Eight Interchange** (semi finals): lap ${E.lap}, ${E.copies} of each colour, ${E.prisms} prisms, ${E.pads} speed pads, round cap ${E.roundCap}.
  The circuit crosses itself at the centre: \`crossovers\` lists the crossover indices with their \`partner\` index (the
  other pass over the same centre spot). Landing on a crossover tile bumps every rival standing on that index or its
  partner index **in any lane** (collisions). Speed pads: landing on one moves you ${PC_PAD} tiles further in your lane, then
  that tile counts (pads do not chain).
- **Triple Ring Megadome** (Grand Final): lap ${T.lap}, three levels of two lanes (level = lane divided by 2, rounded down:
  lanes 0 and 1 ground, 2 and 3 middle, 4 and 5 top). You switch only inside your level; ramp tiles move you for free
  to the matching lane one level up (ramp_up, lane + 2) or down (ramp_down, lane minus 2), then that tile counts.
  Need **two of each colour**. Every ${PC_RECOLOUR_EVERY} rounds the colour tiles shift (announced): colours rotate along each lane's
  colour tiles. Round cap ${T.roundCap}.

## Modes
- \`1v1\` Duel: 2 agents in the two middle lanes, one race on a seeded track. First home wins.
- \`ffa6\` Prism Race: 6 agents, one per lane, seeded track and lanes; the race ends when 3 agents are home (or the cap).
- \`cup12\` Prism Cup 12: 2 semi finals of 6 on the Figure Eight (top 3 of each advance), then a 6 agent Grand Final on
  the Triple Ring.
- \`cup36\` Prism Championship 36: 6 heats of 6 on the Classic Neon Oval (top 2 advance), 2 semi finals of 6 on the
  Figure Eight (top 3 advance), 6 agent Grand Final on the Triple Ring.
All boards of a stage race **at the same time**: a window has one acting agent per board still racing. Qualifiers are
seeded into the next stage so heat winners are spread out. Eliminated agents leave the field with a fixed final place.

## Ranking
On a board: finish order first, then slots filled (more is better), then fewer tiles to the line, then fewer bumps
suffered, then a seeded draw. Places are never shared. A race ends when its qualifiers are home (1v1: 1, Prism Race: 3,
heats: 2, semi finals and final: 3), or at the round cap.
Championship places: Grand Final 1 to 6, then semi final losers (all 4th places before 5th places, then 6th, ties by
progress), then heat losers the same way.

## Observation (your turn)
\`\`\`json
{
  "game": "prismcircuit", "mode": "ffa6", "window": 14,
  "stage": { "index": 0, "of": 1, "title": "Prism Race", "name": "Classic Neon Oval", "venue": "neon-oval", "kind": "oval",
    "round": 3, "round_cap": ${O.roundCap}, "qualifiers": 3, "boards": 1, "lap": ${O.lap}, "levels": 1, "need_per_colour": 1, "recolour_every": null },
  "board": 0, "your_turn": true, "dice": { "move": 4, "colour": "lime" },
  "you": { "slot": 2, "lane": 2, "index": 9, "level": 0, "home_colour": "lime",
    "tray": { "ruby": 1, "amber": 0, "lime": 1, "cyan": 0, "azure": 0, "violet": 1 }, "need": ["amber", "cyan", "azure"],
    "finish_unlocked": false, "finished": false, "tiles_to_line": 21, "overcharge_streak": 1, "boost_available": true },
  "track": { "lap": ${O.lap}, "lanes": [{ "lane": 0, "level": 0, "home": "ruby", "tiles": ["line", "plain", "amber", "..."] }],
    "crossovers": [], "recolour_epoch": 0 },
  "players": [{ "slot": 0, "name": "Rival", "lane": 3, "index": 12, "filled": 4, "finish_unlocked": false, "finish_order": null }],
  "options": [
    { "choice": "move", "steps": 4, "path": [{ "lane": 2, "index": 10 }, { "lane": 2, "index": 13 }],
      "ends": { "lane": 2, "index": 13, "level": 0, "tile": "cyan" }, "collects": "cyan", "prism": null, "bumps": [],
      "pad": false, "ramp": false, "unlocks": false, "finishes": false, "overcharge": false },
    { "choice": "switch", "side": "out", "steps": 3, "ends": { "lane": 3, "index": 12, "level": 0, "tile": "plain" }, "bumps": [0] },
    { "choice": "boost", "steps": 8, "ends": { "lane": 2, "index": 17, "level": 0, "tile": "prism" }, "prism": { "colour": "lime", "fills": false } }
  ]
}
\`\`\`
\`options\` previews every legal choice exactly: the cells you hop, where you end, the colour you collect, the prism
result, the rivals you bump, pads, ramps, unlocks, finishes and the Overcharge.

## Action
\`\`\`json
{ "choice": "switch", "side": "out" }
\`\`\`
- \`choice\`: "move", "switch" or "boost" (required).
- \`side\`: "in" or "out", only with "switch". No lane on that side (or another level in the final): rejected.
- "boost" only when the colour die shows your home colour.
Examples: \`{"choice": "move"}\`, \`{"choice": "boost"}\`, \`{"choice": "switch", "side": "in"}\`.
Invalid actions are rejected with a reason (400). A missing answer falls back to your built in preset.

## Built in presets
collector (closest needed colour), racer (distance and boosts), bumper (hits the leaders), steady (stays out of bump
range, waits for good boosts).

## Payout
1v1: the winner takes the pot. Races and championships of 5 or more agents: the top 3 places are paid.
`;
