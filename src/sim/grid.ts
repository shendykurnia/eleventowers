// Where units can go. The tower is a grid COLS wide; floor 1 is the lobby. Every storey above
// it is built first, empty and full width, and rooms then go anywhere on it. Nothing holds
// anything else up, so any room can go at any time.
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

/** The room, elevator or lobby at a cell. The floor itself does not count. */
export function unitAt(units: readonly Unit[], floor: number, col: number): Unit | undefined {
  return units.find((u) => u.floor === floor && u.kind !== 'floor' && col >= u.col && col < rightOf(u));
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

/** The highest storey that has been built. Rooms can go up to here. */
export function builtFloors(units: readonly Unit[]): number {
  let top = LOBBY_FLOOR;
  for (const u of units) if (u.kind === 'floor' && u.floor > top) top = u.floor;
  return top;
}

/** The storey itself, as something to tap or take down. */
export function slabAt(units: readonly Unit[], floor: number): Unit | undefined {
  return units.find((u) => u.kind === 'floor' && u.floor === floor);
}

/** Is this something people live, work or spend time in, rather than part of the building? */
export function isRoom(u: Pick<Unit, 'kind'>): boolean {
  return u.kind !== 'floor' && u.kind !== 'elevator' && u.kind !== 'lobby';
}

export function hasRooms(units: readonly Unit[], floor: number): boolean {
  return units.some((u) => u.floor === floor && isRoom(u));
}

/** The highest floor with a room on it. */
export function topRoom(units: readonly Unit[]): number {
  let top = LOBBY_FLOOR;
  for (const u of units) if (isRoom(u) && u.floor > top) top = u.floor;
  return top;
}

/** The lowest floor below the highest room that has no room of its own, or null. */
export function emptyBelowTop(units: readonly Unit[]): number | null {
  for (let f = LOBBY_FLOOR + 1; f < topRoom(units); f++) if (!hasRooms(units, f)) return f;
  return null;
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

  const built = builtFloors(others);
  if (kind === 'floor') {
    if (floor === built + 1) return { ok: true };
    return { ok: false, reason: floor <= built ? 'That floor is already there.' : 'Add floors one at a time.' };
  }
  if (floor > built) return { ok: false, reason: 'Add a floor first.' };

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
  if (kind === 'kiosk' && others.some((u) => u.kind === 'kiosk' && u.floor === floor && u.col > SHAFT_COL === col > SHAFT_COL)) {
    return { ok: false, reason: 'One kiosk per side of a floor.' };
  }
  if (kind === 'grocery' && others.some((u) => u.kind === 'grocery')) return { ok: false, reason: 'One grocery per tower.' };
  if (kind === 'penthouse' && floor < built) return { ok: false, reason: 'Only on the top floor.' };
  if (floor >= TUNING.elevatorNeededFrom && !hasElevator(others, floor)) {
    return { ok: false, reason: 'Extend the elevator to this floor first.' };
  }
  return { ok: true };
}

/** Any room can go, whenever. Only the elevator and the floors themselves come down from the top. */
export function canRemove(units: readonly Unit[], unit: Unit, undo = false): PlaceCheck {
  if (DEFS[unit.kind].role === 'fixed' || unit.floor === LOBBY_FLOOR) return { ok: false, reason: 'The lobby stays.' };
  if (unit.kind === 'elevator') {
    if (hasElevator(units, unit.floor + 1)) return { ok: false, reason: 'Take the elevator down from the top.' };
    if (unit.floor >= TUNING.elevatorNeededFrom && units.some((u) => u.floor === unit.floor && isRoom(u))) {
      return { ok: false, reason: 'Rooms on this floor still need it.' };
    }
  }
  if (unit.kind === 'floor') {
    if (hasRooms(units, unit.floor)) return { ok: false, reason: 'Clear the rooms on it first.' };
    if (unit.floor < builtFloors(units)) return { ok: false, reason: 'Floors come down from the top.' };
    if (unit.floor === LOBBY_FLOOR + 1 && !undo) return { ok: false, reason: 'The first floor stays.' };
  }
  return { ok: true };
}

/** Floor plus a letter by position, e.g. "10D". */
export function unitLabel(units: readonly Unit[], unit: Unit): string {
  const row = units.filter((u) => u.floor === unit.floor && isRoom(u)).sort((a, b) => a.col - b.col);
  const i = Math.max(0, row.findIndex((u) => u.id === unit.id));
  return `${unit.floor}${String.fromCharCode(65 + i)}`;
}

/** The cells of one wing of a floor, from the window inwards. */
function wingCols(right: boolean): number[] {
  const cols: number[] = [];
  if (right) for (let c = COLS - 1; c > SHAFT_COL; c--) cols.push(c);
  else for (let c = 0; c < SHAFT_COL; c++) cols.push(c);
  return cols;
}

/**
 * Single cells left over beside a room, with a room or a wall on both sides: too small
 * for anything but a one-cell unit. Lowest floor first.
 */
export function spareCells(units: readonly Unit[]): { floor: number; col: number }[] {
  const found: { floor: number; col: number }[] = [];
  const top = units.reduce((t, u) => Math.max(t, u.floor), LOBBY_FLOOR);
  for (let floor = LOBBY_FLOOR + 1; floor <= top; floor++) {
    for (const right of [false, true]) {
      const cols = wingCols(right);
      const taken = cols.map((c) => !!unitAt(units, floor, c));
      if (!taken.some(Boolean)) continue;
      cols.forEach((col, i) => {
        if (!taken[i] && (i === 0 || taken[i - 1]) && (i === cols.length - 1 || taken[i + 1])) found.push({ floor, col });
      });
    }
  }
  return found;
}

/** A sensible first place to put a unit: low floors first, each wing filled from its window inwards. */
export function suggestSpot(units: readonly Unit[], kind: UnitKind): { floor: number; col: number } | null {
  if (kind === 'elevator') {
    const floor = elevatorTop(units) + 1;
    return canPlace(units, kind, floor, SHAFT_COL).ok ? { floor, col: SHAFT_COL } : null;
  }
  const w = DEFS[kind].width;
  if (w === 1) {
    // One-cell units are for the cell nothing else fits.
    const spare = spareCells(units).find((s) => canPlace(units, kind, s.floor, s.col).ok);
    if (spare) return spare;
  } else {
    for (let floor = LOBBY_FLOOR + 1; floor <= MAX_FLOORS; floor++) {
      // Next to what is already on the wing, so no hole is left between rooms.
      const spots: { col: number; left: number }[] = [];
      for (const right of [false, true]) {
        const cols = wingCols(right);
        const start = cols.findIndex((c) => !unitAt(units, floor, c));
        if (start < 0 || start + w > cols.length) continue;
        const col = right ? cols[start] - w + 1 : cols[start];
        if (canPlace(units, kind, floor, col).ok) spots.push({ col, left: cols.length - start - w });
      }
      // A wing it fills exactly comes first, then the emptier wing.
      spots.sort((a, b) => Number(b.left === 0) - Number(a.left === 0) || b.left - a.left);
      if (spots.length) return { floor, col: spots[0].col };
    }
  }
  const cols = [0, COLS - w, SHAFT_COL - w, SHAFT_COL + 1, 1, COLS - w - 1, 2, COLS - w - 2, 3, COLS - w - 3];
  for (let floor = LOBBY_FLOOR + 1; floor <= MAX_FLOORS; floor++) {
    for (const col of cols) {
      if (canPlace(units, kind, floor, col).ok) return { floor, col };
    }
  }
  return null;
}
