/** Slim site-wide bar: admin announcement (dismissible per message) and maintenance notice. Polls /api/site. */
import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { api } from '../lib/api';

interface Site { maintenance: boolean; announcement: { text: string; tone: 'info' | 'success' | 'warning'; id: string | null } | null }
const KEY = 'sax.banner.dismissed';
const readDismissed = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

export default function SiteBanner() {
  const [site, setSite] = useState<Site | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(readDismissed);
  useEffect(() => {
    let alive = true;
    const load = () => api<Site>('/site').then((s) => alive && setSite(s)).catch(() => {});
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  if (!site) return null;
  const a = site.announcement;
  const showA = !!a && a.id !== dismissed;
  if (!site.maintenance && !showA) return null;
  const tone = site.maintenance ? 'warning' : a!.tone;
  const dismiss = () => {
    if (!a?.id) return;
    try { localStorage.setItem(KEY, a.id); } catch { /* private mode */ }
    setDismissed(a.id);
  };
  return (
    <div role="status" className={clsx('relative z-[55] border-b text-[13px]',
      tone === 'warning' ? 'border-gold/30 bg-[#2A2214] text-[#F1D9A6]' : tone === 'success' ? 'border-emerald-400/25 bg-[#10241C] text-emerald-200' : 'border-electric/30 bg-[#101C33] text-[#CFE0FF]')}>
      <div className="mx-auto flex max-w-[1560px] items-center gap-3 px-4 py-2 sm:px-6">
        <span aria-hidden className={clsx('size-1.5 shrink-0 rounded-full', tone === 'warning' ? 'bg-gold' : tone === 'success' ? 'bg-emerald-400' : 'bg-electric')} />
        <p className="min-w-0 flex-1 leading-snug">
          {site.maintenance ? <><strong className="font-semibold">Scheduled maintenance.</strong> New matches are paused for a short while. Matches in progress finish normally.</> : a!.text}
        </p>
        {!site.maintenance && a?.id && (
          <button type="button" onClick={dismiss} aria-label="Dismiss announcement" className="-mr-2 flex size-8 shrink-0 items-center justify-center rounded-full opacity-70 hover:opacity-100">
            <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          </button>
        )}
      </div>
    </div>
  );
}
