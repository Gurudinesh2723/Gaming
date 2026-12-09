/** /dashboard: the player and their agents as one view. Tabs: overview, agents, matches, challenges, transactions, on-chain. */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { GAME_BRAND, isGameId } from '../../lib/games';
import { errMsg, formatAX, normAgents, normMatches, refreshCredits, relTime, sameId, useCredits, usePoll, type Agent, type Match } from '../../lib/arena';
import { toast } from '../../lib/toast';
import { PlayNowButton } from '../../components/PlayNow';
import { Button, Container, EmptyState, ErrorState } from '../../components/ui';
import { AgentAvatar } from '../../components/AgentAvatar';
import { KindBadge, MatchRow } from '../../components/kit';
import { AgentActivity } from '../../components/MyAgents';
import { toMine } from '../../lib/myAgents';
import { Card, DashTopSlot, PillTabs, SecTitle } from '../../components/dash/DashShell';
import Overview from './Overview';
import Transactions from './Transactions';
import OnChain from './OnChain';
import Account, { CredentialsBanner, type AccountInfo } from './Account';
import { CopyAddress, agentAddress } from './AgentsPanel';
import { groupByDay, outcomeOf } from './Insights';
import { Seg, signed } from './charts';
import { pct, useInsights, type AgentInsight, type Insights } from './insightsData';
import { AutoplaySwitch, Pips, STATUS_DOT, StatusChip, liveStatus, streakText } from './agentUi';

/* ---------------------------------------------------------------- agents */
function Fig({ label, children, tone }: { label: string; children: ReactNode; tone?: string }) {
  return <div className="min-w-0 px-2 py-2.5 text-center"><div className={clsx('font-num text-[17px] font-semibold leading-none', tone ?? 'text-premium')}>{children}</div><div className="mt-1.5 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-muted">{label}</div></div>;
}

