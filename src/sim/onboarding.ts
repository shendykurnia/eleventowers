// Features arrive one at a time. Each step fires when its trigger is met, or after a
// while if the player takes another route, so nobody gets stuck. Nothing here blocks play.

import { dayOf, MIN_PER_DAY } from './clock';
import { DEFS, TUNING as T } from './defs';
import { builtFloors, canPlace, elevatorTop, isRoom, spareCells } from './grid';
import { elevatorLoad, factorValue, moodReport } from './mood';
import { builtCount, liftCapacity, liftOf, occupiedCount, rideFor, roomCount, tenantCount, towerOf, unitsOf } from './queries';
import type { GameState, UnitKind } from './types';

export type Feature = 'inspector' | 'speed' | 'previewFace' | 'previewTags' | 'noiseView' | 'moodView' | 'rentDial' | 'counter' | 'cars' | 'upkeep' | 'express' | 'grandLobby' | 'vacancy' | 'lateRent' | 'outgrown';

export interface Step {
  id: string;
  /** This step waits for another one to have fired. */
  after?: string;
  /** Fires anyway this many game hours after `after`, if the trigger never comes. */
  fallbackHours?: number;
  trigger: (state: GameState) => boolean;
  grant?: number;
  kinds?: UnitKind[];
  features?: Feature[];
}

/** About two real minutes at 1x. */
const PATIENCE = 16;
/** The first ones follow straight on from what the player did. */
const AT_ONCE = ['firstFloor', 'firstHome', 'speed'];
/** Chained steps keep at least this many game minutes apart, so unlocks never arrive in a burst. */
const MIN_GAP = 120;

function hasNoisyHome(state: GameState): boolean {
  const units = unitsOf(state);
  return units.some((u) => DEFS[u.kind].role === 'home' && factorValue(moodReport(units, u), 'quiet') <= -T.noisyAt);
}

function hasPoorAccess(state: GameState): boolean {
  const units = unitsOf(state);
  const ride = rideFor(state);
  return units.some((u) => u.tenant && factorValue(moodReport(units, u, ride), 'access') <= 0);
}

/** At least this many days since anything at all was introduced. */
function quiet(state: GameState, days: number): boolean {
  return state.minute - Math.max(...Object.values(state.unlocked)) >= days * MIN_PER_DAY;
}

/** One more kind of room, a while after the last new thing. */
function lateRoom(kind: UnitKind, after: string, days = 1.5): Step {
  return { id: kind, after, trigger: (s) => quiet(s, days), kinds: [kind] };
}

