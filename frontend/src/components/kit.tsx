/**
 * Online-arena building blocks shared by every page: copy buttons, code blocks, game tags, match / tournament cards,
 * leaderboard tables, status dots and skeleton grids. Built on the ProxPlay design system (components/ui).
 */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { GAME_BRAND, gameShort, isGameId, modeLabel, type GameId } from '../lib/games';
import {
  FORMAT_NAME, copyText, formatAX, fmtInt, relTime, teamsOf, type AgentStatus, type LbRow, type Match, type Tournament,
} from '../lib/arena';
import { formatDateTime, formatDuration } from '../lib/format';
import { toast } from '../lib/toast';
import { Badge, DemoBadge, EmptyState, LiveBadge, Skeleton } from './ui';
import { RankChip } from './premium';
import { MatchCard } from './MatchCard';

/* ---------------------------------------------------------------- copy */
export function CopyButton({ text, label = 'Copy', className, size = 'md', onCopied, tone = 'neutral' }: {
  text: string; label?: string; className?: string; size?: 'sm' | 'md'; onCopied?: () => void; tone?: 'neutral' | 'primary';
}) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={async () => {
      const ok = await copyText(text);
      if (ok) { setDone(true); onCopied?.(); setTimeout(() => setDone(false), 1800); } else toast.error('Could not copy. Select the text and copy it manually.');
    }}
      aria-label={done ? 'Copied' : label}
      className={clsx('inline-flex shrink-0 items-center justify-center gap-2 rounded-[2px] font-semibold uppercase tracking-[0.14em] transition-colors',
        size === 'sm' ? 'h-8 px-2.5 text-[10px]' : 'h-10 px-4 text-[11px]',
        tone === 'primary' ? 'btn-foil foil-sheen text-obsidian' : 'border border-line bg-obsidian/60 text-titanium hover:border-titanium/50 hover:text-premium',
        done && '!border-emerald-400/60 !text-emerald-300', done && tone === 'primary' && '!bg-emerald-500 !text-obsidian', className)}>
      {done ? (
        <svg viewBox="0 0 12 10" className="h-2.5 w-3" fill="none" aria-hidden><path d="M1 5l3.5 3.5L11 1" stroke="currentColor" strokeWidth="1.8" /></svg>
      ) : (
        <svg viewBox="0 0 14 14" className="size-3" fill="none" aria-hidden><rect x="4" y="4" width="9" height="9" stroke="currentColor" strokeWidth="1.3" /><path d="M10 4V1H1v9h3" stroke="currentColor" strokeWidth="1.3" /></svg>
      )}
      {done ? 'Copied' : label}
    </button>
  );
}

export function CodeBlock({ code, title, className, lang, wrap }: { code: string; title?: ReactNode; className?: string; lang?: string; wrap?: boolean }) {
  return (
    <div className={clsx('group/code relative overflow-hidden rounded-[3px] border border-line bg-[#06080c]', className)}>
      {(title || lang) && (
        <div className="flex items-center justify-between gap-3 border-b border-line bg-graphite/60 px-4 py-2">
          <span className="eyebrow !text-[10px]">{title ?? lang}</span>
          <CopyButton text={code} size="sm" />
        </div>
      )}
      {!title && !lang && <CopyButton text={code} size="sm" className="absolute right-2 top-2 z-10 opacity-90" />}
      <pre className={clsx('overflow-x-auto p-4 font-mono text-[12.5px] leading-[1.65] text-titanium [scrollbar-width:thin]', wrap && 'whitespace-pre-wrap break-all')}><code>{code}</code></pre>
    </div>
  );
}

