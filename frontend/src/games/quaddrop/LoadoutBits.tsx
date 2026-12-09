/** Small loadout editor pieces for Quad Drop and Fleet Strike (dashboard agent editor). No three.js. */
import clsx from 'clsx';

export const QD_STYLES = [
  { id: 'prism', label: 'Prism', d: 'Hexagonal crystal disc with a bright facet core.' },
  { id: 'core', label: 'Core', d: 'Round disc with a glowing energy sphere inside.' },
  { id: 'ring', label: 'Ring', d: 'Open energy ring with a pulse at its centre.' },
  { id: 'nova', label: 'Nova', d: 'Smooth disc wrapped in a burning rim.' },
];
export const FS_HULL_STYLES = [
  { id: 'stealth', label: 'Stealth', d: 'Matte slate grey hulls.' },
  { id: 'carbon', label: 'Carbon', d: 'Dark polished carbon hulls.' },
  { id: 'ivory', label: 'Ivory', d: 'Pale ceramic hulls.' },
  { id: 'ember', label: 'Ember', d: 'Deep rust hulls with a warm glow.' },
];
export const FS_FORMATION_OPTS = [
  { id: 'random', label: 'Random', d: 'A fresh random layout every match.' },
  { id: 'spread', label: 'Spread', d: 'Ships kept far apart: one lucky area never costs two ships.' },
  { id: 'edges', label: 'Edges', d: 'Ships hug the border of the grid.' },
  { id: 'cluster', label: 'Cluster', d: 'Ships packed together: a bold bluff against pattern hunters.' },
];

/** colour swatches + custom colour input */
export function ColorRow({ label, value, palette, onChange }: { label: string; value: string; palette: string[]; onChange: (v: string) => void }) {
  return (
    <fieldset>
      <legend className="eyebrow mb-2">{label}</legend>
      <div className="flex flex-wrap items-center gap-2">
        {palette.map((c) => (
          <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={value?.toLowerCase() === c.toLowerCase()} onClick={() => onChange(c)}
            className={clsx('size-9 rounded-[3px] border-2 transition-transform', value?.toLowerCase() === c.toLowerCase() ? 'scale-105 border-premium' : 'border-transparent hover:scale-105')} style={{ background: c }} />
        ))}
        <label className="flex h-9 cursor-pointer items-center gap-2 rounded-[3px] border border-line px-2 text-[12px] text-titanium">
          <input type="color" value={value || '#22D3EE'} onChange={(e) => onChange(e.target.value)} className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0" />
          Custom
        </label>
      </div>
    </fieldset>
  );
}

/** CSS preview of a Quad Drop disc in its tower socket */
export function DiscPreview({ color, style }: { color: string; style: string }) {
  const glow = `0 0 26px ${color}, 0 0 60px ${color}66`;
  return (
    <div className="relative grid aspect-square place-items-center overflow-hidden border border-line bg-[radial-gradient(circle_at_50%_40%,#16203a,#05070c_70%)]">
      <div className="absolute inset-6 grid grid-cols-3 grid-rows-3 gap-3 opacity-30">
        {Array.from({ length: 9 }, (_, i) => <div key={i} className="rounded-full border border-[#7fb2ff]/40" />)}
      </div>
      <div className="relative size-32" style={{ filter: `drop-shadow(0 0 18px ${color}88)` }}>
        {style === 'ring' ? (
          <div className="absolute inset-3 rounded-full border-[14px]" style={{ borderColor: color, boxShadow: glow }}><div className="absolute left-1/2 top-1/2 size-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white" style={{ boxShadow: glow }} /></div>
        ) : (
          <div className="absolute inset-0" style={{ background: `radial-gradient(circle at 35% 30%, #ffffff55, ${color} 45%, #0b0f18 100%)`, borderRadius: style === 'prism' ? 0 : '9999px', clipPath: style === 'prism' ? 'polygon(25% 3%, 75% 3%, 100% 50%, 75% 97%, 25% 97%, 0 50%)' : undefined, boxShadow: style === 'nova' ? `inset 0 0 0 6px ${color}, ${glow}` : undefined }}>
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white" style={{ width: style === 'core' ? 36 : 44, height: style === 'core' ? 36 : 44, borderRadius: style === 'prism' ? 0 : 9999, clipPath: style === 'prism' ? 'polygon(25% 3%, 75% 3%, 100% 50%, 75% 97%, 25% 97%, 0 50%)' : undefined, opacity: 0.85, boxShadow: glow }} />
          </div>
        )}
      </div>
      <span className="absolute bottom-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-titanium">{style}</span>
    </div>
  );
}

/** CSS preview of a Fleet Strike fleet on its holo grid */
export function FleetPreview({ color, hull, formation }: { color: string; hull: string; formation: string }) {
  const hullCol = hull === 'ivory' ? '#cfc9bb' : hull === 'carbon' ? '#1a1d22' : hull === 'ember' ? '#4a2418' : '#2a3342';
  const layouts: Record<string, [number, number, number, boolean][]> = {
    random: [[1, 1, 4, true], [6, 2, 3, false], [2, 6, 3, true], [7, 6, 2, false]],
    spread: [[0, 0, 4, true], [7, 1, 3, false], [0, 7, 3, true], [6, 6, 2, true]],
    edges: [[0, 0, 4, true], [7, 2, 3, false], [2, 7, 3, true], [0, 3, 2, false]],
    cluster: [[2, 2, 4, true], [2, 3, 3, true], [2, 4, 3, true], [5, 3, 2, false]],
  };
  const cell = 100 / 8;
  return (
    <div className="relative aspect-square overflow-hidden border border-line bg-[#04121c]">
      <div className="absolute inset-4" style={{ backgroundImage: `linear-gradient(${color}33 1px, transparent 1px), linear-gradient(90deg, ${color}33 1px, transparent 1px)`, backgroundSize: `${cell}% ${cell}%`, boxShadow: `inset 0 0 0 2px ${color}aa, 0 0 30px ${color}33` }}>
        {(layouts[formation] ?? layouts.random).map(([x, y, len, h], i) => (
          <div key={i} className="absolute rounded-[40%_60%_60%_40%]" style={{ left: `${x * cell + 1.5}%`, top: `${y * cell + 3}%`, width: h ? `${len * cell - 3}%` : `${cell - 3}%`, height: h ? `${cell - 6}%` : `${len * cell - 6}%`, background: hullCol, boxShadow: `0 0 0 1px ${color}, 0 0 12px ${color}66` }} />
        ))}
      </div>
      <span className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[11px] font-semibold uppercase tracking-[0.2em] text-titanium">{formation} formation</span>
    </div>
  );
}
