/** ProxPlay Turbo Drift broadcast HUD: positions tower, lap counter, gaps, boost meters, minimap, race banners. */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  TURBO_FRAME_STRIDE as S, TurboField as F, TurboFlag, TURBO_START_T, getTurboTrack, turboTrackPose, type GameEvent, type KartConfig,
} from '@vortrix/sim';
import { teamColor } from '../../three/battle/constants';
import { GameTitle, Panel, StatusPill, cleanName } from '../common/hudkit';
import { clock } from '../common/stage';
import type { GameHudProps } from '../common/hudTypes';
import { kartConfigOf, venueLook } from './look';

const CHASSIS_LABEL: Record<string, string> = { volt: 'Volt', razor: 'Razor', flux: 'Flux', surge: 'Surge' };
const kmh = (v: number) => Math.round(v * 3.6);
const fmtLap = (s: number) => (s > 0 ? `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}` : '--');

/** Track outline + kart dots (SVG, recomputed at HUD tick rate). */
const MiniMap = memo(function MiniMap({ venue, frame, colors, follow, small }: { venue?: string; frame: number[]; colors: string[]; follow: number | null; small: boolean }) {
  const tr = useMemo(() => getTurboTrack(venue), [venue]);
  const { path, view } = useMemo(() => {
    const b = tr.bounds, pad = 14;
    let p = '';
    for (let s = 0; s <= tr.length; s += 4) p += `${s ? 'L' : 'M'}${(tr.x[s] - b.minX + pad).toFixed(1)} ${(tr.z[s] - b.minZ + pad).toFixed(1)}`;
    return { path: p + 'Z', view: { w: b.maxX - b.minX + pad * 2, h: b.maxZ - b.minZ + pad * 2, ox: b.minX - pad, oz: b.minZ - pad } };
  }, [tr]);
  const pose = useMemo(() => ({ x: 0, y: 0, z: 0, h: 0, bank: 0 }), []);
  const start = turboTrackPose(tr, 0, 0, { ...pose });
  const w = small ? 120 : 210;
  return (
    <svg viewBox={`0 0 ${view.w} ${view.h}`} width={w} height={(w * view.h) / view.w} className="drop-shadow-[0_0_8px_rgba(0,0,0,0.8)]" aria-hidden>
      <path d={path} fill="none" stroke="#07090e" strokeOpacity={0.85} strokeWidth={14} strokeLinejoin="round" />
      <path d={path} fill="none" stroke="#C8D0DC" strokeOpacity={0.55} strokeWidth={5} strokeLinejoin="round" />
      <rect x={start.x - view.ox - 2} y={start.z - view.oz - 9} width={4} height={18} fill="#fff" transform={`rotate(${(start.h * 180) / Math.PI} ${start.x - view.ox} ${start.z - view.oz})`} />
      {colors.map((c, i) => {
        if (!frame.length) return null;
        const p = turboTrackPose(tr, frame[i * S + F.Dist], frame[i * S + F.D], pose);
        const me = follow === i;
        return <circle key={i} cx={p.x - view.ox} cy={p.z - view.oz} r={me ? 11 : 8} fill={c} stroke={me ? '#fff' : '#07090e'} strokeWidth={me ? 4 : 3} />;
      })}
    </svg>
  );
});

function BoostBar({ v, on, color }: { v: number; on: boolean; color: string }) {
  return (
    <div className="h-[3px] w-full bg-[var(--px-surface-2)]" style={{ transform: 'skewX(-20deg)' }}>
      <div className="h-full transition-[width] duration-150" style={{ width: `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`, background: on ? '#9ff3ff' : color, boxShadow: on ? '0 0 8px #9ff3ff' : undefined }} />
    </div>
  );
}

interface Banner { key: string; big: string; small?: string; color: string }
interface FeedItem { key: string; t: number; html: [string, string, string | null]; colors: [string, string | null] }

