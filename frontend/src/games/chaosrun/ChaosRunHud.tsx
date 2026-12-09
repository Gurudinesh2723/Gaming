/** ProxPlay Knockdown Dash broadcast HUD: round strip with the "through" counter, leaderboard tower, round cards, countdown, banners. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { CRF, CRG, CRP, CST, FLAG, ROUND_BLURB, ROUND_HEX, coursesOf, crField, crGlobal, runnerColors } from './frames';

interface Banner { key: string; text: string; sub?: string; color: string }

function Chip({ color, dim }: { color: string; dim?: boolean }) {
  return <span className="block w-2.5 h-2.5 shrink-0" style={{ background: color, opacity: dim ? 0.35 : 1, clipPath: 'polygon(30% 0, 100% 0, 70% 100%, 0 100%)' }} aria-hidden />;
}

export function ChaosRunHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const colors = useMemo(() => runnerColors(source), [source]);
  const { plan, courses } = useMemo(() => coursesOf(source), [source]);
  const f = tick.frame;
  const ok = f.length >= n * 8 + 8;
  const round = ok ? Math.round(crGlobal(f, n, CRG.Round)) : 0;
  const phase = ok ? crGlobal(f, n, CRG.Phase) : CRP.Intro;
  const pt = ok ? crGlobal(f, n, CRG.PhaseTime) : 0;
  const quota = ok ? crGlobal(f, n, CRG.Quota) : plan[0]?.quota ?? 1;
  const through = ok ? crGlobal(f, n, CRG.Qualified) : 0;
  const arenaR = ok ? crGlobal(f, n, CRG.ArenaR) : 0;
  const course = courses[round] ?? courses[0];
  const rp = plan[round] ?? plan[0];
  const isFinal = course?.type === 'final';
  const hex = ROUND_HEX[course?.type ?? 'hammer'];
  const evs = source.eventsUntilNow();

  // knocked out this match (slot → round) from events
  const outRound = useMemo(() => {
    const m = new Map<number, number>();
    for (const e of evs) if (e.type === 'knockout') m.set(e.slot as number, e.round as number);
    return m;
  }, [evs.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // tower order: qualified in order, then racers by progress, then out runners by round (latest first)
  const rows = useMemo(() => {
    if (!ok) return parts.map((_, i) => ({ i, state: CST.Idle, order: 0, z: 0, out: false, flags: 0 }));
    const rs = parts.map((_, i) => ({ i, state: crField(f, i, CRF.State), order: crField(f, i, CRF.Order), z: crField(f, i, CRF.Z), out: outRound.has(i) || crField(f, i, CRF.State) === CST.Spectate || (crField(f, i, CRF.Flags) & FLAG.Out) > 0, flags: crField(f, i, CRF.Flags) }));
    const key = (r: (typeof rs)[number]) => (r.out ? 2e6 - (outRound.get(r.i) ?? -1) * 1000 : r.order > 0 && !isFinal ? r.order : 1000 - (isFinal ? -Math.hypot(crField(f, r.i, CRF.X), r.z) : r.z));
    return rs.sort((a, b) => key(a) - key(b) || a.i - b.i);
  }, [tick.n, ok, isFinal, outRound]); // eslint-disable-line react-hooks/exhaustive-deps

  // banners from fresh events
  const [banner, setBanner] = useState<Banner | null>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (evs.length < seen.current) seen.current = 0;
    for (let k = seen.current; k < evs.length; k++) {
      const e = evs[k];
      if (tick.t - e.t > 1.5) continue;
      const nm = (s: unknown) => cleanName(parts[s as number]?.name ?? '');
      if (e.type === 'qualify' && e.last && e.reason === 'finish') setBanner({ key: `q${e.t}`, text: 'Last spot taken', sub: nm(e.slot), color: '#F5C542' });
      else if (e.type === 'fall' && e.cause !== 'edge') setBanner({ key: `f${e.t}${e.slot}`, text: e.cause === 'push' ? 'Shoved off' : e.cause === 'sweeper' ? 'Swept off' : 'Knocked off', sub: nm(e.slot), color: '#FF632D' });
      else if (e.type === 'fall' && e.final) setBanner({ key: `f${e.t}${e.slot}`, text: 'Off the core', sub: nm(e.slot), color: '#FF632D' });
      else if (e.type === 'ring') setBanner({ key: `r${e.t}`, text: 'Ring drop', color: '#FF4FD8' });
      else if (e.type === 'block') setBanner({ key: `b${e.t}${e.slot}`, text: 'Shield save', sub: nm(e.slot), color: '#4AE3FF' });
    }
    seen.current = evs.length;
  }, [evs.length, evs, tick.t, parts]);
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 1700); return () => clearTimeout(id); }, [banner]);

  // through counter: the qualified runners in order (current round)
  const qualifiedSlots = useMemo(() => rows.filter((r) => r.order > 0 && !r.out).sort((a, b) => a.order - b.order).map((r) => r.i), [rows]);
  const lastRoundOut = phase === CRP.Results ? [...outRound.entries()].filter(([, r]) => r === round).map(([s]) => s) : [];
  const winner = phase === CRP.Ended ? (evs.find((e) => e.type === 'winner')?.slot as number | undefined) : undefined;
  const survivors = isFinal ? rows.filter((r) => !r.out).length : 0;
  const ring = isFinal && course?.final ? (() => {
    const go = evs.find((e) => e.type === 'go' && e.round === round)?.t;
    if (go == null) return null;
    const nr = course.final.rings.find((r) => tick.t < go + r.at);
    return nr ? Math.max(0, go + nr.at - tick.t) : null;
  })() : null;
  const towerRows = small ? rows.slice(0, 8) : rows;

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <style>{'@keyframes crFade{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}'}</style>
      {/* round strip + through counter */}
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="KNOCKDOWN DASH" sub={
          <div className="mt-1 flex flex-col items-center gap-1">
            <div className="flex items-center gap-2.5 bg-[var(--px-ink)]/85 px-3 py-1" style={{ borderBottom: `2px solid ${hex}` }}>
              <span className="text-[10px] font-bold tracking-[0.22em] text-[var(--px-muted)] whitespace-nowrap">{small ? `R${round + 1}/${plan.length}` : `ROUND ${round + 1}/${plan.length}`}</span>
              <span className="text-[11px] sm:text-[12px] font-black italic tracking-[0.12em] uppercase whitespace-nowrap" style={{ color: hex }}>{small && isFinal ? 'Final' : course?.label ?? ''}</span>
              {!small && <StatusPill status={status} />}
            </div>
            {!isFinal ? (
              <div className="flex items-center gap-2 bg-[var(--px-ink)]/85 px-2.5 py-1">
                <div className="flex gap-[3px]" aria-hidden>
                  {Array.from({ length: Math.max(1, quota) }, (_, k) => {
                    const s = qualifiedSlots[k];
                    return <span key={k} className="block h-[10px]" style={{ width: small ? 6 : 9, transform: 'skewX(-20deg)', background: s != null ? colors[s] : '#1a1f2a', boxShadow: s != null ? `0 0 8px ${colors[s]}88` : undefined }} />;
                  })}
                </div>
                <span className="font-num text-[15px] font-semibold tabular-nums text-white leading-none" aria-label={`${through} of ${quota} through`}>{through}<span className="text-[var(--px-muted)] text-[12px]">/{quota}</span></span>
                <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">THROUGH</span>
              </div>
            ) : (
              <div className="flex items-center gap-3 bg-[var(--px-ink)]/85 px-3 py-1">
                <span className="font-num text-[15px] font-semibold tabular-nums text-white leading-none">{survivors}</span>
                <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">ON THE CORE</span>
                {arenaR > 0 && <span className="text-[9px] tracking-[0.18em] text-[var(--px-muted)]">R {arenaR.toFixed(0)} m</span>}
                {ring != null && ring < 6 && phase === CRP.Final && <span className="text-[10px] font-bold tracking-[0.18em] text-[#FF4FD8] animate-pulse">RING DROP {Math.ceil(ring)}</span>}
              </div>
            )}
          </div>
        } />
      </div>

      {/* leaderboard tower */}
      <div className={`absolute left-2 sm:left-3 ${small ? 'top-[124px] w-[132px]' : 'top-3 w-[218px]'} flex flex-col`}>
        <div className="flex items-center justify-between bg-[var(--px-ink)]/90 px-2 py-1" style={{ borderTop: `2px solid ${hex}` }}>
          <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">{isFinal ? 'SURVIVORS' : 'RUNNERS'}</span>
          {!small && <span className="text-[9px] tracking-[0.16em] text-[var(--px-muted)]">{rp ? `${rp.entrants} IN · ${rp.quota} ${isFinal ? 'WINS' : 'GO ON'}` : ''}</span>}
        </div>
        {towerRows.map((r, k) => {
          const c = courses[round];
          const prog = c && c.length ? Math.max(0, Math.min(1, r.z / c.length)) : 0;
          const tag = r.out ? 'OUT' : isFinal ? (r.state === CST.Fall ? 'FALLING' : '') : r.order > 0 ? 'THROUGH' : r.state === CST.Respawn || (r.flags & FLAG.Respawn) ? 'RESPAWN' : r.state === CST.Fall ? 'FALLING' : r.state === CST.Zapped ? 'ZAPPED' : '';
          const tagColor = tag === 'THROUGH' ? '#3dffb0' : tag === 'OUT' ? '#FF4A5A' : tag === 'ZAPPED' ? '#21E6FF' : '#FF9A3D';
          return (
            <button key={r.i} type="button" onClick={() => onSelect(r.i)} aria-pressed={follow === r.i}
              className={`pointer-events-auto flex items-center gap-1.5 bg-[var(--px-ink)]/78 hover:bg-[#121722]/90 px-2 ${small ? 'py-[2px]' : 'py-[3px]'} text-left transition-opacity ${r.out ? 'opacity-45' : ''} ${follow === r.i ? 'ring-1 ring-inset ring-white/70' : ''}`}>
              <span className="font-num text-[10px] tabular-nums text-[var(--px-muted)] w-4 text-right">{k + 1}</span>
              <Chip color={colors[r.i]} dim={r.out} />
              <span className={`flex-1 min-w-0 truncate ${small ? 'text-[10px]' : 'text-[11.5px]'} font-semibold text-[var(--px-text)]`}>{cleanName(parts[r.i]?.name ?? '')}</span>
              {tag ? <span className="text-[8px] font-bold tracking-[0.14em]" style={{ color: tagColor }}>{tag}</span>
                : !small && !isFinal && phase === CRP.Race ? <span className="block w-10 h-[3px] bg-[var(--px-surface-2)]"><span className="block h-full" style={{ width: `${prog * 100}%`, background: colors[r.i] }} /></span> : null}
            </button>
          );
        })}
      </div>

      {/* round intro card */}
      {phase === CRP.Intro && course && (
        <div key={`intro${round}`} className="absolute left-1/2 top-[30%] -translate-x-1/2 w-[min(560px,88vw)]">
          <div className="animate-[crFade_0.45s_ease-out] bg-[var(--px-ink)]/88 backdrop-blur-sm px-5 py-4" style={{ borderLeft: `4px solid ${hex}`, clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 16px), calc(100% - 16px) 100%, 0 100%)' }}>
            <div className="text-[10px] font-bold tracking-[0.3em] text-[var(--px-muted)]">{isFinal ? 'THE FINAL' : `ROUND ${round + 1} OF ${plan.length}`}</div>
            <div className="mt-1 font-display font-black italic uppercase text-3xl sm:text-5xl leading-none" style={{ color: hex, textShadow: `0 0 28px ${hex}66` }}>{course.label}</div>
            <div className="mt-2 text-[12px] sm:text-[13px] text-[var(--px-text-2)]">{ROUND_BLURB[course.type]}</div>
            <div className="mt-3 flex items-center gap-3 text-[11px] tracking-[0.16em] uppercase">
              <span className="text-white font-semibold">{rp?.entrants} runners</span>
              <span className="text-[var(--px-muted)]">{isFinal ? 'last robot standing' : `${rp?.quota} go through`}</span>
              {!isFinal && course.length > 0 && <span className="text-[var(--px-muted)]">{Math.round(course.length)} m</span>}
            </div>
          </div>
        </div>
      )}

      {/* countdown */}
      {(phase === CRP.Countdown || ((phase === CRP.Race || phase === CRP.Final) && pt < 0.8)) && (
        <div className="absolute left-1/2 top-[34%] -translate-x-1/2 -translate-y-1/2">
          <div key={phase === CRP.Countdown ? Math.ceil(3 - pt) : 'go'} className="font-display font-black italic text-7xl sm:text-9xl leading-none animate-[crFade_0.25s_ease-out]"
            style={{ color: phase === CRP.Countdown ? '#F5F7FA' : hex, textShadow: `0 0 40px ${hex}aa` }}>
            {phase === CRP.Countdown ? Math.max(1, Math.ceil(3 - pt)) : 'GO'}
          </div>
        </div>
      )}

      {/* results card */}
      {phase === CRP.Results && (
        <div className="absolute left-1/2 top-[26%] -translate-x-1/2 w-[min(520px,88vw)]">
          <div className="bg-[var(--px-ink)]/88 backdrop-blur-sm px-5 py-3" style={{ borderTop: `3px solid ${hex}` }}>
            <div className="flex items-baseline justify-between">
              <span className="font-display font-black italic uppercase text-2xl sm:text-3xl text-white">Round complete</span>
              <span className="text-[11px] tracking-[0.18em] text-[var(--px-text-2)]"><span className="text-[#3dffb0] font-bold">{through}</span> THROUGH · <span className="text-[#FF4A5A] font-bold">{lastRoundOut.length}</span> OUT</span>
            </div>
            {lastRoundOut.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                {lastRoundOut.map((s) => (
                  <span key={s} className="flex items-center gap-1.5 text-[11px] text-[var(--px-text-2)] line-through decoration-[#FF4A5A]/70"><Chip color={colors[s]} dim />{cleanName(parts[s]?.name ?? '')}</span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* winner card */}
      {phase === CRP.Ended && winner != null && (
        <div className="absolute left-1/2 bottom-[150px] sm:bottom-[170px] -translate-x-1/2 text-center w-[min(560px,90vw)] bg-gradient-to-b from-transparent via-[var(--px-ink)]/80 to-[var(--px-ink)]/80 px-4 pt-6 pb-3">
          <div className="text-[11px] font-bold tracking-[0.34em] text-[var(--px-text-2)]">LAST ROBOT STANDING</div>
          <div className="mt-1 font-display font-black italic uppercase text-4xl sm:text-6xl leading-none truncate" style={{ color: colors[winner], textShadow: `0 0 36px ${colors[winner]}aa` }}>{cleanName(parts[winner]?.name ?? '')}</div>
          <div className="mt-2 text-[12px] tracking-[0.2em] text-[var(--px-text-2)] uppercase">Champion of {n} runners</div>
        </div>
      )}

      {banner && phase !== CRP.Intro && (
        <div key={banner.key} className="absolute left-1/2 bottom-[150px] sm:bottom-[168px] -translate-x-1/2 text-center whitespace-nowrap">
          <div className="font-display font-black italic uppercase text-2xl sm:text-4xl tracking-wide" style={{ color: banner.color, textShadow: `0 0 22px ${banner.color}aa` }}>{banner.text}</div>
          {banner.sub && <div className="text-[12px] sm:text-[13px] font-semibold text-white/90">{banner.sub}</div>}
        </div>
      )}
    </div>
  );
}

export default ChaosRunHud;
