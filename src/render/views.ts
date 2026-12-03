// Procedural neon meshes for every entity, with per-kind pools so nothing is allocated mid-fight.

import * as THREE from 'three';
import type { EnemyKind } from '../game/types';

export const PALETTE = {
  cyan: new THREE.Color(0x35f2ff),
  violet: new THREE.Color(0x9b5cff),
  magenta: new THREE.Color(0xff3df0),
  lime: new THREE.Color(0x7dff6a),
  amber: new THREE.Color(0xffa62b),
  red: new THREE.Color(0xff3a4a),
  white: new THREE.Color(0xffffff),
  gold: new THREE.Color(0xffe27a),
};

export const KIND_COLOR: Record<EnemyKind, THREE.Color> = {
  drone: PALETTE.cyan,
  splitter: PALETTE.lime,
  caster: PALETTE.violet,
  tank: PALETTE.amber,
  boss: PALETTE.magenta,
};

let glowTex: THREE.Texture | null = null;
/** Soft radial glow, generated on a canvas (no image assets). */
export function glowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.75)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.18)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

export function glowSprite(color: THREE.Color, scale: number, opacity = 1): THREE.Sprite {
  const m = new THREE.SpriteMaterial({
    map: glowTexture(),
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const s = new THREE.Sprite(m);
  s.scale.setScalar(scale);
  return s;
}

/** A circle of radial "rune" ticks and an inner polygram, as line segments. */
export function runeRingGeometry(radius: number, ticks: number, star = 0): THREE.BufferGeometry {
  const pts: number[] = [];
  const seg = 96;
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    pts.push(Math.cos(a0) * radius, Math.sin(a0) * radius, 0, Math.cos(a1) * radius, Math.sin(a1) * radius, 0);
  }
  const r2 = radius * 0.86;
  for (let i = 0; i < seg; i++) {
    if (i % 4 === 3) continue; // broken inner circle reads more "runic"
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    pts.push(Math.cos(a0) * r2, Math.sin(a0) * r2, 0, Math.cos(a1) * r2, Math.sin(a1) * r2, 0);
  }
  for (let i = 0; i < ticks; i++) {
    const a = (i / ticks) * Math.PI * 2;
    const long = i % 3 === 0;
    const r0 = radius * (long ? 0.74 : 0.8);
    pts.push(Math.cos(a) * r0, Math.sin(a) * r0, 0, Math.cos(a) * r2, Math.sin(a) * r2, 0);
    if (long) {
      // little glyph: a chevron outside the ring
      const b = a + 0.05;
      pts.push(Math.cos(a) * radius * 1.04, Math.sin(a) * radius * 1.04, 0, Math.cos(b) * radius * 1.12, Math.sin(b) * radius * 1.12, 0);
      pts.push(Math.cos(b) * radius * 1.12, Math.sin(b) * radius * 1.12, 0, Math.cos(a + 0.1) * radius * 1.04, Math.sin(a + 0.1) * radius * 1.04, 0);
    }
  }
  if (star >= 5) {
    // {star/2} polygram
    const step = Math.floor(star / 2);
    const r3 = radius * 0.72;
    for (let i = 0; i < star; i++) {
      const a0 = (i / star) * Math.PI * 2 + Math.PI / 2;
      const a1 = (((i + step) % star) / star) * Math.PI * 2 + Math.PI / 2;
      pts.push(Math.cos(a0) * r3, Math.sin(a0) * r3, 0, Math.cos(a1) * r3, Math.sin(a1) * r3, 0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return g;
}

// Shared geometries
const GEO = {
  octa: new THREE.OctahedronGeometry(0.85, 0),
  octaEdges: new THREE.EdgesGeometry(new THREE.OctahedronGeometry(0.85, 0)),
  ring: new THREE.TorusGeometry(1.15, 0.035, 6, 40),
  core: new THREE.SphereGeometry(0.28, 12, 8),
  tetra: new THREE.TetrahedronGeometry(0.75, 0),
  tetraEdges: new THREE.EdgesGeometry(new THREE.TetrahedronGeometry(0.75, 0)),
  cone: new THREE.ConeGeometry(0.85, 2.0, 5, 1),
  coneEdges: new THREE.EdgesGeometry(new THREE.ConeGeometry(0.85, 2.0, 5, 1)),
  ico: new THREE.IcosahedronGeometry(1.5, 0),
  icoEdges: new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.5, 0)),
  shell: new THREE.EdgesGeometry(new THREE.DodecahedronGeometry(2.3, 0)),
  bossCore: new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(4.2, 1)),
  bossInner: new THREE.IcosahedronGeometry(2.6, 1),
  bossRing: new THREE.TorusGeometry(7.2, 0.12, 8, 120),
  weak: new THREE.IcosahedronGeometry(1.15, 1),
  weakShell: new THREE.EdgesGeometry(new THREE.OctahedronGeometry(1.7, 0)),
  orb: new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(0.62, 0)),
  orbCore: new THREE.SphereGeometry(0.32, 12, 8),
  bolt: new THREE.SphereGeometry(0.22, 10, 8),
  chargedRing: new THREE.TorusGeometry(1.0, 0.06, 6, 32),
};

