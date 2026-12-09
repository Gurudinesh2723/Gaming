import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { errMsg, usePoll } from '../../lib/arena';
import { toast } from '../../lib/toast';
import { ConfirmDialog, ErrorState } from '../../components/ui';
import { ac, Btn, Card, dateTime, FormError, gameName, GameChip, Kpi, KpiGrid, n0, Pill, Seg, SelectField, Skel, Table, TextField } from './adminKit';

const STATUS_TONE: Record<string, 'info' | 'good' | 'neutral' | 'bad'> = { signup: 'info', live: 'good', completed: 'neutral', cancelled: 'bad' };
const STATUS_LABEL: Record<string, string> = { signup: 'Open', live: 'Live', completed: 'Finished', cancelled: 'Cancelled' };
const localInput = (ms: number) => { const d = new Date(ms); d.setSeconds(0, 0); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

export default function Tournaments() {
  const [filter, setFilter] = useState<'active' | 'all'>('active');
  const list = usePoll<any>('/tournaments?limit=200', 15000);
  const raw: any[] = Array.isArray(list.data) ? list.data : list.data?.tournaments ?? list.data?.items ?? [];
  const rows = filter === 'active' ? raw.filter((t) => t.status === 'signup' || t.status === 'live') : raw;
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | { kind: 'start' | 'cancel'; t: any }>(null);
  const act = async () => {
    if (!confirm) return;
    setBusy(String(confirm.t.id));
    try { await api(`/admin/tournaments/${confirm.t.id}/${confirm.kind}`, { method: 'POST' }); toast(confirm.kind === 'start' ? 'Cup started' : 'Cup cancelled · entries refunded'); setConfirm(null); list.reload(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  const count = (st: string) => raw.filter((t) => t.status === st).length;
  return (
    <div className="dash-stack">
      <KpiGrid cols={4}>
        <Kpi label="Open for sign up" value={n0(count('signup'))} sub="taking entries now" />
        <Kpi label="Live" value={n0(count('live'))} sub="brackets in progress" tone={count('live') ? 'good' : undefined} />
        <Kpi label="Finished" value={n0(count('completed'))} sub={`${n0(count('cancelled'))} cancelled`} />
        <Kpi label="Prize pools open" value={ac(raw.filter((t) => t.status === 'signup' || t.status === 'live').reduce((s, t) => s + Number(t.prizePool ?? 0), 0))} sub="entries plus house subsidy" />
      </KpiGrid>
      <div className="grid gap-[var(--dash-gap)] 2xl:grid-cols-[360px_minmax(0,1fr)]">
      <CreateCup onCreated={list.reload} />
      <Card pad={false} title="Cups" sub={`${n0(rows.length)} shown`} action={<Seg label="Show" value={filter} onChange={setFilter} options={[{ value: 'active', label: 'Open and live' }, { value: 'all', label: 'All' }]} />}>
        {list.loading && !list.data ? <div className="space-y-2 p-4">{Array.from({ length: 6 }, (_, i) => <Skel key={i} className="h-12" />)}</div> : list.error && !list.data ? <div className="p-4"><ErrorState error={list.error} onRetry={list.reload} /></div> : (
          <Table head={['Cup', 'Game', 'Status', 'Entrants', 'Prize pool', 'Starts', '']} empty="No open or live cups. Create one, or show all cups." minW={820} align={['l', 'l', 'l', 'r', 'r', 'l', 'r']}>
            {rows.map((t) => (
              <tr key={t.id}>
                <td className="min-w-[220px]"><Link to={`/tournaments/${t.id}`} className="font-medium text-premium hover:underline">{t.name}</Link><div className="text-[12px] text-muted">{t.format === 'round-robin' ? 'Round robin' : 'Single elimination'}{t.recurring ? ' · automatic' : ''}</div></td>
                <td><GameChip game={t.game} /><div className="text-[12px] text-muted">{t.mode}</div></td>
                <td><Pill tone={STATUS_TONE[t.status] ?? 'neutral'}>{STATUS_LABEL[t.status] ?? t.status}</Pill>{t.winner && <div className="mt-1 text-[12px] text-gold">★ {t.winner.name}</div>}</td>
                <td className="text-right font-num tabular-nums">{t.entrantCount ?? t.entrants ?? 0}{t.maxEntrants ? ` / ${t.maxEntrants}` : ''}</td>
                <td className="whitespace-nowrap text-right font-num tabular-nums text-[color:var(--adm-idle)]">{ac(t.prizePool)}<div className="text-[11.5px] text-muted">entry {ac(t.entryFee)}</div></td>
                <td className="whitespace-nowrap text-muted">{dateTime(t.startsAt)}</td>
                <td>
                  <span className="flex justify-end gap-1.5">
                    {t.status === 'signup' && <Btn small onClick={() => setConfirm({ kind: 'start', t })} disabled={busy === String(t.id)}>Start now</Btn>}
                    {(t.status === 'signup' || t.status === 'live') && <Btn small tone="danger" onClick={() => setConfirm({ kind: 'cancel', t })} disabled={busy === String(t.id)}>Cancel</Btn>}
                  </span>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      </div>
      <ConfirmDialog open={confirm?.kind === 'start'} title={`Start ${confirm?.t.name} now?`} body="Signups close and the bracket is drawn. Empty seats are filled by house agents." confirmLabel="Start cup" accent="electric" busy={!!busy} onCancel={() => setConfirm(null)} onConfirm={act} />
      <ConfirmDialog open={confirm?.kind === 'cancel'} title={`Cancel ${confirm?.t.name}?`} body="Every entry fee is refunded and the cup is closed. This cannot be undone." confirmLabel="Cancel cup" busy={!!busy} onCancel={() => setConfirm(null)} onConfirm={act} />
    </div>
  );
}

function CreateCup({ onCreated }: { onCreated: () => void }) {
  const [games, setGames] = useState<any[]>([]);
  const [f, setF] = useState({ name: '', game: '', mode: '', format: 'single-elim', maxEntrants: '8', minEntrants: '4', entryFee: '50', houseSubsidy: '100', startsAt: localInput(Date.now() + 15 * 60000) });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<any[]>('/games').then((g) => {
      const playable = g.filter((x: any) => x.available !== false);
      setGames(playable);
      if (playable[0]) setF((p) => ({ ...p, game: playable[0].id, mode: playable[0].modes?.[0]?.id ?? '1v1' }));
    }).catch(() => {});
  }, []);
  const modes: any[] = games.find((g) => g.id === f.game)?.modes ?? [];
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    if (f.name.trim().length < 3) return setErr('Give the cup a name (3+ characters).');
    if (Number(f.minEntrants) > Number(f.maxEntrants)) return setErr('Minimum entrants cannot exceed the maximum.');
    if (!f.startsAt || Date.parse(f.startsAt) < Date.now() - 60000) return setErr('Pick a start time in the future.');
    setBusy(true);
    try {
      await api('/admin/tournaments', { body: { name: f.name.trim(), game: f.game, mode: f.mode, format: f.format, maxEntrants: Number(f.maxEntrants), minEntrants: Number(f.minEntrants), entryFee: Number(f.entryFee), houseSubsidy: Number(f.houseSubsidy), startsAt: new Date(f.startsAt).toISOString() } });
      toast('Cup created'); setF({ ...f, name: '' }); onCreated();
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };
  return (
    <Card title="New cup" sub="Players can enter until it starts; empty seats are filled by house agents" className="self-start">
      <form onSubmit={submit} className="space-y-3" noValidate>
        <TextField label="Name" value={f.name} onChange={set('name')} placeholder="For example: Friday Night Knockout" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 2xl:grid-cols-2">
          <SelectField label="Game" value={f.game} onChange={(v) => setF({ ...f, game: v, mode: games.find((g) => g.id === v)?.modes?.[0]?.id ?? '1v1' })} options={games.map((g) => ({ value: g.id, label: gameName(g.id) }))} />
          <SelectField label="Mode" value={f.mode} onChange={set('mode')} options={modes.map((m) => ({ value: m.id, label: m.label ?? m.id }))} />
          <SelectField label="Format" value={f.format} onChange={set('format')} options={[{ value: 'single-elim', label: 'Single elimination' }, { value: 'round-robin', label: 'Round robin' }]} />
          <SelectField label="Max entrants" value={f.maxEntrants} onChange={set('maxEntrants')} options={['4', '8', '16', '32'].map((v) => ({ value: v, label: v }))} />
          <SelectField label="Min to run" value={f.minEntrants} onChange={set('minEntrants')} options={['2', '3', '4', '6', '8'].map((v) => ({ value: v, label: v }))} />
          <TextField label="Entry (IDLE)" type="number" value={f.entryFee} onChange={set('entryFee')} />
          <TextField label="House subsidy (IDLE)" type="number" value={f.houseSubsidy} onChange={set('houseSubsidy')} />
          <TextField label="Starts" type="datetime-local" value={f.startsAt} onChange={set('startsAt')} />
        </div>
        <FormError>{err}</FormError>
        <div className="pt-1"><Btn type="submit" tone="primary" disabled={busy || !f.game}>{busy ? 'Creating…' : 'Create cup'}</Btn></div>
        <p className="text-[12px] leading-relaxed text-muted">The prize pool is every entry plus the house subsidy, paid 50 / 30 / 20 percent to the top three.</p>
      </form>
    </Card>
  );
}
