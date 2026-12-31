// Read-only questions about the game state, shared by the rules, onboarding and UI.

import { inWindow } from './clock';
import { DEFS, ELEVATORS, RENT, TUNING as T, type LiftDef } from './defs';
import { isRoom } from './grid';
import { longWaits, type Ride } from './mood';
import type { GameState, Tower, Unit, UnitDef, UnitKind } from './types';

export function towerOf(state: GameState): Tower {
  return state.towers[0];
}

export function unitsOf(state: GameState): Unit[] {
  return state.towers[0].units;
}

export function findUnit(state: GameState, id: number | null): Unit | undefined {
  return id === null ? undefined : unitsOf(state).find((u) => u.id === id);
}

/**
 * Access being lost to elevator queues right now, or in an imagined layout. It stays at
 * zero until extra cars can be bought, so the player never meets a problem before its fix.
 */
export function waitsFor(state: GameState, units: readonly Unit[] = unitsOf(state)): number {
  return 'cars' in state.unlocked ? longWaits(units, towerOf(state).cars, liftOf(state).perCar) : 0;
}

/** The kind of elevator the tower has. */
export function liftOf(state: GameState): LiftDef {
  return ELEVATORS[towerOf(state).lift] ?? ELEVATORS[0];
}

/** What the elevator is doing to Access right now, or in an imagined layout. */
export function rideFor(state: GameState, units: readonly Unit[] = unitsOf(state)): Ride {
  return { waits: waitsFor(state, units), perFloor: liftOf(state).perFloor };
}

/** Rooms the cars in the shaft can serve without queues. */
export function liftCapacity(state: GameState): number {
  return liftOf(state).perCar * towerOf(state).cars;
}

/** Do earning rooms cost money to run yet? Small towers never pay. */
export function upkeepOn(state: GameState): boolean {
  return 'upkeep' in state.unlocked;
}

/**
 * What a unit costs to run for a day. Rooms that earn only cost once the tower is big, and
 * an empty home or office costs nothing, so a room in use never costs more than it brings in.
 */
export function runningCost(u: Unit, charged: boolean): number {
  const def = DEFS[u.kind];
  if (u.floor <= 1 || def.upkeep === 0) return 0;
  if (def.income === 0) return def.upkeep;
  if (!charged) return 0;
  return needsTenant(u.kind) && !u.tenant ? 0 : def.upkeep;
}

export function needsTenant(kind: UnitKind): boolean {
  const role = DEFS[kind].role;
  return role === 'home' || role === 'work';
}

export function builtCount(state: GameState, kind: UnitKind): number {
  return unitsOf(state).filter((u) => u.kind === kind).length;
}

export function occupiedCount(state: GameState, kind: UnitKind): number {
  return unitsOf(state).filter((u) => u.kind === kind && u.tenant).length;
}

/** Has the lobby been given its high ceiling? */
export function isGrand(units: readonly Unit[]): boolean {
  return units.some((u) => u.kind === 'lobby' && u.grand);
}

/** Homes and offices with someone in them. */
export function tenantCount(state: GameState): number {
  return unitsOf(state).filter((u) => u.tenant).length;
}

/** Everything the player has built, not counting floors, the lobby or the elevator. */
export function roomCount(state: GameState): number {
  return unitsOf(state).filter((u) => isRoom(u)).length;
}

export function incomeMultiplier(mood: number): number {
  return Math.max(T.incomeMin, Math.min(T.incomeMax, mood / 50));
}

/** What a unit earns over a full day at its current mood. */
export function dailyIncome(u: Unit): number {
  const def = DEFS[u.kind];
  if (def.income === 0) return 0;
  if (needsTenant(u.kind)) return u.tenant ? def.income * incomeMultiplier(u.mood) * RENT[u.rent].income : 0;
  return def.income * incomeMultiplier(u.mood);
}

export function openHours(def: UnitDef): number {
  return def.open.length ? def.open.reduce((a, w) => a + (w.to - w.from), 0) : 24;
}

export function isOpen(def: UnitDef, hour: number): boolean {
  return def.open.length === 0 || def.open.some((w) => inWindow(hour, w));
}

/** What a unit earns during one given hour of the day. */
export function hourlyIncome(u: Unit, hour: number): number {
  const def = DEFS[u.kind];
  if (!isOpen(def, hour)) return 0;
  return dailyIncome(u) / openHours(def);
}
