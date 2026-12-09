import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { errMsg } from '../../lib/arena';
import { toast } from '../../lib/toast';
import { ConfirmDialog, ErrorState } from '../../components/ui';
import { ac, Btn, Card, dateTime, dur, gameName, GameChip, Kpi, KpiGrid, LoadMore, n0, Pill, Search, Seg, SelectField, Skel, Table, Toggle, useDebounced } from './adminKit';
import { useAdminData } from './adminCtx';
import type { Go } from './AdminDashboard';

type Status = 'all' | 'live' | 'done' | 'failed' | 'stuck';
const KINDS = ['casual', 'ranked', 'challenge', 'tournament', 'broadcast'];

export default function Matches({ go }: { go: Go }) {
  const [params] = useSearchParams();
  const [status, setStatus] = useState<Status>((params.get('status') as Status) || 'all');
  const [game, setGame] = useState('');
  const [kind, setKind] = useState('');
  const [real, setReal] = useState(params.get('real') === '1');
  const { summary: sum } = useAdminData();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [rows, setRows] = useState<any[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [games, setGames] = useState<{ id: string; name: string }[]>([]);
  const [confirm, setConfirm] = useState<null | { kind: 'abort' | 'finalize'; m: any }>(null);
  const [busy, setBusy] = useState(false);

  const qs = (before?: number | null) => {
    const p = new URLSearchParams({ limit: '40' });
    if (status !== 'all') p.set('status', status);
    if (game) p.set('game', game);
    if (kind) p.set('kind', kind);
    if (real) p.set('real', '1');
    if (dq) p.set('search', dq);
    if (before) p.set('before', String(before));
    return p.toString();
  };
  const load = async (append = false) => {
    setLoading(true);
    try {
      const r = await api<any>(`/admin/matches?${qs(append ? next : null)}`);
      setRows((prev) => (append ? [...prev, ...r.matches] : r.matches));
      setNext(r.nextBefore);
      setErr(null);
    } catch (e) { setErr(errMsg(e)); } finally { setLoading(false); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(false); }, [status, game, kind, real, dq]);
  useEffect(() => { api<any[]>('/games').then((g) => setGames(g.map((x: any) => ({ id: x.id, name: x.name })))).catch(() => {}); }, []);

  const act = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      await api(`/admin/matches/${confirm.m.id}/${confirm.kind}`, { method: 'POST' });
      toast(confirm.kind === 'abort' ? `Match #${confirm.m.id} aborted · entries refunded` : `Match #${confirm.m.id} finalized`);
      setConfirm(null);
      load(false);
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <div className="dash-stack">
      {sum?.matches && (
        <KpiGrid cols={4}>
          <Kpi label="Live now" value={n0(sum.matches.live)} sub={`${n0(sum.matches.queued)} waiting in queue`} tone={sum.matches.live ? 'good' : undefined} onClick={() => setStatus('live')} />
          <Kpi label="Finished today" value={n0(sum.matches.today)} sub={`${n0(sum.matches.week)} in 7 days · house broadcasts included`} onClick={() => setStatus('done')} />
          <Kpi label="Failed, 24 hours" value={n0(sum.matches.failed24h)} sub="entries refunded automatically" tone={sum.matches.failed24h ? 'warn' : undefined} onClick={() => setStatus('failed')} />
          <Kpi label="Stuck" value={n0(sum.matches.stuck)} sub="running over 30 minutes" tone={sum.matches.stuck ? 'bad' : undefined} onClick={() => setStatus('stuck')} />
        </KpiGrid>
      )}
      <div className="flex flex-wrap items-center gap-2.5">
        <Search value={q} onChange={setQ} placeholder="Match id, agent or owner" className="w-full sm:w-64" />
        <Seg label="Status" value={status} onChange={setStatus} options={[{ value: 'all', label: 'All' }, { value: 'live', label: 'Live' }, { value: 'done', label: 'Finished' }, { value: 'failed', label: 'Failed' }, { value: 'stuck', label: 'Stuck' }]} />
        <SelectField label="" className="w-[150px]" value={game} onChange={setGame} options={[{ value: '', label: 'All games' }, ...games.map((g) => ({ value: g.id, label: gameName(g.id) }))]} />
        <SelectField label="" className="w-[140px]" value={kind} onChange={setKind} options={[{ value: '', label: 'All types' }, ...KINDS.map((k) => ({ value: k, label: k.charAt(0).toUpperCase() + k.slice(1) }))]} />
      </div>
      <Card pad={false} title="Matches" sub={`${n0(rows.length)} loaded, newest first${real ? ', player matches only' : ''}`} action={<><div className="w-[210px]"><Toggle on={real} onChange={setReal} label="Hide house broadcasts" /></div><Btn small tone="ghost" onClick={() => load(false)}>Refresh</Btn></>}>
        {loading && !rows.length ? <div className="space-y-2 p-4">{Array.from({ length: 8 }, (_, i) => <Skel key={i} className="h-11" />)}</div> : err && !rows.length ? <div className="p-4"><ErrorState error={err} onRetry={() => load(false)} /></div> : (
          <>
            <Table head={['Match', 'Game', 'Players', 'Status', 'Pot', 'Length', 'Started', '']} empty="No matches match these filters." minW={980} align={['l', 'l', 'l', 'l', 'r', 'r', 'l', 'r']}>
              {rows.map((m) => {
                const teams: any[][] = [];
                for (const p of m.participants) (teams[p.team] ??= []).push(p);
                return (
                  <tr key={m.id}>
                    <td className="whitespace-nowrap"><Link to={`/match/${m.id}`} className="font-medium text-premium hover:underline">#{m.id}</Link><div className="text-[12px] text-muted">{m.kind}{m.tournamentId ? ` · cup #${m.tournamentId}` : ''}</div></td>
                    <td><GameChip game={m.game} /><div className="text-[12px] text-muted">{m.mode}{m.venue ? ` · ${m.venue}` : ''}</div></td>
                    <td className="max-w-[320px]">
                      {teams.slice(0, 3).map((t, i) => (
                        <div key={i} className={`truncate text-[13px] ${m.winnerTeam === i ? 'text-premium' : 'text-titanium'}`}>
                          {m.winnerTeam === i && <span className="mr-1 text-gold" aria-label="Winner">★</span>}
                          {t.map((p) => (p.kind === 'house' ? p.name : p.ownerName && p.ownerName !== p.name ? `${p.name} (${p.ownerName})` : p.name)).join(', ')}
                          {t.some((p) => p.creditDelta) ? <span className="ml-1.5 text-[12px] text-muted">{ac(t.reduce((s, p) => s + (p.creditDelta ?? 0), 0), true)}</span> : null}
                        </div>
                      ))}
                      {teams.length > 3 && <div className="text-[12px] text-muted">+{teams.length - 3} more · {m.participants.length} players</div>}
                    </td>
                    <td>
                      {m.status === 'done' ? (m.winnerTeam == null ? <Pill>Draw</Pill> : <Pill tone="good">Finished</Pill>)
                        : m.status === 'failed' ? <Pill tone="bad" title={m.error ?? ''}>Failed</Pill>
                        : <Pill tone="info">{m.running ? 'Live' : m.status === 'pending' ? 'Starting' : m.status.charAt(0).toUpperCase() + m.status.slice(1)}</Pill>}
                      {m.status === 'failed' && m.error && <div className="mt-1 max-w-[200px] truncate text-[11px] text-muted" title={m.error}>{m.error}</div>}
                    </td>
                    <td className="whitespace-nowrap text-right font-num text-[color:var(--adm-idle)]">{m.pot ? ac(m.pot) : <span className="text-muted">Free</span>}</td>
                    <td className="whitespace-nowrap text-right font-num tabular-nums text-muted">{dur(m.durationMs ?? (m.startedAt && m.status !== 'done' && m.status !== 'failed' ? Date.now() - Date.parse(m.startedAt) : null))}</td>
                    <td className="whitespace-nowrap text-muted">{dateTime(m.startedAt ?? m.createdAt)}</td>
                    <td>
                      <span className="flex justify-end gap-1.5">
                        {(m.status === 'live' || m.status === 'pending') && <Btn small tone="danger" onClick={() => setConfirm({ kind: 'abort', m })}>Abort</Btn>}
                        {m.status === 'done' && !m.finalized && <Btn small onClick={() => setConfirm({ kind: 'finalize', m })}>Finalize</Btn>}
                        {m.participants[0]?.agentId && <Btn small tone="ghost" onClick={() => go('agents', { agent: String(m.participants.find((p: any) => p.agentId)?.agentId) })}>Agent</Btn>}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </Table>
            {next && <LoadMore busy={loading} onClick={() => load(true)} />}
          </>
        )}
      </Card>
      <ConfirmDialog open={confirm?.kind === 'abort'} title={`Abort match #${confirm?.m.id}?`} body="The match stops now, counts as failed and every entry fee goes back to its owner." confirmLabel="Abort match" busy={busy} onCancel={() => setConfirm(null)} onConfirm={act} />
      <ConfirmDialog open={confirm?.kind === 'finalize'} title={`Finalize match #${confirm?.m.id}?`} body="Settles IDLE payouts and ratings for a finished match that was not settled. Safe to repeat; it never pays twice." confirmLabel="Finalize" accent="electric" busy={busy} onCancel={() => setConfirm(null)} onConfirm={act} />
    </div>
  );
}
