// The arcane void: a receding tunnel of rune rings, a neon grid floor, drifting star dust and
// a giant slowly turning sigil far away. Everything procedural.

import * as THREE from 'three';
import { PALETTE, runeRingGeometry } from './views';

const GRID_VERT = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const GRID_FRAG = /* glsl */ `
  varying vec3 vWorld;
  uniform float uTime;
  uniform float uScroll;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uPulse;
  float line(float v, float w) {
    float d = abs(fract(v) - 0.5);
    float fw = fwidth(v);
    return 1.0 - smoothstep(w, w + fw * 1.5, d);
  }
  void main() {
    vec2 p = vec2(vWorld.x / 4.0, (vWorld.z + uScroll) / 4.0);
    float g = max(line(p.x + 0.5, 0.48), line(p.y + 0.5, 0.48));
    float dist = -vWorld.z;
    float fade = exp(-dist * 0.016) * smoothstep(8.0, 40.0, dist);
    float side = smoothstep(70.0, 10.0, abs(vWorld.x));
    vec3 col = mix(uColorA, uColorB, smoothstep(0.0, 120.0, dist));
    float glow = g * fade * side * (0.32 + uPulse * 0.4);
    gl_FragColor = vec4(col * glow, glow);
  }
`;

export class Environment {
  readonly group = new THREE.Group();
  private rings: THREE.LineSegments[] = [];
  private sigil: THREE.LineSegments;
  private sigil2: THREE.LineSegments;
  private dust: THREE.Points;
  private dustPos: Float32Array;
  private grid: THREE.Mesh;
  private gridMat: THREE.ShaderMaterial;
  private ceil: THREE.Mesh;
  private scroll = 0;
  /** Units per second the world flows toward the camera. */
  speed = 9;
  pulse = 0;

  constructor() {
    // Tunnel of rune rings
    const ringGeo = runeRingGeometry(40, 18, 0);
    for (let i = 0; i < 18; i++) {
      const c = i % 3 === 0 ? PALETTE.magenta : i % 3 === 1 ? PALETTE.violet : PALETTE.cyan;
      const m = new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, fog: true });
      const r = new THREE.LineSegments(ringGeo, m);
      r.position.z = -i * 14;
      r.rotation.z = i * 0.37;
      r.scale.set(1.35, 0.8, 1);
      this.rings.push(r);
      this.group.add(r);
    }

    // Far sigils
    const sg = runeRingGeometry(60, 60, 7);
    this.sigil = new THREE.LineSegments(
      sg,
      new THREE.LineBasicMaterial({ color: PALETTE.violet, transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    this.sigil.position.set(0, 4, -260);
    this.group.add(this.sigil);
    this.sigil2 = new THREE.LineSegments(
      runeRingGeometry(38, 30, 5),
      new THREE.LineBasicMaterial({ color: PALETTE.cyan, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    this.sigil2.position.set(0, 4, -250);
    this.group.add(this.sigil2);

    // Grid floor (and a faint mirrored ceiling)
    this.gridMat = new THREE.ShaderMaterial({
      vertexShader: GRID_VERT,
      fragmentShader: GRID_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uScroll: { value: 0 },
        uColorA: { value: PALETTE.cyan.clone() },
        uColorB: { value: PALETTE.magenta.clone() },
        uPulse: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const plane = new THREE.PlaneGeometry(240, 320, 1, 1);
    this.grid = new THREE.Mesh(plane, this.gridMat);
    this.grid.rotation.x = -Math.PI / 2;
    this.grid.position.set(0, -11, -150);
    this.group.add(this.grid);
    const ceilMat = this.gridMat.clone();
    ceilMat.uniforms = THREE.UniformsUtils.clone(this.gridMat.uniforms);
    ceilMat.uniforms.uColorA.value = PALETTE.violet.clone().multiplyScalar(0.4);
    ceilMat.uniforms.uColorB.value = PALETTE.violet.clone().multiplyScalar(0.3);
    this.ceil = new THREE.Mesh(plane, ceilMat);
    this.ceil.rotation.x = Math.PI / 2;
    this.ceil.position.set(0, 26, -150);
    this.group.add(this.ceil);

    // Star dust
    const N = 1400;
    this.dustPos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      this.dustPos[i * 3] = (Math.random() - 0.5) * 160;
      this.dustPos[i * 3 + 1] = (Math.random() - 0.5) * 80;
      this.dustPos[i * 3 + 2] = -Math.random() * 240;
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(this.dustPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.dust = new THREE.Points(
      dg,
      new THREE.PointsMaterial({ color: 0x9fd8ff, size: 0.2, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }),
    );
    this.dust.frustumCulled = false;
    this.group.add(this.dust);
  }

  update(dt: number, time: number): void {
    const d = this.speed * dt;
    this.scroll += d;
    for (const r of this.rings) {
      r.position.z += d;
      r.rotation.z += dt * 0.05;
      if (r.position.z > 6) r.position.z -= 18 * 14;
      const m = r.material as THREE.LineBasicMaterial;
      // Fade in from the depths and out right before passing the camera.
      const z = -r.position.z;
      m.opacity = Math.min(1, z / 30) * Math.min(1, (250 - z) / 80) * (0.12 + this.pulse * 0.25);
    }
    this.sigil.rotation.z = time * 0.03;
    this.sigil2.rotation.z = -time * 0.05;
    this.gridMat.uniforms.uScroll.value = this.scroll;
    this.gridMat.uniforms.uTime.value = time;
    this.gridMat.uniforms.uPulse.value = this.pulse;
    (this.ceil.material as THREE.ShaderMaterial).uniforms.uScroll.value = this.scroll * 0.6;
    const p = this.dustPos;
    const dd = d * 2.2;
    for (let i = 2; i < p.length; i += 3) {
      p[i] += dd;
      if (p[i] > 2) p[i] -= 240;
    }
    (this.dust.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.pulse = Math.max(0, this.pulse - dt * 2.5);
  }
}
