// Low-poly, flat-shaded foe models built from primitives. Each rig exposes a few pivots
// (body, head, arms) that the renderer animates for idle, wind-up, lunge, hit and death.

import * as THREE from 'three';
import type { FoeModel } from '../game/foes';

export interface FoeRig {
  group: THREE.Group;
  /** Pivot at the hips: lean / breathe. */
  body: THREE.Group;
  head: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  /** Height of the chest (spell target) and of the top (nameplate). */
  chest: number;
  top: number;
  /** Where foe projectiles/breath originate (in group space). */
  mouth: THREE.Vector3;
  materials: THREE.MeshStandardMaterial[];
  /** Emissive bits that glow brighter while charging. */
  glow: THREE.MeshStandardMaterial[];
  flies: boolean;
  quadruped: boolean;
  scale: number;
}

type Geo = THREE.BufferGeometry;

class Builder {
  mats: THREE.MeshStandardMaterial[] = [];
  glow: THREE.MeshStandardMaterial[] = [];
  mat(color: number, o: { emissive?: number; ei?: number; rough?: number; metal?: number; glow?: boolean; opacity?: number } = {}): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({
      color,
      flatShading: true,
      roughness: o.rough ?? 0.85,
      metalness: o.metal ?? 0.05,
      emissive: new THREE.Color(o.emissive ?? 0x000000),
      emissiveIntensity: o.ei ?? 1,
      transparent: o.opacity !== undefined,
      opacity: o.opacity ?? 1,
    });
    m.userData.baseEmissive = m.emissive.clone();
    m.userData.baseEI = m.emissiveIntensity;
    this.mats.push(m);
    if (o.glow) this.glow.push(m);
    return m;
  }
  add(parent: THREE.Object3D, geo: Geo, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    parent.add(m);
    return m;
  }
  pivot(parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Group {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  }
}

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, s = 6) => new THREE.CylinderGeometry(rt, rb, h, s);
const cone = (r: number, h: number, s = 6) => new THREE.ConeGeometry(r, h, s);
const ball = (r: number, d = 0) => new THREE.IcosahedronGeometry(r, d);
const dodec = (r: number) => new THREE.DodecahedronGeometry(r, 0);

interface Humanoid {
  b: Builder;
  rig: FoeRig;
}

/** Shared humanoid skeleton: legs, torso pivot, head pivot, arm pivots. */
function humanoid(o: {
  skin: number; cloth: number; legs: number; height?: number; width?: number; torsoGeo?: Geo; headGeo?: Geo; arm?: number; armLen?: number;
}): Humanoid {
  const b = new Builder();
  const group = new THREE.Group();
  const H = o.height ?? 1;
  const W = o.width ?? 1;
  const legM = b.mat(o.legs);
  const clothM = b.mat(o.cloth);
  const skinM = b.mat(o.skin);
  // legs
  b.add(group, box(0.18 * W, 0.8 * H, 0.2), legM, -0.14 * W, 0.4 * H, 0);
  b.add(group, box(0.18 * W, 0.8 * H, 0.2), legM, 0.14 * W, 0.4 * H, 0);
  const body = b.pivot(group, 0, 0.8 * H, 0);
  b.add(body, o.torsoGeo ?? box(0.56 * W, 0.7 * H, 0.32), clothM, 0, 0.35 * H, 0);
  const head = b.pivot(body, 0, 0.78 * H, 0);
  b.add(head, o.headGeo ?? box(0.3, 0.32, 0.3), skinM, 0, 0.12, 0);
  const armL = b.pivot(body, -0.36 * W, 0.62 * H, 0);
  const armR = b.pivot(body, 0.36 * W, 0.62 * H, 0);
  const aw = o.arm ?? 0.14, al = (o.armLen ?? 0.64) * H;
  b.add(armL, box(aw, al, aw), clothM, 0, -al / 2, 0);
  b.add(armR, box(aw, al, aw), clothM, 0, -al / 2, 0);
  b.add(armL, box(aw * 0.9, 0.12, aw * 0.9), skinM, 0, -al - 0.04, 0);
  b.add(armR, box(aw * 0.9, 0.12, aw * 0.9), skinM, 0, -al - 0.04, 0);
  const rig: FoeRig = {
    group, body, head, armL, armR,
    chest: 1.2 * H, top: 1.9 * H, mouth: new THREE.Vector3(0, 1.4 * H, 0.3),
    materials: b.mats, glow: b.glow, flies: false, quadruped: false, scale: 1,
  };
  return { b, rig };
}

