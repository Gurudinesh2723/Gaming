/** ProxPlay Freeze Line broadcast HUD: stage strip, Sentinel lamp, through counter, agent tower, cards, banners. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { FG, FP, FS, STAGE_META, agentColors, fieldsOf, flGlobal } from './frames';
import { SignalLamp, Through, Tower, rowsOf } from './hudParts';

interface Banner { key: string; text: string; sub?: string; color: string }

export function FreezeHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const names = useMemo(() => parts.map((p) => p.name), [parts]);
  const colors = useMemo(() => agentColors(source), [source]);
  const { plan, fields } = useMemo(() => fieldsOf(source), [source]);
  const f = tick.frame;
  const ok = f.length >= n * FS + 10;
  const round = ok ? Math.round(flGlobal(f, n, FG.Round)) : 0;
  const phase = ok ? flGlobal(f, n, FG.Phase) : FP.Intro;
  const pt = ok ? flGlobal(f, n, FG.PhaseTime) : 0;
  const light = ok ? flGlobal(f, n, FG.Light) : 6;
  const quota = ok ? flGlobal(f, n, FG.Quota) : plan[0]?.quota ?? 1;
  const timeLeft = ok ? flGlobal(f, n, FG.TimeLeft) : 0;
  const field = fields[round] ?? fields[0];
  const rp = plan[round] ?? plan[0];
  const meta = STAGE_META[field.kind];
  const hex = meta.hex;
  const evs = source.eventsUntilNow();
  const outRound = useMemo(() => {
    const m = new Map<number, number>();
    for (const e of evs) { if (e.type === 'knockout' || e.type === 'zap') m.set(e.slot as number, e.round as number); }
    return m;
  }, [evs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => rowsOf(f, n, ok, outRound), [tick.n, ok, outRound]); // eslint-disable-line react-hooks/exhaustive-deps
  const over = rows.filter((r) => r.order > 0 && !r.out).sort((a, b) => a.order - b.order).map((r) => r.i);

  const [banner, setBanner] = useState<Banner | null>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (evs.length < seen.current) seen.current = 0;
    for (let k = seen.current; k < evs.length; k++) {
      const e = evs[k];
      if (tick.t - e.t > 1.5) continue;
      const nm = (s: unknown) => cleanName(parts[s as number]?.name ?? '');
      if (e.type === 'zap') setBanner({ key: `z${e.t}${e.slot}`, text: e.cause === 'push' ? 'Bumped into a zap' : e.cause === 'devil' ? 'Dust devil zap' : 'Zapped', sub: nm(e.slot), color: '#FF4A5A' });
      else if (e.type === 'photo_finish') setBanner({ key: `p${e.t}`, text: 'Photo finish', sub: nm(e.slot), color: '#F5C542' });
      else if (e.type === 'pad_save' && e.saved) setBanner({ key: `s${e.t}${e.slot}`, text: 'Safe pad save', sub: nm(e.slot), color: '#3DF5C8' });
      else if (e.type === 'red' && e.double) setBanner({ key: `d${e.t}`, text: 'Double STOP', color: '#FF3B4A' });
      else if (e.type === 'flicker' && field.kind !== 'cherry') setBanner({ key: `f${e.t}`, text: 'Flicker', sub: 'a fake out', color: '#FFB020' });
      else if (e.type === 'cross' && e.last) setBanner({ key: `c${e.t}`, text: 'Last spot taken', sub: nm(e.slot), color: '#F5C542' });
    }
    seen.current = evs.length;
  }, [evs.length, evs, tick.t, parts, field.kind]);
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 1600); return () => clearTimeout(id); }, [banner]);

  const roundOut = phase === FP.Results ? [...outRound.entries()].filter(([, r]) => r === round).map(([s]) => s) : [];
  const podium = phase === FP.Ended ? over.slice(0, 3) : [];
  const final = rp?.final;
  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <style>{'@keyframes flFade{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}'}</style>
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="FREEZE LINE" sub={
          <div className="mt-1 flex flex-col items-center gap-1">
            <div className="flex items-center gap-2.5 bg-[var(--px-ink)]/85 px-3 py-1" style={{ borderBottom: `2px solid ${hex}` }}>
              <span className="text-[10px] font-bold tracking-[0.22em] text-[var(--px-muted)] whitespace-nowrap">{final ? 'FINAL' : `STAGE ${round + 1}/${plan.length}`}</span>
              <span className="text-[11px] sm:text-[12px] font-black italic tracking-[0.12em] uppercase whitespace-nowrap" style={{ color: hex }}>{small ? meta.label.split(' ').slice(0, 2).join(' ') : meta.label}</span>
              {phase === FP.Race && <span className="font-num text-[12px] tabular-nums text-white">{Math.ceil(timeLeft)}s</span>}
              {!small && <StatusPill status={status} />}
            </div>
            <div className="flex items-stretch gap-1">
              <SignalLamp light={light} fog={field.kind === 'cherry'} small={small} />
              {(phase === FP.Race || phase === FP.Results) && <Through quota={quota} slots={over} colors={colors} small={small} />}
            </div>
          </div>
        } />
      </div>
      <Tower rows={rows} names={names} colors={colors} follow={follow} onSelect={onSelect} small={small} hex={hex} length={field.length} title={rp ? `${rp.entrants} IN · ${rp.quota} ${final ? 'PODIUM' : 'GO ON'}` : ''} />
      {phase === FP.Intro && (
        <div key={`intro${round}`} className="absolute left-1/2 top-[34%] -translate-x-1/2 w-[min(560px,88vw)]">
          <div className="animate-[flFade_0.45s_ease-out] bg-[var(--px-ink)]/88 backdrop-blur-sm px-5 py-4" style={{ borderLeft: `4px solid ${hex}`, clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 16px), calc(100% - 16px) 100%, 0 100%)' }}>
            <div className="text-[10px] font-bold tracking-[0.3em] text-[var(--px-muted)]">{final ? 'THE FINAL' : `${meta.title.toUpperCase()} OF ${plan.length}`}</div>
            <div className="mt-1 font-display font-black italic uppercase text-3xl sm:text-5xl leading-none" style={{ color: hex, textShadow: `0 0 28px ${hex}66` }}>{meta.label}</div>
            <div className="mt-2 text-[12px] sm:text-[13px] text-[var(--px-text-2)]">{meta.blurb}</div>
            <div className="mt-3 flex items-center gap-3 text-[11px] tracking-[0.16em] uppercase">
              <span className="text-white font-semibold">{rp?.entrants} agents</span>
              <span className="text-[var(--px-muted)]">{final ? 'first three take the podium' : `${rp?.quota} go on`}</span>
              <span className="text-[var(--px-muted)]">{Math.round(field.length)} m</span>
            </div>
          </div>
        </div>
      )}
      {(phase === FP.Countdown || (phase === FP.Race && pt < 0.8)) && (
        <div className="absolute left-1/2 top-[38%] -translate-x-1/2 -translate-y-1/2">
          <div key={phase === FP.Countdown ? Math.ceil(3 - pt) : 'go'} className="font-display font-black italic text-7xl sm:text-9xl leading-none animate-[flFade_0.25s_ease-out]"
            style={{ color: phase === FP.Countdown ? '#F5F7FA' : '#3DF58A', textShadow: '0 0 40px #3DF58Aaa' }}>{phase === FP.Countdown ? Math.max(1, Math.ceil(3 - pt)) : 'GO'}</div>
        </div>
      )}
      {phase === FP.Results && (
        <div className="absolute left-1/2 top-[30%] -translate-x-1/2 w-[min(520px,88vw)]">
          <div className="bg-[var(--px-ink)]/88 backdrop-blur-sm px-5 py-3" style={{ borderTop: `3px solid ${hex}` }}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-display font-black italic uppercase text-2xl sm:text-3xl text-white">Stage complete</span>
              <span className="text-[11px] tracking-[0.18em] text-[var(--px-text-2)]"><span className="text-[#3dffb0] font-bold">{over.length}</span> ON · <span className="text-[#FF4A5A] font-bold">{roundOut.length}</span> OUT</span>
            </div>
          </div>
        </div>
      )}
      {phase === FP.Ended && podium.length > 0 && (
        <div className="absolute left-1/2 bottom-[150px] sm:bottom-[170px] -translate-x-1/2 text-center w-[min(560px,90vw)] bg-gradient-to-b from-transparent via-[var(--px-ink)]/80 to-[var(--px-ink)]/80 px-4 pt-6 pb-3">
          <div className="text-[11px] font-bold tracking-[0.34em] text-[var(--px-text-2)]">FIRST OVER THE FINAL LINE</div>
          <div className="mt-1 font-display font-black italic uppercase text-4xl sm:text-6xl leading-none truncate" style={{ color: colors[podium[0]], textShadow: `0 0 36px ${colors[podium[0]]}aa` }}>{cleanName(parts[podium[0]]?.name ?? '')}</div>
          <div className="mt-2 flex justify-center gap-4 text-[12px] text-[var(--px-text-2)]">
            {podium.slice(1).map((s, k) => <span key={s}><span className="font-bold text-white">{k === 0 ? '2nd' : '3rd'}</span> {cleanName(parts[s]?.name ?? '')}</span>)}
          </div>
        </div>
      )}
      {banner && phase === FP.Race && (
        <div key={banner.key} className="absolute left-1/2 bottom-[150px] sm:bottom-[168px] -translate-x-1/2 text-center whitespace-nowrap">
          <div className="font-display font-black italic uppercase text-2xl sm:text-4xl tracking-wide" style={{ color: banner.color, textShadow: `0 0 22px ${banner.color}aa` }}>{banner.text}</div>
          {banner.sub && <div className="text-[12px] sm:text-[13px] font-semibold text-white/90">{banner.sub}</div>}
        </div>
      )}
    </div>
  );
}

export default FreezeHud;
