// The game loop and the player's actions. Pure state changes: no drawing, no timers.

import { moments } from './album';
import { dayOf, hourOf, MIN_PER_DAY, MIN_PER_HOUR } from './clock';
import { DEFS, ELEVATORS, TUNING as T } from './defs';
import { builtFloors, canPlace, canRemove, emptyBelowTop, LOBBY_FLOOR, MAX_FLOORS, SHAFT_COL, topRoom } from './grid';
import { allReports, moodReport } from './mood';
import { checkOnboarding, cheapestCost, hasFeature, kindUnlocked } from './onboarding';
import {
  adCost, canAdvertise, fullIncome, hourlyIncome, isGrand, isOpen, liftOf, needsTenant, openHours, rideFor, roomTaken, runningCost, tenantCount, towerOf, unwanted, upkeepOn,
} from './queries';
import { pick, rand } from './rng';
import type { GameState, MoodReport, PlaceCheck, RentLevel, Tower, Trouble, Unit, UnitKind } from './types';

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
  judgeEmpty(state);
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

const LEVELS: RentLevel[] = ['low', 'normal', 'high'];

/** Can this rent be set? Somebody who was just helped cannot pay more again for a while. */
export function canSetRent(state: GameState, unit: Unit, level: RentLevel): boolean {
  if (!needsTenant(unit.kind)) return false;
  return LEVELS.indexOf(level) <= LEVELS.indexOf(unit.rent) || (unit.trouble?.kind !== 'late' && (unit.rentCapUntil ?? 0) <= state.minute);
}

/** Sets a rent. Lowering it for someone who cannot pay settles the matter: they pay again from now on. */
export function setRent(state: GameState, id: number, level: RentLevel): boolean {
  const unit = towerOf(state).units.find((u) => u.id === id);
  if (!unit || !canSetRent(state, unit, level)) return false;
  const lower = LEVELS.indexOf(level) < LEVELS.indexOf(unit.rent);
  unit.rent = level;
  judgeEmpty(state);
  if (lower && unit.trouble?.kind === 'late') {
    delete unit.trouble;
    unit.rentCapUntil = state.minute + T.rentCapDays * MIN_PER_DAY;
  }
  return true;
}

/** Ends things early with someone who cannot pay. */
export function letGo(state: GameState, id: number): boolean {
  const unit = towerOf(state).units.find((u) => u.id === id);
  if (!unit?.tenant || unit.trouble?.kind !== 'late') return false;
  state.events.push({ type: 'moveout', unitId: unit.id, name: unit.tenant.name });
  vacate(state, unit);
  judgeEmpty(state);
  return true;
}

/** Pays for an ad, so an emptied room finds someone in hours instead of days. */
export function advertise(state: GameState, id: number): ActionResult {
  const unit = towerOf(state).units.find((u) => u.id === id);
  if (!unit || !canAdvertise(state, unit)) return { ok: false, reason: 'No need for an ad.' };
  if (unwanted(unit)) return { ok: false, reason: 'Nobody wants it here yet.' };
  const cost = adCost(unit);
  if (state.cash < cost) return { ok: false, reason: 'Not enough cash yet.' };
  state.cash -= cost;
  unit.advert = true;
  unit.vacantUntil = state.minute + Math.ceil((0.4 + 0.6 * rand(state)) * T.adHours) * MIN_PER_HOUR;
  return { ok: true, unit };
}

/** Empties a home or office. Once the tower is big, word takes days to get round that it is free. */
function vacate(state: GameState, unit: Unit): void {
  unit.tenant = null;
  unit.noticeDays = 0;
  delete unit.trouble;
  delete unit.rentCapUntil;
  delete unit.advert;
  if (hasFeature(state, 'vacancy')) unit.vacantUntil = state.minute + T.vacantDays * MIN_PER_DAY;
}

/** Nobody is in an empty or shut room to get used to a change, so its score is simply what the spot deserves now. */
function judgeEmpty(state: GameState): void {
  const units = towerOf(state).units;
  const empty = units.filter((u) => u.closed || (needsTenant(u.kind) && !u.tenant));
  if (!empty.length) return;
  const reports = allReports(units, rideFor(state));
  for (const u of empty) u.mood = reports.get(u.id)?.total ?? u.mood;
}

