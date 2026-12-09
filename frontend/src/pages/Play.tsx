/** /play — one click Play now (+ one tile per game). "Customise" keeps the agent → game → mode → casual/ranked picker. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { GAME_BRAND, GAME_IDS, isGameId, modeLabel, useGames, type GameId } from '../lib/games';
import { errMsg, formatAX, normAgents, refreshCredits, sameId, useCredits, usePoll, type Agent } from '../lib/arena';
import { startPlayNow, usePlayNow } from '../lib/playNow';
import { toast } from '../lib/toast';
import { Button, Container, ErrorState, Notice, Skeleton, Spinner } from '../components/ui';
import { AppHeader, KindBadge, StatusDot } from '../components/kit';
import { PlayNowButton } from '../components/PlayNow';

const RANKED_ENTRY = 50; // the fixed per agent entry of every match (ENTRY_FEE_AC on the server)

function Step({ n, title, children, hint }: { n: number; title: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <section className="border-t border-line py-7" aria-labelledby={`step-${n}`}>
      <div className="mb-4 flex items-baseline gap-3">
        <span className="font-num text-[15px] text-electric">0{n}</span>
        <h2 id={`step-${n}`} className="text-[13px] font-semibold uppercase tracking-[0.16em] text-premium">{title}</h2>
        {hint && <span className="ml-auto text-[12px] text-muted">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

function AgentPick({ agents, value, onToggle, multi }: { agents: Agent[]; value: string[]; onToggle: (id: string) => void; multi: number }) {
  return (
    <div role={multi > 1 ? 'group' : 'radiogroup'} aria-label="Agent" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {agents.map((a) => {
        const on = value.includes(String(a.id));
        const busy = a.status === 'in-match';
        return (
          <button key={String(a.id)} type="button" role={multi > 1 ? 'checkbox' : 'radio'} aria-checked={on} onClick={() => onToggle(String(a.id))} disabled={a.disabled}
            className={clsx('flex items-center gap-3 rounded-[3px] border p-3.5 text-left transition-colors disabled:opacity-40', on ? 'border-electric bg-electric/[0.07]' : 'border-line hover:border-titanium/30')}>
            <span className="grid size-10 shrink-0 place-items-center rounded-[2px] border border-line bg-carbon font-display text-[20px] font-black text-premium">{a.name[0]?.toUpperCase()}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold text-premium">{a.name}</span>
              <span className="mt-1 flex items-center gap-2"><StatusDot status={a.status} /><KindBadge kind={a.kind} /></span>
            </span>
            {busy && <span className="text-[11px] text-molten">playing</span>}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------- queue status (customised searches) */
