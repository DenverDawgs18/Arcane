// Foes of the three acts, their models and their move patterns. In the real-time battle a foe
// telegraphs each move (wind-up), performs it, rests for `tempo` seconds, then starts the next.

export type FoeModel =
  | 'scarecrow' | 'wolf' | 'bandit' | 'hag' | 'troll'
  | 'skeleton' | 'wraith' | 'graveKnight' | 'lich'
  | 'gargoyle' | 'paladin' | 'sorcerer' | 'wyrm';

export type AttackStyle = 'melee' | 'bolt' | 'breath';
export type CurseKind = 'weak' | 'hex' | 'burn';

export type Move =
  | { kind: 'attack'; name: string; dmg: number; hits?: number; style: AttackStyle; burn?: number; lifesteal?: boolean }
  | { kind: 'guard'; name: string; amount: number }
  | { kind: 'heal'; name: string; amount: number }
  | { kind: 'curse'; name: string; curse: CurseKind; amount: number }
  | { kind: 'charge'; name: string; next: Move & { kind: 'attack' } };

export interface FoeDef {
  id: string;
  name: string;
  title: string;
  model: FoeModel;
  hp: number;
  boss?: boolean;
  /** Moves are used in order, looping; `shuffle` picks randomly from the list instead (never twice in a row). */
  moves: Move[];
  shuffle?: boolean;
  /** Fraction of incoming damage removed by natural armour. */
  armor?: number;
  /** Seconds of rest between moves (default 1.4). */
  tempo?: number;
  /** How far it drifts side to side, in screen units (default 0.3). */
  strafe?: number;
}

export const TRAINING_FOE: FoeDef = {
  id: 'effigy', name: 'Straw Effigy', title: 'the village training dummy', model: 'scarecrow', hp: 40, tempo: 1.6, strafe: 0.22,
  moves: [
    { kind: 'attack', name: 'Thrown Straw', dmg: 3, style: 'bolt' },
    { kind: 'attack', name: 'Straw Flurry', dmg: 2, hits: 2, style: 'bolt' },
  ],
};

export interface Act {
  name: string;
  subtitle: string;
  scene: 'forest' | 'crypt' | 'castle';
  foes: FoeDef[];
  boss: FoeDef;
}

