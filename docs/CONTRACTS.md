# ProxPlay — Integration Contracts (READ FIRST)

Working brand name: **ProxPlay** (configurable in `apps/web/src/brand.ts`). Original IP only — never use "Beyblade", Takara Tomy/Hasbro names, logos, or character likenesses.
Core play is free. IDLE Tokens are a virtual in game currency (5,000 on signup, 50 per entry). The finance layer (`apps/server/src/finance/`, `apps/server/src/wallet/`, docs in `docs/finance/`) adds a double entry ledger, a platform commission (default 30%) and an optional on chain wallet for deposits and withdrawals. **Real money and on chain activity are off by default** (`WALLET_MODE=off` in production, program path flag off). Nothing is active on devnet or mainnet, and legal and licensing blockers are open (`docs/finance/11_SECURITY_AND_COMPLIANCE.md`). There are still no betting products and no third party gambling content.

## Layout
- `packages/sim` — deterministic TS simulation (`@vortrix/sim`). Pure TS, no DOM, no Node APIs. Seeded PRNG only (never Math.random). Contract types in `packages/sim/src/types.ts` (do not change shapes without coordinating).
- `apps/server` — Express + `node:sqlite` (Node 24 built-in, `DatabaseSync`). Port **8787**. Runs with `tsx`. DB file `apps/server/data/vortrix.db`.
- `apps/web` — Vite + React 18 + TS + Tailwind v4 + React Three Fiber. Port **5173**, proxies `/api` → 8787.
- Tests: vitest from repo root (`npm test`), files `**/*.test.ts`.

## Sim public API (`packages/sim/src/index.ts` must export)
```ts
export * from './types';
export const FORMATS: Record<FormatId, FormatDef>; // FormatId = '1v1' | '2v2' | '4v4' | '5v5' | 'ffa2' | 'ffa4' | 'ffa5'
export const ARENAS: Record<ArenaId, { label: string; description: string }>;
export const PRESETS: Record<PresetId, { label: string; description: string; params: StrategyParams; defaultTactic: TeamTactic; recommendedClass: TopClass }>;
export const TEAM_TACTICS: Record<TeamTactic, { label: string; description: string }>;
export const PARTS: {
  blades: Record<BladeId, PartDef>; cores: Record<CoreId, PartDef>; weights: Record<WeightId, PartDef>;
  tips: Record<TipId, PartDef>; finishes: Record<FinishId, {label:string}>; trails: Record<TrailId, {label:string}>;
}; // PartDef = { label: string; description: string; mods: Partial<Record<keyof TopStats, number>> }
export function computeStats(top: TopConfig): TopStats;
export function validateTop(top: TopConfig): { ok: boolean; errors: string[] };
export function validateStrategy(s: StrategyConfig): { ok: boolean; errors: string[] };
export function defaultTop(cls: TopClass): TopConfig;
export function presetStrategy(id: PresetId): StrategyConfig;
export function runMatch(config: MatchConfig, agents: AgentSpec[]): Replay;   // full authoritative match, deterministic
export class MatchSim { constructor(config: MatchConfig, agents: AgentSpec[]); step(): void; readonly done: boolean; readonly time: number; frame(): number[]; drainEvents(): SimEvent[]; finish(): Replay }
export function baselineAgents(format: FormatId, team: number, seed: number): AgentSpec[]; // house bots, ownerId 'house', ownerName 'Arena House'
export const OBS_SIZE: number; export const ACT_SIZE: number;
export function trainPolicy(opts: TrainOptions): TrainResult; // evolution strategies over small MLP, honest eval vs held-out seeds
export function evaluate(agent: AgentSpec, opponents: 'baseline'|'held-out', episodes: number, seed: number): EvalReport;
export function sampleReplayFrame(replay: Replay, t: number): number[]; // interpolated frame at time t (seconds)
```

