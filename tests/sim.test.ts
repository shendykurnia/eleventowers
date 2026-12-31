import { describe, expect, it } from 'vitest';
import { MIN_PER_DAY } from '../src/sim/clock';
import { DEFS, ELEVATORS, RENT, TUNING } from '../src/sim/defs';
import { addCar, advance, canMove, createGame, demolish, move, place, removeCar, undoLift, upgradeLift } from '../src/sim/game';
import { canPlace, canRemove, SHAFT_COL, spareCells, suggestSpot } from '../src/sim/grid';
import { elevatorLoad, factorValue, longWaits, moodReport } from '../src/sim/mood';
import { hasFeature, isUnlocked, kindUnlocked } from '../src/sim/onboarding';
import { liftCapacity, runningCost, unitsOf, waitsFor } from '../src/sim/queries';
import { loadGame, saveGame, type KeyValueStore } from '../src/sim/save';
import type { GameState, RentLevel, Unit, UnitKind } from '../src/sim/types';

/** Drops a unit straight into the tower, skipping cash and placement rules. */
function add(state: GameState, kind: UnitKind, floor: number, col: number, opts: { tenant?: boolean; rent?: RentLevel; mood?: number } = {}): Unit {
  const tower = state.towers[0];
  const unit: Unit = {
    id: tower.nextId++,
    kind,
    floor,
    col,
    mood: opts.mood ?? 50,
    tenant: opts.tenant ? { name: 'Test tenant', sinceDay: 1 } : null,
    noticeDays: 0,
    depositPaid: !!opts.tenant,
    rent: opts.rent ?? 'normal',
  };
  tower.units.push(unit);
  return unit;
}

function quiet(state: GameState, unit: Unit): number {
  return factorValue(moodReport(unitsOf(state), unit), 'quiet');
}

describe('placement', () => {
  it('builds on the lobby but keeps the middle column for the elevator', () => {
    const units = unitsOf(createGame());
    expect(canPlace(units, 'apartment', 2, 0).ok).toBe(true);
    expect(canPlace(units, 'apartment', 2, 4).ok).toBe(false);
    expect(canPlace(units, 'apartment', 2, 5).ok).toBe(false);
    expect(canPlace(units, 'elevator', 2, SHAFT_COL).ok).toBe(true);
    expect(canPlace(units, 'elevator', 2, 3).ok).toBe(false);
  });

  it('needs rooms underneath, and the elevator from floor 4 up', () => {
    const state = createGame();
    expect(canPlace(unitsOf(state), 'apartment', 3, 0).reason).toMatch(/underneath/);
    add(state, 'apartment', 2, 0);
    add(state, 'apartment', 3, 0);
    expect(canPlace(unitsOf(state), 'apartment', 4, 0).reason).toMatch(/elevator/i);
    add(state, 'elevator', 2, SHAFT_COL);
    add(state, 'elevator', 3, SHAFT_COL);
    add(state, 'elevator', 4, SHAFT_COL);
    expect(canPlace(unitsOf(state), 'apartment', 4, 0).ok).toBe(true);
  });

  it('will not pull out a unit that holds something up', () => {
    const state = createGame();
    const below = add(state, 'apartment', 2, 0);
    const above = add(state, 'apartment', 3, 0);
    expect(canRemove(unitsOf(state), below).ok).toBe(false);
    expect(canRemove(unitsOf(state), above).ok).toBe(true);
  });

  it('treats hallway as floor: you can build over it, but not past the edge below', () => {
    const state = createGame();
    add(state, 'apartment', 2, 0);
    // Floor 2 is now solid from the window in to the core, so all of the left wing carries.
    expect(canPlace(unitsOf(state), 'apartment', 3, 2).ok).toBe(true);
    expect(canPlace(unitsOf(state), 'office', 3, 2).ok).toBe(true);
    // Nothing is built on the right of floor 2, so the right wing has no floor.
    expect(canPlace(unitsOf(state), 'apartment', 3, 6).reason).toMatch(/underneath/);

    const other = createGame();
    add(other, 'apartment', 2, 3);
    // The floor below only reaches column 3, so nothing can hang out past it.
    expect(canPlace(unitsOf(other), 'apartment', 3, 3).ok).toBe(true);
    expect(canPlace(unitsOf(other), 'apartment', 3, 2).reason).toMatch(/underneath/);
  });

  it('will not remove or move a room if something above would lose its floor', () => {
    const state = createGame();
    const outer = add(state, 'apartment', 2, 0);
    const inner = add(state, 'apartment', 2, 3);
    const above = add(state, 'apartment', 3, 0);
    const units = unitsOf(state);
    // The window apartment is the edge of the floor that the one above stands on.
    expect(canRemove(units, outer).ok).toBe(false);
    expect(canMove(units, outer, 2, 9).ok).toBe(false);
    // The inner one carries nothing by itself, so it is free to go.
    expect(canRemove(units, inner).ok).toBe(true);
    expect(canMove(units, inner, 2, 9).ok).toBe(true);
    // And the top one can always move.
    expect(canMove(units, above, 3, 2).ok).toBe(true);
  });

  it('takes the elevator down from the top only', () => {
    const state = createGame();
    const low = add(state, 'elevator', 2, SHAFT_COL);
    const high = add(state, 'elevator', 3, SHAFT_COL);
    expect(canRemove(unitsOf(state), low).ok).toBe(false);
    expect(canRemove(unitsOf(state), high).ok).toBe(true);
  });

  it('suggests a window spot on the lowest free floor', () => {
    expect(suggestSpot(unitsOf(createGame()), 'apartment')).toEqual({ floor: 2, col: 0 });
  });
});

