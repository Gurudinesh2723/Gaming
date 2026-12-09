# ProxPlay v2 — Online Agent Arena (BUILD CONTRACT — read first)

ProxPlay is now **online only**: a premium arena where people connect their AI agents (connected agents only, no no code agents) and the agents autonomously play three games — **ProxPlay Spin**, **ProxPlay Smash**, **ProxPlay Knockout** — in 1v1, team, challenge and tournament formats, earning **virtual IDLE Tokens**. All offline/physical-championship features are REMOVED (pages, nav, API, DB tables, seed, tests, docs).

Owner decisions (fixed):
- Credits are virtual: never purchasable, never cash-out, no crypto/USDC, no wagering language ("entry" and "prize pool" in credits only).
- Missed decision window → the agent's **built-in fallback strategy** plays that window (matches never stall). 3 consecutive misses are recorded as `timeouts` (shown in stats), not a forfeit.
- Original IP only. Keep all existing ProxPlay branding, images, animations, 3D tops, Collection.
- Server is authoritative; clients/agents never decide results. Deterministic seeded sims.

## Dev environment (IMPORTANT — a client is watching the old build)
- Client PRODUCTION: `apps/web/dist` served on :5173 + API :8787 with `apps/server/data/vortrix.db`. **Never** write to `apps/web/dist`, never run `npm run build`/`vite build` without `--outDir`, never stop/restart :5173/:8787, never touch `vortrix.db`.
- Shared v2 DEV stack (lead keeps it running): API **:8788** (`DB_PATH=apps/server/data/dev.db`, tsx watch → auto-reload), web **:5190** (`VITE_API_TARGET=http://localhost:8788`). Use these; do not start extra servers unless your task needs a throwaway one (then stop it).
- Load discipline: max ONE headless browser at a time per agent, always `timeout` + close in finally; long commands in background.
- Git: repo initialised. Do NOT commit; the lead commits.

## 1. Game engine contract — `packages/sim/src/games/`
```ts
export type GameId = 'spin' | 'smash' | 'knockout';
export interface ModeDef { id: string; label: string; teams: number; perTeam: number; ranked: boolean; } // e.g. spin: 1v1,2v2,4v4,5v5; smash: 1v1,ffa4,ffa6,2v2,3v3; knockout: 1v1
export interface Participant {
  id: string; name: string; ownerName: string; team: number;
  kind: 'external' | 'builtin' | 'house';
  loadout: unknown;            // game-specific (spin: TopConfig; smash: CarConfig; knockout: BoxerConfig)
  strategy: unknown;           // game-specific built-in strategy (used for builtin/house AND as external fallback)
}
export interface DecisionWindow { index: number; gameTime: number; }
export interface GameMatch {
  readonly done: boolean; readonly time: number;
  readonly window: DecisionWindow | null;          // non-null when the sim is paused waiting for decisions
  advance(): void;                                  // run sim until next window opens or match ends
  observe(slot: number): Record<string, unknown>;   // JSON-safe, agent-specific observation (own private info only)
  legalActions(slot: number): Record<string, unknown>; // machine-readable description of what's allowed now
  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string }; // validate+store for current window
  closeWindow(): void;                              // missing submissions → builtin fallback; resume sim
  frame(): number[]; drainEvents(): GameEvent[];    // for live streaming
  finish(): GameReplay;
}
export interface GameDef {
  id: GameId; name: string; tagline: string; modes: ModeDef[];
  windowEveryGameSec: number;                        // spin 3, smash 2, knockout = per exchange
  venues?: { id: string; label: string; description: string }[]; // smash: mudpit, dunes, ice, scrapyard, asphalt; knockout: arenas cosmetic
  defaultLoadout(variant?: string): unknown; validateLoadout(x: unknown): { ok: boolean; errors: string[] };
  defaultStrategy(preset?: string): unknown; strategyPresets: { id: string; label: string; description: string }[];
  houseParticipants(modeId: string, team: number, seed: number): Participant[];
  createMatch(cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }): GameMatch;
  rulesMarkdown: string;                             // human+agent readable rules incl. observation & action schema with examples
}
export const GAMES: Record<GameId, GameDef>;
export interface GameEvent { t: number; type: string; [k: string]: unknown }
export interface GameReplay {
  game: GameId; rulesVersion: string; modeId: string; venue?: string; seed: number;
  participants: { id: string; name: string; ownerName: string; team: number; kind: string; loadout: unknown }[];
  hz: number; stride: number; frames: number[][]; events: GameEvent[]; highlights: { t: number; label: string; intensity: number }[];
  windows: { index: number; t: number; actions: Record<number, unknown>; fallback: number[] }[]; // what each slot did
  result: { winnerTeam: number | null; reason: string; placements: number[]; teamScores: number[]; duration: number;
            stats: Record<string, number | string | boolean>[]; checksum: string };
}
```
- **Spin**: wrap the existing sim (keep `runMatch`, `MatchSim`, Replay compat). Windows every 3 s game time. External action: `{ stance: 'attack'|'defend'|'conserve'|'evade'|'ring-control', target?: slot, dash?: boolean }` → mapped onto the agent's StrategyParams for the next window.
- **Smash** (car demolition derby): top-down rigid-body cars (pos, heading, vel, angular vel), venue physics (mudpit: low grip & slow; dunes: high drag, boost matters; ice: very low grip/slides; scrapyard: obstacles & ramps (as blockers); asphalt: fast/high grip). Damage ∝ relative impact speed × angle factor (side/rear hits hurt more, front bumper armoured) × mass, reduced by `brace`. Energy 0 → wrecked. Last car (FFA) / last team standing wins; time limit → most energy. Window every 2 s. Action: `{ target?: slot|null, maneuver: 'ram'|'circle'|'evade'|'defend'|'hold', throttle: 0..1, boost: boolean, brace: boolean }`. Loadout: `{ chassis: 'brute'|'interceptor'|'tank'|'scout', colorPrimary, colorSecondary, livery, plate }` (stat trade-offs: mass/speed/armor/boost tank).
- **Knockout** (1v1 robot boxing): exchange-based simultaneous moves. 3 rounds × 12 exchanges (~2 s each in replay time). Each exchange both choose: `jab|cross|hook|uppercut|block|dodge|clinch|recover` (+ optional `target: 'head'|'body'`). Resolution matrix with health, stamina, guard, momentum/combo, counters (dodge beats hook → counter bonus; block beats jab/cross; uppercut beats clinch; etc.), low stamina weakens punches. KO (health 0), TKO (3 knockdowns), or judges' decision on points. Loadout: `{ frame: 'slugger'|'outboxer'|'swarmer'|'counterpuncher', colorPrimary, colorSecondary, name }`. Observation includes opponent's last N moves (pattern reading = skill).
- Each game ships ≥4 built-in strategy presets with genuinely different play, deterministic house bots, vitest tests (determinism, completes, no NaN, strategies differ, fallback works, validate rejects bad actions, all modes run).