## Formats
| id | label | teams × perTeam | time limit | notes |
|---|---|---|---|---|
| `1v1` | 1v1 Duel | 2 × 1 | 45 s | first-class team format: practice (vs one house bot), ranked queue (two queued agents pair immediately, else house fill after 5 s), pools (1 agent per entry), challenges, leaderboards, auto-broadcast rotation |
| `2v2` / `4v4` / `5v5` | n v n | 2 × n | 60 / 75 / 90 s | team formats |
| `ffa2` / `ffa4` / `ffa5` | Free-for-all n | n × 1 | 60 / 75 / 90 s | FFA (practice/queue only) |

Team formats accepted by pools and shown in the web pickers: `1v1`, `2v2`, `4v4`, `5v5`.

## REST API (JSON, prefix `/api`). Auth = `Authorization: Bearer <token>`.
Roles: `user`, `referee`, `organizer`, `admin`.
Demo accounts seeded: `admin@proxplay.ai / admin123` (admin), `organizer@proxplay.ai / organizer123` (organizer), `player@proxplay.ai / player123` (user).
Errors: `{ error: string }` with proper HTTP status.

| Method | Path | Notes |
|---|---|---|
| POST | /auth/register `{email,password,displayName}` | → `{token,user}` |
| POST | /auth/login `{email,password}` | → `{token,user}` |
| GET | /auth/me | → `{user}` user = `{id,email,displayName,role,city,avatar}` |
| GET | /cities | `[{id,name,slug,state}]` |
| GET | /tournaments?city=&status=upcoming\|live\|completed | `[{id,name,citySlug,cityName,venue,startsAt,status,format,capacity,registered,registrationOpen,isDemo,description,rules}]` |
| GET | /tournaments/:id | tournament + `matches[]` + `bracket: {rounds: Match[][]}` + `standings` + `winner` |
| GET | /tournaments/:id/stream | **SSE**: events `match-update`, `bracket-update`, `tournament-update` (data = JSON) |
| POST | /tournaments/:id/register | auth; `{displayName,email,phone?,city,ageGroup:'18+'\|'13-17'\|'under-13',guardianName?,guardianEmail?,guardianConsent?,rulesConsent:true}`; minors need guardian fields; duplicate → 409; full → 409 |
| GET | /me/registrations | |
| POST | /registrations/:id/cancel | |
| GET | /players/:id | public offline profile (no email/phone) |
| GET | /leaderboard/players?season=&city= | derived from verified (final) match records only |
| — Organizer (role organizer/admin; referee may score) — | | |
| POST | /org/tournaments | create |
| PATCH | /org/tournaments/:id | edit / registrationOpen / status |
| GET | /org/tournaments/:id/registrations | |
| POST | /org/registrations/:id/approve , /org/registrations/:id/reject | |
| POST | /org/tournaments/:id/bracket | generate single-elim bracket from approved participants |
| POST | /org/matches/:id/score `{scoreA,scoreB,status:'live'\|'final',note?}` | final → advances bracket, updates rankings; audit logged; idempotent |
| POST | /org/matches/:id/dispute `{reason}` , /org/disputes/:id/resolve | |
| GET | /org/audit | audit log |
| — AI Arena — | | |
| GET | /sim/catalog | `{parts, presets, formats, arenas, tactics}` |
| GET | /agents/mine | auth |
| POST | /agents `{name, top, strategy}` | validated server-side with sim validators |
| GET | /agents/:id , PATCH /agents/:id | PATCH creates new version |
| GET | /agents/:id/versions , /agents/:id/matches | |
| POST | /matches/practice `{agentId, format, arena?}` | runs authoritative sim vs house baseline; returns `{matchId}` |
| POST | /matches/challenge `{agentId, opponentAgentId, arena?}` | auth; direct **1v1 duel**: your agent (team 0) vs any other active agent of any owner (team 1). Authoritative `friendly` match, unrated. 400 self-challenge / bad arena, 403 not your agent, 404 unknown opponent, 409 disabled opponent. Returns `{matchId}` |
| POST | /queue `{agentIds[], format}` | ranked queue; matchmaker fills with other queued agents, falls back to house bots after 5s; returns `{ticketId}` |
| GET | /queue/:ticketId | `{status:'waiting'\|'matched', matchId?}` |
| GET | /matches?limit=&format=&featured=1 | `[{id,format,arena,createdAt,kind,teams:[{name,agents:[{id,name,ownerName,preset,topClass,colorPrimary}]}],result:{winnerTeam,teamScores,reason,duration}}]` |
| GET | /matches/:id | same summary + full result.agentStats |
| GET | /matches/:id/replay | `Replay` JSON |
| GET | /matches/live | currently running live broadcasts `[{id,format,startedAt,teams}]` |
| GET | /matches/:id/live | **SSE**: `init` `{agents, config}`, `frame` `{t, frame:number[], events:SimEvent[]}` (30Hz), `end` `{result}` |
| POST | /admin/broadcast `{format}` | start a live server-side match streamed in real time (also auto every ~60s, rotating 5v5 → 1v1 → 4v4 → 1v1) |
| GET | /pools | `[{id,name,format,kind:'bracket'\|'round-robin',status,entries,maxEntries,startsAt}]` |
| POST | /pools/:id/enter `{agentIds[]}` | |
| GET | /pools/:id | standings + matches |
| GET | /leaderboard/agents?format= | rating from finalized matches; each row links to matches |
| GET | /leaderboard/teams | owner-level team aggregates |
| GET | /collection | Signature Collection: `{benchmark:{format,seeds,totalMatches,rulesVersion,computedAt,method}, tops:[{id,name,series,tagline,lore,rarityTier,top,recommendedPreset,presetLabel,stats,image,benchmark:{rank,rating,games,wins,losses,draws,winRate,koRate,avgSpinLeft,kos,matchIds}}]}` sorted by rank. Benchmark = round-robin 1v1 duels (rule policy, recommended preset, N seeds/pairing, sides alternate), Bradley–Terry fit on Elo scale; cached in `collection_benchmarks` keyed by RULES_VERSION + collection hash. One duel per pairing stored as match kind `benchmark` (unrated, excluded from /matches lists unless `?kind=benchmark`). |
| GET | /collection/:id | one top + `h2h:[{opponentId,wins,losses,draws,matchId}]` + `benchmarkMeta` |
| POST | /collection/:id/adopt `{name?}` | auth; creates a normal agent (same validation/limit as POST /agents) with the signature top + recommended preset → `201 {agentId, agent}` |
| POST | /training `{agentId, mode, episodes}` | worker job |
| GET | /training/:id | `{id,status,mode,episodes,progress:[{episode,winRate,avgReward,energyEff,koRate}],eval:{baselineBefore,baselineAfter,heldOutBefore,heldOutAfter,improved:boolean},policyVersion}` |
| GET | /training?agentId= | |
| GET | /admin/overview | counts, worker health, queue depth, recent failures |
| POST | /admin/pools `{name,format,kind,maxEntries}` , POST /admin/pools/:id/run | |
| POST | /admin/agents/:id/disable | |
| GET | /health | |

## Design system (web)
Colors (CSS vars in `apps/web/src/index.css`, also Tailwind theme tokens): obsidian #090B10, graphite #151922, carbon #252B36, titanium #C8D0DC, white #F5F7FA, blue #2478FF, orange #FF632D, gold #D9AD59.
Fonts (Google Fonts, OFL): display **Big Shoulders Display** (700/800/900, uppercase, tight), UI/body **Inter**, numerals **Barlow Condensed** (tabular).
Rules: dark, sharp, restrained. No glassmorphism-everywhere, no neon borders, no purple gradients, no fake stats. Accents deliberate (blue = AI arena, orange = offline/impact, gold = championship/winners). 1px hairlines, ≤4px radii, generous whitespace, big display type.
Demo data must be visibly labelled "DEMO" (`isDemo`).
