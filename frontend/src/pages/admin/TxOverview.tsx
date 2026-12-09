/** Platform total hero, flow charts and per segment cards for the Transactions command view. */
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import clsx from 'clsx';
import { Skeleton } from '../../components/ui';
import { SolanaLogo } from '../../components/dash/txkit';
import { GAME_BRAND } from '../../lib/games';
import { axisFmt, bucketLabel, Delta, FlowChart, fmtIdle, fmtUsd, Money, PERIODS, type GameSeg, type Overview, type Period } from './txKit';

const gameHex = (id: string) => (GAME_BRAND as Record<string, { hex: string }>)[id]?.hex ?? 'var(--px-text-2)';
const gameShort = (id: string, fallback: string) => (GAME_BRAND as Record<string, { short: string }>)[id]?.short ?? fallback;

/* ---------------------------------------------------------------- hero */
function Tile({ label, caption, children, delta, accent, live }: { label: string; caption: ReactNode; children: ReactNode; delta?: ReactNode; accent?: string; live?: boolean }) {
  return (
    <div className="group relative flex min-w-0 flex-col gap-2 rounded-[14px] border border-white/[0.06] bg-white/[0.022] p-[clamp(12px,1.1vw,16px)] transition-colors hover:border-white/[0.12] hover:bg-white/[0.035]">
      <div className="flex min-w-0 items-center gap-2">
        {accent && <span aria-hidden className="size-1.5 shrink-0 rotate-45" style={{ background: accent }} />}
        {live && <span aria-hidden className="relative flex size-2 shrink-0"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-emerald-400" /></span>}
        <span className="truncate text-[10.5px] font-semibold uppercase tracking-[0.18em] text-[color:var(--adm-ink-3)]">{label}</span>
        <span className="ml-auto shrink-0">{delta}</span>
      </div>
      <div className="min-w-0">{children}</div>
      <p className="text-[12px] leading-snug text-muted">{caption}</p>
    </div>
  );
}
const Count = ({ n }: { n: number }) => <span className="font-num text-[clamp(19px,1.4vw,23px)] font-semibold leading-none tabular-nums text-premium">{n.toLocaleString('en-US')}</span>;

export function HeroSkeleton() {
  return (
    <div className="adm-card p-[var(--dash-pad)]" aria-busy="true" aria-label="Loading platform totals">
      <Skeleton className="h-5 w-40" />
      <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)]">
        <Skeleton className="h-[220px] w-full" />
        <div className="dash-grid-auto [--dash-min:180px]">{Array.from({ length: 9 }, (_, i) => <Skeleton key={i} className="h-[104px] w-full" />)}</div>
      </div>
    </div>
  );
}

