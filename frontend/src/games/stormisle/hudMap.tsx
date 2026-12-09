/** Storm Isle HUD mini map: islands (collapsed ones fade), bridges, the storm, the safe and next circles, supply drops, the vault, the bounty and every agent. */
import { memo, type ReactElement } from 'react';
import type { BoardInfo } from './boards';
import { SB, SF, ST, sBoard, sField } from './frames';
import type { BoardTrack } from './track';

const ISLE = { 'sky-archipelago': '#4f8f44', 'desert-mesa': '#c98a4c', 'frozen-citadel': '#c8d8ea' } as const;

export const MiniMap = memo(function MiniMap({ info, b, T, f, n, colors, follow, size, t, hex }: {
  slow: number; info: BoardInfo; b: number; T: BoardTrack | undefined; f: number[]; n: number; colors: string[]; follow: number | null; size: number; t: number; hex: string;
}) {
  const R = info.map.R * 1.08;
  const zx = sBoard(f, n, b, SB.ZoneX), zz = sBoard(f, n, b, SB.ZoneZ), zr = sBoard(f, n, b, SB.ZoneR);
  const nx = sBoard(f, n, b, SB.NextX), nz = sBoard(f, n, b, SB.NextZ), nr = sBoard(f, n, b, SB.NextR);
  const bounty = sBoard(f, n, b, SB.Bounty);
  const dots: ReactElement[] = [];
  for (let s = 0; s < n; s++) {
    if (sField(f, s, SF.Board) !== b) continue;
    const st = sField(f, s, SF.State);
    if (st === ST.Out || st === ST.Airship) continue;
    const x = sField(f, s, SF.X), z = sField(f, s, SF.Z);
    const me = follow === s;
    dots.push(<circle key={s} cx={x} cy={z} r={me ? R * 0.03 : st === ST.Down ? R * 0.012 : R * 0.018} fill={st === ST.Down ? '#ff4d6d' : colors[s]} stroke={me ? '#fff' : '#05070b'} strokeWidth={me ? R * 0.01 : R * 0.005} opacity={st === ST.Down ? 0.6 : 1} />);
  }
  const isleCol = ISLE[info.kind] ?? '#5a7a5a';
  const air = sBoard(f, n, b, SB.Airship);
  const a = info.airship;
  return (
    <svg viewBox={`${-R} ${-R} ${2 * R} ${2 * R}`} width={size} height={size} className="block">
      <rect x={-R} y={-R} width={2 * R} height={2 * R} fill="#0a1220" />
      <Terrain info={info} T={T} R={R} col={isleCol} k={(T?.collapsed.size ?? 0) * 1000 + (T?.warned.size ?? 0)} />
      {zr > 0 && <path fillRule="evenodd" fill="#7a4dff" opacity={0.34} d={`M${-R} ${-R}H${R}V${R}H${-R}Z M${zx + zr} ${zz}A${zr} ${zr} 0 1 0 ${zx - zr} ${zz}A${zr} ${zr} 0 1 0 ${zx + zr} ${zz}Z`} />}
      {zr > 0 && <circle cx={zx} cy={zz} r={zr} fill="none" stroke="#7fd4ff" strokeWidth={R * 0.012} />}
      {nr > 0 && Math.abs(nr - zr) > 1 && <circle cx={nx} cy={nz} r={nr} fill="none" stroke="#ffffff" strokeWidth={R * 0.008} strokeDasharray={`${R * 0.03} ${R * 0.02}`} />}
      {air >= 0 && air <= 1 && <line x1={a.from[0]} y1={a.from[1]} x2={a.to[0]} y2={a.to[1]} stroke="#FFB23F" strokeWidth={R * 0.008} strokeDasharray={`${R * 0.04} ${R * 0.03}`} opacity={0.8} />}
      {air >= 0 && air <= 1 && <circle cx={a.from[0] + (a.to[0] - a.from[0]) * air} cy={a.from[1] + (a.to[1] - a.from[1]) * air} r={R * 0.035} fill="#FFB23F" />}
      {T && [...T.supplyAnnounced.entries()].filter(([id]) => !T.opened.has(id)).map(([id, s]) => (
        <g key={`s${id}`}><rect x={s.x - R * 0.03} y={s.z - R * 0.03} width={R * 0.06} height={R * 0.06} fill="#FFB23F" stroke="#05070b" strokeWidth={R * 0.006} transform={`rotate(45 ${s.x} ${s.z})`} />
          {s.land > t && <circle cx={s.x} cy={s.z} r={R * 0.06} fill="none" stroke="#FFB23F" strokeWidth={R * 0.006} />}</g>
      ))}
      {T?.vault != null && !T.opened.has(info.vault.id) && <circle cx={info.map.vault.x} cy={info.map.vault.z} r={R * 0.035} fill="none" stroke="#FFD36A" strokeWidth={R * 0.012} />}
      {dots}
      {bounty >= 0 && sField(f, bounty, SF.Board) === b && <circle cx={sField(f, bounty, SF.X)} cy={sField(f, bounty, SF.Z)} r={R * 0.05} fill="none" stroke="#FFB23F" strokeWidth={R * 0.012} />}
      <rect x={-R} y={-R} width={2 * R} height={2 * R} fill="none" stroke={hex} strokeWidth={R * 0.02} />
    </svg>
  );
}, (a, z) => a.slow === z.slow && a.follow === z.follow && a.size === z.size && a.b === z.b && a.info === z.info);

/** islands and bridges: re rendered only when an island is warned or collapses */
const Terrain = memo(function Terrain({ info, T, R, col }: { info: BoardInfo; T: BoardTrack | undefined; R: number; col: string; k: number }) {
  return (
    <g>
      {info.map.bridges.map((br) => {
        const gone = T?.collapsed.has(br.a) || T?.collapsed.has(br.b);
        return !gone && <line key={`b${br.id}`} x1={br.ax} y1={br.az} x2={br.bx} y2={br.bz} stroke="#a08868" strokeWidth={R * 0.012} />;
      })}
      {info.map.islands.map((i) => {
        const gone = T?.collapsed.has(i.id);
        const warn = !gone && T?.warned.has(i.id);
        return <circle key={i.id} cx={i.x} cy={i.z} r={i.r} fill={gone ? 'none' : col} stroke={warn ? '#ff3b4a' : gone ? '#3a4458' : '#0c1424'} strokeWidth={warn ? R * 0.014 : R * 0.006} strokeDasharray={gone ? `${R * 0.02} ${R * 0.02}` : undefined} opacity={gone ? 0.5 : i.role === 'core' ? 1 : 0.85} />;
      })}
    </g>
  );
});