export const STEPS: Step[] = [
  { id: 'start', trigger: () => true, kinds: ['floor'] },
  { id: 'firstFloor', after: 'start', trigger: (s) => builtFloors(unitsOf(s)) > 1, kinds: ['apartment'] },
  { id: 'firstHome', after: 'start', trigger: (s) => builtCount(s, 'apartment') >= 1 },
  {
    id: 'inspector',
    after: 'firstHome',
    fallbackHours: PATIENCE,
    trigger: (s) => occupiedCount(s, 'apartment') >= 2,
    features: ['inspector'],
  },
  {
    id: 'office',
    after: 'inspector',
    fallbackHours: PATIENCE,
    trigger: (s) => occupiedCount(s, 'apartment') >= 3,
    grant: 36_000,
    kinds: ['office'],
    features: ['previewFace'],
  },
  // With the first home comes the first wait for rent.
  { id: 'speed', after: 'firstHome', trigger: () => true, features: ['speed'] },
  {
    id: 'cafe',
    after: 'office',
    fallbackHours: PATIENCE,
    trigger: (s) => occupiedCount(s, 'office') >= 1,
    grant: 30_000,
    kinds: ['cafe'],
  },
  {
    // The moment a wing is left with one cell nothing fits, something that fits it.
    id: 'kiosk',
    after: 'cafe',
    fallbackHours: 8,
    trigger: (s) => spareCells(unitsOf(s)).some((c) => canPlace(unitsOf(s), 'kiosk', c.floor, c.col).ok),
    grant: 4_000,
    kinds: ['kiosk'],
  },
  {
    id: 'elevator',
    after: 'kiosk',
    fallbackHours: PATIENCE,
    trigger: (s) => unitsOf(s).some((u) => u.floor >= 3 && isRoom(u)),
    grant: 30_000,
    kinds: ['elevator'],
  },
  {
    id: 'restaurant',
    after: 'elevator',
    fallbackHours: PATIENCE,
    trigger: (s) => tenantCount(s) >= 6 && elevatorTop(unitsOf(s)) >= 4,
    grant: 90_000,
    kinds: ['restaurant'],
    features: ['previewTags'],
  },
  {
    // Extra elevator cars arrive just before the first car fills up, and bring the queues with them.
    id: 'cars',
    after: 'restaurant',
    trigger: (s) => elevatorLoad(unitsOf(s)) >= liftCapacity(s) - 2,
    grant: 30_000,
    features: ['cars'],
  },
  {
    id: 'stairs',
    after: 'cars',
    fallbackHours: 24,
    trigger: (s) => towerOf(s).cars >= 2 && hasPoorAccess(s),
    grant: 6_000,
    kinds: ['stairs'],
  },
  { id: 'noise', after: 'restaurant', fallbackHours: PATIENCE, trigger: hasNoisyHome, features: ['noiseView'] },
  {
    id: 'garden',
    after: 'noise',
    fallbackHours: 8,
    trigger: (s) => unitsOf(s).some((u) => u.noticeDays > 0),
    grant: 24_000,
    kinds: ['garden'],
  },
  {
    id: 'gym',
    after: 'garden',
    fallbackHours: PATIENCE,
    trigger: (s) => tenantCount(s) >= 9,
    grant: 70_000,
    kinds: ['gym'],
  },
  { id: 'moodView', after: 'inspector', trigger: (s) => roomCount(s) >= 15 || dayOf(s.minute) >= 4, features: ['moodView'] },
  {
    id: 'rentDial',
    after: 'gym',
    fallbackHours: PATIENCE,
    trigger: (s) => (['apartment', 'office', 'cafe', 'restaurant', 'garden', 'gym'] as UnitKind[]).every((k) => builtCount(s, k) > 0),
    features: ['rentDial'],
  },
  {
    // A big tower needs a crew. Until now only gardens and the elevator cost anything to run.
    id: 'upkeep',
    after: 'rentDial',
    trigger: (s) => roomCount(s) >= T.upkeepFromRooms,
    grant: 20_000,
    features: ['upkeep'],
  },
  {
    // Something big to save for: a better elevator, when the shaft is nearly full or the tower is done.
    id: 'express',
    after: 'upkeep',
    trigger: (s) =>
      (towerOf(s).cars >= liftOf(s).maxCars && elevatorLoad(unitsOf(s)) >= liftCapacity(s) - 2) ||
      (s.unlocked.toppedOut !== undefined && s.minute - s.unlocked.toppedOut >= MIN_PER_DAY),
    features: ['express'],
  },
  { id: 'toppedOut', trigger: (s) => towerOf(s).toppedOut, features: ['counter'] },
  {
    // Last of all: a photo goes up in the lobby. Two quiet days after topping out, and never
    // on the heels of the Express elevator.
    id: 'album',
    after: 'toppedOut',
    trigger: (s) => {
      const since = (step: string) => (s.unlocked[step] === undefined ? -1 : s.minute - s.unlocked[step]);
      return since('toppedOut') >= 4 * MIN_PER_DAY || (since('toppedOut') >= 2 * MIN_PER_DAY && since('express') >= MIN_PER_DAY / 2);
    },
  },
  {
    // A high ceiling for the lobby, once the first photos have been and gone. It waits until
    // it can be paid for, but not forever, and it keeps clear of the Express elevator.
    id: 'grandLobby',
    after: 'album',
    trigger: (s) => {
      const album = s.minute - s.unlocked.album;
      const express = s.unlocked.express === undefined ? Infinity : s.minute - s.unlocked.express;
      if (!quiet(s, 0.5)) return false;
      if (album >= 7 * MIN_PER_DAY) return express >= MIN_PER_DAY;
      return album >= 4 * MIN_PER_DAY && express >= 2 * MIN_PER_DAY && s.cash >= T.grandLobbyCost;
    },
    features: ['grandLobby'],
  },
  {
    // From now on somebody leaving matters: the room stays empty for days, and a shop can shut.
    // Both come from where things stand, so both can be put right.
    id: 'closing',
    after: 'upkeep',
    trigger: (s) => s.minute - s.unlocked.upkeep >= MIN_PER_DAY,
    features: ['vacancy'],
  },
  {
    // The first of the late rooms. Someone who never tops out gets them too, a week later.
    id: 'daycare',
    after: 'closing',
    trigger: (s) => quiet(s, 1) && ('album' in s.unlocked || s.minute - s.unlocked.closing >= 6 * MIN_PER_DAY),
    kinds: ['daycare'],
  },
  { id: 'lateRent', after: 'daycare', trigger: (s) => quiet(s, 1), features: ['lateRent'] },
  lateRoom('flowers', 'lateRent'),
  lateRoom('hotel', 'flowers'),
  { id: 'outgrown', after: 'hotel', trigger: (s) => quiet(s, 1), features: ['outgrown'] },
  lateRoom('karaoke', 'outgrown'),
  lateRoom('bookshop', 'karaoke'),
  lateRoom('grocery', 'bookshop'),
  lateRoom('penthouse', 'grocery'),
  lateRoom('family', 'penthouse'),
];

export function isUnlocked(state: GameState, stepId: string): boolean {
  return stepId in state.unlocked;
}

export function kindUnlocked(state: GameState, kind: UnitKind): boolean {
  return STEPS.some((s) => s.kinds?.includes(kind) && isUnlocked(state, s.id));
}

export function hasFeature(state: GameState, feature: Feature): boolean {
  return STEPS.some((s) => s.features?.includes(feature) && isUnlocked(state, s.id));
}

/** The cheapest room the player could build right now. A floor alone earns nothing, so it does not count. */
export function cheapestCost(state: GameState): number {
  let min = Infinity;
  for (const step of STEPS) {
    if (!isUnlocked(state, step.id)) continue;
    for (const kind of step.kinds ?? []) if (kind !== 'floor') min = Math.min(min, DEFS[kind].cost);
  }
  return min;
}

/** Fires any steps that are due. Safe to call often. */
export function checkOnboarding(state: GameState): void {
  for (const step of STEPS) {
    if (isUnlocked(state, step.id)) continue;
    let since = 0;
    if (step.after) {
      if (!isUnlocked(state, step.after)) continue;
      since = state.minute - state.unlocked[step.after];
      if (!AT_ONCE.includes(step.id) && since < MIN_GAP) continue;
    }
    const byTrigger = step.trigger(state);
    const byPatience = step.fallbackHours !== undefined && since >= step.fallbackHours * 60;
    if (!byTrigger && !byPatience) continue;
    state.unlocked[step.id] = state.minute;
    const grant = step.grant ?? 0;
    state.cash += grant;
    if (step.id !== 'start') state.events.push({ type: 'unlock', step: step.id, grant, byTrigger });
  }
}
