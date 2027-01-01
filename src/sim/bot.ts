// A player that is not a person. It looks at the same tower the player sees and takes the
// same actions through the same rules, one at a time. Watch mode runs it on screen, and the
// tests run it to check that the game can be played through.

import { DEFS, BUILD_ORDER, ELEVATORS, LATE_ROOMS, RENT, TUNING as T } from './defs';
import { addCar, advertise, canAddFloor, canMove, canSetRent, move, moveCost, place, raiseLobby, secondOffice, setRent, upgradeLift } from './game';
import { builtFloors, canPlace, COLS, elevatorTop, gap, LOBBY_FLOOR, MAX_FLOORS, rightOf, SHAFT_COL, spareCells, topRoom } from './grid';
import { allReports, elevatorLoad, factorValue, moodReport, PLAIN_RIDE, stairsNear, type Ride } from './mood';
import { hasFeature, isUnlocked, kindUnlocked } from './onboarding';
import { adCost, builtCount, canAdvertise, incomeMultiplier, isGrand, liftCapacity, liftOf, needsTenant, rideFor, roomTaken, towerOf, unitsOf, unwanted, upkeepOn } from './queries';
import type { GameState, MoodReport, RentLevel, Unit, UnitKind } from './types';

export type BotAction =
  | { type: 'place'; kind: UnitKind; floor: number; col: number; why: string }
  | { type: 'move'; id: number; kind: UnitKind; floor: number; col: number; why: string }
  | { type: 'rent'; id: number; kind: UnitKind; level: RentLevel; why: string }
  /** An ad for a room somebody left. */
  | { type: 'ad'; id: number; kind: UnitKind; why: string }
  /** Another car for the elevator shaft. */
  | { type: 'car'; why: string }
  /** The next kind of elevator up. */
  | { type: 'lift'; why: string }
  /** A high ceiling for the lobby. */
  | { type: 'lobby'; why: string }
  /** Nothing to do but let the money come in. */
  | { type: 'wait'; why: string };

/** Cash the bot keeps back once the opening is done, so a bad day never leaves it stuck. */
const RESERVE = 10_000;
/** It will not build something that takes longer than this many days to pay for itself. */
const MAX_PAYBACK_DAYS = 12;
/** How strongly it prefers something it can afford now over saving up for something better. */
const IMPATIENCE = 0.6;
/** A home or office below this mood gets moved if somewhere better is free. */
const FIX_BELOW = 40;

/** How likely a home or office is to have someone in it, given how the spot feels. */
function occupancy(mood: number): number {
  if (mood >= T.happyAt) return 1;
  if (mood >= 45) return 0.85;
  if (mood >= T.noticeBelow) return 0.55;
  return 0.1;
}

/**
 * What the whole tower should earn in a day once everyone has settled, less running costs.
 * `charged` says whether earning rooms cost money to run yet.
 */
export function worth(units: readonly Unit[], ride: Ride = PLAIN_RIDE, charged = false): number {
  const reports = allReports(units, ride);
  let total = 0;
  for (const u of units) {
    const def = DEFS[u.kind];
    const above = u.floor > LOBBY_FLOOR;
    if (def.income === 0) {
      if (above) total -= def.upkeep;
      continue;
    }
    const report = reports.get(u.id);
    if (!report) {
      // No feelings: it earns the same whatever is around it.
      total += def.income;
      continue;
    }
    const filled = needsTenant(u.kind) ? occupancy(report.total) : 1;
    // A shop nobody visits shuts, once the tower is big enough for that.
    if (u.closed || (charged && def.role === 'business' && report.total < T.noticeBelow)) continue;
    const scale = u.kind === 'hotel' ? roomTaken(report.total) * T.hotelFull : incomeMultiplier(report.total);
    let earning = def.income * scale * filled;
    if (needsTenant(u.kind)) earning *= RENT[u.rent].income;
    total += earning;
    // An empty room costs nothing to run.
    if (charged && above) total -= def.upkeep * filled;
  }
  return total;
}

