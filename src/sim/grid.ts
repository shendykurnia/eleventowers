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

/**
 * The solid part of a storey: from its outermost room in to the core in the middle.
 * Empty cells inside it are hallway. Null when nothing is built on that floor.
 */
export function floorSpan(units: readonly Unit[], floor: number): { left: number; right: number } | null {
  let left = Infinity;
  let right = -Infinity;
  for (const u of units) {
    if (u.floor !== floor) continue;
    if (u.col < left) left = u.col;
    if (rightOf(u) > right) right = rightOf(u);
  }
  if (left === Infinity) return null;
  return { left: Math.min(left, SHAFT_COL), right: Math.max(right, SHAFT_COL + 1) };
}

/** Is there floor to stand on here: a room or a hallway? */
export function isFloor(units: readonly Unit[], floor: number, col: number): boolean {
  const span = floorSpan(units, floor);
  return !!span && col >= span.left && col < span.right;
}

/** The rooms with no floor under some part of them. */
export function hanging(units: readonly Unit[]): Unit[] {
  return units.filter((u) => {
    if (u.floor <= LOBBY_FLOOR || u.kind === 'elevator') return false;
    const span = floorSpan(units, u.floor - 1);
    return !span || u.col < span.left || rightOf(u) > span.right;
  });
}

/** Does every room have floor under all of it? Used to refuse changes that would leave something hanging. */
export function allStand(units: readonly Unit[]): boolean {
  return hanging(units).length === 0;
}

/**
 * Refuses a change that would leave rooms in the air, and says which ones. A floor only
 * reaches as far as its outermost room, so taking that room away takes the hallway with it.
 */
export function leftHanging(after: readonly Unit[]): PlaceCheck | null {
  const left = hanging(after).sort((a, b) => a.floor - b.floor);
  if (left.length === 0) return null;
  // Only the lowest storey is named: what is above it follows once that is dealt with.
  const first = left.filter((u) => u.floor === left[0].floor);
  const what = first.length === 1 ? `The ${DEFS[first[0].kind].name.toLowerCase()}` : `${first.length} rooms`;
  const reason = `${what} on floor ${first[0].floor} would be left hanging. Move ${first.length === 1 ? 'it' : 'them'} first.`;
  return { ok: false, reason, blockers: left.map((u) => u.id) };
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
  if (kind === 'kiosk' && others.some((u) => u.kind === 'kiosk' && u.floor === floor && u.col > SHAFT_COL === col > SHAFT_COL)) {
    return { ok: false, reason: 'One kiosk per side of a floor.' };
  }
  const below = floorSpan(others, floor - 1);
  if (!below || col < below.left || col + def.width > below.right) {
    return { ok: false, reason: 'Needs a floor underneath to stand on.' };
  }
  if (floor >= TUNING.elevatorNeededFrom && !hasElevator(others, floor)) {
    return { ok: false, reason: 'Extend the elevator to this floor first.' };
  }
  return { ok: true };
}

export function canRemove(units: readonly Unit[], unit: Unit): PlaceCheck {
  if (DEFS[unit.kind].role === 'fixed' || unit.floor === LOBBY_FLOOR) return { ok: false, reason: 'The lobby stays.' };
  if (unit.kind === 'elevator') {
    if (hasElevator(units, unit.floor + 1)) return { ok: false, reason: 'Take the elevator down from the top.' };
    if (unit.floor >= TUNING.elevatorNeededFrom && units.some((u) => u.floor === unit.floor && u.id !== unit.id)) {
      return { ok: false, reason: 'Rooms on this floor still need it.' };
    }
  }
  return leftHanging(units.filter((u) => u.id !== unit.id)) ?? { ok: true };
}

/** Floor plus a letter by position, e.g. "10D". */
export function unitLabel(units: readonly Unit[], unit: Unit): string {
  const row = units.filter((u) => u.floor === unit.floor && u.kind !== 'elevator').sort((a, b) => a.col - b.col);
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
