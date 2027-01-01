// How a unit feels about where it is. Homes and offices get a mood made of four lines
// (Quiet, View, Access, Nearby); businesses get a score from their customers and their spot.

import { DEFS, HOMES, RENT, TUNING as T, ELEVATORS } from './defs';
import { builtFloors, COLS, SHAFT_COL, gap, hasElevator, overlap, rightOf } from './grid';
import type { MoodFactor, MoodReport, Period, Unit, UnitKind } from './types';

export interface Heard {
  source: Unit;
  amount: number;
}

function emits(u: Unit, period: Period): boolean {
  const n = DEFS[u.kind].noise;
  return !!n && !u.closed && (period === 'day' ? n.day : n.evening);
}

/** A sky garden on a floor between the two stops sound that would pass through it. */
function gardenBetween(units: readonly Unit[], floorA: number, floorB: number, left: number, right: number): boolean {
  const lo = Math.min(floorA, floorB);
  const hi = Math.max(floorA, floorB);
  return units.some((u) => u.kind === 'garden' && u.floor > lo && u.floor < hi && overlap(u.col, rightOf(u), left, right) > 0);
}

/**
 * Noise reaching a span of cells. Each source loses strength per floor and per cell of
 * sideways gap, so louder sources carry further.
 */
export function noiseAt(units: readonly Unit[], floor: number, left: number, right: number, period: Period, selfId = -1): Heard[] {
  const out: Heard[] = [];
  for (const source of units) {
    if (source.id === selfId || !emits(source, period)) continue;
    const floorsApart = Math.abs(source.floor - floor);
    const cellsApart = gap(source.col, rightOf(source), left, right);
    const amount = DEFS[source.kind].noise!.level - T.noisePerFloor * floorsApart - T.noisePerCell * cellsApart;
    if (amount <= 0) continue;
    if (gardenBetween(units, source.floor, floor, left, right)) continue;
    out.push({ source, amount });
  }
  return out;
}

/** The loudest either period gets at one cell, for the noise map. */
export function loudestAt(units: readonly Unit[], floor: number, col: number): number {
  const sum = (p: Period) => noiseAt(units, floor, col, col + 1, p).reduce((a, h) => a + h.amount, 0);
  return Math.max(sum('day'), sum('evening'));
}

export function viewScore(floor: number, left: number, right: number): number {
  const height = Math.max(0, Math.min(T.viewMaxFloors, floor - T.viewFromFloor)) * T.viewPerFloor;
  const window = left === 0 || right === COLS ? T.viewWindow : 0;
  return height + window;
}

function where(source: Unit, floor: number): string {
  const d = source.floor - floor;
  if (d === 0) return 'next door';
  if (d === 1) return 'above';
  if (d === -1) return 'below';
  return d > 0 ? `${d} floors up` : `${-d} floors down`;
}

/** Rooms of these kinds close enough to matter. A shop with its shutters down is no use to anyone. */
function inReach(units: readonly Unit[], self: Unit, kinds: UnitKind[], reach: number = T.reach): Unit[] {
  return units.filter((u) => u.id !== self.id && !u.closed && kinds.includes(u.kind) && Math.abs(u.floor - self.floor) <= reach);
}