describe('noise', () => {
  it('a gym directly below costs a home 20, and fades with each floor', () => {
    const state = createGame();
    add(state, 'gym', 2, 0);
    const near = add(state, 'apartment', 3, 0);
    const far = add(state, 'apartment', 4, 0);
    expect(quiet(state, near)).toBe(-20);
    expect(quiet(state, far)).toBe(-12);
  });

  it('a sky garden in between stops the sound', () => {
    const state = createGame();
    add(state, 'gym', 2, 0);
    add(state, 'garden', 3, 0);
    const home = add(state, 'apartment', 4, 0);
    expect(quiet(state, home)).toBe(TUNING.peaceful);
  });

  it('homes only hear the evening and offices only hear the day', () => {
    const state = createGame();
    add(state, 'cafe', 2, 0);
    add(state, 'restaurant', 2, 6);
    const homeOverCafe = add(state, 'apartment', 3, 0);
    const officeOverRestaurant = add(state, 'office', 3, 6);
    const officeOverCafe = add(state, 'office', 3, 2);
    expect(quiet(state, homeOverCafe)).toBe(TUNING.peaceful);
    expect(quiet(state, officeOverRestaurant)).toBe(0);
    expect(quiet(state, officeOverCafe)).toBe(-1);
  });

  it('a restaurant across the floor does not reach a window apartment', () => {
    const state = createGame();
    add(state, 'restaurant', 2, 0);
    const home = add(state, 'apartment', 2, 9);
    expect(quiet(state, home)).toBe(TUNING.peaceful);
  });

  it('is capped, however many loud neighbours there are', () => {
    const state = createGame();
    add(state, 'gym', 2, 0);
    add(state, 'restaurant', 4, 0);
    add(state, 'gym', 3, 6);
    const home = add(state, 'apartment', 3, 0);
    expect(quiet(state, home)).toBe(-TUNING.quietCap);
  });
});

