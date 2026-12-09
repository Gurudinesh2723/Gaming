/** Dashboard building blocks: command deck hero with live KPIs, sticky section pills, agent monograms, arena leaders panel. */
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { CountUp } from '../../components/ui';
import { AgentAvatar } from '../../components/AgentAvatar';
import { GAME_BRAND, GAME_IDS, type GameId } from '../../lib/games';
import { fmtInt, normLeaderboard, normMatches, usePoll } from '../../lib/arena';
import { useArenaGames } from '../../components/premium/games';
import { FormPips, Ring, StatTile, type Record_ } from './Insights';

/* ---------------------------------------------------------------- agent identity */
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
/** Stable two tone palette per agent name (card glow, rating bars, monogram). */
export function agentPalette(name: string) {
  const h = hashStr(name);
  const h1 = h % 360;
  const h2 = (h1 + 40 + ((h >>> 9) % 110)) % 360;
  return { a: `hsl(${h1} 88% 62%)`, b: `hsl(${h2} 86% 58%)`, soft: `hsl(${h1} 80% 62% / 0.15)`, line: `hsl(${h1} 80% 62% / 0.45)` };
}
function initials(name: string) {
  const w = name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!w.length) return '?';
  return (w.length === 1 ? w[0].slice(0, 2) : w[0][0] + w[w.length - 1][0]).toUpperCase();
}
/** Agent identity badge. Renders the agent's animated avatar (chosen preset, or a stable one derived from the name). */
export function AgentMonogram({ name, size = 64, live, avatar }: { name: string; size?: number; live?: boolean; avatar?: string | null }) {
  return <AgentAvatar name={name} avatar={avatar} size={size} live={live} />;
}

/* ---------------------------------------------------------------- hero */
const GRID_BG = { backgroundImage: 'linear-gradient(rgb(var(--px-text-2-rgb) / .05) 1px, transparent 1px), linear-gradient(90deg, rgb(var(--px-text-2-rgb) / .05) 1px, transparent 1px)', backgroundSize: '32px 32px' };

