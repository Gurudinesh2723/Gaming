import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import * as Sim from '@vortrix/sim';
import type { MatchConfig, MatchResult, ReplayAgentMeta, SimEvent } from '@vortrix/sim';
import { api, sse } from '../../lib/api';
import clsx from 'clsx';
import { ScrollStrip } from '../../components/ScrollStrip';
import { useSmallHud } from '../../arena/useSmallHud';
import { BattleStage, teamColor, type CameraMode } from '../../three/battle/BattleStage';
import { LiveFeed, type KOEvent } from '../../three/battle/source';
import {
  CameraBar, HudButton, InspectPanel, KOBanner, KillFeed, MuteButton, Roster, ScoreBar, formatLabel, tallyScores,
  teamNamesFrom, useHudKeys, useHudTick, type FeedItem,
} from '../../three/battle/hud';

interface LiveSummary { id: string; teams?: { name?: string }[] }

function timeLimitFor(config: MatchConfig | null): number | null {
  if (!config) return null;
  if (config.timeLimitSec) return config.timeLimitSec;
  const formats = (Sim as unknown as { FORMATS?: Record<string, { timeLimitSec?: number }> }).FORMATS;
  return formats?.[config.format]?.timeLimitSec ?? null;
}

export default function BattleViewer() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const feed = useMemo(() => new LiveFeed(), [id]);
  const [agents, setAgents] = useState<ReplayAgentMeta[] | null>(null);
  const [config, setConfig] = useState<MatchConfig | null>(null);
  const [result, setResult] = useState<MatchResult | null>(null);
  const [teamNames, setTeamNames] = useState<(string | undefined)[]>([]);
  const [camera, setCamera] = useState<CameraMode>('broadcast');
  const smallHud = useSmallHud();
  const [follow, setFollow] = useState<number | null>(null);
  const [inspect, setInspect] = useState(false);
  const [hud, setHud] = useState(true);
  const [muted, setMuted] = useState(false);
  const [banner, setBanner] = useState<FeedItem | null>(null);
  const [showResult, setShowResult] = useState(true);

  // Is it live? If not, go to the replay.
  useEffect(() => {
    let cancelled = false;
    api<LiveSummary[]>('/matches/live')
      .then((list) => {
        if (cancelled) return;
        const m = Array.isArray(list) ? list.find((x) => String(x.id) === id) : undefined;
        if (!m) nav(`/match/${id}`, { replace: true });
        else setTeamNames((m.teams ?? []).map((t) => t?.name));
      })
      .catch(() => { /* fall back to SSE + timeout */ });
    return () => { cancelled = true; };
  }, [id, nav]);

  useEffect(() => {
    let gotInit = false;
    const off = sse(`/matches/${id}/live`, {
      init: (d: { agents: ReplayAgentMeta[]; config: MatchConfig }) => {
        gotInit = true;
        feed.setAgents(d.agents);
        setAgents(d.agents);
        setConfig(d.config);
      },
      frame: (d: { t: number; frame: number[]; events?: SimEvent[] }) => feed.push(d.t, d.frame, d.events ?? []),
      end: (d: { result: MatchResult }) => { feed.result = d.result; setResult(d.result); },
    });
    const to = setTimeout(() => { if (!gotInit) nav(`/match/${id}`, { replace: true }); }, 6000);
    return () => { off(); clearTimeout(to); };
  }, [id, feed, nav]);

  const tick = useHudTick(agents ? feed : null);
  const kos = useMemo(() => {
    const m = new Map<number, KOEvent>();
    for (const k of feed.allKOs()) m.set(k.a, k);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, feed]);
  const feedItems = useMemo<FeedItem[]>(() => [...kos.values()].filter((k) => tick.t - k.t < 10).sort((a, b) => a.t - b.t).map((k) => ({ id: `${k.a}-${k.t}`, ko: k, at: k.t })), [kos, tick.t]);

  const onKO = useCallback((e: KOEvent) => setBanner({ id: `${e.a}-${e.t}`, ko: e, at: e.t }), []);
  const select = useCallback((i: number) => {
    setFollow((f) => (f === i && inspect ? null : i));
    setInspect(true);
    setCamera((c) => (c === 'free' || c === 'overview' ? c : 'follow'));
  }, [inspect]);

  useHudKeys({ toggleHud: () => setHud((h) => !h), setMode: setCamera, clear: () => { setInspect(false); setFollow(null); } });

  if (!agents) {
    return (
      <div className="fixed inset-0 bg-[var(--px-ink)] grid place-items-center">
        <div className="text-center">
          <div className="eyebrow">Connecting to broadcast</div>
          <div className="mt-3 h-[2px] w-40 bg-[var(--px-surface-2)] overflow-hidden"><div className="h-full w-1/3 bg-[var(--px-acc-2)] animate-pulse" /></div>
          <Link to="/watch" className="mt-6 inline-block eyebrow !text-[var(--px-text-2)] hover:!text-white">← Watch</Link>
        </div>
      </div>
    );
  }

  const teams = [...new Set(agents.map((a) => a.team))].sort((a, b) => a - b);
  const names = teamNamesFrom(agents, teamNames);
  const scores = result ? result.teamScores : tallyScores(agents, [...kos.values()], teams.length);
  const limit = timeLimitFor(config);
  const compact = agents.length > 6 || smallHud;
  const shrinkRoster = smallHud && agents.length > 4;
  const sel = follow != null ? agents[follow] : null;

  return (
    <div className="fixed inset-0 bg-[var(--px-ink)] overflow-hidden select-none">
      <BattleStage
        className="absolute inset-0" source={feed} arena={config?.arena ?? 'titanium'} camera={camera} follow={follow} muted={muted}
        onKO={onKO} onSelectAgent={select}
      />
      {hud && (
        <div className="absolute inset-0 pointer-events-none">
          <ScoreBar
            format={formatLabel(config?.format)} status={result ? 'final' : 'live'} time={tick.t}
            remaining={limit != null ? Math.max(0, limit - tick.t) : null}
            teams={teams.map((t, i) => ({ name: names[i], score: scores[t] ?? 0, color: teamColor(t) }))}
          />
          {teams.length === 2 ? (
            <>
              <div className={clsx('absolute left-3 sm:left-4 top-[104px] sm:top-[84px]', shrinkRoster && 'scale-[0.84] origin-top-left')}><Roster agents={agents} team={teams[0]} frame={tick.frame} side="left" selected={follow} onSelect={select} kos={kos} compact={compact} /></div>
              <div className={clsx('absolute right-3 sm:right-4 top-[104px] sm:top-[84px]', shrinkRoster && 'scale-[0.84] origin-top-right')}><Roster agents={agents} team={teams[1]} frame={tick.frame} side="right" selected={follow} onSelect={select} kos={kos} compact={compact} /></div>
            </>
          ) : (
            <div className={clsx('absolute left-3 sm:left-4 top-[104px] sm:top-[84px] flex flex-col gap-1', smallHud && 'scale-[0.84] origin-top-left')}>
              {teams.map((t) => <Roster key={t} agents={agents} team={t} frame={tick.frame} side="left" selected={follow} onSelect={select} kos={kos} compact />)}
            </div>
          )}
          <div className="absolute right-3 sm:right-4 bottom-[72px]"><KillFeed items={feedItems} agents={agents} /></div>
          <KOBanner item={banner} agents={agents} />
          {inspect && sel && follow != null && (
            <div className="absolute left-3 sm:left-4 bottom-[72px]">
              <InspectPanel agent={sel} idx={follow} frame={tick.frame} onClose={() => setInspect(false)} />
            </div>
          )}
          <div className="hud-safe-x absolute inset-x-0 bottom-0 pointer-events-auto pb-[max(12px,env(safe-area-inset-bottom))] sm:pb-4">
            <ScrollStrip scrollerClassName="hud-strip items-center gap-1">
              <div className="hud-cams shrink-0"><CameraBar mode={camera} onMode={setCamera} /></div>
              <div className="flex shrink-0 gap-1">
                <MuteButton muted={muted} onToggle={() => setMuted((m) => !m)} />
                <HudButton onClick={() => setHud(false)} title="Hide HUD (H)" className="hud-tap whitespace-nowrap">Hide HUD</HudButton>
              </div>
            </ScrollStrip>
          </div>
        </div>
      )}
      {!hud && (
        <button type="button" onClick={() => setHud(true)} className="absolute bottom-3 left-3 eyebrow bg-[var(--px-ink)]/70 px-3 h-9 border border-[rgb(var(--px-text-2-rgb)_/_0.16)]">Show HUD (H)</button>
      )}
      {result && showResult && (
        <div className="absolute inset-0 grid place-items-center bg-[var(--px-ink)]/70 pointer-events-auto">
          <div className="w-[min(92vw,520px)] bg-[var(--px-ink)] border border-[rgb(var(--px-text-2-rgb)_/_0.14)]">
            <div className="h-[2px] bg-[var(--px-acc)]" />
            <div className="p-6 sm:p-8 text-center">
              <div className="eyebrow !text-[var(--px-acc)]">Match final · official result</div>
              <div className="mt-3 font-display text-5xl sm:text-6xl font-black" style={{ color: result.winnerTeam != null ? teamColor(result.winnerTeam) : 'var(--px-text)' }}>
                {result.winnerTeam != null ? `${names[teams.indexOf(result.winnerTeam)] ?? `Team ${result.winnerTeam + 1}`} wins` : 'Draw'}
              </div>
              <div className="mt-3 font-num text-3xl text-[var(--px-text-2)]">{result.teamScores.join(' : ')}</div>
              <div className="mt-1 eyebrow">{result.reason.replace(/-/g, ' ')}</div>
              <div className="mt-6 flex justify-center gap-2">
                <Link to={`/match/${id}`} className="h-10 px-5 inline-flex items-center bg-[var(--px-text)] text-[var(--px-ink)] text-[12px] font-semibold uppercase tracking-[0.16em]">Watch replay</Link>
                <HudButton onClick={() => setShowResult(false)} className="!h-10">Close</HudButton>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
