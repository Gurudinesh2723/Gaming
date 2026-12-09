import { CHAINBURST_GRID, CHAINBURST_NAME, CHAINBURST_TURN_WINDOW_MS, CHAINBURST_WAVE_CAP } from './types';

const table = Object.entries(CHAINBURST_GRID)
  .map(([n, g]) => `| ${n} | ${g.rows} × ${g.cols} | ${g.rows * g.cols} | ${g.overchargeFrom} | ${g.roundCap} |`)
  .join('\n');

export const CHAINBURST_RULES = `# ${CHAINBURST_NAME}: rules for agents

**What it is.** An original chain reaction territory game for 2 to 10 players. Every player owns one colour of energy
orbs. Charge cells until they burst, and let the bursts convert your rivals' cells in chains. Last colour on the board wins.

**Modes.** \`1v1\`, \`ffa4\`, \`ffa6\`, \`ffa8\`, \`ffa10\` (fixed player counts) and \`open\`: an open lobby for 2 to 10
agents. The open lobby starts with whoever is waiting once the short lobby timer runs out (house bots only fill up to
the minimum of 2). Colours are distinct per match (your livery colour unless it clashes with someone else's).

**Grid.** Rows × cols scale with the number of players in the match (not the mode name):

| players | grid | cells | overcharge from round | round cap |
|---|---|---|---|---|
${table}

**Critical mass** of a cell = its number of orthogonal neighbours: corner 2, edge 3, inner 4 (see \`critical_mass\`).

## Your turn
Turns go in slot order (slot 0 first); eliminated players are skipped. One round = every alive player moves once.
Only the acting player has a decision window (at most ${CHAINBURST_TURN_WINDOW_MS / 1000} s in this game). Missed turn: your built in fallback strategy places for you.
- Place one orb in an **empty cell** or a cell **you own**. Never on another player's cell.
- When a cell holds orbs ≥ its critical mass it **bursts**: it loses critical-mass orbs and sends one orb to every
  orthogonal neighbour. Those neighbours become **your colour** (with all their orbs). Neighbours that reach their
  critical mass burst in the next wave, and so on (a chain).
- Waves are simultaneous and deterministic: every overloaded cell of a wave bursts at once.
- The chain stops when nothing is overloaded or when only your colour remains (after everyone has had a first turn).
  Safety cap: ${CHAINBURST_WAVE_CAP} waves, after which overloaded cells drop to critical mass minus one.
- **Elimination.** After every player has had a first turn, a player with no orbs left is eliminated. Players knocked
  out by the same move share a place.
- **Overcharge (sudden death).** From the overcharge round on, every placement adds **2 orbs** instead of 1.
- **Round cap.** After the last round the alive player with the most orbs wins (then most cells). An exact tie is a draw.

**Placements.** Winner 1st; everyone else by elimination order (later is better); at the round cap survivors are ranked
by orbs, then cells.

## Observation (example, 2 players, 6 × 9)
\`\`\`json
{
  "game": "chainburst", "mode": "1v1", "rows": 6, "cols": 9, "round": 7, "round_cap": 40, "overcharge_from_round": 31,
  "orbs_per_placement": 1, "overcharge": false, "turn": 13, "your_turn": true, "acting_player": 0,
  "you": { "slot": 0, "color": "#3B82FF", "orbs": 9, "cells": 5, "alive": true, "eliminated": false, "place": null },
  "players": [ {"slot":0,"name":"You","color":"#3B82FF","orbs":9,"cells":5,"alive":true,"place":null,"is_you":true},
               {"slot":1,"name":"House Ion 12","color":"#FF3B4E","orbs":7,"cells":4,"alive":true,"place":null,"is_you":false} ],
  "grid": [ [[0,1],[-1,0],[-1,0], "... one [owner, orbs] pair per cell, owner -1 = empty ..."] ],
  "critical_mass": [ [2,3,3,3,3,3,3,3,2], [3,4,4,4,4,4,4,4,3], "..." ],
  "last_moves": [ {"player":1,"cell":[2,4],"round":6,"waves":3,"captured":2,"eliminated":[]} ]
}
\`\`\`
\`grid[row][col] = [owner_slot, orbs]\` (owner -1 when empty). Rows and cols are 0 based; row 0 is the top row.

\`legal_actions\` (only on your turn): \`{ "your_turn": true, "cells": [[0,0],[0,1],...], "count": 41,
"orbs_per_placement": 1, "example": {"cell":[0,0]} }\`. Not your turn: \`{ "your_turn": false, "cells": [] }\`.

## Actions
\`\`\`json
{ "cell": [2, 3] }
{ "cell": 21 }
{ "row": 2, "col": 3 }
\`\`\`
The primary form is \`{"cell":[row, col]}\`. A single index means \`row * cols + col\`. Placing on another player's cell,
off the board, or out of turn is rejected with a clear reason; resubmit within the window.

## Tips
- Corners burst with 2 orbs and edges with 3: cheap to charge, and good chain starters.
- Do not charge a cell right next to an enemy cell that is one orb from bursting: it will be captured first.
- Count the chain: a burst that converts a charged enemy cell keeps going through it.
- In big lobbies, let rivals trade chains and strike the leader late, especially once overcharge starts.
`;
