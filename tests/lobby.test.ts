import { beforeAll, describe, expect, it } from 'vitest';
import { applyAction, chooseAction } from '../src/sim/bot';
import { dayOf, MIN_PER_DAY } from '../src/sim/clock';
import { TUNING } from '../src/sim/defs';
import { advance, createGame, raiseLobby, undoLobby } from '../src/sim/game';
import { factorValue, moodReport } from '../src/sim/mood';
import { checkOnboarding, isUnlocked } from '../src/sim/onboarding';
import { isGrand, unitsOf } from '../src/sim/queries';
import { loadGame, saveGame } from '../src/sim/save';
import type { GameState, Unit, UnitKind } from '../src/sim/types';

const room = (kind: UnitKind, floor: number, col: number): Unit => ({ id: 500 + floor, kind, floor, col, mood: 50, tenant: null, noticeDays: 0, depositPaid: false, rent: 'normal' });

function ready(cash = 300_000): GameState {
  const state = createGame(1);
  state.unlocked.grandLobby = state.minute;
  state.cash = cash;
  return state;
}

describe('the grand lobby', () => {
  it('is bought once, and undo gives back every dollar', () => {
    const state = ready();
    expect(raiseLobby(state).ok).toBe(true);
    expect(isGrand(unitsOf(state))).toBe(true);
    expect(state.cash).toBe(300_000 - TUNING.grandLobbyCost);
    expect(raiseLobby(state).ok).toBe(false);
    expect(undoLobby(state).ok).toBe(true);
    expect(undoLobby(state).ok).toBe(false);
    expect(state.cash).toBe(300_000);
    expect(isGrand(unitsOf(state))).toBe(false);
  });

  it('is refused before it is unlocked or without the cash', () => {
    const early = ready();
    delete early.unlocked.grandLobby;
    expect(raiseLobby(early).ok).toBe(false);
    const poor = ready(TUNING.grandLobbyCost - 1);
    expect(raiseLobby(poor).ok).toBe(false);
    expect(poor.cash).toBe(TUNING.grandLobbyCost - 1);
  });

  it('cheers homes and offices on floors 2 to 4, and nobody else', () => {
    const state = ready();
    const gain = (u: Unit) => {
      const plain = createGame(1);
      return moodReport([...unitsOf(state), u], u)!.total - moodReport([...unitsOf(plain), u], u)!.total;
    };
    raiseLobby(state);
    for (const kind of ['apartment', 'office'] as const) {
      expect([2, 3, 4, 5, 9].map((f) => gain(room(kind, f, 0)))).toEqual([8, 8, 8, 0, 0]);
    }
    expect(gain(room('cafe', 2, 0))).toBe(0);
    const right = room('apartment', 2, 9);
    const report = moodReport([...unitsOf(state), right], right)!;
    expect(factorValue(report, 'nearby')).toBe(8);
    // One line, credited to the wing below it.
    const sources = report.factors.find((f) => f.key === 'nearby')!.sources;
    expect(sources).toHaveLength(1);
    expect(unitsOf(state).find((u) => u.id === sources[0].id)!.col).toBeGreaterThan(5);
  });

  it('survives saving, and a save from before it existed still loads', () => {
    const map = new Map<string, string>();
    const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
    const state = ready();
    saveGame(state, store);
    expect(isGrand(unitsOf(loadGame(store)!))).toBe(false);
    raiseLobby(state);
    saveGame(state, store);
    expect(isGrand(unitsOf(loadGame(store)!))).toBe(true);
  });

  it('waits for the cash, but not forever, and keeps clear of the express elevator', () => {
    const fires = (daysSinceAlbum: number, daysSinceExpress: number | null, cash: number) => {
      const state = createGame(1);
      state.minute = 40 * MIN_PER_DAY;
      state.cash = cash;
      state.unlocked.album = state.minute - daysSinceAlbum * MIN_PER_DAY;
      if (daysSinceExpress !== null) state.unlocked.express = state.minute - daysSinceExpress * MIN_PER_DAY;
      checkOnboarding(state);
      return isUnlocked(state, 'grandLobby');
    };
    expect(fires(3.9, 9, 9e5)).toBe(false);
    expect(fires(4, 9, 9e5)).toBe(true);
    expect(fires(4, 1.9, 9e5)).toBe(false);
    expect(fires(5, 9, 1e5)).toBe(false);
    expect(fires(7, 9, 1e5)).toBe(true);
    expect(fires(7, 0.5, 9e5)).toBe(false);
    expect(fires(7, null, 1e5)).toBe(true);
  });
});

describe('the bot and the grand lobby', () => {
  const runs: { unlock: number; express: number; album: number; bought: number[]; lift: number; photo: number }[] = [];
  beforeAll(() => {
    for (const seed of [3, 17]) {
      const state = createGame(seed);
      const run = { unlock: 0, express: 0, album: 0, bought: [] as number[], lift: 0, photo: 0 };
      while (dayOf(state.minute) < 22) {
        const action = chooseAction(state);
        if (action && applyAction(state, action) && action.type === 'lobby') {
          run.bought.push(dayOf(state.minute));
          run.lift = state.towers[0].lift;
        }
        advance(state, 30);
        for (const e of state.events) if (e.type === 'moment' && e.photo === 'grandOpening') run.photo ||= e.day;
        state.events = [];
      }
      const day = (id: string) => state.unlocked[id] / MIN_PER_DAY + 1;
      Object.assign(run, { unlock: day('grandLobby'), express: day('express'), album: day('album') });
      runs.push(run);
    }
  }, 60_000);

  it('gets it once, after the best elevator, and earns the photo that night', () => {
    for (const run of runs) {
      expect(run.bought, JSON.stringify(runs)).toHaveLength(1);
      expect(run.lift).toBe(2);
      expect(run.photo).toBe(run.bought[0]);
      expect(run.unlock - run.album).toBeGreaterThanOrEqual(4);
      expect(run.unlock - run.express).toBeGreaterThanOrEqual(2);
      expect(run.unlock).toBeLessThan(16);
    }
  });
});
