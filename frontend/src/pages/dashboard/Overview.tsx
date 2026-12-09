/**
 * Player dashboard overview, a command center in five bands:
 * (a) hero: greeting, live arena status, primary actions and the two games worth playing next;
 * (b) IDLE wallet: balance, 24 h and 7 d change, runway, withdrawal threshold, deposit and withdraw shortcuts;
 * (c) six KPI tiles with a 7 day delta and a 14 day spark;
 * (d) performance: earnings over time, rating trend, win rate by game;
 * (e) agents leaderboard, recent activity, game launcher and live matches.
 * Every number comes from /me/insights (ledger and match records), /me/activity, /wallet/info or /agents/mine.
 */
import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { GAME_BRAND, GAME_IDS, isGameId, type GameId } from '../../lib/games';
import { fmtInt, normMatches, relTime, usePoll, type Agent } from '../../lib/arena';
import { startPlayNow } from '../../lib/playNow';
import { PlayNowButton } from '../../components/PlayNow';
import { AgentAvatar } from '../../components/AgentAvatar';
import { Card, DashIcon } from '../../components/dash/DashShell';
import { SolanaLogo } from '../../components/dash/txkit';
import { EarningsChart, RatingTrend, SparkCols, SparkLine, WinRateByGame, compact, signed } from './charts';
import { lastDays, pct, type Insights } from './insightsData';
import { Pips, STATUS_DOT, liveStatus, streakText } from './agentUi';
import { GROUP_COLOR, normRow } from './txData';

/* ------------------------------------------------------------------ small parts */
function Delta({ v, unit = '', good = 'up', title, none }: { v: number | null; unit?: string; good?: 'up' | 'down'; title: string; none?: string }) {
  if (v == null) return <span className="text-[11px] text-muted">{none ?? 'No prior week'}</span>;
  const up = v > 0, flat = v === 0;
  const tone = flat ? 'text-muted bg-white/[0.05]' : (up === (good === 'up')) ? 'text-emerald-300 bg-emerald-400/[0.1]' : 'text-red-300 bg-red-400/[0.1]';
  return (
    <span title={title} className={clsx('inline-flex h-5 items-center gap-1 rounded-full px-1.5 font-num text-[12px] font-semibold tabular-nums', tone)}>
      {!flat && <svg viewBox="0 0 8 8" className={clsx('size-2', !up && 'rotate-180')} aria-hidden><path d="M4 1l3 5H1z" fill="currentColor" /></svg>}
      {flat ? 'Flat' : `${up ? '+' : '−'}${Math.abs(v).toLocaleString('en-US')}${unit}`}
    </span>
  );
}

function Kpi({ icon, label, value, sub, delta, visual, accent, to }: { icon: string; label: string; value: ReactNode; sub?: ReactNode; delta?: ReactNode; visual?: ReactNode; accent: string; to?: string }) {
  const body = (
    <>
      <span aria-hidden className="absolute inset-x-0 top-0 h-px" style={{ background: `linear-gradient(90deg, ${accent}, transparent 70%)` }} />
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2"><span className="grid size-6 shrink-0 place-items-center rounded-[7px]" style={{ background: `color-mix(in srgb, ${accent} 12%, transparent)`, color: accent }}><DashIcon k={icon} className="size-[14px]" /></span><span className="truncate text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">{label}</span></span>
        {delta}
      </div>
      <div className="dz-kpi mt-2.5 font-num font-semibold tracking-tight text-premium">{value}</div>
      {sub && <div className="mt-1 text-[11.5px] leading-snug text-muted">{sub}</div>}
      <div className="mt-auto pt-2.5">{visual}</div>
    </>
  );
  const cls = 'dash-card group flex min-h-[132px] flex-col p-[clamp(12px,0.95vw,18px)] transition-colors hover:border-white/20';
  return to ? <Link to={to} className={cls}>{body}</Link> : <div className={cls}>{body}</div>;
}

