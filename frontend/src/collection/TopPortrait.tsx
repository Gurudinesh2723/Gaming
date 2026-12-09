/** Studio portrait PNG of a signature top (pre-rendered by scripts/render-tops.mjs) with a colour glow stage. */
import { useRef, useState, type CSSProperties } from 'react';
import clsx from 'clsx';
import type { TopConfig } from '@vortrix/sim';
import { accentOf, imageOf } from './data';

export function TopPortrait({ id, top, name, className, interactive = false, glow = 0.55, eager = false, zoom = 1.16 }: {
  id: string; top: TopConfig; name: string; className?: string; interactive?: boolean; glow?: number; eager?: boolean; zoom?: number;
}) {
  const [failed, setFailed] = useState(false);
  const [tilt, setTilt] = useState({ x: 0, y: 0, on: false });
  const ref = useRef<HTMLDivElement>(null);
  const accent = accentOf(top);
  const onMove = (e: React.PointerEvent) => {
    if (!interactive || !ref.current || e.pointerType !== 'mouse') return;
    const r = ref.current.getBoundingClientRect();
    setTilt({ x: ((e.clientX - r.left) / r.width - 0.5) * 2, y: ((e.clientY - r.top) / r.height - 0.5) * 2, on: true });
  };
  const imgStyle: CSSProperties = {
    transform: tilt.on
      ? `perspective(900px) rotateX(${(-tilt.y * 7).toFixed(2)}deg) rotateY(${(tilt.x * 9).toFixed(2)}deg) rotate(${(tilt.x * 6).toFixed(2)}deg) scale(${(zoom * 1.06).toFixed(3)})`
      : `perspective(900px) rotateX(0) rotateY(0) rotate(0) scale(${zoom})`,
    transition: tilt.on ? 'transform 120ms ease-out' : 'transform 600ms cubic-bezier(.2,.8,.2,1)',
  };
  return (
    <div ref={ref} className={clsx('relative overflow-hidden', className)} onPointerMove={onMove} onPointerLeave={() => setTilt({ x: 0, y: 0, on: false })}>
      {/* colour stage: soft radial glow in the top's own colour + floor line */}
      <div aria-hidden className="absolute inset-0 transition-opacity duration-500"
        style={{ background: `radial-gradient(60% 52% at 50% 56%, ${accent}${Math.round(glow * 255).toString(16).padStart(2, '0')} 0%, ${accent}22 45%, transparent 72%)`, opacity: tilt.on ? 1 : 0.8 }} />
      <div aria-hidden className="absolute inset-x-[12%] bottom-[14%] h-px" style={{ background: `linear-gradient(90deg, transparent, ${top.colorSecondary}66, transparent)` }} />
      {failed ? (
        <div className="absolute inset-[26%] rounded-full" style={{ background: `conic-gradient(${top.colorPrimary} 0 62%, ${top.colorSecondary} 62% 100%)`, boxShadow: `0 0 60px ${accent}55` }} aria-label={name} role="img">
          <div className="absolute inset-[34%] rounded-full bg-obsidian" />
        </div>
      ) : (
        <img src={imageOf(id)} alt={`${name}, studio render`} loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false}
          onError={() => setFailed(true)} className="relative h-full w-full object-contain select-none will-change-transform" style={imgStyle} />
      )}
    </div>
  );
}
