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

/** The top edge of a floor. Floor 1 sits on the ground at y = 0. */
export function floorY(floor: number): number {
  return -floor * FLOOR_H;
}
