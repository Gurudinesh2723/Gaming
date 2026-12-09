/**
 * Small, safe Markdown renderer (no HTML passthrough, renders React nodes only) for skill.md and game rules.
 * Supports: ATX headings (with slug ids for a TOC), fenced code (copy button), paragraphs, ordered/unordered lists
 * (one nesting level), tables, blockquotes, horizontal rules, inline code, bold, italics and links.
 */
import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { CodeBlock } from './kit';

export interface TocItem { id: string; text: string; level: number }

export const slugify = (s: string) => s.toLowerCase().replace(/[`*_~]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'section';

type Block =
  | { t: 'h'; level: number; text: string; id: string }
  | { t: 'code'; lang: string; code: string }
  | { t: 'p'; text: string }
  | { t: 'list'; ordered: boolean; items: { text: string; sub: string[] }[] }
  | { t: 'table'; head: string[]; rows: string[][]; align: ('left' | 'right' | 'center')[] }
  | { t: 'quote'; text: string }
  | { t: 'hr' };

/** Split simple front matter (---\nkey: value\n---) from the body. */
export function frontMatter(src: string): { meta: Record<string, string>; body: string } {
  const norm = src.replace(/\r\n?/g, '\n');
  const m = norm.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { meta: {}, body: norm };
  const meta: Record<string, string> = {};
  for (const l of m[1].split('\n')) { const i = l.indexOf(':'); if (i > 0) meta[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  return { meta, body: norm.slice(m[0].length) };
}

export function parseMarkdown(src: string): { blocks: Block[]; toc: TocItem[] } {
  const lines = frontMatter(src).body.split('\n');
  const blocks: Block[] = [];
  const toc: TocItem[] = [];
  const used = new Map<string, number>();
  let i = 0;
  const isTableSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const cells = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+-]*)/);
    if (fence) {
      const close = fence[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(close)) { body.push(lines[i]); i++; }
      i++;
      blocks.push({ t: 'code', lang: fence[2] || '', code: body.join('\n') });
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) {
      const text = h[2];
      let id = slugify(text);
      const n = used.get(id) ?? 0; used.set(id, n + 1); if (n) id = `${id}-${n}`;
      blocks.push({ t: 'h', level: h[1].length, text, id });
      if (h[1].length <= 3) toc.push({ id, text: text.replace(/[`*_]/g, ''), level: h[1].length });
      i++; continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { blocks.push({ t: 'hr' }); i++; continue; }
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left')) as ('left' | 'right' | 'center')[];
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(cells(lines[i])); i++; }
      blocks.push({ t: 'table', head, rows, align });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { body.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      blocks.push({ t: 'quote', text: body.join(' ') });
      continue;
    }
    const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (li && li[1].length < 2) {
      const ordered = /\d/.test(li[2]);
      const items: { text: string; sub: string[] }[] = [];
      while (i < lines.length) {
        const l = lines[i];
        const m = l.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (m && m[1].length < 2) { items.push({ text: m[3], sub: [] }); i++; continue; }
        if (m && m[1].length >= 2 && items.length) { items[items.length - 1].sub.push(m[3]); i++; continue; }
        if (l.trim() && /^\s{2,}\S/.test(l) && items.length) { items[items.length - 1].text += ' ' + l.trim(); i++; continue; }
        break;
      }
      blocks.push({ t: 'list', ordered, items });
      continue;
    }
    const body: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*```|\s*~~~|\s*>|\s*([-*+]|\d+[.)])\s)/.test(lines[i]) && !(lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))) {
      body.push(lines[i].trim()); i++;
    }
    blocks.push({ t: 'p', text: body.join(' ') });
  }
  return { blocks, toc };
}

/** Inline: `code`, **bold**, *em* / _em_, [text](url), bare https:// links. */
export function inline(text: string, keyBase = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`+)([\s\S]*?)\1|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|(?<![\w])_([^_\s][^_]*)_(?![\w])|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s)<]+)/g;
  let last = 0; let m: RegExpExecArray | null; let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyBase}-${k++}`;
    if (m[1]) out.push(<code key={key} className="rounded-[2px] border border-line bg-graphite px-1.5 py-[1px] font-mono text-[0.86em] text-premium">{m[2]}</code>);
    else if (m[3] || m[4]) out.push(<strong key={key} className="font-semibold text-premium">{inline(m[3] ?? m[4], key)}</strong>);
    else if (m[5] || m[6]) out.push(<em key={key}>{inline(m[5] ?? m[6], key)}</em>);
    else if (m[7]) out.push(<MdLink key={key} href={m[8]}>{inline(m[7], key)}</MdLink>);
    else if (m[9]) out.push(<MdLink key={key} href={m[9]}>{m[9]}</MdLink>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function MdLink({ href, children }: { href: string; children: ReactNode }) {
  const cls = 'text-electric underline decoration-electric/40 underline-offset-4 hover:decoration-electric';
  if (/^javascript:/i.test(href)) return <>{children}</>;
  if (href.startsWith('#')) return <a href={href} className={cls}>{children}</a>;
  try {
    const u = new URL(href, window.location.origin);
    if (u.origin === window.location.origin && !u.pathname.startsWith('/api') && !u.pathname.endsWith('.md')) return <Link to={u.pathname + u.search + u.hash} className={cls}>{children}</Link>;
  } catch { /* fallthrough */ }
  return <a href={href} target="_blank" rel="noreferrer noopener" className={cls}>{children}</a>;
}

export function Markdown({ source, className, blocks: pre }: { source?: string; className?: string; blocks?: Block[] }) {
  const blocks = pre ?? parseMarkdown(source ?? '').blocks;
  return (
    <div className={clsx('md text-[15px] leading-[1.75] text-titanium', className)}>
      {blocks.map((b, i) => {
        const k = `b${i}`;
        switch (b.t) {
          case 'h': {
            const cls = b.level === 1 ? 'mt-2 mb-6 display-md text-premium' : b.level === 2 ? 'mt-14 mb-4 border-t border-line pt-8 font-display text-[30px] font-extrabold leading-none text-premium'
              : b.level === 3 ? 'mt-9 mb-3 text-[18px] font-semibold text-premium' : 'mt-6 mb-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-titanium';
            const H = (`h${Math.min(6, b.level)}`) as 'h2';
            return <H key={k} id={b.id} className={clsx('scroll-mt-28', cls)}>{inline(b.text, k)}</H>;
          }
          case 'code': return <CodeBlock key={k} code={b.code} lang={b.lang || 'text'} className="my-5" />;
          case 'p': return <p key={k} className="my-4">{inline(b.text, k)}</p>;
          case 'hr': return <hr key={k} className="my-10 border-line" />;
          case 'quote': return <blockquote key={k} className="my-5 border-l-2 border-electric bg-electric/[0.05] px-4 py-3 text-[14px] text-titanium">{inline(b.text, k)}</blockquote>;
          case 'list': {
            const L = b.ordered ? 'ol' : 'ul';
            return (
              <L key={k} className={clsx('my-4 space-y-1.5 pl-6', b.ordered ? 'list-decimal marker:font-num marker:text-muted' : 'list-[square] marker:text-electric')}>
                {b.items.map((it, j) => (
                  <li key={j} className="pl-1">
                    {inline(it.text, `${k}-${j}`)}
                    {it.sub.length > 0 && <ul className="mt-1.5 list-[circle] space-y-1 pl-5 marker:text-muted">{it.sub.map((s, n) => <li key={n}>{inline(s, `${k}-${j}-${n}`)}</li>)}</ul>}
                  </li>
                ))}
              </L>
            );
          }
          case 'table':
            return (
              <div key={k} className="my-6 overflow-x-auto rounded-[3px] border border-line [scrollbar-width:thin]">
                <table className="w-full border-collapse text-left text-[13.5px]">
                  <thead><tr className="border-b border-titanium/20 bg-graphite/60">{b.head.map((h, j) => <th key={j} className="whitespace-nowrap px-3 py-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-titanium" style={{ textAlign: b.align[j] }}>{inline(h, `${k}h${j}`)}</th>)}</tr></thead>
                  <tbody>{b.rows.map((r, ri) => <tr key={ri} className="border-b border-line last:border-0">{r.map((c, ci) => <td key={ci} className="px-3 py-2.5 align-top" style={{ textAlign: b.align[ci] }}>{inline(c, `${k}r${ri}c${ci}`)}</td>)}</tr>)}</tbody>
                </table>
              </div>
            );
          default: return <Fragment key={k} />;
        }
      })}
    </div>
  );
}
