/** Dashboard preview for a Chain Burst loadout: a 3 x 3 corner of the reactor floor with orbs in the agent's colour (DOM only). */
export const CB_CORE_OPTS = [
  { id: 'plasma', label: 'Plasma', d: 'Classic plasma core, balanced glow.' },
  { id: 'prism', label: 'Prism', d: 'Tight crisp halo.' },
  { id: 'nova', label: 'Nova', d: 'Larger orbs with a wide bloom.' },
  { id: 'ion', label: 'Ion', d: 'Compact fast orbs.' },
];

export function ChainburstPreview({ color, core }: { color: string; core: string }) {
  const cells = [2, 1, 0, 3, 2, 1, 1, 0, 3];
  const big = core === 'nova' ? 1.15 : core === 'ion' ? 0.85 : 1;
  const halo = core === 'nova' ? 18 : core === 'prism' ? 7 : 11;
  return (
    <div className="border border-[rgb(var(--px-text-2-rgb)_/_0.14)] bg-[#05070c] p-5">
      <div className="eyebrow mb-4">Reactor preview</div>
      <div className="grid grid-cols-3 gap-1.5 p-2 bg-[#0a0e16]" style={{ boxShadow: `0 0 0 1px ${color}55, 0 0 30px ${color}22` }}>
        {cells.map((k, i) => (
          <div key={i} className="relative aspect-square bg-[#111725] grid place-items-center" style={{ boxShadow: k ? `inset 0 0 18px ${color}${k >= 3 ? '88' : '44'}` : undefined }}>
            <div className="absolute inset-[18%] rounded-full border" style={{ borderColor: k ? `${color}aa` : 'rgba(63,224,255,0.15)' }} />
            {Array.from({ length: k }, (_, q) => {
              const a = (q / Math.max(1, k)) * Math.PI * 2;
              const r = k === 1 ? 0 : 22;
              return <span key={q} className="absolute rounded-full" style={{ width: 14 * big, height: 14 * big, left: `calc(50% + ${Math.cos(a) * r}% - ${7 * big}px)`, top: `calc(50% + ${Math.sin(a) * r}% - ${7 * big}px)`, background: `radial-gradient(circle at 40% 40%, #fff, ${color} 55%)`, boxShadow: `0 0 ${halo}px ${color}` }} />;
            })}
          </div>
        ))}
      </div>
      <p className="mt-3 text-[12px] text-muted">If another agent in the match already uses a close colour, the arena gives you the nearest distinct one.</p>
    </div>
  );
}
