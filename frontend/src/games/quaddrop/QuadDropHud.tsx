/** ProxPlay Quad Drop HUD: turn banner with countdown, roster (disc colour, pops, open threes), move log, callouts. */
import { useMemo } from 'react';
import type { GameEvent } from '@vortrix/sim';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { QDF, QDG, qdDims, qdField, qdGlobal, orderOf, sideColors } from './frames';

interface LogLine { key: string; who: number | null; text: string; tone?: 'gold' | 'red' | 'blue' }

function logLine(e: GameEvent, i: number, name: (s: number) => string): LogLine | null {
  const p = Number(e.player);
  switch (e.type) {
    case 'drop': return { key: `${i}`, who: p, text: `drops in column ${Number(e.column) + 1}` };
    case 'pop': return { key: `${i}`, who: p, text: `pops column ${Number(e.column) + 1} (${e.popsLeft} left)`, tone: 'blue' };
    case 'pass': return { key: `${i}`, who: p, text: 'has no move and passes' };
    case 'block': return { key: `${i}`, who: p, text: `blocks ${name(Number(e.against))}`, tone: 'gold' };
    case 'threat': return { key: `${i}`, who: p, text: e.double ? 'sets up a DOUBLE THREAT' : `threatens column ${(e.columns as number[]).map((c) => c + 1).join(', ')}`, tone: 'red' };
    case 'win': return { key: `${i}`, who: p, text: e.reason === 'turn_limit' || e.reason === 'board_full' ? 'wins on open lines' : 'lines up four', tone: 'gold' };
    case 'setup': return { key: `${i}`, who: null, text: `${e.cols} x ${e.rows} tower, ${(e.blockers as unknown[]).length} blocker shards` };
    default: return null;
  }
}

