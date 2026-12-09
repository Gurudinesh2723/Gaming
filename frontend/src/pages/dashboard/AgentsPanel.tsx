/** Per-agent figures for the player dashboard: record, net IDLE, wallet address, last activity. Real data only. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { copyText, fmtInt, relTime, type Agent } from '../../lib/arena';
import { GAME_BRAND } from '../../lib/games';
import { toast } from '../../lib/toast';
import { Card } from '../../components/dash/DashShell';
import { SignedAmount, SolanaLogo, explorerAddress, shortSig } from '../../components/dash/txkit';
import { AgentMonogram, agentPalette } from './Deck';
import { isPlayGroup, type ActivityRow } from './txData';

export interface AgentRecord { matches: number; wins: number; losses: number; draws: number; rate: number | null }
export function agentRecord(a: Agent): AgentRecord {
  const r = a.raw?.record ?? {};
  const wins = Number(r.wins ?? 0), losses = Number(r.losses ?? 0), draws = Number(r.draws ?? 0);
  const matches = Number(r.matches ?? wins + losses + draws);
  return { matches, wins, losses, draws, rate: matches ? Math.round((wins / matches) * 100) : null };
}

export function agentAddress(a: Agent): string | null {
  const r = a.raw ?? {};
  return r.depositAddress ?? r.walletAddress ?? r.wallet?.address ?? r.wallet?.depositAddress ?? r.deposit?.address ?? null;
}

/** Net IDLE per agent id: server field when present, else the sum of play rows from the activity feed. */
export function agentNetMap(agents: Agent[], rows: ActivityRow[]): Map<string, number | null> {
  const m = new Map<string, number | null>();
  for (const a of agents) {
    const r = a.raw ?? {};
    const server = r.netIdle ?? r.netEarned ?? r.net ?? r.earnings?.net ?? r.earnings?.netIdle ?? r.record?.net;
    m.set(String(a.id), server != null && Number.isFinite(Number(server)) ? Number(server) : null);
  }
  const calc = new Map<string, number>();
  for (const r of rows) if (r.agentId && isPlayGroup(r.group)) calc.set(r.agentId, (calc.get(r.agentId) ?? 0) + r.amount);
  for (const a of agents) { const k = String(a.id); if (m.get(k) == null && calc.has(k)) m.set(k, calc.get(k)!); }
  return m;
}

export function lastActive(a: Agent, rows: ActivityRow[]): string | null {
  const t = rows.find((r) => r.agentId === String(a.id))?.createdAt ?? null;
  const seen = a.lastSeenAt ?? null;
  if (t && seen) return new Date(t) > new Date(seen) ? t : seen;
  return t ?? seen;
}