function eyes(b: Builder, parent: THREE.Object3D, color: number, y = 0.15, z = 0.16, gap = 0.07, r = 0.035): void {
  const m = b.mat(color, { emissive: color, ei: 2.2, glow: true });
  b.add(parent, ball(r), m, -gap, y, z);
  b.add(parent, ball(r), m, gap, y, z);
}

function sword(b: Builder, arm: THREE.Object3D, len: number, blade: number, hilt: number, armLen = 0.64): void {
  const bm = b.mat(blade, { metal: 0.7, rough: 0.35 });
  const hm = b.mat(hilt);
  const g = b.pivot(arm, 0, -armLen - 0.05, 0.05);
  g.rotation.x = Math.PI / 2;
  b.add(g, box(0.06, 0.18, 0.06), hm, 0, -0.04, 0);
  b.add(g, box(0.28, 0.05, 0.07), hm, 0, 0.06, 0);
  b.add(g, box(0.08, len, 0.025), bm, 0, 0.08 + len / 2, 0);
}

function shield(b: Builder, arm: THREE.Object3D, color: number, trim: number, size = 0.5, armLen = 0.64): void {
  const s = new THREE.Shape();
  s.moveTo(-size / 2, size / 2);
  s.lineTo(size / 2, size / 2);
  s.lineTo(size / 2, 0);
  s.quadraticCurveTo(size / 2, -size * 0.45, 0, -size * 0.65);
  s.quadraticCurveTo(-size / 2, -size * 0.45, -size / 2, 0);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 });
  const m = b.add(arm, geo, b.mat(color, { metal: 0.3 }), 0, -armLen * 0.55, 0.12);
  b.add(m, box(0.06, size * 0.9, 0.02), b.mat(trim, { metal: 0.6, rough: 0.4 }), 0, 0, 0.08);
}

// -----------------------------------------------------------------------------------------------

function scarecrow(): FoeRig {
  const { b, rig } = humanoid({ skin: 0xd9b56a, cloth: 0x7a5a3a, legs: 0x5b4228, width: 0.9 });
  // central post
  b.add(rig.group, cyl(0.05, 0.06, 2.3), b.mat(0x4a3520), 0, 1.0, -0.12);
  const sack = rig.head.children[0] as THREE.Mesh;
  sack.geometry = ball(0.2, 1);
  b.add(rig.head, cone(0.32, 0.28, 8), b.mat(0x9c7a3c), 0, 0.33, 0);
  b.add(rig.head, cyl(0.34, 0.34, 0.03, 10), b.mat(0x9c7a3c), 0, 0.2, 0);
  eyes(b, rig.head, 0xffb347, 0.13, 0.18, 0.07, 0.03);
  rig.armL.rotation.z = -1.25;
  rig.armR.rotation.z = 1.25;
  // straw tufts
  const straw = b.mat(0xe7cc7a);
  for (const a of [rig.armL, rig.armR]) b.add(a, cone(0.09, 0.2, 5), straw, 0, -0.72, 0, Math.PI);
  return rig;
}

function wolf(): FoeRig {
  const b = new Builder();
  const group = new THREE.Group();
  const fur = b.mat(0x6d6f76), dark = b.mat(0x3e3f45), belly = b.mat(0x9a9ca3);
  const body = b.pivot(group, 0, 0.75, 0);
  b.add(body, box(0.5, 0.45, 1.1), fur, 0, 0, 0);
  b.add(body, box(0.42, 0.2, 0.9), belly, 0, -0.2, 0);
  b.add(body, box(0.55, 0.55, 0.35), dark, 0, 0.08, 0.35); // ruff
  const head = b.pivot(body, 0, 0.22, 0.6);
  b.add(head, box(0.36, 0.32, 0.36), fur, 0, 0, 0);
  b.add(head, box(0.2, 0.16, 0.3), belly, 0, -0.07, 0.28);
  b.add(head, box(0.06, 0.06, 0.06), b.mat(0x111111), 0, -0.02, 0.44);
  b.add(head, cone(0.07, 0.18, 4), dark, -0.12, 0.24, -0.04);
  b.add(head, cone(0.07, 0.18, 4), dark, 0.12, 0.24, -0.04);
  eyes(b, head, 0xffd34a, 0.06, 0.18, 0.1, 0.03);
  const legs: THREE.Group[] = [];
  for (const [x, z] of [[-0.18, 0.4], [0.18, 0.4], [-0.18, -0.4], [0.18, -0.4]]) {
    const leg = b.pivot(body, x, -0.15, z);
    b.add(leg, box(0.12, 0.6, 0.14), dark, 0, -0.3, 0);
    legs.push(leg);
  }
  const tail = b.pivot(body, 0, 0.1, -0.55);
  b.add(tail, cone(0.1, 0.55, 5), fur, 0, 0, -0.25, -Math.PI / 2 - 0.5);
  return {
    group, body, head, armL: legs[0], armR: legs[1], chest: 0.85, top: 1.5, mouth: new THREE.Vector3(0, 1.0, 1.0),
    materials: b.mats, glow: b.glow, flies: false, quadruped: true, scale: 1,
  };
}