function fillChance(target: number): number {
  for (const band of T.fillChance) if (target >= band.min) return band.chance;
  return 0;
}

function takeDeposit(state: GameState, unit: Unit): number {
  if (unit.depositPaid) return 0;
  const deposit = depositFor(unit.kind);
  unit.depositPaid = true;
  state.cash += deposit;
  state.today.income += deposit;
  return deposit;
}

function moveIn(state: GameState, unit: Unit, target: number): void {
  const name = DEFS[unit.kind].role === 'home' ? `The ${pick(state, FAMILIES)} family` : pick(state, FIRMS);
  unit.tenant = { name, sinceDay: dayOf(state.minute) };
  unit.mood = target;
  unit.noticeDays = 0;
  delete unit.vacantUntil;
  delete unit.advert;
  const deposit = takeDeposit(state, unit);
  state.moveIns += 1;
  state.events.push({ type: 'movein', unitId: unit.id, name, deposit });
}

function earn(state: GameState, amount: number): void {
  state.cash += amount;
  state.today.income += amount;
}

/** One more night of somebody's bad luck. On the last one it is settled. */
function troubleNight(state: GameState, u: Unit, trouble: Trouble): void {
  trouble.days -= 1;
  if (trouble.days > 0) return;
  const name = u.tenant!.name;
  const tell = (what: 'paid' | 'broke' | 'outgrew', amount: number) => state.events.push({ type: 'trouble', unitId: u.id, name, what, amount });
  if (trouble.kind === 'grow') {
    const thanks = Math.round(DEFS[u.kind].cost * T.outgrewShare);
    earn(state, thanks);
    vacate(state, u);
    tell('outgrew', thanks);
  } else if (rand(state) < T.catchUp) {
    const owed = Math.round(trouble.owed);
    earn(state, owed);
    delete u.trouble;
    tell('paid', owed);
  } else {
    vacate(state, u);
    tell('broke', 0);
  }
}

/** Shops follow the same rule as tenants: three nights below the line, and the shutters come down. */
function shopNight(state: GameState, u: Unit): void {
  const tell = (what: 'slow' | 'shut' | 'saved') => state.events.push({ type: 'shop', unitId: u.id, what });
  if (u.mood >= T.noticeBelow) {
    if (u.noticeDays > 0) tell('saved');
    u.noticeDays = 0;
  } else if (u.noticeDays === 0) {
    u.noticeDays = T.noticeDays;
    tell('slow');
  } else {
    if (u.noticeDays > 1) {
      u.noticeDays -= 1;
      return;
    }
    // A rival may have shut this very night. If that is all it took, this one holds on.
    const units = towerOf(state).units;
    if (allReports(units, rideFor(state)).get(u.id)!.total >= T.noticeBelow) return;
    u.noticeDays = 0;
    u.closed = true;
    delete u.advert;
    u.vacantUntil = state.minute + T.vacantDays * MIN_PER_DAY;
    tell('shut');
  }
}

/** Now and then, in a big tower, somebody has bad luck. Never two at once, and never the same tenant twice running. */
function stirTrouble(state: GameState): void {
  const units = towerOf(state).units;
  const count = tenantCount(state);
  if (!hasFeature(state, 'lateRent') || count < T.troubleFrom || units.some((u) => u.trouble)) return;
  if (state.minute < (state.nextTrouble ?? 0)) return;
  const day = dayOf(state.minute);
  const settled = units.filter((u) => u.tenant && u.noticeDays === 0 && u.id !== state.lastTrouble?.id);
  // High rent is a gamble, and so is a tenant who is only just content. Happy ones on a fair rent always pay.
  const late = settled.filter((u) => day - u.tenant!.sinceDay >= 3 && (u.rent === 'high' || (u.rent === 'normal' && u.mood < T.happyAt)));
  const grow = hasFeature(state, 'outgrown')
    ? settled.filter((u) => DEFS[u.kind].role === 'work' && !u.tenant!.grown && u.mood >= T.happyAt && day - u.tenant!.sinceDay >= T.outgrowAfterDays)
    : [];
  const kinds: Trouble['kind'][] = [];
  if (late.length) kinds.push('late');
  if (grow.length) kinds.push('grow');
  if (!kinds.length) return;
  const kind = kinds.find((k) => k !== state.lastTrouble?.kind) ?? kinds[0];
  const unit = pick(state, kind === 'late' ? late : grow);
  unit.trouble = { kind, days: T.troubleDays, owed: 0 };
  state.lastTrouble = { id: unit.id, kind };
  const gap = (count >= T.troubleBig ? T.troubleGapBig : T.troubleGap) + rand(state);
  state.nextTrouble = state.minute + Math.round(gap * MIN_PER_DAY);
  state.events.push({ type: 'trouble', unitId: unit.id, name: unit.tenant!.name, what: kind, amount: 0 });
}