function nearest(list: Unit[], self: Unit): Unit {
  return list.reduce((best, u) => (Math.abs(u.floor - self.floor) < Math.abs(best.floor - self.floor) ? u : best));
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function listText(parts: string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function quietFactor(units: readonly Unit[], u: Unit): MoodFactor {
  // Homes and hotels sleep in the evening. Offices and bookshops need to think by day.
  const home = DEFS[u.kind].role === 'home' || u.kind === 'hotel';
  const weight = u.kind === 'family' ? T.familyHears : home || u.kind === 'bookshop' ? T.homeHearsEvening : T.officeHearsDay;
  const heard = noiseAt(units, u.floor, u.col, rightOf(u), home ? 'evening' : 'day', u.id)
    .map((h) => ({ source: h.source, amount: Math.round(h.amount * weight) }))
    .filter((h) => h.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const total = heard.reduce((a, h) => a + h.amount, 0);
  if (total === 0) {
    return {
      key: 'quiet',
      label: 'Quiet',
      detail: home ? 'Peaceful evenings' : u.kind === 'bookshop' ? 'Peaceful days' : 'Nothing loud in work hours',
      value: home || u.kind === 'bookshop' ? T.peaceful : 0,
      sources: [],
    };
  }
  const names = heard.slice(0, 2).map((h) => `${DEFS[h.source.kind].name} ${where(h.source, u.floor)}`);
  return {
    key: 'quiet',
    label: 'Quiet',
    detail: `${capitalise(listText(names))}, ${home ? 'in the evening' : u.kind === 'bookshop' ? 'by day' : 'in work hours'}`,
    value: -Math.min(T.quietCap, total),
    sources: heard.map((h) => ({ id: h.source.id, value: -h.amount, label: `${DEFS[h.source.kind].noise!.label} noise` })),
  };
}

function viewFactor(u: Unit): MoodFactor {
  const window = u.col === 0 || rightOf(u) === COLS;
  return {
    key: 'view',
    label: 'View',
    detail: `Floor ${u.floor}${window ? ', window side' : ''}`,
    value: viewScore(u.floor, u.col, rightOf(u)),
    sources: [],
  };
}

/** Rooms the elevator has to serve: homes, offices and businesses on the floors it reaches. */
export function elevatorLoad(units: readonly Unit[]): number {
  let load = 0;
  for (const u of units) {
    const role = DEFS[u.kind].role;
    if ((role === 'home' || role === 'work' || role === 'business') && !u.closed && hasElevator(units, u.floor)) load += u.kind === 'hotel' ? T.hotelLoad : 1;
  }
  return load;
}

/** Access everyone on an elevator floor loses to queues: one point per room over what the cars can carry. */
export function longWaits(units: readonly Unit[], cars: number, perCar = ELEVATORS[0].perCar): number {
  return Math.max(0, Math.min(T.longWaitMax, elevatorLoad(units) - perCar * cars));
}

/** What the elevator does to everybody's Access: it depends on the cars and the kind of elevator, not on the layout alone. */
export interface Ride {
  /** Access lost to queues on every elevator floor (see longWaits). */
  waits: number;
  /** Access lost per floor above the lobby. */
  perFloor: number;
}

/** A standard elevator with nobody queueing. */
export const PLAIN_RIDE: Ride = { waits: 0, perFloor: ELEVATORS[0].perFloor };

/** A staircase close enough to be a short cut: on this floor, or coming up to the one above. */
export function stairsNear(units: readonly Unit[], u: Unit): Unit | undefined {
  return units.find(
    (s) => s.kind === 'stairs' && (s.floor === u.floor || s.floor === u.floor + 1) && gap(s.col, rightOf(s), u.col, rightOf(u)) <= T.stairsReach,
  );
}

function accessFactor(units: readonly Unit[], u: Unit, ride: Ride): MoodFactor {
  const waits = ride.waits;
  const weight = DEFS[u.kind].role === 'work' ? T.accessOfficeWeight : 1;
  const stairs = stairsNear(units, u);
  const sources = stairs ? [{ id: stairs.id, value: T.stairsBonus * weight, label: 'stairs' }] : [];
  const extra = stairs ? T.stairsBonus : 0;
  const close = stairs ? ', stairs close by' : '';
  if (!hasElevator(units, u.floor)) {
    const value = (T.accessStairs[u.floor] ?? T.accessMin) + extra;
    return { key: 'access', label: 'Access', detail: `Floor ${u.floor} by stairs${close}`, value: value * weight, sources };
  }
  const cells = gap(u.col, rightOf(u), SHAFT_COL, SHAFT_COL + 1);
  const base = Math.max(T.accessMin, Math.round(T.accessBase - ride.perFloor * (u.floor - 1) - T.accessPerCell * cells));
  const value = base - waits + extra;
  const detail = cells === 0 ? 'right by the elevator' : `${plural(cells, 'cell')} from the elevator`;
  const slow = waits > 0 ? ', long waits' : '';
  return { key: 'access', label: 'Access', detail: `Floor ${u.floor}, ${detail}${slow}${close}`, value: value * weight, sources };
}

function nearbyFactor(units: readonly Unit[], u: Unit): MoodFactor {
  const home = DEFS[u.kind].role === 'home';
  const sources: MoodFactor['sources'] = [];
  const names: string[] = [];
  const add = (kinds: UnitKind[], value: number, name: string) => {
    const found = inReach(units, u, kinds);
    if (found.length === 0) return;
    sources.push({ id: nearest(found, u).id, value, label: name });
    names.push(name);
  };
  add(['cafe', 'restaurant'], home ? T.homeFood : T.officeFood, home ? 'food' : 'lunch');
  if (home && sources.length === 0) {
    // A grocery feeds homes from further away than a café does.
    const shop = inReach(units, u, ['grocery'], T.groceryReach);
    if (shop.length) {
      sources.push({ id: shop[0].id, value: T.homeFood, label: 'groceries' });
      names.push('groceries');
    }
  }
  const family = u.kind === 'family';
  if (home) add(['garden'], family ? T.familyGarden : T.homeGarden, 'a garden');
  if (home) add(['daycare'], family ? T.familyDaycare : T.homeDaycare, 'a daycare');
  add(['gym'], home ? T.homeGym : T.officeGym, 'a gym');
  // Either wing of the lobby will do; the one below this room gets the credit.
  const lobby = inReach(units, u, ['lobby']).filter((l) => l.grand);
  if (lobby.length) {
    const below = lobby.find((l) => l.col > SHAFT_COL === u.col > SHAFT_COL) ?? lobby[0];
    sources.push({ id: below.id, value: T.grandLobby, label: 'grand lobby' });
    names.push('a grand lobby');
  }
  return {
    key: 'nearby',
    label: 'Nearby',
    detail: names.length ? `${capitalise(listText(names))} ${names.includes('groceries') ? 'close by' : `within ${T.reach} floors`}` : 'Nothing close by',
    value: sources.reduce((a, s) => a + s.value, 0),
    sources,
  };
}

/** A penthouse is only a penthouse with nothing above it. */
function topFactor(units: readonly Unit[], u: Unit): MoodFactor {
  const top = builtFloors(units);
  const on = u.floor >= top;
  return { key: 'top', label: 'Top floor', detail: on ? 'Nothing above but sky' : `Not the top any more: floor ${top} is`, value: on ? 0 : -T.notOnTop, sources: [] };
}

function rentFactor(u: Unit): MoodFactor {
  const r = RENT[u.rent];
  return { key: 'rent', label: 'Rent', detail: `${r.label} rent`, value: r.mood, sources: [] };
}

function rivalsFactor(units: readonly Unit[], u: Unit): MoodFactor {
  const rivals = inReach(units, u, [u.kind]);
  return {
    key: 'rivals',
    label: 'Rivals',
    detail: rivals.length ? `${plural(rivals.length, `other ${DEFS[u.kind].name.toLowerCase()}`)} within ${T.reach} floors` : 'No rivals close',
    value: -T.rivalPenalty * rivals.length,
    sources: rivals.map((r) => ({ id: r.id, value: -T.rivalPenalty, label: 'rival' })),
  };
}

/** Something a shop gets from having one certain kind of room close by. */
function friendFactor(units: readonly Unit[], u: Unit, kinds: UnitKind[], value: number, label: string, word: string): MoodFactor {
  const found = inReach(units, u, kinds);
  if (!found.length) return { key: 'nearby', label: 'Nearby', detail: `No ${word} within ${T.reach} floors`, value: 0, sources: [] };
  const one = nearest(found, u);
  return { key: 'nearby', label: 'Nearby', detail: `${DEFS[one.kind].name} ${where(one, u.floor)}`, value, sources: [{ id: one.id, value, label }] };
}

function customersFactor(units: readonly Unit[], u: Unit, kinds: UnitKind[], each: number, max: number, word: string, reach: number = T.reach): MoodFactor {
  const found = inReach(units, u, kinds, reach);
  return {
    key: 'customers',
    label: 'Customers',
    detail: found.length ? `${plural(found.length, word)} within ${reach} floors` : `No ${word}s within ${reach} floors`,
    value: each * Math.min(max, found.length),
    sources: [],
  };
}

function businessFactors(units: readonly Unit[], u: Unit): { base: number; factors: MoodFactor[] } {
  if (u.kind === 'cafe') {
    const beside = hasElevator(units, u.floor) && gap(u.col, rightOf(u), SHAFT_COL, SHAFT_COL + 1) === 0;
    return {
      base: T.cafeBase,
      factors: [
        customersFactor(units, u, ['office'], T.cafePerOffice, T.cafeMaxOffices, 'office'),
        { key: 'spot', label: 'Spot', detail: beside ? 'Next to the elevator' : 'Away from the elevator', value: beside ? T.cafeByElevator : 0, sources: [] },
        rivalsFactor(units, u),
      ],
    };
  }
  if (u.kind === 'restaurant') {
    const view = viewFactor(u);
    const garden = units.find((g) => g.kind === 'garden' && Math.abs(g.floor - u.floor) === 1 && overlap(g.col, rightOf(g), u.col, rightOf(u)) > 0);
    return {
      base: T.restaurantBase,
      factors: [
        customersFactor(units, u, HOMES, T.restaurantPerHome, T.restaurantMaxHomes, 'home'),
        { ...view, value: view.value * T.restaurantPerView },
        {
          key: 'terrace',
          label: 'Terrace',
          detail: garden ? `Sky garden ${where(garden, u.floor)}` : 'No garden above or below',
          value: garden ? T.restaurantTerrace : 0,
          sources: garden ? [{ id: garden.id, value: T.restaurantTerrace, label: 'terrace' }] : [],
        },
        friendFactor(units, u, ['karaoke'], T.restaurantKaraoke, 'karaoke crowd', 'karaoke'),
        rivalsFactor(units, u),
      ],
    };
  }
  if (u.kind === 'daycare') {
    return { base: T.daycareBase, factors: [customersFactor(units, u, HOMES, T.daycarePerHome, T.daycareMaxHomes, 'home'), rivalsFactor(units, u)] };
  }
  if (u.kind === 'flowers') {
    return {
      base: T.flowersBase,
      factors: [
        friendFactor(units, u, ['garden'], T.flowersGarden, 'fresh flowers', 'sky garden'),
        customersFactor(units, u, HOMES, T.flowersPerHome, T.flowersMaxHomes, 'home'),
        rivalsFactor(units, u),
      ],
    };
  }
  if (u.kind === 'hotel') {
    const view = viewFactor(u);
    return {
      base: T.hotelBase,
      factors: [{ ...view, value: view.value * T.hotelPerView }, quietFactor(units, u), friendFactor(units, u, ['cafe', 'restaurant'], T.hotelFood, 'food', 'food'), rivalsFactor(units, u)],
    };
  }
  if (u.kind === 'grocery') {
    const low = u.floor <= T.groceryLowFloor;
    return {
      base: T.groceryBase,
      factors: [
        customersFactor(units, u, HOMES, T.groceryPerHome, T.groceryMaxHomes, 'home', T.groceryReach),
        { key: 'spot', label: 'Spot', detail: low ? 'Close to the street' : 'Far from the street', value: low ? T.groceryLow : 0, sources: [] },
      ],
    };
  }
  if (u.kind === 'bookshop') {
    return {
      base: T.bookshopBase,
      factors: [
        quietFactor(units, u),
        friendFactor(units, u, ['cafe'], T.bookshopCafe, 'coffee and a book', 'café'),
        customersFactor(units, u, [...HOMES, 'office'], T.bookshopPerVisitor, T.bookshopMaxVisitors, 'neighbour'),
        rivalsFactor(units, u),
      ],
    };
  }
  if (u.kind === 'karaoke') {
    return {
      base: T.karaokeBase,
      factors: [
        friendFactor(units, u, ['restaurant'], T.karaokeRestaurant, 'dinner crowd', 'restaurant'),
        customersFactor(units, u, [...HOMES, 'office'], T.karaokePerGuest, T.karaokeMaxGuests, 'neighbour'),
        rivalsFactor(units, u),
      ],
    };
  }
  return {
    base: T.gymBase,
    factors: [customersFactor(units, u, [...HOMES, 'office'], T.gymPerMember, T.gymMaxMembers, 'neighbour'), rivalsFactor(units, u)],
  };
}

/**
 * The mood a unit is heading toward in this layout. Null for units that have no feelings.
 * `ride` says what the elevator is doing to Access: queues and how much height costs. Both
 * depend on the cars and the kind of elevator the tower has, which the layout does not say.
 */
export function moodReport(units: readonly Unit[], u: Unit, ride: Ride = PLAIN_RIDE): MoodReport | null {
  const role = DEFS[u.kind].role;
  let base = 50;
  let factors: MoodFactor[];
  if (role === 'home') {
    factors = [quietFactor(units, u), viewFactor(u), accessFactor(units, u, ride), nearbyFactor(units, u), rentFactor(u)];
    if (u.kind === 'penthouse') factors.unshift(topFactor(units, u));
  } else if (role === 'work') {
    factors = [quietFactor(units, u), accessFactor(units, u, ride), nearbyFactor(units, u), rentFactor(u)];
  } else if (role === 'business') {
    const b = businessFactors(units, u);
    base = b.base;
    factors = b.factors;
  } else {
    return null;
  }
  const sum = factors.reduce((a, f) => a + f.value, 0);
  return { base, factors, total: Math.max(0, Math.min(100, Math.round(base + sum))) };
}

export function allReports(units: readonly Unit[], ride: Ride = PLAIN_RIDE): Map<number, MoodReport> {
  const map = new Map<number, MoodReport>();
  for (const u of units) {
    const r = moodReport(units, u, ride);
    if (r) map.set(u.id, r);
  }
  return map;
}

export type Face = 'happy' | 'okay' | 'unhappy';

export function faceOf(mood: number): Face {
  return mood >= T.happyAt ? 'happy' : mood >= T.noticeBelow ? 'okay' : 'unhappy';
}

export function factorValue(report: MoodReport | null, key: MoodFactor['key']): number {
  return report?.factors.find((f) => f.key === key)?.value ?? 0;
}
