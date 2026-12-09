/**
 * Economy: the live rules (controls), circulation and house bank analytics, commission, sources and sinks of IDLE,
 * the change history of the rules, and the raw ledgers. Players means real human accounts (admins and demo excluded).
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { errMsg, usePoll } from '../../lib/arena';
import { ErrorState } from '../../components/ui';
import { ac, actionLabel, ago, Bars, Btn, Card, compact, dateTime, Empty, Kpi, KpiGrid, kindLabel, LoadMore, n0, Search, Seg, SelectField, ShareBars, Skel, Table, useDebounced } from './adminKit';
import { AreaChart } from './charts';
import EconomyControls from './EconomyControls';
import type { Go } from './AdminDashboard';

const shortIdle = (n: number) => `${n < 0 ? '−' : ''}${compact(Math.abs(n))}`;

export default function Economy({ go }: { go: Go }) {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'ledger' ? 'ledger' : 'summary';
  const setTab = (t: 'summary' | 'ledger') => setParams((p) => { const n = new URLSearchParams(p); if (t === 'ledger') n.set('tab', 'ledger'); else n.delete('tab'); return n; }, { replace: true });
  const ins = usePoll<any>('/admin/insights/economy?days=30', 30000);
  return (
    <div className="dash-stack">
      <EconomyControls history={ins.data?.history} onSaved={ins.reload} />
      <div className="flex flex-wrap items-center gap-3">
        <Seg label="Economy view" value={tab} onChange={setTab} options={[{ value: 'summary', label: 'Analytics' }, { value: 'ledger', label: 'Ledgers' }]} />
        <span className="sm:ml-auto"><Btn small onClick={() => go('transactions')}>All transactions <span aria-hidden>→</span></Btn></span>
      </div>
      {tab === 'summary' ? <Summary go={go} ins={ins} /> : <Ledger go={go} initialUser={params.get('userId')} />}
    </div>
  );
}

function Summary({ go, ins }: { go: Go; ins: ReturnType<typeof usePoll<any>> }) {
  if (!ins.data && ins.loading) return <div className="dash-stack"><div className="grid grid-cols-2 gap-[var(--dash-gap)] lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skel key={i} className="h-[110px]" />)}</div><Skel className="h-[280px]" /></div>;
  if (!ins.data) return <ErrorState error={ins.error} onRetry={ins.reload} />;
  const x = ins.data;
  const days: any[] = x.days;
  const circDelta = days.at(-1).circulation - days[0].circulation;
  const houseDelta = days.at(-1).house - days[0].house;
  const sources = x.flows.filter((f: any) => f.sum > 0);
  const sinks = x.flows.filter((f: any) => f.sum < 0);
  const inSum = sources.reduce((s: number, f: any) => s + f.sum, 0), outSum = sinks.reduce((s: number, f: any) => s - f.sum, 0);
  return (
    <div className="dash-stack">
      <KpiGrid cols={4}>
        <Kpi label="Held by players" value={ac(x.players.circulation)} sub={`${n0(x.players.count)} players · average ${n0(x.players.average)} · median ${n0(x.players.median)}`} />
        <Kpi label="House bank" value={ac(x.house.balance)} tone={x.house.balance < 0 ? 'warn' : undefined} sub={`${houseDelta >= 0 ? '+' : '−'}${n0(Math.abs(houseDelta))} IDLE over 30 days`} />
        <Kpi label="Commission earned" value={ac(x.house.commissionTotal)} sub={`${n0(x.house.commission7d)} in 7 days · ${n0(x.house.commissionToday)} today`} />
        <Kpi label="Below entry fee" value={n0(x.players.belowEntryFee)} tone={x.players.belowEntryFee ? 'warn' : undefined} sub={`players under ${n0(x.settings.entryFee)} IDLE cannot enter a match`} />
      </KpiGrid>

      <div className="grid gap-[var(--dash-gap)] lg:grid-cols-2">
        <Card title="IDLE held by players" sub={`End of each day, from ledger balances · ${circDelta >= 0 ? '+' : '−'}${n0(Math.abs(circDelta))} IDLE in 30 days`}>
          <AreaChart data={days.map((d) => ({ day: d.day, value: d.circulation }))} color="var(--px-acc)" format={ac} axisFormat={shortIdle} label="IDLE held by players at the end of each day" height={210} />
        </Card>
        <Card title="House bank balance" sub={`End of each day · ${houseDelta >= 0 ? '+' : '−'}${n0(Math.abs(houseDelta))} IDLE in 30 days`}>
          <AreaChart data={days.map((d) => ({ day: d.day, value: d.house }))} color="var(--px-acc-2)" format={ac} axisFormat={shortIdle} label="House bank balance at the end of each day" height={210} />
        </Card>
      </div>

      <div className="grid gap-[var(--dash-gap)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Card title="Commission per day" sub={`${ac(x.house.commission30d)} in the last 30 days at ${x.settings.commissionPct}% now`}>
          <Bars data={days.map((d) => ({ day: d.day, value: d.commission }))} label="Commission (IDLE)" format={(n) => ac(n)} color="var(--px-acc)" height={170} />
        </Card>
        <Card title="Where IDLE came from and went" sub="Player ledger, last 30 days" pad={false}>
          {x.flows.length === 0 ? <Empty>No player movements in the last 30 days.</Empty> : (
            <div className="grid sm:grid-cols-2 sm:divide-x sm:divide-white/[0.06]">
              <FlowList title="Into player balances" total={inSum} rows={sources} positive />
              <FlowList title="Out of player balances" total={outSum} rows={sinks} />
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-[var(--dash-gap)] lg:grid-cols-2">
        <Card title="Players by balance" sub={`${n0(x.players.count)} players, admins and demo accounts excluded`}>
          <ShareBars labelW={118} rows={x.distribution.map((d: any) => ({ key: d.bucket, label: d.bucket, value: d.users, hex: d.below ? '#EE5A2A' : 'var(--px-acc-2)' }))} />
          <p className="mt-4 text-[12px] leading-relaxed text-muted">The first band is below the entry fee: those players cannot enter a match until they win a cup prize, receive an adjustment or deposit.</p>
        </Card>
        <Card title="Highest balances" sub="Click a player to see their agents" pad={false}>
          {x.top.length === 0 ? <Empty>No players yet.</Empty> : (
            <ol className="divide-y divide-white/[0.05]">
              {x.top.slice(0, 6).map((u: any, i: number) => (
                <li key={u.id}><button type="button" onClick={() => go('agents', { owner: String(u.id) })} className="flex w-full items-center gap-3 px-[var(--dash-pad)] py-2.5 text-left transition-colors hover:bg-white/[0.03]">
                  <span className="w-4 font-num text-[11px] text-muted">{i + 1}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-[13px] text-premium">{u.name}</span><span className="block truncate text-[11.5px] text-muted">{u.email} · {n0(u.agents)} agent{u.agents === 1 ? '' : 's'}</span></span>
                  <span className="font-num text-[13px] text-[color:var(--adm-idle)]">{ac(u.credits)}</span>
                </button></li>
              ))}
            </ol>
          )}
        </Card>
      </div>

      <Card title="Rule changes" sub="Every change to commission, entry fee, joining bonus and wallet policy" pad={false} action={<Btn small tone="ghost" onClick={() => go('audit', { search: 'settings' })}>Audit log <span aria-hidden>→</span></Btn>}>
        {x.history.length === 0 ? <p className="px-[var(--dash-pad)] py-5 text-[13px] text-muted">No rule has been changed from the console yet, so every value above is a platform default. Changes you save appear here with who made them and the value before and after.</p> : (
          <Table head={['When', 'Who', 'Change', 'From', 'To']} minW={620} align={['l', 'l', 'l', 'r', 'r']}>
            {x.history.slice(0, 12).map((h: any) => {
              const pol = h.action === 'wallet.policy' ? Object.entries(h.after ?? {}) : null;
              const f = (k: string, val: any) => (val == null ? '·' : h.action === 'settings.commission' ? `${val}%` : typeof val === 'boolean' ? (val ? 'On' : 'Off') : k.endsWith('Hours') ? `${n0(val)} h` : k.endsWith('Pct') ? `${val}` : `${n0(Number(val))} IDLE`);
              return (
                <tr key={h.id}>
                  <td className="whitespace-nowrap text-muted" title={dateTime(h.createdAt)}>{ago(h.createdAt)}</td>
                  <td className="whitespace-nowrap">{h.actor}</td>
                  <td className="text-premium">{pol ? `Wallet policy: ${pol.map(([k]) => k.replace(/([A-Z])/g, ' $1').replace(/ Ac$/, '').toLowerCase()).join(', ')}` : actionLabel(h.action)}</td>
                  <td className="whitespace-nowrap text-right font-num text-muted">{pol ? '·' : f('', h.before)}</td>
                  <td className="whitespace-nowrap text-right font-num text-premium">{pol ? pol.map(([k, val]) => f(k, val)).join(', ') : f('', h.after)}</td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </div>
  );
}

function FlowList({ title, total, rows, positive }: { title: string; total: number; rows: any[]; positive?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.sum)));
  return (
    <div className="min-w-0 p-[var(--dash-pad)]">
      <div className="flex items-baseline justify-between gap-2"><span className="adm-label">{title}</span><span className={clsx('font-num text-[14px] font-semibold', positive ? 'text-emerald-300' : 'text-[var(--px-acc-hi)]')}>{positive ? '+' : '−'}{n0(total)}</span></div>
      {rows.length === 0 ? <p className="mt-3 text-[12.5px] text-muted">Nothing in this period.</p> : (
        <ul className="mt-3 space-y-2.5">
          {rows.map((r) => (
            <li key={r.kind}>
              <div className="flex items-baseline justify-between gap-2 text-[12.5px]"><span className="truncate text-titanium">{kindLabel(r.kind)} <span className="text-muted">· {n0(r.count)}</span></span><span className="font-num text-premium">{n0(Math.abs(r.sum))}</span></div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/[0.05]"><div className="h-full rounded-full" style={{ width: `${(Math.abs(r.sum) / max) * 100}%`, background: positive ? '#2BC48A' : '#EE5A2A', minWidth: 3 }} /></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Ledger({ go, initialUser }: { go: Go; initialUser: string | null }) {
  const [source, setSource] = useState<'users' | 'house'>('users');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [userId, setUserId] = useState(initialUser ?? '');
  const [rows, setRows] = useState<any[]>([]);
  const [kinds, setKinds] = useState<string[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const load = async (append = false) => {
    setLoading(true);
    const p = new URLSearchParams({ source, limit: '60' });
    if (kind) p.set('kind', kind);
    if (dq) p.set('search', dq);
    if (userId && source === 'users') p.set('userId', userId);
    if (append && next) p.set('before', String(next));
    try {
      const r = await api<any>(`/admin/ledger?${p}`);
      setRows((prev) => (append ? [...prev, ...r.rows] : r.rows));
      setNext(r.nextBefore); setKinds(r.kinds ?? []); setErr(null);
    } catch (e) { setErr(errMsg(e)); } finally { setLoading(false); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(false); }, [source, kind, dq, userId]);
  return (
    <div className="dash-stack">
      <div className="flex flex-wrap items-center gap-2.5">
        <Seg label="Ledger" value={source} onChange={(v) => { setSource(v); setKind(''); }} options={[{ value: 'users', label: 'Player balances' }, { value: 'house', label: 'House bank' }]} />
        <Search value={q} onChange={setQ} placeholder={source === 'users' ? 'Player, email, note or reference' : 'Note or reference'} className="w-full sm:w-72" />
        <SelectField label="" className="w-full sm:w-52" value={kind} onChange={setKind} options={[{ value: '', label: 'All types' }, ...kinds.map((k) => ({ value: k, label: kindLabel(k) }))]} />
        {userId && source === 'users' && <Btn small onClick={() => setUserId('')}>Player #{userId} · clear</Btn>}
      </div>
      <Card pad={false} title={source === 'users' ? 'Player balance ledger' : 'House bank ledger'} sub="Every row is immutable; balances are the running total after the row">
        {loading && !rows.length ? <div className="space-y-2 p-4">{Array.from({ length: 8 }, (_, i) => <Skel key={i} className="h-10" />)}</div> : err && !rows.length ? <div className="p-4"><ErrorState error={err} onRetry={() => load(false)} /></div> : (
          <>
            <Table head={source === 'users' ? ['When', 'Player', 'Type', 'Amount', 'Balance after', 'Note'] : ['When', 'Type', 'Amount', 'Balance after', 'Note']} empty="No transactions." minW={820}
              align={source === 'users' ? ['l', 'l', 'l', 'r', 'r', 'l'] : ['l', 'l', 'r', 'r', 'l']}>
              {rows.map((t) => (
                <tr key={t.id}>
                  <td className="whitespace-nowrap text-muted">{dateTime(t.createdAt)}</td>
                  {source === 'users' && <td><button type="button" onClick={() => go('agents', { user: String(t.userId) })} className="text-left text-titanium hover:text-premium hover:underline">{t.userName}</button></td>}
                  <td className="whitespace-nowrap">{kindLabel(t.kind)}</td>
                  <td className={clsx('whitespace-nowrap text-right font-num', t.amount < 0 ? 'text-danger' : 'text-emerald-300')}>{ac(t.amount, true)}</td>
                  <td className="whitespace-nowrap text-right font-num">{ac(t.balanceAfter)}</td>
                  <td className="max-w-[340px] truncate text-muted" title={t.memo}>{t.memo || t.ref}</td>
                </tr>
              ))}
            </Table>
            {next && <LoadMore busy={loading} onClick={() => load(true)} />}
          </>
        )}
      </Card>
    </div>
  );
}
