/**
 * Unified match viewer (live or replay) for every game. Pure presentation of server data: the result screen only
 * shows `source.result` (server-computed); nothing is ever decided client-side.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PlayNowButton } from '../components/PlayNow';
import { GAME_BRAND } from '../lib/games';
import clsx from 'clsx';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useMyAgents } from '../lib/myAgents';
import { Link } from 'react-router-dom';
import type { GameEvent, GameId } from '@vortrix/sim';
import { ScrollStrip } from '../components/ScrollStrip';
import { useSmallHud } from '../arena/useSmallHud';
import { prefersReducedMotion } from '../three/Stage';
import { HudButton } from '../three/battle/hud';
import { teamColor } from '../three/battle/constants';
import { rendererFor } from './registry';
import { GamePoster, clock, useFallbackClock, useGameTick } from './common/stage';
import { cleanName } from './common/hudkit';
import { GameReplayPlayer, type GameLiveFeed, type GameSource } from './common/source';

const SPEEDS = [0.25, 0.5, 1, 2, 4];

export interface MatchSummaryLite {
  id?: string | number;
  game?: GameId;
  modeId?: string; mode?: string;
  venue?: string;
  title?: string;
  tournament?: { id: string | number; name: string } | null;
}

/* ---------------------------------------------------------------- timeline */
interface Marker { t: number; kind: 'major' | 'minor' | 'window'; label: string }
function markersFor(game: GameId, source: GameSource): Marker[] {
  if (source.live) return [];
  const rp = (source as GameReplayPlayer).replay;
  const out: Marker[] = [];
  for (const h of rp.highlights ?? []) out.push({ t: h.t, kind: h.intensity >= 0.85 ? 'major' : 'minor', label: h.label });
  for (const e of rp.events) {
    if (game === 'smash' && e.type === 'wreck') out.push({ t: e.t, kind: 'major', label: 'Wreck' });
    if (game === 'knockout' && (e.type === 'knockdown' || e.type === 'ko')) out.push({ t: e.t, kind: 'major', label: e.type === 'ko' ? 'Knockout' : 'Knockdown' });
    if (game === 'knockout' && e.type === 'round_start') out.push({ t: e.t, kind: 'window', label: `Round ${e.round}` });
    if ((game as string) === 'turbodrift' && (e.type === 'photo_finish' || (e.type === 'lead_change' && e.lastLap))) out.push({ t: e.t, kind: 'major', label: e.type === 'photo_finish' ? 'Photo finish' : 'Last lap lead change' });
    if ((game as string) === 'turbodrift' && e.type === 'finish' && e.place === 1) out.push({ t: e.t, kind: 'major', label: 'Chequered flag' });
    if ((game as string) === 'turbodrift' && e.type === 'final_lap') out.push({ t: e.t, kind: 'window', label: 'Final lap' });
    if ((game as string) === 'stackdown' && e.type === 'win') out.push({ t: e.t, kind: 'major', label: 'Hand emptied' });
    if ((game as string) === 'stackdown' && (e.type === 'last_call' || e.type === 'caught' || e.type === 'challenge')) out.push({ t: e.t, kind: 'minor', label: e.type === 'last_call' ? 'Last card' : e.type === 'caught' ? 'Caught' : 'Challenge' });
    if ((game as string) === 'cricket' && e.type === 'ball' && (e.outcome === '6' || e.outcome === 'wicket')) out.push({ t: Number(e.impactT ?? e.t), kind: 'minor', label: e.outcome === '6' ? 'Six' : 'Wicket' });
    if ((game as string) === 'cricket' && (e.type === 'innings_start' || e.type === 'super_start')) out.push({ t: e.t, kind: 'window', label: e.type === 'super_start' ? 'Super ball' : `Innings ${e.innings}` });
    if ((game as string) === 'poker' && e.type === 'action' && e.allIn) out.push({ t: e.t, kind: 'minor', label: 'All in' });
    if ((game as string) === 'poker' && e.type === 'bust') out.push({ t: e.t, kind: 'major', label: 'Knocked out' });
    if (game === 'spin' && e.type === 'ko') out.push({ t: e.t, kind: 'major', label: 'Elimination' });
    if ((game as string) === 'chess' && e.type === 'move' && (e.mate || Math.abs(Number(e.captured)) === 5 || e.promo)) out.push({ t: e.t, kind: e.mate ? 'major' : 'minor', label: e.mate ? 'Checkmate' : e.promo ? 'Promotion' : 'Queen captured' });
    if ((game as string) === 'chess' && e.type === 'check') out.push({ t: e.t, kind: 'minor', label: 'Check' });
    if ((game as string) === 'corerun' && e.type === 'flag') out.push({ t: e.t, kind: 'major', label: 'Flag reached' });
    if ((game as string) === 'corerun' && (e.type === 'bump' || e.type === 'swap')) out.push({ t: e.t, kind: 'minor', label: e.type === 'bump' ? 'Bump' : 'Swap' });
    if ((game as string) === 'corerun' && e.type === 'round') out.push({ t: e.t, kind: 'window', label: `Round ${e.round}` });
    if ((game as string) === 'dotsboxes' && e.type === 'chain') out.push({ t: e.t, kind: Number(e.length) >= 5 ? 'major' : 'minor', label: `${e.length} box chain` });
    if ((game as string) === 'dotsboxes' && e.type === 'double') out.push({ t: e.t, kind: 'minor', label: 'Double box' });
    if ((game as string) === 'quaddrop' && e.type === 'win') out.push({ t: e.t, kind: 'major', label: e.reason === 'four_in_a_row' || e.reason === 'gifted_line' ? 'Four in a row' : 'Open lines win' });
    if ((game as string) === 'quaddrop' && ((e.type === 'threat' && e.double) || e.type === 'pop')) out.push({ t: e.t, kind: 'minor', label: e.type === 'pop' ? 'Pop' : 'Double threat' });
    if ((game as string) === 'fleetstrike' && e.type === 'shot' && e.result === 'sunk') out.push({ t: e.t + 0.7, kind: 'minor', label: 'Ship sunk' });
    if ((game as string) === 'escapeprotocol' && e.type === 'go') out.push({ t: e.t, kind: 'window', label: ['Lockdown', 'The Maze', 'System Override', 'Final Escape'][Number(e.round)] ?? 'Stage' });
    if ((game as string) === 'escapeprotocol' && e.type === 'escape' && Number(e.order) === 1) out.push({ t: e.t, kind: 'minor', label: 'First escape' });
    if ((game as string) === 'escapeprotocol' && e.type === 'winner') out.push({ t: e.t, kind: 'major', label: 'Extracted' });
    if ((game as string) === 'chaosgames' && e.type === 'go') out.push({ t: e.t, kind: 'window', label: ['Obstacle Dash', 'Tower Climb', 'Chaos Arena', 'Grand Chaos'][Number(e.round)] ?? 'Stage' });
    if ((game as string) === 'chaosgames' && e.type === 'mini') out.push({ t: e.t, kind: 'minor', label: ({ lava: 'Floor Is Lava', tiles: 'Falling Tiles', clash: 'Push Clash' } as Record<string, string>)[e.kind as string] ?? 'Mini game' });
    if ((game as string) === 'chaosgames' && e.type === 'winner') out.push({ t: e.t, kind: 'major', label: 'Chaos champion' });
    if ((game as string) === 'relicrush' && e.type === 'stage') out.push({ t: e.t, kind: 'window', label: `Stage ${Number(e.stage) + 1}: ${String(e.label ?? '')}` });
    if ((game as string) === 'relicrush' && e.type === 'caught') out.push({ t: e.t, kind: 'minor', label: e.reason === 'warden' ? 'Caught by the Warden' : e.reason === 'gap' ? 'Into the gap' : 'Caught' });
    if ((game as string) === 'relicrush' && e.type === 'finish') out.push({ t: e.t, kind: Number(e.order) === 1 ? 'major' : 'minor', label: Number(e.order) === 1 ? 'First out with the relic' : 'Escaped' });
    if ((game as string) === 'freezeline' && e.type === 'go') out.push({ t: e.t, kind: 'window', label: ['Neon City Boulevard', 'Cherry Garden Courtyard', 'Salt Flat Mirage', 'Final: Orbital Deck'][Number(e.round)] ?? 'Stage' });
    if ((game as string) === 'freezeline' && e.type === 'photo_finish') out.push({ t: e.t, kind: 'major', label: 'Photo finish' });
    if ((game as string) === 'freezeline' && e.type === 'zap' && e.cause === 'push') out.push({ t: e.t, kind: 'minor', label: 'Bumped into a zap' });
    if ((game as string) === 'stormisle' && e.type === 'stage') out.push({ t: e.t, kind: 'window', label: Number(e.stage) === 0 ? ((e.boards as unknown[] | undefined)?.length ?? 1) > 1 ? 'Qualifier lobbies drop' : 'Airship drop' : 'Final Storm drop' });
    if ((game as string) === 'stormisle' && e.type === 'storm' && e.closing && Number(e.phase) >= 4 && Number(e.phase) <= 5) out.push({ t: e.t, kind: 'window', label: `Storm ${e.phase} closing` });
    if ((game as string) === 'stormisle' && e.type === 'down' && Number(e.left) >= 1 && Number(e.left) <= 2 && Number(e.by) >= 0) out.push({ t: e.t, kind: 'minor', label: Number(e.left) === 1 ? 'Final elimination' : 'Down to the final two' });
    if ((game as string) === 'freezeline' && e.type === 'winner') out.push({ t: e.t, kind: 'major', label: 'Freeze Line champion' });
    if ((game as string) === 'prismcircuit' && e.type === 'stage') out.push({ t: e.t, kind: 'window', label: `${String(e.title ?? 'Stage')}: ${String(e.name ?? '')}` });
    if ((game as string) === 'prismcircuit' && e.type === 'finish') out.push({ t: e.t, kind: Number(e.order) === 1 ? 'major' : 'minor', label: Number(e.order) === 1 ? 'First over the line' : 'Finish' });
    if ((game as string) === 'prismcircuit' && e.type === 'recolour') out.push({ t: e.t, kind: 'minor', label: 'Colour shift' });
    if ((game as string) === 'prismcircuit' && e.type === 'win') out.push({ t: e.t, kind: 'major', label: 'Prism champion' });
    if ((game as string) === 'spirerings' && e.type === 'stage') out.push({ t: e.t, kind: 'window', label: `${String(e.title ?? 'Stage')}: ${String(e.name ?? '')}` });
    if ((game as string) === 'spirerings' && e.type === 'summit') out.push({ t: e.t, kind: Number(e.order) === 1 ? 'major' : 'minor', label: Number(e.order) === 1 ? 'First into the summit' : 'Summit reached' });
    if ((game as string) === 'spirerings' && e.type === 'rope') out.push({ t: e.t, kind: 'minor', label: 'Rope climb' });
    if ((game as string) === 'spirerings' && e.type === 'wind') out.push({ t: e.t, kind: 'minor', label: 'Wind gust' });
    if ((game as string) === 'spirerings' && e.type === 'win') out.push({ t: e.t, kind: 'major', label: 'Spire champion' });
    if ((game as string) === 'kartriot' && e.type === 'go') out.push({ t: e.t, kind: 'window', label: ({ brawl: 'Riot', flag: 'Flag Raid', crown: 'Crown Rush', final: 'Last Kart' } as Record<string, string>)[String((e as { kind?: string }).kind ?? '')] ?? `Stage ${Number(e.stage) + 1}` });
    if ((game as string) === 'kartriot' && e.type === 'capture') out.push({ t: e.t, kind: 'major', label: 'Flag captured' });
    if ((game as string) === 'kartriot' && e.type === 'streak') out.push({ t: e.t, kind: Number(e.n) >= 5 ? 'major' : 'minor', label: Number(e.n) >= 5 ? 'Riot rampage' : 'Triple wreck' });
    if ((game as string) === 'kartriot' && e.type === 'winner') out.push({ t: e.t, kind: 'major', label: 'Winner' });
    if ((game as string) === 'survivalcrown' && e.type === 'go') out.push({ t: e.t, kind: 'window', label: ['Drop Zone', 'Contract Hunt', 'Shrinking Arena', 'Crown Royale'][Number(e.round)] ?? 'Stage' });
    if ((game as string) === 'survivalcrown' && e.type === 'down' && e.contract) out.push({ t: e.t, kind: 'minor', label: 'Contract complete' });
    if ((game as string) === 'survivalcrown' && e.type === 'winner') out.push({ t: e.t, kind: 'major', label: 'Crowned' });
    if ((game as string) === 'chaosrun' && e.type === 'go') out.push({ t: e.t, kind: 'window', label: `Round ${Number(e.round) + 1}` });
    if ((game as string) === 'chaosrun' && e.type === 'knockout' && e.rank === 2) out.push({ t: e.t, kind: 'major', label: 'Runner up decided' });
    if ((game as string) === 'chaosrun' && e.type === 'winner') out.push({ t: e.t, kind: 'major', label: 'Last robot standing' });
    if ((game as string) === 'tankriot' && e.type === 'destroyed') out.push({ t: e.t, kind: 'major', label: e.reason === 'out_of_bounds' ? 'Knocked off the map' : 'Tank destroyed' });
    if ((game as string) === 'tankriot' && e.type === 'sudden_death') out.push({ t: e.t, kind: 'window', label: 'Sudden death' });
    if ((game as string) === 'chainburst' && e.type === 'eliminated') out.push({ t: e.t, kind: 'major', label: 'Eliminated' });
    if ((game as string) === 'chainburst' && e.type === 'overcharge') out.push({ t: e.t, kind: 'window', label: 'Overcharge' });
    if ((game as string) === 'fleetstrike' && e.type === 'eliminated') out.push({ t: e.t, kind: 'major', label: 'Fleet destroyed' });
  }
  // de-duplicate close markers
  out.sort((a, b) => a.t - b.t);
  return out.filter((m, i) => i === 0 || m.t - out[i - 1].t > 0.4 || m.kind !== out[i - 1].kind);
}

