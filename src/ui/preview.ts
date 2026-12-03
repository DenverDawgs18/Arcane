// Mirrored webcam preview with landmarks and the recognized pose per hand.

import type { GestureState, HandGesture, LandmarkFrame, RawHand } from '../input/types';
import { HAND_CONNECTIONS } from '../input/types';

const POSE_LABEL: Record<string, string> = {
  none: '…',
  open: 'OPEN ✋',
  fist: 'FIST ✊',
  point: 'POINT ☝️',
  pinch: 'PINCH 🤏',
};

export function drawHands(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: LandmarkFrame | null,
  gesture: GestureState | null,
  aimHandLabel: 'Left' | 'Right',
  video: HTMLVideoElement | null,
  opts: { labels?: boolean; dimVideo?: number; lineWidth?: number } = {},
): void {
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  if (video && video.readyState >= 2) {
    // Mirror so it behaves like a mirror for the player.
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
    // cover-fit
    const vr = video.videoWidth / video.videoHeight;
    const cr = w / h;
    let sw = video.videoWidth, sh = video.videoHeight, sx = 0, sy = 0;
    if (vr > cr) {
      sw = sh * cr;
      sx = (video.videoWidth - sw) / 2;
    } else {
      sh = sw / cr;
      sy = (video.videoHeight - sh) / 2;
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = `rgba(12,8,4,${opts.dimVideo ?? 0.35})`;
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.fillStyle = '#140e08';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(201,160,64,0.15)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 20) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 20) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
  }
  ctx.restore();
  if (!frame) return;

  // Which raw hand is which role: match by wrist position to the gesture state.
  const lw = opts.lineWidth ?? 2;
  for (const hand of frame.hands) {
    const role = roleOf(hand, gesture, aimHandLabel);
    const color = role === 'aim' ? '#ffd27a' : '#8ad8ff';
    const px = (i: number) => (1 - hand.landmarks[i][0]) * w;
    const py = (i: number) => hand.landmarks[i][1] * h;
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.moveTo(px(a), py(a));
      ctx.lineTo(px(b), py(b));
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#fff';
    for (let i = 0; i < 21; i++) {
      ctx.beginPath();
      ctx.arc(px(i), py(i), i === 8 || i === 4 ? lw * 2 : lw * 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
    if (opts.labels !== false && gesture) {
      const g = role === 'aim' ? gesture.aim : gesture.off;
      drawLabel(ctx, px(0), py(0) + 14, g, role, color, Math.max(10, w / 26));
    }
  }
}

function roleOf(hand: RawHand, g: GestureState | null, aimLabel: 'Left' | 'Right'): 'aim' | 'off' {
  if (g) {
    const wx = 1 - hand.landmarks[0][0];
    const wy = hand.landmarks[0][1];
    const da = g.aim.present ? Math.hypot(g.aim.wrist.x - wx, g.aim.wrist.y - wy) : Infinity;
    const doff = g.off.present ? Math.hypot(g.off.wrist.x - wx, g.off.wrist.y - wy) : Infinity;
    if (da !== doff) return da < doff ? 'aim' : 'off';
  }
  return hand.handedness === aimLabel ? 'aim' : 'off';
}

function drawLabel(ctx: CanvasRenderingContext2D, x: number, y: number, g: HandGesture, role: 'aim' | 'off', color: string, size: number): void {
  const text = `${role === 'aim' ? 'CASTING' : 'OFF HAND'} · ${POSE_LABEL[g.pose]} ${Math.round(g.confidence * 100)}%`;
  ctx.font = `600 ${size}px ui-monospace, Menlo, monospace`;
  const tw = ctx.measureText(text).width;
  const bx = Math.max(2, Math.min(ctx.canvas.width - tw - 10, x - tw / 2 - 4));
  ctx.fillStyle = 'rgba(12,8,4,0.75)';
  ctx.fillRect(bx, y, tw + 8, size + 6);
  ctx.fillStyle = color;
  ctx.fillText(text, bx + 4, y + size);
}

export class CameraPreview {
  readonly root: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private rec: HTMLDivElement;
  visible = true;

  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'cam';
    this.canvas = document.createElement('canvas');
    this.canvas.width = 320;
    this.canvas.height = 240;
    this.ctx = this.canvas.getContext('2d')!;
    const tag = document.createElement('div');
    tag.className = 'tag';
    tag.textContent = 'C · HIDE CAMERA';
    this.rec = document.createElement('div');
    this.rec.className = 'rec';
    this.root.append(this.canvas, tag, this.rec);
    document.body.append(this.root);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.root.classList.toggle('hidden', !v);
  }

  setRecording(text: string): void {
    this.rec.textContent = text;
  }

  draw(frame: LandmarkFrame | null, g: GestureState | null, aimLabel: 'Left' | 'Right', video: HTMLVideoElement | null, aspect: number): void {
    if (!this.visible) return;
    const h = Math.round(320 / (aspect || 4 / 3));
    if (this.canvas.height !== h) this.canvas.height = h;
    drawHands(this.ctx, 320, h, frame, g, aimLabel, video, { lineWidth: 2 });
  }
}
