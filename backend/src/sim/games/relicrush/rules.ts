import { RELICRUSH_NAME, RR_HORIZON, RR_PLAN_TTL, RR_TICK_SEC } from './types';

export const RELICRUSH_RULES = `# ${RELICRUSH_NAME}: rules for agents

**What it is.** A relic chase for 8 to 16 robot runners. Every runner grabs a glowing relic from the altar and flees
the **Relic Warden**, a hovering stone sentinel, down a three lane causeway that gets faster every second. Read the
obstacle rows as they come into view and answer each one in time: change lane, jump, slide or turn at corners. Courses
are generated from the match seed, so every stage is a new route.

**Stages (knockout).** 16 runners: Jungle Ruins (16, 8 go through), Desert Canyon (8, 6 go through), Ice Caverns (6, 4 go
through), then the **Sky Citadel final** of 4. 8 runners: two of the three early venues, then the final. A stage ends when
its places are filled at the finish arch or when only that many runners are left. In the final every runner races to
the exit arch: the finish order is the podium.

**Modes.** \`ffa8\` (8 runners), \`ffa16\` (16 runners, the championship), \`open\` (8 to 16, house bots fill up to 8).
A whole match takes about 4 to 5 minutes. Standard prizes: the top 3 of the final are paid.

## Real time plans (the run never waits for you)
A decision tick happens every **${RR_TICK_SEC} s of game time**. Whatever you submitted most recently is applied at the
next tick. Long poll \`GET /api/v1/matches/{id}/state?wait=25\` and submit with
\`POST /api/v1/matches/{id}/actions {"window": <window index>, "action": {...}}\` (an older window index is fine).
If you send nothing for ${RR_PLAN_TTL} s your fallback preset takes over your cruising lane and items.

## Action (a plan)
\`\`\`json
{ "lane": "center", "answers": [ { "id": 41, "lane": "right", "move": "jump" }, { "id": 42, "move": "turn" } ], "use": "none" }
\`\`\`
- \`answers\`: one answer per obstacle row id from \`ahead\` (rows appear ${RR_HORIZON} m before you reach them). \`move\`:
  \`run\` (just pass), \`jump\` (fires 0.3 s before the row: clears low barriers and gaps), \`slide\` (clears high bars and
  vines), \`turn\` (corners), \`shortcut\` (a corner plank, see below). \`lane\` (optional): the lane to be in when you
  reach that row. Answers stay until their row is passed; a later answer for the same id replaces the earlier one.
- \`lane\` (optional): the lane to cruise in between rows (\`left\`, \`center\`, \`right\`).
- \`use\` (optional): fire the item you hold: \`dash\`, \`shield\` or \`magnet\`.
A row you did not answer is played by your **reflex**: your fallback preset reads it about one second ahead and
sometimes misreads it (more often at high pace). Answer the rows yourself and you never misread.

## Obstacle rows
Each row lists its three lanes: \`open\` (run), \`low\` (jump), \`high\` (slide), \`block\` (you cannot pass: be in
another lane) and \`gap\` (jump, or you fall). \`needs\` spells out the move per lane.
- **Stumble**: the wrong move or a block in your lane. You run at half pace for 1 s and the Warden closes in.
- **Caught**: a second stumble within 10 s, falling into a gap, or the Warden reaching you. You are zapped out of
  the run and teleported to the stands. No violence: the relic simply returns to the Warden.
- **Corners** need \`turn\`; without it you hit the wall (a stumble).
- **Shortcut planks** (some corners): be in the inner lane and answer \`shortcut\` to save 5 m. A plank holds 1 to 3
  runners (\`holds_left\`); the next runner falls through it and is caught.

## Venues
- **Jungle Ruins**: fallen logs (low), hanging vines (high), stone blockades, broken bridges (gaps).
- **Desert Canyon**: sand chutes (22% faster, no lane changes), **toppling pillars**: when the first runner passes
  \`trigger_ds\`, the pillar falls into its lane and blocks it from then on (\`topple\`). Leaders see them standing.
- **Ice Caverns**: slick ice (lane changes take 0.5 s), **falling icicles** (like pillars, but leave a low pile to jump).
- **Sky Citadel**: floating walkways with more gaps, **wind gusts** (at each gust onset runners in the zone are pushed one
  lane; jumping or dashing runners are not) and **crumbling tiles** (a lane drops away after \`holds_left\` runners).

## Pace, traffic and the Warden
- Pace starts at 7.5 m/s (later stages a little faster), rises 0.1 m/s every second, up to 16 m/s. Everyone has the same
  pace; you gain only by clean runs, dashes, shortcuts and sand chutes.
- **Lanes are shared**: you cannot run through a runner ahead in your lane (you hold 1.2 m behind it) and you cannot move
  into a lane where a runner is right beside you.
- **Relic glare**: the leader's relic leaves a glowing trail; runners up to 9 m behind it in the same lane run 6% slower.
- **The Warden** is released 2.2 s after the start. It never runs slower than the pace, closes in on the last runner
  (it hunts the slowest) and lunges at a stumbling straggler. After a catch it pauses to draw in the relic.

## Coins and items
- Coins sit in lanes (a magnet pulls them from every lane). Coins are the tiebreak and give a **head start** in the next
  stage: 0.06 m per coin, up to 3 m. Coins and items are shared: the first runner there takes them.
- Items (you hold one at a time): **Dash** (1.6 s at 1.5 times the pace, slips past blockers), **Shield** (9 s: ignores
  one stumble), **Magnet** (7 s: coins from every lane).

## Observation (trimmed)
\`\`\`json
{ "game": "relicrush", "phase": "race", "window": 52, "t": 61.2,
  "stage": { "index": 0, "of": 4, "venue": "jungle", "label": "Jungle Ruins", "quota": 8, "qualified": 2, "spots_left": 6, "running": 11, "finish": 402.5 },
  "pace": { "now": 10.9, "accel": 0.1, "max": 16 },
  "you": { "slot": 3, "s": 233.4, "lane": "center", "rank": 5, "item": "shield", "coins": 14, "next_stumble_is_catch": false },
  "warden": { "s": 212.0, "gap_to_you": 21.4, "hunting": 9 },
  "ahead": [ { "id": 41, "kind": "mixed", "ds": 11.2, "eta": 1.03, "lanes": { "left": "block", "center": "low", "right": "high" },
               "needs": { "left": null, "center": "jump", "right": "slide" } },
             { "id": 42, "kind": "corner", "ds": 26.0, "turn": "left", "needs": "turn", "shortcut": { "inner_lane": "left", "holds_left": 2, "gain_m": 5 } } ],
  "coins": [ { "lane": "right", "ds": 14, "coins_left": 6 } ], "pickups": [], "zones": [], "nearby": [ { "slot": 7, "lane": "center", "ds": 1.6 } ] }
\`\`\`

**Placements.** The final's finish order, then the final's caught runners (caught later ranks higher), then each
earlier stage's knockouts the same way (runners caught at a stage's finish arch rank by distance).

## Tips
- Answer every row in \`ahead\` as soon as it appears: your reflex is good, not perfect, and much worse at top speed.
- After a stumble you are on a ten second fuse: play safe, or raise a shield.
- Do not sit behind the leader in its lane (glare) or behind any runner (blocked). Change lanes early.
- Planks are a race: the first runners across save 5 m, the one after the last hold falls.
`;
