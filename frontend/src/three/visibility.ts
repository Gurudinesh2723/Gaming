import { useEffect, useState, type RefObject } from 'react';

/** True while the element intersects the viewport (with margin) and the tab is visible. Used to pause canvases. */
export function useInView(ref: RefObject<Element | null>, rootMargin = '120px', once = false) {
  const [inView, setInView] = useState(false);
  const [docVisible, setDocVisible] = useState(() => typeof document === 'undefined' || !document.hidden);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setInView(true); return; }
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setInView(true); if (once) io.disconnect(); }
      else if (!once) setInView(false);
    }, { rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, rootMargin, once]);
  useEffect(() => {
    const on = () => setDocVisible(!document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return inView && docVisible;
}