/** What a layout would earn, counting the elevator queues it would cause. */
function value(state: GameState, units: readonly Unit[]): number {
  return worth(units, rideFor(state, units), upkeepOn(state));
}

function ghostUnit(kind: UnitKind, floor: number, col: number): Unit {
  return { id: -999, kind, floor, col, mood: 50, tenant: null, noticeDays: 0, depositPaid: false, rent: 'normal' };
}

function byWindow(u: Unit): boolean {
  return u.col === 0 || rightOf(u) === COLS;
}

/** A few plain words on why this spot, taken from how the room would really feel there. */
function whyPlace(units: readonly Unit[], before: readonly Unit[], unit: Unit): string {
  const report = moodReport(units, unit);
  const name = DEFS[unit.kind].name;
  switch (unit.kind) {
    case 'apartment': {
      const bits: string[] = [];
      if (byWindow(unit)) bits.push('by the window');
      if (factorValue(report, 'quiet') > 0) bits.push('quiet side');
      else if (factorValue(report, 'nearby') > 0) bits.push('near food');
      if (bits.length === 1 && bits[0] === 'quiet side') return `${name} on the quiet side`;
      return bits.length ? `${name} ${bits.join(', ')}` : `${name} where there is room`;
    }
    case 'office': {
      const beside = gap(unit.col, rightOf(unit), SHAFT_COL, SHAFT_COL + 1) === 0;
      if (beside) return unit.floor <= 4 ? `${name} low down, by the elevator` : `${name} by the elevator`;
      if (unit.floor <= 4) return `${name} on a low floor`;
      return unit.col > SHAFT_COL ? `${name} on the busy side` : `${name} where there is room`;
    }
    case 'cafe':
      return factorValue(report, 'customers') > 0 ? `${name} close to the offices` : `${name} by the elevator`;
    case 'restaurant':
      return unit.floor >= 5 && byWindow(unit) ? `${name} up high, for the view` : `${name} close to the homes`;
    case 'gym':
      return `${name}, away from the homes`;
    case 'daycare':
      return `${name} close to the homes`;
    case 'flowers':
      return factorValue(report, 'nearby') > 0 ? `${name} near the sky garden` : `${name} close to the homes`;
    case 'hotel':
      return `${name} up high, for the view`;
    case 'grocery':
      return unit.floor <= T.groceryLowFloor ? `${name} close to the street` : `${name} for the homes up here`;
    case 'bookshop':
      return `${name} in a quiet corner`;
    case 'karaoke':
      return `${name}, far from sleeping homes`;
    case 'penthouse':
      return `${name} on the very top`;
    case 'family':
      return `${name} in a quiet spot`;
    case 'garden': {
      const quieter = before.some((u) => {
        if (u.kind !== 'apartment' && u.kind !== 'office') return false;
        return factorValue(moodReport(units, u), 'quiet') > factorValue(moodReport(before, u), 'quiet');
      });
      return quieter ? `${name} to block the noise` : `${name}: homes love one nearby`;
    }
    case 'stairs':
    case 'kiosk':
      return `${name} in the spare cell`;
    default:
      return name;
  }
}

function reserveOf(state: GameState): number {
  return builtCount(state, 'apartment') < 3 ? 0 : RESERVE;
}

function article(name: string): string {
  return /^[aeiou]/i.test(name) ? `an ${name.toLowerCase()}` : `a ${name.toLowerCase()}`;
}

function isNoisyHome(units: readonly Unit[], u: Unit): boolean {
  return DEFS[u.kind].role === 'home' && factorValue(moodReport(units, u), 'quiet') <= -T.noisyAt;
}

function noisyIds(units: readonly Unit[]): Set<number> {
  return new Set(units.filter((u) => isNoisyHome(units, u)).map((u) => u.id));
}

function noisyHomes(units: readonly Unit[]): number {
  return noisyIds(units).size;
}

/** Nothing is on the right wing of this floor yet, though something could be. */
function rightWingOpen(units: readonly Unit[], floor: number): boolean {
  if (units.some((u) => u.floor === floor && u.col > SHAFT_COL)) return false;
  return canPlace(units, 'cafe', floor, COLS - DEFS.cafe.width).ok;
}