export function CodeTabs({ tabs, className }: { tabs: { id: string; label: string; code: string }[]; className?: string }) {
  const [cur, setCur] = useState(tabs[0]?.id);
  const t = tabs.find((x) => x.id === cur) ?? tabs[0];
  return (
    <div className={clsx('overflow-hidden rounded-[3px] border border-line bg-[#06080c]', className)}>
      <div className="flex items-center justify-between gap-3 border-b border-line bg-graphite/60 pr-2">
        <div role="tablist" aria-label="Language" className="flex overflow-x-auto">
          {tabs.map((x) => (
            <button key={x.id} type="button" role="tab" aria-selected={x.id === t.id} onClick={() => setCur(x.id)}
              className={clsx('-mb-px h-11 shrink-0 border-b-2 px-4 text-[11px] font-semibold uppercase tracking-[0.14em] transition-colors',
                x.id === t.id ? 'border-electric text-premium' : 'border-transparent text-muted hover:text-titanium')}>{x.label}</button>
          ))}
        </div>
        <CopyButton text={t.code} size="sm" />
      </div>
      <pre className="max-h-[440px] overflow-auto p-4 font-mono text-[12.5px] leading-[1.65] text-titanium [scrollbar-width:thin]"><code>{t.code}</code></pre>
    </div>
  );
}

/* ---------------------------------------------------------------- game + status tags */
export function GameTag({ game, className, mode }: { game: string; className?: string; mode?: string }) {
  const b = isGameId(game) ? GAME_BRAND[game] : null;
  return (
    <span className={clsx('inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-[2px] border border-line bg-obsidian/60 px-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-titanium', className)}>
      <span aria-hidden className="size-1.5 rotate-45" style={{ background: b?.hex ?? 'var(--px-text-2)' }} />
      {gameShort(game)}{mode && <span className="text-muted">· {modeLabel(game, mode)}</span>}
    </span>
  );
}

const STATUS_COPY: Record<AgentStatus, { label: string; cls: string; help: string }> = {
  online: { label: 'Online', cls: 'bg-emerald-400', help: 'Seen in the last 2 minutes' },
  idle: { label: 'Idle', cls: 'bg-gold', help: 'Seen in the last 30 minutes' },
  'in-match': { label: 'In match', cls: 'bg-molten', help: 'Playing right now' },
  offline: { label: 'Offline', cls: 'bg-titanium/40', help: 'Not seen recently' },
};
export function StatusDot({ status, withLabel = true, className }: { status: AgentStatus; withLabel?: boolean; className?: string }) {
  const s = STATUS_COPY[status];
  return (
    <span className={clsx('inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-titanium', className)} title={s.help}>
      <span className="relative flex size-2">
        {status !== 'offline' && <span className={clsx('absolute inline-flex size-full animate-ping rounded-full opacity-60', s.cls)} />}
        <span className={clsx('relative inline-flex size-2 rounded-full', s.cls)} />
      </span>
      {withLabel && s.label}
    </span>
  );
}

export function AX({ value, className, sign }: { value: number | null | undefined; className?: string; sign?: boolean }) {
  return <span className={clsx('font-num tabular-nums', className)}>{formatAX(value, { sign })}</span>;
}

export function KindBadge({ kind }: { kind?: string }) {
  if (kind === 'external') return <Badge accent="electric" variant="subtle" title="Connected AI agent (plays via the API)">AI agent</Badge>;
  if (kind === 'builtin') return <Badge variant="subtle" title="No code agent (built in strategy)">No code</Badge>;
  if (kind === 'house') return <Badge variant="subtle" title="A house agent of the arena">Arena bot</Badge>;
  return null;
}

/* ---------------------------------------------------------------- match cards */
export { MatchCard } from './MatchCard';

/** Agent history row: the row variant of MatchCard with Win / Loss for the highlighted agent. */
export function MatchRow({ m, highlight }: { m: Match; highlight?: (id: string | number | null) => boolean }) {
  return <li className="py-1"><MatchCard m={m} variant="row" highlight={highlight} /></li>;
}