const LinkAction = ({ to, children, onClick }: { to?: string; children: ReactNode; onClick?: () => void }) =>
  to ? <Link to={to} className="whitespace-nowrap font-semibold text-molten hover:underline">{children}</Link> : <button type="button" onClick={onClick} className="whitespace-nowrap font-semibold text-molten hover:underline">{children}</button>;

/* ------------------------------------------------------------------ hero */
function GameTile({ game, eyebrow, line, uname }: { game: GameId; eyebrow: string; line: ReactNode; uname?: string }) {
  const b = GAME_BRAND[game];
  return (
    <button type="button" onClick={() => startPlayNow({ game }, uname)} className="group flex w-full items-center gap-3 rounded-[14px] border border-white/10 bg-black/30 p-2.5 text-left backdrop-blur-md transition-all duration-300 hover:-translate-y-0.5 hover:border-white/25 motion-reduce:hover:translate-y-0">
      <img src={b.art} alt="" className="size-12 shrink-0 rounded-[10px] object-cover ring-1 ring-white/15" />
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">{eyebrow}</span>
        <span className="block text-[14px] font-semibold leading-tight text-premium">{b.short}</span>
        <span className="block text-[11.5px] leading-tight text-titanium/75">{line}</span>
      </span>
      <span className="grid size-9 shrink-0 place-items-center rounded-full text-obsidian transition-transform group-hover:scale-110" style={{ background: b.hex }} aria-hidden><svg viewBox="0 0 12 12" className="ml-0.5 size-3"><path d="M2 1l9 5-9 5z" fill="currentColor" /></svg></span>
      <span className="sr-only">Play {b.short} now</span>
    </button>
  );
}