export function QuadDropHud({ source, tick, small, status, onSelect, follow }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const order = useMemo(() => orderOf(source), [source, tick.n > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const colors = useMemo(() => sideColors(source), [source]);
  const name = (s: number) => cleanName(parts[s]?.name ?? `Player ${s + 1}`);
  const f = tick.frame;
  const dims = qdDims(f, n);
  const ok = !!dims;
  const active = ok ? parts.findIndex((_, s) => qdField(f, s, QDF.Active) > 0) : -1;
  const turn = ok ? qdGlobal(f, n, QDG.Turn) : 0;
  const over = ok && qdGlobal(f, n, QDG.Phase) === 2;
  const team2 = source.modeId === '2v2';

  const evs = source.eventsUntilNow();
  const log = useMemo(() => {
    const out: LogLine[] = [];
    for (let i = evs.length - 1; i >= 0 && out.length < (small ? 3 : 8); i--) { const l = logLine(evs[i], i, name); if (l) out.push(l); }
    return out;
  }, [evs.length, small]); // eslint-disable-line react-hooks/exhaustive-deps

  const callout = useMemo(() => {
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      if (e.type === 'win' || (e.type === 'end' && e.winner == null)) return { kind: 'win' as const, e };
      if (e.type === 'end') continue;
      if (tick.t - e.t > 1.8) break;
      if (e.type === 'threat') return { kind: 'threat' as const, e };
      if (e.type === 'block') return { kind: 'block' as const, e };
      if (e.type === 'pop') return { kind: 'pop' as const, e };
    }
    return null;
  }, [evs.length, tick.t]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = source.window;
  const remain = w?.deadlineAt != null ? Math.max(0, (w.deadlineAt - performance.now()) / 1000) : null;
  const winE = callout?.kind === 'win' ? callout.e : null;

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <div className="absolute left-1/2 -translate-x-1/2 top-[max(8px,env(safe-area-inset-top))] flex flex-col items-center">
        {!small && <GameTitle game="QUAD DROP" />}
        <div className="mt-2 flex items-stretch gap-px bg-[var(--px-text-2)]/10">
          <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 text-center min-w-[64px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">TURN</div>
            <div className="font-num text-[16px] sm:text-[18px] tabular-nums text-white">{turn || 0}</div>
          </div>
          <div className="bg-[var(--px-ink)]/88 px-3 sm:px-4 py-1.5 min-w-[150px] sm:min-w-[230px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">{over ? 'MATCH OVER' : 'TO DROP'}</div>
            <div className="flex items-center gap-2">
              {active >= 0 && !over && <span className="inline-block size-3 rounded-full" style={{ background: colors[active], boxShadow: `0 0 12px ${colors[active]}` }} />}
              <div className="font-display font-black text-[17px] sm:text-[22px] leading-tight truncate max-w-[52vw] sm:max-w-[300px]" style={{ color: active >= 0 && !over ? colors[active] : '#F5F7FA' }}>
                {active >= 0 && !over ? name(active).toUpperCase() : over ? 'FINAL' : 'CHARGING'}
              </div>
            </div>
            {remain != null && (
              <div className="mt-1 flex items-center gap-2">
                <div className="h-[3px] flex-1 bg-[var(--px-surface-2)] overflow-hidden"><div className="h-full" style={{ width: `${Math.min(100, (remain / 20) * 100)}%`, background: active >= 0 ? colors[active] : '#22D3EE' }} /></div>
                <span className="font-num text-[11px] tabular-nums text-[var(--px-text-2)]">{Math.ceil(remain)}s</span>
              </div>
            )}
          </div>
          {!small && dims && (
            <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 text-center">
              <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">TOWER</div>
              <div className="text-[13px] font-semibold text-white whitespace-nowrap">{dims.cols} x {dims.rows}</div>
            </div>
          )}
        </div>
        <div className="mt-1 flex items-center gap-3 bg-[var(--px-ink)]/75 px-2.5 py-0.5">
          <StatusPill status={status} />
          <span className="text-[10px] tracking-[0.18em] text-[var(--px-muted)]">FOUR IN A ROW WINS</span>
        </div>
      </div>

      {/* roster in turn order */}
      <div className={`absolute left-3 ${small ? 'top-[92px]' : 'top-[132px]'} flex flex-col gap-1 pointer-events-auto`}>
        {order.map((s) => {
          const pops = ok ? qdField(f, s, QDF.PopsLeft) : 0;
          const threes = ok ? qdField(f, s, QDF.Threes) : 0;
          const place = ok ? qdField(f, s, QDF.Place) : 0;
          const isAct = s === active && !over;
          return (
            <button key={s} type="button" onClick={() => onSelect(s)}
              className={`flex items-center gap-2 text-left bg-[var(--px-ink)]/85 border-l-[3px] ${small ? 'px-2 py-1 w-[156px]' : 'px-2.5 py-1.5 w-[232px]'} ${follow === s ? 'ring-1 ring-white/40' : ''}`}
              style={{ borderColor: colors[s], boxShadow: isAct ? `0 0 18px ${colors[s]}66` : undefined }}>
              <span className="size-3.5 shrink-0 rounded-full border border-white/30" style={{ background: colors[s], boxShadow: isAct ? `0 0 10px ${colors[s]}` : undefined }} />
              <span className={`flex-1 min-w-0 truncate font-display font-extrabold ${small ? 'text-[13px]' : 'text-[16px]'}`} style={{ color: isAct ? '#ffffff' : '#C8D0DC' }}>{name(s)}</span>
              {place === 1 && <span className="text-[9px] font-bold tracking-[0.16em] text-[#E8B931]">WIN</span>}
              {!small && place !== 1 && threes > 0 && <span className="text-[9px] font-bold tracking-[0.12em] text-[#FF6B5B]" title="Open threes">{threes} OPEN</span>}
              <span className="flex gap-[3px]" title={`${pops} pops left`}>
                {Array.from({ length: Math.max(pops, 0) }, (_, k) => <span key={k} className="block size-[6px] rotate-45 bg-[#7FD3FF]" />)}
              </span>
            </button>
          );
        })}
        {team2 && !small && <div className="mt-1 text-[10px] tracking-[0.16em] text-[var(--px-muted)] bg-[var(--px-ink)]/70 px-2 py-0.5">PARTNERS SHARE LINES</div>}
      </div>

      {!small && (
        <div className="absolute right-3 top-[64px] w-[270px] flex flex-col gap-px">
          <div className="text-[9px] tracking-[0.24em] text-[var(--px-muted)] bg-[var(--px-ink)]/80 px-2.5 py-1">MOVES</div>
          {log.map((l, k) => (
            <div key={l.key} className="bg-[var(--px-ink)]/78 px-2.5 py-1 text-[11.5px] leading-snug text-[var(--px-text-2)]" style={{ opacity: 1 - k * 0.08 }}>
              {l.who != null && <b className="font-semibold" style={{ color: colors[l.who] }}>{name(l.who)} </b>}
              <span style={{ color: l.tone === 'gold' ? '#E8B931' : l.tone === 'red' ? '#FF6B5B' : l.tone === 'blue' ? '#7FD3FF' : undefined }}>{l.text}</span>
            </div>
          ))}
        </div>
      )}

      {callout && callout.kind !== 'win' && (
        <div key={`${callout.e.t}-${callout.kind}`} className="absolute inset-x-0 flex justify-center top-[70%] sm:top-[74%]">
          {callout.kind === 'threat' && <Callout big={callout.e.double ? 'DOUBLE THREAT' : 'THREAT'} sub={name(Number(callout.e.player))} color={colors[Number(callout.e.player)] ?? '#FF6B5B'} />}
          {callout.kind === 'block' && <Callout big="BLOCKED" sub={`${name(Number(callout.e.player))} shuts the line`} color="#E8B931" />}
          {callout.kind === 'pop' && <Callout big="POP" sub={`${name(Number(callout.e.player))} pulls column ${Number(callout.e.column) + 1}`} color="#7FD3FF" />}
        </div>
      )}
      {winE && (
        <div className={`absolute inset-x-0 ${small ? 'top-[15%]' : 'top-[16%]'} text-center animate-[qdwin_0.5s_ease-out]`}>
          <div className="font-display font-black italic text-[38px] sm:text-[72px] leading-none text-transparent bg-clip-text bg-gradient-to-b from-[#E8FDFF] to-[#22D3EE]" style={{ filter: 'drop-shadow(0 0 26px rgba(34,211,238,0.55))' }}>
            {winE.type === 'end' ? 'TOWER DRAWN' : winE.reason === 'four_in_a_row' ? 'FOUR IN A ROW' : winE.reason === 'gifted_line' ? 'GIFTED LINE' : 'ON OPEN LINES'}
          </div>
          {winE.type === 'win' && (
            <div className="mt-2 inline-block bg-[var(--px-ink)]/88 border border-[#22D3EE]/40 px-4 py-1 font-display font-extrabold text-[18px] sm:text-[24px]" style={{ color: colors[Number(winE.player)] }}>
              {team2 ? `TEAM ${Number(winE.team) + 1} WINS` : `${name(Number(winE.player)).toUpperCase()} WINS`}
            </div>
          )}
        </div>
      )}
      <style>{'@keyframes qdban{0%{transform:translateY(14px) scale(1.06);opacity:0}12%{transform:none;opacity:1}78%{opacity:1}100%{opacity:0;transform:translateY(6px)}}@keyframes qdwin{0%{transform:scale(1.3);opacity:0}100%{transform:none;opacity:1}}'}</style>
    </div>
  );
}

function Callout({ big, sub, color }: { big: string; sub: string; color: string }) {
  return (
    <div className="relative flex items-stretch animate-[qdban_1.8s_ease-out_forwards]" style={{ filter: `drop-shadow(0 0 18px ${color}55)` }}>
      <div className="w-[6px] sm:w-[8px]" style={{ background: color }} />
      <div className="flex items-center gap-3 sm:gap-4 px-4 sm:px-6 py-1.5 sm:py-2 border-y border-r"
        style={{ background: 'linear-gradient(90deg, rgb(var(--px-ink-rgb) / 0.96), rgba(18,22,32,0.92))', borderColor: `${color}66`, clipPath: 'polygon(0 0, 100% 0, calc(100% - 14px) 100%, 0 100%)' }}>
        <span className="font-display font-black italic leading-none text-[24px] sm:text-[38px] whitespace-nowrap" style={{ color, textShadow: `0 0 22px ${color}99` }}>{big}</span>
        <span className="text-[10px] sm:text-[12px] font-semibold tracking-[0.18em] text-[var(--px-text-2)] uppercase whitespace-nowrap pr-3 max-w-[44vw] truncate">{sub}</span>
      </div>
    </div>
  );
}

export default QuadDropHud;
