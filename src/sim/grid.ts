// Where units can go. The tower is a grid COLS wide; floor 1 is the lobby.
// The centre column is kept for the elevator on every floor, which leaves two wings of five cells.

import { DEFS, TUNING } from './defs';
import type { PlaceCheck, Unit, UnitKind } from './types';

export const COLS = 11;
export const MAX_FLOORS = 15;
export const LOBBY_FLOOR = 1;
export const SHAFT_COL = 5;

export function widthOf(u: Pick<Unit, 'kind'>): number {
  return DEFS[u.kind].width;
}

/** One past the unit's last column. */
export function rightOf(u: Pick<Unit, 'kind' | 'col'>): number {
  return u.col + DEFS[u.kind].width;
}

export function unitAt(units: readonly Unit[], floor: number, col: number): Unit | undefined {
  return units.find((u) => u.floor === floor && col >= u.col && col < rightOf(u));
}

/** Columns two spans share. 0 or less means they do not overlap. */
export function overlap(aLeft: number, aRight: number, bLeft: number, bRight: number): number {
  return Math.min(aRight, bRight) - Math.max(aLeft, bLeft);
}

/** Empty cells between two spans on the column axis. 0 when they touch or overlap. */
export function gap(aLeft: number, aRight: number, bLeft: number, bRight: number): number {
  return Math.max(0, Math.max(aLeft, bLeft) - Math.min(aRight, bRight));
}

/** The highest floor that has anything on it. */
export function topFloor(units: readonly Unit[]): number {
  let top = LOBBY_FLOOR;
  for (const u of units) if (u.floor > top) top = u.floor;
  return top;
}

export function hasElevator(units: readonly Unit[], floor: number): boolean {
  return unitAt(units, floor, SHAFT_COL)?.kind === 'elevator';
}

/** The highest floor the elevator reaches. */
export function elevatorTop(units: readonly Unit[]): number {
  let top = LOBBY_FLOOR;
  for (const u of units) if (u.kind === 'elevator' && u.floor > top) top = u.floor;
  return top;
}

/**
 * Can this kind of unit go here? Pass ignoreId when moving a unit, so it does not block itself.
 */
export function canPlace(units: readonly Unit[], kind: UnitKind, floor: number, col: number, ignoreId = -1): PlaceCheck {
  const def = DEFS[kind];
  const others = ignoreId < 0 ? units : units.filter((u) => u.id !== ignoreId);
  if (def.role === 'fixed') return { ok: false, reason: 'That cannot be built.' };
  if (!Number.isInteger(floor) || !Number.isInteger(col)) return { ok: false, reason: 'Pick a spot on the tower.' };
  if (floor <= LOBBY_FLOOR) return { ok: false, reason: 'Build above the lobby.' };
  if (floor > MAX_FLOORS) return { ok: false, reason: `This tower stops at floor ${MAX_FLOORS}.` };
  if (col < 0 || col + def.width > COLS) return { ok: false, reason: 'That would hang off the side.' };

  if (kind === 'elevator') {
    if (col !== SHAFT_COL) return { ok: false, reason: 'The elevator runs up the middle.' };
    if (unitAt(others, floor, col)) return { ok: false, reason: 'The elevator already reaches here.' };
    if (!hasElevator(others, floor - 1)) return { ok: false, reason: 'Extend the elevator one floor at a time.' };
    return { ok: true };
  }

  if (col <= SHAFT_COL && col + def.width > SHAFT_COL) return { ok: false, reason: 'The middle is kept for the elevator.' };
  for (let c = col; c < col + def.width; c++) {
    if (unitAt(others, floor, c)) return { ok: false, reason: 'Something is already there.' };
  }
  for (let c = col; c < col + def.width; c++) {
    if (!unitAt(others, floor - 1, c)) return { ok: false, reason: 'Needs rooms underneath to stand on.' };
  }
  if (floor >= TUNING.elevatorNeededFrom && !hasElevator(others, floor)) {
    return { ok: false, reason: 'Extend the elevator to this floor first.' };
  }
  return { ok: true };
}

export function canRemove(units: readonly Unit[], unit: Unit): PlaceCheck {
  if (DEFS[unit.kind].role === 'fixed' || unit.floor === LOBBY_FLOOR) return { ok: false, reason: 'The lobby stays.' };
  const left = unit.col;
  const right = rightOf(unit);
  const resting = units.some((u) => u.floor === unit.floor + 1 && overlap(left, right, u.col, rightOf(u)) > 0);
  if (resting) return { ok: false, reason: 'Clear what is above it first.' };
  if (unit.kind === 'elevator' && unit.floor >= TUNING.elevatorNeededFrom) {
    if (units.some((u) => u.floor === unit.floor && u.id !== unit.id)) {
      return { ok: false, reason: 'Rooms on this floor still need it.' };
    }
  }
  return { ok: true };
}

/** Floor plus a letter by position, e.g. "10D". */
export function unitLabel(units: readonly Unit[], unit: Unit): string {
  const row = units.filter((u) => u.floor === unit.floor && u.kind !== 'elevator').sort((a, b) => a.col - b.col);
  const i = Math.max(0, row.findIndex((u) => u.id === unit.id));
  return `${unit.floor}${String.fromCharCode(65 + i)}`;
}

/** A sensible first place to put a unit: low floors first, window side before the middle. */
export function suggestSpot(units: readonly Unit[], kind: UnitKind): { floor: number; col: number } | null {
  if (kind === 'elevator') {
    const floor = elevatorTop(units) + 1;
    return canPlace(units, kind, floor, SHAFT_COL).ok ? { floor, col: SHAFT_COL } : null;
  }
  const w = DEFS[kind].width;
  const cols = [0, COLS - w, SHAFT_COL - w, SHAFT_COL + 1, 1, COLS - w - 1, 2, COLS - w - 2, 3, COLS - w - 3];
  for (let floor = LOBBY_FLOOR + 1; floor <= MAX_FLOORS; floor++) {
    for (const col of cols) {
      if (canPlace(units, kind, floor, col).ok) return { floor, col };
    }
  }
  return null;
}
