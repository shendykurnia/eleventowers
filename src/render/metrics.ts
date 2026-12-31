// Sizes shared by everything that draws the tower, in world pixels.

import { COLS, SHAFT_COL } from '../sim/grid';

export const CELL_W = 30;
export const FLOOR_H = 36;
export const TOWER_W = COLS * CELL_W;
/** The middle of the elevator shaft. */
export const CORE_X = SHAFT_COL * CELL_W + CELL_W / 2 - 1;

export function unitX(col: number): number {
  return col * CELL_W;
}

/** How much taller than a normal storey the lobby is. Everything above it moves up by this much. */
let lobbyRise = 0;

export function setLobbyRise(px: number): void {
  lobbyRise = px;
}

export function getLobbyRise(): number {
  return lobbyRise;
}

/** The top edge of a floor. Floor 1 sits on the ground at y = 0. */
export function floorY(floor: number): number {
  return -floor * FLOOR_H - lobbyRise;
}

/** How tall a floor is. Only the lobby ever differs. */
export function floorH(floor: number): number {
  return floor === 1 ? FLOOR_H + lobbyRise : FLOOR_H;
}

/** The ground under someone's feet. Between floors (on the stairs, in the elevator) it is part way. */
export function feetY(floor: number): number {
  const climbed = Math.max(0, floor - 1);
  return -climbed * FLOOR_H - Math.min(1, climbed) * lobbyRise;
}

/** Which floor a height above the ground belongs to. */
export function floorAt(y: number): number {
  const up = -y;
  if (up >= 0 && up < FLOOR_H + lobbyRise) return 1;
  return Math.floor((up < 0 ? up : up - lobbyRise) / FLOOR_H) + 1;
}
