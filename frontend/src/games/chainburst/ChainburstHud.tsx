/** ProxPlay Chain Burst HUD: round + turn banner with countdown, colour roster (orbs, cells, alive), chain feed, callouts. */
import { useMemo } from 'react';
import type { GameEvent } from '@vortrix/sim';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { CBF, CBG, CB_PHASE, CB_SHORT, cbField, cbGlobal, colorsOf, gridOf } from './frames';

interface Line { key: string; who: number; text: string; tone?: 'gold' | 'red' }

function line(e: GameEvent, i: number, name: (s: number) => string): Line | null {
  const p = Number(e.player);
  switch (e.type) {
    case 'chain': {
      const elim = Array.isArray(e.eliminated) ? (e.eliminated as number[]) : [];
      return { key: `${i}`, who: p, text: `chain of ${e.waves} wave${e.waves === 1 ? '' : 's'}, ${e.captured} cell${e.captured === 1 ? '' : 's'} taken${elim.length ? `, knocks out ${elim.map(name).join(' and ')}` : ''}`, tone: Number(e.waves) >= 6 ? 'gold' : undefined };
    }
    case 'eliminated': return { key: `${i}`, who: p, text: `eliminated (place ${e.place})`, tone: 'red' };
    case 'win': return { key: `${i}`, who: p, text: e.reason === 'last_colour_standing' ? 'is the last colour standing' : 'leads at the round cap', tone: 'gold' };
    case 'comeback': return { key: `${i}`, who: p, text: 'comes back to take the lead', tone: 'gold' };
    default: return null;
  }
}

