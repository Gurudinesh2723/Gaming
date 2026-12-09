/** Knockout frame interpolation + readers (no three.js). */
import { KNOCKOUT_FRAME_STRIDE as S, KNOCKOUT_GLOBAL_OFFSET as G, KnockoutField as F, KnockoutGlobal as KG } from '@vortrix/sim';
import { lerpAngle, type FrameLerp } from '../common/source';

export const knockoutLerp: FrameLerp = (a, b, u, out) => {
  const n = a.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = a[i] + (b[i] - a[i]) * u;
  for (let k = 0; k < 2; k++) {
    const o = k * S;
    out[o + F.Facing] = lerpAngle(a[o + F.Facing], b[o + F.Facing], u);
    // discrete anim state: use the nearer frame's state AND progress (never blend two different clips' progress)
    if (a[o + F.AnimState] !== b[o + F.AnimState] || b[o + F.AnimProgress] < a[o + F.AnimProgress]) {
      const src = u < 0.5 ? a : b;
      out[o + F.AnimState] = src[o + F.AnimState];
      out[o + F.AnimProgress] = src[o + F.AnimProgress];
    }
    out[o + F.KnockedDown] = (u < 0.5 ? a : b)[o + F.KnockedDown];
    out[o + F.Target] = (u < 0.5 ? a : b)[o + F.Target];
  }
  for (let k = 0; k < 4; k++) out[G + k] = (u < 0.5 ? a : b)[G + k];
};

export const koField = (f: number[], slot: number, field: F) => f[slot * S + field] ?? 0;
export const koGlobal = (f: number[], g: KG) => f[G + g] ?? 0;
