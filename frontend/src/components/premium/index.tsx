/**
 * ProxPlay premium component kit — cinematic heroes, image bands, reveals, magnetic buttons, podium, ticker.
 * Rules: real data only (callers pass API numbers), reduced-motion respected, lazy images, sharp radii.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { motion, useInView, useMotionValue, useReducedMotion, useScroll, useSpring, useTransform } from 'motion/react';
import clsx from 'clsx';
import { CountUp, DemoBadge, type Accent } from '../ui';

export type Scene =
  | 'grand-final' | 'macro-top' | 'competitors' | 'ai-arena' | 'trophy' | 'workshop'
  | 'city-night' | 'abstract-rings' | 'collision' | 'control-room';
export const sceneSrc = (s: Scene) => `/brand/scenes/${s}.jpg`;
/** Scenes depicting people/events are AI-generated illustrations — label them so they aren't read as real ProxPlay events. */
const ILLUSTRATIVE: Scene[] = ['grand-final', 'competitors', 'city-night'];

const ACC_HEX: Record<Accent, string> = { electric: 'var(--px-acc-2)', molten: 'var(--px-acc)', gold: 'var(--px-acc)', neutral: 'var(--px-text-2)' };
const ACC_TEXT: Record<Accent, string> = { electric: 'text-electric', molten: 'text-molten', gold: 'text-gold', neutral: 'text-titanium' };
export const accentHex = (a: Accent) => ACC_HEX[a];

/* ------------------------------------------------------------------ Grain */
export function GrainOverlay({ className }: { className?: string }) {
  return <div aria-hidden className={clsx('pointer-events-none absolute inset-0 overflow-hidden', className)}><div className="grain" /></div>;
}