function Timeline({ player, t, markers }: { player: GameReplayPlayer; t: number; markers: Marker[] }) {
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef(false);
  const D = player.duration || 1;
  const seekX = (x: number) => { const r = bar.current!.getBoundingClientRect(); player.seek(((x - r.left) / r.width) * D); };
  return (
    <div ref={bar} className="relative h-11 cursor-pointer touch-none"
      onPointerDown={(e) => { drag.current = true; (e.target as HTMLElement).setPointerCapture(e.pointerId); seekX(e.clientX); }}
      onPointerMove={(e) => { if (drag.current) seekX(e.clientX); }}
      onPointerUp={() => { drag.current = false; }}
      role="slider" aria-label="Replay position" aria-valuemin={0} aria-valuemax={Math.round(D)} aria-valuenow={Math.round(t)} tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') player.seek(player.t + 5); if (e.key === 'ArrowLeft') player.seek(player.t - 5); }}>
      <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[3px] bg-[var(--px-surface-2)]" />
      <div className="absolute left-0 top-1/2 -translate-y-1/2 h-[3px] bg-[var(--px-acc-2)]" style={{ width: `${(t / D) * 100}%` }} />
      {markers.map((m, i) => (
        <button key={i} type="button" title={`${m.label} · ${clock(m.t)}`} aria-label={`${m.label} at ${clock(m.t)}`}
          onPointerDown={(ev) => { ev.stopPropagation(); player.seek(Math.max(0, m.t - (m.kind === 'major' ? 2.5 : 1.2))); player.playing = true; }}
          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-8 w-4 grid place-items-center" style={{ left: `${(m.t / D) * 100}%` }}>
          <span className={`block ${m.kind === 'major' ? 'w-[3px] h-4 bg-[var(--px-gold)]' : m.kind === 'window' ? 'w-px h-3 bg-[var(--px-text-2)]/50' : 'w-[2px] h-2.5 bg-[#FF632D]/80'}`} />
        </button>
      ))}
      <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 bg-[var(--px-text)]" style={{ left: `${(t / D) * 100}%` }} />
    </div>
  );
}

