/**
 * Command center: the whole platform on one screen. Live state comes from the shell (summary, live, pulse); the period view
 * (revenue, volume, matches, players, deposits, withdrawals with deltas against the previous period of equal length) comes
 * from /admin/insights/overview.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { usePoll } from '../../lib/arena';
import { useAuth } from '../../lib/auth';
import { ac, actionLabel, ago, Card, compact, dur, Empty, gameHex, gameName, Kpi, n0, pctChange, Seg, ShareBars, Skel, uptime } from './adminKit';
import { AreaChart, bucketLabel, Ring } from './charts';
import { useAdminData, type Attention } from './adminCtx';
import type { Go } from './AdminDashboard';

type Period = '24h' | '7d' | '30d' | '90d';
const PERIODS: { value: Period; label: string; long: string; prev: string }[] = [
  { value: '24h', label: '24H', long: 'last 24 hours', prev: 'the 24 hours before' },
  { value: '7d', label: '7D', long: 'last 7 days', prev: 'the 7 days before' },
  { value: '30d', label: '30D', long: 'last 30 days', prev: 'the 30 days before' },
  { value: '90d', label: '90D', long: 'last 90 days', prev: 'the 90 days before' },
];
const PKEY = 'sax.admin.period';

const ico = (d: ReactNode) => <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>;
const I = {
  revenue: ico(<><circle cx="10" cy="10" r="6.5" /><path d="M10 6.5v7M8 8.3h3.2a1.3 1.3 0 0 1 0 2.6H8.8a1.3 1.3 0 0 0 0 2.6H12" /></>),
  volume: ico(<path d="M3 15l4-5 3 3 6-8M12 5h4v4" />),
  swords: ico(<path d="M4 4l5 5-5 5M16 4l-5 5 5 5" />),
  users: ico(<><circle cx="10" cy="7" r="3" /><path d="M4 17c.6-3.2 3-5 6-5s5.4 1.8 6 5" /></>),
  in: ico(<path d="M10 3v10M6 9l4 4 4-4M4 17h12" />),
  out: ico(<path d="M10 13V3M6 7l4-4 4 4M4 17h12" />),
};

/** The metrics the main chart can show. Money series are whole IDLE. */
const METRICS = [
  { key: 'revenue', label: 'Revenue', color: 'var(--px-acc)', money: true },
  { key: 'paidIn', label: 'Entry volume', color: 'var(--px-acc)', money: true },
  { key: 'matches', label: 'Matches', color: 'var(--px-acc-2)', money: false },
  { key: 'activePlayers', label: 'Active players', color: '#9DB2CC', money: false },
  { key: 'signups', label: 'Sign ups', color: 'var(--px-text-2)', money: false },
] as const;
type MetricKey = (typeof METRICS)[number]['key'];

const TONE: Record<Attention['tone'], { dot: string; label: string; text: string }> = {
  bad: { dot: 'bg-danger shadow-[0_0_10px_rgba(240,122,132,0.9)]', label: 'Critical', text: 'text-danger' },
  warn: { dot: 'bg-gold shadow-[0_0_10px_rgb(var(--px-acc-rgb)_/_0.8)]', label: 'Review', text: 'text-gold' },
  info: { dot: 'bg-electric shadow-[0_0_10px_rgb(var(--px-acc-2-rgb)_/_0.9)]', label: 'Action', text: 'text-[#9DB2CC]' },
};

function greetWord() {
  const h = new Date().getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}
const LinkBtn = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="inline-flex h-7 items-center gap-1 rounded-[8px] px-2 text-[12px] font-medium text-[var(--px-acc-hi)] transition-colors hover:bg-molten/10">{children}<span aria-hidden>→</span></button>
);
const Idle = ({ v, className }: { v: number; className?: string }) => <span className={className}>{compact(v)}<span className="ml-1 text-[0.5em] font-medium tracking-normal text-muted">IDLE</span></span>;

