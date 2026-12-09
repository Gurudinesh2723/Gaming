/** ProxPlay Escape Protocol broadcast HUD: stage strip with escaped / advance counter, operative tower with objective progress, OVERRIDE widget with the clue board, banners, champion card. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { EP_STAGE_LABEL } from '@vortrix/sim';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { DOOR_HEX, DOOR_NAME, EFL, EPF, EPG, EPP, EPS, EST, GATE_LETTER, STAGE_BLURB, STAGE_HEX, epField, epGlobal, gatesOf, goTimeOf, opColors, stagesOf } from './frames';

interface Banner { key: string; text: string; sub?: string; color: string }
function Chip({ color, dim }: { color: string; dim?: boolean }) {
  return <span className="block w-2.5 h-2.5 shrink-0" style={{ background: color, opacity: dim ? 0.35 : 1, clipPath: 'polygon(30% 0, 100% 0, 70% 100%, 0 100%)' }} aria-hidden />;
}
const CAP: Record<string, number> = { lockdown: 85, maze: 70, override: 90, final: 110 };

export function EscapeHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const colors = useMemo(() => opColors(source), [source]);
  const { plan, layouts } = useMemo(() => stagesOf(source), [source]);
  const f = tick.frame;
  const ok = f.length >= n * EPS + 8;
  const round = ok ? Math.round(epGlobal(f, n, EPG.Round)) : 0;
  const phase = ok ? epGlobal(f, n, EPG.Phase) : EPP.Intro;
  const pt = ok ? epGlobal(f, n, EPG.PhaseTime) : 0;
  const escaped = ok ? epGlobal(f, n, EPG.Escaped) : 0;
  const keep = ok ? epGlobal(f, n, EPG.Keep) : plan[0]?.keep ?? 1;
  const leader = ok ? Math.round(epGlobal(f, n, EPG.Leader)) : -1;
  const L = layouts[round] ?? layouts[0];
  const type = L?.type ?? 'lockdown';
  const hex = STAGE_HEX[type];
  const isFinal = type === 'final';
  const goals = L?.goals.length ?? 1;
  const evs = source.eventsUntilNow();
  const go = goTimeOf(source, round);
  const rt = go === null ? 0 : tick.t - go;

  const multiGate = (L?.starts.length ?? 1) > 1;
  const gates = useMemo(() => gatesOf(source, round), [source, round, evs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const outRound = useMemo(() => { const m = new Map<number, number>(); for (const e of evs) if (e.type === 'cut') m.set(e.slot as number, e.round as number); return m; }, [evs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => {
    const rs = parts.map((_, i) => {
      const fl = ok ? epField(f, i, EPF.Flags) : 0;
      return { i, out: (fl & EFL.Eliminated) > 0, esc: (fl & EFL.Escaped) > 0, order: ok ? epField(f, i, EPF.Order) : 0, prog: ok ? epField(f, i, EPF.Progress) : 0, done: ok ? epField(f, i, EPF.Done) : 0, st: ok ? epField(f, i, EPF.State) : 0, ov: ok ? epField(f, i, EPF.Override) : 0 };
    });
    const key = (r: (typeof rs)[number]) => (r.out ? 1e6 - (outRound.get(r.i) ?? -1) * 1000 : r.esc ? r.order : 100 - r.prog * 50);
    return rs.sort((a, b) => key(a) - key(b) || a.i - b.i);
  }, [tick.n, ok, outRound]); // eslint-disable-line react-hooks/exhaustive-deps

  const [banner, setBanner] = useState<Banner | null>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (evs.length < seen.current) seen.current = 0;
    for (let k = seen.current; k < evs.length; k++) {
      const e = evs[k];
      if (tick.t - e.t > 1.5) continue;
      const nm = (s: unknown) => cleanName(parts[s as number]?.name ?? '');
      if (e.type === 'escape' && Number(e.order) === 1) setBanner({ key: `e${e.t}`, text: isFinal ? 'Extracted' : 'First out', sub: `${nm(e.slot)} · ${Number(e.time).toFixed(1)} s`, color: '#3DFFB0' });
      else if (e.type === 'lockout') setBanner({ key: `l${e.t}${e.slot}`, text: 'Lockout', sub: `${nm(e.slot)} hacked ${e.sym} out of order`, color: '#FF2E5B' });
      else if (e.type === 'door' && e.kind === 'blast') {
        const many = (L?.doors.length ?? 1) > 1, d = Number(e.door ?? 0);
        setBanner({ key: `d${e.t}${e.slot}`, text: 'Access granted', sub: many ? `${nm(e.slot)} · ${DOOR_NAME[d] ?? d + 1} door` : nm(e.slot), color: many ? DOOR_HEX[d % DOOR_HEX.length] : '#FFB020' });
      }
      else if (e.type === 'terminal' && Number(e.n) === 3) setBanner({ key: `t${e.t}${e.slot}`, text: 'Override complete', sub: nm(e.slot), color: '#19E39A' });
      else if (e.type === 'door' && e.kind === 'helipad') setBanner({ key: `h${e.t}${e.slot}`, text: 'Helipad unlocked', sub: nm(e.slot), color: '#FFB020' });
    }
    seen.current = evs.length;
  }, [evs.length, evs, tick.t, parts, isFinal, L]);
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 1800); return () => clearTimeout(id); }, [banner]);

  const lastOut = phase === EPP.Results ? [...outRound.entries()].filter(([, r]) => r === round).map(([s]) => s) : [];
  const winner = phase === EPP.Ended || (phase === EPP.Results && round === 3) ? (evs.find((e) => e.type === 'winner')?.slot as number | undefined) : undefined;
  const focus = follow != null && follow >= 0 ? follow : leader;
  const focusRow = focus >= 0 ? rows.find((r) => r.i === focus) : undefined;
  const towerRows = small ? rows.slice(0, 8) : rows;
  const tagOf = (r: (typeof rows)[number]) => (r.out ? ['OUT', '#FF4A5A'] : r.esc ? [`#${r.order} OUT`, '#3DFFB0'] : r.st === EST.Lockout ? ['LOCKOUT', '#FF2E5B'] : r.st === EST.Stunned ? ['ZAPPED', '#FF7A9A'] : r.st === EST.Hack ? ['HACKING', '#19E39A'] : null);

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <style>{'@keyframes epFade{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}'}</style>
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="ESCAPE PROTOCOL" sub={
          <div className="mt-1 flex flex-col items-center gap-1">
            <div className="flex items-center gap-2.5 bg-[#05090d]/85 px-3 py-1" style={{ borderBottom: `2px solid ${hex}` }}>
              <span className="text-[10px] font-bold tracking-[0.22em] text-[var(--px-muted)] whitespace-nowrap">{small ? `S${round + 1}/4` : `STAGE ${round + 1}/4`}</span>
              <span className="text-[11px] sm:text-[12px] font-black italic tracking-[0.12em] uppercase whitespace-nowrap" style={{ color: hex }}>{EP_STAGE_LABEL[type]}</span>
              {!small && <StatusPill status={status} />}
            </div>
            <div className="flex items-center gap-2 bg-[#05090d]/85 px-2.5 py-1">
              <div className="flex gap-[3px]" aria-hidden>
                {Array.from({ length: Math.max(1, keep) }, (_, k) => {
                  const s = rows.filter((r) => r.esc && !r.out).sort((a, b) => a.order - b.order)[k]?.i;
                  return <span key={k} className="block h-[10px]" style={{ width: small ? 6 : 9, transform: 'skewX(-20deg)', background: s != null ? colors[s] : '#16202a', boxShadow: s != null ? `0 0 8px ${colors[s]}88` : undefined }} />;
                })}
              </div>
              <span className="font-num text-[15px] font-semibold tabular-nums text-white leading-none">{escaped}<span className="text-[var(--px-muted)] text-[12px]">/{keep}</span></span>
              <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">{isFinal ? 'EXTRACTED' : 'ESCAPED'}</span>
              {phase === EPP.Play && <span className="font-num text-[11px] tabular-nums text-[var(--px-text-2)]">{Math.max(0, Math.ceil((CAP[type] ?? 80) - rt))}s</span>}
            </div>
          </div>
        } />
      </div>

      <div className={`absolute left-2 sm:left-3 ${small ? 'top-[124px] w-[140px]' : 'top-3 w-[240px]'} flex flex-col`}>
        <div className="flex items-center justify-between bg-[#05090d]/90 px-2 py-1" style={{ borderTop: `2px solid ${hex}` }}>
          <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">OPERATIVES</span>
          {!small && <span className="text-[9px] tracking-[0.16em] text-[var(--px-muted)]">OBJECTIVES</span>}
        </div>
        {towerRows.map((r, k) => {
          const tag = tagOf(r);
          return (
            <button key={r.i} type="button" onClick={() => onSelect(r.i)} aria-pressed={follow === r.i}
              className={`pointer-events-auto flex items-center gap-1.5 bg-[#05090d]/78 hover:bg-[#0e161e]/90 px-2 ${small ? 'py-[2px]' : 'py-[3px]'} text-left ${r.out ? 'opacity-45' : ''} ${follow === r.i ? 'ring-1 ring-inset ring-white/70' : ''}`}>
              <span className="font-num text-[10px] tabular-nums text-[var(--px-muted)] w-4 text-right">{k + 1}</span>
              <Chip color={colors[r.i]} dim={r.out} />
              {multiGate && !small && !r.out && gates[r.i] >= 0 && (
                <span className="font-num text-[8px] font-bold leading-none px-[3px] py-[2px] border" style={{ color: hex, borderColor: `${hex}66` }} title={`Gate ${GATE_LETTER[gates[r.i]]}`}>{GATE_LETTER[gates[r.i]]}</span>
              )}
              <span className={`flex-1 min-w-0 truncate ${small ? 'text-[10px]' : 'text-[11.5px]'} font-semibold text-[var(--px-text)]`}>{cleanName(parts[r.i]?.name ?? '')}</span>
              {tag ? <span className="text-[8px] font-bold tracking-[0.12em] whitespace-nowrap" style={{ color: tag[1] }}>{tag[0]}</span> : (
                <>
                  {!small && <span className="flex gap-[2px]" aria-hidden>{Array.from({ length: goals }, (_, g) => <span key={g} className="block w-[5px] h-[7px]" style={{ background: g < r.done ? hex : '#1a2430' }} />)}</span>}
                  <span className="block w-9 h-[4px] bg-[#16202a]"><span className="block h-full" style={{ width: `${Math.round(r.prog * 100)}%`, background: colors[r.i] }} /></span>
                </>
              )}
            </button>
          );
        })}
      </div>

      {/* override widget + clue board */}
      {!small && type === 'override' && phase === EPP.Play && focusRow && (
        <div className="absolute right-3 top-3 w-[250px] bg-[#05090d]/86 px-3 py-2" style={{ borderTop: `3px solid #19E39A` }}>
          <div className="flex items-baseline justify-between"><span className="text-[10px] font-bold tracking-[0.24em] text-[#19E39A]">OVERRIDE</span><span className="font-num text-2xl font-black text-white">{focusRow.ov}<span className="text-[var(--px-muted)] text-base">/3</span></span></div>
          <div className="mt-1 flex gap-1">{[0, 1, 2].map((k) => <span key={k} className="block h-[6px] flex-1" style={{ background: k < focusRow.ov ? '#19E39A' : '#16202a' }} />)}</div>
          <div className="mt-2 text-[10px] tracking-[0.12em] text-[var(--px-muted)]">CLUE BOARD</div>
          {(L?.clues ?? []).map((c) => <div key={c} className="text-[11px] text-[#C8FFE8]">{c}</div>)}
          <div className="mt-1 text-[10px] text-[var(--px-muted)] truncate">{cleanName(parts[focusRow.i]?.name ?? '')}</div>
        </div>
      )}

      {phase === EPP.Intro && L && (
        <div key={`intro${round}`} className="absolute left-1/2 top-[30%] -translate-x-1/2 w-[min(580px,88vw)]">
          <div className="animate-[epFade_0.45s_ease-out] bg-[#05090d]/88 backdrop-blur-sm px-5 py-4" style={{ borderLeft: `4px solid ${hex}`, clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 16px), calc(100% - 16px) 100%, 0 100%)' }}>
            <div className="text-[10px] font-bold tracking-[0.3em] text-[var(--px-muted)]">{isFinal ? 'THE FINAL' : `STAGE ${round + 1} OF 4`}</div>
            <div className="mt-1 font-display font-black italic uppercase text-3xl sm:text-5xl leading-none" style={{ color: hex, textShadow: `0 0 28px ${hex}66` }}>{EP_STAGE_LABEL[type]}</div>
            <div className="mt-2 text-[12px] sm:text-[13px] text-[var(--px-text-2)]">{STAGE_BLURB[type]}</div>
            <div className="mt-3 flex items-center gap-3 text-[11px] tracking-[0.16em] uppercase">
              <span className="text-white font-semibold">{plan[round]?.entrants} operatives</span>
              <span className="text-[var(--px-muted)]">{isFinal ? 'first to the helipad' : `${plan[round]?.keep} advance`}</span>
            </div>
            {multiGate && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] tracking-[0.18em] uppercase text-[var(--px-text-2)]">
                <span><span className="font-bold" style={{ color: hex }}>{L.starts.length}</span> entry gates</span>
                <span><span className="font-bold" style={{ color: hex }}>{L.exits.length}</span> {isFinal ? 'helipad' : 'exits'}</span>
                {L.doors.length > 1 && <span className="flex items-center gap-1"><span className="font-bold" style={{ color: hex }}>{L.doors.length}</span> blast doors {L.doors.map((d) => <span key={d.id} className="inline-block w-2 h-2" style={{ background: DOOR_HEX[d.id % DOOR_HEX.length] }} />)}</span>}
                <span className="text-[var(--px-muted)]">every gate an equal race</span>
              </div>
            )}
          </div>
        </div>
      )}

      {(phase === EPP.Countdown || (phase === EPP.Play && pt < 0.8)) && (
        <div className="absolute left-1/2 top-[34%] -translate-x-1/2 -translate-y-1/2">
          <div key={phase === EPP.Countdown ? Math.ceil(3 - pt) : 'go'} className="font-display font-black italic text-7xl sm:text-9xl leading-none animate-[epFade_0.25s_ease-out]" style={{ color: phase === EPP.Countdown ? '#F5F7FA' : hex, textShadow: `0 0 40px ${hex}aa` }}>
            {phase === EPP.Countdown ? Math.max(1, Math.ceil(3 - pt)) : 'BREACH'}
          </div>
        </div>
      )}

      {phase === EPP.Results && winner === undefined && (
        <div className="absolute left-1/2 top-[26%] -translate-x-1/2 w-[min(540px,88vw)]">
          <div className="bg-[#05090d]/88 backdrop-blur-sm px-5 py-3" style={{ borderTop: `3px solid ${hex}` }}>
            <div className="flex items-baseline justify-between">
              <span className="font-display font-black italic uppercase text-2xl sm:text-3xl text-white">{EP_STAGE_LABEL[type]} cleared</span>
              <span className="text-[11px] tracking-[0.18em] text-[var(--px-text-2)]"><span className="text-[#3dffb0] font-bold">{rows.filter((r) => !r.out).length}</span> ADVANCE · <span className="text-[#FF4A5A] font-bold">{lastOut.length}</span> OUT</span>
            </div>
            {lastOut.length > 0 && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">{lastOut.map((s) => <span key={s} className="flex items-center gap-1.5 text-[11px] text-[var(--px-text-2)] line-through decoration-[#FF4A5A]/70"><Chip color={colors[s]} dim />{cleanName(parts[s]?.name ?? '')}</span>)}</div>}
          </div>
        </div>
      )}

      {winner !== undefined && winner >= 0 && (
        <div className="absolute left-1/2 bottom-[150px] sm:bottom-[170px] -translate-x-1/2 text-center w-[min(580px,90vw)] bg-gradient-to-b from-transparent via-[#05090d]/80 to-[#05090d]/80 px-4 pt-6 pb-3">
          <div className="text-[11px] font-bold tracking-[0.34em] text-[#3DFFB0]">ESCAPE PROTOCOL CHAMPION</div>
          <div className="mt-1 font-display font-black italic uppercase text-4xl sm:text-6xl leading-none truncate" style={{ color: colors[winner], textShadow: `0 0 36px ${colors[winner]}aa` }}>{cleanName(parts[winner]?.name ?? '')}</div>
          <div className="mt-2 text-[12px] tracking-[0.2em] text-[var(--px-text-2)] uppercase">Extracted ahead of {n - 1} operatives</div>
        </div>
      )}

      {banner && phase === EPP.Play && (
        <div key={banner.key} className="absolute left-1/2 bottom-[150px] sm:bottom-[168px] -translate-x-1/2 text-center whitespace-nowrap">
          <div className="font-display font-black italic uppercase text-2xl sm:text-4xl tracking-wide" style={{ color: banner.color, textShadow: `0 0 22px ${banner.color}aa` }}>{banner.text}</div>
          {banner.sub && <div className="text-[12px] sm:text-[13px] font-semibold text-white/90">{banner.sub}</div>}
        </div>
      )}
    </div>
  );
}

export default EscapeHud;
