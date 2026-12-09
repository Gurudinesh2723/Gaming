/** ProxPlay Core Run HUD: round and turn, the two dice, race order by distance to the flag, event feed, callouts. */
import { useMemo } from 'react';
import { CORERUN_DISTANCE, CORERUN_ROUNDS, type GameEvent } from '@vortrix/sim';
import { GameTitle, StatusPill } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { ARENA_LOOK, CRF, CRG, CRP, arenaOf, coreRunColors, crField, crHeader, crReady, initialOf, shortName } from './frames';

const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const TUMBLE = 0.65; // s of dice tumble after a roll

function Die({ v, color, spin, size }: { v: number; color: string; spin: number; size: number }) {
  const on = PIPS[v] ?? [];
  return (
    <div className="grid grid-cols-3 grid-rows-3 shrink-0" style={{
      width: size, height: size, padding: size * 0.14, borderRadius: size * 0.2,
      background: 'linear-gradient(145deg,#fffaf0,#e7dcc6)', border: `2px solid ${color}`,
      boxShadow: `inset 0 0 8px rgba(0,0,0,.18), 0 6px 16px rgba(0,0,0,.45), 0 0 14px ${color}55`,
      transform: spin ? `rotate(${spin}deg) scale(0.92)` : undefined,
    }}>
      {Array.from({ length: 9 }, (_, i) => (
        <i key={i} className="m-auto rounded-full" style={{ width: '68%', height: '68%', background: 'radial-gradient(circle at 35% 35%,#5a4a3c,#1d1611)', visibility: on.includes(i) ? 'visible' : 'hidden' }} />
      ))}
    </div>
  );
}

function Pawn({ color, ch, size = 22 }: { color: string; ch: string; size?: number }) {
  return (
    <span className="grid place-items-center rounded-full shrink-0 font-display font-black text-white" style={{ width: size, height: size, fontSize: size * 0.52, background: `radial-gradient(circle at 34% 30%, #ffffff 0, ${color} 34%, ${color} 100%)`, boxShadow: 'inset -3px -4px 6px rgba(0,0,0,.35), 0 0 0 1px rgba(255,255,255,.55)', textShadow: '0 1px 2px rgba(0,0,0,.45)' }}>{ch}</span>
  );
}

