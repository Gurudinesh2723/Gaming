/** ProxPlay Chaos Games broadcast HUD: stage strip with through / alive counter, runner tower, mini game banner, stage cards, countdown, champion card. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CG_MINI_SEC, CG_ROUND_LABEL } from '@vortrix/sim';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { CGF, CGFL, CGG, CGP, CGS, CGST, MINI_HEX, MINI_LABEL, ROUND_BLURB, ROUND_HEX, cgField, cgGlobal, coursesOf, runnerColors } from './frames';

interface Banner { key: string; text: string; sub?: string; color: string }
function Chip({ color, dim }: { color: string; dim?: boolean }) {
  return <span className="block w-2.5 h-2.5 shrink-0 rounded-full" style={{ background: color, opacity: dim ? 0.35 : 1, boxShadow: dim ? undefined : `0 0 6px ${color}aa` }} aria-hidden />;
}

export function ChaosGamesHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const parts = source.participants, n = parts.length;
  const colors = useMemo(() => runnerColors(source), [source]);
  const { plan, courses } = useMemo(() => coursesOf(source), [source]);
  const f = tick.frame, ok = f.length >= n * CGS + 9;
  const round = ok ? Math.round(cgGlobal(f, n, CGG.Round)) : 0;
  const phase = ok ? cgGlobal(f, n, CGG.Phase) : CGP.Intro;
  const pt = ok ? cgGlobal(f, n, CGG.PhaseTime) : 0;
  const keep = ok ? cgGlobal(f, n, CGG.Keep) : plan[0]?.keep ?? 1;
  const through = ok ? cgGlobal(f, n, CGG.Qualified) : 0;
  const alive = ok ? cgGlobal(f, n, CGG.Alive) : n;
  const mi = ok ? Math.round(cgGlobal(f, n, CGG.Mini)) : -1, mt = ok ? cgGlobal(f, n, CGG.MiniTime) : 0;
  const course = courses[round] ?? courses[0];
  const type = course?.type ?? 'dash';
  const race = type === 'dash' || type === 'tower';
  const hex = ROUND_HEX[type];
  const mini = type === 'arena' && mi >= 0 ? course.minis[mi] : null;
  const evs = source.eventsUntilNow();

  const outRound = useMemo(() => { const m = new Map<number, number>(); for (const e of evs) if ((e.type === 'fall' && e.out) || e.type === 'cut') m.set(e.slot as number, e.round as number); for (const e of evs) if (e.type === 'saved') m.delete(e.slot as number); return m; }, [evs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => {
    const rs = parts.map((_, i) => ({ i, out: ok ? (cgField(f, i, CGF.Flags) & CGFL.Eliminated) > 0 : false, order: ok ? cgField(f, i, CGF.Order) : 0, prog: ok ? cgField(f, i, CGF.Progress) : 0, st: ok ? cgField(f, i, CGF.State) : 0, resp: ok ? cgField(f, i, CGF.Aux) > 0 : false, d: ok ? Math.hypot(cgField(f, i, CGF.X), cgField(f, i, CGF.Z)) : 0 }));
    const key = (r: (typeof rs)[number]) => (r.out ? 1e6 - (outRound.get(r.i) ?? -1) * 1000 : race ? (r.order > 0 ? r.order : 1000 - r.prog) : r.d);
    return rs.sort((a, b) => key(a) - key(b) || a.i - b.i);
  }, [tick.n, ok, outRound, race]); // eslint-disable-line react-hooks/exhaustive-deps
  const qualifiedSlots = rows.filter((r) => r.order > 0 && !r.out).sort((a, b) => a.order - b.order).map((r) => r.i);

  const [banner, setBanner] = useState<Banner | null>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (evs.length < seen.current) seen.current = 0;
    for (let k = seen.current; k < evs.length; k++) {
      const e = evs[k];
      if (tick.t - e.t > 1.5) continue;
      const nm = (s: unknown) => cleanName(parts[s as number]?.name ?? '');
      if (e.type === 'mini') setBanner({ key: `m${e.t}`, text: MINI_LABEL[e.kind as string] ?? 'Mini game', sub: `Mini game ${Number(e.index) + 1} of 3`, color: MINI_HEX[e.kind as string] ?? '#FF4FA8' });
      else if (e.type === 'qualify' && e.last) setBanner({ key: `q${e.t}`, text: 'Last spot taken', sub: nm(e.slot), color: '#FFD23F' });
      else if (e.type === 'fall' && e.out) setBanner({ key: `f${e.t}${e.slot}`, text: 'Splash! Out', sub: nm(e.slot), color: '#21E6FF' });
      else if (e.type === 'push') setBanner({ key: `p${e.t}${e.slot}`, text: 'Shoved', sub: `${nm(e.slot)} on ${nm(e.target)}`, color: '#FF4FA8' });
      else if (e.type === 'lava') setBanner({ key: `l${e.t}`, text: 'The floor is lava', color: '#FF5A1D' });
      else if (e.type === 'ring_drop') setBanner({ key: `r${e.t}`, text: 'Ring drop', color: '#B45CFF' });
    }
    seen.current = evs.length;
  }, [evs.length, evs, tick.t, parts]);
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 1700); return () => clearTimeout(id); }, [banner]);

  const lastOut = phase === CGP.Results ? [...outRound.entries()].filter(([, r]) => r === round).map(([s]) => s) : [];
  const winner = phase === CGP.Ended ? (evs.find((e) => e.type === 'winner')?.slot as number | undefined) : undefined;
  const towerRows = small ? rows.slice(0, 8) : rows;
  const maxProg = type === 'dash' ? course.length : type === 'tower' ? course.top : 1;

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <style>{'@keyframes cgPop{from{opacity:0;transform:translateY(10px) scale(.94)}to{opacity:1;transform:none}}'}</style>
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="CHAOS GAMES" sub={
          <div className="mt-1 flex flex-col items-center gap-1">
            <div className="flex items-center gap-2.5 bg-[#14082a]/88 px-3 py-1 rounded-full" style={{ boxShadow: `inset 0 -2px 0 ${hex}` }}>
              <span className="text-[10px] font-bold tracking-[0.22em] text-[#B8A8D8] whitespace-nowrap">{small ? `S${round + 1}/4` : `STAGE ${round + 1}/4`}</span>
              <span className="text-[11px] sm:text-[12px] font-black italic tracking-[0.12em] uppercase whitespace-nowrap" style={{ color: hex }}>{CG_ROUND_LABEL[type]}</span>
              {!small && <StatusPill status={status} />}
            </div>
            {race ? (
              <div className="flex items-center gap-2 bg-[#14082a]/88 px-2.5 py-1 rounded-full">
                <div className="flex gap-[3px]" aria-hidden>
                  {Array.from({ length: Math.max(1, keep) }, (_, k) => { const s = qualifiedSlots[k]; return <span key={k} className="block h-[10px] rounded-full" style={{ width: small ? 6 : 9, background: s != null ? colors[s] : '#2a1d48', boxShadow: s != null ? `0 0 8px ${colors[s]}aa` : undefined }} />; })}
                </div>
                <span className="font-num text-[15px] font-semibold tabular-nums text-white leading-none">{through}<span className="text-[#B8A8D8] text-[12px]">/{keep}</span></span>
                <span className="text-[9px] font-bold tracking-[0.24em] text-[#E8DCFF]">THROUGH</span>
              </div>
            ) : (
              <div className="flex items-center gap-3 bg-[#14082a]/88 px-3 py-1 rounded-full">
                <span className="font-num text-[15px] font-semibold tabular-nums text-white leading-none">{alive}</span>
                <span className="text-[9px] font-bold tracking-[0.24em] text-[#E8DCFF]">STANDING</span>
                <span className="text-[9px] tracking-[0.18em] text-[#B8A8D8]">{type === 'grand' ? 'LAST ONE WINS' : `${keep} GO THROUGH`}</span>
              </div>
            )}
            {mini && phase === CGP.Play && (
              <div className="flex items-center gap-2 px-3 py-1 rounded-full" style={{ background: `${MINI_HEX[mini]}26`, boxShadow: `inset 0 0 0 1px ${MINI_HEX[mini]}88` }}>
                <span className="text-[10px] font-black italic tracking-[0.16em] uppercase" style={{ color: MINI_HEX[mini] }}>{MINI_LABEL[mini]}</span>
                <span className="text-[9px] tracking-[0.18em] text-[#E8DCFF]">GAME {mi + 1}/3</span>
                <span className="font-num text-[11px] tabular-nums text-white">{Math.max(0, Math.ceil(CG_MINI_SEC - mt))}s</span>
              </div>
            )}
          </div>
        } />
      </div>

      <div className={`absolute left-2 sm:left-3 ${small ? 'top-[132px] w-[140px]' : 'top-3 w-[232px]'} flex flex-col rounded-lg overflow-hidden`}>
        <div className="flex items-center justify-between bg-[#14082a]/92 px-2 py-1" style={{ borderTop: `3px solid ${hex}` }}>
          <span className="text-[9px] font-bold tracking-[0.24em] text-[#E8DCFF]">RUNNERS</span>
          {!small && <span className="text-[9px] tracking-[0.16em] text-[#B8A8D8]">{plan[round] ? `${plan[round].entrants} IN · ${plan[round].keep} ${type === 'grand' ? 'WINS' : 'GO ON'}` : ''}</span>}
        </div>
        {towerRows.map((r, k) => {
          const tag = r.out ? 'OUT' : r.order > 0 && race ? 'THROUGH' : r.resp ? 'SPLASH' : r.st === CGST.Stun ? 'BONK' : '';
          const tagColor = tag === 'THROUGH' ? '#3dffb0' : tag === 'OUT' ? '#FF4A7A' : tag === 'SPLASH' ? '#21E6FF' : '#FFD23F';
          return (
            <button key={r.i} type="button" onClick={() => onSelect(r.i)} aria-pressed={follow === r.i}
              className={`pointer-events-auto flex items-center gap-1.5 bg-[#14082a]/78 hover:bg-[#241446]/90 px-2 ${small ? 'py-[2px]' : 'py-[3px]'} text-left ${r.out ? 'opacity-45' : ''} ${follow === r.i ? 'ring-1 ring-inset ring-white/70' : ''}`}>
              <span className="font-num text-[10px] tabular-nums text-[#B8A8D8] w-4 text-right">{k + 1}</span>
              <Chip color={colors[r.i]} dim={r.out} />
              <span className={`flex-1 min-w-0 truncate ${small ? 'text-[10px]' : 'text-[11.5px]'} font-semibold text-white`}>{cleanName(parts[r.i]?.name ?? '')}</span>
              {tag ? <span className="text-[8px] font-bold tracking-[0.14em]" style={{ color: tagColor }}>{tag}</span>
                : !small && race && phase === CGP.Play ? <span className="block w-10 h-[4px] rounded-full bg-[#2a1d48]"><span className="block h-full rounded-full" style={{ width: `${Math.min(100, (r.prog / Math.max(1, maxProg)) * 100)}%`, background: colors[r.i] }} /></span> : null}
            </button>
          );
        })}
      </div>

      {phase === CGP.Intro && course && (
        <div key={`intro${round}`} className="absolute left-1/2 top-[28%] -translate-x-1/2 w-[min(580px,88vw)]">
          <div className="animate-[cgPop_0.45s_ease-out] rounded-2xl bg-[#14082a]/90 backdrop-blur-sm px-5 py-4" style={{ boxShadow: `0 0 0 2px ${hex}, 0 0 40px ${hex}55` }}>
            <div className="text-[10px] font-bold tracking-[0.3em] text-[#B8A8D8]">{type === 'grand' ? 'THE FINAL' : `STAGE ${round + 1} OF 4`}</div>
            <div className="mt-1 font-display font-black italic uppercase text-3xl sm:text-5xl leading-none" style={{ color: hex, textShadow: `0 0 28px ${hex}88` }}>{CG_ROUND_LABEL[type]}</div>
            <div className="mt-2 text-[12px] sm:text-[13px] text-[#E8DCFF]">{ROUND_BLURB[type]}</div>
            {type === 'arena' && <div className="mt-2 flex gap-2">{course.minis.map((m, i) => <span key={m} className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em]" style={{ background: `${MINI_HEX[m]}33`, color: MINI_HEX[m] }}>{i + 1}. {MINI_LABEL[m]}</span>)}</div>}
            <div className="mt-3 flex items-center gap-3 text-[11px] tracking-[0.16em] uppercase"><span className="text-white font-semibold">{plan[round]?.entrants} runners</span><span className="text-[#B8A8D8]">{type === 'grand' ? 'one champion' : `${plan[round]?.keep} go through`}</span></div>
          </div>
        </div>
      )}
      {(phase === CGP.Countdown || (phase === CGP.Play && pt < 0.8)) && (
        <div className="absolute left-1/2 top-[34%] -translate-x-1/2 -translate-y-1/2">
          <div key={phase === CGP.Countdown ? Math.ceil(3 - pt) : 'go'} className="font-display font-black italic text-7xl sm:text-9xl leading-none animate-[cgPop_0.25s_ease-out]" style={{ color: phase === CGP.Countdown ? '#FFFFFF' : hex, textShadow: `0 0 40px ${hex}cc` }}>
            {phase === CGP.Countdown ? Math.max(1, Math.ceil(3 - pt)) : 'GO!'}
          </div>
        </div>
      )}
      {phase === CGP.Results && winner === undefined && (
        <div className="absolute left-1/2 top-[26%] -translate-x-1/2 w-[min(540px,88vw)]">
          <div className="rounded-2xl bg-[#14082a]/90 backdrop-blur-sm px-5 py-3" style={{ boxShadow: `inset 0 3px 0 ${hex}` }}>
            <div className="flex items-baseline justify-between"><span className="font-display font-black italic uppercase text-2xl sm:text-3xl text-white">{CG_ROUND_LABEL[type]} done</span>
              <span className="text-[11px] tracking-[0.18em] text-[#E8DCFF]"><span className="text-[#3dffb0] font-bold">{keep}</span> THROUGH · <span className="text-[#FF4A7A] font-bold">{lastOut.length}</span> OUT</span></div>
            {lastOut.length > 0 && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">{lastOut.map((s) => <span key={s} className="flex items-center gap-1.5 text-[11px] text-[#E8DCFF] line-through decoration-[#FF4A7A]/70"><Chip color={colors[s]} dim />{cleanName(parts[s]?.name ?? '')}</span>)}</div>}
          </div>
        </div>
      )}
      {phase === CGP.Ended && winner != null && winner >= 0 && (
        <div className="absolute left-1/2 bottom-[150px] sm:bottom-[170px] -translate-x-1/2 text-center w-[min(580px,90vw)] bg-gradient-to-b from-transparent via-[#14082a]/80 to-[#14082a]/85 px-4 pt-6 pb-3 rounded-b-2xl">
          <div className="text-[11px] font-bold tracking-[0.34em] text-[#FFD23F]">CHAOS GAMES CHAMPION</div>
          <div className="mt-1 font-display font-black italic uppercase text-4xl sm:text-6xl leading-none truncate" style={{ color: colors[winner], textShadow: `0 0 36px ${colors[winner]}cc` }}>{cleanName(parts[winner]?.name ?? '')}</div>
          <div className="mt-2 text-[12px] tracking-[0.2em] text-[#E8DCFF] uppercase">Outlasted {n - 1} runners through four stages</div>
        </div>
      )}
      {banner && phase === CGP.Play && (
        <div key={banner.key} className="absolute left-1/2 bottom-[150px] sm:bottom-[168px] -translate-x-1/2 text-center whitespace-nowrap animate-[cgPop_0.3s_ease-out]">
          <div className="font-display font-black italic uppercase text-2xl sm:text-4xl tracking-wide" style={{ color: banner.color, textShadow: `0 0 22px ${banner.color}cc` }}>{banner.text}</div>
          {banner.sub && <div className="text-[12px] sm:text-[13px] font-semibold text-white/90">{banner.sub}</div>}
        </div>
      )}
    </div>
  );
}
export default ChaosGamesHud;
