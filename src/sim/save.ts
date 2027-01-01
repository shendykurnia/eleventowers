// Saving is local first: the whole game lives in one JSON string on the device.

import { MIN_PER_DAY } from './clock';
import { SAVE_VERSION } from './game';
import { LOBBY_FLOOR, topFloor } from './grid';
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
    // Whoever comes back gets a quiet day first.
    if (data.nextTrouble !== undefined) data.nextTrouble = Math.max(data.nextTrouble, data.minute + MIN_PER_DAY);
    // Saves from before extra elevator cars and elevator upgrades existed.
    for (const tower of data.towers) {
      tower.cars ??= 1;
      tower.lift ??= 0;
      // And from before floors were built on their own: every storey in use becomes one.
      const top = topFloor(tower.units);
      if (top > LOBBY_FLOOR && !tower.units.some((u) => u.kind === 'floor')) {
        for (let floor = LOBBY_FLOOR + 1; floor <= top; floor++) {
          tower.units.push({ id: tower.nextId++, kind: 'floor', floor, col: 0, mood: 50, tenant: null, noticeDays: 0, depositPaid: false, rent: 'normal' });
        }
        data.unlocked.firstFloor ??= data.unlocked.start ?? 0;
      }
    }
    return data;
  } catch {
    return null;
  }
}

export function clearSave(store: KeyValueStore): void {
  store.removeItem(KEY);
}