/** The nearest empty office a growing firm could take as well. */
export function secondOffice(units: readonly Unit[], firm: Unit): Unit | undefined {
  return units
    .filter((u) => u.kind === firm.kind && u.id !== firm.id && !u.tenant)
    .sort((a, b) => Math.abs(a.floor - firm.floor) - Math.abs(b.floor - firm.floor))[0];
}

function growFirms(state: GameState, reports: Map<number, MoodReport>): void {
  const units = towerOf(state).units;
  for (const u of units) {
    if (u.trouble?.kind !== 'grow' || !u.tenant) continue;
    const more = secondOffice(units, u);
    if (!more) continue;
    delete u.trouble;
    u.tenant.grown = true;
    more.tenant = { name: u.tenant.name, sinceDay: dayOf(state.minute), grown: true };
    more.mood = reports.get(more.id)?.total ?? 50;
    more.noticeDays = 0;
    delete more.vacantUntil;
    delete more.advert;
    state.moveIns += 1;
    state.events.push({ type: 'trouble', unitId: more.id, name: u.tenant.name, what: 'grew', amount: takeDeposit(state, more) });
  }
}

function midnight(state: GameState): void {
  const shops = hasFeature(state, 'vacancy');
  for (const u of towerOf(state).units) {
    if (shops && DEFS[u.kind].role === 'business' && !u.closed) shopNight(state, u);
    if (!u.tenant) continue;
    if (u.trouble) {
      troubleNight(state, u, u.trouble);
      continue;
    }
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
        vacate(state, u);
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
    if (u.trouble?.kind === 'late' && isOpen(DEFS[u.kind], ended)) u.trouble.owed += fullIncome(u) / openHours(DEFS[u.kind]);
    upkeep += runningCost(u, charged) / 24;
  }
  upkeep += ((towerOf(state).cars - 1) * T.carUpkeep) / 24;
  state.cash += income - upkeep;
  state.today.income += income;
  state.today.upkeep += upkeep;

  // Moods drift toward what the layout deserves; empty units fill if the spot suits someone.
  let reports = allReports(units, rideFor(state));
  growFirms(state, reports);
  for (const u of units) {
    const target = reports.get(u.id)?.total;
    if (target === undefined) continue;
    // A hotel finds out who is staying each afternoon.
    if (u.kind === 'hotel' && hour === 15) u.guests = Array.from({ length: T.hotelRooms }).filter(() => rand(state) < roomTaken(u.mood)).length;
    if (u.closed) {
      u.mood = target;
      if (target >= T.reopenAt && state.minute >= (u.vacantUntil ?? 0)) {
        delete u.closed;
        delete u.vacantUntil;
        delete u.advert;
        u.noticeDays = 0;
        state.events.push({ type: 'shop', unitId: u.id, what: 'open' });
        // It is a rival again, so the next shut shop is judged with it open.
        reports = allReports(units, rideFor(state));
      }
      continue;
    }
    if (needsTenant(u.kind) && !u.tenant) {
      u.mood = target;
      if (state.minute < (u.vacantUntil ?? 0)) continue;
      // Whoever answered the ad is ready to sign, unless the spot is hopeless.
      const sure = state.moveIns < T.guaranteedMoveIns || (!!u.advert && target >= T.noticeBelow);
      if (sure || rand(state) < fillChance(target)) moveIn(state, u, target);
      continue;
    }
    const diff = target - u.mood;
    u.mood = Math.abs(diff) < 0.5 ? target : u.mood + diff * T.moodDrift;
  }

  if (hour === 0) {
    midnight(state);
    judgeEmpty(state);
  }
  if (hour === 9) stirTrouble(state);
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