describe('mood lines', () => {
  it('a high window apartment gets the full view', () => {
    const state = createGame();
    const home = add(state, 'apartment', 10, 0);
    expect(factorValue(moodReport(unitsOf(state), home), 'view')).toBe(14);
  });

  it('stairs hurt, the elevator helps, and offices care twice as much', () => {
    const state = createGame();
    const home = add(state, 'apartment', 2, 3);
    const office = add(state, 'office', 2, 6);
    const units = unitsOf(state);
    expect(factorValue(moodReport(units, home), 'access')).toBe(-2);
    expect(factorValue(moodReport(units, office), 'access')).toBe(-4);
    add(state, 'elevator', 2, SHAFT_COL);
    expect(factorValue(moodReport(units, home), 'access')).toBe(6);
    expect(factorValue(moodReport(units, office), 'access')).toBe(12);
  });

  it('food, a garden and a gym within reach each add once', () => {
    const state = createGame();
    const home = add(state, 'apartment', 2, 0);
    add(state, 'cafe', 2, 2);
    add(state, 'cafe', 3, 0);
    add(state, 'garden', 5, 6);
    expect(factorValue(moodReport(unitsOf(state), home), 'nearby')).toBe(TUNING.homeFood + TUNING.homeGarden);
  });
});

describe('businesses', () => {
  it('a café scores from offices in reach, the elevator, and rivals', () => {
    const state = createGame();
    add(state, 'elevator', 2, SHAFT_COL);
    const cafe = add(state, 'cafe', 2, 3);
    add(state, 'office', 2, 0);
    add(state, 'office', 3, 0);
    expect(moodReport(unitsOf(state), cafe)!.total).toBe(30 + 15 + 12);
    add(state, 'cafe', 3, 3);
    expect(moodReport(unitsOf(state), cafe)!.total).toBe(30 + 15 + 12 - 15);
  });

  it('a restaurant earns a terrace bonus from a garden above or below', () => {
    const state = createGame();
    const restaurant = add(state, 'restaurant', 3, 0);
    const before = moodReport(unitsOf(state), restaurant)!.total;
    add(state, 'garden', 2, 0);
    expect(moodReport(unitsOf(state), restaurant)!.total).toBe(before + TUNING.restaurantTerrace);
  });
});

describe('economy', () => {
  it('fills the first home within the hour, pays a deposit once, then rent every hour', () => {
    const state = createGame();
    expect(place(state, 'apartment', 2, 0).ok).toBe(true);
    expect(state.cash).toBe(50_000);
    advance(state, 60);
    const home = unitsOf(state).find((u) => u.kind === 'apartment')!;
    expect(home.tenant).not.toBeNull();
    expect(state.cash).toBe(55_000);
    advance(state, 60);
    // Mood 60 (peaceful +6, window +6, stairs -2) pays 1.2 times the base rent.
    expect(home.mood).toBe(60);
    expect(state.cash).toBeCloseTo(55_000 + (4_000 / 24) * 1.2, 5);
  });

  it('refuses what the player cannot afford', () => {
    const state = createGame();
    state.cash = 5_000;
    expect(place(state, 'apartment', 2, 0).ok).toBe(false);
    expect(unitsOf(state).some((u) => u.kind === 'apartment')).toBe(false);
  });

  it('undo returns the full price, demolish half, and a move costs a fifth', () => {
    const state = createGame();
    const a = place(state, 'apartment', 2, 0).unit!;
    expect(demolish(state, a.id, true).refund).toBe(20_000);
    const b = place(state, 'apartment', 2, 0).unit!;
    expect(canMove(unitsOf(state), b, 2, 9).ok).toBe(true);
    const cash = state.cash;
    expect(move(state, b.id, 2, 9).ok).toBe(true);
    expect(state.cash).toBe(cash - 4_000);
    expect(demolish(state, b.id).refund).toBe(10_000);
  });

  it('an unhappy tenant gives notice at midnight and leaves three days later', () => {
    const state = createGame();
    add(state, 'gym', 2, 0);
    const home = add(state, 'apartment', 3, 0, { tenant: true, rent: 'high', mood: 30 });
    expect(moodReport(unitsOf(state), home)!.total).toBeLessThan(TUNING.noticeBelow);
    const seen: string[] = [];
    for (let day = 0; day < 4; day++) {
      advance(state, MIN_PER_DAY);
      for (const e of state.events) if (e.type === 'notice' || e.type === 'moveout') seen.push(e.type);
      state.events = [];
    }
    expect(seen).toEqual(['notice', 'moveout']);
  });

  it('one good midnight cancels the notice', () => {
    const state = createGame();
    const gym = add(state, 'gym', 2, 0);
    const home = add(state, 'apartment', 3, 0, { tenant: true, rent: 'high', mood: 30 });
    advance(state, MIN_PER_DAY);
    expect(home.noticeDays).toBe(TUNING.noticeDays);
    state.towers[0].units = unitsOf(state).filter((u) => u.id !== gym.id);
    add(state, 'apartment', 2, 0);
    advance(state, MIN_PER_DAY);
    expect(home.noticeDays).toBe(0);
    expect(home.tenant).not.toBeNull();
  });
});