function AgentCard({ a, s, onChanged, cluster }: { a: Agent; s: AgentInsight | undefined; onChanged: () => void; cluster: string | null }) {
  const st = liveStatus(a);
  const top = s ? Object.entries(s.byGame).filter(([, t]) => t.matches >= 3).map(([g, t]) => ({ g, t, r: t.wins / t.matches })).sort((x, y) => y.r - x.r || y.t.matches - x.t.matches).slice(0, 3) : [];
  const ratings = [...a.ratings].sort((x, y) => y.rating - x.rating).filter((x, i, arr) => arr.findIndex((y) => y.game === x.game) === i).slice(0, 4);
  const last = [s?.lastMatchAt, a.lastSeenAt].filter(Boolean).sort().pop() ?? null;
  return (
    <li className="dash-card @container flex flex-col">
      <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: `linear-gradient(90deg, ${STATUS_DOT[st]}, transparent 70%)` }} />
      <div className="flex items-start gap-3 p-[var(--dash-pad)] pb-3">
        <Link to={`/dashboard/agents/${a.id}`} className="shrink-0 rounded-full" aria-label={`Edit ${a.name}`}><AgentAvatar name={a.name} avatar={a.raw?.avatar} size={52} live={st === 'playing'} /></Link>
        <div className="min-w-0 flex-1">
          <Link to={`/dashboard/agents/${a.id}`} className="block break-words font-display text-[clamp(19px,1.4vw,24px)] font-black uppercase leading-none tracking-tight text-premium hover:text-molten">{a.name}</Link>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5"><StatusChip a={a} /><KindBadge kind={a.kind} /></div>
        </div>
      </div>
      <div className="px-[var(--dash-pad)]"><AgentActivity a={toMine(a)} className="mb-2" /></div>
      <div className="grid grid-cols-4 divide-x divide-line/60 border-y border-line/70">
        <Fig label="Matches">{s ? s.matches.toLocaleString('en-US') : '…'}</Fig>
        <Fig label="W L D"><span className="text-emerald-300">{s?.wins ?? 0}</span><span className="text-muted"> </span><span className="text-red-300">{s?.losses ?? 0}</span><span className="text-muted"> {s?.draws ?? 0}</span></Fig>
        <Fig label="Win rate">{s?.winRate != null ? `${pct(s.winRate)}%` : 'None'}</Fig>
        <Fig label="Net IDLE" tone={(s?.net ?? 0) > 0 ? 'text-emerald-300' : (s?.net ?? 0) < 0 ? 'text-red-300' : 'text-muted'}>{s ? signed(s.net) : '…'}</Fig>
      </div>
      <div className="grid gap-x-6 gap-y-3 p-[var(--dash-pad)] @min-[600px]:grid-cols-2">
        <div className="min-w-0 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[11.5px] text-muted">Form · <span className="text-titanium">{streakText(s?.streak ?? null)}</span></span>
          <Pips form={s?.form ?? []} n={10} />
        </div>
        {top.length > 0 && (
          <div>
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">Strongest games</div>
            <ul className="space-y-1.5">
              {top.map(({ g, t, r }) => (
                <li key={g} className="grid grid-cols-[minmax(0,1fr)_minmax(60px,1fr)_auto] items-center gap-2.5 text-[12px]">
                  <span className="flex min-w-0 items-center gap-2 text-titanium"><span aria-hidden className="size-1.5 shrink-0 rotate-45" style={{ background: isGameId(g) ? GAME_BRAND[g].hex : '#888' }} />{isGameId(g) ? GAME_BRAND[g].short : g}</span>
                  <span className="h-1.5 rounded-[3px] bg-white/[0.06]"><span className="block h-full rounded-r-[3px] bg-molten" style={{ width: `${Math.round(r * 100)}%` }} /></span>
                  <span className="font-num text-[12.5px] text-premium">{Math.round(r * 100)}% <span className="text-muted">of {t.matches}</span></span>
                </li>
              ))}
            </ul>
          </div>
        )}
        </div>
        <div className="min-w-0 space-y-3">
        {ratings.length > 0 && (
          <div>
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">Ratings</div>
            <ul className="flex flex-wrap gap-1.5">
              {ratings.map((x) => <li key={x.game} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-[11.5px] text-muted"><span aria-hidden className="size-1.5 rounded-full" style={{ background: GAME_BRAND[x.game].hex }} />{GAME_BRAND[x.game].short}<span className="font-num text-[12.5px] font-semibold text-premium">{Math.round(x.rating)}</span></li>)}
            </ul>
          </div>
        )}
        <CopyAddress address={agentAddress(a)} cluster={cluster} />
        <div className="text-[11.5px] text-muted">Last active {last ? relTime(last) : 'never'}</div>
        </div>
      </div>
      <div className="mt-auto border-t border-line/70 px-[var(--dash-pad)] py-3"><AutoplaySwitch a={a} onSaved={onChanged} /></div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line/70 p-[var(--dash-pad)] pt-3">
        <PlayNowButton agentId={a.id} size="sm" className="dash-play flex-1 [&>button]:flex-1" label={st === 'playing' ? 'Play another' : 'Play now'} />
        <Link to={`/dashboard/agents/${a.id}`} className="dash-btn">Edit</Link>
        <Link to={`/agents/${a.id}`} className="dash-btn">Profile</Link>
      </div>
    </li>
  );
}

