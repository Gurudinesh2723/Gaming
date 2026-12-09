/** ProxPlay Smash broadcast HUD (concept: car cards with energy bars, title, venue plate, wreck feed). */
import { useEffect, useMemo, useRef, useState } from 'react';
import { SMASH_FRAME_STRIDE as S, SmashField as F, SmashFlag, SMASH_SHRINK, SMASH_OVERTIME, SMASH_TIME_LIMIT, type CarConfig, type GameEvent } from '@vortrix/sim';
import { teamColor } from '../../three/battle/constants';
import { GameTitle, Panel, SegBar, StatusPill, cleanName, pct } from '../common/hudkit';
import { clock } from '../common/stage';
import type { GameHudProps } from '../common/hudTypes';
import { venueStyle } from './venues';

const CHASSIS_LABEL: Record<string, string> = { brute: 'Brute', interceptor: 'Interceptor', tank: 'Tank', scout: 'Scout' };
const TIME_LIMIT = SMASH_TIME_LIMIT;

function cfgOf(l: unknown, i: number): CarConfig {
  const c = (l ?? {}) as Partial<CarConfig>;
  return { chassis: c.chassis ?? 'brute', colorPrimary: c.colorPrimary ?? teamColor(i), colorSecondary: c.colorSecondary ?? '#C8D0DC', livery: c.livery ?? 'solid', plate: c.plate ?? '' };
}

/** Tiny side-view car silhouette in the livery colours (SVG, no images). */
function CarGlyph({ chassis, a, b }: { chassis: string; a: string; b: string }) {
  const body = chassis === 'scout' ? 'M4 20 L10 13 L22 12 L28 6 L44 6 L50 12 L60 14 L62 20 Z'
    : chassis === 'tank' ? 'M3 20 L4 10 L18 9 L22 4 L46 4 L50 9 L62 10 L62 20 Z'
      : chassis === 'interceptor' ? 'M3 19 L8 14 L24 12 L32 6 L44 6 L52 12 L62 15 L62 19 Z'
        : 'M3 20 L5 11 L20 10 L26 5 L44 5 L50 10 L61 12 L62 20 Z';
  return (
    <svg viewBox="0 0 66 28" className="w-[54px] h-[23px] shrink-0" aria-hidden>
      <path d={body} fill={a} stroke="#0a0c10" strokeWidth="1" />
      <path d="M26 6 L44 6 L48 10 L24 10 Z" fill="#0b0f16" opacity="0.9" />
      <path d="M8 15 L58 15" stroke={b} strokeWidth="2" />
      <circle cx="15" cy="21" r="5" fill="#111" stroke="#555" /><circle cx="51" cy="21" r="5" fill="#111" stroke="#555" />
    </svg>
  );
}

function CarCard({ i, name, cfg, frame, side, selected, onSelect, small, team }: {
  i: number; name: string; cfg: CarConfig; frame: number[]; side: 'left' | 'right'; selected: boolean; onSelect: (i: number) => void; small: boolean; team: number | null;
}) {
  const o = i * S;
  const energy = frame.length ? frame[o + F.Energy] : 1;
  const boost = frame.length ? frame[o + F.Boost] : 1;
  const flags = frame.length ? frame[o + F.Flags] | 0 : 0;
  const wrecked = (flags & SmashFlag.Wrecked) !== 0;
  const color = team != null ? teamColor(team) : cfg.colorPrimary;
  const barColor = energy < 0.2 ? '#FF3B2D' : cfg.colorPrimary;
  return (
    <button type="button" onClick={() => onSelect(i)} className={`pointer-events-auto block text-left w-full transition-opacity ${wrecked ? 'opacity-50' : ''}`} aria-pressed={selected}>
      <Panel color={color} side={side} className={selected ? 'ring-1 ring-white/70' : ''}>
        <div className={`flex items-center gap-2 ${small ? 'px-2 py-1' : 'px-2.5 py-1.5'} ${side === 'right' ? 'flex-row-reverse' : ''}`}>
          {!small && <CarGlyph chassis={cfg.chassis} a={cfg.colorPrimary} b={cfg.colorSecondary} />}
          <div className="flex-1 min-w-0">
            <div className={`flex items-baseline gap-2 ${side === 'right' ? 'flex-row-reverse' : ''}`}>
              <span className={`truncate font-semibold text-[var(--px-text)] ${small ? 'text-[11px]' : 'text-[13px]'}`}>{cleanName(name)}</span>
              {wrecked && <span className="text-[9px] font-bold tracking-[0.18em] text-[#FF3B2D]">WRECKED</span>}
            </div>
            <div className={`flex items-center gap-2 mt-0.5 ${side === 'right' ? 'flex-row-reverse' : ''}`}>
              {!small && <span className="text-[9px] tracking-[0.2em] text-[var(--px-muted)] w-12 shrink-0">{CHASSIS_LABEL[cfg.chassis] ?? 'Car'}</span>}
              <div className="flex-1"><SegBar value={wrecked ? 0 : energy} color={barColor} segments={small ? 10 : 14} height={small ? 6 : 8} dir={side === 'right' ? 'rtl' : 'ltr'} /></div>
              <span className="font-num text-[13px] tabular-nums w-9 text-right" style={{ color: energy < 0.2 ? '#FF3B2D' : '#F5F7FA' }}>{wrecked ? '0%' : pct(energy)}</span>
            </div>
            {!small && (
              <div className={`mt-1 h-[2px] bg-[#141923] ${side === 'right' ? 'ml-auto' : ''}`} style={{ width: '62%' }}>
                <div className="h-full" style={{ width: pct(boost), background: (flags & SmashFlag.Boosting) ? '#9fd8ff' : '#3a6aa8', marginLeft: side === 'right' ? 'auto' : undefined }} />
              </div>
            )}
          </div>
        </div>
      </Panel>
    </button>
  );
}

