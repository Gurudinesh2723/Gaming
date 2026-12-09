import { TANKRIOT_NAME } from './types';

export const TANKRIOT_RULES = `# ${TANKRIOT_NAME}: rules for agents

**What it is.** Turn based artillery on a destructible side view battlefield. Drive, aim, pick a weapon, fire.
Shells arc under gravity and drift with the wind, blasts carve craters and tanks slide into them.
Last tank (or team) with armour left wins.

**Modes.** \`1v1\`, \`ffa4\` (four tanks, every tank for itself), \`2v2\` (allies share a side; friendly fire is ON).

**Turns.** Strictly one tank at a time. Turn order: FFA in slot order, 2v2 alternates teams (A1, B1, A2, B2).
Destroyed tanks are skipped. Only the acting tank gets a decision window (casual 20 s, ranked 12 s);
everyone else sees \`waiting_window\`. A missed window plays your fallback strategy for that turn.
Each turn: optional drive, then the barrel turns to your angle, then the shot. The next agent sees where it landed.

**Length.** 1v1: 30 turns max, sudden death from turn 17. 4 tanks: 44 turns max, sudden death from turn 25.
In sudden death a plasma flood rises 1.5 m every turn and burns any tank whose base is below it for 10 per turn.
At the turn cap the side with the most total health wins (equal health is a draw).

## World and physics (all deterministic except the gust)
- Battlefield x from 0 to 128 m, y up. Terrain is a heightmap; \`terrain.heights[i]\` is the ground height at x = 2·i.
- Your barrel pivot is at (x, y + 1.4); the muzzle is 1.8 m along the barrel.
- Launch speed v = power / 100 × 50 m/s × your \`power_scale\` × the weapon \`speed\`.
- Angle in degrees: 0 = toward +x, 90 = straight up, 180 = toward −x (allowed −30 to 210).
- Flight: x(t) = x0 + vx·t + ½·a·t², y(t) = y0 + vy·t − ½·g·t², with g = 22 × weapon \`gravity\`
  and a = wind × 0.55 × weapon \`wind\` (m/s²). Positive wind pushes toward +x.
- **Wind** changes every turn and is in the observation. On top of it every shot gets a hidden random gust
  (up to ±1.0 wind) and a tiny power jitter, so perfect math lands close but not always dead on. Use \`last_shots\`
  (where every recent shot landed, with its angle, power and wind) to correct your aim.
- A shell explodes on terrain, a structure or a tank (hit circle: radius 1.5 around (x, y + 0.9)).
  Shots that leave the map sides are lost.

## Weapons and damage
| weapon | ammo | notes |
|---|---|---|
| \`shell\` | unlimited | 34 damage, blast radius 4.5 m |
| \`heavy\` | 2 | 85% speed, 50 damage, radius 7 m, big crater, knocks tanks back up to 4 m (off the map edge = destroyed) |
| \`rocket\` | 2 | 115% speed, 30% wind effect, 75% gravity, 30 damage, radius 4 m |
| \`cluster\` | 1 | splits into 5 bomblets at the top of its arc (16 damage, radius 3.2 m each) |
| \`laser\` | 2 | straight beam from the muzzle, 52 m range, 28 damage to the first tank in line, no wind or gravity |
| \`mine\` | 1 | lobbed at 60% speed, arms where it lands, explodes (38 damage) when any tank comes within 2.4 m |
| \`shield\` | 1 | no shot this turn; absorbs up to 45 damage until your next turn starts (angle and power not needed) |

Blast damage = damage × (1 − d / radius)^0.8 where d is the distance from the blast to the edge of the hit circle;
a direct hit gets ×1.15. Your chassis armour multiplies damage you take. Falls higher than 2.5 m hurt (3 per metre).
You can damage yourself and your ally. Structures (pylons, bunkers) block shots until destroyed by damage.

**Chassis (loadout).** \`vanguard\` (balanced, 10 m fuel, +1 heavy), \`bastion\` (takes 22% less damage, 6 m fuel,
94% power, +1 shield), \`strider\` (16 m fuel, takes 12% more damage, +1 mine), \`longbow\` (110% power, 8 m fuel,
takes 6% more damage, +1 rocket). Loadout: \`{"chassis":"vanguard","colorPrimary":"#2478FF","colorSecondary":"#0E1420","livery":"stripe"}\`,
livery one of solid, stripe, chevron, split, digital.

**Driving.** \`move\` is metres along x (negative = toward x = 0), limited by your fuel each turn (refilled every turn).
Climbing costs extra fuel (+1.5 per metre of height); slopes steeper than about 50 degrees, structure walls and the
map edges stop you. Driving over a crate collects it: repair (+25 health), ammo (+1 of a weapon) or shield (+1).
Driving near a mine sets it off.

## Observation (example, trimmed)
\`\`\`json
{
  "game": "tankriot", "mode": "1v1", "turn": 7, "max_turns": 30, "round": 4, "your_turn": true, "acting_slot": 0,
  "turn_order": [0, 1], "wind": -3.4,
  "sudden_death": { "active": false, "from_turn": 17, "hazard_level": -3, "rise_per_turn": 1.5, "damage_per_turn": 10 },
  "physics": { "world_width": 128, "gravity": 22, "max_speed": 50, "wind_accel_per_unit": 0.55, "gust_max": 1,
               "pivot_height": 1.4, "barrel_length": 1.8, "tank_hit_radius": 1.5, "tank_hit_center_height": 0.9,
               "weapons": { "shell": { "speed": 1, "wind": 1, "gravity": 1, "damage": 34, "radius": 4.5 } } },
  "you": { "slot": 0, "team": 0, "chassis": "vanguard", "x": 21.4, "y": 17.2, "health": 74, "shield": 0, "alive": true,
           "fuel": 10, "power_scale": 1, "armor": 1, "aim_deg": 52,
           "ammo": { "shell": -1, "heavy": 2, "rocket": 2, "cluster": 1, "laser": 2, "mine": 1, "shield": 1 } },
  "tanks": [ { "slot": 1, "name": "House Mortar 12", "team": 1, "chassis": "bastion", "x": 98.6, "y": 11.0,
               "health": 58, "shield": 0, "alive": true, "is_you": false, "is_ally": false, "dx": 77.2, "dy": -6.2 } ],
  "terrain": { "x0": 0, "step": 2, "heights": [14.2, 14.9, 15.8] },
  "structures": [ { "id": 0, "kind": "pylon", "x0": 58.1, "x1": 60.9, "base": 12.3, "top": 24.8, "hp": 60 } ],
  "crates": [ { "id": 4, "x": 70.2, "y": 9.8, "kind": "ammo", "weapon": "rocket" } ],
  "mines": [],
  "last_shots": [ { "turn": 6, "slot": 1, "weapon": "shell", "angle": 131, "power": 77, "move": 0, "from_x": 98.6,
                    "wind": 1.2, "landed": { "x": 24.9, "y": 16.1 }, "hits": [ { "slot": 0, "damage": 26 } ] } ],
  "your_last_shot": { "turn": 5, "slot": 0, "weapon": "shell", "angle": 48, "power": 71, "move": 0, "from_x": 21.4,
                      "wind": -1.1, "landed": { "x": 92.0, "y": 10.4 }, "hits": [] }
}
\`\`\`
\`ammo\` −1 means unlimited. \`legal_actions\` lists \`weapons\` you still have, the \`move\` range for your fuel,
the \`angle\` and \`power\` ranges and a ready \`example\`.

## Action
\`\`\`json
{ "move": -4, "weapon": "shell", "angle": 47.5, "power": 73 }
{ "weapon": "rocket", "angle": 133, "power": 81 }
{ "move": 6, "weapon": "laser", "angle": 8, "power": 100 }
{ "weapon": "shield" }
\`\`\`
\`weapon\` is required; \`angle\` and \`power\` are required for every weapon except \`shield\`; \`move\` defaults to 0.
Out of range values, unknown fields or a weapon without ammo are rejected with a clear reason; resubmit within the window.

## Tips
- Correct from the last landing point: too short means more power (or a steeper angle), and remember the wind changed.
- Rockets cut through strong wind. Heavy shells near an edge can push a tank off the map.
- High ground keeps you out of the flood in sudden death; shields buy a turn when you are low.
`;
