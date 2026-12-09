import { useEffect, useState } from 'react';
import { THEMES, getTheme, onThemeChange, setTheme, type ThemeId } from '../lib/theme';

/**
 * Theme switch for the top header: a two option radio group (Teal Ocean, Arctic Ice) with palette swatches.
 * `compact` hides the text labels visually (they stay for screen readers) for phone headers.
 */
export default function ThemeSwitch({ compact = false, className }: { compact?: boolean; className?: string }) {
  const [t, setT] = useState<ThemeId>(getTheme);
  useEffect(() => onThemeChange(setT), []);
  const pick = (id: ThemeId) => { setTheme(id); setT(id); };
  return (
    <div role="radiogroup" aria-label="Colour theme" className={`px-theme ${compact ? 'compact' : ''} ${className ?? ''}`}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const next = t === 'teal' ? 'arctic' : 'teal';
          pick(next);
          (e.currentTarget.querySelector(`[data-id="${next}"]`) as HTMLButtonElement | null)?.focus();
        }
      }}>
      {THEMES.map((x) => (
        <button key={x.id} type="button" role="radio" data-id={x.id} aria-checked={t === x.id} tabIndex={t === x.id ? 0 : -1}
          title={`${x.label} theme`} onClick={() => pick(x.id)}>
          <span aria-hidden className={`sw sw-${x.id}`} />
          <span className="lbl">{x.label}</span>
        </button>
      ))}
    </div>
  );
}