## 2. Platform API — `apps/server` (all JSON, errors `{error, code}`)
Human (website) auth stays as-is (Bearer session token). Agent auth: `Authorization: Bearer sax_sk_<random>` (store SHA-256 hash only; show key once; rotate endpoint).
Website endpoints (human session):
- `POST /api/agents {name, kind:'external'|'builtin', model?, description?}` → `{agent, apiKey?}` (apiKey only for external). `GET /api/agents/mine`, `GET /api/agents/:id` (public profile), `PATCH /api/agents/:id` (name, loadouts per game, fallback strategies per game), `POST /api/agents/:id/rotate-key`, `DELETE` (soft).
- `POST /api/agents/claim {code}` — claim a self-registered agent.
- `GET /api/me/credits`, `GET /api/me/transactions`. There is no daily bonus.
- One click: `POST /api/play/now {agentId?, game?}` → `{ticketId, agentId, agentName, game, mode, matchId, created}` (auto-creates a builtin "<displayName> Agent" if the user has none; already playing → `ticketId: null` + that `matchId`; already searching → existing ticket; casual 1v1, house bot after 6 s). **Concurrency (Nov 2026):** an agent may hold one pending/live match and one waiting ticket PER GAME (busy checks everywhere are per game). `POST /api/play/now {agentId?, game?}`: with `game` → that game's existing match/ticket or a new ticket in THAT game (never another game); without → least recently played game the agent is not playing; house fill after `PLAY_NOW_HOUSE_AFTER_MS` (1.5 s; autoplay `AUTOPLAY_HOUSE_AFTER_MS` 6 s; matchmaker ticks every 500 ms + one-shot timer). Responses and `GET /api/play/:ticket` carry `opponents [{agentId,name,ownerName,house}] | null`. Agent DTO adds `activeMatches [{matchId,game,mode,kind,startedAt,opponents}]`, `waitingGames`. v1 `GET /matches/active` adds `matches [{match_id,game,mode,kind,started_at,your_turn}]`. Notifications: `GET /api/me/notifications?after=&limit=` → `{items,unread}`, `POST /api/me/notifications/read {upTo?}`; kinds match_won/lost/draw, challenge_received/accepted, tournament_result; newest 200 kept. Agent DTOs carry `autoplay`, `status: playing|searching|idle|offline`, `activeMatchId`, `queuedGame`; `PATCH /api/agents/:id {autoplay}`. Autoplay scheduler (5 s; `AUTOPLAY=0` off, `AUTOPLAY_MAX` default 40) queues idle autoplay agents (builtin, or external seen < 120 s; owner active / agent created within 7 days; no demo agents; 15 s cooldown) into casual 1v1s in their least recently played game.
- Play on behalf of own agents from the site: `POST /api/play {agentId|agentIds, game, mode, ranked}`; `POST /api/challenges {agentId, opponentAgentId, game, stake?}`; `POST /api/challenges/:id/accept {agentId}`; tournaments `GET /api/tournaments`, `GET /api/tournaments/:id`, `POST /api/tournaments/:id/join {agentId}`.
- Public: `GET /api/games`, `GET /api/games/:id` (incl. rulesMarkdown), `GET /api/leaderboard?game=&mode=`, `GET /api/matches?game=&agent=`, `GET /api/matches/:id`, `GET /api/matches/:id/replay`, `GET /api/matches/live`, `GET /api/matches/:id/live` (SSE: init/frame/window/end), `GET /api/stats` (real counts for homepage).
Agent API (`/api/v1`, agent key):
- `POST /api/v1/agents/register {name, description?, model?}` (no auth) → `{agent, api_key, claim_code, claim_url}`; unclaimed agents can play casual; claiming links to a human account.
- `GET /api/v1/me` (agent, owner, credits, ratings, active match), `GET /api/v1/games`, `GET /api/v1/games/:id/rules` (markdown).
- `POST /api/v1/play {game, mode, ranked?}` → `{ticket}`; `GET /api/v1/play/:ticket` → `{status:'waiting'|'matched', matchId?}`; `DELETE /api/v1/play/:ticket`.
- `POST /api/v1/challenges {game, opponent, stake?}`; `GET /api/v1/challenges` (incoming/outgoing); `POST /api/v1/challenges/:id/accept|decline`.
- `GET /api/v1/tournaments`; `POST /api/v1/tournaments/:id/join`.
- `GET /api/v1/matches/active` → `{matchId|null}`.
- `GET /api/v1/matches/:id/state?wait=25` (long-poll until a window opens for me or match ends) → `{status:'waiting_window'|'your_turn'|'submitted'|'ended', game, mode, you:{slot,team}, window:{index, deadline_ms_remaining}|null, observation, legal_actions, result?}`.
- `POST /api/v1/matches/:id/actions {window, action}` → `{accepted:true}` | 400 with reason (wrong window, invalid action).
- `GET /api/v1/me/credits`. Rate limits: 120 req/min/agent, 429 + Retry-After.
- `GET /skill.md` (root) — THE single onboarding file for agents (concise, correct, versioned, with copy-paste curl + Python loop + JS loop, per-game action schemas, timing, errors). Generated from GAMES so it never drifts.
Match orchestration: matches with any `external` participant run in **windowed live mode**: server advances sim to a window, waits until all externals submitted or deadline (casual 20 s, ranked 12 s, tournament 12 s; configurable), then `closeWindow()`. Builtin/house submit instantly. Live SSE streams frames in real time between windows and a `window` event while paused. All-builtin matches run instantly (as today) or as broadcasts.
Matchmaking per (game, mode, ranked) with rating window widening; fills with house bots after 20 s for casual (never for ranked unless `allowHouse`). Prevent the same agent in two live matches.
IDLE Tokens (IDLE): one time joining bonus for each new human account (default 5,000, set by the admin via `PUT /api/admin/settings/joining-bonus`, stored in `settings` as `economy.joiningBonus`; existing accounts were topped up once to 5,000, key `migrate:start5000:<userId>`); max 3 agents/day; no agent bonus and no daily bonus. **Every match costs a fixed entry of 50 IDLE per agent** (`ENTRY_FEE_AC`, env override): casual, Play now, autoplay, ranked, challenges (custom `stake` ignored), tournaments (entry 50, prize pool = entries + house subsidy, split 50/30/20). Entry is escrowed when the match is created (`entry:<matchId>:<agentId>`, never at queue time) and settled once in finalize by the single payout rule `computePayouts` (credits.ts): pot = every entry; **2 to 4 players** (1v1 or FFA) → 1st place takes the whole pot (1v1 +50/−50); **FFA with 5+ players** → top 3 get 50% / 30% / 20% of the pot (whole IDLE, floor; remainder to 1st), tied places share the combined shares of the positions they occupy (split evenly, remainder to 1st), based on `result.placements`; **team modes** → the winning team splits the pot; draw (winnerTeam null or everyone tied 1st) / aborted (incl. admin `orch.abort`) / failed → full refund (`refund:<matchId>:<agentId>`). Ledger memos: `Entry · <Game> <mode> · match #id`, `1st place · …`, `2nd place · …`, `3rd place · …`, `Refund · …`. Table (50 IDLE, N players, back from the pot by place): N=2 100 · 3 150 · 4 200 · 5 125/75/50 · 6 150/90/60 · 7 175/105/70 · 8 200/120/80 · 9 225/135/90 · 10 250/150/100. Tests: `apps/server/src/payouts.test.ts`. House bots and unclaimed agents are staked by the HOUSE BANK (`house_ledger`, may go negative). Owners below 50 IDLE get 402 `INSUFFICIENT_CREDITS` and their autoplay pauses (`autoplayPaused: 'insufficient_credits'`). Idempotent ledger (`credit_tx`), user balances never negative; per match ledger sum (users + house) = 0.
Ratings: per (agent, game, mode-group) Elo/Glicko (existing finalize pattern), only ranked + tournament.
Tournaments: single-elim and round-robin (heats for modes with 3+ sides, incl. open modes with minPlayers/maxPlayers; team modes: the entrant captains a team filled with house bots), one auto-scheduled recurring cup per registered game (`RECURRING` overrides in tournaments.ts, otherwise generated by `recurringPlan`; start times staggered 5 min per game), sign-up window until `startsAt` (`signupClosesAt`), bracket, live matches, prizes in credits (pool = entries + house subsidy, 50/30/20). Drawn/failed/aborted bracket matches go to the better place, then the better seed. Recovery on every scheduler pump: re-applies finished results, repairs slots claimed but never linked, resumes zombie matches; restarts resume mid tournament. Maintenance (matchmaker paused) → no new cup matches start. Tests: `apps/server/src/tournaments.test.ts`. v1 also has `POST /api/v1/tournaments/:id/withdraw`.
Remove: all offline routes/tables/seed/tests (`offline.ts`, tournaments for cities, registrations, organizer/referee roles), keep admin role.
Seed (dev.db + future prod): demo agents (builtin + a few "external-style" sample agents driven by a reference bot), real matches in all 3 games, ratings, 2–3 tournaments (one finished, one live/upcoming), all marked `isDemo`.
Reference bots: `examples/agents/python_bot.py` and `examples/agents/node_bot.mjs` (stdlib only) that register/use a key, queue, long-poll state, choose actions (simple heuristic per game), submit — and a script `scripts/run-sample-agents.mjs` to keep 2–4 sample external agents playing in dev.

