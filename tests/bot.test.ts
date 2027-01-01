import { describe, expect, it } from 'vitest';
import { applyAction, chooseAction, type BotAction } from '../src/sim/bot';
import { dayOf } from '../src/sim/clock';
import { TUNING } from '../src/sim/defs';
import { addFloor, advance, createGame } from '../src/sim/game';
import { factorValue, moodReport } from '../src/sim/mood';
import { builtCount, unitsOf, waitsFor } from '../src/sim/queries';
import type { GameState, UnitKind } from '../src/sim/types';

interface Run {
  state: GameState;
  actions: BotAction[];
  refused: number;
  minCash: number;
  toppedDay: number;
  /** The most homes kept awake at any one time. */
  worstNoise: number;
  /** The most Access ever lost to elevator queues. */
  worstWaits: number;
  cashAtTop: number;
  /** Cash ten days after topping out, or -1 if the run stopped sooner. */
  cashTenDaysOn: number;
  /** What day 14 earned and cost. */
  day14: { income: number; upkeep: number } | null;
  /** The day the elevator reached each kind, by index. */
  liftDay: number[];
}

function noisyHomes(state: GameState): number {
  const units = unitsOf(state);
  return units.filter((u) => u.kind === 'apartment' && factorValue(moodReport(units, u), 'quiet') <= -TUNING.noisyAt).length;
}

/** Lets the bot play: one action at most every game hour, about the pace of watch mode. */
function play(seed: number, days: number): Run {
  const state = createGame(seed);
  const run: Run = { state, actions: [], refused: 0, minCash: Infinity, toppedDay: -1, worstNoise: 0, worstWaits: 0, cashAtTop: 0, cashTenDaysOn: -1, day14: null, liftDay: [1] };
  for (let hour = 0; hour < days * 24; hour++) {
    const action = chooseAction(state);
    if (action && action.type !== 'wait') {
      run.actions.push(action);
      if (!applyAction(state, action)) run.refused += 1;
    }
    state.events = [];
    advance(state, 60);
    run.minCash = Math.min(run.minCash, state.cash);
    run.worstNoise = Math.max(run.worstNoise, noisyHomes(state));
    run.worstWaits = Math.max(run.worstWaits, waitsFor(state));
    if (run.toppedDay < 0 && state.towers[0].toppedOut) {
      run.toppedDay = dayOf(state.minute);
      run.cashAtTop = state.cash;
    }
    if (state.lastDay?.day === 14) run.day14 = state.lastDay;
    if (run.toppedDay > 0 && run.cashTenDaysOn < 0 && dayOf(state.minute) >= run.toppedDay + 10) run.cashTenDaysOn = state.cash;
    run.liftDay[state.towers[0].lift] ??= dayOf(state.minute);
  }
  return run;
}

describe('the bot', () => {
  const seeds = [1, 7, 99, 2024, 12345];
  const runs = seeds.map((seed) => play(seed, 18));

  it('plays a whole game through the normal rules', () => {
    for (const run of runs) {
      expect(run.refused).toBe(0);
      expect(run.minCash).toBeGreaterThanOrEqual(0);
      // The balance target: a tower takes the bot about a week, not four days.
      expect(run.toppedDay).toBeGreaterThanOrEqual(6);
      expect(run.toppedDay).toBeLessThanOrEqual(9);
    }
  });

  it('adds elevator cars before anyone has to queue, and finds a use for stairs', () => {
    for (const run of runs) {
      expect(run.state.towers[0].cars).toBeGreaterThan(1);
      expect(run.worstWaits).toBe(0);
      expect(builtCount(run.state, 'stairs')).toBeGreaterThan(0);
    }
  });

  it('pays running costs only once the tower is big, and they take about a quarter', () => {
    for (const run of runs) {
      // Never in the first days, and never enough to make that day worse than the one before.
      expect(dayOf(run.state.unlocked.upkeep)).toBeGreaterThanOrEqual(4);
      const { income, upkeep } = run.day14!;
      // A daycare and flower shops have joined by then.
      expect(income - upkeep).toBeGreaterThan(135_000);
      expect(income - upkeep).toBeLessThan(180_000);
      expect(upkeep / income).toBeGreaterThan(0.22);
      expect(upkeep / income).toBeLessThan(0.33);
    }
  });

  it('saves for a better elevator once the tower is full, so cash does not pile up', () => {
    for (const run of runs) {
      expect(run.liftDay[1]).toBeLessThanOrEqual(run.toppedDay + 3);
      expect(run.liftDay[2]).toBeLessThanOrEqual(run.toppedDay + 6);
      expect(run.cashTenDaysOn).toBeGreaterThan(0);
      expect(run.cashTenDaysOn).toBeLessThan(1_200_000);
      const days = dayOf(run.state.minute) - run.toppedDay;
      expect((run.state.cash - run.cashAtTop) / days).toBeLessThan(150_000);
    }
  });

  it('tries every kind of room and unlocks everything', () => {
    for (const run of runs) {
      for (const kind of ['apartment', 'office', 'cafe', 'kiosk', 'restaurant', 'garden', 'gym'] as UnitKind[]) {
        expect(builtCount(run.state, kind)).toBeGreaterThan(0);
      }
      expect(Object.keys(run.state.unlocked)).toContain('rentDial');
    }
  });

  it('slips once with noise, then puts it right', () => {
    for (const run of runs) {
      expect(run.worstNoise).toBeGreaterThan(0);
      expect(run.worstNoise).toBeLessThanOrEqual(2);
      expect(run.actions.some((a) => a.type === 'move')).toBe(true);
      expect(noisyHomes(run.state)).toBe(0);
    }
  });

  it('leaves nobody about to move out', () => {
    for (const run of runs) {
      expect(unitsOf(run.state).filter((u) => u.noticeDays > 0)).toHaveLength(0);
    }
  });

  it('says why in six words or fewer', () => {
    for (const run of runs) {
      for (const action of run.actions) {
        expect(action.why.split(/\s+/).length, action.why).toBeLessThanOrEqual(6);
      }
    }
  });

  it('only looks: choosing an action changes nothing', () => {
    const state = createGame(3);
    advance(state, 300);
    const before = JSON.stringify(state);
    chooseAction(state);
    expect(JSON.stringify(state)).toBe(before);
  });

  it('waits and says so when it cannot afford what it wants', () => {
    const state = createGame(5);
    state.cash = 1_000;
    expect(chooseAction(state)?.why).toBe('Saving for a new floor');
    state.cash = 10_000;
    addFloor(state);
    const action = chooseAction(state);
    expect(action?.type).toBe('wait');
    expect(action?.why).toMatch(/Saving for an apartment/);
  });
});
