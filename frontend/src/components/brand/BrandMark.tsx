import type { CSSProperties } from 'react';
import { BRAND } from '../../brand';

/**
 * ProxPlay logo pieces. All images come from scripts/gen-brand.cjs (cut from the owner's artwork), so a new logo is a
 * new source file plus one script run. The logo keeps its own colours in every theme.
 *
 *  - <BrandMascot size />: the crowned agent head alone.
 *  - <BrandWordmark height />: "Prox" white, "Play" logo gold.
 *  - <BrandLockup layout="horizontal|stacked" />: mascot, thin divider, wordmark, optional subtitle (BRAND.subtitle).
 *  - default <BrandMark variant="emblem|lockup" size /> for older call sites.
 */
type MascotProps = { size?: number; className?: string; style?: CSSProperties; title?: string; animated?: boolean; eager?: boolean };

export function BrandMascot({ size = 40, className, style, title, eager = true }: MascotProps) {
  const src = size > 64 ? (size > 200 ? BRAND.mascotLarge : BRAND.mascotMid) : BRAND.mascot;
  return (
    <img
      src={src} width={size} height={size} alt={title ?? ''} aria-hidden={title ? undefined : true}
      decoding="async" loading={eager ? 'eager' : 'lazy'} draggable={false}
      className={`block shrink-0 select-none object-contain ${className ?? ''}`} style={{ width: size, height: size, ...style }}
    />
  );
}

/** Natural aspect of the generated wordmark (1127 x 232). */
export const WORDMARK_ASPECT = 1127 / 232;

export function BrandWordmark({ height = 24, className, style, title }: { height?: number; className?: string; style?: CSSProperties; title?: string }) {
  return (
    <img
      src={height > 60 ? BRAND.wordmarkLarge : BRAND.wordmark} alt={title ?? ''} aria-hidden={title ? undefined : true}
      width={Math.round(height * WORDMARK_ASPECT)} height={height} decoding="async" draggable={false}
      className={`block shrink-0 select-none ${className ?? ''}`} style={{ height, width: 'auto', ...style }}
    />
  );
}

/** Spaced uppercase subtitle that matches the lockup. Wraps onto two lines instead of clipping on narrow screens. */
export function BrandSubtitle({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span className={`px-subtitle ${className ?? ''}`} style={style}>{BRAND.subtitle}</span>;
}

export function BrandLockup({
  layout = 'horizontal', height = 40, subtitle = false, divider = true, className, style, title,
}: { layout?: 'horizontal' | 'stacked'; height?: number; subtitle?: boolean; divider?: boolean; className?: string; style?: CSSProperties; title?: string }) {
  const label = title ?? (subtitle ? `${BRAND.name}. ${BRAND.subtitle}` : BRAND.name);
  if (layout === 'stacked') {
    return (
      <span role="img" aria-label={label} className={`inline-flex flex-col items-center text-center ${className ?? ''}`} style={style}>
        <BrandMascot size={height} />
        <BrandWordmark height={Math.round(height * 0.36)} style={{ marginTop: Math.round(height * 0.06) }} />
        {subtitle && <BrandSubtitle className="mt-3" style={{ fontSize: Math.max(10, Math.round(height * 0.068)) }} />}
      </span>
    );
  }
  const wh = Math.round(height * 0.5);
  return (
    <span role="img" aria-label={label} className={`inline-flex items-center ${className ?? ''}`} style={{ gap: Math.round(height * 0.26), ...style }}>
      <BrandMascot size={height} />
      {divider && <span aria-hidden className="px-divider" style={{ height: Math.round(height * 0.7) }} />}
      <span className="flex min-w-0 flex-col justify-center" style={{ gap: Math.round(height * 0.1) }}>
        <BrandWordmark height={wh} />
        {subtitle && <BrandSubtitle style={{ fontSize: Math.max(9, Math.round(height * 0.17)) }} />}
      </span>
    </span>
  );
}

type Props = { variant?: 'emblem' | 'lockup'; size?: number; animated?: boolean; className?: string; style?: CSSProperties; title?: string };

/** `<BrandMark variant="emblem|lockup" size />`: emblem = the mascot; lockup = mascot, divider and wordmark. */
export default function BrandMark({ variant = 'emblem', size = 40, className, style, title }: Props) {
  if (variant === 'emblem') return <BrandMascot size={size} className={className} style={style} title={title} />;
  return <BrandLockup height={size} className={className} style={style} title={title} />;
}

export const BrandEmblem = BrandMascot;
