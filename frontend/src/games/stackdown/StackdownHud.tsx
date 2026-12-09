/** ProxPlay Stackdown HUD: turn banner with countdown, colour and direction, seat roster, play log, callouts. */
import { useMemo } from 'react';
import type { GameEvent } from '@vortrix/sim';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { SDF, SDG, SD_COLOR_HEXES, SD_COLOR_IDS, SD_COLOR_LABEL, accentOf, hasHands, sdField, sdGlobal, seatsOf, useDirector } from './frames';

const VALUE_LABEL: Record<string, string> = { skip: 'Skip', reverse: 'Reverse', draw2: 'Draw Two', wild: 'Wild', wild4: 'Wild Draw Four' };

/** "blue-7-a" → { text: "Volt Blue 7", color } */
export function cardText(id: unknown): { text: string; color: string } {
  const parts = String(id ?? '').split('-');
  if (parts[0] === 'wild' || parts[0] === 'wild4') return { text: VALUE_LABEL[parts[0]], color: '#F5F7FA' };
  const c = parts[0], v = parts[1] ?? '';
  return { text: `${SD_COLOR_LABEL[c] ?? c} ${VALUE_LABEL[v] ?? v}`, color: SD_COLOR_HEXES[c] ?? '#F5F7FA' };
}

const DRAW_REASON: Record<string, string> = { no_play: 'no play', draw2: 'Draw Two', wild4: 'Wild Draw Four', challenge: 'lost challenge', caught: 'caught', penalty: 'penalty' };

interface LogLine { key: string; who: number | null; text: string; color?: string; tone?: 'gold' | 'red' }

function logLine(e: GameEvent, i: number, name: (s: number) => string, n: number): LogLine | null {
  const p = Number(e.player);
  switch (e.type) {
    case 'play': { const c = cardText(e.card); return { key: `${i}`, who: p, text: `plays ${c.text}`, color: c.color }; }
    case 'starter': { const c = cardText(e.card); return { key: `${i}`, who: null, text: `Starter card ${c.text}`, color: c.color }; }
    case 'draw': return { key: `${i}`, who: p, text: `draws ${e.n}${e.reason && e.reason !== 'no_play' ? ` (${DRAW_REASON[String(e.reason)] ?? e.reason})` : ''}`, tone: e.reason !== 'no_play' ? 'red' : undefined };
    case 'pass': return { key: `${i}`, who: p, text: 'passes' };
    case 'skip': return { key: `${i}`, who: p, text: 'is skipped' };
    case 'reverse': return { key: `${i}`, who: null, text: n === 2 ? 'Reverse acts as skip' : Number(e.direction) < 0 ? 'Direction reversed: counter clockwise' : 'Direction reversed: clockwise' };
    case 'wild': return { key: `${i}`, who: p, text: `calls ${SD_COLOR_LABEL[String(e.color)] ?? e.color}`, color: SD_COLOR_HEXES[String(e.color)] };
    case 'challenge': return { key: `${i}`, who: p, text: `challenges ${name(Number(e.target))}: ${e.result === 'guilty' ? 'guilty' : 'innocent'}`, tone: 'red' };
    case 'last_call': return { key: `${i}`, who: p, text: 'calls LAST CARD', tone: 'gold' };
    case 'caught': return { key: `${i}`, who: p, text: `caught by ${name(Number(e.by))}: draws 2`, tone: 'red' };
    case 'reshuffle': return { key: `${i}`, who: null, text: `Discard pile reshuffled (${e.n} cards)` };
    case 'win': return { key: `${i}`, who: p, text: 'empties the hand and wins', tone: 'gold' };
    default: return null;
  }
}

