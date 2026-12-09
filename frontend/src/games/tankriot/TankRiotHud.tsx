/** ProxPlay Tank Riot broadcast HUD: tank cards with health and shield, turn + wind strip, shot readout, banners. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameEvent } from '@vortrix/sim';
import { GameTitle, Panel, SegBar, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { TRF, TRG, TRP, TRS, WEAPON_HEX, WEAPON_LABEL, loadoutOf, tankColor, trField, trGlobal } from './frames';

const CHASSIS_LABEL: Record<string, string> = { vanguard: 'Vanguard', bastion: 'Bastion', strider: 'Strider', longbow: 'Longbow' };

/** Side view silhouette of the riot crawler in the livery colours (SVG). */
function TankGlyph({ chassis, a, b }: { chassis: string; a: string; b: string }) {
  const tall = chassis === 'bastion', low = chassis === 'strider';
  const hull = tall ? 'M4 17 L58 17 L62 12 L50 6 L12 6 L4 10 Z' : low ? 'M3 17 L59 17 L63 13 L46 8 L12 8 L3 11 Z' : 'M4 17 L58 17 L62 12 L48 7 L12 7 L4 11 Z';
  return (
    <svg viewBox="0 0 66 26" className="w-[50px] h-[20px] shrink-0" aria-hidden>
      <rect x="3" y="16" width="58" height="8" rx="4" fill="#14171d" stroke="#2a2f38" />
      <path d={hull} fill={a} stroke="#0a0c10" strokeWidth="1" />
      <path d="M8 12 L56 12" stroke={b} strokeWidth="2" />
      <path d={tall ? 'M22 6 L26 1 L40 1 L44 6 Z' : 'M23 7 L27 3 L39 3 L43 7 Z'} fill={a} stroke="#0a0c10" strokeWidth="1" />
      <path d={chassis === 'longbow' ? 'M38 3.5 L64 0.5' : 'M38 4 L60 1.5'} stroke="#8d96a5" strokeWidth="2" />
    </svg>
  );
}