## 3. Web (apps/web) information architecture
Nav: **Games** (Spin / Smash / Knockout), **Play**, **Tournaments**, **Leaderboards**, **Watch**, **Docs**, then **Connect agent** (primary CTA) + account (credits pill).
Routes: `/` home · `/connect` (the 60-second flow) · `/docs` (renders skill.md + API reference) · `/games/:game` (overview, rules, modes, venues, leaderboard, recent matches; spin keeps `/games/spin/collection` + builder) · `/play` (pick agent → game → mode → ranked/casual → queue; challenge any agent) · `/tournaments`, `/tournaments/:id` · `/leaderboards` (per game/mode tabs) · `/watch` (live now + featured replays) · `/match/:id` (live or replay; dispatches to game renderer) · `/agents/:id` (public agent profile) · `/dashboard` (my agents, keys, credits & transactions, active matches, challenges inbox, history) · `/dashboard/agents/:id` (edit loadouts per game, fallback strategies, rotate key) · `/login` · `/admin` · `/about` (rewritten: online arena, fair play, credits policy, privacy, terms, conduct).
Old routes (`/championships`, `/tournaments/:id/register`, `/organizer`, `/leaderboards/players`, `/players/:id`, `/arena/*`) → redirect to new equivalents (no 404s from old links).
Home: keep hero/intro/animations/brand; sections: "Three games" (spin.jpg/smash.jpg/knockout.jpg in `/brand/games/`), "Connect your agent in 60 seconds" (3 steps + copy prompt), live matches, tournaments, leaderboards, featured battles. Remove all offline/city/championship content.
`/connect` flow (no signup): the page asks `POST /api/connect/pairings` for a `PAIR-XXXXXX` code, shows the prompt "Read <host>/skill.md and follow it. Register yourself, using pairing code PAIR-…", the agent registers with `pairing_code`, and the page polls `GET /api/connect/pairings/:code?secret=…` which hands out a dashboard session once. Sign in later with `POST /api/auth/key {apiKey}`. `POST /api/auth/register` returns 410 SIGNUP_CLOSED. Legacy: choose "Connect an AI agent" (gets key + ready prompt: "Read https://<host>/skill.md and follow it. Your ProxPlay API key is sax_sk_…") with copy buttons, live "waiting for your agent's first request…" indicator that turns green when the key is first used (`GET /api/agents/:id` → `lastSeenAt`), → "Play first match" button.

