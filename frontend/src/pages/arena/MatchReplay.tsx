import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { AgentMatchStats, MatchResult, Replay } from '@vortrix/sim';
import { api } from '../../lib/api';
import clsx from 'clsx';
import { ScrollStrip } from '../../components/ScrollStrip';
import { useSmallHud } from '../../arena/useSmallHud';
import { BattleStage, teamColor, type CameraMode } from '../../three/battle/BattleStage';
import { ReplayPlayer, type KOEvent } from '../../three/battle/source';
import {
  CameraBar, HudButton, InspectPanel, KOBanner, KO_LABEL, KillFeed, MuteButton, Roster, ScoreBar, clock, formatLabel,
  tallyScores, teamNamesFrom, useHudKeys, useHudTick, type FeedItem,
} from '../../three/battle/hud';

interface MatchSummary {
  id: string; format: string; arena: string; kind?: string;
  teams?: { name?: string; agents?: { id: string; name: string }[] }[];
  result?: MatchResult;
}

const SPEEDS = [0.25, 0.5, 1, 2, 4];

function Timeline({ player, t, events }: { player: ReplayPlayer; t: number; events: Replay['events'] }) {
  const bar = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const D = player.duration || 1;
  const seekFromX = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    player.seek(((clientX - r.left) / r.width) * D);
  };
  const markers = useMemo(() => events.filter((e) => e.type === 'ko' || (e.type === 'collision' && e.intensity >= 0.75)), [events]);
  return (
    <div
      ref={bar}
      className="relative h-8 cursor-pointer touch-none"
      onPointerDown={(e) => { dragging.current = true; (e.target as HTMLElement).setPointerCapture(e.pointerId); seekFromX(e.clientX); }}
      onPointerMove={(e) => { if (dragging.current) seekFromX(e.clientX); }}
      onPointerUp={() => { dragging.current = false; }}
      role="slider" aria-label="Replay position" aria-valuemin={0} aria-valuemax={Math.round(D)} aria-valuenow={Math.round(t)}
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') player.seek(player.t + 5); if (e.key === 'ArrowLeft') player.seek(player.t - 5); }}
    >
      <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[3px] bg-[var(--px-surface-2)]" />
      <div className="absolute left-0 top-1/2 -translate-y-1/2 h-[3px] bg-[var(--px-acc-2)]" style={{ width: `${(t / D) * 100}%` }} />
      {markers.map((e, i) => {
        const ko = e.type === 'ko';
        return (
          <button
            key={i} type="button" title={ko ? `${KO_LABEL[(e as KOEvent).kind]} · ${clock(e.t)}` : `Big hit · ${clock(e.t)}`}
            onPointerDown={(ev) => { ev.stopPropagation(); player.seek(Math.max(0, e.t - (ko ? 2.5 : 1.2))); player.playing = true; }}
            className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${(e.t / D) * 100}%` }}
          >
            <span className={`block ${ko ? 'w-[3px] h-4 bg-[var(--px-acc)]' : 'w-[2px] h-2.5 bg-[var(--px-acc)]/80'}`} />
          </button>
        );
      })}
      <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 bg-[var(--px-text)]" style={{ left: `${(t / D) * 100}%` }} />
    </div>
  );
}

function WinnerScreen({ replay, names, teams, summary, onReplay, onClose }: {
  replay: Replay; names: string[]; teams: number[]; summary: MatchSummary | null; onReplay: () => void; onClose: () => void;
}) {
  const result = summary?.result?.agentStats?.length ? summary.result : replay.result;
  const stats: AgentMatchStats[] = result.agentStats ?? [];
  const metaOf = (s: AgentMatchStats) => replay.agents.find((a) => a.id === s.agentId);
  const mvp = [...stats].sort((a, b) => (b.eliminations - a.eliminations) || (b.damageDealt - a.damageDealt))[0];
  const mvpMeta = mvp ? metaOf(mvp) : undefined;
  const winIdx = result.winnerTeam != null ? teams.indexOf(result.winnerTeam) : -1;
  const [copied, setCopied] = useState(false);
  const share = async () => {
    try { await navigator.clipboard.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* ignore */ }
  };
  return (
    <div className="absolute inset-0 overflow-y-auto bg-[var(--px-ink)]/80 pointer-events-auto">
      <div className="min-h-full grid place-items-center p-4">
        <div className="w-[min(96vw,860px)] bg-[var(--px-ink)] border border-[rgb(var(--px-text-2-rgb)_/_0.14)]">
          <div className="h-[2px] bg-[var(--px-acc)]" />
          <div className="p-5 sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-6">
              <div>
                <div className="eyebrow !text-[var(--px-acc)]">Official result · {formatLabel(replay.config.format)}</div>
                <div className="mt-3 font-display text-5xl sm:text-7xl font-black" style={{ color: result.winnerTeam != null ? teamColor(result.winnerTeam) : 'var(--px-text)' }}>
                  {result.winnerTeam != null ? (names[winIdx] ?? `Team ${result.winnerTeam + 1}`) : 'Draw'}
                </div>
                <div className="mt-1 font-display text-2xl font-bold text-[var(--px-text-2)]">{result.winnerTeam != null ? 'Victory' : 'No winner'}</div>
                <div className="mt-4 flex items-baseline gap-3">
                  <span className="font-num text-5xl font-semibold">{result.teamScores.join(' : ')}</span>
                  <span className="eyebrow">{result.reason.replace(/-/g, ' ')} · {clock(result.duration)}</span>
                </div>
              </div>
              {mvp && mvpMeta && (
                <div className="border border-[var(--px-acc)]/50 p-4 min-w-[220px]">
                  <div className="eyebrow !text-[var(--px-acc)]">MVP</div>
                  <div className="mt-1 font-display text-3xl font-extrabold">{mvpMeta.name}</div>
                  <div className="text-[12px] text-[var(--px-muted)]">{mvpMeta.ownerName}</div>
                  <div className="mt-3 flex gap-5">
                    <div><div className="font-num text-2xl">{mvp.eliminations}</div><div className="eyebrow !text-[9px]">Elims</div></div>
                    <div><div className="font-num text-2xl">{Math.round(mvp.damageDealt)}</div><div className="eyebrow !text-[9px]">Damage</div></div>
                    <div><div className="font-num text-2xl">{mvp.collisions}</div><div className="eyebrow !text-[9px]">Hits</div></div>
                  </div>
                </div>
              )}
            </div>
            {stats.length > 0 && (
              <div className="mt-7 overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="text-left">
                      {['Agent', 'Elims', 'Dmg dealt', 'Dmg taken', 'Hits', 'Dashes', 'Outcome', 'Spin'].map((h) => (
                        <th key={h} className="eyebrow !text-[9px] font-semibold py-2 pr-3 border-b border-[rgb(var(--px-text-2-rgb)_/_0.12)] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...stats].sort((a, b) => a.team - b.team || b.eliminations - a.eliminations).map((s) => {
                      const m = metaOf(s);
                      return (
                        <tr key={s.agentId} className="border-b border-[rgb(var(--px-text-2-rgb)_/_0.06)]">
                          <td className="py-2 pr-3 whitespace-nowrap"><span className="inline-block w-[3px] h-3 mr-2 align-middle" style={{ background: teamColor(s.team) }} />{m?.name ?? s.agentId}{s === mvp && <span className="ml-2 eyebrow !text-[9px] !text-[var(--px-acc)]">MVP</span>}</td>
                          <td className="font-num pr-3">{s.eliminations}</td>
                          <td className="font-num pr-3">{Math.round(s.damageDealt)}</td>
                          <td className="font-num pr-3">{Math.round(s.damageTaken)}</td>
                          <td className="font-num pr-3">{s.collisions}</td>
                          <td className="font-num pr-3">{s.dashes}</td>
                          <td className="pr-3 whitespace-nowrap text-[var(--px-text-2)]">{s.survived ? 'Survived' : `${s.koKind ? KO_LABEL[s.koKind] : 'KO'}${s.koTime != null ? ` · ${clock(s.koTime)}` : ''}`}</td>
                          <td className="font-num">{Math.round(s.finalSpin * 100)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="mt-7 flex flex-wrap gap-2">
              <button type="button" onClick={onReplay} className="h-10 px-5 bg-[var(--px-text)] text-[var(--px-ink)] text-[12px] font-semibold uppercase tracking-[0.16em]">Watch again</button>
              <HudButton onClick={share} className="!h-10">{copied ? 'Link copied' : 'Share'}</HudButton>
              <HudButton onClick={onClose} className="!h-10">Close</HudButton>
              <Link to="/watch" className="h-10 px-4 inline-flex items-center eyebrow !text-[var(--px-text-2)] hover:!text-white">All matches →</Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function MatchReplay() {
  const { id = '' } = useParams();
  const [replay, setReplay] = useState<Replay | null>(null);
  const [summary, setSummary] = useState<MatchSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [camera, setCamera] = useState<CameraMode>('broadcast');
  const [follow, setFollow] = useState<number | null>(null);
  const [inspect, setInspect] = useState(false);
  const [hud, setHud] = useState(true);
  const [muted, setMuted] = useState(false);
  const [banner, setBanner] = useState<FeedItem | null>(null);
  const [showEnd, setShowEnd] = useState(false);
  const [copied, setCopied] = useState(false);
  const endShown = useRef(false);
  const smallHud = useSmallHud();

  useEffect(() => {
    let c = false;
    setReplay(null); setError(null);
    api<Replay>(`/matches/${id}/replay`).then((r) => { if (!c) setReplay(r); }).catch((e) => { if (!c) setError(e?.message ?? 'Replay unavailable'); });
    api<MatchSummary>(`/matches/${id}`).then((s) => { if (!c) setSummary(s); }).catch(() => { /* optional */ });
    return () => { c = true; };
  }, [id]);

  const player = useMemo(() => (replay ? new ReplayPlayer(replay) : null), [replay]);
  const tick = useHudTick(player, 12);

  useEffect(() => {
    if (!player) return;
    if (!player.playing && player.t >= player.duration - 0.01 && !endShown.current) { endShown.current = true; setShowEnd(true); }
  }, [tick, player]);

  const onKO = useCallback((e: KOEvent) => setBanner({ id: `${e.a}-${e.t}`, ko: e, at: e.t }), []);
  const select = useCallback((i: number) => {
    setFollow(i); setInspect(true);
    setCamera((c) => (c === 'free' || c === 'overview' ? c : 'follow'));
  }, []);

  const togglePlay = () => {
    if (!player) return;
    if (player.t >= player.duration - 0.01) { player.seek(0); endShown.current = false; }
    player.playing = !player.playing;
  };
  const finalKO = () => {
    if (!player || !replay) return;
    const kos = replay.events.filter((e) => e.type === 'ko');
    const last = kos[kos.length - 1];
    player.seek(Math.max(0, (last?.t ?? player.duration) - 3));
    player.speed = 0.5; player.playing = true;
    endShown.current = false; setShowEnd(false);
    setCamera((c) => (c === 'free' ? c : 'combat'));
  };

  useHudKeys({
    toggleHud: () => setHud((h) => !h), setMode: setCamera, clear: () => { setInspect(false); setFollow(null); },
    extra: (e) => {
      if (!player) return;
      if (e.key === ' ') { e.preventDefault(); togglePlay(); }
      if (e.key === 'ArrowRight') player.seek(player.t + 5);
      if (e.key === 'ArrowLeft') player.seek(player.t - 5);
    },
  });

  if (error) {
    return (
      <div className="fixed inset-0 bg-[var(--px-ink)] grid place-items-center p-6 text-center">
        <div>
          <div className="eyebrow !text-[var(--px-acc)]">Replay unavailable</div>
          <div className="mt-2 font-display text-4xl font-black">{error}</div>
          <Link to="/watch" className="mt-6 inline-block eyebrow !text-[var(--px-text-2)] hover:!text-white">← Watch</Link>
        </div>
      </div>
    );
  }
  if (!replay || !player) {
    return (
      <div className="fixed inset-0 bg-[var(--px-ink)] grid place-items-center">
        <div className="text-center">
          <div className="eyebrow">Loading replay</div>
          <div className="mt-3 h-[2px] w-40 bg-[var(--px-surface-2)] overflow-hidden"><div className="h-full w-1/3 bg-[var(--px-acc-2)] animate-pulse" /></div>
        </div>
      </div>
    );
  }

  const agents = replay.agents;
  const teams = [...new Set(agents.map((a) => a.team))].sort((a, b) => a - b);
  const names = teamNamesFrom(agents, (summary?.teams ?? []).map((t) => t?.name));
  const kosMap = new Map<number, KOEvent>();
  agents.forEach((_, i) => { const k = player.koFor(i); if (k) kosMap.set(i, k); });
  const ended = player.t >= player.duration - 0.01;
  const scores = ended ? replay.result.teamScores : tallyScores(agents, [...kosMap.values()], teams.length);
  const feedItems: FeedItem[] = [...kosMap.values()].filter((k) => tick.t - k.t < 10 && tick.t >= k.t).sort((a, b) => a.t - b.t).map((k) => ({ id: `${k.a}-${k.t}`, ko: k, at: k.t }));
  const compact = agents.length > 6 || smallHud;
  const shrinkRoster = smallHud && agents.length > 4;
  const sel = follow != null ? agents[follow] : null;
  const selStats = sel ? replay.result.agentStats?.find((s) => s.agentId === sel.id) : undefined;
  const share = async () => {
    try { await navigator.clipboard.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* ignore */ }
  };

  return (
    <div className="fixed inset-0 bg-[var(--px-ink)] overflow-hidden select-none">
      <BattleStage
        className="absolute inset-0" source={player} arena={replay.config.arena ?? 'titanium'} camera={camera} follow={follow} muted={muted}
        onKO={onKO} onSelectAgent={select}
      />
      {hud && !showEnd && (
        <div className="absolute inset-0 pointer-events-none">
          <ScoreBar
            format={formatLabel(replay.config.format)} status={ended ? 'final' : 'replay'} time={tick.t}
            teams={teams.map((t, i) => ({ name: names[i], score: scores[t] ?? 0, color: teamColor(t) }))}
          />
          {teams.length === 2 ? (
            <>
              <div className={clsx('absolute left-3 sm:left-4 top-[104px] sm:top-[84px]', shrinkRoster && 'scale-[0.84] origin-top-left')}><Roster agents={agents} team={teams[0]} frame={tick.frame} side="left" selected={follow} onSelect={select} kos={kosMap} compact={compact} /></div>
              <div className={clsx('absolute right-3 sm:right-4 top-[104px] sm:top-[84px]', shrinkRoster && 'scale-[0.84] origin-top-right')}><Roster agents={agents} team={teams[1]} frame={tick.frame} side="right" selected={follow} onSelect={select} kos={kosMap} compact={compact} /></div>
            </>
          ) : (
            <div className={clsx('absolute left-3 sm:left-4 top-[104px] sm:top-[84px] flex flex-col gap-1', smallHud && 'scale-[0.84] origin-top-left')}>
              {teams.map((t) => <Roster key={t} agents={agents} team={t} frame={tick.frame} side="left" selected={follow} onSelect={select} kos={kosMap} compact />)}
            </div>
          )}
          <div className="absolute right-3 sm:right-4 bottom-[132px]"><KillFeed items={feedItems} agents={agents} /></div>
          <KOBanner item={banner} agents={agents} />
          {inspect && sel && follow != null && (
            <div className="absolute left-3 sm:left-4 bottom-[132px]">
              <InspectPanel agent={sel} idx={follow} frame={tick.frame} stats={selStats} onClose={() => setInspect(false)} />
            </div>
          )}
          {/* transport */}
          <div className="hud-safe-x absolute inset-x-0 bottom-0 pointer-events-auto bg-gradient-to-t from-[var(--px-ink)] via-[var(--px-ink)]/85 to-transparent pt-6 pb-[max(12px,env(safe-area-inset-bottom))]">
            <div className="flex items-center gap-3">
              <HudButton onClick={togglePlay} title="Play / pause (Space)" className="hud-touch !min-w-[72px]">{player.playing ? 'Pause' : ended ? 'Replay' : 'Play'}</HudButton>
              <span className="font-num text-sm text-[var(--px-text-2)] tabular-nums w-[92px]">{clock(tick.t)} / {clock(player.duration)}</span>
              <div className="flex-1"><Timeline player={player} t={tick.t} events={replay.events} /></div>
            </div>
            {/* one swipeable row on phones (edge fade shows there's more); wraps on larger screens */}
            <ScrollStrip className="mt-2" scrollerClassName="hud-strip items-center gap-1">
              <div className="flex shrink-0 gap-1">
                {SPEEDS.map((s) => (
                  <HudButton key={s} active={player.speed === s} onClick={() => { player.speed = s; }} title={`${s}× speed`} className="hud-tap">{s}×</HudButton>
                ))}
              </div>
              <span className="w-2 shrink-0" />
              <HudButton onClick={finalKO} title="Replay the final knockout at 0.5×" className="hud-tap shrink-0 whitespace-nowrap !text-[var(--px-acc)]">Final KO</HudButton>
              <span className="w-2 shrink-0" />
              <div className="hud-cams shrink-0"><CameraBar mode={camera} onMode={setCamera} /></div>
              <span className="min-w-2 flex-1" />
              <div className="flex shrink-0 gap-1">
                <MuteButton muted={muted} onToggle={() => setMuted((m) => !m)} />
                <HudButton onClick={share} className="hud-tap">{copied ? 'Copied' : 'Share'}</HudButton>
                <HudButton onClick={() => setShowEnd(true)} title="Result & stats" className="hud-tap">Result</HudButton>
                <HudButton onClick={() => setHud(false)} title="Hide HUD (H)" className="hud-tap">Hide</HudButton>
              </div>
            </ScrollStrip>
          </div>
        </div>
      )}
      {!hud && (
        <button type="button" onClick={() => setHud(true)} className="absolute bottom-3 left-3 eyebrow bg-[var(--px-ink)]/70 px-3 h-9 border border-[rgb(var(--px-text-2-rgb)_/_0.16)]">Show HUD (H)</button>
      )}
      {showEnd && (
        <WinnerScreen
          replay={replay} names={names} teams={teams} summary={summary}
          onReplay={() => { player.seek(0); player.speed = 1; player.playing = true; endShown.current = false; setShowEnd(false); }}
          onClose={() => setShowEnd(false)}
        />
      )}
    </div>
  );
}
