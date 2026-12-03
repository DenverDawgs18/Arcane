// Procedural low-poly backdrops for each act: a village green, the Darkwood, the Barrow Crypt
// and Castle Ashenmoor. Each provides its own fog, sky, lights and flickering fire.

import * as THREE from 'three';
import type { Quality } from '../settings';

export type SceneKind = 'village' | 'forest' | 'crypt' | 'castle';

interface Flame {
  light: THREE.PointLight | null;
  mesh: THREE.Mesh;
  base: number;
  phase: number;
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const flat = (color: number, o: { emissive?: number; ei?: number; rough?: number; metal?: number } = {}) =>
  new THREE.MeshStandardMaterial({
    color,
    flatShading: true,
    roughness: o.rough ?? 0.95,
    metalness: o.metal ?? 0,
    emissive: new THREE.Color(o.emissive ?? 0),
    emissiveIntensity: o.ei ?? 1,
  });

export class Scenery {
  readonly group = new THREE.Group();
  kind: SceneKind = 'village';
  fogColor = new THREE.Color();
  fogDensity = 0.03;
  private flames: Flame[] = [];
  private motes: THREE.Points | null = null;
  private moteBase: Float32Array | null = null;
  private hemi = new THREE.HemisphereLight(0x8090b0, 0x201810, 0.6);
  private moon = new THREE.DirectionalLight(0x9db4ff, 0.6);
  /** Warm key light on the foe (front, upper right) and a cool rim light from behind. */
  private key = new THREE.DirectionalLight(0xffa860, 2);
  private rim = new THREE.DirectionalLight(0x9db4ff, 1.4);
  private sky: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private quality: Quality = 'high';

