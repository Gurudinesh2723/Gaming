/**
 * ProxPlay Kart Riot broadcast HUD: stage strip with clock, team score bar (Flag Raid), crown holder (Crown Rush),
 * ring and lives (Last Kart), driver tower with wrecks, item and health, wreck feed, stage intro cards, countdown,
 * stage results and the winner card.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { ITEM_HEX, ITEM_LABEL, KF, KFL, KFS, KG, KP, KST, STAGE_BLURB, STAGE_HEX, STAGE_LABEL, TEAM_HEX, TEAM_NAME, itemOf, kField, kGlobal, kartColors, stagesOf } from './frames';

interface Banner { key: string; text: string; sub?: string; color: string }
const WHY: Record<string, string> = { rocket: 'ROCKET', volley: 'VOLLEY', seeker: 'SEEKER', gatling: 'GATLING', mine: 'MINE', arc: 'ARC', ram: 'RAM', ring: 'RING' };
const ITEM_SHORT: Record<string, string> = { rocket: 'RKT', volley: 'VLY', seeker: 'SKR', gatling: 'GAT', mine: 'MIN', arc: 'ARC', shield: 'SHD', nitro: 'NOS' };

function Chip({ color, dim }: { color: string; dim?: boolean }) {
  return <span className="block w-2.5 h-2.5 shrink-0" style={{ background: color, opacity: dim ? 0.35 : 1, clipPath: 'polygon(30% 0, 100% 0, 70% 100%, 0 100%)' }} aria-hidden />;
}
function FlagIcon({ color, state }: { color: string; state: number }) {
  return (
    <svg viewBox="0 0 16 16" className="w-4 h-4" aria-hidden style={{ opacity: state === 1 ? 0.35 : 1 }}>
      <rect x="3" y="2" width="1.6" height="13" fill="#C8D0DC" />
      <path d="M4.6 2.5 L13.5 5 L4.6 8.5 Z" fill={color} />
      {state === 2 && <circle cx="12" cy="12" r="2.4" fill="#FFC21A" />}
    </svg>
  );
}

export function KartHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const colors = useMemo(() => kartColors(source), [source]);
  const { stages, mode } = useMemo(() => stagesOf(source), [source]);
  const f = tick.frame;
  const ok = f.length >= n * KFS + 20;
  const stage = ok ? Math.round(kGlobal(f, n, KG.Stage)) : 0;
  const phase = ok ? kGlobal(f, n, KG.Phase) : KP.Intro;
  const pt = ok ? kGlobal(f, n, KG.PhaseTime) : 0;
  const keep = ok ? kGlobal(f, n, KG.Keep) : stages[0]?.keep ?? 1;
  const timeLeft = ok ? kGlobal(f, n, KG.TimeLeft) : stages[0]?.cap ?? 0;
  const plan = stages[stage] ?? stages[0];
  const type = plan?.type ?? 'brawl';
  const hex = STAGE_HEX[type];
  const gp = mode.startsWith('gp');
  const last = stage === stages.length - 1;
  const evs = source.eventsUntilNow();

  const outStage = useMemo(() => {
    const m = new Map<number, number>();
    for (const e of evs) if (e.type === 'cut' || e.type === 'out') m.set(e.slot as number, e.stage as number);
    return m;
  }, [evs.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const rs = parts.map((_, i) => {
      const fl = ok ? kField(f, i, KF.Flags) : 0;
      const st = ok ? kField(f, i, KF.State) : KST.Idle;
      const out = ok ? (fl & KFL.Eliminated) > 0 || st === KST.Out : false;
      return { i, out, st, fl, hp: ok ? kField(f, i, KF.Hp) : 100, score: ok ? kField(f, i, KF.Score) : 0, kills: ok ? kField(f, i, KF.Kills) : 0, deaths: ok ? kField(f, i, KF.Deaths) : 0, item: ok ? itemOf(kField(f, i, KF.Item)) : null, team: ok ? kField(f, i, KF.Team) : -1 };
    });
    const key = (r: (typeof rs)[number]) => {
      if (r.out) return -1e9 - (outStage.get(r.i) ?? -1) * 1000 - r.i;
      if (type === 'brawl') return r.kills * 1e6 - r.deaths * 1e3 + r.hp;
      if (type === 'final') return r.score * 1e6 + r.hp;
      return r.score * 1e6 + r.kills * 1e3 + r.hp;
    };
    return rs.sort((a, b) => key(b) - key(a) || a.i - b.i);
  }, [tick.n, ok, outStage, type]); // eslint-disable-line react-hooks/exhaustive-deps

  const feed = useMemo(() => evs.filter((e) => (e.type === 'wreck' || e.type === 'capture' || e.type === 'flag_take' || e.type === 'crown_take') && tick.t - e.t < 8).slice(-5).reverse(), [evs.length, Math.floor(tick.t)]); // eslint-disable-line react-hooks/exhaustive-deps

  const [banner, setBanner] = useState<Banner | null>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (evs.length < seen.current) seen.current = 0;
    const nm = (s: unknown) => cleanName(parts[s as number]?.name ?? '');
    for (let k = seen.current; k < evs.length; k++) {
      const e = evs[k];
      if (tick.t - e.t > 1.5) continue;
      if (e.type === 'streak') setBanner({ key: `s${e.t}${e.slot}`, text: Number(e.n) >= 5 ? 'Riot rampage' : 'Triple wreck', sub: nm(e.slot), color: colors[e.slot as number] ?? '#FFC21A' });
      else if (e.type === 'capture') setBanner({ key: `c${e.t}`, text: `${TEAM_NAME[e.team as number]} captures`, sub: nm(e.slot), color: TEAM_HEX[e.team as number] });
      else if (e.type === 'flag_take') setBanner({ key: `f${e.t}`, text: `${TEAM_NAME[e.flag as number]} flag taken`, sub: nm(e.slot), color: TEAM_HEX[1 - (e.flag as number)] });
      else if (e.type === 'flag_return' && (e.slot as number) >= 0) setBanner({ key: `r${e.t}`, text: 'Flag returned', sub: nm(e.slot), color: TEAM_HEX[e.flag as number] });
      else if (e.type === 'crown_take') setBanner({ key: `cr${e.t}`, text: 'Crown taken', sub: nm(e.slot), color: '#F5C542' });
      else if (e.type === 'out') setBanner({ key: `o${e.t}${e.slot}`, text: 'Out of lives', sub: nm(e.slot), color: '#FF3B3B' });
      else if (e.type === 'ram') setBanner({ key: `rm${e.t}`, text: 'Nitro ram', sub: `${nm(e.slot)} hits ${nm(e.target)}`, color: '#9BE15D' });
    }
    seen.current = evs.length;
  }, [evs.length, evs, tick.t, parts, colors]);
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 1800); return () => clearTimeout(id); }, [banner]);
  // ring warning in Last Kart
  const ringR = ok ? kGlobal(f, n, KG.RingR) : 99;

  const winnerEv = phase === KP.Ended || (phase === KP.Results && last) ? evs.find((e) => e.type === 'winner') : undefined;
  const winner = winnerEv ? (winnerEv.slot as number) : undefined;
  const winTeam = winnerEv && mode.startsWith('ctf') ? (winnerEv.team as number | null) : undefined;
  const lastEnd = phase === KP.Results ? [...evs].reverse().find((e) => e.type === 'stage_end' && e.stage === stage) : undefined;
  const cutNow = lastEnd && gp && !last ? ((lastEnd.order as number[]) ?? []).filter((s) => !((lastEnd.survivors as number[]) ?? []).includes(s)) : [];
  const followRow = follow != null ? rows.find((r) => r.i === follow) : undefined;
  const towerRows = small ? rows.slice(0, 8) : rows;
  const s0 = ok ? kGlobal(f, n, KG.Score0) : 0, s1 = ok ? kGlobal(f, n, KG.Score1) : 0;
  const crownSlot = ok ? Math.round(kGlobal(f, n, KG.CrownSlot)) : -1;
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const scoreLabel = type === 'brawl' ? 'WRECKS' : type === 'flag' ? 'POINTS' : type === 'crown' ? 'CROWN S' : 'LIVES';
  const title = gp ? `STAGE ${stage + 1}/${stages.length}` : mode.startsWith('ctf') ? `TEAMS ${mode.slice(3).toUpperCase()}` : `${n} KARTS`;

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <style>{'@keyframes krFade{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}'}</style>
      {/* stage strip */}
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="KART RIOT" sub={
          <div className="mt-1 flex flex-col items-center gap-1">
            <div className="flex items-center gap-2.5 bg-[var(--px-ink)]/85 px-3 py-1" style={{ borderBottom: `2px solid ${hex}` }}>
              <span className="text-[10px] font-bold tracking-[0.22em] text-[var(--px-muted)] whitespace-nowrap">{small && gp ? `S${stage + 1}/${stages.length}` : title}</span>
              <span className="text-[11px] sm:text-[12px] font-black italic tracking-[0.12em] uppercase whitespace-nowrap" style={{ color: hex }}>{STAGE_LABEL[type]}</span>
              {phase === KP.Play && <span className={`font-num text-[13px] font-semibold tabular-nums ${timeLeft < 10 ? 'text-[#FF4A5A]' : 'text-white'}`}>{fmt(Math.ceil(timeLeft))}</span>}
              {!small && <StatusPill status={status} />}
            </div>
            {type === 'flag' && (
              <div className="flex items-stretch bg-[var(--px-ink)]/88">
                <div className="flex items-center gap-2 px-3 py-1" style={{ background: `linear-gradient(90deg, ${TEAM_HEX[0]}33, transparent)` }}>
                  <FlagIcon color={TEAM_HEX[0]} state={ok ? kGlobal(f, n, KG.Flag0State) : 0} />
                  <span className="text-[10px] font-bold tracking-[0.2em] text-[#FFB3B3]">RED</span>
                  <span className="font-num text-[20px] font-black leading-none text-white tabular-nums">{s0}</span>
                </div>
                <span className="self-center px-1 text-[9px] tracking-[0.2em] text-[var(--px-muted)]">FIRST TO 3</span>
                <div className="flex items-center gap-2 px-3 py-1" style={{ background: `linear-gradient(270deg, ${TEAM_HEX[1]}33, transparent)` }}>
                  <span className="font-num text-[20px] font-black leading-none text-white tabular-nums">{s1}</span>
                  <span className="text-[10px] font-bold tracking-[0.2em] text-[#B3D4FF]">BLUE</span>
                  <FlagIcon color={TEAM_HEX[1]} state={ok ? kGlobal(f, n, KG.Flag1State) : 0} />
                </div>
              </div>
            )}
            {type === 'crown' && phase === KP.Play && (
              <div className="flex items-center gap-2 bg-[var(--px-ink)]/85 px-3 py-1">
                <span className="text-[9px] font-bold tracking-[0.24em] text-[#F5C542]">CROWN</span>
                {crownSlot >= 0 ? <><Chip color={colors[crownSlot]} /><span className="text-[11px] font-semibold text-white truncate max-w-[130px]">{cleanName(parts[crownSlot]?.name ?? '')}</span></> : <span className="text-[10px] tracking-[0.16em] text-[var(--px-text-2)]">UP FOR GRABS</span>}
              </div>
            )}
            {type === 'final' && phase === KP.Play && (
              <div className="flex items-center gap-2 bg-[var(--px-ink)]/85 px-3 py-1">
                <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">{ok ? kGlobal(f, n, KG.Alive) : n} RUNNING</span>
                {ringR < 60 && <span className="text-[9px] font-bold tracking-[0.2em] text-[#FF4A5A]">RING {Math.round(ringR)} m</span>}
              </div>
            )}
            {gp && !last && phase === KP.Play && <div className="bg-[var(--px-ink)]/80 px-3 py-0.5 text-[9px] tracking-[0.2em] text-[var(--px-muted)]">TOP {keep} ADVANCE</div>}
          </div>
        } />
      </div>

      {/* driver tower */}
      <div className={`absolute left-2 sm:left-3 ${small ? 'top-[132px] w-[168px]' : 'top-3 w-[270px]'} flex flex-col`}>
        <div className="flex items-center justify-between bg-[var(--px-ink)]/90 px-2 py-1" style={{ borderTop: `2px solid ${hex}` }}>
          <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">DRIVERS</span>
          {!small && <span className="text-[9px] tracking-[0.16em] text-[var(--px-muted)]">{scoreLabel} · ITEM · HP</span>}
        </div>
        {towerRows.map((r, k) => {
          const wrecked = r.st === KST.Wrecked;
          return (
            <button key={r.i} type="button" onClick={() => onSelect(r.i)} aria-pressed={follow === r.i}
              className={`pointer-events-auto flex items-center gap-1.5 bg-[var(--px-ink)]/78 hover:bg-[#121722]/90 px-2 ${small ? 'py-[2px]' : 'py-[3px]'} text-left ${r.out ? 'opacity-45' : ''} ${follow === r.i ? 'ring-1 ring-inset ring-white/70' : ''}`}
              style={r.team >= 0 ? { boxShadow: `inset 3px 0 0 ${TEAM_HEX[r.team]}` } : undefined}>
              <span className="font-num text-[10px] tabular-nums text-[var(--px-muted)] w-4 text-right">{k + 1}</span>
              <Chip color={colors[r.i]} dim={r.out || wrecked} />
              <span className={`flex-1 min-w-0 truncate ${small ? 'text-[10px]' : 'text-[11.5px]'} font-semibold text-[var(--px-text)]`}>{small ? cleanName(parts[r.i]?.name ?? '').replace(/^House\s+/, '') : cleanName(parts[r.i]?.name ?? '')}</span>
              {(r.fl & KFL.HasFlag) > 0 && <FlagIcon color={TEAM_HEX[1 - Math.max(0, r.team)]} state={0} />}
              {(r.fl & KFL.HasCrown) > 0 && <span className="text-[10px] text-[#F5C542]" aria-label="crown">♛</span>}
              {r.out ? <span className="text-[8px] font-bold tracking-[0.14em] text-[#FF4A5A]">OUT</span> : (
                <>
                  <span className="font-num text-[11px] font-bold tabular-nums text-[#FFC21A] w-7 text-right">{type === 'crown' ? Math.floor(r.score) : type === 'brawl' ? r.kills : r.score.toFixed(0)}</span>
                  {!small && <span className="text-[8px] font-bold tracking-[0.06em] w-7 text-center font-num" style={{ color: r.item ? ITEM_HEX[r.item] : '#3a4050' }}>{r.item ? ITEM_SHORT[r.item] : '·'}</span>}
                  {wrecked ? <span className="w-10 text-[8px] font-bold tracking-[0.1em] text-[#FF7A2D] text-right">WRECK</span> : (
                    <span className={`relative block ${small ? 'w-7' : 'w-10'} h-[5px] bg-[var(--px-surface-2)]`}>
                      <span className="absolute inset-y-0 left-0" style={{ width: `${Math.max(0, Math.min(100, r.hp))}%`, background: (r.fl & KFL.InRing) ? '#FF4F6E' : r.hp > 60 ? '#3dffb0' : r.hp > 30 ? '#ffc23d' : '#ff4a5a' }} />
                      {(r.fl & (KFL.Shield | KFL.Guard)) > 0 && <span className="absolute left-0 -top-[3px] h-[2px] w-full" style={{ background: '#21e6ff' }} />}
                    </span>
                  )}
                </>
              )}
            </button>
          );
        })}
      </div>

      {/* wreck feed */}
      {!small && feed.length > 0 && (
        <div className="absolute right-3 top-3 w-[280px] flex flex-col gap-1 items-end">
          {feed.map((e) => {
            if (e.type === 'wreck') {
              const by = e.by as number, v = e.slot as number;
              return (
                <div key={`${e.t}${v}`} className="flex items-center gap-1.5 bg-[var(--px-ink)]/82 px-2 py-1 text-[11px] animate-[krFade_0.3s_ease-out]">
                  {by >= 0 && by !== v ? <span className="font-semibold truncate max-w-[95px]" style={{ color: colors[by] }}>{cleanName(parts[by]?.name ?? '')}</span> : null}
                  <span className="text-[8px] font-bold tracking-[0.14em] px-1" style={{ color: e.why === 'ring' ? '#FF4F6E' : '#FFC21A', border: '1px solid #ffffff22' }}>{WHY[e.why as string] ?? 'WRECK'}</span>
                  <span className="font-semibold truncate max-w-[95px] text-white/80 line-through decoration-[#FF4A5A]/70">{cleanName(parts[v]?.name ?? '')}</span>
                </div>
              );
            }
            const s = e.slot as number;
            const label = e.type === 'capture' ? 'CAPTURED' : e.type === 'flag_take' ? 'TOOK THE FLAG' : 'TOOK THE CROWN';
            const col = e.type === 'crown_take' ? '#F5C542' : e.type === 'capture' ? TEAM_HEX[e.team as number] : TEAM_HEX[1 - (e.flag as number)];
            return (
              <div key={`${e.t}${e.type}`} className="flex items-center gap-1.5 bg-[var(--px-ink)]/82 px-2 py-1 text-[11px] animate-[krFade_0.3s_ease-out]">
                <span className="font-semibold truncate max-w-[110px]" style={{ color: colors[s] }}>{cleanName(parts[s]?.name ?? '')}</span>
                <span className="text-[8px] font-bold tracking-[0.14em]" style={{ color: col }}>{label}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* followed kart card */}
      {!small && followRow && !followRow.out && phase === KP.Play && (
        <div className="absolute right-3 bottom-[150px] w-[230px] bg-[var(--px-ink)]/85 px-3 py-2" style={{ borderLeft: `3px solid ${colors[followRow.i]}` }}>
          <div className="text-[12px] font-bold text-white truncate">{cleanName(parts[followRow.i]?.name ?? '')}</div>
          <div className="mt-1 flex gap-3 text-[10px] tracking-[0.12em] text-[var(--px-text-2)]"><span>HP {Math.round(followRow.hp)}</span><span>WRECKS {followRow.kills}</span><span>LOST {followRow.deaths}</span></div>
          <div className="mt-1 text-[10px] tracking-[0.12em]"><span className="text-[var(--px-muted)]">ITEM </span><span className="font-bold" style={{ color: followRow.item ? ITEM_HEX[followRow.item] : '#8A93A3' }}>{followRow.item ? ITEM_LABEL[followRow.item].toUpperCase() : 'EMPTY'}</span></div>
        </div>
      )}

      {/* stage intro card */}
      {phase === KP.Intro && plan && (
        <div key={`intro${stage}`} className="absolute left-1/2 top-[30%] -translate-x-1/2 w-[min(580px,88vw)]">
          <div className="animate-[krFade_0.45s_ease-out] bg-[var(--px-ink)]/88 backdrop-blur-sm px-5 py-4" style={{ borderLeft: `4px solid ${hex}`, clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 16px), calc(100% - 16px) 100%, 0 100%)' }}>
            <div className="text-[10px] font-bold tracking-[0.3em] text-[var(--px-muted)]">{gp ? (last ? 'THE FINAL' : `STAGE ${stage + 1} OF ${stages.length}`) : 'KART RIOT'}</div>
            <div className="mt-1 font-display font-black italic uppercase text-3xl sm:text-5xl leading-none" style={{ color: hex, textShadow: `0 0 28px ${hex}66` }}>{STAGE_LABEL[type]}</div>
            <div className="mt-2 text-[12px] sm:text-[13px] text-[var(--px-text-2)]">{STAGE_BLURB[type]}</div>
            <div className="mt-3 flex items-center gap-3 text-[11px] tracking-[0.16em] uppercase">
              <span className="text-white font-semibold">{plan.entrants} karts</span>
              <span className="text-[var(--px-muted)]">{gp ? (last ? 'one champion' : `${plan.keep} advance`) : `${Math.round(plan.cap / 60 * 10) / 10} min`}</span>
            </div>
          </div>
        </div>
      )}

      {/* countdown */}
      {(phase === KP.Countdown || (phase === KP.Play && pt < 0.8)) && (
        <div className="absolute left-1/2 top-[34%] -translate-x-1/2 -translate-y-1/2">
          <div key={phase === KP.Countdown ? Math.ceil(3 - pt) : 'go'} className="font-display font-black italic text-7xl sm:text-9xl leading-none animate-[krFade_0.25s_ease-out]"
            style={{ color: phase === KP.Countdown ? '#F5F7FA' : hex, textShadow: `0 0 40px ${hex}aa` }}>
            {phase === KP.Countdown ? Math.max(1, Math.ceil(3 - pt)) : 'GO'}
          </div>
        </div>
      )}

      {/* stage results (Grand Prix) */}
      {phase === KP.Results && !last && lastEnd && (
        <div className="absolute left-1/2 top-[24%] -translate-x-1/2 w-[min(560px,88vw)]">
          <div className="bg-[var(--px-ink)]/88 backdrop-blur-sm px-5 py-3 animate-[krFade_0.35s_ease-out]" style={{ borderTop: `3px solid ${hex}` }}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-display font-black italic uppercase text-2xl sm:text-3xl text-white">{STAGE_LABEL[type]} complete</span>
              <span className="text-[11px] tracking-[0.18em] text-[var(--px-text-2)] whitespace-nowrap"><span className="text-[#3dffb0] font-bold">{((lastEnd.survivors as number[]) ?? []).length}</span> ADVANCE · <span className="text-[#FF4A5A] font-bold">{cutNow.length}</span> OUT</span>
            </div>
            {type === 'flag' && lastEnd.team !== null && lastEnd.team !== undefined && <div className="mt-1 text-[12px] font-bold tracking-[0.16em]" style={{ color: TEAM_HEX[lastEnd.team as number] }}>{TEAM_NAME[lastEnd.team as number].toUpperCase()} TEAM WINS THE RAID</div>}
            {cutNow.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                {cutNow.map((s) => <span key={s} className="flex items-center gap-1.5 text-[11px] text-[var(--px-text-2)] line-through decoration-[#FF4A5A]/70"><Chip color={colors[s]} dim />{cleanName(parts[s]?.name ?? '')}</span>)}
              </div>
            )}
          </div>
        </div>
      )}

      {/* winner */}
      {winnerEv && (
        <div className="absolute left-1/2 bottom-[150px] sm:bottom-[170px] -translate-x-1/2 text-center w-[min(600px,90vw)] bg-gradient-to-b from-transparent via-[var(--px-ink)]/80 to-[var(--px-ink)]/80 px-4 pt-6 pb-3">
          {winTeam !== undefined ? (
            <>
              <div className="text-[11px] font-bold tracking-[0.34em] text-[#FFC21A]">FLAG RAID</div>
              <div className="mt-1 font-display font-black italic uppercase text-4xl sm:text-6xl leading-none" style={{ color: winTeam === null ? '#F5F7FA' : TEAM_HEX[winTeam], textShadow: `0 0 36px ${winTeam === null ? '#ffffff' : TEAM_HEX[winTeam]}aa` }}>{winTeam === null ? 'Dead heat' : `${TEAM_NAME[winTeam]} team wins`}</div>
              <div className="mt-2 text-[12px] tracking-[0.2em] text-[var(--px-text-2)] uppercase">{s0} to {s1} in captures</div>
            </>
          ) : winner !== undefined && winner >= 0 ? (
            <>
              <div className="text-[11px] font-bold tracking-[0.34em] text-[#FFC21A]">{gp ? 'KART RIOT GRAND PRIX CHAMPION' : 'RIOT WINNER'}</div>
              <div className="mt-1 font-display font-black italic uppercase text-4xl sm:text-6xl leading-none truncate" style={{ color: colors[winner], textShadow: `0 0 36px ${colors[winner]}aa` }}>{cleanName(parts[winner]?.name ?? '')}</div>
              <div className="mt-2 text-[12px] tracking-[0.2em] text-[var(--px-text-2)] uppercase">{gp ? `Last of ${n} karts through ${stages.length} stages` : `${ok ? kField(f, winner, KF.Kills) : 0} wrecks`}</div>
            </>
          ) : null}
        </div>
      )}

      {banner && phase === KP.Play && (
        <div key={banner.key} className="absolute left-1/2 bottom-[150px] sm:bottom-[168px] -translate-x-1/2 text-center whitespace-nowrap">
          <div className="font-display font-black italic uppercase text-2xl sm:text-4xl tracking-wide" style={{ color: banner.color, textShadow: `0 0 22px ${banner.color}aa` }}>{banner.text}</div>
          {banner.sub && <div className="text-[12px] sm:text-[13px] font-semibold text-white/90">{banner.sub}</div>}
        </div>
      )}
    </div>
  );
}

export default KartHud;
