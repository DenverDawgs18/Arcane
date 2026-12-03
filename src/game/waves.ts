// Wave composition. Pure data: the game consumes a time-sorted spawn list.

import type { EnemyKind } from './types';

export interface SpawnEntry {
  /** Seconds after wave start. */
  at: number;
  kind: EnemyKind;
  /** Drones spawn in swarms sharing a path. */
  count: number;
}

export interface WaveDef {
  wave: number;
  boss: boolean;
  speedScale: number;
  spawns: SpawnEntry[];
}

export const BOSS_EVERY = 5;

export function isBossWave(n: number): boolean {
  return n > 0 && n % BOSS_EVERY === 0;
}

export function buildWave(n: number, rand: () => number = Math.random): WaveDef {
  const speedScale = 1 + 0.05 * (n - 1);
  if (isBossWave(n)) {
    return { wave: n, boss: true, speedScale, spawns: [{ at: 0.5, kind: 'boss', count: 1 }] };
  }
  const spawns: SpawnEntry[] = [];
  const cycle = Math.floor((n - 1) / BOSS_EVERY); // 0 for waves 1-4, 1 for 6-9...
  const local = ((n - 1) % BOSS_EVERY) + 1 + cycle * 2; // ramps, and stays harder after each boss
  const swarms = 3 + local;
  const swarmSize = Math.min(9, 3 + Math.floor(local / 2));
  const gap = Math.max(1.6, 3.6 - local * 0.18);
  for (let i = 0; i < swarms; i++) spawns.push({ at: 1 + i * gap + rand() * 0.6, kind: 'drone', count: swarmSize });
  const span = swarms * gap;
  const add = (kind: EnemyKind, count: number, start: number) => {
    for (let i = 0; i < count; i++) spawns.push({ at: start + ((i + 0.5) / count) * (span - start) + rand(), kind, count: 1 });
  };
  if (local >= 2) add('splitter', Math.floor(local / 2) + (local >= 5 ? 1 : 0), 2);
  if (local >= 3) add('caster', Math.floor((local - 1) / 2), 3);
  if (local >= 4) add('tank', Math.floor((local - 2) / 2), 4);
  spawns.sort((a, b) => a.at - b.at);
  return { wave: n, boss: false, speedScale, spawns };
}
