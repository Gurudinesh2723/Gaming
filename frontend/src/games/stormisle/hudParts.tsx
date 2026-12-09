/** Storm Isle HUD parts: agents left, storm phase timer, killfeed, featured agent card, championship stage strip. */
import { memo } from 'react';
import { CUT_L, SmoothBar, cleanName } from '../common/hudkit';
import { SFL, ST, TIER_HEX, WEAPON_NAME, clock, weaponKind, weaponTier, weaponLabel } from './frames';
import type { Kill } from './track';

export function AliveCounter({ alive, total, small }: { alive: number; total: number; small: boolean }) {
  return (
    <div className="flex items-center gap-2 bg-[var(--px-ink)]/88 px-3 py-1.5" style={{ clipPath: CUT_L, borderLeft: '3px solid #3FA9FF' }}>
      <span className={`font-num font-black tabular-nums text-white leading-none ${small ? 'text-xl' : 'text-3xl'}`}>{alive}</span>
      <span className="text-[9px] sm:text-[10px] font-bold tracking-[0.2em] text-[var(--px-muted)] leading-tight">AGENTS<br />LEFT{total ? ` OF ${total}` : ''}</span>
    </div>
  );
}

export function StormTimer({ phase, closing, timer, dps, small }: { phase: number; closing: boolean; timer: number; dps: number; small: boolean }) {
  const label = phase <= 0 ? 'STORM FORMING' : phase >= 7 ? 'FINAL COLLAPSE' : closing ? `STORM ${phase} CLOSING` : `STORM ${phase} IN`;
  const col = closing ? '#B07CFF' : '#3FA9FF';
  return (
    <div className="flex items-center gap-2 bg-[var(--px-ink)]/88 px-3 py-1.5" style={{ borderBottom: `2px solid ${col}` }}>
      <span className="text-[9px] sm:text-[10px] font-bold tracking-[0.2em] whitespace-nowrap" style={{ color: col }}>{label}</span>
      <span className={`font-num font-bold tabular-nums text-white ${small ? 'text-[13px]' : 'text-[16px]'}`}>{clock(timer)}</span>
      {!small && dps > 0 && <span className="text-[10px] text-[var(--px-text-2)] whitespace-nowrap">{dps} dmg/s outside</span>}
    </div>
  );
}

const CAUSE: Record<string, string> = { storm: 'the storm', fall: 'the void', cap: 'the final collapse' };

/** re renders about five times a second (slow key) or when an elimination lands */
export const Killfeed = memo(function Killfeed({ kills, names, colors, t, small }: { slow: number; count: number; kills: Kill[]; names: string[]; colors: string[]; t: number; small: boolean }) {
  const recent = kills.filter((k) => t - k.t < 7).slice(-(small ? 3 : 6));
  return (
    <div className="flex flex-col items-end gap-1">
      {recent.map((k) => (
        <div key={`${k.t}${k.slot}`} className="flex items-center gap-1.5 bg-[var(--px-ink)]/80 px-2 py-0.5 text-[10px] sm:text-[12px] whitespace-nowrap animate-[siIn_0.25s_ease-out]"
          style={{ borderRight: `2px solid ${k.bounty ? '#FFB23F' : '#3FA9FF'}` }}>
          {k.by >= 0 ? <>
            <span className="font-semibold truncate max-w-[110px] sm:max-w-[150px]" style={{ color: colors[k.by] }}>{cleanName(names[k.by] ?? '')}</span>
            <span className="text-[var(--px-muted)]">{k.w >= 0 ? WEAPON_NAME[weaponKind(k.w)] : 'zap'}</span>
          </> : <span className="text-[#B07CFF]">{CAUSE[k.cause] ?? 'out'}</span>}
          <span className="font-semibold truncate max-w-[110px] sm:max-w-[150px] text-white/90">{cleanName(names[k.slot] ?? '')}</span>
          {k.bounty && <span className="text-[#FFB23F] font-bold">BOUNTY</span>}
        </div>
      ))}
    </div>
  );
}, (a, z) => a.slow === z.slow && a.count === z.count && a.small === z.small);

const ITEM = ['', 'Med Kit', 'Shield Cell', 'Smoke', 'Grapple', 'Scanner'];
const ITEM_HEX = ['', '#5CF2A0', '#3FA9FF', '#C8D0DC', '#FFB23F', '#21E6FF'];

