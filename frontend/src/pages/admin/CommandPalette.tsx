/** Ctrl/Cmd+K: jump to any section, or find a user or an agent by name, email or id. */
import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { useDebounced } from './adminKit';
import type { Go } from './AdminDashboard';

export interface PaletteItem { key: string; label: string; hint?: string; group: string; run: () => void; kbd?: string }

export default function CommandPalette({ open, onClose, base, go }: { open: boolean; onClose: () => void; base: PaletteItem[]; go: Go }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 220);
  const [found, setFound] = useState<PaletteItem[]>([]);
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (open) { setQ(''); setFound([]); setI(0); setTimeout(() => input.current?.focus(), 10); } }, [open]);
  useEffect(() => {
    let alive = true;
    if (!open || dq.length < 2) { setFound([]); return; }
    Promise.allSettled([api<any>(`/admin/users?show=all&limit=5&search=${encodeURIComponent(dq)}`), api<any>(`/admin/agents?limit=5&q=${encodeURIComponent(dq)}`)]).then(([u, a]) => {
      if (!alive) return;
      const users = u.status === 'fulfilled' ? (u.value.users ?? []) : [];
      const agents = a.status === 'fulfilled' ? (a.value.agents ?? []) : [];
      setFound([
        ...users.map((x: any): PaletteItem => ({ key: `u${x.id}`, group: 'Players', label: x.displayName, hint: x.email, run: () => go('agents', { user: String(x.id) }) })),
        ...agents.map((x: any): PaletteItem => ({ key: `a${x.id}`, group: 'Agents', label: x.name, hint: `#${x.id}${x.ownerName ? ` · ${x.ownerName}` : ''}`, run: () => go('agents', { agent: String(x.id) }) })),
      ]);
    });
    return () => { alive = false; };
  }, [dq, open, go]);

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const local = needle ? base.filter((b) => `${b.label} ${b.hint ?? ''} ${b.group}`.toLowerCase().includes(needle)) : base;
    return [...local, ...found];
  }, [q, base, found]);
  useEffect(() => setI(0), [q, found.length]);

  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowDown') { e.preventDefault(); setI((n) => Math.min(items.length - 1, n + 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setI((n) => Math.max(0, n - 1)); }
      else if (e.key === 'Enter' && items[i]) { e.preventDefault(); items[i].run(); onClose(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, items, i, onClose]);

  if (!open) return null;
  let last = '';
  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center px-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Command palette">
      <button type="button" aria-label="Close" className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="adm-fade-in relative w-full max-w-[640px] overflow-hidden rounded-[18px] border border-white/10 bg-[#0D1118]/95 shadow-[0_40px_120px_-20px_rgba(0,0,0,0.95),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl">
        <div className="flex items-center gap-3 border-b border-line px-4">
          <svg aria-hidden viewBox="0 0 20 20" className="size-4 text-muted"><circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="m13.5 13.5 3.5 3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Jump to a section, or find a user or agent" aria-label="Search the console"
            className="h-14 flex-1 bg-transparent text-[15px] text-premium outline-none placeholder:text-muted focus:outline-none focus-visible:!outline-none" />
          <kbd className="rounded-[3px] border border-line px-1.5 py-0.5 text-[10px] text-muted">Esc</kbd>
        </div>
        <ul className="max-h-[52vh] overflow-y-auto p-2">
          {items.length === 0 && <li className="px-3 py-8 text-center text-[13px] text-muted">{dq.length >= 2 ? 'Nothing found' : 'Type at least 2 characters to search people'}</li>}
          {items.map((it, n) => {
            const head = it.group !== last ? ((last = it.group), true) : false;
            return (
              <li key={it.key}>
                {head && <div className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">{it.group}</div>}
                <button type="button" onMouseMove={() => setI(n)} onClick={() => { it.run(); onClose(); }}
                  className={clsx('flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left text-[13.5px] transition-colors', n === i ? 'bg-molten/[0.12] text-premium shadow-[inset_0_0_0_1px_rgb(var(--px-acc-rgb)_/_0.3)]' : 'text-titanium')}>
                  <span className="min-w-0 flex-1 truncate">{it.label}</span>
                  {it.hint && <span className="hidden max-w-[50%] shrink truncate text-[12px] text-muted sm:inline">{it.hint}</span>}
                  {it.kbd && <kbd className="hidden shrink-0 rounded-[5px] border border-white/10 bg-white/[0.04] px-1.5 py-px font-sans text-[10.5px] text-muted sm:inline">G {it.kbd.toUpperCase()}</kbd>}
                  {n === i && <span aria-hidden className="text-[11px] text-[var(--px-acc-hi)]">↵</span>}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/[0.06] px-4 py-2.5 text-[11px] text-muted">
          <span><kbd className="font-sans text-titanium">↑ ↓</kbd> move</span><span><kbd className="font-sans text-titanium">Enter</kbd> open</span>
          <span><kbd className="font-sans text-titanium">G</kbd> then a letter jumps to a section</span><span className="ml-auto"><kbd className="font-sans text-titanium">Ctrl K</kbd> or <kbd className="font-sans text-titanium">?</kbd> opens this</span>
        </div>
      </div>
    </div>
  );
}
