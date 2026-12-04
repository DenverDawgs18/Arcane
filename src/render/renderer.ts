// Draws the battle: the act's backdrop and the foe, and everything your hands do in front of you.
// A wisp of light follows your casting hand and trails sparks; flames gather in your pinch and fly
// where you throw them; a golden shield hangs wherever your palm is; enemy bolts fly at marked
// spots on your view. Warm bloom, vignette and grain through post-processing.
//
// Screen ↔ world: the battle works in screen space (NDC) plus a depth from you (0) to the foe (1).
// A point at NDC (x, y) and view distance d is d along the camera ray through that pixel.

import * as THREE from 'three';
import { SHIELD_R, SIGIL_DEPTH, type Battle, type BattleEvent, type FoeShot, type MyShot, type V2 } from '../game/battle';
import type { FoeDef } from '../game/foes';
import { SPELLS, type School } from '../game/spells';
import type { Quality } from '../settings';
import { buildFoe, type FoeRig } from './foeModels';
import { Particles } from './particles';
import { PostFX } from './post';
import { Scenery, type SceneKind } from './scenery';

const C = (hex: number) => new THREE.Color(hex);
export const SCHOOL_COLOR: Record<School, [THREE.Color, THREE.Color]> = {
  fire: [C(0xff6a1a), C(0xffd27a)],
  frost: [C(0x6ad7ff), C(0xe8fbff)],
  storm: [C(0xa8c8ff), C(0xffffff)],
  ward: [C(0xffc84a), C(0xfff2c0)],
  life: [C(0x7aff9a), C(0xfff6c0)],
  nature: [C(0x7aa040), C(0xc8e07a)],
  wind: [C(0xc8e8e0), C(0xffffff)],
  blood: [C(0xc8102a), C(0xff6a6a)],
  star: [C(0xb09aff), C(0xfff0c0)],
  holy: [C(0xffe08a), C(0xffffff)],
  mind: [C(0xb08aff), C(0xe8d8ff)],
};
const GOLD = C(0xffc84a);
const PALE_GOLD = C(0xfff2c0);
const RED = C(0xff3020);
const EMBER = C(0xff8a30);
const CURSE = C(0x9a4aff);
const CURSE2 = C(0x3aff8a);
const WHITE = C(0xffffff);
const WISP = C(0x9ad8ff);

/** View distance of the "glass" in front of you where wards, the wisp and landing marks live. */
const NEAR = 1.0;

interface Proj {
  obj: THREE.Object3D;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  dur: number;
  arc: number;
  trail: ((p: THREE.Vector3, dt: number) => void) | null;
  spin: number;
}

interface Timer {
  at: number;
  fn: () => void;
}

interface Emitter {
  until: number;
  fn: (dt: number) => void;
}

interface ShotView {
  obj: THREE.Object3D;
  mark: THREE.Group | null;
  color: THREE.Color;
  color2: THREE.Color;
}

const easeOut = (k: number) => 1 - (1 - k) * (1 - k);
const easeIn = (k: number) => k * k;
const smooth = (k: number) => k * k * (3 - 2 * k);
const clamp01 = (k: number) => Math.max(0, Math.min(1, k));

function runeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.translate(256, 256);
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  g.lineWidth = 6;
  g.beginPath();
  g.arc(0, 0, 236, 0, Math.PI * 2);
  g.stroke();
  g.lineWidth = 3;
  g.beginPath();
  g.arc(0, 0, 196, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(0, 0, 120, 0, Math.PI * 2);
  g.stroke();
  const glyphs = 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ';
  g.font = 'bold 30px serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    g.save();
    g.rotate(a);
    g.fillText(glyphs[i % glyphs.length], 0, -216);
    g.restore();
  }
  g.lineWidth = 4;
  g.beginPath();
  for (let i = 0; i <= 7; i++) {
    const a = ((i * 3) / 7) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * 190, y = Math.sin(a) * 190;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function heaterShield(size: number): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-size / 2, size / 2);
  s.quadraticCurveTo(0, size * 0.6, size / 2, size / 2);
  s.lineTo(size / 2, 0);
  s.quadraticCurveTo(size / 2, -size * 0.5, 0, -size * 0.72);
  s.quadraticCurveTo(-size / 2, -size * 0.5, -size / 2, 0);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.02 * size, bevelEnabled: true, bevelSize: 0.03 * size, bevelThickness: 0.02 * size, bevelSegments: 1 });
  geo.center();
  return geo;
}