interface FeedItem { key: string; t: number; text: [string, string | null]; colors: [string, string | null] }

export function SmashHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const parts = source.participants;
  const cfgs = useMemo(() => parts.map((p, i) => cfgOf(p.loadout, i)), [parts]);
  const teamMode = new Set(parts.map((p) => p.team)).size < parts.length;
  const v = venueStyle(source.venue);
  const evs = source.eventsUntilNow();
  // wreck feed (last 10 s)
  const feed: FeedItem[] = [];
  for (let k = evs.length - 1; k >= 0 && feed.length < 4; k--) {
    const e = evs[k] as GameEvent & { a?: number; by?: number | null };
    if (tick.t - e.t > 10) break;
    if (e.type === 'wreck') {
      const vic = parts[e.a as number], by = e.by != null ? parts[e.by as number] : null;
      feed.unshift({ key: `${e.a}-${e.t}`, t: e.t, text: [cleanName(vic?.name ?? '?'), by ? cleanName(by.name) : null], colors: [cfgs[e.a as number]?.colorPrimary ?? '#fff', by ? cfgs[e.by as number]?.colorPrimary ?? '#fff' : null] });
    }
  }
  // arena banners
  const [banner, setBanner] = useState<string | null>(null);
  const lastT = useRef(0);
  useEffect(() => {
    const prev = lastT.current;
    lastT.current = tick.t;
    if (tick.t < prev) return;
    if (prev < SMASH_SHRINK.start && tick.t >= SMASH_SHRINK.start) setBanner('Walls closing in');
    else if (prev < SMASH_OVERTIME.start && tick.t >= SMASH_OVERTIME.start) setBanner(`Overtime · damage ×${SMASH_OVERTIME.damageMul}`);
  }, [tick.t]);
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 2600); return () => clearTimeout(id); }, [banner]);

  const half = Math.ceil(parts.length / 2);
  const left = parts.map((_, i) => i).slice(0, half), right = parts.map((_, i) => i).slice(half);
  const remaining = Math.max(0, TIME_LIMIT - tick.t);
  const alive = parts.filter((_, i) => !(tick.frame.length && (tick.frame[i * S + F.Flags] & SmashFlag.Wrecked))).length;
  const cardW = small ? 'w-[150px]' : 'w-[290px]';

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      {/* title + timer */}
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="SMASH" sub={
          <div className="mt-1 flex items-center gap-3 bg-[var(--px-ink)]/80 px-3 py-1">
            <span className="font-num text-xl sm:text-2xl font-semibold leading-none text-white tabular-nums">{clock(remaining)}</span>
            <StatusPill status={status} />
            {!small && <span className="text-[10px] tracking-[0.18em] uppercase text-[var(--px-muted)]">{alive} running</span>}
          </div>
        } />
      </div>
      {/* car cards */}
      <div className={`absolute left-2 sm:left-3 top-[96px] sm:top-3 flex flex-col gap-1.5 ${cardW}`}>
        {left.map((i) => <CarCard key={i} i={i} name={parts[i].name} cfg={cfgs[i]} frame={tick.frame} side="left" selected={follow === i} onSelect={onSelect} small={small} team={teamMode ? parts[i].team : null} />)}
      </div>
      <div className={`absolute right-2 sm:right-3 top-[96px] sm:top-3 flex flex-col gap-1.5 ${cardW}`}>
        {right.map((i) => <CarCard key={i} i={i} name={parts[i].name} cfg={cfgs[i]} frame={tick.frame} side="right" selected={follow === i} onSelect={onSelect} small={small} team={teamMode ? parts[i].team : null} />)}
      </div>
      {/* wreck feed */}
      {feed.length > 0 && (
        <div className="absolute right-2 sm:right-3 bottom-[150px] flex flex-col items-end gap-1">
          {feed.map((it) => (
            <div key={it.key} className="flex items-center gap-2 bg-[var(--px-ink)]/85 border-l-2 border-[#FF3B2D] px-2.5 py-1 text-[12px]">
              {it.text[1] && <span className="font-semibold" style={{ color: it.colors[1] ?? undefined }}>{it.text[1]}</span>}
              {it.text[1] && <span className="text-[#FF632D] text-[10px] tracking-[0.16em]">WRECKED</span>}
              <span className="font-semibold line-through decoration-1 opacity-85" style={{ color: it.colors[0] }}>{it.text[0]}</span>
              {!it.text[1] && <span className="text-[#FF632D] text-[10px] tracking-[0.16em]">WRECKED</span>}
            </div>
          ))}
        </div>
      )}
      {banner && (
        <div className="absolute left-1/2 top-[30%] -translate-x-1/2 text-center">
          <div className="font-display font-black italic text-4xl sm:text-6xl text-[#FFB02D] animate-pulse" style={{ textShadow: '0 0 24px rgba(255,120,30,0.7)' }}>{banner}</div>
        </div>
      )}
      {/* venue plate */}
      <div className={`absolute left-1/2 -translate-x-1/2 ${small ? 'bottom-[118px]' : 'bottom-[126px]'}`}>
        <div className="relative px-8 py-1.5" style={{ clipPath: 'polygon(14px 0, calc(100% - 14px) 0, 100% 100%, 0 100%)' }}>
          <div className="absolute inset-0 bg-[var(--px-ink)]/85" />
          <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#FF3B2D] to-transparent" />
          <div className="relative font-display font-extrabold tracking-[0.12em] text-[15px] sm:text-[20px] text-white">VENUE: {v.label.toUpperCase()}</div>
        </div>
      </div>
    </div>
  );
}

export default SmashHud;