const isLate = (kind: UnitKind) => LATE_ROOMS.includes(kind);

/**
 * How high it means to go. Floor 11 tops out the tower; the floors above are for the rooms that
 * arrive afterwards, and the very last one is kept for the penthouse.
 */
function ceiling(state: GameState): number {
  if (!towerOf(state).toppedOut || !LATE_ROOMS.some((k) => kindUnlocked(state, k))) return T.topOutFloor;
  return kindUnlocked(state, 'penthouse') ? MAX_FLOORS : MAX_FLOORS - 1;
}

/** Highest floor worth building on right now. */
function reach(state: GameState, units: readonly Unit[]): number {
  return Math.min(ceiling(state), builtFloors(units));
}

/**
 * Light nudges toward a tidy tower: rooms out at the windows, and busy things on the right. These only break near-ties.
 */
function nudge(kind: UnitKind, col: number): number {
  const right = col > SHAFT_COL;
  const window = col === 0 || col + DEFS[kind].width === COLS;
  if (kind === 'cafe' || kind === 'garden') return 1;
  return (window ? (right ? 1.12 : 1.05) : 1) * (right ? 1.06 : 1);
}

interface Scored {
  action: Extract<BotAction, { type: 'place' }>;
  /** Extra daily earnings per dollar spent, adjusted for zoning and for how long it would take to save up. */
  score: number;
  cost: number;
  gain: number;
  /** Homes that would start hearing noise because of it. */
  louder: number;
  /** This is the bot's one deliberate slip. */
  slip?: boolean;
}

/**
 * The one slip the bot allows itself, the same one new players make: before it has learned
 * about noise, a home and a restaurant end up across the hall from each other.
 */
function maySlip(state: GameState, units: readonly Unit[], kind: UnitKind): boolean {
  if (isUnlocked(state, 'noise') || noisyHomes(units) > 0) return false;
  if (kind === 'restaurant') return builtCount(state, 'restaurant') === 0;
  return kind === 'apartment' && builtCount(state, 'restaurant') > 0;
}

/** Would stairs in this cell help someone whose Access is at zero or worse? */
function tiredNear(state: GameState, units: readonly Unit[], floor: number, col: number): boolean {
  const ride = rideFor(state);
  return units.some(
    (u) =>
      (u.floor === floor || u.floor === floor - 1) &&
      gap(col, col + 1, u.col, rightOf(u)) <= T.stairsReach &&
      !stairsNear(units, u) &&
      (() => {
        const report = moodReport(units, u, ride);
        return !!report && report.factors.some((f) => f.key === 'access') && factorValue(report, 'access') <= 0;
      })(),
  );
}

