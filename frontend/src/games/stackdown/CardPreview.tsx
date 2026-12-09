/** 2D preview of a Stackdown card back + a few faces (uses the same atlas as the 3D table; no three.js). */
import { useEffect, useState } from 'react';
import { FACE_WILD, FACE_WILD4, backFace, buildAtlas, cellDataUrl } from './cardArt';

export function StackdownCardPreview({ back, accent }: { back: string; accent: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => { let alive = true; buildAtlas().then(() => { if (alive) setReady(true); }); return () => { alive = false; }; }, []);
  const faces = [7, 13 + 10, 26 + 12, FACE_WILD, 39 + 11, FACE_WILD4];
  return (
    <div className="rounded-[3px] border border-line bg-[#07090e] p-5">
      <div className="eyebrow mb-4">Your seat at the table</div>
      <div className="relative mx-auto h-[220px] w-[260px]">
        <div className="absolute inset-0 rounded-full" style={{ background: `radial-gradient(circle at 50% 60%, ${accent}33, transparent 65%)` }} />
        {ready && faces.map((c, i) => (
          <img key={c} src={cellDataUrl(c) ?? ''} alt="" className="absolute bottom-6 left-1/2 w-[74px] origin-bottom drop-shadow-[0_6px_10px_rgba(0,0,0,0.6)]"
            style={{ transform: `translateX(-50%) rotate(${(i - 2.5) * 11}deg) translateY(${Math.abs(i - 2.5) * 4}px)` }} />
        ))}
      </div>
      <div className="mt-2 flex items-center gap-4">
        {ready && (
          <div className="relative w-[84px] shrink-0">
            <img src={cellDataUrl(backFace(back)) ?? ''} alt="Card back" className="w-full" style={{ filter: 'drop-shadow(0 6px 12px rgba(0,0,0,0.6))' }} />
            <div className="absolute inset-0 mix-blend-multiply rounded-[10px]" style={{ background: accent, opacity: 0.45 }} />
          </div>
        )}
        <div className="min-w-0">
          <div className="font-display text-2xl font-black text-premium capitalize">{back}</div>
          <div className="mt-1 flex items-center gap-2 text-[12px] text-titanium"><span className="size-3 rotate-45" style={{ background: accent }} />Seat accent</div>
          <p className="mt-2 text-[12px] text-muted">Cosmetic only. Opponents see this back on your hand during live matches.</p>
        </div>
      </div>
    </div>
  );
}
