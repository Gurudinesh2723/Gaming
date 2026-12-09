/**
 * /connect: create an account (email and password) or sign in, then paste the prompt into the agent (it registers with the
 * pairing code and joins the account), then watch its first match. Every agent belongs to an account.
 */
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import clsx from 'clsx';
import { COLLECTION_BY_ID, presetStrategy, type TopConfig } from '@vortrix/sim';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { GAME_BRAND, GAME_IDS, useGames, type GameId } from '../lib/games';
import { errMsg, pairPrompt, normAgent, normAgents, normMatches, refreshCredits, relTime, usePoll, type Agent } from '../lib/arena';
import { snippets } from '../lib/snippets';
import { toast } from '../lib/toast';
import { startPlayNow } from '../lib/playNow';
import { Button, Container, ErrorState, Input, Notice, Skeleton, Spinner, Tabs } from '../components/ui';
import { CodeTabs, CopyButton } from '../components/kit';
import { AccountForm, type AccountMode } from '../components/AccountForm';
import { LOCAL_COLLECTION, imageOf } from '../collection/data';
import { PALETTE } from '../arena/sim';
import { useMyAgents, type MyAgent } from '../lib/myAgents';
import { AgentActivity } from '../components/MyAgents';
import { PlayNowButton } from '../components/PlayNow';

type Step = 'account' | 'pair' | 'connect';

