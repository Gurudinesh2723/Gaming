/**
 * Agent avatar presets: ten original animated SVG emblems. Every artwork is drawn on a 100 x 100 canvas, clipped round by
 * the AgentAvatar component. Motion uses SMIL and is only rendered when the viewer has not asked for reduced motion.
 */
import { useEffect, useState, type ReactNode } from 'react';

export const AVATAR_IDS = ['nova', 'volt', 'ember', 'glacier', 'venom', 'aurora', 'onyx', 'solar', 'nebula', 'tide'] as const;
export type AvatarId = (typeof AVATAR_IDS)[number];

export interface AvatarMeta { id: AvatarId; name: string; tagline: string; palette: [string, string, string] }

export const AVATARS: AvatarMeta[] = [
  { id: 'nova', name: 'Nova', tagline: 'Radiant core', palette: ['#FFD27A', '#FF8A3D', '#0E1230'] },
  { id: 'volt', name: 'Volt', tagline: 'Live current', palette: ['#F6FF5C', '#27E1FF', '#07131C'] },
  { id: 'ember', name: 'Ember', tagline: 'Living flame', palette: ['#FFB347', '#FF3B1F', '#1A0806'] },
  { id: 'glacier', name: 'Glacier', tagline: 'Cold scanner', palette: ['#BFF4FF', '#3FA9FF', '#071423'] },
  { id: 'venom', name: 'Venom', tagline: 'Toxic precision', palette: ['#B8FF3C', '#12C96A', '#06140B'] },
  { id: 'aurora', name: 'Aurora', tagline: 'Flowing light', palette: ['#4DF0C8', '#B26BFF', '#0A1020'] },
  { id: 'onyx', name: 'Onyx', tagline: 'Silent watcher', palette: ['#FF3D55', '#8892A6', '#0A0B10'] },
  { id: 'solar', name: 'Solar', tagline: 'Golden eclipse', palette: ['#FFE08A', '#FFA21A', '#1A1203'] },
  { id: 'nebula', name: 'Nebula', tagline: 'Drifting galaxy', palette: ['#E58BFF', '#6A5CFF', '#0B0820'] },
  { id: 'tide', name: 'Tide', tagline: 'Deep current', palette: ['#6FF3FF', '#1F6BFF', '#04101F'] },
];

export function isAvatarId(v: unknown): v is AvatarId { return typeof v === 'string' && (AVATAR_IDS as readonly string[]).includes(v); }

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** The avatar to show: the chosen id when valid, otherwise a stable pick derived from the agent name. */
export function avatarFor(name: string, id?: string | null): AvatarMeta {
  if (isAvatarId(id)) return AVATARS.find((a) => a.id === id)!;
  return AVATARS[hash(name || 'agent') % AVATARS.length];
}

export function usePrefersReducedMotion(): boolean {
  const [r, setR] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const m = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!m) return;
    const on = () => setR(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return r;
}

/* ---------------------------------------------------------------- artwork */
interface Art { u: string; m: boolean; p: [string, string, string] }

const Spin = ({ m, dur, from = 0, cx = 50, cy = 50 }: { m: boolean; dur: number; from?: number; cx?: number; cy?: number }) =>
  m ? <animateTransform attributeName="transform" type="rotate" from={`${from} ${cx} ${cy}`} to={`${from + 360} ${cx} ${cy}`} dur={`${dur}s`} repeatCount="indefinite" /> : null;
const Pulse = ({ m, attr, values, dur, begin = '0s' }: { m: boolean; attr: string; values: string; dur: number; begin?: string }) =>
  m ? <animate attributeName={attr} values={values} dur={`${dur}s`} begin={begin} repeatCount="indefinite" /> : null;

