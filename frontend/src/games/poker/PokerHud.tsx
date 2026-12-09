/** ProxPlay Poker HUD: hand / blinds bug, pot, board read out, action feed, showdown banner, seat list. */
import { useMemo } from 'react';
import { PokerField as F, PokerGlobal as PG, PokerPhase, PokerStatus, type GameEvent } from '@vortrix/sim';
import { StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { cardLabel, suitColor } from './cardArt';
import { LAST_LABEL, STREET_LABEL, fmtChips, pkAccent, pkField, pkGlobal } from './frames';

const ACTION_TXT: Record<string, string> = { fold: 'folds', check: 'checks', call: 'calls', raise: 'raises to', all_in: 'is ALL IN for' };

function Chip({ c, size = 'sm' }: { c: number; size?: 'sm' | 'md' }) {
  return (
    <span className={`inline-grid place-items-center rounded-[4px] bg-[var(--px-text)] font-num font-semibold ${size === 'md' ? 'w-8 h-11 text-[14px]' : 'w-6 h-8 text-[11px]'}`} style={{ color: suitColor(c) }}>
      {cardLabel(c)}
    </span>
  );
}

export function PokerHud({ source, tick, small, status }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const accents = useMemo(() => parts.map((p, i) => pkAccent(p.loadout, i)), [parts]);
  const f = tick.frame;
  const has = f.length >= n * 8 + 13;
  const hand = has ? pkGlobal(f, n, PG.Hand) : 0;
  const street = has ? pkGlobal(f, n, PG.Street) : 0;
  const pot = has ? pkGlobal(f, n, PG.Pot) : 0;
  const sb = has ? pkGlobal(f, n, PG.SmallBlind) : 0, bb = has ? pkGlobal(f, n, PG.BigBlind) : 0;
  const phase = has ? pkGlobal(f, n, PG.Phase) : PokerPhase.Deal;
  const maxHands = source.modeId === 'ffa6' ? 24 : 30;
  const evs = source.eventsUntilNow();
  const { feed, showdown, pots, endEv } = useMemo(() => {
    const feed: GameEvent[] = [];
    let showdown: GameEvent | null = null, endEv: GameEvent | null = null;
    let pots: GameEvent[] = [];
    for (const e of evs) {
      if (e.type === 'hand_start') { showdown = null; pots = []; }
      if (e.type === 'action' || e.type === 'street' || e.type === 'pot' || e.type === 'bust' || e.type === 'level') feed.push(e);
      if (e.type === 'showdown') showdown = e;
      if (e.type === 'pot') pots.push(e);
      if (e.type === 'end') endEv = e;
    }
    return { feed: feed.slice(-6), showdown, pots, endEv };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evs.length, evs]);
  const nm = (s: number) => cleanName(parts[s]?.name ?? `Seat ${s + 1}`);
  const line = (e: GameEvent) => {
    if (e.type === 'action') return <><b style={{ color: accents[Number(e.player)] }}>{nm(Number(e.player))}</b> {ACTION_TXT[String(e.action)] ?? e.action}{e.action === 'raise' || e.action === 'all_in' ? <b className="font-num text-white"> {fmtChips(Number(e.to))}</b> : e.action === 'call' ? <b className="font-num text-white"> {fmtChips(Number(e.amount))}</b> : null}</>;
    if (e.type === 'street') return <span className="text-[#D9AD59]">{String(e.street).toUpperCase()} <span className="text-white">{(e.indices as number[]).map((c) => cardLabel(c)).join(' ')}</span></span>;
    if (e.type === 'pot') return <><b style={{ color: accents[(e.winners as number[])[0]] }}>{(e.winners as number[]).map(nm).join(' & ')}</b> {(e.winners as number[]).length > 1 ? 'split' : 'wins'} <b className="font-num text-[#D9AD59]">{fmtChips(Number(e.amount))}</b>{e.hand ? <span className="text-[var(--px-muted)]"> · {String(e.hand)}</span> : null}</>;
    if (e.type === 'bust') return <><b className="text-[#E04F5F]">{nm(Number(e.player))}</b> is out in place {String(e.place)}</>;
    if (e.type === 'level') return <span className="text-[var(--px-muted)]">Blinds up: <b className="text-white font-num">{String(e.sb)}/{String(e.bb)}</b></span>;
    return null;
  };
  const sdHands = (showdown?.hands as { player: number; indices: number[]; rank: string }[] | undefined) ?? [];
  const lastPot = pots.at(-1);
  const showWin = lastPot && phase === PokerPhase.Award;
  const showEnd = endEv && tick.t >= endEv.t;

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      {/* hand bug */}
      <div className="absolute left-2 sm:left-3 top-2 sm:top-3">
        <div className="bg-[var(--px-ink)]/88 border border-white/10 px-3 py-1.5" style={{ clipPath: 'polygon(0 0, 100% 0, calc(100% - 12px) 100%, 0 100%)' }}>
          <div className="flex items-center gap-2 text-[9px] sm:text-[10px] font-semibold tracking-[0.22em] text-[var(--px-muted)]">
            <span className="text-[#D9AD59]">POKER</span><span>{source.modeId === 'ffa6' ? 'TABLE OF 6' : 'HEADS UP'}</span><StatusPill status={status} />
          </div>
          <div className="mt-0.5 flex items-baseline gap-3 pr-4">
            <span className={`font-display font-black text-white ${small ? 'text-[15px]' : 'text-[20px]'}`}>HAND {hand || 1}<span className="text-[var(--px-muted)] text-[12px]">/{maxHands}</span></span>
            <span className="text-[11px] tracking-[0.14em] text-[var(--px-text-2)]">BLINDS <b className="font-num text-white">{sb}/{bb}</b></span>
          </div>
        </div>
      </div>

      {/* pot + street */}
      <div className={`absolute left-1/2 -translate-x-1/2 ${small ? 'top-[70px]' : 'top-3'} text-center`}>
        <div className="inline-flex items-center gap-3 bg-[var(--px-ink)]/88 border-b-2 border-[#D9AD59] px-4 py-1">
          <span className="text-[10px] tracking-[0.24em] text-[var(--px-muted)]">{STREET_LABEL[street]?.toUpperCase()}</span>
          <span className="font-display font-black text-[18px] sm:text-[24px] text-[#D9AD59]">POT <span className="font-num">{fmtChips(pot)}</span></span>
        </div>
      </div>

      {/* showdown */}
      {sdHands.length > 0 && (phase === PokerPhase.Showdown || phase === PokerPhase.Award || phase === PokerPhase.Deal) && (
        <div className={`absolute left-1/2 -translate-x-1/2 ${small ? 'top-[112px]' : 'top-[64px]'} flex flex-wrap justify-center gap-2 max-w-[94vw]`}>
          {sdHands.map((h) => (
            <div key={h.player} className="flex items-center gap-1.5 bg-[var(--px-ink)]/88 px-2 py-1 border-l-2" style={{ borderColor: accents[h.player] }}>
              <span className="text-[11px] font-semibold text-white truncate max-w-[110px]">{nm(h.player)}</span>
              {h.indices.map((c) => <Chip key={c} c={c} />)}
              {h.rank && <span className="text-[10px] tracking-[0.1em] text-[var(--px-text-2)]">{h.rank}</span>}
            </div>
          ))}
        </div>
      )}
      {showWin && lastPot && (
        <div className="absolute inset-x-0 top-[38%] text-center">
          <div className="inline-block bg-[var(--px-ink)]/90 px-5 py-2 border-y border-[#D9AD59]/60">
            <div className="font-display font-black text-[22px] sm:text-[34px] text-white">{(lastPot.winners as number[]).map(nm).join(' & ')} <span className="text-[#D9AD59]">{(lastPot.winners as number[]).length > 1 ? 'SPLIT' : 'WINS'} {fmtChips(Number(lastPot.amount))}</span></div>
            {lastPot.hand ? <div className="text-[12px] tracking-[0.18em] text-[var(--px-text-2)] uppercase">{String(lastPot.hand)}</div> : <div className="text-[11px] tracking-[0.18em] text-[var(--px-muted)]">NO SHOWDOWN</div>}
          </div>
        </div>
      )}
      {showEnd && endEv && (
        <div className="absolute inset-x-0 top-[24%] text-center">
          <div className="text-[11px] tracking-[0.3em] text-[#D9AD59]">FINAL</div>
          <div className="font-display font-black text-[40px] sm:text-[68px] leading-none text-white">{endEv.winner == null ? 'DRAW' : `${nm(Number(endEv.winner))} WINS`}</div>
        </div>
      )}

      {/* action feed */}
      {!small && (
        <div className="absolute right-3 top-3 w-[300px] flex flex-col gap-1 items-end">
          {feed.map((e, i) => (
            <div key={`${e.t}-${i}`} className="bg-[var(--px-ink)]/80 px-2.5 py-1 text-[11px] text-[var(--px-text-2)] max-w-full truncate" style={{ opacity: 0.45 + (i / Math.max(1, feed.length - 1)) * 0.55 }}>{line(e)}</div>
          ))}
        </div>
      )}

      {/* seat list */}
      <div className={`absolute ${small ? 'inset-x-2 bottom-[112px]' : 'left-3 bottom-[122px]'} flex ${small ? 'flex-wrap justify-center' : 'flex-col'} gap-1`}>
        {parts.map((p, s) => {
          const st = has ? pkField(f, s, F.Status) : PokerStatus.Active;
          const acting = has && pkField(f, s, F.Acting) > 0.5;
          const chips = has ? pkField(f, s, F.Chips) : 1000;
          const bet = has ? pkField(f, s, F.Bet) : 0;
          const last = has ? LAST_LABEL[pkField(f, s, F.LastAction)] : '';
          const btn = has && pkGlobal(f, n, PG.Button) === s;
          return (
            <div key={s} className={`flex items-center gap-2 bg-[var(--px-ink)]/85 ${small ? 'px-1.5 py-0.5' : 'px-2.5 py-1 w-[260px]'} border-l-2`} style={{ borderColor: accents[s], opacity: st === PokerStatus.Out ? 0.4 : st === PokerStatus.Folded ? 0.65 : 1, boxShadow: acting ? `0 0 12px ${accents[s]}88` : undefined }}>
              {btn && <span className="grid place-items-center w-4 h-4 rounded-full bg-white text-[9px] font-black text-black">D</span>}
              <span className={`font-semibold text-white truncate ${small ? 'text-[10px] max-w-[70px]' : 'text-[12px] flex-1'}`}>{cleanName(p.name)}</span>
              <span className="font-num text-[11px] text-[#D9AD59]">{st === PokerStatus.Out ? 'OUT' : fmtChips(chips)}</span>
              {!small && bet > 0 && <span className="font-num text-[10px] text-[var(--px-text-2)]">bet {fmtChips(bet)}</span>}
              {!small && (acting ? <span className="text-[9px] tracking-[0.16em] text-white animate-pulse">THINKING</span> : last && last !== 'BLIND' ? <span className="text-[9px] tracking-[0.16em] text-[var(--px-muted)]">{last}</span> : null)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default PokerHud;
