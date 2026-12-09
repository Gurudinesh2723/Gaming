/** Loadout preview for the agent editor: side view of the riot crawler in the chosen chassis, colours and livery (SVG). */
const LIVERY_LABEL: Record<string, string> = { solid: 'Solid', stripe: 'Stripe', chevron: 'Chevron', split: 'Split', digital: 'Digital' };

export const TR_CHASSIS_OPTS = [
  { id: 'vanguard', label: 'Vanguard', d: 'Balanced main battle tank. 10 m fuel per turn, one extra heavy shell.' },
  { id: 'bastion', label: 'Bastion', d: 'Heavy armour, takes 22% less damage. Only 6 m fuel and 94% gun power. One extra shield.' },
  { id: 'strider', label: 'Strider', d: 'Light and quick: 16 m fuel per turn, takes 12% more damage. One extra mine.' },
  { id: 'longbow', label: 'Longbow', d: 'Artillery chassis: 110% gun power for long range, 8 m fuel. One extra rocket.' },
];
export const TR_LIVERY_OPTS = Object.entries(LIVERY_LABEL).map(([id, label]) => ({ id, label, d: 'Cosmetic livery' }));

export function TankPreview({ chassis, c1, c2, livery }: { chassis: string; c1: string; c2: string; livery: string }) {
  const tall = chassis === 'bastion', low = chassis === 'strider', bow = chassis === 'longbow';
  const top = tall ? 46 : low ? 60 : 52;
  const hull = `M28 100 L222 100 L238 84 L${low ? 176 : 196} ${top} L56 ${top} L22 ${top + 22} Z`;
  return (
    <figure className="overflow-hidden rounded-xl border border-line bg-[radial-gradient(ellipse_at_50%_30%,#1a2130,#07090e)] p-4">
      <svg viewBox="0 0 260 150" className="w-full" role="img" aria-label={`${chassis} tank preview`}>
        <defs>
          <clipPath id="tr-hull"><path d={hull} /></clipPath>
          <linearGradient id="tr-shine" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.28" /><stop offset="0.5" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity="0.35" /></linearGradient>
        </defs>
        <ellipse cx="130" cy="132" rx="118" ry="7" fill="#000" opacity="0.5" />
        {/* gun */}
        <g transform={`rotate(-14 ${bow ? 140 : 136} ${top - 14})`}>
          <rect x={bow ? 140 : 136} y={top - 18} width="104" height={tall ? 9 : 7} rx="2" fill="#8d96a5" />
          <rect x={bow ? 232 : 228} y={top - 21} width="14" height={tall ? 15 : 13} fill="#23272f" />
          <rect x={bow ? 214 : 210} y={top - 19} width="4" height={tall ? 11 : 9} fill={c1} />
        </g>
        {/* turret */}
        <path d={`M86 ${top} L98 ${top - 26} L156 ${top - 26} L170 ${top} Z`} fill={c1} stroke="#0a0c10" strokeWidth="1.5" />
        <rect x="88" y={top - 44} width="3" height="20" fill="#23272f" /><rect x="86" y={top - 47} width="9" height="5" fill={c1} />
        {/* hull + livery */}
        <path d={hull} fill={c1} stroke="#0a0c10" strokeWidth="1.5" />
        <g clipPath="url(#tr-hull)" fill={c2}>
          {livery === 'stripe' && <rect x="0" y={top + 18} width="260" height="12" />}
          {livery === 'chevron' && [118, 150].map((x) => <path key={x} d={`M${x} ${top} l26 ${(100 - top) / 2} l-26 ${(100 - top) / 2} h-14 l26 ${-(100 - top) / 2} l-26 ${-(100 - top) / 2} z`} />)}
          {livery === 'split' && <path d={`M140 0 L260 0 L260 150 L118 150 Z`} />}
          {livery === 'digital' && Array.from({ length: 26 }, (_, k) => <rect key={k} x={30 + ((k * 53) % 200)} y={top + ((k * 17) % (100 - top - 6))} width={k % 3 ? 8 : 12} height={k % 2 ? 8 : 6} />)}
          {livery === 'solid' && <rect x="0" y={top + 30} width="260" height="40" opacity="0.4" fill="#000" />}
          <rect x="0" y="0" width="260" height="150" fill="url(#tr-shine)" />
        </g>
        {/* track pod */}
        <rect x="16" y="98" width="228" height="30" rx="15" fill="#14171d" stroke="#2a2f38" strokeWidth="1.5" />
        <rect x="32" y="101" width="196" height="2.5" fill={c1} opacity="0.95" />
        {[40, 82, 124, 166, 208].map((x) => <circle key={x} cx={x + 4} cy="113" r="9" fill="#23272f" stroke="#8d96a5" strokeWidth="1.5" />)}
        {tall && <rect x="36" y={top + 26} width="186" height="20" fill={c1} stroke="#0a0c10" strokeWidth="1.5" opacity="0.92" />}
      </svg>
      <figcaption className="mt-2 text-center text-[11px] uppercase tracking-[0.18em] text-muted">{chassis} · {LIVERY_LABEL[livery] ?? livery}</figcaption>
    </figure>
  );
}
