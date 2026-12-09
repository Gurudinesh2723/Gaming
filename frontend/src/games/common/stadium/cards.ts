/**
 * "Crowd cards" (shared): every stand row the instanced robots do not cover is painted by a shader that draws seated
 * robot silhouettes per seat cell (head, visor, torso, arms, antennas, light sticks, flags) and animates them from
 * the shared crowd uniforms (cheer, gasp, applause, ovation, wave) so they move in sync with the real robots.
 * Generalised from the cricket venue: works for any circular bowl centred anywhere (uCenter), any aisle count.
 *
 * Geometry contract: one vertical quad per seat block, attribute `aCard` (vec4) per corner =
 *   x: distance along the row (world units), y: height above the tread (world units), z: global row index, w: shade.
 */
import * as THREE from 'three';
import { GeoBuilder, polar, TAU } from './build';

export interface CrowdCardOpts {
  /** robot scale (same as the <Stadium> scale) */
  s: number;
  density: number;
  props: number;
  bodies: string[];
  visors: string[];
  teams: string[];
  /** aisle sectors around the bowl + half angle of one aisle */
  aisles: number;
  aisleHalf: number;
  /** alpha to coverage (smooth silhouettes when MSAA is on) */
  a2c: boolean;
  /** bowl centre in world xz (team ends and the wave are measured around it) */
  center?: [number, number];
}

export type CrowdCardMaterial = THREE.ShaderMaterial;

