/** Broadcast HUD shared by live viewer + replay. Pure presentation of server data. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { FRAME_STRIDE, FrameField, KO_POINTS, type AgentMatchStats, type FormatId, type KOKind, type ReplayAgentMeta } from '@vortrix/sim';
import { CAMERA_MODES, teamColor, type CameraMode } from './constants';
import type { BattleSource, KOEvent } from './source';

const S = FRAME_STRIDE;
const CLASS_ABBR: Record<string, string> = { attack: 'ATK', defense: 'DEF', stamina: 'STA', balance: 'BAL' };
export const KO_LABEL: Record<KOKind, string> = { 'ring-out': 'Ring out', 'spin-out': 'Spin out', burst: 'Burst' };

export function formatLabel(f: FormatId | string | undefined) {
  if (!f) return 'Match';
  if (f.startsWith('ffa')) return `Free-for-all · ${f.slice(3)}`;
  if (f === '1v1') return '1v1 Duel';
  return `${f.toUpperCase()} Team battle`;
}

export function clock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Poll a source at ~10 Hz for HUD values (avoids 60fps React renders). */
export function useHudTick(source: BattleSource | null, hz = 10) {
  const [tick, setTick] = useState<{ t: number; frame: number[] }>({ t: 0, frame: [] });
  useEffect(() => {
    if (!source) return;
    let lastT = -1;
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return; // nothing to show in a background tab
      if (source.t === lastT) return; // paused / not advancing → no React render
      const frame: number[] = [];
      if (source.sample(frame)) { lastT = source.t; setTick({ t: source.t, frame }); }
    }, 1000 / hz);
    return () => clearInterval(id);
  }, [source, hz]);
  return tick;
}

/** Display tally of KO points from server events (official result comes from the server only). */
export function tallyScores(agents: ReplayAgentMeta[], kos: KOEvent[], teamCount: number) {
  const scores = Array.from({ length: Math.max(2, teamCount) }, () => 0);
  for (const k of kos) {
    const victim = agents[k.a];
    if (!victim) continue;
    let team: number | null = k.by != null ? agents[k.by]?.team ?? null : null;
    if (team == null && teamCount === 2) team = 1 - victim.team;
    if (team != null && team !== victim.team) scores[team] += KO_POINTS[k.kind];
  }
  return scores;
}

export function teamNamesFrom(agents: ReplayAgentMeta[], given?: (string | undefined)[]) {
  const teams = [...new Set(agents.map((a) => a.team))].sort((a, b) => a - b);
  const duel = teams.length === 2 && agents.length === 2; // 1v1: name each side after its agent
  return teams.map((t, i) => (duel ? agents.find((a) => a.team === t)?.name : undefined) || given?.[t] || (teams.length === 2 ? (i === 0 ? 'Blue side' : 'Orange side') : agents.find((a) => a.team === t)?.name || `Team ${t + 1}`));
}

// ------------------------------------------------------------------ pieces
export function HudButton({ active, children, onClick, title, className = '' }: { active?: boolean; children: ReactNode; onClick?: () => void; title?: string; className?: string }) {
  return (
    <button
      type="button" title={title} onClick={onClick}
      className={`h-9 min-w-9 px-3 text-[11px] font-semibold uppercase tracking-[0.16em] border transition-colors ${active ? 'bg-[#F5F7FA] text-[#090B10] border-[#F5F7FA]' : 'bg-[#090B10]/80 text-[#C8D0DC] border-[rgba(200,208,220,0.16)] hover:border-[rgba(200,208,220,0.45)] hover:text-white'} ${className}`}
    >{children}</button>
  );
}

