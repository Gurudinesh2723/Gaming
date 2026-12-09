/** Stable per match seed for venue picking: replay seed when available, else a hash of the line up. */
import { hashStr } from './venues';

export function matchSeed(source: { participants: readonly { id?: string; name?: string }[]; venue?: string; extra?: Record<string, unknown> } & { replay?: { seed?: number } }): number {
  const rs = source.replay?.seed ?? (source.extra?.seed as number | undefined);
  if (typeof rs === 'number' && Number.isFinite(rs)) return rs >>> 0;
  return hashStr(source.participants.map((p) => p.id ?? p.name ?? '').join('|'));
}
