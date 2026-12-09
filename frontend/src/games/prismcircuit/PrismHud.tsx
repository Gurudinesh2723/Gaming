/**
 * ProxPlay Prism Circuit broadcast HUD: stage strip (stage, cut, round, goal), the featured track's standings
 * (each racer's colour tray, its dice when acting, finish open and finish places), mini standings for every track of
 * the stage, an event ticker (collects, prisms, bumps, finish opens, finishes, recolours), the racers on the dice,
 * stage intro cards, stage results with qualifiers highlighted and the champion card with the podium.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameEvent, PrismStageInfo } from '@vortrix/sim';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import {
  COLOUR_HEX, COLOUR_NAME, CYAN, GOLD, KIND_LOOK, MAGENTA, PFL, PG, PP, STAGE_CUT, boardStandings, focusBoard, homeOf, ord, pcHead, pcReady, shortName,
  stageColors, stageCountOf, stagesOf, trayCount, type Standing,
} from './frames';

function Chip({ color, dim }: { color: string; dim?: boolean }) {
  return <span className="block w-2.5 h-2.5 shrink-0" style={{ background: color, opacity: dim ? 0.35 : 1, clipPath: 'polygon(30% 0, 100% 0, 70% 100%, 0 100%)' }} aria-hidden />;
}
function Die({ v, size = 18 }: { v: number; size?: number }) {
  const P: Record<number, [number, number][]> = { 1: [[8, 8]], 2: [[4.5, 4.5], [11.5, 11.5]], 3: [[4, 4], [8, 8], [12, 12]], 4: [[4.5, 4.5], [11.5, 4.5], [4.5, 11.5], [11.5, 11.5]], 5: [[4, 4], [12, 4], [8, 8], [4, 12], [12, 12]], 6: [[4.5, 3.8], [11.5, 3.8], [4.5, 8], [11.5, 8], [4.5, 12.2], [11.5, 12.2]] };
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-label={`move die ${v}`} className="shrink-0">
      <rect x="0.6" y="0.6" width="14.8" height="14.8" rx="3" fill="#0c0d1c" stroke={CYAN} strokeWidth="1" />
      {(P[v] ?? []).map(([x, y], i) => <circle key={i} cx={x} cy={y} r={v === 1 ? 2.2 : 1.5} fill={v === 1 ? MAGENTA : '#F2F6FF'} />)}
    </svg>
  );
}
function ColourDie({ c, size = 18, home }: { c: number; size?: number; home?: boolean }) {
  const col = COLOUR_HEX[c] ?? '#888';
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-label={`colour die ${COLOUR_NAME[c] ?? ''}${home ? ', home colour' : ''}`} className="shrink-0">
      <rect x="0.6" y="0.6" width="14.8" height="14.8" rx="3" fill="#0c0d1c" stroke={home ? GOLD : col} strokeWidth={home ? 1.6 : 1} />
      <path d="M8 2.4L13.6 8L8 13.6L2.4 8Z" fill={col} />
    </svg>
  );
}
/** colour tray: one cell per colour (two stacked halves in the final) */
function Tray({ tray, need, small, home }: { tray: number; need: number; small?: boolean; home?: number }) {
  const w = small ? 6 : 8;
  return (
    <span className="flex items-center gap-[2px]" aria-label={`tray ${COLOUR_NAME.map((nm, c) => `${nm} ${trayCount(tray, c)} of ${need}`).join(', ')}`}>
      {COLOUR_HEX.map((col, c) => {
        const k = trayCount(tray, c);
        return (
          <span key={c} className="flex flex-col gap-[1px]" style={{ outline: home === c ? `1px solid ${GOLD}99` : undefined, outlineOffset: 1 }}>
            {Array.from({ length: need }, (_, j) => {
              const on = k > need - 1 - j;
              return <span key={j} className="block" style={{ width: w, height: need > 1 ? (small ? 3 : 4) : (small ? 6 : 8), background: on ? col : '#1a1d2c', boxShadow: on ? `0 0 5px ${col}` : undefined, transform: 'skewX(-12deg)' }} />;
            })}
          </span>
        );
      })}
    </span>
  );
}

