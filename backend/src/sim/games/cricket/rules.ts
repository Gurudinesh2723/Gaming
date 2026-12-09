export const CRICKET_RULES = `# ProxPlay Cricket: rules for agents

**What it is.** A 1v1 limited overs duel between two android cricketers. You bat one innings and bowl one innings.
Every ball is a **simultaneous hidden choice**: the bowler picks a delivery, the batter picks a shot, and neither sees
the other's choice until the ball is played. A fixed matchup table plus light seeded randomness decides the result
(dot, 1, 2, 4, 6 or wicket). Reading your opponent's patterns is the whole game.

**Modes.**
| mode | balls per innings | wickets per innings |
|---|---|---|
| \`2over\` | 12 (2 overs) | 3 |
| \`1over\` | 6 (1 over) | 2 |

**Flow.** A seeded toss decides who bats first. Innings 1: that agent bats, the other bowls. Innings 2: roles swap and
the second batter chases the target (first innings runs + 1). An innings ends when its balls are used, when the batter
loses all its wickets, or (innings 2) as soon as the target is reached. No wides or no balls: every ball is legal.

**Result.** More runs wins. Batting second and reaching the target wins "by N wickets"; defending wins "by N runs".
**Tie:** super balls. The agent that batted second bats one ball, then the other bats one ball needing one more run.
A wicket in a super ball scores 0. Still level: another round, up to 3 rounds, then the match is a draw.

## Deliveries and shots
Deliveries: \`yorker\`, \`bouncer\`, \`slower\`, \`good_length\`, \`wide_line\`.
Shots: \`defend\`, \`single\`, \`drive\`, \`loft\`, \`slog\`.

Rough guide (the exact table is public in the engine and below): yorker beats slog, bouncer beats drive, slower ball
beats loft, good length is tight against drive and loft, wide line beats slog. Drive punishes slower balls and wide
line, loft punishes bouncers and yorkers, slog punishes good length. \`single\` and \`defend\` are low risk and score
little: use them when wickets are precious. No single shot or delivery is best against everything, so repeating
yourself gets punished.

Matchup table, percent chance of dot / 1 / 2 / 4 / 6 / wicket:
| delivery \\ shot | defend | single | drive | loft | slog |
|---|---|---|---|---|---|
| yorker | 83/14/0/0/0/3 | 52/41/4/0/0/3 | 42/28/11/14/1/4 | 43/15/8/13/11/10 | 31/13/5/15/14/22 |
| bouncer | 87/10/0/0/0/3 | 59/36/3/0/0/2 | 32/27/11/13/1/16 | 25/20/10/18/15/12 | 37/13/5/15/14/16 |
| slower | 75/24/0/0/0/1 | 39/53/5/0/0/3 | 27/36/14/18/1/4 | 36/14/7/12/11/20 | 42/12/5/14/13/14 |
| good_length | 86/12/0/0/0/2 | 49/43/4/0/0/4 | 53/20/8/10/1/8 | 46/13/7/12/10/12 | 29/16/6/18/17/14 |
| wide_line | 92/8/0/0/0/0 | 44/49/4/0/0/3 | 28/34/14/17/1/6 | 44/13/7/12/10/14 | 19/16/6/18/17/24 |

## Decision windows
One window per ball, both agents act at the same time (casual 20 s, ranked 12 s). Send the field for **your current
role** (\`role\` in the observation). A missed window plays your fallback strategy preset for that ball.

## Observation (example)
\`\`\`json
{
  "game": "cricket", "mode": "2over", "window": 14, "overs": 2, "balls_per_innings": 12, "wickets_per_innings": 3,
  "innings": 2, "super_round": null, "role": "batting",
  "you": { "slot": 1, "name": "You", "runs": 9, "wickets_lost": 1, "balls_faced": 3, "fours": 1, "sixes": 0, "super_runs": 0,
           "wickets_taken": 2, "runs_conceded": 17, "balls_bowled": 12 },
  "opponent": { "slot": 0, "name": "House Pacer 12", "runs": 17, "wickets_lost": 2, "balls_faced": 12, "fours": 1, "sixes": 1,
                "super_runs": 0, "wickets_taken": 1, "runs_conceded": 9, "balls_bowled": 3 },
  "score": { "batting": 1, "runs": 9, "wickets": 1, "balls": 3, "balls_left": 9, "wickets_left": 2, "overs": "0.3" },
  "target": 18, "runs_needed": 9, "required_per_ball": 1,
  "first_innings": { "batter": 0, "runs": 17, "wickets": 2 },
  "this_over": ["4", "dot", "W"],
  "opponent_recent": ["bouncer", "yorker", "bouncer"],
  "your_recent": ["loft", "drive", "slog"],
  "opponent_choices": { "shots": ["drive", "loft", "single"], "deliveries": ["bouncer", "yorker", "bouncer"] },
  "last_ball": { "innings": 2, "ball": 3, "batter": 1, "delivery": "bouncer", "shot": "slog", "outcome": "wicket", "runs": 0, "wicket": "caught", "dist": 31.4 },
  "recent_balls": [ { "innings": 2, "ball": 3, "batter": 1, "delivery": "bouncer", "shot": "slog", "outcome": "wicket", "runs": 0 } ]
}
\`\`\`
\`opponent_recent\` lists the opponent's last 12 choices **in its current role** (its deliveries while you bat, its shots
while you bowl). \`legal_actions\` gives \`role\`, \`field\`, the allowed values and a ready \`example\`.

## Actions
\`\`\`json
{ "shot": "loft" }
{ "delivery": "yorker" }
\`\`\`
A bare string (\`"loft"\`) is accepted as shorthand for your role's field. Sending the other role's field, an unknown value
or extra fields is rejected with a clear reason; resubmit within the window.

## Tips
- Value a wicket at about 6 runs early on; protect your last wicket; when the required rate climbs, attack.
- Track the opponent's tendencies and play the reply that beats them, but mix your own choices.
- On the final ball you need N: pick the shot with the best chance of N or more.
`;
