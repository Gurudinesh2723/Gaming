/** Dashboard "Transactions" tab: every IDLE movement of the player and their agents, filterable, grouped by day, exportable. */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { Card, SecTitle } from '../../components/dash/DashShell';
import { SignedAmount, SolanaLink } from '../../components/dash/txkit';
import { GAME_BRAND, isGameId } from '../../lib/games';
import { fmtInt } from '../../lib/arena';
import { AgentMonogram } from './Deck';
import {
  Chip, CsvButton, StatusTabs, bucketCounts, statusBucket, BUCKET_COLOR, type StatusBucket, FilterPills, GROUP_COLOR, GROUP_LABEL, MiniStat, downloadCsv, fmtDateTime, fmtTime, groupByDayRows, summarise, useActivity,
  type ActivityRow, type KindGroup,
} from './txData';

const GROUP_ORDER: KindGroup[] = ['entry', 'payout', 'refund', 'bonus', 'tournament', 'deposit', 'withdrawal'];

function Row({ r }: { r: ActivityRow }) {
  const color = GROUP_COLOR[r.group];
  const gb = r.game && isGameId(r.game) ? GAME_BRAND[r.game] : null;
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 border-b border-line/60 px-5 py-3 last:border-b-0 hover:bg-white/[0.02] md:grid-cols-[auto_minmax(0,1.3fr)_minmax(0,1fr)_auto_auto] md:gap-x-5">
      <span aria-hidden className="grid size-9 place-items-center rounded-[11px] text-[15px] font-bold" style={{ background: `${color}1c`, color }}>{r.amount >= 0 ? '↑' : '↓'}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2"><span className="truncate text-[14px] font-semibold text-premium">{r.label}</span><Chip color={color}>{GROUP_LABEL[r.group]}</Chip>{statusBucket(r.status) !== 'settled' && <Chip color={BUCKET_COLOR[statusBucket(r.status)]}>{statusBucket(r.status)}</Chip>}</div>
        <div className="mt-0.5 truncate text-[12px] text-muted">
          {gb && <span style={{ color: gb.hex }}>{gb.short}</span>}{gb && (r.memo || r.matchId) ? ' · ' : ''}
          {r.matchId ? <Link to={`/match/${r.matchId}`} className="text-electric hover:underline">Match #{r.matchId}</Link> : null}{r.matchId && r.memo ? ' · ' : ''}
          {r.memo}{!gb && !r.matchId && !r.memo ? fmtDateTime(r.createdAt) : ''}
        </div>
      </div>
      <div className="col-span-3 col-start-1 row-start-2 flex min-w-0 items-center gap-2 pl-[50px] md:col-span-1 md:col-start-auto md:row-start-auto md:pl-0">
        {r.agentName ? <><AgentMonogram name={r.agentName} size={22} /><span className="truncate text-[12.5px] text-titanium">{r.agentName}</span></> : <span className="text-[12.5px] text-muted">Account</span>}
        {r.signature && <SolanaLink sig={r.signature} cluster={r.cluster} className="ml-auto md:ml-2" />}
      </div>
      <div className="text-right"><SignedAmount value={r.amount} className="text-[15.5px]" /><div className="text-[11px] text-muted md:hidden">{fmtTime(r.createdAt)}</div></div>
      <div className="hidden w-[104px] text-right md:block"><div className="font-num text-[12.5px] text-titanium">{r.balanceAfter != null ? fmtInt(r.balanceAfter) : ''}</div><div className="text-[11px] text-muted">{fmtTime(r.createdAt)}</div></div>
    </li>
  );
}

