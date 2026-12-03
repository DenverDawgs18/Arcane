// Draws the simulation: syncs pooled views to entities (interpolated), turns game events into
// particles / shake / flashes, and renders through the post-processing chain.

import * as THREE from 'three';
import type { Game } from '../game/game';
import type { Enemy, GameEvent } from '../game/types';
import type { Quality } from '../settings';
import { Environment } from './environment';
import { Particles } from './particles';
import { PostFX } from './post';
import {
  buildBoltView,
  buildEnemyView,
  buildOrbView,
  glowSprite,
  KIND_COLOR,
  PALETTE,
  ViewPool,
  type BoltView,
  type EnemyView,
  type OrbView,
} from './views';

const SHIELD_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uColor;
  uniform vec3 uHit; // xy = uv of last hit, z = age (s)
  uniform float uAspect;
  // hex grid distance
  float hex(vec2 p) {
    p = abs(p);
    return max(dot(p, normalize(vec2(1.0, 1.7320508))), p.x);
  }
  vec4 hexCoords(vec2 uv) {
    vec2 r = vec2(1.0, 1.7320508);
    vec2 h = r * 0.5;
    vec2 a = mod(uv, r) - h;
    vec2 b = mod(uv - h, r) - h;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    return vec4(gv, uv - gv);
  }
  void main() {
    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    float r = length(p);
    vec4 hc = hexCoords(p * 14.0);
    float edge = smoothstep(0.42, 0.5, hex(hc.xy));
    float shimmer = 0.5 + 0.5 * sin(uTime * 3.0 + hc.z * 0.7 + hc.w * 1.3);
    // stronger toward the screen edges so the centre stays readable
    float rim = smoothstep(0.45, 1.05, r);
    float ring = smoothstep(0.012, 0.0, abs(r - 0.36)) + smoothstep(0.006, 0.0, abs(r - 0.33)) * 0.6;
    vec2 hp = (uHit.xy - 0.5) * vec2(uAspect, 1.0);
    float hd = length(p - hp);
    float wave = smoothstep(0.05, 0.0, abs(hd - uHit.z * 1.6)) * exp(-uHit.z * 3.0);
    float a = edge * (0.05 + 0.4 * rim) * (0.6 + 0.4 * shimmer) + ring * 0.35 + wave * 0.7 + rim * 0.04;
    gl_FragColor = vec4(uColor * a * uOpacity * 1.4, a * uOpacity);
  }
