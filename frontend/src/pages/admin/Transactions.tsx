/** Financial command view: platform totals for a period, money over time, per segment cards and the live transactions feed. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { errMsg } from '../../lib/arena';
import { ErrorState, Skeleton } from '../../components/ui';
import { PageHeader } from '../../components/dash/DashShell';
import { HeroSkeleton, FlowPanels, PlatformHero, SegmentCards } from './TxOverview';
import { TxFeed } from './TxFeed';
import { PERIODS, PriceChip, type Overview, type Period } from './txKit';
import type { Go } from './AdminDashboard';

const OVERVIEW_POLL_MS = 15000;
const isPeriod = (v: unknown): v is Period => v === 'day' || v === 'week' || v === 'month' || v === 'all';

export default function Transactions({ go }: { go: Go }) {
  const [params, setParams] = useSearchParams();
  const [period, setPeriodState] = useState<Period>(isPeriod(params.get('period')) ? (params.get('period') as Period) : 'week');
  const [o, setO] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [category, setCategory] = useState<string>(() => (params.get('source') === 'chain' ? 'wallet' : params.get('game') ? `game:${params.get('game')}` : 'all'));
  const seq = useRef(0);
  const feedRef = useRef<HTMLDivElement>(null);
  const [init] = useState(() => ({ status: params.get('status'), q: params.get('q'), agent: params.get('agent'), user: params.get('user'), kind: params.get('kind'), source: params.get('source') }));

  const load = useCallback(async (quiet: boolean) => {
    const id = ++seq.current;
    if (!quiet) setLoading(true);
    try {
      const r = await api<Overview>(`/admin/transactions/overview?period=${period}`);
      if (id === seq.current) { setO(r); setErr(null); }
    } catch (e) {
      if (id === seq.current && !quiet) setErr(errMsg(e));
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [period]);
  useEffect(() => { load(false); }, [load]);
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, OVERVIEW_POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  const setPeriod = (p: Period) => {
    setPeriodState(p);
    setParams((prev) => { const n = new URLSearchParams(prev); n.set('period', p); return n; }, { replace: true });
  };
  const pick = (c: string) => {
    setCategory(c);
    requestAnimationFrame(() => feedRef.current?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }));
  };
  const stale = loading && !!o && o.period !== period;
  const price = o?.price.usd && o.price.usd > 0 ? o.price.usd : null;

  return (
    <div className="space-y-[clamp(20px,2.4vw,32px)]">
      <PageHeader eyebrow="Money" title="Transactions"
        sub="Every IDLE that moves on the platform: entry fees, prizes, commission and on chain wallet flow, in USD with IDLE alongside."
        actions={
          <>
            <PriceChip price={o ? o.price : null} />
            <div role="radiogroup" aria-label="Period" className="flex rounded-full border border-white/[0.09] bg-white/[0.03] p-1">
              {PERIODS.map((p) => (
                <button key={p.value} type="button" role="radio" aria-checked={period === p.value} onClick={() => setPeriod(p.value)}
                  className={clsx('inline-flex h-9 items-center whitespace-nowrap rounded-full px-[clamp(10px,1vw,16px)] text-[13px] font-semibold transition-all',
                    period === p.value ? 'bg-molten text-obsidian shadow-[0_6px_22px_-8px_rgb(var(--px-acc-rgb)_/_0.95)]' : 'text-titanium/80 hover:bg-white/[0.05] hover:text-premium')}>
                  {p.label}
                </button>
              ))}
            </div>
          </>
        } />

      {err && !o ? <ErrorState error={err} onRetry={() => load(false)} /> : !o ? (
        <>
          <HeroSkeleton />
          <div className="dash-grid-auto [--dash-min:340px]"><Skeleton className="h-[250px] w-full" /><Skeleton className="h-[250px] w-full" /></div>
        </>
      ) : (
        <>
          <PlatformHero o={o} period={o.period} stale={stale} />
          <FlowPanels o={o} stale={stale} />
          <SegmentCards o={o} onPick={pick} stale={stale} />
        </>
      )}

      <div ref={feedRef} className="scroll-mt-[72px]">
        <TxFeed go={go} price={price} games={o?.games ?? []} category={category} setCategory={setCategory} init={init} />
      </div>
    </div>
  );
}