export function StackdownHud({ source, tick, small, status, onSelect, follow }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const seats = useMemo(() => seatsOf(source), [source]);
  const accents = useMemo(() => parts.map((p, i) => accentOf(p.loadout, i)), [parts]);
  const name = (s: number) => cleanName(parts[s]?.name ?? `Seat ${s + 1}`);
  const f = tick.frame;
  const ok = f.length >= n * 4 + 7;
  const active = ok ? parts.findIndex((_, s) => sdField(f, s, SDF.Active) > 0) : -1;
  const ci = ok ? sdGlobal(f, n, SDG.Color) : -1;
  const colorId = ci >= 0 ? SD_COLOR_IDS[ci] : null;
  const dir = ok && sdGlobal(f, n, SDG.Direction) < 0 ? -1 : 1;
  const turn = ok ? sdGlobal(f, n, SDG.Turn) : 0;
  const drawPile = ok ? sdGlobal(f, n, SDG.DrawPile) : 0;
  const over = ok && sdGlobal(f, n, SDG.Phase) === 2;
  const [director, setDirector] = useDirector(source);
  const canDirector = hasHands(source);

  const evs = source.eventsUntilNow();
  const log = useMemo(() => {
    const out: LogLine[] = [];
    for (let i = evs.length - 1; i >= 0 && out.length < (small ? 4 : 9); i--) { const l = logLine(evs[i], i, name, n); if (l) out.push(l); }
    return out;
  }, [evs.length, small]); // eslint-disable-line react-hooks/exhaustive-deps

  // callouts: most recent notable event within 1.8 s
  const callout = useMemo(() => {
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      const age = tick.t - e.t;
      if (e.type === 'win') return { kind: 'win' as const, e };
      if (age > 1.8) break;
      if (e.type === 'last_call') return { kind: 'last' as const, e };
      if (e.type === 'caught') return { kind: 'caught' as const, e };
      if (e.type === 'challenge') return { kind: 'challenge' as const, e };
      if (e.type === 'wild') return { kind: 'wild' as const, e };
      if (e.type === 'reverse') return { kind: 'reverse' as const, e };
      if (e.type === 'skip') {
        const prev = evs[i - 1];
        if (prev?.type === 'reverse' && Math.abs(prev.t - e.t) < 1e-3) return { kind: 'reverse' as const, e: prev };
        return { kind: 'skip' as const, e };
      }
    }
    return null;
  }, [evs.length, tick.t]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = source.window;
  const remain = w?.deadlineAt != null ? Math.max(0, (w.deadlineAt - performance.now()) / 1000) : null;

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      {/* top centre: title, turn, colour */}
      <div className="absolute left-1/2 -translate-x-1/2 top-[max(8px,env(safe-area-inset-top))] flex flex-col items-center">
        {!small && <GameTitle game="STACKDOWN" />}
        <div className="mt-2 flex items-stretch gap-px bg-[var(--px-text-2)]/10">
          <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 text-center min-w-[64px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">TURN</div>
            <div className="font-num text-[16px] sm:text-[18px] tabular-nums text-white">{turn || 0}</div>
          </div>
          <div className="bg-[var(--px-ink)]/88 px-3 sm:px-4 py-1.5 min-w-[150px] sm:min-w-[230px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">{over ? 'MATCH OVER' : 'TO PLAY'}</div>
            <div className="font-display font-black text-[17px] sm:text-[22px] leading-tight truncate max-w-[52vw] sm:max-w-[320px]" style={{ color: active >= 0 ? accents[active] : '#F5F7FA' }}>
              {active >= 0 && !over ? name(active).toUpperCase() : over ? 'FINAL' : 'DEALING'}
            </div>
            {remain != null && (
              <div className="mt-1 flex items-center gap-2">
                <div className="h-[3px] flex-1 bg-[var(--px-surface-2)] overflow-hidden"><div className="h-full bg-[#E8B931]" style={{ width: `${Math.min(100, (remain / 20) * 100)}%` }} /></div>
                <span className="font-num text-[11px] tabular-nums text-[#E8B931]">{Math.ceil(remain)}s</span>
              </div>
            )}
          </div>
          <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 flex items-center gap-2">
            <span className="w-4 h-4 rotate-45 border border-white/40" style={{ background: colorId ? SD_COLOR_HEXES[colorId] : '#2a303c', boxShadow: colorId ? `0 0 14px ${SD_COLOR_HEXES[colorId]}` : undefined }} />
            {!small && <div>
              <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">COLOUR</div>
              <div className="text-[12px] font-semibold text-white whitespace-nowrap">{colorId ? SD_COLOR_LABEL[colorId] : 'None yet'}</div>
            </div>}
          </div>
          <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 text-center">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">{small ? 'DIR' : 'DIRECTION'}</div>
            <div className="text-[15px] leading-tight text-white" title={dir > 0 ? 'Clockwise' : 'Counter clockwise'}>{dir > 0 ? '↻' : '↺'}{!small && <span className="ml-1 text-[11px] text-[var(--px-text-2)]">{dir > 0 ? 'Clockwise' : 'Counter'}</span>}</div>
          </div>
        </div>
        <div className="mt-1 flex items-center gap-3 bg-[var(--px-ink)]/75 px-2.5 py-0.5">
          <StatusPill status={status} />
          <span className="text-[10px] tracking-[0.18em] text-[var(--px-muted)]">DECK {drawPile}</span>
        </div>
      </div>

      {/* director view toggle (replay only) */}
      {canDirector && (
        <div className={`absolute right-3 pointer-events-auto ${small ? 'top-[96px]' : 'top-[max(10px,env(safe-area-inset-top))]'}`}>
          <button type="button" onClick={() => setDirector(!director)}
            className={`h-9 px-3 border text-[11px] font-semibold uppercase tracking-[0.16em] ${director ? 'border-[#E8B931] text-[#E8B931] bg-[#E8B931]/10' : 'border-[rgb(var(--px-text-2-rgb)_/_0.2)] text-[var(--px-text-2)] bg-[var(--px-ink)]/80'}`}
            title="Reveal every hand face up (replay only)">
            {director ? 'Director view on' : 'Director view'}
          </button>
        </div>
      )}

      {/* roster */}
      <div className={`absolute left-3 ${small ? 'top-[92px]' : 'top-[132px]'} flex flex-col gap-1 pointer-events-auto`}>
        {seats.map((s) => {
          const cnt = ok ? sdField(f, s, SDF.HandCount) : 0;
          const called = ok && sdField(f, s, SDF.CalledLast) > 0;
          const place = ok ? sdField(f, s, SDF.Place) : 0;
          const isAct = s === active;
          return (
            <button key={s} type="button" onClick={() => onSelect(s)}
              className={`flex items-center gap-2 text-left bg-[var(--px-ink)]/85 border-l-[3px] ${small ? 'px-2 py-1 w-[150px]' : 'px-2.5 py-1.5 w-[220px]'} ${follow === s ? 'ring-1 ring-white/40' : ''}`}
              style={{ borderColor: accents[s], boxShadow: isAct ? `0 0 18px ${accents[s]}55` : undefined }}>
              <span className={`flex-1 min-w-0 truncate font-display font-extrabold ${small ? 'text-[13px]' : 'text-[16px]'}`} style={{ color: isAct ? '#ffffff' : '#C8D0DC' }}>{name(s)}</span>
              {place === 1 && <span className="text-[9px] font-bold tracking-[0.16em] text-[#E8B931]">WIN</span>}
              {called && place !== 1 && <span className="text-[9px] font-bold tracking-[0.16em] text-[#E8B931]">LAST</span>}
              <span className="font-num text-[15px] tabular-nums min-w-[22px] text-right" style={{ color: cnt <= 2 ? '#FF632D' : '#ffffff' }}>{cnt}</span>
            </button>
          );
        })}
      </div>

      {/* play log */}
      {!small && (
        <div className="absolute right-3 top-[64px] w-[280px] flex flex-col gap-px">
          <div className="text-[9px] tracking-[0.24em] text-[var(--px-muted)] bg-[var(--px-ink)]/80 px-2.5 py-1">PLAY LOG</div>
          {log.map((l, k) => (
            <div key={l.key} className="bg-[var(--px-ink)]/78 px-2.5 py-1 text-[11.5px] leading-snug text-[var(--px-text-2)]" style={{ opacity: 1 - k * 0.08 }}>
              {l.who != null && <b className="font-semibold" style={{ color: accents[l.who] }}>{name(l.who)} </b>}
              <span style={{ color: l.tone === 'gold' ? '#E8B931' : l.tone === 'red' ? '#FF6B5B' : l.color ?? undefined }}>{l.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* callouts: slim banners in the band above the pile; they slide in, hold, then fade (never cover the cards) */}
      {callout && callout.kind !== 'win' && (
        <div key={`${callout.e.t}-${callout.kind}`} className="absolute inset-x-0 flex justify-center top-[37%] sm:top-[25.5%]">
          {callout.kind === 'last' && <Callout big="LAST CARD!" sub={name(Number(callout.e.player))} color="#E8B931" />}
          {callout.kind === 'caught' && <Callout big="CAUGHT +2" sub={`${name(Number(callout.e.player))} forgot to call`} color="#FF3B2D" />}
          {callout.kind === 'challenge' && <Callout big={callout.e.result === 'guilty' ? 'CHALLENGE WON' : 'CHALLENGE FAILED'} sub={callout.e.result === 'guilty' ? `${name(Number(callout.e.target))} draws 4` : `${name(Number(callout.e.player))} draws 6`} color="#FF632D" />}
          {callout.kind === 'wild' && <Callout big={`WILD → ${SD_COLOR_LABEL[String(callout.e.color)]?.toUpperCase() ?? 'WILD'}`} sub={name(Number(callout.e.player))} color={SD_COLOR_HEXES[String(callout.e.color)] ?? '#fff'} />}
          {callout.kind === 'reverse' && <Callout big="REVERSE" sub={n === 2 ? 'Acts as skip' : Number(callout.e.direction) < 0 ? 'Counter clockwise' : 'Clockwise'} color="#C8D0DC" />}
          {callout.kind === 'skip' && <Callout big={drawSkip(evs, callout.e) ? '+2' : 'SKIPPED'} sub={name(Number(callout.e.player))} color={drawSkip(evs, callout.e) ? '#FF632D' : '#C8D0DC'} />}
        </div>
      )}
      {callout?.kind === 'win' && (
        <div className={`absolute inset-x-0 ${small ? 'top-[16%]' : 'top-[17%]'} text-center animate-[sdwin_0.5s_ease-out]`}>
          <div className="font-display font-black italic text-[40px] sm:text-[76px] leading-none text-transparent bg-clip-text bg-gradient-to-b from-[#FFF1B8] to-[#E8B931]" style={{ filter: 'drop-shadow(0 0 26px rgba(232,185,49,0.55))' }}>STACKED OUT</div>
          <div className="mt-2 inline-block bg-[var(--px-ink)]/88 border border-[#E8B931]/40 px-4 py-1 font-display font-extrabold text-[18px] sm:text-[24px]" style={{ color: accents[Number(callout.e.player)] }}>
            {n === 4 && source.modeId === '2v2' ? `TEAM ${Number(callout.e.team) + 1} WINS` : `${name(Number(callout.e.player)).toUpperCase()} WINS`}
          </div>
        </div>
      )}
      <style>{'@keyframes sdban{0%{transform:translateY(-14px) scale(1.06);opacity:0}12%{transform:none;opacity:1}78%{opacity:1}100%{opacity:0;transform:translateY(-6px)}}@keyframes sdwin{0%{transform:scale(1.3);opacity:0}100%{transform:none;opacity:1}}'}</style>
    </div>
  );
}

/** a skip that comes from a Draw Two (same instant) reads as "+2" */
function drawSkip(evs: readonly GameEvent[], e: GameEvent): boolean {
  for (let i = evs.length - 1; i >= 0 && evs[i].t >= e.t - 1e-6; i--) {
    const x = evs[i];
    if (x.type === 'draw' && x.reason === 'draw2' && x.player === e.player && Math.abs(x.t - e.t) < 1e-3) return true;
  }
  return false;
}

function Callout({ big, sub, color }: { big: string; sub: string; color: string }) {
  return (
    <div className="relative flex items-stretch animate-[sdban_1.8s_ease-out_forwards]" style={{ filter: `drop-shadow(0 0 18px ${color}55)` }}>
      <div className="w-[6px] sm:w-[8px]" style={{ background: color }} />
      <div className="flex items-center gap-3 sm:gap-4 px-4 sm:px-6 py-1.5 sm:py-2 border-y border-r"
        style={{ background: 'linear-gradient(90deg, rgb(var(--px-ink-rgb) / 0.96), rgba(18,22,32,0.92))', borderColor: `${color}66`, clipPath: 'polygon(0 0, 100% 0, calc(100% - 14px) 100%, 0 100%)' }}>
        <span className="font-display font-black italic leading-none text-[26px] sm:text-[40px] whitespace-nowrap" style={{ color, textShadow: `0 0 22px ${color}99` }}>{big}</span>
        <span className="text-[10px] sm:text-[12px] font-semibold tracking-[0.18em] text-[var(--px-text-2)] uppercase whitespace-nowrap pr-3 max-w-[40vw] truncate">{sub}</span>
      </div>
    </div>
  );
}

export default StackdownHud;
