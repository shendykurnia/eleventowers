// The game loop and the player's actions. Pure state changes: no drawing, no timers.

import { moments } from './album';
import { dayOf, hourOf, MIN_PER_HOUR } from './clock';
import { DEFS, ELEVATORS, TUNING as T } from './defs';
import { builtFloors, canPlace, canRemove, emptyBelowTop, LOBBY_FLOOR, MAX_FLOORS, SHAFT_COL, topRoom } from './grid';
import { allReports, moodReport } from './mood';
import { checkOnboarding, cheapestCost, hasFeature, kindUnlocked } from './onboarding';
import { hourlyIncome, isGrand, liftOf, needsTenant, rideFor, runningCost, towerOf, upkeepOn } from './queries';
import { pick, rand } from './rng';
import type { GameState, PlaceCheck, RentLevel, Tower, Unit, UnitKind } from './types';

export const SAVE_VERSION = 1;

const FAMILIES = [
  'Okafor', 'Tanaka', 'Rossi', 'Nguyen', 'Haddad', 'Silva', 'Novak', 'Mensah', 'Larsen', 'Gupta', 'Moreau', 'Castillo',
  'Kim', 'Abara', 'Petrov', 'Hartono', 'Lindqvist', 'Dlamini', 'Costa', 'Yilmaz', 'Santoso', 'Fraser', 'Ito', 'Mbeki',
];

const FIRMS = [
  'Brightline Studio', 'Kettle & Co', 'North Pier Design', 'Tidewater Legal', 'Lumen Labs', 'Fig Tree Travel',
  'Paper Kite Media', 'Atlas & Finch', 'Quiet Harbour Audio', 'Saffron Accounts', 'Bluegate Architects', 'Marlow Print',
];

function newUnit(tower: Tower, kind: UnitKind, floor: number, col: number): Unit {
  return { id: tower.nextId++, kind, floor, col, mood: 50, tenant: null, noticeDays: 0, depositPaid: false, rent: 'normal' };
}

export function createGame(seed = 1): GameState {
  const tower: Tower = { units: [], nextId: 1, toppedOut: false, cars: 1, lift: 0 };
  tower.units.push(newUnit(tower, 'lobby', LOBBY_FLOOR, 0));
  tower.units.push(newUnit(tower, 'elevator', LOBBY_FLOOR, SHAFT_COL));
  tower.units.push(newUnit(tower, 'lobby', LOBBY_FLOOR, SHAFT_COL + 1));
  const state: GameState = {
    version: SAVE_VERSION,
    seed,
    minute: T.startMinute,
    cash: T.startCash,
    towers: [tower],
    unlocked: {},
    hintsSeen: [],
    lowCashSince: null,
    moveIns: 0,
    today: { income: 0, upkeep: 0 },
    lastDay: null,
    events: [],
  };
  checkOnboarding(state);
  return state;
}

export interface ActionResult extends PlaceCheck {
  unit?: Unit;
  /** Cash returned by a demolish or undo. */
  refund?: number;
}

function afterLayoutChange(state: GameState): void {
  const tower = towerOf(state);
  if (!tower.toppedOut && topRoom(tower.units) >= T.topOutFloor && emptyBelowTop(tower.units) === null) {
    tower.toppedOut = true;
    state.events.push({ type: 'toppedOut' });
  }
  checkOnboarding(state);
}

/** Can one more floor go on top? Floors only the stairs reach have to wait for the elevator to arrive. */
export function canAddFloor(state: GameState): PlaceCheck {
  const next = builtFloors(towerOf(state).units) + 1;
  if (next > MAX_FLOORS) return { ok: false, reason: `This tower stops at floor ${MAX_FLOORS}.` };
  if (next >= T.elevatorNeededFrom && !kindUnlocked(state, 'elevator')) return { ok: false, reason: 'Stairs only go this high for now.' };
  return { ok: true };
}

/** Puts one more floor on top: empty, and as wide as the tower. */
export function addFloor(state: GameState): ActionResult {
  return place(state, 'floor', builtFloors(towerOf(state).units) + 1, 0);
}

export function place(state: GameState, kind: UnitKind, floor: number, col: number): ActionResult {
  if (!kindUnlocked(state, kind)) return { ok: false, reason: 'Not available yet.' };
  const tower = towerOf(state);
  const early = kind === 'floor' ? canAddFloor(state) : null;
  if (early && !early.ok) return early;
  const check = canPlace(tower.units, kind, floor, col);
  if (!check.ok) return check;
  const cost = DEFS[kind].cost;
  if (state.cash < cost) return { ok: false, reason: 'Not enough cash yet.' };
  state.cash -= cost;
  const unit = newUnit(tower, kind, floor, col);
  tower.units.push(unit);
  unit.mood = moodReport(tower.units, unit, rideFor(state))?.total ?? 50;
  afterLayoutChange(state);
  return { ok: true, unit };
}

export function depositFor(kind: UnitKind): number {
  return Math.round(DEFS[kind].cost * T.depositShare);
}

