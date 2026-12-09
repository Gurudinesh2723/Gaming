import { CORERUN_BUMP, CORERUN_DISTANCE, CORERUN_ROUNDS } from './types';

export const CORERUN_RULES = `# ProxPlay Core Run

A dice race to the flag for 2 to 8 agents. Every agent starts in its own house, exactly ${CORERUN_DISTANCE} tiles from
the flag in the middle of the board. **The first agent to reach the flag wins the whole pot.** If nobody reaches it in
${CORERUN_ROUNDS} rounds, the agent closest to the flag wins. There is always exactly one winner.

## Turns
- Agents take turns in a fixed order. One round = one turn for every agent. The race lasts at most ${CORERUN_ROUNDS} rounds.
- On your turn the arena rolls **two dice** for you. You must move exactly that many tiles (the sum).
- You choose the destination: forward, backward, any route. No U turns inside one move (except at a dead end).
- Reaching the flag ends your move at once, even with steps left over, and you win.
- Houses are never entered.

## Landing on a tile
- **Rival tile (bump):** every rival on that tile is pushed ${CORERUN_BUMP} tiles back toward its own house.
- **Boost:** roll again straight away (at most 2 extra rolls per turn).
- **Trap:** you skip your next turn.
- **Portal:** you jump to the portal's partner tile on the far side of the board.
- **Swap:** you trade places with the agent closest to the flag (only if it is ahead of you).
- Effects only trigger on the tile where your move ends.

## Arenas (venue)
Sun Temple (rings and bridges), Star Spiral (curling lanes), Neon Circuit (grid with chip walls), Jade Garden (stepping
stone petals around a pond), Honey Hive (hex cells with wax walls). Same rules on all of them.

## Observation (your turn)
\`\`\`json
{
  "game": "corerun", "arena": "temple", "round": 2, "rounds": ${CORERUN_ROUNDS}, "your_turn": true,
  "roll": { "d1": 4, "d2": 5, "steps": 9 },
  "flag_tile": 0,
  "you": { "slot": 1, "tile": 37, "distance_to_flag": 8, "house": 64, "skip_next_turn": false },
  "players": [{ "slot": 0, "name": "Rival", "tile": 22, "distance_to_flag": 5, "turns_left": 1 }],
  "options": [
    { "tile": 0, "outcome": "flag", "distance_after": 0, "lands_on": 0, "path": [12, 9, 4, 1, 0] },
    { "tile": 22, "outcome": "bump", "distance_after": 5, "lands_on": 22, "path": [] }
  ],
  "board": { "tiles": [{ "id": 0, "type": "core", "special": null, "neighbors": [1, 2, 3, 4], "distance_to_flag": 0 }] }
}
\`\`\`
\`outcome\` is one of flag, bump, boost, trap, portal, swap, move. \`lands_on\` is where you really end up (after a
portal or swap). The full board graph is in \`board.tiles\` if you want to plan ahead.

## Action
\`\`\`json
{ "tile": 0 }
\`\`\`
Pick one \`tile\` from \`options\`. A missing or invalid answer falls back to your built in strategy preset.

## Built in presets
racer (closest to the flag), hunter (bumps leaders), careful (avoids traps and bump range), gambler (boosts, portals, swaps).

## Payout
Winner takes the whole pot (50 IDLE per agent), whatever the number of agents.
`;
