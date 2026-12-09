/** Shared transaction rendering for the admin console: normalises the unified feed row and shows it as a table or as cards. */
import clsx from 'clsx';
import { SignedAmount, SolanaLink, SolanaLogo } from '../../components/dash/txkit';
import { dateTime, kindLabel, Pill, Table } from './adminKit';
import type { Go } from './AdminDashboard';

export interface Tx {
  key: string; at: string | null; source: 'ledger' | 'house' | 'chain'; kind: string; amount: number; unit: string; status: string;
  signature: string | null; cluster: string | null; memo: string; balanceAfter: number | null;
  userId: number | null; userName: string | null; agentId: number | null; agentName: string | null;
  /** Unified feed extras (optional: older payloads omit them). */
  id?: string; label?: string; agentAvatar?: string | null; matchId?: number | null; tournamentId?: number | null; game?: string | null;
  ref?: string | null; address?: string | null; asset?: string | null; assetAmount?: number | null; usdValue?: number | null;
}

/** Accepts the unified feed row in any reasonable shape (the backend contract is still settling). */
export function normTx(t: any, i = 0): Tx {
  const sig = t.signature ?? t.sig ?? t.txSignature ?? null;
  const srcRaw = String(t.source ?? t.ledger ?? (sig ? 'chain' : 'ledger')).toLowerCase();
  const source: Tx['source'] = srcRaw.startsWith('chain') || srcRaw.startsWith('on') ? 'chain' : srcRaw.startsWith('house') ? 'house' : 'ledger';
  const amount = Number(t.amount ?? t.signedAmount ?? t.amountAc ?? 0) || 0;
  return {
    key: t.id != null ? `${source}-${t.id}` : `${source}-row-${i}`, id: t.id != null ? String(t.id) : undefined, label: t.label ?? undefined, at: t.createdAt ?? t.time ?? t.at ?? null, source, kind: String(t.kind ?? t.type ?? 'unknown'), amount,
    unit: t.unit ?? t.asset ?? 'IDLE', status: String(t.status ?? 'completed'), signature: sig, cluster: t.cluster ?? null, memo: String(t.memo ?? t.note ?? ''),
    balanceAfter: t.balanceAfter ?? null,
    userId: t.user?.id ?? t.userId ?? null, userName: t.user?.displayName ?? t.user?.name ?? t.userName ?? t.displayName ?? null,
    agentId: t.agent?.id ?? t.agentId ?? null, agentName: t.agent?.name ?? t.agentName ?? null,
    agentAvatar: t.agentAvatar ?? t.agent?.avatar ?? null, matchId: t.matchId ?? null, tournamentId: t.tournamentId ?? null, game: t.game ?? null,
    ref: t.ref ?? null, address: t.address ?? null, asset: t.asset ?? null, assetAmount: t.assetAmount ?? null, usdValue: t.usdValue ?? null,
  };
}

export type StatusGroup = 'settled' | 'pending' | 'failed';
export function statusGroup(status: string): StatusGroup {
  const s = status.toLowerCase();
  if (['failed', 'rejected', 'declined', 'cancelled', 'canceled', 'error'].includes(s)) return 'failed';
  if (['detected', 'verified', 'sweeping', 'requested', 'queued', 'processing', 'pending', 'signed', 'confirming'].includes(s)) return 'pending';
  return 'settled';
}

export const SOURCE_LABEL: Record<Tx['source'], string> = { ledger: 'Player ledger', house: 'House bank', chain: 'On chain' };
const STATUS_TONE = (s: string): 'good' | 'warn' | 'bad' | 'info' | 'neutral' =>
  ({ completed: 'good', credited: 'good', confirmed: 'good', settled: 'good', pending: 'warn', processing: 'info', sweeping: 'info', detected: 'info', verified: 'info', failed: 'bad', rejected: 'neutral', declined: 'neutral' } as const)[s as 'completed'] ?? 'neutral';

export function SourceChip({ s }: { s: Tx['source'] }) {
  return s === 'chain'
    ? <span className="inline-flex items-center gap-1.5 text-[12px] text-gold-300"><SolanaLogo className="size-3.5" />On chain</span>
    : <span className="text-[12px] text-muted">{SOURCE_LABEL[s]}</span>;
}

