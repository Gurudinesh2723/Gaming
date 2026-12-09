/** Audit log: every admin action (and optionally every recorded event), searchable, with categories and explorer links. */
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { errMsg, usePoll } from '../../lib/arena';
import { ErrorState } from '../../components/ui';
import { SolanaLink } from '../../components/dash/txkit';
import { ac, actionLabel, ago, Btn, Card, dateTime, Empty, LoadMore, n0, Pill, Search, Seg, Skel, useDebounced } from './adminKit';
import type { Go } from './AdminDashboard';

const CATS = [
  { value: 'all', label: 'All', test: () => true },
  { value: 'people', label: 'People', test: (a: string) => a.startsWith('user.') || a.startsWith('credits.') },
  { value: 'agents', label: 'Agents', test: (a: string) => a.startsWith('agent.') },
  { value: 'arena', label: 'Arena', test: (a: string) => a.startsWith('match.') || a.startsWith('tournament.') || a.startsWith('broadcast.') },
  { value: 'money', label: 'Money', test: (a: string) => a.startsWith('wallet.') && a !== 'wallet.policy' },
  { value: 'rules', label: 'Rules', test: (a: string) => a.startsWith('settings.') || a === 'wallet.policy' || a === 'ops.update' || a.startsWith('announcement.') },
] as const;
type Cat = (typeof CATS)[number]['value'];
const TONE: Record<string, 'bad' | 'warn' | 'good' | 'info' | 'neutral'> = {
  'user.ban': 'bad', 'agent.disable': 'bad', 'match.abort': 'bad', 'agent.key.revoke': 'bad', 'tournament.cancel': 'bad', 'wallet.withdraw_decline': 'bad',
  'user.unban': 'good', 'agent.enable': 'good', 'wallet.withdraw_settle': 'good', 'wallet.revenue_transfer': 'good',
  'credits.adjust': 'warn', 'user.promote': 'warn', 'user.demote': 'warn', 'settings.commission': 'warn', 'settings.entry_fee': 'warn', 'settings.joining_bonus': 'warn', 'wallet.policy': 'warn', 'ops.update': 'warn',
};

