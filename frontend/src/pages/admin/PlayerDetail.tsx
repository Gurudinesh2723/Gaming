import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { errMsg, usePoll } from '../../lib/arena';
import { useAuth } from '../../lib/auth';
import { toast } from '../../lib/toast';
import { ConfirmDialog, ErrorState } from '../../components/ui';
import { RowsSkeleton } from '../../components/kit';
import { ac, actionLabel, ago, Btn, Card, dateTime, Drawer, FormError, GameChip, Kpi, KpiGrid, kindLabel, Modal, n0, Pill, Search, Seg, SelectField, Table, TextField, useDebounced } from './adminKit';
import type { Go } from './AdminDashboard';

export function StatusPills({ u }: { u: any }) {
  return (
    <span className="flex flex-wrap gap-1">
      {u.bannedAt ? <Pill tone="bad">Suspended</Pill> : <Pill tone="good">Active</Pill>}
      {u.role === 'admin' && <Pill tone="info">Admin</Pill>}
      {u.isDemo && <Pill>Demo</Pill>}
    </span>
  );
}

export function UserDetail({ id, go, onChanged }: { id: number; go: Go; onChanged: () => void }) {
  const { user: me } = useAuth();
  const d = usePoll<any>(`/admin/users/${id}`, 20000);
  const [modal, setModal] = useState<null | 'credits' | 'ban' | 'role' | 'signout' | 'unban'>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [reason, setReason] = useState('');
  const [tab, setTab] = useState<'agents' | 'matches' | 'ledger' | 'withdrawals' | 'activity'>('agents');
  if (d.loading && !d.data) return <RowsSkeleton n={6} />;
  if (!d.data) return <ErrorState error={d.error} onRetry={d.reload} />;
  const { user: u, record, agents, matches, transactions, audit, sessions, creditsByKind } = d.data;
  const withdrawals: any[] = d.data.withdrawals ?? [];
  const account = d.data.account as { emailSignIn: boolean; maxAgents: number } | undefined;
  const self = me?.id === u.id;
  const done = (msg: string) => { toast(msg); setModal(null); setErr(null); d.reload(); onChanged(); };
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true); setErr(null);
    try { await fn(); done(msg); return true; } catch (e) { setErr(errMsg(e)); if (modal !== 'credits' && modal !== 'ban') toast.error(errMsg(e)); return false; } finally { setBusy(false); }
  };
  const submitCredits = (e: FormEvent) => {
    e.preventDefault();
    const n = Math.round(Number(amount));
    if (!Number.isFinite(n) || n === 0) return setErr('Enter a whole number, for example 500 or −200.');
    if (memo.trim().length < 3) return setErr('Add a short note so the change is traceable.');
    run(() => api('/admin/credits', { body: { userId: u.id, amount: n, memo: memo.trim() } }), `${n > 0 ? 'Added' : 'Removed'} ${Math.abs(n).toLocaleString('en-US')} IDLE`).then((ok) => { if (ok) { setAmount(''); setMemo(''); } });
  };
  const submitBan = (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) return setErr('Give a reason (it is kept in the audit log).');
    run(() => api(`/admin/users/${u.id}/ban`, { body: { reason: reason.trim() } }), 'Account suspended').then((ok) => { if (ok) setReason(''); });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-carbon font-display text-[22px] font-extrabold text-premium">{u.displayName.slice(0, 1).toUpperCase()}</div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h2 className="text-[20px] font-semibold text-premium">{u.displayName}</h2><StatusPills u={u} />{u.role !== 'admin' && account && (account.emailSignIn ? <Pill tone="good">Email sign in</Pill> : <Pill tone="warn">No email yet</Pill>)}</div>
          <div className="mt-0.5 break-all text-[13px] text-muted">{u.email} · #{u.id}{u.city ? ` · ${u.city}` : ''}</div>
          <div className="mt-0.5 text-[12px] text-muted">Joined {dateTime(u.createdAt)} · last login {ago(u.lastLoginAt)} · {sessions.active} active session{sessions.active === 1 ? '' : 's'}</div>
          {u.bannedAt && <div className="mt-2 rounded-[3px] border border-molten/30 bg-molten/10 px-3 py-2 text-[13px] text-molten">Suspended {dateTime(u.bannedAt)}: {u.banReason}</div>}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Btn tone="primary" small onClick={() => { setErr(null); setModal('credits'); }}>Adjust IDLE</Btn>
        {!self && (u.bannedAt
          ? <Btn small onClick={() => { setErr(null); setModal('unban'); }}>Restore account</Btn>
          : u.role !== 'admin' && <Btn tone="danger" small onClick={() => { setErr(null); setModal('ban'); }}>Suspend account</Btn>)}
        {!self && !u.bannedAt && <Btn small onClick={() => { setErr(null); setModal('role'); }}>{u.role === 'admin' ? 'Remove admin' : 'Make admin'}</Btn>}
        {!self && sessions.active > 0 && <Btn small onClick={() => { setErr(null); setModal('signout'); }}>Sign out everywhere</Btn>}
        <Btn small tone="ghost" onClick={() => go('transactions', { user: String(u.id) })}>All transactions</Btn>
      </div>

      <KpiGrid cols={4}>
        <Kpi label="Balance" value={ac(u.credits)} tone={u.credits < 50 ? 'warn' : undefined} />
        <Kpi label="Matches" value={n0(record.played)} sub={`${record.wins} W · ${record.losses} L · ${record.draws} D`} />
        <Kpi label="Win rate" value={record.played ? `${Math.round((record.wins / record.played) * 100)}%` : '·'} />
        <Kpi label="Match net" value={ac(record.net, true)} tone={record.net < 0 ? 'warn' : undefined} sub="entries vs winnings" />
      </KpiGrid>

      {creditsByKind.length > 0 && (
        <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-[12px] text-muted">
          {creditsByKind.map((k: any) => <span key={k.kind}>{kindLabel(k.kind)} <span className={k.sum < 0 ? 'text-molten' : 'text-titanium'}>{ac(k.sum, true)}</span> <span className="opacity-70">({k.count})</span></span>)}
        </div>
      )}

      <Seg label="Profile section" value={tab} onChange={setTab} options={[{ value: 'agents', label: `Agents ${agents.length}${account && u.role !== 'admin' ? ` of ${account.maxAgents}` : ''}` }, { value: 'matches', label: 'Matches' }, { value: 'ledger', label: 'IDLE ledger' }, { value: 'withdrawals', label: `Withdrawals ${withdrawals.length}` }, { value: 'activity', label: 'Activity' }]} />

      <Card pad={false}>
        {tab === 'agents' && (
          <Table head={['Agent', 'Type', 'Record', 'Last seen', '']} empty="No agents yet." minW={560}>
            {agents.map((a: any) => (
              <tr key={a.id}>
                <td><Link to={`/agents/${a.id}`} className="font-medium text-premium hover:underline">{a.name}</Link><div className="text-[12px] text-muted">#{a.id}{a.keyPrefix ? ` · ${a.keyPrefix}…` : ''}</div></td>
                <td><span className="flex flex-wrap gap-1">{a.kind === 'external' ? <Pill tone="info">AI agent</Pill> : <Pill>No code</Pill>}{a.disabled ? <Pill tone="bad">{a.disabled === 2 ? 'Parked' : 'Suspended'}</Pill> : null}{!a.autoplay && <Pill>Autoplay off</Pill>}</span></td>
                <td className="font-num tabular-nums">{a.wins} W / {a.matches}</td>
                <td className="text-muted">{a.kind === 'external' ? ago(a.lastSeenAt) : '·'}</td>
                <td className="text-right"><Btn small tone="ghost" onClick={() => go('agents', { agent: String(a.id) })}>Manage</Btn></td>
              </tr>
            ))}
          </Table>
        )}
        {tab === 'matches' && (
          <Table head={['Match', 'Game', 'Opponents', 'Result', 'When']} empty="No matches yet." minW={600}>
            {matches.map((m: any) => {
              const mine = m.participants.filter((p: any) => agents.some((a: any) => a.id === p.agentId));
              const delta = mine.reduce((s: number, p: any) => s + (p.creditDelta ?? 0), 0);
              const won = m.winnerTeam != null && mine.some((p: any) => p.team === m.winnerTeam);
              return (
                <tr key={m.id}>
                  <td><Link to={`/match/${m.id}`} className="text-premium hover:underline">#{m.id}</Link> <span className="text-[12px] text-muted">{m.kind}</span></td>
                  <td><GameChip game={m.game} /></td>
                  <td className="max-w-[220px] truncate text-muted">{m.participants.map((p: any) => p.name).join(' vs ')}</td>
                  <td>{m.status !== 'done' ? <Pill tone={m.status === 'failed' ? 'bad' : 'info'}>{m.status}</Pill> : m.winnerTeam == null ? <Pill>Draw</Pill> : won ? <Pill tone="good">Won {ac(delta, true)}</Pill> : <Pill tone="bad">Lost {ac(delta, true)}</Pill>}</td>
                  <td className="whitespace-nowrap text-muted">{ago(m.createdAt)}</td>
                </tr>
              );
            })}
          </Table>
        )}
        {tab === 'withdrawals' && (
          <Table head={['Requested', 'Amount', 'To', 'Status', 'Transaction']} empty="No withdrawals." minW={640}>
            {withdrawals.map((w: any) => (
              <tr key={w.id}>
                <td className="whitespace-nowrap text-muted">{dateTime(w.createdAt)}</td>
                <td className="font-num tabular-nums">{ac(w.amountAc)}</td>
                <td className="max-w-[180px] truncate font-mono text-[12px] text-muted" title={w.destination}>{w.destination}</td>
                <td><Pill tone={w.status === 'completed' ? 'good' : w.status === 'failed' || w.status === 'rejected' ? 'bad' : 'info'}>{w.status.replace(/_/g, ' ')}</Pill></td>
                <td className="max-w-[180px] truncate font-mono text-[12px] text-muted" title={w.signature ?? ''}>{w.signature ?? '·'}</td>
              </tr>
            ))}
          </Table>
        )}
        {tab === 'ledger' && (
          <Table head={['When', 'Type', 'Amount', 'Balance', 'Note']} empty="No transactions." minW={600}>
            {transactions.map((t: any) => (
              <tr key={t.id}>
                <td className="whitespace-nowrap text-muted">{dateTime(t.createdAt)}</td>
                <td>{kindLabel(t.kind)}</td>
                <td className={`font-num tabular-nums ${t.amount < 0 ? 'text-molten' : 'text-emerald-300'}`}>{ac(t.amount, true)}</td>
                <td className="font-num tabular-nums">{ac(t.balanceAfter)}</td>
                <td className="max-w-[260px] truncate text-muted" title={t.memo}>{t.memo}</td>
              </tr>
            ))}
          </Table>
        )}
        {tab === 'activity' && (
          <Table head={['When', 'Action', 'By', 'Details']} empty="No recorded activity." minW={560}>
            {audit.map((a: any) => (
              <tr key={a.id}>
                <td className="whitespace-nowrap text-muted">{dateTime(a.createdAt)}</td>
                <td className="text-premium">{actionLabel(a.action)}</td>
                <td>{a.actorId === u.id ? 'Self' : a.actorName ?? 'System'}</td>
                <td className="max-w-[260px] truncate text-muted">{a.data ? (a.data.reason ?? a.data.memo ?? (a.data.amount != null ? ac(a.data.amount, true) : a.data.name ?? '')) : ''}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal open={modal === 'credits'} title={`Adjust IDLE for ${u.displayName}`} onClose={() => setModal(null)}>
        <form onSubmit={submitCredits} className="space-y-3" noValidate>
          <TextField label="Amount (IDLE)" type="number" value={amount} onChange={setAmount} placeholder="500 to add, −200 to remove" autoFocus hint={`Current balance ${ac(u.credits)}. IDLE Tokens are virtual and cannot be bought or cashed out.`} />
          <TextField label="Note" value={memo} onChange={setMemo} placeholder="e.g. Compensation for a failed match" />
          <FormError>{err}</FormError>
          <div className="flex justify-end gap-2 pt-2"><Btn onClick={() => setModal(null)}>Cancel</Btn><Btn type="submit" tone="primary" disabled={busy}>{busy ? 'Saving…' : 'Apply'}</Btn></div>
        </form>
      </Modal>
      <Modal open={modal === 'ban'} title={`Suspend ${u.displayName}?`} onClose={() => setModal(null)}>
        <form onSubmit={submitBan} className="space-y-3" noValidate>
          <p className="text-[13px] leading-relaxed text-titanium">They are signed out at once and cannot log in. Their {agents.length} agent{agents.length === 1 ? '' : 's'} stop playing and leave every queue. You can restore the account later.</p>
          <TextField label="Reason" value={reason} onChange={setReason} placeholder="e.g. Abusing the agent API" autoFocus />
          <FormError>{err}</FormError>
          <div className="flex justify-end gap-2 pt-2"><Btn onClick={() => setModal(null)}>Cancel</Btn><Btn type="submit" tone="danger" disabled={busy}>{busy ? 'Suspending…' : 'Suspend account'}</Btn></div>
        </form>
      </Modal>
      <ConfirmDialog open={modal === 'unban'} title="Restore this account?" body="They can sign in again and their agents return to play." confirmLabel="Restore" accent="electric" busy={busy}
        onCancel={() => setModal(null)} onConfirm={() => run(() => api(`/admin/users/${u.id}/unban`, { method: 'POST' }), 'Account restored')} />
      <ConfirmDialog open={modal === 'role'} title={u.role === 'admin' ? 'Remove admin access?' : 'Make this user an admin?'}
        body={u.role === 'admin' ? 'They lose access to this console immediately.' : 'Admins can see every account, change balances and suspend users. Only grant this to people you trust.'}
        confirmLabel={u.role === 'admin' ? 'Remove admin' : 'Make admin'} accent={u.role === 'admin' ? 'molten' : 'gold'} busy={busy}
        onCancel={() => setModal(null)} onConfirm={() => run(() => api(`/admin/users/${u.id}/role`, { body: { role: u.role === 'admin' ? 'user' : 'admin' } }), u.role === 'admin' ? 'Admin access removed' : 'Admin access granted')} />
      <ConfirmDialog open={modal === 'signout'} title="Sign out everywhere?" body="Every active session for this account ends. They can sign in again." confirmLabel="Sign out" busy={busy}
        onCancel={() => setModal(null)} onConfirm={() => run(() => api(`/admin/users/${u.id}/sessions/revoke`, { method: 'POST' }), 'Signed out of every device')} />
    </div>
  );
}
