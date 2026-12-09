/** Smash frame interpolation (no three.js). */
import { SMASH_FRAME_STRIDE as S, SmashField as F } from '@vortrix/sim';
import { lerpAngle, type FrameLerp } from '../common/source';

export const smashLerp: FrameLerp = (a, b, u, out) => {
  const n = a.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = a[i] + (b[i] - a[i]) * u;
  for (let o = 0; o + S <= n; o += S) {
    out[o + F.Heading] = lerpAngle(a[o + F.Heading], b[o + F.Heading], u);
    out[o + F.Flags] = (u < 0.5 ? a : b)[o + F.Flags];
  }
};
