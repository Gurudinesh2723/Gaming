import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import type { TopClass } from '@vortrix/sim';
import { ArenaFrame, ErrorBlock, LoadingBlock, PageHeader } from '../../arena/ui';
import { fmtDate, useApi } from '../../arena/data';
import { TopCard } from '../../collection/TopCard';
import { ScrollStrip } from '../../components/ScrollStrip';
import { CLASS_TONE, type CollectionResponse, type SigTop } from '../../collection/data';

type SortKey = 'rank' | 'attack' | 'defense' | 'stamina' | 'speed';
const SORTS: { id: SortKey; label: string }[] = [
  { id: 'rank', label: 'Rank' }, { id: 'attack', label: 'Attack' }, { id: 'defense', label: 'Defense' }, { id: 'stamina', label: 'Stamina' }, { id: 'speed', label: 'Speed' },
];
const CLASSES: ('all' | TopClass)[] = ['all', 'attack', 'defense', 'stamina', 'balance'];

function Chip({ on, onClick, children, color }: { on: boolean; onClick: () => void; children: React.ReactNode; color?: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={clsx('h-11 sm:h-9 shrink-0 whitespace-nowrap px-3.5 rounded-[3px] border text-[12px] font-semibold uppercase tracking-[0.12em] transition-colors inline-flex items-center gap-2',
        on ? 'border-titanium/60 text-premium bg-white/[0.06]' : 'border-line text-muted hover:text-premium hover:border-titanium/30')}>
      {color && <span className="h-1.5 w-1.5 rotate-45" style={{ background: color }} aria-hidden />}
      {children}
    </button>
  );
}

export default function Collection() {
  useEffect(() => { document.title = 'Spin Signature Collection · ProxPlay'; }, []);
  const [params, setParams] = useSearchParams();
  const cls = (params.get('class') ?? 'all') as 'all' | TopClass;
  const sort = (params.get('sort') ?? 'rank') as SortKey;
  const q = useApi<CollectionResponse>('/collection');
  const setParam = (k: string, v: string, def: string) => { v === def ? params.delete(k) : params.set(k, v); setParams(params, { replace: true }); };

  const tops = useMemo(() => {
    const all = q.data?.tops ?? [];
    const list = cls === 'all' ? all : all.filter((t) => t.top.topClass === cls);
    const rankOf = (t: SigTop) => t.benchmark?.rank ?? 99;
    return [...list].sort((a, b) => (sort === 'rank' ? rankOf(a) - rankOf(b) : b.stats[sort] - a.stats[sort] || rankOf(a) - rankOf(b)));
  }, [q.data, cls, sort]);
  const meta = q.data?.benchmark;

  return (
    <ArenaFrame>
      <PageHeader eyebrow="Signature Collection" title={<>Fifteen originals.<br className="hidden sm:block" /> Pick one. Make it yours.</>}
        lead="Every signature top is free and equally available. Ranks are not opinions: each top fought every other in authoritative 1v1 duels, and the rating is fitted from those results. Use one as your agent’s Spin loadout, then fine tune its parts in the loadout editor." />

      {meta && (
        <div className="mb-8 grid grid-cols-2 md:grid-cols-4 border border-line rounded-[4px] divide-x divide-y md:divide-y-0 divide-[color:var(--line)]">
          {[
            ['Benchmark duels', meta.totalMatches.toLocaleString()],
            ['Format', `${meta.format} · ${meta.seeds} seeds / pairing`],
            ['Rules version', meta.rulesVersion],
            ['Computed', fmtDate(meta.computedAt)],
          ].map(([k, v]) => (
            <div key={k} className="px-4 py-3 min-w-0">
              <div className="eyebrow !text-[10px] mb-1">{k}</div>
              <div className="font-num text-[18px] font-semibold text-premium truncate">{v}</div>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-6">
        <ScrollStrip bleed="px-4" activeKey={cls}>
          <div role="group" aria-label="Filter by class" className="flex shrink-0 gap-2 sm:shrink sm:flex-wrap">
            {CLASSES.map((c) => (
              <Chip key={c} on={cls === c} onClick={() => setParam('class', c, 'all')} color={c === 'all' ? undefined : CLASS_TONE[c]}>{c === 'all' ? 'All classes' : c}</Chip>
            ))}
          </div>
        </ScrollStrip>
        <ScrollStrip bleed="px-4" activeKey={sort}>
          <div role="group" aria-label="Sort" className="flex shrink-0 items-center gap-2 sm:shrink sm:flex-wrap">
            <span className="eyebrow !text-[10px] mr-1">Sort</span>
            {SORTS.map((s) => <Chip key={s.id} on={sort === s.id} onClick={() => setParam('sort', s.id, 'rank')}>{s.label}</Chip>)}
          </div>
        </ScrollStrip>
      </div>

      {q.loading && !q.data && <LoadingBlock label="Loading collection (the first load runs the benchmark, which takes a few seconds)" />}
      {q.error && !q.data && <ErrorBlock message={q.error} onRetry={q.reload} />}
      {q.data && (
        <>
          <div className="eyebrow !text-[10px] mb-3">{tops.length} top{tops.length === 1 ? '' : 's'}</div>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {tops.map((t, i) => <li key={t.id} className="flex"><div className="flex-1 flex flex-col [&>a]:flex-1"><TopCard t={t} priority={i < 4} /></div></li>)}
          </ul>
          {meta && <p className="mt-8 text-[12px] text-muted max-w-3xl">{meta.method} Rarity tiers are cosmetic only. Every top is free, and adopting one creates an ordinary agent you can retrain and edit.</p>}
        </>
      )}
    </ArenaFrame>
  );
}
