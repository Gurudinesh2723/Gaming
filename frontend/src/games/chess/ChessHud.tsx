/** ProxPlay Chess HUD: player cards with material and captures, turn + move clock, move list, big moment callouts. */
import { useMemo } from 'react';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { CHF, CHG, PIECE_GLYPH, PIECE_NAME, chField, chGlobal, chOk, chSquare, chessAccent, whiteSlot } from './frames';

const START_COUNT = [0, 8, 2, 2, 2, 1, 1];
const REASON: Record<string, string> = {
  checkmate: 'Checkmate', stalemate: 'Stalemate', threefold: 'Threefold repetition', fifty_move: '50 move rule',
  insufficient_material: 'Insufficient material', adjudication: 'Adjudicated on material', adjudication_draw: 'Move limit: level material',
};

/** pieces missing from the board per colour (what the other side has captured) */
function capturedFrom(f: number[]): { byWhite: number[]; byBlack: number[] } {
  const cnt = new Array(13).fill(0);
  for (let i = 0; i < 64; i++) { const v = chSquare(f, i); if (v) cnt[v + 6]++; }
  const byWhite: number[] = [], byBlack: number[] = [];
  for (const t of [5, 4, 3, 2, 1]) {
    for (let k = 0; k < Math.max(0, START_COUNT[t] - cnt[-t + 6]); k++) byWhite.push(-t);
    for (let k = 0; k < Math.max(0, START_COUNT[t] - cnt[t + 6]); k++) byBlack.push(t);
  }
  return { byWhite, byBlack };
}

