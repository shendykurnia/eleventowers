// Shared types for the simulation. Nothing in src/sim may import rendering or DOM code.

export type UnitKind =
  /** A storey itself: the full-width slab that rooms are built on. */
  | 'floor'
  | 'lobby'
  | 'elevator'
  | 'apartment'
  | 'office'
  | 'cafe'
  | 'restaurant'
  | 'gym'
  | 'garden'
  | 'stairs'
  | 'kiosk'
  | 'daycare'
  | 'flowers'
  | 'hotel'
  | 'grocery'
  | 'bookshop'
  | 'karaoke'
  | 'penthouse'
  | 'family';

/** What a unit is for. Drives which rules apply to it. */
export type UnitRole = 'structure' | 'fixed' | 'service' | 'home' | 'work' | 'business' | 'amenity';

/** Hours are whole numbers 0..24. A window covers [from, to). */
export interface HourWindow {
  from: number;
  to: number;
}

/** Sound only matters in two stretches of the day. The night is silent. */
export type Period = 'day' | 'evening';

export interface NoiseDef {
  /** Mood points a listener right next to the source would lose. */
  level: number;
  day: boolean;
  evening: boolean;
  /** Short name used in explanations, e.g. "gym". */
  label: string;
}

export interface UnitDef {
  kind: UnitKind;
  name: string;
  role: UnitRole;
  /** Width in grid cells. Every unit is one floor tall. */
  width: number;
  cost: number;
  /** Income per game day at mood 50. */
  income: number;
  /** Running cost per game day. */
  upkeep: number;
  /** Businesses only earn during these hours. Empty means all day. */
  open: HourWindow[];
  /** One line for the build tray. */
  likes: string;
  noise?: NoiseDef;
}

export type RentLevel = 'low' | 'normal' | 'high';

export interface Tenant {
  name: string;
  sinceDay: number;
  /** A firm that has already taken a second office. It does not ask for a third. */
  grown?: boolean;
}

/** Something that happens to a tenant by chance, with a few nights to respond. */
export interface Trouble {
  /** They cannot pay the rent, or the firm has outgrown its office. */
  kind: 'late' | 'grow';
  /** Midnights left. */
  days: number;
  /** Rent not paid so far. */
  owed: number;
}

export interface Unit {
  id: number;
  kind: UnitKind;
  /** 1 is the lobby floor. */
  floor: number;
  /** Leftmost column, 0-based. */
  col: number;
  /** Current mood (homes, offices) or business score, 0..100. Drifts toward its target. */
  mood: number;
  tenant: Tenant | null;
  /** Midnights left before an unhappy tenant leaves. 0 means no notice given. */
  noticeDays: number;
  depositPaid: boolean;
  rent: RentLevel;
  /** Lobby only: it has been given a high ceiling. */
  grand?: boolean;
  /** After someone left: nobody new comes before this game minute. */
  vacantUntil?: number;
  /** An ad has been paid for since it emptied. */
  advert?: boolean;
  /** Shops only: it went out of business and the shutters are down. */
  closed?: boolean;
  trouble?: Trouble;
  /** A tenant whose rent was lowered to help them cannot pay more before this game minute. */
  rentCapUntil?: number;
  /** Hotels only: rooms taken tonight. */
  guests?: number;
}

export type FactorKey = 'quiet' | 'view' | 'access' | 'nearby' | 'rent' | 'spot' | 'customers' | 'terrace' | 'rivals' | 'top';

/** One line of a mood breakdown: a cause and what it adds or takes away. */
export interface MoodFactor {
  key: FactorKey;
  label: string;
  detail: string;
  value: number;
  /** The units responsible, with each one's share (used for tags on the tower). */
  sources: { id: number; value: number; label: string }[];
}

export interface MoodReport {
  base: number;
  factors: MoodFactor[];
  /** base + factors, clamped to 0..100. */
  total: number;
}

export interface Tower {
  units: Unit[];
  nextId: number;
  toppedOut: boolean;
  /** Elevator cars sharing the shaft. The first comes with it. */
  cars: number;
  /** Which kind of elevator it has: an index into ELEVATORS. */
  lift: number;
}

/** Photos the lobby wall can hold. See album.ts. */
export type PhotoId =
  | 'toppingOut'
  | 'grandOpening'
  | 'oldFriends'
  | 'changedMind'
  | 'cousins'
  | 'reunion'
  | 'nightOwls'
  | 'bestTable'
  | 'elevenEleven'
  | 'bigDay'
  | 'busyHour'
  | 'goldenWeek';

export type GameEvent =
  | { type: 'movein'; unitId: number; name: string; deposit: number }
  | { type: 'moveout'; unitId: number; name: string }
  | { type: 'notice'; unitId: number; name: string }
  /** A tenant who had given notice is happy again. */
  | { type: 'stayed'; unitId: number; name: string }
  /** A shop: business is slow, it shut, it picked up again, or someone new opened it. */
  | { type: 'shop'; unitId: number; what: 'slow' | 'shut' | 'saved' | 'open' }
  /** A tenant's bad luck, and how it ended. */
  | { type: 'trouble'; unitId: number; name: string; what: 'late' | 'paid' | 'broke' | 'grow' | 'grew' | 'outgrew'; amount: number }
  /** Something worth a photo. `lasting` things are still true tomorrow; the rest just happened. */
  | { type: 'moment'; photo: PhotoId; who: string; unitId: number | null; day: number; lasting: boolean }
  | { type: 'unlock'; step: string; grant: number; byTrigger: boolean }
  | { type: 'dayEnd'; day: number; income: number; upkeep: number }
  /** The first day that cost more than it earned. */
  | { type: 'loss' }
  | { type: 'toppedOut' };

export interface DaySummary {
  day: number;
  income: number;
  upkeep: number;
}

export interface GameState {
  version: number;
  /** State of the random number generator, so runs can be replayed. */
  seed: number;
  /** Game minutes since day 1, 00:00. */
  minute: number;
  cash: number;
  /** A list from the start, so more towers can be added later. Phase 1 has one. */
  towers: Tower[];
  /** Onboarding steps that have fired, with the game minute each fired at. */
  unlocked: Record<string, number>;
  /** Hints already shown, so none repeats. */
  hintsSeen: string[];
  /** Game minute when cash first fell below the cheapest thing to build, or null. */
  lowCashSince: number | null;
  moveIns: number;
  today: { income: number; upkeep: number };
  lastDay: DaySummary | null;
  /** What each of the last seven days earned, oldest first. */
  week?: number[];
  /** The player has been told once what a losing day means. */
  lossWarned?: boolean;
  /** When chance may next bring someone trouble, and who it was last. */
  nextTrouble?: number;
  lastTrouble?: { id: number; kind: Trouble['kind'] };
  /** Things that just happened, for the UI to show once. Not saved. */
  events: GameEvent[];
}

export interface PlaceCheck {
  ok: boolean;
  /** Player-facing reason when not ok. */
  reason?: string;
}
