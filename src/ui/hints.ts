// Subtle guidance. One hint at a time, spaced out, never repeated, and never in the way:
// hints do not take input and nothing waits for them.

import { DEFS, TUNING } from '../sim/defs';
import { builtFloors, canPlace, COLS, elevatorTop, emptyBelowTop, SHAFT_COL, spareCells } from '../sim/grid';
import { factorValue, moodReport } from '../sim/mood';
import { builtCount, isGrand, roomsInTrouble, towerOf, unitsOf } from '../sim/queries';
import type { GameState, Unit, UnitKind } from '../sim/types';
import type { Overlay, Slot } from '../render/towerView';

/** Where a hint appears: a line under the top bar, or a small pill pointing at a control. */
export type Anchor = 'line' | 'place' | 'clock' | 'alert' | `view:${'noise' | 'mood'}` | `build:${UnitKind}`;

export interface HintContext {
  /** Is a room in hand, being placed or moved? */
  placing: boolean;
  state: GameState;
  buildKind: UnitKind | null;
  selectedId: number | null;
  overlay: Overlay;
  speedTouched: boolean;
  /** The lobby wall is on screen. */
  wallOpen: boolean;
}

export interface HintDef {
  id: string;
  text: string;
  /** Words that depend on the tower, in place of `text`. */
  say?: (c: HintContext) => string;
  anchor: Anchor;
  /** Seconds on screen. 0 means it stays until it is no longer needed. */
  ttl: number;
  /** Follows straight on from the previous hint instead of waiting its turn. */
  immediate?: boolean;
  /** True once the player has done the thing, so the hint can go. */
  done: (c: HintContext) => boolean;
  /** A spot on the tower to ring softly while the hint shows. */
  pulse?: (c: HintContext) => Slot | null;
}

function slotOf(u: Unit | undefined, width: number): Slot | null {
  return u ? { floor: u.floor, col: u.col, width } : null;
}

function noisyHome(state: GameState): Unit | undefined {
  const units = unitsOf(state);
  return units.find((u) => DEFS[u.kind].role === 'home' && factorValue(moodReport(units, u), 'quiet') <= -TUNING.noisyAt);
}

const built = (kind: UnitKind) => (c: HintContext) => builtCount(c.state, kind) > 0;