function bandit(): FoeRig {
  const { b, rig } = humanoid({ skin: 0xc99b78, cloth: 0x5d4a33, legs: 0x3b3326 });
  const hood = b.mat(0x2f3a2a);
  b.add(rig.head, cone(0.26, 0.42, 6), hood, 0, 0.3, -0.02);
  b.add(rig.head, box(0.32, 0.12, 0.05), b.mat(0x5a1f1f), 0, 0.06, 0.16); // mask
  eyes(b, rig.head, 0xfff0c0, 0.16, 0.16, 0.07, 0.025);
  b.add(rig.body, box(0.6, 0.1, 0.36), b.mat(0x2a1d12), 0, 0.12, 0); // belt
  b.add(rig.body, box(0.62, 0.36, 0.34), hood, 0, 0.6, -0.02); // cloak shoulders
  sword(b, rig.armR, 0.55, 0xb8bcc4, 0x3a2a1a);
  shield(b, rig.armL, 0x6b4a2a, 0x9a9ea6, 0.42);
  return rig;
}

function hag(): FoeRig {
  const robe = new THREE.ConeGeometry(0.5, 1.4, 7);
  const { b, rig } = humanoid({ skin: 0x8fa36a, cloth: 0x3d2f4a, legs: 0x2a2233, torsoGeo: robe, height: 0.95 });
  // hide legs under robe
  rig.group.children.slice(0, 2).forEach((l) => (l.visible = false));
  (rig.body.children[0] as THREE.Mesh).position.y = 0.0;
  b.add(rig.head, cone(0.06, 0.2, 4), b.mat(0x8fa36a), 0, 0.08, 0.2, Math.PI / 2.2); // nose
  const hair = b.mat(0x9a9a8e);
  b.add(rig.head, box(0.38, 0.4, 0.2), hair, 0, 0.0, -0.1);
  b.add(rig.head, cone(0.3, 0.5, 6), b.mat(0x22182a), 0, 0.5, 0, -0.15);
  b.add(rig.head, cyl(0.38, 0.38, 0.03, 8), b.mat(0x22182a), 0, 0.27, 0);
  eyes(b, rig.head, 0x9cff6a, 0.16, 0.16, 0.07, 0.03);
  // gnarled staff with a glowing toad-skull
  const st = b.pivot(rig.armR, 0, -0.62, 0.05);
  b.add(st, cyl(0.03, 0.04, 1.7), b.mat(0x4a3520), 0, 0.3, 0);
  b.add(st, dodec(0.09), b.mat(0x9cff6a, { emissive: 0x58ff2a, ei: 1.6, glow: true }), 0, 1.18, 0);
  rig.mouth.set(0.35, 1.5, 0.2);
  return rig;
}