export function PlatformHero({ o, period, stale }: { o: Overview; period: Period; stale: boolean }) {
  const c = o.totals.current, p = o.totals.previous;
  const price = o.price.usd && o.price.usd > 0 ? o.price.usd : null;
  const prevLabel = PERIODS.find((x) => x.value === period)?.prev ?? '';
  const d = (cur: number, prev: number | undefined, opts: { goodWhenDown?: boolean; neutral?: boolean } = {}) => <Delta cur={cur} prev={p ? prev : null} label={`vs ${prevLabel}`} {...opts} />;
  const spark = o.series.points.map((x) => x.volume);
  const max = Math.max(1, ...spark);
  const take = c.paidIn ? (c.revenue / c.paidIn) * 100 : null;
  return (
    <section aria-labelledby="tx-hero-title" className={clsx('adm-card relative overflow-hidden transition-opacity', stale && 'opacity-60')}>
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-32 size-[420px] rounded-full bg-molten/[0.10] blur-[90px]" />
      <div aria-hidden className="pointer-events-none absolute -bottom-40 left-10 size-[380px] rounded-full bg-electric/[0.08] blur-[90px]" />
      <div className="relative grid gap-[var(--dash-gap)] p-[var(--dash-pad)] xl:grid-cols-[minmax(280px,0.9fr)_minmax(0,2.1fr)]">
        {/* headline: volume */}
        <div className="flex min-w-0 flex-col justify-between gap-5 rounded-[16px] border border-molten/20 bg-[linear-gradient(160deg,rgb(var(--px-acc-rgb)_/_0.10),rgb(var(--px-acc-rgb)_/_0.02)_45%,rgb(var(--px-acc-2-rgb)_/_0.05))] p-[clamp(16px,1.4vw,22px)]">
          <div>
            <div className="flex items-center gap-3 font-mono text-[11px] font-semibold uppercase tracking-[0.28em] text-molten"><span aria-hidden className="h-px w-6 bg-molten/70" /><span id="tx-hero-title">Platform total</span></div>
            <p className="mt-1.5 text-[12.5px] text-muted">{period === 'all' ? 'Everything since launch' : `Last ${PERIODS.find((x) => x.value === period)?.label.toLowerCase()}`}, real accounts only</p>
          </div>
          <div>
            <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--adm-ink-3)]">Volume {d(c.volume, p?.volume)}</div>
            <Money idle={c.volume} price={price} size="xl" />
            <p className="mt-2 text-[12px] text-muted">Entry fees, prizes and refunds plus on chain deposits and withdrawals. {c.txCount.toLocaleString('en-US')} movements.</p>
          </div>
          <div aria-hidden className="flex h-12 items-end gap-[2px]">
            {spark.map((v, i) => <span key={i} className="min-w-0 flex-1 rounded-t-[2px] bg-gradient-to-t from-molten/30 to-molten/80" style={{ height: `${Math.max(v ? 8 : 3, (v / max) * 100)}%`, opacity: v ? 1 : 0.25 }} />)}
          </div>
          <div className="grid grid-cols-2 gap-3 border-t border-white/[0.07] pt-4">
            <div className="min-w-0">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-[color:var(--adm-ink-3)]">Take rate</div>
              <div className="mt-1 font-num text-[20px] font-semibold tabular-nums text-premium">{take == null ? '·' : `${take.toFixed(1)}%`}</div>
              <div className="text-[11.5px] text-muted">revenue over paid in</div>
            </div>
            <div className="min-w-0">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-[color:var(--adm-ink-3)]">Live now</div>
              <div className="mt-1 font-num text-[20px] font-semibold tabular-nums text-premium">{o.live.liveMatches.toLocaleString('en-US')}</div>
              <div className="text-[11.5px] text-muted">matches running</div>
            </div>
          </div>
        </div>
        {/* tiles */}
        <div className="dash-grid-auto content-start [--dash-min:clamp(168px,13vw,210px)]">
          <Tile label="Games played" caption="Finished matches, demo traffic excluded" delta={d(c.gamesPlayed, p?.gamesPlayed)}><Count n={c.gamesPlayed} /></Tile>
          <Tile label="Agents active now" live caption={`In a match in the last ${o.live.activeWindowMinutes} min. ${o.live.agentsEverPlayed.toLocaleString('en-US')} have ever played`}><Count n={o.live.agentsActiveNow} /></Tile>
          <Tile label="Agents played" caption="Different agents that played this period" delta={d(c.agentsPlayed, p?.agentsPlayed)}><Count n={c.agentsPlayed} /></Tile>
          <Tile label="Paid in" accent="var(--px-acc-2)" caption="Entry fees players paid" delta={d(c.paidIn, p?.paidIn)}><Money idle={c.paidIn} price={price} /></Tile>
          <Tile label="Paid out" accent="var(--px-acc-hi)" caption="Prizes and refunds to players" delta={d(c.paidOut, p?.paidOut, { neutral: true })}><Money idle={c.paidOut} price={price} /></Tile>
          <Tile label="Platform revenue" accent="var(--px-acc)" caption="Commission kept by the platform" delta={d(c.revenue, p?.revenue)}><Money idle={c.revenue} price={price} /></Tile>
          <Tile label="Deposits" accent="#19C37D" caption={`${c.depositCount.toLocaleString('en-US')} credited on chain`} delta={d(c.deposits, p?.deposits)}><Money idle={c.deposits} price={price} /></Tile>
          <Tile label="Withdrawals" accent="var(--px-acc)" caption={`${c.withdrawalCount.toLocaleString('en-US')} completed on chain${o.wallet.pendingWithdrawals ? `, ${o.wallet.pendingWithdrawals} pending` : ''}`} delta={d(c.withdrawals, p?.withdrawals, { neutral: true })}><Money idle={c.withdrawals} price={price} /></Tile>
          <Tile label="Net wallet flow" caption={c.netWalletFlow >= 0 ? 'More IDLE came in than left' : 'More IDLE left than came in'} delta={d(c.netWalletFlow, p?.netWalletFlow)}><Money idle={c.netWalletFlow} price={price} sign /></Tile>
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- flow charts */
export function FlowPanels({ o, stale }: { o: Overview; stale: boolean }) {
  const price = o.price.usd && o.price.usd > 0 ? o.price.usd : null;
  const [table, setTable] = useState(false);
  const pts = o.series.points;
  const tip = (n: number) => <Money idle={n} price={price} size="sm" />;
  const total = (k: 'volume' | 'revenue') => pts.reduce((s, x) => s + x[k], 0);
  const unitLabel = { hour: 'per hour', '6h': 'per 6 hours', day: 'per day', week: 'per week' }[o.series.unit];
  const chart = (k: 'volume' | 'revenue', title: string, color: string, sub: string) => (
    <figure className="adm-card min-w-0 p-[var(--dash-pad)]">
      <figcaption className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-premium"><span aria-hidden className="h-0.5 w-4 rounded-full" style={{ background: color }} />{title}</div>
          <div className="text-[12px] text-muted">{sub}, {unitLabel}</div>
        </div>
        <Money idle={total(k)} price={price} size="sm" className="justify-end" />
      </figcaption>
      <FlowChart points={pts.map((x) => ({ t: x.t, value: x[k] }))} unit={o.series.unit} color={color} format={axisFmt(price)} tip={tip} label={`${title} ${unitLabel}`} />
    </figure>
  );
  return (
    <section aria-label="Money over time" className={clsx('space-y-2 transition-opacity', stale && 'opacity-60')}>
      <div className="dash-grid-auto [--dash-min:340px]">
        {chart('volume', 'Volume', 'var(--px-acc-2)', 'All money moved')}
        {chart('revenue', 'Platform revenue', 'var(--px-acc)', 'Commission booked')}
      </div>
      <div className="flex justify-end">
        <button type="button" onClick={() => setTable((v) => !v)} aria-expanded={table} className="text-[12px] text-muted underline-offset-4 hover:text-premium hover:underline">{table ? 'Hide data table' : 'Show data table'}</button>
      </div>
      {table && (
        <div className="adm-card max-h-[360px] overflow-auto">
          <table className="w-full text-left text-[12.5px]">
            <caption className="sr-only">Volume and revenue by period bucket</caption>
            <thead className="sticky top-0 bg-[#0D1118]"><tr className="text-[10px] uppercase tracking-[0.16em] text-[color:var(--adm-ink-3)]">{['Bucket', 'Paid in', 'Paid out', 'Deposits', 'Withdrawals', 'Volume', 'Revenue'].map((h) => <th key={h} scope="col" className="whitespace-nowrap px-4 py-2.5 font-semibold">{h}</th>)}</tr></thead>
            <tbody>
              {pts.map((x) => (
                <tr key={x.t} className="border-t border-white/[0.05] font-num tabular-nums text-titanium">
                  <th scope="row" className="whitespace-nowrap px-4 py-2 font-sans font-normal text-muted">{bucketLabel(x.t, o.series.unit, true)}</th>
                  {[x.paidIn, x.paidOut, x.deposits, x.withdrawals, x.volume, x.revenue].map((v, i) => <td key={i} className="whitespace-nowrap px-4 py-2">{fmtIdle(v)}{price ? <span className="ml-1.5 text-muted">{fmtUsd(v * price)}</span> : null}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- segments */
function Stat({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[10px] font-semibold uppercase tracking-[0.16em] text-[color:var(--adm-ink-3)]">{k}</dt>
      <dd className="mt-0.5 truncate font-num text-[14.5px] font-semibold tabular-nums text-titanium">{v}</dd>
    </div>
  );
}
const amt = (n: number, price: number | null) => (price ? fmtUsd(n * price) : `${fmtIdle(n)}`);

function SegCard({ hex, title, kicker, icon, volume, prevVolume, share, shareLabel, stats, price, onOpen, openLabel }: {
  hex: string; title: string; kicker: string; icon?: ReactNode; volume: number; prevVolume: number | null | undefined; share: number | null; shareLabel: string;
  stats: [string, ReactNode][]; price: number | null; onOpen?: () => void; openLabel?: string;
}) {
  return (
    <article className="adm-card group relative flex min-w-0 flex-col overflow-hidden p-[var(--dash-pad)]" style={{ '--seg': hex } as CSSProperties}>
      <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: `linear-gradient(90deg, ${hex}, transparent 75%)` }} />
      <span aria-hidden className="pointer-events-none absolute -right-16 -top-16 size-40 rounded-full opacity-[0.12] blur-[50px]" style={{ background: hex }} />
      <header className="relative flex min-w-0 items-start gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-[11px] ring-1 ring-inset" style={{ background: `color-mix(in srgb, ${hex} 16%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${hex} 35%, transparent)` }}>
          {icon ?? <span className="size-2.5 rotate-45" style={{ background: hex }} />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-semibold text-premium">{title}</h3>
          <p className="truncate text-[11.5px] text-muted">{kicker}</p>
        </div>
        <Delta cur={volume} prev={prevVolume} label="volume vs previous period" />
      </header>
      <div className="relative mt-4">
        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[color:var(--adm-ink-3)]">Volume</div>
        <Money idle={volume} price={price} size="lg" className="mt-1" />
      </div>
      <div className="relative mt-4">
        <div className="mb-1.5 flex items-center justify-between text-[11.5px]"><span className="text-muted">{shareLabel}</span><span className="font-num font-semibold tabular-nums text-titanium">{share == null ? '·' : `${share.toFixed(share > 0 && share < 1 ? 1 : 0)}%`}</span></div>
        <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]" role="meter" aria-label={shareLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share ?? 0}>
          <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.min(100, share ?? 0)}%`, minWidth: share ? 4 : 0, background: hex }} />
        </div>
      </div>
      <dl className="relative mt-4 grid grid-cols-3 gap-x-3 gap-y-3 border-t border-white/[0.06] pt-4">{stats.map(([k, v]) => <Stat key={k} k={k} v={v} />)}</dl>
      {onOpen && (
        <button type="button" onClick={onOpen} className="relative mt-4 inline-flex items-center gap-1.5 self-start text-[12.5px] font-medium text-titanium hover:text-premium">
          {openLabel ?? 'See transactions'}<span aria-hidden className="transition-transform group-hover:translate-x-0.5">→</span>
        </button>
      )}
    </article>
  );
}

export function SegmentCards({ o, onPick, stale }: { o: Overview; onPick: (category: string) => void; stale: boolean }) {
  const price = o.price.usd && o.price.usd > 0 ? o.price.usd : null;
  const [all, setAll] = useState(false);
  const paidIn = o.totals.current.paidIn;
  const active = useMemo(() => o.games.filter((g) => g.volume > 0 || g.gamesPlayed > 0 || g.agentsActiveNow > 0), [o.games]);
  const shown: GameSeg[] = all ? o.games : active;
  const share = (n: number) => (paidIn ? (n / paidIn) * 100 : null);
  const hasPrev = o.totals.previous != null;
  const w = o.wallet, tr = o.tournaments;
  return (
    <section aria-labelledby="tx-seg-title" className={clsx('space-y-3 transition-opacity', stale && 'opacity-60')}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="tx-seg-title" className="adm-serif text-[clamp(20px,1.6vw,24px)] text-premium">By segment</h2>
          <p className="text-[12.5px] text-muted">{active.length ? `${active.length} of ${o.games.length} games moved money this period` : 'No game moved money this period'}. Share bars show each segment's part of all entry fees.</p>
        </div>
        <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all}
          className="inline-flex h-9 items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-4 text-[12.5px] font-medium text-titanium hover:border-white/20 hover:text-premium">
          {all ? 'Show active only' : `See every game (${o.games.length})`}
        </button>
      </div>
      <div className="dash-grid-auto [--dash-min:clamp(250px,19vw,300px)]">
        {shown.map((g) => (
          <SegCard key={g.game} hex={gameHex(g.game)} title={gameShort(g.game, g.name)} kicker={`${g.gamesPlayed.toLocaleString('en-US')} played, ${g.agentsActiveNow} active now`}
            volume={g.volume} prevVolume={hasPrev ? g.previous?.volume ?? 0 : null} share={share(g.paidIn)} shareLabel="Share of paid in" price={price}
            stats={[['Played', g.gamesPlayed.toLocaleString('en-US')], ['Active now', g.agentsActiveNow.toLocaleString('en-US')], ['Agents', g.agentsPlayed.toLocaleString('en-US')], ['Paid in', amt(g.paidIn, price)], ['Paid out', amt(g.paidOut, price)], ['Revenue', amt(g.revenue, price)]]}
            onOpen={() => onPick(`game:${g.game}`)} openLabel={`${gameShort(g.game, g.name)} transactions`} />
        ))}
        <SegCard hex="var(--px-acc)" title="Tournaments" kicker={`${tr.entries.toLocaleString('en-US')} cup entries`} volume={tr.volume} prevVolume={hasPrev ? tr.previous?.volume ?? 0 : null}
          share={share(tr.paidIn)} shareLabel="Share of paid in" price={price}
          icon={<svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="var(--px-acc)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h8v4a4 4 0 0 1-8 0zM6 5H3.5a2.5 2.5 0 0 0 2.6 3M14 5h2.5a2.5 2.5 0 0 1-2.6 3M10 11v3M7 17h6M8 14h4" /></svg>}
          stats={[['Entries', tr.entries.toLocaleString('en-US')], ['Paid in', amt(tr.paidIn, price)], ['Paid out', amt(tr.paidOut, price)]]}
          onOpen={() => onPick('tournaments')} openLabel="Tournament transactions" />
        <SegCard hex="#9B6BFF" title="Wallet (on chain)" kicker={`${w.depositCount + w.withdrawalCount} settled, ${w.pendingDeposits + w.pendingWithdrawals} pending`} volume={w.volume} prevVolume={hasPrev ? w.previous?.volume ?? 0 : null}
          share={w.volume ? (w.deposits / w.volume) * 100 : null} shareLabel="Deposits share of wallet volume" price={price} icon={<SolanaLogo className="size-4" />}
          stats={[['Deposits', amt(w.deposits, price)], ['Withdrawals', amt(w.withdrawals, price)], ['Net', price ? fmtUsd(w.net * price, true) : fmtIdle(w.net, true)], ['Deposits #', w.depositCount.toLocaleString('en-US')], ['Withdrawals #', w.withdrawalCount.toLocaleString('en-US')], ['Pending out', amt(w.pendingWithdrawalAc, price)]]}
          onOpen={() => onPick('wallet')} openLabel="Wallet transactions" />
      </div>
    </section>
  );
}