export default function Transactions() {
  const feed = useActivity(50);
  const [group, setGroup] = useState<KindGroup | 'all'>('all');
  const [agent, setAgent] = useState<string>('all');
  const [status, setStatus] = useState<StatusBucket | 'all'>('all');

  const agents = useMemo(() => {
    const m = new Map<string, string>();
    feed.rows.forEach((r) => { const k = r.agentId ?? r.agentName; if (k && r.agentName) m.set(k, r.agentName); });
    return [...m.entries()];
  }, [feed.rows]);
  const base = useMemo(() => feed.rows.filter((r) => (group === 'all' || r.group === group) && (agent === 'all' || (r.agentId ?? r.agentName) === agent)), [feed.rows, group, agent]);
  const stCounts = useMemo(() => (group === 'all' && agent === 'all' && feed.serverSummary?.counts ? feed.serverSummary.counts : bucketCounts(base, (r) => r.status)), [base, group, agent, feed.serverSummary]);
  const filtered = useMemo(() => feed.rows.filter((r) => (status === 'all' || statusBucket(r.status) === status) && (group === 'all' || r.group === group) && (agent === 'all' || (r.agentId ?? r.agentName) === agent)), [feed.rows, group, agent, status]);
  const counts = useMemo(() => { const c: Record<string, number> = {}; feed.rows.forEach((r) => { c[r.group] = (c[r.group] ?? 0) + 1; }); return c; }, [feed.rows]);
  const unfiltered = group === 'all' && agent === 'all' && status === 'all';
  const sum = unfiltered && feed.serverSummary && feed.serverSummary.count ? feed.serverSummary : summarise(filtered);
  const byAgent = (unfiltered && feed.serverSummary?.byAgent.length ? feed.serverSummary.byAgent : summarise(feed.rows).byAgent);
  const maxAbs = Math.max(1, ...byAgent.map((a) => Math.abs(a.net)));
  const days = useMemo(() => groupByDayRows(filtered), [filtered]);

  const exportCsv = () => downloadCsv(`proxplay-transactions-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Date', 'Type', 'Group', 'Agent', 'Game', 'Match', 'Amount IDLE', 'Balance after', 'Solana signature', 'Note'],
    filtered.map((r) => [r.createdAt, r.kind, GROUP_LABEL[r.group], r.agentName, r.game, r.matchId, r.amount, r.balanceAfter, r.signature, r.memo]));

  return (
    <section aria-labelledby="tx-h" className="dash-stack">
      <SecTitle title={<span id="tx-h">Transactions</span>} sub="Every IDLE movement for you and your agents, newest first" action={<CsvButton onClick={exportCsv} disabled={!filtered.length} />} />

      <div className="grid grid-cols-2 gap-[var(--dash-gap)] @min-[720px]:grid-cols-4">
        <MiniStat label="Inflow" value={<SignedAmount value={sum.inflow} />} sub="Payouts, refunds, bonuses, deposits" />
        <MiniStat label="Outflow" value={<SignedAmount value={-sum.outflow} />} sub="Entries and withdrawals" />
        <MiniStat label="Net" value={<SignedAmount value={sum.net} />} sub={unfiltered ? 'All time, every movement' : 'In the current view'} />
        <MiniStat label="Transactions" value={fmtInt(sum.count || filtered.length)} sub={feed.hasMore ? 'Older ones load below' : 'Complete history'} />
      </div>

      {feed.loading && !feed.rows.length ? <Skeleton className="h-72 w-full" />
        : feed.error && !feed.rows.length ? <ErrorState error={feed.error} onRetry={feed.reload} />
          : (
            <div className="grid items-start gap-[var(--dash-gap)] @min-[1080px]:grid-cols-[minmax(0,1fr)_320px]">
              <Card pad={false} className="min-w-0">
                <div className="space-y-3 border-b border-line/70 px-[var(--dash-pad)] py-3">
                  <StatusTabs value={status} onChange={setStatus} counts={stCounts} />
                  <FilterPills label="Type" value={group} onChange={setGroup} options={[{ id: 'all', label: 'All', count: feed.rows.length }, ...GROUP_ORDER.filter((g) => counts[g]).map((g) => ({ id: g, label: GROUP_LABEL[g], count: counts[g] }))]} />
                  {agents.length > 0 && <FilterPills label="Agent" value={agent} onChange={setAgent} options={[{ id: 'all', label: 'All agents' }, ...agents.map(([id, name]) => ({ id, label: name }))]} />}
                </div>
                {days.length ? days.map((d) => (
                  <div key={d.label}>
                    <div className="flex items-center gap-3 bg-white/[0.02] px-5 py-2"><span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-titanium">{d.label}</span><span className="h-px flex-1 bg-line/70" /><span className="font-num text-[11.5px] text-muted">{d.items.length}</span></div>
                    <ul>{d.items.map((r) => <Row key={r.id} r={r} />)}</ul>
                  </div>
                )) : <p className="p-8 text-center text-[13.5px] text-muted">{feed.rows.length ? 'Nothing matches these filters.' : 'No transactions yet. Your joining bonus, match entries and payouts will appear here.'}</p>}
                {feed.hasMore && <div className="border-t border-line/70 p-4 text-center"><Button variant="secondary" size="sm" onClick={feed.loadMore} disabled={feed.more}>{feed.more ? 'Loading…' : 'Load older'}</Button></div>}
              </Card>

              <aside className="space-y-[var(--dash-gap)] @min-[1080px]:sticky @min-[1080px]:top-[72px]">
                <Card title="By agent" sub="Net IDLE per agent" pad={false}>
                  {byAgent.length ? (
                    <ul className="divide-y divide-line/60">
                      {byAgent.map((a) => (
                        <li key={a.agentId ?? a.name} className="px-5 py-3">
                          <button type="button" onClick={() => setAgent(agent === (a.agentId ?? a.name) ? 'all' : (a.agentId ?? a.name))} className="flex w-full items-center gap-3 text-left">
                            <AgentMonogram name={a.name} size={30} />
                            <span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] font-semibold text-premium">{a.name}</span><span className="block text-[11.5px] text-muted">{a.count ? `${a.count} transactions` : `${(a.entries ?? 0).toLocaleString('en-US')} entries · ${(a.wins ?? 0).toLocaleString('en-US')} payouts and prizes`}</span></span>
                            <SignedAmount value={a.net} className="text-[14.5px]" />
                          </button>
                          <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/[0.06]"><div className="h-full rounded-full" style={{ width: `${Math.max(4, (Math.abs(a.net) / maxAbs) * 100)}%`, background: a.net >= 0 ? '#34d399' : '#f87171' }} /></div>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="p-5 text-[13px] text-muted">Agent earnings show here once they play.</p>}
                </Card>
                <Card title="Where it goes" sub={`By type, across the ${feed.rows.length} loaded transactions`} pad>
                  <ul className="space-y-2.5">
                    {GROUP_ORDER.filter((g) => counts[g]).map((g) => {
                      const v = feed.rows.filter((r) => r.group === g).reduce((n, r) => n + r.amount, 0);
                      return <li key={g} className="flex items-center gap-2.5 text-[13px]"><span className="size-2.5 rounded-[3px]" style={{ background: GROUP_COLOR[g] }} /><span className="flex-1 text-titanium">{GROUP_LABEL[g]}</span><SignedAmount value={v} /></li>;
                    })}
                  </ul>
                </Card>
              </aside>
            </div>
          )}
    </section>
  );
}
