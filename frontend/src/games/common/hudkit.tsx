/** Broadcast HUD building blocks shared by the Smash / Knockout HUDs (pure DOM, no three.js). */
import type { CSSProperties, ReactNode } from 'react';

export const CUT_L = 'polygon(0 0, 100% 0, 100% calc(100% - 12px), calc(100% - 12px) 100%, 0 100%)';
export const CUT_R = 'polygon(0 0, 100% 0, 100% 100%, 12px 100%, 0 calc(100% - 12px))';
export const CUT_BOTH = 'polygon(12px 0, calc(100% - 12px) 0, 100% 50%, calc(100% - 12px) 100%, 12px 100%, 0 50%)';

/** Slanted dark glass panel with a glowing accent edge. */
export function Panel({ color, children, className = '', side = 'left', style }: { color: string; children: ReactNode; className?: string; side?: 'left' | 'right'; style?: CSSProperties }) {
  return (
    <div className={`relative ${className}`} style={{ clipPath: side === 'left' ? CUT_L : CUT_R, ...style }}>
      <div className="absolute inset-0 bg-[var(--px-ink)]/82 backdrop-blur-[2px]" />
      <div className="absolute inset-0" style={{ background: `linear-gradient(${side === 'left' ? '90deg' : '270deg'}, ${color}38, transparent 55%)` }} />
      <div className="absolute inset-y-0 w-[3px]" style={{ [side === 'left' ? 'left' : 'right']: 0, background: color, boxShadow: `0 0 14px ${color}` }} />
      <div className="absolute inset-x-0 top-0 h-px" style={{ background: `linear-gradient(90deg, ${color}aa, transparent)` }} />
      <div className="relative">{children}</div>
    </div>
  );
}

/** Segmented energy / health bar (concept style). */
export function SegBar({ value, color, segments = 16, height = 8, dir = 'ltr', dim = '#1a1f2a' }: { value: number; color: string; segments?: number; height?: number; dir?: 'ltr' | 'rtl'; dim?: string }) {
  const v = Math.max(0, Math.min(1, value));
  const lit = v * segments;
  return (
    <div className="flex gap-[2px] w-full" style={{ height, direction: dir }}>
      {Array.from({ length: segments }, (_, i) => {
        const k = Math.max(0, Math.min(1, lit - i));
        return (
          <div key={i} className="flex-1 relative" style={{ background: dim, transform: 'skewX(-18deg)' }}>
            {k > 0 && <div className="absolute inset-y-0 left-0" style={{ width: `${k * 100}%`, background: color, boxShadow: k > 0.5 ? `0 0 6px ${color}88` : undefined }} />}
          </div>
        );
      })}
    </div>
  );
}

export function SmoothBar({ value, color, height = 8, dir = 'ltr', ghost }: { value: number; color: string; height?: number; dir?: 'ltr' | 'rtl'; ghost?: number }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className="relative w-full bg-[#141923] overflow-hidden" style={{ height, transform: 'skewX(-14deg)' }}>
      {ghost != null && ghost > v && <div className="absolute inset-y-0 bg-white/35 transition-[width] duration-700 ease-out" style={{ [dir === 'ltr' ? 'left' : 'right']: 0, width: `${Math.min(1, ghost) * 100}%` }} />}
      <div className="absolute inset-y-0 transition-[width] duration-150" style={{ [dir === 'ltr' ? 'left' : 'right']: 0, width: `${v * 100}%`, background: `linear-gradient(${dir === 'ltr' ? '90deg' : '270deg'}, ${color}cc, ${color})`, boxShadow: `0 0 10px ${color}66` }} />
    </div>
  );
}

export function GameTitle({ game, sub }: { game: string; sub?: ReactNode }) {
  return (
    <div className="flex flex-col items-center">
      <div className="relative px-6 sm:px-9 pt-1.5 pb-2" style={{ clipPath: 'polygon(0 0, 100% 0, calc(100% - 18px) 100%, 18px 100%)' }}>
        <div className="absolute inset-0 bg-[var(--px-ink)]/85" />
        <div className="absolute inset-x-0 bottom-0 h-[2px] bg-gradient-to-r from-transparent via-[#FF632D] to-transparent" />
        <div className="relative text-center leading-none">
          <div className="font-display font-black text-[18px] sm:text-[24px] tracking-[0.04em] text-transparent bg-clip-text bg-gradient-to-b from-white to-[#9aa3b2] whitespace-nowrap">PROXPLAY</div>
          <div className="font-display font-black italic text-[13px] sm:text-[17px] tracking-[0.32em] text-[#FF632D] -mt-0.5" style={{ textShadow: '0 0 12px rgba(255,99,45,0.6)' }}>{game}</div>
        </div>
      </div>
      {sub}
    </div>
  );
}

export function StatusPill({ status }: { status: 'live' | 'replay' | 'final' | 'deciding' | 'connecting' }) {
  const map = {
    live: ['#FF632D', 'Live'], replay: ['var(--px-acc)', 'Replay'], final: ['var(--px-gold)', 'Final'], deciding: ['var(--px-gold)', 'Deciding'], connecting: ['var(--px-muted)', 'Connecting'],
  } as const;
  const [c, l] = map[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.2em]" style={{ color: c }}>
      <span className={`w-1.5 h-1.5 rounded-full ${status === 'live' || status === 'deciding' ? 'animate-pulse' : ''}`} style={{ background: c }} />{l}
    </span>
  );
}

export const pct = (v: number) => `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
export const cleanName = (n: string) => n.replace(/\s*\(demo\)/gi, '');