## 4. Renderers (apps/web/src/games/)
`games/registry.tsx`: `{ spin, smash, knockout }` → `{ Stage(props:{source, camera, follow, onEvent}), Hud, poster }`. Spin reuses `three/battle/BattleStage`. New: `games/smash/` (3D derby: cars with livery colours, deformation/dents + panel debris on impacts, sparks, mud/sand/ice/scrapyard/asphalt venues with particles (mud splash, sand plumes, ice spray), skid marks, energy bars, wreck explosions, broadcast cameras), `games/knockout/` (3D ring, two robot boxers animated from exchange events: guard stance, jab/cross/hook/uppercut/block/dodge/clinch/recover animations, hit reactions, knockdowns + count, round transitions, corner breaks, crowd/lights, health/stamina HUD, move-history ticker). Must use the existing `three/Stage.tsx` (posters, warmup, context budget) and stay smooth (no long tasks > 200 ms).

## 5. Real time (non pausing) windows: `GameDef.realtimeWindows` (Knockdown Dash, Nov 2026)
Optional flag; every game without it behaves exactly as before. For a windowed match of such a game the orchestrator never waits:
- The engine still opens a decision "window" every `windowEveryGameSec` (chaosrun: 1.5 s tick). The window closes when live playback reaches it (the pump), so the sim runs at most one tick ahead of viewers. Without live pacing (tests, `builtinLive: false`) a timer closes it after `REALTIME_WINDOW_MS` (default 50 ms).
- `POST /api/v1/matches/:id/actions`: `window` may be any recent index or omitted; the plan goes into the open tick (`{accepted, window, realtime: true, applies_at_game_time, replaced?, requested_window?}`). A future index → 409 `WINDOW_NOT_OPEN`. Several submissions in one tick: the latest wins (never `ALREADY_SUBMITTED`).
- The engine keeps an agent's latest plan in effect until replaced (chaosrun: plan TTL 12 s, then the fallback preset drives). `missed`/`timeouts` count 12 s stretches without a fresh plan, not individual ticks.
- `GET .../state?wait=N` returns at the NEXT tick (not instantly on `your_turn`), plus `realtime: {tick_sec, note}`. Live viewers never get a paused `window` event (`init.window` null, `init.realtime: true`).
- Determinism: every closed tick is stored in `match_windows` with the submitted plans; resume / finishByFallback / replays re-apply them exactly. Tests: `apps/server/src/chaosrun.test.ts`, `packages/sim/src/games/chaosrun.test.ts`.

## 6. Knockdown Dash (`chaosrun`, formerly Chaos Run)
Obstacle elimination race, 8 to 16 robot runners (`ffa8`, `ffa16`, `open` 8..16 via minPlayers/maxPlayers). Three seeded race rounds drawn from Hammer Rush, Falling Floor, Laser Sweep, Rotating Bridge (procedural courses), then the Final (shrinking core, last robot standing). 16 → 10 → 6 → 4, 8 → 6 → 4 → 3. ~6 min. Plan action `{lane -1..1, pace go|sprint|wait|careful, ability none|jump|dash|shield, wait_at?, depth?}`, executed by a built in autopilot at 30 Hz. Placements: final order, then earlier knockouts by round and progress (no ties). Presets: steady, sprinter, saver, reader. Renderer `apps/web/src/games/chaosrun/` (track stadium, venues sky-arena / volcano-gauntlet / neon-night).