`;

const SHIELD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly post: PostFX;
  readonly particles = new Particles(7000);
  readonly env = new Environment();
  private enemyPools: Record<string, ViewPool<EnemyView>>;
  private boltPool: ViewPool<BoltView>;
  private orbPool: ViewPool<OrbView>;
  private shield: THREE.Mesh;
  private shieldMat: THREE.ShaderMaterial;
  private shieldOpacity = 0;
  private hand: THREE.Sprite;
  private handFlare = 0;
  private chargeGlow: THREE.Sprite;
  private shockRing: THREE.Mesh;
  private shockT = -1;
  private trauma = 0;
  private aberration = 0;
  private flash = 0;
  private flashColor = new THREE.Color();
  private time = 0;
  private tmpV = new THREE.Vector3();
  private tmpC = new THREE.Color();
  private wp = { x: 0, y: 0, z: 0 };
  width = 1;
  height = 1;
  quality: Quality = 'high';

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false });
    this.renderer.setClearColor(0x04020a, 1);
    this.camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
    this.scene.fog = new THREE.FogExp2(0x06031a, 0.0105);
    this.scene.add(this.env.group);
    this.scene.add(this.particles.points);
    this.scene.add(this.camera);

    const parent = this.scene;
    this.enemyPools = {
      drone: new ViewPool(() => buildEnemyView('drone'), parent),
      splitter: new ViewPool(() => buildEnemyView('splitter'), parent),
      caster: new ViewPool(() => buildEnemyView('caster'), parent),
      tank: new ViewPool(() => buildEnemyView('tank'), parent),
      boss: new ViewPool(() => buildEnemyView('boss'), parent),
    };
    this.boltPool = new ViewPool(buildBoltView, parent);
    this.orbPool = new ViewPool(buildOrbView, parent);
    // Prewarm so shader compilation and allocation happen before play.
    this.enemyPools.drone.prewarm(24);
    this.enemyPools.splitter.prewarm(4);
    this.enemyPools.caster.prewarm(4);
    this.enemyPools.tank.prewarm(3);
    this.enemyPools.boss.prewarm(1);
    this.boltPool.prewarm(16);
    this.orbPool.prewarm(12);

    // Shield: a hex-grid barrier glued to the camera.
    this.shieldMat = new THREE.ShaderMaterial({
      vertexShader: SHIELD_VERT,
      fragmentShader: SHIELD_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uColor: { value: PALETTE.cyan.clone() },
        uHit: { value: new THREE.Vector3(0.5, 0.5, 10) },
        uAspect: { value: 16 / 9 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    this.shield = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.shieldMat);
    this.shield.position.z = -1.2;
    this.shield.renderOrder = 10;
    this.camera.add(this.shield);

    // The casting hand: a glowing focus where bolts are born.
    this.hand = glowSprite(PALETTE.cyan, 0.9, 0.6);
    this.hand.position.set(0.95, -0.85, -1.0);
    this.hand.renderOrder = 11;
    this.scene.add(this.hand);
    this.chargeGlow = glowSprite(PALETTE.magenta, 0.01, 1);
    this.chargeGlow.position.set(0, -0.6, -1.4);
    this.scene.add(this.chargeGlow);

    this.shockRing = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.08, 8, 96),
      new THREE.MeshBasicMaterial({ color: PALETTE.white, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.shockRing.visible = false;
    this.scene.add(this.shockRing);

    this.post = new PostFX(this.renderer, this.scene, this.camera);
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const dpr = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(q === 'high' ? Math.min(dpr, 1.5) : q === 'medium' ? Math.min(dpr, 1.0) : 0.75);
    this.post.setQuality(q);
    this.particles.density = q === 'low' ? 0.5 : q === 'medium' ? 0.75 : 1;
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
    // Size the shield plane to cover the view at its depth.
    const hh = 2 * Math.tan((this.camera.fov * Math.PI) / 360) * 1.2;
    this.shield.scale.set(hh * this.camera.aspect, hh, 1);
    this.shieldMat.uniforms.uAspect.value = this.camera.aspect;
  }

  /** World → CSS pixel coordinates. Returns false if behind the camera. */
  project(x: number, y: number, z: number, out: { x: number; y: number }): boolean {
    const v = this.tmpV.set(x, y, z).project(this.camera);
    out.x = (v.x * 0.5 + 0.5) * this.width;
    out.y = (-v.y * 0.5 + 0.5) * this.height;
    return v.z < 1;
  }

  addTrauma(t: number): void {
    this.trauma = Math.min(1, this.trauma + t);
  }

  // -------------------------------------------------------------------------------------------

  handleEvents(events: GameEvent[]): void {
    const P = this.particles;
    for (const ev of events) {
      switch (ev.type) {
        case 'fire':
          this.handFlare = ev.charged ? 1.6 : 1;
          P.emit({ count: ev.charged ? 40 : 14, x: ev.x, y: ev.y, z: ev.z - 0.3, color: ev.charged ? PALETTE.magenta : PALETTE.cyan, color2: PALETTE.white, speed: ev.charged ? 7 : 4, size: 0.12, life: 0.35, drag: 5, dir: { x: 0, y: 0, z: -1 }, spread: 0.6 });
          if (ev.charged) this.addTrauma(0.25 * ev.power);
          break;
        case 'hit': {
          const c = ev.weak ? PALETTE.gold : KIND_COLOR[ev.kind];
          P.emit({ count: ev.charged ? 30 : 14, x: ev.x, y: ev.y, z: ev.z, color: c, color2: PALETTE.white, speed: 9, size: 0.35, life: 0.4, drag: 4 });
          this.addTrauma(ev.weak ? 0.18 : 0.06);
          break;
        }
        case 'kill': {
          const c = KIND_COLOR[ev.kind];
          const big = ev.kind === 'boss' ? 4 : ev.radius;
          P.emit({ count: 30 + big * 22, x: ev.x, y: ev.y, z: ev.z, color: c, color2: PALETTE.white, speed: 10 + big * 5, size: 0.38 + big * 0.12, life: 0.75, drag: 2.5, radius: big * 0.3 });
          P.emit({ count: 6 + big * 3, x: ev.x, y: ev.y, z: ev.z, color: PALETTE.white, speed: 3, size: 0.9 + big * 0.3, life: 0.22, drag: 6 });
          // Rune sparks that linger and fall.
          P.emit({ count: 12 + big * 8, x: ev.x, y: ev.y, z: ev.z, color: c, speed: 6, size: 0.25, life: 1.4, drag: 1.2, gravity: 6, shrink: false });
          this.addTrauma(Math.min(0.5, 0.12 + big * 0.06));
          this.aberration = Math.max(this.aberration, ev.kind === 'tank' || ev.kind === 'boss' ? 0.02 : 0.006);
          this.env.pulse = Math.min(1, this.env.pulse + 0.25);
          break;
        }
        case 'deflect':
          P.emit({ count: 10, x: ev.x, y: ev.y, z: ev.z, color: PALETTE.white, color2: PALETTE.gold, speed: 12, size: 0.18, life: 0.25, drag: 5 });
          break;
        case 'armorBreak':
          P.emit({ count: 50, x: ev.x, y: ev.y, z: ev.z, color: PALETTE.gold, color2: PALETTE.amber, speed: 14, size: 0.4, life: 0.9, drag: 2, gravity: 8, radius: 1.2 });
          this.addTrauma(0.3);
          this.aberration = Math.max(this.aberration, 0.015);
          break;
        case 'orbShot':
          P.emit({ count: 20, x: ev.x, y: ev.y, z: ev.z, color: PALETTE.red, color2: PALETTE.amber, speed: 8, size: 0.35, life: 0.45, drag: 4 });
          break;
        case 'enemyTelegraph':
          P.emit({ count: 10, x: ev.x, y: ev.y, z: ev.z + 1.2, color: PALETTE.magenta, speed: 2, size: 0.4, life: 0.6, drag: 1 });
          break;
        case 'enemyFire':
          P.emit({ count: ev.big ? 14 : 8, x: ev.x, y: ev.y, z: ev.z, color: PALETTE.red, color2: PALETTE.magenta, speed: 4, size: 0.5, life: 0.4, drag: 3 });
          break;
        case 'block': {
          // Ripple on the shield where the projectile struck.
          const s = { x: 0, y: 0 };
          this.project(ev.x, ev.y, -6, s);
          this.shieldMat.uniforms.uHit.value.set(s.x / this.width, 1 - s.y / this.height, 0);
          P.emit({ count: ev.big ? 10 : 16, x: ev.x * 0.6, y: ev.y * 0.6, z: -3.2, color: PALETTE.cyan, color2: PALETTE.white, speed: 5, size: 0.12, life: 0.5, drag: 3, dir: { x: 0, y: 0, z: -1 }, spread: 0.8 });
          this.addTrauma(ev.big ? 0.2 : 0.1);
          break;
        }
        case 'playerHit':
          this.flash = 0.9;
          this.flashColor.set(1, 0.08, 0.15);
          this.addTrauma(0.6);
          this.aberration = Math.max(this.aberration, 0.03);
          break;
        case 'shockwave':
          this.shockT = 0;
          this.shockRing.visible = true;
          this.flash = 0.8;
          this.flashColor.set(0.75, 0.6, 1);
          this.aberration = 0.05;
          this.addTrauma(0.7);
          this.env.pulse = 1;
          for (let i = 0; i < 3; i++)
            P.emit({ count: 70, x: 0, y: 0, z: -4 - i * 3, color: PALETTE.violet, color2: PALETTE.cyan, speed: 30, size: 0.35, life: 1.0, drag: 1.5, dir: { x: 0, y: 0, z: -1 }, spread: 0.85 });
          break;
        case 'bossDefeated':
          for (let i = 0; i < 4; i++)
            P.emit({ count: 160, x: ev.x, y: ev.y, z: ev.z, color: i % 2 ? PALETTE.magenta : PALETTE.gold, color2: PALETTE.white, speed: 22 + i * 6, size: 1, life: 1.6, drag: 1.2, radius: 3 });
          this.flash = 0.7;
          this.flashColor.set(1, 0.8, 1);
          this.aberration = 0.06;
          this.addTrauma(1);
          break;
        case 'bossIntro':
          this.addTrauma(0.3);
          this.env.pulse = 1;
          break;
        case 'gameOver':
          this.flash = 1;
          this.flashColor.set(1, 0.05, 0.1);
          this.aberration = 0.05;
          this.addTrauma(0.8);
          break;
        default:
          break;
      }
    }
  }

  // -------------------------------------------------------------------------------------------

  private syncEnemy(e: Enemy, a: number, t: number): void {
    let v = e.view as EnemyView | null;
    if (v && e.viewKind !== e.kind) {
      this.enemyPools[v.kind].release(v);
      v = null;
    }
    if (!v) {
      v = this.enemyPools[e.kind].acquire();
      e.view = v;
      e.viewKind = e.kind;
    }
    const x = e.px + (e.x - e.px) * a;
    const y = e.py + (e.y - e.py) * a;
    const z = e.pz + (e.z - e.pz) * a;
    v.root.position.set(x, y, z);
    const appear = 1 - e.spawnIn / 0.35;
    v.root.scale.setScalar(Math.max(0.01, appear));
    v.spin.rotation.set(e.rot * 0.7, e.rot, e.rot * 0.3);

    // White hit flash
    const f = e.flash;
    for (const tm of v.tint) tm.mat.color.copy(tm.base).lerp(PALETTE.white, f);
    v.glow.material.opacity = (e.kind === 'boss' ? 0.14 : 0.28) + f * 0.55;

    if (e.kind === 'drone') {
      v.extra.ring.rotation.set(Math.PI / 2 + Math.sin(t * 3 + e.phase) * 0.4, e.rot * 2, 0);
    } else if (e.kind === 'caster') {
      v.extra.rune.rotation.z = t * 1.2 + e.phase;
      const ch = v.extra.charge as THREE.Sprite;
      ch.scale.setScalar(0.1 + e.telegraph * 3.2 + Math.sin(t * 30) * e.telegraph * 0.3);
      ch.material.opacity = e.telegraph;
      v.spin.rotation.set(0, 0, e.rot);
    } else if (e.kind === 'tank') {
      v.extra.shell.visible = e.armor > 0;
      v.extra.shell.rotation.set(-e.rot * 0.4, e.rot * 0.3, 0);
    } else if (e.kind === 'boss') {
      const ringA = v.extra.ringA as THREE.Mesh, ringB = v.extra.ringB as THREE.Mesh;
      ringA.rotation.set(Math.sin(t * 0.3) * 0.3, Math.cos(t * 0.27) * 0.3, e.rot);
      ringB.rotation.set(Math.cos(t * 0.21) * 0.6, Math.sin(t * 0.33) * 0.5, -e.rot * 1.3);
      v.extra.rune.rotation.z = -e.rot * 0.5;
      const tele = e.telegraph;
      const rm = (v.extra.rune as THREE.LineSegments).material as THREE.LineBasicMaterial;
      rm.color.copy(PALETTE.magenta).lerp(PALETTE.red, tele);
      rm.opacity = 0.4 + tele * 0.6 * (0.6 + 0.4 * Math.sin(t * 25));
      (ringB.material as THREE.MeshBasicMaterial).color.copy(PALETTE.cyan).lerp(PALETTE.red, tele);
      const dying = e.bossState === 'dying';
      if (dying) v.root.scale.setScalar(Math.max(0.01, 1 - e.bossTime / 1.6));
      for (let i = 0; i < 3; i++) {
        const w = v.extra['weak' + i];
        // same formula as Game.weakPoint, but relative to the boss
        const ang = e.rot * 1.4 + (i * Math.PI * 2) / 3;
        w.position.set(Math.cos(ang) * 7.2, Math.sin(ang) * 7.2, 1.5);
        const open = e.weakOpen * (e.weakHp[i] > 0 ? 1 : 0.15);
        const orb = w.children[0] as THREE.Mesh;
        const shell = w.children[1] as THREE.LineSegments;
        const g = w.children[2] as THREE.Sprite;
        orb.scale.setScalar(0.45 + open * 0.75 + Math.sin(t * 12 + i) * 0.08 * open);
        (orb.material as THREE.MeshBasicMaterial).color.copy(PALETTE.violet).lerp(PALETTE.gold, open);
        shell.scale.setScalar(1 + open * 0.5);
        shell.rotation.set(t * 2, t * 1.3 + i, 0);
        (shell.material as THREE.LineBasicMaterial).color.copy(PALETTE.magenta).lerp(PALETTE.white, open * 0.5);
        g.material.opacity = open * 0.9;
        g.scale.setScalar(4 + open * 3);
      }
    }
  }

  render(game: Game, realDt: number, simDt: number): void {
    this.time += realDt;
    const t = this.time;
    const a = game.alpha;

    // Enemies
    for (const e of game.enemies) {
      if (e.active) this.syncEnemy(e, a, t);
      else if (e.view) {
        this.enemyPools[(e.view as EnemyView).kind].release(e.view as EnemyView);
        e.view = null;
        e.viewKind = null;
      }
    }
    // Lock-on: brighten the targeted enemy's glow a touch
    const tgt = game.aimTarget;
    if (tgt && tgt.view) (tgt.view as EnemyView).glow.material.opacity += 0.25;

    // Bolts + trails
    const P = this.particles;
    for (const b of game.bolts) {
      let v = b.view as BoltView | null;
      if (!b.active) {
        if (v) {
          this.boltPool.release(v);
          b.view = null;
        }
        continue;
      }
      if (!v) {
        v = this.boltPool.acquire();
        b.view = v;
      }
      const x = b.px + (b.x - b.px) * a, y = b.py + (b.y - b.py) * a, z = b.pz + (b.z - b.pz) * a;
      v.root.position.set(x, y, z);
      const s = b.charged ? 1 + b.power * 1.6 : 1;
      v.core.scale.setScalar(s);
      v.glow.scale.setScalar(b.charged ? 3 + b.power * 4 : 2.2);
      v.glow.material.color.copy(b.charged ? PALETTE.magenta : PALETTE.cyan);
      v.ring.visible = b.charged;
      if (b.charged) {
        v.ring.scale.setScalar(0.8 + b.power);
        v.ring.rotation.set(t * 4, t * 3, 0);
      }
      if (simDt > 0) {
        P.emit({ count: b.charged ? 4 : 2, x, y, z, color: b.charged ? PALETTE.magenta : PALETTE.cyan, color2: PALETTE.white, speed: 0.6, size: b.charged ? 0.9 : 0.35, life: b.charged ? 0.45 : 0.28, drag: 2, radius: b.charged ? 0.4 : 0.08 });
      }
    }

    // Enemy orbs
    for (const o of game.orbs) {
      let v = o.view as OrbView | null;
      if (!o.active) {
        if (v) {
          this.orbPool.release(v);
          o.view = null;
        }
        continue;
      }
      if (!v) {
        v = this.orbPool.acquire();
        o.view = v;
      }
      const x = o.px + (o.x - o.px) * a, y = o.py + (o.y - o.py) * a, z = o.pz + (o.z - o.pz) * a;
      v.root.position.set(x, y, z);
      v.root.scale.setScalar(o.big ? 1.6 : 1);
      v.spikes.rotation.set(t * 5, t * 3, 0);
      v.glow.scale.setScalar(3 + Math.sin(t * 20 + o.id) * 0.5);
      if (simDt > 0) P.emit({ count: 1, x, y, z, color: PALETTE.red, color2: PALETTE.amber, speed: 0.4, size: o.big ? 0.9 : 0.6, life: 0.3, drag: 1 });
    }

    // Shield
    const shieldTarget = game.shieldUp ? 1 : 0;
    this.shieldOpacity += (shieldTarget - this.shieldOpacity) * Math.min(1, realDt * (game.shieldUp ? 22 : 10));
    const su = this.shieldMat.uniforms;
    su.uOpacity.value = this.shieldOpacity * (0.75 + 0.25 * Math.min(1, game.mana / 30));
    su.uTime.value = t;
    su.uHit.value.z += realDt;
    this.shield.visible = this.shieldOpacity > 0.01;

    // Casting hand + charge orb
    this.handFlare = Math.max(0, this.handFlare - realDt * 6);
    this.hand.scale.setScalar(0.7 + this.handFlare * 0.8);
    this.hand.material.opacity = 0.35 + this.handFlare * 0.5;
    const ch = game.charging ? game.charge : 0;
    this.chargeGlow.scale.setScalar(0.01 + ch * 1.4 + (ch >= 1 ? Math.sin(t * 30) * 0.12 : 0));
    this.chargeGlow.material.color.copy(PALETTE.violet).lerp(PALETTE.magenta, ch);
    if (game.charging && simDt > 0 && Math.random() < 0.6) {
      // Sparks spiralling into the charge orb.
      const ang = Math.random() * Math.PI * 2;
      P.emit({ count: 1, x: Math.cos(ang) * 1.2, y: -0.6 + Math.sin(ang) * 0.8, z: -2.2, color: PALETTE.magenta, color2: PALETTE.cyan, speed: 0.5, size: 0.2, life: 0.3, drag: 0 });
    }

    // Shockwave ring
    if (this.shockT >= 0) {
      this.shockT += realDt;
      const k = this.shockT / 0.9;
      const r = 2 + k * 60;
      this.shockRing.scale.set(r * 1.4, r, r);
      this.shockRing.position.set(0, 0, -4 - k * 40);
      (this.shockRing.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - k);
      if (k >= 1) {
        this.shockT = -1;
        this.shockRing.visible = false;
      }
    }

    // Particles run on game time (they freeze during hit-stop for extra punch).
    P.update(simDt);
    this.env.speed = 9 * (game.timeScale * game.handLostScale);
    this.env.update(realDt * game.timeScale * game.handLostScale, t);

    // Camera shake (trauma²)
    this.trauma = Math.max(0, this.trauma - realDt * 1.6);
    const sh = this.trauma * this.trauma;
    const n1 = Math.sin(t * 61.3) * 0.5 + Math.sin(t * 97.1) * 0.5;
    const n2 = Math.sin(t * 53.7 + 1.3) * 0.5 + Math.sin(t * 83.9 + 2.1) * 0.5;
    const n3 = Math.sin(t * 71.1 + 4.2);
    this.camera.position.set(n1 * sh * 0.5, n2 * sh * 0.4, 0);
    this.camera.rotation.set(n2 * sh * 0.02, n1 * sh * 0.02, n3 * sh * 0.03);

    // Post uniforms
    this.flash = Math.max(0, this.flash - realDt * 2.2);
    this.aberration = Math.max(0.0, this.aberration - realDt * 0.08);
    const u = this.post.u;
    u.uAberration.value = this.aberration + game.shockwaveFlash * 0.02;
    u.uFlash.value = this.flash;
    u.uFlashColor.value.copy(this.flashColor);
    u.uTime.value = t;
    u.uLost.value = 1 - game.handLostScale;
    u.uDesat.value = game.mode === 'gameover' ? Math.min(0.7, game.gameOverTime * 0.6) : 0;
    u.uVignette.value = 1 + (1 - game.health / game.maxHealth) * 0.35;

    this.post.render(realDt);
  }

  /** Screen position of an enemy's lock-on point (CSS px). */
  enemyScreen(e: Enemy, out: { x: number; y: number }): boolean {
    return this.project(e.x, e.y, e.z, out);
  }

  /** Approximate on-screen radius in px for an enemy. */
  enemyScreenRadius(e: Enemy): number {
    const d = Math.max(1, -e.z);
    const f = this.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    return (e.radius * f) / d;
  }

  weakPointScreen(game: Game, e: Enemy, i: number, out: { x: number; y: number }): boolean {
    game.weakPoint(e, i, this.wp);
    return this.project(this.wp.x, this.wp.y, this.wp.z, out);
  }

  get colorTmp(): THREE.Color {
    return this.tmpC;
  }
}