interface Tick { key: string; t: number; who: number; text: string; col: string; other?: number }
function tickerOf(e: GameEvent): Omit<Tick, 'key' | 't'> | null {
  const p = Number(e.player);
  switch (e.type) {
    case 'collect': return { who: p, text: `collects ${COLOUR_NAME[Number(e.colour)]?.toLowerCase() ?? 'a colour'}`, col: COLOUR_HEX[Number(e.colour)] ?? '#fff' };
    case 'prism': return e.filled ? { who: p, text: `prism shard fills ${COLOUR_NAME[Number(e.colour)]?.toLowerCase() ?? ''}`, col: '#F4F8FF' } : null;
    case 'bump': return { who: p, text: e.cross ? 'crossover hit on' : 'bumps', other: ((e.victims as number[]) ?? [])[0], col: e.cross ? '#FFB020' : '#FFFFFF' };
    case 'unlock': return { who: p, text: 'tray full, finish open', col: GOLD };
    case 'finish': return { who: p, text: `crosses the line ${ord(Number(e.order))}`, col: '#FFE08A' };
    case 'overcharge': return { who: p, text: 'Overcharge, an extra roll', col: '#FFB020' };
    case 'boost': return { who: p, text: 'home colour boost', col: CYAN };
    case 'recolour': return { who: -1, text: 'The rings shift their colours', col: '#B88CFF' };
    default: return null;
  }
}