/** The best spot for one kind of room, or null if it fits nowhere sensible. */
function bestSpot(state: GameState, units: readonly Unit[], kind: UnitKind, base: number, dailyNet: number): Scored | null {
  const def = DEFS[kind];
  const loudBefore = noisyIds(units);
  const slip = maySlip(state, units, kind);
  const wait = Math.max(0, def.cost + reserveOf(state) - state.cash) / Math.max(dailyNet, 6_000);
  let best: Scored | null = null;
  let bestSlip: Scored | null = null;
  const spare = def.width === 1 ? spareCells(units) : [];
  for (let floor = LOBBY_FLOOR + 1; floor <= reach(state, units); floor++) {
    for (let col = 0; col + def.width <= COLS; col++) {
      // The new floors are for the new rooms, one of each, until every kind has had its turn.
      if (floor > T.topOutFloor && !kindUnlocked(state, LATE_ROOMS[LATE_ROOMS.length - 1]) && (!isLate(kind) || builtCount(state, kind) > 0)) continue;
      // Nothing that plays music near the top, where the penthouse is to sleep.
      if (kind === 'karaoke' && floor > MAX_FLOORS - 2) continue;
      // Homes keep to the left wing; the loud businesses keep to the right.
      if ((kind === 'apartment' || kind === 'hotel') && col > SHAFT_COL) continue;
      if (def.noise?.evening && kind !== 'elevator' && col < SHAFT_COL) continue;
      if (!canPlace(units, kind, floor, col).ok) continue;
      // Each wing of a floor is built from the window inwards, so no odd gaps are left.
      const right = col > SHAFT_COL;
      const wing = units.filter((u) => u.floor === floor && u.kind !== 'elevator' && u.col > SHAFT_COL === right);
      if (wing.length === 0 && col !== 0 && col + def.width !== COLS) continue;
      // One-cell units only ever take a leftover single cell, never room something bigger could use.
      if (def.width === 1 && !spare.some((c) => c.floor === floor && c.col === col)) continue;
      // Stairs where somebody close by has a long walk; a kiosk in the other spare cells.
      if (def.width === 1 && kindUnlocked(state, 'stairs') && (kind === 'stairs') !== tiredNear(state, units, floor, col)) continue;
      // A café wants the spot by the elevator, so it waits for something else to take the window.
      if (kind === 'cafe' && wing.length === 0) continue;
      // On the newest floor the busy side is settled first, so no home ends up across the hall from something loud.
      if (kind === 'apartment' && floor >= T.elevatorNeededFrom && floor === elevatorTop(units) && rightWingOpen(units, floor)) continue;
      // Never two of the same business competing for the same customers.
      if (def.role === 'business' && units.some((u) => u.kind === kind && Math.abs(u.floor - floor) <= T.reach)) continue;
      const unit = ghostUnit(kind, floor, col);
      const after = [...units, unit];
      const gain = value(state, after) - base;
      const newlyLoud = [...noisyIds(after)].filter((id) => !loudBefore.has(id));
      const louder = newlyLoud.length;
      let score = ((gain / def.cost) * nudge(kind, col)) / (1 + wait * IMPATIENCE);
      if (score > 0) score *= 0.5 ** louder;
      const scored: Scored = { action: { type: 'place', kind, floor, col, why: '' }, score, cost: def.cost, gain, louder };
      // The slip has to be one it can put right later, by moving the home.
      if (slip && louder > 0 && (!bestSlip || gain > bestSlip.gain)) bestSlip = scored;
      // Otherwise a home never goes where it could not sleep.
      if (def.role === 'home' && louder > 0) continue;
      if (!best || score > best.score) best = scored;
    }
  }
  // A late room is only worth trying where it would do well.
  if (best && isLate(kind) && (best as Scored).gain <= 0) return null;
  if (bestSlip) bestSlip.slip = true;
  const pick = bestSlip ?? best;
  if (pick) {
    const a = pick.action;
    const unit = ghostUnit(kind, a.floor, a.col);
    if (kind === 'restaurant' && a.floor >= topRoom(units) && a.floor >= 4) a.why = `${def.name} up high, for the view`;
    else if (kind === 'gym' && pick.louder > 0) a.why = `${def.name} on the busy side`;
    else a.why = whyPlace([...units, unit], units, unit);
  }
  return pick;
}

type MoveAction = Extract<BotAction, { type: 'move' }>;

/** The best place to move one unit to, judged by what the whole tower would earn. */
function bestMove(state: GameState, units: readonly Unit[], u: Unit, base: number, accept: (after: Unit[], moved: Unit) => boolean): { action: MoveAction; gain: number } | null {
  let best: { action: MoveAction; gain: number } | null = null;
  for (let floor = LOBBY_FLOOR + 1; floor <= reach(state, units); floor++) {
    for (let col = 0; col + DEFS[u.kind].width <= COLS; col++) {
      if (!canMove(units, u, floor, col).ok) continue;
      const moved = { ...u, floor, col };
      const after = units.map((x) => (x.id === u.id ? moved : x));
      if (!accept(after, moved)) continue;
      const gain = value(state, after) - base;
      if (!best || gain > best.gain) best = { action: { type: 'move', id: u.id, kind: u.kind, floor, col, why: '' }, gain };
    }
  }
  return best;
}