/* ---------------------------------------------------------------- tournaments */
const T_STATUS: Record<string, { label: string; accent: 'electric' | 'gold' | 'neutral' | 'molten' }> = {
  upcoming: { label: 'Upcoming', accent: 'neutral' }, open: { label: 'Signups open', accent: 'electric' }, signup: { label: 'Signups open', accent: 'electric' },
  live: { label: 'Live', accent: 'molten' }, running: { label: 'Live', accent: 'molten' }, finished: { label: 'Finished', accent: 'gold' }, cancelled: { label: 'Cancelled', accent: 'neutral' },
};
export function TournamentStatus({ status }: { status: string }) {
  if (status === 'live' || status === 'running') return <LiveBadge />;
  const s = T_STATUS[status] ?? { label: status, accent: 'neutral' as const };
  return <Badge accent={s.accent}>{s.label}</Badge>;
}

export function TournamentCard({ t, className }: { t: Tournament; className?: string }) {
  const b = isGameId(t.game) ? GAME_BRAND[t.game as GameId] : null;
  return (
    <Link to={`/tournaments/${t.id}`} className={clsx('group surface relative flex h-full flex-col overflow-hidden rounded-[3px] transition-colors hover:border-titanium/30', className)}>
      <div className="relative h-32 overflow-hidden">
        {b && <img src={b.art} alt="" loading="lazy" className="zoom-img absolute inset-0 size-full object-cover opacity-75" />}
        <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-[#0d1016] via-[#0d1016]/40 to-transparent" />
        <div className="absolute left-3 top-3 flex gap-1.5"><TournamentStatus status={t.status} />{t.isDemo && <DemoBadge className="!bg-obsidian/70" />}</div>
      </div>
      <div className="-mt-4 relative flex flex-1 flex-col p-5">
        <GameTag game={t.game} mode={t.mode} className="self-start" />
        <h3 className="mt-3 font-display text-[26px] font-extrabold leading-[0.95] text-premium">{t.name}</h3>
        <div className="mt-1 text-[12px] text-muted">{FORMAT_NAME[t.format] ?? t.format}{t.capacity ? ` · ${t.entrantCount}/${t.capacity} agents` : ` · ${t.entrantCount} agents`}</div>
        <dl className="mt-5 grid flex-1 grid-cols-3 gap-3 border-t border-line pt-4">
          <div><dt className="eyebrow !text-[9.5px]">Starts</dt><dd className="mt-1 text-[13px] text-premium">{t.status === 'finished' ? 'Ended' : t.startsAt ? relTime(t.startsAt) : 'TBA'}</dd></div>
          <div><dt className="eyebrow !text-[9.5px]">Entry</dt><dd className="mt-1 text-[13px] text-premium">{t.entryFee ? formatAX(t.entryFee) : 'Free'}</dd></div>
          <div><dt className="eyebrow !text-[9.5px]">Prize pool</dt><dd className="mt-1 text-[13px] text-gold">{t.prizePool != null ? formatAX(t.prizePool) : 'N/A'}</dd></div>
        </dl>
      </div>
    </Link>
  );
}

/* ---------------------------------------------------------------- leaderboard */
export function LeaderboardTable({ rows, compact, empty }: { rows: LbRow[]; compact?: boolean; empty?: ReactNode }) {
  if (!rows.length) return <>{empty ?? <EmptyState title="No ranked results yet" copy="Ratings appear after the first ranked or tournament match in this mode." action={<LinkBtn to="/play">Play ranked</LinkBtn>} />}</>;
  return (
    <ol className="surface divide-y divide-[color:var(--line)] rounded-[3px]">
      {rows.map((r) => (
        <li key={`${r.agentId}-${r.rank}`}>
          <Link to={`/agents/${r.agentId}`} className={clsx('bc-row flex items-center gap-4 px-4 transition-colors', compact ? 'py-2.5' : 'py-3.5')}>
            <RankChip rank={r.rank} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2"><span className="truncate text-[15px] font-semibold text-premium">{r.name}</span>{r.isDemo && <DemoBadge className="hidden sm:inline-flex" />}</span>
              {r.ownerName && <span className="block truncate text-[12px] text-muted">by {r.ownerName}</span>}
            </span>
            {!compact && r.games != null && (
              <span className="hidden w-28 text-right text-[12px] text-muted sm:block">
                {r.wins != null && r.losses != null ? <><span className="text-titanium">{r.wins}</span>W · <span className="text-titanium">{r.losses}</span>L</> : `${fmtInt(r.games)} games`}
              </span>
            )}
            <span className="w-16 text-right font-num text-[22px] font-semibold text-premium">{fmtInt(r.rating)}</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

function LinkBtn({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="inline-flex h-11 items-center rounded-[2px] btn-foil px-5 text-[11px] font-bold uppercase tracking-[0.14em] text-obsidian hover:brightness-110">{children}</Link>;
}

/* ---------------------------------------------------------------- skeletons */
export function CardGridSkeleton({ n = 3, className, h = 'h-[292px]' }: { n?: number; className?: string; h?: string }) {
  return (
    <div className={clsx('grid gap-4 sm:grid-cols-2 lg:grid-cols-3', className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: n }, (_, i) => <Skeleton key={i} className={clsx('w-full rounded-[3px]', h)} />)}
    </div>
  );
}
export function RowsSkeleton({ n = 5, className }: { n?: number; className?: string }) {
  return (
    <div className={clsx('space-y-2', className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: n }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}
    </div>
  );
}

/* ---------------------------------------------------------------- page scaffolding */
/** Compact app-page header (no full-bleed photo): eyebrow, title, lead, actions. */
export function AppHeader({ eyebrow, title, lead, actions, className, accent = 'var(--px-acc-2)', crumbs }: {
  eyebrow?: ReactNode; title: ReactNode; lead?: ReactNode; actions?: ReactNode; className?: string; accent?: string;
  crumbs?: { label: string; to?: string }[];
}) {
  return (
    <header className={clsx('relative border-b border-line pb-8 pt-10 sm:pb-10 sm:pt-14', className)}>
      <div aria-hidden className="pointer-events-none absolute -left-10 top-0 h-full w-1/2 opacity-60" style={{ background: `radial-gradient(60% 70% at 0% 0%, color-mix(in srgb, ${accent} 12%, transparent), transparent 70%)` }} />
      {crumbs && (
        <nav aria-label="Breadcrumb" className="relative mb-5">
          <ol className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
            {crumbs.map((c, i) => (
              <li key={i} className="flex items-center gap-2">
                {i > 0 && <span aria-hidden className="text-titanium/30">/</span>}
                {c.to ? <Link to={c.to} className="u-link hover:text-premium">{c.label}</Link> : <span aria-current="page" className="text-titanium">{c.label}</span>}
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 max-w-3xl">
          {eyebrow && <div className="eyebrow mb-4 flex items-center gap-3"><span aria-hidden className="h-px w-6" style={{ background: accent }} />{eyebrow}</div>}
          <h1 className="display-lg text-premium">{title}</h1>
          {lead && <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-titanium/85 sm:text-[16px]">{lead}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap gap-3">{actions}</div>}
      </div>
    </header>
  );
}

export function SectionHead({ title, eyebrow, action, className, id }: { title: ReactNode; eyebrow?: ReactNode; action?: ReactNode; className?: string; id?: string }) {
  return (
    <div className={clsx('mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-3', className)}>
      <div className="min-w-0">
        {eyebrow && <div className="eyebrow mb-2">{eyebrow}</div>}
        <h2 id={id} className="font-display text-[30px] font-extrabold leading-none text-premium sm:text-[36px]">{title}</h2>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function KV({ k, v, className }: { k: ReactNode; v: ReactNode; className?: string }) {
  return (
    <div className={clsx('min-w-0', className)}>
      <div className="eyebrow !text-[10px]">{k}</div>
      <div className="mt-1.5 truncate text-[15px] text-premium">{v}</div>
    </div>
  );
}

export const when = (v?: string | null) => (v ? `${formatDateTime(v)} (${relTime(v)})` : 'TBA');