let runeGeo: THREE.BufferGeometry | null = null;
let bossRuneGeo: THREE.BufferGeometry | null = null;

function lineMat(color: THREE.Color, opacity = 1): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({ color: color.clone(), transparent: opacity < 1, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
}

function fillMat(color: THREE.Color, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color: color.clone(), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
}

/** A renderable enemy. `tint` materials flash white on hit. */
export interface EnemyView {
  kind: EnemyKind;
  root: THREE.Group;
  spin: THREE.Object3D;
  tint: { mat: THREE.MeshBasicMaterial | THREE.LineBasicMaterial | THREE.SpriteMaterial; base: THREE.Color }[];
  glow: THREE.Sprite;
  extra: Record<string, THREE.Object3D>;
}

function tintable(v: EnemyView, mat: EnemyView['tint'][number]['mat']): void {
  v.tint.push({ mat, base: mat.color.clone() });
}

export function buildEnemyView(kind: EnemyKind): EnemyView {
  const root = new THREE.Group();
  const spin = new THREE.Group();
  root.add(spin);
  const color = KIND_COLOR[kind];
  const glow = glowSprite(color, 3.2, 0.28);
  root.add(glow);
  const v: EnemyView = { kind, root, spin, tint: [], glow, extra: {} };
  tintable(v, glow.material);

  if (kind === 'drone') {
    const fill = new THREE.Mesh(GEO.octa, fillMat(color, 0.1));
    const edges = new THREE.LineSegments(GEO.octaEdges, lineMat(color));
    const core = new THREE.Mesh(GEO.core, fillMat(PALETTE.white, 0.7));
    const ring = new THREE.Mesh(GEO.ring, fillMat(color, 0.55));
    ring.rotation.x = Math.PI / 2;
    spin.add(fill, edges, core);
    root.add(ring);
    v.extra.ring = ring;
    tintable(v, fill.material);
    tintable(v, edges.material);
    tintable(v, ring.material);
  } else if (kind === 'splitter') {
    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group();
      const a = (i / 3) * Math.PI * 2;
      g.position.set(Math.cos(a) * 0.75, Math.sin(a) * 0.75, 0);
      const fill = new THREE.Mesh(GEO.tetra, fillMat(color, 0.2));
      const edges = new THREE.LineSegments(GEO.tetraEdges, lineMat(color));
      g.add(fill, edges);
      g.rotation.set(a, a * 2, 0);
      spin.add(g);
      tintable(v, fill.material);
      tintable(v, edges.material);
    }
    const core = new THREE.Mesh(GEO.core, fillMat(PALETTE.white, 0.9));
    root.add(core);
  } else if (kind === 'caster') {
    const fill = new THREE.Mesh(GEO.cone, fillMat(color, 0.2));
    const edges = new THREE.LineSegments(GEO.coneEdges, lineMat(color));
    fill.rotation.x = -Math.PI / 2;
    edges.rotation.x = -Math.PI / 2;
    spin.add(fill, edges);
    runeGeo ??= runeRingGeometry(1.7, 24, 5);
    const rune = new THREE.LineSegments(runeGeo, lineMat(PALETTE.magenta, 0.9));
    root.add(rune);
    const charge = glowSprite(PALETTE.magenta, 0.1, 1);
    charge.position.z = 1.4;
    root.add(charge);
    v.extra.rune = rune;
    v.extra.charge = charge;
    tintable(v, fill.material);
    tintable(v, edges.material);
    tintable(v, rune.material as THREE.LineBasicMaterial);
  } else if (kind === 'tank') {
    const fill = new THREE.Mesh(GEO.ico, fillMat(color, 0.25));
    const edges = new THREE.LineSegments(GEO.icoEdges, lineMat(color));
    const shell = new THREE.LineSegments(GEO.shell, lineMat(PALETTE.gold, 0.95));
    const core = new THREE.Mesh(GEO.core, fillMat(PALETTE.white, 0.9));
    core.scale.setScalar(1.8);
    spin.add(fill, edges, core);
    root.add(shell);
    v.extra.shell = shell;
    tintable(v, fill.material);
    tintable(v, edges.material);
    tintable(v, shell.material as THREE.LineBasicMaterial);
    glow.scale.setScalar(7);
  } else if (kind === 'boss') {
    const core = new THREE.LineSegments(GEO.bossCore, lineMat(color));
    const inner = new THREE.Mesh(GEO.bossInner, fillMat(PALETTE.violet, 0.16));
    spin.add(core, inner);
    const ringA = new THREE.Mesh(GEO.bossRing, fillMat(color, 0.6));
    const ringB = new THREE.Mesh(GEO.bossRing, fillMat(PALETTE.cyan, 0.4));
    ringB.scale.setScalar(1.18);
    bossRuneGeo ??= runeRingGeometry(10, 48, 7);
    const rune = new THREE.LineSegments(bossRuneGeo, lineMat(PALETTE.magenta, 0.55));
    root.add(ringA, ringB, rune);
    v.extra.ringA = ringA;
    v.extra.ringB = ringB;
    v.extra.rune = rune;
    v.extra.inner = inner;
    for (let i = 0; i < 3; i++) {
      const w = new THREE.Group();
      const orb = new THREE.Mesh(GEO.weak, fillMat(PALETTE.gold, 0.9));
      const shell = new THREE.LineSegments(GEO.weakShell, lineMat(PALETTE.magenta));
      const g = glowSprite(PALETTE.gold, 4, 0.0);
      w.add(orb, shell, g);
      root.add(w);
      v.extra['weak' + i] = w;
    }
    tintable(v, core.material as THREE.LineBasicMaterial);
    tintable(v, inner.material);
    tintable(v, ringA.material);
    glow.scale.setScalar(22);
    glow.material.opacity = 0.14;
  }
  return v;
}

