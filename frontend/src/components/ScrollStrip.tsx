/**
 * ScrollStrip — the one pattern for every horizontally-scrolling strip (sub-navs, tabs, filter chips).
 *
 * - Edge fade masks appear only on the side(s) that can actually scroll, so an item is never "accidentally"
 *   clipped: a cut item always sits under a fade that reads as "there's more this way".
 * - A small chevron "more" affordance sits in the trailing (and leading) fade; tapping it pages the strip.
 * - The active item ([aria-current=page] / [aria-selected=true] / [aria-checked=true]) is centred on mount
 *   and whenever `activeKey` changes.
 * - Proximity scroll-snap + momentum scrolling + no scrollbar; `bleed` lets the strip run to the screen edge on phones.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';

const ACTIVE_SEL = '[aria-current="page"],[aria-selected="true"],[aria-checked="true"],[aria-pressed="true"]';

export function ScrollStrip({ children, className, scrollerClassName, activeKey, bleed, snap = true, chevrons = true, label }: {
  children: ReactNode;
  /** classes on the outer (unmasked) wrapper — borders/margins go here */
  className?: string;
  /** classes on the scrolling element (flex layout, gaps, padding) */
  scrollerClassName?: string;
  /** change this when the active item changes to re-centre it */
  activeKey?: unknown;
  /** run edge-to-edge below `sm` (pass the container's horizontal padding, e.g. 'px-4' / 'px-5') */
  bleed?: 'px-4' | 'px-5';
  /** proximity snapping to items (off for tables) */
  snap?: boolean;
  /** show the tappable chevron affordance in the fades */
  chevrons?: boolean;
  /** makes the scroller a focusable, labelled region (keyboard scrolling for tables) */
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  const measure = useCallback(() => {
    const el = ref.current; if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const start = el.scrollLeft > 8;
    const end = max - el.scrollLeft > 8;
    setEdges((e) => (e.start === start && e.end === end ? e : { start, end }));
  }, []);

  useEffect(() => {
    const el = ref.current; if (!el) return;
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const c of Array.from(el.children)) ro.observe(c);
    return () => { el.removeEventListener('scroll', measure); ro.disconnect(); };
  }, [measure]);

  // centre the active item (instant on first paint, smooth afterwards)
  const first = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const act = el.querySelector<HTMLElement>(ACTIVE_SEL);
    if (act && el.scrollWidth > el.clientWidth) {
      const er = el.getBoundingClientRect(); const ar = act.getBoundingClientRect();
      const left = el.scrollLeft + (ar.left - er.left) - (er.width - ar.width) / 2;
      el.scrollTo({ left: Math.max(0, left), behavior: first.current ? 'auto' : 'smooth' });
    }
    first.current = false;
    measure();
  }, [activeKey, measure]);

  const page = (dir: 1 | -1) => {
    const el = ref.current; if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.7, behavior: 'smooth' });
  };

  return (
    <div className={clsx('relative min-w-0 max-w-full', bleed === 'px-4' && '-mx-4 sm:mx-0', bleed === 'px-5' && '-mx-5 sm:mx-0', className)}>
      <div ref={ref} data-fade-start={edges.start || undefined} data-fade-end={edges.end || undefined}
        {...(label ? { role: 'region', 'aria-label': label, tabIndex: 0 } : {})}
        className={clsx('vx-strip', !snap && 'vx-strip--free', bleed === 'px-4' && 'px-4 sm:px-0 scroll-px-4 sm:scroll-px-0', bleed === 'px-5' && 'px-5 sm:px-0 scroll-px-5 sm:scroll-px-0', scrollerClassName)}>
        {children}
      </div>
      {chevrons && (['start', 'end'] as const).map((side) => (
        <button key={side} type="button" tabIndex={-1} aria-hidden onClick={() => page(side === 'end' ? 1 : -1)}
          className={clsx('vx-strip-more', side === 'start' ? 'left-0 justify-start' : 'right-0 justify-end',
            edges[side] ? 'opacity-100' : 'pointer-events-none opacity-0')}>
          <svg viewBox="0 0 8 12" className={clsx('h-3 w-2', side === 'start' && 'rotate-180')} fill="none">
            <path d="M1.5 1l5 5-5 5" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </button>
      ))}
    </div>
  );
}
