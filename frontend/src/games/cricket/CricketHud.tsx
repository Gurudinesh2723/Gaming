/**
 * ProxPlay Cricket broadcast graphics (original design): animated score bug with chase strip and win predictor,
 * delivery vs shot reveal card, SIX / FOUR / WICKET stingers, ball by ball strip, innings break and result cards.
 * Everything comes from server frames and events.
 */
import { useMemo } from 'react';
import { CricketField as F, CricketGlobal as CG, CricketPhase, DELIVERIES, IMPACT_SEC, OUTCOMES, SHOTS, type GameEvent } from '@vortrix/sim';
import { StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { DELIVERY_LABEL, SHOT_LABEL, WICKET_LABEL, crAccent, crField, crGlobal } from './frames';

type BallEv = GameEvent & { innings: number; ball: number; batter: number; bowler: number; delivery: string; shot: string; outcome: string; runs: number; wicket: string | null; impactT: number };

const BALL_STYLE: Record<string, { bg: string; fg: string; label: string }> = {
  dot: { bg: '#161b26', fg: '#8A93A3', label: '•' },
  '1': { bg: '#2a3242', fg: '#F5F7FA', label: '1' },
  '2': { bg: '#2a3242', fg: '#F5F7FA', label: '2' },
  '4': { bg: '#B88C47', fg: '#FFFFFF', label: '4' },
  '6': { bg: '#D9AD59', fg: '#0b0d12', label: '6' },
  wicket: { bg: '#E04F5F', fg: '#FFFFFF', label: 'W' },
};

const KEYFRAMES = `
@keyframes crPop { 0% { transform: scale(1.35); filter: brightness(2); } 100% { transform: scale(1); filter: none; } }
@keyframes crDrop { 0% { transform: translateY(-14px); opacity: 0; } 100% { transform: none; opacity: 1; } }
@keyframes crFlip { 0% { transform: rotateX(90deg); opacity: 0; } 100% { transform: none; opacity: 1; } }
@keyframes crBand { 0% { transform: scaleX(0) skewX(-14deg); } 100% { transform: scaleX(1) skewX(-14deg); } }
@keyframes crWord { 0% { transform: translateX(-40px) scale(1.6); opacity: 0; letter-spacing: 0.3em; } 60% { opacity: 1; } 100% { transform: none; opacity: 1; } }
@keyframes crSweep { 0% { transform: translateX(-120%) skewX(-20deg); } 100% { transform: translateX(220%) skewX(-20deg); } }
@keyframes crRise { 0% { transform: translateY(18px); opacity: 0; } 100% { transform: none; opacity: 1; } }
`;

const sig = (x: number) => 1 / (1 + Math.exp(-x));
/** a light win predictor for the batting side, from the state of the chase */
function winProb(o: { target: number; runs: number; wkts: number; bowled: number; per: number; wktLimit: number; superBall: boolean }) {
  const { target, runs, wkts, bowled, per, wktLimit } = o;
  if (target > 0) {
    const need = target - runs, left = per - bowled;
    if (need <= 0) return 0.99;
    if (left <= 0 || wkts >= wktLimit) return 0.01;
    const rrr = (need / left) * 6;
    return Math.min(0.97, Math.max(0.03, sig((10.5 - rrr) / 3 + (wktLimit - wkts - 1.5) * 0.55)));
  }
  if (o.superBall) return 0.5;
  const proj = bowled ? (runs / bowled) * per : per * 1.45;
  const raw = sig((proj - per * 1.45) / (per * 0.45) - wkts * 0.4);
  const w = Math.min(1, bowled / per);
  return 0.5 + (raw - 0.5) * w;
}

export function CricketHud({ source, tick, small, status }: GameHudProps) {
  const parts = source.participants;
  const colors = useMemo(() => parts.map((p, i) => crAccent(p.loadout, i)), [parts]);
  const f = tick.frame;
  const has = f.length > 12;
  const innings = has ? crGlobal(f, CG.Innings) : 1;
  const phase = has ? crGlobal(f, CG.Phase) : CricketPhase.Intro;
  const batter = has ? crGlobal(f, CG.Batter) : 0;
  const bowler = has ? crGlobal(f, CG.Bowler) : 1;
  const target = has ? crGlobal(f, CG.Target) : 0;
  const balls = has ? crGlobal(f, CG.Ball) : 0;
  const tl = has ? crGlobal(f, CG.BallClock) : 0;
  const superBall = innings >= 3;
  const mode = source.modeId;
  const perInnings = superBall ? 1 : mode === '1over' ? 6 : 12;
  const wktLimit = superBall ? 1 : mode === '1over' ? 2 : 3;
  const evs = source.eventsUntilNow();
  const { overBalls, last, endEv, inningsEnds } = useMemo(() => {
    const known: BallEv[] = [];
    let endEv: GameEvent | null = null;
    const inningsEnds: GameEvent[] = [];
    for (const e of evs) {
      if (e.type === 'ball' && (Number(e.impactT) || e.t) <= tick.t + 1e-6) known.push(e as BallEv);
      else if (e.type === 'end') endEv = e;
      else if (e.type === 'innings_end') inningsEnds.push(e);
    }
    const last = known.at(-1) ?? null;
    const cur = known.filter((b) => b.innings === innings);
    const overStart = Math.floor(Math.max(0, cur.length - 1) / 6) * 6;
    return { overBalls: cur.slice(overStart), last, endEv, inningsEnds };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evs.length, evs, Math.floor(tick.t * 6), innings]);
  const runs = has ? crField(f, batter, superBall ? F.SuperRuns : F.Runs) : 0;
  const wkts = has ? (superBall ? 0 : crField(f, batter, F.Wickets)) : 0;
  const ballsBowled = phase === CricketPhase.Ball && tl < 2.95 ? Math.max(0, balls - 1) : balls;
  const left = Math.max(0, perInnings - ballsBowled);
  const needed = target > 0 ? Math.max(0, target - runs) : 0;
  const overs = `${Math.floor(ballsBowled / 6)}.${ballsBowled % 6}`;
  const rr = ballsBowled ? ((runs * 6) / ballsBowled).toFixed(1) : '0.0';
  const rrr = left > 0 && target > 0 ? ((needed * 6) / left).toFixed(1) : null;
  const showReveal = last && phase === CricketPhase.Ball && tl >= IMPACT_SEC && last.innings === innings && last.ball === balls;
  const sting = showReveal ? (last!.outcome === '6' ? 'SIX' : last!.outcome === '4' ? 'FOUR' : last!.outcome === 'wicket' ? 'WICKET' : null) : null;
  const deliveryNow = has && crGlobal(f, CG.Delivery) >= 0 ? DELIVERIES[crGlobal(f, CG.Delivery)] : null;
  const shotNow = has && crGlobal(f, CG.Shot) >= 0 ? SHOTS[crGlobal(f, CG.Shot)] : null;
  const outcomeNow = has && crGlobal(f, CG.Outcome) >= 0 ? OUTCOMES[crGlobal(f, CG.Outcome)] : null;
  const firstEnd = inningsEnds.find((e) => e.innings === 1);
  const breakCard = phase === CricketPhase.InningsBreak && inningsEnds.length > 0 ? inningsEnds.at(-1)! : null;
  const showEnd = endEv && tick.t >= endEv.t;
  const bcol = colors[batter] ?? '#B88C47', wcol = colors[bowler] ?? '#FF632D';
  const winner = (endEv as GameEvent & { winner?: number | null } | null)?.winner;
  const pBat = showEnd ? (winner == null ? 0.5 : winner === batter ? 1 : 0) : winProb({ target, runs, wkts, bowled: ballsBowled, per: perInnings, wktLimit, superBall });
  const batName = cleanName(parts[batter]?.name ?? 'Batter');
  const bowlName = cleanName(parts[bowler]?.name ?? 'Bowler');
  const stingCol = sting === 'SIX' ? '#D9AD59' : sting === 'FOUR' ? '#B88C47' : '#E04F5F';

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <style>{KEYFRAMES}</style>

      {/* ---------------- score bug */}
      <div className={`absolute left-2 sm:left-3 top-2 sm:top-3 ${small ? 'w-[min(72vw,300px)]' : 'w-[min(46vw,440px)]'}`} style={{ animation: 'crDrop 0.4s ease-out' }}>
        <div className="relative overflow-hidden border border-white/10 shadow-[0_10px_30px_rgba(0,0,0,0.45)]" style={{ background: 'linear-gradient(100deg, rgba(10,14,24,0.94), rgba(16,22,38,0.9))', clipPath: 'polygon(0 0, 100% 0, calc(100% - 16px) 100%, 0 100%)' }}>
          <div className="absolute inset-y-0 left-0 w-[6px]" style={{ background: `linear-gradient(${bcol}, ${bcol}88)`, boxShadow: `0 0 16px ${bcol}` }} />
          <div className="absolute inset-0 overflow-hidden pointer-events-none"><div className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/10 to-transparent" style={{ animation: 'crSweep 5s ease-in-out infinite' }} /></div>
          <div className="pl-4 pr-7 pt-1.5 pb-1.5 sm:pt-2">
            <div className="flex items-center gap-2 text-[9px] sm:text-[10px] font-semibold tracking-[0.22em] text-[var(--px-muted)]">
              <span className="px-1.5 py-[1px] text-[var(--px-surface)] font-black" style={{ background: '#D9AD59' }}>PX</span>
              <span className="text-[#D9AD59]">CRICKET</span>
              <span>{superBall ? `SUPER BALL ${Math.floor((innings - 3) / 2) + 1}` : innings === 1 ? '1ST INNINGS' : '2ND INNINGS'}</span>
              <StatusPill status={status} />
            </div>
            <div className="mt-0.5 flex items-center gap-2 min-w-0">
              <span className={`font-display font-black italic truncate ${small ? 'text-[15px]' : 'text-[22px]'}`} style={{ color: '#F5F7FA', textShadow: `0 0 14px ${bcol}66` }}>{batName}</span>
              <span key={`${runs}-${wkts}`} className={`ml-auto font-num tabular-nums text-white ${small ? 'text-[24px]' : 'text-[36px]'} leading-none`} style={{ animation: 'crPop 0.5s ease-out' }}>
                {runs}<span className="text-[var(--px-muted)]">/{wkts}</span>
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-3 text-[10px] sm:text-[11px] tracking-[0.12em] text-[var(--px-text-2)] whitespace-nowrap">
              <span>OVERS <b className="font-num text-white">{overs}</b><span className="text-[var(--px-muted)]">/{superBall ? '0.1' : mode === '1over' ? '1' : '2'}</span></span>
              <span>RR <b className="font-num text-white">{rr}</b></span>
              <span className="truncate">V <b style={{ color: wcol }}>{bowlName.toUpperCase()}</b></span>
            </div>
          </div>
        </div>
        {/* chase strip */}
        {target > 0 && phase !== CricketPhase.Ended && (
          <div className="mt-[2px] flex items-center gap-2 px-3 py-1 text-[var(--px-surface)]" style={{ background: 'linear-gradient(90deg, #e2b866, #b8873a)', clipPath: 'polygon(0 0, 100% 0, calc(100% - 10px) 100%, 0 100%)', animation: 'crRise 0.35s ease-out' }}>
            <span className="text-[10px] font-black tracking-[0.2em]">TARGET {target}</span>
            <span className="text-[11px] sm:text-[12px] font-bold">NEED <b className="font-num">{needed}</b> OFF <b className="font-num">{left}</b></span>
            {rrr && !superBall && <span className="ml-auto text-[10px] font-black tracking-[0.12em]">RRR {rrr}</span>}
          </div>
        )}
        {/* win predictor */}
        {phase !== CricketPhase.Intro && (
          <div className={`mt-[2px] bg-[var(--px-ink)]/85 px-3 py-1 ${small ? 'hidden' : ''}`} style={{ clipPath: 'polygon(0 0, 100% 0, calc(100% - 8px) 100%, 0 100%)' }}>
            <div className="flex items-center justify-between text-[9px] tracking-[0.22em] text-[var(--px-muted)]">
              <span style={{ color: bcol }} className="font-num">{Math.round(pBat * 100)}%</span>
              <span>WIN PREDICTOR</span>
              <span style={{ color: wcol }} className="font-num">{Math.round((1 - pBat) * 100)}%</span>
            </div>
            <div className="mt-0.5 h-[5px] flex overflow-hidden bg-white/5">
              <div className="h-full transition-[width] duration-700 ease-out" style={{ width: `${pBat * 100}%`, background: `linear-gradient(90deg, ${bcol}88, ${bcol})` }} />
              <div className="h-full w-[2px] bg-white" />
              <div className="h-full flex-1" style={{ background: `linear-gradient(90deg, ${wcol}, ${wcol}88)` }} />
            </div>
          </div>
        )}
        {innings === 1 && !small && phase !== CricketPhase.Ended && (
          <div className="mt-[2px] inline-flex items-center gap-2 bg-[var(--px-ink)]/75 px-2.5 py-0.5 text-[9px] tracking-[0.18em] text-[var(--px-muted)]">
            WICKETS IN HAND <b className="font-num text-white text-[11px]">{Math.max(0, wktLimit - wkts)}</b>
            <span className="text-white/20">|</span> BALLS LEFT <b className="font-num text-white text-[11px]">{left}</b>
          </div>
        )}
        {firstEnd && innings === 2 && !small && (
          <div className="mt-[2px] text-[9px] tracking-[0.16em] text-[var(--px-muted)] bg-[var(--px-ink)]/70 inline-block px-2 py-0.5">
            1ST INNINGS {cleanName(parts[Number(firstEnd.batter)]?.name ?? '').toUpperCase()} <b className="text-white font-num">{String(firstEnd.runs)}/{String(firstEnd.wickets)}</b>
          </div>
        )}
      </div>

      {/* ---------------- delivery vs shot reveal */}
      {(deliveryNow || shotNow) && phase === CricketPhase.Ball && (
        <div key={`rv-${innings}-${balls}`} className={`absolute left-1/2 -translate-x-1/2 ${small ? 'top-[150px]' : 'top-3'} flex items-stretch`} style={{ animation: 'crDrop 0.35s ease-out', perspective: '600px' }}>
          <div className="px-3 sm:px-4 py-1 sm:py-1.5 text-right" style={{ background: `linear-gradient(90deg, rgb(var(--px-ink-rgb) / 0.6), rgb(var(--px-ink-rgb) / 0.92))`, borderBottom: `3px solid ${wcol}`, clipPath: 'polygon(12px 0, 100% 0, 100% 100%, 0 100%)' }}>
            <div className="text-[8px] sm:text-[9px] tracking-[0.24em] text-[var(--px-muted)]">DELIVERY</div>
            <div className="font-display font-black italic text-[13px] sm:text-[17px] text-white" style={{ animation: deliveryNow ? 'crFlip 0.35s ease-out' : undefined }}>{deliveryNow ? DELIVERY_LABEL[deliveryNow].toUpperCase() : '···'}</div>
          </div>
          <div className="px-2 grid place-items-center text-[var(--px-surface)] font-black italic text-[11px]" style={{ background: '#D9AD59' }}>V</div>
          <div className="px-3 sm:px-4 py-1 sm:py-1.5" style={{ background: `linear-gradient(90deg, rgb(var(--px-ink-rgb) / 0.92), rgb(var(--px-ink-rgb) / 0.6))`, borderBottom: `3px solid ${bcol}`, clipPath: 'polygon(0 0, 100% 0, calc(100% - 12px) 100%, 0 100%)' }}>
            <div className="text-[8px] sm:text-[9px] tracking-[0.24em] text-[var(--px-muted)]">SHOT</div>
            <div key={shotNow ?? 'x'} className="font-display font-black italic text-[13px] sm:text-[17px] text-white" style={{ animation: shotNow ? 'crFlip 0.35s ease-out' : undefined }}>{shotNow ? SHOT_LABEL[shotNow].toUpperCase() : '···'}</div>
          </div>
        </div>
      )}

      {/* ---------------- stingers */}
      {sting && last && (
        <div key={`st-${last.innings}-${last.ball}`} className="absolute inset-x-0 top-[30%] sm:top-[32%] flex flex-col items-center">
          <div className="relative w-full flex justify-center">
            <div className="absolute inset-y-[12%] left-[8%] right-[8%] origin-left" style={{ background: `linear-gradient(90deg, transparent, ${stingCol}cc 20%, ${stingCol} 50%, ${stingCol}cc 80%, transparent)`, animation: 'crBand 0.35s cubic-bezier(.2,.9,.3,1) both', opacity: 0.85 }} />
            <div className="absolute inset-y-[12%] left-[8%] right-[8%] overflow-hidden"><div className="absolute inset-y-0 w-1/4 bg-white/40" style={{ animation: 'crSweep 0.9s ease-out 0.15s both' }} /></div>
            <div className={`relative font-display font-black italic leading-none text-white ${small ? 'text-[64px]' : 'text-[128px]'}`}
              style={{ animation: 'crWord 0.45s cubic-bezier(.2,.9,.3,1) both', textShadow: '0 6px 0 rgba(0,0,0,0.35), 0 0 40px rgba(255,255,255,0.35)' }}>{sting}</div>
          </div>
          <div className="mt-2 flex items-center gap-2 bg-[var(--px-ink)]/88 px-3 py-1 text-[11px] sm:text-[14px] tracking-[0.2em] text-white" style={{ animation: 'crRise 0.4s ease-out 0.25s both' }}>
            {last.wicket ? <>
              <span style={{ color: stingCol }} className="font-black">{WICKET_LABEL[last.wicket]?.toUpperCase()}</span>
              <span>{cleanName(parts[last.batter]?.name ?? '').toUpperCase()}</span>
              <span className="text-[var(--px-muted)]">B {cleanName(parts[last.bowler]?.name ?? '').toUpperCase()}</span>
            </> : <>
              <span>{cleanName(parts[last.batter]?.name ?? '').toUpperCase()}</span>
              <span className="text-[var(--px-muted)]">{SHOT_LABEL[last.shot]?.toUpperCase()} OFF A {DELIVERY_LABEL[last.delivery]?.toUpperCase()}</span>
            </>}
          </div>
        </div>
      )}
      {!sting && outcomeNow && showReveal && (outcomeNow === '1' || outcomeNow === '2' || outcomeNow === 'dot') && (
        <div key={`o-${innings}-${balls}`} className="absolute left-1/2 -translate-x-1/2 top-[38%] flex items-center" style={{ animation: 'crRise 0.3s ease-out' }}>
          <div className="px-4 py-1 font-display font-black italic text-[22px] sm:text-[30px] tracking-[0.08em] text-white" style={{ background: 'linear-gradient(90deg, rgb(var(--px-ink-rgb) / 0.4), rgb(var(--px-ink-rgb) / 0.9), rgb(var(--px-ink-rgb) / 0.4))' }}>
            {outcomeNow === 'dot' ? 'DOT BALL' : `${outcomeNow} RUN${outcomeNow === '1' ? '' : 'S'}`}
          </div>
        </div>
      )}

      {/* ---------------- innings break */}
      {breakCard && (
        <div className="absolute left-1/2 top-[26%] -translate-x-1/2 w-[min(92vw,480px)] overflow-hidden border border-white/15 shadow-[0_20px_60px_rgba(0,0,0,0.6)]" style={{ background: 'linear-gradient(160deg, rgba(14,20,36,0.96), rgba(6,8,14,0.96))', animation: 'crRise 0.45s ease-out' }}>
          <div className="h-[3px]" style={{ background: `linear-gradient(90deg, ${colors[0]}, #D9AD59, ${colors[1]})` }} />
          <div className="p-4 sm:p-5 text-center">
            <div className="text-[10px] tracking-[0.34em] text-[#D9AD59]">{Number(breakCard.innings) >= 3 ? 'SUPER BALL' : 'END OF INNINGS'}</div>
            <div className="mt-1 font-display font-black italic text-[22px] sm:text-[26px] text-white truncate">{cleanName(parts[Number(breakCard.batter)]?.name ?? '')}</div>
            <div className="font-num text-[48px] sm:text-[56px] leading-none text-white">{String(breakCard.runs)}<span className="text-[var(--px-muted)]">/{String(breakCard.wickets)}</span></div>
            {Number(breakCard.innings) === 1 && <div className="mt-3 inline-block px-3 py-1 text-[12px] font-bold tracking-[0.16em] text-[var(--px-surface)]" style={{ background: '#D9AD59' }}>{cleanName(parts[1 - Number(breakCard.batter)]?.name ?? '').toUpperCase()} NEEDS {Number(breakCard.runs) + 1} TO WIN</div>}
            {Number(breakCard.innings) === 2 && !showEnd && <div className="mt-3 text-[12px] tracking-[0.16em] text-[#D9AD59]">SCORES LEVEL: SUPER BALL</div>}
          </div>
        </div>
      )}

      {/* ---------------- result */}
      {showEnd && endEv && (
        <div className="absolute inset-x-0 top-[24%] flex justify-center px-3" style={{ animation: 'crRise 0.5s ease-out' }}>
          <div className="w-[min(94vw,560px)] overflow-hidden border border-white/15 text-center shadow-[0_20px_60px_rgba(0,0,0,0.6)]" style={{ background: 'linear-gradient(160deg, rgba(14,20,36,0.96), rgba(6,8,14,0.96))' }}>
            <div className="h-[4px]" style={{ background: winner == null ? '#D9AD59' : colors[winner] }} />
            <div className="p-4 sm:p-6">
              <div className="text-[11px] tracking-[0.34em] text-[#D9AD59]">{winner == null ? 'MATCH TIED' : 'RESULT'}</div>
              <div className="mt-1 font-display font-black italic text-[34px] sm:text-[56px] leading-none text-white" style={{ textShadow: winner == null ? undefined : `0 0 30px ${colors[winner]}88` }}>
                {winner == null ? 'DRAW' : `${cleanName(parts[winner]?.name ?? '')} WINS`}
              </div>
              <div className="mt-2 text-[13px] sm:text-[16px] tracking-[0.14em] text-[var(--px-text-2)] uppercase">{String((endEv as GameEvent & { margin?: string }).margin ?? '')}</div>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- ball by ball */}
      <div className={`absolute inset-x-0 ${small ? 'bottom-[112px]' : 'bottom-[122px]'} flex justify-center`}>
        <div className="flex items-center gap-1.5 px-3 py-1.5" style={{ background: 'linear-gradient(90deg, rgb(var(--px-ink-rgb) / 0.55), rgb(var(--px-ink-rgb) / 0.9), rgb(var(--px-ink-rgb) / 0.55))', clipPath: 'polygon(10px 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 10px 100%, 0 50%)' }}>
          {!small && <span className="mr-1 text-[9px] tracking-[0.24em] text-[var(--px-muted)]">THIS OVER</span>}
          {Array.from({ length: superBall ? 1 : 6 }, (_, i) => {
            const b = overBalls[i];
            const st = b ? BALL_STYLE[b.outcome] : null;
            return (
              <span key={`${i}-${b ? `${b.innings}.${b.ball}` : 'e'}`} className={`grid place-items-center rounded-full font-num font-bold ${small ? 'w-6 h-6 text-[11px]' : 'w-7 h-7 text-[13px]'}`}
                style={{ background: st?.bg ?? 'transparent', color: st?.fg ?? '#4a5160', border: st ? '1px solid rgba(255,255,255,0.12)' : '1px dashed #3a4150', boxShadow: b && (b.outcome === '6' || b.outcome === 'wicket' || b.outcome === '4') ? `0 0 12px ${st!.bg}` : undefined, animation: b ? 'crPop 0.45s ease-out' : undefined }}>
                {st?.label ?? ''}
              </span>
            );
          })}
          {rrr && !superBall && !small && <span className="ml-2 text-[9px] tracking-[0.2em] text-[var(--px-muted)]">RRR <b className="font-num text-[#D9AD59] text-[12px]">{rrr}</b></span>}
        </div>
      </div>
    </div>
  );
}

export default CricketHud;
