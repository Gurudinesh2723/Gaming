/** ProxPlay Dots and Boxes HUD: scoreboard with territory bar, turn + clock, line log, chain callouts. */
import { useMemo } from 'react';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { DBF, DBG, dbField, dbHeader, dotsColors, dotsLayout } from './frames';

export function DotsHud({ source, tick, small, status, onSelect, follow }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const f = tick.frame;
  const lay = dotsLayout(f, n);
  const colors = useMemo(() => dotsColors(parts), [parts]);
  const name = (s: number) => cleanName(parts[s]?.name ?? `Player ${s + 1}`);
  const phase = lay ? dbHeader(f, n, DBG.Phase) : 0;
  const over = phase === 2;
  const active = lay ? parts.findIndex((_, s) => dbField(f, s, DBF.Active) > 0) : -1;
  const scores = parts.map((_, s) => (lay ? dbField(f, s, DBF.Score) : 0));
  const total = lay ? lay.B : 25;
  const claimed = scores.reduce((a, b) => a + b, 0);
  const moves = lay ? dbHeader(f, n, DBG.Moves) : 0;
  const evs = source.eventsUntilNow();

  const log = useMemo(() => {
    const out: { key: number; who: number; text: string; tone?: 'gold' | 'red' }[] = [];
    for (let i = evs.length - 1; i >= 0 && out.length < (small ? 3 : 8); i--) {
      const e = evs[i];
      if (e.type === 'line') {
        const b = Number(e.boxes), g = Number(e.gives);
        out.push({ key: i, who: Number(e.player), text: `draws ${String(e.line)}${b ? `: ${b === 2 ? 'double box' : '+1 box'}` : g ? `: hands over ${g}` : ''}`, tone: b ? 'gold' : g ? 'red' : undefined });
      } else if (e.type === 'chain') out.push({ key: i, who: Number(e.player), text: `takes a ${e.length} box chain`, tone: 'gold' });
    }
    return out;
  }, [evs.length, small]); // eslint-disable-line react-hooks/exhaustive-deps

  const callout = useMemo(() => {
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      if (e.type === 'win' || e.type === 'draw') return { kind: e.type, e } as const;
      if (tick.t - e.t > 1.7) break;
      if (e.type === 'chain') return { kind: 'chain', e } as const;
      if (e.type === 'double') return { kind: 'double', e } as const;
      if (e.type === 'box' && Number(e.streak) >= 3) return { kind: 'streak', e } as const;
      if (e.type === 'line' && Number(e.gives) >= 3) return { kind: 'handout', e } as const;
    }
    return null;
  }, [evs.length, tick.t]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = source.window;
  const remain = w?.deadlineAt != null ? Math.max(0, (w.deadlineAt - performance.now()) / 1000) : null;
  const order = parts.map((_, i) => i);

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <div className="absolute left-1/2 -translate-x-1/2 top-[max(8px,env(safe-area-inset-top))] flex flex-col items-center">
        {!small && <GameTitle game="DOTS AND BOXES" />}
        <div className="mt-2 flex items-stretch gap-px bg-[var(--px-text-2)]/10">
          <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 text-center min-w-[64px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">LINES</div>
            <div className="font-num text-[16px] sm:text-[18px] tabular-nums text-white">{moves}<span className="text-[11px] text-[#6B7383]">/{lay ? lay.L : 60}</span></div>
          </div>
          <div className="bg-[var(--px-ink)]/88 px-3 sm:px-4 py-1.5 min-w-[150px] sm:min-w-[230px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">{over ? 'MATCH OVER' : active >= 0 && dbField(f, active, DBF.Streak) > 0 ? 'BONUS TURN' : 'TO DRAW'}</div>
            <div className="font-display font-black text-[17px] sm:text-[22px] leading-tight truncate max-w-[52vw] sm:max-w-[320px]" style={{ color: active >= 0 && !over ? colors[active] : '#F5F7FA' }}>
              {over ? 'FINAL' : active >= 0 ? name(active).toUpperCase() : 'GRID ONLINE'}
            </div>
            {remain != null && (
              <div className="mt-1 flex items-center gap-2">
                <div className="h-[3px] flex-1 bg-[var(--px-surface-2)] overflow-hidden"><div className="h-full" style={{ width: `${Math.min(100, (remain / 20) * 100)}%`, background: active >= 0 ? colors[active] : '#E8B931' }} /></div>
                <span className="font-num text-[11px] tabular-nums text-[#E8B931]">{Math.ceil(remain)}s</span>
              </div>
            )}
          </div>
          <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 text-center min-w-[64px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">BOXES</div>
            <div className="font-num text-[16px] sm:text-[18px] tabular-nums text-white">{total - claimed}<span className="text-[11px] text-[#6B7383]"> left</span></div>
          </div>
        </div>
        {/* territory bar */}
        <div className="mt-1 flex h-[5px] w-[min(70vw,380px)] bg-[#141923] overflow-hidden">
          {order.map((s) => <div key={s} className="h-full transition-[width] duration-300" style={{ width: `${(scores[s] / total) * 100}%`, background: colors[s], boxShadow: `0 0 8px ${colors[s]}` }} />)}
        </div>
        <div className="mt-1 flex items-center gap-3 bg-[var(--px-ink)]/75 px-2.5 py-0.5">
          <StatusPill status={status} />
          <span className="text-[10px] tracking-[0.18em] text-[var(--px-muted)]">{lay ? `${lay.rows} x ${lay.cols} GRID` : 'GRID'}</span>
        </div>
      </div>

      <div className={`absolute left-3 ${small ? 'top-[100px]' : 'top-[140px]'} flex flex-col gap-1 pointer-events-auto`}>
        {order.map((s) => {
          const isAct = s === active && !over;
          const place = lay ? dbField(f, s, DBF.Place) : 0;
          const streak = lay ? dbField(f, s, DBF.Streak) : 0;
          return (
            <button key={s} type="button" onClick={() => onSelect(s)}
              className={`flex items-center gap-2 text-left bg-[var(--px-ink)]/85 border-l-[3px] ${small ? 'px-2 py-1 w-[156px]' : 'px-2.5 py-1.5 w-[230px]'} ${follow === s ? 'ring-1 ring-white/40' : ''}`}
              style={{ borderColor: colors[s], boxShadow: isAct ? `0 0 18px ${colors[s]}66` : undefined }}>
              <span className="w-2.5 h-2.5 rotate-45 shrink-0" style={{ background: colors[s], boxShadow: `0 0 8px ${colors[s]}` }} />
              <span className={`flex-1 min-w-0 truncate font-display font-extrabold ${small ? 'text-[13px]' : 'text-[16px]'}`} style={{ color: isAct ? '#ffffff' : '#C8D0DC' }}>{name(s)}</span>
              {place === 1 && over && <span className="text-[9px] font-bold tracking-[0.16em] text-[#E8B931]">WIN</span>}
              {isAct && streak > 0 && <span className="text-[9px] font-bold tracking-[0.12em]" style={{ color: colors[s] }}>x{streak}</span>}
              <span className="font-num text-[16px] tabular-nums min-w-[24px] text-right text-white">{scores[s]}</span>
            </button>
          );
        })}
      </div>

      {!small && (
        <div className="absolute right-3 top-[64px] w-[260px] flex flex-col gap-px">
          <div className="text-[9px] tracking-[0.24em] text-[var(--px-muted)] bg-[var(--px-ink)]/80 px-2.5 py-1">LINE LOG</div>
          {log.map((l, k) => (
            <div key={l.key} className="bg-[var(--px-ink)]/78 px-2.5 py-1 text-[11.5px] leading-snug text-[var(--px-text-2)]" style={{ opacity: 1 - k * 0.09 }}>
              <b className="font-semibold" style={{ color: colors[l.who] }}>{name(l.who)} </b>
              <span style={{ color: l.tone === 'gold' ? '#E8B931' : l.tone === 'red' ? '#FF6B5B' : undefined }}>{l.text}</span>
            </div>
          ))}
        </div>
      )}

      {callout && callout.kind !== 'win' && callout.kind !== 'draw' && (
        <div key={`${callout.e.t}-${callout.kind}`} className="absolute inset-x-0 flex justify-center top-[34%] sm:top-[23%]">
          {callout.kind === 'chain' && <Callout big={`CHAIN x${callout.e.length}`} sub={name(Number(callout.e.player))} color={colors[Number(callout.e.player)]} />}
          {callout.kind === 'double' && <Callout big="DOUBLE BOX" sub={name(Number(callout.e.player))} color={colors[Number(callout.e.player)]} />}
          {callout.kind === 'streak' && <Callout big={`${callout.e.streak} IN A ROW`} sub={name(Number(callout.e.player))} color={colors[Number(callout.e.player)]} />}
          {callout.kind === 'handout' && <Callout big={`${callout.e.gives} BOX HANDOUT`} sub={`${name(Number(callout.e.player))} opens a chain`} color="#FF6B5B" />}
        </div>
      )}
      {(callout?.kind === 'win' || callout?.kind === 'draw') && (
        <div className={`absolute inset-x-0 ${small ? 'top-[16%]' : 'top-[17%]'} text-center animate-[dbwin_0.5s_ease-out]`}>
          <div className="font-display font-black italic text-[40px] sm:text-[76px] leading-none text-transparent bg-clip-text bg-gradient-to-b from-white to-[#7FD3FF]" style={{ filter: 'drop-shadow(0 0 26px rgba(43,217,255,0.55))' }}>
            {callout.kind === 'win' ? 'GRID OWNED' : 'DEAD HEAT'}
          </div>
          <div className="mt-2 inline-block bg-[var(--px-ink)]/88 border border-[#7FD3FF]/40 px-4 py-1 font-display font-extrabold text-[16px] sm:text-[22px]" style={{ color: callout.kind === 'win' ? colors[Number(callout.e.player)] : '#C8D0DC' }}>
            {callout.kind === 'win' ? `${name(Number(callout.e.player)).toUpperCase()} WINS ${scores.join(' : ')}` : `SHARED TOP SCORE ${scores.join(' : ')}`}
          </div>
        </div>
      )}
      <style>{'@keyframes dbban{0%{transform:translateY(-14px) scale(1.06);opacity:0}12%{transform:none;opacity:1}78%{opacity:1}100%{opacity:0;transform:translateY(-6px)}}@keyframes dbwin{0%{transform:scale(1.3);opacity:0}100%{transform:none;opacity:1}}'}</style>
    </div>
  );
}

function Callout({ big, sub, color }: { big: string; sub: string; color: string }) {
  return (
    <div className="relative flex items-stretch animate-[dbban_1.7s_ease-out_forwards]" style={{ filter: `drop-shadow(0 0 18px ${color}55)` }}>
      <div className="w-[6px] sm:w-[8px]" style={{ background: color }} />
      <div className="flex items-center gap-3 sm:gap-4 px-4 sm:px-6 py-1.5 sm:py-2 border-y border-r"
        style={{ background: 'linear-gradient(90deg, rgb(var(--px-ink-rgb) / 0.96), rgba(18,22,32,0.92))', borderColor: `${color}66`, clipPath: 'polygon(0 0, 100% 0, calc(100% - 14px) 100%, 0 100%)' }}>
        <span className="font-display font-black italic leading-none text-[26px] sm:text-[40px] whitespace-nowrap" style={{ color, textShadow: `0 0 22px ${color}99` }}>{big}</span>
        <span className="text-[10px] sm:text-[12px] font-semibold tracking-[0.18em] text-[var(--px-text-2)] uppercase whitespace-nowrap pr-3 max-w-[40vw] truncate">{sub}</span>
      </div>
    </div>
  );
}

export default DotsHud;