/**
 * Cash back for removing a unit. An undo right after building returns what was spent, and so
 * does taking down an empty floor, which also gives back half of the elevator on it.
 */
export function refundFor(unit: Unit, undo = false, units: readonly Unit[] = []): number {
  const cost = DEFS[unit.kind].cost;
  if (unit.kind === 'floor') return cost + units.filter((u) => u.kind === 'elevator' && u.floor === unit.floor).reduce((sum, u) => sum + refundFor(u), 0);
  if (undo) return cost - (unit.depositPaid ? depositFor(unit.kind) : 0);
  return Math.round(cost * T.demolishRefund);
}

export function demolish(state: GameState, id: number, undo = false): ActionResult {
  const tower = towerOf(state);
  const unit = tower.units.find((u) => u.id === id);
  if (!unit) return { ok: false, reason: 'It is already gone.' };
  const check = canRemove(tower.units, unit, undo);
  if (!check.ok) return check;
  const refund = refundFor(unit, undo, tower.units);
  state.cash += refund;
  tower.units = tower.units.filter((u) => u.id !== id && !(unit.kind === 'floor' && u.floor === unit.floor));
  afterLayoutChange(state);
  return { ok: true, refund };
}

export function moveCost(unit: Unit): number {
  return Math.round(DEFS[unit.kind].cost * T.moveCostShare);
}

export function canMove(units: readonly Unit[], unit: Unit, floor: number, col: number): PlaceCheck {
  if (unit.kind === 'elevator' || unit.kind === 'floor') return { ok: false, reason: 'That stays where it is.' };
  if (unit.floor === floor && unit.col === col) return { ok: false, reason: 'It is already here.' };
  return canPlace(units, unit.kind, floor, col, unit.id);
}

export function move(state: GameState, id: number, floor: number, col: number): ActionResult {
  const tower = towerOf(state);
  const unit = tower.units.find((u) => u.id === id);
  if (!unit) return { ok: false, reason: 'It is already gone.' };
  const check = canMove(tower.units, unit, floor, col);
  if (!check.ok) return check;
  const cost = moveCost(unit);
  if (state.cash < cost) return { ok: false, reason: 'Not enough cash yet.' };
  state.cash -= cost;
  unit.floor = floor;
  unit.col = col;
  afterLayoutChange(state);
  return { ok: true, unit };
}

/** Cash back for taking a car out of the shaft. */
export function carRefund(): number {
  return Math.round(T.carCost * T.demolishRefund);
}

/** Puts another car in the elevator shaft, so more rooms can be served without queues. */
export function addCar(state: GameState): ActionResult {
  const tower = towerOf(state);
  if (!hasFeature(state, 'cars')) return { ok: false, reason: 'Not available yet.' };
  const max = liftOf(state).maxCars;
  if (tower.cars >= max) return { ok: false, reason: `This elevator holds ${max} cars.` };
  if (state.cash < T.carCost) return { ok: false, reason: 'Not enough cash yet.' };
  state.cash -= T.carCost;
  tower.cars += 1;
  checkOnboarding(state);
  return { ok: true };
}

export function removeCar(state: GameState): ActionResult {
  const tower = towerOf(state);
  if (tower.cars <= 1) return { ok: false, reason: 'The shaft needs one car.' };
  tower.cars -= 1;
  const refund = carRefund();
  state.cash += refund;
  return { ok: true, refund };
}

/** Swaps the elevator for the next kind up. The cars already bought stay. */
export function upgradeLift(state: GameState): ActionResult {
  const tower = towerOf(state);
  const next = ELEVATORS[tower.lift + 1];
  if (!next) return { ok: false, reason: 'The best elevator there is.' };
  if (!hasFeature(state, 'express')) return { ok: false, reason: 'Not available yet.' };
  if (state.cash < next.price) return { ok: false, reason: 'Not enough cash yet.' };
  state.cash -= next.price;
  tower.lift += 1;
  afterLayoutChange(state);
  return { ok: true };
}

/** Takes back an upgrade just made, for the full price. Only offered for a few seconds. */
export function undoLift(state: GameState): ActionResult {
  const tower = towerOf(state);
  if (tower.lift <= 0) return { ok: false };
  const refund = ELEVATORS[tower.lift].price;
  tower.lift -= 1;
  // A car that only the bigger elevator had room for goes back too.
  while (tower.cars > liftOf(state).maxCars) {
    tower.cars -= 1;
    state.cash += T.carCost;
  }
  state.cash += refund;
  afterLayoutChange(state);
  return { ok: true, refund };
}

/** Gives the lobby its high ceiling. The tower above moves up; nothing in it changes place. */
export function raiseLobby(state: GameState): ActionResult {
  const lobby = towerOf(state).units.filter((u) => u.kind === 'lobby');
  if (isGrand(lobby)) return { ok: false, reason: 'The ceiling is already up.' };
  if (!hasFeature(state, 'grandLobby')) return { ok: false, reason: 'Not available yet.' };
  if (state.cash < T.grandLobbyCost) return { ok: false, reason: 'Not enough cash yet.' };
  state.cash -= T.grandLobbyCost;
  for (const u of lobby) u.grand = true;
  return { ok: true };
}

