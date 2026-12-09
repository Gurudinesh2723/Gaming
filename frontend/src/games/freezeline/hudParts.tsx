/** Freeze Line HUD building blocks: the signal lamp, the through counter and the agent tower (pure DOM). */
import { cleanName } from '../common/hudkit';
import { FF, FLAG, FST, LIGHT, flField, lightLabel } from './frames';

export function Chip({ color, dim }: { color: string; dim?: boolean }) {
  return <span className="block w-2.5 h-2.5 shrink-0" style={{ background: color, opacity: dim ? 0.35 : 1, clipPath: 'polygon(30% 0, 100% 0, 70% 100%, 0 100%)' }} aria-hidden />;
}

/** the Sentinel's eye as a broadcast lamp; in fog only the sound cues are shown */
export function SignalLamp({ light, fog, small }: { light: number; fog: boolean; small: boolean }) {
  const hidden = fog && light !== LIGHT.Cue && light !== LIGHT.Off;
  const { text, color } = hidden ? { text: 'FOG', color: '#C8D0DC' } : lightLabel(light);
  const on = light !== LIGHT.Off;
  const size = small ? 30 : 42;
  return (
    <div className="flex items-center gap-2 bg-[var(--px-ink)]/88 px-2.5 py-1.5" style={{ borderBottom: `2px solid ${on ? color : '#2a3040'}` }} aria-live="polite">
      <span className="relative block rounded-full" style={{ width: size, height: size, background: `radial-gradient(circle at 40% 35%, #ffffff ${on ? 8 : 0}%, ${on ? color : '#1a1f2a'} 40%, var(--px-ink) 78%)`, boxShadow: on ? `0 0 ${small ? 14 : 22}px ${color}` : undefined }}>
        {light === LIGHT.Cue && <span className="absolute inset-0 rounded-full animate-ping" style={{ background: `${color}55` }} />}
      </span>
      <div className="leading-none">
        <div className={`font-display font-black italic ${small ? 'text-[16px]' : 'text-[22px]'} tracking-wide`} style={{ color: on ? color : '#8A93A3', textShadow: on ? `0 0 14px ${color}99` : undefined }}>{text || 'READY'}</div>
        {!small && <div className="text-[9px] font-bold tracking-[0.22em] text-[var(--px-muted)] mt-0.5">{hidden ? 'LISTEN FOR THE BEAT' : light === LIGHT.Red ? 'DO NOT MOVE' : light === LIGHT.Cue ? 'STOP IS COMING' : 'BEACON SENTINEL'}</div>}
      </div>
    </div>
  );
}

export function Through({ quota, slots, colors, small }: { quota: number; slots: number[]; colors: string[]; small: boolean }) {
  return (
    <div className="flex items-center gap-2 bg-[var(--px-ink)]/85 px-2.5 py-1">
      {quota <= 30 && !small && (
        <div className="flex gap-[2px] flex-wrap max-w-[170px]" aria-hidden>
          {Array.from({ length: quota }, (_, k) => {
            const s = slots[k];
            return <span key={k} className="block h-[9px]" style={{ width: small ? 4 : 6, transform: 'skewX(-20deg)', background: s != null ? colors[s] : '#1a1f2a' }} />;
          })}
        </div>
      )}
      <span className="font-num text-[15px] font-semibold tabular-nums text-white leading-none">{slots.length}<span className="text-[var(--px-muted)] text-[12px]">/{quota}</span></span>
      <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)] whitespace-nowrap">{small ? 'OVER' : 'OVER THE LINE'}</span>
    </div>
  );
}

export interface Row { i: number; state: number; order: number; z: number; out: boolean; flags: number }

export function rowsOf(f: number[], n: number, ok: boolean, outRound: Map<number, number>): Row[] {
  if (!ok) return Array.from({ length: n }, (_, i) => ({ i, state: FST.Idle, order: 0, z: 0, out: false, flags: 0 }));
  const rs = Array.from({ length: n }, (_, i) => {
    const st = flField(f, i, FF.State), fl = flField(f, i, FF.Flags);
    return { i, state: st, order: flField(f, i, FF.Order), z: flField(f, i, FF.Z), out: outRound.has(i) || st === FST.Spectate || st === FST.Out || (fl & FLAG.Out) > 0, flags: fl };
  });
  const key = (r: Row) => (r.out ? 2e6 - (outRound.get(r.i) ?? -1) * 1000 : r.order > 0 ? r.order : 1000 - r.z);
  return rs.sort((a, b) => key(a) - key(b) || a.i - b.i);
}

export function Tower({ rows, names, colors, follow, onSelect, small, hex, length, title }: {
  rows: Row[]; names: string[]; colors: string[]; follow: number | null; onSelect: (s: number) => void; small: boolean; hex: string; length: number; title: string;
}) {
  const shown = rows.slice(0, small ? 6 : 12);
  if (follow != null && !shown.some((r) => r.i === follow)) { const r = rows.find((x) => x.i === follow); if (r) shown.push(r); }
  return (
    <div className={`absolute left-2 sm:left-3 ${small ? 'top-[150px] w-[138px]' : 'top-3 w-[222px]'} flex flex-col`}>
      <div className="flex items-center justify-between bg-[var(--px-ink)]/90 px-2 py-1" style={{ borderTop: `2px solid ${hex}` }}>
        <span className="text-[9px] font-bold tracking-[0.24em] text-[var(--px-text-2)]">AGENTS</span>
        {!small && <span className="text-[9px] tracking-[0.16em] text-[var(--px-muted)]">{title}</span>}
      </div>
      {shown.map((r) => {
        const k = rows.indexOf(r);
        const tag = r.out ? 'OUT' : r.order > 0 ? 'OVER' : r.state === FST.Zapped ? 'ZAPPED' : r.state === FST.Frozen ? 'FROZEN' : r.state === FST.Brake ? 'BRAKING' : '';
        const tagColor = tag === 'OVER' ? '#3dffb0' : tag === 'OUT' || tag === 'ZAPPED' ? '#FF4A5A' : tag === 'FROZEN' ? '#9ff6ff' : '#FFB020';
        const prog = Math.max(0, Math.min(1, r.z / Math.max(1, length)));
        return (
          <button key={r.i} type="button" onClick={() => onSelect(r.i)} aria-pressed={follow === r.i}
            className={`pointer-events-auto flex items-center gap-1.5 bg-[var(--px-ink)]/78 hover:bg-[#121722]/90 px-2 ${small ? 'py-[2px]' : 'py-[3px]'} text-left ${r.out ? 'opacity-45' : ''} ${follow === r.i ? 'ring-1 ring-inset ring-white/70' : ''}`}>
            <span className="font-num text-[10px] tabular-nums text-[var(--px-muted)] w-5 text-right">{k + 1}</span>
            <Chip color={colors[r.i]} dim={r.out} />
            <span className={`flex-1 min-w-0 truncate ${small ? 'text-[10px]' : 'text-[11.5px]'} font-semibold text-[var(--px-text)]`}>{cleanName(names[r.i] ?? '')}</span>
            {tag ? <span className="text-[8px] font-bold tracking-[0.14em]" style={{ color: tagColor }}>{tag}</span>
              : !small ? <span className="block w-10 h-[3px] bg-[var(--px-surface-2)]"><span className="block h-full" style={{ width: `${prog * 100}%`, background: colors[r.i] }} /></span> : null}
          </button>
        );
      })}
    </div>
  );
}
