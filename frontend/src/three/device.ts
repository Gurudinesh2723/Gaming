/** Device / media-query hooks (no three.js imports — safe for light modules). */
import { useEffect, useState } from 'react';

export function useMediaQuery(q: string) {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

export function useDeviceProfile() {
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const coarse = useMediaQuery('(pointer: coarse)');
  const narrow = useMediaQuery('(max-width: 767px)');
  const mobile = coarse || narrow;
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : null;
  const lowCores = !!nav && (nav.hardwareConcurrency ?? 8) <= 4;
  const lowMem = !!nav && (nav.deviceMemory ?? 8) <= 4;
  // DPR caps: 1.5 desktop, 1.25 mobile — beyond that fill-rate cost explodes for no visible gain on these scenes
  return { reducedMotion, mobile, lowEnd: mobile || lowCores || lowMem, maxDpr: mobile ? 1.25 : 1.5 };
}