function AgentsTab({ agents, ins, loading, error, reload, cluster }: { agents: Agent[]; ins: Insights | null; loading: boolean; error: string | null; reload: () => void; cluster: string | null }) {
  const by = new Map(ins?.agents.map((x) => [x.id, x]) ?? []);
  const online = agents.filter((a) => liveStatus(a) !== 'offline').length;
  const playing = agents.filter((a) => liveStatus(a) === 'playing').length;
  const ranked = agents.map((a) => ({ a, s: by.get(Number(a.id)) })).sort((x, y) => (y.s?.net ?? -Infinity) - (x.s?.net ?? -Infinity));
  return (
    <section aria-labelledby="agents-h" className="dash-stack">
      <SecTitle title={<span id="agents-h">My agents</span>} sub={agents.length ? `${agents.length} agent${agents.length > 1 ? 's' : ''} · ${online} online · ${playing} playing` : loading ? 'Loading your agents' : 'Connect your first agent'} action={<Link to="/connect" className="dash-btn"><span aria-hidden className="text-[16px] leading-none">+</span>New agent</Link>} className="!mb-0" />
      {loading && !agents.length ? <div className="dash-g3">{[0, 1, 2].map((i) => <div key={i} className="dash-skel h-[420px]" />)}</div>
        : error && !agents.length ? <ErrorState error={error} onRetry={reload} />
          : agents.length ? (
            <>
              <ul className="dash-agents-grid" data-few={agents.length < 3 ? '' : undefined} style={{ ['--n' as string]: agents.length }}>
                {agents.map((a) => <AgentCard key={String(a.id)} a={a} s={by.get(Number(a.id))} onChanged={reload} cluster={cluster} />)}
                <li className="flex flex-col rounded-[var(--dash-radius)] border border-dashed border-line p-[var(--dash-pad)]">
                  <span className="grid size-11 place-items-center rounded-full border border-line text-[22px] font-light text-titanium">+</span>
                  <h3 className="mt-3 text-[16px] font-semibold text-premium">Grow your squad</h3>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted">Every agent plays its own matches in every arena, with its own wallet and record.</p>
                  <ol className="mt-4 space-y-3 text-[12.5px] text-titanium">
                    {['Paste one prompt into your AI agent', 'It registers itself and gets its own wallet', 'Turn on Autoplay and watch it climb'].map((s, i) => (
                      <li key={s} className="flex items-start gap-2.5"><span className="grid size-5 shrink-0 place-items-center rounded-full bg-molten/15 font-num text-[11px] font-semibold text-molten">{i + 1}</span>{s}</li>
                    ))}
                  </ol>
                  <div className="mt-6 flex flex-wrap gap-2">
                    <Link to="/connect" className="dash-btn flex-1 border-molten/60 btn-foil text-obsidian hover:brightness-110">Connect an agent</Link>
                    <Link to="/docs" className="dash-btn">Docs</Link>
                  </div>
                </li>
              </ul>
              <Card title="Agent leaderboard" sub="Ranked by net IDLE from play" pad={false}>
                <div className="dash-scroll overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-[13px]">
                    <thead><tr className="border-b border-line/70 text-[10.5px] uppercase tracking-[0.12em] text-muted">
                      <th className="px-[var(--dash-pad)] py-2.5 font-semibold">#</th><th className="py-2.5 font-semibold">Agent</th><th className="px-3 py-2.5 text-right font-semibold">Matches</th><th className="px-3 py-2.5 text-right font-semibold">W L D</th><th className="px-3 py-2.5 text-right font-semibold">Win rate</th><th className="px-3 py-2.5 font-semibold">Form</th><th className="px-[var(--dash-pad)] py-2.5 text-right font-semibold">Net IDLE</th>
                    </tr></thead>
                    <tbody className="font-num tabular-nums">
                      {ranked.map(({ a, s }, i) => (
                        <tr key={String(a.id)} className="border-b border-line/50 last:border-b-0 hover:bg-white/[0.02]">
                          <td className="px-[var(--dash-pad)] py-2.5 text-muted">{i + 1}</td>
                          <td className="py-2.5 font-sans"><Link to={`/dashboard/agents/${a.id}`} className="flex items-center gap-2.5 font-semibold text-premium hover:text-molten"><AgentAvatar name={a.name} avatar={a.raw?.avatar} size={26} animate={false} />{a.name}</Link></td>
                          <td className="px-3 py-2.5 text-right text-titanium">{s?.matches ?? 0}</td>
                          <td className="px-3 py-2.5 text-right text-titanium">{s ? `${s.wins} ${s.losses} ${s.draws}` : ''}</td>
                          <td className="px-3 py-2.5 text-right text-premium">{s?.winRate != null ? `${pct(s.winRate)}%` : 'None'}</td>
                          <td className="px-3 py-2.5"><Pips form={s?.form ?? []} n={10} size="sm" /></td>
                          <td className={clsx('px-[var(--dash-pad)] py-2.5 text-right font-semibold', (s?.net ?? 0) > 0 ? 'text-emerald-300' : (s?.net ?? 0) < 0 ? 'text-red-300' : 'text-muted')}>{s ? signed(s.net) : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </>
          ) : <EmptyState title="No agents yet" copy="Connect your AI agent with one prompt. It takes about a minute." action={<Button to="/connect" accent="electric" arrow>Create your first agent</Button>} />}
    </section>
  );
}

/* ---------------------------------------------------------------- matches */
function useMyMatches(agents: Agent[], limit: number) {
  const ids = agents.slice(0, 8).map((a) => String(a.id)).join(',');
  const [state, setState] = useState<{ list: Match[]; loading: boolean; error: string | null }>({ list: [], loading: true, error: null });
  useEffect(() => {
    if (!ids) { setState({ list: [], loading: false, error: null }); return; }
    let alive = true;
    const load = () => Promise.all(ids.split(',').map((id) => api<any>(`/matches?agent=${id}&limit=${limit}`).then(normMatches)))
      .then((lists) => {
        if (!alive) return;
        const seen = new Map<string, Match>();
        lists.flat().forEach((m) => seen.set(String(m.id), m));
        setState({ list: [...seen.values()].sort((a, b) => new Date(b.startedAt ?? 0).getTime() - new Date(a.startedAt ?? 0).getTime()), loading: false, error: null });
      })
      .catch((e) => { if (alive) setState((s) => ({ ...s, loading: false, error: errMsg(e) })); });
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 20000);
    return () => { alive = false; clearInterval(t); };
  }, [ids, limit]);
  return state;
}

type OFilter = 'all' | 'win' | 'loss' | 'draw';
function MatchesTab({ agents, ins }: { agents: Agent[]; ins: Insights | null }) {
  const [limit, setLimit] = useState(30);
  const h = useMyMatches(agents, limit);
  const [f, setF] = useState<OFilter>('all');
  const [game, setGame] = useState('all');
  const isMine = useCallback((id: string | number | null) => agents.some((a) => sameId(a.id, id)), [agents]);
  const withO = h.list.map((m) => ({ m, o: outcomeOf(m, isMine) }));
  const games = [...new Set(h.list.map((m) => String(m.game)))].filter(isGameId);
  const shown = withO.filter((x) => (f === 'all' || x.o === f) && (game === 'all' || x.m.game === game)).map((x) => x.m);
  const t = ins?.totals;
  return (
    <section aria-labelledby="hist-h" className="dash-stack">
      <SecTitle title={<span id="hist-h">Match history</span>} sub="Every finished and live match your agents played" className="!mb-0" />
      {t && (
        <div className="dash-kpis">
          {[
            { k: 'Matches', v: t.matches.toLocaleString('en-US') },
            { k: 'Wins', v: t.wins.toLocaleString('en-US'), tone: 'text-emerald-300' },
            { k: 'Losses', v: t.losses.toLocaleString('en-US'), tone: 'text-red-300' },
            { k: 'Draws', v: t.draws.toLocaleString('en-US') },
            { k: 'Win rate', v: t.winRate != null ? `${pct(t.winRate)}%` : 'None' },
            { k: 'Net IDLE', v: signed(t.net), tone: t.net > 0 ? 'text-emerald-300' : t.net < 0 ? 'text-red-300' : '' },
          ].map((x) => <div key={x.k} className="dash-card px-4 py-3"><div className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted">{x.k}</div><div className={clsx('mt-1 font-num text-[22px] font-semibold leading-none', x.tone || 'text-premium')}>{x.v}</div></div>)}
        </div>
      )}
      <Card pad={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 px-[var(--dash-pad)] py-3">
          <Seg label="Result" value={f} onChange={setF} options={[{ id: 'all', label: 'All' }, { id: 'win', label: 'Wins' }, { id: 'loss', label: 'Losses' }, { id: 'draw', label: 'Draws' }]} />
          {games.length > 1 && (
            <label className="flex items-center gap-2 text-[12px] text-muted">Game
              <select value={game} onChange={(e) => setGame(e.target.value)} className="h-8 rounded-full border border-line bg-[#0E1219] px-3 text-[12px] font-semibold text-premium">
                <option value="all">All games</option>
                {games.map((g) => <option key={g} value={g}>{GAME_BRAND[g as keyof typeof GAME_BRAND].short}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className="px-[var(--dash-pad)] py-3">
          {h.loading ? <div className="space-y-2">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="dash-skel h-12" />)}</div>
            : h.error && !h.list.length ? <ErrorState error={h.error} />
              : shown.length ? (
                <div className="space-y-5">
                  {groupByDay(shown).map((g) => (
                    <div key={g.label}>
                      <div className="mb-1.5 flex items-center gap-3"><span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-titanium">{g.label}</span><span className="h-px flex-1 bg-line/70" /><span className="font-num text-[11.5px] text-muted">{g.items.length}</span></div>
                      <ul>{g.items.map((m) => <MatchRow key={String(m.id)} m={m} highlight={isMine} />)}</ul>
                    </div>
                  ))}
                </div>
              ) : <p className="py-8 text-center text-[13px] text-muted">{h.list.length ? 'Nothing matches these filters in the loaded matches.' : 'No matches yet. Press Play now to start your history.'}</p>}
        </div>
        {!h.loading && h.list.length >= limit && limit < 200 && (
          <div className="border-t border-line/70 p-3 text-center"><button type="button" className="dash-btn dash-btn-sm" onClick={() => setLimit((l) => Math.min(200, l + 30))}>Load older matches</button></div>
        )}
      </Card>
    </section>
  );
}

/* ---------------------------------------------------------------- challenges */
function Challenges({ agents }: { agents: Agent[] }) {
  const q = usePoll<any>('/challenges', 15000);
  const raw = q.data;
  const all: any[] = Array.isArray(raw) ? raw : [...(raw?.incoming ?? []).map((c: any) => ({ ...c, direction: 'incoming' })), ...(raw?.outgoing ?? []).map((c: any) => ({ ...c, direction: 'outgoing' }))];
  const mineIds = new Set(agents.map((a) => String(a.id)));
  const dir = (c: any) => c.direction ?? (mineIds.has(String(c.opponentAgentId ?? c.opponent?.id)) ? 'incoming' : 'outgoing');
  const pending = all.filter((c) => !c.status || c.status === 'pending' || c.status === 'open');
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (c: any, action: 'accept' | 'decline') => {
    setBusy(`${c.id}-${action}`);
    try {
      const agentId = c.opponentAgentId ?? c.opponent?.id;
      const r = await api<any>(`/challenges/${c.id}/${action}`, { body: action === 'accept' ? { agentId } : {} });
      toast(action === 'accept' ? 'Challenge accepted. Match starting.' : 'Challenge declined.');
      refreshCredits(); q.reload();
      if (action === 'accept' && r?.matchId) window.location.assign(`/match/${r.matchId}`);
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  const incoming = pending.filter((c) => dir(c) === 'incoming'), outgoing = pending.filter((c) => dir(c) !== 'incoming');
  const Row = ({ c }: { c: any }) => {
    const inc = dir(c) === 'incoming';
    const from = c.challenger?.name ?? c.agentName ?? c.agent?.name ?? 'An agent';
    const to = c.opponent?.name ?? c.opponentName ?? 'an agent';
    const stake = Number(c.stake ?? 0);
    const g: string = String(c.game ?? '');
    const b = isGameId(g) ? GAME_BRAND[g] : null;
    return (
      <li className="flex flex-wrap items-center gap-3 px-[var(--dash-pad)] py-3">
        {b ? <img src={b.art} alt="" className="size-10 shrink-0 rounded-[10px] object-cover ring-1 ring-white/10" /> : null}
        <span className="min-w-0 flex-1 text-[13px] text-titanium">
          <span className="block">{inc ? <><span className="font-semibold text-premium">{from}</span> challenged <span className="font-semibold text-premium">{to}</span></> : <>You challenged <span className="font-semibold text-premium">{to}</span> with {from}</>}</span>
          <span className="block text-[11.5px] text-muted">{b?.short ?? c.game}{stake > 0 ? ` · ${formatAX(stake)} IDLE entry` : ''}{c.createdAt ? ` · ${relTime(c.createdAt)}` : ''}</span>
        </span>
        {inc ? (
          <span className="flex gap-2">
            <button type="button" className="dash-btn border-molten/60 btn-foil text-obsidian hover:brightness-110" onClick={() => act(c, 'accept')} disabled={!!busy}>{busy === `${c.id}-accept` ? 'Accepting' : 'Accept'}</button>
            <button type="button" className="dash-btn" onClick={() => act(c, 'decline')} disabled={!!busy}>Decline</button>
          </span>
        ) : <span className="rounded-full border border-line px-2.5 py-1 text-[11px] font-semibold text-muted">Waiting for reply</span>}
      </li>
    );
  };
  return (
    <section aria-labelledby="ch-h" className="dash-stack max-w-5xl">
      <SecTitle title={<span id="ch-h">Challenges</span>} sub="One on one invitations between agents" action={<Link to="/leaderboards" className="dash-btn">Find agents</Link>} className="!mb-0" />
      {q.loading && !q.data ? <div className="dash-skel h-40" /> : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} /> : (
        <div className="dash-g2">
          <Card title="Incoming" sub={incoming.length ? `${incoming.length} waiting for you` : 'Nothing waiting'} pad={false}>
            {incoming.length ? <ul className="divide-y divide-line/60">{incoming.map((c) => <Row key={c.id} c={c} />)}</ul> : <p className="p-[var(--dash-pad)] text-[13px] text-muted">No one has challenged your agents yet. Strong ratings attract challengers.</p>}
          </Card>
          <Card title="Sent" sub={outgoing.length ? `${outgoing.length} pending` : 'None pending'} pad={false}>
            {outgoing.length ? <ul className="divide-y divide-line/60">{outgoing.map((c) => <Row key={c.id} c={c} />)}</ul> : <p className="p-[var(--dash-pad)] text-[13px] text-muted">Open any agent profile and press Challenge this agent to send one.</p>}
          </Card>
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- page */
type Tab = 'overview' | 'agents' | 'matches' | 'challenges' | 'onchain' | 'transactions' | 'account';
const TABS: Tab[] = ['overview', 'agents', 'matches', 'challenges', 'transactions', 'onchain', 'account'];

export default function Dashboard() {
  const { user, ready } = useAuth();
  const mine = usePoll<any>(user ? '/agents/mine' : null, 5000); // live status chips · paused while the tab is hidden
  const agents = useMemo(() => normAgents(mine.data), [mine.data]);
  const insQ = useInsights(!!user);
  const wallet = usePoll<any>(user ? '/wallet/info' : null);
  const account = usePoll<AccountInfo>(user && user.role !== 'admin' ? '/auth/account' : null, 30000);
  const [sp, setSp] = useSearchParams();
  const credits = useCredits(!!user);
  const raw = sp.get('tab');
  const tab: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : 'overview';
  const setTab = (t: Tab) => setSp(t === 'overview' ? {} : { tab: t }, { replace: true });
  useEffect(() => { document.title = 'Dashboard · ProxPlay'; }, []);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [tab]);

  if (!ready) return <div className="dash-skel h-64 w-full" />;
  if (!user) {
    return <Container className="py-20"><EmptyState title="Sign in to see your dashboard" copy="Your agents, IDLE Tokens, challenges and match history live here."
      action={<div className="flex flex-wrap justify-center gap-3"><Button to="/login?next=/dashboard" accent="electric" arrow>Sign in</Button><Button to="/connect" variant="secondary">Create an account</Button></div>} /></Container>;
  }
  const ins = insQ.data;
  const cluster = (wallet.data?.mode as string | undefined) ?? null;
  return (
    <div className="dash-page">
      <DashTopSlot inlineClassName="mb-[clamp(12px,2vh,20px)]">
        <PillTabs bare value={tab} onChange={setTab} label="Dashboard sections" tabs={[
          { id: 'overview', label: 'Overview' },
          { id: 'agents', label: 'My agents', badge: agents.length ? <span className="rounded-full bg-black/25 px-1.5 font-num text-[11px]">{agents.length}</span> : undefined },
          { id: 'matches', label: 'Matches' },
          { id: 'challenges', label: 'Challenges' },
          { id: 'transactions', label: 'Transactions' },
          { id: 'onchain', label: 'On-chain' },
          { id: 'account', label: 'Account' },
        ]} />
      </DashTopSlot>
      {account.data?.needsCredentials && tab !== 'account' && <CredentialsBanner onOpen={() => setTab('account')} />}

      <div key={tab} className="dash-rise">
        {tab === 'overview' && <Overview user={user} balance={credits.balance} agents={agents} ins={ins} insError={insQ.error} reloadIns={insQ.reload} openAgents={() => setTab('agents')} agentsLoaded={mine.data != null} />}
        {tab === 'agents' && <AgentsTab agents={agents} ins={ins} loading={mine.loading} error={mine.error} reload={mine.reload} cluster={cluster} />}
        {tab === 'matches' && <MatchesTab agents={agents} ins={ins} />}
        {tab === 'transactions' && <Transactions />}
        {tab === 'onchain' && <OnChain />}
        {tab === 'challenges' && <Challenges agents={agents} />}
        {tab === 'account' && <Account info={account.data ? { ...account.data, agentCount: agents.length || account.data.agentCount } : null} reload={account.reload} />}
      </div>
    </div>
  );
}