export interface BoltView {
  root: THREE.Group;
  core: THREE.Mesh;
  glow: THREE.Sprite;
  ring: THREE.Mesh;
}

export function buildBoltView(): BoltView {
  const root = new THREE.Group();
  const core = new THREE.Mesh(GEO.bolt, fillMat(PALETTE.white, 1));
  const glow = glowSprite(PALETTE.cyan, 2.2, 1);
  const ring = new THREE.Mesh(GEO.chargedRing, fillMat(PALETTE.magenta, 0.9));
  root.add(glow, core, ring);
  return { root, core, glow, ring };
}

export interface OrbView {
  root: THREE.Group;
  spikes: THREE.LineSegments;
  glow: THREE.Sprite;
}

export function buildOrbView(): OrbView {
  const root = new THREE.Group();
  const spikes = new THREE.LineSegments(GEO.orb, lineMat(PALETTE.red));
  const core = new THREE.Mesh(GEO.orbCore, fillMat(PALETTE.amber, 1));
  const glow = glowSprite(PALETTE.red, 3, 0.9);
  root.add(glow, spikes, core);
  return { root, spikes, glow };
}

/** Generic free-list pool keyed by kind. */
export class ViewPool<T extends { root: THREE.Object3D }> {
  private free: T[] = [];
  constructor(private make: () => T, private parent: THREE.Object3D) {}
  acquire(): T {
    const v = this.free.pop() ?? this.make();
    if (!v.root.parent) this.parent.add(v.root);
    v.root.visible = true;
    return v;
  }
  release(v: T): void {
    v.root.visible = false;
    this.free.push(v);
  }
  prewarm(n: number): void {
    const tmp: T[] = [];
    for (let i = 0; i < n; i++) tmp.push(this.acquire());
    for (const v of tmp) this.release(v);
  }
}