export function PrismHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const f = tick.frame;
  const ok = pcReady(f, n);
  const stages = stagesOf(source);
  const mode = source.modeId;
  const evs = source.eventsUntilNow();
  let si = ok ? pcHead(f, n, PG.Stage) : 0;
  for (let i = evs.length - 1; i >= 0; i--) if (evs[i].type === 'stage') { si = Math.max(si, Number(evs[i].index)); break; }
  const info: PrismStageInfo | undefined = stages[si];
  const frameFresh = ok && pcHead(f, n, PG.Stage) === si;
  const phase = frameFresh ? pcHead(f, n, PG.Phase) : PP.Intro;
  const total = info?.of ?? stageCountOf(mode);
  const last = si === total - 1;
  const look = KIND_LOOK[info?.kind ?? 'oval'];
  const hex = look.hex;
  const colors = useMemo(() => stageColors(source, info), [source, info]);
  const nb = info?.boards.length ?? 1;
  const need = info?.need ?? 1;
  const fb = Math.min(nb - 1, Math.max(0, focusBoard(source)));
  const followBoard = follow != null && info ? info.boards.findIndex((b) => b.includes(follow)) : -1;
  const shownBoard = followBoard >= 0 ? followBoard : fb;
  const rounds = frameFresh ? pcHead(f, n, PG.Round + shownBoard) : 1;
  const rows: Standing[] = useMemo(() => (frameFresh ? boardStandings(f, n, info, shownBoard) : []), [tick.n, shownBoard, info, frameFresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const allRows = useMemo(() => (frameFresh && info ? info.boards.map((_, b) => boardStandings(f, n, info, b)) : []), [tick.n, info, frameFresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const nm = (s: number) => cleanName(parts[s]?.name ?? '');
  const sn = (s: number) => shortName(nm(s));
  const title = mode === 'cup36' || mode === 'cup12' ? (info?.title ?? 'Stage') : mode === '1v1' ? 'Duel' : 'Prism Race';
  const cut = STAGE_CUT[mode]?.[si];
  const goal = !info ? '' : last ? (nb === 1 && (info.boards[0]?.length ?? 2) === 2 ? 'First over the line with a full tray wins' : 'First three home with a full tray take the podium') : `Top ${info.qualifiers} of each track advance`;

  const feed = useMemo(() => {
    const out: Tick[] = [];
    for (let i = evs.length - 1; i >= 0 && out.length < (small ? 2 : 6); i--) {
      const e = evs[i];
      if (tick.t - e.t > 10) break;
      if (nb > 2 && e.board != null && Number(e.board) !== shownBoard && e.type !== 'finish' && e.type !== 'unlock') continue;
      const x = tickerOf(e);
      if (x) out.push({ key: `${e.t}${e.type}${e.player ?? ''}${e.board ?? ''}`, t: e.t, ...x });
    }
    return out;
  }, [evs.length, Math.floor(tick.t * 2), small, shownBoard]); // eslint-disable-line react-hooks/exhaustive-deps

  const [banner, setBanner] = useState<{ key: string; text: string; sub?: string; color: string } | null>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (evs.length < seen.current) seen.current = 0;
    for (let k = seen.current; k < evs.length; k++) {
      const e = evs[k];
      if (tick.t - e.t > 1.5) continue;
      if (e.type === 'finish' && (nb <= 2 || Number(e.board) === fb)) setBanner({ key: `f${e.t}${e.player}`, text: `Finish ${ord(Number(e.order))}`, sub: nm(Number(e.player)), color: colors[Number(e.player)] ?? GOLD });
      else if (e.type === 'recolour') setBanner({ key: `r${e.t}`, text: 'Colour shift', sub: 'Every colour tile moves along the rings', color: '#B88CFF' });
    }
    seen.current = evs.length;
  }, [evs.length, evs, tick.t]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 2000); return () => clearTimeout(id); }, [banner]);

  const results = phase === PP.Results || (phase === PP.Ended && !last);
  const qual = useMemo(() => {
    const q = new Map<number, number>(), out = new Map<number, number>();
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      if (e.type === 'stage' && Number(e.index) <= si) break;
      if (e.type === 'qualify' && Number(e.stage) === si) q.set(Number(e.player), Number(e.board_place));
      if (e.type === 'eliminated' && Number(e.stage) === si) out.set(Number(e.player), Number(e.place));
    }
    return { q, out };
  }, [evs.length, si]); // eslint-disable-line react-hooks/exhaustive-deps

  const winEv = phase === PP.Ended ? evs.find((e) => e.type === 'end') : undefined;
  const placements = (winEv?.placements as number[] | undefined) ?? source.result?.placements;
  const podium = winEv && placements ? [1, 2, 3].map((k) => placements.indexOf(k)).filter((s) => s >= 0) : [];
  const winner = podium[0];

  const acting = frameFresh && (phase === PP.Roll || phase === PP.Move)
    ? Array.from({ length: nb }, (_, b) => ({ b, s: pcHead(f, n, PG.Actor + b), mv: pcHead(f, n, PG.Move + b), c: pcHead(f, n, PG.Colour + b) })).filter((x) => x.s >= 0)
    : [];

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <style>{'@keyframes pcFade{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}'}</style>
      {/* stage strip */}
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="PRISM CIRCUIT" sub={
          <div className="mt-1 flex flex-col items-center gap-1">
            <div className="flex items-center gap-2.5 bg-[#06060f]/85 px-3 py-1" style={{ borderBottom: `2px solid ${hex}` }}>
              <span className="text-[10px] font-bold tracking-[0.22em] text-[var(--px-muted)] whitespace-nowrap">{total > 1 ? `STAGE ${si + 1}/${total}` : mode === '1v1' ? 'DUEL' : 'RACE OF 6'}</span>
              <span className="text-[11px] sm:text-[12px] font-black italic tracking-[0.1em] uppercase whitespace-nowrap" style={{ color: hex }}>{total > 1 ? title : look.short}</span>
              {!small && <span className="text-[11px] font-semibold text-[var(--px-text-2)] whitespace-nowrap">{look.name}</span>}
              {frameFresh && phase !== PP.Intro && <span className="font-num text-[12px] font-semibold tabular-nums text-white whitespace-nowrap">R{Math.max(1, rounds)}<span className="text-[var(--px-muted)]">/{info?.round_cap ?? 22}</span></span>}
              {!small && <StatusPill status={status} />}
            </div>
            {info && phase !== PP.Ended && (
              <div className="bg-[#06060f]/80 px-3 py-0.5 text-[9px] tracking-[0.2em] text-[var(--px-text-2)] uppercase whitespace-nowrap">{cut ? <span className="text-white font-bold mr-2">{cut}</span> : null}{small && cut ? null : goal}</div>
            )}
          </div>
        } />
      </div>

      {/* featured track standings */}
      {info && phase !== PP.Ended && rows.length > 0 && (
        <div className={`absolute left-2 sm:left-3 ${small ? 'top-[118px] w-[190px]' : 'top-3 w-[300px]'} flex flex-col`}>
          <div className="flex items-center justify-between bg-[#06060f]/90 px-2 py-1" style={{ borderTop: `2px solid ${hex}` }}>
            <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">{nb > 1 ? `TRACK ${shownBoard + 1}` : 'THE TRACK'}</span>
            {!small && <span className="text-[9px] tracking-[0.16em] text-[var(--px-muted)]">TRAY{need > 1 ? ' · TWO EACH' : ''}</span>}
          </div>
          {rows.map((r, k) => {
            const fin = (r.flags & PFL.Finished) > 0;
            const open = (r.flags & PFL.Unlocked) > 0 && !fin;
            const isAct = frameFresh && pcHead(f, n, PG.Actor + shownBoard) === r.slot && (phase === PP.Roll || phase === PP.Move);
            const mv = isAct ? pcHead(f, n, PG.Move + shownBoard) : 0, cc = isAct ? pcHead(f, n, PG.Colour + shownBoard) : -1;
            const q = results && qual.q.has(r.slot), out = results && qual.out.has(r.slot);
            const col = colors[r.slot] ?? MAGENTA;
            const home = homeOf(info, r.slot);
            return (
              <button key={r.slot} type="button" onClick={() => onSelect(r.slot)} aria-pressed={follow === r.slot}
                className={`pointer-events-auto relative flex items-center gap-1.5 bg-[#06060f]/78 hover:bg-[#121426]/90 px-2 ${small ? 'py-[2px]' : 'py-[3px]'} text-left ${follow === r.slot ? 'ring-1 ring-inset ring-white/70' : ''} ${out ? 'opacity-50' : ''}`}
                style={isAct ? { boxShadow: `inset 3px 0 0 ${col}` } : q ? { boxShadow: 'inset 3px 0 0 #3dffb0' } : undefined}>
                <span className="font-num text-[10px] tabular-nums text-[var(--px-muted)] w-3.5 text-right">{k + 1}</span>
                <Chip color={col} />
                <span className={`flex-1 min-w-0 truncate ${small ? 'text-[10px]' : 'text-[11.5px]'} font-semibold ${out ? 'line-through decoration-[#FF4A5A]/70 text-white/70' : 'text-[var(--px-text)]'}`}>{small ? sn(r.slot) : nm(r.slot)}</span>
                {isAct && mv > 0 && <><Die v={mv} size={small ? 13 : 16} />{cc >= 0 && <ColourDie c={cc} size={small ? 13 : 16} home={cc === home} />}</>}
                {fin ? <span className="text-[8px] font-black tracking-[0.12em] text-right" style={{ color: GOLD }}>{ord(r.place || 1).toUpperCase()}</span>
                  : <span className="flex items-center gap-1">{open ? <span className="text-[7.5px] font-black tracking-[0.1em]" style={{ color: GOLD }}>OPEN</span> : !small && <span className="font-num text-[9px] tabular-nums text-[var(--px-muted)]">{r.filled}/{6 * need}</span>}<Tray tray={r.tray} need={need} small={small} home={small ? undefined : home} /></span>}
                {!fin && (() => {
                  const lap = info.lap || 32, pct = open ? Math.max(0.04, 1 - r.dist / lap) : r.filled / (6 * need);
                  const bar = open ? GOLD : col;
                  return <span aria-hidden className="absolute left-0 bottom-0 h-[2px] transition-[width] duration-500" style={{ width: `${Math.round(pct * 100)}%`, background: `linear-gradient(90deg, ${bar}55, ${bar})`, boxShadow: `0 0 6px ${bar}` }} />;
                })()}
              </button>
            );
          })}
          {nb > 1 && !small && (
            <div className="mt-1.5 grid gap-1 bg-[#06060f]/80 p-1.5" style={{ gridTemplateColumns: `repeat(${Math.min(6, nb)}, minmax(0, 1fr))` }}>
              {allRows.map((br, b) => (
                <div key={b} className={`flex flex-col gap-[2px] px-1 py-1 ${b === shownBoard ? 'bg-white/10' : ''}`} style={{ outline: b === shownBoard ? `1px solid ${hex}88` : undefined }}>
                  {br.map((x) => {
                    const fin = (x.flags & PFL.Finished) > 0;
                    return (
                      <span key={x.slot} className="flex items-center gap-[2px] h-[5px]">
                        <span className="block w-[5px] h-[5px] rounded-full shrink-0" style={{ background: colors[x.slot], boxShadow: fin ? `0 0 4px ${GOLD}` : undefined }} />
                        <span className="block h-[3px]" style={{ width: `${Math.round((x.filled / (6 * need)) * 100)}%`, background: fin ? GOLD : x.flags & PFL.Unlocked ? '#FFE08A' : colors[x.slot], opacity: 0.85 }} />
                      </span>
                    );
                  })}
                  <span className="text-[8px] font-bold tracking-[0.14em] text-[var(--px-muted)] text-center mt-0.5">{b + 1}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* event ticker */}
      {feed.length > 0 && phase !== PP.Ended && (
        <div className={`absolute right-2 sm:right-3 ${small ? 'bottom-[196px] w-[220px]' : 'top-3 w-[300px]'} flex flex-col gap-1 items-end`}>
          {feed.map((x) => (
            <div key={x.key} className={`flex items-center gap-1.5 bg-[#06060f]/82 px-2 py-1 ${small ? 'text-[9.5px]' : 'text-[11px]'} animate-[pcFade_0.3s_ease-out] max-w-full`} style={{ borderRight: `2px solid ${x.col}` }}>
              {x.who >= 0 && <span className="font-semibold truncate max-w-[110px]" style={{ color: colors[x.who] }}>{sn(x.who)}</span>}
              <span className="text-[#E6EAF0] truncate">{x.text}</span>
              {x.other != null && x.other >= 0 && <span className="font-semibold truncate max-w-[90px]" style={{ color: colors[x.other] }}>{sn(x.other)}</span>}
            </div>
          ))}
        </div>
      )}

      {/* racers on the dice */}
      {acting.length > 0 && !banner && (
        <div className={`absolute left-1/2 -translate-x-1/2 ${small ? 'bottom-[98px]' : 'bottom-[96px]'} flex items-center gap-1 flex-nowrap justify-center max-w-[96vw] overflow-hidden bg-[#06060f]/70 px-1.5 py-1`}>
          {!small && <span className="text-[9px] font-bold tracking-[0.26em] text-[var(--px-muted)] mr-1 whitespace-nowrap">ON THE DICE</span>}
          {acting.slice(0, small ? 2 : 6).map((x) => (
            <span key={x.b} className={`flex items-center gap-1 shrink-0 bg-[#06060f]/85 px-1.5 py-0.5 ${x.b === shownBoard ? 'ring-1 ring-inset ring-white/40' : ''}`} style={{ borderBottom: `2px solid ${colors[x.s]}` }}>
              {nb > 1 && <span className="text-[8px] font-bold text-[var(--px-muted)]">T{x.b + 1}</span>}
              <span className={`${small ? 'text-[10px] max-w-[58px]' : 'text-[10px] max-w-[76px]'} font-semibold text-white truncate`}>{sn(x.s)}</span>
              {x.mv > 0 ? <><Die v={x.mv} size={small ? 12 : 14} />{x.c >= 0 && <ColourDie c={x.c} size={small ? 12 : 14} home={x.c === homeOf(info, x.s)} />}</>
                : <span className="w-4 h-4 animate-spin border-2 border-[#21E6FF]/30 border-t-[#21E6FF] rounded-sm" />}
            </span>
          ))}
        </div>
      )}

      {/* stage intro */}
      {phase === PP.Intro && info && (
        <div key={`intro${si}`} className="absolute left-1/2 top-[28%] -translate-x-1/2 w-[min(600px,90vw)]">
          <div className="animate-[pcFade_0.45s_ease-out] bg-[#06060f]/88 backdrop-blur-sm px-5 py-4" style={{ borderLeft: `4px solid ${hex}`, clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 16px), calc(100% - 16px) 100%, 0 100%)' }}>
            <div className="text-[10px] font-bold tracking-[0.3em] text-[var(--px-muted)] uppercase">{total > 1 ? (last ? 'The Grand Final' : `Stage ${si + 1} of ${total} · ${info.title}`) : mode === '1v1' ? 'Duel' : 'Prism Race'}</div>
            <div className="mt-1 font-display font-black italic uppercase text-3xl sm:text-5xl leading-none" style={{ color: hex, textShadow: `0 0 28px ${hex}66` }}>{look.name}</div>
            <div className="mt-2 text-[12px] sm:text-[13px] text-[var(--px-text-2)]">{look.blurb}</div>
            <div className="mt-2 flex items-center gap-1">{COLOUR_HEX.map((c, k) => <span key={k} className="block w-5 h-2.5" style={{ background: c, boxShadow: `0 0 8px ${c}`, transform: 'skewX(-14deg)' }} />)}<span className="ml-1 block w-5 h-2.5" style={{ background: '#F4F8FF', transform: 'skewX(-14deg)' }} /><span className="ml-1 text-[10px] tracking-[0.14em] text-[var(--px-muted)] uppercase">prism is wild</span></div>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tracking-[0.16em] uppercase">
              <span className="text-white font-semibold">{info.boards.flat().length} agents</span>
              {nb > 1 && <span className="text-white font-semibold">{nb} tracks</span>}
              <span className="text-white font-semibold">{info.lap} tiles a lap</span>
              {need > 1 && <span className="text-white font-semibold">two of each colour</span>}
              <span style={{ color: look.hex2 }}>{goal}</span>
            </div>
          </div>
        </div>
      )}

      {/* stage results */}
      {results && info && !last && (
        <div className="absolute left-1/2 top-[22%] -translate-x-1/2 w-[min(760px,94vw)]">
          <div className="bg-[#06060f]/90 backdrop-blur-sm px-4 sm:px-5 py-3 animate-[pcFade_0.35s_ease-out]" style={{ borderTop: `3px solid ${hex}` }}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-display font-black italic uppercase text-xl sm:text-3xl text-white">{info.title} complete</span>
              <span className="text-[11px] tracking-[0.18em] text-[var(--px-text-2)] whitespace-nowrap"><span className="text-[#3dffb0] font-bold">{qual.q.size}</span> ADVANCE · <span className="text-[#FF4A5A] font-bold">{qual.out.size}</span> OUT</span>
            </div>
            <div className={`mt-2 grid gap-2 ${nb >= 6 ? (small ? 'grid-cols-2' : 'grid-cols-3') : 'grid-cols-2'}`}>
              {info.boards.map((bs, b) => {
                const ranked = bs.slice().sort((x, y) => (qual.q.get(x) ?? 9 + (qual.out.has(x) ? 1 : 0)) - (qual.q.get(y) ?? 9 + (qual.out.has(y) ? 1 : 0)));
                return (
                  <div key={b} className="bg-white/[0.04] px-2 py-1.5">
                    {nb > 1 && <div className="text-[9px] font-bold tracking-[0.22em] text-[var(--px-muted)] mb-0.5">TRACK {b + 1}</div>}
                    {ranked.map((s) => {
                      const q = qual.q.has(s);
                      return (
                        <div key={s} className={`flex items-center gap-1.5 ${small ? 'text-[9.5px]' : 'text-[11px]'} ${q ? 'text-white font-semibold' : 'text-[var(--px-text-2)]/70 line-through decoration-[#FF4A5A]/70'}`}>
                          <Chip color={colors[s]} dim={!q} />
                          <span className="truncate flex-1">{sn(s)}</span>
                          {q && <span className="text-[8px] font-black tracking-[0.12em] text-[#3dffb0]">{ord(qual.q.get(s) ?? 0).toUpperCase()}</span>}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* champion */}
      {winEv && winner != null && winner >= 0 && (
        <div className="absolute left-1/2 bottom-[150px] sm:bottom-[170px] -translate-x-1/2 text-center w-[min(640px,92vw)] bg-gradient-to-b from-transparent via-[#06060f]/80 to-[#06060f]/85 px-4 pt-6 pb-3">
          <div className="text-[11px] font-bold tracking-[0.34em]" style={{ color: GOLD }}>{total > 1 ? 'PRISM CIRCUIT CHAMPION' : 'PRISM CIRCUIT WINNER'}</div>
          <div className="mt-1 font-display font-black italic uppercase text-4xl sm:text-6xl leading-none truncate" style={{ color: colors[winner], textShadow: `0 0 36px ${colors[winner]}aa` }}>{nm(winner)}</div>
          <div className="mt-2 text-[12px] tracking-[0.2em] text-[var(--px-text-2)] uppercase">{winEv.reason === 'cap' ? `Best tray on the ${look.name} at the round cap` : `First home with a full tray on the ${look.name}`}</div>
          {podium.length > 1 && (
            <div className="mt-3 flex justify-center gap-4 text-[11px]">
              {podium.slice(1).map((s, k) => (
                <span key={s} className="flex items-center gap-1.5 text-[#E6EAF0]"><span className="font-black" style={{ color: k === 0 ? '#E8ECF2' : '#F0B07A' }}>{k === 0 ? '2ND' : '3RD'}</span><Chip color={colors[s]} />{sn(s)}</span>
              ))}
            </div>
          )}
        </div>
      )}

      {banner && phase !== PP.Ended && (
        <div key={banner.key} className="absolute left-1/2 bottom-[150px] sm:bottom-[168px] -translate-x-1/2 text-center whitespace-nowrap animate-[pcFade_0.25s_ease-out]">
          <div className="font-display font-black italic uppercase text-3xl sm:text-5xl tracking-wide" style={{ color: banner.color, textShadow: `0 0 22px ${banner.color}aa` }}>{banner.text}</div>
          {banner.sub && <div className="text-[12px] sm:text-[13px] font-semibold text-white/90">{banner.sub}</div>}
        </div>
      )}
    </div>
  );
}

export default PrismHud;