function troll(): FoeRig {
  const { b, rig } = humanoid({ skin: 0x5d7a4a, cloth: 0x4d6b3c, legs: 0x3d5530, width: 1.7, height: 1.45, arm: 0.28, armLen: 0.95, torsoGeo: dodec(0.62) });
  (rig.body.children[0] as THREE.Mesh).scale.set(1, 1.1, 0.8);
  (rig.head.children[0] as THREE.Mesh).geometry = dodec(0.26);
  rig.head.position.set(0, 0.95, 0.25);
  b.add(rig.head, box(0.38, 0.1, 0.12), b.mat(0x6a8a55), 0, -0.1, 0.18);
  b.add(rig.head, cone(0.035, 0.12, 4), b.mat(0xe8e0c4), -0.1, 0.0, 0.24);
  b.add(rig.head, cone(0.035, 0.12, 4), b.mat(0xe8e0c4), 0.1, 0.0, 0.24);
  eyes(b, rig.head, 0xffa030, 0.08, 0.22, 0.09, 0.035);
  const moss = b.mat(0x3a5a22);
  b.add(rig.body, dodec(0.3), moss, -0.3, 0.85, -0.1);
  b.add(rig.body, dodec(0.22), moss, 0.35, 0.8, 0.05);
  // club
  const c = b.pivot(rig.armR, 0, -1.4, 0.1);
  c.rotation.x = Math.PI / 2;
  b.add(c, cyl(0.07, 0.1, 0.6), b.mat(0x5b4026), 0, 0.1, 0);
  b.add(c, dodec(0.26), b.mat(0x6b4c2c), 0, 0.5, 0);
  rig.chest = 1.9;
  rig.top = 3.0;
  rig.mouth.set(0, 2.4, 0.4);
  rig.scale = 1;
  return rig;
}

function skeleton(): FoeRig {
  const bone = 0xe2dccb;
  const ribs = new THREE.CylinderGeometry(0.26, 0.2, 0.55, 6, 3, true);
  const { b, rig } = humanoid({ skin: bone, cloth: bone, legs: bone, width: 0.8, arm: 0.07, torsoGeo: ribs });
  b.add(rig.body, cyl(0.04, 0.04, 0.8), b.mat(bone), 0, 0.3, -0.12); // spine
  (rig.head.children[0] as THREE.Mesh).geometry = ball(0.17, 1);
  b.add(rig.head, box(0.18, 0.08, 0.14), b.mat(bone), 0, -0.04, 0.04);
  eyes(b, rig.head, 0x6ad7ff, 0.14, 0.14, 0.065, 0.035);
  b.add(rig.head, cone(0.22, 0.2, 6), b.mat(0x6b5a3c, { metal: 0.6 }), 0, 0.3, 0); // rusted helm
  sword(b, rig.armR, 0.6, 0x8a6a4a, 0x3a2a1a);
  shield(b, rig.armL, 0x5a4636, 0x7a6a5a, 0.45);
  return rig;
}

function wraith(): FoeRig {
  const b = new Builder();
  const group = new THREE.Group();
  const shroud = b.mat(0x8ab4c8, { emissive: 0x2a6a8a, ei: 0.6, opacity: 0.72 });
  const body = b.pivot(group, 0, 0.9, 0);
  b.add(body, new THREE.ConeGeometry(0.5, 1.7, 7, 1, true), shroud, 0, 0.1, 0, Math.PI);
  const head = b.pivot(body, 0, 1.0, 0);
  b.add(head, cone(0.28, 0.55, 7), shroud, 0, 0.12, -0.02);
  b.add(head, ball(0.18, 1), b.mat(0x0a0e14), 0, 0.0, 0.06);
  eyes(b, head, 0xb6f2ff, 0.03, 0.2, 0.07, 0.04);
  const armL = b.pivot(body, -0.4, 0.6, 0);
  const armR = b.pivot(body, 0.4, 0.6, 0);
  for (const a of [armL, armR]) {
    b.add(a, cone(0.12, 0.8, 5), shroud, 0, -0.35, 0, Math.PI);
    b.add(a, cone(0.05, 0.25, 4), b.mat(0xd8f4ff, { emissive: 0x6ad7ff, ei: 1, glow: true }), 0, -0.82, 0, Math.PI);
  }
  return { group, body, head, armL, armR, chest: 1.6, top: 2.4, mouth: new THREE.Vector3(0, 1.9, 0.3), materials: b.mats, glow: b.glow, flies: true, quadruped: false, scale: 1 };
}

