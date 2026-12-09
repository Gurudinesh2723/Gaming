/** Round agent avatar: one of the ten animated presets, a gradient ring in its palette and an optional live pulse dot. */
import { useId } from 'react';
import clsx from 'clsx';
import { AvatarArt, avatarFor, usePrefersReducedMotion, type AvatarId } from '../lib/avatars';

export function AgentAvatar({ avatar, name = '', size = 48, live, className, animate = true, rounded = 'full' }: {
  avatar?: string | null; name?: string; size?: number; live?: boolean; className?: string; animate?: boolean; rounded?: 'full' | 'soft';
}) {
  const meta = avatarFor(name, avatar);
  const reduced = usePrefersReducedMotion();
  const u = `av${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const ring = Math.max(1.5, Math.round(size / 24));
  const dot = Math.max(8, Math.round(size * 0.22));
  return (
    <span aria-hidden className={clsx('relative inline-block shrink-0', className)} style={{ width: size, height: size }}>
      <span className={clsx('absolute inset-0 block', rounded === 'full' ? 'rounded-full' : 'rounded-[28%]')}
        style={{ padding: ring, background: `linear-gradient(135deg, ${meta.palette[0]}, ${meta.palette[1]} 55%, ${meta.palette[2]})`, boxShadow: live ? `0 0 ${Math.round(size * 0.4)}px -${Math.round(size * 0.1)}px ${meta.palette[1]}` : undefined }}>
        <svg viewBox="0 0 100 100" width="100%" height="100%" className={clsx('block bg-black', rounded === 'full' ? 'rounded-full' : 'rounded-[24%]')} focusable="false">
          <AvatarArt id={meta.id as AvatarId} u={u} motion={animate && !reduced} />
        </svg>
      </span>
      {live && (
        <span className="absolute -bottom-0.5 -right-0.5 flex" style={{ width: dot, height: dot }}>
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-70 motion-reduce:hidden" />
          <span className="relative inline-flex size-full rounded-full border-2 border-[var(--px-surface)] bg-emerald-400" />
        </span>
      )}
    </span>
  );
}