export const HINTS: Record<string, HintDef> = {
  buildFirst: {
    id: 'buildFirst',
    text: 'Tap to add your first floor',
    anchor: 'build:floor',
    ttl: 0,
    done: (c) => builtFloors(unitsOf(c.state)) > 1,
    pulse: () => ({ floor: 2, col: 0, width: COLS }),
  },
  homeOnIt: {
    id: 'homeOnIt',
    text: 'Now build a home on it',
    anchor: 'build:apartment',
    ttl: 0,
    immediate: true,
    done: (c) => builtCount(c.state, 'apartment') > 0 || c.buildKind !== null || builtFloors(unitsOf(c.state)) < 2,
    pulse: () => ({ floor: 2, col: 0, width: 2 }),
  },
  gapBelow: {
    id: 'gapBelow',
    text: 'A floor still needs a room',
    say: (c) => `Floor ${emptyBelowTop(unitsOf(c.state)) ?? ''} still needs a room`,
    anchor: 'line',
    ttl: 14,
    done: (c) => emptyBelowTop(unitsOf(c.state)) === null,
    pulse: (c) => {
      const floor = emptyBelowTop(unitsOf(c.state));
      return floor === null ? null : { floor, col: 0, width: COLS };
    },
  },
  placeHere: {
    id: 'placeHere',
    text: 'Place it here, or tap another spot',
    anchor: 'place',
    ttl: 0,
    immediate: true,
    done: (c) => builtCount(c.state, 'apartment') > 0 || c.buildKind === null,
  },
  tenants: {
    id: 'tenants',
    text: 'Tenants move in when a home suits them',
    anchor: 'line',
    ttl: 12,
    immediate: true,
    done: (c) => c.state.moveIns > 0,
  },
  tapHome: {
    id: 'tapHome',
    text: 'Tap a home to see how they feel',
    anchor: 'line',
    ttl: 20,
    done: (c) => c.selectedId !== null,
    pulse: (c) => slotOf(unitsOf(c.state).find((u) => u.kind === 'apartment' && u.tenant), 2),
  },
  office: { id: 'office', text: 'New: Office. Busy by day, empty at night', anchor: 'build:office', ttl: 12, done: built('office') },
  speed: { id: 'speed', text: 'Waiting on rent? Speed up time', anchor: 'clock', ttl: 12, done: (c) => c.speedTouched },
  cafe: { id: 'cafe', text: 'New: Café. Office workers want lunch close by', anchor: 'build:cafe', ttl: 12, done: built('cafe') },
  kiosk: {
    id: 'kiosk',
    text: 'One cell left over? A kiosk fits.',
    anchor: 'build:kiosk',
    ttl: 12,
    done: built('kiosk'),
    pulse: (c) => {
      const units = unitsOf(c.state);
      const spot = spareCells(units).find((s) => canPlace(units, 'kiosk', s.floor, s.col).ok);
      return spot ? { ...spot, width: 1 } : null;
    },
  },
  elevator: {
    id: 'elevator',
    text: 'Stairs are tiring. Extend the elevator upward',
    anchor: 'build:elevator',
    ttl: 14,
    done: (c) => elevatorTop(unitsOf(c.state)) > 1,
    pulse: (c) => ({ floor: elevatorTop(unitsOf(c.state)) + 1, col: SHAFT_COL, width: 1 }),
  },
  restaurant: {
    id: 'restaurant',
    text: 'New: Restaurant. Loves a view, loud in the evening',
    anchor: 'build:restaurant',
    ttl: 12,
    done: built('restaurant'),
  },
  cantSleep: {
    id: 'cantSleep',
    text: 'Someone cannot sleep. Tap them to see why',
    anchor: 'line',
    ttl: 20,
    done: (c) => {
      const home = noisyHome(c.state);
      return !home || c.selectedId === home.id;
    },
    pulse: (c) => slotOf(noisyHome(c.state), 2),
  },
  noiseView: {
    id: 'noiseView',
    text: 'See where the sound goes',
    anchor: 'view:noise',
    ttl: 12,
    done: (c) => c.overlay === 'noise',
  },
  garden: { id: 'garden', text: 'New: Sky garden. Blocks noise, homes love it', anchor: 'build:garden', ttl: 12, done: built('garden') },
  gym: { id: 'gym', text: 'New: Gym. Wants crowds nearby, loud all day', anchor: 'build:gym', ttl: 12, done: built('gym') },
  cars: {
    id: 'cars',
    text: 'The elevator is getting busy. Tap it to add a second car.',
    anchor: 'line',
    ttl: 16,
    done: (c) => towerOf(c.state).cars > 1 || unitsOf(c.state).some((u) => u.id === c.selectedId && u.kind === 'elevator'),
    pulse: () => ({ floor: 1, col: SHAFT_COL, width: 1 }),
  },
  upkeep: { id: 'upkeep', text: 'A big tower needs a crew. Rooms now cost a little to run', anchor: 'line', ttl: 14, done: () => false },
  express: {
    id: 'express',
    text: 'New: Express elevator. Bigger, faster cars',
    anchor: 'line',
    ttl: 16,
    done: (c) => towerOf(c.state).lift > 0 || unitsOf(c.state).some((u) => u.id === c.selectedId && u.kind === 'elevator'),
    pulse: () => ({ floor: 1, col: SHAFT_COL, width: 1 }),
  },
  stairs: { id: 'stairs', text: 'Got a spare cell? Stairs cheer up the far rooms.', anchor: 'build:stairs', ttl: 12, done: built('stairs') },
  moodView: { id: 'moodView', text: "See the whole tower's mood at once", anchor: 'view:mood', ttl: 12, done: (c) => c.overlay === 'mood' },
  rentDial: {
    id: 'rentDial',
    text: 'Tap a home or office to set its rent: more cash, less cheer',
    anchor: 'line',
    ttl: 12,
    done: (c) => unitsOf(c.state).some((u) => u.rent !== 'normal'),
  },
  album: {
    id: 'album',
    text: 'A photo went up in the lobby',
    anchor: 'line',
    ttl: 20,
    done: (c) => c.wallOpen,
    pulse: () => ({ floor: 1, col: 0, width: SHAFT_COL }),
  },
  grandLobby: {
    id: 'grandLobby',
    text: 'New: Grand lobby. Tap the lobby',
    anchor: 'line',
    ttl: 20,
    done: (c) => c.wallOpen || isGrand(unitsOf(c.state)),
    pulse: () => ({ floor: 1, col: 0, width: SHAFT_COL }),
  },
  board: {
    id: 'board',
    text: 'A noticeboard went up in the lobby',
    anchor: 'line',
    ttl: 20,
    done: (c) => c.wallOpen,
    pulse: () => ({ floor: 1, col: SHAFT_COL - 1, width: 1 }),
  },
  // Each kind of trouble is explained once, when it first happens to somebody.
  alert: { id: 'alert', text: 'Someone needs you. Tap to go there', anchor: 'alert', ttl: 16, done: (c) => roomsInTrouble(c.state).length === 0 || roomsInTrouble(c.state).some((u) => u.id === c.selectedId) },
  vacant: {
    id: 'vacant',
    text: 'New people take a few days to come. An ad is faster',
    anchor: 'line',
    ttl: 16,
    done: (c) => !unitsOf(c.state).some((u) => u.vacantUntil && !u.advert),
    pulse: (c) => {
      const u = unitsOf(c.state).find((v) => v.vacantUntil && !v.advert);
      return slotOf(u, u ? DEFS[u.kind].width : 1);
    },
  },
  daycare: { id: 'daycare', text: 'New: Daycare. Homes love it, offices hear it', anchor: 'build:daycare', ttl: 14, done: built('daycare') },
  flowers: { id: 'flowers', text: 'New: Flower shop. Grows best near a sky garden', anchor: 'build:flowers', ttl: 14, done: built('flowers') },
  hotel: { id: 'hotel', text: 'New: Hotel. Count the lit windows each night', anchor: 'build:hotel', ttl: 14, done: built('hotel') },
  grocery: { id: 'grocery', text: 'New: Grocery. Close to the street is best', anchor: 'build:grocery', ttl: 14, done: built('grocery') },
  bookshop: { id: 'bookshop', text: 'New: Bookshop. Wants quiet, and a café', anchor: 'build:bookshop', ttl: 14, done: built('bookshop') },
  karaoke: { id: 'karaoke', text: 'New: Karaoke. Restaurants cheer, homes do not', anchor: 'build:karaoke', ttl: 14, done: built('karaoke') },
  penthouse: { id: 'penthouse', text: 'New: Penthouse. The very top, or nothing', anchor: 'build:penthouse', ttl: 14, done: built('penthouse') },
  family: { id: 'family', text: 'New: Family home. Loves a daycare, hates noise', anchor: 'build:family', ttl: 14, done: built('family') },
  toppedOut: { id: 'toppedOut', text: 'Tower 1 topped out. Ten more plots are waiting', anchor: 'line', ttl: 12, done: () => false },
};