function graveKnight(): FoeRig {
  const plate = 0x2b2d33;
  const { b, rig } = humanoid({ skin: plate, cloth: plate, legs: 0x1e1f24, width: 1.15, height: 1.1, arm: 0.18 });
  for (const m of rig.materials) {
    m.metalness = 0.6;
    m.roughness = 0.45;
  }
  (rig.head.children[0] as THREE.Mesh).geometry = cyl(0.17, 0.17, 0.36, 8);
  b.add(rig.head, box(0.3, 0.03, 0.03), b.mat(0x111111), 0, 0.15, 0.17);
  eyes(b, rig.head, 0x7dff9a, 0.15, 0.16, 0.06, 0.025);
  b.add(rig.head, cone(0.05, 0.4, 4), b.mat(0x5a1a1a), 0, 0.45, -0.05); // plume
  const pauld = b.mat(0x3a3c44, { metal: 0.6, rough: 0.4 });
  b.add(rig.body, ball(0.18, 0), pauld, -0.4, 0.68, 0);
  b.add(rig.body, ball(0.18, 0), pauld, 0.4, 0.68, 0);
  b.add(rig.body, box(0.5, 0.9, 0.05), b.mat(0x3d1a1a), 0, 0.3, -0.2); // tattered cape
  // greatsword (two-handed, held in right)
  const g = b.pivot(rig.armR, 0, -0.75, 0.05);
  g.rotation.x = Math.PI / 2;
  b.add(g, box(0.06, 0.25, 0.06), b.mat(0x2a1a10), 0, -0.05, 0);
  b.add(g, box(0.36, 0.06, 0.08), b.mat(0x55585f, { metal: 0.7 }), 0, 0.1, 0);
  b.add(g, box(0.12, 1.2, 0.03), b.mat(0x9aa3ad, { metal: 0.8, rough: 0.3, emissive: 0x1a5a2a, ei: 0.4, glow: true }), 0, 0.72, 0);
  return rig;
}

function lich(): FoeRig {
  const robe = new THREE.ConeGeometry(0.62, 1.8, 8);
  const { b, rig } = humanoid({ skin: 0xd8d0b8, cloth: 0x2a1840, legs: 0x1a0f28, torsoGeo: robe, height: 1.3, width: 1.2 });
  rig.group.children.slice(0, 2).forEach((l) => (l.visible = false));
  (rig.body.children[0] as THREE.Mesh).position.y = 0.05;
  (rig.head.children[0] as THREE.Mesh).geometry = ball(0.2, 1);
  eyes(b, rig.head, 0x9a6aff, 0.13, 0.16, 0.075, 0.04);
  // crown
  const gold = b.mat(0xc9a040, { metal: 0.8, rough: 0.35 });
  b.add(rig.head, cyl(0.2, 0.2, 0.08, 8), gold, 0, 0.3, 0);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    b.add(rig.head, cone(0.04, 0.16, 4), gold, Math.sin(a) * 0.19, 0.42, Math.cos(a) * 0.19);
  }
  b.add(rig.body, cone(0.55, 0.4, 8), b.mat(0x3a2258), 0, 0.85, 0); // mantle
  // staff + orb
  const st = b.pivot(rig.armR, 0, -0.75, 0.08);
  b.add(st, cyl(0.035, 0.035, 2.2), b.mat(0x2a2030), 0, 0.4, 0);
  b.add(st, ball(0.14, 1), b.mat(0xc8a0ff, { emissive: 0x8a4aff, ei: 2, glow: true }), 0, 1.55, 0);
  const orbitM = b.mat(0x6aff9a, { emissive: 0x3aff7a, ei: 1.5, glow: true });
  for (let i = 0; i < 3; i++) b.add(rig.body, ball(0.06), orbitM, Math.sin(i * 2.1) * 0.8, 1.1 + i * 0.2, Math.cos(i * 2.1) * 0.5);
  rig.chest = 1.9;
  rig.top = 2.9;
  rig.mouth.set(0.5, 2.6, 0.2);
  return rig;
}

function gargoyle(): FoeRig {
  const stone = 0x7a7f86;
  const { b, rig } = humanoid({ skin: stone, cloth: stone, legs: 0x5f646b, width: 1.2, arm: 0.17, armLen: 0.75 });
  for (const m of rig.materials) m.roughness = 1;
  (rig.head.children[0] as THREE.Mesh).geometry = dodec(0.2);
  b.add(rig.head, cone(0.05, 0.3, 4), b.mat(stone), -0.12, 0.3, -0.05, 0, 0, 0.4);
  b.add(rig.head, cone(0.05, 0.3, 4), b.mat(stone), 0.12, 0.3, -0.05, 0, 0, -0.4);
  eyes(b, rig.head, 0xff5a2a, 0.08, 0.17, 0.08, 0.035);
  const wing = b.mat(0x5a5f66);
  for (const s of [-1, 1]) {
    const w = b.pivot(rig.body, 0.25 * s, 0.6, -0.15);
    w.rotation.set(0, -0.5 * s, 0.4 * s);
    const sh = new THREE.Shape();
    sh.moveTo(0, 0);
    sh.lineTo(1.1 * s, 0.6);
    sh.lineTo(0.9 * s, -0.1);
    sh.lineTo(0.6 * s, 0.0);
    sh.lineTo(0.45 * s, -0.35);
    sh.closePath();
    b.add(w, new THREE.ShapeGeometry(sh), wing);
    (w.children[0] as THREE.Mesh).material = wing;
    wing.side = THREE.DoubleSide;
  }
  for (const a of [rig.armL, rig.armR]) for (let i = -1; i <= 1; i++) b.add(a, cone(0.025, 0.14, 4), b.mat(0x2a2a2a), i * 0.05, -0.88, 0.04, Math.PI);
  rig.flies = true;
  return rig;
}

