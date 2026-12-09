/** Settings: configuration (read only values from the environment), service health, backups and the game catalogue. */
import { useState } from 'react';
import clsx from 'clsx';
import { getToken } from '../../lib/api';
import { errMsg, usePoll } from '../../lib/arena';
import { toast } from '../../lib/toast';
import { ErrorState } from '../../components/ui';
import { ago, Btn, Card, gameHex, gameName, n0, Pill, Skel, uptime } from './adminKit';
import { Ring } from './charts';
import { useAdminData } from './adminCtx';
import type { Go } from './AdminDashboard';

export default function Settings({ go }: { go?: Go }) {
  const s = usePoll<any>('/admin/settings');
  const eco = usePoll<any>('/admin/settings/economy', 60000);
  const { summary: sum } = useAdminData();
  const [busy, setBusy] = useState(false);
  const backup = sum?.health?.services?.find((x: any) => x.key === 'backups');

  const download = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/admin/backup', { headers: { Authorization: `Bearer ${getToken() ?? ''}` } });
      if (!res.ok) {
        // the server explains itself (for example how much disk is missing): show that, not just the status number
        const why = await res.json().then((j: any) => (typeof j?.error === 'string' ? j.error : null)).catch(() => null);
        throw new Error(res.status === 404 ? 'Backups are not configured on this server.' : why ?? `Backup failed (${res.status})`);
      }
      const blob = await res.blob();
      const name = /filename="?([^";]+)"?/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? `proxplay-${new Date().toISOString().slice(0, 10)}.db`;
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast(`Backup downloaded · ${(blob.size / 1048576).toFixed(1)} MB`);
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  if (!s.data && s.loading) return <div className="dash-stack"><Skel className="h-[150px]" /><div className="grid gap-[var(--dash-gap)] xl:grid-cols-2"><Skel className="h-[300px]" /><Skel className="h-[300px]" /></div></div>;
  if (!s.data) return <ErrorState error={s.error} onRetry={s.reload} />;
  const Rows = ({ rows }: { rows: any[] }) => (
    <dl className="divide-y divide-white/[0.05]">
      {rows.map((r) => (
        <div key={r.key} className="flex items-center gap-4 px-[var(--dash-pad)] py-2.5">
          <dt className="min-w-0 flex-1 text-[13px] text-titanium">{r.label.replace(/ \(set by admin\)$/, '')}{r.env && <div className="mt-0.5 font-mono text-[11px] text-muted">{r.key}</div>}</dt>
          <dd className="flex items-center gap-2 text-right font-num text-[14px] font-medium text-premium">{r.value}{r.editable && <Pill tone="info">Economy</Pill>}</dd>
        </div>
      ))}
    </dl>
  );
  const h = sum?.health;
  const e = eco.data;
  return (
    <div className="dash-stack">
      <Card title="Economy rules live now" sub="Edit them on the Economy page; every change is audited" action={go && <Btn small tone="primary" onClick={() => go('economy')}>Open economy controls</Btn>}>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[['Commission', e ? `${e.commissionPct}%` : '·'], ['Entry fee', e ? `${n0(e.entryFee)} IDLE` : '·'], ['Joining bonus', e ? `${n0(e.joiningBonus)} IDLE` : '·'], ['Withdrawal minimum', e ? `${n0(e.minWithdrawalAc)} IDLE` : '·']].map(([k, v]) => (
            <div key={k} className="adm-inset px-3.5 py-3"><dt className="adm-label">{k}</dt><dd className="mt-1 font-num text-[18px] font-semibold text-premium">{v}</dd></div>
          ))}
        </dl>
      </Card>

      <div className="grid gap-[var(--dash-gap)] xl:grid-cols-2">
        <Card title="Economy configuration" sub="Values with a variable name are set in the hosting environment" pad={false}><Rows rows={s.data.economy} /></Card>
        <Card title="Matchmaking" sub="Queue timing and house fill" pad={false}><Rows rows={s.data.matchmaking} /></Card>
      </div>

      <div className="grid gap-[var(--dash-gap)] xl:grid-cols-2">
        <Card title="Service health" sub={h ? `Node ${h.node} · up ${uptime(h.uptimeSec)}` : 'Loading'}>
          {!h ? <Skel className="h-48" /> : (
            <>
              <div className="grid grid-cols-3 gap-2">
                {[{ k: 'Memory', v: h.memoryMb, max: 1024, c: 'var(--px-acc-2)' }, { k: 'Heap', v: h.heapMb, max: Math.max(256, h.memoryMb), c: 'var(--px-text-2)' }, { k: 'Database', v: h.dbMb, max: Math.max(2048, h.dbMb * 1.25), c: 'var(--px-acc)' }].map((g) => (
                  <div key={g.k} className="flex flex-col items-center"><Ring value={g.v / g.max} size={70} stroke={6} color={g.c}><div className="font-num text-[13px] font-semibold text-premium">{Math.round(g.v)}</div></Ring><div className="mt-1.5 text-[11px] text-muted">{g.k} MB</div></div>
                ))}
              </div>
              <ul className="mt-4 divide-y divide-white/[0.05]">
                {h.services.map((x: any) => (
                  <li key={x.key} className="flex items-center gap-3 py-2">
                    <span aria-hidden className={clsx('size-2 shrink-0 rounded-full', x.paused ? 'bg-white/25' : x.ok ? 'bg-emerald-400' : 'bg-molten')} />
                    <span className="min-w-0 flex-1"><span className="block text-[13px] text-premium">{x.name}</span><span className="block truncate text-[11.5px] text-muted">{x.lastError ? <span className="text-[var(--px-acc-hi)]">{x.lastError}</span> : x.detail}{x.lastBeat ? ` · last beat ${ago(x.lastBeat)}` : ''}</span></span>
                    <Pill tone={x.paused ? 'neutral' : x.ok ? 'good' : 'bad'}>{x.paused ? 'Off' : x.ok ? 'Healthy' : 'Down'}</Pill>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
        <div className="grid content-start gap-[var(--dash-gap)]">
          <Card title="Database backup" action={backup && (backup.paused ? <Pill>Not configured</Pill> : <Pill tone="good">Daily</Pill>)}>
            <p className="text-[13px] leading-relaxed text-titanium">Download a complete, consistent copy of the database: users, agents, matches and every ledger. Automatic snapshots run daily on the server disk{backup?.lastBeat ? `; the latest was ${ago(backup.lastBeat)}` : ''}.</p>
            <p className="mt-2 text-[12px] text-muted">The file contains private data such as email addresses. Store it somewhere safe.</p>
            <div className="mt-4"><Btn tone="primary" onClick={download} disabled={busy}>{busy ? 'Preparing…' : 'Download backup'}</Btn></div>
          </Card>
          <Card title="Games on the platform" sub={`${n0(s.data.games.length)} games`} pad={false}>
            <ul className="grid 2xl:grid-cols-2">
              {s.data.games.map((g: any) => (
                <li key={g.id} className="flex items-center gap-2.5 border-b border-white/[0.05] px-[var(--dash-pad)] py-2 text-[12.5px]">
                  <span aria-hidden className="size-2 shrink-0 rotate-45" style={{ background: gameHex(g.id) }} />
                  <span className="text-premium">{gameName(g.id)}</span>
                  <span className="ml-auto truncate text-[11.5px] text-muted" title={g.modes.join(', ')}>{g.modes.join(' · ')}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      <p className="px-1 text-[11.5px] leading-relaxed text-muted">Environment values take effect after the next deploy. Live switches (maintenance, autoplay, broadcasts and the announcement) are under Live ops and apply instantly.</p>
    </div>
  );
}
