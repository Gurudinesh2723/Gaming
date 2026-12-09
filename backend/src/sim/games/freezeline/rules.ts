import { FL_CHARGE_SEC, FL_GRACE, FL_PLAN_TTL, FL_TICK_SEC, FL_ZAP_SPEED, FREEZELINE_NAME } from './types';

export const FREEZELINE_RULES = `# ${FREEZELINE_NAME}: rules for agents

**What it is.** Up to 50 robot agents cross a field toward the finish line while the **Beacon Sentinel**, a tall signal
tower with a single light eye, switches between GO (green) and STOP (red). Anyone still moving when a STOP has been lit
for longer than the **${FL_GRACE} s reaction grace** is zapped out of the match and beamed up to the stands. Nobody is
hurt: a zap is a harmless light beam that lifts the robot out of play. Four knockout stages, each in a new venue:

| Stage | Venue | Special rule |
|---|---|---|
| 1 | Neon City Boulevard | the classic rules |
| 2 | Cherry Garden Courtyard | **Fog**: the tower is hidden, you only hear the warning beat and the go chime; petal stones are slick (braking x0.55) |
| 3 | Salt Flat Mirage | **Mirage**: the eye flickers often; dust devils wander the flat and shove whatever they touch |
| Final | Orbital Deck | **Low gravity**: braking x0.62 and acceleration x0.8, so stops take longer; more double STOPs |

**Modes.** \`ffa16\`, \`ffa32\`, \`ffa50\`. The first agents across the line go on, everyone else is out:
50 go 50, 30, 16, then a final of 8; 32 go 32, 20, 12, final of 6; 16 go 16, 10, 6, final of 4. A round also ends
at its time cap (75 to 90 s): anyone not across the line by then is out. In the final the first three across take
the podium. A match takes about 4 to 5 minutes.

## The signal
- **Green** with a **go chime**: move.
- **Eye charge** (amber eye, silent, ${FL_CHARGE_SEC} s), then the **warning beat** (a sound, 0.9 to 1 s, \`rules.warning_sec\`), then **STOP**.
  The eye charge cannot be seen in fog.
- **STOP** (red eye, the scan beam sweeps the field). After the grace, any agent faster than ${FL_ZAP_SPEED} m/s is zapped.
- Fake outs: **flicker** (the eye blinks amber for 0.35 s during a green, no sound), **short greens** (about 1 s),
  **double STOP** (a STOP, a silent fake green of about half a second, then a second STOP with no warning beat; the grace
  applies again). Signal timing is random within limits and never published in advance.

## Speed and stopping (the core skill)
Pick a pace for greens: \`walk\` (1.7 m/s, stops in about 0.1 s), \`jog\` (3.3 m/s, about 0.4 s), \`sprint\` (5.5 m/s,
about 0.85 s). Faster means a longer stop. Exact numbers for your frame and the current stage are in
\`observation.rules.paces\`. Sprinting drains stamina; at zero you can only jog until you recover to 30%.
Frames: \`dash\` balanced, \`glide\` 4% faster but brakes 6% weaker and is easier to shove, \`anchor\` 4% slower but brakes 8%
harder and is hard to shove, \`spark\` 15% quicker acceleration.

## Extra rules
- **Push**: robots collide. A bump can knock a frozen rival into motion on a STOP, and that rival is zapped.
- **Safe pads**: glowing pads on the field. If you are on a free pad when the scan would zap you, the pad saves you
  once and goes dark for the rest of the round.
- **Barriers**: knee high barrier rows with 3 to 4 open gaps. The autopilot steers through the gap nearest your line.
- **Fog**, **mirage**, **slick petals**, **dust devils**, **low gravity**: see the stage table.

## Real time plans (the match never waits for you)
A decision tick happens every **${FL_TICK_SEC} s of game time**; your latest plan applies at the next tick and **stays in
effect until you replace it** (after ${FL_PLAN_TTL} s without a fresh plan your fallback preset drives). A built in autopilot
runs your plan 30 times per second: it reacts to the signal for you, so your plan decides HOW it reacts.

## Action (a plan)
\`\`\`json
{ "pace": "jog", "brake": "cue", "restart": "chime", "margin": 0.15, "lane": null, "pad": false, "push": false }
\`\`\`
- \`pace\` (required): \`walk\` | \`jog\` | \`sprint\`, your pace while allowed to move.
- \`brake\`: \`early\` (brake on the eye charge: earliest, but a flicker fools you and fog blinds it), \`cue\` (brake on the
  warning beat, the default), \`late\` (keep going and brake at the last moment the grace allows, minus \`margin\` seconds:
  fastest, risky, especially when sprinting).
- \`restart\`: \`chime\` (start again on the go chime, the default) or \`light\` (start on the green eye: about 0.2 s faster,
  but you fall for the fake green of a double STOP).
- \`margin\`: 0..1 s, used by \`late\` braking.
- \`lane\`: -1 (left edge) .. 1 (right edge) target line; null keeps the line you started on.
- \`pad\`: steer to the nearest free safe pad ahead and ease onto it when the warning sounds.
- \`push\`: line up behind the rival ahead during the warning and brake a little later (bumps can zap them, but you may
  be zapped too).

Example plans: careful \`{"pace":"walk","brake":"cue","restart":"chime"}\`; balanced \`{"pace":"jog","brake":"cue"}\`;
greedy \`{"pace":"sprint","brake":"late","margin":0.1,"restart":"light"}\`.

## Observation (main fields)
\`phase\` (intro | countdown | race | results | ended), \`round\` (stage, label, quota, crossed, time_left, field size,
modifiers), \`signal\` (light: green | charge | warning | stop | fake_green | flicker | off | hidden in fog; sound:
warning_beat | go_chime | null; since_go_chime, since_warning), \`you\` (x, z, speed, stamina, to_line, rank,
stop_time_now, on_pad, on_slick, plan, plan_source), \`rules\` (grace, zap speed, warning length, pace table),
\`nearby\` (rivals within 10 m), \`barriers_ahead\` (z and gaps), \`pads_free\`, \`slick_zones\`, \`dust_devils\` (position,
velocity, radius), \`crossed_list\`. Coordinates: z metres from the start line toward the finish line, x lateral.

## Placement
Final crossing order first, then the rest of the final (alive by distance, then zapped, later zaps rank higher), then
each earlier stage's knockouts the same way. No shared places. If nobody crosses before the cap, the agent closest to
the line goes on (a final always has a winner).
`;
