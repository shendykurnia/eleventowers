// Saving is local first: the whole game lives in one JSON string on the device.

import { SAVE_VERSION } from './game';
import type { GameState } from './types';

const KEY = 'eleventowers.save.v1';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function saveGame(state: GameState, store: KeyValueStore): void {
  store.setItem(KEY, JSON.stringify({ ...state, events: [] }));
}

export function loadGame(store: KeyValueStore): GameState | null {
  try {
    const raw = store.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as GameState;
    if (data.version !== SAVE_VERSION || !Array.isArray(data.towers) || data.towers.length === 0) return null;
    data.events = [];
    // Saves from before extra elevator cars and elevator upgrades existed.
    for (const tower of data.towers) {
      tower.cars ??= 1;
      tower.lift ??= 0;
    }
    return data;
  } catch {
    return null;
  }
}

export function clearSave(store: KeyValueStore): void {
  store.removeItem(KEY);
}