export function ChessHud({ source, tick, small, status, onSelect, follow }: GameHudProps) {
  const parts = source.participants;
  const f = tick.frame;
  const ok = chOk(f);
  const white = whiteSlot(source, ok ? f : undefined);
  const accents = useMemo(() => parts.map((p, i) => chessAccent(p.loadout, i)), [parts]);
  const name = (s: number) => cleanName(parts[s]?.name ?? (s === white ? 'White' : 'Black'));
  const ply = ok ? chGlobal(f, CHG.Ply) : 0;
  const phase = ok ? chGlobal(f, CHG.Phase) : 0;
  const active = ok ? [0, 1].find((s) => chField(f, s, CHF.Active) > 0) ?? -1 : -1;
  const over = phase === 2;
  const cap = ok ? capturedFrom(f) : { byWhite: [], byBlack: [] };
  const evs = source.eventsUntilNow();
  const moves = useMemo(() => {
    const out: { ply: number; san: string; color: string }[] = [];
    for (const e of evs) if (e.type === 'move') out.push({ ply: Number(e.ply), san: String(e.san), color: String(e.color) });
    return out;
  }, [evs.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const callout = useMemo(() => {
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      if (e.type === 'win' || e.type === 'draw') return { kind: e.type, e } as const;
      if (tick.t - e.t > 1.9) break;
      if (e.type === 'move') {
        if (e.mate) continue;
        if (e.promo) return { kind: 'promo', e } as const;
        if (Math.abs(Number(e.captured)) === 5) return { kind: 'queen', e } as const;
        if (e.check) return { kind: 'check', e } as const;
        if (e.castle) return { kind: 'castle', e } as const;
        if (Math.abs(Number(e.captured)) >= 3) return { kind: 'capture', e } as const;
      }
    }
    return null;
  }, [evs.length, tick.t]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = source.window;
  const remain = w?.deadlineAt != null ? Math.max(0, (w.deadlineAt - performance.now()) / 1000) : null;
  const matW = ok ? chField(f, white, CHF.Material) : 39, matB = ok ? chField(f, 1 - white, CHF.Material) : 39;
  const lead = matW - matB;

  const Card = ({ slot, side }: { slot: number; side: 'white' | 'black' }) => {
    const isAct = slot === active && !over;
    const res = ok ? chField(f, slot, CHF.Result) : 0;
    const inCheck = ok && chField(f, slot, CHF.InCheck) > 0;
    const caps = side === 'white' ? cap.byWhite : cap.byBlack;
    const myLead = side === 'white' ? lead : -lead;
    return (
      <button type="button" onClick={() => onSelect(slot)}
        className={`relative text-left bg-[var(--px-ink)]/86 border-l-[3px] pointer-events-auto ${small ? 'px-2 py-1 w-[168px]' : 'px-3 py-2 w-[250px]'} ${follow === slot ? 'ring-1 ring-white/40' : ''}`}
        style={{ borderColor: accents[slot], boxShadow: isAct ? `0 0 22px ${accents[slot]}55` : undefined }}>
        <div className="flex items-center gap-2">
          <span className={`shrink-0 inline-block rounded-full border ${small ? 'w-3 h-3' : 'w-3.5 h-3.5'}`} style={{ background: side === 'white' ? '#F1F4F8' : '#151922', borderColor: side === 'white' ? '#ffffff' : '#5b6474' }} />
          <span className={`flex-1 min-w-0 truncate font-display font-extrabold ${small ? 'text-[13px]' : 'text-[17px]'}`} style={{ color: isAct ? '#fff' : '#C8D0DC' }}>{name(slot)}</span>
          {res === 1 && <span className="text-[9px] font-bold tracking-[0.16em] text-[#E8B931]">WIN</span>}
          {res === 3 && <span className="text-[9px] font-bold tracking-[0.16em] text-[var(--px-text-2)]">DRAW</span>}
          {inCheck && res === 0 && <span className="text-[9px] font-bold tracking-[0.16em] text-[#FF3B2D] animate-pulse">CHECK</span>}
          {isAct && !inCheck && <span className="text-[9px] font-bold tracking-[0.16em]" style={{ color: accents[slot] }}>TO MOVE</span>}
        </div>
        {!small && <div className="mt-0.5 text-[10.5px] text-[var(--px-muted)] truncate">{parts[slot]?.ownerName ?? ''} · {side === 'white' ? 'White' : 'Black'}</div>}
        <div className="mt-1 flex items-center gap-1.5 min-h-[18px]">
          <span className={`leading-none tracking-[-0.08em] ${small ? 'text-[13px]' : 'text-[16px]'}`} style={{ color: side === 'white' ? '#9aa3b2' : '#d8dee8' }}>
            {caps.slice(0, small ? 8 : 15).map((p) => PIECE_GLYPH[p]).join('')}
          </span>
          {myLead > 0 && <span className="font-num text-[12px] text-[#E8B931]">+{myLead}</span>}
        </div>
      </button>
    );
  };

  const pairs: { n: number; w?: string; b?: string }[] = [];
  for (const m of moves) {
    const n = Math.ceil(m.ply / 2);
    let row = pairs[pairs.length - 1];
    if (!row || row.n !== n) { row = { n }; pairs.push(row); }
    if (m.color === 'white') row.w = m.san; else row.b = m.san;
  }
  const lastPly = moves.length ? moves[moves.length - 1].ply : 0;
  const shown = pairs.slice(-(small ? 3 : 12));

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <div className="absolute left-1/2 -translate-x-1/2 top-[max(8px,env(safe-area-inset-top))] flex flex-col items-center">
        {!small && <GameTitle game="CHESS" />}
        <div className="mt-2 flex items-stretch gap-px bg-[var(--px-text-2)]/10">
          <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 text-center min-w-[64px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">MOVE</div>
            <div className="font-num text-[16px] sm:text-[18px] tabular-nums text-white">{Math.max(1, Math.ceil((ply + 1) / 2))}</div>
          </div>
          <div className="bg-[var(--px-ink)]/88 px-3 sm:px-4 py-1.5 min-w-[150px] sm:min-w-[230px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">{over ? 'MATCH OVER' : active >= 0 ? (active === white ? 'WHITE TO MOVE' : 'BLACK TO MOVE') : 'SETTING THE BOARD'}</div>
            <div className="font-display font-black text-[17px] sm:text-[22px] leading-tight truncate max-w-[52vw] sm:max-w-[320px]" style={{ color: active >= 0 && !over ? accents[active] : '#F5F7FA' }}>
              {over ? 'FINAL' : active >= 0 ? name(active).toUpperCase() : 'OPENING'}
            </div>
            {remain != null && (
              <div className="mt-1 flex items-center gap-2">
                <div className="h-[3px] flex-1 bg-[var(--px-surface-2)] overflow-hidden"><div className="h-full bg-[#E8B931]" style={{ width: `${Math.min(100, (remain / 20) * 100)}%` }} /></div>
                <span className="font-num text-[11px] tabular-nums text-[#E8B931]">{Math.ceil(remain)}s</span>
              </div>
            )}
          </div>
          <div className="bg-[var(--px-ink)]/88 px-3 py-1.5 text-center min-w-[64px]">
            <div className="text-[8px] tracking-[0.24em] text-[var(--px-muted)]">{small ? 'MAT' : 'MATERIAL'}</div>
            <div className="font-num text-[15px] tabular-nums" style={{ color: lead === 0 ? '#C8D0DC' : '#E8B931' }}>{lead === 0 ? '=' : lead > 0 ? `W +${lead}` : `B +${-lead}`}</div>
          </div>
        </div>
        <div className="mt-1 flex items-center gap-3 bg-[var(--px-ink)]/75 px-2.5 py-0.5">
          <StatusPill status={status} />
          <span className="text-[10px] tracking-[0.18em] text-[var(--px-muted)]">PLY {ply} / 120</span>
        </div>
      </div>

      <div className={`absolute left-3 ${small ? 'top-[92px]' : 'top-[132px]'} flex flex-col gap-1.5`}>
        <Card slot={1 - white} side="black" />
        <Card slot={white} side="white" />
      </div>

      {!small && (
        <div className="absolute right-3 top-[64px] w-[230px] flex flex-col gap-px">
          <div className="text-[9px] tracking-[0.24em] text-[var(--px-muted)] bg-[var(--px-ink)]/80 px-2.5 py-1">MOVES</div>
          {shown.length === 0 && <div className="bg-[var(--px-ink)]/78 px-2.5 py-1 text-[11.5px] text-[var(--px-muted)]">Waiting for the first move</div>}
          {shown.map((r) => (
            <div key={r.n} className="grid grid-cols-[34px_1fr_1fr] bg-[var(--px-ink)]/78 px-2.5 py-[3px] text-[12px] font-num tabular-nums">
              <span className="text-[#6B7383]">{r.n}.</span>
              <span className={lastPly === r.n * 2 - 1 ? 'text-white font-semibold' : 'text-[var(--px-text-2)]'}>{r.w ?? ''}</span>
              <span className={lastPly === r.n * 2 ? 'text-white font-semibold' : 'text-[var(--px-text-2)]'}>{r.b ?? ''}</span>
            </div>
          ))}
        </div>
      )}

      {callout && callout.kind !== 'win' && callout.kind !== 'draw' && (
        <div key={`${callout.e.t}-${callout.kind}`} className="absolute inset-x-0 flex justify-center top-[34%] sm:top-[24%]">
          {callout.kind === 'check' && <Callout big="CHECK" sub={`${String(callout.e.san)} · ${name(Number(callout.e.player))}`} color="#FF3B2D" />}
          {callout.kind === 'queen' && <Callout big="QUEEN TAKEN" sub={`${String(callout.e.san)} · ${name(Number(callout.e.player))}`} color="#E8B931" />}
          {callout.kind === 'promo' && <Callout big="PROMOTION" sub={`${PIECE_NAME[Math.abs(Number(callout.e.promo))]?.toUpperCase()} · ${name(Number(callout.e.player))}`} color="#7FD3FF" />}
          {callout.kind === 'castle' && <Callout big="CASTLES" sub={`${callout.e.castle === 'K' ? 'Kingside' : 'Queenside'} · ${name(Number(callout.e.player))}`} color="#C8D0DC" />}
          {callout.kind === 'capture' && <Callout big={`${PIECE_NAME[Math.abs(Number(callout.e.captured))]?.toUpperCase()} DOWN`} sub={`${String(callout.e.san)} · ${name(Number(callout.e.player))}`} color="#FF632D" />}
        </div>
      )}
      {(callout?.kind === 'win' || callout?.kind === 'draw') && (
        <div className={`absolute inset-x-0 ${small ? 'top-[16%]' : 'top-[17%]'} text-center animate-[chwin_0.5s_ease-out]`}>
          <div className="font-display font-black italic text-[40px] sm:text-[76px] leading-none text-transparent bg-clip-text bg-gradient-to-b from-[#FFF1B8] to-[#E8B931]" style={{ filter: 'drop-shadow(0 0 26px rgba(232,185,49,0.55))' }}>
            {callout.kind === 'win' ? (callout.e.reason === 'checkmate' ? 'CHECKMATE' : 'VICTORY') : 'DRAW'}
          </div>
          <div className="mt-2 inline-block bg-[var(--px-ink)]/88 border border-[#E8B931]/40 px-4 py-1 font-display font-extrabold text-[16px] sm:text-[22px]" style={{ color: callout.kind === 'win' ? accents[Number(callout.e.player)] : '#C8D0DC' }}>
            {callout.kind === 'win' ? `${name(Number(callout.e.player)).toUpperCase()} WINS` : (REASON[String(callout.e.reason)] ?? 'Draw').toUpperCase()}
            {callout.kind === 'win' && callout.e.reason !== 'checkmate' && <span className="ml-2 text-[11px] tracking-[0.16em] text-[var(--px-muted)]">{(REASON[String(callout.e.reason)] ?? '').toUpperCase()}</span>}
          </div>
        </div>
      )}
      <style>{'@keyframes chban{0%{transform:translateY(-14px) scale(1.06);opacity:0}12%{transform:none;opacity:1}78%{opacity:1}100%{opacity:0;transform:translateY(-6px)}}@keyframes chwin{0%{transform:scale(1.3);opacity:0}100%{transform:none;opacity:1}}'}</style>
    </div>
  );
}

function Callout({ big, sub, color }: { big: string; sub: string; color: string }) {
  return (
    <div className="relative flex items-stretch animate-[chban_1.9s_ease-out_forwards]" style={{ filter: `drop-shadow(0 0 18px ${color}55)` }}>
      <div className="w-[6px] sm:w-[8px]" style={{ background: color }} />
      <div className="flex items-center gap-3 sm:gap-4 px-4 sm:px-6 py-1.5 sm:py-2 border-y border-r"
        style={{ background: 'linear-gradient(90deg, rgb(var(--px-ink-rgb) / 0.96), rgba(18,22,32,0.92))', borderColor: `${color}66`, clipPath: 'polygon(0 0, 100% 0, calc(100% - 14px) 100%, 0 100%)' }}>
        <span className="font-display font-black italic leading-none text-[26px] sm:text-[40px] whitespace-nowrap" style={{ color, textShadow: `0 0 22px ${color}99` }}>{big}</span>
        <span className="text-[10px] sm:text-[12px] font-semibold tracking-[0.18em] text-[var(--px-text-2)] uppercase whitespace-nowrap pr-3 max-w-[40vw] truncate">{sub}</span>
      </div>
    </div>
  );
}

export default ChessHud;