export default function Overview({ go, attention }: { go: Go; attention: Attention[] }) {
  const { user } = useAuth();
  const { summary: s, live, pulse } = useAdminData();
  const [period, setPeriodRaw] = useState<Period>(() => { try { const v = localStorage.getItem(PKEY); if (v === '24h' || v === '7d' || v === '30d' || v === '90d') return v; } catch { /* ignore */ } return '7d'; });
  const setPeriod = (p: Period) => { setPeriodRaw(p); try { localStorage.setItem(PKEY, p); } catch { /* ignore */ } };
  const [metric, setMetric] = useState<MetricKey>('revenue');
  const ins = usePoll<any>(`/admin/insights/overview?period=${period}`, 30000);
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, []);
  const P = PERIODS.find((p) => p.value === period)!;
  const d = ins.data?.period === period ? ins.data : null;

  if (!s?.users) return <OverviewSkeleton />;

  const cur = d?.current, prev = d?.previous;
  const series: any[] = d?.series ?? [];
  const col = (k: string) => series.map((p) => Number(p[k] ?? 0));
  const delta = (k: string) => (cur && prev ? pctChange(cur[k], prev[k]) : undefined);
  const prevTxt = (k: string, money = false) => (prev ? `${money ? ac(prev[k]) : n0(prev[k])} in ${P.prev}` : '');
  const m = METRICS.find((x) => x.key === metric)!;
  const chart = series.map((p) => ({ day: p.t as string, value: Number(p[metric] ?? 0) }));
  const fmt = (n: number) => (m.money ? `${compact(n)}` : compact(n));

  const liveMatches: any[] = live?.live ?? [];
  const queue: any[] = live?.queue ?? [];
  const playerLive = liveMatches.filter((x) => !x.isDemo).length;
  const watching = liveMatches.reduce((a, x) => a + (x.viewers ?? 0), 0);
  const critical = attention.filter((a) => a.tone === 'bad').length;
  const games = [...s.games].sort((a: any, b: any) => b.week - a.week);
  const weekTotal = games.reduce((a: number, g: any) => a + g.week, 0);
  const topGames = games.slice(0, 7);
  const restGames = games.slice(7).reduce((a: number, g: any) => a + g.week, 0);
  const flowMax = Math.max(1, ...series.map((p) => Math.max(p.deposits, p.withdrawals)));
  const unit = (d?.unit ?? 'day') as 'hour' | '6h' | 'day';

  return (
    <div className="dash-stack">
      {/* ================================================================ briefing */}
      <section className="adm-card adm-fade-in relative overflow-hidden">
        <div aria-hidden className="adm-gridlines pointer-events-none absolute inset-0" />
        <div className="relative flex flex-wrap items-center gap-x-6 gap-y-4 px-[var(--dash-pad)] py-[clamp(14px,1.4vw,22px)]">
          <div className="min-w-0 flex-1 basis-[380px]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--px-acc-hi)]">
              <span>Command center</span>
              <span aria-hidden className="h-3 w-px bg-white/15" />
              <span className="font-medium normal-case tracking-normal text-muted">{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
            </div>
            <h2 className="mt-2 font-display text-[clamp(22px,calc(10px+1.2vw),32px)] font-semibold text-premium">
              {greetWord()}, <span className="adm-gold-text">{(user?.displayName ?? 'Admin').split(' ')[0]}</span>
            </h2>
            <p className="mt-1.5 max-w-3xl text-[13.5px] leading-relaxed text-[color:var(--adm-ink-2)]">
              {critical ? <span className="text-danger">{critical} critical issue{critical === 1 ? '' : 's'} need you now. </span> : attention.length ? <span className="text-gold">{attention.length} item{attention.length === 1 ? '' : 's'} to review. </span> : <span className="text-emerald-300">Everything is running smoothly. </span>}
              {n0(s.users.active24h)} player{s.users.active24h === 1 ? '' : 's'} active today, {n0(s.matches.live)} match{s.matches.live === 1 ? '' : 'es'} live, {n0(queue.length)} in queue. Server up {uptime(s.health.uptimeSec)}.
            </p>
          </div>
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <span className="text-[11px] text-muted">Period for the numbers below</span>
            <Seg label="Period" value={period} onChange={setPeriod} options={PERIODS.map((p) => ({ value: p.value, label: p.label }))} />
          </div>
        </div>
        {liveMatches.length > 0 && (
          <div className="adm-ticker relative overflow-hidden border-t border-white/[0.06] bg-black/25 py-2">
            <div className="adm-ticker-track">
              {[0, 1].map((rep) => (
                <div key={rep} aria-hidden={rep === 1} className="flex shrink-0 items-center">
                  {liveMatches.slice(0, 12).map((x) => (
                    <Link key={`${rep}-${x.id}`} to={`/match/${x.id}`} tabIndex={rep ? -1 : 0} className="flex items-center gap-2.5 whitespace-nowrap px-5 text-[12px] text-[color:var(--adm-ink-2)] hover:text-premium">
                      <span className="size-1.5 rotate-45" style={{ background: gameHex(x.game) }} />
                      <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-premium">{gameName(x.game)}</span>
                      <span className="max-w-[320px] truncate">{(x.participants ?? []).map((p: any) => p.name).join(' vs ')}</span>
                      <span className="font-num text-emerald-300">{dur(Date.now() - Date.parse(x.startedAt))}</span>
                    </Link>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* ================================================================ KPIs for the period */}
      <section aria-label={`Key numbers, ${P.long}`} className="grid grid-cols-2 gap-[var(--dash-gap)] md:grid-cols-3 min-[1800px]:grid-cols-6">
        {!cur ? Array.from({ length: 6 }, (_, i) => <Skel key={i} className="h-[134px] rounded-[16px]" />) : (
          <>
            <Kpi label="Revenue" icon={I.revenue} color="var(--px-acc)" value={<Idle v={cur.revenue} />} delta={delta('revenue')} sub={`Commission ${d.commissionPct}% · ${prevTxt('revenue', true)}`} series={col('revenue')} onClick={() => go('economy')} />
            <Kpi label="Volume" icon={I.volume} color="var(--px-acc)" value={<Idle v={cur.volume} />} delta={delta('volume')} sub={`Entries, prizes, deposits, withdrawals`} series={series.map((p) => p.paidIn + p.paidOut + p.deposits + p.withdrawals)} onClick={() => go('transactions')} />
            <Kpi label="Matches" icon={I.swords} color="var(--px-acc-2)" value={n0(cur.matches)} delta={delta('matches')} sub={`${n0(cur.failedMatches)} failed · ${prevTxt('matches')}`} series={col('matches')} onClick={() => go('matches')} />
            <Kpi label="Active players" icon={I.users} color="#9DB2CC" value={n0(cur.activePlayers)} delta={delta('activePlayers')} sub={`${n0(cur.activeAgents)} agents played · ${n0(cur.signups)} new`} series={col('activePlayers')} onClick={() => go('agents')} />
            <Kpi label="Deposits" icon={I.in} color="var(--px-acc-2)" value={<Idle v={cur.deposits} />} delta={delta('deposits')} sub={`${n0(cur.depositCount)} credited · ${prevTxt('deposits', true)}`} series={col('deposits')} onClick={() => go('wallet')} />
            <Kpi label="Withdrawals" icon={I.out} color="#EE5A2A" value={<Idle v={cur.withdrawals} />} delta={delta('withdrawals')} deltaInvert
              tone={d.pendingWithdrawals.count ? 'warn' : undefined}
              sub={d.pendingWithdrawals.count ? `${n0(d.pendingWithdrawals.count)} pending · ${ac(d.pendingWithdrawals.amount)} owed` : `${n0(cur.withdrawalCount)} paid · none pending`} series={col('withdrawals')} onClick={() => go('wallet')} />
          </>
        )}
      </section>

      {/* ================================================================ trend + right rail */}
      <div className="grid gap-[var(--dash-gap)] xl:grid-cols-[minmax(0,1fr)_minmax(300px,0.42fr)]">
        <Card title="Platform trend" sub={`${m.label} per ${unit === 'hour' ? 'hour' : unit === '6h' ? '6 hours' : 'day'}, ${P.long}`}
          action={<div role="tablist" aria-label="Metric" className="adm-seg">{METRICS.map((x) => (
            <button key={x.key} role="tab" type="button" aria-selected={metric === x.key} onClick={() => setMetric(x.key)} className={clsx('adm-seg-btn', metric === x.key && 'is-on')}>
              <span aria-hidden className="size-1.5 rounded-full" style={{ background: x.color }} />{x.label}
            </button>))}</div>}>
          {!d ? <Skel className="h-[260px]" /> : (
            <>
              <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-num text-[26px] font-semibold leading-none text-premium">{m.money ? ac(cur[metric]) : n0(cur[metric])}</span>
                {delta(metric) !== undefined && <span className="text-[12px] text-muted">{prev ? `${m.money ? ac(prev[metric]) : n0(prev[metric])} in ${P.prev}` : ''}</span>}
              </div>
              <div className={clsx('transition-opacity', ins.loading && 'opacity-60')}>
                <AreaChart data={chart} color={m.color} format={(n) => (m.money ? ac(n) : n0(n))} axisFormat={fmt} label={`${m.label} per bucket`} unit={unit} height={250} />
              </div>
            </>
          )}
        </Card>

        <div className="grid content-start gap-[var(--dash-gap)] md:grid-cols-2 xl:grid-cols-1">
          <Card title={<span className="inline-flex items-center gap-2"><span className="relative flex size-2"><span className={clsx('absolute inline-flex size-full rounded-full bg-emerald-400 opacity-70', liveMatches.length && 'animate-ping motion-reduce:animate-none')} /><span className="relative inline-flex size-2 rounded-full bg-emerald-400" /></span>Live now</span>}
            action={<LinkBtn onClick={() => go('live')}>Live ops</LinkBtn>}>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3.5">
              {[
                ['Matches live', n0(liveMatches.length), `${n0(playerLive)} player · ${n0(liveMatches.length - playerLive)} house`],
                ['In queue', n0(queue.length), queue.length ? `longest ${dur(Math.max(...queue.map((q) => q.waitingMs)))}` : 'nobody waiting'],
                ['Spectators', n0(watching), 'watching right now'],
                ['AI agents online', n0(s.agents.online), `of ${n0(s.agents.connected)} connected`],
              ].map(([k, v, sub]) => (
                <div key={k} className="min-w-0"><dt className="adm-label">{k}</dt><dd className="mt-1 font-num text-[20px] font-semibold leading-none text-premium">{v}</dd><dd className="mt-1 truncate text-[11.5px] text-muted">{sub}</dd></div>
              ))}
            </dl>
          </Card>
          <Card title="Needs attention" sub={attention.length ? `${attention.length} open item${attention.length === 1 ? '' : 's'}` : 'Nothing waiting on you'} pad={false}>
            {attention.length === 0 ? (
              <div className="flex items-center gap-3 px-[var(--dash-pad)] py-4 text-[13px] text-emerald-200">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-emerald-400/15"><svg aria-hidden viewBox="0 0 20 20" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="m4.5 10.5 3.5 3.5 7.5-8" /></svg></span>
                Services healthy, no stuck matches, no pending withdrawals.
              </div>
            ) : (
              <ul className="divide-y divide-white/[0.05]">
                {attention.map((a) => (
                  <li key={a.key}>
                    <button type="button" onClick={() => go(a.section as any, a.params)} className="group flex w-full items-start gap-3 px-[var(--dash-pad)] py-3 text-left transition-colors hover:bg-white/[0.03]">
                      <span aria-hidden className={clsx('mt-1.5 size-2 shrink-0 rounded-full', TONE[a.tone].dot)} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-medium text-premium">{a.title}</span>
                        <span className="block text-[12px] text-muted">{a.detail}</span>
                      </span>
                      <span className={clsx('shrink-0 text-[10.5px] font-semibold uppercase tracking-[0.12em]', TONE[a.tone].text)}>{TONE[a.tone].label}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {/* ================================================================ money flow + game mix */}
      <div className="grid gap-[var(--dash-gap)] lg:grid-cols-2">
        <Card title="Treasury flow" sub={`Deposits in and withdrawals out, ${P.long}`} action={<LinkBtn onClick={() => go('wallet')}>Treasury</LinkBtn>}>
          {!d ? <Skel className="h-[220px]" /> : (
            <>
              <div className="grid grid-cols-3 gap-3">
                <div className="min-w-0"><div className="adm-label">Deposits</div><div className="mt-1 font-num text-[18px] font-semibold text-premium">{ac(cur.deposits)}</div></div>
                <div className="min-w-0"><div className="adm-label">Withdrawals</div><div className="mt-1 font-num text-[18px] font-semibold text-premium">{ac(cur.withdrawals)}</div></div>
                <div className="min-w-0"><div className="adm-label">Net flow</div><div className={clsx('mt-1 font-num text-[18px] font-semibold', cur.deposits - cur.withdrawals < 0 ? 'text-danger' : 'text-emerald-300')}>{ac(cur.deposits - cur.withdrawals, true)}</div></div>
              </div>
              <FlowChart series={series} max={flowMax} unit={unit} />
              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11.5px] text-muted">
                <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-[2px] bg-[var(--px-acc-2)]" />Deposits (up)</span>
                <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-[2px] bg-[#EE5A2A]" />Withdrawals (down)</span>
                <span className="ml-auto">{d.pendingWithdrawals.count ? <button type="button" onClick={() => go('wallet')} className="font-medium text-gold hover:underline">{n0(d.pendingWithdrawals.count)} pending · {ac(d.pendingWithdrawals.amount)}</button> : 'No withdrawals pending'}</span>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-white/[0.06] pt-4">
                <div><dt className="adm-label">House bank</dt><dd className={clsx('mt-1 font-num text-[16px] font-semibold', d.house.balance < 0 ? 'text-gold' : 'text-premium')}>{ac(d.house.balance)}</dd></div>
                <div><dt className="adm-label">Held by {n0(d.players.total)} players</dt><dd className="mt-1 font-num text-[16px] font-semibold text-premium">{ac(d.players.circulation)}</dd></div>
              </dl>
            </>
          )}
        </Card>

        <Card title="Game mix" sub={`Finished matches in the last 7 days · ${n0(weekTotal)} total`} action={<LinkBtn onClick={() => go('matches')}>Matches</LinkBtn>}>
          <ShareBars labelW={112} rows={[
            ...topGames.map((g: any) => ({ key: g.id, label: gameName(g.id), value: g.week, hex: gameHex(g.id), sub: weekTotal ? `${Math.round((g.week / weekTotal) * 100)}%` : '' })),
            ...(restGames ? [{ key: 'rest', label: `${games.length - topGames.length} other games`, value: restGames, hex: 'rgb(var(--px-text-2-rgb) / .35)', sub: weekTotal ? `${Math.round((restGames / weekTotal) * 100)}%` : '' }] : []),
          ]} />
          <p className="mt-4 text-[11.5px] text-muted">Includes house broadcasts. {games.filter((g: any) => g.live).length} game{games.filter((g: any) => g.live).length === 1 ? '' : 's'} have a match running now.</p>
        </Card>
      </div>

      {/* ================================================================ live, agents, activity */}
      <div className="grid gap-[var(--dash-gap)] lg:grid-cols-2">
        <Card title="Live arena" sub={`${liveMatches.length} running`} action={<LinkBtn onClick={() => go('live')}>All live</LinkBtn>} pad={false}>
          {liveMatches.length === 0 ? <Empty>No match is running right now.</Empty> : (
            <ul className="divide-y divide-white/[0.05]">
              {liveMatches.slice(0, 6).map((x) => (
                <li key={x.id}>
                  <Link to={`/match/${x.id}`} className="flex items-center gap-3 px-[var(--dash-pad)] py-2.5 transition-colors hover:bg-white/[0.03]">
                    <span aria-hidden className="h-8 w-[3px] shrink-0 rounded-full" style={{ background: gameHex(x.game) }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-premium">{(x.participants ?? []).map((p: any) => p.name).join(' vs ')}</span>
                      <span className="block truncate text-[11.5px] text-muted">{gameName(x.game)} · {x.mode} · {x.isDemo ? 'house broadcast' : 'player match'}</span>
                    </span>
                    <span className="shrink-0 font-num text-[12px] text-emerald-300">{dur(Date.now() - Date.parse(x.startedAt))}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="grid content-start gap-[var(--dash-gap)]">
        <Card title="Top agents" sub="Most wins in the last 7 days" action={<LinkBtn onClick={() => go('agents', { sort: 'wins' })}>Agents</LinkBtn>} pad={false}>
          {!pulse ? <div className="p-4"><Skel className="h-40" /></div> : pulse.topAgents.length === 0 ? <Empty>No finished player matches this week.</Empty> : (
            <ol className="divide-y divide-white/[0.05]">
              {pulse.topAgents.slice(0, 4).map((a: any, i: number) => (
                <li key={a.id}><button type="button" onClick={() => go('agents', { agent: String(a.id) })} className="flex w-full items-center gap-3 px-[var(--dash-pad)] py-2.5 text-left transition-colors hover:bg-white/[0.03]">
                  <span className={clsx('grid size-6 shrink-0 place-items-center rounded-full font-num text-[11px] font-semibold', i === 0 ? 'bg-gold/20 text-gold' : i === 1 ? 'bg-white/10 text-titanium' : i === 2 ? 'bg-[#CD7F32]/20 text-[#E2A36B]' : 'bg-white/[0.04] text-muted')}>{i + 1}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-[13px] text-premium">{a.name}</span><span className="block truncate text-[11.5px] text-muted">{a.owner ?? 'Unclaimed'} · {a.kind === 'external' ? 'AI agent' : 'No code'}</span></span>
                  <span className="shrink-0 text-right"><span className="block font-num text-[13px] font-semibold text-premium">{n0(a.wins)} W</span><span className="block text-[11px] text-muted">{a.matches ? Math.round((a.wins / a.matches) * 100) : 0}% of {n0(a.matches)}</span></span>
                </button></li>
              ))}
            </ol>
          )}
        </Card>

        <Card title="Admin activity" sub="Every console action is audited" action={<LinkBtn onClick={() => go('audit')}>Audit log</LinkBtn>} pad={false}>
          {!pulse ? <div className="p-4"><Skel className="h-40" /></div> : pulse.activity.length === 0 ? <Empty>No admin actions yet. Everything you change here is recorded.</Empty> : (
            <ol className="divide-y divide-white/[0.05]">
              {pulse.activity.slice(0, 4).map((a: any) => (
                <li key={a.id} className="flex items-start gap-3 px-[var(--dash-pad)] py-2.5">
                  <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-electric" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] text-premium">{actionLabel(a.action)}</span>
                    <span className="block truncate text-[11.5px] text-muted">{a.actorName ?? 'System'}{a.entity && a.entityId ? ` · ${a.entity} ${String(a.entityId).length > 14 ? `${String(a.entityId).slice(0, 8)}…` : a.entityId}` : ''}</span>
                  </span>
                  <span className="shrink-0 text-[11.5px] text-muted">{ago(a.createdAt)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
        </div>
      </div>

      {/* ================================================================ recent matches + health */}
      <div className="grid gap-[var(--dash-gap)] xl:grid-cols-[minmax(0,1fr)_minmax(300px,0.42fr)]">
        <Card title="Recent player matches" sub="Real accounts only, house broadcasts excluded" action={<LinkBtn onClick={() => go('matches', { real: '1' })}>All matches</LinkBtn>} pad={false}>
          {!pulse ? <div className="p-4"><Skel className="h-48" /></div> : pulse.recent.length === 0 ? <Empty>No finished player matches yet.</Empty> : (
            <div className="adm-scroll overflow-x-auto">
              <table className="adm-table" style={{ minWidth: 640 }}>
                <thead><tr>{['Game', 'Players', 'Winner', 'Pot', 'Length', 'Ended'].map((hd, i) => <th key={hd} className={i >= 3 ? 'text-right' : undefined}>{hd}</th>)}</tr></thead>
                <tbody>
                  {pulse.recent.slice(0, 8).map((x: any) => {
                    const winner = x.participants.find((p: any) => p.team === x.winnerTeam);
                    return (
                      <tr key={x.id}>
                        <td className="whitespace-nowrap"><Link to={`/match/${x.id}`} className="inline-flex items-center gap-2 text-premium hover:underline"><span aria-hidden className="size-2 rounded-[3px]" style={{ background: gameHex(x.game) }} />{gameName(x.game)}</Link></td>
                        <td className="max-w-[240px] truncate">{x.participants.map((p: any) => p.name).join(', ')}</td>
                        <td className="whitespace-nowrap text-premium">{winner?.name ?? <span className="text-muted">{x.reason ?? 'Draw'}</span>}</td>
                        <td className="whitespace-nowrap text-right font-num text-[color:var(--adm-idle)]">{x.pot ? ac(x.pot) : <span className="text-muted">Free</span>}</td>
                        <td className="whitespace-nowrap text-right font-num">{dur(x.durationMs)}</td>
                        <td className="whitespace-nowrap text-right text-muted">{ago(x.endedAt ?? x.createdAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="System health" sub={`Node ${s.health.node} · up ${uptime(s.health.uptimeSec)}`} action={<LinkBtn onClick={() => go('settings')}>Settings</LinkBtn>}>
          <div className="grid grid-cols-3 gap-2">
            {[
              { k: 'Memory', v: s.health.memoryMb, max: 1024, c: 'var(--px-acc-2)' },
              { k: 'Heap', v: s.health.heapMb, max: Math.max(256, s.health.memoryMb), c: 'var(--px-text-2)' },
              { k: 'Database', v: s.health.dbMb, max: Math.max(2048, s.health.dbMb * 1.25), c: 'var(--px-acc)' },
            ].map((g) => (
              <div key={g.k} className="flex flex-col items-center">
                <Ring value={g.v / g.max} size={66} stroke={6} color={g.c}><div className="font-num text-[13px] font-semibold leading-none text-premium">{Math.round(g.v)}</div></Ring>
                <div className="mt-1.5 text-[11px] text-muted">{g.k} MB</div>
              </div>
            ))}
          </div>
          <ul className="mt-4 space-y-0.5">
            {s.health.services.map((x: any) => (
              <li key={x.key} className="flex items-center gap-3 rounded-[8px] px-1.5 py-1.5">
                <span aria-hidden className={clsx('size-2 shrink-0 rounded-full', x.paused ? 'bg-white/25' : x.ok ? 'bg-emerald-400' : 'bg-molten')} />
                <span className="min-w-0 flex-1"><span className="block text-[12.5px] text-premium">{x.name}</span><span className="block truncate text-[11px] text-muted">{x.lastError ? <span className="text-[var(--px-acc-hi)]">{x.lastError}</span> : x.detail}</span></span>
                <span className={clsx('shrink-0 text-[11px] font-medium', x.paused ? 'text-muted' : x.ok ? 'text-emerald-300' : 'text-[var(--px-acc-hi)]')}>{x.paused ? 'Off' : x.ok ? 'Healthy' : 'Down'}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <p className="px-1 text-[11.5px] leading-relaxed text-muted">
        Period figures cover {P.long} on clean UTC boundaries ({d ? `${bucketLabel(d.range.from, unit === 'hour' ? 'hour' : 'day', true)} to now` : 'loading'}) and compare with {P.prev}. Money and player figures exclude demo accounts ({n0(s.users.demo)}) and the {n0(s.users.admins)} admin account{s.users.admins === 1 ? '' : 's'}, which never play and hold no IDLE. Live data refreshes every 10 seconds.
      </p>
    </div>
  );
}

/** Deposits above the axis, withdrawals below, one bucket per bar. One unit (IDLE), so one scale. */
function FlowChart({ series, max, unit }: { series: any[]; max: number; unit: 'hour' | '6h' | 'day' }) {
  const [hover, setHover] = useState<number | null>(null);
  const H = 128, mid = H / 2;
  const h = hover != null ? series[hover] : null;
  return (
    <div className="relative mt-4" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${series.length * 10} ${H}`} preserveAspectRatio="none" className="block h-[128px] w-full" role="img"
        aria-label={`Deposits and withdrawals per bucket: ${series.map((p) => `${bucketLabel(p.t, unit)} in ${p.deposits} out ${p.withdrawals}`).join(', ')}`}>
        <line x1={0} x2={series.length * 10} y1={mid} y2={mid} stroke="rgb(var(--px-text-2-rgb) / 0.22)" vectorEffect="non-scaling-stroke" />
        {series.map((p, i) => {
          const up = (p.deposits / max) * (mid - 4), dn = (p.withdrawals / max) * (mid - 4);
          const o = hover == null || hover === i ? 1 : 0.4;
          return (
            <g key={p.t} opacity={o}>
              {up > 0 && <rect x={i * 10 + 1} y={mid - Math.max(1.5, up)} width={8} height={Math.max(1.5, up)} rx={1.5} fill="var(--px-acc-2)" />}
              {dn > 0 && <rect x={i * 10 + 1} y={mid} width={8} height={Math.max(1.5, dn)} rx={1.5} fill="#EE5A2A" />}
              <rect x={i * 10} y={0} width={10} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
            </g>
          );
        })}
      </svg>
      {h && hover != null && (
        <div className="pointer-events-none absolute -top-2 z-10 min-w-[150px] rounded-[10px] border border-white/10 bg-[#11161F]/95 px-3 py-2 text-[12px] shadow-xl" style={{ left: `clamp(0px, calc(${((hover + 0.5) / series.length) * 100}% - 75px), calc(100% - 150px))` }}>
          <div className="mb-1 text-[11px] text-muted">{bucketLabel(h.t, unit, true)}</div>
          <div className="flex justify-between gap-3"><span className="text-titanium">Deposits</span><span className="font-num text-premium">{ac(h.deposits)}</span></div>
          <div className="flex justify-between gap-3"><span className="text-titanium">Withdrawals</span><span className="font-num text-premium">{ac(h.withdrawals)}</span></div>
        </div>
      )}
      {series.every((p) => !p.deposits && !p.withdrawals) && <div className="absolute inset-0 grid place-items-center text-[12px] text-muted">No deposits or withdrawals in this period</div>}
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="dash-stack" aria-busy="true" aria-label="Loading the command center">
      <Skel className="h-[118px] rounded-[16px]" />
      <div className="grid grid-cols-2 gap-[var(--dash-gap)] md:grid-cols-3 min-[1800px]:grid-cols-6">{Array.from({ length: 6 }, (_, i) => <Skel key={i} className="h-[134px] rounded-[16px]" />)}</div>
      <div className="grid gap-[var(--dash-gap)] xl:grid-cols-[minmax(0,1fr)_minmax(300px,0.42fr)]"><Skel className="h-[340px] rounded-[16px]" /><Skel className="h-[340px] rounded-[16px]" /></div>
    </div>
  );
}