/* ------------------------------------------------------------------ Scene image */
/** Full-cover scene photo with Ken-Burns drift, scroll parallax and a graceful fallback if the file is missing. */
export function SceneImage({ scene, className, imgClassName, parallax = 60, kenburns = true, position = 'center', eager, caption = true, tint }: {
  scene: Scene; className?: string; imgClassName?: string; parallax?: number; kenburns?: boolean; position?: string; eager?: boolean;
  caption?: boolean; tint?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const [ok, setOk] = useState(true);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const y = useTransform(scrollYProgress, [0, 1], reduce ? [0, 0] : [-parallax, parallax]);
  return (
    <div ref={ref} aria-hidden className={clsx('absolute inset-0 overflow-hidden bg-obsidian', className)}>
      {ok ? (
        <motion.div style={{ y }} className="absolute -inset-y-[80px] inset-x-0">
          <img src={sceneSrc(scene)} srcSet={`/brand/scenes/${scene}-960.jpg 960w, ${sceneSrc(scene)} 1920w`} sizes="100vw" width={1920} height={1080}
            alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" {...(eager ? { fetchpriority: 'high' } : {})} onError={() => setOk(false)}
            className={clsx('size-full object-cover', kenburns && !reduce && 'kenburns', imgClassName)} style={{ objectPosition: position }} />
        </motion.div>
      ) : (
        <div className="absolute inset-0 grid-lines bg-[radial-gradient(ellipse_at_70%_40%,var(--px-surface-2),var(--px-ink)_70%)]" />
      )}
      {tint && <div className="absolute inset-0 mix-blend-color" style={{ background: tint }} />}
      {caption && ok && ILLUSTRATIVE.includes(scene) && (
        <span className="absolute bottom-2 right-3 z-[5] text-[9px] uppercase tracking-[0.2em] text-titanium/40">Illustrative</span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Brackets */
export function Brackets({ color }: { color?: string }) {
  const s: CSSProperties | undefined = color ? ({ ['--bk-hover' as string]: color } as CSSProperties) : undefined;
  return <>{['tl', 'tr', 'bl', 'br'].map((k) => <span key={k} aria-hidden style={s} className={`bk bk-${k}`} />)}</>;
}

/* ------------------------------------------------------------------ Section index */
export function SectionIndex({ n, total, label, accent = 'neutral', className }: { n: string; total?: string; label: ReactNode; accent?: Accent; className?: string }) {
  return (
    <div className={clsx('flex items-center gap-4 text-[11px] font-semibold uppercase tracking-[0.24em]', className)}>
      <span className={clsx('font-num text-[14px] tracking-[0.12em]', ACC_TEXT[accent])}>{n}{total && <span className="text-muted"> / {total}</span>}</span>
      <span aria-hidden className="h-px w-10 bg-titanium/30" />
      <span className="text-titanium/80">{label}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ Reveal text (masked line/word reveal) */
export function RevealText({ text, className, as: As = 'h2', delay = 0, outlineLast, accentWords, immediate }: {
  text: string; className?: string; as?: 'h1' | 'h2' | 'h3' | 'p' | 'div'; delay?: number; outlineLast?: boolean;
  accentWords?: Record<number, string>; immediate?: boolean;
}) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const inView = useInView(ref, { once: true, margin: '-40px' });
  const lines = text.split('\n');
  let wi = 0;
  const total = text.split(/\s+/).length;
  return (
    <As ref={ref as never} className={className} aria-label={text.replace(/\n/g, ' ')}>
      {lines.map((line, li) => (
        <span key={li} aria-hidden className="block">
          {line.split(' ').filter(Boolean).map((w) => {
            const i = wi++;
            const cls = accentWords?.[i] ?? (outlineLast && i === total - 1 ? 'text-outline' : undefined);
            const anim = { y: 0, rotate: 0 };
            return (
              <span key={i} className="inline-block overflow-hidden pb-[0.04em] align-bottom">
                <motion.span className={clsx('inline-block', cls)}
                  initial={reduce ? false : { y: '108%', rotate: 3 }}
                  animate={immediate || inView ? anim : undefined}
                  transition={{ duration: 0.95, delay: delay + i * 0.06, ease: [0.16, 1, 0.3, 1] }}>
                  {w}
                </motion.span>
              </span>
            );
          }).flatMap((el, k, arr) => (k < arr.length - 1 ? [el, ' '] : [el]))}
        </span>
      ))}
    </As>
  );
}

/* ------------------------------------------------------------------ Magnetic */
export function Magnetic({ children, strength = 0.28, className }: { children: ReactNode; strength?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const x = useSpring(useMotionValue(0), { stiffness: 220, damping: 18 });
  const y = useSpring(useMotionValue(0), { stiffness: 220, damping: 18 });
  const fine = typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches;
  if (reduce || !fine) return <div className={clsx('inline-flex', className)}>{children}</div>;
  return (
    <motion.div ref={ref} style={{ x, y }} className={clsx('inline-flex', className)}
      onPointerMove={(e) => {
        const r = ref.current!.getBoundingClientRect();
        x.set((e.clientX - (r.left + r.width / 2)) * strength);
        y.set((e.clientY - (r.top + r.height / 2)) * strength);
      }}
      onPointerLeave={() => { x.set(0); y.set(0); }}>
      {children}
    </motion.div>
  );
}

/* ------------------------------------------------------------------ Premium card (tilt + accent spotlight + brackets) */
export function PremiumCard({ children, className, accent = 'neutral', to, tilt = true, as: As = 'div' }: {
  children: ReactNode; className?: string; accent?: Accent; to?: string; tilt?: boolean; as?: 'div' | 'article' | 'li';
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const rx = useSpring(0, { stiffness: 180, damping: 20 });
  const ry = useSpring(0, { stiffness: 180, damping: 20 });
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  const onMove = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const r = ref.current!.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width; const py = (e.clientY - r.top) / r.height;
    setSpot({ x: px * 100, y: py * 100 });
    if (tilt && !reduce) { ry.set((px - 0.5) * 6); rx.set(-(py - 0.5) * 6); }
  };
  const onLeave = () => { setSpot(null); rx.set(0); ry.set(0); };
  const hex = ACC_HEX[accent];
  const body = (
    <motion.div ref={ref} onPointerMove={onMove} onPointerLeave={onLeave}
      style={{ rotateX: rx, rotateY: ry, transformPerspective: 900 }}
      className={clsx('group surface relative h-full rounded-[3px] transition-[border-color,box-shadow] duration-500', className)}>
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[3px] opacity-0 transition-opacity duration-500 group-hover:opacity-100"
        style={{ background: spot ? `radial-gradient(420px circle at ${spot.x}% ${spot.y}%, color-mix(in srgb, ${hex} 13%, transparent), transparent 60%)` : undefined, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${hex} 33%, transparent)` }} />
      <Brackets color={hex} />
      <div className="relative h-full">{children}</div>
    </motion.div>
  );
  const Wrap = As as 'div';
  return to ? <Wrap className="h-full"><Link to={to} className="block h-full rounded-[3px]">{body}</Link></Wrap> : <Wrap className="h-full">{body}</Wrap>;
}

/* ------------------------------------------------------------------ Hero-under-header store (lets the header go transparent) */
let heroCount = 0;
const heroSubs = new Set<() => void>();
export function useHeroUnderHeader(): boolean {
  const [v, setV] = useState(heroCount > 0);
  useEffect(() => { const f = () => setV(heroCount > 0); heroSubs.add(f); f(); return () => { heroSubs.delete(f); }; }, []);
  return v;
}
export function useRegisterHero(on?: boolean) {
  useEffect(() => {
    if (!on) return;
    heroCount++; heroSubs.forEach((f) => f());
    return () => { heroCount--; heroSubs.forEach((f) => f()); };
  }, [on]);
}

/* ------------------------------------------------------------------ Page hero */
export interface HeroStat { label: string; value: number | null | undefined; format?: (n: number) => string; accent?: Accent; suffix?: string }
export interface Crumb { label: string; to?: string }

/**
 * Cinematic full-bleed hero band: scene photo + gradient scrims + grain + parallax, breadcrumb, huge title,
 * lead copy, actions and a strip of real (API) stats that count up. Pass `underHeader` when it is the first
 * element of the page (pulls up beneath the transparent site header). `bleed` breaks out of a centered container.
 */
export function PageHero({
  scene, eyebrow, title, lead, crumbs, stats, actions, accent = 'neutral', index, children, size = 'lg', underHeader, bleed, position, demo, aside, innerClassName,
}: {
  scene: Scene; eyebrow?: ReactNode; title: ReactNode; lead?: ReactNode; crumbs?: Crumb[]; stats?: HeroStat[]; actions?: ReactNode;
  accent?: Accent; index?: string; children?: ReactNode; size?: 'md' | 'lg' | 'xl'; underHeader?: boolean; bleed?: boolean; position?: string; demo?: boolean; aside?: ReactNode; innerClassName?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  useRegisterHero(underHeader);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] });
  const fy = useTransform(scrollYProgress, [0, 1], [0, reduce ? 0 : 80]);
  const fo = useTransform(scrollYProgress, [0, 0.85], [1, 0.15]);
  const shownStats = (stats ?? []).filter((s) => s.value != null && Number.isFinite(s.value));
  const hex = ACC_HEX[accent];
  return (
    <section ref={ref} className={clsx('relative isolate overflow-hidden border-b border-line bg-obsidian',
      underHeader && '-mt-[68px]', bleed && 'mx-[calc(50%-50vw)]',
      size === 'xl' ? 'min-h-[min(92svh,900px)]' : size === 'lg' ? 'min-h-[min(74svh,720px)]' : 'min-h-[min(56svh,520px)]')}>
      <SceneImage scene={scene} eager position={position} parallax={90} />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-obsidian via-obsidian/55 to-obsidian/30" />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-obsidian/95 via-obsidian/60 to-transparent" />
      <div aria-hidden className="absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-obsidian/80 to-transparent" />
      <div aria-hidden className="absolute inset-0 opacity-60" style={{ background: `radial-gradient(60% 50% at 0% 100%, color-mix(in srgb, ${hex} 15%, transparent), transparent 70%)` }} />
      <GrainOverlay />
      <div aria-hidden className="absolute inset-0 scanlines opacity-50" />
      {/* registration marks */}
      <div aria-hidden className="pointer-events-none absolute inset-x-5 bottom-5 top-[88px] hidden sm:block lg:inset-x-8"><Brackets /></div>

      <motion.div style={{ y: fy, opacity: fo }}
        className={clsx('relative z-10 mx-auto flex w-full flex-col justify-end', innerClassName ?? 'max-w-[1600px] px-5 sm:px-8',
          size === 'xl' ? 'min-h-[min(92svh,900px)]' : size === 'lg' ? 'min-h-[min(74svh,720px)]' : 'min-h-[min(56svh,520px)]',
          'pb-12 pt-32 sm:pb-16')}>
        {crumbs && crumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="mb-8">
            <ol className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-titanium/70">
              <li><Link to="/" className="u-link hover:text-premium">ProxPlay</Link></li>
              {crumbs.map((c, i) => (
                <li key={i} className="flex items-center gap-2">
                  <span aria-hidden className="text-titanium/30">/</span>
                  {c.to ? <Link to={c.to} className="u-link hover:text-premium">{c.label}</Link> : <span aria-current="page" className="text-premium">{c.label}</span>}
                </li>
              ))}
            </ol>
          </nav>
        )}
        <div className="flex flex-col gap-10 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 max-w-[1100px]">
            {(eyebrow || index) && (
              <motion.div initial={reduce ? false : { opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.7, delay: 0.05 }}
                className="mb-6 flex flex-wrap items-center gap-4">
                {index && <span className={clsx('font-num text-[14px] tracking-[0.14em]', ACC_TEXT[accent])}>{index}</span>}
                {index && <span aria-hidden className="h-px w-10" style={{ background: hex }} />}
                {eyebrow && <span className="eyebrow !text-titanium">{eyebrow}</span>}
                {demo && <DemoBadge />}
              </motion.div>
            )}
            <motion.h1 initial={reduce ? false : { opacity: 0, y: 40, clipPath: 'inset(0 0 100% 0)' }} animate={{ opacity: 1, y: 0, clipPath: 'inset(0 0 -10% 0)' }}
              transition={{ duration: 1.05, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
              className={clsx('text-premium [text-wrap:balance] drop-shadow-[0_4px_30px_rgba(0,0,0,0.5)]', size === 'md' ? 'display-lg' : size === 'xl' ? 'display-xxl' : 'display-xl')}>
              {title}
            </motion.h1>
            {lead && (
              <motion.p initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.35 }}
                className="mt-7 max-w-[600px] text-[16px] leading-relaxed text-titanium sm:text-[18px]">{lead}</motion.p>
            )}
            {actions && (
              <motion.div initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.45 }}
                className="mt-9 flex flex-wrap gap-3">{actions}</motion.div>
            )}
          </div>
          {aside}
        </div>
        {children}
        {shownStats.length > 0 && (
          <motion.dl initial={reduce ? false : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.55 }}
            className="mt-12 grid grid-cols-2 border-t border-titanium/20 sm:flex sm:flex-wrap">
            {shownStats.map((s, i) => (
              <div key={s.label} className={clsx('py-5 pr-8 sm:min-w-[180px] sm:border-r sm:border-titanium/15 sm:pl-6 sm:first:pl-0 sm:last:border-r-0', i % 2 === 1 && 'max-sm:pl-5 max-sm:border-l max-sm:border-titanium/15')}>
                <dt className="eyebrow !text-[10px]">{s.label}</dt>
                <dd className={clsx('mt-2 font-num text-[40px] font-semibold leading-none sm:text-[52px]', s.accent ? ACC_TEXT[s.accent] : 'text-premium')}>
                  <CountUp value={s.value as number} format={s.format} />{s.suffix && <span className="ml-1 text-[16px] text-muted">{s.suffix}</span>}
                </dd>
              </div>
            ))}
          </motion.dl>
        )}
      </motion.div>
    </section>
  );
}

/* ------------------------------------------------------------------ Image band (full-bleed cinematic section) */
export function ImageBand({ scene, children, className, position, align = 'left', overlay = 'left', minH = 'min-h-[80svh]' }: {
  scene: Scene; children: ReactNode; className?: string; position?: string; align?: 'left' | 'center'; overlay?: 'left' | 'bottom' | 'full'; minH?: string;
}) {
  return (
    <section className={clsx('relative isolate flex overflow-hidden border-y border-line bg-obsidian', minH, className)}>
      <SceneImage scene={scene} position={position} parallax={110} />
      {overlay === 'left' && <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-obsidian via-obsidian/70 to-obsidian/5" />}
      {overlay === 'bottom' && <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-obsidian via-obsidian/50 to-obsidian/20" />}
      {overlay === 'full' && <div aria-hidden className="absolute inset-0 bg-obsidian/70" />}
      <div aria-hidden className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-obsidian to-transparent" />
      <div aria-hidden className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-obsidian to-transparent" />
      <GrainOverlay />
      <div className={clsx('relative z-10 mx-auto flex w-full max-w-[1600px] flex-col justify-center px-5 py-28 sm:px-8', align === 'center' && 'items-center text-center')}>
        {children}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ Ticker */
export interface TickerItem { key: string; label: ReactNode; tag?: string; accent?: Accent; to?: string }
export function Ticker({ items, className, speed = 70 }: { items: TickerItem[]; className?: string; speed?: number }) {
  if (!items.length) return null;
  const loop = [...items, ...items];
  return (
    <div className={clsx('marquee relative overflow-hidden border-y border-line bg-graphite/60', className)} aria-label="Latest results and events">
      <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 z-10 w-24 bg-gradient-to-r from-obsidian to-transparent" />
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 z-10 w-24 bg-gradient-to-l from-obsidian to-transparent" />
      <div className="marquee-track" style={{ ['--marquee-dur' as string]: `${Math.max(30, items.length * (600 / speed))}s` }}>
        {loop.map((it, i) => {
          const inner = (
            <>
              {it.tag && <span className={clsx('font-num text-[12px] font-semibold tracking-[0.2em]', it.accent ? ACC_TEXT[it.accent] : 'text-muted')}>{it.tag}</span>}
              <span className="text-[13px] font-medium uppercase tracking-[0.12em] text-titanium">{it.label}</span>
              <span aria-hidden className="mx-6 size-1 rotate-45 bg-titanium/30" />
            </>
          );
          const cls = 'flex shrink-0 items-center gap-3 py-4 pl-6 transition-colors hover:[&>span]:text-premium';
          return it.to
            ? <Link key={`${it.key}-${i}`} to={it.to} tabIndex={i >= items.length ? -1 : undefined} aria-hidden={i >= items.length || undefined} className={cls}>{inner}</Link>
            : <div key={`${it.key}-${i}`} aria-hidden={i >= items.length || undefined} className={cls}>{inner}</div>;
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Podium */
export interface PodiumEntry { id: string | number | null; name: string; sub?: string; value: string; valueLabel: string; to?: string; color?: string; demo?: boolean }
const PODIUM = [
  { cls: 'gold', label: 'Champion', ring: 'var(--px-acc)', h: 'md:min-h-[420px]', order: 'md:order-2' },
  { cls: 'silver', label: 'Second', ring: 'var(--px-text-2)', h: 'md:min-h-[360px]', order: 'md:order-1' },
  { cls: 'bronze', label: 'Third', ring: '#C47A45', h: 'md:min-h-[320px]', order: 'md:order-3' },
] as const;
export function Podium({ entries, className }: { entries: PodiumEntry[]; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <ol className={clsx('grid gap-4 md:grid-cols-3 md:items-end', className)}>
      {entries.slice(0, 3).map((e, i) => {
        const p = PODIUM[i];
        const inner = (
          <div className={clsx('group surface relative flex h-full flex-col justify-between overflow-hidden rounded-[3px] p-6 sm:p-8', p.h)}>
            <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: `linear-gradient(90deg, transparent, ${p.ring}, transparent)` }} />
            <span aria-hidden className="pointer-events-none absolute -right-6 -top-10 font-num text-[220px] font-bold leading-none opacity-[0.07] transition-opacity duration-500 group-hover:opacity-[0.14]" style={{ color: p.ring }}>{i + 1}</span>
            <span aria-hidden className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-500 group-hover:opacity-100" style={{ background: `radial-gradient(80% 60% at 50% 0%, color-mix(in srgb, ${p.ring} 13%, transparent), transparent 70%)` }} />
            <Brackets color={p.ring} />
            <div className="relative flex items-center justify-between">
              <span className={clsx('rank-chip', p.cls)}>{String(i + 1).padStart(2, '0')}</span>
              <span className="flex items-center gap-2">
                {e.demo && <DemoBadge />}
                <span className="eyebrow" style={{ color: p.ring }}>{p.label}</span>
              </span>
            </div>
            <div className="relative mt-8 md:mt-16">
              {e.color && <span aria-hidden className="mb-4 block h-1 w-10" style={{ background: e.color }} />}
              <div className="truncate font-display text-[36px] font-black leading-[0.9] text-premium sm:text-[48px]">{e.name}</div>
              {e.sub && <div className="mt-2 truncate text-[13px] text-muted">{e.sub}</div>}
              <div className="mt-5 flex items-baseline gap-2 border-t border-titanium/15 pt-4 md:mt-6 md:pt-5">
                <span className="font-num text-[38px] md:text-[44px] font-semibold leading-none" style={{ color: i === 0 ? p.ring : 'var(--px-text)' }}>{e.value}</span>
                <span className="eyebrow">{e.valueLabel}</span>
              </div>
            </div>
          </div>
        );
        return (
          <motion.li key={`${e.id ?? 'x'}-${i}`} className={clsx(p.order)}
            initial={reduce ? false : { opacity: 0, y: 40 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-40px' }}
            transition={{ duration: 0.9, delay: [0.15, 0, 0.3][i], ease: [0.16, 1, 0.3, 1] }}>
            {e.to ? <Link to={e.to} className="block h-full">{inner}</Link> : inner}
          </motion.li>
        );
      })}
    </ol>
  );
}

/** Rank chip for tables: gold/silver/bronze for top 3. */
export function RankChip({ rank }: { rank: number }) {
  return <span className={clsx('rank-chip', rank === 1 && 'gold', rank === 2 && 'silver', rank === 3 && 'bronze')}>{String(rank).padStart(2, '0')}</span>;
}

/* ------------------------------------------------------------------ Big section heading */
export function SectionTitle({ n, total, label, title, copy, accent = 'neutral', action, className, outlineLast }: {
  n: string; total?: string; label: ReactNode; title: string; copy?: ReactNode; accent?: Accent; action?: ReactNode; className?: string; outlineLast?: boolean;
}) {
  return (
    <div className={clsx('flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between', className)}>
      <div className="max-w-4xl">
        <SectionIndex n={n} total={total} label={label} accent={accent} className="mb-7" />
        <RevealText text={title} className="display-lg text-premium" outlineLast={outlineLast} />
        {copy && <p className="mt-6 max-w-xl text-[16px] leading-relaxed text-titanium/80">{copy}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ Global chrome: progress, cursor */
export function ScrollProgress() {
  const { scrollYProgress } = useScroll();
  const sx = useSpring(scrollYProgress, { stiffness: 140, damping: 26, restDelta: 0.001 });
  return <motion.div aria-hidden style={{ scaleX: sx }} className="fixed inset-x-0 top-0 z-[60] h-[2px] origin-left bg-gradient-to-r from-molten via-gold to-electric" />;
}

export function CustomCursor() {
  const reduce = useReducedMotion();
  const [on, setOn] = useState(false);
  const [hover, setHover] = useState(false);
  const hoverRef = useRef(false);
  const x = useSpring(-100, { stiffness: 500, damping: 40, mass: 0.4 });
  const y = useSpring(-100, { stiffness: 500, damping: 40, mass: 0.4 });
  useEffect(() => {
    if (reduce || !window.matchMedia('(pointer: fine)').matches) return;
    setOn(true);
    const mv = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      x.set(e.clientX); y.set(e.clientY);
      const t = e.target as Element | null;
      const h = !!t?.closest?.('a,button,[role="tab"],[role="radio"],select,input,label');
      if (h !== hoverRef.current) { hoverRef.current = h; setHover(h); } // re-render only when it changes
    };
    window.addEventListener('pointermove', mv, { passive: true });
    return () => window.removeEventListener('pointermove', mv);
  }, [reduce, x, y]);
  if (!on) return null;
  return <motion.div aria-hidden style={{ x, y }} className={clsx('cursor-ring hidden lg:block', hover && 'is-hover')} />;
}