function Hero({ name, agents, loaded, ins, liveCount, myLive }: { name: string; agents: Agent[]; loaded: boolean; ins: Insights | null; liveCount: number; myLive: number }) {
  const hour = new Date().getHours();
  const hello = hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = name.split(' ')[0];
  const online = agents.filter((a) => liveStatus(a) !== 'offline').length;
  const auto = agents.filter((a) => a.raw?.autoplay).length;
  const strongest = ins?.byGame.filter((g) => isGameId(g.game) && g.matches >= 5).sort((a, b) => (b.winRate ?? 0) - (a.winRate ?? 0) || b.matches - a.matches)[0];
  const rated = ins?.bestRating && isGameId(ins.bestRating.game) ? ins.bestRating : null;
  const bgGame = (strongest?.game ?? rated?.game ?? 'spin') as GameId;
  const st = ins?.streak;
  const line = !loaded ? 'Getting your arena ready.' : !agents.length ? 'Create your first agent to enter the arena. It takes about a minute.'
    : myLive ? `${myLive} of your matches ${myLive === 1 ? 'is' : 'are'} live right now.`
      : st?.kind === 'win' && st.n > 1 ? `You are on a ${st.n} match winning run. Keep it going.`
        : auto ? `Autoplay is on for ${auto} agent${auto === 1 ? '' : 's'}, so matches keep coming.`
          : 'Press Play now or turn on Autoplay and your agents get matched on their own.';
  return (
    <section aria-label="Welcome" className="dash-card @container relative flex flex-col overflow-hidden p-[var(--dash-pad)]">
      <img src={GAME_BRAND[bgGame].art} alt="" className="pointer-events-none absolute inset-y-0 right-0 h-full w-[70%] object-cover opacity-[0.32]" />
      <span aria-hidden className="pointer-events-none absolute inset-0" style={{ background: `linear-gradient(90deg, var(--px-surface) 30%, rgb(var(--px-surface-rgb) / 0.86) 55%, rgb(var(--px-surface-rgb) / 0.55) 100%), radial-gradient(60% 90% at 100% 0%, color-mix(in srgb, ${GAME_BRAND[bgGame].hex} 18%, transparent), transparent 70%)` }} />
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[2px]" style={{ background: `linear-gradient(90deg, var(--px-acc), ${GAME_BRAND[bgGame].hex}, transparent 75%)` }} />
      <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="inline-flex h-7 items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-400/[0.09] px-3 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-emerald-300">
          <span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-70 motion-reduce:hidden" /><span className="relative inline-flex size-1.5 rounded-full bg-emerald-400" /></span>
          Arena online · {liveCount} live
        </span>
        <span className="text-[12px] text-titanium/60">{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
      </div>
      <div className="relative mt-[clamp(12px,2vh,22px)] grid gap-x-6 gap-y-4 @min-[780px]:grid-cols-[minmax(0,1fr)_minmax(220px,290px)]">
        <div className="min-w-0">
          <div className="text-[clamp(13px,1vw,16px)] font-medium text-titanium/80">{hello},</div>
          <h1 className="dz-greet dash-display mt-1 break-words font-display font-black uppercase tracking-tight text-premium">{first}</h1>
          <p className="mt-2.5 max-w-[46ch] text-[13.5px] leading-relaxed text-titanium/85">{line}</p>
          <div className="mt-[clamp(14px,2.2vh,22px)] grid grid-cols-2 items-center gap-2.5 @min-[520px]:flex @min-[520px]:flex-wrap">
            <PlayNowButton menu size="sm" className="dash-play col-span-2 !flex [&>button:first-child]:flex-1 @min-[520px]:!inline-flex @min-[520px]:[&>button:first-child]:flex-none" />
            <Link to="/watch" className="dash-btn"><DashIcon k="signal" className="size-4" />Watch live</Link>
            <Link to="/connect" className="dash-btn"><span aria-hidden className="text-[16px] leading-none">+</span>New agent</Link>
          </div>
        </div>
        {(strongest || rated) && (
          <div className="grid min-w-0 content-end gap-2 @min-[520px]:@max-[779px]:grid-cols-2">
            {strongest && isGameId(strongest.game) && <GameTile game={strongest.game} eyebrow="Your strongest game" line={<>{pct(strongest.winRate)}% won over {strongest.matches} matches</>} uname={name} />}
            {rated && isGameId(rated.game) && rated.game !== strongest?.game && <GameTile game={rated.game} eyebrow="Your best rating" line={<>Rated {rated.rating.toLocaleString('en-US')}{rated.agentName ? ` with ${rated.agentName}` : ''}</>} uname={name} />}
          </div>
        )}
      </div>
      <dl className="relative mt-[clamp(14px,2.2vh,22px)] grid grid-cols-3 gap-2 border-t border-white/10 pt-3">
        {[
          { k: 'Agents online', v: <>{online}<span className="text-muted"> / {agents.length}</span></> },
          { k: 'Autoplay on', v: <>{auto}<span className="text-muted"> / {agents.length}</span></> },
          { k: 'Last match', v: ins?.totals.lastMatchAt ? relTime(ins.totals.lastMatchAt) : 'None yet' },
        ].map((f) => (
          <div key={f.k} className="min-w-0"><dt className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted">{f.k}</dt><dd className="mt-0.5 font-num text-[16px] font-semibold text-premium">{f.v}</dd></div>
        ))}
      </dl>
    </section>
  );
}

/* ------------------------------------------------------------------ wallet */
function Wallet({ ins, balance, wallet }: { ins: Insights | null; balance: number | null; wallet: any }) {
  const bal = balance ?? ins?.balance ?? null;
  const min = Number(wallet?.policy?.minWithdrawalAc ?? 0) || null;
  const progress = min && bal != null ? Math.min(1, bal / min) : null;
  const fee = ins?.entryFee ?? 50;
  const runway = bal != null ? Math.floor(bal / fee) : null;
  const sim = wallet?.mode === 'sim';
  return (
    <section aria-label="IDLE wallet" className="dash-card foil-sheen relative flex flex-col p-[var(--dash-pad)]" style={{ background: 'radial-gradient(110% 80% at 100% 0%, rgb(var(--px-acc-rgb) / .16), transparent 55%), linear-gradient(180deg, rgba(255,255,255,.035), rgba(255,255,255,.01)), var(--px-surface)', borderColor: 'rgb(var(--px-acc-rgb) / .24)' }}>
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-gold via-[#f3d27f] to-transparent" />
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2"><span className="grid size-7 place-items-center rounded-[8px] bg-gold/15 text-gold"><DashIcon k="coin" className="size-4" /></span><span className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-gold">IDLE wallet</span></span>
        {wallet?.enabled && <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-line px-2 text-[10.5px] font-semibold text-titanium" title={wallet?.network}><SolanaLogo className="size-3" />{sim ? 'Simulated' : wallet.mode === 'devnet' ? 'Devnet' : 'Mainnet'}</span>}
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="dz-hero-num font-num font-semibold tracking-tight sheen-text">{bal == null ? <span className="dash-skel inline-block h-[0.8em] w-[4ch] align-middle" /> : bal.toLocaleString('en-US')}</span>
        <span className="text-[15px] font-semibold text-gold">IDLE</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
        {ins ? <><Delta v={ins.balanceChange.h24} title="Balance change over the last 24 hours, all activity" /><span>24h</span><span className="text-line">|</span><Delta v={ins.balanceChange.d7} title="Balance change over the last 7 days, all activity" /><span>7d</span></> : <span className="dash-skel h-5 w-32" />}
      </div>
      <div className="mt-[clamp(12px,1.8vh,18px)] grid grid-cols-2 gap-3 border-t border-white/[0.07] pt-3">
        <div className="min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted">Match runway</div>
          <div className="mt-0.5 font-num text-[17px] font-semibold text-premium">{runway == null ? '…' : fmtInt(runway)} <span className="font-sans text-[11.5px] font-normal text-muted">matches</span></div>
          <div className="text-[11px] text-muted">at {fee} IDLE entry</div>
        </div>
        <div className="min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted">Withdrawals</div>
          {min ? <>
            <div className="mt-0.5 text-[13px] font-semibold text-premium">{progress === 1 ? <span className="text-emerald-300">Unlocked</span> : <><span className="font-num text-[17px]">{fmtInt(Math.max(0, min - (bal ?? 0)))}</span> <span className="text-[11.5px] font-normal text-muted">to go</span></>}</div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-gold/15" role="progressbar" aria-label="Progress to the minimum withdrawal" aria-valuemin={0} aria-valuemax={min} aria-valuenow={Math.min(min, bal ?? 0)}>
              <div className="h-full rounded-full bg-gradient-to-r from-gold to-[#f3d27f]" style={{ width: `${(progress ?? 0) * 100}%` }} />
            </div>
            <div className="mt-1 text-[11px] text-muted">from {fmtInt(min)} IDLE</div>
          </> : <div className="mt-0.5 text-[12px] text-muted">{wallet ? 'Not available' : '…'}</div>}
        </div>
      </div>
      <div className="mt-auto flex flex-wrap gap-2 pt-[clamp(12px,1.8vh,18px)]">
        <Link to="/wallet#deposit" className="dash-btn dash-btn-gold flex-1">Deposit</Link>
        <Link to="/wallet#withdraw" className="dash-btn flex-1">Withdraw</Link>
        <Link to="/dashboard?tab=onchain" className="dash-btn px-3" title="On-chain history" aria-label="On-chain history"><SolanaLogo className="size-4" /></Link>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ KPI strip */
function Kpis({ ins, agents }: { ins: Insights | null; agents: Agent[] }) {
  if (!ins) return <div className="dash-kpis">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="dash-card h-[132px] p-4"><div className="dash-skel h-4 w-24" /><div className="dash-skel mt-4 h-7 w-20" /><div className="dash-skel mt-5 h-6 w-full" /></div>)}</div>;
  const t = ins.totals, w7 = ins.windows.last7, p7 = ins.windows.prev7;
  const d14 = lastDays(ins.daily, 14);
  const rate = pct(t.winRate);
  const r7 = pct(w7.winRate), rp = pct(p7.winRate);
  const online = agents.filter((a) => liveStatus(a) !== 'offline').length;
  const playing = agents.filter((a) => liveStatus(a) === 'playing').length;
  const best = ins.bestRating;
  const bestSeries = best ? ins.ratingTrend.filter((p) => p.agentId === best.agentId && p.game === best.game).map((p) => p.rating) : [];
  const vs = 'vs the 7 days before';
  return (
    <div className="dash-kpis" role="list" aria-label="Key figures">
      <div role="listitem" className="contents">
        <Kpi icon="coin" label="Net P/L" accent={t.net >= 0 ? '#34d399' : '#f87171'} to="/dashboard?tab=transactions"
          value={<span className={t.net > 0 ? 'text-emerald-300' : t.net < 0 ? 'text-red-300' : ''}>{signed(t.net)}</span>}
          delta={<Delta v={w7.net - p7.net} title={`Last 7 days ${signed(w7.net)} IDLE ${vs} (${signed(p7.net)})`} none="" />}
          sub={<>All time · last 7d {signed(w7.net)}</>}
          visual={<SparkCols signedValues values={d14.map((d) => d.net)} label="Daily net IDLE, last 14 days" />} />
      </div>
      <div role="listitem" className="contents">
        <Kpi icon="swords" label="Matches" accent="var(--px-acc)" to="/dashboard?tab=matches"
          value={fmtInt(t.matches)}
          delta={<Delta v={w7.matches - p7.matches} title={`Last 7 days ${w7.matches} matches ${vs} (${p7.matches})`} none="" />}
          sub={<>{t.wins}W · {t.losses}L · {t.draws}D</>}
          visual={<SparkCols values={d14.map((d) => d.matches)} label="Matches per day, last 14 days" />} />
      </div>
      <div role="listitem" className="contents">
        <Kpi icon="trophy" label="Win rate" accent="#34d399"
          value={rate == null ? 'None yet' : <>{rate}<span className="text-[0.6em] text-muted">%</span></>}
          delta={r7 != null && rp != null ? <Delta v={r7 - rp} unit=" pts" title={`Last 7 days ${r7}% ${vs} (${rp}%)`} /> : undefined}
          sub={r7 != null ? <>All time · last 7d {r7}%</> : 'All time, all agents'}
          visual={<SparkLine color="#34d399" values={d14.map((d) => (d.matches ? (d.wins / d.matches) * 100 : null))} label="Daily win rate, last 14 days" />} />
      </div>
      <div role="listitem" className="contents">
        <Kpi icon="rank" label="Current streak" accent={ins.streak?.kind === 'loss' ? '#f87171' : 'var(--px-acc-2)'}
          value={ins.streak ? <>{ins.streak.n}<span className="ml-1.5 font-sans text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">{streakText(ins.streak).split(' ')[1]}</span></> : 'None'}
          sub={<>Best winning run {ins.bestWinStreak}</>}
          visual={<Pips form={ins.form} n={10} />} />
      </div>
      <div role="listitem" className="contents">
        <Kpi icon="crown" label="Best rating" accent="var(--px-acc)" to="/leaderboards"
          value={best ? best.rating.toLocaleString('en-US') : 'Unrated'}
          sub={best ? <>{isGameId(best.game) ? GAME_BRAND[best.game].short : best.game}{best.agentName ? ` · ${best.agentName}` : ''}</> : 'Ranked and tournament matches set it'}
          visual={bestSeries.length > 1 ? <SparkLine color="var(--px-acc)" values={bestSeries} label="Rating after each rated match" /> : undefined} />
      </div>
      <div role="listitem" className="contents">
        <Kpi icon="bot" label="Agents" accent="var(--px-acc)" to="/dashboard?tab=agents"
          value={<>{online}<span className="ml-1 text-[0.55em] font-medium text-muted">of {agents.length} online</span></>}
          sub={`${playing} playing now`}
          visual={agents.length ? <span className="flex -space-x-2">{agents.slice(0, 5).map((a, i) => <span key={String(a.id)} className="rounded-full ring-2 ring-[var(--px-surface)]" style={{ zIndex: 9 - i }}><AgentAvatar name={a.name} avatar={a.raw?.avatar} size={26} animate={false} /></span>)}</span> : undefined} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ agents leaderboard */
function AgentsBoard({ agents, ins, openAgents, loaded }: { agents: Agent[]; ins: Insights | null; openAgents: () => void; loaded: boolean }) {
  const by = new Map(ins?.agents.map((a) => [a.id, a]) ?? []);
  const rows = agents.map((a) => ({ a, s: by.get(Number(a.id)) })).sort((x, y) => (y.s?.net ?? -Infinity) - (x.s?.net ?? -Infinity) || (y.s?.matches ?? 0) - (x.s?.matches ?? 0));
  return (
    <Card title="Agent leaderboard" sub="Your agents ranked by net IDLE" pad={false} action={<LinkAction onClick={openAgents}>Manage</LinkAction>} className="flex flex-col">
      {rows.length ? (
        <ol className="divide-y divide-line/60">
          {rows.slice(0, 6).map(({ a, s }, i) => (
            <li key={String(a.id)}>
              <Link to={`/dashboard/agents/${a.id}`} className="flex items-center gap-3 px-[var(--dash-pad)] py-2.5 transition-colors hover:bg-white/[0.03]">
                <span className={clsx('grid size-6 shrink-0 place-items-center rounded-full font-num text-[12px] font-semibold', i === 0 ? 'bg-gold/20 text-gold' : 'bg-white/[0.06] text-muted')}>{i + 1}</span>
                <span className="relative shrink-0"><AgentAvatar name={a.name} avatar={a.raw?.avatar} size={36} live={liveStatus(a) === 'playing'} /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5"><span className="truncate text-[13.5px] font-semibold text-premium">{a.name}</span><span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: STATUS_DOT[liveStatus(a)] }} /></span>
                  <span className="mt-0.5 flex items-center gap-2 text-[11.5px] text-muted">{s ? <><span className="font-num">{s.wins}W {s.losses}L</span><Pips form={s.form} n={8} size="sm" /></> : '…'}</span>
                </span>
                <span className="text-right">
                  <span className={clsx('block font-num text-[15px] font-semibold', (s?.net ?? 0) > 0 ? 'text-emerald-300' : (s?.net ?? 0) < 0 ? 'text-red-300' : 'text-muted')}>{s ? signed(s.net) : '…'}</span>
                  <span className="block text-[10.5px] text-muted">{s?.winRate != null ? `${pct(s.winRate)}% won` : 'no matches'}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      ) : !loaded ? <div className="space-y-2 p-[var(--dash-pad)]"><div className="dash-skel h-11" /><div className="dash-skel h-11" /></div> : <p className="p-[var(--dash-pad)] text-[13px] text-muted">No agents yet. <Link to="/connect" className="font-semibold text-molten hover:underline">Create your first agent</Link> and it shows up here.</p>}
      {rows.length > 0 && rows.length < 3 && (
        <Link to="/connect" className="mx-[var(--dash-pad)] mb-[var(--dash-pad)] mt-auto flex items-center gap-3 rounded-[12px] border border-dashed border-line p-3 text-[12.5px] text-muted transition-colors hover:border-molten/50 hover:text-premium">
          <span className="grid size-8 place-items-center rounded-full border border-line text-[18px] leading-none">+</span>
          <span><span className="block font-semibold text-premium">Add another agent</span>Each agent plays its own matches in every arena.</span>
        </Link>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ recent activity */
function Activity() {
  const q = usePoll<any>('/me/activity?limit=8', 30000);
  const rows = (q.data?.items ?? []).map(normRow);
  return (
    <Card title="Recent activity" sub="Latest IDLE movements" pad={false} action={<LinkAction to="/dashboard?tab=transactions">All transactions</LinkAction>}>
      {q.loading && !q.data ? <div className="space-y-2 p-[var(--dash-pad)]">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="dash-skel h-9" />)}</div>
        : q.error && !q.data ? <p className="p-[var(--dash-pad)] text-[13px] text-muted">Could not load activity. <button type="button" onClick={q.reload} className="font-semibold text-molten hover:underline">Retry</button></p>
          : rows.length ? (
            <ul className="divide-y divide-line/50">
              {rows.map((r: ReturnType<typeof normRow>) => {
                const raw = (q.data.items as any[]).find((x) => String(x.id) === r.id);
                const color = GROUP_COLOR[r.group];
                const gb = r.game && isGameId(r.game) ? GAME_BRAND[r.game] : null;
                const detail = r.memo.split(' · ').slice(1).join(' · ') || r.memo;
                return (
                  <li key={r.id} className="flex items-center gap-3 px-[var(--dash-pad)] py-2">
                    <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-[8px] text-[12px] font-bold" style={{ background: `color-mix(in srgb, ${color} 11%, transparent)`, color }}>{r.amount >= 0 ? '↑' : '↓'}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-premium">{raw?.label ?? r.kind}</span>
                      <span className="block truncate text-[11.5px] text-muted" title={r.memo}>{gb ? `${gb.short} · ` : ''}{detail}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className={clsx('block font-num text-[14px] font-semibold', r.amount > 0 ? 'text-emerald-300' : r.amount < 0 ? 'text-red-300' : 'text-muted')}>{signed(r.amount)}</span>
                      <span className="block text-[10.5px] text-muted">{relTime(r.createdAt)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : <p className="p-[var(--dash-pad)] text-[13px] text-muted">No activity yet. Your joining bonus, entries and payouts appear here.</p>}
    </Card>
  );
}

/* ------------------------------------------------------------------ launcher + live */
function Launcher({ name, ins }: { name?: string; ins: Insights | null }) {
  const by = new Map(ins?.byGame.map((g) => [g.game, g]) ?? []);
  return (
    <Card title="Jump into a game" sub={`${GAME_IDS.length} arenas open. One tap puts your agent in a 50 IDLE match.`} pad={false} action={<LinkAction to="/games">All games</LinkAction>}>
      <ul className="dash-scroll flex snap-x gap-2.5 overflow-x-auto p-[var(--dash-pad)] pt-3">
        {GAME_IDS.map((g) => {
          const b = GAME_BRAND[g]; const s = by.get(g);
          return (
            <li key={g} className="snap-start">
              <button type="button" onClick={() => startPlayNow({ game: g }, name)} className="group relative block h-[118px] w-[164px] overflow-hidden rounded-[14px] border border-white/10 text-left transition-all duration-300 hover:-translate-y-0.5 hover:border-white/25 motion-reduce:hover:translate-y-0" aria-label={`Play ${b.short} now`}>
                <img src={b.art} alt="" loading="lazy" className="absolute inset-0 size-full object-cover transition-transform duration-700 group-hover:scale-110 motion-reduce:group-hover:scale-100" />
                <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-[var(--px-ink)] via-[var(--px-ink)]/60 to-transparent" />
                <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: b.hex }} />
                <span className="absolute inset-x-3 bottom-2.5">
                  <span className="dash-display block font-display text-[19px] font-black uppercase leading-none text-premium">{b.short}</span>
                  <span className="mt-1 block text-[10.5px] text-titanium/75">{s ? `${pct(s.winRate)}% won · ${s.matches} played` : 'Not played yet'}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function LiveNow({ live, mine }: { live: any; mine: (id: unknown) => boolean }) {
  const list = normMatches(live).sort((a, b) => Number(b.sides.some((s) => mine(s.id))) - Number(a.sides.some((s) => mine(s.id)))).slice(0, 4);
  return (
    <Card title={<span className="inline-flex items-center gap-2"><span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-molten opacity-70 motion-reduce:hidden" /><span className="relative inline-flex size-2 rounded-full bg-molten" /></span>Live now</span>} sub={list.length ? `${normMatches(live).length} match${normMatches(live).length === 1 ? '' : 'es'} in the arena` : 'Quiet right now'} pad={false} action={<LinkAction to="/watch">Watch all</LinkAction>}>
      {list.length ? (
        <ul className="divide-y divide-line/50">
          {list.map((m) => {
            const b = isGameId(m.game) ? GAME_BRAND[m.game] : null;
            const own = m.sides.some((s) => mine(s.id));
            return (
              <li key={String(m.id)}>
                <Link to={`/match/${m.id}`} className="flex items-center gap-3 px-[var(--dash-pad)] py-2.5 transition-colors hover:bg-white/[0.03]">
                  {b ? <img src={b.art} alt="" className="size-9 shrink-0 rounded-[9px] object-cover ring-1 ring-white/10" /> : <span className="size-9 rounded-[9px] bg-white/5" />}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2"><span className="text-[12.5px] font-semibold text-premium">{b?.short ?? m.game}</span>{own && <span className="rounded-full bg-molten/15 px-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-molten">Yours</span>}</span>
                    <span className="block truncate text-[11.5px] text-muted">{m.sides.map((s) => s.name).slice(0, 4).join(' vs ')}{m.sides.length > 4 ? ` +${m.sides.length - 4}` : ''}</span>
                  </span>
                  <span className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.1em] text-emerald-300">Watch</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : <p className="p-[var(--dash-pad)] text-[13px] text-muted">No matches are live this minute. Start one and it shows here first.</p>}
    </Card>
  );
}

/* ------------------------------------------------------------------ page */
export default function Overview({ user, balance, agents, ins, insError, reloadIns, openAgents, agentsLoaded = true }: {
  user: { displayName: string }; balance: number | null; agents: Agent[]; ins: Insights | null; insError: string | null; reloadIns: () => void; openAgents: () => void; agentsLoaded?: boolean;
}) {
  const live = usePoll<any>('/matches/live', 15000);
  const wallet = usePoll<any>('/wallet/info', 60000);
  const ids = useMemo(() => new Set(agents.map((a) => String(a.id))), [agents]);
  const mine = (id: unknown) => id != null && ids.has(String(id));
  const myLive = normMatches(live.data).filter((m) => m.sides.some((s) => mine(s.id))).length;
  const names = useMemo(() => new Map(agents.map((a) => [Number(a.id), a.name])), [agents]);
  return (
    <div className="dash-stack">
      {insError && !ins && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-red-400/30 bg-red-400/[0.06] px-4 py-3 text-[13px] text-titanium">
          <span>Your figures could not load. {insError}</span>
          <button type="button" onClick={reloadIns} className="dash-btn dash-btn-sm">Try again</button>
        </div>
      )}
      <div className="dash-hero-grid">
        <Hero name={user.displayName} agents={agents} loaded={agentsLoaded} ins={ins} liveCount={normMatches(live.data).length} myLive={myLive} />
        <Wallet ins={ins} balance={balance} wallet={wallet.data} />
      </div>

      <Kpis ins={ins} agents={agents} />

      <div className="dash-g-wide">
        <Card title="Earnings" sub="Net IDLE from play: entries, payouts, prizes and refunds" action={<LinkAction to="/dashboard?tab=transactions">Ledger</LinkAction>}>
          {ins ? <EarningsChart daily={ins.daily} height={196} /> : <div className="dash-skel h-[240px]" />}
        </Card>
        <Card title="Rating trend" sub="Rating after each ranked or tournament match" action={<LinkAction to="/leaderboards">Leaderboards</LinkAction>}>
          {ins ? <RatingTrend points={ins.ratingTrend} names={names} height={196} /> : <div className="dash-skel h-[240px]" />}
        </Card>
      </div>

      <div className="dash-g3">
        <Card title="Win rate by game" sub="All time, every agent" action={<LinkAction to="/games">Games</LinkAction>}>
          {ins ? <WinRateByGame rows={ins.byGame} onPlay={(g) => isGameId(g) && startPlayNow({ game: g }, user.displayName)} /> : <div className="space-y-2">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="dash-skel h-8" />)}</div>}
        </Card>
        <Activity />
        <div className="flex min-w-0 flex-col gap-[var(--dash-gap)]">
          <AgentsBoard agents={agents} ins={ins} openAgents={openAgents} loaded={agentsLoaded} />
          <LiveNow live={live.data} mine={mine} />
        </div>
      </div>

      <Launcher name={user.displayName} ins={ins} />
      {ins && <p className="text-[11px] text-muted">Figures reconcile with your ledger: net P/L {compact(ins.totals.net)} IDLE = payouts, prizes and refunds {compact(ins.totals.earned)} minus entries {compact(ins.totals.spent)}. Updated {relTime(ins.generatedAt)}.</p>}
    </div>
  );
}