  constructor() {
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { uTop: { value: new THREE.Color() }, uBot: { value: new THREE.Color() }, uStars: { value: 0 }, uTime: { value: 0 } },
      vertexShader: /* glsl */ `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec3 vDir; uniform vec3 uTop; uniform vec3 uBot; uniform float uStars; uniform float uTime;
        float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }
        void main(){
          float y = clamp(vDir.y*1.4+0.15, 0.0, 1.0);
          vec3 c = mix(uBot, uTop, y);
          vec3 q = floor(vDir*220.0);
          float s = step(0.996, h(q)) * smoothstep(0.05, 0.4, vDir.y) * uStars;
          c += s * (0.6 + 0.4*sin(uTime*2.0 + h(q)*40.0));
          gl_FragColor = vec4(c,1.0);
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(120, 24, 12), this.skyMat);
    this.moon.position.set(-6, 12, 4);
    this.key.position.set(3, 5, 7);
    this.rim.position.set(-2, 4, -6);
  }

  /** Lights + sky are owned by the scenery but must be added to the scene once. */
  attach(scene: THREE.Scene): void {
    scene.add(this.group, this.hemi, this.moon, this.key, this.rim, this.sky);
  }

  setQuality(q: Quality): void {
    this.quality = q;
    if (this.kind) this.build(this.kind);
  }

  build(kind: SceneKind): void {
    this.kind = kind;
    for (const c of [...this.group.children]) {
      this.group.remove(c);
      c.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
    }
    this.flames = [];
    this.motes = null;
    const r = rng(kind.length * 977 + 13);
    switch (kind) {
      case 'village':
        this.village(r);
        break;
      case 'forest':
        this.forest(r);
        break;
      case 'crypt':
        this.crypt(r);
        break;
      case 'castle':
        this.castle(r);
        break;
    }
  }

  private ground(color: number, color2: number, r: () => number, size = 60): void {
    const geo = new THREE.PlaneGeometry(size, size, 40, 40);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const cols: number[] = [];
    const a = new THREE.Color(color), b = new THREE.Color(color2), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const d = Math.hypot(x, z - 2);
      pos.setY(i, d > 6 ? (r() - 0.3) * 0.25 * Math.min(1, (d - 6) / 6) : 0);
      c.copy(a).lerp(b, r());
      cols.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }));
    m.receiveShadow = true;
    this.group.add(m);
  }

  private flame(x: number, y: number, z: number, size: number, color: number, intensity: number, withLight: boolean): void {
    const mesh = new THREE.Mesh(new THREE.ConeGeometry(size * 0.5, size * 1.4, 5), new THREE.MeshBasicMaterial({ color, fog: false }));
    mesh.position.set(x, y + size * 0.6, z);
    this.group.add(mesh);
    const glow = new THREE.Mesh(new THREE.IcosahedronGeometry(size * 0.22, 1), new THREE.MeshBasicMaterial({ color: 0xffd090, fog: false }));
    glow.position.set(0, -size * 0.3, 0);
    mesh.add(glow);
    let light: THREE.PointLight | null = null;
    if (withLight && this.quality !== 'low') {
      light = new THREE.PointLight(color, intensity, 9, 1.8);
      light.position.set(x, y + size, z);
      this.group.add(light);
    }
    this.flames.push({ light, mesh, base: intensity, phase: Math.random() * 10 });
  }

  private torch(x: number, z: number, h = 1.6, light = true): void {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, h, 5), flat(0x3a2818));
    post.position.set(x, h / 2, z);
    this.group.add(post);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.08, 0.16, 6), flat(0x2a2a2a, { metal: 0.5 }));
    cup.position.set(x, h, z);
    this.group.add(cup);
    this.flame(x, h + 0.05, z, 0.28, 0xff8a30, 6, light);
  }

  private addMotes(count: number, color: number, area: { x: number; y: number; z: number; zOff: number }, size: number): void {
    const geo = new THREE.BufferGeometry();
    const p = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      p[i * 3] = (Math.random() - 0.5) * area.x;
      p[i * 3 + 1] = Math.random() * area.y + 0.2;
      p[i * 3 + 2] = (Math.random() - 0.5) * area.z + area.zOff;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    this.moteBase = p.slice();
    const mat = new THREE.PointsMaterial({ color, size, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
    this.motes = new THREE.Points(geo, mat);
    this.group.add(this.motes);
  }

  private palette(o: { fog: number; density: number; top: number; bot: number; stars: number; hemiSky: number; hemiGround: number; hemiI: number; moon: number; moonI: number; key: number; keyI: number }): void {
    this.fogColor.set(o.fog);
    this.fogDensity = o.density;
    this.skyMat.uniforms.uTop.value.set(o.top);
    this.skyMat.uniforms.uBot.value.set(o.bot);
    this.skyMat.uniforms.uStars.value = o.stars;
    this.hemi.color.set(o.hemiSky);
    this.hemi.groundColor.set(o.hemiGround);
    this.hemi.intensity = o.hemiI;
    this.moon.color.set(o.moon);
    this.moon.intensity = o.moonI;
    this.key.color.set(o.key);
    this.key.intensity = o.keyI;
    this.rim.color.set(o.moon);
    this.rim.intensity = 0.6 + o.moonI * 1.6;
  }

  private tree(x: number, z: number, h: number, r: () => number, leaf: number, trunk: number): void {
    const g = new THREE.Group();
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.12 * h * 0.3, 0.2 * h * 0.3, h * 0.45, 5), flat(trunk));
    t.position.y = h * 0.22;
    g.add(t);
    const lm = flat(leaf);
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(h * (0.32 - i * 0.07), h * 0.45, 6), lm);
      c.position.y = h * (0.42 + i * 0.2);
      c.rotation.y = r() * 3;
      g.add(c);
    }
    g.position.set(x, 0, z);
    g.rotation.z = (r() - 0.5) * 0.08;
    this.group.add(g);
  }

  private village(r: () => number): void {
    this.palette({ fog: 0x3a2e3e, density: 0.028, top: 0x1c1a3a, bot: 0xb0604a, stars: 0.5, hemiSky: 0x9a8ab0, hemiGround: 0x2a2018, hemiI: 1.44, moon: 0xffc8a0, moonI: 0.9, key: 0xffa860, keyI: 2.75 });
    this.ground(0x4a5a2c, 0x5c6a34, r);
    // fence + cottages
    const wood = flat(0x6a4a2c);
    for (let i = -6; i <= 6; i++) {
      if (Math.abs(i) < 2) continue;
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.8, 0.1), wood);
      p.position.set(i * 0.9, 0.4, -3.5);
      this.group.add(p);
    }
    const rail = new THREE.Mesh(new THREE.BoxGeometry(11, 0.08, 0.06), wood);
    rail.position.set(0, 0.6, -3.5);
    this.group.add(rail);
    for (const [x, z, ry] of [[-7, -9, 0.4], [6.5, -10, -0.3], [-12, -4, 1.1], [12, -6, -1.0]] as const) {
      const house = new THREE.Group();
      const walls = new THREE.Mesh(new THREE.BoxGeometry(3, 2, 2.6), flat(0xc8b896));
      walls.position.y = 1;
      house.add(walls);
      const beams = flat(0x4a3220);
      for (const bx of [-1.45, 1.45]) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2, 2.66), beams);
        b.position.set(bx, 1, 0);
        house.add(b);
      }
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.4, 1.6, 4), flat(0x8a6a3a));
      roof.position.y = 2.8;
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(1, 1, 0.85);
      house.add(roof);
      const win = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ color: 0xffc070 }));
      win.position.set(0.6, 1.2, 1.31);
      house.add(win);
      house.position.set(x, 0, z);
      house.rotation.y = ry;
      this.group.add(house);
    }
    for (let i = 0; i < 14; i++) {
      const x = (r() - 0.5) * 50, z = -14 - r() * 20;
      this.tree(x, z, 4 + r() * 3, r, 0x2a3a22, 0x3a2a1a);
    }
    this.torch(-2.6, 0.8);
    this.torch(2.6, 0.8);
    this.addMotes(60, 0xffd080, { x: 16, y: 4, z: 10, zOff: -2 }, 0.06);
  }

  private forest(r: () => number): void {
    this.palette({ fog: 0x0f1a1a, density: 0.06, top: 0x060c14, bot: 0x1a2a2a, stars: 1, hemiSky: 0x6a8aa0, hemiGround: 0x10140c, hemiI: 0.88, moon: 0xa8c0ff, moonI: 0.9, key: 0xff9850, keyI: 2.25 });
    this.ground(0x1e2a16, 0x2a3618, r);
    for (let i = 0; i < 70; i++) {
      const a = r() * Math.PI * 2;
      const d = 6 + r() * 26;
      const x = Math.cos(a) * d, z = Math.sin(a) * d - 4;
      if (z > -2 && Math.abs(x) < 10) continue;
      this.tree(x, z, 4 + r() * 6, r, r() < 0.5 ? 0x18301e : 0x1e3a24, 0x2a1e14);
    }
    // stones, mushrooms, a broken signpost
    const stone = flat(0x4a4e52);
    for (let i = 0; i < 18; i++) {
      const s = new THREE.Mesh(new THREE.DodecahedronGeometry(0.15 + r() * 0.35, 0), stone);
      s.position.set((r() - 0.5) * 14, 0.05, -r() * 8 + 2);
      s.rotation.set(r() * 3, r() * 3, 0);
      this.group.add(s);
    }
    const shroom = flat(0xb02a2a, { emissive: 0x401010, ei: 0.5 });
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2), shroom);
      m.position.set((r() - 0.5) * 9, 0.1, -r() * 5 + 1.5);
      this.group.add(m);
    }
    // campfire beside the path
    const logs = flat(0x3a2414);
    for (let i = 0; i < 4; i++) {
      const l = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.7, 5), logs);
      l.position.set(-3.2, 0.08, 1.2);
      l.rotation.set(Math.PI / 2, (i / 4) * Math.PI, 0);
      this.group.add(l);
    }
    this.flame(-3.2, 0.1, 1.2, 0.5, 0xff7a20, 14, true);
    // moon
    const moon = new THREE.Mesh(new THREE.CircleGeometry(4, 20), new THREE.MeshBasicMaterial({ color: 0xe8ecff, fog: false }));
    moon.position.set(-18, 26, -80);
    moon.lookAt(0, 1.6, 8);
    this.group.add(moon);
    this.addMotes(90, 0xc8ff6a, { x: 18, y: 4, z: 14, zOff: -2 }, 0.07);
  }

  private crypt(r: () => number): void {
    this.palette({ fog: 0x0c0a12, density: 0.075, top: 0x050408, bot: 0x0c0a12, stars: 0, hemiSky: 0x6a6a90, hemiGround: 0x0a0806, hemiI: 0.72, moon: 0x8aa0d0, moonI: 0.25, key: 0xffa860, keyI: 2.0 });
    this.ground(0x2a2826, 0x34302c, r);
    // flagstone grid lines
    const lines = new THREE.GridHelper(40, 40, 0x141210, 0x141210);
    lines.position.y = 0.01;
    this.group.add(lines);
    const stone = flat(0x55524e), dark = flat(0x3a3834);
    // two rows of pillars + arches
    for (let i = 0; i < 5; i++) {
      for (const s of [-1, 1]) {
        const z = 2 - i * 4;
        const x = s * 4.2;
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 6, 8), stone);
        p.position.set(x, 3, z);
        this.group.add(p);
        const base = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.4, 1.2), dark);
        base.position.set(x, 0.2, z);
        this.group.add(base);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 1.2), dark);
        cap.position.set(x, 6, z);
        this.group.add(cap);
        if (i % 2 === 0) this.torch(x - s * 0.7, z, 2.4, i < 3);
      }
      const arch = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.35, 5, 12, Math.PI), stone);
      arch.position.set(0, 6, 2 - i * 4);
      this.group.add(arch);
    }
    // back wall, sarcophagi, candles, bones
    const wall = new THREE.Mesh(new THREE.BoxGeometry(20, 12, 1), dark);
    wall.position.set(0, 6, -18);
    this.group.add(wall);
    for (const [x, z] of [[-2.8, -2.5], [2.8, -5], [-2.6, -9]]) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(1, 0.8, 2.2), stone);
      s.position.set(x, 0.4, z);
      this.group.add(s);
      const lid = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.15, 2.3), dark);
      lid.position.set(x, 0.85, z);
      lid.rotation.y = (r() - 0.5) * 0.3;
      this.group.add(lid);
    }
    const wax = flat(0xe8dcc0);
    for (let i = 0; i < 14; i++) {
      const x = (r() < 0.5 ? -1 : 1) * (1.8 + r() * 1.5), z = 2 - r() * 10;
      const h = 0.15 + r() * 0.3;
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, h, 5), wax);
      c.position.set(x, h / 2, z);
      this.group.add(c);
      this.flame(x, h, z, 0.07, 0xffb050, 1, false);
    }
    const bone = flat(0xd8d0b8);
    for (let i = 0; i < 8; i++) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 4), bone);
      b.position.set((r() - 0.5) * 6, 0.03, 1 - r() * 6);
      b.rotation.set(Math.PI / 2, r() * 3, 0);
      this.group.add(b);
    }
    this.addMotes(70, 0x8ad8ff, { x: 10, y: 5, z: 14, zOff: -3 }, 0.05);
  }

  private castle(r: () => number): void {
    this.palette({ fog: 0x1a0c0a, density: 0.04, top: 0x0a0406, bot: 0x4a1a10, stars: 0.3, hemiSky: 0x9a7a70, hemiGround: 0x140a08, hemiI: 0.8, moon: 0xff9070, moonI: 0.45, key: 0xffa060, keyI: 2.5 });
    this.ground(0x3a3230, 0x443a36, r);
    const stone = flat(0x5a504a), dark = flat(0x3a322e);
    // throne hall walls
    for (const s of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 9, 30), stone);
      wall.position.set(s * 7, 4.5, -8);
      this.group.add(wall);
      for (let i = 0; i < 4; i++) {
        const z = 1 - i * 5;
        // red banners with a gold stripe
        const banner = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 3.6), new THREE.MeshStandardMaterial({ color: 0x7a1414, side: THREE.DoubleSide, flatShading: true, roughness: 1 }));
        banner.position.set(s * 6.45, 5, z);
        banner.rotation.y = -s * Math.PI / 2;
        this.group.add(banner);
        const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 3.6), new THREE.MeshStandardMaterial({ color: 0xc9a040, side: THREE.DoubleSide, metalness: 0.6, roughness: 0.5 }));
        stripe.position.set(s * 6.44, 5, z);
        stripe.rotation.y = -s * Math.PI / 2;
        this.group.add(stripe);
        // window slits
        const slit = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 1.8), new THREE.MeshBasicMaterial({ color: 0xff7040 }));
        slit.position.set(s * 6.45, 7.5, z - 2.5);
        slit.rotation.y = -s * Math.PI / 2;
        this.group.add(slit);
      }
    }
    // braziers
    for (const [x, z] of [[-3.6, 1.5], [3.6, 1.5], [-3.6, -6], [3.6, -6]]) {
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.2, 0.4, 8), flat(0x2a2422, { metal: 0.6, rough: 0.5 }));
      bowl.position.set(x, 1.1, z);
      this.group.add(bowl);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.2, 1, 6), dark);
      leg.position.set(x, 0.5, z);
      this.group.add(leg);
      this.flame(x, 1.25, z, 0.55, 0xff6a20, 10, z > 0);
    }
    // carpet, steps and a throne
    const carpet = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 26), flat(0x5a0f12));
    carpet.rotation.x = -Math.PI / 2;
    carpet.position.set(0, 0.02, -6);
    this.group.add(carpet);
    for (let i = 0; i < 3; i++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(8 - i, 0.3, 1.5), stone);
      step.position.set(0, 0.15 + i * 0.3, -13 - i * 1.2);
      this.group.add(step);
    }
    const throne = new THREE.Group();
    const gold = flat(0xb08a3a, { metal: 0.7, rough: 0.4 });
    const seat = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1.5), dark);
    seat.position.y = 0.5;
    throne.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 4, 0.4), dark);
    back.position.set(0, 2.5, -0.6);
    throne.add(back);
    for (const s of [-1, 0, 1]) {
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.8, 4), gold);
      sp.position.set(s * 0.8, 4.8 + (s === 0 ? 0.3 : 0), -0.6);
      throne.add(sp);
    }
    throne.position.set(0, 0.9, -17);
    this.group.add(throne);
    // piles of gold
    for (let i = 0; i < 12; i++) {
      const c = new THREE.Mesh(new THREE.DodecahedronGeometry(0.3 + r() * 0.4, 0), gold);
      c.position.set((r() - 0.5) * 9, 0.1, -13 - r() * 4);
      c.scale.y = 0.4;
      this.group.add(c);
    }
    this.addMotes(80, 0xff8a40, { x: 12, y: 6, z: 16, zOff: -4 }, 0.06);
  }

  update(t: number, dt: number): void {
    this.skyMat.uniforms.uTime.value = t;
    for (const f of this.flames) {
      const n = Math.sin(t * 11 + f.phase) * 0.5 + Math.sin(t * 17.3 + f.phase * 2) * 0.3 + Math.sin(t * 5.1 + f.phase) * 0.2;
      f.mesh.scale.set(1 + n * 0.08, 1 + n * 0.22, 1 + n * 0.08);
      f.mesh.rotation.y += dt * 2;
      if (f.light) f.light.intensity = f.base * (0.82 + n * 0.18);
    }
    if (this.motes && this.moteBase) {
      const p = this.motes.geometry.attributes.position as THREE.BufferAttribute;
      const a = p.array as Float32Array;
      const b = this.moteBase;
      for (let i = 0; i < a.length; i += 3) {
        const k = i * 0.37;
        a[i] = b[i] + Math.sin(t * 0.4 + k) * 0.6;
        a[i + 1] = b[i + 1] + Math.sin(t * 0.7 + k * 1.3) * 0.3;
        a[i + 2] = b[i + 2] + Math.cos(t * 0.3 + k) * 0.5;
      }
      p.needsUpdate = true;
      (this.motes.material as THREE.PointsMaterial).opacity = 0.55 + 0.3 * Math.sin(t * 1.7);
    }
  }
}
