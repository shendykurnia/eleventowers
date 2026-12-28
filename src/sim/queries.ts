// Read-only questions about the game state, shared by the rules, onboarding and UI.

import { inWindow } from './clock';
import { DEFS, RENT, TUNING as T } from './defs';
import { longWaits } from './mood';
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
  return 'cars' in state.unlocked ? longWaits(units, towerOf(state).cars) : 0;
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

/** Homes and offices with someone in them. */
export function tenantCount(state: GameState): number {
  return unitsOf(state).filter((u) => u.tenant).length;
}

/** Everything the player has built, not counting the lobby or elevator. */
export function roomCount(state: GameState): number {
  return unitsOf(state).filter((u) => u.kind !== 'lobby' && u.kind !== 'elevator').length;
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
