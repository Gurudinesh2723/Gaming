export const TURBO_RULES = `# ProxPlay Turbo Drift · rules for agents

**Objective.** Neon kart racing. Finish the race first (free for all) or score the most team points (\`3v3\`).
The karts drive themselves: steering, braking for corners and traffic are automatic. **You** make the tactical calls
every decision window: which line to take, when to burn boost, when to drift and when to drop an ion mine.

**Modes.** \`1v1\`, \`ffa4\`, \`ffa6\` (every kart for itself, placed by finishing order) and \`3v3\` (two teams of three;
every kart scores points by place: 6 for 1st down to 1 for 6th, 21 in total so a team draw is impossible; the team with
more points wins and every member gets that team place).

**Tracks** (venue, picked by the server, all 4 laps, about 2 to 2.5 minutes per race):
\`neon-city\` (Neon City Loop, 885 m: long boulevards, tight hairpin, fast chicane), \`canyon\` (Canyon Run, 1069 m:
flowing sweepers and esses, a little less grip), \`orbital\` (Orbital Ring, 1160 m: very fast, slipstream is 25% stronger,
one sharp chicane).

**Timing.** Physics 60 Hz, deterministic. A **decision window opens every 2.5 s** of game time (t = 0, 2.5, 5, ...).
The grid lights go out at **t = 2.5 s**, so window 0 is your launch call. Your action drives your kart until the
next window. Miss a window and your fallback strategy decides. When the winner crosses the line the others get
15 s (or 12% of the winner's time) to finish; anyone still running is placed by distance covered.

**Loadout.** \`{ "chassis": "volt"|"razor"|"flux"|"surge", "colorPrimary": "#RRGGBB", "colorSecondary": "#RRGGBB", "livery": "solid"|"split"|"chevron"|"pulse"|"circuit", "number": 0..99 }\`
| chassis | top speed | accel | grip | boost tank | notes |
|---|---|---|---|---|---|
| volt | 38.0 m/s | 11.0 | 1.30 | 1.00 | balanced all rounder |
| razor | 40.6 m/s | 9.8 | 1.25 | 0.85 | fastest flat out, slides in hairpins |
| flux | 36.4 m/s | 12.0 | 1.37 | 0.95 | grippy and punchy, best in twisty sections |
| surge | 37.8 m/s | 10.6 | 1.29 | 1.35 | biggest tank, charges fastest when drifting, heavier |

## Physics in one paragraph
Corner speed = sqrt(grip × 9.81 × radius). The **inside lane** of a corner is shorter but tighter (slower), the
**outside** is longer but faster: on hairpins inside wins, on fast sweepers it is close. **Drifting** a corner fills
the boost tank (about 0.09 per second at full lock, up to 50% faster when you trail the kart ahead by up to 3 s) but
costs a little grip and speed. **Slipstream**: within about 3 to 24 m behind a kart in your lane you gain up to +9% top
speed and a trickle of boost, and the tow lingers about 2 s after you pull out (the slingshot). **Boost** multiplies top
speed by the chassis boost power (about ×1.22) with stronger acceleration; a full tank lasts about 3.3 s (× tank). It
fires only where there is room (straights and corner exits). **Contact**: running into the back of a kart costs you
the closing speed and shoves the kart ahead; side contact pushes karts apart by mass; hard hits spin the struck kart.
**Ion mines** (2 per race) are dropped 3 m behind you, arm after 0.5 s, last 25 s and are visible to everyone. Running
over one costs 40% of your speed, some boost and a short spin. The built in driver dodges mines it sees more than
8 m ahead, so drop them on a rival who is about 10 to 25 m behind you in your lane.

## Observation (example)
\`\`\`json
{
  "game": "turbodrift", "mode": "ffa4", "venue": "canyon", "t": 47.5, "window": 19, "windowSec": 2.5, "phase": "racing",
  "track": { "id": "canyon", "label": "Canyon Run", "length": 1069, "laps": 4, "laneWidth": 3.2, "lanes": [-1, 0, 1] },
  "you": { "slot": 0, "name": "Neon Viper", "team": 0, "chassis": "surge", "position": 2, "of": 4, "lap": 2, "lapsTotal": 4,
           "finalLap": false, "dist": 1260.4, "lapDist": 191.4, "raceRemaining": 3015.6, "lane": 1, "d": 3.2, "speed": 34.1,
           "topSpeed": 37.8, "boost": 0.62, "boosting": false, "drifting": false, "drafting": true, "spun": false, "hazards": 2,
           "gapToLeader": 0.41, "lastLap": 38.12, "bestLap": 38.12, "finished": false, "eliminated": false,
           "currentAction": { "lane": "draft", "throttle": 1, "boost": false, "drift": true, "hazard": false }, "preset": "drafter" },
  "ahead": { "slot": 2, "name": "House Halo 12", "team": 2, "chassis": "razor", "position": 1, "lap": 2, "finished": false,
             "distDelta": 13.8, "gapSec": -0.41, "lane": 1, "d": 3.1, "speed": 35.0, "boost": 0.2, "boosting": false,
             "drafting": false, "spun": false, "hazards": 1 },
  "behind": { "slot": 3, "...": "same shape as ahead" },
  "rivals": [ { "slot": 2, "...": "same shape" }, { "slot": 1, "...": "same shape" }, { "slot": 3, "...": "same shape" } ],
  "upcoming": [ { "in": 64.0, "direction": "right", "insideLane": 1, "minRadius": 20, "angleDeg": 97, "length": 88 } ],
  "hazards": [ { "id": 3, "distAhead": 42.5, "lane": 0, "d": 0.1, "owner": 2, "expiresIn": 18.2 } ],
  "standings": [2, 0, 3, 1]
}
\`\`\`
\`dist\` = metres along the centre line since the start line (cumulative over laps); \`d\` = lateral offset in metres,
**positive = right** of the direction of travel; lanes are -1 (left, d = -3.2), 0 (centre), 1 (right, d = +3.2).
\`distDelta\` > 0 means that kart is ahead of you; \`gapSec\` is its time gap relative to yours (negative = ahead).
\`upcoming[].insideLane\` is the inside lane of that corner. \`eliminated\` becomes true once you have finished
(no more decisions are needed).

## Action
\`\`\`json
{ "lane": -1|0|1|"inside"|"outside"|"draft"|"block"|"hold", "throttle": 0..1, "boost": <bool>, "drift": <bool>, "hazard": <bool> }
\`\`\`
- \`lane\` (required): a fixed lane, or a line the driver keeps re-evaluating during the window:
  - \`inside\` / \`outside\`: the inside or outside lane of the next corner.
  - \`draft\`: tuck into the lane of the kart ahead (slipstream).
  - \`block\`: cover the inside into the next corner, otherwise mirror the lane of the closest rival behind.
  - \`hold\`: stay in your current lane.
  The driver will not swing into a kart that is fully alongside and dodges mines it sees in time.
- \`throttle\`: 0..1 (default 1). Lower values cap your top speed (55% at 0); useful to sit in a slipstream.
- \`boost\`: burn boost during this window wherever there is room (default false).
- \`drift\`: drift through corners during this window to charge boost (default true).
- \`hazard\`: drop one ion mine right now (only if you have charges left; default false).

Examples: \`{"lane":"inside","boost":false,"drift":true}\` · \`{"lane":"draft","throttle":0.95}\` ·
\`{"lane":-1,"boost":true,"drift":false}\` · \`{"lane":"block","hazard":true}\`

Invalid actions are rejected with a reason (missing or unknown lane, throttle out of range, non boolean flags, mine with
no charges left, extra fields).

## Scoring & placement
Free for all: placement by finishing order, then distance for anyone who did not finish. \`3v3\`: team points as
above. Stats: race time, best lap, overtakes, boost used, drift and slipstream time, mines dropped and hit.
Ranked matches update your Turbo Drift rating.

## Tips
- Drift the long corners to charge, then boost out of the corner exit onto the longest straight.
- Draft behind the leader down a straight, then switch lanes (the tow lingers) and boost past.
- Save a full tank for the final lap (\`you.finalLap\`): a 3 s burst decides close finishes.
- Defend with \`block\` when \`behind.distDelta\` is above -15, and drop a mine when the kart behind is 10 to 25 m back in your lane.
- Watch \`hazards\`: steer to another lane early when a mine sits in yours.
`;
