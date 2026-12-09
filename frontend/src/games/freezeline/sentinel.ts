/**
 * The Beacon Sentinel: Freeze Line's signal tower (our own design: a tall banded pylon with a halo head and one light
 * eye, never a figure). On GO the head turns away and the eye glows green; on the eye charge it swings round to face
 * the field and pulses amber; on STOP the eye burns red and a scan fan sweeps the field with a bright ground line.
 * Fog hides the head in mist banks; the mirage shimmers it. Built once, animated from the frame's light state.
 */
import * as THREE from 'three';
import { LIGHT } from './frames';

const C = { green: new THREE.Color('#3df58a'), amber: new THREE.Color('#ffb020'), red: new THREE.Color('#ff2238'), off: new THREE.Color('#2a3040'), white: new THREE.Color('#ffffff') };

function fanMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: { uColor: { value: new THREE.Color('#ff2238') }, uI: { value: 0 }, uT: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 uColor; uniform float uI; uniform float uT; varying vec2 vUv;
      void main(){
        float along = vUv.y; float across = abs(vUv.x - 0.5) * 2.0;
        float core = (1.0 - smoothstep(0.0, 1.0, across));
        float streak = 0.75 + 0.25 * sin(along * 40.0 - uT * 18.0);
        float a = core * core * (0.25 + 0.75 * along) * streak * uI;
        gl_FragColor = vec4(uColor * (1.2 + core * 1.5), a * 0.55);
      }`,
  });
}

function lineMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { uColor: { value: new THREE.Color('#ff2238') }, uI: { value: 0 }, uT: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 uColor; uniform float uI; uniform float uT; varying vec2 vUv;
      void main(){
        float d = abs(vUv.y - 0.5) * 2.0;
        float a = ((1.0 - smoothstep(0.0, 1.0, d)) * 0.6 + (1.0 - smoothstep(0.0, 0.25, d))) * uI;
        float dash = 0.8 + 0.2 * step(0.5, fract(vUv.x * 30.0 - uT * 4.0));
        gl_FragColor = vec4(uColor * 2.0, a * dash);
      }`,
  });
}

