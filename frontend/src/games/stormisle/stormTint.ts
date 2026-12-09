/**
 * Storm tint: everything outside the safe circle (island terrain, props and the sea below) darkens into a violet
 * storm haze with slow churning bands. One shared uniform block per board, patched into the materials' shaders.
 */
import * as THREE from 'three';

export interface ZoneUniforms { uZone: { value: THREE.Vector4 }; uStormCol: { value: THREE.Color }; uStormT: { value: number } }

export function zoneUniforms(color: string): ZoneUniforms {
  return { uZone: { value: new THREE.Vector4(0, 0, 1e6, 0) }, uStormCol: { value: new THREE.Color(color) }, uStormT: { value: 0 } };
}

const DECL = /* glsl */`
uniform vec4 uZone; uniform vec3 uStormCol; uniform float uStormT; varying vec3 vSiW;
vec3 siTint(vec3 c){
  float d = length(vSiW.xz - uZone.xy) - uZone.z;
  float out1 = smoothstep(-2.0, 10.0, d) * uZone.w;
  float band = 0.5 + 0.5 * sin(vSiW.x * 0.035 + vSiW.z * 0.028 + uStormT * 0.8);
  vec3 storm = c * 0.5 + uStormCol * (0.1 + 0.07 * band);
  float edge = (1.0 - smoothstep(0.0, 4.0, abs(d))) * uZone.w;
  return mix(c, storm, out1 * 0.9) + uStormCol * edge * 0.7;
}`;

/** patch a built in material (standard / basic) */
export function tintMaterial(m: THREE.Material, U: ZoneUniforms) {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSiW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSiW = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#ifdef USE_INSTANCING\nvSiW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n#endif');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${DECL}`)
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb = siTint(gl_FragColor.rgb);\n#include <fog_fragment>');
  };
  m.customProgramCacheKey = () => 'si-tint';
  m.needsUpdate = true;
}

/** the GLSL bits for hand written shaders (sea): declare + call siTint(col) with vSiW set to the world position */
export const TINT_GLSL = DECL;