describe('what holds a floor up', () => {
  /** The tower from a player's report: a left wing two storeys high, and a tall right side. */
  function reported(): { state: GameState; low: Unit; cafe: Unit; home: Unit } {
    const state = createGame();
    for (let f = 2; f <= 10; f++) add(state, 'elevator', f, SHAFT_COL);
    const low = add(state, 'apartment', 2, 0);
    const cafe = add(state, 'cafe', 3, 0);
    const home = add(state, 'apartment', 3, 2);
    for (const f of [2, 3, 4, 5]) add(state, 'apartment', f, 9);
    add(state, 'office', 6, 8);
    add(state, 'garden', 7, 7);
    add(state, 'restaurant', 8, 7);
    return { state, low, cafe, home };
  }

  it('a room that nothing stands on can move away', () => {
    const { state, home, cafe } = reported();
    expect(canMove(unitsOf(state), home, 9, 9).ok).toBe(true);
    expect(canMove(unitsOf(state), cafe, 9, 9).ok).toBe(true);
  });

  it('says which rooms would be left hanging, not just that something is', () => {
    const { state, low, cafe, home } = reported();
    const check = canMove(unitsOf(state), low, 9, 9);
    expect(check.ok).toBe(false);
    expect(check.reason).toBe('2 rooms on floor 3 would be left hanging. Move them first.');
    expect(check.blockers?.sort()).toEqual([cafe.id, home.id].sort());
    // With only the café above, it is named.
    const fewer = unitsOf(state).filter((u) => u.id !== home.id);
    expect(canMove(fewer, low, 9, 9).reason).toBe('The café on floor 3 would be left hanging. Move it first.');
    expect(canRemove(fewer, low).reason).toBe('The café on floor 3 would be left hanging. Move it first.');
  });
});

describe('leftover cells', () => {
  it('suggests spots that fill each wing from its window, leaving no hole between rooms', () => {
    const state = createGame();
    const spots: string[] = [];
    for (let i = 0; i < 4; i++) {
      const spot = suggestSpot(unitsOf(state), 'apartment')!;
      spots.push(`${spot.floor}:${spot.col}`);
      add(state, 'apartment', spot.floor, spot.col);
    }
    // Left window, right window, then next to each: the spare cell ends up by the elevator.
    expect(spots).toEqual(['2:0', '2:9', '2:2', '2:7']);
    expect(spareCells(unitsOf(state))).toEqual([
      { floor: 2, col: 4 },
      { floor: 2, col: 6 },
    ]);
    // An office fills what two homes cannot: it goes where it leaves nothing over.
    const next = createGame();
    add(next, 'apartment', 2, 0);
    expect(suggestSpot(unitsOf(next), 'office')).toEqual({ floor: 2, col: 2 });
  });

  it('a kiosk fits the spare cell, one to a side of a floor, and earns the same whatever the mood', () => {
    const build = (kiosks: boolean) => {
      const state = createGame();
      add(state, 'apartment', 2, 0, { tenant: true });
      add(state, 'apartment', 2, 2, { tenant: true });
      if (kiosks) {
        expect(suggestSpot(unitsOf(state), 'kiosk')).toEqual({ floor: 2, col: 4 });
        const kiosk = add(state, 'kiosk', 2, 4);
        expect(canPlace(unitsOf(state), 'kiosk', 2, 6).ok).toBe(true);
        add(state, 'kiosk', 2, 6);
        expect(canPlace(unitsOf(state), 'kiosk', 2, 8).reason).toBe('One kiosk per side of a floor.');
        expect(moodReport(unitsOf(state), kiosk)).toBeNull();
      }
      advance(state, 60);
      return state.cash;
    };
    expect(build(true) - build(false)).toBeCloseTo((2 * 500) / 24, 5);
  });

  it('the kiosk is offered once a wing has a cell nothing else fits', () => {
    const state = createGame();
    for (const step of ['firstHome', 'inspector', 'office', 'cafe']) state.unlocked[step] = state.minute - 130;
    add(state, 'apartment', 2, 0);
    advance(state, 60);
    expect(kindUnlocked(state, 'kiosk')).toBe(false);
    add(state, 'apartment', 2, 2);
    advance(state, 60);
    expect(kindUnlocked(state, 'kiosk')).toBe(true);
  });
});