/* ---------------------------------------------------------------- deciding overlay (live windows) */
function Deciding({ feed }: { feed: GameLiveFeed }) {
  const [, force] = useState(0);
  useEffect(() => { const id = setInterval(() => force((x) => x + 1), 250); return () => clearInterval(id); }, []);
  const w = feed.window;
  if (!w) return null;
  const rem = w.deadlineAt != null ? Math.max(0, Math.ceil((w.deadlineAt - performance.now()) / 1000)) : null;
  // Small, unobtrusive chip near the bottom edge: never covers the arena/table (owner feedback).
  return (
    <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-[calc(env(safe-area-inset-bottom)+108px)] sm:bottom-[112px]" role="status" aria-live="polite">
      <div className="flex items-center gap-2 rounded-full bg-[var(--px-ink)]/70 backdrop-blur-sm border border-white/10 px-3 py-1.5" title="The arena waits briefly for agents to choose. Missed turns use the agent's backup strategy.">
        <span className="relative w-3 h-3">
          <span className="absolute inset-0 rounded-full border-[1.5px] border-[var(--px-gold)]/30" />
          <span className="absolute inset-0 rounded-full border-[1.5px] border-transparent border-t-[var(--px-gold)] animate-spin" />
        </span>
        <span className="text-[11px] font-semibold tracking-[0.14em] uppercase text-[var(--px-text-2)] whitespace-nowrap">Agent thinking{rem != null ? ` · ${rem}s` : ''}</span>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- result screen */
const STAT_COLS: Record<GameId | 'stackdown', [string, string][]> = {
  relicrush: [['stagesCleared', 'Stages cleared'], ['stumbles', 'Stumbles'], ['coins', 'Coins'], ['shortcuts', 'Shortcuts'], ['saves', 'Shield saves'], ['nearMisses', 'Close calls'], ['items', 'Items'], ['leadTime', 'Time leading']],
  stormisle: [['place', 'Place'], ['kills', 'Eliminations'], ['damageDealt', 'Dmg dealt'], ['accuracy', 'Accuracy'], ['chests', 'Chests'], ['heals', 'Heals'], ['grapples', 'Grapples'], ['survived', 'Survived s']],
  freezeline: [['place', 'Place'], ['stagesCleared', 'Stages cleared'], ['stops', 'Stops'], ['nearMisses', 'Near misses'], ['padSaves', 'Pad saves'], ['pushZaps', 'Bump zaps'], ['sprintTime', 'Sprint s'], ['distance', 'Metres']],
  prismcircuit: [['stage_reached', 'Stage reached'], ['finishes', 'Finishes'], ['collects', 'Colours'], ['prisms', 'Prisms'], ['bumps', 'Bumps'], ['bumped', 'Bumped'], ['boosts', 'Boosts'], ['overcharges', 'Overcharges']],
  spirerings: [['stage_reached', 'Stage reached'], ['summits', 'Summits'], ['climbs', 'Climbs'], ['ropes', 'Ropes'], ['drops', 'Drops'], ['shoves', 'Shoves'], ['relics', 'Relics'], ['rotations', 'Ring turns']],
  kartriot: [['place', 'Place'], ['kills', 'Wrecks'], ['deaths', 'Wrecked'], ['damageDealt', 'Dmg dealt'], ['accuracy', 'Accuracy'], ['items', 'Crates'], ['captures', 'Captures'], ['crownTime', 'Crown s']],
  cricket: [['runs', 'Runs'], ['ballsFaced', 'Balls'], ['fours', '4s'], ['sixes', '6s'], ['strikeRate', 'Strike rate'], ['wicketsTaken', 'Wickets'], ['runsConceded', 'Conceded'], ['economy', 'Economy']],
  poker: [['chips', 'Chips'], ['net', 'Net'], ['handsWon', 'Hands won'], ['showdownsWon', 'SD won'], ['vpip', 'Played'], ['raises', 'Raises'], ['allIns', 'All ins'], ['biggestPot', 'Top pot']],
  escapeprotocol: [['place', 'Place'], ['stagesCleared', 'Stages cleared'], ['escapes', 'Escapes'], ['bestTime', 'Best time s'], ['hacks', 'Hacks'], ['items', 'Items'], ['zaps', 'Zaps'], ['lockouts', 'Lockouts']],
  chaosgames: [['place', 'Place'], ['roundsSurvived', 'Stages cleared'], ['qualified', 'Races qualified'], ['jumps', 'Jumps'], ['pushes', 'Shoves'], ['hits', 'Hits taken'], ['falls', 'Falls'], ['dives', 'Dives']],
  survivalcrown: [['place', 'Place'], ['roundsSurvived', 'Stages cleared'], ['kills', 'Eliminations'], ['damageDealt', 'Dmg dealt'], ['accuracy', 'Accuracy'], ['pickups', 'Gear'], ['contracts', 'Contracts'], ['crownTime', 'Crown s']],
  chaosrun: [['place', 'Place'], ['roundsQualified', 'Rounds cleared'], ['falls', 'Falls'], ['hits', 'Hits taken'], ['zaps', 'Zaps'], ['jumps', 'Jumps'], ['dashes', 'Dashes'], ['blocks', 'Shield saves']],
  tankriot: [['health', 'Health'], ['damageDealt', 'Dmg dealt'], ['damageTaken', 'Dmg taken'], ['kills', 'Kills'], ['hits', 'Hits'], ['shots', 'Shots'], ['directHits', 'Direct'], ['longestHit', 'Longest m']],
  quaddrop: [['discs', 'Discs'], ['drops', 'Drops'], ['pops', 'Pops'], ['blocks', 'Blocks'], ['threats', 'Threats'], ['doubleThreats', 'Double threats'], ['openThrees', 'Open threes']],
  chainburst: [['orbs', 'Orbs'], ['cells', 'Cells'], ['captured', 'Captured'], ['biggestChain', 'Best chain'], ['explosions', 'Bursts'], ['eliminations', 'Knockouts'], ['peakOrbs', 'Peak orbs']],
  fleetstrike: [['shipsLeft', 'Ships left'], ['shipsSunk', 'Sunk'], ['hits', 'Hits'], ['shots', 'Shots'], ['accuracy', 'Accuracy'], ['bestSalvo', 'Best salvo'], ['cellsLeft', 'Cells left']],
  turbodrift: [['place', 'Place'], ['raceTime', 'Race time'], ['bestLap', 'Best lap'], ['overtakes', 'Overtakes'], ['boostUsed', 'Boost used'], ['driftTime', 'Drift s'], ['draftTime', 'Slipstream s'], ['minesLanded', 'Mines landed']],
  smash: [['wrecks', 'Wrecks'], ['damageDealt', 'Dmg dealt'], ['damageTaken', 'Dmg taken'], ['collisions', 'Hits'], ['bigHits', 'Big hits'], ['maxImpact', 'Max impact'], ['energy', 'Energy']],
  knockout: [['points', 'Points'], ['punchesLanded', 'Landed'], ['punchesThrown', 'Thrown'], ['accuracy', 'Accuracy'], ['damageDealt', 'Dmg dealt'], ['knockdowns', 'Knocked down'], ['counters', 'Counters'], ['health', 'Health']],
  stackdown: [['cardsLeft', 'Cards left'], ['pointsLeft', 'Points left'], ['cardsPlayed', 'Played'], ['cardsDrawn', 'Drawn'], ['actionsPlayed', 'Actions'], ['wildsPlayed', 'Wilds'], ['lastCalls', 'Last calls'], ['caught', 'Caught']],
  spin: [['eliminations', 'Elims'], ['damageDealt', 'Dmg dealt'], ['damageTaken', 'Dmg taken'], ['collisions', 'Hits'], ['dashes', 'Dashes'], ['finalSpin', 'Spin']],
  chess: [['color', 'Colour'], ['moves', 'Moves'], ['captures', 'Captures'], ['materialWon', 'Material won'], ['material', 'Material left'], ['checks', 'Checks'], ['castled', 'Castled'], ['promotions', 'Promotions']],
  corerun: [['distance', 'Tiles left'], ['rolled', 'Pips rolled'], ['tiles', 'Tiles moved'], ['bumps', 'Bumps'], ['bumped', 'Bumped'], ['boosts', 'Boosts'], ['portals', 'Portals'], ['swaps', 'Swaps']],
  dotsboxes: [['boxes', 'Boxes'], ['lines', 'Lines'], ['longestChain', 'Longest run'], ['doubleBoxes', 'Double boxes'], ['boxesGiven', 'Boxes given'], ['handouts', 'Handouts']],
};
const MVP_KEYS: Record<GameId | 'stackdown', string[]> = { stormisle: ['kills', 'damageDealt'], relicrush: ['stagesCleared', 'coins'], freezeline: ['stagesCleared', 'nearMisses'], prismcircuit: ['finishes', 'collects'], spirerings: ['summits', 'climbs'], kartriot: ['kills', 'damageDealt'], chaosgames: ['roundsSurvived', 'pushes'], escapeprotocol: ['escapes', 'hacks'], survivalcrown: ['kills', 'damageDealt'], corerun: ['bumps', 'rolled'], chaosrun: ['roundsQualified', 'shoves'], cricket: ['runs', 'wicketsTaken'], poker: ['handsWon', 'biggestPot'], chainburst: ['captured', 'biggestChain'], tankriot: ['kills', 'damageDealt'], quaddrop: ['blocks', 'threats'], fleetstrike: ['shipsSunk', 'hits'], turbodrift: ['points', 'overtakes'], smash: ['wrecks', 'damageDealt'], knockout: ['points', 'damageDealt'], spin: ['eliminations', 'damageDealt'], stackdown: ['cardsPlayed'], chess: ['materialWon', 'checks'], dotsboxes: ['boxes', 'longestChain'] };
const REASON: Record<string, string> = { first_to_escape: 'First out of the Sky Citadel with the relic', last_caught: 'Last runner caught by the Warden', finish_line: 'First over the final line', closest_at_cap: 'Closest to the line at the final whistle', last_zapped: 'Last robot zapped', summit: 'Entered the summit chamber', cap: 'Highest on the spire at the round cap', 'most-wrecks': 'Most wrecks at the whistle', 'crown-points': 'Most crown time', 'flag-captures': 'Three flags captured', 'flag-time': 'More captures at the whistle', 'flag-draw': 'Level on captures and wrecks', 'last-kart': 'Last kart running', 'final-time': 'Ahead when the ring closed', flag: 'Reached the flag first', closest: 'Closest to the flag after two rounds', last_robot_standing: 'Last robot standing', final_time_cap: 'Closest to the core at the final whistle', chased: 'Target chased down', defended: 'Total defended', super_ball: 'Won in a super ball', tied: 'Tied after super balls', last_stack: 'Last stack standing', hand_cap: 'Biggest stack at the hand cap', duplicate: 'Duplicate net chips', last_colour_standing: 'Last colour standing', round_cap: 'Round cap reached', round_cap_draw: 'Round cap reached, dead heat', last_standing: 'Last tank standing', team_wipe: 'Squad wiped out', four_in_a_row: 'Four in a row', gifted_line: 'Line completed by a pop', board_full: 'Tower full', fleet_destroyed: 'Fleets destroyed', 'race-complete': 'Chequered flag', 'last-standing': 'Last car standing', 'team-wipe': 'Team wiped out', time: 'Time limit', draw: 'Draw', KO: 'Knockout', TKO: 'Technical knockout', decision: "Judges' decision", empty_hand: 'Hand emptied', hand_emptied: 'Hand emptied', turn_limit: 'Turn limit reached', checkmate: 'Checkmate', stalemate: 'Stalemate', threefold: 'Threefold repetition', fifty_move: '50 move rule', insufficient_material: 'Insufficient material', adjudication: 'Adjudicated on material', adjudication_draw: 'Move limit, level material', all_boxes: 'All boxes claimed', tie: 'Shared top score' };

function fmtStat(k: string, v: unknown) {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v !== 'number') return String(v ?? 'N/A');
  if ((k === 'raceTime' || k === 'bestLap') && v < 0) return 'DNF';
  if (k === 'raceTime' || k === 'bestLap') return `${Math.floor(v / 60)}:${(v % 60).toFixed(2).padStart(5, '0')}`;
  if (k === 'accuracy' || k === 'energy' || k === 'finalSpin' || k === 'vpip') return `${Math.round(v * 100)}%`;
  if (k === 'health') return `${Math.round(v)}${v > 1 ? '' : ''}`;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** The viewer's own agents' credit result for this match ("+50 IDLE" / "−50 IDLE"), from GET /api/matches/:id participants. */
function useMyCreditDeltas(matchId: string | number | undefined) {
  const { user } = useAuth();
  const { agents } = useMyAgents(!!user);
  const [rows, setRows] = useState<{ name: string; delta: number }[]>([]);
  const ids = agents.map((a) => String(a.id)).join(',');
  useEffect(() => {
    if (matchId == null || !ids) return;
    let alive = true;
    api<any>(`/matches/${matchId}`).then((m) => {
      if (!alive) return;
      const mine = new Set(ids.split(','));
      setRows((Array.isArray(m?.participants) ? m.participants : [])
        .filter((p: any) => mine.has(String(p.agentId ?? p.id)) && Number.isFinite(Number(p.creditDelta)) && p.creditDelta != null)
        .map((p: any) => ({ name: String(p.name ?? p.agentName ?? 'Your agent'), delta: Number(p.creditDelta) })));
    }).catch(() => {});
    return () => { alive = false; };
  }, [matchId, ids]);
  return rows;
}

function ResultScreen({ game, source, onReplay, onClose, backTo, matchId }: { game: GameId; source: GameSource; onReplay?: () => void; onClose: () => void; backTo: string; matchId?: string | number }) {
  const deltas = useMyCreditDeltas(matchId);
  const r = source.result!;
  const parts = source.participants;
  const stats = r.stats ?? [];
  const keys = MVP_KEYS[game];
  const order = parts.map((_, i) => i).sort((a, b) => (r.placements?.[a] ?? 9) - (r.placements?.[b] ?? 9) || keys.reduce((acc, k) => acc || (Number(stats[b]?.[k] ?? 0) - Number(stats[a]?.[k] ?? 0)), 0));
  const mvp = parts.map((_, i) => i).sort((a, b) => keys.reduce((acc, k) => acc || (Number(stats[b]?.[k] ?? 0) - Number(stats[a]?.[k] ?? 0)), 0))[0];
  const winners = r.winnerTeam != null ? parts.filter((p) => p.team === r.winnerTeam) : [];
  const winName = winners.length === 1 ? cleanName(winners[0].name) : winners.length > 1 ? `Team ${r.winnerTeam! + 1}` : 'Draw';
  const [copied, setCopied] = useState(false);
  const share = async () => { try { await navigator.clipboard.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* ignore */ } };
  const cols = STAT_COLS[game].filter(([k]) => stats.some((s) => s && k in s));
  return (
    <div className="absolute inset-0 overflow-y-auto bg-[var(--px-ink)]/82 pointer-events-auto" role="dialog" aria-label="Match result">
      <div className="min-h-full grid place-items-center p-3 sm:p-4">
        <div className="w-[min(96vw,900px)] bg-[var(--px-ink)] border border-[rgb(var(--px-text-2-rgb)_/_0.14)]">
          <div className="h-[2px] bg-gradient-to-r from-[var(--px-acc-2)] via-[var(--px-gold)] to-[#FF632D]" />
          <div className="p-5 sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-6">
              <div className="min-w-0">
                <div className="eyebrow !text-[var(--px-gold)]">Official result · {rendererFor(game).label}</div>
                <div className="mt-3 font-display text-5xl sm:text-7xl font-black break-words" style={{ color: r.winnerTeam != null ? (winners.length === 1 ? undefined : teamColor(r.winnerTeam)) : '#F5F7FA' }}>{winName}</div>
                <div className="mt-1 font-display text-2xl font-bold text-[var(--px-text-2)]">{r.winnerTeam != null ? 'Victory' : 'No winner'}</div>
                <div className="mt-4 flex items-baseline gap-3 flex-wrap">
                  {game !== 'smash' && (game as string) !== 'stackdown' && (game as string) !== 'quaddrop' && (game as string) !== 'chainburst' && (game as string) !== 'corerun' && (game as string) !== 'spirerings' && (game as string) !== 'prismcircuit' && (game as string) !== 'relicrush' && (game as string) !== 'freezeline' && (game as string) !== 'stormisle' && !((game as string) === 'turbodrift' && parts.length === r.teamScores.length) && <span className="font-num text-4xl font-semibold">{r.teamScores.join(' : ')}</span>}
                  <span className="eyebrow">{REASON[r.reason] ?? r.reason.replace(/-/g, ' ')} · {clock(r.duration)}</span>
                </div>
                {deltas.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1" data-testid="credit-delta">
                    {deltas.map((d, i) => (
                      <span key={i} className="text-[13px] text-[var(--px-muted)]">{cleanName(d.name)} <span className={clsx('ml-1 font-num text-[20px] font-semibold', d.delta > 0 ? 'text-[var(--px-gold)]' : 'text-[var(--px-muted)]')}>{d.delta > 0 ? '+' : d.delta < 0 ? '−' : ''}{Math.abs(d.delta).toLocaleString('en-US')} IDLE</span></span>
                    ))}
                  </div>
                )}
              </div>
              {mvp != null && parts[mvp] && (
                <div className="border border-[var(--px-gold)]/50 p-4 min-w-[220px]">
                  <div className="eyebrow !text-[var(--px-gold)]">MVP</div>
                  <div className="mt-1 font-display text-3xl font-extrabold">{cleanName(parts[mvp].name)}</div>
                  <div className="text-[12px] text-[var(--px-muted)]">{parts[mvp].ownerName}</div>
                  <div className="mt-3 flex gap-5">
                    {STAT_COLS[game].slice(0, 3).filter(([k]) => stats[mvp] && k in stats[mvp]).map(([k, l]) => (
                      <div key={k}><div className="font-num text-2xl">{fmtStat(k, stats[mvp][k])}</div><div className="eyebrow !text-[9px]">{l}</div></div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {cols.length > 0 && (
              <div className="mt-7 -mx-1 px-1 overflow-x-auto overscroll-x-contain [scrollbar-width:thin]" data-testid="result-table">
                {cols.length > 3 && <div className="sm:hidden mb-1 text-right text-[10px] uppercase tracking-[0.14em] text-[var(--px-muted)]">Swipe for more stats →</div>}
                <table className="w-full text-[12px] sm:text-[13px]">
                  <thead><tr className="text-left">
                    {['#', 'Agent', ...cols.map((c) => c[1])].map((h, hi) => <th key={h} className={clsx('eyebrow !text-[9px] !tracking-[0.12em] font-semibold py-2 pr-2 sm:pr-3 align-bottom leading-tight border-b border-[rgb(var(--px-text-2-rgb)_/_0.12)]', hi === 1 ? 'sticky left-0 z-[1] bg-[var(--px-ink)] whitespace-nowrap' : 'min-w-[3.2rem] max-w-[6.5rem]')}>{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {order.map((i) => (
                      <tr key={i} className="border-b border-[rgb(var(--px-text-2-rgb)_/_0.06)]">
                        <td className="font-num pr-3 text-[var(--px-muted)]">{r.placements?.[i] ?? 'N/A'}</td>
                        <td className="py-2 pr-3 whitespace-nowrap sticky left-0 z-[1] bg-[var(--px-ink)]"><span className="inline-block w-[3px] h-3 mr-2 align-middle" style={{ background: teamColor(parts[i].team) }} />{cleanName(parts[i].name)}{i === mvp && <span className="ml-2 eyebrow !text-[9px] !text-[var(--px-gold)]">MVP</span>}{Number(stats[i]?.fallbackWindows) > 0 && <span className="block pl-[11px] text-[10px] leading-tight text-[var(--px-muted)]" title="Decision windows played by the built in fallback strategy">{String(stats[i].fallbackWindows)} fallback</span>}</td>
                        {cols.map(([k]) => <td key={k} className="font-num pr-2 sm:pr-3 whitespace-nowrap">{fmtStat(k, stats[i]?.[k])}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="mt-7 flex flex-wrap gap-2">
              {onReplay && <button type="button" onClick={onReplay} className="h-11 px-5 bg-[var(--px-text)] text-[var(--px-ink)] text-[12px] font-semibold uppercase tracking-[0.16em]">Watch again</button>}
              <HudButton onClick={share} className="!h-11">{copied ? 'Link copied' : 'Share'}</HudButton>
              <HudButton onClick={onClose} className="!h-11">Close</HudButton>
              <PlayNowButton game={game} label={`Play ${GAME_BRAND[game].short} again`} className="[&>button]:!h-11" />
              <Link to={backTo} className="h-11 px-4 inline-flex items-center eyebrow !text-[var(--px-text-2)] hover:!text-white">← {GAME_BRAND[game].short} page</Link>
              <Link to="/watch" className="h-11 px-4 inline-flex items-center eyebrow !text-[var(--px-text-2)] hover:!text-white">Watch another →</Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- view */
export function MatchView({ game, source, backTo = '/watch', onWatchReplay, matchId }: { game: GameId; source: GameSource; backTo?: string; onWatchReplay?: () => void; matchId?: string | number }) {
  const R = rendererFor(game);
  const Stage = R.Stage;
  const Hud = R.Hud;
  const small = useSmallHud();
  const [camera, setCamera] = useState(R.defaultCamera);
  const [follow, setFollow] = useState<number | null>(null);
  const [hud, setHud] = useState(true);
  const [muted, setMuted] = useState(false);
  const [showEnd, setShowEnd] = useState(false);
  const [copied, setCopied] = useState(false);
  const endShown = useRef(false);
  const player = source.live ? null : (source as GameReplayPlayer);
  useEffect(() => { if (player) player.allowSlowmo = !prefersReducedMotion(); }, [player]);
  useEffect(() => { setCamera(R.defaultCamera); setFollow(null); endShown.current = false; setShowEnd(false); }, [source, R.defaultCamera]);
  useFallbackClock(source);
  const tick = useGameTick(source, 12);
  const markers = useMemo(() => markersFor(game, source), [game, source]);
  const ended = player ? player.t >= player.duration - 0.01 : !!source.result;
  useEffect(() => {
    if (ended && source.result && !endShown.current) {
      endShown.current = true;
      const id = setTimeout(() => setShowEnd(true), source.live ? 3500 : 1200);
      return () => clearTimeout(id);
    }
  }, [ended, source]);
  const status: 'live' | 'replay' | 'final' | 'deciding' | 'connecting' = source.live ? (source.result ? 'final' : source.window ? 'deciding' : 'live') : ended ? 'final' : 'replay';

  const select = useCallback((i: number) => {
    setFollow((f) => (f === i ? null : i));
    setCamera((c) => (R.followCameras.includes(c) || c === 'free' ? c : R.followCameras[0] ?? c));
  }, [R]);
  const onEvent = useCallback((_e: GameEvent) => { /* hook for audio / analytics */ }, []);
  const togglePlay = () => {
    if (!player) return;
    if (player.t >= player.duration - 0.01) { player.seek(0); endShown.current = false; }
    player.playing = !player.playing;
  };
  const share = async () => { try { await navigator.clipboard.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* ignore */ } };
  const jumpHighlight = () => {
    if (!player) return;
    const big = markers.filter((m) => m.kind === 'major');
    const last = big[big.length - 1];
    player.seek(Math.max(0, (last?.t ?? player.duration) - 3));
    player.speed = 1; player.playing = true; endShown.current = false; setShowEnd(false);
  };

  // keyboard: space, ←/→, H, camera keys, Esc
  const keys = useRef({ togglePlay, R, setCamera, setHud, setFollow, player });
  keys.current = { togglePlay, R, setCamera, setHud, setFollow, player };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const k = keys.current;
      if (e.key === ' ' && k.player) { e.preventDefault(); k.togglePlay(); }
      else if (e.key === 'ArrowRight' && k.player) k.player.seek(k.player.t + 5);
      else if (e.key === 'ArrowLeft' && k.player) k.player.seek(k.player.t - 5);
      else if (e.key.toLowerCase() === 'h') k.setHud((h) => !h);
      else if (e.key === 'Escape') k.setFollow(null);
      else { const c = k.R.cameras.find((x) => x.key === e.key); if (c) k.setCamera(c.id); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  return (
    <div className="fixed inset-0 bg-[var(--px-ink)] overflow-hidden select-none">
      <Suspense fallback={<GamePoster src={R.poster} label="Loading renderer…" />}>
        <Stage className="absolute inset-0" source={source} camera={camera} follow={follow} onEvent={onEvent} onSelect={select} muted={muted} />
      </Suspense>
      {hud && !showEnd && (
        <>
          <Hud source={source} tick={tick} follow={follow} onSelect={select} small={small} status={status} />
          {source.live && <Deciding feed={source as GameLiveFeed} />}
          {/* transport */}
          <div className="hud-safe-x absolute inset-x-0 bottom-0 pointer-events-auto bg-gradient-to-t from-[var(--px-ink)] via-[var(--px-ink)]/85 to-transparent pt-6 pb-[max(10px,env(safe-area-inset-bottom))]">
            {player ? (
              <div className="flex items-center gap-3">
                <HudButton onClick={togglePlay} title="Play / pause (Space)" className="hud-touch !min-w-[72px]">{player.playing ? 'Pause' : ended ? 'Replay' : 'Play'}</HudButton>
                <span className="font-num text-sm text-[var(--px-text-2)] tabular-nums w-[92px] shrink-0">{clock(tick.t)} / {clock(player.duration)}</span>
                <div className="flex-1 min-w-0"><Timeline player={player} t={tick.t} markers={markers} /></div>
              </div>
            ) : (
              <div className="flex items-center gap-3 h-11">
                <span className="inline-flex items-center gap-2 h-9 px-3 border border-[#FF632D]/50 bg-[var(--px-ink)]/80 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#FF632D]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#FF632D] animate-pulse" />{source.result ? 'Final' : 'Live'}
                </span>
                <span className="font-num text-sm text-[var(--px-text-2)] tabular-nums">{clock(tick.t)}</span>
                <span className="text-[11px] text-[var(--px-muted)] truncate">Server-authoritative broadcast · agents act every decision window</span>
              </div>
            )}
            <ScrollStrip className="mt-1.5" scrollerClassName="hud-strip items-center gap-1">
              <Link to={backTo} className="h-9 shrink-0 inline-flex items-center px-3 border border-[rgb(var(--px-text-2-rgb)_/_0.16)] bg-[var(--px-ink)]/80 text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--px-text-2)] hover:text-white">← {GAME_BRAND[game].short}</Link>
              <Link to="/watch" className="h-9 shrink-0 hidden sm:inline-flex items-center px-3 border border-[rgb(var(--px-text-2-rgb)_/_0.16)] bg-[var(--px-ink)]/80 text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--px-text-2)] hover:text-white">Watch another</Link>
              {player && (
                <div className="flex shrink-0 gap-1">
                  {SPEEDS.map((s) => <HudButton key={s} active={player.speed === s} onClick={() => { player.speed = s; }} title={`${s}× speed`}>{s}×</HudButton>)}
                </div>
              )}
              {player && markers.some((m) => m.kind === 'major') && <HudButton onClick={jumpHighlight} title="Jump to the decisive moment" className="shrink-0 whitespace-nowrap !text-[var(--px-gold)]">Key moment</HudButton>}
              <span className="w-2 shrink-0" />
              <div className="flex shrink-0 gap-1" role="group" aria-label="Camera">
                {R.cameras.map((c) => (
                  <HudButton key={c.id} active={camera === c.id} onClick={() => setCamera(c.id)} title={`${c.label} camera (${c.key})`}>
                    <span className="hidden sm:inline">{c.label}</span><span className="sm:hidden">{c.short}</span>
                  </HudButton>
                ))}
              </div>
              <span className="min-w-2 flex-1" />
              <div className="flex shrink-0 gap-1">
                <HudButton active={!muted} onClick={() => setMuted((m) => !m)} title="Impact audio">{muted ? 'Sound off' : 'Sound on'}</HudButton>
                <HudButton onClick={share}>{copied ? 'Copied' : 'Share'}</HudButton>
                {source.result && <HudButton onClick={() => setShowEnd(true)} title="Result & stats">Result</HudButton>}
                {source.live && source.result && onWatchReplay && <HudButton onClick={onWatchReplay}>Replay</HudButton>}
                <HudButton onClick={() => setHud(false)} title="Hide HUD (H)">Hide</HudButton>
              </div>
            </ScrollStrip>
          </div>
        </>
      )}
      {!hud && (
        <button type="button" onClick={() => setHud(true)} className="absolute bottom-3 left-3 eyebrow bg-[var(--px-ink)]/70 px-3 h-11 border border-[rgb(var(--px-text-2-rgb)_/_0.16)]">Show HUD (H)</button>
      )}
      {showEnd && source.result && (
        <ResultScreen game={game} source={source} backTo={backTo} matchId={matchId}
          onReplay={player ? () => { player.seek(0); player.speed = 1; player.playing = true; endShown.current = false; setShowEnd(false); } : onWatchReplay}
          onClose={() => setShowEnd(false)} />
      )}
    </div>
  );
}

export default MatchView;