export function crowdCardMaterial(o: CrowdCardOpts): CrowdCardMaterial {
  const bodies = Array.from({ length: 6 }, (_, i) => new THREE.Color(o.bodies[i % o.bodies.length]).lerp(new THREE.Color('#808890'), 0.18));
  const visors = Array.from({ length: 3 }, (_, i) => new THREE.Color(o.visors[i % o.visors.length]));
  const teams = [new THREE.Color(o.teams[0] ?? '#2478FF'), new THREE.Color(o.teams[1] ?? '#FF632D')];
  const m = new THREE.ShaderMaterial({
    fog: true, alphaToCoverage: o.a2c, transparent: false,
    defines: o.a2c ? { A2C: 1 } : {},
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uTension: { value: 0 },
      uCheer: { value: new THREE.Vector4(-99, 0, -1, 0) }, uGasp: { value: new THREE.Vector4(-99, 0, -1, 0) }, uClap: { value: new THREE.Vector4(-99, 0, 2, -1) },
      uVic: { value: new THREE.Vector4(-99, 0, -1, 6) }, uWave: { value: new THREE.Vector4(-99, 0, 1.2, 0) },
      uS: { value: o.s }, uSp: { value: 0.72 * o.s }, uDensity: { value: o.density }, uProps: { value: o.props },
      uCenter: { value: new THREE.Vector2(...(o.center ?? [0, 0])) },
      uLight: { value: new THREE.Color('#ffffff') }, uAmb: { value: 0.25 }, uKey: { value: 0.9 }, uGlowI: { value: 2.2 }, uRim: { value: new THREE.Color('#cfe0ff') },
    }]),
    vertexShader: /* glsl */`
      attribute vec4 aCard;
      varying vec2 vC; varying float vRow; varying float vShade; varying vec3 vW;
      #include <common>
      #include <fog_pars_vertex>
      void main() {
        vC = aCard.xy; vRow = aCard.z; vShade = aCard.w;
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uTension, uS, uSp, uDensity, uProps, uAmb, uKey, uGlowI;
      uniform vec4 uCheer, uGasp, uClap, uVic, uWave;
      uniform vec3 uLight, uRim; uniform vec2 uCenter;
      uniform vec3 uBodies[6]; uniform vec3 uVisors[3]; uniform vec3 uTeams[2];
      varying vec2 vC; varying float vRow; varying float vShade; varying vec3 vW;
      #include <common>
      #include <fog_pars_fragment>
      float h2(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
      float envl(float t, float a, float h, float r) { if (t <= 0.0) return 0.0; float k = t < a ? t / a : (t < a + h ? 1.0 : max(0.0, 1.0 - (t - a - h) / r)); return k * k * (3.0 - 2.0 * k); }
      float sideK(float side, float team) { return side < 0.0 ? 1.0 : (team < 0.0 ? 0.6 : (abs(team - side) < 0.5 ? 1.0 : 0.0)); }
      float sdBox(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
      float sdSeg(vec2 p, vec2 a, vec2 b, float r) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h) - r; }
      void main() {
        vec2 rel = vW.xz - uCenter;
        float ang = atan(rel.y, rel.x);
        float cell = floor(vC.x / uSp);
        float h1 = h2(vec2(cell, vRow)), hb = h2(vec2(cell * 1.37 + 5.1, vRow * 3.1 + 1.7)), hc = h2(vec2(cell * 0.73 + 11.3, vRow * 1.9 + 7.7));
        if (h1 > uDensity) discard;
        float ph = h1 / uDensity;
        // supporters: team 0 on the -x half, team 1 on the +x half, mixed and neutral fans everywhere
        float end = rel.x < 0.0 ? 0.0 : 1.0;
        float team = hb < 0.16 ? -1.0 : (hb < 0.3 ? floor(hc * 2.0) : end);
        float dly = hb * 0.45 + mod(vRow, 3.0) * 0.04, en = 0.55 + hc * 0.6;
        float T = uTime;
        float cheer = uCheer.y * envl(T - uCheer.x - dly, 0.16, 0.6 + ph * 0.8 + uCheer.w, 1.4) * sideK(uCheer.z, team) * en;
        float gasp = uGasp.y * envl(T - uGasp.x - dly * 0.5, 0.08, 0.35 + ph * 0.3, 1.0) * en;
        float clap = uClap.y * envl(T - uClap.x - dly, 0.3, uClap.z, 1.3) * sideK(uClap.w, team);
        float vAll = uVic.y * envl(T - uVic.x - dly * 1.6, 0.5, uVic.w + ph * 1.5, 2.6);
        float vic = vAll * sideK(uVic.z, team), sad = vAll - vic;
        float wAmp = uWave.y * envl(T - uWave.x, 0.6, 9.0, 1.2);
        float wPos = mod((T - uWave.x) * uWave.z, 6.2831853) - 3.1415927;
        float wave = wAmp * smoothstep(0.5, 0.05, abs(atan(sin(ang - wPos), cos(ang - wPos))));
        float ten = clamp(uTension * (0.55 + 0.45 * en), 0.0, 1.0);
        float hype = clamp(cheer * 1.3 + vic * 1.2 + wave, 0.0, 1.0);
        float stand = clamp(max(max(cheer * 1.5, vic * 1.8), max(wave * 1.2, gasp * 0.6)), 0.0, 1.0);
        float jump = abs(sin(T * (5.2 + 2.0 * en) + ph * 20.0)) * 0.11 * clamp(cheer * 1.2 + vic * 0.9 + wave * 0.5, 0.0, 1.0);
        float x = (fract(vC.x / uSp) - 0.5) * uSp / uS + (hc - 0.5) * 0.08;
        float y = vC.y / uS + 0.2 * (1.0 - stand) - jump - sad * 0.06;
        x -= (y - 0.44) * (sin(T * (0.5 + 0.3 * en) + ph * 12.0) * 0.04 + hype * 0.09 * sin(T * 5.0 + ph * 9.0));
        x *= mix(0.9, 1.12, hc);
        float pump = sin(T * (6.5 + en * 2.0) + ph * 8.0);
        float up = clamp(cheer * 1.3 + vic + wave, 0.0, 1.0) * step(0.2, hc);
        float cw = clamp(clap + vic * step(hc, 0.2) + sad * 0.4, 0.0, 1.0) * (1.0 - up);
        float co = 0.5 + 0.5 * sin(T * (20.0 + 7.0 * en) + ph * 10.0);
        vec2 shL = vec2(-0.255, 0.82), shR = vec2(0.255, 0.82);
        vec2 hL = vec2(-0.27, 0.42 + ten * 0.18), hR = vec2(0.27, 0.42 + ten * 0.18);
        hL = mix(hL, vec2(-0.03 - 0.06 * co, 0.74), cw); hR = mix(hR, vec2(0.03 + 0.06 * co, 0.74), cw);
        hL = mix(hL, vec2(-0.36 - 0.05 * pump, 1.42 + 0.07 * pump), up); hR = mix(hR, vec2(0.36 + 0.05 * pump, 1.42 - 0.07 * pump), up);
        float gw = clamp(gasp * 1.4, 0.0, 1.0);
        hL = mix(hL, vec2(-0.14, 1.12), gw); hR = mix(hR, vec2(0.14, 1.12), gw);
        float head = floor(hc * 2.999);
        float dh = head < 1.0 ? length(vec2(x * 0.95, (y - 1.0) * 1.12)) - 0.152 : head < 2.0 ? sdBox(vec2(x, y - 1.01), vec2(0.135, 0.105)) - 0.012 : sdBox(vec2(x, y - 1.03), vec2(0.105, 0.125)) - 0.01;
        float dt = sdBox(vec2(x, y - 0.63), vec2(0.165 + (y - 0.63) * 0.12, 0.17)) - 0.035;
        dt = min(dt, sdBox(vec2(x, y - 0.83), vec2(0.26, 0.04)) - 0.025);
        dt = min(dt, sdBox(vec2(x, y - 0.91), vec2(0.04, 0.05)));
        float da = min(sdSeg(vec2(x, y), shL, hL, 0.046), sdSeg(vec2(x, y), shR, hR, 0.046));
        float dn = hb > 0.65 ? sdSeg(vec2(x, y), vec2(0.07, 1.12), vec2(0.07, 1.27), 0.012) : 1.0;
        float hp = h2(vec2(cell * 2.3 + 1.0, vRow * 0.7 + 9.0));
        float stick = 1.0, flag = 1.0;
        vec2 sd = normalize(hR - shR + vec2(0.0001));
        if (hp < uProps * 0.75) stick = sdSeg(vec2(x, y), hR, hR + sd * 0.3, 0.024);
        else if (hp < uProps) {
          vec2 tip = hR + vec2(0.0, 0.62);
          float pole = sdSeg(vec2(x, y), hR, tip, 0.012);
          vec2 fq = vec2(x, y) - (tip + vec2(0.3, -0.13));
          fq.y += sin(fq.x * 9.0 - T * (6.0 + 6.0 * hype)) * 0.04 * (fq.x + 0.3);
          flag = min(pole, sdBox(fq, vec2(0.28, 0.12)));
        }
        float d = min(min(min(dh, dt), min(da, dn)), min(stick, flag));
        float aa = max(fwidth(d), 1e-4) * 0.9;
        float alpha = smoothstep(aa, -aa, d);
        #ifdef A2C
          if (alpha < 0.02) discard;
        #else
          if (alpha < 0.5) discard;
        #endif
        int bi = int(floor(h1 / uDensity * 5.999));
        vec3 body = uBodies[0];
        for (int i = 1; i < 6; i++) if (i == bi) body = uBodies[i];
        vec3 tcol = team < 0.5 ? uTeams[0] : uTeams[1];
        if (team >= 0.0 && hb > 0.62) body = mix(body, tcol, 0.55);
        vec3 col = body * (da < min(dt, dh) ? 0.78 : (dh < dt ? 1.12 : 1.0));
        float lit = uAmb + uKey * (0.45 + 0.55 * clamp((y - 0.25) / 1.0, 0.0, 1.0)) * vShade;
        col *= lit * uLight;
        float rim = smoothstep(-3.0 * aa - 0.02, 0.0, d) * (0.4 + 0.6 * clamp((y - 0.5), 0.0, 1.0));
        col += uRim * rim * 0.22 * vShade;
        float focus = clamp(ten * 1.4 + cheer + gasp + clap + vAll + wave, 0.0, 1.0);
        if (dh < 0.0 && dn > 0.0) {
          int vi = int(floor(hc * 2.999));
          vec3 vc = vi == 0 ? uVisors[0] : (vi == 1 ? uVisors[1] : uVisors[2]);
          float vb = (1.0 - smoothstep(0.022, 0.034, abs(y - 1.02))) * step(abs(x), 0.115);
          col = mix(col, vc * uGlowI * (0.7 + 0.5 * focus), vb);
        }
        if (dn <= 0.0 && y > 1.24) col = uVisors[0] * uGlowI;
        if (stick < min(min(dh, dt), da) && stick < 0.0) col = tcol * uGlowI * (0.55 + 1.1 * clamp(hype + clap * 0.4 + ten * 0.3, 0.0, 1.0));
        if (flag < min(min(dh, dt), da) && flag < 0.0) col = mix(tcol, vec3(1.0), step(0.5, fract((x + 0.6) * 3.0)) * 0.25) * lit * 1.3;
        gl_FragColor = vec4(col, alpha);
        #include <fog_fragment>
      }`,
  });
  m.uniforms.uBodies = { value: bodies };
  m.uniforms.uVisors = { value: visors };
  m.uniforms.uTeams = { value: teams };
  return m;
}

