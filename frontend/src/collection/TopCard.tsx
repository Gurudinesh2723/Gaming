import { Link } from 'react-router-dom';
import clsx from 'clsx';
import type { TopStats } from '@vortrix/sim';
import { TopPortrait } from './TopPortrait';
import { CLASS_TONE, TIER_TONE, accentOf, type SigTop } from './data';

export const STAT_ROWS: { key: keyof TopStats; label: string; short: string }[] = [
  { key: 'attack', label: 'Attack', short: 'ATK' },
  { key: 'defense', label: 'Defense', short: 'DEF' },
  { key: 'stamina', label: 'Stamina', short: 'STA' },
  { key: 'speed', label: 'Speed', short: 'SPD' },
  { key: 'stability', label: 'Stability', short: 'STB' },
  { key: 'burstResist', label: 'Burst resist', short: 'BRS' },
];

export function ColorBars({ stats, color, dense }: { stats: TopStats; color: string; dense?: boolean }) {
  return (
    <dl className={clsx('grid grid-cols-2 gap-x-5', dense ? 'gap-y-1.5' : 'gap-y-2.5')}>
      {STAT_ROWS.map((s) => {
        const v = stats[s.key];
        return (
          <div key={s.key}>
            <div className="flex items-baseline justify-between">
              <dt className="text-[10px] font-semibold tracking-[0.14em] uppercase text-muted">{dense ? s.short : s.label}</dt>
              <dd className="font-num text-[14px] font-semibold tabular-nums text-premium">{Math.round(v * 100)}</dd>
            </div>
            <div className="h-[3px] bg-carbon mt-0.5 overflow-hidden" aria-hidden>
              <div className="h-full" style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%`, background: color }} />
            </div>
          </div>
        );
      })}
    </dl>
  );
}

export function TierMark({ tier }: { tier: SigTop['rarityTier'] }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em]" style={{ color: TIER_TONE[tier] }}>
      <span className="h-1.5 w-1.5 rotate-45" style={{ background: TIER_TONE[tier] }} aria-hidden />{tier}
    </span>
  );
}

export function ClassMark({ cls }: { cls: SigTop['top']['topClass'] }) {
  return (
    <span className="inline-flex items-center h-[20px] px-1.5 rounded-[2px] border text-[10px] font-semibold uppercase tracking-[0.14em]"
      style={{ color: CLASS_TONE[cls], borderColor: `${CLASS_TONE[cls]}55`, background: `${CLASS_TONE[cls]}14` }}>{cls}</span>
  );
}

export function TopCard({ t, priority }: { t: SigTop; priority?: boolean }) {
  const accent = accentOf(t.top);
  const b = t.benchmark;
  return (
    <Link to={`/games/spin/collection/${t.id}`} aria-label={`${t.name}, ${t.top.topClass}${b ? `, benchmark rank ${b.rank}` : ''}`}
      className="group relative flex flex-col border border-line rounded-[4px] bg-graphite/50 overflow-hidden transition-[border-color,transform,box-shadow] duration-300 hover:-translate-y-1 focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ ['--acc' as string]: accent, outlineColor: accent }}>
      {/* hover glow ring in the top's own colour */}
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[4px] opacity-0 group-hover:opacity-100 transition-opacity duration-300"
        style={{ boxShadow: `inset 0 0 0 1px ${accent}88, 0 18px 50px -20px ${accent}aa` }} />
      <div className="relative">
        <TopPortrait id={t.id} top={t.top} name={t.name} interactive eager={priority} className="aspect-square" />
        <div className="absolute left-3 top-3 flex items-baseline gap-1">
          <span className="font-num text-[13px] text-muted">#</span>
          <span className="font-num font-semibold text-[34px] leading-none text-premium tabular-nums">{b ? b.rank : 'N/A'}</span>
        </div>
        <div className="absolute right-3 top-3.5"><TierMark tier={t.rarityTier} /></div>
        <div className="absolute left-3 bottom-3 flex gap-1" aria-label="Colourway">
          <span className="h-3 w-3 rounded-[1px] ring-1 ring-black/40" style={{ background: t.top.colorPrimary }} />
          <span className="h-3 w-3 rounded-[1px] ring-1 ring-black/40" style={{ background: t.top.colorSecondary }} />
        </div>
      </div>
      <div className="flex flex-col gap-3 p-4 pt-3 border-t border-line flex-1">
        <div>
          <div className="eyebrow !text-[10px] mb-1 truncate">{t.series}</div>
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-black text-[25px] leading-none text-premium truncate uppercase">{t.name}</h3>
            <ClassMark cls={t.top.topClass} />
          </div>
          <p className="mt-1.5 text-[12px] text-titanium/70 leading-snug line-clamp-1">{t.tagline}</p>
        </div>
        <div className="grid grid-cols-3 border-y border-line py-2.5">
          <div><div className="text-[10px] uppercase tracking-[0.14em] text-muted">Win rate</div><div className="font-num text-[20px] font-semibold text-premium tabular-nums">{b ? `${Math.round(b.winRate * 100)}%` : 'N/A'}</div></div>
          <div><div className="text-[10px] uppercase tracking-[0.14em] text-muted">Rating</div><div className="font-num text-[20px] font-semibold tabular-nums" style={{ color: accent }}>{b ? b.rating : 'N/A'}</div></div>
          <div><div className="text-[10px] uppercase tracking-[0.14em] text-muted">Record</div><div className="font-num text-[20px] font-semibold text-premium tabular-nums">{b ? `${b.wins}W ${b.losses}L` : 'N/A'}</div></div>
        </div>
        <ColorBars stats={t.stats} color={accent} dense />
      </div>
    </Link>
  );
}
