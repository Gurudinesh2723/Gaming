/** ProxPlay Knockout broadcast HUD (concept: name plates with health & stamina, round badge, last move, move history). */
import { useEffect, useMemo, useState } from 'react';
import {
  KNOCKOUT_FRAME_STRIDE as S, KnockoutField as F, KnockoutGlobal as KG, KNOCKOUT_GLOBAL_OFFSET as GO, KnockoutPhase, KNOCKOUT_ROUNDS, KNOCKOUT_EXCHANGES_PER_ROUND,
  type BoxerConfig, type GameEvent,
} from '@vortrix/sim';
import { Panel, SmoothBar, StatusPill, cleanName, pct } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';

const CORNER = ['#B88C47', '#FF632D'];
const MOVE_LABEL: Record<string, string> = { jab: 'Jab', cross: 'Cross', hook: 'Hook', uppercut: 'Uppercut', block: 'Block', dodge: 'Dodge', clinch: 'Clinch', recover: 'Recover' };

function hexSat(hex: string) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  return mx === 0 ? 0 : (mx - mn) / mx;
}
/** accent colour per boxer: their livery if it is colourful, else the corner colour */
export function boxerAccent(l: unknown, slot: number) {
  const c = (l ?? {}) as Partial<BoxerConfig>;
  if (c.colorPrimary && hexSat(c.colorPrimary) > 0.35) return c.colorPrimary;
  if (c.colorSecondary && hexSat(c.colorSecondary) > 0.35) return c.colorSecondary;
  return CORNER[slot % 2];
}

type ExEv = GameEvent & { round: number; idx: number; moves: { move: string; target?: string }[]; outcome: string[]; damage: number[] };

function Plate({ slot, name, frameLabel, color, health, stamina, kd, lastMove, side, small }: {
  slot: number; name: string; frameLabel: string; color: string; health: number; stamina: number; kd: number; lastMove: string | null; side: 'left' | 'right'; small: boolean;
}) {
  const [ghost, setGhost] = useState(health);
  useEffect(() => { const id = setTimeout(() => setGhost(health), 450); return () => clearTimeout(id); }, [health]);
  const dir = side === 'left' ? 'ltr' : 'rtl';
  return (
    <div className={`flex flex-col gap-1 ${side === 'right' ? 'items-end' : ''} ${small ? 'w-[46vw] max-w-[220px]' : 'w-[min(38vw,420px)]'}`}>
      <Panel color={color} side={side} className="w-full">
        <div className={`px-3 ${small ? 'py-1.5' : 'py-2'} ${side === 'right' ? 'text-right' : ''}`}>
          <div className={`flex items-baseline gap-2 ${side === 'right' ? 'flex-row-reverse' : ''}`}>
            {!small && <span className="text-[10px] font-semibold tracking-[0.2em] text-[var(--px-text-2)]">AGENT:</span>}
            <span className={`font-display font-black truncate ${small ? 'text-[16px]' : 'text-[24px]'}`} style={{ color: slot === 0 ? '#DDE8FF' : '#FFE2CF', textShadow: `0 0 14px ${color}88` }}>{cleanName(name)}</span>
            {kd > 0 && <span className="text-[10px] font-bold tracking-[0.14em] text-[#FF3B2D]">{kd} KD</span>}
          </div>
          <div className={`mt-1 grid ${small ? 'grid-cols-[1fr_34px]' : 'grid-cols-[64px_1fr_40px]'} items-center gap-x-2 gap-y-1`}>
            {!small && <span className="text-[10px] font-semibold tracking-[0.18em] text-[var(--px-text-2)]">HEALTH</span>}
            <SmoothBar value={health} ghost={ghost} color={health > 0.3 ? '#35E06F' : '#FF3B2D'} height={small ? 7 : 10} dir={dir} />
            <span className="font-num text-[14px] text-white tabular-nums text-right">{pct(health)}</span>
            {!small && <span className="text-[10px] font-semibold tracking-[0.18em] text-[var(--px-text-2)]">STAMINA</span>}
            <SmoothBar value={stamina} color="#F2C230" height={small ? 5 : 8} dir={dir} />
            <span className="font-num text-[13px] text-[var(--px-text-2)] tabular-nums text-right">{pct(stamina)}</span>
          </div>
        </div>
      </Panel>
      {!small && (
        <div className={`flex items-center gap-2 ${side === 'right' ? 'flex-row-reverse' : ''}`}>
          <span className="text-[10px] font-semibold tracking-[0.18em] text-[var(--px-text-2)] bg-[var(--px-ink)]/80 px-2 py-1">{frameLabel}</span>
          {lastMove && (
            <span className="text-[10px] font-semibold tracking-[0.18em] bg-[var(--px-ink)]/80 px-2 py-1 text-[var(--px-text-2)]">LAST MOVE: <b className="ml-1 font-display text-[13px] italic tracking-[0.06em]" style={{ color }}>{lastMove.toUpperCase()}</b></span>
          )}
        </div>
      )}
    </div>
  );
}

