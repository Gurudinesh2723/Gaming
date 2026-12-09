/** Formatting helpers (shared). All inputs are defensive: API fields may be ISO strings, epoch ms, or null. */

function toDate(v: string | number | Date | null | undefined): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "14 Dec 2026" */
export function formatDate(v: string | number | Date | null | undefined, fallback = 'TBA'): string {
  const d = toDate(v);
  if (!d) return fallback;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** "14 Dec 2026, 10:30" */
export function formatDateTime(v: string | number | Date | null | undefined, fallback = 'TBA'): string {
  const d = toDate(v);
  if (!d) return fallback;
  return `${formatDate(d)}, ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

/** "10:30" */
export function formatTime(v: string | number | Date | null | undefined, fallback = '--:--'): string {
  const d = toDate(v);
  if (!d) return fallback;
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

/** Split date parts for editorial date blocks: { day: '14', month: 'DEC', year: '2026', weekday: 'SAT' } */
export function dateParts(v: string | number | Date | null | undefined) {
  const d = toDate(v);
  if (!d) return { day: '--', month: 'TBA', year: '', weekday: '' };
  return {
    day: String(d.getDate()).padStart(2, '0'),
    month: d.toLocaleDateString('en-IN', { month: 'short' }).toUpperCase(),
    year: String(d.getFullYear()),
    weekday: d.toLocaleDateString('en-IN', { weekday: 'short' }).toUpperCase(),
  };
}

/** "3 min ago" / "in 2 days" */
export function formatRelative(v: string | number | Date | null | undefined): string {
  const d = toDate(v);
  if (!d) return '';
  const diff = d.getTime() - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86400000], ['hour', 3600000], ['minute', 60000], ['second', 1000],
  ];
  for (const [u, ms] of units) if (abs >= ms || u === 'second') return rtf.format(Math.round(diff / ms), u);
  return '';
}

/** Seconds → "1:05" */
export function formatDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '--';
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function formatNumber(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'N/A';
  return n.toLocaleString('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function formatPercent(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'N/A';
  const v = n <= 1 && n >= 0 ? n * 100 : n;
  return `${v.toFixed(digits)}%`;
}

/** Ordinal "1st" "2nd" */
export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** Two-digit rank "01" */
export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export const FORMAT_LABELS: Record<string, string> = {
  '1v1': '1v1 Duel', '2v2': '2 v 2 Team', '4v4': '4 v 4 Team', '5v5': '5 v 5 Team',
  ffa2: 'Free-for-all · 2', ffa4: 'Free-for-all · 4', ffa5: 'Free-for-all · 5',
};
export function formatLabel(f: string | null | undefined): string {
  if (!f) return 'N/A';
  return FORMAT_LABELS[f] ?? f.replace(/[-_]/g, ' ');
}