export const FeaturedCard = memo(function FeaturedCard({ name, color, hp, shield, weapon, kills, state, flags, items, place, small, tag }: {
  ik?: string; name: string; color: string; hp: number; shield: number; weapon: number; kills: number; state: number; flags: number; items: number[] | undefined; place: number | null; small: boolean; tag: string;
}) {
  const out = state === ST.Out || state === ST.Down;
  const status = out ? (place ? `OUT · #${place}` : 'OUT') : state === ST.Glide ? 'GLIDING' : state === ST.Airship ? 'ON THE AIRSHIP' : state === ST.Heal ? 'HEALING' : state === ST.Loot ? 'LOOTING'
    : state === ST.Grapple ? 'GRAPPLING' : state === ST.Shoot ? 'FIGHTING' : state === ST.Waiting ? 'QUALIFIED' : state === ST.Victory ? 'CHAMPION' : flags & SFL.InStorm ? 'IN THE STORM' : 'ON THE MOVE';
  return (
    <div className={`bg-[var(--px-ink)]/90 backdrop-blur-sm px-3 py-2 ${small ? 'w-[190px]' : 'w-[250px]'}`} style={{ borderLeft: `4px solid ${color}`, clipPath: CUT_L }}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[9px] font-bold tracking-[0.22em] text-[var(--px-muted)]">{tag}</span>
        <span className="text-[9px] font-bold tracking-[0.16em]" style={{ color: out ? '#ff4d6d' : flags & SFL.Bounty ? '#FFB23F' : '#5CF2A0' }}>{flags & SFL.Bounty && !out ? 'BOUNTY' : status}</span>
      </div>
      <div className="mt-0.5 font-display font-black italic uppercase text-[15px] sm:text-[18px] leading-none truncate" style={{ color }}>{cleanName(name)}</div>
      <div className="mt-1.5 flex flex-col gap-1">
        <div className="flex items-center gap-2"><span className="w-6 text-[9px] font-bold text-[var(--px-muted)]">HP</span><div className="flex-1"><SmoothBar value={hp / 100} color={hp > 35 ? '#5CF2A0' : '#ff4d6d'} height={6} /></div><span className="w-6 text-right font-num text-[11px] text-white">{Math.round(hp)}</span></div>
        <div className="flex items-center gap-2"><span className="w-6 text-[9px] font-bold text-[var(--px-muted)]">SH</span><div className="flex-1"><SmoothBar value={shield / 50} color="#3FA9FF" height={6} /></div><span className="w-6 text-right font-num text-[11px] text-white">{Math.round(shield)}</span></div>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold truncate" style={{ color: TIER_HEX[weaponTier(weapon)] }}>{weaponLabel(weapon)}</span>
        <span className="text-[var(--px-text-2)] whitespace-nowrap"><span className="font-num font-bold text-white">{kills}</span> elims</span>
      </div>
      {!small && items && items.some((v) => v > 0) && (
        <div className="mt-1 flex flex-wrap gap-1">
          {items.map((v, k) => k > 0 && v > 0 && <span key={k} className="px-1.5 py-px text-[9px] font-bold tracking-wide bg-white/5" style={{ color: ITEM_HEX[k] }}>{ITEM[k]} {v}</span>)}
        </div>
      )}
    </div>
  );
});

export function StageStrip({ stage, titles, small }: { stage: number; titles: string[]; small: boolean }) {
  const steps = [{ k: 0, label: small ? 'Lobbies' : 'Qualifier lobbies', sub: '100 to 20' }, { k: 1, label: 'Final Storm', sub: '20 to podium' }];
  void titles;
  return (
    <div className="flex items-stretch gap-1">
      {steps.map((s) => (
        <div key={s.k} className="px-2 py-1 text-center" style={{ background: s.k === stage ? '#3FA9FF22' : 'rgb(var(--px-ink-rgb) / 0.80)', borderBottom: `2px solid ${s.k === stage ? '#3FA9FF' : s.k < stage ? '#5CF2A0' : '#2a3140'}` }}>
          <div className="text-[9px] sm:text-[10px] font-bold tracking-[0.14em] uppercase whitespace-nowrap" style={{ color: s.k === stage ? '#fff' : '#8A93A3' }}>{s.label}</div>
          {!small && <div className="text-[9px] text-[var(--px-muted)] whitespace-nowrap">{s.sub}</div>}
        </div>
      ))}
    </div>
  );
}