function Who({ t, go }: { t: Tx; go?: Go }) {
  return (
    <div className="min-w-0">
      {t.userName
        ? (go && t.userId ? <button type="button" onClick={() => go('agents', { user: String(t.userId) })} className="block max-w-full truncate text-left text-titanium hover:text-premium hover:underline">{t.userName}</button> : <span className="block truncate text-titanium">{t.userName}</span>)
        : <span className="text-muted">{t.source === 'house' ? 'House bank' : '·'}</span>}
      {t.agentName && (go && t.agentId ? <button type="button" onClick={() => go('agents', { agent: String(t.agentId) })} className="block max-w-full truncate text-left text-[12px] text-muted hover:text-premium hover:underline">{t.agentName}</button> : <span className="block truncate text-[12px] text-muted">{t.agentName}</span>)}
    </div>
  );
}

function Ref({ t }: { t: Tx }) {
  if (t.signature) return <SolanaLink sig={t.signature} cluster={t.cluster} />;
  return <span className="block max-w-[260px] truncate text-muted" title={t.memo}>{t.memo || '·'}</span>;
}

export function TxList({ rows, go, empty = 'No transactions.', compactCols }: { rows: Tx[]; go?: Go; empty?: string; compactCols?: boolean }) {
  return (
    <>
      <div className="hidden md:block">
        <Table head={compactCols ? ['When', 'Type', 'Amount', 'Status', 'Reference'] : ['When', 'Who', 'Type', 'Amount', 'Status', 'Source', 'Reference']} empty={empty} minW={compactCols ? 640 : 960}>
          {rows.map((t) => (
            <tr key={t.key}>
              <td className="whitespace-nowrap text-muted">{dateTime(t.at)}</td>
              {!compactCols && <td className="max-w-[200px]"><Who t={t} go={go} /></td>}
              <td className="text-premium">{kindLabel(t.kind)}</td>
              <td className="whitespace-nowrap"><SignedAmount value={t.amount} unit={t.unit === 'IDLE' ? 'IDLE' : t.unit} /></td>
              <td><Pill tone={STATUS_TONE(t.status)}>{t.status}</Pill></td>
              {!compactCols && <td><SourceChip s={t.source} /></td>}
              <td><Ref t={t} /></td>
            </tr>
          ))}
        </Table>
      </div>
      <ul className="divide-y divide-white/[0.05] md:hidden">
        {rows.length === 0 && <li className="px-4 py-10 text-center text-[13px] text-muted">{empty}</li>}
        {rows.map((t) => (
          <li key={t.key} className="space-y-1.5 px-4 py-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><div className="truncate text-[14px] font-medium text-premium">{kindLabel(t.kind)}</div><div className="text-[12px] text-muted">{dateTime(t.at)}</div></div>
              <SignedAmount value={t.amount} unit={t.unit} className="shrink-0 text-[15px]" />
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Pill tone={STATUS_TONE(t.status)}>{t.status}</Pill>
              <SourceChip s={t.source} />
              {!compactCols && t.userName && <span className="min-w-0 truncate text-[12px] text-muted">{t.userName}{t.agentName ? ` · ${t.agentName}` : ''}</span>}
            </div>
            {(t.signature || t.memo) && <div className={clsx('min-w-0 text-[12px]', !t.signature && 'truncate text-muted')}><Ref t={t} /></div>}
          </li>
        ))}
      </ul>
    </>
  );
}

export function toCsv(rows: Tx[]) {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['time', 'source', 'kind', 'amount', 'unit', 'status', 'user_id', 'user', 'agent_id', 'agent', 'signature', 'cluster', 'memo'];
  return [head.join(','), ...rows.map((t) => [t.at, t.source, t.kind, t.amount, t.unit, t.status, t.userId, t.userName, t.agentId, t.agentName, t.signature, t.cluster, t.memo].map(esc).join(','))].join('\n');
}
export function downloadCsv(rows: Tx[], name = 'transactions') {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