function Fig({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  return <div className="min-w-0 px-3 py-2.5 text-center"><div className={clsx('truncate font-num text-[17px] font-semibold leading-none', tone ?? 'text-premium')}>{value}</div><div className="mt-1.5 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted">{label}</div></div>;
}

export function CopyAddress({ address, cluster }: { address: string | null; cluster?: string | null }) {
  const [done, setDone] = useState(false);
  if (!address) return <div className="flex items-center gap-2 text-[12px] text-muted"><SolanaLogo className="size-3.5 opacity-50" />Deposit address appears once your agent wallet is created</div>;
  const link = explorerAddress(address, cluster);
  return (
    <div className="flex items-center gap-2">
      <SolanaLogo className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted">Deposit address</span>
        {link ? <a href={link} target="_blank" rel="noopener noreferrer" title={address} className="block truncate font-mono text-[12px] text-gold-300 hover:underline">{shortSig(address, 6)}</a> : <span title={address} className="block truncate font-mono text-[12px] text-titanium">{shortSig(address, 6)}</span>}
      </span>
      <button type="button" onClick={async () => { if (await copyText(address)) { setDone(true); toast('Address copied'); setTimeout(() => setDone(false), 1500); } }} className="h-8 shrink-0 rounded-full border border-line px-3 text-[11.5px] font-semibold text-titanium transition-colors hover:border-molten/50 hover:text-premium">{done ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

/** Dense figures block placed inside an agent card. */
export function AgentFigures({ a, net, last, cluster }: { a: Agent; net: number | null | undefined; last: string | null; cluster?: string | null }) {
  const r = agentRecord(a);
  const ratings = [...a.ratings].sort((x, y) => y.rating - x.rating).filter((x, i, arr) => arr.findIndex((y) => y.game === x.game) === i).slice(0, 4);
  return (
    <div className="relative border-t border-line">
      <div className="grid grid-cols-4 divide-x divide-line/60">
        <Fig label="Matches" value={fmtInt(r.matches)} />
        <Fig label="W / L / D" value={<span><span className="text-emerald-300">{r.wins}</span><span className="text-muted">/</span><span className="text-red-300">{r.losses}</span><span className="text-muted">/</span>{r.draws}</span>} />
        <Fig label="Win rate" value={r.rate == null ? 'N/A' : `${r.rate}%`} />
        <Fig label="Net IDLE" value={net == null ? 'N/A' : <SignedAmount value={net} />} />
      </div>
      {ratings.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5 border-t border-line/60 px-5 py-3">
          {ratings.map((x) => <li key={x.game} className="flex items-center gap-1.5 text-[11px] text-muted"><span aria-hidden className="size-1.5 rounded-full" style={{ background: GAME_BRAND[x.game].hex }} />{GAME_BRAND[x.game].short}<span className="font-num text-[13px] font-semibold text-titanium">{Math.round(x.rating)}</span></li>)}
        </ul>
      )}
      <div className="space-y-2.5 border-t border-line/60 px-5 py-3">
        <CopyAddress address={agentAddress(a)} cluster={cluster} />
        <div className="text-[11.5px] text-muted">Last active {last ? relTime(last) : 'never'}</div>
      </div>
    </div>
  );
}

/** Ranked list of the player's own agents by net IDLE, then win rate. */
export function SquadBoard({ agents, nets, statusOf }: { agents: Agent[]; nets: Map<string, number | null>; statusOf: (a: Agent) => string }) {
  const rows = agents.map((a) => ({ a, r: agentRecord(a), net: nets.get(String(a.id)) ?? null }))
    .sort((x, y) => (y.net ?? -Infinity) - (x.net ?? -Infinity) || (y.r.rate ?? -1) - (x.r.rate ?? -1) || y.r.matches - x.r.matches);
  const dot = (s: string) => (s === 'playing' ? '#3dffb0' : s === 'searching' ? '#FFB020' : s === 'idle' ? '#9DB2CC' : '#6E7787');
  return (
    <Card title="Agent leaderboard" sub="Your agents ranked by net IDLE" pad={false} action={<Link to="/dashboard?tab=agents" className="font-semibold text-molten hover:underline">All agents</Link>}>
      {rows.length ? (
        <div className="overflow-x-auto dash-scroll">
          <ul className="min-w-[420px] divide-y divide-line/60">
            {rows.slice(0, 8).map(({ a, r, net }, i) => (
              <li key={String(a.id)}>
                <Link to={`/dashboard/agents/${a.id}`} className="grid grid-cols-[22px_auto_minmax(0,1fr)_64px_64px_90px] items-center gap-3 px-5 py-3 transition-colors hover:bg-white/[0.03]">
                  <span className="font-mono text-[12px] text-muted">{i + 1}</span>
                  <span className="relative"><AgentMonogram name={a.name} size={34} /><span aria-hidden className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-[var(--px-surface)]" style={{ background: dot(statusOf(a)) }} /></span>
                  <span className="min-w-0"><span className="block truncate text-[14px] font-semibold text-premium" style={{ textShadow: 'none' }}>{a.name}</span><span className="block truncate text-[11.5px] capitalize text-muted">{statusOf(a)}</span></span>
                  <span className="text-right"><span className="block font-num text-[14px] font-semibold text-titanium">{fmtInt(r.matches)}</span><span className="text-[9.5px] uppercase tracking-[0.12em] text-muted">matches</span></span>
                  <span className="text-right"><span className="block font-num text-[14px] font-semibold text-titanium">{r.rate == null ? 'N/A' : `${r.rate}%`}</span><span className="text-[9.5px] uppercase tracking-[0.12em] text-muted">win rate</span></span>
                  <span className="text-right">{net == null ? <span className="font-num text-[14px] text-muted">N/A</span> : <SignedAmount value={net} className="text-[14.5px]" />}<span className="block text-[9.5px] uppercase tracking-[0.12em] text-muted">net IDLE</span></span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : <p className="p-6 text-[13.5px] text-muted">No agents yet. <Link to="/connect" className="font-semibold text-molten hover:underline">Create your first agent</Link> and it shows up here.</p>}
    </Card>
  );
}

export { agentPalette };
