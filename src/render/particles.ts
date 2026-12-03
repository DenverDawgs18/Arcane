// One big pooled particle system: a single THREE.Points draw call, ring-buffer allocation,
// typed arrays only (no per-particle objects, no garbage during play).

import * as THREE from 'three';

const VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  uniform float uScale;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uScale / max(0.5, -mv.z);
    vAlpha = aAlpha;
    vColor = aColor;
  }
`;

const FRAG = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float d = dot(p, p);
    if (d > 1.0) discard;
    float core = exp(-d * 6.0);
    float halo = (1.0 - d) * 0.35;
    gl_FragColor = vec4(vColor * (core * 1.6 + halo), (core + halo) * vAlpha);
  }
`;

export interface EmitOptions {
  count: number;
  x: number;
  y: number;
  z: number;
  color: THREE.Color;
  /** Second colour; each particle picks a random mix. */
  color2?: THREE.Color;
  speed: number;
  speedJitter?: number;
  size: number;
  sizeJitter?: number;
  life: number;
  lifeJitter?: number;
  drag?: number;
  gravity?: number;
  /** Bias direction (normalized) and how much the burst follows it (0 = sphere). */
  dir?: { x: number; y: number; z: number };
  spread?: number;
  /** Positional jitter radius. */
  radius?: number;
  /** Shrink to zero over life (default true). */
  shrink?: boolean;
}

export class Particles {
  readonly points: THREE.Points;
  private readonly n: number;
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private size0: Float32Array;
  private drag: Float32Array;
  private grav: Float32Array;
  private shrink: Uint8Array;
  private head = 0;
  private geo: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;
  /** Emission multiplier from the quality preset. */
  density = 1;
  private tmpColor = new THREE.Color();

  constructor(capacity = 6000) {
    this.n = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.size0 = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.grav = new Float32Array(capacity);
    this.shrink = new Uint8Array(capacity);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -100), 1000);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uScale: { value: 300 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
  }

  setViewportHeight(h: number): void {
    this.mat.uniforms.uScale.value = h * 0.5;
  }

  emit(o: EmitOptions): void {
    const count = Math.max(1, Math.round(o.count * this.density));
    const sj = o.speedJitter ?? 0.5;
    const zj = o.sizeJitter ?? 0.5;
    const lj = o.lifeJitter ?? 0.4;
    const spread = o.spread ?? 1;
    const rad = o.radius ?? 0;
    for (let k = 0; k < count; k++) {
      const i = this.head;
      this.head = (this.head + 1) % this.n;
      // Random direction on the sphere, optionally biased.
      let dx = Math.random() * 2 - 1, dy = Math.random() * 2 - 1, dz = Math.random() * 2 - 1;
      const l = Math.hypot(dx, dy, dz) || 1;
      dx /= l; dy /= l; dz /= l;
      if (o.dir) {
        dx = o.dir.x * (1 - spread) + dx * spread;
        dy = o.dir.y * (1 - spread) + dy * spread;
        dz = o.dir.z * (1 - spread) + dz * spread;
      }
      const sp = o.speed * (1 - sj + Math.random() * sj * 2);
      const i3 = i * 3;
      this.pos[i3] = o.x + (Math.random() - 0.5) * rad * 2;
      this.pos[i3 + 1] = o.y + (Math.random() - 0.5) * rad * 2;
      this.pos[i3 + 2] = o.z + (Math.random() - 0.5) * rad * 2;
      this.vel[i3] = dx * sp;
      this.vel[i3 + 1] = dy * sp;
      this.vel[i3 + 2] = dz * sp;
      const c = o.color2 ? this.tmpColor.copy(o.color).lerp(o.color2, Math.random()) : o.color;
      this.col[i3] = c.r;
      this.col[i3 + 1] = c.g;
      this.col[i3 + 2] = c.b;
      const lf = o.life * (1 - lj + Math.random() * lj * 2);
      this.life[i] = lf;
      this.maxLife[i] = lf;
      const s = o.size * (1 - zj + Math.random() * zj * 2);
      this.size0[i] = s;
      this.size[i] = s;
      this.alpha[i] = 1;
      this.drag[i] = o.drag ?? 2;
      this.grav[i] = o.gravity ?? 0;
      this.shrink[i] = o.shrink === false ? 0 : 1;
    }
  }

  update(dt: number): void {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const i3 = i * 3;
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      const damp = Math.exp(-this.drag[i] * dt);
      this.vel[i3] *= damp;
      this.vel[i3 + 1] = this.vel[i3 + 1] * damp - this.grav[i] * dt;
      this.vel[i3 + 2] *= damp;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      const k = this.life[i] / this.maxLife[i];
      this.alpha[i] = k < 0.3 ? k / 0.3 : 1;
      this.size[i] = this.shrink[i] ? this.size0[i] * (0.3 + 0.7 * k) : this.size0[i];
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  clear(): void {
    this.life.fill(0);
    this.alpha.fill(0);
    this.size.fill(0);
  }
}
