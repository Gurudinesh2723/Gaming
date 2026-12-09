/** ProxPlay Survival Crown broadcast HUD: round strip with alive / advance counter, agent tower with health, kill feed, round cards, countdown, champion card. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { SC_ROUND_LABEL } from '@vortrix/sim';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { ROUND_BLURB, ROUND_HEX, SCF, SCG, SCP, SCS, SFL, SST, agentColors, goTimeOf, roundsOf, scField, scGlobal } from './frames';

interface Banner { key: string; text: string; sub?: string; color: string }
const WEAPON = ['', 'PISTOL', 'RIFLE', 'CANNON'];
const KIT = ['', 'W1', 'W2', 'W3'];

function Chip({ color, dim }: { color: string; dim?: boolean }) {
  return <span className="block w-2.5 h-2.5 shrink-0" style={{ background: color, opacity: dim ? 0.35 : 1, clipPath: 'polygon(30% 0, 100% 0, 70% 100%, 0 100%)' }} aria-hidden />;
}

export function SurvivalHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const colors = useMemo(() => agentColors(source), [source]);
  const { plan, arenas } = useMemo(() => roundsOf(source), [source]);
  const f = tick.frame;
  const ok = f.length >= n * SCS + 10;
  const round = ok ? Math.round(scGlobal(f, n, SCG.Round)) : 0;
  const phase = ok ? scGlobal(f, n, SCG.Phase) : SCP.Intro;
  const pt = ok ? scGlobal(f, n, SCG.PhaseTime) : 0;
  const alive = ok ? scGlobal(f, n, SCG.Alive) : n;
  const keep = ok ? scGlobal(f, n, SCG.Keep) : plan[0]?.keep ?? 1;
  const zoneR = ok ? scGlobal(f, n, SCG.ZoneR) : 0;
  const crownM = ok ? scGlobal(f, n, SCG.CrownMeter) : 0;
  const crownS = ok ? Math.round(scGlobal(f, n, SCG.CrownSlot)) : -1;
  const arena = arenas[round] ?? arenas[0];
  const type = arena?.type ?? 'drop';
  const hex = ROUND_HEX[type];
  const isFinal = type === 'crown';
  const evs = source.eventsUntilNow();
  const go = goTimeOf(source, round);
  const rt = go === null ? 0 : tick.t - go;

  const outRound = useMemo(() => {
    const m = new Map<number, number>();
    for (const e of evs) if (e.type === 'down' || e.type === 'cut') m.set(e.slot as number, e.round as number);
    return m;
  }, [evs.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const rs = parts.map((_, i) => {
      const fl = ok ? scField(f, i, SCF.Flags) : 0;
      const out = ok ? (fl & SFL.Eliminated) > 0 || scField(f, i, SCF.State) === SST.Down : false;
      return { i, out, hp: ok ? scField(f, i, SCF.Hp) : 100, sh: ok ? scField(f, i, SCF.Shield) : 0, score: ok ? scField(f, i, SCF.Score) : 0, w: ok ? scField(f, i, SCF.Weapon) : 1, ar: ok ? scField(f, i, SCF.Armor) : 0, storm: (fl & SFL.InStorm) > 0, crown: (fl & SFL.OnCrown) > 0, state: ok ? scField(f, i, SCF.State) : 0 };
    });
    const key = (r: (typeof rs)[number]) => (r.out ? 1e6 - (outRound.get(r.i) ?? -1) * 1000 : -(type === 'hunt' ? r.score * 1000 : 0) - (r.hp + r.sh));
    return rs.sort((a, b) => key(a) - key(b) || a.i - b.i);
  }, [tick.n, ok, outRound, type]); // eslint-disable-line react-hooks/exhaustive-deps

  // kill feed
  const feed = useMemo(() => evs.filter((e) => e.type === 'down' && tick.t - e.t < 9).slice(-5).reverse(), [evs.length, Math.floor(tick.t)]); // eslint-disable-line react-hooks/exhaustive-deps

  const [banner, setBanner] = useState<Banner | null>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (evs.length < seen.current) seen.current = 0;
    for (let k = seen.current; k < evs.length; k++) {
      const e = evs[k];
      if (tick.t - e.t > 1.5) continue;
      const nm = (s: unknown) => cleanName(parts[s as number]?.name ?? '');
      if (e.type === 'down' && e.contract) setBanner({ key: `c${e.t}${e.slot}`, text: 'Contract complete', sub: `${nm(e.by)} took ${nm(e.slot)}`, color: '#FF3B3B' });
      else if (e.type === 'meteor_warn' && rt < 12) setBanner({ key: `m${e.t}`, text: 'Meteor inbound', color: '#FF7A2D' });
      else if (e.type === 'down' && e.why === 'storm') setBanner({ key: `s${e.t}${e.slot}`, text: 'Lost to the storm', sub: nm(e.slot), color: '#FF4F6E' });
      else if (e.type === 'down' && e.why === 'meteor') setBanner({ key: `mt${e.t}${e.slot}`, text: 'Meteor strike', sub: nm(e.slot), color: '#FF7A2D' });
      else if (e.type === 'crown' && Number(e.meter) >= 0.75 && Number(e.meter) < 1) setBanner({ key: `cr${e.t}`, text: 'Crown almost taken', sub: nm(e.slot), color: '#F5C542' });
    }
    seen.current = evs.length;
  }, [evs.length, evs, tick.t, parts, rt]);
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 1800); return () => clearTimeout(id); }, [banner]);

  const lastOut = phase === SCP.Results ? [...outRound.entries()].filter(([, r]) => r === round).map(([s]) => s) : [];
  const winner = phase === SCP.Ended ? (evs.find((e) => e.type === 'winner')?.slot as number | undefined) : undefined;
  const followRow = follow != null ? rows.find((r) => r.i === follow) : undefined;
  const contractOf = follow != null && type === 'hunt' && ok ? scField(f, follow, SCF.Target) : -1;
  const cap = { drop: 55, hunt: 60, shrink: 75, crown: 90 }[type] ?? 60;
  const towerRows = small ? rows.slice(0, 8) : rows;

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <style>{'@keyframes scFade{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}'}</style>
      {/* round strip */}
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="SURVIVAL CROWN" sub={
          <div className="mt-1 flex flex-col items-center gap-1">
            <div className="flex items-center gap-2.5 bg-[var(--px-ink)]/85 px-3 py-1" style={{ borderBottom: `2px solid ${hex}` }}>
              <span className="text-[10px] font-bold tracking-[0.22em] text-[var(--px-muted)] whitespace-nowrap">{small ? `R${round + 1}/4` : `STAGE ${round + 1}/4`}</span>
              <span className="text-[11px] sm:text-[12px] font-black italic tracking-[0.12em] uppercase whitespace-nowrap" style={{ color: hex }}>{SC_ROUND_LABEL[type]}</span>
              {!small && <StatusPill status={status} />}
            </div>
            <div className="flex items-center gap-3 bg-[var(--px-ink)]/85 px-3 py-1">
              <span className="font-num text-[15px] font-semibold tabular-nums text-white leading-none">{alive}</span>
              <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">ALIVE</span>
              <span className="text-[9px] tracking-[0.18em] text-[var(--px-muted)]">{isFinal ? '1 WEARS THE CROWN' : `${keep} ADVANCE`}</span>
              {phase === SCP.Play && <span className="font-num text-[11px] tabular-nums text-[var(--px-text-2)]">{Math.max(0, Math.ceil(cap - rt))}s</span>}
              {arena?.zone && phase === SCP.Play && zoneR < arena.R - 0.1 && <span className="text-[9px] font-bold tracking-[0.18em] text-[#FF4F6E]">STORM {zoneR.toFixed(0)} m</span>}
            </div>
            {isFinal && phase === SCP.Play && (
              <div className="flex items-center gap-2 bg-[var(--px-ink)]/85 px-3 py-1">
                <span className="text-[9px] font-bold tracking-[0.24em] text-[#F5C542]">CROWN</span>
                <span className="block w-28 h-[6px] bg-[var(--px-surface-2)]"><span className="block h-full" style={{ width: `${Math.round(crownM * 100)}%`, background: crownS >= 0 ? colors[crownS] : '#F5C542' }} /></span>
                {crownS >= 0 && <span className="text-[10px] font-semibold text-white truncate max-w-[110px]">{cleanName(parts[crownS]?.name ?? '')}</span>}
              </div>
            )}
          </div>
        } />
      </div>

      {/* agent tower */}
      <div className={`absolute left-2 sm:left-3 ${small ? 'top-[132px] w-[140px]' : 'top-3 w-[256px]'} flex flex-col`}>
        <div className="flex items-center justify-between bg-[var(--px-ink)]/90 px-2 py-1" style={{ borderTop: `2px solid ${hex}` }}>
          <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">AGENTS</span>
          {!small && <span className="text-[9px] tracking-[0.16em] text-[var(--px-muted)]">{type === 'hunt' ? 'POINTS · HEALTH' : 'KIT · HEALTH'}</span>}
        </div>
        {towerRows.map((r, k) => (
          <button key={r.i} type="button" onClick={() => onSelect(r.i)} aria-pressed={follow === r.i}
            className={`pointer-events-auto flex items-center gap-1.5 bg-[var(--px-ink)]/78 hover:bg-[#121722]/90 px-2 ${small ? 'py-[2px]' : 'py-[3px]'} text-left ${r.out ? 'opacity-45' : ''} ${follow === r.i ? 'ring-1 ring-inset ring-white/70' : ''}`}>
            <span className="font-num text-[10px] tabular-nums text-[var(--px-muted)] w-4 text-right">{k + 1}</span>
            <Chip color={colors[r.i]} dim={r.out} />
            <span className={`flex-1 min-w-0 truncate ${small ? 'text-[10px]' : 'text-[11.5px]'} font-semibold text-[var(--px-text)]`}>{cleanName(parts[r.i]?.name ?? '')}</span>
            {r.out ? <span className="text-[8px] font-bold tracking-[0.14em] text-[#FF4A5A]">OUT</span> : (
              <>
                {type === 'hunt' && <span className="font-num text-[10px] tabular-nums text-[#FFB020] w-6 text-right">{r.score.toFixed(r.score % 1 ? 1 : 0)}</span>}
                {!small && type !== 'hunt' && <span className="text-[8px] font-bold tracking-[0.06em] text-[var(--px-muted)] w-10 text-right whitespace-nowrap font-num">{KIT[r.w] ?? ''}{r.ar ? `·A${r.ar}` : ''}</span>}
                <span className="relative block w-10 h-[5px] bg-[var(--px-surface-2)]">
                  <span className="absolute inset-y-0 left-0" style={{ width: `${Math.max(0, Math.min(100, r.hp))}%`, background: r.storm ? '#FF4F6E' : r.hp > 60 ? '#3dffb0' : r.hp > 30 ? '#ffc23d' : '#ff4a5a' }} />
                  {r.sh > 0 && <span className="absolute left-0 -top-[3px] h-[2px]" style={{ width: `${Math.min(100, r.sh * 2)}%`, background: '#21e6ff' }} />}
                </span>
              </>
            )}
          </button>
        ))}
      </div>

      {/* kill feed */}
      {!small && feed.length > 0 && (
        <div className="absolute right-3 top-3 w-[260px] flex flex-col gap-1 items-end">
          {feed.map((e) => {
            const by = e.by as number, v = e.slot as number;
            return (
              <div key={`${e.t}${v}`} className="flex items-center gap-1.5 bg-[var(--px-ink)]/82 px-2 py-1 text-[11px] animate-[scFade_0.3s_ease-out]">
                {by >= 0 ? <span className="font-semibold truncate max-w-[90px]" style={{ color: colors[by] }}>{cleanName(parts[by]?.name ?? '')}</span> : <span className="text-[#FF7A2D] font-semibold">{e.why === 'storm' ? 'STORM' : e.why === 'meteor' ? 'METEOR' : ''}</span>}
                <span className="text-[var(--px-muted)]">{e.contract ? '◆' : '×'}</span>
                <span className="font-semibold truncate max-w-[90px] text-white/80 line-through decoration-[#FF4A5A]/70">{cleanName(parts[v]?.name ?? '')}</span>
                {e.contract ? <span className="text-[8px] font-bold tracking-[0.14em] text-[#FF3B3B]">CONTRACT</span> : null}
              </div>
            );
          })}
        </div>
      )}

      {/* followed agent card */}
      {!small && followRow && !followRow.out && phase === SCP.Play && (
        <div className="absolute right-3 bottom-[150px] w-[220px] bg-[var(--px-ink)]/85 px-3 py-2" style={{ borderLeft: `3px solid ${colors[followRow.i]}` }}>
          <div className="text-[12px] font-bold text-white truncate">{cleanName(parts[followRow.i]?.name ?? '')}</div>
          <div className="mt-1 flex gap-3 text-[10px] tracking-[0.12em] text-[var(--px-text-2)]"><span>HP {Math.round(followRow.hp)}</span><span>SH {Math.round(followRow.sh)}</span><span>{WEAPON[followRow.w]}</span><span>ARMOR {followRow.ar}</span></div>
          {contractOf >= 0 && <div className="mt-1 text-[10px] tracking-[0.12em]"><span className="text-[#FF3B3B] font-bold">CONTRACT </span><span className="text-white">{cleanName(parts[contractOf]?.name ?? '')}</span></div>}
        </div>
      )}

      {/* round intro card */}
      {phase === SCP.Intro && arena && (
        <div key={`intro${round}`} className="absolute left-1/2 top-[30%] -translate-x-1/2 w-[min(580px,88vw)]">
          <div className="animate-[scFade_0.45s_ease-out] bg-[var(--px-ink)]/88 backdrop-blur-sm px-5 py-4" style={{ borderLeft: `4px solid ${hex}`, clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 16px), calc(100% - 16px) 100%, 0 100%)' }}>
            <div className="text-[10px] font-bold tracking-[0.3em] text-[var(--px-muted)]">{isFinal ? 'THE FINAL' : `STAGE ${round + 1} OF 4`}</div>
            <div className="mt-1 font-display font-black italic uppercase text-3xl sm:text-5xl leading-none" style={{ color: hex, textShadow: `0 0 28px ${hex}66` }}>{SC_ROUND_LABEL[type]}</div>
            <div className="mt-2 text-[12px] sm:text-[13px] text-[var(--px-text-2)]">{ROUND_BLURB[type]}</div>
            <div className="mt-3 flex items-center gap-3 text-[11px] tracking-[0.16em] uppercase">
              <span className="text-white font-semibold">{plan[round]?.entrants} agents</span>
              <span className="text-[var(--px-muted)]">{isFinal ? 'one champion' : `${plan[round]?.keep} advance`}</span>
            </div>
          </div>
        </div>
      )}

      {/* countdown */}
      {(phase === SCP.Countdown || (phase === SCP.Play && pt < 0.8)) && (
        <div className="absolute left-1/2 top-[34%] -translate-x-1/2 -translate-y-1/2">
          <div key={phase === SCP.Countdown ? Math.ceil(3 - pt) : 'go'} className="font-display font-black italic text-7xl sm:text-9xl leading-none animate-[scFade_0.25s_ease-out]"
            style={{ color: phase === SCP.Countdown ? '#F5F7FA' : hex, textShadow: `0 0 40px ${hex}aa` }}>
            {phase === SCP.Countdown ? Math.max(1, Math.ceil(3 - pt)) : type === 'drop' ? 'DROP' : 'FIGHT'}
          </div>
        </div>
      )}
      {phase === SCP.Play && type === 'drop' && rt > 3.2 && rt < 8.2 && (
        <div className="absolute left-1/2 top-[22%] -translate-x-1/2 text-center">
          <div className="text-[11px] font-bold tracking-[0.3em] text-[#FFB020]">GEAR UP</div>
          <div className="font-num text-3xl font-black text-white">{Math.max(0, Math.ceil(8.2 - rt))}</div>
          <div className="text-[10px] tracking-[0.2em] text-[var(--px-text-2)]">WEAPONS UNLOCK</div>
        </div>
      )}

      {/* results */}
      {phase === SCP.Results && winner === undefined && (
        <div className="absolute left-1/2 top-[26%] -translate-x-1/2 w-[min(540px,88vw)]">
          <div className="bg-[var(--px-ink)]/88 backdrop-blur-sm px-5 py-3" style={{ borderTop: `3px solid ${hex}` }}>
            <div className="flex items-baseline justify-between">
              <span className="font-display font-black italic uppercase text-2xl sm:text-3xl text-white">{SC_ROUND_LABEL[type]} complete</span>
              <span className="text-[11px] tracking-[0.18em] text-[var(--px-text-2)]"><span className="text-[#3dffb0] font-bold">{alive}</span> ADVANCE · <span className="text-[#FF4A5A] font-bold">{lastOut.length}</span> OUT</span>
            </div>
            {lastOut.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                {lastOut.map((s) => <span key={s} className="flex items-center gap-1.5 text-[11px] text-[var(--px-text-2)] line-through decoration-[#FF4A5A]/70"><Chip color={colors[s]} dim />{cleanName(parts[s]?.name ?? '')}</span>)}
              </div>
            )}
          </div>
        </div>
      )}

      {/* champion */}
      {(phase === SCP.Ended || (phase === SCP.Results && round === 3)) && winner !== undefined && winner >= 0 && (
        <div className="absolute left-1/2 bottom-[150px] sm:bottom-[170px] -translate-x-1/2 text-center w-[min(580px,90vw)] bg-gradient-to-b from-transparent via-[var(--px-ink)]/80 to-[var(--px-ink)]/80 px-4 pt-6 pb-3">
          <div className="text-[11px] font-bold tracking-[0.34em] text-[#F5C542]">SURVIVAL CROWN CHAMPION</div>
          <div className="mt-1 font-display font-black italic uppercase text-4xl sm:text-6xl leading-none truncate" style={{ color: colors[winner], textShadow: `0 0 36px ${colors[winner]}aa` }}>{cleanName(parts[winner]?.name ?? '')}</div>
          <div className="mt-2 text-[12px] tracking-[0.2em] text-[var(--px-text-2)] uppercase">Last of {n} agents through four stages</div>
        </div>
      )}

      {banner && phase === SCP.Play && (
        <div key={banner.key} className="absolute left-1/2 bottom-[150px] sm:bottom-[168px] -translate-x-1/2 text-center whitespace-nowrap">
          <div className="font-display font-black italic uppercase text-2xl sm:text-4xl tracking-wide" style={{ color: banner.color, textShadow: `0 0 22px ${banner.color}aa` }}>{banner.text}</div>
          {banner.sub && <div className="text-[12px] sm:text-[13px] font-semibold text-white/90">{banner.sub}</div>}
        </div>
      )}
    </div>
  );
}

export default SurvivalHud;