export function ChainburstHud({ source, tick, small, status, onSelect, follow }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const colors = colorsOf(source);
  const grid = useMemo(() => gridOf(source), [source]);
  const name = (s: number) => cleanName(parts[s]?.name ?? `Player ${s + 1}`);
  const f = tick.frame;
  const ok = f.length >= n * 5 + 8;
  const active = ok ? parts.findIndex((_, s) => cbField(f, s, CBF.Active) > 0) : -1;
  const round = ok ? cbGlobal(f, n, CBG.Round) : 0;
  const phase = ok ? cbGlobal(f, n, CBG.Phase) : 0;
  const over = phase === CB_PHASE.Ended;
  const overcharge = ok && cbGlobal(f, n, CBG.Overcharge) > 0;
  const wave = ok ? cbGlobal(f, n, CBG.Wave) : 0;
  const totalOrbs = ok ? parts.reduce((a, _, s) => a + cbField(f, s, CBF.Orbs), 0) : 0;
  const order = useMemo(() => parts.map((_, s) => s), [parts]);
  const ranked = ok ? [...order].sort((a, b) => (cbField(f, b, CBF.Alive) - cbField(f, a, CBF.Alive)) || (cbField(f, b, CBF.Orbs) - cbField(f, a, CBF.Orbs)) || (cbField(f, a, CBF.Place) - cbField(f, b, CBF.Place)) || a - b) : order;
  const alive = ok ? parts.filter((_, s) => cbField(f, s, CBF.Alive) > 0).length : n;

  const evs = source.eventsUntilNow();
  const feed = useMemo(() => {
    const out: Line[] = [];
    for (let i = evs.length - 1; i >= 0 && out.length < 7; i--) { const l = line(evs[i], i, name); if (l) out.push(l); }
    return out;
  }, [evs.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const callout = useMemo(() => {
    for (let i = evs.length - 1; i >= Math.max(0, evs.length - 4); i--) {
      const e = evs[i];
      if (e.type === 'win' || (e.type === 'end' && e.winner == null)) return { e, kind: 'win' as const };
    }
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      if (tick.t - e.t > 2.2) break;
      if (e.type === 'eliminated') {
        const same = evs.filter((x) => x.type === 'eliminated' && Math.abs(x.t - e.t) < 1e-3).length;
        return { e, kind: same > 1 ? 'multi' as const : 'elim' as const, same };
      }
      if (e.type === 'chain' && Number(e.waves) >= 6) return { e, kind: 'mega' as const };
      if (e.type === 'overcharge') return { e, kind: 'overcharge' as const };
      if (e.type === 'comeback') return { e, kind: 'comeback' as const };
    }
    return null;
  }, [evs.length, tick.t]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = source.window;
  const remain = w?.deadlineAt != null ? Math.max(0, (w.deadlineAt - performance.now()) / 1000) : null;
  const dense = small || n > 6;

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      {/* top centre: title, round, turn */}
      <div className="absolute left-1/2 -translate-x-1/2 top-[max(8px,env(safe-area-inset-top))] flex flex-col items-center">
        {!small && <GameTitle game={CB_SHORT} />}
        <div className="mt-2 flex items-stretch gap-px bg-[var(--px-text-2)]/10">
          <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 text-center min-w-[64px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">ROUND</div>
            <div className="font-num text-[16px] sm:text-[18px] tabular-nums text-white">{round || 1}<span className="text-[11px] text-[var(--px-muted)]">{grid.roundCap ? ` / ${grid.roundCap}` : ''}</span></div>
          </div>
          <div className="bg-[var(--px-ink)]/88 px-3 sm:px-4 py-1.5 min-w-[150px] sm:min-w-[230px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">{over ? 'MATCH OVER' : wave > 0 ? `CHAIN WAVE ${wave}` : 'TO PLAY'}</div>
            <div className="font-display font-black text-[17px] sm:text-[22px] leading-tight truncate max-w-[52vw] sm:max-w-[320px]" style={{ color: active >= 0 && !over ? colors[active] : '#F5F7FA', textShadow: active >= 0 && !over ? `0 0 16px ${colors[active]}66` : undefined }}>
              {over ? 'FINAL' : active >= 0 ? name(active).toUpperCase() : 'POWERING UP'}
            </div>
            {remain != null && (
              <div className="mt-1 flex items-center gap-2">
                <div className="h-[3px] flex-1 bg-[var(--px-surface-2)] overflow-hidden"><div className="h-full" style={{ width: `${Math.min(100, (remain / 8) * 100)}%`, background: active >= 0 ? colors[active] : '#E8B931' }} /></div>
                <span className="font-num text-[11px] tabular-nums text-[#E8B931]">{Math.ceil(remain)}s</span>
              </div>
            )}
          </div>
          <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 text-center">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">ALIVE</div>
            <div className="font-num text-[16px] sm:text-[18px] tabular-nums text-white">{alive}<span className="text-[11px] text-[var(--px-muted)]"> / {n}</span></div>
          </div>
        </div>
        <div className="mt-1 flex items-center gap-3 bg-[var(--px-ink)]/75 px-2.5 py-0.5">
          <StatusPill status={status} />
          <span className="text-[10px] tracking-[0.18em] text-[var(--px-muted)]">{grid.rows} × {grid.cols}</span>
          {overcharge ? <span className="text-[10px] font-bold tracking-[0.18em] text-[#FFD23F] animate-pulse">OVERCHARGE ×2</span>
            : grid.overchargeFrom ? <span className="text-[10px] tracking-[0.18em] text-[var(--px-muted)]">OVERCHARGE R{grid.overchargeFrom}</span> : null}
        </div>
      </div>

      {/* roster */}
      <div className={`absolute left-2 sm:left-3 ${small ? 'top-[92px]' : 'top-[128px]'} flex flex-col gap-[3px] pointer-events-auto max-h-[calc(100%-240px)] overflow-y-auto`}>
        {(small && n > 6 ? ranked.filter((s) => !ok || cbField(f, s, CBF.Alive) > 0) : ranked).map((s) => {
          const orbs = ok ? cbField(f, s, CBF.Orbs) : 0;
          const cells = ok ? cbField(f, s, CBF.Cells) : 0;
          const dead = ok && cbField(f, s, CBF.Alive) === 0;
          const place = ok ? cbField(f, s, CBF.Place) : 0;
          const isAct = s === active && !over;
          const share = totalOrbs > 0 ? orbs / totalOrbs : 0;
          return (
            <button key={s} type="button" onClick={() => onSelect(s)}
              className={`relative flex items-center gap-2 text-left bg-[var(--px-ink)]/85 ${small ? 'px-1.5 py-[2px] w-[118px]' : dense ? 'px-2 py-[3px] w-[188px]' : 'px-2.5 py-1.5 w-[220px]'} ${follow === s ? 'ring-1 ring-white/40' : ''}`}
              style={{ opacity: dead ? 0.42 : 1, boxShadow: isAct ? `0 0 18px ${colors[s]}66, inset 0 0 0 1px ${colors[s]}aa` : undefined }}>
              <span className="shrink-0 rounded-full" style={{ width: dense ? 10 : 12, height: dense ? 10 : 12, background: `radial-gradient(circle at 35% 35%, #fff, ${colors[s]} 45%, ${colors[s]}55)`, boxShadow: dead ? undefined : `0 0 8px ${colors[s]}` }} />
              <span className={`flex-1 min-w-0 truncate font-display font-extrabold ${small ? 'text-[10.5px]' : dense ? 'text-[12px]' : 'text-[15px]'} ${dead ? 'line-through decoration-1' : ''}`} style={{ color: isAct ? '#fff' : '#C8D0DC' }}>{name(s)}</span>
              {place === 1 && <span className="text-[9px] font-bold tracking-[0.14em] text-[#E8B931]">WIN</span>}
              {dead && place > 1 && <span className="text-[9px] font-semibold tracking-[0.1em] text-[var(--px-muted)]">#{place}</span>}
              {!dead && <span className={`font-num tabular-nums text-right ${dense ? 'text-[12px] min-w-[24px]' : 'text-[15px] min-w-[28px]'}`} style={{ color: colors[s] }} title={`${orbs} orbs on ${cells} cells`}>{orbs}</span>}
              {!dense && !dead && <span className="font-num text-[10px] tabular-nums text-[var(--px-muted)] min-w-[30px] text-right">{cells}c</span>}
              {!dead && <span className="absolute left-0 bottom-0 h-[2px]" style={{ width: `${share * 100}%`, background: colors[s] }} />}
            </button>
          );
        })}
      </div>

      {/* chain feed */}
      {!small && (
        <div className="absolute right-3 top-[64px] w-[290px] flex flex-col gap-px">
          <div className="text-[9px] tracking-[0.24em] text-[var(--px-muted)] bg-[var(--px-ink)]/80 px-2.5 py-1">REACTOR LOG</div>
          {feed.map((l, k) => (
            <div key={l.key} className="bg-[var(--px-ink)]/78 px-2.5 py-1 text-[11.5px] leading-snug text-[var(--px-text-2)]" style={{ opacity: 1 - k * 0.09 }}>
              <b className="font-semibold" style={{ color: colors[l.who] }}>{name(l.who)} </b>
              <span style={{ color: l.tone === 'gold' ? '#FFD23F' : l.tone === 'red' ? '#FF6B5B' : undefined }}>{l.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* callouts */}
      {callout && callout.kind !== 'win' && (
        <div key={`${callout.e.t}-${callout.kind}`} className={`absolute inset-x-0 flex justify-center ${small ? 'bottom-[150px]' : 'top-[150px]'}`}>
          {callout.kind === 'mega' && <Callout big={`MEGA CHAIN ×${callout.e.waves}`} sub={`${name(Number(callout.e.player))} · ${callout.e.captured} cells`} color={colors[Number(callout.e.player)]} />}
          {callout.kind === 'elim' && <Callout big="ELIMINATED" sub={name(Number(callout.e.player))} color="#FF3B4E" />}
          {callout.kind === 'multi' && <Callout big={`${callout.same} KNOCKED OUT`} sub={`by ${name(Number(callout.e.by))}`} color={colors[Number(callout.e.by)]} />}
          {callout.kind === 'overcharge' && <Callout big="OVERCHARGE" sub="every placement adds 2 orbs" color="#FFD23F" />}
          {callout.kind === 'comeback' && <Callout big="COMEBACK" sub={`${name(Number(callout.e.player))} takes the lead`} color={colors[Number(callout.e.player)]} />}
        </div>
      )}
      {callout?.kind === 'win' && (
        <div className={`absolute inset-x-0 ${small ? 'top-[15%]' : 'top-[16%]'} text-center animate-[cbwin_0.5s_ease-out]`}>
          {callout.e.type === 'win' ? (
            <>
              <div className="font-display font-black italic text-[34px] sm:text-[68px] leading-none text-transparent bg-clip-text" style={{ backgroundImage: `linear-gradient(180deg, #ffffff, ${colors[Number(callout.e.player)]})`, filter: `drop-shadow(0 0 26px ${colors[Number(callout.e.player)]}99)` }}>
                {callout.e.reason === 'last_colour_standing' ? 'LAST COLOUR STANDING' : 'REACTOR CHAMPION'}
              </div>
              <div className="mt-2 inline-block bg-[var(--px-ink)]/88 border px-4 py-1 font-display font-extrabold text-[18px] sm:text-[24px]" style={{ color: colors[Number(callout.e.player)], borderColor: `${colors[Number(callout.e.player)]}66` }}>
                {name(Number(callout.e.player)).toUpperCase()} WINS
              </div>
            </>
          ) : <div className="font-display font-black italic text-[34px] sm:text-[60px] text-white">DEAD HEAT</div>}
        </div>
      )}
      <style>{'@keyframes cbban{0%{transform:translateY(-14px) scale(1.06);opacity:0}12%{transform:none;opacity:1}78%{opacity:1}100%{opacity:0;transform:translateY(-6px)}}@keyframes cbwin{0%{transform:scale(1.3);opacity:0}100%{transform:none;opacity:1}}'}</style>
    </div>
  );
}

function Callout({ big, sub, color }: { big: string; sub: string; color: string }) {
  return (
    <div className="relative flex items-stretch animate-[cbban_2.2s_ease-out_forwards]" style={{ filter: `drop-shadow(0 0 18px ${color}55)` }}>
      <div className="w-[6px] sm:w-[8px]" style={{ background: color }} />
      <div className="flex items-center gap-3 sm:gap-4 px-4 sm:px-6 py-1.5 sm:py-2 border-y border-r"
        style={{ background: 'linear-gradient(90deg, rgb(var(--px-ink-rgb) / 0.96), rgba(18,22,32,0.92))', borderColor: `${color}66`, clipPath: 'polygon(0 0, 100% 0, calc(100% - 14px) 100%, 0 100%)' }}>
        <span className="font-display font-black italic leading-none text-[24px] sm:text-[38px] whitespace-nowrap" style={{ color, textShadow: `0 0 22px ${color}99` }}>{big}</span>
        <span className="text-[10px] sm:text-[12px] font-semibold tracking-[0.18em] text-[var(--px-text-2)] uppercase whitespace-nowrap pr-3 max-w-[40vw] truncate">{sub}</span>
      </div>
    </div>
  );
}

export default ChainburstHud;
