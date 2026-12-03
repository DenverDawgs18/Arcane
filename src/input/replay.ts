// Landmark recorder (R) and replay source (?replay=file.json).

import type { FrameSource, TrackerStats } from './handTracker';
import type { LandmarkFrame, Recording } from './types';

export class LandmarkRecorder {
  private frames: LandmarkFrame[] = [];
  private t0 = 0;
  recording = false;

  start(): void {
    this.frames = [];
    this.recording = true;
    this.t0 = -1;
  }

  push(frame: LandmarkFrame): void {
    if (!this.recording) return;
    if (this.t0 < 0) this.t0 = frame.t;
    // Deep copy with rounded numbers: smaller files, and the source arrays may be reused.
    this.frames.push({
      t: Math.round((frame.t - this.t0) * 10) / 10,
      hands: frame.hands.map((h) => ({
        handedness: h.handedness,
        score: Math.round(h.score * 1000) / 1000,
        landmarks: h.landmarks.map((l) => [round5(l[0]), round5(l[1]), round5(l[2])] as [number, number, number]),
      })),
    });
  }

  get frameCount(): number {
    return this.frames.length;
  }

  /** Stops recording and downloads the JSON. Returns the number of frames saved. */
  stopAndDownload(aspect: number): number {
    this.recording = false;
    const rec: Recording = { version: 1, aspect, createdAt: new Date().toISOString(), frames: this.frames };
    const blob = new Blob([JSON.stringify(rec)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `arcane-landmarks-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return this.frames.length;
  }
}

function round5(v: number): number {
  return Math.round(v * 1e5) / 1e5;
}

export async function loadRecording(url: string): Promise<Recording> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load recording ${url}: ${res.status}`);
  const rec = (await res.json()) as Recording;
  if (!rec || !Array.isArray(rec.frames)) throw new Error('Invalid recording file');
  return rec;
}

/** Plays a recording through the same pipeline as the webcam, looping, in real time. */
export class ReplaySource implements FrameSource {
  readonly stats: TrackerStats = { fps: 0, latency: 0, inference: 0, delegate: 'replay' };
  readonly video = null;
  onFrame: ((frame: LandmarkFrame) => void) | null = null;
  private timer = 0;
  private idx = 0;
  private start = 0;
  private loopOffset = 0;
  private readonly duration: number;
  private count = 0;
  private fpsT0 = 0;

  constructor(private rec: Recording, private loop = true) {
    const f = rec.frames;
    this.duration = f.length ? f[f.length - 1].t - f[0].t + 33 : 0;
  }

  get aspect(): number {
    return this.rec.aspect || 4 / 3;
  }

  begin(): void {
    this.start = performance.now();
    this.fpsT0 = this.start;
    this.idx = 0;
    this.loopOffset = 0;
    this.tick();
  }

  private tick = (): void => {
    const frames = this.rec.frames;
    if (!frames.length) return;
    const now = performance.now();
    const base = frames[0].t;
    while (this.idx < frames.length && frames[this.idx].t - base + this.loopOffset <= now - this.start) {
      const f = frames[this.idx++];
      this.count++;
      this.onFrame?.({ t: this.start + this.loopOffset + (f.t - base), hands: f.hands });
    }
    if (this.idx >= frames.length) {
      if (!this.loop) return;
      this.idx = 0;
      this.loopOffset += this.duration;
    }
    if (now - this.fpsT0 > 500) {
      this.stats.fps = (this.count * 1000) / (now - this.fpsT0);
      this.count = 0;
      this.fpsT0 = now;
    }
    this.timer = window.setTimeout(this.tick, 4);
  };

  stop(): void {
    clearTimeout(this.timer);
  }
}
