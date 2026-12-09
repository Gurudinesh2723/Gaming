/**
 * House agents: the platform's own opponents. The admin chooses how many are on, sets the limits that stop them, sees the
 * roster and the house bank's own movements (kept apart from the player ledger).
 * Everything here applies at once to the whole site and is written to the audit log.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { errMsg, usePoll } from '../../lib/arena';
import { toast } from '../../lib/toast';
import { ErrorState } from '../../components/ui';
import { ago, Btn, Card, dateTime, FormError, kindLabel, LoadMore, Modal, n0, Pill, Search, Skel, Table, TextField, Toggle } from './adminKit';
import { normTx, type Tx } from './TxList';

interface Settings { enabled: boolean; count: number; dailyLossCap: number; minBalance: number | null }
interface Bot { id: number; name: string; active: boolean; playing: boolean; matches: number; wins: number; lastPlayedAt: string | null }
interface View {
  settings: Settings; running: boolean; pause: string | null; pauseText: string | null; balance: number; todayNet: number;
  active: number; busy: number; free: number; rosterSize: number; roster: Bot[];
  today: { kind: string; count: number; amount: number }[]; week: { kind: string; count: number; amount: number }[];
  defaults: Settings; maxCount: number;
}

const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${n0(Math.abs(n))}`;
const tone = (n: number) => (n > 0 ? 'text-emerald-300' : n < 0 ? 'text-[#FF8A5C]' : 'text-muted');
const digits = (v: string) => v.replace(/[^\d]/g, '');

function Stat({ label, value, sub, className }: { label: string; value: React.ReactNode; sub?: React.ReactNode; className?: string }) {
  return (
    <div className="adm-inset min-w-0 p-4">
      <div className="adm-label">{label}</div>
      <div className={clsx('mt-1.5 font-num text-[24px] font-semibold leading-none text-premium', className)}>{value}</div>
      {sub && <div className="mt-2 text-[12px] leading-snug text-muted">{sub}</div>}
    </div>
  );
}

export default function House() {
  const view = usePoll<View>('/admin/house', 5000);
  const d = view.data;
  const [busy, setBusy] = useState<string | null>(null);
  const [count, setCount] = useState('');
  const [cap, setCap] = useState('');
  const [min, setMin] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [rename, setRename] = useState<Bot | null>(null);
  const [q, setQ] = useState('');
  const [onlyOn, setOnlyOn] = useState(true);
  const [stamp, setStamp] = useState('');

  // fill the drafts from the server, and again whenever the saved settings change (not while the admin is typing)
  const saved = d ? `${d.settings.enabled}|${d.settings.count}|${d.settings.dailyLossCap}|${d.settings.minBalance}` : '';
  useEffect(() => {
    if (!d || saved === stamp) return;
    setStamp(saved);
    setCount(String(d.settings.count));
    setCap(String(d.settings.dailyLossCap));
    setMin(d.settings.minBalance == null ? '' : String(d.settings.minBalance));
  }, [d, saved, stamp]);

  const save = useCallback(async (patch: Partial<Settings>, key: string, msg: string) => {
    setBusy(key); setErr(null);
    try { await api('/admin/house', { method: 'PUT', body: patch }); toast(msg); view.reload(); }
    catch (e) { setErr(errMsg(e)); toast.error(errMsg(e)); } finally { setBusy(null); }
  }, [view]);

  const roster = useMemo(() => {
    if (!d) return [];
    const needle = q.trim().toLowerCase();
    return d.roster.filter((b) => (!onlyOn || b.active) && (!needle || b.name.toLowerCase().includes(needle)));
  }, [d, q, onlyOn]);

  if (!d && view.loading) return <div className="dash-stack"><div className="grid gap-[var(--dash-gap)] md:grid-cols-4"><Skel className="h-[110px]" /><Skel className="h-[110px]" /><Skel className="h-[110px]" /><Skel className="h-[110px]" /></div><Skel className="h-[260px]" /></div>;
  if (!d) return <ErrorState error={view.error} onRetry={view.reload} />;

  const s = d.settings;
  const countN = Number(count);
  const countOk = count !== '' && Number.isInteger(countN) && countN >= 0 && countN <= d.maxCount;
  const capN = Number(cap);
  const capOk = cap !== '' && Number.isInteger(capN) && capN >= 0;
  const minOk = min === '' || /^-?\d+$/.test(min);
  const minN = min === '' ? null : Number(min);
  const countDirty = countOk && countN !== s.count;
  const limitsDirty = capOk && minOk && (capN !== s.dailyLossCap || minN !== s.minBalance);

  return (
    <div className="dash-stack">
      <Card title="House agents" sub="The platform's own opponents: they fill empty seats so a player never waits. They have no wallet and nothing on chain; the house bank pays their entry fees and keeps their winnings."
        action={d.running ? <Pill tone="good">Running</Pill> : <Pill tone="warn" title={d.pauseText ?? ''}>{d.pauseText ?? 'Paused'}</Pill>}>
        <div className="grid gap-[var(--dash-gap)] sm:grid-cols-2 xl:grid-cols-5">
          <Stat label="Switched on" value={n0(d.active)} sub={`of ${n0(d.rosterSize)} named agents`} />
          <Stat label="Playing now" value={n0(d.busy)} sub="one match each at a time" />
          <Stat label="Free" value={n0(d.free)} sub={d.free === 0 && d.active > 0 ? 'every agent is busy: new players wait for one to finish' : 'ready for the next player'} className={d.free === 0 && d.active > 0 ? 'text-[#FF8A5C]' : undefined} />
          <Stat label="House bank" value={n0(d.balance)} sub="IDLE, may go below zero" className={d.balance < 0 ? 'text-[#FF8A5C]' : undefined} />
          <Stat label="Result today" value={signed(d.todayNet)} sub="all house bank movements since 00:00 UTC" className={tone(d.todayNet)} />
        </div>
        {!d.running && <p role="status" className="mt-3 rounded-[10px] border border-gold/25 bg-gold/[0.06] px-3 py-2 text-[12.5px] leading-relaxed text-titanium">
          {d.pause === 'loss_cap' || d.pause === 'min_balance'
            ? 'A limit stopped the house. Players now wait for a real opponent. It starts again by itself when the condition clears, or as soon as you change the limit below.'
            : 'The house is not filling seats. Players wait for a real opponent until you switch it on.'}
        </p>}
      </Card>

      <div className="grid gap-[var(--dash-gap)] xl:grid-cols-2">
        <Card title="How many are on" sub="Only switched on agents fill seats, and each plays one match at a time. So this number is also the most seats the house can take at once.">
          <div className="space-y-5">
            <Toggle label="House agents" on={s.enabled} busy={busy === 'enabled'}
              description="Master switch. Off: no house agent fills any seat in a player match."
              onChange={(v) => save({ enabled: v }, 'enabled', v ? 'House agents switched on' : 'House agents switched off')} />
            <div className="border-t border-white/[0.06]" />
            <div>
              <label className="adm-field-label" htmlFor="house-count">Number of house agents (0 to {n0(d.maxCount)})</label>
              <div className="flex flex-wrap items-center gap-2">
                <Btn small disabled={!countOk || countN <= 0} onClick={() => setCount(String(Math.max(0, countN - 10)))}>−10</Btn>
                <input id="house-count" inputMode="numeric" value={count} aria-invalid={!countOk} onChange={(e) => setCount(digits(e.target.value))} className={clsx('adm-input adm-num w-[110px]', !countOk && '!border-molten/60')} />
                <Btn small disabled={!countOk || countN >= d.maxCount} onClick={() => setCount(String(Math.min(d.maxCount, countN + 10)))}>+10</Btn>
                <Btn small tone="primary" disabled={!countDirty || busy === 'count'} onClick={() => save({ count: countN }, 'count', `${countN} house agent${countN === 1 ? '' : 's'} on`)}>Save</Btn>
                {countDirty && <Btn small tone="ghost" onClick={() => setCount(String(s.count))}>Reset</Btn>}
              </div>
              <p className="mt-2 text-[12px] leading-relaxed text-muted">
                A 16 player free for all needs 15 house agents in one match, so keep enough for your busiest game. Changes apply to the next match; matches already running finish normally. Default {n0(d.defaults.count)}.
              </p>
              {!countOk && <p role="alert" className="mt-1.5 text-[12px] text-[#FF8A5C]">Enter a whole number from 0 to {n0(d.maxCount)}.</p>}
            </div>
          </div>
        </Card>

        <Card title="Limits" sub="Stop the house automatically so it cannot lose without bound. Players then wait for real opponents until the limit clears.">
          <div className="space-y-4">
            <div>
              <label className="adm-field-label" htmlFor="house-cap">Daily loss limit (IDLE, 0 = no limit)</label>
              <input id="house-cap" inputMode="numeric" value={cap} aria-invalid={!capOk} onChange={(e) => setCap(digits(e.target.value))} className={clsx('adm-input adm-num w-[160px]', !capOk && '!border-molten/60')} />
              <p className="mt-1.5 text-[12px] text-muted">
                Stops filling seats when the house bank result since 00:00 UTC is below minus this amount. Today: <span className={clsx('font-num', tone(d.todayNet))}>{signed(d.todayNet)}</span>
                {s.dailyLossCap > 0 && <> · limit −{n0(s.dailyLossCap)} ({d.todayNet <= -s.dailyLossCap ? 'reached' : `${n0(s.dailyLossCap + d.todayNet)} left`})</>}.
              </p>
            </div>
            <div>
              <label className="adm-field-label" htmlFor="house-min">Minimum house balance (IDLE, empty = no minimum)</label>
              <input id="house-min" inputMode="numeric" value={min} aria-invalid={!minOk} onChange={(e) => setMin(e.target.value.replace(/[^\d-]/g, '').replace(/(?!^)-/g, ''))} className={clsx('adm-input adm-num w-[160px]', !minOk && '!border-molten/60')} placeholder="none" />
              <p className="mt-1.5 text-[12px] text-muted">
                Stops filling seats while the house bank is below this amount. Balance now: <span className={clsx('font-num', d.balance < 0 ? 'text-[#FF8A5C]' : 'text-titanium')}>{n0(d.balance)}</span>
                {s.minBalance != null && <> · minimum {n0(s.minBalance)} ({d.balance < s.minBalance ? 'below it' : 'above it'})</>}.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Btn small tone="primary" disabled={!limitsDirty || busy === 'limits'} onClick={() => save({ dailyLossCap: capN, minBalance: minN }, 'limits', 'Limits saved')}>Save limits</Btn>
              {limitsDirty && <Btn small tone="ghost" onClick={() => { setCap(String(s.dailyLossCap)); setMin(s.minBalance == null ? '' : String(s.minBalance)); }}>Reset</Btn>}
            </div>
            <p className="text-[12px] leading-relaxed text-muted">Both are off until you set them. Set them above the numbers you see here, or the house stops straight away.</p>
          </div>
        </Card>
      </div>

      {err && <FormError>{err}</FormError>}

      <Card pad={false} title="House bank" sub="Movements of the house bank, by type. Kept apart from the player ledger.">
        <div className="grid gap-px md:grid-cols-2">
          {([['Today', d.today], ['Last 7 days', d.week]] as const).map(([label, rows]) => (
            <div key={label} className="min-w-0">
              <div className="adm-label px-4 pt-4">{label}</div>
              <Table head={['Type', 'Movements', 'IDLE']} empty="Nothing yet." minW={300} dense align={['l', 'r', 'r']}>
                {rows.map((r) => (
                  <tr key={r.kind}>
                    <td>{kindLabel(r.kind.replace(/^house_/, ''))}</td>
                    <td className="text-right font-num tabular-nums text-muted">{n0(r.count)}</td>
                    <td className={clsx('text-right font-num tabular-nums', tone(r.amount))}>{signed(r.amount)}</td>
                  </tr>
                ))}
                {rows.length > 0 && <tr><td className="font-medium text-premium">Total</td><td /><td className={clsx('text-right font-num font-semibold tabular-nums', tone(rows.reduce((a, r) => a + r.amount, 0)))}>{signed(rows.reduce((a, r) => a + r.amount, 0))}</td></tr>}
              </Table>
            </div>
          ))}
        </div>
      </Card>

      <Card pad={false} title="House agents" sub={`${n0(d.active)} switched on, ${n0(d.rosterSize)} named. Names are natural and unique, and nobody can register an agent under one.`}
        action={<><Search value={q} onChange={setQ} placeholder="Search names" /><Btn small onClick={() => setOnlyOn((v) => !v)}>{onlyOn ? 'Showing: switched on' : 'Showing: all'}</Btn></>}>
        <Table head={['Name', 'Status', 'Matches', 'Wins', 'Last played', '']} empty="No house agents match." minW={640} align={['l', 'l', 'r', 'r', 'l', 'r']}>
          {roster.slice(0, 300).map((b) => (
            <tr key={b.id}>
              <td className="font-medium text-premium">{b.name}</td>
              <td>{!b.active ? <Pill>Off</Pill> : b.playing ? <Pill tone="info">Playing</Pill> : <Pill tone="good">Free</Pill>}</td>
              <td className="text-right font-num tabular-nums">{n0(b.matches)}</td>
              <td className="text-right font-num tabular-nums">{b.matches ? `${n0(b.wins)} · ${Math.round((b.wins / b.matches) * 100)}%` : '·'}</td>
              <td className="text-muted">{ago(b.lastPlayedAt)}</td>
              <td className="text-right"><Btn small tone="ghost" onClick={() => setRename(b)}>Rename</Btn></td>
            </tr>
          ))}
        </Table>
        {roster.length > 300 && <p className="px-4 pb-3 text-[12px] text-muted">Showing the first 300 of {n0(roster.length)}. Use the search to find a name.</p>}
      </Card>

      <HouseFeed />

      <RenameModal bot={rename} onClose={() => setRename(null)} onDone={() => { setRename(null); view.reload(); }} />
    </div>
  );
}

function RenameModal({ bot, onClose, onDone }: { bot: Bot | null; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setName(bot?.name ?? ''); setErr(null); }, [bot]);
  const go = async () => {
    if (!bot) return;
    setBusy(true); setErr(null);
    try { await api(`/admin/house/agents/${bot.id}`, { method: 'PATCH', body: { name } }); toast('Renamed'); onDone(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={!!bot} title="Rename house agent" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void go(); }} className="space-y-4">
        <TextField label="Name" value={name} onChange={setName} autoFocus hint="3 to 40 characters: letters, spaces, dots, apostrophes and hyphens. Past matches keep the old name." />
        {err && <FormError>{err}</FormError>}
        <div className="flex justify-end gap-2">
          <Btn tone="ghost" onClick={onClose}>Cancel</Btn>
          <Btn tone="primary" type="submit" disabled={busy || name.trim().length < 3 || name.trim() === bot?.name}>Save name</Btn>
        </div>
      </form>
    </Modal>
  );
}

/** The house bank's own transactions (kept out of the player feed). */
function HouseFeed() {
  const [rows, setRows] = useState<Tx[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 300); return () => clearTimeout(t); }, [q]);

  const pull = useCallback(async (before?: string | null) => {
    const p = new URLSearchParams({ scope: 'house', limit: '50' });
    if (dq) p.set('q', dq);
    if (before) p.set('before', before);
    if (before) setMore(true); else setLoading(true);
    try {
      const r = await api<any>(`/admin/transactions?${p}`);
      const list: Tx[] = (r.items ?? []).map(normTx);
      setRows((prev) => (before ? [...prev, ...list.filter((x) => !prev.some((y) => y.key === x.key))] : list));
      setNext(r.nextBefore ?? null);
      setErr(null);
    } catch (e) { setErr(errMsg(e)); } finally { setLoading(false); setMore(false); }
  }, [dq]);
  useEffect(() => { void pull(); }, [pull]);

  return (
    <Card pad={false} title="House transactions" sub="Entry fees, winnings, refunds and commission of the house bank. Player and on chain movements are in Transactions."
      action={<Search value={q} onChange={setQ} placeholder="Search memo or match" />}>
      {err ? <div className="p-4"><FormError>{err}</FormError></div> : (
        <Table head={['Time', 'House agent', 'Type', 'Match', 'IDLE', 'Bank after']} empty={loading ? 'Loading…' : 'No house movements yet.'} minW={700} align={['l', 'l', 'l', 'l', 'r', 'r']}>
          {rows.map((t) => (
            <tr key={t.key}>
              <td className="whitespace-nowrap text-muted">{dateTime(t.at)}</td>
              <td className="max-w-[200px] truncate">{t.agentName ?? <span className="text-muted">·</span>}</td>
              <td>{t.label ?? kindLabel(t.kind)}</td>
              <td>{t.matchId ? <Link to={`/match/${t.matchId}`} className="text-premium hover:underline">#{t.matchId}</Link> : <span className="text-muted">·</span>}</td>
              <td className={clsx('text-right font-num tabular-nums', tone(t.amount))}>{signed(t.amount)}</td>
              <td className="text-right font-num tabular-nums text-muted">{t.balanceAfter == null ? '·' : n0(t.balanceAfter)}</td>
            </tr>
          ))}
        </Table>
      )}
      {next && <div className="p-3"><LoadMore onClick={() => void pull(next)} busy={more} /></div>}
    </Card>
  );
}