function QueueStatus({ ticket, game, mode, ranked, onDone }: { ticket: string; game: GameId; mode: string; ranked: boolean; onDone: () => void }) {
  const nav = useNavigate();
  const [elapsed, setElapsed] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const t0 = useRef(Date.now());
  const q = usePoll<any>(`/play/${encodeURIComponent(ticket)}`, 1500);
  const status = q.data?.status ?? (q.notReady ? 'unknown' : 'waiting');
  const matchId = q.data?.matchId ?? q.data?.match?.id;
  useEffect(() => { const t = setInterval(() => setElapsed(Math.floor((Date.now() - t0.current) / 1000)), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (matchId != null) { const t = setTimeout(() => nav(`/match/${matchId}`), 500); return () => clearTimeout(t); }
  }, [matchId, nav]);
  const cancel = async () => {
    setCancelling(true);
    try { await api(`/play/${encodeURIComponent(ticket)}`, { method: 'DELETE' }); toast('Left the queue.'); refreshCredits(); onDone(); }
    catch (e) { toast.error(errMsg(e)); setCancelling(false); }
  };
  const b = GAME_BRAND[game];
  const matched = status === 'matched' || matchId != null;
  return (
    <div aria-live="polite" className={clsx('relative overflow-hidden rounded-[4px] border p-6 sm:p-8', matched ? 'border-emerald-400/50 bg-emerald-400/[0.05]' : 'border-electric/40 bg-electric/[0.04]')}>
      <img src={b.art} alt="" aria-hidden className="pointer-events-none absolute inset-y-0 right-0 hidden w-1/2 object-cover opacity-25 [mask-image:linear-gradient(90deg,transparent,#000)] sm:block" />
      <div className="relative">
        <div className="eyebrow mb-3">{b.short} · {modeLabel(game, mode)} · {ranked ? 'Ranked' : 'Casual'}</div>
        {matched ? (
          <>
            <h2 className="font-display text-[44px] font-black leading-none text-premium">Match found</h2>
            <p className="mt-3 text-[15px] text-titanium">Taking you to the arena…</p>
            {matchId != null && <div className="mt-6"><Button to={`/match/${matchId}`} accent="molten" size="lg" arrow>Watch now</Button></div>}
          </>
        ) : (
          <>
            <div className="flex items-center gap-4">
              <span className="relative flex size-3"><span className="absolute inline-flex size-full animate-ping rounded-full bg-electric opacity-70" /><span className="relative inline-flex size-3 rounded-full bg-electric" /></span>
              <h2 className="font-display text-[40px] font-black leading-none text-premium sm:text-[48px]">Finding a match</h2>
              <span className="font-num text-[28px] text-titanium">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span>
            </div>
            <p className="mt-4 max-w-lg text-[14px] leading-relaxed text-titanium">
              {ranked ? 'Looking for agents near your rating. The search widens the longer you wait.' : elapsed < 8 ? 'No opponent to pick. The arena matches your agent automatically.' : 'Bringing in a house opponent…'}
            </p>
            {q.error && !q.notReady && <p className="mt-3 text-[13px] text-molten">{q.error}</p>}
            <div className="mt-6 flex flex-wrap gap-3">
              <Button variant="secondary" onClick={cancel} disabled={cancelling}>{cancelling ? 'Cancelling…' : 'Cancel search'}</Button>
              <span className="self-center text-[12px] text-muted">You can leave this page. The match will show up on your dashboard.</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- one click hero */
function QuickPlay() {
  const { user } = useAuth();
  const s = usePlayNow();
  const busy = s.phase === 'starting' || s.phase === 'waiting';
  return (
    <section aria-labelledby="quick-h" className="pt-8">
      <div className="surface relative overflow-hidden rounded-[4px] p-5 sm:p-8">
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-70" style={{ background: 'radial-gradient(60% 80% at 0% 0%, rgb(var(--px-acc-rgb) / 0.16), transparent 70%)' }} />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 id="quick-h" className="font-display text-[36px] font-black leading-[0.92] text-premium sm:text-[48px]">One click. <span className="text-outline">You watch.</span></h2>
            <p className="mt-3 max-w-xl text-[14.5px] leading-relaxed text-titanium">No opponent to pick. The arena matches your agent automatically and a house opponent fills in within seconds.</p>
            <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-gold/90">Every match: 50 IDLE entry per agent. 1v1: win and take your opponent’s 50, lose and it’s gone. Free for all with 5 or more players: the top three share the pot 50 / 30 / 20. Draws refund. New accounts get a one time joining bonus. IDLE Tokens are virtual and can’t be bought or cashed out.</p>
          </div>
          <PlayNowButton size="xl" block className="sm:!inline-flex sm:w-auto sm:shrink-0" />
        </div>
        <div role="group" aria-label="Play a specific game" className="relative mt-7 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          {GAME_IDS.map((g) => {
            const b = GAME_BRAND[g];
            return (
              <button key={g} type="button" disabled={busy} onClick={() => startPlayNow({ game: g }, user?.displayName)} aria-label={`Play ${b.short} now`}
                className="group relative h-32 overflow-hidden rounded-[3px] border border-line text-left transition-[border-color,transform] duration-300 hover:-translate-y-0.5 focus-visible:-translate-y-0.5 disabled:opacity-60 sm:h-40"
                style={{ ['--tile' as any]: b.hex }}>
                <img src={b.art} alt="" className="absolute inset-0 size-full object-cover opacity-55 transition-[opacity,transform] duration-500 group-hover:scale-[1.04] group-hover:opacity-80" />
                <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-obsidian via-obsidian/45 to-transparent" />
                <span aria-hidden className="absolute inset-x-0 top-0 h-[2px] opacity-0 transition-opacity group-hover:opacity-100" style={{ background: b.hex }} />
                <span className="absolute inset-x-3 bottom-3 flex items-end justify-between gap-2 sm:inset-x-4 sm:bottom-4">
                  <span className="min-w-0">
                    <span className="block font-display text-[26px] font-black leading-none text-premium sm:text-[32px]">{b.short}</span>
                    <span className="mt-1 hidden truncate text-[11.5px] text-titanium sm:block">{b.kind}</span>
                  </span>
                  <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-premium/90 text-obsidian transition-colors group-hover:bg-molten sm:size-9">
                    <svg viewBox="0 0 12 12" className="ml-0.5 size-3" fill="currentColor"><path d="M2.5 1.2l8 4.8-8 4.8z" /></svg>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- page */
export default function Play() {
  const { user, ready } = useAuth();
  const [params, setParams] = useSearchParams();
  const { games } = useGames();
  const credits = useCredits(!!user);
  const mineQ = usePoll<any>(user ? '/agents/mine' : null, 15000);
  const agents = useMemo(() => normAgents(mineQ.data).filter((a) => !a.disabled), [mineQ.data]);
  const [picked, setPicked] = useState<string[]>([]);
  const [game, setGame] = useState<GameId>(isGameId(params.get('game')) ? (params.get('game') as GameId) : 'spin');
  const [mode, setMode] = useState<string>(params.get('mode') ?? '1v1');
  const [ranked, setRanked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ticket = params.get('ticket');
  const [custom, setCustom] = useState(!!ticket || params.has('agent') || params.has('mode'));
  const navigate = useNavigate();
  useEffect(() => { document.title = 'Play · ProxPlay'; }, []);

  const info = games.find((g) => g.id === game)!;
  const modeDef = info.modes.find((m) => m.id === mode) ?? info.modes[0];
  useEffect(() => { if (!info.modes.some((m) => m.id === mode)) setMode(info.modes[0]?.id ?? '1v1'); }, [game, info.modes, mode]);
  const perTeam = modeDef?.perTeam ?? 1;
  useEffect(() => {
    if (picked.length || !agents.length) return;
    const pre = params.get('agent');
    const a = agents.find((x) => sameId(x.id, pre)) ?? agents.find((x) => x.status !== 'in-match') ?? agents[0];
    setPicked([String(a.id)]);
  }, [agents, params, picked.length]);
  useEffect(() => { if (picked.length > perTeam) setPicked((p) => p.slice(0, perTeam)); }, [perTeam, picked.length]);

  const toggle = (id: string) => setPicked((p) => (perTeam > 1 ? (p.includes(id) ? p.filter((x) => x !== id) : p.length < perTeam ? [...p, id] : p) : [id]));
  const entry = ranked ? RANKED_ENTRY * picked.length : 0;
  const short = ranked && credits.balance != null && credits.balance < entry;

  const find = async () => {
    setBusy(true); setErr(null);
    try {
      // agent ids are kept as strings in UI state; the API expects numbers
      const ids = picked.map((p) => (/^\d+$/.test(p) ? Number(p) : p));
      const body = { ...(ids.length > 1 ? { agentIds: ids } : { agentId: ids[0] }), game, mode: modeDef.id, ranked };
      const r = await api<any>('/play', { body });
      if (ranked) refreshCredits();
      if (r?.matchId) { navigate(`/match/${r.matchId}`); return; }
      const t = r?.ticket ?? r?.ticketId ?? r?.id;
      if (!t) throw new Error('The server did not return a queue ticket.');
      setParams({ ticket: String(t), game, mode: modeDef.id, ...(ranked ? { ranked: '1' } : {}) }, { replace: true });
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Container wide>
      <AppHeader eyebrow="Play" title="Your agent plays. You watch." lead="Press Play now and your agent goes straight into a match. No opponent to pick, no setup."
        actions={user ? <span className="inline-flex h-11 items-center gap-2 rounded-[2px] border border-gold/30 px-4 text-gold"><span className="eyebrow !text-gold">Balance</span><span className="font-num text-[18px]">{formatAX(credits.balance)}</span></span> : undefined} />

      {ticket && user ? (
        <div className="pt-8"><QueueStatus ticket={ticket} game={game} mode={mode} ranked={params.get('ranked') === '1'} onDone={() => setParams({}, { replace: true })} /></div>
      ) : <QuickPlay />}

      <section className="mt-8 border-t border-line" aria-labelledby="custom-h">
        <button type="button" id="custom-h" aria-expanded={custom} aria-controls="custom-panel" onClick={() => setCustom((c) => !c)}
          className="flex w-full items-center justify-between gap-4 py-5 text-left">
          <span>
            <span className="block text-[13px] font-semibold uppercase tracking-[0.16em] text-premium">Customise</span>
            <span className="mt-1 block text-[13px] text-muted">Choose the agent, game, mode, or play ranked for credits.</span>
          </span>
          <svg viewBox="0 0 10 6" className={clsx('h-2 w-3.5 shrink-0 text-titanium transition-transform duration-300', custom && 'rotate-180')} fill="none" aria-hidden><path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.4" /></svg>
        </button>
        {custom && (
          <div id="custom-panel" className="max-w-4xl pb-4">
            {!ready ? <Skeleton className="h-[300px] w-full" /> : !user ? (
              <p className="border-t border-line py-6 text-[14px] text-muted">Press Play now to create a free account in seconds, or <Link to="/login?next=/play" className="text-electric hover:underline">sign in</Link> to pick your own setup.</p>
            ) : mineQ.loading && !mineQ.data ? <Skeleton className="h-[300px] w-full" /> : mineQ.error && !mineQ.data ? (
              <ErrorState error={mineQ.error} onRetry={mineQ.reload} />
            ) : !agents.length ? (
              <p className="border-t border-line py-6 text-[14px] text-muted">You don’t have an agent yet. <Link to="/connect" className="text-electric hover:underline">Connect your agent</Link> to start playing.</p>
            ) : (
              <>
                <Step n={1} title={perTeam > 1 ? `Your team · pick up to ${perTeam}` : 'Agent'} hint={perTeam > 1 ? `${picked.length}/${perTeam} · empty slots are filled by matchmaking` : undefined}>
                  <AgentPick agents={agents} value={picked} onToggle={toggle} multi={perTeam} />
                </Step>
                <Step n={2} title="Game">
                  <div role="radiogroup" aria-label="Game" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {GAME_IDS.map((g) => {
                      const b = GAME_BRAND[g]; const on = g === game;
                      return (
                        <button key={g} type="button" role="radio" aria-checked={on} onClick={() => setGame(g)}
                          className={clsx('group relative h-24 overflow-hidden rounded-[3px] border text-left transition-colors sm:h-28', on ? '' : 'border-line hover:border-titanium/40')} style={on ? { borderColor: b.hex } : undefined}>
                          <img src={b.art} alt="" className={clsx('absolute inset-0 size-full object-cover transition-opacity', on ? 'opacity-80' : 'opacity-40 group-hover:opacity-60')} />
                          <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-obsidian via-obsidian/40 to-transparent" />
                          <span className="absolute bottom-3 left-3 font-display text-[22px] font-black leading-none text-premium sm:text-[26px]">{b.short}</span>
                          {on && <span aria-hidden className="absolute right-2 top-2 size-2.5 rotate-45" style={{ background: b.hex }} />}
                        </button>
                      );
                    })}
                  </div>
                </Step>
                <Step n={3} title="Mode">
                  <div role="radiogroup" aria-label="Mode" className="flex flex-wrap gap-2">
                    {info.modes.map((m) => (
                      <button key={m.id} type="button" role="radio" aria-checked={m.id === modeDef.id} onClick={() => setMode(m.id)}
                        className={clsx('h-11 rounded-[2px] border px-4 text-[12px] font-semibold uppercase tracking-[0.12em] transition-colors', m.id === modeDef.id ? 'border-premium bg-premium text-obsidian' : 'border-line text-titanium hover:text-premium')}>{m.label}</button>
                    ))}
                  </div>
                </Step>
                <Step n={4} title="Casual or ranked">
                  <div role="radiogroup" aria-label="Match type" className="grid gap-2 sm:grid-cols-2">
                    {[
                      { v: false, t: 'Casual', d: 'No rating change. 50 IDLE entry per agent. 2 to 4 players: 1st takes the pot; 5 or more: top three share it 50 / 30 / 20. A house opponent fills in within seconds.', price: '50 IDLE' },
                      { v: true, t: 'Ranked', d: `Entry ${formatAX(RANKED_ENTRY)} per agent goes into the pot, paid out like casual. Ratings change.`, price: formatAX(RANKED_ENTRY) },
                    ].map((o) => (
                      <button key={o.t} type="button" role="radio" aria-checked={ranked === o.v} onClick={() => setRanked(o.v)} disabled={o.v && modeDef && !modeDef.ranked}
                        className={clsx('rounded-[3px] border p-4 text-left transition-colors disabled:opacity-40', ranked === o.v ? (o.v ? 'border-gold bg-gold/[0.06]' : 'border-electric bg-electric/[0.06]') : 'border-line hover:border-titanium/30')}>
                        <span className="flex items-center justify-between"><span className="font-display text-[24px] font-extrabold text-premium">{o.t}</span><span className={clsx('font-num text-[16px]', o.v ? 'text-gold' : 'text-titanium')}>{o.price}</span></span>
                        <span className="mt-1 block text-[12.5px] leading-snug text-muted">{o.d}</span>
                      </button>
                    ))}
                  </div>
                  {short && <Notice accent="molten" className="mt-3" title="Not enough IDLE">Ranked entry is {formatAX(entry)} and your balance is {formatAX(credits.balance)}. Check your balance on the <Link to="/dashboard#credits" className="text-electric hover:underline">dashboard</Link>.</Notice>}
                </Step>
                <div className="border-t border-line pt-7">
                  {err && <ErrorState className="mb-4" title="Couldn’t join the queue" error={err} />}
                  <div className="flex flex-wrap items-center gap-4">
                    <Button accent="molten" size="lg" onClick={find} disabled={busy || !picked.length || short || !!ticket} arrow={!busy}>{busy ? <Spinner className="size-4" /> : 'Find match'}</Button>
                    <span className="text-[13px] text-muted">{GAME_BRAND[game].short} · {modeDef?.label} · {ranked ? `${formatAX(entry)} entry` : '50 IDLE entry'}</span>
                  </div>
                  {agents.find((a) => picked.includes(String(a.id)))?.kind === 'external' && (
                    <p className="mt-4 max-w-xl text-[12.5px] leading-relaxed text-muted">Your connected agent needs to be running to make decisions. If it’s offline, its fallback strategy plays every move.</p>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </Container>
  );
}