export function TurboHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const parts = source.participants;
  const cfgs = useMemo(() => parts.map((p, i) => kartConfigOf(p, i)), [parts]);
  const teamMode = new Set(parts.map((p) => p.team)).size < parts.length;
  const colors = useMemo(() => cfgs.map((c, i) => (teamMode ? teamColor(parts[i].team) : c.colorPrimary)), [cfgs, parts, teamMode]);
  const tr = useMemo(() => getTurboTrack(source.venue), [source.venue]);
  const look = venueLook(source.venue);
  const f = tick.frame;
  const n = parts.length;
  const has = f.length >= n * S;
  const order = useMemo(() => {
    const idx = parts.map((_, i) => i);
    if (has) idx.sort((a, b) => f[a * S + F.Pos] - f[b * S + F.Pos]);
    return idx;
  }, [f, has, parts]);
  const leader = order[0] ?? 0;
  const lapOf = (i: number) => (has ? Math.min(tr.laps, Math.max(1, Math.floor(f[i * S + F.Dist] / tr.length) + 1)) : 1);
  const leadLap = lapOf(leader);
  const raceT = Math.max(0, tick.t - TURBO_START_T);
  const focus = follow ?? leader;

  // lap times per kart from events (best / last)
  const evs = source.eventsUntilNow();
  const laps = useMemo(() => {
    const best = new Array(n).fill(-1), last = new Array(n).fill(-1);
    for (const e of evs) if (e.type === 'lap' || e.type === 'finish') {
      const a = Number(e.a), lt = Number(e.type === 'lap' ? e.time : e.lap);
      if (!(lt > 0)) continue;
      last[a] = lt; if (best[a] < 0 || lt < best[a]) best[a] = lt;
    }
    return { best, last };
  }, [evs, evs.length, n]); // eslint-disable-line react-hooks/exhaustive-deps

  // feed (overtakes, mines, spins) in the last 6 s
  const feed: FeedItem[] = [];
  for (let k = evs.length - 1; k >= 0 && feed.length < (small ? 2 : 4); k--) {
    const e = evs[k] as GameEvent & { a?: number; b?: number; by?: number | null; pos?: number };
    if (tick.t - e.t > 6) break;
    const nm = (i: number | null | undefined) => (i != null && parts[i] ? cleanName(parts[i].name) : '');
    if (e.type === 'overtake') feed.unshift({ key: `o${e.t}${e.a}`, t: e.t, html: [nm(e.a), `passes for P${e.pos}`, nm(e.b)], colors: [colors[e.a!], colors[e.b!]] });
    else if (e.type === 'hazard_hit') feed.unshift({ key: `h${e.t}${e.a}`, t: e.t, html: [nm(e.a), 'hits a mine from', nm(e.by)], colors: [colors[e.a!], e.by != null ? colors[e.by] : null] });
    else if (e.type === 'spin' && e.cause === 'bump') feed.unshift({ key: `s${e.t}${e.a}`, t: e.t, html: [nm(e.a), 'spins out', null], colors: [colors[e.a!], null] });
  }

  // banners: lights, final lap, finish, photo finish
  const [banner, setBanner] = useState<Banner | null>(null);
  const seen = useRef(new Set<string>());
  const lastT = useRef(0);
  useEffect(() => {
    if (tick.t + 0.5 < lastT.current) seen.current.clear(); // seek back
    lastT.current = tick.t;
    for (let k = evs.length - 1; k >= 0; k--) {
      const e = evs[k];
      if (tick.t - e.t > 1.5) break;
      const key = `${e.type}${e.t}${e.a ?? ''}`;
      if (seen.current.has(key)) continue;
      let b: Banner | null = null;
      if (e.type === 'final_lap') b = { key, big: 'FINAL LAP', small: `${cleanName(parts[Number(e.a)]?.name ?? '')} leads`, color: '#FFD23F' };
      else if (e.type === 'photo_finish') b = { key, big: 'PHOTO FINISH', small: `${Number(e.gap).toFixed(3)} s`, color: '#FFFFFF' };
      else if (e.type === 'finish' && Number(e.place) === 1) b = { key, big: 'CHEQUERED FLAG', small: `${cleanName(parts[Number(e.a)]?.name ?? '')} wins`, color: colors[Number(e.a)] };
      else if (e.type === 'lead_change' && e.lastLap) b = { key, big: 'NEW LEADER', small: cleanName(parts[Number(e.a)]?.name ?? ''), color: colors[Number(e.a)] };
      if (b) { seen.current.add(key); setBanner(b); }
    }
  }, [tick.n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 2800); return () => clearTimeout(id); }, [banner]);

  const lights = tick.t < TURBO_START_T + 0.9 ? (tick.t < 0.6 ? 0 : tick.t < 1.2 ? 1 : tick.t < 1.8 ? 2 : tick.t < TURBO_START_T ? 3 : 4) : -1;
  const fo = focus * S;
  const fSpeed = has ? f[fo + F.Speed] : 0;
  const fBoost = has ? f[fo + F.Boost] : 0;
  const fFlags = has ? f[fo + F.Flags] | 0 : 0;
  const finished = (i: number) => has && ((f[i * S + F.Flags] | 0) & TurboFlag.Finished) !== 0;
  const rowH = small ? 'h-[22px]' : 'h-[27px]';

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      {/* title, lap counter, race clock */}
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="TURBO DRIFT" sub={
          <div className="mt-1 flex items-center gap-3 bg-[var(--px-ink)]/80 px-3 py-1">
            <span className="text-[10px] tracking-[0.2em] text-[var(--px-muted)]">LAP</span>
            <span className="font-num text-xl sm:text-2xl font-semibold leading-none text-white tabular-nums">{leadLap}<span className="text-[var(--px-muted)] text-sm">/{tr.laps}</span></span>
            <span className="font-num text-sm sm:text-base leading-none text-[var(--px-text-2)] tabular-nums">{clock(raceT)}</span>
            <StatusPill status={status} />
          </div>
        } />
      </div>

      {/* positions tower */}
      <div className={`absolute left-2 sm:left-3 top-[92px] sm:top-3 ${small ? 'w-[150px]' : 'w-[268px]'}`}>
        <Panel color={look.accent} side="left">
          <div className={`flex items-center justify-between ${small ? 'px-2 py-0.5' : 'px-2.5 py-1'}`}>
            <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-muted)]">{teamMode ? 'TEAM RACE' : 'STANDINGS'}</span>
            {!small && <span className="text-[9px] tracking-[0.18em] text-[var(--px-muted)] uppercase">{look.label}</span>}
          </div>
          <div className="flex flex-col pb-1">
            {order.map((i, rank) => {
              const o = i * S;
              const fl = has ? f[o + F.Flags] | 0 : 0;
              const gap = has ? f[o + F.Gap] : 0;
              const lapsDown = has ? Math.floor((f[leader * S + F.Dist] - f[o + F.Dist]) / tr.length) : 0;
              const gapTxt = rank === 0 ? (finished(i) ? 'WINNER' : 'LEADER') : lapsDown >= 1 && !finished(i) ? `+${lapsDown} LAP` : `+${gap.toFixed(gap < 10 ? 3 : 1)}`;
              return (
                <button key={i} type="button" onClick={() => onSelect(i)} aria-pressed={follow === i}
                  className={`pointer-events-auto relative flex items-center gap-1.5 ${rowH} pl-1.5 pr-2 text-left transition-colors ${follow === i ? 'bg-white/12' : 'hover:bg-white/6'}`}
                  style={{ transition: 'transform 300ms' }}>
                  <span className={`font-num font-bold tabular-nums text-center ${small ? 'w-4 text-[11px]' : 'w-5 text-[13px]'} ${rank === 0 ? 'text-[#FFD23F]' : 'text-[var(--px-text)]'}`}>{rank + 1}</span>
                  <span className="w-[3px] self-stretch my-1" style={{ background: colors[i], boxShadow: `0 0 6px ${colors[i]}` }} />
                  <span className="flex-1 min-w-0">
                    <span className={`block truncate font-semibold text-[var(--px-text)] ${small ? 'text-[10px]' : 'text-[12px]'}`}>{cleanName(parts[i].name)}</span>
                    {!small && <BoostBar v={has ? f[o + F.Boost] : 0} on={(fl & TurboFlag.Boosting) !== 0} color={colors[i]} />}
                  </span>
                  {!small && (
                    <span className="flex gap-[2px] mr-1" title="Ion mines left">
                      {Array.from({ length: has ? f[o + F.Charges] : 0 }, (_, k) => <span key={k} className="w-[5px] h-[5px] rotate-45 bg-[#FF3BD4]" />)}
                    </span>
                  )}
                  <span className={`font-num tabular-nums text-right ${small ? 'text-[9px] w-[44px]' : 'text-[11px] w-[62px]'} ${rank === 0 ? 'text-[#FFD23F]' : (fl & TurboFlag.Spun) ? 'text-[#FF3B2D]' : 'text-[var(--px-text-2)]'}`}>
                    {finished(i) && rank > 0 ? `+${gap.toFixed(3)}` : (fl & TurboFlag.Spun) && rank > 0 ? 'SPIN' : gapTxt}
                  </span>
                  {finished(i) && <span className="absolute right-0 top-0 bottom-0 w-[3px] bg-[repeating-linear-gradient(0deg,#fff_0_3px,#111_3px_6px)]" />}
                </button>
              );
            })}
          </div>
        </Panel>
      </div>

      {/* focus kart dashboard */}
      <div className={`absolute right-2 sm:right-3 ${small ? 'top-[92px] w-[138px]' : 'top-3 w-[250px]'}`}>
        <Panel color={colors[focus]} side="right">
          <div className={`${small ? 'px-2 py-1.5' : 'px-3 py-2'} text-right`}>
            <div className="flex items-baseline justify-end gap-2">
              <span className="text-[9px] tracking-[0.2em] text-[var(--px-muted)]">{follow == null ? 'LEADER' : 'FOLLOWING'}</span>
              <span className="truncate font-semibold text-[12px] text-[var(--px-text)]">{cleanName(parts[focus]?.name ?? '')}</span>
            </div>
            <div className="flex items-end justify-end gap-3 mt-0.5">
              {!small && <span className="text-[10px] tracking-[0.18em] text-[var(--px-muted)] mb-1">{CHASSIS_LABEL[cfgs[focus]?.chassis] ?? ''} #{cfgs[focus]?.number}</span>}
              <span className={`font-num font-bold tabular-nums leading-none ${small ? 'text-[26px]' : 'text-[40px]'}`} style={{ color: (fFlags & TurboFlag.Boosting) ? '#9ff3ff' : '#fff', textShadow: (fFlags & TurboFlag.Boosting) ? '0 0 14px #5fe8ff' : undefined }}>{kmh(fSpeed)}</span>
              <span className="text-[10px] text-[var(--px-muted)] mb-1">KM/H</span>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <span className="text-[9px] tracking-[0.2em] text-[var(--px-muted)]">BOOST</span>
              <div className="flex-1 h-[7px] bg-[#141923] relative overflow-hidden" style={{ transform: 'skewX(-18deg)' }}>
                <div className="absolute inset-y-0 left-0 transition-[width] duration-100" style={{ width: `${Math.round(fBoost * 100)}%`, background: 'linear-gradient(90deg,#2a7bff,#5fe8ff,#e9fdff)', boxShadow: (fFlags & TurboFlag.Boosting) ? '0 0 12px #5fe8ff' : undefined }} />
              </div>
            </div>
            {!small && (
              <div className="mt-1.5 flex justify-end gap-3 text-[10px] tracking-[0.14em]">
                {(fFlags & TurboFlag.Drifting) !== 0 && <span className="text-[#FFB02D]">DRIFT</span>}
                {(fFlags & TurboFlag.Drafting) !== 0 && <span className="text-[#7fd4ff]">SLIPSTREAM</span>}
                {(fFlags & TurboFlag.Boosting) !== 0 && <span className="text-[#9ff3ff]">BOOST</span>}
                <span className="text-[var(--px-muted)]">LAST <span className="font-num text-[var(--px-text-2)]">{fmtLap(laps.last[focus])}</span></span>
                <span className="text-[var(--px-muted)]">BEST <span className="font-num text-[var(--px-text-2)]">{fmtLap(laps.best[focus])}</span></span>
              </div>
            )}
          </div>
        </Panel>
        {!small && <div className="mt-2 flex justify-end"><MiniMap venue={source.venue} frame={f} colors={colors} follow={follow} small={small} /></div>}
      </div>

      {/* event feed */}
      {feed.length > 0 && (
        <div className={`absolute right-2 sm:right-3 ${small ? 'bottom-[118px]' : 'bottom-[150px]'} flex flex-col items-end gap-1`}>
          {feed.map((it) => (
            <div key={it.key} className="flex items-center gap-1.5 bg-[var(--px-ink)]/85 border-l-2 px-2.5 py-1 text-[11px] sm:text-[12px]" style={{ borderColor: it.colors[0] }}>
              <span className="font-semibold" style={{ color: it.colors[0] }}>{it.html[0]}</span>
              <span className="text-[var(--px-muted)] text-[10px] tracking-[0.08em] uppercase">{it.html[1]}</span>
              {it.html[2] && <span className="font-semibold" style={{ color: it.colors[1] ?? undefined }}>{it.html[2]}</span>}
            </div>
          ))}
        </div>
      )}

      {/* start lights */}
      {lights >= 0 && (
        <div className="absolute left-1/2 top-[22%] -translate-x-1/2 flex gap-3 bg-[var(--px-ink)]/85 px-4 py-3 border border-white/10" role="status" aria-label={lights >= 4 ? 'Go' : `Start light ${lights}`}>
          {[0, 1, 2].map((k) => {
            const on = lights >= 4 ? 'go' : lights > k ? 'red' : 'off';
            return <span key={k} className="w-7 h-7 sm:w-9 sm:h-9 rounded-full border border-black/50" style={{ background: on === 'go' ? '#2bff88' : on === 'red' ? '#ff2a3a' : '#2a2e36', boxShadow: on === 'go' ? '0 0 22px #2bff88' : on === 'red' ? '0 0 22px #ff2a3a' : 'inset 0 2px 6px #000' }} />;
          })}
        </div>
      )}

      {banner && (
        <div key={banner.key} className="absolute left-1/2 top-[26%] -translate-x-1/2 text-center whitespace-nowrap">
          <div className="font-display font-black italic text-4xl sm:text-6xl tracking-[0.04em]" style={{ color: banner.color, textShadow: `0 0 26px ${banner.color}aa, 0 2px 0 #000` }}>{banner.big}</div>
          {banner.small && <div className="mt-1 font-display font-bold text-lg sm:text-2xl text-white" style={{ textShadow: '0 2px 8px #000' }}>{banner.small}</div>}
        </div>
      )}
    </div>
  );
}

export default TurboHud;
export type { KartConfig };