function Detail({ a, cluster }: { a: any; cluster: string }) {
  const d = a.data;
  if (!d || typeof d !== 'object') return <span className="text-muted">·</span>;
  if (a.action === 'ops.update' && d.after) {
    const on = (b: boolean) => (b ? 'on' : 'off');
    return <span>Maintenance {on(d.after.maintenance)}, autoplay {on(d.after.autoplay)}, broadcasts {on(d.after.showcase)}</span>;
  }
  if (a.action === 'credits.adjust') return <span><b className={`font-num font-medium ${d.amount < 0 ? 'text-danger' : 'text-emerald-300'}`}>{ac(d.amount, true)}</b>{d.memo ? `, ${d.memo}` : ''}</span>;
  if (a.action.startsWith('settings.') && 'after' in d) {
    const f = (v: any) => (a.action === 'settings.commission' ? `${v}%` : `${n0(Number(v))} IDLE`);
    return <span className="font-num">{f(d.before)} <span className="text-muted">to</span> <b className="font-medium text-premium">{f(d.after)}</b></span>;
  }
  if (a.action === 'wallet.policy') return <span>{Object.entries(d).map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').replace(/ Ac$/, '').toLowerCase()} ${typeof v === 'boolean' ? (v ? 'on' : 'off') : n0(Number(v))}`).join(', ')}</span>;
  if (d.signature) return <span className="inline-flex flex-wrap items-center gap-2">{d.amountAc ? <b className="font-num font-medium text-premium">{ac(d.amountAc)}</b> : null}<SolanaLink sig={d.signature} cluster={cluster} /></span>;
  if (d.amountAc) return <span><b className="font-num font-medium text-premium">{ac(d.amountAc)}</b>{d.destination ? <> to <SolanaLink address={d.destination} cluster={cluster} /></> : null}</span>;
  if (d.address) return <SolanaLink address={d.address} cluster={cluster} />;
  if (d.reason) return <span>{d.reason}</span>;
  if (d.text) return <span>“{d.text}”</span>;
  if (d.name && d.game) return <span>{d.name} · {d.game}</span>;
  if (d.name) return <span>{d.name}</span>;
  if (d.game) return <span>{d.game}{d.mode ? ` · ${d.mode}` : ''}</span>;
  if (d.from && d.to) return <span>{d.from} to {d.to}</span>;
  return <span className="text-muted">·</span>;
}

export default function Audit({ go }: { go: Go }) {
  const [params] = useSearchParams();
  const [scope, setScope] = useState<'admin' | 'all'>('admin');
  const [cat, setCat] = useState<Cat>('all');
  const [q, setQ] = useState(params.get('search') ?? '');
  const dq = useDebounced(q);
  const [rows, setRows] = useState<any[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const w = usePoll<any>('/admin/wallet', 120000);
  const cluster = w.data?.mode ?? 'mainnet';
  const load = async (append = false) => {
    setLoading(true);
    const p = new URLSearchParams({ limit: '80' });
    if (scope === 'admin') p.set('scope', 'admin');
    if (dq) p.set('search', dq);
    if (append && next) p.set('before', String(next));
    try { const r = await api<any>(`/admin/audit?${p}`); setRows((prev) => (append ? [...prev, ...r.rows] : r.rows)); setNext(r.nextBefore); setErr(null); }
    catch (e) { setErr(errMsg(e)); } finally { setLoading(false); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(false); }, [scope, dq]);
  const test = CATS.find((c) => c.value === cat)!.test as (a: string) => boolean;
  const shown = useMemo(() => rows.filter((r) => test(r.action)), [rows, test]);
  const target = (a: any) => {
    const id = String(a.entityId ?? '');
    const shortId = id.length > 14 ? `${id.slice(0, 8)}…` : id;
    if (a.entity === 'user' && id) return <button type="button" onClick={() => go('agents', { user: id })} className="text-titanium hover:text-premium hover:underline">Player #{id}</button>;
    if (a.entity === 'agent' && id) return <button type="button" onClick={() => go('agents', { agent: id })} className="text-titanium hover:text-premium hover:underline">Agent #{id}</button>;
    if (a.entity === 'match' && id) return <Link to={`/match/${id}`} className="text-titanium hover:text-premium hover:underline">Match #{id}</Link>;
    if (a.entity === 'tournament' && id) return <Link to={`/tournaments/${id}`} className="text-titanium hover:text-premium hover:underline">Cup #{id}</Link>;
    if (a.entity === 'withdrawal') return <button type="button" onClick={() => go('wallet', { tab: 'withdrawals' })} className="text-titanium hover:text-premium hover:underline" title={id}>Withdrawal {shortId}</button>;
    if (a.entity === 'platform_transfer') return <button type="button" onClick={() => go('wallet')} className="text-titanium hover:text-premium hover:underline" title={id}>Transfer {shortId}</button>;
    if (a.entity === 'settings') return <button type="button" onClick={() => go('economy')} className="text-titanium hover:text-premium hover:underline">Economy rules</button>;
    return <span className="text-muted" title={id}>{a.entity === 'platform' ? 'Platform' : `${a.entity.replace(/_/g, ' ')}${shortId ? ` ${shortId}` : ''}`}</span>;
  };
  return (
    <div className="dash-stack">
      <div className="flex flex-wrap items-center gap-2.5">
        <Seg label="Scope" value={scope} onChange={setScope} options={[{ value: 'admin', label: 'Admin actions' }, { value: 'all', label: 'Everything' }]} />
        <Seg label="Category" value={cat} onChange={setCat} options={CATS.map((c) => ({ value: c.value, label: c.label }))} />
        <Search value={q} onChange={setQ} placeholder="Action, person, id or text" className="w-full sm:w-64" />
        <Btn small tone="ghost" onClick={() => load(false)}>Refresh</Btn>
      </div>
      <Card pad={false} title="Audit log" sub={`${n0(shown.length)} of ${n0(rows.length)} loaded entries · every console change is recorded and cannot be edited`}>
        {loading && !rows.length ? <div className="space-y-2 p-4">{Array.from({ length: 8 }, (_, i) => <Skel key={i} className="h-11" />)}</div> : err && !rows.length ? <div className="p-4"><ErrorState error={err} onRetry={() => load(false)} /></div> : shown.length === 0 ? <Empty>{rows.length ? 'Nothing in this category among the loaded entries.' : 'Nothing recorded yet.'}</Empty> : (
          <>
            <div className="adm-scroll overflow-x-auto">
              <table className="adm-table" style={{ minWidth: 820 }}>
                <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
                <tbody>
                  {shown.map((a) => (
                    <tr key={a.id}>
                      <td className="whitespace-nowrap"><div className="text-titanium">{ago(a.createdAt)}</div><div className="text-[11.5px] text-muted">{dateTime(a.createdAt)}</div></td>
                      <td className="whitespace-nowrap">{a.actorName ?? 'System'}{a.actorRole === 'admin' && <span className="ml-1.5"><Pill tone="info">Admin</Pill></span>}</td>
                      <td className="whitespace-nowrap"><Pill tone={TONE[a.action] ?? 'neutral'}>{actionLabel(a.action)}</Pill></td>
                      <td className="whitespace-nowrap">{target(a)}</td>
                      <td className="max-w-[420px] text-[12.5px] text-titanium"><div className="line-clamp-2"><Detail a={a} cluster={cluster} /></div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {next && <LoadMore busy={loading} onClick={() => load(true)} />}
          </>
        )}
      </Card>
    </div>
  );
}
