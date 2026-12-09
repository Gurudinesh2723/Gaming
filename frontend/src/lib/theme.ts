import { useEffect, useSyncExternalStore } from 'react';

/** Colour theme (Teal Ocean default, Arctic Ice). public/theme-boot.js applies the saved choice before first paint. */
export type ThemeId = 'teal' | 'arctic';
export const THEMES: { id: ThemeId; label: string; ink: string }[] = [
  { id: 'teal', label: 'Teal Ocean', ink: '#03181B' },
  { id: 'arctic', label: 'Arctic Ice', ink: '#04121D' },
];
export const THEME_KEY = 'proxplay.theme';
const EVT = 'proxplay-theme';

export function getTheme(): ThemeId {
  const t = typeof document !== 'undefined' ? document.documentElement.dataset.theme : undefined;
  return t === 'arctic' ? 'arctic' : 'teal';
}

export function setTheme(id: ThemeId) {
  const root = document.documentElement;
  root.dataset.theme = id;
  try { localStorage.setItem(THEME_KEY, id); } catch { /* storage blocked: still applies for this page */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', THEMES.find((x) => x.id === id)!.ink);
  window.dispatchEvent(new CustomEvent(EVT, { detail: id }));
}

export function onThemeChange(fn: (id: ThemeId) => void) {
  const h = (e: Event) => fn((e as CustomEvent<ThemeId>).detail);
  const s = (e: StorageEvent) => { if (e.key === THEME_KEY && (e.newValue === 'teal' || e.newValue === 'arctic')) { document.documentElement.dataset.theme = e.newValue; fn(e.newValue); } };
  window.addEventListener(EVT, h); window.addEventListener('storage', s);
  return () => { window.removeEventListener(EVT, h); window.removeEventListener('storage', s); };
}

/**
 * Dashboard mode (player dashboard and admin console): dark (the brand default) or light. It composes with the colour
 * palette above: Teal Ocean or Arctic Ice, each in dark or light.
 *
 * The choice is stored per browser (localStorage) and shared by every open tab. While a dashboard shell is mounted it sets
 * `data-dash-theme` on <html>; the light palette (theme-light.css) only applies under that attribute, so the website,
 * the game arenas and the match viewer always keep their own look. public/theme-boot.js applies the stored choice before the first
 * paint on dashboard routes, so a light dashboard never flashes dark on load.
 */

export type DashTheme = 'dark' | 'light';
export const DASH_THEME_KEY = 'sax-dash-theme';
const ATTR = 'data-dash-theme';

const read = (): DashTheme => {
  try {
    return localStorage.getItem(DASH_THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
};

let current: DashTheme = typeof window === 'undefined' ? 'dark' : read();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  // another tab changed it: follow
  window.addEventListener('storage', (e) => {
    if (e.key !== DASH_THEME_KEY) return;
    current = read();
    if (document.documentElement.hasAttribute(ATTR)) document.documentElement.setAttribute(ATTR, current);
    emit();
  });
}

export function setDashTheme(t: DashTheme) {
  current = t;
  try { localStorage.setItem(DASH_THEME_KEY, t); } catch { /* private mode: still switches for this visit */ }
  if (document.documentElement.hasAttribute(ATTR)) document.documentElement.setAttribute(ATTR, t);
  emit();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The current dashboard theme and a setter. Re-renders on change from any component or tab. */
export function useDashTheme(): [DashTheme, (t: DashTheme) => void] {
  const t = useSyncExternalStore(subscribe, () => current, () => 'dark' as DashTheme);
  return [t, setDashTheme];
}

/** Call once in a dashboard shell: applies the theme to <html> while the shell is mounted, removes it on leave. */
export function useApplyDashTheme() {
  const [t] = useDashTheme();
  useEffect(() => {
    const el = document.documentElement;
    el.setAttribute(ATTR, t);
    return () => el.removeAttribute(ATTR);
  }, [t]);
  return t;
}