export function ScoreBar({ format, teams, time, remaining, status, backTo = '/arena' }: {
  format: string; teams: { name: string; score: number; color: string }[]; time: number; remaining?: number | null;
  status: 'live' | 'replay' | 'final' | 'connecting'; backTo?: string;
}) {
  const two = teams.length === 2;
  const statusEl = status === 'live'
    ? <span className="inline-flex items-center gap-1.5 text-[#FF632D]"><span className="w-1.5 h-1.5 rounded-full bg-[#FF632D] animate-pulse" />Live</span>
    : status === 'final' ? <span className="text-[#D9AD59]">Final</span> : status === 'connecting' ? <span>Connecting</span> : <span className="text-[#2478FF]">Replay</span>;
  return (
    <div className="pointer-events-none absolute top-0 inset-x-0 flex items-start justify-between gap-3 p-3 sm:p-4">
      <Link to={backTo} className="pointer-events-auto eyebrow !text-[#C8D0DC] hover:!text-white h-9 inline-flex items-center px-3 border border-[rgba(200,208,220,0.16)] bg-[#090B10]/80">← Arena</Link>
      <div className="flex flex-col items-center">
        <div className="flex items-stretch bg-[#090B10]/90 border border-[rgba(200,208,220,0.14)]">
          {two ? (
            <>
              <TeamCell name={teams[0].name} score={teams[0].score} color={teams[0].color} align="right" />
              <div className="px-3 sm:px-5 py-1.5 flex flex-col items-center justify-center border-x border-[rgba(200,208,220,0.14)] min-w-[86px]">
                <div className="font-num text-2xl sm:text-3xl font-semibold leading-none text-white">{clock(remaining ?? time)}</div>
                <div className="eyebrow !text-[9px] mt-1">{statusEl}</div>
              </div>
              <TeamCell name={teams[1].name} score={teams[1].score} color={teams[1].color} align="left" />
            </>
          ) : (
            <div className="px-5 py-1.5 flex items-center gap-4">
              <div className="font-num text-2xl sm:text-3xl font-semibold leading-none">{clock(remaining ?? time)}</div>
              <div className="eyebrow !text-[9px]">{statusEl}</div>
            </div>
          )}
        </div>
        <div className="eyebrow !text-[9px] mt-1.5 bg-[#090B10]/70 px-2 py-0.5">{format}</div>
      </div>
      <div className="w-[84px]" />
    </div>
  );
}

function TeamCell({ name, score, color, align }: { name: string; score: number; color: string; align: 'left' | 'right' }) {
  return (
    <div className={`flex items-center gap-3 px-3 sm:px-4 py-1.5 ${align === 'right' ? 'flex-row' : 'flex-row-reverse'}`}>
      <div title={name} className={`hidden sm:block max-w-[180px] truncate text-nowrap font-display text-lg font-extrabold tracking-wide ${align === 'right' ? 'text-right' : 'text-left'}`}>{name.replace(/\s*\(demo\)/gi, '')}</div>
      <div className="w-1 self-stretch" style={{ background: color }} />
      <div className="font-num text-3xl sm:text-4xl font-semibold leading-none" style={{ color }}>{score}</div>
    </div>
  );
}

export function Roster({ agents, team, frame, side, selected, onSelect, kos, compact }: {
  agents: ReplayAgentMeta[]; team: number; frame: number[]; side: 'left' | 'right'; selected: number | null;
  onSelect: (i: number) => void; kos: Map<number, KOEvent>; compact?: boolean;
}) {
  const color = teamColor(team);
  const rows = agents.map((a, i) => ({ a, i })).filter((r) => r.a.team === team);
  return (
    <div className={`pointer-events-auto flex flex-col gap-1 w-[150px] sm:w-[200px] ${side === 'right' ? 'items-end' : ''}`}>
      {rows.map(({ a, i }) => {
        const alive = frame.length ? frame[i * S + FrameField.Alive] > 0.5 : true;
        const spin = frame.length ? Math.max(0, Math.min(1, frame[i * S + FrameField.Spin])) : 1;
        const ko = kos.get(i);
        const sel = selected === i;
        return (
          <button
            key={a.id + i} type="button" onClick={() => onSelect(i)}
            className={`w-full text-left bg-[#090B10]/85 border ${sel ? 'border-[#F5F7FA]' : 'border-[rgba(200,208,220,0.1)] hover:border-[rgba(200,208,220,0.35)]'} ${alive ? '' : 'opacity-45'} transition-colors`}
          >
            <div className={`flex items-center gap-2 px-2 ${compact ? 'py-1' : 'py-1.5'} ${side === 'right' ? 'flex-row-reverse text-right' : ''}`}>
              <span className="w-[3px] self-stretch" style={{ background: color }} />
              <span className="flex-1 min-w-0">
                <span className="block truncate text-[12px] font-semibold text-[#F5F7FA] leading-tight">{a.name}</span>
                <span className="block text-[10px] tracking-[0.14em] uppercase text-[#8A93A3] leading-tight">
                  {CLASS_ABBR[a.top.topClass] ?? a.top.topClass}{!alive && ko ? ` · ${KO_LABEL[ko.kind]}` : ''}
                </span>
              </span>
              <span className="font-num text-[13px] text-[#C8D0DC] w-7 text-right tabular-nums">{alive ? Math.round(spin * 100) : '✕'}</span>
            </div>
            <div className="h-[3px] bg-[#252B36] mx-2 mb-1.5" style={{ direction: side === 'right' ? 'rtl' : 'ltr' }}>
              <div className="h-full transition-[width] duration-150" style={{ width: `${alive ? spin * 100 : 0}%`, background: spin < 0.25 ? '#FF632D' : color }} />
            </div>
          </button>
        );
      })}
    </div>
  );
}