/** An unhappy home or office is worth moving if somewhere much better is free. */
function rescue(state: GameState, units: readonly Unit[], reports: Map<number, MoodReport>, base: number): BotAction | null {
  let best: { action: MoveAction; gain: number } | null = null;
  for (const u of units) {
    if (!needsTenant(u.kind) && DEFS[u.kind].role !== 'business') continue;
    const report = reports.get(u.id);
    if (!report || report.total >= (needsTenant(u.kind) ? FIX_BELOW : T.noticeBelow)) continue;
    const cost = moveCost(u);
    if (state.cash < cost + reserveOf(state)) continue;
    const found = bestMove(state, units, u, base, (after, moved) => (moodReport(after, moved)?.total ?? 0) >= T.happyAt - 5);
    // Only when the move pays for itself within a few days.
    if (!found || found.gain * 4 < cost) continue;
    if (!best || found.gain > best.gain) {
      const quieter = factorValue(moodReport(units.map((x) => (x.id === u.id ? { ...u, ...found.action } : x)), { ...u, floor: found.action.floor, col: found.action.col }), 'quiet') > factorValue(report, 'quiet');
      found.action.why = `Moving this ${DEFS[u.kind].name.toLowerCase()} ${quieter ? 'somewhere quieter' : 'to a better spot'}`;
      best = found;
    }
  }
  return best?.action ?? null;
}

/**
 * Homes that can hear a loud neighbour. Once the sky garden has arrived the bot has seen what
 * noise does, so it puts things right: it moves the home, or the thing making the noise.
 */
function quieten(state: GameState, units: readonly Unit[], reports: Map<number, MoodReport>, base: number): BotAction | null {
  if (!kindUnlocked(state, 'garden')) return null;
  const loud = noisyHomes(units);
  if (loud === 0) return null;
  let best: { action: MoveAction; value: number } | null = null;
  const consider = (u: Unit, why: string) => {
    const cost = moveCost(u);
    if (state.cash < cost + reserveOf(state)) return;
    const found = bestMove(state, units, u, base, (after) => noisyHomes(after) < loud);
    if (!found) return;
    // A cheap move that helps is better than a dear one that helps a little more.
    const value = found.gain - cost / 6;
    if (!best || value > best.value) best = { action: { ...found.action, why }, value };
  };
  const sources = new Set<number>();
  for (const u of units) {
    if (!isNoisyHome(units, u)) continue;
    consider(u, 'Moving this home somewhere quieter');
    const loudest = reports.get(u.id)?.factors.find((f) => f.key === 'quiet')?.sources[0];
    if (loudest) sources.add(loudest.id);
  }
  for (const id of sources) {
    const source = units.find((u) => u.id === id);
    if (source && source.kind !== 'elevator') consider(source, `Moving the ${DEFS[source.kind].name.toLowerCase()} away from homes`);
  }
  return (best as { action: MoveAction; value: number } | null)?.action ?? null;
}

/** Very happy tenants can pay a little more; ones it cannot make happy stay if it costs them less. */
function rentChange(state: GameState, units: readonly Unit[], reports: Map<number, MoodReport>): BotAction | null {
  if (!hasFeature(state, 'rentDial')) return null;
  for (const u of units) {
    if (!needsTenant(u.kind) || !u.tenant) continue;
    const report = reports.get(u.id);
    if (!report) continue;
    // How they would feel at normal rent.
    const plain = report.total - RENT[u.rent].mood;
    let want: RentLevel = 'normal';
    if (plain >= 75 || (u.rent === 'high' && plain >= 70)) want = 'high';
    else if (plain < 45) want = 'low';
    if (want === u.rent || !canSetRent(state, u, want)) continue;
    const name = DEFS[u.kind].name.toLowerCase();
    const why = want === 'high' ? `Happy ${name}: rent up a little` : want === 'low' ? `Lower rent, so this ${name} stays` : `Rent back to normal here`;
    return { type: 'rent', id: u.id, kind: u.kind, level: want, why };
  }
  return null;
}

