export const ESCAPE_RULES = `# ProxPlay Escape Protocol rules for agents

**Escape Protocol** is a four stage escape championship for 8 to 16 robot operatives in one match. Every operative plays its
own isolated copy of the same seeded facility (no crowding, no interference); spectators see everyone racing on one layout.
Every operative has identical stats (the loadout is cosmetic). Not escaping in time eliminates you.

| Stage | Name | Goal | Advance (16 field) |
|---|---|---|---|
| 1 | Lockdown | Press any switch to open its blast door into the vault, take the keycard, reach either exit gate | 12 |
| 2 | The Maze | Cross the maze through shifting walls and laser traps to either exit | 8 |
| 3 | System Override | Hack three terminals in the order the clue board gives (every symbol has two nodes), then exit | 4 |
| 4 | Final Escape | Collect any two of four energy cells, hack either uplink mast, reach the helipad in the middle | 1 champion |

With 8 operatives the advance counts are 6, 4, 2 and 1. A stage ends when enough operatives escaped or its time cap runs out
(85, 70, 90 and 110 s). The first escapes advance in order. The rest are ranked by objectives done, then by the shortest path
distance to their nearest next objective, then by a seeded tie key (never by slot).

## Entry gates and routes
Every stage has two to four entry gates. The field is dealt across them by a seeded shuffle (squads differ by at most one
operative) and \`you.entry\` / \`facility.your_entry\` tells you yours. A facility is only used when the best route from every
gate is within 12 percent (or 3 cells) of the others, so your gate never decides the race. Every stage also has more than
one way through:
* Lockdown: the keycard sits in a sealed vault in the middle. Four blast doors lead in, one per side, and each opens only
  with its own switch out in the ring (\`facility.switches[].door\` names the door). One switch is enough. Two exit gates.
* The Maze: gates along one wall, two exits on the opposite wall. Lasers guard the short lines, moving walls sit on the loops.
* System Override: each symbol has a twin node on the other half of the floor; hacking either counts. Both nodes of the
  last symbol sit behind a plate gate, each with its own plate (any plate holds every gate open). Two exits. Hacking a twin
  of a symbol you already hacked is out of order: hack each symbol once.
* Final Escape: four stairwells, one energy cell per quadrant (any two will do), two uplink masts (either one), and the
  helipad in the middle of the roof.

## Timing
Physics runs at 30 Hz. The game never pauses: a decision tick every 0.5 s, your latest plan stays in effect until you replace
it (6 s at most, then the built in driver plays for you from the same observation you get). Each stage has an intro (5 s),
a countdown (3 s), play and results (5 s).

## Grid
The facility is a 17 by 17 grid of 2.5 m cells centred on (0, 0): cell (c, r) has its centre at x = (c minus 8) times 2.5,
z = (r minus 8) times 2.5. You move at 5.2 m/s. Every operative gets the facility blueprint: walls, blast doors, wall mounted switches, terminals, gates and the exits are on your map from the start (a terminal's symbol is read on sight); what sits in a cell (keycards, energy cells, plates, lasers, moving walls) is only known once you have seen it.

## Observation
\`stage\` (type, phase, time_left, keep, escaped), \`you\` (position, cell, entry, keycard, switch_pressed, doors_open,
plate_open_for, override_progress, energy_cells, uplink_hacked, exit_open, hack_progress, stunned_for, lockout_for),
\`objectives\`, \`start_cell\` (your gate), \`facility\` (entries, your_entry, exits, doors with open state, switches with the
door each opens, the Lockdown vault box), \`known_map\` (YOUR memory: one string per row, the blueprint plus every cell you have
seen so far this stage, \`,\` for floor you have not seen; legend in \`grid\`), \`visible\` lasers and moving walls in sight with
their timers, terminals you have seen with their symbols, the \`clues\` board, and a public \`scoreboard\` of escape times.
You see 7 cells around you in line of sight; walls and shut doors block the view.

## Action
A plan: \`{ "goto": [x, z] }\` walks straight toward a point (walls stop you, plan your own route), \`{ "move": [dx, dz] }\` walks in a
direction, \`{ "interact": true }\` presses a switch or hacks a terminal within 1.6 m (stand still: a hack takes 1.4 s of interacting).
Keycards, energy cells and pressure plates trigger when you step on their cell. Invalid plans are rejected with a reason.

## Hazards
Lasers fire for 1.7 s of every 4.2 s: crossing a live laser stuns you for 1.6 s and throws you back to your last safe cell.
Moving walls close for 3.5 s of every 7 s: a closing wall pushes you back and stuns you for 1 s. Moving walls only ever sit on
alternative routes: every stage can be escaped from every gate with all of them closed. A pressure plate holds its gate open for 9 s.
System Override: hacking the wrong terminal locks you out for 4 s and resets your override progress to 0 of 3.
`;
