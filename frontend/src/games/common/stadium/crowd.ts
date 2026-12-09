/** Builds the instanced robot audience (near rows detailed, far rows light) from seats + venue theme. */
import * as THREE from 'three';
import type { Seat } from './layout';
import type { VenueTheme } from './venues';
import { crowdMaterial, robotGeometry, type CrowdUniforms } from './robot';

export interface CrowdBuild { meshes: THREE.InstancedMesh[]; material: THREE.MeshStandardMaterial; count: number }

/** which team a seat supports: the bowl is split into supporter ends, with mixed and neutral fans everywhere */
function teamOf(seat: Seat, teams: number, rand: () => number) {
  if (teams < 2) return -1;
  const ang = Math.atan2(seat.z, seat.x);
  const end = Math.floor((((ang / (Math.PI * 2)) + 1.75) % 1) * teams); // team 0 on the -x end for 2 teams
  const r = rand();
  if (r < 0.16) return -1;
  if (r < 0.3) return Math.floor(rand() * teams);
  return end % teams;
}

export function buildCrowd(seats: Seat[], th: VenueTheme, teamColors: string[] | undefined, u: CrowdUniforms, s: number, rand: () => number, lite: boolean): CrowdBuild {
  const material = crowdMaterial(u, lite);
  const teams = teamColors?.length ?? 0;
  const tCols = (teamColors ?? []).map((c) => new THREE.Color(c));
  const bodies = th.bodies.map((c) => new THREE.Color(c));
  const visors = th.visors.map((c) => new THREE.Color(c));
  const leds = th.led.map((c) => new THREE.Color(c));
  const groups: [Seat[], 'hi' | 'lo'][] = [[seats.filter((x) => !x.far), 'hi'], [seats.filter((x) => x.far), 'lo']];
  const meshes: THREE.InstancedMesh[] = [];
  const o = new THREE.Object3D();
  const c = new THREE.Color();
  for (const [list, detail] of groups) {
    if (!list.length) continue;
    const n = list.length;
    const geo = robotGeometry(detail).clone();
    const cfg = new Float32Array(n * 4), rnd = new Float32Array(n * 4), glow = new Float32Array(n * 3), team = new Float32Array(n * 3);
    const mesh = new THREE.InstancedMesh(geo, material, n);
    list.forEach((st, i) => {
      o.position.set(st.x, st.y, st.z);
      o.rotation.set(0, st.ry + (rand() - 0.5) * 0.35, 0);
      o.scale.setScalar(s * (0.92 + rand() * 0.16));
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      const tm = teamOf(st, teams, rand);
      // paint: theme palette, supporters often wear their team colour
      c.copy(bodies[Math.floor(rand() * bodies.length)]);
      if (tm >= 0 && rand() < 0.3) c.lerp(tCols[tm], 0.35 + rand() * 0.3);
      // a touch of desaturation keeps big crowds premium rather than candy coloured
      const l = c.r * 0.3 + c.g * 0.59 + c.b * 0.11;
      c.lerp(new THREE.Color(l, l, l), 0.22);
      c.multiplyScalar(0.8 + rand() * 0.35);
      mesh.setColorAt(i, c);
      const head = 1 + Math.floor(rand() * 3);
      const pr = rand();
      const prop = pr < th.props * 0.7 ? 5 : pr < th.props ? 6 : 0;
      cfg[i * 4] = head; cfg[i * 4 + 1] = prop; cfg[i * 4 + 2] = rand() < 0.35 ? 1 : 0; cfg[i * 4 + 3] = tm;
      rnd[i * 4] = rand(); rnd[i * 4 + 1] = rand() * 0.45 + (st.row % 3) * 0.04; rnd[i * 4 + 2] = 0.55 + rand() * 0.6; rnd[i * 4 + 3] = rand();
      const v = visors[Math.floor(rand() * visors.length)];
      glow[i * 3] = v.r; glow[i * 3 + 1] = v.g; glow[i * 3 + 2] = v.b;
      const pc = tm >= 0 ? tCols[tm] : leds[Math.floor(rand() * leds.length)];
      team[i * 3] = pc.r; team[i * 3 + 1] = pc.g; team[i * 3 + 2] = pc.b;
    });
    geo.setAttribute('iCfg', new THREE.InstancedBufferAttribute(cfg, 4));
    geo.setAttribute('iRnd', new THREE.InstancedBufferAttribute(rnd, 4));
    geo.setAttribute('iGlow', new THREE.InstancedBufferAttribute(glow, 3));
    geo.setAttribute('iTeam', new THREE.InstancedBufferAttribute(team, 3));
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false; // vertex animation moves robots outside the static bounds
    mesh.matrixAutoUpdate = false;
    meshes.push(mesh);
  }
  return { meshes, material, count: seats.length };
}
