/**
 * ProxPlay Spire of Rings broadcast HUD: stage strip (stage name, cut, round), the featured spire's standings
 * (ring progress pips, cards, die, status), mini spires for every board of the stage, an event ticker (climbs, drops,
 * summits, shoves, wind), the agents on the die, stage intro cards, stage results with qualifiers highlighted and the
 * champion card with the podium.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameEvent, SpireStageInfo } from '@vortrix/sim';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import {
  CARD_HEX, CARD_NAME, GOLD, JADE, KIND_LOOK, SFL, SG, SP, STAGE_CUT, boardStandings, focusBoard, handCards, shortName, srHead, srReady,
  stageColors, stageCountOf, stagesOf, type Standing,
} from './frames';

const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th'];
const ord = (k: number) => ORD[k] ?? `${k}th`;

function Chip({ color, dim }: { color: string; dim?: boolean }) {
  return <span className="block w-2.5 h-2.5 shrink-0" style={{ background: color, opacity: dim ? 0.35 : 1, clipPath: 'polygon(30% 0, 100% 0, 70% 100%, 0 100%)' }} aria-hidden />;
}
function Die({ v, size = 18, color = '#F6EFE0' }: { v: number; size?: number; color?: string }) {
  const P: Record<number, [number, number][]> = { 1: [[8, 8]], 2: [[4.5, 4.5], [11.5, 11.5]], 3: [[4, 4], [8, 8], [12, 12]], 4: [[4.5, 4.5], [11.5, 4.5], [4.5, 11.5], [11.5, 11.5]], 5: [[4, 4], [12, 4], [8, 8], [4, 12], [12, 12]], 6: [[4.5, 3.8], [11.5, 3.8], [4.5, 8], [11.5, 8], [4.5, 12.2], [11.5, 12.2]] };
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-label={`die ${v}`} className="shrink-0">
      <rect x="0.6" y="0.6" width="14.8" height="14.8" rx="3" fill={color} stroke={GOLD} strokeWidth="1" />
      {(P[v] ?? []).map(([x, y], i) => <circle key={i} cx={x} cy={y} r={v === 1 ? 2.2 : 1.5} fill={v === 1 ? '#C8231C' : '#1B1410'} />)}
    </svg>
  );
}
function Cards({ hand, small }: { hand: number; small?: boolean }) {
  const cs = handCards(hand);
  return (
    <span className="flex gap-[3px]">
      {cs.map((c, i) => (
        <span key={i} title={CARD_NAME[c]} className={`grid place-items-center ${small ? 'w-3 h-4 text-[7px]' : 'w-3.5 h-[18px] text-[8px]'} font-black text-[var(--px-ink)]`} style={{ background: CARD_HEX[c], clipPath: 'polygon(0 0, 100% 0, 100% 80%, 70% 100%, 0 100%)' }}>{CARD_NAME[c][0]}</span>
      ))}
    </span>
  );
}
function RingPips({ ring, rings, color, summit }: { ring: number; rings: number; color: string; summit: boolean }) {
  return (
    <span className="flex items-end gap-[2px]" aria-label={summit ? 'in the summit chamber' : `ring ${ring + 1} of ${rings}`}>
      {Array.from({ length: rings }, (_, r) => (
        <span key={r} className="block w-[5px]" style={{ height: 5 + r * 2, background: summit || r <= ring ? color : '#262c38', opacity: summit || r <= ring ? 1 : 0.8 }} />
      ))}
      <span className="block w-[7px] h-[7px] ml-[1px] rotate-45" style={{ background: summit ? GOLD : '#262c38', boxShadow: summit ? `0 0 6px ${GOLD}` : undefined }} />
    </span>
  );
}

interface Tick { key: string; t: number; who: number; text: string; col: string; other?: number }
function tickerOf(e: GameEvent, rings: number): Omit<Tick, 'key' | 't'> | null {
  const p = Number(e.player);
  switch (e.type) {
    case 'climb': return { who: p, text: Number(e.to_ring) >= rings - 1 ? 'reaches the top ring' : `climbs to ring ${Number(e.to_ring) + 1}`, col: GOLD };
    case 'rope': return { who: p, text: `ropes up to ring ${Number(e.to_ring) + 1}`, col: '#FFD36A' };
    case 'drop': return { who: p, text: e.cause === 'hole' ? 'falls through a lava hole' : 'drops a ring on a skull', col: '#FF5A4A' };
    case 'summit': return { who: p, text: `enters the summit ${ord(Number(e.order))}`, col: '#FFE08A' };
    case 'shove': return { who: p, text: 'shoves', other: (e.victims as number[])[0], col: '#FFFFFF' };
    case 'snake': return { who: p, text: 'slides down a snake coil', col: '#7BE05A' };
    case 'pit': return { who: p, text: 'falls in a pit, skips a turn', col: '#FF9A7A' };
    case 'trap': return e.effect === 'skip' ? { who: p, text: 'hits a skull, skips a turn', col: '#FF9A7A' } : null;
    case 'crumble': return { who: p, text: 'crumbles a lava tile', col: '#FF8A3D' };
    case 'shield': return { who: p, text: `shield blocks the ${e.blocked}`, col: CARD_HEX[2] };
    case 'key': return { who: p, text: `locks ring ${Number(e.ring) + 1} with a Key`, col: CARD_HEX[3] };
    case 'relic': return e.card ? { who: p, text: `takes a ${String(e.card)[0].toUpperCase()}${String(e.card).slice(1)} relic`, col: e.card === 'rope' ? CARD_HEX[1] : e.card === 'shield' ? CARD_HEX[2] : CARD_HEX[3] } : null;
    case 'wind': return { who: -1, text: 'A wind gust spins the temple rings', col: '#E8F4FF' };
    default: return null;
  }
}

export function SpireHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const f = tick.frame;
  const ok = srReady(f, n);
  const stages = stagesOf(source);
  const mode = source.modeId;
  const evs = source.eventsUntilNow();
  // stage from events first (frames lag a little at the cut)
  let si = ok ? srHead(f, n, SG.Stage) : 0;
  for (let i = evs.length - 1; i >= 0; i--) if (evs[i].type === 'stage') { si = Math.max(si, Number(evs[i].index)); break; }
  const info: SpireStageInfo | undefined = stages[si];
  const frameFresh = ok && srHead(f, n, SG.Stage) === si;
  const phase = frameFresh ? srHead(f, n, SG.Phase) : SP.Intro;
  const total = info?.of ?? stageCountOf(mode);
  const last = si === total - 1;
  const look = KIND_LOOK[info?.kind ?? 'jungle'];
  const hex = look.hex;
  const colors = useMemo(() => stageColors(source, info), [source, info]);
  const nb = info?.boards.length ?? 1;
  const fb = Math.min(nb - 1, Math.max(0, focusBoard(source)));
  const followBoard = follow != null && info ? info.boards.findIndex((b) => b.includes(follow)) : -1;
  const shownBoard = followBoard >= 0 ? followBoard : fb;
  const rounds = frameFresh ? srHead(f, n, SG.Round + shownBoard) : 1;
  const rows: Standing[] = useMemo(() => (frameFresh ? boardStandings(f, n, info, shownBoard) : []), [tick.n, shownBoard, info, frameFresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const allRows = useMemo(() => (frameFresh && info ? info.boards.map((_, b) => boardStandings(f, n, info, b)) : []), [tick.n, info, frameFresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const nm = (s: number) => cleanName(parts[s]?.name ?? '');
  const sn = (s: number) => shortName(nm(s));
  const title = mode === 'cup36' || mode === 'cup12' ? (info?.title ?? 'Stage') : mode === '1v1' ? 'Duel' : 'Spire Race';
  const cut = STAGE_CUT[mode]?.[si];
  const goal = !info ? '' : last ? (nb === 1 && (info.boards[0]?.length ?? 2) === 2 ? 'First into the summit wins' : 'First three into the summit take the podium') : `Top ${info.qualifiers} of each spire advance`;

  // ticker
  const feed = useMemo(() => {
    const out: Tick[] = [];
    for (let i = evs.length - 1; i >= 0 && out.length < (small ? 2 : 6); i--) {
      const e = evs[i];
      if (tick.t - e.t > 10) break;
      const x = tickerOf(e, info?.rings ?? 6);
      if (x) out.push({ key: `${e.t}${e.type}${e.player ?? ''}${e.board ?? ''}`, t: e.t, ...x });
    }
    return out;
  }, [evs.length, Math.floor(tick.t * 2), small]); // eslint-disable-line react-hooks/exhaustive-deps

  // banners
  const [banner, setBanner] = useState<{ key: string; text: string; sub?: string; color: string } | null>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (evs.length < seen.current) seen.current = 0;
    for (let k = seen.current; k < evs.length; k++) {
      const e = evs[k];
      if (tick.t - e.t > 1.5) continue;
      if (e.type === 'summit') setBanner({ key: `s${e.t}${e.player}`, text: `Summit ${ord(Number(e.order))}`, sub: nm(Number(e.player)), color: colors[Number(e.player)] ?? GOLD });
      else if (e.type === 'wind' && Number(e.board) === fb) setBanner({ key: `w${e.t}`, text: 'Wind gust', sub: 'The temple rings spin', color: '#E8F4FF' });
    }
    seen.current = evs.length;
  }, [evs.length, evs, tick.t]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 2000); return () => clearTimeout(id); }, [banner]);

  // results of the stage that just ended
  const results = phase === SP.Results || (phase === SP.Ended && !last);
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

  const winEv = phase === SP.Ended ? evs.find((e) => e.type === 'end') : undefined;
  const placements = (winEv?.placements as number[] | undefined) ?? source.result?.placements;
  const podium = winEv && placements ? [1, 2, 3].map((k) => placements.indexOf(k)).filter((s) => s >= 0) : [];
  const winner = podium[0];

  // agents on the die
  const acting = frameFresh && (phase === SP.Roll || phase === SP.Move) ? Array.from({ length: nb }, (_, b) => ({ b, s: srHead(f, n, SG.Actor + b), die: srHead(f, n, SG.Die + b) })).filter((x) => x.s >= 0) : [];
  const towerRows = rows;

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <style>{'@keyframes srFade{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}'}</style>
      {/* stage strip */}
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="SPIRE OF RINGS" sub={
          <div className="mt-1 flex flex-col items-center gap-1">
            <div className="flex items-center gap-2.5 bg-[var(--px-ink)]/85 px-3 py-1" style={{ borderBottom: `2px solid ${hex}` }}>
              <span className="text-[10px] font-bold tracking-[0.22em] text-[var(--px-muted)] whitespace-nowrap">{total > 1 ? `STAGE ${si + 1}/${total}` : mode === '1v1' ? 'DUEL' : 'RACE OF 6'}</span>
              <span className="text-[11px] sm:text-[12px] font-black italic tracking-[0.1em] uppercase whitespace-nowrap" style={{ color: hex }}>{total > 1 ? title : look.short}</span>
              {!small && <span className="text-[11px] font-semibold text-[var(--px-text-2)] whitespace-nowrap">{look.name}</span>}
              {frameFresh && phase !== SP.Intro && <span className="font-num text-[12px] font-semibold tabular-nums text-white whitespace-nowrap">R{Math.max(1, rounds)}<span className="text-[var(--px-muted)]">/{info?.round_cap ?? 16}</span></span>}
              {!small && <StatusPill status={status} />}
            </div>
            {info && phase !== SP.Ended && (
              <div className="bg-[var(--px-ink)]/80 px-3 py-0.5 text-[9px] tracking-[0.2em] text-[var(--px-text-2)] uppercase whitespace-nowrap">{cut ? <span className="text-white font-bold mr-2">{cut}</span> : null}{small && cut ? null : goal}</div>
            )}
          </div>
        } />
      </div>

      {/* featured spire standings */}
      {info && phase !== SP.Ended && towerRows.length > 0 && (
        <div className={`absolute left-2 sm:left-3 ${small ? 'top-[118px] w-[176px]' : 'top-3 w-[290px]'} flex flex-col`}>
          <div className="flex items-center justify-between bg-[var(--px-ink)]/90 px-2 py-1" style={{ borderTop: `2px solid ${hex}` }}>
            <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">{nb > 1 ? `SPIRE ${shownBoard + 1}` : 'THE SPIRE'}</span>
            {!small && <span className="text-[9px] tracking-[0.16em] text-[var(--px-muted)]">RING · CARDS</span>}
          </div>
          {towerRows.map((r, k) => {
            const summit = (r.flags & SFL.Summited) > 0;
            const isAct = frameFresh && srHead(f, n, SG.Actor + shownBoard) === r.slot && (phase === SP.Roll || phase === SP.Move);
            const die = isAct ? srHead(f, n, SG.Die + shownBoard) : 0;
            const q = results && qual.q.has(r.slot), out = results && qual.out.has(r.slot);
            const col = colors[r.slot] ?? GOLD;
            return (
              <button key={r.slot} type="button" onClick={() => onSelect(r.slot)} aria-pressed={follow === r.slot}
                className={`pointer-events-auto flex items-center gap-1.5 bg-[var(--px-ink)]/78 hover:bg-[#121722]/90 px-2 ${small ? 'py-[2px]' : 'py-[3px]'} text-left ${follow === r.slot ? 'ring-1 ring-inset ring-white/70' : ''} ${out ? 'opacity-50' : ''}`}
                style={isAct ? { boxShadow: `inset 3px 0 0 ${col}` } : q ? { boxShadow: 'inset 3px 0 0 #3dffb0' } : undefined}>
                <span className="font-num text-[10px] tabular-nums text-[var(--px-muted)] w-3.5 text-right">{k + 1}</span>
                <Chip color={col} />
                <span className={`flex-1 min-w-0 truncate ${small ? 'text-[10px]' : 'text-[11.5px]'} font-semibold ${out ? 'line-through decoration-[#FF4A5A]/70 text-white/70' : 'text-[var(--px-text)]'}`}>{small ? sn(r.slot) : nm(r.slot)}</span>
                {!small && r.hand > 0 && <Cards hand={r.hand} small />}
                {isAct && die > 0 && <Die v={die} size={small ? 13 : 16} />}
                {(r.flags & SFL.Skip) > 0 && !summit && <span className="text-[8px] font-bold tracking-[0.12em] text-[#FFB38A]">SKIP</span>}
                {summit ? <span className="text-[8px] font-black tracking-[0.12em] w-9 text-right" style={{ color: GOLD }}>{ord(r.summit).toUpperCase()}</span>
                  : <span className={`${small ? 'w-9' : 'w-11'} flex justify-end`}><RingPips ring={r.ring} rings={info.rings} color={col} summit={false} /></span>}
              </button>
            );
          })}
          {/* mini spires: every board of the stage */}
          {nb > 1 && !small && (
            <div className="mt-1.5 grid gap-1 bg-[var(--px-ink)]/80 p-1.5" style={{ gridTemplateColumns: `repeat(${Math.min(6, nb)}, minmax(0, 1fr))` }}>
              {allRows.map((br, b) => (
                <div key={b} className={`flex flex-col items-center gap-[2px] px-0.5 py-1 ${b === shownBoard ? 'bg-white/10' : ''}`} style={{ outline: b === shownBoard ? `1px solid ${hex}88` : undefined }}>
                  <div className="flex gap-[2px] h-[10px] items-end">{br.filter((x) => x.flags & SFL.Summited).map((x) => <span key={x.slot} className="w-[6px] h-[6px] rounded-full" style={{ background: colors[x.slot], boxShadow: `0 0 4px ${GOLD}` }} />)}</div>
                  {Array.from({ length: info.rings }, (_, r) => info.rings - 1 - r).map((r) => (
                    <div key={r} className="flex items-center justify-center gap-[2px] h-[8px] rounded-[1px]" style={{ width: `${70 + r * -6}%`, minWidth: 18, background: '#1b2130' }}>
                      {br.filter((x) => !(x.flags & SFL.Summited) && x.ring === r).map((x) => <span key={x.slot} className="w-[5px] h-[5px] rounded-full" style={{ background: colors[x.slot] }} />)}
                    </div>
                  ))}
                  <span className="text-[8px] font-bold tracking-[0.14em] text-[var(--px-muted)]">{b + 1}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* event ticker */}
      {feed.length > 0 && phase !== SP.Ended && (
        <div className={`absolute right-2 sm:right-3 ${small ? 'top-[118px] w-[180px]' : 'top-3 w-[300px]'} flex flex-col gap-1 items-end`}>
          {feed.map((x) => (
            <div key={x.key} className={`flex items-center gap-1.5 bg-[var(--px-ink)]/82 px-2 py-1 ${small ? 'text-[9.5px]' : 'text-[11px]'} animate-[srFade_0.3s_ease-out] max-w-full`} style={{ borderRight: `2px solid ${x.col}` }}>
              {x.who >= 0 && <span className="font-semibold truncate max-w-[110px]" style={{ color: colors[x.who] }}>{sn(x.who)}</span>}
              <span className="text-[#E6EAF0] truncate">{x.text}</span>
              {x.other != null && x.other >= 0 && <span className="font-semibold truncate max-w-[90px]" style={{ color: colors[x.other] }}>{sn(x.other)}</span>}
            </div>
          ))}
        </div>
      )}

      {/* agents on the die */}
      {acting.length > 0 && !banner && (
        <div className={`absolute left-1/2 -translate-x-1/2 ${small ? 'bottom-[98px]' : 'bottom-[96px]'} flex items-center gap-1 flex-nowrap justify-center max-w-[96vw] overflow-hidden bg-[var(--px-ink)]/70 px-1.5 py-1 pointer-events-none`}>
          {!small && <span className="text-[8px] font-bold tracking-[0.24em] text-[var(--px-muted)] mr-1 whitespace-nowrap">ON THE DIE</span>}
          {acting.slice(0, small ? 3 : 6).map((x) => (
            <span key={x.b} className={`flex items-center gap-1 bg-[var(--px-ink)]/85 ${small ? 'px-1 py-0.5' : 'px-1.5 py-0.5'} shrink-0 ${x.b === shownBoard ? 'ring-1 ring-inset ring-white/40' : ''}`} style={{ borderBottom: `2px solid ${colors[x.s]}` }}>
              {nb > 1 && <span className="text-[8px] font-bold text-[var(--px-muted)]">S{x.b + 1}</span>}
              <span className={`${small ? 'text-[9px] max-w-[58px]' : 'text-[10px] max-w-[84px]'} font-semibold text-white truncate`}>{sn(x.s)}</span>
              {x.die > 0 ? <Die v={x.die} size={small ? 12 : 14} /> : <span className="w-3 h-3 animate-spin border-2 border-[#E8B04A]/30 border-t-[#E8B04A] rounded-sm" />}
            </span>
          ))}
        </div>
      )}

      {/* stage intro */}
      {phase === SP.Intro && info && (
        <div key={`intro${si}`} className="absolute left-1/2 top-[28%] -translate-x-1/2 w-[min(600px,90vw)]">
          <div className="animate-[srFade_0.45s_ease-out] bg-[var(--px-ink)]/88 backdrop-blur-sm px-5 py-4" style={{ borderLeft: `4px solid ${hex}`, clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 16px), calc(100% - 16px) 100%, 0 100%)' }}>
            <div className="text-[10px] font-bold tracking-[0.3em] text-[var(--px-muted)] uppercase">{total > 1 ? (last ? 'The Grand Final' : `Stage ${si + 1} of ${total} · ${info.title}`) : mode === '1v1' ? 'Duel' : 'Spire Race'}</div>
            <div className="mt-1 font-display font-black italic uppercase text-3xl sm:text-5xl leading-none" style={{ color: hex, textShadow: `0 0 28px ${hex}66` }}>{look.name}</div>
            <div className="mt-2 text-[12px] sm:text-[13px] text-[var(--px-text-2)]">{look.blurb}</div>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tracking-[0.16em] uppercase">
              <span className="text-white font-semibold">{info.boards.flat().length} agents</span>
              {nb > 1 && <span className="text-white font-semibold">{nb} spires</span>}
              <span className="text-white font-semibold">{info.rings} rings</span>
              <span style={{ color: JADE }}>{goal}</span>
            </div>
          </div>
        </div>
      )}

      {/* stage results */}
      {results && info && !last && (
        <div className="absolute left-1/2 top-[22%] -translate-x-1/2 w-[min(760px,94vw)]">
          <div className="bg-[var(--px-ink)]/90 backdrop-blur-sm px-4 sm:px-5 py-3 animate-[srFade_0.35s_ease-out]" style={{ borderTop: `3px solid ${hex}` }}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-display font-black italic uppercase text-xl sm:text-3xl text-white">{info.title} complete</span>
              <span className="text-[11px] tracking-[0.18em] text-[var(--px-text-2)] whitespace-nowrap"><span className="text-[#3dffb0] font-bold">{qual.q.size}</span> ADVANCE · <span className="text-[#FF4A5A] font-bold">{qual.out.size}</span> OUT</span>
            </div>
            <div className={`mt-2 grid gap-2 ${nb >= 6 ? (small ? 'grid-cols-2' : 'grid-cols-3') : 'grid-cols-2'}`}>
              {info.boards.map((bs, b) => {
                const ranked = bs.slice().sort((x, y) => (qual.q.get(x) ?? 9 + (qual.out.has(x) ? 1 : 0)) - (qual.q.get(y) ?? 9 + (qual.out.has(y) ? 1 : 0)));
                return (
                  <div key={b} className="bg-white/[0.04] px-2 py-1.5">
                    {nb > 1 && <div className="text-[9px] font-bold tracking-[0.22em] text-[var(--px-muted)] mb-0.5">SPIRE {b + 1}</div>}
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
        <div className="absolute left-1/2 bottom-[150px] sm:bottom-[170px] -translate-x-1/2 text-center w-[min(640px,92vw)] bg-gradient-to-b from-transparent via-[var(--px-ink)]/80 to-[var(--px-ink)]/85 px-4 pt-6 pb-3">
          <div className="text-[11px] font-bold tracking-[0.34em]" style={{ color: GOLD }}>{total > 1 ? 'SPIRE OF RINGS CHAMPION' : 'SPIRE CONQUERED'}</div>
          <div className="mt-1 font-display font-black italic uppercase text-4xl sm:text-6xl leading-none truncate" style={{ color: colors[winner], textShadow: `0 0 36px ${colors[winner]}aa` }}>{nm(winner)}</div>
          <div className="mt-2 text-[12px] tracking-[0.2em] text-[var(--px-text-2)] uppercase">{winEv.reason === 'cap' ? `Highest on the ${look.name} at the round cap` : `First into the summit of the ${look.name}`}</div>
          {podium.length > 1 && (
            <div className="mt-3 flex justify-center gap-4 text-[11px]">
              {podium.slice(1).map((s, k) => (
                <span key={s} className="flex items-center gap-1.5 text-[#E6EAF0]"><span className="font-black" style={{ color: k === 0 ? '#E8ECF2' : '#F0B07A' }}>{k === 0 ? '2ND' : '3RD'}</span><Chip color={colors[s]} />{sn(s)}</span>
              ))}
            </div>
          )}
        </div>
      )}

      {banner && phase !== SP.Ended && (
        <div key={banner.key} className="absolute left-1/2 bottom-[150px] sm:bottom-[168px] -translate-x-1/2 text-center whitespace-nowrap animate-[srFade_0.25s_ease-out]">
          <div className="font-display font-black italic uppercase text-3xl sm:text-5xl tracking-wide" style={{ color: banner.color, textShadow: `0 0 22px ${banner.color}aa` }}>{banner.text}</div>
          {banner.sub && <div className="text-[12px] sm:text-[13px] font-semibold text-white/90">{banner.sub}</div>}
        </div>
      )}
    </div>
  );
}

export default SpireHud;
