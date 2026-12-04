import type { SpellGestureId } from './spellGestures';
// Shared input types. The game only ever sees `InputIntent`; landmarks stay inside src/input.

export interface Vec2 {
  x: number;
  y: number;
}

/** One landmark in normalized image coordinates (x,y in [0,1] of the *unmirrored* frame; z ~ same scale as x). */
export type Landmark = [number, number, number];

export type HandLabel = 'Left' | 'Right';

export interface RawHand {
  /** Subject's hand as reported by the landmarker. */
  handedness: HandLabel;
  score: number;
  landmarks: Landmark[]; // 21 entries
}

/** One frame of raw tracking data. Also the unit of the recording format. */
export interface LandmarkFrame {
  /** Timestamp in ms (performance.now() domain or recording-relative). */
  t: number;
  hands: RawHand[];
}

export interface Recording {
  version: 1;
  /** width / height of the source video. Needed to normalize x vs y distances. */
  aspect: number;
  createdAt?: string;
  frames: LandmarkFrame[];
}

export type Pose = 'none' | 'open' | 'fist' | 'point' | 'pinch';

export interface HandGesture {
  present: boolean;
  handedness: HandLabel | null;
  /** Stable (debounced) pose. */
  pose: Pose;
  /** Instantaneous classifier output for this frame (for debug). */
  rawPose: Pose;
  confidence: number;
  /** 0 = fingers apart, 1 = fully pinched. */
  pinchStrength: number;
  /** thumb tip ↔ index tip distance in palm units. */
  pinchDistance: number;
  /** Index fingertip, mirrored image coords (x grows to the player's right). */
  fingertip: Vec2;
  /** Stable aim anchor (fingertip while pointing, knuckle + offset while pinching), unfiltered. */
  aimRaw: Vec2;
  /** One Euro-filtered aim anchor. */
  aimFiltered: Vec2;
  /** Wrist, mirrored image coords. */
  wrist: Vec2;
  /** Palm size (wrist → middle MCP) in image-height units: the hand's apparent size. */
  palmSize: number;
  /** d(ln palmSize)/dt, smoothed (1/s). Positive = moving toward camera. */
  sizeRate: number;
  /** palmSize / min(palmSize over the push window). */
  growth: number;
  /** Fingertip velocity, mirrored image units per second. */
  velocity: Vec2;
  /** Extension score per finger [index, middle, ring, pinky], 0 = curled, 1 = straight. */
  extension: [number, number, number, number];
  thumbExtension: number;
  /** True when the palm plane faces the camera (rather than edge-on). */
  palmFacing: boolean;
  /** ms timestamp this hand was last seen. */
  lastSeen: number;
  /** ms timestamp the current pose began. */
  poseSince: number;
}

export interface GestureState {
  t: number;
  aim: HandGesture;
  off: HandGesture;
  /** Edge: both palms were pushed toward the camera this frame. */
  push: boolean;
  /** 0..1 progress of the "both fists raised" pause gesture. */
  pauseProgress: number;
  /** Edge: pause gesture completed this frame. */
  pause: boolean;
}

export type InputSource = 'none' | 'hands' | 'mouse';

/** Everything the game is allowed to know about the player's input, per render frame. */
export interface InputIntent {
  /** Pointer in NDC (-1..1, y up): the casting-hand cursor (or the mouse). */
  aim: Vec2;
  /** Cursor velocity in NDC per second (for flings). */
  aimVel: Vec2;
  /** Whether the aim is actively driven right now (hand visible / mouse in window). */
  aimActive: boolean;
  source: InputSource;
  /** Casting-hand pinch (or mouse button): conjures and throws in battle, clicks in menus. */
  fireHeld: boolean;
  firePressed: boolean;
  fireReleased: boolean;
  /** Spell gestures recognized since the last poll (edges). */
  gestures: SpellGestureId[];
  /** Spellbook slot chosen by keyboard (1-based), edge. */
  castSlot: number | null;
  /** Ward: an open palm facing the camera (or Space held). */
  ward: boolean;
  /** Where each open palm is on screen (NDC): one ward per palm. */
  shields: Vec2[];
  /** Off hand palm on screen (NDC), and whether it pinches (two-hand spells). */
  offPos: Vec2 | null;
  offPinch: boolean;
  /** Palms held together (Mending Light). */
  channel: boolean;
  /** Where the cursor was just before the latest upward flick, and the latest drawn circle. */
  flickFrom: Vec2 | null;
  circle: { at: Vec2; r: number } | null;
  /** Holy ward: both palms (or Q held). */
  holyWard: boolean;
  /** Edge. */
  pause: boolean;
  pauseProgress: number;
  /** 0 = all good, 1 = all hands lost. */
  handLost: number;
  aimHandLost: boolean;
  offHandLost: boolean;
}

export function emptyIntent(): InputIntent {
  return {
    aim: { x: 0, y: 0 },
    aimVel: { x: 0, y: 0 },
    aimActive: false,
    source: 'none',
    fireHeld: false,
    firePressed: false,
    fireReleased: false,
    gestures: [],
    castSlot: null,
    ward: false,
    shields: [],
    offPos: null,
    offPinch: false,
    channel: false,
    flickFrom: null,
    circle: null,
    holyWard: false,
    pause: false,
    pauseProgress: 0,
    handLost: 0,
    aimHandLost: false,
    offHandLost: false,
  };
}

// MediaPipe hand landmark indices.
export const LM = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
} as const;

export const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];