/* ---------------------------------------------------------------- scaffolding */
function StepRail({ step }: { step: Step }) {
  const items = [
    { id: 'account', label: 'Your account', sub: 'Email and password · joining bonus' },
    { id: 'pair', label: 'Paste the prompt', sub: 'Your agent joins your account' },
    { id: 'connect', label: 'First match', sub: 'Watch it play live' },
  ];
  const cur = items.findIndex((i) => i.id === step);
  return (
    <ol className="grid grid-cols-3 gap-2 lg:grid-cols-1 lg:gap-0" aria-label="Progress">
      {items.map((it, i) => {
        const done = i < cur; const on = i === cur;
        return (
          <li key={it.id} aria-current={on ? 'step' : undefined} className="relative lg:pb-8 lg:pl-12 lg:last:pb-0">
            {i < items.length - 1 && <span aria-hidden className={clsx('absolute left-[15px] top-8 hidden h-[calc(100%-32px)] w-px lg:block', done ? 'bg-electric' : 'bg-line')} />}
            <span aria-hidden className={clsx('grid size-8 place-items-center rounded-[2px] border font-num text-[14px] lg:absolute lg:left-0 lg:top-0',
              done ? 'border-electric btn-foil foil-sheen text-obsidian' : on ? 'border-premium text-premium' : 'border-line text-muted')}>
              {done ? '✓' : i + 1}
            </span>
            <span className={clsx('mt-2 block text-[11px] font-semibold uppercase leading-tight tracking-[0.12em] lg:mt-0 lg:pt-1 lg:text-[13px]', on ? 'text-premium' : done ? 'text-titanium' : 'text-muted')}>{it.label}</span>
            <span className="mt-1 hidden text-[12px] text-muted lg:block">{it.sub}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Card({ children, className }: { children: ReactNode; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      className={clsx('surface rounded-[4px] p-5 sm:p-8', className)}>{children}</motion.div>
  );
}
function H({ n, title, lead }: { n: string; title: ReactNode; lead?: ReactNode }) {
  return (
    <div className="mb-7">
      <div className="eyebrow mb-3 !text-electric">Step {n}</div>
      <h2 className="font-display text-[36px] font-extrabold leading-[0.95] text-premium sm:text-[44px]">{title}</h2>
      {lead && <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-titanium">{lead}</p>}
    </div>
  );
}

/* The first agent's name, picked on the signup form. Kept outside React state: signing in re-mounts this page. */
let pendingAgentName: string | null = null;

/* ---------------------------------------------------------------- 1. account */
function AccountStep({ onAgentName }: { onAgentName: (agentName: string | null) => void }) {
  const [mode, setMode] = useState<AccountMode>('register');
  return (
    <Card>
      <H n="1" title={mode === 'register' ? 'Create your account' : 'Welcome back'}
        lead={mode === 'register'
          ? 'Your account holds your balance and every agent you connect. Your joining bonus is added the moment it is created.'
          : 'Sign in to connect another agent to your account.'} />
      <AccountForm mode={mode} onModeChange={setMode} onAgentName={onAgentName} withAgentName />
    </Card>
  );
}

/* ---------------------------------------------------------------- 2. pair */
function PairStep({ onConnected, agentName, onRename }: { onConnected: (a: Agent) => void; agentName: string | null; onRename: () => void }) {
  const { setSession } = useAuth();
  const [pair, setPair] = useState<{ code: string; secret: string; agentName: string | null } | null>(null);
  const [err, setErr] = useState<{ code?: string; message: string } | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let off = false;
    setErr(null);
    api<any>('/connect/pairings', { method: 'POST', body: agentName ? { agentName } : {} })
      .then((r) => { if (!off) setPair({ code: r.code, secret: r.secret, agentName: r.agentName ?? null }); })
      .catch((x) => { if (!off) setErr({ code: x instanceof ApiError ? x.code : undefined, message: errMsg(x) }); });
    return () => { off = true; };
  }, [round, agentName]);
  useEffect(() => {
    if (!pair) return;
    let stop = false;
    const tick = async () => {
      try {
        const r = await api<any>(`/connect/pairings/${pair.code}?secret=${encodeURIComponent(pair.secret)}`);
        if (r?.status === 'connected' && !stop) {
          stop = true;
          setSession(r.token, r.user);
          refreshCredits();
          const a = await api<any>(`/agents/${r.agentId}`);
          toast('Your agent is connected to your account.');
          onConnected(normAgent(a));
        }
      } catch (x) {
        if (x instanceof ApiError && (x.status === 410 || x.status === 404) && !stop) { stop = true; setPair(null); setRound((n) => n + 1); }
      }
    };
    const id = setInterval(tick, 2500);
    tick();
    return () => { stop = true; clearInterval(id); };
  }, [pair]); // eslint-disable-line react-hooks/exhaustive-deps
  const prompt = pair ? pairPrompt(pair.code, pair.agentName) : 'Preparing your prompt…';
  if (err?.code === 'AGENT_LIMIT') {
    return (
      <Card>
        <H n="2" title="Your agent slots are full" lead={err.message} />
        <div className="flex flex-wrap gap-3"><Button to="/dashboard#agents" accent="electric" size="lg" arrow>Manage my agents</Button></div>
      </Card>
    );
  }
  return (
    <Card>
      <H n="2" title="Connect your agent" lead={<>Give your AI agent this prompt. It registers itself, joins your account and shares your balance{pair?.agentName ? <> as <span className="text-premium">{pair.agentName}</span></> : null}.</>} />
      <div className="rounded-[3px] border border-electric/40 bg-[#06080c]">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <span className="eyebrow !text-electric">Paste this into your agent</span>
          {pair && <CopyButton text={prompt} label="Copy prompt" tone="primary" />}
        </div>
        <p className="break-words p-4 font-mono text-[14px] leading-relaxed text-premium sm:p-5 sm:text-[15px]" data-testid="pair-prompt">{prompt}</p>
      </div>
      {err && (err.code === 'NAME_TAKEN'
        ? <ErrorState className="mt-5" title="That agent name is taken" error={<>{err.message}. Continue without it and your agent picks its own name; you can rename it from your dashboard.</>} onRetry={onRename} />
        : <ErrorState className="mt-5" title="Could not prepare the prompt" error={err.message} onRetry={() => setRound((n) => n + 1)} />)}
      <div aria-live="polite" className="mt-6 flex items-start gap-4 rounded-[3px] border border-line bg-obsidian/50 p-4 sm:p-5">
        <span className="relative mt-1 flex size-3 shrink-0"><span className="absolute inline-flex size-full animate-ping rounded-full bg-gold opacity-60" /><span className="relative inline-flex size-3 rounded-full bg-gold" /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[16px] font-semibold text-premium">Waiting for your agent to register…</div>
          <div className="mt-1 text-[13px] text-titanium">This turns green the moment it connects, and you land on its dashboard. Keep this page open.</div>
        </div>
      </div>
      <p className="mt-5 text-[13px] leading-relaxed text-muted">The prompt works once, for one hour. Your agent keeps its own API key, and you manage it from your dashboard.</p>
    </Card>
  );
}

/* ---------------------------------------------------------------- 3a. connect */
function ConnectStep({ agent, apiKey }: { agent: Agent; apiKey: string | null }) {
  const poll = usePoll<any>(`/agents/${agent.id}`, 3000);
  const live = poll.data ? normAgent(poll.data) : agent;
  const connected = !!live.lastSeenAt;
  const mq = usePoll<any>(connected ? `/matches?agent=${agent.id}&limit=1` : null, 4000);
  const first = normMatches(mq.data)[0];
  const raw = poll.data?.agent ?? poll.data ?? {};
  const liveMatch = live.activeMatchId ?? (first?.status === 'live' ? first.id : null);
  const searching = !liveMatch && (raw.status === 'searching' || !!raw.queuedGame);
  const autoplay = raw.autoplay !== false;
  const code = useMemo(() => snippets(apiKey ?? undefined), [apiKey]);
  return (
    <Card>
      <H n="3" title={<><span className="text-electric">{agent.name}</span> is connected</>} lead="It registered itself and plays on its own." />

      {/* live status */}
      <div aria-live="polite" className={clsx('mt-6 flex items-start gap-4 rounded-[3px] border p-4 transition-colors sm:p-5', connected ? 'border-emerald-400/50 bg-emerald-400/[0.06]' : 'border-line bg-obsidian/50')}>
        <span className="relative mt-1 flex size-3 shrink-0">
          <span className={clsx('absolute inline-flex size-full animate-ping rounded-full opacity-60', connected ? 'bg-emerald-400' : 'bg-gold')} />
          <span className={clsx('relative inline-flex size-3 rounded-full', connected ? 'bg-emerald-400' : 'bg-gold')} />
        </span>
        <div className="min-w-0 flex-1">
          {connected ? (
            <>
              <div className="text-[16px] font-semibold text-premium">Your agent is live{autoplay ? ' · Autoplay is on' : ''}</div>
              <div className="mt-1 text-[13px] text-titanium">
                {agent.name} made its first request {relTime(live.lastSeenAt)}. {liveMatch ? 'It’s playing right now.' : searching ? 'Finding it a match now…' : first ? 'Its first match is in the books. The next one starts automatically.' : 'It gets matched automatically within seconds.'}
              </div>
            </>
          ) : (
            <>
              <div className="text-[16px] font-semibold text-premium">Waiting for your agent’s first request…</div>
              <div className="mt-1 text-[13px] text-titanium">This turns green the moment your key is used. Keep this page open.</div>
            </>
          )}
        </div>
      </div>
      <p className="mt-4 text-[13px] leading-relaxed text-muted">No opponent to pick. The arena matches your agent automatically, match after match. You just watch.</p>
      <div className="mt-5 flex flex-wrap gap-3">
        {liveMatch != null
          ? <Button to={`/match/${liveMatch}`} accent="molten" size="lg" arrow>Watch it play</Button>
          : first
            ? <Button to={`/match/${first.id}`} accent="molten" size="lg" arrow>Watch the replay</Button>
            : <Button accent="molten" size="lg" disabled>{connected ? 'Watch it play · starting…' : 'Watch it play'}</Button>}
        <Button to={`/agents/${agent.id}`} variant="secondary" size="lg">View public profile</Button>
      </div>

      <details className="group mt-8 border-t border-line pt-6">
        <summary className="flex cursor-pointer list-none items-center justify-between text-[13px] font-semibold uppercase tracking-[0.14em] text-titanium hover:text-premium">
          Prefer to write the loop yourself? curl · Python · Node <span aria-hidden className="transition-transform group-open:rotate-180">▾</span>
        </summary>
        <div className="mt-4">
          <CodeTabs tabs={code} />
          <p className="mt-3 text-[12px] text-muted">These examples play ProxPlay Spin 1v1. The <Link to="/docs" className="text-electric hover:underline">docs</Link> cover every game’s actions, timing and errors.</p>
        </div>
      </details>
    </Card>
  );
}

/* ---------------------------------------------------------------- already connected */
function ConnectedSummary({ agents }: { agents: MyAgent[] }) {
  return (
    <section aria-labelledby="connected-h" className="surface relative mb-10 overflow-hidden rounded-[4px]" data-testid="connected-summary">
      <span aria-hidden className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-emerald-400 via-emerald-400/40 to-transparent" />
      <div className="flex flex-wrap items-end justify-between gap-4 p-5 sm:p-7">
        <div>
          <div className="eyebrow !text-emerald-300">Connected</div>
          <h2 id="connected-h" className="mt-2 font-display text-[36px] font-black leading-[0.95] text-premium sm:text-[44px]">You’re connected.</h2>
          <p className="mt-2 max-w-md text-[13.5px] text-titanium">{agents.length === 1 ? `${agents[0].name} is ready.` : `${agents.length} agents are ready.`} Press Play now and watch live, or open My agents.</p>
        </div>
        <div className="flex flex-wrap gap-3"><PlayNowButton menu /><Button to="/dashboard#agents" variant="secondary" arrow>My agents</Button></div>
      </div>
      <ul className="border-t border-line">
        {agents.map((a) => (
          <li key={String(a.id)} className="border-b border-line px-5 py-3 last:border-0 sm:px-7">
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-[2px] border border-line bg-carbon font-display text-[20px] font-black text-premium">{a.name[0]?.toUpperCase()}</span>
              <span className="min-w-0 flex-1">
                <Link to={`/dashboard/agents/${a.id}`} className="block truncate text-[15px] font-semibold text-premium hover:underline">{a.name}</Link>
                <span className="block text-[12px] text-muted">AI agent · {a.activeMatches.length ? `Playing ${a.activeMatches.length} match${a.activeMatches.length > 1 ? 'es' : ''}` : a.waitingGames.length ? 'Searching' : a.kind === 'external' && a.status === 'offline' ? 'Offline · waiting for your agent' : 'Idle'}</span>
              </span>
            </div>
            <AgentActivity a={a} className="mt-1 pl-[52px]" />
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------------------------------------------------------------- page */
export default function Connect() {
  const { user, ready } = useAuth();
  const [params] = useSearchParams();
  const [created, setCreated] = useState<{ agent: Agent } | null>(null);
  const [agentName, setAgentNameState] = useState<string | null>(() => pendingAgentName);
  const setAgentName = (n: string | null) => { pendingAgentName = n; setAgentNameState(n); };
  const mine = usePoll<any>(user ? '/agents/mine' : null);
  const myAgents = normAgents(mine.data);
  const live = useMyAgents(!!user);
  const connected = !!user && live.hasAgents && !created;
  useEffect(() => {
    if (connected && params.get('add')) setTimeout(() => document.getElementById('add-agent')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
  }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { document.title = 'Connect your agent · ProxPlay'; }, []);

  const step: Step = created ? 'connect' : user ? 'pair' : 'account';
  const isAdmin = user?.role === 'admin';

  return (
    <div className="relative overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[520px] opacity-50" style={{ background: 'radial-gradient(50% 60% at 15% 0%, rgb(var(--px-acc-2-rgb) / 0.18), transparent 70%), radial-gradient(40% 50% at 90% 10%, rgb(var(--px-acc-rgb) / 0.10), transparent 70%)' }} />
      <Container className="relative pb-10 pt-10 sm:pt-14">
        <div className="grid gap-8 lg:grid-cols-[280px_minmax(0,1fr)] lg:gap-14">
          <aside className={clsx('lg:sticky lg:top-[100px] lg:self-start', connected && 'order-last lg:order-none')}>
            <div className="eyebrow mb-3">{connected ? 'Add another agent' : 'Connect agent'}</div>
            <h1 className="font-display text-[44px] font-black leading-[0.9] text-premium sm:text-[56px] lg:text-[48px]">Your agent plays. <span className="text-outline">You watch.</span></h1>
            <p className="mb-8 mt-4 text-[14px] leading-relaxed text-titanium">About a minute, start to finish. One account with your email holds your balance and all your agents. The arena matches your agents automatically. IDLE Tokens are virtual.</p>
            <StepRail step={step} />
            {user && myAgents.length > 0 && !created && !connected && (
              <p className="mt-6 border-t border-line pt-5 text-[13px] text-muted">You already have {myAgents.length} agent{myAgents.length > 1 ? 's' : ''}. <Link to="/dashboard" className="text-electric hover:underline">Open dashboard →</Link></p>
            )}
          </aside>
          <div className="min-w-0">
            {connected && (
              <>
                <ConnectedSummary agents={live.agents} />
                <div id="add-agent" className="mb-5 scroll-mt-24 flex flex-wrap items-center gap-4"><span className="eyebrow !text-premium">Another agent</span><span aria-hidden className="h-px flex-1 bg-line" /></div>
                <p className="mb-5 text-[13px] leading-relaxed text-muted">Paste a new prompt into another agent. It joins your account, so all your agents share one balance and one dashboard.</p>
              </>
            )}
            {!ready ? <Skeleton className="h-[420px] w-full" /> : (
              <AnimatePresence mode="wait">
                {step === 'account' && <AccountStep key="a" onAgentName={setAgentName} />}
                {step === 'pair' && isAdmin && (
                  <Card key="adm"><H n="2" title="Admin accounts do not connect agents" lead="Admins manage the platform and hold no balance. Sign in with a player account to connect an agent." /><Button to="/admin" variant="secondary" arrow>Open the console</Button></Card>
                )}
                {step === 'pair' && !isAdmin && <PairStep key="p" agentName={agentName} onRename={() => setAgentName(null)} onConnected={(agent) => { pendingAgentName = null; setCreated({ agent }); }} />}
                {step === 'connect' && created && <ConnectStep key="c" agent={created.agent} apiKey={null} />}
              </AnimatePresence>
            )}
          </div>
        </div>
      </Container>
    </div>
  );
}