function Defs({ u, p }: { u: string; p: [string, string, string] }) {
  return (
    <defs>
      <radialGradient id={`${u}-bg`} cx="50%" cy="38%" r="80%"><stop offset="0" stopColor={p[1]} stopOpacity=".28" /><stop offset="1" stopColor={p[2]} /></radialGradient>
      <linearGradient id={`${u}-g`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={p[0]} /><stop offset="1" stopColor={p[1]} /></linearGradient>
      <radialGradient id={`${u}-glow`}><stop offset="0" stopColor={p[0]} stopOpacity=".9" /><stop offset="1" stopColor={p[0]} stopOpacity="0" /></radialGradient>
    </defs>
  );
}
const Bg = ({ u, p }: { u: string; p: [string, string, string] }) => <><Defs u={u} p={p} /><rect width="100" height="100" fill={`url(#${u}-bg)`} /></>;

function Nova({ u, m, p }: Art) {
  return (
    <>
      <Bg u={u} p={p} />
      <circle cx="50" cy="50" r="30" fill={`url(#${u}-glow)`}><Pulse m={m} attr="r" values="26;34;26" dur={3} /></circle>
      <g><Spin m={m} dur={24} />
        {Array.from({ length: 8 }, (_, i) => <path key={i} d="M50 12 L53.5 38 L46.5 38 Z" fill={`url(#${u}-g)`} opacity={i % 2 ? 0.55 : 0.95} transform={`rotate(${i * 45} 50 50)`} />)}
      </g>
      <circle cx="50" cy="50" r="15" fill="#10122A" stroke={`url(#${u}-g)`} strokeWidth="2.5" />
      <circle cx="50" cy="50" r="7" fill={`url(#${u}-g)`}><Pulse m={m} attr="r" values="6;8.5;6" dur={2.2} /></circle>
      <circle cx="50" cy="50" r="2.6" fill="#fff" />
      <g><Spin m={m} dur={7} /><circle cx="50" cy="19" r="2.6" fill={p[0]} /></g>
    </>
  );
}
function Volt({ u, m, p }: Art) {
  return (
    <>
      <Bg u={u} p={p} />
      <polygon points="50,12 82,31 82,69 50,88 18,69 18,31" fill="#0A1A26" stroke={`url(#${u}-g)`} strokeWidth="2.5">
        <Pulse m={m} attr="stroke-opacity" values="1;.55;1" dur={2.4} />
      </polygon>
      <polygon points="50,22 73,35 73,65 50,78 27,65 27,35" fill="none" stroke={p[1]} strokeOpacity=".35" strokeWidth="1" />
      <path d="M56 24 L36 53 H49 L43 77 L66 45 H52 Z" fill={`url(#${u}-g)`}>
        <Pulse m={m} attr="opacity" values="1;.7;1;.85;1" dur={1.6} />
      </path>
      <circle cx="26" cy="50" r="2" fill={p[1]}><Pulse m={m} attr="opacity" values="1;.2;1" dur={1.2} /></circle>
      <circle cx="74" cy="50" r="2" fill={p[1]}><Pulse m={m} attr="opacity" values=".2;1;.2" dur={1.2} /></circle>
    </>
  );
}
function Ember({ u, m, p }: Art) {
  return (
    <>
      <Bg u={u} p={p} />
      <ellipse cx="50" cy="80" rx="26" ry="6" fill={p[1]} opacity=".35"><Pulse m={m} attr="rx" values="22;28;22" dur={2} /></ellipse>
      <path d="M50 12 C58 28 76 38 74 58 C73 74 62 84 50 84 C38 84 27 74 26 58 C25 46 33 40 37 30 C41 36 42 40 45 41 C46 30 46 20 50 12 Z" fill={`url(#${u}-g)`}>
        <Pulse m={m} attr="opacity" values="1;.88;1" dur={1.8} />
      </path>
      <path d="M50 38 C55 48 64 54 63 64 C62 73 56 78 50 78 C44 78 38 73 37 64 C37 56 44 52 50 38 Z" fill="#FFE9B0" opacity=".92">

      </path>
      <path d="M41 60 q4 -5 8 0 M53 60 q4 -5 8 0" stroke="#3A0D05" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      {[[34, 40, 0], [68, 34, 0.8], [60, 22, 1.5]].map(([x, y, d], i) => (
        <circle key={i} cx={x} cy={y} r="1.8" fill={p[0]}>
          {m && <animate attributeName="cy" values={`${y};${Number(y) - 14}`} dur="2.4s" begin={`${d}s`} repeatCount="indefinite" />}
          {m && <animate attributeName="opacity" values="1;0" dur="2.4s" begin={`${d}s`} repeatCount="indefinite" />}
        </circle>
      ))}
    </>
  );
}
function Glacier({ u, m, p }: Art) {
  return (
    <>
      <Bg u={u} p={p} />
      <polygon points="50,10 74,26 80,56 62,86 38,86 20,56 26,26" fill="#0B2036" stroke={`url(#${u}-g)`} strokeWidth="2.4" />
      <polygon points="50,10 62,38 50,86 38,38" fill={p[0]} opacity=".14" />
      <polygon points="26,26 50,10 38,38" fill={p[0]} opacity=".3" />
      <polygon points="74,26 50,10 62,38" fill={p[1]} opacity=".3" />
      <path d="M30 50 H70 L63 62 H37 Z" fill="#04101C" stroke={p[1]} strokeWidth="1.4" />
      <rect x="35" y="53" width="30" height="6" rx="3" fill={p[0]} opacity=".18" />
      <circle cx="50" cy="56" r="3.6" fill={p[0]}>
        {m && <animate attributeName="cx" values="39;61;39" dur="3.2s" repeatCount="indefinite" calcMode="spline" keySplines=".4 0 .6 1;.4 0 .6 1" keyTimes="0;.5;1" />}
      </circle>
      <circle cx="50" cy="56" r="7" fill={`url(#${u}-glow)`}>
        {m && <animate attributeName="cx" values="39;61;39" dur="3.2s" repeatCount="indefinite" calcMode="spline" keySplines=".4 0 .6 1;.4 0 .6 1" keyTimes="0;.5;1" />}
      </circle>
      <path d="M44 74 L50 82 L56 74" fill="none" stroke={p[0]} strokeOpacity=".7" strokeWidth="1.6" strokeLinejoin="round" />
    </>
  );
}
function Venom({ u, m, p }: Art) {
  return (
    <>
      <Bg u={u} p={p} />
      <path d="M50 14 C70 14 82 30 80 50 C78 68 66 80 50 86 C34 80 22 68 20 50 C18 30 30 14 50 14 Z" fill="#0C2214" stroke={`url(#${u}-g)`} strokeWidth="2.4" />
      <path d="M22 44 C34 34 66 34 78 44" fill="none" stroke={p[1]} strokeOpacity=".5" strokeWidth="1.4" />
      <path d="M26 50 C34 40 44 46 50 56 C56 46 66 40 74 50 C68 62 58 66 50 66 C42 66 32 62 26 50 Z" fill="#04100A" stroke={p[0]} strokeWidth="1.6" />
      <ellipse cx="38" cy="53" rx="4.6" ry="3.4" fill={p[0]}><Pulse m={m} attr="opacity" values="1;.55;1" dur={2.6} /></ellipse>
      <ellipse cx="62" cy="53" rx="4.6" ry="3.4" fill={p[0]}><Pulse m={m} attr="opacity" values="1;.55;1" dur={2.6} /></ellipse>
      <rect x="37" y="51" width="2" height="4" rx="1" fill="#04100A" /><rect x="61" y="51" width="2" height="4" rx="1" fill="#04100A" />
      <path d="M42 70 L44 80 L46 70 M54 70 L56 80 L58 70" stroke={p[0]} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      {[[30, 78, 0], [72, 74, 1], [50, 90, 0.5]].map(([x, y, d], i) => (
        <circle key={i} cx={x} cy={y} r="2" fill={p[0]} opacity=".7">
          {m && <animate attributeName="cy" values={`${y};${Number(y) - 18}`} dur="3s" begin={`${d}s`} repeatCount="indefinite" />}
          {m && <animate attributeName="opacity" values=".8;0" dur="3s" begin={`${d}s`} repeatCount="indefinite" />}
        </circle>
      ))}
    </>
  );
}
function Aurora({ u, m, p }: Art) {
  const ribbon = (y: number, c: string, d: number) => (
    <path d={`M-10 ${y} C15 ${y - 22} 35 ${y + 22} 55 ${y} S90 ${y - 20} 112 ${y + 4}`} fill="none" stroke={c} strokeWidth="7" strokeLinecap="round" opacity=".75">
      {m && <animate attributeName="d" dur={`${d}s`} repeatCount="indefinite" values={`M-10 ${y} C15 ${y - 22} 35 ${y + 22} 55 ${y} S90 ${y - 20} 112 ${y + 4};M-10 ${y + 4} C15 ${y + 22} 35 ${y - 22} 55 ${y + 4} S90 ${y + 20} 112 ${y};M-10 ${y} C15 ${y - 22} 35 ${y + 22} 55 ${y} S90 ${y - 20} 112 ${y + 4}`} />}
    </path>
  );
  return (
    <>
      <Bg u={u} p={p} />
      {ribbon(34, p[0], 7)}{ribbon(50, p[1], 9)}{ribbon(66, '#FF7AD0', 8)}
      <rect x="26" y="30" width="48" height="42" rx="18" fill="#0A1020" fillOpacity=".78" stroke={`url(#${u}-g)`} strokeWidth="2" />
      <circle cx="41" cy="50" r="4.2" fill={p[0]}><Pulse m={m} attr="r" values="4.2;2;4.2" dur={4} begin="1s" /></circle>
      <circle cx="59" cy="50" r="4.2" fill={p[1]}><Pulse m={m} attr="r" values="4.2;2;4.2" dur={4} begin="1s" /></circle>
      <path d="M44 62 Q50 66 56 62" stroke="#fff" strokeOpacity=".7" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <path d="M50 30 V22" stroke={p[0]} strokeWidth="2" strokeLinecap="round" /><circle cx="50" cy="20" r="2.4" fill={p[0]}><Pulse m={m} attr="opacity" values="1;.3;1" dur={1.8} /></circle>
    </>
  );
}
function Onyx({ u, m, p }: Art) {
  return (
    <>
      <Bg u={u} p={p} />
      <path d="M50 10 L80 28 L84 62 L50 90 L16 62 L20 28 Z" fill="#101219" stroke={p[1]} strokeWidth="2" strokeOpacity=".8" />
      <path d="M50 10 L62 36 L50 90 L38 36 Z" fill="#fff" opacity=".05" />
      <path d="M20 28 L38 36 L16 62 Z M80 28 L62 36 L84 62 Z" fill="#fff" opacity=".07" />
      <path d="M26 46 H74 L68 58 H32 Z" fill="#05060A" stroke={p[1]} strokeOpacity=".6" strokeWidth="1.2" />
      <g>
        {m && <animate attributeName="opacity" values="1;.5;1" dur="3s" repeatCount="indefinite" />}
        <circle cx="50" cy="52" r="4.2" fill={p[0]}>
          {m && <animate attributeName="cx" values="36;64;36" dur="4.2s" repeatCount="indefinite" calcMode="spline" keySplines=".5 0 .5 1;.5 0 .5 1" keyTimes="0;.5;1" />}
        </circle>
        <circle cx="50" cy="52" r="9" fill={p[0]} opacity=".3">
          {m && <animate attributeName="cx" values="36;64;36" dur="4.2s" repeatCount="indefinite" calcMode="spline" keySplines=".5 0 .5 1;.5 0 .5 1" keyTimes="0;.5;1" />}
        </circle>
      </g>
      <path d="M40 72 H60" stroke={p[1]} strokeOpacity=".5" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M50 18 V30" stroke={p[0]} strokeOpacity=".6" strokeWidth="1.6" strokeLinecap="round" />
    </>
  );
}
function Solar({ u, m, p }: Art) {
  return (
    <>
      <Bg u={u} p={p} />
      <circle cx="50" cy="50" r="40" fill={`url(#${u}-glow)`} opacity=".5"><Pulse m={m} attr="opacity" values=".35;.65;.35" dur={4} /></circle>
      <g><Spin m={m} dur={40} />
        {Array.from({ length: 12 }, (_, i) => <rect key={i} x="48.6" y="12" width="2.8" height={i % 2 ? 9 : 14} rx="1.4" fill={p[0]} transform={`rotate(${i * 30} 50 50)`} />)}
      </g>
      <circle cx="50" cy="50" r="23" fill={`url(#${u}-g)`} />
      <circle cx="56" cy="46" r="20" fill="#120D03" />
      <path d="M36 62 A23 23 0 0 1 40 36" fill="none" stroke="#FFF3C6" strokeWidth="2.2" strokeLinecap="round" opacity=".9" />
      <g><Spin m={m} dur={9} /><circle cx="50" cy="15" r="3" fill="#fff" /></g>
    </>
  );
}
function Nebula({ u, m, p }: Art) {
  return (
    <>
      <Bg u={u} p={p} />
      <g><Spin m={m} dur={30} />
        {[0, 1, 2].map((i) => <ellipse key={i} cx="50" cy="50" rx="38" ry="13" fill="none" stroke={i === 1 ? p[1] : p[0]} strokeOpacity={0.5 - i * 0.08} strokeWidth="5" transform={`rotate(${i * 60} 50 50)`} />)}
      </g>
      <circle cx="50" cy="50" r="15" fill={`url(#${u}-g)`}><Pulse m={m} attr="r" values="14;17;14" dur={3.4} /></circle>
      <circle cx="50" cy="50" r="6" fill="#fff" opacity=".85" />
      {[[20, 24], [78, 20], [84, 66], [24, 78], [64, 84], [12, 52]].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="1.4" fill="#fff">{m && <animate attributeName="opacity" values="1;.15;1" dur={`${2 + (i % 3)}s`} begin={`${i * 0.4}s`} repeatCount="indefinite" />}</circle>
      ))}
      <g><Spin m={m} dur={11} /><circle cx="50" cy="14" r="3.4" fill={p[0]} /></g>
    </>
  );
}
function Tide({ u, m, p }: Art) {
  const wave = (y: number, c: string, o: number, d: number, dx: number) => (
    <path d={`M${-30 + dx} ${y} q12.5 -9 25 0 t25 0 t25 0 t25 0 t25 0 t25 0 V100 H${-30 + dx} Z`} fill={c} opacity={o}>
      {m && <animateTransform attributeName="transform" type="translate" from="0 0" to="50 0" dur={`${d}s`} repeatCount="indefinite" />}
    </path>
  );
  return (
    <>
      <Bg u={u} p={p} />
      <circle cx="50" cy="50" r="31" fill="none" stroke={p[0]} strokeOpacity=".5" strokeWidth="1.6">
        {m && <animate attributeName="r" values="22;40" dur="3s" repeatCount="indefinite" />}
        {m && <animate attributeName="stroke-opacity" values=".6;0" dur="3s" repeatCount="indefinite" />}
      </circle>
      <path d="M50 12 C62 30 76 42 76 58 A26 26 0 0 1 24 58 C24 42 38 30 50 12 Z" fill="#06182E" stroke={`url(#${u}-g)`} strokeWidth="2.4" />
      <clipPath id={`${u}-clip`}><path d="M50 12 C62 30 76 42 76 58 A26 26 0 0 1 24 58 C24 42 38 30 50 12 Z" /></clipPath>
      <g clipPath={`url(#${u}-clip)`}>{wave(58, p[1], 0.75, 5, 0)}{wave(66, p[0], 0.55, 3.5, -12)}</g>
      <circle cx="42" cy="46" r="3.2" fill="#fff" /><circle cx="58" cy="46" r="3.2" fill="#fff" />
      <circle cx="42.8" cy="46.4" r="1.4" fill="#04101F" /><circle cx="58.8" cy="46.4" r="1.4" fill="#04101F" />
      <path d="M36 28 q3 -6 8 -8" stroke="#fff" strokeOpacity=".6" strokeWidth="2" fill="none" strokeLinecap="round" />
    </>
  );
}

const ART: Record<AvatarId, (a: Art) => ReactNode> = { nova: Nova, volt: Volt, ember: Ember, glacier: Glacier, venom: Venom, aurora: Aurora, onyx: Onyx, solar: Solar, nebula: Nebula, tide: Tide };

/** Draws the artwork for one preset into an existing <svg viewBox="0 0 100 100">. `u` must be unique per instance. */
export function AvatarArt({ id, u, motion = true }: { id: AvatarId; u: string; motion?: boolean }) {
  const meta = AVATARS.find((a) => a.id === id)!;
  const C = ART[id];
  return <>{C({ u, m: motion, p: meta.palette })}</>;
}
