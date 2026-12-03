// Draws the duel: the act's backdrop, the foe (animated from duel events), spell and attack
// effects, the ward shield and barrier sigil, through warm bloom + vignette post-processing.

import * as THREE from 'three';
import type { Duel, DuelEvent } from '../game/duel';
import type { FoeDef } from '../game/foes';
import { SPELLS, type School, type SpellId } from '../game/spells';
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
  mind: [C(0x6a9aff), C(0xd0e0ff)],
};
const GOLD = C(0xffc84a);
const PALE_GOLD = C(0xfff2c0);
const RED = C(0xff3020);
const EMBER = C(0xff8a30);
const CURSE = C(0x9a4aff);
const CURSE2 = C(0x3aff8a);
const WHITE = C(0xffffff);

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
  // runes between the rings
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
  // a seven-pointed star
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

function heaterShield(size: number): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-size / 2, size / 2);
  s.quadraticCurveTo(0, size * 0.6, size / 2, size / 2);
  s.lineTo(size / 2, 0);
  s.quadraticCurveTo(size / 2, -size * 0.5, 0, -size * 0.72);
  s.quadraticCurveTo(-size / 2, -size * 0.5, -size / 2, 0);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.01, bevelSegments: 1 });
  geo.center();
  return geo;
}

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly post: PostFX;
  readonly particles = new Particles(6000);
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
  private bolts: { line: THREE.Line; age: number }[] = [];
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();

  // foe animation state
  private atk = { active: false, start: 0, windup: 0, travel: 0, style: 'melee' as string };
  private hitAt = -10;
  private hitPower = 0;
  private deathAt = -1;
  private spawnAt = 0;
  private charge = 0;
  private stunned = false;
  private stars: THREE.Group;
  private guardBubble: THREE.Mesh;
  private guardOpacity = 0;

  // player side
  private staff: THREE.Group;
  private staffGem: THREE.MeshStandardMaterial;
  private staffGlow = 0;
  private ward: THREE.Mesh;
  private wardMat: THREE.MeshStandardMaterial;
  private wardRim: THREE.Mesh;
  private wardOpacity = 0;
  private wardPulse = 0;
  private sigil: THREE.Mesh;
  private sigilOpacity = 0;
  private bark: THREE.Group;
  private barkOpacity = 0;
  private defeatAt = -1;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    this.camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.05, 300);
    this.scene.fog = new THREE.FogExp2(0x000000, 0.04);
    this.scenery.attach(this.scene);
    this.scene.add(this.particles.points, this.camera);

    // Staff in the bottom-right of view: the focus every spell leaves from.
    this.staff = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a22, flatShading: true, roughness: 0.8 });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.02, 0.7, 6), wood);
    shaft.position.y = -0.35;
    this.staff.add(shaft);
    const claw = new THREE.MeshStandardMaterial({ color: 0xb08a3a, metalness: 0.8, roughness: 0.35, flatShading: true });
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.09, 4), claw);
      const a = (i / 3) * Math.PI * 2;
      p.position.set(Math.cos(a) * 0.03, 0.02, Math.sin(a) * 0.03);
      p.rotation.set(Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4);
      this.staff.add(p);
    }
    this.staffGem = new THREE.MeshStandardMaterial({ color: 0xaad8ff, emissive: 0x4aa8ff, emissiveIntensity: 0.5, flatShading: true, roughness: 0.2 });
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.025, 0), this.staffGem);
    gem.position.y = 0.04;
    this.staff.add(gem);
    this.staff.position.set(0.5, -0.3, -1.05);
    this.staff.rotation.set(-0.15, 0, -0.22);
    this.camera.add(this.staff);
    const fill = new THREE.PointLight(0xffd0a0, 0.6, 3);
    fill.position.set(0, 0, 0.2);
    this.camera.add(fill);

    // Ward: a golden heater shield conjured in front of your off hand.
    this.wardMat = new THREE.MeshStandardMaterial({
      color: 0xffd27a, emissive: 0xffa020, emissiveIntensity: 0.3, metalness: 0.7, roughness: 0.35, transparent: true, opacity: 0, flatShading: true, depthWrite: false,
    });
    this.ward = new THREE.Mesh(heaterShield(0.36), this.wardMat);
    this.ward.position.set(-0.3, -0.14, -0.95);
    this.ward.renderOrder = 20;
    this.wardRim = new THREE.Mesh(
      new THREE.RingGeometry(0.22, 0.235, 48),
      new THREE.MeshBasicMaterial({ color: 0xfff2c0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.ward.add(this.wardRim);
    const cross = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.22, 0.01), new THREE.MeshBasicMaterial({ color: 0xfff6d8, transparent: true, opacity: 0, depthWrite: false }));
    cross.position.z = 0.02;
    const cross2 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.035, 0.01), cross.material);
    cross2.position.set(0, 0.04, 0.02);
    this.ward.add(cross, cross2);
    this.camera.add(this.ward);

    // Barrier sigil: a rune circle hanging in the air before you.
    this.sigil = new THREE.Mesh(
      new THREE.PlaneGeometry(1.05, 1.05),
      new THREE.MeshBasicMaterial({ map: runeTexture(), color: 0xffc84a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.sigil.position.set(0, -0.6, -1.75);
    this.sigil.rotation.x = -1.15;
    this.camera.add(this.sigil);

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
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.07, 0), new THREE.MeshBasicMaterial({ color: 0xfff0a0 }));
      this.stars.add(s);
    }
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
    this.atk.active = false;
    this.deathAt = -1;
    this.defeatAt = -1;
    this.charge = 0;
    this.stunned = false;
    this.hitAt = -10;
    this.projs.forEach((p) => this.scene.remove(p.obj));
    this.projs = [];
    this.timers = [];
    this.emitters = [];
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

  /** World → CSS pixels. */
  project(v: THREE.Vector3, out: { x: number; y: number }): boolean {
    const p = this.tmp.copy(v).project(this.camera);
    out.x = (p.x * 0.5 + 0.5) * this.width;
    out.y = (-p.y * 0.5 + 0.5) * this.height;
    return p.z < 1;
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

  private staffTip(out = new THREE.Vector3()): THREE.Vector3 {
    this.camera.updateMatrixWorld();
    return out.set(0, 0.06, 0).applyMatrix4(this.staff.matrixWorld);
  }

  /** The point foe attacks aim at: just in front of the ward. */
  private playerPoint(out = new THREE.Vector3()): THREE.Vector3 {
    this.camera.updateMatrixWorld();
    return out.set(-0.1, -0.12, -0.9).applyMatrix4(this.camera.matrixWorld);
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

  handleEvents(events: DuelEvent[], duel: Duel): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'cast':
          this.castSpell(ev.spell, ev.level, ev.flight);
          break;
        case 'spellImpact':
          this.spellImpact(ev.spell, ev.damage + ev.absorbed);
          break;
        case 'telegraph':
          this.telegraph(ev.move.kind === 'attack' ? ev.move.style : 'curse', ev.windup, ev.travel, ev.curse);
          break;
        case 'impact':
          this.impact(ev.result, ev.damage, ev.riposte + ev.thorns, !!ev.curse);
          break;
        case 'foeGuard':
          this.guardOpacity = 1;
          this.particles.emit({ count: 30, ...this.foeChest(), color: C(0x8ab0d8), color2: WHITE, speed: 3, size: 0.12, life: 0.6, drag: 3, radius: 0.8 });
          break;
        case 'foeHeal': {
          const p = this.foeChest();
          this.emitFor(0.8, () => this.particles.emit({ count: 3, x: p.x, y: p.y - 0.6, z: p.z, color: CURSE2, color2: PALE_GOLD, speed: 1.2, size: 0.12, life: 1, gravity: -2, radius: 0.6, dir: { x: 0, y: 1, z: 0 }, spread: 0.4 }));
          break;
        }
        case 'foeCharge':
          this.addTrauma(0.15);
          break;
        case 'interrupt': {
          const p = this.foeChest();
          this.particles.emit({ count: 40, x: p.x, y: p.y + 0.5, z: p.z, color: C(0xfff0a0), color2: WHITE, speed: 6, size: 0.15, life: 0.5, drag: 3 });
          this.charge = 0;
          break;
        }
        case 'burnTick':
          if (ev.who === 'foe') {
            const p = this.foeChest();
            this.particles.emit({ count: 26, x: p.x, y: p.y - 0.3, z: p.z, color: EMBER, color2: C(0xffd27a), speed: 2, size: 0.2, life: 0.7, gravity: -4, radius: 0.5 });
            this.foeHit(0.3);
          } else {
            this.flashScreen(EMBER, 0.2);
            this.addTrauma(0.15);
            const p = this.playerPoint();
            this.particles.emit({ count: 20, x: p.x, y: p.y - 0.4, z: p.z, color: EMBER, color2: C(0xffd27a), speed: 1.5, size: 0.06, life: 0.6, gravity: -3, radius: 0.4 });
          }
          break;
        case 'victory':
          this.deathAt = this.time;
          this.later(0.3, () => {
            const p = this.foeChest();
            this.particles.emit({ count: 90, x: p.x, y: p.y, z: p.z, color: GOLD, color2: PALE_GOLD, speed: 4, size: 0.16, life: 1.6, drag: 1.5, gravity: -1, radius: 0.6 });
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
    this.stunned = duel.foe.stunned;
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
    const halo = new THREE.Mesh(new THREE.IcosahedronGeometry(r * 1.8, 1), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.add(halo);
    return m;
  }

  private castSpell(spell: SpellId, level: number, flight: number): void {
    const def = SPELLS[spell];
    const [c1, c2] = SCHOOL_COLOR[def.school];
    this.staffGlow = 1;
    this.staffGem.emissive.copy(c1);
    const from = this.staffTip();
    const to = this.foeChest();
    const P = this.particles;
    const big = 1 + (level - 1) * 0.25;
    P.emit({ count: 16, ...from, color: c1, color2: c2, speed: 1.5, size: 0.05, life: 0.35, drag: 4 });
    switch (spell) {
      case 'firebolt':
        this.launch(this.orb(c2, 0.09 * big), from, to, flight, 0.4, (p) => P.emit({ count: 3, ...p, color: c1, color2: c2, speed: 0.6, size: 0.18 * big, life: 0.35, drag: 2, radius: 0.05 }));
        break;
      case 'flameWave':
        this.emitFor(flight, () => {
          for (let i = 0; i < 4; i++) {
            const x = (Math.random() - 0.5) * 3.6;
            P.emit({ count: 2, x: from.x + x * 0.3, y: from.y - 0.2, z: from.z - 0.2, color: c1, color2: c2, speed: Math.abs(to.z - from.z) / 0.7, size: 0.35, life: 0.7, drag: 0.2, dir: { x: x * 0.08, y: 0.05, z: -1 }, spread: 0.12, gravity: -1 });
          }
        });
        break;
      case 'frostLance':
        this.launch(this.orb(c2, 0.06 * big, 'shard'), from, to, flight, 0, (p) => P.emit({ count: 2, ...p, color: c1, color2: c2, speed: 0.4, size: 0.08, life: 0.5, drag: 1, gravity: 2 }));
        break;
      case 'thunder': {
        // Clouds gather above the foe, then the bolt lands at impact time.
        const sky = this.tmp2.copy(to).setY(to.y + 6);
        P.emit({ count: 40, x: sky.x, y: sky.y, z: sky.z, color: C(0x5a6a8a), color2: c1, speed: 1.5, size: 0.8, life: flight + 0.4, drag: 2, radius: 1.5, shrink: false });
        this.later(flight - 0.02, () => this.lightning(to, 6, c2));
        break;
      }
      case 'sigil':
        this.sigilOpacity = 0.01;
        break;
      case 'mend': {
        const p = this.playerPoint();
        this.emitFor(flight, () => P.emit({ count: 4, x: p.x, y: p.y - 0.5, z: p.z - 0.4, color: c1, color2: c2, speed: 1, size: 0.08, life: 1, gravity: -2.5, radius: 0.8, dir: { x: 0, y: 1, z: 0 }, spread: 0.3 }));
        break;
      }
      case 'ironbark':
        this.barkOpacity = 0.01;
        break;
      case 'gale':
        this.emitFor(flight, () => {
          for (let i = 0; i < 3; i++) {
            P.emit({ count: 2, x: from.x - 0.4 + Math.random() * 0.8 - 0.4, y: from.y + Math.random() * 0.5 - 0.1, z: from.z - 0.3, color: c1, color2: c2, speed: 14, size: 0.08, life: 0.5, drag: 0.5, dir: { x: 0, y: 0.03, z: -1 }, spread: 0.08 });
          }
        });
        break;
      case 'leech':
        this.emitFor(flight, () => {
          const f = this.foeChest(), p = this.playerPoint();
          const d = this.tmp2.copy(p).sub(f);
          const L = d.length();
          d.normalize();
          P.emit({ count: 4, x: f.x, y: f.y, z: f.z, color: c1, color2: c2, speed: L / 0.55, size: 0.12, life: 0.55, drag: 0, dir: { x: d.x, y: d.y, z: d.z }, spread: 0.06, radius: 0.15 });
        });
        break;
      case 'starfall':
        for (let i = 0; i < 6; i++) {
          const delay = (flight * i) / 7;
          this.later(delay, () => {
            const target = this.foeChest().add(new THREE.Vector3((Math.random() - 0.5) * 1.6, -0.3 + Math.random() * 0.8, (Math.random() - 0.5) * 0.8));
            const start = target.clone().add(new THREE.Vector3(-3 + Math.random() * 6, 9, -3));
            this.launch(this.orb(c2, 0.14, 'rock'), start, target, flight - delay + 0.02, 0, (p) => P.emit({ count: 3, ...p, color: c1, color2: c2, speed: 0.5, size: 0.3, life: 0.5, drag: 2 }), 6);
          });
        }
        break;
      case 'meditate': {
        const tip = from;
        this.emitFor(flight, () => {
          const a = Math.random() * Math.PI * 2;
          P.emit({ count: 2, x: tip.x + Math.cos(a) * 0.4, y: tip.y + Math.sin(a) * 0.4, z: tip.z, color: c1, color2: c2, speed: 0.8, size: 0.05, life: 0.4, drag: 0, dir: { x: -Math.cos(a), y: -Math.sin(a), z: 0 }, spread: 0.1 });
        });
        break;
      }
      case 'holyWard':
        break;
    }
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
      this.bolts.push({ line, age: 0 });
    }
    this.flashScreen(C(0xd8e4ff), 0.35);
    this.addTrauma(0.35);
  }

  private spellImpact(spell: SpellId, dealt: number): void {
    const def = SPELLS[spell];
    const [c1, c2] = SCHOOL_COLOR[def.school];
    const P = this.particles;
    const p = this.foeChest();
    if (def.damage) {
      const big = Math.min(1.6, 0.6 + dealt / 14);
      P.emit({ count: Math.round(40 * big), x: p.x, y: p.y, z: p.z, color: c1, color2: c2, speed: 5 * big, size: 0.22, life: 0.6, drag: 3 });
      P.emit({ count: 6, x: p.x, y: p.y, z: p.z, color: WHITE, speed: 1, size: 0.9 * big, life: 0.18, drag: 6 });
      this.foeHit(big);
      this.addTrauma(0.08 + dealt / 80);
      if (spell === 'frostLance') P.emit({ count: 24, x: p.x, y: p.y, z: p.z, color: c1, color2: WHITE, speed: 3, size: 0.1, life: 1.2, gravity: 5, drag: 1 });
      if (spell === 'flameWave') {
        for (let i = 0; i < 3; i++) this.later(i * 0.12, () => P.emit({ count: 20, x: p.x, y: p.y - 0.5, z: p.z, color: c1, color2: c2, speed: 2, size: 0.3, life: 0.8, gravity: -4, radius: 0.7 }));
      }
      if (spell === 'leech') this.flashScreen(c1, 0.25);
      if (spell === 'starfall') this.flashScreen(c2, 0.5);
    }
    if (spell === 'sigil') {
      this.sigilOpacity = 1;
      this.flashScreen(GOLD, 0.25);
    }
    if (spell === 'mend') this.flashScreen(c1, 0.3);
    if (spell === 'ironbark') {
      this.barkOpacity = 1;
      this.addTrauma(0.1);
    }
    if (spell === 'meditate') {
      const tip = this.staffTip();
      P.emit({ count: 30, ...tip, color: c1, color2: c2, speed: 2, size: 0.05, life: 0.6, drag: 3 });
      this.flashScreen(c1, 0.15);
    }
  }

  private telegraph(style: string, windup: number, travel: number, curse: boolean): void {
    this.atk = { active: true, start: this.time, windup, travel, style };
    const P = this.particles;
    if (style === 'bolt' || curse) {
      this.later(windup, () => {
        const from = this.foeMouth();
        const to = this.playerPoint();
        const color = curse ? CURSE : this.boltColor();
        const color2 = curse ? CURSE2 : WHITE;
        const orb = this.orb(color, curse ? 0.13 : 0.1);
        this.launch(orb, from, to, travel, curse ? 0.8 : 0.3, (p) => P.emit({ count: curse ? 3 : 2, ...p, color, color2, speed: 0.5, size: curse ? 0.2 : 0.14, life: 0.4, drag: 2, radius: 0.05 }), curse ? 3 : 0);
      });
      // gathering motes during the wind-up
      this.emitFor(windup, () => {
        const m = this.foeMouth();
        const a = Math.random() * Math.PI * 2;
        P.emit({ count: 1, x: m.x + Math.cos(a) * 0.5, y: m.y + Math.sin(a) * 0.5, z: m.z, color: curse ? CURSE : this.boltColor(), speed: 1.2, size: 0.08, life: 0.4, dir: { x: -Math.cos(a), y: -Math.sin(a), z: 0 }, spread: 0.1, drag: 0 });
      });
    } else if (style === 'breath') {
      this.later(windup, () =>
        this.emitFor(travel, () => {
          const m = this.foeMouth();
          const p = this.playerPoint();
          const d = this.tmp2.copy(p).sub(m);
          const L = d.length();
          d.normalize();
          P.emit({ count: 8, x: m.x, y: m.y, z: m.z, color: EMBER, color2: C(0xffe08a), speed: L / 0.6, size: 0.4, life: 0.6, drag: 0.3, dir: { x: d.x, y: d.y, z: d.z }, spread: 0.12 });
        }),
      );
    }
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
      default:
        return C(0xd8d0c0);
    }
  }

  private impact(result: 'hit' | 'ward' | 'perfect', damage: number, strikeBack: number, curse: boolean): void {
    const P = this.particles;
    this.camera.updateMatrixWorld();
    const wardPos = new THREE.Vector3().setFromMatrixPosition(this.ward.matrixWorld);
    if (curse) {
      if (result === 'perfect') {
        this.wardPulse = 1;
        P.emit({ count: 40, ...wardPos, color: PALE_GOLD, color2: WHITE, speed: 3, size: 0.06, life: 0.5, drag: 3 });
        this.flashScreen(PALE_GOLD, 0.3);
      } else {
        this.flashScreen(CURSE, 0.3);
        this.addTrauma(0.15);
      }
      return;
    }
    if (result === 'perfect') {
      this.wardPulse = 1;
      this.flashScreen(GOLD, 0.3);
      this.addTrauma(0.2);
      P.emit({ count: 60, ...wardPos, color: GOLD, color2: WHITE, speed: 3.5, size: 0.05, life: 0.5, drag: 3 });
      if (strikeBack > 0) {
        const to = this.foeChest();
        this.launch(this.orb(PALE_GOLD, 0.07), wardPos, to, 0.25, 0.1, (p) => P.emit({ count: 3, ...p, color: GOLD, color2: WHITE, speed: 0.3, size: 0.12, life: 0.25 }));
        this.later(0.25, () => {
          this.foeHit(0.8);
          P.emit({ count: 30, ...to, color: GOLD, color2: WHITE, speed: 4, size: 0.16, life: 0.45, drag: 3 });
        });
      }
    } else if (result === 'ward') {
      this.wardPulse = 0.6;
      this.flashScreen(GOLD, 0.15);
      this.addTrauma(0.25 + damage / 40);
      P.emit({ count: 26, ...wardPos, color: GOLD, color2: EMBER, speed: 2.5, size: 0.04, life: 0.4, drag: 3 });
      if (damage > 0) this.flashScreen(RED, 0.1);
    } else {
      this.flashScreen(RED, Math.min(0.45, 0.15 + damage / 50));
      this.addTrauma(0.35 + damage / 30);
    }
    if (strikeBack > 0 && result !== 'perfect') this.foeHit(0.5);
  }

  // -------------------------------------------------------------------------------------------
  // Per-frame
  // -------------------------------------------------------------------------------------------

  render(duel: Duel | null, dt: number, ward: { up: boolean; holy: boolean }): void {
    this.time += dt;
    const t = this.time;

    // timers + emitters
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

    this.updateFoe(duel, dt);
    this.updateProjectiles(dt);
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.age += dt;
      (b.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, 1 - b.age / 0.35) * (Math.random() < 0.3 ? 0.4 : 1);
      if (b.age > 0.35) {
        this.scene.remove(b.line);
        b.line.geometry.dispose();
        this.bolts.splice(i, 1);
      }
    }

    // ward shield
    const wantWard = ward.up && (!duel || !duel.over);
    this.wardOpacity += ((wantWard ? 1 : 0) - this.wardOpacity) * Math.min(1, dt * (wantWard ? 25 : 10));
    this.wardPulse = Math.max(0, this.wardPulse - dt * 2.5);
    const holy = ward.holy;
    this.ward.visible = this.wardOpacity > 0.01;
    this.wardMat.opacity = this.wardOpacity * 0.8;
    this.wardMat.emissive.set(holy ? 0xffe8b0 : 0xffa020);
    this.wardMat.emissiveIntensity = 0.25 + this.wardPulse * 1.2 + (holy ? 0.25 : 0);
    const ws = 0.62 * (holy ? 1.3 : 1) * (0.85 + 0.15 * this.wardOpacity) * (1 + this.wardPulse * 0.12);
    this.ward.scale.setScalar(ws);
    this.ward.position.x += ((holy ? -0.02 : -0.3) - this.ward.position.x) * Math.min(1, dt * 12);
    this.ward.rotation.y = holy ? 0 : 0.25;
    for (const c of this.ward.children) {
      const m = (c as THREE.Mesh).material as THREE.MeshBasicMaterial;
      m.opacity = this.wardOpacity * (c === this.wardRim ? 0.2 + this.wardPulse * 0.8 : 0.7);
    }
    this.wardRim.scale.setScalar(1 + this.wardPulse * 0.8);

    // barrier sigil & bark follow the player's state
    const barrier = duel ? duel.player.barrier : 0;
    const thorns = duel ? duel.player.thorns : 0;
    const sTarget = barrier > 0 && this.sigilOpacity > 0 ? 1 : 0;
    this.sigilOpacity += (sTarget - this.sigilOpacity) * Math.min(1, dt * 4);
    const sm = this.sigil.material as THREE.MeshBasicMaterial;
    sm.opacity = this.sigilOpacity * (0.55 + 0.1 * Math.sin(t * 3));
    this.sigil.visible = this.sigilOpacity > 0.01;
    this.sigil.rotation.z += dt * 0.25;
    const bTarget = thorns > 0 && this.barkOpacity > 0 ? 1 : 0;
    this.barkOpacity += (bTarget - this.barkOpacity) * Math.min(1, dt * 4);
    this.bark.visible = this.barkOpacity > 0.01;
    ((this.bark.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).opacity = this.barkOpacity * 0.9;
    this.bark.scale.setScalar(1.15 - 0.15 * this.barkOpacity);

    // staff
    this.staffGlow = Math.max(0, this.staffGlow - dt * 1.5);
    this.staffGem.emissiveIntensity = 0.5 + this.staffGlow * 2.5 + 0.1 * Math.sin(t * 2);
    if (this.staffGlow <= 0) this.staffGem.emissive.lerp(C(0x4aa8ff), Math.min(1, dt * 2));
    this.staff.position.y = -0.3 + Math.sin(t * 1.3) * 0.006 - this.staffGlow * 0.03;
    this.staff.rotation.x = -0.15 - this.staffGlow * 0.2;

    // camera: gentle sway, shake, defeat fall
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const sh = this.trauma * this.trauma;
    const cam = this.camera;
    cam.position.set(
      this.camBase.x + Math.sin(t * 0.37) * 0.06 + (Math.random() - 0.5) * sh * 0.35,
      this.camBase.y + Math.sin(t * 0.53) * 0.03 + (Math.random() - 0.5) * sh * 0.3,
      this.camBase.z,
    );
    cam.lookAt(this.camLook);
    cam.rotation.z += (Math.random() - 0.5) * sh * 0.05;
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

  private updateFoe(duel: Duel | null, dt: number): void {
    const rig = this.rig;
    if (!rig) return;
    const t = this.time;
    const g = rig.group;
    // idle
    const breathe = Math.sin(t * 2.1);
    let z = 0, y = 0, lean = breathe * 0.03, armR = -0.1 + breathe * 0.05, armL = -0.1 - breathe * 0.05, headX = 0;
    if (rig.flies) y += 0.25 + Math.sin(t * 1.6) * 0.15;
    // spawn: rise from the mist
    const sp = clamp01((t - this.spawnAt) / 0.9);
    y -= (1 - easeOut(sp)) * 1.2;
    // attack
    const a = this.atk;
    if (a.active) {
      const e = t - a.start;
      const lungeDist = Math.max(0.5, this.camBase.z - 3.4 - rig.top * 0.9 - (rig.quadruped ? 0.6 : 0));
      if (e < a.windup) {
        const k = smooth(e / a.windup);
        lean -= 0.35 * k;
        armR -= 2.4 * k;
        armL -= (a.style === 'melee' ? 0.6 : 1.6) * k;
        headX -= 0.2 * k;
        z -= 0.25 * k;
      } else if (e < a.windup + a.travel) {
        const k = (e - a.windup) / a.travel;
        if (a.style === 'melee') {
          z += -0.25 + (lungeDist + 0.25) * easeIn(k);
          lean += -0.35 + 0.75 * easeIn(k);
          armR += -2.4 + 3.0 * easeIn(clamp01((k - 0.6) / 0.4));
          armL -= 0.6;
          if (rig.quadruped) y += Math.sin(k * Math.PI) * 0.5;
        } else {
          lean += 0.15;
          armR -= 1.5;
          armL -= 1.2;
          headX += 0.15;
        }
      } else {
        const r = clamp01((e - a.windup - a.travel) / 0.5);
        if (a.style === 'melee') {
          z += lungeDist * (1 - smooth(r));
          lean += 0.4 * (1 - r);
          armR += 0.6 * (1 - r);
        }
        if (r >= 1) a.active = false;
      }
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
    const charging = !!duel?.foe.charging;
    this.charge += ((charging ? 1 : 0) - this.charge) * Math.min(1, dt * 3);
    if (this.charge > 0.01) {
      g.position.x = (Math.random() - 0.5) * 0.04 * this.charge;
      lean -= 0.2 * this.charge;
      armR -= 1.2 * this.charge;
      if (Math.random() < this.charge * 0.5) {
        const p = this.foeChest();
        const ang = Math.random() * Math.PI * 2;
        this.particles.emit({ count: 1, x: p.x + Math.cos(ang) * 1.2, y: p.y + Math.sin(ang) * 1.2, z: p.z, color: this.boltColor(), color2: WHITE, speed: 2.4, size: 0.1, life: 0.5, drag: 0, dir: { x: -Math.cos(ang), y: -Math.sin(ang), z: 0 }, spread: 0.05 });
      }
    } else g.position.x = 0;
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
    if (!rig.quadruped) {
      rig.armR.rotation.x = armR;
      rig.armL.rotation.x = armL;
    } else if (this.foeDef?.model === 'wyrm') {
      // wings beat slowly, flare on wind-up
      const flare = a.active && t - a.start < a.windup ? 0.6 : 0;
      rig.armL.rotation.z = 0.2 + Math.sin(t * 1.4) * 0.15 + flare;
      rig.armR.rotation.z = -0.2 - Math.sin(t * 1.4) * 0.15 - flare;
    } else {
      rig.armR.rotation.x = Math.sin(t * 3) * 0.05 + (a.active ? -0.5 : 0);
      rig.armL.rotation.x = -Math.sin(t * 3) * 0.05 + (a.active ? -0.5 : 0);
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
    const guard = duel?.foe.guard ?? 0;
    const gTarget = guard > 0 && this.deathAt < 0 ? 0.28 : 0;
    this.guardOpacity += (gTarget - this.guardOpacity) * Math.min(1, dt * 5);
    const gm = this.guardBubble.material as THREE.MeshStandardMaterial;
    gm.opacity = this.guardOpacity;
    this.guardBubble.visible = this.guardOpacity > 0.01;
    this.guardBubble.position.set(0, y + rig.top * 0.5, z);
    this.guardBubble.scale.set(rig.top * 0.45, rig.top * 0.6, rig.top * 0.45);
    this.guardBubble.rotation.y = t * 0.3;
    // stun stars
    this.stars.visible = this.stunned && this.deathAt < 0;
    if (this.stars.visible) {
      this.stars.position.set(0, y + rig.top + 0.1, z);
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