describe('stairs', () => {
  const access = (state: GameState, unit: Unit) => factorValue(moodReport(unitsOf(state), unit), 'access');

  it('cheer up rooms within two cells, on their floor and the one below', () => {
    const state = createGame();
    add(state, 'elevator', 2, SHAFT_COL);
    add(state, 'elevator', 3, SHAFT_COL);
    const below = add(state, 'apartment', 2, 0);
    const beside = add(state, 'apartment', 3, 0);
    const far = add(state, 'apartment', 3, 7);
    const before = [below, beside, far].map((u) => access(state, u));
    add(state, 'stairs', 3, 2);
    expect(access(state, below)).toBe(before[0] + TUNING.stairsBonus);
    expect(access(state, beside)).toBe(before[1] + TUNING.stairsBonus);
    expect(access(state, far)).toBe(before[2]);
    // A second staircase next to the first adds nothing more.
    add(state, 'stairs', 3, 3);
    expect(access(state, beside)).toBe(before[1] + TUNING.stairsBonus);
  });

  it('do not stand in for the elevator on high floors', () => {
    const state = createGame();
    for (const f of [2, 3]) add(state, 'apartment', f, 0);
    add(state, 'stairs', 3, 2);
    expect(canPlace(unitsOf(state), 'apartment', 4, 0).ok).toBe(false);
  });
});