/** copy the robot crowd's animation uniforms (shared clock + cue envelopes) into a card material */
export function syncCrowdCards(m: CrowdCardMaterial, src: { uTime: { value: number }; uTension: { value: number }; uCheer: { value: THREE.Vector4 }; uGasp: { value: THREE.Vector4 }; uClap: { value: THREE.Vector4 }; uVic: { value: THREE.Vector4 }; uWave: { value: THREE.Vector4 } } | null, t: number) {
  const cu = m.uniforms;
  if (!src) { cu.uTime.value = t; return; }
  cu.uTime.value = src.uTime.value; cu.uTension.value = src.uTension.value;
  cu.uCheer.value.copy(src.uCheer.value); cu.uGasp.value.copy(src.uGasp.value); cu.uClap.value.copy(src.uClap.value);
  cu.uVic.value.copy(src.uVic.value); cu.uWave.value.copy(src.uWave.value);
}

/**
 * Emit one card quad per (row, segment) of a circular bowl (inner radius A, N segments) for rows >= skipRows.
 * `keep(seg, th, row)` filters aisles / blocked seats; `shade(row, offset)` darkens rows under an overhang.
 */
export function bowlCardRows(
  b: GeoBuilder, A: number, N: number, tiers: { rows: number; o0: number; y0: number; depth: number; rise: number }[], s: number, skipRows: number,
  keep: (seg: number, th: number, row: number) => boolean, shade: (row: number, o: number) => number,
) {
  let gRow = 0;
  const white = new THREE.Color('#ffffff');
  for (const t of tiers) {
    for (let r = 0; r < t.rows; r++, gRow++) {
      if (gRow < skipRows) continue;
      const o = t.o0 + r * t.depth + t.depth * 0.5, y = t.y0 + r * t.rise;
      const rr = A + o;
      const sh = shade(gRow, o);
      const hgt = 1.75 * s;
      for (let i = 0; i < N; i++) {
        const tm = (i / N) * TAU;
        if (!keep(i, tm, gRow)) continue;
        const ta = ((i - 0.5) / N) * TAU, tb = ((i + 0.5) / N) * TAU;
        const la = ta * rr, lb = tb * rr;
        b.quad(polar(rr, y - 0.05, ta), polar(rr, y - 0.05, tb), polar(rr, y + hgt, tb), polar(rr, y + hgt, ta), [-Math.cos(tm), 0, -Math.sin(tm)], white, [1, 1, 1, 1],
          [[la, -0.05, gRow, sh], [lb, -0.05, gRow, sh], [lb, hgt, gRow, sh], [la, hgt, gRow, sh]]);
      }
    }
  }
}