export function KnockoutHud({ source, tick, small, status }: GameHudProps) {
  const parts = source.participants;
  const colors = useMemo(() => parts.map((p, i) => boxerAccent(p.loadout, i)), [parts]);
  const f = tick.frame;
  const has = f.length > GO;
  const round = has ? f[GO + KG.Round] || 1 : 1;
  const exch = has ? f[GO + KG.Exchange] || 1 : 1;
  const phase = has ? f[GO + KG.Phase] : KnockoutPhase.Intro;
  const count = has ? f[GO + KG.Count] : 0;
  const evs = source.eventsUntilNow();
  // derive history / scorecards / knockdowns from released events (presentation only)
  const { history, cards, kds, lastRoundEnd, koEv, endEv, lastKd } = useMemo(() => {
    const history: { round: number; move: string; out: string; dmg: number }[][] = [[], []];
    const cards: [number, number][] = [];
    const kds = [0, 0];
    let lastRoundEnd: (GameEvent & { round: number; scores: [number, number]; totals: [number, number] }) | null = null;
    let koEv: GameEvent | null = null, endEv: GameEvent | null = null, lastKd: GameEvent | null = null;
    for (const e of evs) {
      if (e.type === 'exchange') {
        const x = e as ExEv;
        // a move is "known" once its impact has happened
        if ((Number(e.impactT) || e.t) > tick.t) continue;
        for (let i = 0; i < 2; i++) history[i].push({ round: x.round, move: x.moves[i]?.move ?? '', out: x.outcome[i], dmg: x.damage[i] });
      } else if (e.type === 'round_end') { const r = e as GameEvent & { round: number; scores: [number, number]; totals: [number, number] }; cards[r.round - 1] = r.scores; lastRoundEnd = r; }
      else if (e.type === 'knockdown') { kds[Number(e.a)]++; lastKd = e; }
      else if (e.type === 'ko') koEv = e;
      else if (e.type === 'end') endEv = e;
    }
    return { history, cards, kds, lastRoundEnd, koEv, endEv, lastKd };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evs.length, evs, Math.floor(tick.t * 4)]);

  const roundEndCard = lastRoundEnd && tick.t - lastRoundEnd.t < 3.2 && phase === KnockoutPhase.RoundBreak ? lastRoundEnd : null;
  const frameLabel = (i: number) => String(((parts[i]?.loadout ?? {}) as Partial<BoxerConfig>).frame ?? 'boxer').toUpperCase();
  const totals = cards.reduce<[number, number]>((a, c) => (c ? [a[0] + c[0], a[1] + c[1]] : a), [0, 0]);
  const showKO = koEv && tick.t - koEv.t < 6 && tick.t >= koEv.t;
  const showDecision = !showKO && endEv && tick.t >= endEv.t && (endEv as GameEvent & { reason: string }).reason !== 'KO' && (endEv as GameEvent & { reason: string }).reason !== 'TKO';

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      {/* plates */}
      <div className="absolute left-2 sm:left-3 top-2 sm:top-3">
        <Plate slot={0} name={parts[0]?.name ?? 'Blue'} frameLabel={frameLabel(0)} color={colors[0]} health={has ? f[F.Health] : 1} stamina={has ? f[F.Stamina] : 1} kd={kds[0]} lastMove={history[0].at(-1)?.move ? MOVE_LABEL[history[0].at(-1)!.move] : null} side="left" small={small} />
      </div>
      <div className="absolute right-2 sm:right-3 top-2 sm:top-3">
        <Plate slot={1} name={parts[1]?.name ?? 'Orange'} frameLabel={frameLabel(1)} color={colors[1]} health={has ? f[S + F.Health] : 1} stamina={has ? f[S + F.Stamina] : 1} kd={kds[1]} lastMove={history[1].at(-1)?.move ? MOVE_LABEL[history[1].at(-1)!.move] : null} side="right" small={small} />
      </div>
      {/* title + round */}
      <div className={`absolute left-1/2 -translate-x-1/2 ${small ? 'top-[92px]' : 'top-2 sm:top-3'} flex flex-col items-center`}>
        {!small && (
          <div className="text-center leading-none bg-[var(--px-ink)]/80 px-6 pt-1.5 pb-2" style={{ clipPath: 'polygon(0 0, 100% 0, calc(100% - 16px) 100%, 16px 100%)' }}>
            <div className="font-display font-black text-[24px] tracking-[0.04em] text-transparent bg-clip-text bg-gradient-to-b from-white to-[#9aa3b2] whitespace-nowrap">PROXPLAY</div>
            <div className="font-display font-black text-[12px] tracking-[0.55em] text-[#FFB02D] mt-0.5">KNOCKOUT</div>
          </div>
        )}
        <div className="mt-2 flex items-center gap-2">
          <span className="text-[var(--px-acc-2)] font-black text-lg">«</span>
          <div className="relative px-5 py-1 bg-[var(--px-ink)]/88 border border-[var(--px-text-2)]/25" style={{ clipPath: 'polygon(10px 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 10px 100%, 0 50%)' }}>
            <div className="font-display font-black text-[20px] sm:text-[26px] text-white tracking-[0.04em]">ROUND {round}</div>
          </div>
          <span className="text-[#FF632D] font-black text-lg">»</span>
        </div>
        <div className="mt-1 flex items-center gap-2 bg-[var(--px-ink)]/75 px-2.5 py-0.5">
          <StatusPill status={status} />
          <span className="text-[10px] tracking-[0.18em] text-[var(--px-muted)]">EXCHANGE {Math.min(exch, KNOCKOUT_EXCHANGES_PER_ROUND)}/{KNOCKOUT_EXCHANGES_PER_ROUND}</span>
        </div>
        {/* round scores */}
        {cards.length > 0 && (
          <div className="mt-1 flex gap-px bg-[var(--px-text-2)]/10 text-[11px]">
            {Array.from({ length: KNOCKOUT_ROUNDS }, (_, r) => (
              <div key={r} className="bg-[var(--px-ink)]/85 px-2 py-0.5 text-center min-w-[44px]">
                <div className="text-[8px] tracking-[0.2em] text-[var(--px-muted)]">R{r + 1}</div>
                <div className="font-num text-[13px] tabular-nums">{cards[r] ? <><span style={{ color: colors[0] }}>{cards[r][0]}</span> · <span style={{ color: colors[1] }}>{cards[r][1]}</span></> : '·'}</div>
              </div>
            ))}
            <div className="bg-[var(--px-ink)]/85 px-2 py-0.5 text-center min-w-[52px]">
              <div className="text-[8px] tracking-[0.2em] text-[#D9AD59]">TOTAL</div>
              <div className="font-num text-[13px] tabular-nums">{totals[0]} · {totals[1]}</div>
            </div>
          </div>
        )}
      </div>
      {/* knockdown count */}
      {phase === KnockoutPhase.Count && count > 0 && !showKO && (
        <div className="absolute inset-x-0 top-[30%] text-center">
          <div className="font-display font-black italic text-[22px] sm:text-[30px] tracking-[0.2em] text-[#FF3B2D]">KNOCKDOWN</div>
          <div key={count} className="font-num font-semibold text-[96px] sm:text-[150px] leading-none text-white animate-[ping_0.5s_ease-out_1_reverse]" style={{ textShadow: '0 0 40px rgba(255,80,40,0.7)' }}>{count}</div>
          {lastKd && <div className="text-[12px] tracking-[0.2em] text-[var(--px-text-2)] uppercase">{cleanName(parts[Number(lastKd.a)]?.name ?? '')} is down</div>}
        </div>
      )}
      {(source as { replaying?: boolean }).replaying && (
        <div className="absolute left-1/2 -translate-x-1/2 top-[44%] bg-[var(--px-ink)]/80 px-4 py-1 border-y border-[#D9AD59]/60">
          <span className="font-display font-black italic tracking-[0.3em] text-[#D9AD59] text-[18px]">INSTANT REPLAY</span>
        </div>
      )}
      {/* round end card */}
      {roundEndCard && (
        <div className="absolute left-1/2 top-[34%] -translate-x-1/2 w-[min(92vw,460px)] bg-[var(--px-ink)]/92 border border-[var(--px-text-2)]/20">
          <div className="h-[2px] bg-gradient-to-r from-[var(--px-acc-2)] via-[#D9AD59] to-[#FF632D]" />
          <div className="p-4 text-center">
            <div className="text-[10px] tracking-[0.3em] text-[var(--px-muted)]">END OF ROUND {roundEndCard.round}</div>
            <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
              <div className="font-display font-black text-[20px] truncate" style={{ color: colors[0] }}>{cleanName(parts[0]?.name ?? '')}</div>
              <div className="font-num text-[38px] leading-none text-white tabular-nums">{roundEndCard.scores[0]} · {roundEndCard.scores[1]}</div>
              <div className="font-display font-black text-[20px] truncate" style={{ color: colors[1] }}>{cleanName(parts[1]?.name ?? '')}</div>
            </div>
            <div className="mt-1 text-[11px] tracking-[0.16em] text-[var(--px-text-2)]">JUDGES' TOTAL {roundEndCard.totals[0]} · {roundEndCard.totals[1]}</div>
          </div>
        </div>
      )}
      {showKO && koEv && (
        <div className="absolute inset-x-0 top-[26%] text-center">
          <div className="font-display font-black italic text-[90px] sm:text-[150px] leading-none text-transparent bg-clip-text bg-gradient-to-b from-[#FFE6A0] to-[#FF632D]" style={{ filter: 'drop-shadow(0 0 30px rgba(255,120,40,0.6))' }}>{String((koEv as GameEvent & { kind: string }).kind)}!</div>
          <div className="mt-1 inline-block bg-[var(--px-ink)]/85 px-4 py-1 font-display font-extrabold text-[20px] sm:text-[26px]" style={{ color: colors[Number(koEv.by)] }}>{cleanName(parts[Number(koEv.by)]?.name ?? '')} WINS</div>
        </div>
      )}
      {showDecision && endEv && (
        <div className="absolute inset-x-0 top-[30%] text-center">
          <div className="text-[11px] tracking-[0.3em] text-[#D9AD59]">JUDGES' DECISION</div>
          <div className="font-display font-black text-[44px] sm:text-[72px] leading-none text-white">{(endEv as GameEvent & { winner: number | null }).winner == null ? 'DRAW' : `${cleanName(parts[Number((endEv as GameEvent & { winner: number }).winner)]?.name ?? '')}`}</div>
          <div className="mt-1 font-num text-[26px] text-[var(--px-text-2)]">{totals[0]} · {totals[1]}</div>
        </div>
      )}
      {/* move history ticker */}
      <div className={`absolute inset-x-0 ${small ? 'bottom-[112px]' : 'bottom-[122px]'} hud-safe-x grid grid-cols-2 gap-2`}>
        {[0, 1].map((i) => (
          <div key={i} className={`flex items-center gap-1.5 min-w-0 overflow-hidden ${i === 1 ? 'flex-row-reverse' : ''}`}>
            {!small && <span className="shrink-0 text-[10px] font-semibold tracking-[0.16em] text-[var(--px-text-2)] bg-[var(--px-ink)]/80 px-2 py-1 truncate max-w-[180px]">{cleanName(parts[i]?.name ?? '').toUpperCase()} MOVES</span>}
            {history[i].slice(small ? -3 : -5).map((h, k, arr) => {
              const last = k === arr.length - 1;
              const good = h.dmg > 0.5;
              return (
                <span key={`${h.round}-${k}-${history[i].length}`} className="shrink-0 px-2 py-1 text-[10px] sm:text-[11px] font-semibold tracking-[0.1em] bg-[var(--px-ink)]/85 border"
                  style={{ borderColor: last ? colors[i] : 'rgb(var(--px-text-2-rgb) / 0.18)', color: good ? '#FFFFFF' : '#AEB6C4', boxShadow: last ? `0 0 10px ${colors[i]}66` : undefined, transform: 'skewX(-12deg)' }}>
                  <span style={{ display: 'inline-block', transform: 'skewX(12deg)' }}>R{h.round}: {MOVE_LABEL[h.move]?.toUpperCase() ?? h.move}{h.dmg > 0.5 ? ` · ${Math.round(h.dmg)}` : ''}</span>
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

export default KnockoutHud;