export function CoreRunHud({ source, tick, small, status, onSelect, follow }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const f = tick.frame;
  const ok = crReady(f, n);
  const colors = useMemo(() => coreRunColors(parts), [parts]);
  const arena = arenaOf(source.venue, f, n);
  const look = ARENA_LOOK[arena];
  const name = (s: number) => shortName(parts[s]?.name ?? `Agent ${s + 1}`);
  const phase = ok ? crHeader(f, n, CRG.Phase) : CRP.Intro;
  const over = phase === CRP.Ended;
  const actor = ok ? crHeader(f, n, CRG.Actor) : -1;
  const round = ok ? Math.max(1, crHeader(f, n, CRG.Round)) : 1;
  const d1 = ok ? crHeader(f, n, CRG.Die1) : 0, d2 = ok ? crHeader(f, n, CRG.Die2) : 0;
  const evs = source.eventsUntilNow();

  // last roll (for the tumble) and the winner
  const { rollAt, extra, win } = useMemo(() => {
    let rollAt = -99, extra = false, win: GameEvent | null = null;
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      if (e.type === 'win' && !win) win = e;
      if (e.type === 'roll' && rollAt < -50) { rollAt = e.t; extra = !!e.extra; }
      if (rollAt > -50 && (win || i < evs.length - 40)) break;
    }
    return { rollAt, extra, win };
  }, [evs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const tumbling = tick.t - rollAt < TUMBLE && tick.t >= rollAt;
  const spinK = tumbling ? Math.floor(tick.t * 14) : 0;
  const shownD1 = tumbling ? 1 + ((spinK * 7 + 3) % 6) : d1, shownD2 = tumbling ? 1 + ((spinK * 5 + 1) % 6) : d2;

  const order = useMemo(() => {
    const ids = parts.map((_, i) => i);
    if (!ok) return ids;
    return ids.sort((a, b) => {
      const pa = crField(f, a, CRF.Place), pb = crField(f, b, CRF.Place);
      if (pa && pb && pa !== pb) return pa - pb;
      return crField(f, a, CRF.Dist) - crField(f, b, CRF.Dist) || crField(f, b, CRF.Rolls) - crField(f, a, CRF.Rolls) || a - b;
    });
  }, [f, ok, parts]);

  const log = useMemo(() => {
    const out: { key: number; who: number; text: string; tone?: string }[] = [];
    for (let i = evs.length - 1; i >= 0 && out.length < (small ? 3 : 6); i--) {
      const e = evs[i], p = Number(e.player);
      if (e.type === 'roll') out.push({ key: i, who: p, text: `rolls ${e.d1} and ${e.d2}${e.extra ? ' again' : ''}` });
      else if (e.type === 'bump') out.push({ key: i, who: p, text: `bumps ${(e.victims as number[]).map(name).join(' and ')}`, tone: '#FF9D8A' });
      else if (e.type === 'boost') out.push({ key: i, who: p, text: 'hits a boost', tone: '#F0C75A' });
      else if (e.type === 'trap') out.push({ key: i, who: p, text: 'is trapped for a turn', tone: '#FF7A66' });
      else if (e.type === 'skip') out.push({ key: i, who: p, text: 'skips this turn', tone: '#FF7A66' });
      else if (e.type === 'portal') out.push({ key: i, who: p, text: 'takes a portal', tone: '#B9ADFF' });
      else if (e.type === 'swap') out.push({ key: i, who: p, text: `swaps with ${name(Number(e.with))}`, tone: '#5FF2DC' });
      else if (e.type === 'flag') out.push({ key: i, who: p, text: 'reaches the flag', tone: '#FFE08A' });
    }
    return out;
  }, [evs.length, small]); // eslint-disable-line react-hooks/exhaustive-deps

  const callout = useMemo(() => {
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      if (tick.t - e.t > 1.8) break;
      if (e.t > tick.t) continue;
      if (e.type === 'bump') return { e, big: 'BUMP', sub: `${name(Number(e.player))} knocks back ${(e.victims as number[]).map(name).join(' and ')}`, color: colors[Number(e.player)] };
      if (e.type === 'swap') return { e, big: 'SWAP', sub: `${name(Number(e.player))} trades places with ${name(Number(e.with))}`, color: '#16A394' };
      if (e.type === 'round' && Number(e.round) > 1) return { e, big: Number(e.round) >= CORERUN_ROUNDS ? 'FINAL ROUND' : `ROUND ${e.round}`, sub: 'Closest to the flag wins if nobody reaches it', color: look.acc };
      if (e.type === 'start') return { e, big: look.name.toUpperCase(), sub: `${n} agents, first to the flag wins`, color: look.acc };
    }
    return null;
  }, [evs.length, tick.t]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = source.window;
  const remain = w?.deadlineAt != null ? Math.max(0, (w.deadlineAt - performance.now()) / 1000) : null;
  const actCol = actor >= 0 ? colors[actor] : look.acc;
  const pot = n * 50;
  const winP = win ? Number(win.player) : -1;
  const dieSize = small ? 34 : 46;

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <div className="absolute left-1/2 -translate-x-1/2 top-[max(8px,env(safe-area-inset-top))] flex flex-col items-center">
        {!small && <GameTitle game="CORE RUN" />}
        <div className="mt-2 flex items-stretch gap-px bg-[#E9DCC4]/10">
          <div className="bg-[#100d0c]/90 px-3 py-1.5 text-center min-w-[64px]">
            <div className="text-[8px] tracking-[0.24em] text-[#b0a391]">ROUND</div>
            <div className="font-num text-[16px] sm:text-[18px] tabular-nums text-white">{round}<span className="text-[11px] text-[#7d7266]">/{CORERUN_ROUNDS}</span></div>
          </div>
          <div className="bg-[#100d0c]/90 px-3 sm:px-4 py-1.5 min-w-[150px] sm:min-w-[230px]">
            <div className="text-[8px] tracking-[0.24em] text-[#b0a391]">{over ? 'RACE OVER' : actor >= 0 ? (extra ? 'BOOST ROLL' : 'ON THE MOVE') : 'GET READY'}</div>
            <div className="flex items-center gap-2">
              {actor >= 0 && !over && <Pawn color={actCol} ch={initialOf(parts[actor]?.name ?? '?')} size={small ? 16 : 20} />}
              <div className="font-display font-black text-[17px] sm:text-[22px] leading-tight truncate max-w-[46vw] sm:max-w-[300px]" style={{ color: actor >= 0 && !over ? actCol : '#F3EAD8' }}>
                {over ? (winP >= 0 ? `${name(winP).toUpperCase()} WINS` : 'FINAL') : actor >= 0 ? name(actor).toUpperCase() : look.name.toUpperCase()}
              </div>
            </div>
            {remain != null && (
              <div className="mt-1 flex items-center gap-2">
                <div className="h-[3px] flex-1 bg-[#2a221c] overflow-hidden"><div className="h-full" style={{ width: `${Math.min(100, (remain / 10) * 100)}%`, background: actCol }} /></div>
                <span className="font-num text-[11px] tabular-nums" style={{ color: look.acc }}>{Math.ceil(remain)}s</span>
              </div>
            )}
          </div>
          <div className="bg-[#100d0c]/90 px-3 py-1.5 text-center min-w-[64px]">
            <div className="text-[8px] tracking-[0.24em] text-[#b0a391]">POT</div>
            <div className="font-num text-[16px] sm:text-[18px] tabular-nums text-white">{pot}<span className="text-[11px] text-[#7d7266]"> IDLE</span></div>
          </div>
        </div>
        <div className="mt-1 flex items-center gap-3 bg-[#100d0c]/75 px-2.5 py-0.5">
          <StatusPill status={status} />
          <span className="text-[10px] tracking-[0.18em]" style={{ color: look.acc }}>{look.name.toUpperCase()}</span>
        </div>
      </div>

      {/* race order: a list on wide screens, a compact chip strip on phones */}
      {small ? (
        <div className="absolute inset-x-2 top-[92px] flex flex-wrap justify-center gap-1 pointer-events-auto">
          {order.map((s) => {
            const isAct = s === actor && !over;
            const dist = ok ? crField(f, s, CRF.Dist) : CORERUN_DISTANCE;
            const skip = ok && crField(f, s, CRF.Skip) > 0;
            return (
              <button key={s} type="button" onClick={() => onSelect(s)} aria-label={`${name(s)}, ${dist} tiles to the flag`}
                className={`flex items-center gap-1 bg-[#100d0c]/85 border-b-2 pl-1 pr-1.5 py-0.5 ${follow === s ? 'ring-1 ring-white/40' : ''}`}
                style={{ borderColor: colors[s], boxShadow: isAct ? `0 0 12px ${colors[s]}88` : undefined }}>
                <Pawn color={colors[s]} ch={initialOf(parts[s]?.name ?? '?')} size={15} />
                <span className="font-num text-[13px] tabular-nums text-white leading-none">{dist}</span>
                {skip && !over && <span className="text-[7px] font-bold text-[#ff9d8a]">SKIP</span>}
                {over && s === winP && <span className="text-[7px] font-bold" style={{ color: look.acc }}>WIN</span>}
              </button>
            );
          })}
        </div>
      ) : (
      <div className="absolute left-3 top-[140px] flex flex-col gap-1 pointer-events-auto">
        <div className="text-[9px] tracking-[0.24em] text-[#b0a391] bg-[#100d0c]/80 px-2.5 py-1 w-[236px]">RACE ORDER · TILES TO FLAG</div>
        {order.map((s, k) => {
          const isAct = s === actor && !over;
          const dist = ok ? crField(f, s, CRF.Dist) : CORERUN_DISTANCE;
          const skip = ok && crField(f, s, CRF.Skip) > 0;
          const won = over && s === winP;
          return (
            <button key={s} type="button" onClick={() => onSelect(s)}
              className={`flex items-center gap-2 text-left bg-[#100d0c]/85 border-l-[3px] px-2.5 py-1.5 w-[236px] ${follow === s ? 'ring-1 ring-white/40' : ''}`}
              style={{ borderColor: colors[s], boxShadow: isAct ? `0 0 18px ${colors[s]}66` : undefined }}>
              <span className="font-display font-black text-[13px] w-3 text-center text-[#b0a391]">{k + 1}</span>
              <Pawn color={colors[s]} ch={initialOf(parts[s]?.name ?? '?')} size={22} />
              <span className="flex-1 min-w-0 truncate font-display font-extrabold text-[15px]" style={{ color: isAct ? '#ffffff' : '#E2D8C6' }}>{name(s)}</span>
              {skip && !over && <span className="text-[8px] font-bold tracking-[0.1em] px-1 bg-[#3a2a2a] text-[#ff9d8a]">SKIP</span>}
              {won && <span className="text-[9px] font-bold tracking-[0.12em]" style={{ color: look.acc }}>WIN</span>}
              <span className="font-num tabular-nums text-right text-white text-[18px] min-w-[22px]">{dist}</span>
            </button>
          );
        })}
      </div>
      )}

      {/* dice tray */}
      {ok && d1 > 0 && actor >= 0 && !over && (
        <div className={`absolute ${small ? 'left-1/2 -translate-x-1/2 bottom-[86px]' : 'right-4 bottom-[96px]'} flex items-center gap-3 bg-[#100d0c]/90 px-3 py-2.5`}
          style={{ borderLeft: `3px solid ${actCol}`, boxShadow: '0 8px 24px rgba(0,0,0,.4)' }}>
          <Die v={shownD1} color={actCol} spin={tumbling ? ((spinK * 47) % 60) - 30 : 0} size={dieSize} />
          <Die v={shownD2} color={actCol} spin={tumbling ? ((spinK * 31) % 60) - 30 : 0} size={dieSize} />
          <div className="min-w-[64px]">
            <div className="font-display font-black leading-none text-white" style={{ fontSize: small ? 20 : 28 }}>{tumbling ? '…' : d1 + d2}</div>
            <div className="text-[9px] tracking-[0.2em] text-[#b0a391] mt-0.5">{tumbling ? 'ROLLING' : extra ? 'BOOST STEPS' : 'STEPS'}</div>
          </div>
        </div>
      )}

      {!small && (
        <div className="absolute right-3 top-[64px] w-[260px] flex flex-col gap-px">
          <div className="text-[9px] tracking-[0.24em] text-[#b0a391] bg-[#100d0c]/80 px-2.5 py-1">RACE FEED</div>
          {log.map((l, k) => (
            <div key={l.key} className="bg-[#100d0c]/78 px-2.5 py-1 text-[11.5px] leading-snug text-[#E2D8C6] border-l-[3px]" style={{ opacity: 1 - k * 0.11, borderColor: colors[l.who] }}>
              <b className="font-semibold" style={{ color: colors[l.who] }}>{name(l.who)} </b>
              <span style={{ color: l.tone }}>{l.text}</span>
            </div>
          ))}
        </div>
      )}

      {callout && !over && (
        <div key={`${callout.e.t}-${callout.big}`} className="absolute inset-x-0 flex justify-center top-[30%] sm:top-[22%]">
          <Callout big={callout.big} sub={callout.sub} color={callout.color ?? look.acc} />
        </div>
      )}
      {over && win && (
        <div className={`absolute inset-x-0 ${small ? 'top-[18%]' : 'top-[17%]'} text-center animate-[crwin_0.5s_ease-out] px-4`}>
          <div className="text-[11px] sm:text-[13px] tracking-[0.24em] font-semibold" style={{ color: look.acc }}>{win.reason === 'flag' ? 'FLAG CAPTURED' : 'CLOSEST TO THE FLAG'}</div>
          <div className="font-display font-black text-[40px] sm:text-[76px] leading-none mt-1" style={{ color: colors[winP], textShadow: `0 4px 0 rgba(0,0,0,.35), 0 10px 30px rgba(0,0,0,.5), 0 0 30px ${colors[winP]}66` }}>
            {name(winP).toUpperCase()}
          </div>
          <div className="mt-3 inline-block font-display font-extrabold text-[15px] sm:text-[20px] px-4 py-1" style={{ background: look.acc, color: look.ink }}>
            WINS ALL {pot} IDLE
          </div>
          {win.reason !== 'flag' && <div className="mt-2 text-[11px] sm:text-[13px] text-[#E2D8C6]">{Number(win.distance)} tiles from the flag after {CORERUN_ROUNDS} rounds</div>}
        </div>
      )}
      <style>{'@keyframes crban{0%{transform:translateY(-14px) scale(1.06);opacity:0}12%{transform:none;opacity:1}78%{opacity:1}100%{opacity:0;transform:translateY(-6px)}}@keyframes crwin{0%{transform:scale(1.3);opacity:0}100%{transform:none;opacity:1}}'}</style>
    </div>
  );
}

function Callout({ big, sub, color }: { big: string; sub: string; color: string }) {
  return (
    <div className="relative flex items-stretch animate-[crban_1.8s_ease-out_forwards]" style={{ filter: `drop-shadow(0 0 18px ${color}55)` }}>
      <div className="w-[6px] sm:w-[8px]" style={{ background: color }} />
      <div className="flex items-center gap-3 sm:gap-4 px-4 sm:px-6 py-1.5 sm:py-2 border-y border-r"
        style={{ background: 'linear-gradient(90deg, rgba(16,13,12,0.96), rgba(33,27,23,0.92))', borderColor: `${color}66`, clipPath: 'polygon(0 0, 100% 0, calc(100% - 14px) 100%, 0 100%)' }}>
        <span className="font-display font-black leading-none text-[26px] sm:text-[40px] whitespace-nowrap" style={{ color, textShadow: `0 0 22px ${color}99` }}>{big}</span>
        <span className="text-[10px] sm:text-[12px] font-semibold tracking-[0.14em] text-[#E2D8C6] uppercase pr-3 max-w-[48vw] sm:max-w-[360px] truncate">{sub}</span>
      </div>
    </div>
  );
}

export default CoreRunHud;
