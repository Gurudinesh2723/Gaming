/**
 * ProxPlay Relic Rush broadcast HUD: stage strip with the "through" counter, leaderboard tower with items and
 * stumble fuses, the Warden meter, a killfeed, stage cards, countdown, banners, results and the final podium.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { GameTitle, StatusPill, cleanName } from '../common/hudkit';
import type { GameHudProps } from '../common/hudTypes';
import { ITEM_HEX, ITEM_LABEL, KIND_BLURB, KIND_HEX, RF, RFLAG, RG, RP, RS, RST, coursesOf, rrField, rrGlobal, runnerColors } from './frames';

interface Banner { key: string; text: string; sub?: string; color: string }
interface Feed { key: string; t: number; text: string; color: string; slot: number }

function Chip({ color, dim }: { color: string; dim?: boolean }) {
  return <span className="block w-2.5 h-2.5 shrink-0" style={{ background: color, opacity: dim ? 0.35 : 1, clipPath: 'polygon(30% 0, 100% 0, 70% 100%, 0 100%)' }} aria-hidden />;
}
function RelicGlyph({ color, size = 12 }: { color: string; size?: number }) {
  return <svg viewBox="0 0 12 12" width={size} height={size} aria-hidden><path d="M6 0.5 L10.5 6 L6 11.5 L1.5 6 Z" fill={color} /><path d="M6 2.5 L8.5 6 L6 9.5 L3.5 6 Z" fill="#fff" opacity="0.55" /></svg>;
}

const REASON: Record<string, string> = { warden: 'caught by the Warden', double_stumble: 'second stumble', gap: 'fell into a gap', plank: 'plank gave way', gate: 'shut out at the arch', time: 'out of time' };

export function RelicHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const parts = source.participants;
  const n = parts.length;
  const colors = useMemo(() => runnerColors(source), [source]);
  const { plan, courses } = useMemo(() => coursesOf(source), [source]);
  const f = tick.frame;
  const ok = f.length >= n * RS + 10;
  const stage = ok ? Math.round(rrGlobal(f, n, RG.Stage)) : 0;
  const phase = ok ? rrGlobal(f, n, RG.Phase) : RP.Intro;
  const pt = ok ? rrGlobal(f, n, RG.PhaseTime) : 0;
  const quota = ok ? rrGlobal(f, n, RG.Quota) : plan[0]?.quota ?? 1;
  const through = ok ? rrGlobal(f, n, RG.Qualified) : 0;
  const guardS = ok ? rrGlobal(f, n, RG.GuardS) : -16;
  const gState = ok ? rrGlobal(f, n, RG.GuardState) : 0;
  const pace = ok ? rrGlobal(f, n, RG.Pace) : 0;
  const course = courses[stage] ?? courses[0];
  const sp = plan[stage] ?? plan[0];
  const isFinal = !!sp?.final;
  const hex = KIND_HEX[course?.kind ?? 'jungle'];
  const evs = source.eventsUntilNow();

  const outStage = useMemo(() => {
    const m = new Map<number, { stage: number; reason: string }>();
    for (const e of evs) if (e.type === 'caught') m.set(e.slot as number, { stage: e.stage as number, reason: String(e.reason) });
    return m;
  }, [evs.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const rs = parts.map((_, i) => ({ i, state: ok ? rrField(f, i, RF.State) : RST.Idle, order: ok ? rrField(f, i, RF.Order) : 0, s: ok ? rrField(f, i, RF.S) : 0, flags: ok ? rrField(f, i, RF.Flags) : 0, item: ok ? rrField(f, i, RF.Item) : 0, coins: ok ? rrField(f, i, RF.Coins) : 0, out: outStage.has(i) }));
    const key = (r: (typeof rs)[number]) => (r.out ? 2e6 - (outStage.get(r.i)?.stage ?? 0) * 1000 : r.order > 0 ? r.order : 1000 - r.s);
    return rs.sort((a, b) => key(a) - key(b) || a.i - b.i);
  }, [tick.n, ok, outStage]); // eslint-disable-line react-hooks/exhaustive-deps

  // banners and killfeed from fresh events
  const [banner, setBanner] = useState<Banner | null>(null);
  const [feed, setFeed] = useState<Feed[]>([]);
  const seen = useRef(0);
  useEffect(() => {
    if (evs.length < seen.current) { seen.current = 0; setFeed([]); }
    const add: Feed[] = [];
    for (let k = seen.current; k < evs.length; k++) {
      const e = evs[k];
      if (tick.t - e.t > 2) continue;
      const s = e.slot as number;
      const nm = cleanName(parts[s]?.name ?? '');
      if (e.type === 'caught') {
        const r = String(e.reason);
        add.push({ key: `c${e.t}${s}`, t: e.t, text: `${nm} ${REASON[r] ?? 'is out'}`, color: '#FF6A5A', slot: s });
        if (r !== 'gate' && r !== 'time') setBanner({ key: `b${e.t}${s}`, text: r === 'warden' ? 'Caught' : r === 'gap' ? 'Into the gap' : r === 'plank' ? 'The plank breaks' : 'Second stumble', sub: nm, color: '#FFB347' });
      } else if (e.type === 'stumble') add.push({ key: `s${e.t}${s}`, t: e.t, text: `${nm} stumbles`, color: '#FFB36A', slot: s });
      else if (e.type === 'shield_save') { add.push({ key: `h${e.t}${s}`, t: e.t, text: `${nm} shield save`, color: '#5FE8FF', slot: s }); setBanner({ key: `sh${e.t}${s}`, text: 'Shield save', sub: nm, color: '#5FE8FF' }); }
      else if (e.type === 'shortcut' && e.ok) add.push({ key: `k${e.t}${s}`, t: e.t, text: `${nm} takes the shortcut`, color: '#9BE15D', slot: s });
      else if (e.type === 'pickup') add.push({ key: `p${e.t}${s}`, t: e.t, text: `${nm} picks up ${String(e.item)}`, color: ITEM_HEX[['', 'dash', 'shield', 'magnet'].indexOf(String(e.item))] ?? '#fff', slot: s });
      else if (e.type === 'topple') add.push({ key: `t${e.t}${e.row}`, t: e.t, text: e.kind === 'icicle' ? 'Icicle falling' : 'Pillar toppling', color: '#FFD08A', slot: -1 });
      else if (e.type === 'crumble') add.push({ key: `r${e.t}${e.row}`, t: e.t, text: 'Tiles crumble away', color: '#C9A7FF', slot: -1 });
      else if (e.type === 'gust' && Number(e.pushed) > 0) add.push({ key: `g${e.t}${e.id}`, t: e.t, text: `Wind gust pushes ${e.pushed}`, color: '#E8F4FF', slot: -1 });
      else if (e.type === 'warden') setBanner({ key: `w${e.t}`, text: 'The Warden awakens', color: '#FFB347' });
      else if (e.type === 'qualify' && e.last) setBanner({ key: `q${e.t}`, text: 'Last place through', sub: nm, color: '#3dffb0' });
      else if (e.type === 'finish') add.push({ key: `f${e.t}${s}`, t: e.t, text: `${nm} escapes ${['', 'first', 'second', 'third', 'fourth'][Number(e.order)] ?? ''}`, color: '#FFE08A', slot: s });
    }
    seen.current = evs.length;
    if (add.length) setFeed((old) => [...old, ...add].slice(-6));
  }, [evs.length, evs, tick.t, parts]);
  useEffect(() => { if (!banner) return; const id = setTimeout(() => setBanner(null), 1800); return () => clearTimeout(id); }, [banner]);
  const liveFeed = feed.filter((x) => tick.t - x.t < 9 && x.t <= tick.t + 0.1);

  const qualifiedSlots = useMemo(() => rows.filter((r) => r.order > 0 && !r.out).sort((a, b) => a.order - b.order).map((r) => r.i), [rows]);
  const stageOut = phase === RP.Results ? [...outStage.entries()].filter(([, v]) => v.stage === stage).map(([s]) => s) : [];
  const winner = phase === RP.Ended ? (evs.find((e) => e.type === 'winner')?.slot as number | undefined) : undefined;
  const podium = useMemo(() => {
    if (phase !== RP.Ended) return [] as number[];
    const fin = evs.filter((e) => e.type === 'finish').sort((a, b) => Number(a.order) - Number(b.order)).map((e) => e.slot as number);
    const caughtFinal = evs.filter((e) => e.type === 'caught' && e.stage === stage).map((e) => e.slot as number).reverse();
    const ord = [...(winner != null && !fin.includes(winner) ? [winner] : []), ...fin, ...caughtFinal.filter((s) => s !== winner)];
    return ord.slice(0, 3);
  }, [phase, evs.length, stage, winner]); // eslint-disable-line react-hooks/exhaustive-deps
  const running = rows.filter((r) => !r.out && r.order === 0 && r.state !== RST.Spectate);
  const tail = running.reduce<(typeof rows)[number] | null>((m, r) => (!m || r.s < m.s ? r : m), null);
  const wardenGap = tail ? tail.s - guardS : null;
  const towerRows = small ? rows.slice(0, 8) : rows;

  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <style>{'@keyframes rrFade{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}@keyframes rrPulse{0%,100%{opacity:1}50%{opacity:.45}}'}</style>
      {/* stage strip + through counter */}
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="RELIC RUSH" sub={
          <div className="mt-1 flex flex-col items-center gap-1">
            <div className="flex items-center gap-2.5 bg-[var(--px-ink)]/85 px-3 py-1" style={{ borderBottom: `2px solid ${hex}` }}>
              <span className="text-[10px] font-bold tracking-[0.22em] text-[var(--px-muted)] whitespace-nowrap">{small ? `S${stage + 1}/${plan.length}` : `STAGE ${stage + 1}/${plan.length}`}</span>
              <span className="text-[11px] sm:text-[12px] font-black italic tracking-[0.12em] uppercase whitespace-nowrap" style={{ color: hex }}>{isFinal ? (small ? 'Final' : 'Sky Citadel final') : course?.label ?? ''}</span>
              {!small && <StatusPill status={status} />}
            </div>
            <div className="flex items-center gap-2 bg-[var(--px-ink)]/85 px-2.5 py-1">
              <div className="flex gap-[3px]" aria-hidden>
                {Array.from({ length: Math.max(1, quota) }, (_, k) => {
                  const s = qualifiedSlots[k];
                  return <span key={k} className="block h-[10px]" style={{ width: small ? 6 : 9, transform: 'skewX(-20deg)', background: s != null ? colors[s] : '#1a1f2a', boxShadow: s != null ? `0 0 8px ${colors[s]}88` : undefined }} />;
                })}
              </div>
              <span className="font-num text-[15px] font-semibold tabular-nums text-white leading-none" aria-label={`${through} of ${quota} ${isFinal ? 'escaped' : 'through'}`}>{through}<span className="text-[var(--px-muted)] text-[12px]">/{quota}</span></span>
              <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">{isFinal ? 'ESCAPED' : 'THROUGH'}</span>
            </div>
          </div>
        } />
      </div>

      {/* the Warden meter */}
      {phase === RP.Race && (
        <div className={`absolute ${small ? 'right-2 top-[92px]' : 'right-3 top-3'} flex flex-col items-end gap-1`}>
          <div className="flex items-center gap-2 bg-[var(--px-ink)]/88 px-2.5 py-1" style={{ borderRight: '3px solid #FFB347' }}>
            <span className="text-[9px] font-bold tracking-[0.24em] text-[#FFB347]">WARDEN</span>
            {gState === 0 ? <span className="text-[10px] tracking-[0.16em] text-[var(--px-text-2)]">AWAKENING</span> : wardenGap != null && (
              <span className={`font-num text-[14px] font-semibold tabular-nums ${wardenGap < 3 ? 'text-[#FF6A5A]' : 'text-white'}`} style={wardenGap < 3 ? { animation: 'rrPulse 0.6s infinite' } : undefined}>{Math.max(0, wardenGap).toFixed(1)}<span className="text-[10px] text-[var(--px-muted)]"> m</span></span>
            )}
          </div>
          {!small && (
            <div className="flex items-center gap-2 bg-[var(--px-ink)]/80 px-2.5 py-0.5">
              <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-muted)]">PACE</span>
              <span className="font-num text-[12px] tabular-nums text-white">{pace.toFixed(1)}<span className="text-[9px] text-[var(--px-muted)]"> m/s</span></span>
            </div>
          )}
        </div>
      )}

      {/* leaderboard tower */}
      <div className={`absolute left-2 sm:left-3 ${small ? 'top-[92px] w-[138px]' : 'top-3 w-[232px]'} flex flex-col`}>
        <div className="flex items-center justify-between bg-[var(--px-ink)]/90 px-2 py-1" style={{ borderTop: `2px solid ${hex}` }}>
          <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">RUNNERS</span>
          {!small && <span className="text-[9px] tracking-[0.16em] text-[var(--px-muted)]">{sp ? `${sp.entrants} IN · ${sp.quota} ${isFinal ? 'RACE HOME' : 'GO ON'}` : ''}</span>}
        </div>
        {towerRows.map((r, k) => {
          const caught = r.out;
          const tag = caught ? 'OUT' : r.order > 0 ? (isFinal ? `#${r.order}` : 'THROUGH') : r.state === RST.Stumble ? 'STUMBLE' : r.state === RST.Caught || r.state === RST.Fall ? 'CAUGHT' : '';
          const tagColor = tag === 'THROUGH' || tag.startsWith('#') ? '#3dffb0' : tag === 'OUT' || tag === 'CAUGHT' ? '#FF4A5A' : '#FFB36A';
          const prog = course ? Math.max(0, Math.min(1, r.s / course.finish)) : 0;
          return (
            <button key={r.i} type="button" onClick={() => onSelect(r.i)} aria-pressed={follow === r.i}
              className={`pointer-events-auto flex items-center gap-1.5 bg-[var(--px-ink)]/78 hover:bg-[#121722]/90 px-2 ${small ? 'py-[2px]' : 'py-[3px]'} text-left transition-opacity ${caught ? 'opacity-45' : ''} ${follow === r.i ? 'ring-1 ring-inset ring-white/70' : ''}`}>
              <span className="font-num text-[10px] tabular-nums text-[var(--px-muted)] w-4 text-right">{k + 1}</span>
              <Chip color={colors[r.i]} dim={caught} />
              <span className={`flex-1 min-w-0 truncate ${small ? 'text-[10px]' : 'text-[11.5px]'} font-semibold text-[var(--px-text)]`}>{cleanName(parts[r.i]?.name ?? '')}</span>
              {!caught && (r.flags & RFLAG.Leader) > 0 && !small && <RelicGlyph color="#FFD36A" size={11} />}
              {!caught && (r.flags & RFLAG.Shield) > 0 && <span className="text-[8px] font-bold tracking-[0.1em] text-[#5FE8FF]">SHLD</span>}
              {!caught && (r.flags & RFLAG.Risk) > 0 && !(r.flags & RFLAG.Shield) && r.order === 0 && <span className="text-[8px] font-bold tracking-[0.1em] text-[#FF6A5A]" style={{ animation: 'rrPulse 1s infinite' }} title="next stumble is a catch">FUSE</span>}
              {!caught && r.item > 0 && !small && <span className="text-[8px] font-bold tracking-[0.1em]" style={{ color: ITEM_HEX[r.item] }}>{ITEM_LABEL[r.item].toUpperCase()}</span>}
              {tag ? <span className="text-[8px] font-bold tracking-[0.14em]" style={{ color: tagColor }}>{tag}</span>
                : !small && phase === RP.Race ? <span className="block w-9 h-[3px] bg-[var(--px-surface-2)]"><span className="block h-full" style={{ width: `${prog * 100}%`, background: colors[r.i] }} /></span> : null}
            </button>
          );
        })}
      </div>

      {/* killfeed */}
      {!small && liveFeed.length > 0 && phase === RP.Race && (
        <div className="absolute right-3 bottom-[150px] sm:bottom-[170px] flex flex-col items-end gap-1 w-[260px]">
          {liveFeed.map((x) => (
            <div key={x.key} className="flex items-center gap-1.5 bg-[var(--px-ink)]/80 px-2 py-[3px] animate-[rrFade_0.3s_ease-out]" style={{ borderRight: `2px solid ${x.color}`, opacity: Math.max(0.3, 1 - (tick.t - x.t) / 9) }}>
              {x.slot >= 0 && <Chip color={colors[x.slot]} />}
              <span className="text-[11px] font-semibold truncate" style={{ color: x.color }}>{x.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* stage intro card */}
      {phase === RP.Intro && course && (
        <div key={`intro${stage}`} className="absolute left-1/2 top-[30%] -translate-x-1/2 w-[min(580px,88vw)]">
          <div className="animate-[rrFade_0.45s_ease-out] bg-[var(--px-ink)]/88 backdrop-blur-sm px-5 py-4" style={{ borderLeft: `4px solid ${hex}`, clipPath: 'polygon(0 0, 100% 0, 100% calc(100% - 16px), calc(100% - 16px) 100%, 0 100%)' }}>
            <div className="text-[10px] font-bold tracking-[0.3em] text-[var(--px-muted)]">{isFinal ? 'THE FINAL' : `STAGE ${stage + 1} OF ${plan.length} · ${String(sp?.title ?? '').toUpperCase()}`}</div>
            <div className="mt-1 font-display font-black italic uppercase text-3xl sm:text-5xl leading-none" style={{ color: hex, textShadow: `0 0 28px ${hex}66` }}>{course.label}</div>
            <div className="mt-2 text-[12px] sm:text-[13px] text-[var(--px-text-2)]">{KIND_BLURB[course.kind]}</div>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tracking-[0.16em] uppercase">
              <span className="text-white font-semibold">{sp?.entrants} runners</span>
              <span className="text-[var(--px-muted)]">{isFinal ? 'first out with the relic wins' : `${sp?.quota} go through`}</span>
              <span className="text-[var(--px-muted)]">{Math.round(course.finish)} m</span>
              <span className="text-[var(--px-muted)]">{course.rows.filter((r) => r.kind === 'corner').length} corners</span>
            </div>
          </div>
        </div>
      )}

      {/* countdown */}
      {(phase === RP.Countdown || (phase === RP.Race && pt < 0.8)) && (
        <div className="absolute left-1/2 top-[34%] -translate-x-1/2 -translate-y-1/2">
          <div key={phase === RP.Countdown ? Math.ceil(3 - pt) : 'go'} className="font-display font-black italic text-7xl sm:text-9xl leading-none animate-[rrFade_0.25s_ease-out]"
            style={{ color: phase === RP.Countdown ? '#F5F7FA' : hex, textShadow: `0 0 40px ${hex}aa` }}>
            {phase === RP.Countdown ? Math.max(1, Math.ceil(3 - pt)) : 'RUN'}
          </div>
        </div>
      )}

      {/* results card */}
      {phase === RP.Results && (
        <div className="absolute left-1/2 top-[24%] -translate-x-1/2 w-[min(540px,88vw)]">
          <div className="bg-[var(--px-ink)]/88 backdrop-blur-sm px-5 py-3" style={{ borderTop: `3px solid ${hex}` }}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-display font-black italic uppercase text-2xl sm:text-3xl text-white">{course?.label} cleared</span>
              <span className="text-[11px] tracking-[0.18em] text-[var(--px-text-2)] whitespace-nowrap"><span className="text-[#3dffb0] font-bold">{through}</span> THROUGH · <span className="text-[#FF4A5A] font-bold">{stageOut.length}</span> OUT</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              {qualifiedSlots.map((s) => <span key={s} className="flex items-center gap-1.5 text-[11px] text-white"><Chip color={colors[s]} />{cleanName(parts[s]?.name ?? '')}</span>)}
            </div>
            {stageOut.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                {stageOut.map((s) => <span key={s} className="flex items-center gap-1.5 text-[11px] text-[var(--px-text-2)] line-through decoration-[#FF4A5A]/70"><Chip color={colors[s]} dim />{cleanName(parts[s]?.name ?? '')}</span>)}
              </div>
            )}
          </div>
        </div>
      )}

      {/* final podium */}
      {phase === RP.Ended && winner != null && (
        <div className="absolute left-1/2 bottom-[150px] sm:bottom-[170px] -translate-x-1/2 text-center w-[min(600px,92vw)] bg-gradient-to-b from-transparent via-[var(--px-ink)]/80 to-[var(--px-ink)]/80 px-4 pt-6 pb-3">
          <div className="flex items-center justify-center gap-2 text-[11px] font-bold tracking-[0.34em] text-[var(--px-text-2)]"><RelicGlyph color="#FFD36A" /> RELIC CHAMPION <RelicGlyph color="#FFD36A" /></div>
          <div className="mt-1 font-display font-black italic uppercase text-4xl sm:text-6xl leading-none truncate" style={{ color: colors[winner], textShadow: `0 0 36px ${colors[winner]}aa` }}>{cleanName(parts[winner]?.name ?? '')}</div>
          {podium.length > 1 && (
            <div className="mt-2 flex items-center justify-center gap-4 text-[12px] text-[var(--px-text-2)]">
              {podium.slice(1).map((s, k) => <span key={s} className="flex items-center gap-1.5"><span className="font-bold text-white">{k === 0 ? '2nd' : '3rd'}</span><Chip color={colors[s]} />{cleanName(parts[s]?.name ?? '')}</span>)}
            </div>
          )}
          <div className="mt-1 text-[11px] tracking-[0.2em] text-[var(--px-muted)] uppercase">Out of {n} runners</div>
        </div>
      )}

      {banner && phase !== RP.Intro && (
        <div key={banner.key} className="absolute left-1/2 bottom-[150px] sm:bottom-[168px] -translate-x-1/2 text-center whitespace-nowrap">
          <div className="font-display font-black italic uppercase text-2xl sm:text-4xl tracking-wide" style={{ color: banner.color, textShadow: `0 0 22px ${banner.color}aa` }}>{banner.text}</div>
          {banner.sub && <div className="text-[12px] sm:text-[13px] font-semibold text-white/90">{banner.sub}</div>}
        </div>
      )}
    </div>
  );
}

export default RelicHud;