function TankCard({ i, name, chassis, a, b, color, frame, side, selected, onSelect, small, active, timer }: {
  i: number; name: string; chassis: string; a: string; b: string; color: string; frame: number[]; side: 'left' | 'right'; selected: boolean;
  onSelect: (i: number) => void; small: boolean; active: boolean; timer: number | null;
}) {
  const ok = frame.length > i * TRS + TRS - 1;
  const health = ok ? trField(frame, i, TRF.Health) : 100;
  const shield = ok ? trField(frame, i, TRF.Shield) : 0;
  const out = ok && trField(frame, i, TRF.Alive) < 0.5;
  const bar = health < 30 ? '#FF3B2D' : color;
  return (
    <button type="button" onClick={() => onSelect(i)} className={`pointer-events-auto block text-left w-full transition-opacity ${out ? 'opacity-45' : ''}`} aria-pressed={selected} aria-label={`${cleanName(name)}, health ${Math.round(health)}`}>
      <Panel color={color} side={side} className={`${selected ? 'ring-1 ring-white/70' : ''} ${active ? 'shadow-[0_0_24px_rgba(255,255,255,0.18)]' : ''}`}>
        <div className={`flex items-center gap-2 ${small ? 'px-2 py-1' : 'px-2.5 py-1.5'} ${side === 'right' ? 'flex-row-reverse' : ''}`}>
          {!small && <TankGlyph chassis={chassis} a={a} b={b} />}
          <div className="flex-1 min-w-0">
            <div className={`flex items-baseline gap-2 ${side === 'right' ? 'flex-row-reverse' : ''}`}>
              {active && !out && <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse shrink-0 self-center" aria-hidden />}
              <span className={`truncate font-semibold text-[var(--px-text)] ${small ? 'text-[11px]' : 'text-[13px]'}`}>{cleanName(name)}</span>
              {out && <span className="text-[9px] font-bold tracking-[0.18em] text-[#FF3B2D]">DESTROYED</span>}
              {!out && shield > 0 && <span className="text-[9px] font-bold tracking-[0.18em] text-[#4AE3FF]">SHIELD {Math.round(shield)}</span>}
            </div>
            <div className={`flex items-center gap-2 mt-0.5 ${side === 'right' ? 'flex-row-reverse' : ''}`}>
              {!small && <span className="text-[9px] tracking-[0.2em] text-[var(--px-muted)] w-14 shrink-0 uppercase">{CHASSIS_LABEL[chassis] ?? 'Tank'}</span>}
              <div className="flex-1"><SegBar value={out ? 0 : health / 100} color={bar} segments={small ? 10 : 14} height={small ? 6 : 8} dir={side === 'right' ? 'rtl' : 'ltr'} /></div>
              <span className="font-num text-[13px] tabular-nums w-8 text-right" style={{ color: health < 30 ? '#FF3B2D' : '#F5F7FA' }}>{out ? '0' : Math.round(health)}</span>
            </div>
            {active && timer != null && !out && (
              <div className={`mt-1 h-[2px] bg-[#141923] ${side === 'right' ? 'ml-auto' : ''}`} style={{ width: '70%' }}>
                <div className="h-full bg-white/80 transition-[width] duration-200" style={{ width: `${Math.round(timer * 100)}%`, marginLeft: side === 'right' ? 'auto' : undefined }} />
              </div>
            )}
          </div>
        </div>
      </Panel>
    </button>
  );
}

/** Wind gauge: arrow + 10 step strength scale (negative = toward the left). */
function WindGauge({ wind, small }: { wind: number; small: boolean }) {
  const mag = Math.min(10, Math.abs(wind));
  const dir = wind >= 0 ? 1 : -1;
  return (
    <div className="flex items-center gap-2" aria-label={`Wind ${wind.toFixed(1)} toward ${dir > 0 ? 'the right' : 'the left'}`}>
      <span className="text-[9px] tracking-[0.24em] uppercase text-[var(--px-muted)]">Wind</span>
      <div className={`flex gap-[2px] ${dir < 0 ? 'flex-row-reverse' : ''}`}>
        {Array.from({ length: small ? 6 : 10 }, (_, k) => {
          const lit = (k + 0.5) / (small ? 6 : 10) * 10 <= mag;
          return <span key={k} className="block w-[5px] h-[9px]" style={{ transform: `skewX(${dir * -24}deg)`, background: lit ? (mag > 6 ? '#FFB02D' : '#C8E6FF') : '#1a1f2a' }} />;
        })}
      </div>
      <svg viewBox="0 0 16 10" className="w-4 h-2.5" style={{ transform: dir < 0 ? 'scaleX(-1)' : undefined }} aria-hidden><path d="M0 5 H12 M8 1 L13 5 L8 9" stroke="#F5F7FA" strokeWidth="1.8" fill="none" /></svg>
      <span className="font-num text-[13px] tabular-nums text-white">{Math.abs(wind).toFixed(1)}</span>
    </div>
  );
}

interface Banner { key: string; text: string; color: string }

export function TankRiotHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const lo = useMemo(() => parts.map((p, i) => loadoutOf(p.loadout, i)), [parts]);
  const colors = useMemo(() => parts.map((_, i) => tankColor(source, i)), [parts, source]);
  const f = tick.frame;
  const ok = f.length >= n * TRS;
  const turn = ok ? trGlobal(f, n, TRG.Turn) : 0;
  const wind = ok ? trGlobal(f, n, TRG.Wind) : 0;
  const phase = ok ? trGlobal(f, n, TRG.Phase) : TRP.Intro;
  const act = ok ? Math.round(trGlobal(f, n, TRG.ActiveSlot)) : -1;
  const maxTurns = Number((source.extra?.maxTurns as number) ?? (n <= 2 ? 30 : 44));
  const sdTurn = Number((source.extra?.suddenDeathTurn as number) ?? (n <= 2 ? 17 : 25));
  const evs = source.eventsUntilNow();
  // current shot readout (this turn)
  let shot: { slot: number; weapon: string; angle: number; power: number } | null = null;
  for (let k = evs.length - 1; k >= 0; k--) {
    const e = evs[k];
    if (e.type === 'turn') break;
    if (e.type === 'aim' || e.type === 'fire') { shot = { slot: e.slot as number, weapon: e.weapon as string, angle: e.angle as number, power: e.power as number }; break; }
    if (e.type === 'shield_up') { shot = { slot: e.slot as number, weapon: 'shield', angle: 0, power: 0 }; break; }
  }
  // kill feed (last 12 s)
  const feed: { key: string; victim: number; by: number; out: boolean }[] = [];
  for (let k = evs.length - 1; k >= 0 && feed.length < 4; k--) {
    const e = evs[k] as GameEvent;
    if (tick.t - e.t > 12) break;
    if (e.type === 'destroyed') feed.unshift({ key: `${e.slot}-${e.t}`, victim: e.slot as number, by: e.by as number, out: e.reason === 'out_of_bounds' });
  }
  // banners from fresh events
  const [banner, setBanner] = useState<Banner | null>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (evs.length < seen.current) seen.current = 0;
    for (let k = seen.current; k < evs.length; k++) {
      const e = evs[k];
      if (tick.t - e.t > 1.5) continue;
      if (e.type === 'sudden_death') setBanner({ key: `sd${e.t}`, text: 'Sudden death: the flood rises', color: '#FF6AE6' });
      else if (e.type === 'damage' && e.kind === 'direct' && (e.amount as number) >= 20) setBanner({ key: `dh${e.t}`, text: 'Direct hit', color: '#FFD27A' });
      else if (e.type === 'destroyed') setBanner({ key: `ds${e.t}${e.slot}`, text: e.reason === 'out_of_bounds' ? 'Off the map' : 'Tank destroyed', color: '#FF632D' });
      else if (e.type === 'structure' && e.destroyed) setBanner({ key: `st${e.t}`, text: 'Structure down', color: '#C8D0DC' });
    }
    seen.current = evs.length;
  }, [evs.length, evs, tick.t]);
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 1900); return () => clearTimeout(id); }, [banner]);

  const w = source.window;
  const timer = w?.deadlineAt != null ? Math.max(0, Math.min(1, (w.deadlineAt - performance.now()) / 20000)) : null;
  const half = Math.ceil(n / 2);
  const idx = parts.map((_, i) => i);
  const teamMode = new Set(parts.map((p) => p.team)).size < n;
  const left = teamMode ? idx.filter((i) => parts[i].team === parts[0].team) : idx.slice(0, half);
  const right = teamMode ? idx.filter((i) => parts[i].team !== parts[0].team) : idx.slice(half);
  const cardW = small ? 'w-[148px]' : 'w-[290px]';
  const sd = turn >= sdTurn;
  const card = (i: number, side: 'left' | 'right') => (
    <TankCard key={i} i={i} name={parts[i].name} chassis={lo[i].chassis} a={lo[i].colorPrimary} b={lo[i].colorSecondary} color={colors[i]} frame={f} side={side}
      selected={follow === i} onSelect={onSelect} small={small} active={act === i && phase !== TRP.Ended} timer={act === i ? timer : null} />
  );

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="TANK RIOT" sub={
          <div className="mt-1 flex flex-col items-center gap-1">
            <div className="flex items-center gap-3 bg-[var(--px-ink)]/80 px-3 py-1">
              <span className="font-num text-lg sm:text-xl font-semibold leading-none text-white tabular-nums">T{Math.max(1, turn)}<span className="text-[var(--px-muted)] text-sm">/{maxTurns}</span></span>
              <StatusPill status={status} />
              {!small && <span className="text-[10px] tracking-[0.18em] uppercase" style={{ color: sd ? '#FF6AE6' : '#8A93A3' }}>{sd ? 'Sudden death' : `Flood at T${sdTurn}`}</span>}
            </div>
            <div className="bg-[var(--px-ink)]/80 px-3 py-1"><WindGauge wind={wind} small={small} /></div>
          </div>
        } />
      </div>
      <div className={`absolute left-2 sm:left-3 top-[118px] sm:top-3 flex flex-col gap-1.5 ${cardW}`}>{left.map((i) => card(i, 'left'))}</div>
      <div className={`absolute right-2 sm:right-3 top-[118px] sm:top-3 flex flex-col gap-1.5 ${cardW}`}>{right.map((i) => card(i, 'right'))}</div>
      {feed.length > 0 && (
        <div className="absolute right-2 sm:right-3 bottom-[158px] flex flex-col items-end gap-1">
          {feed.map((it) => (
            <div key={it.key} className="flex items-center gap-2 bg-[var(--px-ink)]/85 border-l-2 border-[#FF632D] px-2.5 py-1 text-[12px]">
              {it.by >= 0 && <span className="font-semibold" style={{ color: colors[it.by] }}>{cleanName(parts[it.by]?.name ?? '?')}</span>}
              <span className="text-[#FF632D] text-[10px] tracking-[0.16em]">{it.out ? 'PUSHED OFF' : 'DESTROYED'}</span>
              <span className="font-semibold line-through decoration-1 opacity-85" style={{ color: colors[it.victim] }}>{cleanName(parts[it.victim]?.name ?? '?')}</span>
            </div>
          ))}
        </div>
      )}
      {banner && (
        <div key={banner.key} className="absolute left-1/2 top-[28%] -translate-x-1/2 text-center whitespace-nowrap">
          <div className="font-display font-black italic text-3xl sm:text-5xl tracking-wide" style={{ color: banner.color, textShadow: `0 0 24px ${banner.color}aa` }}>{banner.text}</div>
        </div>
      )}
      {(shot || (act >= 0 && timer != null)) && phase !== TRP.Ended && (() => {
        const slot = shot?.slot ?? act;
        const wcol = shot ? WEAPON_HEX[shot.weapon] ?? '#fff' : '#8A93A3';
        const secs = timer != null && w?.deadlineAt != null ? Math.max(0, Math.ceil((w.deadlineAt - performance.now()) / 1000)) : null;
        const state = phase === TRP.Flight ? 'Shell in flight' : shot ? 'On the trigger' : 'Lining up';
        return (
          <div className={`absolute left-1/2 -translate-x-1/2 ${small ? 'bottom-[150px]' : 'bottom-[164px]'} max-w-[calc(100vw-16px)]`}>
            <div className="flex items-stretch bg-[var(--px-ink)]/88 backdrop-blur-sm" style={{ clipPath: 'polygon(10px 0, calc(100% - 10px) 0, 100% 100%, 0 100%)', borderTop: `2px solid ${wcol}` }}>
              <div className={`flex flex-col justify-center ${small ? 'pl-3 pr-2 py-1' : 'pl-4 pr-3 py-1.5'}`}>
                <span className="text-[8px] sm:text-[9px] tracking-[0.22em] uppercase text-[var(--px-muted)] leading-none">{state}</span>
                <span className="text-[12px] sm:text-[13px] font-semibold truncate max-w-[96px] sm:max-w-[190px] leading-tight mt-0.5" style={{ color: colors[slot] }}>{cleanName(parts[slot]?.name ?? '')}</span>
              </div>
              {shot && (
                <div className="flex items-center px-2 sm:px-3" style={{ background: `${wcol}1f` }}>
                  <span className="text-[10px] sm:text-[11px] font-bold tracking-[0.16em] uppercase whitespace-nowrap" style={{ color: wcol }}>{WEAPON_LABEL[shot.weapon] ?? shot.weapon}</span>
                </div>
              )}
              {shot && shot.weapon !== 'shield' && (
                <div className={`flex items-center gap-1.5 sm:gap-2 ${small ? 'px-2' : 'px-3'}`}>
                  <svg viewBox="0 0 20 12" className="w-5 h-3 shrink-0" aria-hidden>
                    <path d="M1 11 H19" stroke="#3a4250" strokeWidth="1.4" />
                    <path d={`M10 11 L${(10 + Math.cos((shot.angle * Math.PI) / 180) * 9).toFixed(1)} ${(11 - Math.sin((shot.angle * Math.PI) / 180) * 9).toFixed(1)}`} stroke="#F5F7FA" strokeWidth="1.8" strokeLinecap="round" />
                  </svg>
                  <span className="font-num text-[12px] sm:text-[13px] tabular-nums text-[var(--px-text)]" aria-label={`angle ${shot.angle.toFixed(1)} degrees`}>{shot.angle.toFixed(1)}°</span>
                  <div className="flex gap-[2px] ml-1" aria-hidden>
                    {Array.from({ length: small ? 5 : 8 }, (_, k) => (
                      <span key={k} className="block w-[4px] h-[10px]" style={{ background: (k + 0.5) / (small ? 5 : 8) * 100 <= shot.power ? wcol : '#1a1f2a' }} />
                    ))}
                  </div>
                  <span className="font-num text-[12px] sm:text-[13px] tabular-nums text-[var(--px-text-2)]" aria-label={`power ${Math.round(shot.power)} percent`}>{Math.round(shot.power)}%</span>
                </div>
              )}
              {secs != null && phase !== TRP.Flight && (
                <div className={`flex items-center ${small ? 'px-2' : 'px-3'} border-l border-white/10`}>
                  <span className="font-num text-[13px] sm:text-[15px] tabular-nums font-semibold" style={{ color: secs <= 5 ? '#FF3B2D' : '#F5F7FA' }}>{secs}s</span>
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

export default TankRiotHud;