function paladin(): FoeRig {
  const plate = 0x8a8478;
  const { b, rig } = humanoid({ skin: plate, cloth: plate, legs: 0x5a554c, width: 1.15, height: 1.15, arm: 0.18 });
  for (const m of rig.materials) {
    m.metalness = 0.65;
    m.roughness = 0.4;
  }
  (rig.head.children[0] as THREE.Mesh).geometry = cyl(0.18, 0.16, 0.38, 8);
  b.add(rig.head, box(0.04, 0.2, 0.03), b.mat(0x111111), 0, 0.12, 0.18);
  b.add(rig.head, box(0.26, 0.03, 0.03), b.mat(0x111111), 0, 0.16, 0.18);
  eyes(b, rig.head, 0xff3a2a, 0.16, 0.16, 0.06, 0.02);
  const tabard = b.mat(0x5a1414);
  b.add(rig.body, box(0.4, 0.95, 0.05), tabard, 0, 0.25, 0.18);
  b.add(rig.body, box(0.08, 0.35, 0.02), b.mat(0x1a1a1a), 0, 0.42, 0.21);
  b.add(rig.body, box(0.24, 0.08, 0.02), b.mat(0x1a1a1a), 0, 0.5, 0.21);
  // flanged mace
  const g = b.pivot(rig.armR, 0, -0.75, 0.05);
  g.rotation.x = Math.PI / 2;
  b.add(g, cyl(0.035, 0.035, 0.7), b.mat(0x3a2a1a), 0, 0.2, 0);
  b.add(g, new THREE.OctahedronGeometry(0.16, 0), b.mat(0x6a6a70, { metal: 0.8, rough: 0.3, emissive: 0x8a1a10, ei: 0.3, glow: true }), 0, 0.6, 0);
  shield(b, rig.armL, 0x2a2a30, 0xb08a3a, 0.7, 0.72);
  return rig;
}

function sorcerer(): FoeRig {
  const robe = new THREE.ConeGeometry(0.48, 1.5, 8);
  const { b, rig } = humanoid({ skin: 0xc9a08a, cloth: 0x7a1830, legs: 0x3a0f1a, torsoGeo: robe, height: 1.05 });
  rig.group.children.slice(0, 2).forEach((l) => (l.visible = false));
  (rig.body.children[0] as THREE.Mesh).position.y = 0.05;
  const hat = b.mat(0x4a0f1e);
  b.add(rig.head, cone(0.22, 0.7, 7), hat, 0, 0.6, -0.05, -0.2);
  b.add(rig.head, cyl(0.34, 0.34, 0.03, 10), hat, 0, 0.27, 0);
  b.add(rig.head, cone(0.12, 0.35, 5), b.mat(0xd8d8d0), 0, -0.18, 0.1, Math.PI); // beard
  eyes(b, rig.head, 0xffc04a, 0.16, 0.16, 0.07, 0.025);
  const gold = b.mat(0xc9a040, { metal: 0.8, rough: 0.35 });
  b.add(rig.body, cyl(0.3, 0.3, 0.06, 8), gold, 0, 0.35, 0);
  // floating tome + flame orb in hands
  b.add(rig.armL, box(0.3, 0.06, 0.24), b.mat(0x3a2210), 0, -0.72, 0.15);
  b.add(rig.armR, ball(0.1, 1), b.mat(0xffa040, { emissive: 0xff6a10, ei: 2.2, glow: true }), 0, -0.75, 0.15);
  rig.mouth.set(0.4, 1.3, 0.4);
  return rig;
}