export interface FeedItem { id: string; ko: KOEvent; at: number }

export function KillFeed({ items, agents }: { items: FeedItem[]; agents: ReplayAgentMeta[] }) {
  return (
    <div className="pointer-events-none flex flex-col items-end gap-1">
      {items.slice(-4).map((it) => {
        const v = agents[it.ko.a], k = it.ko.by != null ? agents[it.ko.by] : null;
        return (
          <div key={it.id} className="flex items-center gap-2 bg-[#090B10]/85 border border-[rgba(200,208,220,0.1)] px-2.5 py-1 text-[12px]">
            {k && <span className="font-semibold" style={{ color: teamColor(k.team) }}>{k.name}</span>}
            {k && <span className="text-[#8A93A3]">✕</span>}
            <span className="font-semibold line-through decoration-1 opacity-80" style={{ color: v ? teamColor(v.team) : undefined }}>{v?.name}</span>
            <span className="text-[#8A93A3] text-[10px] tracking-[0.16em] uppercase">· {KO_LABEL[it.ko.kind]}</span>
            <span className="font-num text-[#D9AD59]">+{KO_POINTS[it.ko.kind]}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Large, brief elimination callout. */
export function KOBanner({ item, agents }: { item: FeedItem | null; agents: ReplayAgentMeta[] }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!item) return;
    setShow(true);
    const id = setTimeout(() => setShow(false), 2200);
    return () => clearTimeout(id);
  }, [item]);
  if (!item) return null;
  const v = agents[item.ko.a];
  return (
    <div className={`pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-[22%] text-center transition-all duration-300 ${show ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'}`}>
      <div className="font-display font-black text-5xl sm:text-7xl text-white" style={{ textShadow: '0 2px 30px rgba(0,0,0,0.6)' }}>{KO_LABEL[item.ko.kind]}</div>
      <div className="mt-2 inline-flex items-center gap-2 bg-[#090B10]/85 px-3 py-1">
        <span className="w-2 h-2" style={{ background: v ? teamColor(v.team) : '#fff' }} />
        <span className="text-sm font-semibold">{v?.name}</span>
        <span className="eyebrow !text-[#D9AD59]">+{KO_POINTS[item.ko.kind]}</span>
      </div>
    </div>
  );
}

// Phone labels: whole short words rather than 3-letter stubs ("BRO", "COM") that read as cut-off text
const SHORT_CAM: Partial<Record<CameraMode, string>> = { broadcast: 'TV', overview: 'Top', follow: 'Follow', combat: 'Fight', cinematic: 'Cine', free: 'Free' };

export function CameraBar({ mode, onMode }: { mode: CameraMode; onMode: (m: CameraMode) => void }) {
  return (
    <div className="pointer-events-auto flex flex-wrap gap-1">
      {CAMERA_MODES.map((m) => (
        <HudButton key={m.id} active={mode === m.id} onClick={() => onMode(m.id)} title={`${m.label} camera (${m.key})`}>
          <span className="hidden sm:inline">{m.label}</span><span className="sm:hidden">{SHORT_CAM[m.id] ?? m.label}</span>
        </HudButton>
      ))}
    </div>
  );
}

function StatBar({ label, v, color }: { label: string; v: number; color: string }) {
  return (
    <div className="flex items-center gap-2 text-[11px]">
      <span className="w-20 eyebrow !text-[9px]">{label}</span>
      <div className="flex-1 h-[3px] bg-[#252B36]"><div className="h-full" style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%`, background: color }} /></div>
      <span className="font-num w-7 text-right text-[#C8D0DC]">{Math.round(v * 100)}</span>
    </div>
  );
}

export function InspectPanel({ agent, idx, frame, stats, onClose }: {
  agent: ReplayAgentMeta; idx: number; frame: number[]; stats?: AgentMatchStats; onClose: () => void;
}) {
  const color = teamColor(agent.team);
  const alive = frame.length ? frame[idx * S + FrameField.Alive] > 0.5 : true;
  const spin = frame.length ? frame[idx * S + FrameField.Spin] : 1;
  const st = agent.stats;
  return (
    <div className="pointer-events-auto w-[260px] bg-[#090B10]/92 border border-[rgba(200,208,220,0.14)]">
      <div className="h-[2px]" style={{ background: color }} />
      <div className="p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="eyebrow !text-[9px]">{agent.ownerName} · {agent.preset?.replace(/-/g, ' ')}</div>
            <div className="font-display text-2xl font-extrabold truncate">{agent.name}</div>
          </div>
          <button type="button" onClick={onClose} className="text-[#8A93A3] hover:text-white text-sm px-1" aria-label="Close">✕</button>
        </div>
        <div className="mt-1 text-[11px] text-[#8A93A3] uppercase tracking-[0.12em]">
          {agent.top.topClass} · {agent.top.blade} / {agent.top.core} / {agent.top.tip}
        </div>
        <div className="mt-3 flex items-baseline gap-2">
          <span className="font-num text-3xl font-semibold" style={{ color: alive ? color : '#8A93A3' }}>{alive ? Math.round(spin * 100) : 0}</span>
          <span className="eyebrow !text-[9px]">{alive ? 'Spin energy' : 'Eliminated'}</span>
        </div>
        {st && (
          <div className="mt-3 flex flex-col gap-1.5">
            <StatBar label="Attack" v={st.attack} color={color} />
            <StatBar label="Defense" v={st.defense} color={color} />
            <StatBar label="Stamina" v={st.stamina} color={color} />
            <StatBar label="Speed" v={st.speed} color={color} />
            <StatBar label="Stability" v={st.stability} color={color} />
            <StatBar label="Burst res." v={st.burstResist} color={color} />
          </div>
        )}
        {stats && (
          <div className="mt-3 grid grid-cols-3 gap-px bg-[rgba(200,208,220,0.1)]">
            {[['Elims', stats.eliminations], ['Dmg', Math.round(stats.damageDealt)], ['Hits', stats.collisions]].map(([l, v]) => (
              <div key={l} className="bg-[#090B10] p-2"><div className="font-num text-lg leading-none">{v}</div><div className="eyebrow !text-[9px] mt-1">{l}</div></div>
            ))}
          </div>
        )}
        <Link to={`/arena/agents/${agent.id}`} className="mt-3 block eyebrow !text-[#2478FF] hover:!text-white">Agent profile →</Link>
      </div>
    </div>
  );
}

/** Shared keyboard: H toggles HUD, 1-6 camera, Esc clears selection. */
export function useHudKeys(opts: { toggleHud: () => void; setMode: (m: CameraMode) => void; clear: () => void; extra?: (e: KeyboardEvent) => void }) {
  const ref = useRef(opts);
  ref.current = opts;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key.toLowerCase();
      if (k === 'h') ref.current.toggleHud();
      else if (k === 'escape') ref.current.clear();
      else {
        const m = CAMERA_MODES.find((c) => c.key === k);
        if (m) ref.current.setMode(m.id);
        else ref.current.extra?.(e);
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
}

export function MuteButton({ muted, onToggle }: { muted: boolean; onToggle: () => void }) {
  return <HudButton active={!muted} onClick={onToggle} title="Toggle impact audio">{muted ? 'Sound off' : 'Sound on'}</HudButton>;
}
