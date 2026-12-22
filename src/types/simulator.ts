export const ARENA_WIDTH = 640;
export const ARENA_HEIGHT = 792;
export const BALL_RADIUS = 30;

// Exact center-of-mass reflection boundaries in Monster Strike 640x792 (232:287 real battlefield) space
export const WALL_MIN_X = BALL_RADIUS;
export const WALL_MAX_X = ARENA_WIDTH - BALL_RADIUS;
export const WALL_MIN_Y = BALL_RADIUS;
export const WALL_MAX_Y = ARENA_HEIGHT - BALL_RADIUS;

export interface WallBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export type WallSide = 'top' | 'right' | 'bottom' | 'left';
export type ShotType = 'pierce' | 'reflect';

export type EnemyKind =
  | 'boss'
  | 'midboss'
  | 'book'
  | 'zombie'
  | 'fenrir'
  | 'dogu'
  | 'puyo'
  | 'eyeball'
  | 'mine'
  | 'wind'
  | 'warp';

export interface Vec2 {
  x: number;
  y: number;
}

export interface EnemyEntity {
  id: string;
  kind: EnemyKind;
  label: string;
  subLabel?: string;
  x: number;
  y: number;
  radius: number;
  weakpointRadius?: number;
  weakpointOffset?: Vec2;
  /** Optional luminous aura/barrier ring radius (e.g. central Book in Battle 1) */
  auraRadius?: number;
  /** Number shown as attack turn counter (e.g. wipe turn or mine detonation turn) */
  turnCount?: number;
  /** Whether enemy participates in Damage Link */
  linkable: boolean;
  /** Whether enemy resets Hit Charge Wall counter on contact */
  resetsHcw: boolean;
  /** Whether enemy consumes a mine for boosted damage */
  mineBoosted?: boolean;
  /** Mutual revive group tag (for visual indicator) */
  reviveGroup?: string;
}

export interface AllyUnit {
  slot: 1 | 2 | 3 | 4;
  name: string;
  shortName: string;
  x: number;
  y: number;
  shotType: ShotType;
  superMS: boolean;
  /** Simulated max travel distance in arena pixels before stopping */
  speedDistance: number;
  accentColor: string;
}

export interface RoutePreset {
  id: string;
  name: string;
  description: string;
  /** Shooter slot to select */
  shooterSlot: 1 | 2 | 3 | 4;
  /** Shooter start position */
  startPos: Vec2;
  /** Firing angle in degrees (0° = Right, 90° = Up, 180° = Left, 270° = Down) */
  angleDeg: number;
  /** Optional bounce preview count */
  bounces?: number;
  /** Whether intended for awakened boss phase */
  forAwakened?: boolean;
}

export interface StageConfig {
  id: string;
  battleNumber: number;
  shortTitle: string;
  title: string;
  subtitle: string;
  isBossStage: boolean;
  hasHcw: boolean;
  difficulty: '標準' | '注意' | '難所' | '鬼門' | '最終戰';
  summary: string;
  keyTips: string[];
  enemies: EnemyEntity[];
  awakenedEnemies?: EnemyEntity[];
  defaultAllies: AllyUnit[];
  presets: RoutePreset[];
  /** Optional real in-game screenshot calibrated 1:1 to this stage's battlefield */
  referenceScreenshot?: {
    url: string;
    /** Portion of image height occupied by the playable arena (top to HP bar) */
    arenaHeightRatio: number;
    /** Optional left/right black-bar crop ratios (fraction of naturalWidth) */
    cropLeft?: number;
    cropRight?: number;
  };
  /** Optional stage-specific reflection wall bounds (e.g. calibrated directly from in-game HCW white frame) */
  wallBounds?: WallBounds;
  /** Optional reference route diagram images shown at the bottom of the stage page */
  routeGuideImages?: {
    url: string;
    label: string;
  }[];
}

export type InteractionMode = 'pull' | 'aim' | 'move_ally' | 'edit_board';

export type TimelineEventType = 'wall' | 'enemy' | 'mine' | 'book_hit';

export interface TimelineEvent {
  index: number;
  type: TimelineEventType;
  distance: number;
  point: Vec2;
  wallSide?: WallSide;
  /** 1-based wall reflection count (only set for wall bounce events) */
  wallBounceIndex?: number;
  enemyId?: string;
  enemyKind?: EnemyKind;
  enemyLabel?: string;
  weakpointHit?: boolean;
  hcwCountAfter: number;
  minesAfter: number;
  hcwWasReset?: boolean;
}

export interface TrajectorySegment {
  start: Vec2;
  end: Vec2;
  bounceIndex: number;
  length: number;
  startDistance: number;
  endDistance: number;
  wallHit?: WallSide;
  /** HCW level active during this segment */
  hcwLevel: number;
}

export interface RouteEvaluation {
  segments: TrajectorySegment[];
  events: TimelineEvent[];
  /** Exact number of wall reflections only (monster/ally pass-throughs are never counted) */
  wallBounceCount: number;
  totalDistance: number;
  effectiveStopDistance: number;
  finalPosition: Vec2;
  /** Unique enemy IDs joined into Damage Link up to the primary Book hit (or full path) */
  linkedEnemyIds: string[];
  /** Number of enemies sharing damage at the best Book hit */
  damageShareCount: number;
  /** HCW wall count (0-4) right when hitting the Book (best hit) */
  bestBookHcwCount: number;
  /** Whether ball hits the Book */
  hitsBook: boolean;
  /** Whether ball hits the Book's internal weakpoint */
  hitsBookWeakpoint: boolean;
  /** Whether ball holds at least 1 mine when hitting the Book */
  hasMineAtBook: boolean;
  /** Mines collected along path */
  minesCollected: number;
  /** Remaining mines at end of shot */
  minesRemaining: number;
  /** Whether an Eyeball was touched before hitting the Book */
  eyeballTouchedBeforeBook: boolean;
  /** Whether Boss / Midboss is included in Damage Link before Book */
  bossLinkedBeforeBook: boolean;
  /** Whether target mobs (Zombie / Fenrir / Dogu) are linked */
  linkedTargetCount: number;
  /** Distinct walls touched before the best Book hit */
  wallsBeforeBook: WallSide[];
  /** Distinct walls touched across entire path */
  allWallsTouched: WallSide[];
  /** Verdict status for clear non-hue-only display */
  verdict: 'optimal' | 'good' | 'warning' | 'neutral';
  verdictLabel: string;
  verdictReason: string;
}

export interface OverlayConfig {
  imageUrl: string | null;
  opacity: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}
