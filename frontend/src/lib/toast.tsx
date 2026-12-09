/** Minimal toast system: `toast('Saved')`, `toast.error('…')`. Rendered once by <Toaster/> in main.tsx. */
import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import clsx from 'clsx';

type Tone = 'ok' | 'error' | 'info';
interface T { id: number; text: string; tone: Tone }
let items: T[] = [];
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

function push(text: string, tone: Tone = 'ok', ms = 3800) {
  const id = ++seq;
  items = [...items.slice(-3), { id, text, tone }];
  emit();
  setTimeout(() => { items = items.filter((t) => t.id !== id); emit(); }, ms);
}
export const toast = Object.assign((text: string) => push(text, 'ok'), {
  error: (text: string) => push(text, 'error', 6000),
  info: (text: string) => push(text, 'info'),
});

export function Toaster() {
  const [, tick] = useState(0);
  const reduce = useReducedMotion();
  useEffect(() => { const f = () => tick((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return (
    <div aria-live="polite" role="status" className="pointer-events-none fixed inset-x-0 bottom-[84px] z-[150] flex flex-col items-center gap-2 px-4 lg:bottom-6 lg:items-end lg:pr-6">
      <AnimatePresence initial={false}>
        {items.map((t) => (
          <motion.div key={t.id} layout={!reduce} initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}
            className={clsx('pointer-events-auto flex max-w-[420px] items-start gap-3 rounded-[3px] border bg-graphite/95 px-4 py-3 text-[14px] text-premium shadow-[0_20px_50px_-20px_rgba(0,0,0,0.9)] backdrop-blur-xl',
              t.tone === 'error' ? 'border-molten/50' : t.tone === 'info' ? 'border-electric/40' : 'border-emerald-400/40')}>
            <span aria-hidden className={clsx('mt-1.5 size-2 shrink-0 rotate-45', t.tone === 'error' ? 'bg-molten' : t.tone === 'info' ? 'bg-electric' : 'bg-emerald-400')} />
            <span>{t.text}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