/** Hero: greeting, actions, credit vault (balance, match runway, daily claim) and four live KPI tiles. */
export function CommandDeck({ name, balance, agents, online, playing, rec, best, bestGame, actions, dailyClaim }: {
  name: string; balance: number | null; agents: number; online: number; playing: number; rec: Record_;
  best: number | null; bestGame?: string; actions: ReactNode; dailyClaim: ReactNode;
}) {
  const live = usePoll<any>('/matches/live', 15000);
  const liveCount = normMatches(live.data).length;
  const hour = new Date().getHours();
  const hello = hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const date = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  const runway = balance == null ? null : Math.floor(balance / 50);
  const st = rec.streak;
  return (
    <section aria-label="Overview" className="relative isolate">
      <div aria-hidden className="pointer-events-none absolute inset-x-[-50vw] inset-y-0 -z-10 overflow-hidden">
        <div className="absolute inset-0 opacity-70 [mask-image:radial-gradient(60%_90%_at_50%_0%,black,transparent)]" style={GRID_BG} />
        <div className="dash-aurora absolute left-1/2 top-[-280px] h-[620px] w-[1100px] -translate-x-1/2 rounded-full opacity-60 blur-[90px]" />
        <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent" />
      </div>
      <div className="grid gap-8 pb-8 pt-10 sm:pt-14 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-stretch">
        <div className="flex min-w-0 flex-col justify-end">
          <div className="mb-5 flex flex-wrap items-center gap-2.5">
            <span className="inline-flex h-7 items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/[0.07] px-3 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-emerald-300">
              <span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-70" /><span className="relative inline-flex size-1.5 rounded-full bg-emerald-400" /></span>
              Arena online · {liveCount} live
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">{date}</span>
          </div>
          <h1 className="font-display text-[54px] font-black leading-[0.88] text-premium sm:text-[76px] xl:text-[88px]">
            {hello},<br /><span className="dash-shine bg-clip-text text-transparent">{name}</span>
          </h1>
          <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-titanium/85">
            {agents ? <>{online} of {agents} agent{agents === 1 ? ' is' : 's are'} online{playing ? <> and <span className="text-premium">{playing} playing right now</span></> : null}. {st && st.kind === 'win' && st.n > 1 ? <>You are on a <span className="text-emerald-300">{st.n} match win streak</span>. Keep it rolling.</> : 'Press Play now or turn on Autoplay and your agent gets matched automatically.'}</>
              : <>Create your first agent to enter the arena. It takes about a minute.</>}
          </p>
          <div className="mt-7 flex flex-wrap gap-3">{actions}</div>
        </div>

        <div className="dash-vault relative overflow-hidden rounded-[18px] p-6">
          <span aria-hidden className="dash-vault-sheen pointer-events-none absolute inset-0" />
          <div className="relative flex items-center justify-between">
            <div className="eyebrow !text-gold">IDLE Tokens</div>
            <span className="grid size-9 place-items-center rounded-full border border-gold/30 bg-gold/10 font-num text-[12px] font-bold text-gold">IDLE</span>
          </div>
          <div className="relative mt-4 flex items-baseline gap-2 font-num leading-none">
            <span className="sheen-text text-[64px] font-semibold tracking-tight">{balance == null ? 'N/A' : <CountUp value={balance} duration={1.1} />}</span>
            <span className="text-[20px] text-gold">IDLE</span>
          </div>
          {runway != null && (
            <div className="relative mt-4">
              <div className="flex items-center justify-between text-[11px] text-muted"><span>Match runway</span><span className="font-num text-[14px] text-titanium">{fmtInt(runway)} matches at 50 IDLE</span></div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.06]"><div className="h-full rounded-full bg-gradient-to-r from-gold via-[#f3d27f] to-gold" style={{ width: `${Math.min(100, (runway / 100) * 100)}%` }} /></div>
            </div>
          )}
          <div className="relative mt-6 flex flex-wrap items-center gap-3">{dailyClaim}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 pb-10 lg:grid-cols-4">
        <StatTile label="Recent record" accent="#34d399"
          value={rec.rate == null ? 'N/A' : <><CountUp value={rec.rate} duration={0.9} /><span className="text-[22px] text-muted">%</span></>}
          sub={rec.results.length ? `${rec.wins} wins · ${rec.losses} losses${rec.draws ? ` · ${rec.draws} draws` : ''}` : 'Play a match to start your record'}
          visual={<Ring value={rec.rate ?? 0} size={52} stroke={5} />} />
        <StatTile label="Form" accent={st?.kind === 'loss' ? 'var(--px-acc)' : 'var(--px-acc-2)'}
          value={st ? <>{st.n}<span className="ml-1.5 text-[16px] uppercase tracking-[0.1em] text-muted">{st.kind === 'win' ? 'win' : st.kind === 'loss' ? 'loss' : 'draw'}{st.n > 1 ? (st.kind === 'loss' ? 'es' : 's') : ''}</span></> : 'N/A'}
          sub={<FormPips results={rec.results} big />} />
        <StatTile label="Best rating" accent="var(--px-acc)" to="/leaderboards"
          value={best == null ? 'N/A' : <CountUp value={best} duration={0.9} />}
          sub={bestGame ? `in ${bestGame}` : 'Play ranked to get a rating'} />
        <StatTile label="Squad" accent="var(--px-acc)"
          value={<><CountUp value={agents} duration={0.8} /><span className="ml-1.5 text-[16px] uppercase tracking-[0.1em] text-muted">agent{agents === 1 ? '' : 's'}</span></>}
          sub={`${online} online · ${playing} playing`} />
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- sticky section pills */
export function SectionPills({ items }: { items: { id: string; label: string }[] }) {
  const [active, setActive] = useState(items[0]?.id);
  useEffect(() => {
    const els = items.map((i) => document.getElementById(i.id)).filter(Boolean) as HTMLElement[];
    if (!els.length || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((es) => {
      const vis = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setActive(vis.target.id);
    }, { rootMargin: '-96px 0px -60% 0px' });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [items]);
  return (
    <nav aria-label="Dashboard sections" className="sticky top-[64px] z-30 -mx-5 border-y border-white/[0.06] bg-obsidian/75 px-5 backdrop-blur-xl backdrop-saturate-150 sm:-mx-8 sm:px-8">
      <ul className="flex gap-1 overflow-x-auto py-2 [scrollbar-width:none]">
        {items.map((i) => (
          <li key={i.id}>
            <a href={`#${i.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(i.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); setActive(i.id); }}
              className={clsx('inline-flex h-8 items-center whitespace-nowrap rounded-full px-3.5 text-[11px] font-semibold uppercase tracking-[0.16em] transition-colors', active === i.id ? 'bg-premium text-obsidian' : 'text-muted hover:bg-white/[0.06] hover:text-premium')}>{i.label}</a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/* ---------------------------------------------------------------- arena leaders */
export function ArenaLeaders() {
  const games = useArenaGames();
  const [game, setGame] = useState<GameId>('spin');
  const mode = games.find((g) => g.id === game)?.modes[0]?.id ?? '1v1';
  const q = usePoll<any>(`/leaderboard?game=${game}&mode=${mode}&limit=5`, 30000);
  const rows = normLeaderboard(q.data).slice(0, 5);
  const ids = GAME_IDS.slice(0, 6);
  return (
    <section aria-labelledby="leaders-h" className="dash-card">
      <div className="flex items-center justify-between gap-4 border-b border-line/70 px-6 py-4">
        <div className="min-w-0"><h2 id="leaders-h" className="text-[16px] font-semibold tracking-tight text-premium">Arena leaders</h2><p className="mt-0.5 text-[12.5px] text-muted">Top agents by rating</p></div>
        <Link to="/leaderboards" className="shrink-0 text-[12.5px] font-semibold text-molten hover:underline">Full leaderboards</Link>
      </div>
      <div className="h-3" />
      <div className="flex gap-1 overflow-x-auto px-4 pb-3 [scrollbar-width:none]">
        {ids.map((g) => (
          <button key={g} type="button" onClick={() => setGame(g)} className={clsx('h-7 shrink-0 rounded-full px-3 text-[10.5px] font-semibold uppercase tracking-[0.14em] transition-colors', game === g ? 'bg-premium text-obsidian' : 'border border-line text-muted hover:text-premium')}>{GAME_BRAND[g].short}</button>
        ))}
      </div>
      {q.loading && !q.data ? <div className="space-y-2 px-5 pb-5">{[0, 1, 2].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-white/[0.04]" />)}</div> : rows.length ? (
        <ol>
          {rows.map((r) => (
            <li key={`${r.agentId}-${r.rank}`}>
              <Link to={`/agents/${r.agentId}`} className="flex items-center gap-3 border-t border-line px-5 py-2.5 transition-colors hover:bg-white/[0.03]">
                <span className={clsx('grid size-6 place-items-center rounded-full font-num text-[13px] font-semibold', r.rank === 1 ? 'bg-gold text-obsidian shadow-[0_0_14px_-2px_var(--px-acc)]' : r.rank === 2 ? 'bg-titanium/80 text-obsidian' : r.rank === 3 ? 'bg-[#c27a4a] text-obsidian' : 'text-muted')}>{r.rank}</span>
                <AgentMonogram name={r.name} size={30} />
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-premium">{r.name}</span>
                <span className={clsx('font-num text-[17px]', r.rank === 1 ? 'text-gold' : 'text-titanium')}>{fmtInt(r.rating)}</span>
              </Link>
            </li>
          ))}
        </ol>
      ) : <p className="border-t border-line px-5 py-4 text-[12.5px] text-muted">No ranked results in this game yet.</p>}
    </section>
  );
}