export const ACTS: Act[] = [
  {
    name: 'The Darkwood',
    subtitle: 'where the old road dies among the trees',
    scene: 'forest',
    foes: [
      { id: 'wolf', name: 'Grey Wolf', title: 'hungry and patient', model: 'wolf', hp: 22, shuffle: true, tempo: 1.1, strafe: 0.45,
        moves: [
          { kind: 'attack', name: 'Bite', dmg: 6, style: 'melee' },
          { kind: 'attack', name: 'Frenzy', dmg: 3, hits: 2, style: 'melee' },
          { kind: 'attack', name: 'Lunge', dmg: 7, style: 'melee' },
        ] },
      { id: 'bandit', name: 'Highway Bandit', title: 'your purse or your life', model: 'bandit', hp: 28,
        moves: [
          { kind: 'attack', name: 'Slash', dmg: 7, style: 'melee' },
          { kind: 'guard', name: 'Raise Buckler', amount: 6 },
          { kind: 'attack', name: 'Thrown Knife', dmg: 5, style: 'bolt' },
          { kind: 'attack', name: 'Double Cut', dmg: 4, hits: 2, style: 'melee' },
        ] },
      { id: 'hag', name: 'Bog Hag', title: 'she smells of peat and spite', model: 'hag', hp: 24, strafe: 0.35,
        moves: [
          { kind: 'curse', name: 'Withering Hex', curse: 'weak', amount: 2 },
          { kind: 'attack', name: 'Swamp Bolt', dmg: 6, style: 'bolt' },
          { kind: 'heal', name: 'Brew', amount: 6 },
          { kind: 'attack', name: 'Rake', dmg: 5, style: 'melee' },
        ] },
    ],
    boss: { id: 'troll', name: 'Moss Troll', title: 'warden of the rotten bridge', model: 'troll', hp: 72, boss: true, tempo: 1.6, strafe: 0.15,
      moves: [
        { kind: 'attack', name: 'Club', dmg: 9, style: 'melee' },
        { kind: 'guard', name: 'Thick Hide', amount: 10 },
        { kind: 'charge', name: 'Rears Back…', next: { kind: 'attack', name: 'Bridge-Breaker', dmg: 22, style: 'melee' } },
        { kind: 'attack', name: 'Stomp', dmg: 5, hits: 2, style: 'melee' },
      ] },
  },
  {
    name: 'The Barrow Crypt',
    subtitle: 'where the dead keep their counsel',
    scene: 'crypt',
    foes: [
      { id: 'skeleton', name: 'Restless Bones', title: 'a soldier who never stopped marching', model: 'skeleton', hp: 32, armor: 0.15,
        moves: [
          { kind: 'attack', name: 'Rusted Blade', dmg: 8, style: 'melee' },
          { kind: 'guard', name: 'Shield Wall', amount: 9 },
          { kind: 'attack', name: 'Rattling Flurry', dmg: 4, hits: 3, style: 'melee' },
        ] },
      { id: 'wraith', name: 'Wailing Wraith', title: 'a grief given teeth', model: 'wraith', hp: 28, shuffle: true, strafe: 0.5,
        moves: [
          { kind: 'curse', name: 'Mournful Hex', curse: 'hex', amount: 2 },
          { kind: 'attack', name: 'Soul Drain', dmg: 7, style: 'bolt', lifesteal: true },
          { kind: 'attack', name: 'Chill Touch', dmg: 9, style: 'melee' },
        ] },
      { id: 'graveKnight', name: 'Grave Knight', title: 'oathbound beyond death', model: 'graveKnight', hp: 42, armor: 0.2, tempo: 1.6,
        moves: [
          { kind: 'attack', name: 'Cleave', dmg: 11, style: 'melee' },
          { kind: 'charge', name: 'Raises Greatsword…', next: { kind: 'attack', name: 'Executioner', dmg: 24, style: 'melee' } },
          { kind: 'guard', name: 'Black Plate', amount: 10 },
        ] },
    ],
    boss: { id: 'lich', name: 'The Barrow Lich', title: 'who traded his name for forever', model: 'lich', hp: 115, boss: true, strafe: 0.35,
      moves: [
        { kind: 'attack', name: 'Grave Bolts', dmg: 6, hits: 2, style: 'bolt' },
        { kind: 'curse', name: 'Curse of Embers', curse: 'burn', amount: 5 },
        { kind: 'guard', name: 'Bone Aegis', amount: 14 },
        { kind: 'charge', name: 'Gathers Deathlight…', next: { kind: 'attack', name: 'Finger of Death', dmg: 30, style: 'bolt' } },
        { kind: 'attack', name: 'Soul Siphon', dmg: 9, style: 'bolt', lifesteal: true },
      ] },
  },
  {
    name: 'Castle Ashenmoor',
    subtitle: 'where the Wyrm sleeps upon a stolen throne',
    scene: 'castle',
    foes: [
      { id: 'gargoyle', name: 'Gargoyle', title: 'carved to watch, woken to kill', model: 'gargoyle', hp: 46, armor: 0.25, strafe: 0.4,
        moves: [
          { kind: 'guard', name: 'Turn to Stone', amount: 14 },
          { kind: 'attack', name: 'Stone Talons', dmg: 7, hits: 2, style: 'melee' },
          { kind: 'attack', name: 'Dive', dmg: 13, style: 'melee' },
        ] },
      { id: 'paladin', name: 'Fallen Paladin', title: 'his oath curdled to cruelty', model: 'paladin', hp: 56, armor: 0.15,
        moves: [
          { kind: 'attack', name: 'Smite', dmg: 12, style: 'melee' },
          { kind: 'guard', name: 'Tower Shield', amount: 12 },
          { kind: 'charge', name: 'Profane Prayer…', next: { kind: 'attack', name: 'Judgement', dmg: 27, style: 'bolt' } },
          { kind: 'curse', name: 'Sap Courage', curse: 'weak', amount: 2 },
        ] },
      { id: 'sorcerer', name: 'Court Sorcerer', title: 'the Wyrm’s whispering tongue', model: 'sorcerer', hp: 42, shuffle: true, tempo: 1.1, strafe: 0.4,
        moves: [
          { kind: 'attack', name: 'Fireball', dmg: 10, style: 'bolt', burn: 3 },
          { kind: 'attack', name: 'Arcane Volley', dmg: 4, hits: 3, style: 'bolt' },
          { kind: 'curse', name: 'Hex of Silence', curse: 'hex', amount: 2 },
          { kind: 'heal', name: 'Dark Draught', amount: 8 },
        ] },
    ],
    boss: { id: 'wyrm', name: 'The Ashen Wyrm', title: 'last of the old fire', model: 'wyrm', hp: 190, boss: true, armor: 0.1, tempo: 1.5, strafe: 0.12,
      moves: [
        { kind: 'attack', name: 'Rending Claws', dmg: 9, hits: 2, style: 'melee' },
        { kind: 'curse', name: 'Terrible Roar', curse: 'weak', amount: 2 },
        { kind: 'charge', name: 'Draws a Deep Breath…', next: { kind: 'attack', name: 'Dragonfire', dmg: 12, hits: 2, style: 'breath', burn: 4 } },
        { kind: 'guard', name: 'Wing Shroud', amount: 18 },
        { kind: 'attack', name: 'Tail Lash', dmg: 15, style: 'melee' },
      ] },
  },
];
