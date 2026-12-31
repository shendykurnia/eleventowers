// The game loop and the player's actions. Pure state changes: no drawing, no timers.

import { moments } from './album';
import { dayOf, hourOf, MIN_PER_HOUR } from './clock';
import { DEFS, ELEVATORS, TUNING as T } from './defs';
import { canPlace, canRemove, leftHanging, LOBBY_FLOOR, SHAFT_COL } from './grid';
import { allReports, moodReport } from './mood';
import { checkOnboarding, cheapestCost, hasFeature, kindUnlocked } from './onboarding';
import { hourlyIncome, liftOf, needsTenant, rideFor, runningCost, towerOf, upkeepOn } from './queries';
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
  if (!tower.toppedOut && tower.units.some((u) => u.floor >= T.topOutFloor && u.kind !== 'elevator')) {
    tower.toppedOut = true;
    state.events.push({ type: 'toppedOut' });
  }
  checkOnboarding(state);
}

export function place(state: GameState, kind: UnitKind, floor: number, col: number): ActionResult {
  if (!kindUnlocked(state, kind)) return { ok: false, reason: 'Not available yet.' };
  const tower = towerOf(state);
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

/** Cash back for removing a unit. An undo right after building returns what was spent. */
export function refundFor(unit: Unit, undo = false): number {
  const cost = DEFS[unit.kind].cost;
  if (undo) return cost - (unit.depositPaid ? depositFor(unit.kind) : 0);
  return Math.round(cost * T.demolishRefund);
}

export function demolish(state: GameState, id: number, undo = false): ActionResult {
  const tower = towerOf(state);
  const unit = tower.units.find((u) => u.id === id);
  if (!unit) return { ok: false, reason: 'It is already gone.' };
  const check = canRemove(tower.units, unit);
  if (!check.ok) return check;
  const refund = refundFor(unit, undo);
  state.cash += refund;
  tower.units = tower.units.filter((u) => u.id !== id);
  afterLayoutChange(state);
  return { ok: true, refund };
}

export function moveCost(unit: Unit): number {
  return Math.round(DEFS[unit.kind].cost * T.moveCostShare);
}

export function canMove(units: readonly Unit[], unit: Unit, floor: number, col: number): PlaceCheck {
  if (unit.kind === 'elevator') return { ok: false, reason: 'Elevators stay where they are.' };
  if (unit.floor === floor && unit.col === col) return { ok: false, reason: 'It is already here.' };
  const fits = canPlace(units, unit.kind, floor, col, unit.id);
  if (!fits.ok) return fits;
  // Nothing may be left hanging where it used to be.
  const after = units.map((u) => (u.id === unit.id ? { ...u, floor, col } : u));
  return leftHanging(after) ?? { ok: true };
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