interface ShieldView {
  group: THREE.Group;
  mat: THREE.MeshStandardMaterial;
  rim: THREE.Mesh;
  opacity: number;
  pulse: number;
  pos: V2;
}

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly post: PostFX;
  readonly particles = new Particles(7000);
  readonly scenery = new Scenery();
  width = 1;
  height = 1;
  quality: Quality = 'high';

  private rig: FoeRig | null = null;
  private foeDef: FoeDef | null = null;
  private camBase = new THREE.Vector3(0, 1.7, 7.5);
  private camLook = new THREE.Vector3(0, 1.4, 0);
  private time = 0;
  private trauma = 0;
  private flash = 0;
  private projs: Proj[] = [];
  private timers: Timer[] = [];
  private emitters: Emitter[] = [];
  private bolts: { line: THREE.Line; age: number; life: number }[] = [];
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private tanH = Math.tan((55 / 2) * (Math.PI / 180));
  /** Camera → foe chest view distance (updated each frame). */
  private foeDist = 7;
  private glowTex = glowTexture();
  private runeTex = runeTexture();

  // foe animation state
  private wind = { start: -10, dur: 0, style: 'melee' };
  private lungeAt = -10;
  private lungeDur = 0.55;
  private hitAt = -10;
  private hitPower = 0;
  private deathAt = -1;
  private spawnAt = 0;
  private charge = 0;
  private stars: THREE.Group;
  private guardBubble: THREE.Mesh;
  private guardOpacity = 0;

  // your side
  private wisp: THREE.Group;
  private wispCore: THREE.Mesh;
  private wispHalo: THREE.Sprite;
  private wispOn = 0;
  private flame: THREE.Sprite;
  private flameCore: THREE.Mesh;
  private shields: ShieldView[] = [];
  private arc: THREE.Line;
  private arc2: THREE.Line;
  private mendGlow: THREE.Sprite;
  private bark: THREE.Group;
  private barkOpacity = 0;
  private defeatAt = -1;
  private foeShots = new Map<number, ShotView>();
  private myShots = new Map<number, ShotView>();
  private sigils = new Map<number, THREE.Mesh>();
  private meleeMark: THREE.Mesh;
  private lastCursorWorld = new THREE.Vector3();
  private hadCursor = false;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    this.camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.05, 300);
    this.scene.fog = new THREE.FogExp2(0x000000, 0.04);
    this.scenery.attach(this.scene);
    this.scene.add(this.particles.points, this.camera);
    const fill = new THREE.PointLight(0xffd0a0, 0.6, 3);
    fill.position.set(0, 0, 0.2);
    this.camera.add(fill);

    // The wisp: a mote of light that follows your casting hand.
    this.wisp = new THREE.Group();
    this.wispCore = new THREE.Mesh(new THREE.IcosahedronGeometry(0.009, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true }));
    this.wispHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: WISP, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    this.wispHalo.scale.setScalar(0.07);
    this.wisp.add(this.wispCore, this.wispHalo);
    this.wisp.renderOrder = 30;
    this.camera.add(this.wisp);
    // A gathering flame in your pinch.
    this.flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: C(0xff7a2a), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    this.flameCore = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffe0a0, transparent: true, depthTest: false }));
    this.flame.visible = this.flameCore.visible = false;
    this.camera.add(this.flame, this.flameCore);

    // Wards: one golden heater shield per open palm.
    for (let i = 0; i < 2; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xb8862a, emissive: 0xffa020, emissiveIntensity: 0.12, metalness: 0.85, roughness: 0.4, transparent: true, opacity: 0, flatShading: true, depthWrite: false,
      });
      const group = new THREE.Group();
      const body = new THREE.Mesh(heaterShield(1), mat);
      const rim = new THREE.Mesh(
        new THREE.RingGeometry(0.62, 0.66, 48),
        new THREE.MeshBasicMaterial({ color: 0xfff2c0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      const crossM = new THREE.MeshBasicMaterial({ color: 0xfff6d8, transparent: true, opacity: 0, depthWrite: false });
      const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.62, 0.02), crossM);
      const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.1, 0.02), crossM);
      c1.position.z = c2.position.z = 0.04;
      c2.position.y = 0.1;
      group.add(body, rim, c1, c2);
      group.renderOrder = 20;
      group.visible = false;
      this.camera.add(group);
      this.shields.push({ group, mat, rim, opacity: 0, pulse: 0, pos: { x: 0, y: 0 } });
    }

    // Lightning stretched between your hands.
    const arcGeo = () => new THREE.BufferGeometry().setFromPoints(Array.from({ length: 18 }, () => new THREE.Vector3()));
    this.arc = new THREE.Line(arcGeo(), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthTest: false }));
    this.arc2 = new THREE.Line(arcGeo(), new THREE.LineBasicMaterial({ color: 0x8ab8ff, transparent: true, blending: THREE.AdditiveBlending, depthTest: false }));
    this.arc.visible = this.arc2.visible = false;
    this.camera.add(this.arc, this.arc2);

    // Mending light between your palms.
    this.mendGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: C(0x9aff9a), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    this.camera.add(this.mendGlow);

    // A big red ring when a melee blow comes for you.
    this.meleeMark = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1, 64),
      new THREE.MeshBasicMaterial({ color: 0xff4a2a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }),
    );
    this.meleeMark.position.z = -NEAR * 1.05;
    this.camera.add(this.meleeMark);

    // Ironbark: bark plates around the view edges.
    this.bark = new THREE.Group();
    const barkM = new THREE.MeshStandardMaterial({ color: 0x5a4020, flatShading: true, roughness: 1, transparent: true, opacity: 0 });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const p = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.45, 4), barkM);
      p.position.set(Math.cos(a) * 0.62, Math.sin(a) * 0.38, -0.9);
      p.rotation.z = a - Math.PI / 2;
      this.bark.add(p);
    }
    this.camera.add(this.bark);

    // Foe guard bubble and stun stars.
    this.guardBubble = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshStandardMaterial({ color: 0x8ab0d8, emissive: 0x2a5a8a, emissiveIntensity: 0.6, transparent: true, opacity: 0, flatShading: true, depthWrite: false, metalness: 0.5, roughness: 0.3 }),
    );
    this.scene.add(this.guardBubble);
    this.stars = new THREE.Group();
    for (let i = 0; i < 4; i++) this.stars.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.07, 0), new THREE.MeshBasicMaterial({ color: 0xfff0a0 })));
    this.stars.visible = false;
    this.scene.add(this.stars);

    this.post = new PostFX(this.renderer, this.scene, this.camera);
    this.setScene('village');
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const dpr = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(q === 'high' ? Math.min(dpr, 1.5) : q === 'medium' ? Math.min(dpr, 1.0) : 0.75);
    this.post.setQuality(q);
    this.particles.density = q === 'low' ? 0.5 : q === 'medium' ? 0.75 : 1;
    this.scenery.setQuality(q);
    this.resize(this.width, this.height);
  }

  resize(w: number, h: number): void {
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const pr = this.renderer.getPixelRatio();
    this.post.setSize(w * pr, h * pr);
    this.particles.setViewportHeight(h * pr);
  }

  setScene(kind: SceneKind): void {
    if (this.scenery.kind === kind && this.scenery.group.children.length) return;
    this.scenery.build(kind);
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.copy(this.scenery.fogColor);
    fog.density = this.scenery.fogDensity;
    this.renderer.setClearColor(this.scenery.fogColor);
  }

  /** Place a new foe (or none). */
  setFoe(def: FoeDef | null): void {
    if (this.rig) this.scene.remove(this.rig.group);
    this.rig = null;
    this.foeDef = def;
    this.wind.start = -10;
    this.lungeAt = -10;
    this.deathAt = -1;
    this.defeatAt = -1;
    this.charge = 0;
    this.hitAt = -10;
    this.projs.forEach((p) => this.scene.remove(p.obj));
    this.projs = [];
    this.timers = [];
    this.emitters = [];
    this.clearShots();
    this.particles.clear();
    if (!def) return;
    this.rig = buildFoe(def.model);
    this.scene.add(this.rig.group);
    this.spawnAt = this.time;
    const top = this.rig.top;
    const big = Math.max(0, top - 3);
    this.camBase.set(0, 1.25 + top * 0.22, 5.2 + top * 0.9 + big * 1.6);
    this.camLook.set(0, top * 0.5 + big * 0.25, 0);
  }

  private clearShots(): void {
    for (const v of [...this.foeShots.values(), ...this.myShots.values()]) {
      this.scene.remove(v.obj);
      if (v.mark) this.camera.remove(v.mark);
    }
    this.foeShots.clear();
    this.myShots.clear();
    for (const m of this.sigils.values()) this.scene.remove(m);
    this.sigils.clear();
  }

  // --- screen ↔ world -------------------------------------------------------------------------

  /** Camera-local point at NDC `p` and view distance `d`. */
  private local(p: V2, d: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(p.x * this.tanH * this.camera.aspect * d, p.y * this.tanH * d, -d);
  }

  /** World point at NDC `p` and view distance `d`. */
  private world(p: V2, d: number, out = new THREE.Vector3()): THREE.Vector3 {
    return this.local(p, d, out).applyMatrix4(this.camera.matrixWorld);
  }

  /** View distance for a battle depth (0 = your glass, 1 = the foe). */
  private depthDist(depth: number): number {
    return NEAR + (this.foeDist - NEAR) * depth;
  }

  /** World size of `r` screen units (in y) at view distance d. */
  private worldR(r: number, d: number): number {
    return r * this.tanH * d;
  }

  /** World → CSS pixels. */
  project(v: THREE.Vector3, out: { x: number; y: number }): boolean {
    const p = this.tmp.copy(v).project(this.camera);
    out.x = (p.x * 0.5 + 0.5) * this.width;
    out.y = (-p.y * 0.5 + 0.5) * this.height;
    return p.z < 1;
  }

  /** NDC → CSS pixels. */
  ndcToPx(p: V2, out: { x: number; y: number }): void {
    out.x = (p.x * 0.5 + 0.5) * this.width;
    out.y = (-p.y * 0.5 + 0.5) * this.height;
  }

  /** Screen position of the foe's chest / head-top for numbers and the nameplate. */
  foeScreen(which: 'chest' | 'top', out: { x: number; y: number }): boolean {
    if (!this.rig) return false;
    const g = this.rig.group;
    this.tmp2.set(g.position.x, g.position.y + (which === 'chest' ? this.rig.chest : this.rig.top + 0.25), g.position.z);
    return this.project(this.tmp2, out);
  }

  private foeChest(out = new THREE.Vector3()): THREE.Vector3 {
    if (!this.rig) return out.set(0, 1.2, 0);
    const g = this.rig.group;
    return out.set(g.position.x, g.position.y + this.rig.chest, g.position.z + 0.2);
  }

  private foeMouth(out = new THREE.Vector3()): THREE.Vector3 {
    if (!this.rig) return out.set(0, 1.4, 0);
    return out.copy(this.rig.mouth).applyMatrix4(this.rig.group.matrixWorld);
  }

  addTrauma(t: number): void {
    this.trauma = Math.min(1, this.trauma + t);
  }

  private later(delay: number, fn: () => void): void {
    this.timers.push({ at: this.time + delay, fn });
  }

  private emitFor(dur: number, fn: (dt: number) => void): void {
    this.emitters.push({ until: this.time + dur, fn });
  }

  private flashScreen(color: THREE.Color, amount: number): void {
    this.post.u.uFlashColor.value.copy(color);
    this.flash = Math.max(this.flash, amount);
  }

  // -------------------------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------------------------

  handleEvents(events: BattleEvent[], b: Battle): void {
    const P = this.particles;
    for (const ev of events) {
      switch (ev.type) {
        case 'throw': {
          const s = ev.shot;
          const [c1, c2] = this.myShotColors(s);
          P.emit({ count: 14, ...this.world(s.from, NEAR), color: c1, color2: c2, speed: 0.5, size: 0.025, life: 0.3, drag: 4 });
          break;
        }
        case 'cast':
          this.castEffect(ev.spell, ev.at, ev.times, b);
          break;
        case 'foeHit': {
          const def = SPELLS[ev.spell];
          const [c1, c2] = SCHOOL_COLOR[def.school];
          const p = this.world(ev.at, this.foeDist);
          const big = Math.min(1.6, 0.5 + (ev.damage + ev.absorbed) / 12);
          P.emit({ count: Math.round(34 * big), x: p.x, y: p.y, z: p.z, color: c1, color2: c2, speed: 4 * big, size: 0.2, life: 0.55, drag: 3 });
          P.emit({ count: 5, x: p.x, y: p.y, z: p.z, color: WHITE, speed: 1, size: 0.8 * big, life: 0.16, drag: 6 });
          this.foeHit(big);
          this.addTrauma(0.05 + (ev.damage + ev.absorbed) / 90);
          if (ev.spell === 'starfall') this.flashScreen(c2, 0.2);
          if (ev.absorbed) this.guardOpacity = 0.5;
          break;
        }
        case 'miss': {
          const p = this.world(ev.at, this.foeDist * 1.15);
          P.emit({ count: 14, x: p.x, y: p.y, z: p.z, color: EMBER, color2: C(0x6a5a4a), speed: 1.5, size: 0.15, life: 0.5, drag: 3, gravity: -1 });
          break;
        }
        case 'shotDown': {
          const v = this.foeShots.get(ev.shot.id);
          const p = this.world(ev.at, this.depthDist(ev.shot.depth));
          const c = v ? v.color : WHITE;
          const by = ev.by === 'sigil' ? GOLD : ev.by === 'gale' ? C(0xd8f0e8) : ev.by === 'frostLance' ? C(0xbfefff) : EMBER;
          const sz = 0.03 + ev.shot.depth * 0.3;
          P.emit({ count: 26, x: p.x, y: p.y, z: p.z, color: c, color2: by, speed: 1 + ev.shot.depth * 5, size: sz, life: 0.45, drag: 3 });
          P.emit({ count: 3, x: p.x, y: p.y, z: p.z, color: WHITE, speed: 0.2, size: sz * 4, life: 0.12, drag: 6 });
          this.removeShot(this.foeShots, ev.shot.id);
          break;
        }
        case 'blocked': {
          const sh = this.nearestShield(ev.at);
          if (sh) sh.pulse = ev.result === 'perfect' ? 1 : 0.6;
          const p = this.world(ev.at, NEAR * 1.02);
          if (ev.result === 'perfect') {
            this.flashScreen(GOLD, 0.22);
            this.addTrauma(0.12);
            P.emit({ count: 40, ...p, color: GOLD, color2: WHITE, speed: 0.9, size: 0.02, life: 0.5, drag: 3 });
          } else {
            this.addTrauma(ev.shot.kind === 'melee' ? 0.3 : 0.1);
            P.emit({ count: 20, ...p, color: GOLD, color2: EMBER, speed: 0.7, size: 0.015, life: 0.4, drag: 3 });
            if (ev.damage > 0) this.flashScreen(RED, 0.08);
          }
          this.removeShot(this.foeShots, ev.shot.id);
          break;
        }
        case 'hurt': {
          this.flashScreen(RED, Math.min(0.45, 0.14 + ev.damage / 40));
          this.addTrauma(0.3 + ev.damage / 30);
          const v = this.foeShots.get(ev.shot.id);
          if (ev.shot.kind !== 'melee') {
            const p = this.world(ev.at, NEAR * 1.05);
            P.emit({ count: 24, ...p, color: v?.color ?? RED, color2: v?.color2 ?? EMBER, speed: 0.8, size: 0.03, life: 0.4, drag: 3 });
          }
          this.removeShot(this.foeShots, ev.shot.id);
          break;
        }
        case 'cursed':
          this.flashScreen(CURSE, 0.3);
          this.addTrauma(0.12);
          break;
        case 'thorns':
          this.foeHit(0.4);
          break;
        case 'grab': {
          const v = this.foeShots.get(ev.shot.id);
          if (v?.mark) v.mark.visible = false;
          const p = this.world(ev.shot.pos, NEAR * 1.1);
          P.emit({ count: 24, ...p, color: C(0xb08aff), color2: WHITE, speed: 0.5, size: 0.02, life: 0.4, drag: 2 });
          break;
        }
        case 'foeWindup': {
          const m = ev.move;
          const style = m.kind === 'attack' ? m.style : m.kind;
          this.wind = { start: this.time, dur: ev.windup, style };
          if (style === 'bolt' || style === 'curse' || style === 'breath') {
            const curse = style === 'curse';
            this.emitFor(ev.windup, () => {
              const mo = this.foeMouth();
              const a = Math.random() * Math.PI * 2;
              P.emit({ count: 1, x: mo.x + Math.cos(a) * 0.5, y: mo.y + Math.sin(a) * 0.5, z: mo.z, color: curse ? CURSE : style === 'breath' ? EMBER : this.boltColor(), speed: 1.2, size: 0.08, life: 0.4, dir: { x: -Math.cos(a), y: -Math.sin(a), z: 0 }, spread: 0.1, drag: 0 });
            });
          }
          break;
        }
        case 'lunge':
          this.lungeAt = this.time;
          this.lungeDur = ev.travel;
          break;
        case 'foeShot': {
          const mo = this.foeMouth();
          P.emit({ count: 10, x: mo.x, y: mo.y, z: mo.z, color: this.shotColors(ev.shot)[0], color2: WHITE, speed: 1.5, size: 0.12, life: 0.3, drag: 4 });
          break;
        }
        case 'foeGuard':
          this.guardOpacity = 1;
          P.emit({ count: 30, ...this.foeChest(), color: C(0x8ab0d8), color2: WHITE, speed: 3, size: 0.12, life: 0.6, drag: 3, radius: 0.8 });
          break;
        case 'foeHeal': {
          const p = this.foeChest();
          this.emitFor(0.8, () => P.emit({ count: 3, x: p.x, y: p.y - 0.6, z: p.z, color: CURSE2, color2: PALE_GOLD, speed: 1.2, size: 0.12, life: 1, gravity: -2, radius: 0.6, dir: { x: 0, y: 1, z: 0 }, spread: 0.4 }));
          break;
        }
        case 'foeCharge':
          this.addTrauma(0.15);
          break;
        case 'interrupt': {
          const p = this.foeChest();
          P.emit({ count: 40, x: p.x, y: p.y + 0.5, z: p.z, color: C(0xfff0a0), color2: WHITE, speed: 6, size: 0.15, life: 0.5, drag: 3 });
          this.charge = 0;
          this.foeHit(1);
          break;
        }
        case 'heal': {
          const p = this.world({ x: 0, y: -0.55 }, NEAR * 1.3);
          P.emit({ count: 14, ...p, color: C(0x7aff9a), color2: PALE_GOLD, speed: 0.4, size: 0.03, life: 0.8, gravity: -0.8, radius: 0.3 });
          break;
        }
        case 'cleanse':
          this.flashScreen(C(0xfff6c0), 0.2);
          break;
        case 'barrier':
          this.barkOpacity = 0.01;
          break;
        case 'burnTick':
          if (ev.who === 'foe') {
            const p = this.foeChest();
            P.emit({ count: 16, x: p.x, y: p.y - 0.3, z: p.z, color: EMBER, color2: C(0xffd27a), speed: 2, size: 0.2, life: 0.7, gravity: -4, radius: 0.5 });
          } else {
            this.flashScreen(EMBER, 0.12);
            const p = this.world({ x: 0, y: -0.7 }, NEAR * 1.3);
            P.emit({ count: 12, ...p, color: EMBER, color2: C(0xffd27a), speed: 0.4, size: 0.04, life: 0.6, gravity: -1, radius: 0.5 });
          }
          break;
        case 'victory':
          this.deathAt = this.time;
          this.later(0.3, () => {
            const p = this.foeChest();
            P.emit({ count: 90, x: p.x, y: p.y, z: p.z, color: GOLD, color2: PALE_GOLD, speed: 4, size: 0.16, life: 1.6, drag: 1.5, gravity: -1, radius: 0.6 });
          });
          break;
        case 'defeat':
          this.defeatAt = this.time;
          this.flashScreen(RED, 0.45);
          this.addTrauma(0.6);
          break;
        default:
          break;
      }
    }
  }

  private nearestShield(at: V2): ShieldView | null {
    let best: ShieldView | null = null, bd = Infinity;
    for (const s of this.shields) {
      if (s.opacity < 0.05) continue;
      const d = Math.hypot(s.pos.x - at.x, s.pos.y - at.y);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  }

  private foeHit(power: number): void {
    this.hitAt = this.time;
    this.hitPower = Math.max(power, 0.2);
  }

  private launch(obj: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, dur: number, arc: number, trail: Proj['trail'], spin = 0): void {
    obj.position.copy(from);
    this.scene.add(obj);
    this.projs.push({ obj, from: from.clone(), to: to.clone(), t: 0, dur, arc, trail, spin });
  }

  private orb(color: THREE.Color, r: number, shape: 'ball' | 'shard' | 'rock' = 'ball'): THREE.Mesh {
    const geo = shape === 'shard' ? new THREE.ConeGeometry(r * 0.5, r * 3.2, 5) : shape === 'rock' ? new THREE.DodecahedronGeometry(r, 0) : new THREE.IcosahedronGeometry(r, 1);
    if (shape === 'shard') geo.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color }));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    halo.scale.setScalar(r * 3.6);
    m.add(halo);
    return m;
  }

  private castEffect(spell: string, at: V2, times: number[] | undefined, b: Battle): void {
    const P = this.particles;
    const def = SPELLS[spell as keyof typeof SPELLS];
    const [c1, c2] = SCHOOL_COLOR[def.school];
    const from = this.world(at, NEAR * 1.05);
    switch (spell) {
      case 'lightning': {
        // from your hands to the foe, plus a strike from the sky
        const to = this.foeChest();
        this.lightningLine(from, to, c2, 0.3);
        this.lightning(to, 6, c2);
        break;
      }
      case 'flameWave':
        this.flashScreen(c1, 0.12);
        break;
      case 'sigil':
        P.emit({ count: 40, ...this.world(at, this.depthDist(SIGIL_DEPTH)), color: GOLD, color2: WHITE, speed: 1.5, size: 0.06, life: 0.6, drag: 3 });
        this.flashScreen(GOLD, 0.15);
        break;
      case 'gale':
        this.emitFor(0.5, () => {
          for (let i = 0; i < 4; i++) {
            const p = this.world({ x: (Math.random() - 0.5) * 2, y: (Math.random() - 0.5) * 1.6 }, NEAR * 1.2);
            const d = this.tmp2.copy(this.foeChest()).sub(p).normalize();
            P.emit({ count: 1, ...p, color: c1, color2: c2, speed: 14, size: 0.06, life: 0.5, drag: 0.3, dir: { x: d.x, y: d.y, z: d.z }, spread: 0.05 });
          }
        });
        break;
      case 'mend':
        this.flashScreen(c1, 0.15);
        break;
      case 'ironbark':
        this.addTrauma(0.1);
        break;
      case 'starfall':
        for (const t of times ?? []) {
          const fall = 0.45;
          this.later(Math.max(0, t - fall), () => {
            const target = this.foeChest().add(new THREE.Vector3((Math.random() - 0.5) * 1.4, -0.3 + Math.random() * 0.8, (Math.random() - 0.5) * 0.6));
            const start = target.clone().add(new THREE.Vector3(-3 + Math.random() * 6, 9, -3));
            this.launch(this.orb(c2, 0.14, 'rock'), start, target, fall, 0, (p) => P.emit({ count: 3, ...p, color: c1, color2: c2, speed: 0.5, size: 0.3, life: 0.5, drag: 2 }), 6);
          });
        }
        this.flashScreen(c1, 0.15);
        break;
      default:
        break;
    }
    void b;
  }

  private lightningLine(a: THREE.Vector3, b: THREE.Vector3, color: THREE.Color, jitter: number): void {
    const pts: THREE.Vector3[] = [];
    const n = 16;
    for (let i = 0; i <= n; i++) {
      const k = i / n;
      const j = i === 0 || i === n ? 0 : jitter * Math.sin(k * Math.PI);
      pts.push(new THREE.Vector3().lerpVectors(a, b, k).add(new THREE.Vector3((Math.random() - 0.5) * j, (Math.random() - 0.5) * j, (Math.random() - 0.5) * j)));
    }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending }));
    this.scene.add(line);
    this.bolts.push({ line, age: 0, life: 0.3 });
  }

  private lightning(to: THREE.Vector3, height: number, color: THREE.Color): void {
    const pts: THREE.Vector3[] = [];
    const n = 14;
    for (let i = 0; i <= n; i++) {
      const k = i / n;
      const jitter = i === 0 || i === n ? 0 : 0.45;
      pts.push(new THREE.Vector3(to.x + (Math.random() - 0.5) * jitter, to.y + height * (1 - k), to.z + (Math.random() - 0.5) * jitter));
    }
    for (let w = 0; w < 2; w++) {
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(w ? pts.map((p) => p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.15, 0, 0))) : pts),
        new THREE.LineBasicMaterial({ color: w ? color : WHITE, transparent: true, blending: THREE.AdditiveBlending }),
      );
      this.scene.add(line);
      this.bolts.push({ line, age: 0, life: 0.35 });
    }
    this.flashScreen(C(0xd8e4ff), 0.3);
    this.addTrauma(0.3);
  }

  private boltColor(): THREE.Color {
    switch (this.foeDef?.model) {
      case 'hag':
        return C(0x8aff4a);
      case 'wraith':
        return C(0x8ad8ff);
      case 'lich':
        return C(0x9a6aff);
      case 'paladin':
        return C(0xff4a2a);
      case 'sorcerer':
        return C(0xff8a30);
      case 'scarecrow':
        return C(0xe8c870);
      default:
        return C(0xd8d0c0);
    }
  }

  private shotColors(s: FoeShot): [THREE.Color, THREE.Color] {
    if (s.kind === 'curse') return [CURSE, CURSE2];
    if (s.kind === 'ember') return [EMBER, C(0xffe08a)];
    if (s.burn) return [EMBER, C(0xffd27a)];
    return [this.boltColor(), WHITE];
  }

  private myShotColors(s: MyShot): [THREE.Color, THREE.Color] {
    switch (s.kind) {
      case 'fire':
        return SCHOOL_COLOR.fire;
      case 'frost':
        return SCHOOL_COLOR.frost;
      case 'reflect':
        return [GOLD, WHITE];
      case 'hurl':
        return SCHOOL_COLOR.mind;
    }
  }

  private removeShot(map: Map<number, ShotView>, id: number): void {
    const v = map.get(id);
    if (!v) return;
    this.scene.remove(v.obj);
    if (v.mark) this.camera.remove(v.mark);
    map.delete(id);
  }

  private makeMark(color: THREE.Color): THREE.Group {
    const g = new THREE.Group();
    const ringM = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 40), ringM);
    const inner = new THREE.Mesh(new THREE.RingGeometry(0.0, 0.16, 16), ringM.clone());
    const ticks = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const t = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.3), ringM.clone());
      const a = (i / 4) * Math.PI * 2;
      t.position.set(Math.cos(a) * 1.25, Math.sin(a) * 1.25, 0);
      t.rotation.z = a + Math.PI / 2;
      ticks.add(t);
    }
    g.add(ring, inner, ticks);
    g.renderOrder = 25;
    return g;
  }

  private setMark(g: THREE.Group, color: THREE.Color, opacity: number): void {
    g.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
      if (m) {
        m.color.copy(color);
        m.opacity = opacity;
      }
    });
  }

  // -------------------------------------------------------------------------------------------
  // Per-frame
  // -------------------------------------------------------------------------------------------

  render(b: Battle | null, dt: number): void {
    this.time += dt;
    const t = this.time;
    this.camera.updateMatrixWorld();

    for (let i = this.timers.length - 1; i >= 0; i--) {
      if (this.timers[i].at <= t) {
        const fn = this.timers[i].fn;
        this.timers.splice(i, 1);
        fn();
      }
    }
    for (let i = this.emitters.length - 1; i >= 0; i--) {
      this.emitters[i].fn(dt);
      if (this.emitters[i].until <= t) this.emitters.splice(i, 1);
    }

    this.updateFoe(b, dt);
    if (b) this.syncBattle(b);
    this.updateProjectiles(dt);
    this.updateHands(b, dt);
    if (b) this.updateShots(b, dt);
    else if (this.foeShots.size || this.myShots.size || this.sigils.size) this.clearShots();

    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const bo = this.bolts[i];
      bo.age += dt;
      (bo.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, 1 - bo.age / bo.life) * (Math.random() < 0.3 ? 0.4 : 1);
      if (bo.age > bo.life) {
        this.scene.remove(bo.line);
        bo.line.geometry.dispose();
        this.bolts.splice(i, 1);
      }
    }

    // bark armour follows the thorns
    const thorns = b ? b.player.thorns : 0;
    const bTarget = thorns > 0 && this.barkOpacity > 0 ? 1 : 0;
    this.barkOpacity += (bTarget - this.barkOpacity) * Math.min(1, dt * 4);
    this.bark.visible = this.barkOpacity > 0.01;
    ((this.bark.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).opacity = this.barkOpacity * 0.9;
    this.bark.scale.setScalar(1.15 - 0.15 * this.barkOpacity);

    // camera: gentle sway, shake, defeat fall
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const sh = this.trauma * this.trauma;
    const cam = this.camera;
    cam.position.set(
      this.camBase.x + Math.sin(t * 0.37) * 0.05 + (Math.random() - 0.5) * sh * 0.3,
      this.camBase.y + Math.sin(t * 0.53) * 0.025 + (Math.random() - 0.5) * sh * 0.25,
      this.camBase.z,
    );
    cam.lookAt(this.camLook);
    cam.rotation.z += (Math.random() - 0.5) * sh * 0.04;
    let desat = 0;
    if (this.defeatAt >= 0) {
      const k = smooth(clamp01((t - this.defeatAt) / 1.6));
      cam.position.y -= k * (this.camBase.y - 0.35);
      cam.rotation.z += k * 0.5;
      cam.rotation.x += k * 0.25;
      desat = k * 0.8;
    }

    this.scenery.update(t, dt);
    this.particles.update(dt);

    this.flash = Math.max(0, this.flash - dt * 2.2);
    const u = this.post.u;
    u.uFlash.value = this.flash;
    u.uTime.value = t;
    u.uDesat.value = desat;
    u.uAberration.value = sh * 0.012;
    this.post.render(dt);
  }

  /** Place the foe where the battle says, and tell the battle where it is on screen. */
  private syncBattle(b: Battle): void {
    b.aspect = this.camera.aspect;
    const rig = this.rig;
    if (!rig) return;
    const g = rig.group;
    // view distance to the foe (camera looks almost straight at it)
    const fwd = this.tmp.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    this.foeDist = Math.max(2, this.tmp2.copy(this.foeChest()).sub(this.camera.position).dot(fwd));
    g.position.x = b.foe.x * this.tanH * this.camera.aspect * this.foeDist + (this.charge > 0.01 ? (Math.random() - 0.5) * 0.04 * this.charge : 0);
    g.updateMatrixWorld();
    // body box in NDC
    const ndc = (v: THREE.Vector3) => v.project(this.camera);
    const top = ndc(this.tmp.set(g.position.x, g.position.y + rig.top, g.position.z));
    const ty = top.y;
    const bot = ndc(this.tmp.set(g.position.x, g.position.y + rig.top * 0.12, g.position.z));
    const by = bot.y;
    const halfW = (rig.quadruped ? 0.5 : 0.3) * rig.top;
    const side = ndc(this.tmp.set(g.position.x + halfW, g.position.y + rig.chest, g.position.z));
    const sx = side.x;
    const mid = ndc(this.tmp.set(g.position.x, g.position.y + rig.chest, g.position.z));
    b.foeBox.y = (ty + by) / 2;
    b.foeBox.h = Math.max(0.08, (ty - by) / 2);
    b.foeBox.w = Math.max(0.05, Math.abs(sx - mid.x));
    const mo = ndc(this.foeMouth());
    b.mouthOffset.x = mo.x - b.foe.x;
    b.mouthOffset.y = mo.y - b.foeBox.y;
  }

  private updateHands(b: Battle | null, dt: number): void {
    const P = this.particles;
    const h = b && !b.over ? b.hands : null;
    const cur = h?.cursor ?? null;
    // the wisp
    this.wispOn += ((cur ? 1 : 0) - this.wispOn) * Math.min(1, dt * 10);
    this.wisp.visible = this.wispOn > 0.02;
    const charge = b?.charge ?? null;
    const pinch = !!h?.pinch;
    if (cur) {
      this.local(cur, NEAR, this.wisp.position);
      const wm = this.wispHalo.material as THREE.SpriteMaterial;
      wm.color.copy(charge?.kind === 'grab' ? SCHOOL_COLOR.mind[0] : pinch ? GOLD : WISP);
      wm.opacity = this.wispOn * (0.75 + 0.25 * Math.sin(this.time * 6));
      this.wispHalo.scale.setScalar(0.06 + (pinch ? 0.02 : 0));
      // trail of sparks in the world, so they hang in the air behind your hand
      const w = this.world(cur, NEAR);
      if (this.hadCursor) {
        const dist = w.distanceTo(this.lastCursorWorld);
        const n = Math.min(8, 1 + Math.floor(dist / 0.006));
        for (let i = 0; i < n; i++) {
          const p = this.tmp2.lerpVectors(this.lastCursorWorld, w, i / n);
          P.emit({ count: 1, x: p.x, y: p.y, z: p.z, color: pinch ? GOLD : WISP, color2: WHITE, speed: 0.03, size: 0.012, life: 0.5, lifeJitter: 0.3, drag: 1, gravity: -0.05, radius: 0.003 });
        }
      }
      this.lastCursorWorld.copy(w);
      this.hadCursor = true;
    } else this.hadCursor = false;
    ((this.wispCore.material as THREE.MeshBasicMaterial).opacity = this.wispOn);

    // the flame gathering in your pinch
    const fire = charge?.kind === 'fire' ? charge : null;
    this.flame.visible = this.flameCore.visible = !!(fire && cur);
    if (fire && cur) {
      const k = Math.min(1, fire.t / 0.7);
      const r = 0.005 + 0.013 * k;
      this.local(cur, NEAR, this.flame.position);
      this.flameCore.position.copy(this.flame.position);
      this.flameCore.scale.setScalar(r * (0.9 + 0.1 * Math.sin(this.time * 30)));
      this.flame.scale.setScalar(r * 4.5);
      (this.flame.material as THREE.SpriteMaterial).color.setHSL(0.06 + 0.04 * k, 1, 0.55);
      const w = this.world(cur, NEAR);
      P.emit({ count: 1 + Math.round(k * 2), x: w.x, y: w.y, z: w.z, color: C(0xff6a1a), color2: C(0xffd27a), speed: 0.04, size: 0.02 + 0.02 * k, life: 0.35, gravity: -0.4, radius: r * 0.6, drag: 1 });
    }

    // lightning between your hands
    const light = charge?.kind === 'lightning' ? charge : null;
    const showArc = !!(light && cur && h?.offPos);
    this.arc.visible = this.arc2.visible = showArc;
    if (showArc && light && cur && h?.offPos) {
      const a = this.local(cur, NEAR);
      const c = this.local(h.offPos, NEAR);
      for (const [line, j] of [[this.arc, 0.04], [this.arc2, 0.07]] as const) {
        const pos = line.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const k = i / (pos.count - 1);
          const jj = Math.sin(k * Math.PI) * j * (0.4 + light.strength);
          pos.setXYZ(i, a.x + (c.x - a.x) * k + (Math.random() - 0.5) * jj, a.y + (c.y - a.y) * k + (Math.random() - 0.5) * jj, a.z);
        }
        pos.needsUpdate = true;
        (line.material as THREE.LineBasicMaterial).opacity = 0.5 + 0.5 * light.strength;
      }
      if (Math.random() < 0.6) {
        const wa = this.world(cur, NEAR), wc = this.world(h.offPos, NEAR);
        const p = this.tmp2.lerpVectors(wa, wc, Math.random());
        P.emit({ count: 2, x: p.x, y: p.y, z: p.z, color: C(0xa8c8ff), color2: WHITE, speed: 0.3, size: 0.015, life: 0.2, drag: 2 });
      }
      this.flash = Math.max(this.flash, 0.03 * light.strength);
      this.post.u.uFlashColor.value.set(0xd8e4ff);
    }

    // wards at your palms
    const shields = h ? h.shields : [];
    const holy = !!b?.player.spells.holyWard;
    this.shields.forEach((s, i) => {
      const p = shields[i];
      const want = p ? 1 : 0;
      s.opacity += (want - s.opacity) * Math.min(1, dt * (want ? 22 : 10));
      s.pulse = Math.max(0, s.pulse - dt * 2.5);
      s.group.visible = s.opacity > 0.01;
      if (p) {
        if (s.opacity < 0.1) {
          s.pos.x = p.x;
          s.pos.y = p.y;
        } else {
          const k = Math.min(1, dt * 30);
          s.pos.x += (p.x - s.pos.x) * k;
          s.pos.y += (p.y - s.pos.y) * k;
        }
      }
      this.local(s.pos, NEAR * 0.98, s.group.position);
      const size = this.worldR(SHIELD_R, NEAR * 0.98) * 1.55 * (0.9 + 0.1 * s.opacity) * (1 + s.pulse * 0.12);
      s.group.scale.setScalar(size);
      s.group.rotation.set(0, -s.pos.x * 0.3, 0);
      s.mat.opacity = s.opacity * 0.42;
      s.mat.emissive.set(holy ? 0xffe8b0 : 0xffa020);
      s.mat.emissiveIntensity = 0.12 + s.pulse * 0.9 + (holy ? 0.15 : 0);
      for (const c of s.group.children) {
        if (c === s.group.children[0]) continue;
        const m = (c as THREE.Mesh).material as THREE.MeshBasicMaterial;
        m.opacity = s.opacity * (c === s.rim ? 0.3 + s.pulse * 0.6 : 0.3);
      }
      s.rim.scale.setScalar(1 + s.pulse * 0.35);
    });

    // mending light between your palms
    const mending = (b?.mending ?? 0) > 0.25;
    const mm = this.mendGlow.material as THREE.SpriteMaterial;
    mm.opacity += ((mending ? 0.9 : 0) - mm.opacity) * Math.min(1, dt * 6);
    this.mendGlow.visible = mm.opacity > 0.01;
    if (this.mendGlow.visible) {
      const at = shields.length >= 2 ? { x: (shields[0].x + shields[1].x) / 2, y: (shields[0].y + shields[1].y) / 2 } : shields[0] ?? cur ?? { x: 0, y: -0.4 };
      this.local(at, NEAR, this.mendGlow.position);
      this.mendGlow.scale.setScalar(0.12 + 0.02 * Math.sin(this.time * 5));
      if (mending && Math.random() < 0.7) {
        const w = this.world(at, NEAR);
        P.emit({ count: 2, x: w.x, y: w.y, z: w.z, color: C(0x9aff9a), color2: PALE_GOLD, speed: 0.08, size: 0.015, life: 0.8, gravity: -0.25, radius: 0.04 });
      }
    }

    // a melee blow coming for you
    const melee = b?.foeShots.find((s) => s.kind === 'melee');
    const mk = this.meleeMark.material as THREE.MeshBasicMaterial;
    if (melee) {
      const k = melee.t / melee.travel;
      const d = NEAR * 1.05;
      this.meleeMark.scale.setScalar(this.worldR(0.95 - 0.4 * k, d));
      mk.opacity = 0.2 + 0.5 * k;
      mk.color.set(shields.length ? 0xffc84a : 0xff4a2a);
    } else mk.opacity = Math.max(0, mk.opacity - dt * 4);
    this.meleeMark.visible = mk.opacity > 0.01;
  }

  private updateShots(b: Battle, dt: number): void {
    const P = this.particles;
    const shields = b.hands.shields;
    // enemy bolts + their landing marks
    const live = new Set<number>();
    for (const s of b.foeShots) {
      if (s.kind === 'melee') continue;
      live.add(s.id);
      let v = this.foeShots.get(s.id);
      const [c1, c2] = this.shotColors(s);
      if (!v) {
        const r = s.kind === 'curse' ? 0.14 : s.kind === 'ember' ? 0.07 : 0.1;
        const obj = this.orb(c1, r, s.kind === 'bolt' && this.foeDef?.model === 'bandit' ? 'shard' : 'ball');
        this.scene.add(obj);
        const mark = this.makeMark(c1);
        this.camera.add(mark);
        v = { obj, mark, color: c1, color2: c2 };
        this.foeShots.set(s.id, v);
      }
      const d = this.depthDist(s.depth);
      this.world(s.pos, d, v.obj.position);
      // shrink as it nears so it never fills your view
      const near = clamp01((d - NEAR) / 3);
      v.obj.scale.setScalar(s.held ? 0.18 : 0.3 + 0.7 * near);
      v.obj.rotation.y += dt * 4;
      if (Math.random() < 0.8) P.emit({ count: s.kind === 'curse' ? 2 : 1, ...v.obj.position, color: c1, color2: c2, speed: 0.2, size: (s.kind === 'curse' ? 0.16 : 0.1) * v.obj.scale.x, life: 0.35, drag: 2, radius: 0.02 });
      // landing mark
      if (v.mark) {
        const k = clamp01(s.t / s.travel);
        const mark = v.mark;
        mark.visible = !s.held;
        this.local(s.to, NEAR * 1.04, mark.position);
        const rr = this.worldR(s.radius * 0.9 + 0.22 * (1 - k), NEAR * 1.04);
        mark.scale.setScalar(rr);
        mark.rotation.z += dt * (1 + 3 * k);
        const covered = shields.some((p) => b.dist(p, s.to) <= SHIELD_R + s.radius * 0.6) && (s.kind !== 'curse' || !!b.player.spells.holyWard);
        const col = covered ? GOLD : s.kind === 'curse' ? CURSE : k > 0.6 ? RED : WHITE;
        this.setMark(mark, col, (0.25 + 0.65 * k) * (covered ? 1 : 0.85));
      }
    }
    for (const id of [...this.foeShots.keys()]) if (!live.has(id)) this.removeShot(this.foeShots, id);

    // your shots
    const mine = new Set<number>();
    for (const s of b.myShots) {
      mine.add(s.id);
      let v = this.myShots.get(s.id);
      const [c1, c2] = this.myShotColors(s);
      if (!v) {
        const r = s.kind === 'frost' ? 0.05 : Math.max(0.03, s.size * 0.55);
        const obj = this.orb(c2, r, s.kind === 'frost' ? 'shard' : 'ball');
        ((obj.children[0] as THREE.Sprite).material as THREE.SpriteMaterial).color.copy(c1);
        this.scene.add(obj);
        v = { obj, mark: null, color: c1, color2: c2 };
        this.myShots.set(s.id, v);
      }
      const d = this.depthDist(s.depth);
      this.world(s.pos, d, v.obj.position);
      v.obj.scale.setScalar(1 + s.depth * 2.2);
      if (s.kind === 'frost') v.obj.lookAt(this.world(s.to, this.foeDist));
      P.emit({ count: 2, ...v.obj.position, color: c1, color2: c2, speed: 0.3, size: 0.05 + s.depth * 0.2, life: 0.3, drag: 2, radius: 0.01 });
    }
    for (const id of [...this.myShots.keys()]) if (!mine.has(id)) this.removeShot(this.myShots, id);

    // sigils hanging in the air
    const sig = new Set<number>();
    for (const s of b.sigils) {
      sig.add(s.id);
      let m = this.sigils.get(s.id);
      if (!m) {
        m = new THREE.Mesh(
          new THREE.PlaneGeometry(2, 2),
          new THREE.MeshBasicMaterial({ map: this.runeTex, color: 0xffc84a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
        );
        this.scene.add(m);
        this.sigils.set(s.id, m);
      }
      const d = this.depthDist(SIGIL_DEPTH);
      this.world(s.pos, d, m.position);
      m.quaternion.copy(this.camera.quaternion);
      m.rotateZ((b.time - s.born) * 0.6);
      const grow = easeOut(clamp01((b.time - s.born) / 0.3));
      m.scale.setScalar(this.worldR(s.r, d) * grow);
      const left = s.until - b.time;
      (m.material as THREE.MeshBasicMaterial).opacity = Math.min(1, left / 0.6) * (0.75 + 0.15 * Math.sin(b.time * 4));
    }
    for (const [id, m] of [...this.sigils]) if (!sig.has(id)) {
      this.scene.remove(m);
      this.sigils.delete(id);
    }

    // waves of flame rolling out
    for (const w of b.waves) {
      const d = this.depthDist(w.depth);
      for (let i = 0; i < 10; i++) {
        const p = this.world({ x: (Math.random() - 0.5) * 2.4, y: w.y + (Math.random() - 0.5) * 0.5 }, d);
        P.emit({ count: 1, ...p, color: C(0xff6a1a), color2: C(0xffd27a), speed: 0.3, size: 0.1 + w.depth * 0.5, life: 0.35, gravity: -1.5, drag: 1 });
      }
    }

    // blood tether
    if (b.tether > 0 && Math.random() < 0.9) {
      const f = this.foeChest();
      const p = this.world({ x: 0, y: -0.6 }, NEAR * 1.4);
      const dir = this.tmp2.copy(p).sub(f);
      const L = dir.length();
      dir.normalize();
      P.emit({ count: 3, ...f, color: C(0xc8102a), color2: C(0xff6a6a), speed: L / 0.5, size: 0.1, life: 0.5, drag: 0, dir: { x: dir.x, y: dir.y, z: dir.z }, spread: 0.04, radius: 0.15 });
    }
  }

  private updateFoe(b: Battle | null, dt: number): void {
    const rig = this.rig;
    if (!rig) return;
    const t = this.time;
    const g = rig.group;
    const breathe = Math.sin(t * 2.1);
    let z = 0, y = 0, lean = breathe * 0.03, armR = -0.1 + breathe * 0.05, armL = -0.1 - breathe * 0.05, headX = 0;
    if (rig.flies) y += 0.25 + Math.sin(t * 1.6) * 0.15;
    // spawn: rise from the mist
    const sp = clamp01((t - this.spawnAt) / 0.9);
    y -= (1 - easeOut(sp)) * 1.2;
    // wind-up pose
    const w = this.wind;
    const we = t - w.start;
    const melee = w.style === 'melee';
    if (we < w.dur + 0.3) {
      const k = we < w.dur ? smooth(we / w.dur) : 1 - (we - w.dur) / 0.3;
      lean -= 0.35 * k;
      armR -= 2.4 * k;
      armL -= (melee ? 0.6 : 1.6) * k;
      headX -= 0.2 * k;
      z -= 0.25 * k;
      if (!melee && we >= w.dur) {
        lean += 0.15;
        armR -= 1.5 * k;
      }
    }
    // lunge
    const le = t - this.lungeAt;
    const lungeDist = Math.max(0.5, this.camBase.z - 3.4 - rig.top * 0.9 - (rig.quadruped ? 0.6 : 0));
    if (le < this.lungeDur) {
      const k = le / this.lungeDur;
      z += -0.25 + (lungeDist + 0.25) * easeIn(k);
      lean += -0.35 + 0.75 * easeIn(k);
      armR += -2.4 + 3.0 * easeIn(clamp01((k - 0.6) / 0.4));
      if (rig.quadruped) y += Math.sin(k * Math.PI) * 0.5;
    } else if (le < this.lungeDur + 0.5) {
      const r = (le - this.lungeDur) / 0.5;
      z += lungeDist * (1 - smooth(r));
      lean += 0.4 * (1 - r);
      armR += 0.6 * (1 - r);
    }
    // hit reaction
    const he = t - this.hitAt;
    if (he < 0.5) {
      const k = Math.exp(-he * 9) * this.hitPower;
      z -= k * 0.35;
      lean -= k * 0.25;
      headX -= k * 0.3;
    }
    // charging: trembles and glows
    const charging = (b?.foe.charging ?? 0) > 0;
    this.charge += ((charging ? 1 : 0) - this.charge) * Math.min(1, dt * 3);
    if (this.charge > 0.01) {
      lean -= 0.2 * this.charge;
      armR -= 1.2 * this.charge;
      if (Math.random() < this.charge * 0.5) {
        const p = this.foeChest();
        const ang = Math.random() * Math.PI * 2;
        this.particles.emit({ count: 1, x: p.x + Math.cos(ang) * 1.2, y: p.y + Math.sin(ang) * 1.2, z: p.z, color: this.boltColor(), color2: WHITE, speed: 2.4, size: 0.1, life: 0.5, drag: 0, dir: { x: -Math.cos(ang), y: -Math.sin(ang), z: 0 }, spread: 0.05 });
      }
    }
    if (!b) g.position.x = 0;
    // death
    let sc = 1;
    if (this.deathAt >= 0) {
      const k = clamp01((t - this.deathAt) / 1.4);
      lean -= easeIn(k) * 1.2;
      y -= easeIn(k) * 1.6;
      sc = 1 - k * 0.3;
    }
    g.position.y = y;
    g.position.z = z;
    g.scale.setScalar(rig.scale * sc);
    rig.body.rotation.x = rig.quadruped ? -lean * 0.4 : lean;
    rig.head.rotation.x = headX;
    // lean into the drift
    const drift = b ? b.foe.x : 0;
    rig.body.rotation.z = -drift * 0.15;
    const busy = we < w.dur || le < this.lungeDur;
    if (!rig.quadruped) {
      rig.armR.rotation.x = armR;
      rig.armL.rotation.x = armL;
    } else if (this.foeDef?.model === 'wyrm') {
      const flare = we < w.dur ? 0.6 : 0;
      rig.armL.rotation.z = 0.2 + Math.sin(t * 1.4) * 0.15 + flare;
      rig.armR.rotation.z = -0.2 - Math.sin(t * 1.4) * 0.15 - flare;
    } else {
      rig.armR.rotation.x = Math.sin(t * 3) * 0.05 + (busy ? -0.5 : 0);
      rig.armL.rotation.x = -Math.sin(t * 3) * 0.05 + (busy ? -0.5 : 0);
    }
    // material flashes
    const hitGlow = he < 0.25 ? (1 - he / 0.25) * Math.min(1, this.hitPower) : 0;
    for (const m of rig.materials) {
      const base = m.userData.baseEmissive as THREE.Color;
      if (hitGlow > 0) {
        m.emissive.setRGB(1, 0.9, 0.8);
        m.emissiveIntensity = hitGlow * 0.8;
      } else {
        m.emissive.copy(base);
        m.emissiveIntensity = m.userData.baseEI as number;
      }
    }
    for (const m of rig.glow) if (hitGlow <= 0) m.emissiveIntensity = (m.userData.baseEI as number) * (1 + this.charge * 2.5 + 0.2 * Math.sin(t * 4));
    // guard bubble
    const guard = b?.foe.guard ?? 0;
    const gTarget = guard > 0 && this.deathAt < 0 ? 0.28 : 0;
    this.guardOpacity += (gTarget - this.guardOpacity) * Math.min(1, dt * 5);
    const gm = this.guardBubble.material as THREE.MeshStandardMaterial;
    gm.opacity = this.guardOpacity;
    this.guardBubble.visible = this.guardOpacity > 0.01;
    this.guardBubble.position.set(g.position.x, y + rig.top * 0.5, z);
    this.guardBubble.scale.set(rig.top * 0.45, rig.top * 0.6, rig.top * 0.45);
    this.guardBubble.rotation.y = t * 0.3;
    // stun stars
    const stunned = (b?.foe.stun ?? 0) > 0;
    this.stars.visible = stunned && this.deathAt < 0;
    if (this.stars.visible) {
      this.stars.position.set(g.position.x, y + rig.top + 0.1, z);
      this.stars.children.forEach((s, i) => {
        const ang = t * 3 + (i / 4) * Math.PI * 2;
        s.position.set(Math.cos(ang) * 0.4, Math.sin(t * 5 + i) * 0.05, Math.sin(ang) * 0.4);
        s.rotation.y = t * 4;
      });
    }
  }

  private updateProjectiles(dt: number): void {
    for (let i = this.projs.length - 1; i >= 0; i--) {
      const p = this.projs[i];
      p.t += dt;
      const k = Math.min(1, p.t / p.dur);
      p.obj.position.lerpVectors(p.from, p.to, k);
      p.obj.position.y += Math.sin(k * Math.PI) * p.arc;
      if (p.spin) p.obj.rotation.set(p.t * p.spin, p.t * p.spin * 0.7, 0);
      else p.obj.lookAt(p.to);
      p.trail?.(p.obj.position, dt);
      if (k >= 1) {
        this.scene.remove(p.obj);
        this.projs.splice(i, 1);
      }
    }
  }
}
