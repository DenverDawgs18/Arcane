// Webcam + MediaPipe HandLandmarker, running in its own loop (requestVideoFrameCallback),
// decoupled from the render loop. Emits raw LandmarkFrames.

import type { HandLandmarker as HandLandmarkerT } from '@mediapipe/tasks-vision';
import type { HandLabel, LandmarkFrame, RawHand } from './types';

const VISION_VERSION = '1.3.0';
const WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/wasm`;
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export interface TrackerStats {
  fps: number;
  /** Capture → landmarks available, ms. */
  latency: number;
  /** Time spent inside detectForVideo, ms. */
  inference: number;
  delegate: 'GPU' | 'CPU' | 'replay' | 'none';
}

export interface FrameSource {
  readonly stats: TrackerStats;
  /** width / height of the source frames. */
  readonly aspect: number;
  /** Video element for previews (null in replay mode). */
  readonly video: HTMLVideoElement | null;
  onFrame: ((frame: LandmarkFrame) => void) | null;
  stop(): void;
}

export class WebcamTracker implements FrameSource {
  readonly stats: TrackerStats = { fps: 0, latency: 0, inference: 0, delegate: 'none' };
  readonly video: HTMLVideoElement;
  onFrame: ((frame: LandmarkFrame) => void) | null = null;
  private landmarker: HandLandmarkerT | null = null;
  private stream: MediaStream | null = null;
  private running = false;
  private lastVideoTime = -1;
  private lastTs = 0;
  private fpsAcc = 0;
  private fpsCount = 0;
  private fpsT0 = 0;

  constructor() {
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;
  }

  get aspect(): number {
    return this.video.videoWidth && this.video.videoHeight ? this.video.videoWidth / this.video.videoHeight : 4 / 3;
  }

  /** Request the camera. Must be called from a user gesture for the smoothest permission flow. */
  async startCamera(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 } },
    });
    this.video.srcObject = this.stream;
    await this.video.play();
  }

  async loadModel(onProgress?: (msg: string) => void): Promise<void> {
    onProgress?.('Loading hand tracking…');
    const vision = await import('@mediapipe/tasks-vision');
    const fileset = await vision.FilesetResolver.forVisionTasks(WASM_BASE);
    const make = (delegate: 'GPU' | 'CPU') =>
      vision.HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    try {
      this.landmarker = await make('GPU');
      this.stats.delegate = 'GPU';
    } catch (e) {
      console.warn('[arcane] GPU delegate failed, falling back to CPU', e);
      onProgress?.('GPU unavailable, using CPU tracking…');
      this.landmarker = await make('CPU');
      this.stats.delegate = 'CPU';
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.fpsT0 = performance.now();
    this.schedule();
  }

  private schedule(): void {
    if (!this.running) return;
    const v = this.video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: (now: number, meta: { captureTime?: number; expectedDisplayTime?: number }) => void) => number;
    };
    if (v.requestVideoFrameCallback) {
      v.requestVideoFrameCallback((_now, meta) => {
        this.process(meta.captureTime);
        this.schedule();
      });
    } else {
      setTimeout(() => {
        this.process(undefined);
        this.schedule();
      }, 8);
    }
  }

  private process(captureTime: number | undefined): void {
    const lm = this.landmarker;
    if (!lm || this.video.readyState < 2) return;
    if (this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;
    const t0 = performance.now();
    // detectForVideo requires strictly increasing timestamps.
    const ts = Math.max(t0, this.lastTs + 0.01);
    this.lastTs = ts;
    let res;
    try {
      res = lm.detectForVideo(this.video, ts);
    } catch (e) {
      console.warn('[arcane] detect failed', e);
      return;
    }
    const t1 = performance.now();
    this.stats.inference = this.stats.inference * 0.9 + (t1 - t0) * 0.1;
    // captureTime is in the performance.now() timeline when available.
    const lat = captureTime && captureTime > 0 && captureTime <= t1 ? t1 - captureTime : t1 - t0;
    this.stats.latency = this.stats.latency * 0.9 + lat * 0.1;
    this.fpsCount++;
    if (t1 - this.fpsT0 >= 500) {
      this.stats.fps = (this.fpsCount * 1000) / (t1 - this.fpsT0);
      this.fpsCount = 0;
      this.fpsT0 = t1;
    }
    this.fpsAcc++;

    const hands: RawHand[] = [];
    const handed = res.handedness ?? [];
    for (let i = 0; i < res.landmarks.length; i++) {
      const cat = handed[i]?.[0];
      hands.push({
        handedness: (cat?.categoryName === 'Left' ? 'Left' : 'Right') as HandLabel,
        score: cat?.score ?? 0.9,
        landmarks: res.landmarks[i].map((p) => [p.x, p.y, p.z] as [number, number, number]),
      });
    }
    // Stamp the frame with its capture time so filters see real inter-frame intervals.
    this.onFrame?.({ t: captureTime && captureTime > 0 ? captureTime : t0, hands });
  }

  stop(): void {
    this.running = false;
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.landmarker?.close();
    this.landmarker = null;
  }
}