function mistMaterial(color: string) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { uColor: { value: new THREE.Color(color) }, uT: { value: 0 }, uA: { value: 0.85 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 uColor; uniform float uT; uniform float uA; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec2 c = vUv - 0.5; float r = length(c) * 2.0;
        float m = n(vUv * 3.0 + vec2(uT * 0.05, uT * 0.02)) * 0.6 + n(vUv * 7.0 - uT * 0.04) * 0.4;
        float a = (1.0 - smoothstep(0.2, 1.0, r)) * (0.45 + 0.55 * m) * uA;
        gl_FragColor = vec4(uColor, a);
      }`,
  });
}

export class Sentinel {
  readonly group = new THREE.Group();
  private head = new THREE.Group();
  private eyeMat: THREE.MeshBasicMaterial;
  private irisMat: THREE.MeshBasicMaterial;
  private bandMat: THREE.MeshBasicMaterial;
  private haloMat: THREE.MeshBasicMaterial;
  private fan: THREE.Mesh;
  private fanMat: THREE.ShaderMaterial;
  private line: THREE.Mesh;
  private lineMat: THREE.ShaderMaterial;
  private glowSprite: THREE.Sprite;
  private glowMat: THREE.SpriteMaterial;
  private light: THREE.PointLight;
  private mists: THREE.Mesh[] = [];
  private mistMat: THREE.ShaderMaterial | null = null;
  private bands: THREE.Mesh[] = [];
  private disposables: { dispose(): void }[] = [];
  private headYaw = Math.PI;
  private col = new THREE.Color();
  /** eye world position (for cameras) */
  readonly eye = new THREE.Vector3();
  readonly height: number;

  constructor(glowTex: THREE.Texture, opts: { fieldLength: number; fieldWidth: number; metal: string; accent: string; fog: boolean; low: boolean; scale?: number }) {
    const k = opts.scale ?? 1;
    const H = 17 * k;
    this.height = H;
    const g = this.group;
    const metal = new THREE.MeshStandardMaterial({ color: opts.metal, roughness: 0.32, metalness: 0.85, envMapIntensity: 1.1 });
    const dark = new THREE.MeshStandardMaterial({ color: '#0c0f16', roughness: 0.2, metalness: 0.9, envMapIntensity: 1.2 });
    this.bandMat = new THREE.MeshBasicMaterial({ color: C.green, toneMapped: false });
    this.haloMat = new THREE.MeshBasicMaterial({ color: opts.accent, toneMapped: false });
    this.disposables.push(metal, dark, this.bandMat, this.haloMat);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = g) => { const m = new THREE.Mesh(geo, mat); parent.add(m); this.disposables.push(geo); return m; };
    // plinth with three stepped tiers
    for (let s = 0; s < 3; s++) add(new THREE.CylinderGeometry((4.2 - s * 0.9) * k, (4.4 - s * 0.9) * k, 0.45 * k, opts.low ? 24 : 48), s === 1 ? dark : metal).position.y = (0.22 + s * 0.45) * k;
    // banded pylon: four tapering sections split by light bands
    const secs = 4;
    let y = 1.35 * k;
    for (let s = 0; s < secs; s++) {
      const h = 2.9 * k, r0 = (1.25 - s * 0.16) * k, r1 = (1.12 - s * 0.16) * k;
      add(new THREE.CylinderGeometry(r1, r0, h, opts.low ? 8 : 8, 1), s % 2 ? dark : metal).position.y = y + h / 2;
      y += h;
      const band = add(new THREE.CylinderGeometry(r1 * 1.05, r1 * 1.05, 0.22 * k, opts.low ? 8 : 8, 1, true), this.bandMat);
      band.position.y = y + 0.11 * k;
      this.bands.push(band);
      y += 0.22 * k;
    }
    // neck and collar
    add(new THREE.CylinderGeometry(0.42 * k, 0.6 * k, 1.4 * k, 16), dark).position.y = y + 0.7 * k;
    y += 1.4 * k;
    this.head.position.y = y + 1.5 * k;
    g.add(this.head);
    // head: a halo ring around a deep socket and one big lens eye
    const halo = add(new THREE.TorusGeometry(1.75 * k, 0.24 * k, opts.low ? 8 : 14, opts.low ? 32 : 64), metal, this.head);
    halo.rotation.y = Math.PI / 2;
    const haloGlow = add(new THREE.TorusGeometry(1.98 * k, 0.05 * k, 6, opts.low ? 32 : 64), this.haloMat, this.head);
    haloGlow.rotation.y = Math.PI / 2;
    const shell = add(new THREE.SphereGeometry(1.45 * k, opts.low ? 18 : 32, opts.low ? 12 : 20, 0, Math.PI * 2, 0, Math.PI), dark, this.head);
    shell.scale.set(0.8, 1, 1);
    this.eyeMat = new THREE.MeshBasicMaterial({ color: C.green, toneMapped: false });
    this.irisMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
    this.disposables.push(this.eyeMat, this.irisMat);
    const eye = add(new THREE.SphereGeometry(0.95 * k, opts.low ? 18 : 32, opts.low ? 12 : 20), this.eyeMat, this.head);
    eye.position.x = -0.62 * k;
    eye.scale.set(0.5, 1, 1);
    const iris = add(new THREE.CircleGeometry(0.36 * k, 32), this.irisMat, this.head);
    iris.position.x = -1.11 * k; iris.rotation.y = -Math.PI / 2;
    // twin antenna blades
    for (const side of [-1, 1]) {
      const blade = add(new THREE.BoxGeometry(0.22 * k, 3.6 * k, 0.5 * k), metal, this.head);
      blade.position.set(0.3 * k, 1.2 * k, side * 1.95 * k); blade.rotation.x = side * 0.32;
      const tip = add(new THREE.SphereGeometry(0.16 * k, 12, 8), this.haloMat, this.head);
      tip.position.set(0.3 * k, 2.95 * k, side * 2.5 * k);
    }
    // glow halo sprite around the eye (bloom does the rest)
    this.glowMat = new THREE.SpriteMaterial({ map: glowTex, color: C.green, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false });
    this.glowSprite = new THREE.Sprite(this.glowMat);
    this.glowSprite.scale.setScalar(7 * k);
    this.glowSprite.position.x = -1.2 * k;
    this.head.add(this.glowSprite);
    this.disposables.push(this.glowMat);
    this.light = new THREE.PointLight('#3df58a', 0, 90 * k, 1.4);
    this.light.position.set(-3 * k, 0, 0);
    this.head.add(this.light);
    // scan fan: a flat wedge from the eye down the field (sweeps side to side on STOP)
    this.fanMat = fanMaterial();
    const L = opts.fieldLength + 12, W = opts.fieldWidth * 0.45;
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -L, -this.head.position.y, -W, -L, -this.head.position.y, W], 3));
    fg.setAttribute('uv', new THREE.Float32BufferAttribute([0.5, 0, 0, 1, 1, 1], 2));
    this.fan = new THREE.Mesh(fg, this.fanMat);
    this.fan.frustumCulled = false;
    this.fan.renderOrder = 9;
    this.fan.position.copy(this.head.position).add(new THREE.Vector3(-1.1 * k, 0, 0));
    g.add(this.fan);
    this.disposables.push(fg, this.fanMat);
    // ground scan line across the full width, sweeping from the line to the start and back
    this.lineMat = lineMaterial();
    const lg = new THREE.PlaneGeometry(1.4, opts.fieldWidth + 2); lg.rotateX(-Math.PI / 2); lg.rotateY(Math.PI / 2);
    this.line = new THREE.Mesh(lg, this.lineMat);
    this.line.renderOrder = 6;
    this.line.position.y = 0.06;
    g.add(this.line);
    this.disposables.push(lg, this.lineMat);
    // fog banks around the head (Cherry Garden: the tower is hidden)
    if (opts.fog) {
      this.mistMat = mistMaterial('#eadde4');
      this.disposables.push(this.mistMat);
      for (let m = 0; m < (opts.low ? 4 : 8); m++) {
        const geo = new THREE.PlaneGeometry(16 * k, 11 * k);
        const mesh = new THREE.Mesh(geo, this.mistMat);
        const a = (m / 8) * Math.PI * 2;
        mesh.position.set(Math.cos(a) * 2.2 * k - 1.5 * k, this.head.position.y - 1 * k + (m % 3) * 1.6 * k, Math.sin(a) * 3 * k);
        mesh.rotation.y = -Math.PI / 2 + (m % 2 ? 0.25 : -0.25);
        mesh.renderOrder = 12;
        g.add(mesh);
        this.mists.push(mesh);
        this.disposables.push(geo);
      }
    }
  }

  /**
   * light: LIGHT state, lightT: seconds in that state, wall: real time, fieldLength: metres from the tower to the
   * start (the scan line sweeps that far), mirage: shimmer amount 0..1, camera: mists face it
   */
  update(light: number, lightT: number, wall: number, dt: number, fieldSpan: number, mirage: number, camera: THREE.Camera | null, active: boolean) {
    // head: looks away on GO, swings round on the charge / warning, locked on STOP
    const facing = light === LIGHT.Charge || light === LIGHT.Cue || light === LIGHT.Red || light === LIGHT.Flicker;
    const want = !active || light === LIGHT.Off ? 0 : facing ? 0 : Math.PI;
    const speed = facing ? 9 : 2.2;
    this.headYaw += (want - this.headYaw) * Math.min(1, dt * speed);
    const scan = light === LIGHT.Red ? Math.sin(lightT * 2.4) * 0.12 : 0;
    this.head.rotation.y = this.headYaw + scan;
    // eye colour
    const pulse = 0.5 + 0.5 * Math.sin(wall * 18);
    let col = C.off, inten = 0.4;
    switch (light) {
      case LIGHT.Green: case LIGHT.Fake: col = C.green; inten = 1; break;
      case LIGHT.Charge: col = C.amber; inten = 0.7 + pulse * 0.6; break;
      case LIGHT.Flicker: col = Math.sin(wall * 40) > 0 ? C.amber : C.green; inten = 1.1; break;
      case LIGHT.Cue: col = C.amber; inten = 1.1 + pulse * 0.5; break;
      case LIGHT.Red: col = C.red; inten = 1.6; break;
      default: col = active ? C.green : C.off; inten = active ? 0.6 : 0.3;
    }
    // mirage: heat shimmer flickers the eye brightness a little
    if (mirage > 0) inten *= 1 - mirage * 0.25 * (0.5 + 0.5 * Math.sin(wall * 23 + Math.sin(wall * 7) * 3));
    this.col.copy(col).multiplyScalar(inten);
    this.eyeMat.color.copy(this.col).multiplyScalar(1.6);
    this.irisMat.color.copy(C.white).lerp(col, 0.35).multiplyScalar(1 + inten);
    this.bandMat.color.copy(col).multiplyScalar(0.6 + inten * 0.8);
    // charge: the bands light top down in sequence
    this.bands.forEach((b, k) => { b.visible = light !== LIGHT.Charge || lightT * 16 > this.bands.length - 1 - k; });
    this.glowMat.color.copy(col).multiplyScalar(0.55 + inten * 0.45);
    this.glowSprite.scale.setScalar((6 + inten * 2.5) * (this.height / 17));
    this.light.color.copy(col);
    this.light.intensity = active ? 6 * inten : 0;
    // STOP: the scan fan sweeps and the ground line runs down the field
    const red = light === LIGHT.Red;
    const fi = red ? Math.min(1, lightT * 6) : 0;
    this.fanMat.uniforms.uI.value += (fi - this.fanMat.uniforms.uI.value) * Math.min(1, dt * 12);
    this.fanMat.uniforms.uT.value = wall;
    this.fan.rotation.y = this.headYaw + Math.sin(lightT * 2.4) * 0.28;
    this.fan.visible = this.fanMat.uniforms.uI.value > 0.01;
    this.lineMat.uniforms.uI.value = red ? Math.min(1, lightT * 5) : 0;
    this.lineMat.uniforms.uT.value = wall;
    this.line.visible = red;
    if (red) { const u = (lightT * 0.55) % 2; const v = u < 1 ? u : 2 - u; this.line.position.x = -6 - v * fieldSpan; }
    this.eye.set(-1.2, this.head.position.y, 0);
    this.group.localToWorld(this.eye);
    if (this.mistMat) {
      this.mistMat.uniforms.uT.value = wall;
      if (camera) for (const m of this.mists) m.quaternion.copy(camera.quaternion);
    }
  }

  dispose() { for (const d of this.disposables) d.dispose(); }
}
