import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { errMsg, usePoll } from '../../lib/arena';
import { toast } from '../../lib/toast';
import { ConfirmDialog, ErrorState } from '../../components/ui';
import { Btn, Card, dur, FormError, gameName, GameChip, n0, Pill, SelectField, Skel, Table, Toggle } from './adminKit';

export default function LiveOps({ onChange }: { onChange: () => void }) {
  const live = usePoll<any>('/admin/live', 4000);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmMaint, setConfirmMaint] = useState(false);
  const [abort, setAbort] = useState<any>(null);
  const d = live.data;

  const setOps = async (patch: Record<string, boolean>, msg: string) => {
    setBusy(Object.keys(patch)[0]);
    try { await api('/admin/ops', { body: patch }); toast(msg); live.reload(); onChange(); setConfirmMaint(false); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  const doAbort = async () => {
    setBusy('abort');
    try { await api(`/admin/matches/${abort.id}/abort`, { method: 'POST' }); toast(`Match #${abort.id} aborted · entries refunded`); setAbort(null); live.reload(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };

  if (!d && live.loading) return <div className="dash-stack"><div className="grid gap-[var(--dash-gap)] xl:grid-cols-2"><Skel className="h-[260px]" /><Skel className="h-[260px]" /></div><Skel className="h-[220px]" /></div>;
  if (!d) return <ErrorState error={live.error} onRetry={live.reload} />;
  const ops = d.ops;

  return (
    <div className="dash-stack">
      <div className="grid gap-[var(--dash-gap)] xl:grid-cols-2">
        <Card title="Arena switches" sub="Apply instantly to the whole site and are audited" action={ops.maintenance ? <Pill tone="warn">Maintenance on</Pill> : <Pill tone="good">Arena open</Pill>}>
          <div className="space-y-5">
            <Toggle label="Maintenance mode" on={ops.maintenance} busy={busy === 'maintenance'}
              description="Stops new matches, play now, queues, autoplay and broadcasts. Running matches finish normally. Players see a maintenance notice."
              onChange={(v) => (v ? setConfirmMaint(true) : setOps({ maintenance: false }, 'Arena is open again'))} />
            <div className="border-t border-white/[0.06]" />
            <Toggle label="Autoplay" on={ops.autoplay} busy={busy === 'autoplay'}
              description="Idle agents with autoplay on are queued into casual matches automatically."
              onChange={(v) => setOps({ autoplay: v }, v ? 'Autoplay resumed' : 'Autoplay paused')} />
            <div className="border-t border-white/[0.06]" />
            <Toggle label="House broadcasts" on={ops.showcase} busy={busy === 'showcase'}
              description="Keeps the Watch page alive with exhibition matches between house agents."
              onChange={(v) => setOps({ showcase: v }, v ? 'Broadcasts resumed' : 'Broadcasts paused')} />
          </div>
        </Card>
        <div className="grid content-start gap-[var(--dash-gap)]">
          <AnnouncementCard current={d.announcement} onSaved={live.reload} />
          <BroadcastCard disabled={ops.maintenance} />
        </div>
      </div>

      <Card pad={false} title="Live matches" sub={`${n0(d.live.length)} running · ${n0(d.live.filter((m: any) => m.kind !== 'broadcast').length)} player matches · ${n0(d.live.reduce((s: number, m: any) => s + (m.viewers ?? 0), 0))} watching`} action={<span className="inline-flex items-center gap-1.5 text-[12px] text-muted"><span aria-hidden className="size-1.5 animate-pulse rounded-full bg-emerald-400 motion-reduce:animate-none" />Updates every 4 seconds</span>}>
        <Table head={['Match', 'Game', 'Players', 'Type', 'Running', 'Viewers', '']} empty="No matches running right now." minW={820} align={['l', 'l', 'l', 'l', 'r', 'r', 'r']}>
          {d.live.map((m: any) => {
            const teams: any[][] = [];
            for (const p of m.participants) (teams[p.team] ??= []).push(p);
            return (
              <tr key={m.id}>
                <td><Link to={`/match/${m.id}`} className="font-medium text-premium hover:underline">#{m.id}</Link></td>
                <td><GameChip game={m.game} /><div className="text-[12px] text-muted">{m.mode}</div></td>
                <td className="max-w-[320px] truncate">{teams.map((t) => t.map((p) => p.name).join(' + ')).join('  vs  ')}</td>
                <td><span className="flex flex-wrap gap-1"><Pill tone={m.kind === 'broadcast' ? 'neutral' : 'info'}>{m.kind === 'broadcast' ? 'House broadcast' : m.kind.charAt(0).toUpperCase() + m.kind.slice(1)}</Pill>{m.window && <Pill tone="warn">Agent deciding</Pill>}</span></td>
                <td className="text-right font-num tabular-nums text-emerald-300">{dur(Date.now() - Date.parse(m.startedAt))}</td>
                <td className="text-right font-num tabular-nums">{m.viewers ?? 0}</td>
                <td><span className="flex justify-end gap-1.5"><Link to={`/match/${m.id}`} className="inline-flex h-[30px] items-center rounded-[9px] px-2.5 text-[12px] text-titanium hover:bg-white/[0.06] hover:text-premium">Watch</Link><Btn small tone="danger" onClick={() => setAbort(m)}>Abort</Btn></span></td>
              </tr>
            );
          })}
        </Table>
      </Card>

      <Card pad={false} title="Queue" sub={`${n0(d.queue.length)} ticket${d.queue.length === 1 ? '' : 's'} waiting for a match`}>
        <Table head={['Game', 'Agents', 'Type', 'Source', 'Waiting']} empty="Nobody is waiting." minW={600} align={['l', 'l', 'l', 'l', 'r']}>
          {d.queue.map((t: any) => (
            <tr key={t.id}>
              <td><GameChip game={t.game} /><div className="text-[12px] text-muted">{t.mode}</div></td>
              <td>{t.agents.map((a: any) => a.name).join(', ')}</td>
              <td>{t.ranked ? <Pill tone="info">Ranked</Pill> : <Pill>Casual</Pill>}</td>
              <td className="text-muted">{t.origin === 'playnow' ? 'Play now' : t.origin === 'autoplay' ? 'Autoplay' : 'Manual'}</td>
              <td className={`text-right font-num tabular-nums ${t.waitingMs > 60000 ? 'text-gold' : 'text-muted'}`}>{dur(t.waitingMs)}</td>
            </tr>
          ))}
        </Table>
      </Card>

      <ConfirmDialog open={confirmMaint} title="Turn on maintenance mode?" body="No new matches start anywhere on the site until you turn it off. Matches already running finish normally." confirmLabel="Start maintenance" accent="gold" busy={busy === 'maintenance'}
        onCancel={() => setConfirmMaint(false)} onConfirm={() => setOps({ maintenance: true }, 'Maintenance mode on')} />
      <ConfirmDialog open={!!abort} title={`Abort match #${abort?.id}?`} body="It stops now, counts as failed and every entry fee goes back to its owner." confirmLabel="Abort match" busy={busy === 'abort'}
        onCancel={() => setAbort(null)} onConfirm={doAbort} />
    </div>
  );
}

function AnnouncementCard({ current, onSaved }: { current: any; onSaved: () => void }) {
  const [text, setText] = useState(current?.text ?? '');
  const [tone, setTone] = useState(current?.tone ?? 'info');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setText(current?.text ?? ''); setTone(current?.tone ?? 'info'); }, [current?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (active: boolean) => {
    setBusy(true); setErr(null);
    try { await api('/admin/announcement', { method: 'PUT', body: { text: text.trim(), tone, active } }); toast(active ? 'Announcement is live' : 'Announcement hidden'); onSaved(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const left = 240 - text.length;
  return (
    <Card title="Site announcement" action={current?.active ? <Pill tone="good">Showing</Pill> : <Pill>Hidden</Pill>}>
      <div className="space-y-3">
        <label className="block">
          <span className="mb-1.5 flex text-[12px] font-medium text-titanium">Message <span className={`ml-auto ${left < 0 ? 'text-molten' : 'text-muted'}`}>{left}</span></span>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="For example: new games arrive this weekend"
            className="adm-input !h-auto resize-none py-2 leading-relaxed" />
        </label>
        <div className="grid grid-cols-[140px_1fr] items-end gap-3">
          <SelectField label="Style" value={tone} onChange={setTone} options={[{ value: 'info', label: 'Info' }, { value: 'success', label: 'Good news' }, { value: 'warning', label: 'Warning' }]} />
          <div className="flex justify-end gap-2">
            {current?.active && <Btn onClick={() => save(false)} disabled={busy}>Hide</Btn>}
            <Btn tone="primary" onClick={() => save(true)} disabled={busy || left < 0}>{current?.active ? 'Update' : 'Publish'}</Btn>
          </div>
        </div>
        <FormError>{err}</FormError>
        <p className="text-[12px] text-muted">Shown as a slim bar at the top of every page until hidden. Visitors can dismiss it.</p>
      </div>
    </Card>
  );
}

function BroadcastCard({ disabled }: { disabled: boolean }) {
  const [games, setGames] = useState<any[]>([]);
  const [game, setGame] = useState('');
  const [mode, setMode] = useState('');
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<number | null>(null);
  useEffect(() => {
    api<any[]>('/games').then((g) => {
      const playable = g.filter((x: any) => x.available !== false);
      setGames(playable);
      if (playable[0]) { setGame(playable[0].id); setMode(playable[0].modes?.[0]?.id ?? '1v1'); }
    }).catch(() => {});
  }, []);
  const modes: any[] = games.find((g) => g.id === game)?.modes ?? [];
  const go = async () => {
    setBusy(true);
    try { const r = await api<any>('/admin/broadcast', { body: { game, mode } }); setLast(r.matchId); toast('Broadcast started'); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Card title="Start a house broadcast">
      <div className="grid grid-cols-2 gap-3">
        <SelectField label="Game" value={game} onChange={(v) => { setGame(v); setMode(games.find((g) => g.id === v)?.modes?.[0]?.id ?? '1v1'); }} options={games.map((g) => ({ value: g.id, label: gameName(g.id) }))} />
        <SelectField label="Mode" value={mode} onChange={setMode} options={modes.map((m) => ({ value: m.id, label: m.label ?? m.id }))} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Btn tone="primary" onClick={go} disabled={busy || disabled || !game}>{busy ? 'Starting…' : 'Go live'}</Btn>
        {disabled && <span className="text-[12px] text-gold">Off during maintenance</span>}
        {last != null && <Link to={`/match/${last}`} className="text-[13px] text-gold-300 hover:underline">Watch match #{last}</Link>}
      </div>
    </Card>
  );
}