/** What it does about other people's bad luck, and about rooms somebody left. */
function help(state: GameState, units: readonly Unit[]): BotAction | null {
  for (const u of units) {
    const name = DEFS[u.kind].name.toLowerCase();
    if (u.trouble?.kind === 'late' && u.rent !== 'low') {
      return { type: 'rent', id: u.id, kind: u.kind, level: u.rent === 'high' ? 'normal' : 'low', why: 'Lower rent, so they can pay' };
    }
    if (u.trouble?.kind === 'grow' && !secondOffice(units, u)) {
      let spot: { floor: number; col: number } | null = null;
      for (let floor = LOBBY_FLOOR + 1; floor <= reach(state, units) && !spot; floor++) {
        for (let col = 0; col + DEFS.office.width <= COLS && !spot; col++) if (canPlace(units, 'office', floor, col).ok) spot = { floor, col };
      }
      if (spot && state.cash >= DEFS.office.cost + reserveOf(state)) return { type: 'place', kind: 'office', ...spot, why: 'Second office for a growing firm' };
    }
    if (canAdvertise(state, u) && !unwanted(u) && state.cash >= adCost(u) + reserveOf(state)) {
      return { type: 'ad', id: u.id, kind: u.kind, why: `An ad for the empty ${name}` };
    }
  }
  return null;
}

/** The next elevator segment, if there is one to build. */
function elevatorNext(state: GameState, units: readonly Unit[]): Extract<BotAction, { type: 'place' }> | null {
  if (!kindUnlocked(state, 'elevator')) return null;
  const floor = elevatorTop(units) + 1;
  if (floor > ceiling(state) || !canPlace(units, 'elevator', floor, SHAFT_COL).ok) return null;
  const why = floor <= topRoom(units) ? `Elevator to floor ${floor}, no stairs` : `Elevator up to floor ${floor}`;
  return { type: 'place', kind: 'elevator', floor, col: SHAFT_COL, why };
}

/**
 * The single next thing the bot would do. It uses only what a player can see: the tower,
 * the cash, and how each room would feel. Null means it is content to watch.
 */
export function chooseAction(state: GameState): BotAction | null {
  const units = unitsOf(state);
  const next = builtFloors(units) + 1;
  if (next === LOBBY_FLOOR + 1) {
    return state.cash < DEFS.floor.cost ? { type: 'wait', why: 'Saving for a new floor' } : { type: 'place', kind: 'floor', floor: next, col: 0, why: 'First, a floor' };
  }
  // It plans as if the next floor were already there. If the plan uses it, the floor comes first.
  const may = next <= ceiling(state) && canAddFloor(state).ok && (next < T.elevatorNeededFrom || elevatorTop(units) >= next - 1);
  if (!may) return plan(state, units);
  const action = plan(state, [...units, ghostUnit('floor', next, 0)]);
  if (!action || (action.type !== 'place' && action.type !== 'move') || action.floor < next) return action;
  // Never a floor it could not go on to use.
  const room = action.type === 'place' && DEFS[action.kind].cost <= DEFS.office.cost ? DEFS[action.kind].cost : 0;
  if (state.cash < DEFS.floor.cost + room) return { type: 'wait', why: 'Saving for a new floor' };
  return { type: 'place', kind: 'floor', floor: next, col: 0, why: `Adding floor ${next}` };
}

