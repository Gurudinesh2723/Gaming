/** ProxPlay Fleet Strike HUD: turn + salvo banner with countdown, fleet roster with ship status, salvo log, callouts. */
import { useMemo } from 'react';
import type { GameEvent } from '@vortrix/sim';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { FSF, FSG, FS_FLIGHT, FS_SHIP_LABEL, FS_SHIP_LEN, fleetColors, fsEvents, fsField, fsGlobal, fsOk, fsOrder, replayFleets, useFsDirector } from './frames';

interface LogLine { key: string; who: number | null; text: string; tone?: 'gold' | 'red' | 'blue' }

export function FleetStrikeHud({ source, tick, small, status, onSelect, follow }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const order = useMemo(() => fsOrder(source), [source, tick.n > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const colors = useMemo(() => fleetColors(source), [source]);
  const name = (s: number) => cleanName(parts[s]?.name ?? `Fleet ${s + 1}`);
  const f = tick.frame;
  const ok = fsOk(f, n);
  const phase = ok ? fsGlobal(f, n, FSG.Phase) : 0;
  const active = ok ? parts.findIndex((_, s) => fsField(f, s, FSF.Active) > 0) : -1;
  const turn = ok ? fsGlobal(f, n, FSG.Turn) : 0;
  const over = phase === 2;
  const [director, setDirector] = useFsDirector(source);
  const canDirector = !source.live && !!replayFleets(source);
  const teams = source.modeId === '2v2';

  const evs = fsEvents(source);
  // ships fleet by fleet, sunk ones known once the missile lands
  const fleetSpec = useMemo(() => {
    for (const e of evs) if (e.type === 'setup') return (e.fleet as string[]) ?? [];
    const g = source.extra?.grid as { fleet?: string[] } | undefined;
    return g?.fleet ?? [];
  }, [evs.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const sunk = useMemo(() => {
    const out: Set<string>[] = parts.map(() => new Set());
    for (const e of evs) if (e.type === 'shot' && e.result === 'sunk' && e.t + FS_FLIGHT <= tick.t) out[Number(e.target)]?.add(String(e.ship));
    return out;
  }, [evs.length, Math.floor(tick.t * 4)]); // eslint-disable-line react-hooks/exhaustive-deps

  const log = useMemo(() => {
    const out: LogLine[] = [];
    for (let i = evs.length - 1; i >= 0 && out.length < (small ? 3 : 8); i--) {
      const e = evs[i];
      if (e.type === 'shot' && e.t + FS_FLIGHT <= tick.t) {
        const r = String(e.result);
        out.push({ key: `${i}`, who: Number(e.player), text: r === 'sunk' ? `sinks the ${FS_SHIP_LABEL[String(e.ship)] ?? e.ship} of ${name(Number(e.target))}` : `${r === 'hit' ? 'HIT' : 'miss'} on ${name(Number(e.target))} at ${String.fromCharCode(65 + Number(e.x))}${Number(e.y) + 1}`, tone: r === 'sunk' ? 'gold' : r === 'hit' ? 'red' : undefined });
      } else if (e.type === 'eliminated') out.push({ key: `${i}`, who: Number(e.player), text: 'fleet destroyed', tone: 'red' });
      else if (e.type === 'turn' && phase === 1 && out.length === 0) out.push({ key: `${i}`, who: Number(e.player), text: `takes aim (salvo ${e.salvo})`, tone: 'blue' });
    }
    return out;
  }, [evs.length, Math.floor(tick.t * 4), small]); // eslint-disable-line react-hooks/exhaustive-deps

  const callout = useMemo(() => {
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      if (e.type === 'win' || (e.type === 'end' && e.winner == null)) return { kind: 'win' as const, e };
      if (e.type === 'end' || e.type === 'reveal') continue;
      if (e.type === 'shot') {
        const age = tick.t - (e.t + FS_FLIGHT);
        if (age < 0) continue;
        if (age > 1.6) break;
        if (e.result === 'sunk') return { kind: 'sunk' as const, e };
        if (e.result === 'hit') return { kind: 'hit' as const, e };
        continue;
      }
      if (tick.t - e.t > 1.8) break;
      if (e.type === 'eliminated') return { kind: 'out' as const, e };
    }
    return null;
  }, [evs.length, Math.floor(tick.t * 8)]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = source.window;
  const remain = w?.deadlineAt != null ? Math.max(0, (w.deadlineAt - performance.now()) / 1000) : null;
  const deploying = phase === 0;
  const winE = callout?.kind === 'win' ? callout.e : null;
  const salvo = active >= 0 ? fsField(f, active, FSF.Salvo) : 0;

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <div className="absolute left-1/2 -translate-x-1/2 top-[max(8px,env(safe-area-inset-top))] flex flex-col items-center">
        {!small && <GameTitle game="FLEET STRIKE" />}
        <div className="mt-2 flex items-stretch gap-px bg-[var(--px-text-2)]/10">
          <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 text-center min-w-[64px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">TURN</div>
            <div className="font-num text-[16px] sm:text-[18px] tabular-nums text-white">{turn || 0}</div>
          </div>
          <div className="bg-[var(--px-ink)]/88 px-3 sm:px-4 py-1.5 min-w-[150px] sm:min-w-[230px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">{over ? 'MATCH OVER' : deploying ? 'FLEETS DEPLOYING' : 'TO FIRE'}</div>
            <div className="font-display font-black text-[17px] sm:text-[22px] leading-tight truncate max-w-[52vw] sm:max-w-[300px]" style={{ color: active >= 0 && !over ? colors[active] : '#F5F7FA' }}>
              {over ? 'FINAL' : deploying ? 'HIDDEN POSITIONS' : active >= 0 ? name(active).toUpperCase() : 'STANDBY'}
            </div>
            {remain != null && (
              <div className="mt-1 flex items-center gap-2">
                <div className="h-[3px] flex-1 bg-[var(--px-surface-2)] overflow-hidden"><div className="h-full" style={{ width: `${Math.min(100, (remain / 20) * 100)}%`, background: active >= 0 ? colors[active] : '#2EE6D6' }} /></div>
                <span className="font-num text-[11px] tabular-nums text-[var(--px-text-2)]">{Math.ceil(remain)}s</span>
              </div>
            )}
          </div>
          {!deploying && !over && (
            <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 text-center">
              <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">SALVO</div>
              <div className="flex gap-1 mt-1 justify-center">
                {[0, 1, 2].map((k) => <span key={k} className="block h-3 w-1.5" style={{ background: k < salvo ? '#FFB627' : '#1f2533', boxShadow: k < salvo ? '0 0 8px #FFB627' : undefined }} />)}
              </div>
            </div>
          )}
        </div>
        <div className="mt-1 flex items-center gap-3 bg-[var(--px-ink)]/75 px-2.5 py-0.5">
          <StatusPill status={status} />
          <span className="text-[10px] tracking-[0.18em] text-[var(--px-muted)]">{source.live && !over ? 'FLEETS HIDDEN UNTIL THE END' : 'LAST FLEET AFLOAT WINS'}</span>
        </div>
      </div>

      {canDirector && (
        <div className={`absolute right-3 pointer-events-auto ${small ? 'top-[96px]' : 'top-[max(10px,env(safe-area-inset-top))]'}`}>
          <button type="button" onClick={() => setDirector(!director)}
            className={`h-9 px-3 border text-[11px] font-semibold uppercase tracking-[0.16em] ${director ? 'border-[#2EE6D6] text-[#2EE6D6] bg-[#2EE6D6]/10' : 'border-[rgb(var(--px-text-2-rgb)_/_0.2)] text-[var(--px-text-2)] bg-[var(--px-ink)]/80'}`}
            title="Show every fleet (replay only)">
            {director ? 'Fleets shown' : 'Show fleets'}
          </button>
        </div>
      )}

      <div className={`absolute left-3 ${small ? 'top-[92px]' : 'top-[132px]'} flex flex-col gap-1 pointer-events-auto`}>
        {order.map((s) => {
          const out = ok && fsField(f, s, FSF.Out) > 0;
          const shots = ok ? fsField(f, s, FSF.Shots) : 0, hits = ok ? fsField(f, s, FSF.Hits) : 0;
          const place = ok ? fsField(f, s, FSF.Place) : 0;
          const isAct = s === active && !over;
          return (
            <button key={s} type="button" onClick={() => onSelect(s)}
              className={`flex flex-col gap-1 text-left bg-[var(--px-ink)]/85 border-l-[3px] ${small ? 'px-2 py-1 w-[160px]' : 'px-2.5 py-1.5 w-[236px]'} ${follow === s ? 'ring-1 ring-white/40' : ''}`}
              style={{ borderColor: out ? '#FF5A5F' : colors[s], boxShadow: isAct ? `0 0 18px ${colors[s]}66` : undefined, opacity: out ? 0.6 : 1 }}>
              <div className="flex items-center gap-2 w-full">
                <span className={`flex-1 min-w-0 truncate font-display font-extrabold ${small ? 'text-[13px]' : 'text-[16px]'}`} style={{ color: isAct ? '#ffffff' : '#C8D0DC' }}>{name(s)}</span>
                {place === 1 && over && <span className="text-[9px] font-bold tracking-[0.16em] text-[#E8B931]">WIN</span>}
                {out && <span className="text-[9px] font-bold tracking-[0.16em] text-[#FF5A5F]">SUNK</span>}
                {!small && !out && place !== 1 && <span className="font-num text-[11px] tabular-nums text-[var(--px-muted)]" title="Hits / shots">{hits}/{shots}</span>}
              </div>
              <div className="flex gap-1 items-center">
                {fleetSpec.map((sh) => {
                  const gone = sunk[s]?.has(sh);
                  return <span key={sh} title={`${FS_SHIP_LABEL[sh] ?? sh}${gone ? ' (sunk)' : ''}`} className="block h-[5px]" style={{ width: (FS_SHIP_LEN[sh] ?? 3) * (small ? 5 : 7), background: gone ? '#3a1f22' : colors[s], opacity: gone ? 0.8 : 0.95, outline: gone ? '1px solid #FF5A5F' : undefined }} />;
                })}
              </div>
            </button>
          );
        })}
        {teams && !small && <div className="mt-1 text-[10px] tracking-[0.16em] text-[var(--px-muted)] bg-[var(--px-ink)]/70 px-2 py-0.5">SQUADRONS: SINK BOTH RIVAL FLEETS</div>}
      </div>

      {!small && (
        <div className="absolute right-3 top-[64px] w-[280px] flex flex-col gap-px">
          <div className="text-[9px] tracking-[0.24em] text-[var(--px-muted)] bg-[var(--px-ink)]/80 px-2.5 py-1">FIRE LOG</div>
          {log.map((l, k) => (
            <div key={l.key} className="bg-[var(--px-ink)]/78 px-2.5 py-1 text-[11.5px] leading-snug text-[var(--px-text-2)]" style={{ opacity: 1 - k * 0.08 }}>
              {l.who != null && <b className="font-semibold" style={{ color: colors[l.who] }}>{name(l.who)} </b>}
              <span style={{ color: l.tone === 'gold' ? '#E8B931' : l.tone === 'red' ? '#FF6B5B' : l.tone === 'blue' ? '#7FD3FF' : undefined }}>{l.text}</span>
            </div>
          ))}
        </div>
      )}

      {callout && callout.kind !== 'win' && (
        <div key={`${callout.e.t}-${callout.kind}-${String(callout.e.x)}`} className="absolute inset-x-0 flex justify-center top-[72%] sm:top-[76%]">
          {callout.kind === 'hit' && <Callout big="HIT" sub={`${name(Number(callout.e.player))} on ${name(Number(callout.e.target))}`} color="#FF6B3D" />}
          {callout.kind === 'sunk' && <Callout big={`${(FS_SHIP_LABEL[String(callout.e.ship)] ?? 'SHIP').toUpperCase()} SUNK`} sub={`${name(Number(callout.e.target))} loses a ship`} color="#E8B931" />}
          {callout.kind === 'out' && <Callout big="FLEET DOWN" sub={name(Number(callout.e.player))} color="#FF5A5F" />}
        </div>
      )}
      {winE && (
        <div className={`absolute inset-x-0 ${small ? 'top-[15%]' : 'top-[16%]'} text-center animate-[fswin_0.5s_ease-out]`}>
          <div className="font-display font-black italic text-[38px] sm:text-[72px] leading-none text-transparent bg-clip-text bg-gradient-to-b from-[#E6FFFC] to-[#2EE6D6]" style={{ filter: 'drop-shadow(0 0 26px rgba(46,230,214,0.5))' }}>
            {winE.type === 'end' ? 'FLEETS LEVEL' : 'COMMAND OF THE SEA'}
          </div>
          {winE.type === 'win' && (
            <div className="mt-2 inline-block bg-[var(--px-ink)]/88 border border-[#2EE6D6]/40 px-4 py-1 font-display font-extrabold text-[18px] sm:text-[24px]" style={{ color: colors[Number(winE.player)] }}>
              {teams ? `TEAM ${Number(winE.team) + 1} WINS` : `${name(Number(winE.player)).toUpperCase()} WINS`}
            </div>
          )}
        </div>
      )}
      <style>{'@keyframes fsban{0%{transform:translateY(14px) scale(1.06);opacity:0}12%{transform:none;opacity:1}78%{opacity:1}100%{opacity:0;transform:translateY(6px)}}@keyframes fswin{0%{transform:scale(1.3);opacity:0}100%{transform:none;opacity:1}}'}</style>
    </div>
  );
}

function Callout({ big, sub, color }: { big: string; sub: string; color: string }) {
  return (
    <div className="relative flex items-stretch animate-[fsban_1.6s_ease-out_forwards]" style={{ filter: `drop-shadow(0 0 18px ${color}55)` }}>
      <div className="w-[6px] sm:w-[8px]" style={{ background: color }} />
      <div className="flex items-center gap-3 sm:gap-4 px-4 sm:px-6 py-1.5 sm:py-2 border-y border-r"
        style={{ background: 'linear-gradient(90deg, rgb(var(--px-ink-rgb) / 0.96), rgba(18,22,32,0.92))', borderColor: `${color}66`, clipPath: 'polygon(0 0, 100% 0, calc(100% - 14px) 100%, 0 100%)' }}>
        <span className="font-display font-black italic leading-none text-[24px] sm:text-[38px] whitespace-nowrap" style={{ color, textShadow: `0 0 22px ${color}99` }}>{big}</span>
        <span className="text-[10px] sm:text-[12px] font-semibold tracking-[0.18em] text-[var(--px-text-2)] uppercase whitespace-nowrap pr-3 max-w-[44vw] truncate">{sub}</span>
      </div>
    </div>
  );
}

export default FleetStrikeHud;