describe('elevator cars', () => {
  /** An elevator to floor 5 with `rooms` apartments on the floors it serves. */
  function busy(rooms: number): GameState {
    const state = createGame();
    for (let f = 2; f <= 5; f++) add(state, 'elevator', f, SHAFT_COL);
    for (let i = 0; i < rooms; i++) add(state, 'apartment', 2 + Math.floor(i / 4), [0, 2, 6, 8][i % 4], { tenant: true });
    state.cash = 100_000;
    return state;
  }

  it('one car serves fourteen rooms; each room past that costs everyone a point of Access', () => {
    const state = busy(16);
    const units = unitsOf(state);
    expect(elevatorLoad(units)).toBe(16);
    expect(longWaits(units, 1)).toBe(2);
    expect(longWaits(units, 2)).toBe(0);
    const home = units.find((u) => u.kind === 'apartment')!;
    expect(factorValue(moodReport(units, home, { waits: 2, perFloor: 0.5 }), 'access')).toBe(factorValue(moodReport(units, home), 'access') - 2);
    expect(longWaits([...units, ...Array.from({ length: 20 }, () => home)], 1)).toBe(TUNING.longWaitMax);
  });

  it('nobody queues until extra cars can be bought', () => {
    const state = busy(16);
    expect(waitsFor(state)).toBe(0);
    expect(addCar(state).ok).toBe(false);
    state.unlocked.cars = state.minute;
    expect(waitsFor(state)).toBe(2);
  });

  it('a second car costs cash and ends the queues; a standard elevator holds two', () => {
    const state = busy(16);
    state.unlocked.cars = state.minute;
    expect(addCar(state).ok).toBe(true);
    expect(state.cash).toBe(100_000 - TUNING.carCost);
    expect(waitsFor(state)).toBe(0);
    expect(addCar(state).reason).toBe('This elevator holds 2 cars.');
    expect(state.towers[0].cars).toBe(ELEVATORS[0].maxCars);
    expect(removeCar(state).refund).toBe(TUNING.carCost * TUNING.demolishRefund);
    expect(removeCar(state).ok).toBe(false);
  });

  it('an express elevator carries more per car, holds a third, and makes height cost less', () => {
    const state = busy(16);
    state.unlocked.cars = state.minute;
    state.cash = 400_000;
    expect(upgradeLift(state).ok).toBe(false);
    state.unlocked.express = state.minute;
    const home = unitsOf(state).find((u) => u.kind === 'apartment' && u.floor === 5)!;
    const access = () => factorValue(moodReport(unitsOf(state), home, { waits: waitsFor(state), perFloor: ELEVATORS[state.towers[0].lift].perFloor }), 'access');
    const before = access();
    expect(waitsFor(state)).toBe(2);
    expect(upgradeLift(state).ok).toBe(true);
    expect(state.cash).toBe(400_000 - ELEVATORS[1].price);
    expect(liftCapacity(state)).toBe(20);
    expect(waitsFor(state)).toBe(0);
    // No more queue (+2), and four floors up now costs 1 instead of 2.
    expect(access()).toBe(before + 3);
    // Taking it straight back returns the full price.
    expect(undoLift(state).refund).toBe(ELEVATORS[1].price);
    expect(state.cash).toBe(400_000);
    expect(upgradeLift(state).ok).toBe(true);
    expect(addCar(state).ok).toBe(true);
    expect(addCar(state).ok).toBe(true);
    expect(addCar(state).ok).toBe(false);
    state.cash = ELEVATORS[2].price;
    expect(upgradeLift(state).ok).toBe(true);
    expect(upgradeLift(state).reason).toBe('The best elevator there is.');
  });

  it('extra cars cost money every hour', () => {
    const run = (cars: number) => {
      const state = busy(4);
      state.towers[0].cars = cars;
      advance(state, 60);
      return state.cash;
    };
    expect(run(1) - run(3)).toBeCloseTo((2 * TUNING.carUpkeep) / 24, 5);
  });
});

describe('running costs', () => {
  it('a room in use never costs more than it earns, even at its worst', () => {
    for (const def of Object.values(DEFS)) {
      if (def.income === 0) continue;
      expect(def.upkeep, def.name).toBeLessThanOrEqual(def.income * TUNING.incomeMin * RENT.low.income);
    }
  });

  it('small towers pay nothing; big ones pay for rooms in use only', () => {
    const state = createGame();
    const full = add(state, 'apartment', 2, 0, { tenant: true });
    const empty = add(state, 'apartment', 2, 2);
    const garden = add(state, 'garden', 2, 6);
    expect(runningCost(full, false)).toBe(0);
    expect(runningCost(garden, false)).toBe(DEFS.garden.upkeep);
    expect(runningCost(full, true)).toBe(DEFS.apartment.upkeep);
    expect(runningCost(empty, true)).toBe(0);

    const cost = (charged: boolean) => {
      const s = createGame();
      add(s, 'apartment', 2, 0, { tenant: true });
      if (charged) s.unlocked.upkeep = s.minute;
      advance(s, 60);
      return s.cash;
    };
    expect(cost(false) - cost(true)).toBeCloseTo(DEFS.apartment.upkeep / 24, 5);
  });

  it('start once the tower has two dozen rooms, with a grant to soften it', () => {
    const state = createGame();
    for (const step of ['firstHome', 'inspector', 'office', 'cafe', 'kiosk', 'elevator', 'restaurant', 'noise', 'garden', 'gym', 'rentDial']) state.unlocked[step] = state.minute - 600;
    for (let f = 2; f <= 7; f++) {
      add(state, 'elevator', f, SHAFT_COL);
      for (const col of [0, 2, 7, 9]) add(state, 'apartment', f, col, { tenant: true, mood: 60 });
    }
    const before = state.cash;
    advance(state, 60);
    expect(hasFeature(state, 'upkeep')).toBe(true);
    expect(state.cash).toBeGreaterThan(before + 19_000);
  });
});