function plan(state: GameState, units: readonly Unit[]): BotAction | null {
  const reports = allReports(units, rideFor(state));
  const base = value(state, units);
  const last = state.lastDay ? state.lastDay.income - state.lastDay.upkeep : 0;
  const dailyNet = Math.max(last, base * 0.8);
  const spare = state.cash - reserveOf(state);

  // Free things to do while the money comes in.
  const orWait = (name: string): BotAction => rentChange(state, units, reports) ?? { type: 'wait', why: `Saving for ${name}` };

  // 1. Put right anything that has gone wrong.
  const fix = help(state, units) ?? rescue(state, units, reports, base) ?? quieten(state, units, reports, base);
  if (fix) return fix;

  // The shaft is about to fill up: another car, before anyone has to queue.
  const tower = towerOf(state);
  const seats = liftCapacity(state) - elevatorLoad(units);
  const better = hasFeature(state, 'express') ? ELEVATORS[tower.lift + 1] : undefined;
  if (hasFeature(state, 'cars') && seats <= 1) {
    if (tower.cars < liftOf(state).maxCars) {
      const nth = tower.cars === 1 ? 'a second car' : 'another car';
      if (state.cash >= T.carCost) return { type: 'car', why: `${nth[0].toUpperCase()}${nth.slice(1)}: shorter waits` };
      // Full already: one more room would make everybody wait, so the car comes first.
      if (seats <= 0) return { type: 'wait', why: `Saving for ${nth}` };
    } else if (better && tower.lift === 0) {
      // No room for another car: the shaft itself has to grow.
      if (state.cash >= better.price) return { type: 'lift', why: liftWhy(tower.lift + 1) };
      if (seats <= 0) return { type: 'wait', why: `Saving for the ${better.name} elevator` };
    }
  }

  const lift = elevatorNext(state, units);

  // 2. Try each new kind of room once, as soon as it arrives.
  for (const kind of BUILD_ORDER) {
    if (kind === 'elevator' || !kindUnlocked(state, kind) || builtCount(state, kind) > 0) continue;
    const spot = bestSpot(state, units, kind, base, dailyNet);
    // Nowhere to put it without keeping someone awake: open a fresh floor for it instead.
    const bothers = !!spot && spot.louder > 0 && !maySlip(state, units, kind);
    if (kind !== 'stairs' && (!spot || bothers) && lift && elevatorTop(units) <= topRoom(units)) {
      return spare >= DEFS.elevator.cost ? lift : orWait('the elevator');
    }
    if (!spot) continue;
    return spare >= spot.cost ? spot.action : orWait(article(DEFS[kind].name));
  }

  // 3. Rooms above where the elevator stops: bring it up to them.
  if (lift && lift.floor <= topRoom(units)) return spare >= DEFS.elevator.cost ? lift : orWait('the elevator');

  // 4. Fill the floors it has.
  let room: Scored | null = null;
  for (const kind of BUILD_ORDER) {
    if (kind === 'elevator' || !kindUnlocked(state, kind)) continue;
    const spot = bestSpot(state, units, kind, base, dailyNet);
    if (!spot || spot.gain <= 0 || spot.cost / spot.gain > MAX_PAYBACK_DAYS) continue;
    if (spot.louder > 0 && !spot.slip) continue;
    if (!room || (spot.slip && !room.slip) || (!!spot.slip === !!room.slip && spot.score > room.score)) room = spot;
  }
  if (room) return spare >= room.cost ? room.action : orWait(article(DEFS[room.action.kind].name));

  // 5. Nothing left worth building down here: go up one floor.
  if (lift && lift.floor <= T.topOutFloor) return spare >= DEFS.elevator.cost ? lift : orWait('the elevator');

  // 6. A finished tower has money to spare for a better elevator.
  if (better && tower.toppedOut && state.cash >= better.price + 10_000) return { type: 'lift', why: liftWhy(tower.lift + 1) };

  // 7. Then a lobby to be proud of.
  if (!better && hasFeature(state, 'grandLobby') && !isGrand(units) && state.cash >= T.grandLobbyCost + 10_000) {
    return { type: 'lobby', why: 'Grand lobby: a warmer welcome' };
  }

  // 8. And rents to tune.
  return rentChange(state, units, reports);
}

function liftWhy(tier: number): string {
  return tier === 1 ? 'Express elevator: bigger, faster cars' : 'Sky elevator: no floor too high';
}

/** Carries out an action through the normal rules. False if the game refused it. */
export function applyAction(state: GameState, action: BotAction): boolean {
  if (action.type === 'place') return place(state, action.kind, action.floor, action.col).ok;
  if (action.type === 'move') return move(state, action.id, action.floor, action.col).ok;
  if (action.type === 'car') return addCar(state).ok;
  if (action.type === 'lift') return upgradeLift(state).ok;
  if (action.type === 'lobby') return raiseLobby(state).ok;
  if (action.type === 'ad') return advertise(state, action.id).ok;
  if (action.type === 'rent') return setRent(state, action.id, action.level);
  return true;
}