/** Which hints follow each onboarding step. */
export const STEP_HINTS: Record<string, string[]> = {
  firstHome: ['tenants'],
  inspector: ['tapHome'],
  office: ['office'],
  speed: ['speed'],
  cafe: ['cafe'],
  elevator: ['elevator'],
  restaurant: ['restaurant'],
  noise: ['cantSleep', 'noiseView'],
  garden: ['garden'],
  kiosk: ['kiosk'],
  cars: ['cars'],
  stairs: ['stairs'],
  upkeep: ['upkeep'],
  express: ['express'],
  gym: ['gym'],
  moodView: ['moodView'],
  rentDial: ['rentDial'],
  toppedOut: ['toppedOut'],
  album: ['album'],
  grandLobby: ['grandLobby'],
  daycare: ['daycare'],
  flowers: ['flowers'],
  hotel: ['hotel'],
  grocery: ['grocery'],
  bookshop: ['bookshop'],
  karaoke: ['karaoke'],
  penthouse: ['penthouse'],
  family: ['family'],
};

/** Hints wait at least this many seconds between one starting and the next. */
const SPACING = 20;

export class HintQueue {
  private queue: string[] = [];
  private current: { def: HintDef; since: number } | null = null;
  private lastStart = -Infinity;
  private lastNow = 0;

  /** Adds a hint to the line. Skipped if it has been shown before, unless forced. */
  enqueue(id: string, state: GameState, force = false): void {
    if (!HINTS[id] || this.queue.includes(id) || this.current?.def.id === id) return;
    if (!force && state.hintsSeen.includes(id)) return;
    this.queue.push(id);
  }

  get idle(): boolean {
    return this.current === null && this.queue.length === 0;
  }

  /** Call every frame with the time in seconds. Returns the hint to show, if any. */
  update(now: number, c: HintContext): HintDef | null {
    const passed = now - this.lastNow;
    this.lastNow = now;
    // With something in hand, a pointer at the tray would cover the Place button. It waits, clock stopped.
    const waits = (def: HintDef) => c.placing && def.anchor.startsWith('build:');
    const cur = this.current;
    if (cur && waits(cur.def) && !cur.def.done(c)) {
      cur.since += passed;
      return null;
    }
    if (cur && (cur.def.done(c) || (cur.def.ttl > 0 && now - cur.since >= cur.def.ttl))) this.current = null;
    while (!this.current && this.queue.length) {
      const next = HINTS[this.queue[0]];
      if (next.done(c)) {
        this.queue.shift();
        if (!c.state.hintsSeen.includes(next.id)) c.state.hintsSeen.push(next.id);
        continue;
      }
      if (waits(next) || (!next.immediate && now - this.lastStart < SPACING)) break;
      this.queue.shift();
      this.current = { def: next, since: now };
      this.lastStart = now;
      if (!c.state.hintsSeen.includes(next.id)) c.state.hintsSeen.push(next.id);
    }
    return this.current?.def ?? null;
  }
}
