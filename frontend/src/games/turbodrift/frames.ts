/** Turbo Drift frame interpolation (no three.js). Distances interpolate exactly along the track spline. */
import { TURBO_FRAME_STRIDE as S, TurboField as F } from '@vortrix/sim';
import { lerpAngle, type FrameLerp } from '../common/source';

export const turboLerp: FrameLerp = (a, b, u, out) => {
  const n = a.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = a[i] + (b[i] - a[i]) * u;
  for (let o = 0; o + S <= n; o += S) {
    const pick = u < 0.5 ? a : b;
    out[o + F.Flags] = pick[o + F.Flags];
    out[o + F.Pos] = pick[o + F.Pos];
    out[o + F.Charges] = pick[o + F.Charges];
    out[o + F.Slip] = lerpAngle(a[o + F.Slip], b[o + F.Slip], u);
  }
};
