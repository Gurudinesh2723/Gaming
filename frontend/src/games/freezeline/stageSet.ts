/**
 * One venue bundle per stage: field, Beacon Sentinel, backdrop and the scene lighting / fog that go with it. All four
 * are built up front (they are light) so the cut to the next venue never hitches; only the current one is attached.
 */
import * as THREE from 'three';
import type { FlField } from '@vortrix/sim';
import { Backdrop } from './backdrop';
import { FieldView } from './fieldView';
import { LOOKS, type Look } from './looks';
import { Sentinel } from './sentinel';

export interface SceneLights { amb: THREE.AmbientLight; key: THREE.DirectionalLight; fill: THREE.DirectionalLight; hemi: THREE.HemisphereLight }

export function makeLights(): SceneLights {
  const amb = new THREE.AmbientLight('#ffffff', 0.5);
  const key = new THREE.DirectionalLight('#ffffff', 1.5);
  const fill = new THREE.DirectionalLight('#ffffff', 0.6);
  fill.position.set(60, 25, -50);
  const hemi = new THREE.HemisphereLight('#ffffff', '#202020', 0.5);
  return { amb, key, fill, hemi };
}

export class StageSet {
  readonly group = new THREE.Group();
  readonly field: FieldView;
  readonly tower: Sentinel;
  readonly backdrop: Backdrop;
  readonly look: Look;
  readonly mid: number;

  constructor(readonly f: FlField, glowTex: THREE.Texture, low: boolean) {
    this.look = LOOKS[f.kind];
    this.field = new FieldView(f, low);
    this.mid = this.field.mid;
    this.tower = new Sentinel(glowTex, {
      fieldLength: f.length, fieldWidth: f.width, metal: this.look.towerMetal, accent: this.look.towerAccent, fog: f.kind === 'cherry', low,
      scale: f.kind === 'orbital' ? 1.05 : 1,
    });
    this.tower.group.position.set(f.tower.z - this.mid, 0, f.tower.x);
    this.backdrop = new Backdrop(f.kind, Math.max(f.length, f.width) / 2 + 60, low);
    this.group.add(this.field.group, this.tower.group, this.backdrop.group);
  }

  /** stadium footprint for this stage (the track grandstands run along both long sides) */
  bounds() { return { w: this.f.length + 34, d: this.f.width + 10 }; }

  applyScene(scene: THREE.Scene, L: SceneLights) {
    const k = this.look;
    scene.background = new THREE.Color(k.bg);
    scene.fog = new THREE.Fog(k.fog, k.fogNear, k.fogFar);
    L.amb.color.set(k.ambColor); L.amb.intensity = k.amb;
    L.key.color.set(k.keyColor); L.key.intensity = k.key; L.key.position.set(...k.keyPos);
    L.fill.color.set(k.fill); L.fill.intensity = k.night ? 0.9 : 0.5;
    L.hemi.color.set(k.hemiTop); L.hemi.groundColor.set(k.hemiBottom); L.hemi.intensity = k.hemi;
  }

  dispose() { this.field.dispose(); this.tower.dispose(); this.backdrop.dispose(); }
}