describe('onboarding', () => {
  it('starts with only the apartment and no extra controls', () => {
    const state = createGame();
    expect(kindUnlocked(state, 'apartment')).toBe(true);
    for (const kind of ['office', 'cafe', 'elevator', 'restaurant', 'garden', 'gym'] as UnitKind[]) {
      expect(kindUnlocked(state, kind)).toBe(false);
    }
    expect(hasFeature(state, 'inspector')).toBe(false);
    expect(hasFeature(state, 'speed')).toBe(false);
  });

  it('opens the inspector, then the office with a grant, as homes fill', () => {
    const state = createGame();
    place(state, 'apartment', 2, 0);
    place(state, 'apartment', 2, 2);
    place(state, 'apartment', 2, 9);
    expect(isUnlocked(state, 'firstHome')).toBe(true);
    advance(state, 60);
    expect(hasFeature(state, 'inspector')).toBe(false);
    advance(state, 60 * 2);
    expect(hasFeature(state, 'inspector')).toBe(true);
    expect(kindUnlocked(state, 'office')).toBe(false);
    const before = state.cash;
    advance(state, 60 * 2);
    expect(kindUnlocked(state, 'office')).toBe(true);
    expect(state.cash).toBeGreaterThan(before + 36_000);
  });

  it('never unlocks two chained steps in the same hour', () => {
    const state = createGame();
    place(state, 'apartment', 2, 0);
    const fired: number[] = [];
    for (let hour = 0; hour < 24 * 6; hour++) {
      advance(state, 60);
      fired.push(state.events.filter((e) => e.type === 'unlock' && e.step !== 'speed' && e.step !== 'moodView').length);
      state.events = [];
    }
    expect(Math.max(...fired)).toBeLessThanOrEqual(1);
  });

  it('moves on by itself if the player takes another route', () => {
    const state = createGame();
    place(state, 'apartment', 2, 0);
    advance(state, 60 * 24 * 8);
    for (const kind of ['office', 'cafe', 'elevator', 'restaurant', 'garden', 'gym'] as UnitKind[]) {
      expect(kindUnlocked(state, kind)).toBe(true);
    }
    expect(hasFeature(state, 'speed')).toBe(true);
  });
});

describe('state', () => {
  it('replays the same way from the same seed', () => {
    const run = () => {
      const state = createGame(42);
      place(state, 'apartment', 2, 0);
      place(state, 'apartment', 2, 2);
      advance(state, MIN_PER_DAY * 2);
      place(state, 'office', 2, 6);
      advance(state, MIN_PER_DAY * 2);
      state.events = [];
      return JSON.stringify(state);
    };
    expect(run()).toBe(run());
  });

  it('survives a save and load', () => {
    const mem = new Map<string, string>();
    const store: KeyValueStore = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => void mem.set(k, v),
      removeItem: (k) => void mem.delete(k),
    };
    const state = createGame(7);
    place(state, 'apartment', 2, 0);
    advance(state, 600);
    state.events = [];
    saveGame(state, store);
    expect(loadGame(store)).toEqual(state);
  });

  it('loads a save from before extra cars existed', () => {
    const mem = new Map<string, string>();
    const store: KeyValueStore = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => void mem.set(k, v),
      removeItem: (k) => void mem.delete(k),
    };
    const state = createGame(7);
    saveGame(state, store);
    const old = JSON.parse([...mem.values()][0]);
    delete old.towers[0].cars;
    mem.set([...mem.keys()][0], JSON.stringify(old));
    expect(loadGame(store)?.towers[0].cars).toBe(1);
  });

  it('tops out at floor 11', () => {
    const state = createGame();
    add(state, 'apartment', 10, 0);
    for (let f = 2; f <= 11; f++) add(state, 'elevator', f, SHAFT_COL);
    for (const step of ['firstHome']) state.unlocked[step] = state.minute;
    state.cash = 1_000_000;
    expect(place(state, 'apartment', 11, 0).ok).toBe(true);
    expect(state.towers[0].toppedOut).toBe(true);
  });
});