function wyrm(): FoeRig {
  const b = new Builder();
  const group = new THREE.Group();
  const scale = b.mat(0x5a2a22, { rough: 0.7 });
  const bellyM = b.mat(0x7a4a2c);
  const horn = b.mat(0xd8cfb8);
  const body = b.pivot(group, 0, 1.4, -0.4);
  b.add(body, dodec(1.0), scale, 0, 0.2, 0).scale.set(1, 0.9, 1.4);
  b.add(body, box(0.9, 0.7, 1.4), bellyM, 0, -0.3, 0.4);
  // neck + head
  const neck = b.pivot(body, 0, 0.6, 0.9);
  b.add(neck, cyl(0.28, 0.4, 1.4, 7), scale, 0, 0.6, 0.2, 0.45);
  const head = b.pivot(neck, 0, 1.25, 0.6);
  b.add(head, box(0.55, 0.4, 0.8), scale, 0, 0, 0.1);
  b.add(head, box(0.42, 0.28, 0.5), scale, 0, -0.04, 0.6); // snout
  b.add(head, box(0.7, 0.12, 0.3), scale, 0, 0.2, -0.05); // brow ridge
  b.add(head, box(0.5, 0.2, 0.6), bellyM, 0, -0.2, 0.4);
  b.add(head, box(0.48, 0.12, 0.5), scale, 0, -0.32, 0.38); // jaw
  for (const s of [-1, 1]) {
    b.add(head, cone(0.09, 0.9, 5), horn, 0.3 * s, 0.4, -0.25, -0.7, 0, -0.7 * s);
    b.add(head, cone(0.05, 0.4, 4), horn, 0.34 * s, 0.0, 0.0, 0, 0, -1.4 * s); // cheek spikes
    b.add(head, cone(0.04, 0.25, 4), horn, 0.18 * s, -0.25, 0.55, Math.PI);
  }
  eyes(b, head, 0xffb020, 0.12, 0.51, 0.17, 0.05);
  // wings
  const wingM = b.mat(0x6a2a20, { rough: 0.9, emissive: 0x2a0804, ei: 1 });
  wingM.side = THREE.DoubleSide;
  const wings: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const w = b.pivot(body, 0.6 * s, 0.7, -0.2);
    const sh = new THREE.Shape();
    sh.moveTo(0, 0);
    sh.lineTo(2.6 * s, 1.6);
    sh.lineTo(2.9 * s, -0.2);
    sh.lineTo(2.0 * s, 0.2);
    sh.lineTo(1.6 * s, -0.7);
    sh.lineTo(0.9 * s, -0.2);
    sh.lineTo(0.5 * s, -0.8);
    sh.closePath();
    b.add(w, new THREE.ShapeGeometry(sh), wingM, 0, 0, 0, 0, -0.25 * s, 0);
    b.add(w, cyl(0.05, 0.05, 3.1), horn, 1.4 * s, 0.8, -0.2 * s, 0, -0.25 * s, -1.0 * s);
    wings.push(w);
  }
  // legs + tail
  for (const [x, z] of [[-0.6, 0.6], [0.6, 0.6], [-0.6, -0.6], [0.6, -0.6]]) b.add(body, box(0.3, 1.0, 0.35), scale, x, -0.9, z);
  for (let i = 0; i < 5; i++) b.add(body, cone(0.35 - i * 0.06, 0.6, 6), scale, Math.sin(i * 0.6) * 0.5, -0.4 - i * 0.12, -1.3 - i * 0.45, -Math.PI / 2 - 0.2);
  for (let i = 0; i < 5; i++) b.add(body, cone(0.12, 0.3, 4), horn, 0, 1.05 - i * 0.05, 0.6 - i * 0.45);
  const fire = b.mat(0xff8a30, { emissive: 0xff5a10, ei: 0.0, glow: true });
  b.add(head, ball(0.1, 1), fire, 0, -0.16, 0.86);
  return {
    group, body, head, armL: wings[0], armR: wings[1], chest: 1.8, top: 4.4, mouth: new THREE.Vector3(0, 3.6, 1.6),
    materials: b.mats, glow: b.glow, flies: false, quadruped: true, scale: 1,
  };
}

const BUILDERS: Record<FoeModel, () => FoeRig> = {
  scarecrow, wolf, bandit, hag, troll, skeleton, wraith, graveKnight, lich, gargoyle, paladin, sorcerer, wyrm,
};

export function buildFoe(model: FoeModel): FoeRig {
  const rig = BUILDERS[model]();
  rig.group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = true;
  });
  return rig;
}
