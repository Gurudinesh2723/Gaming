import { useEffect, useRef, useState } from 'react';
import { BRAND } from '../brand';
import { setIntroActive } from '../lib/introGate';
import MascotReveal from './brand/MascotReveal';

/**
 * First visit brand reveal ("Crown Reveal", components/brand/MascotReveal): about 3.3s of CSS on the theme ink. The
 * mascot rises out of a blur, a light sweep and lens streak cross it, the wordmark wipes in, the subtitle settles.
 * Click, Esc, Enter, Space or Skip jumps to the final frame and lifts. Reduced motion: the final frame, then a fade.
 * Shown once per browser session and never on live/replay/render routes. Never touches body overflow.
 */
const KEY = 'sax.intro.v1';
const LIFT = 600;
const REDUCED_HOLD = 900;
const HOLD = 2700;

export default function BrandIntro() {
  const [show, setShow] = useState(() => {
    try {
      if (sessionStorage.getItem(KEY)) return false;
    } catch { /* storage blocked: still show once */ }
    const on = !/^\/(arena\/(live|replay)|render)\b/.test(window.location.pathname);
    // 3D canvases wait until the overlay lifts (lib/introGate, three/Stage)
    setIntroActive(on);
    return on;
  });
  const [leaving, setLeaving] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [done, setDone] = useState(false);
  const reduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => { if (!show || leaving) setIntroActive(false); }, [show, leaving]);

  useEffect(() => {
    if (!show) return;
    try { sessionStorage.setItem(KEY, '1'); } catch { /* ignore */ }
    const hold = reduced ? REDUCED_HOLD : HOLD;
    const t1 = window.setTimeout(() => setLeaving(true), hold);
    const t2 = window.setTimeout(() => setShow(false), hold + LIFT);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); skip(); }
    };
    // block scrolling the page underneath without touching body overflow (no scrollbar jump afterwards)
    const stop = (e: Event) => e.preventDefault();
    const el = rootRef.current;
    el?.addEventListener('wheel', stop, { passive: false });
    el?.addEventListener('touchmove', stop, { passive: false });
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t1); clearTimeout(t2);
      window.removeEventListener('keydown', onKey);
      el?.removeEventListener('wheel', stop);
      el?.removeEventListener('touchmove', stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show]);

  function skip() {
    if (leaving) return;
    setDone(true);
    setLeaving(true);
    window.setTimeout(() => setShow(false), LIFT);
  }

  if (!show) return null;

  return (
    <div
      ref={rootRef}
      className={`sxi ${leaving ? 'sxi-leave' : ''}`}
      role="dialog"
      aria-label={`${BRAND.name} intro`}
      onClick={skip}
    >
      <style>{CSS}</style>
      <MascotReveal done={done || reduced} />
      <span className="sxi-sr">{BRAND.name}. {BRAND.subtitle}</span>
      <button type="button" className="sxi-skip" onClick={(e) => { e.stopPropagation(); skip(); }}>Skip</button>
    </div>
  );
}

const CSS = `
.sxi{position:fixed;inset:0;z-index:200;background:var(--px-ink);overflow:hidden;cursor:pointer;overscroll-behavior:contain;touch-action:none;transition:opacity ${LIFT}ms ease,transform ${LIFT}ms cubic-bezier(.4,0,.2,1)}
.sxi-leave{opacity:0;transform:translateY(-2vh);pointer-events:none}
.sxi-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.sxi-skip{position:absolute;z-index:2;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));font:500 11px/1 Geist,Inter,sans-serif;letter-spacing:.24em;text-transform:uppercase;color:var(--px-text-2);padding:10px 14px 10px 16px;border:1px solid rgb(var(--px-acc-rgb) / .3);border-radius:999px;background:rgb(var(--px-ink-rgb) / .62);cursor:pointer;opacity:0;animation:sxi-fade .4s ease .3s both}
.sxi-skip:hover,.sxi-skip:focus-visible{color:var(--px-text);border-color:rgb(var(--px-acc-rgb) / .7);outline:none}
@keyframes sxi-fade{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion: reduce){.sxi-skip{animation:none;opacity:1}}
`;