/** Takes the high ceiling back, for the full price. Only offered for a few seconds. */
export function undoLobby(state: GameState): ActionResult {
  const lobby = towerOf(state).units.filter((u) => u.kind === 'lobby');
  if (!isGrand(lobby)) return { ok: false };
  for (const u of lobby) delete u.grand;
  state.cash += T.grandLobbyCost;
  return { ok: true, refund: T.grandLobbyCost };
}

/** The city's thank-you for a check-off on the weekly card. */
export function weeklyGift(state: GameState): number {
  state.cash += T.weeklyGift;
  return T.weeklyGift;
}

export function setRent(state: GameState, id: number, level: RentLevel): void {
  const unit = towerOf(state).units.find((u) => u.id === id);
  if (unit && needsTenant(unit.kind)) unit.rent = level;
}

function fillChance(target: number): number {
  for (const band of T.fillChance) if (target >= band.min) return band.chance;
  return 0;
}

function moveIn(state: GameState, unit: Unit, target: number): void {
  const name = DEFS[unit.kind].role === 'home' ? `The ${pick(state, FAMILIES)} family` : pick(state, FIRMS);
  unit.tenant = { name, sinceDay: dayOf(state.minute) };
  unit.mood = target;
  unit.noticeDays = 0;
  let deposit = 0;
  if (!unit.depositPaid) {
    deposit = depositFor(unit.kind);
    unit.depositPaid = true;
    state.cash += deposit;
    state.today.income += deposit;
  }
  state.moveIns += 1;
  state.events.push({ type: 'movein', unitId: unit.id, name, deposit });
}

function midnight(state: GameState): void {
  for (const u of towerOf(state).units) {
    if (!u.tenant) continue;
    if (u.mood >= T.noticeBelow) {
      if (u.noticeDays > 0) state.events.push({ type: 'stayed', unitId: u.id, name: u.tenant.name });
      u.noticeDays = 0;
    } else if (u.noticeDays === 0) {
      u.noticeDays = T.noticeDays;
      state.events.push({ type: 'notice', unitId: u.id, name: u.tenant.name });
    } else {
      u.noticeDays -= 1;
      if (u.noticeDays === 0) {
        state.events.push({ type: 'moveout', unitId: u.id, name: u.tenant.name });
        u.tenant = null;
      }
    }
  }
  const day = dayOf(state.minute) - 1;
  state.lastDay = { day, income: Math.round(state.today.income), upkeep: Math.round(state.today.upkeep) };
  state.events.push({ type: 'dayEnd', ...state.lastDay });
  if (state.lastDay.upkeep > state.lastDay.income && !state.lossWarned) {
    state.lossWarned = true;
    state.events.push({ type: 'loss' });
  }
  state.week = [...(state.week ?? []), state.lastDay.income].slice(-7);
  state.today = { income: 0, upkeep: 0 };
}

/** Runs once each time the clock reaches a new hour. */
function onHour(state: GameState): void {
  const units = towerOf(state).units;
  const hour = hourOf(state.minute);
  const before = state.events.length;
  const ended = (hour + 23) % 24;

  // Money for the hour that just ended.
  let income = 0;
  let upkeep = 0;
  const charged = upkeepOn(state);
  for (const u of units) {
    income += hourlyIncome(u, ended);
    upkeep += runningCost(u, charged) / 24;
  }
  upkeep += ((towerOf(state).cars - 1) * T.carUpkeep) / 24;
  state.cash += income - upkeep;
  state.today.income += income;
  state.today.upkeep += upkeep;

  // Moods drift toward what the layout deserves; empty units fill if the spot suits someone.
  const reports = allReports(units, rideFor(state));
  for (const u of units) {
    const target = reports.get(u.id)?.total;
    if (target === undefined) continue;
    if (needsTenant(u.kind) && !u.tenant) {
      u.mood = target;
      const sure = state.moveIns < T.guaranteedMoveIns;
      if (sure || rand(state) < fillChance(target)) moveIn(state, u, target);
      continue;
    }
    const diff = target - u.mood;
    u.mood = Math.abs(diff) < 0.5 ? target : u.mood + diff * T.moodDrift;
  }

  if (hour === 0) midnight(state);
  state.events.push(...moments(state, state.events.slice(before), income));

  if (state.cash < cheapestCost(state)) state.lowCashSince ??= state.minute;
  else state.lowCashSince = null;
  checkOnboarding(state);
}

/** Moves the clock forward by some game minutes, running everything that falls due. */
export function advance(state: GameState, minutes: number): void {
  let left = minutes;
  while (left > 0) {
    const nextHour = (Math.floor(state.minute / MIN_PER_HOUR + 1e-9) + 1) * MIN_PER_HOUR;
    const step = Math.min(left, nextHour - state.minute);
    state.minute += step;
    left -= step;
    if (nextHour - state.minute < 1e-6) {
      state.minute = nextHour;
      onHour(state);
    }
  }
}
