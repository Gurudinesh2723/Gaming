import { useEffect, useState } from 'react';

/** Phone-sized match HUD (portrait phones or short landscape phones): compact rosters, single-row controls. */
const Q = '(max-width: 639px), (max-height: 500px)';
export function useSmallHud(): boolean {
  const [small, setSmall] = useState(() => typeof window !== 'undefined' && window.matchMedia(Q).matches);
  useEffect(() => {
    const m = window.matchMedia(Q);
    const on = () => setSmall(m.matches);
    on(); m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return small;
}
