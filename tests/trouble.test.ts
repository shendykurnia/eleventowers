import { describe, expect, it } from 'vitest';
import { applyAction, chooseAction } from '../src/sim/bot';
import { MIN_PER_DAY } from '../src/sim/clock';
import { DEFS, LATE_ROOMS, TUNING } from '../src/sim/defs';
import { addFloor, advance, advertise, canSetRent, createGame, letGo, move, place, setRent } from '../src/sim/game';
import { builtFloors, canPlace, SHAFT_COL } from '../src/sim/grid';
import { elevatorLoad, factorValue, moodReport } from '../src/sim/mood';
import { hasFeature, kindUnlocked } from '../src/sim/onboarding';
import { adCost, canAdvertise, dailyIncome, roomsInTrouble, runningCost, unitsOf } from '../src/sim/queries';
import { loadGame, saveGame, type KeyValueStore } from '../src/sim/save';
import type { GameEvent, GameState, RentLevel, Unit, UnitKind } from '../src/sim/types';

function add(state: GameState, kind: UnitKind, floor: number, col: number, opts: { tenant?: string; rent?: RentLevel; mood?: number; since?: number } = {}): Unit {
  const tower = state.towers[0];
  for (let f = builtFloors(tower.units) + 1; f <= floor; f++) {
    tower.units.push({ id: tower.nextId++, kind: 'floor', floor: f, col: 0, mood: 50, tenant: null, noticeDays: 0, depositPaid: false, rent: 'normal' });
  }
  const unit: Unit = {
    id: tower.nextId++, kind, floor, col, mood: opts.mood ?? 50, noticeDays: 0, depositPaid: !!opts.tenant, rent: opts.rent ?? 'normal',
    tenant: opts.tenant ? { name: opts.tenant, sinceDay: opts.since ?? 1 } : null,
  };
  tower.units.push(unit);
  return unit;
}

/** A game at 08:00 on day 20, with these steps behind it and everything else held back. */
function late(steps: string[], seed = 1): GameState {
  const state = createGame(seed);
  state.minute = 19 * MIN_PER_DAY + 8 * 60;
  for (const step of ['firstFloor', 'firstHome', 'speed', 'inspector', 'rentDial', 'upkeep', ...steps]) state.unlocked[step] = state.minute - 1;
  state.moveIns = 10;
  state.events = [];
  return state;
}

/** Twelve tenants or more, all content, with offices low and homes high. */
function bigTower(steps: string[], seed = 1): GameState {
  const state = late(steps, seed);
  for (let f = 2; f <= 9; f++) add(state, 'elevator', f, SHAFT_COL);
  for (let f = 2; f <= 9; f++) {
    add(state, 'apartment', f, 0, { tenant: `The ${f}a family`, mood: 70 });
    add(state, 'apartment', f, 9, { tenant: `The ${f}b family`, mood: 70 });
  }
  return state;
}

const run = (state: GameState, days: number): GameEvent[] => {
  const seen: GameEvent[] = [];
  for (let h = 0; h < days * 24; h++) {
    state.events = [];
    advance(state, 60);
    seen.push(...state.events);
  }
  return seen;
};
const tell = (events: GameEvent[], what: string) => events.filter((e) => (e.type === 'trouble' || e.type === 'shop') && e.what === what);

describe('speed', () => {
  it('can be changed from the first home on', () => {
    const state = createGame();
    addFloor(state);
    expect(hasFeature(state, 'speed')).toBe(false);
    place(state, 'apartment', 2, 0);
    expect(hasFeature(state, 'speed')).toBe(true);
  });
});

describe('a room somebody left', () => {
  const leave = (steps: string[]) => {
    const state = late(steps);
    // Lovely spot, but the tenant has just had enough.
    const home = add(state, 'apartment', 2, 0, { tenant: 'The Test family', mood: 10 });
    home.noticeDays = 1;
    home.tenant!.sinceDay = 19;
    state.minute = 20 * MIN_PER_DAY - 1;
    home.mood = 1;
    state.events = [];
    advance(state, 1);
    return { state, home };
  };

  it('refills at once in a small tower', () => {
    const { state, home } = leave([]);
    expect(home.tenant).toBeNull();
    expect(home.vacantUntil).toBeUndefined();
    run(state, 1);
    expect(home.tenant).not.toBeNull();
  });

  it('stays empty for three days once the tower is big', () => {
    const { state, home } = leave(['closing']);
    expect(home.tenant).toBeNull();
    run(state, 2.9);
    expect(home.tenant).toBeNull();
    run(state, 2);
    expect(home.tenant).not.toBeNull();
    expect(home.vacantUntil).toBeUndefined();
  });

  it('finds someone within hours after an ad, which can be bought once', () => {
    const { state, home } = leave(['closing']);
    expect(canAdvertise(state, home)).toBe(true);
    const cash = state.cash;
    expect(advertise(state, home.id).ok).toBe(true);
    expect(state.cash).toBe(cash - adCost(home));
    expect(advertise(state, home.id).ok).toBe(false);
    run(state, TUNING.adHours / 24);
    expect(home.tenant).not.toBeNull();
  });

  it('needs the cash for an ad, and never offers one for a new room', () => {
    const { state, home } = leave(['closing']);
    state.cash = adCost(home) - 1;
    expect(advertise(state, home.id).ok).toBe(false);
    expect(canAdvertise(state, add(state, 'apartment', 2, 9))).toBe(false);
  });

  it('sells no ad for a spot nobody wants, until something is done about it', () => {
    const { state, home } = leave(['closing']);
    home.rent = 'high';
    for (const c of [2, 6]) add(state, 'restaurant', 2, c);
    for (const c of [0, 6]) add(state, 'restaurant', 3, c);
    home.mood = moodReport(unitsOf(state), home)!.total;
    expect(home.mood).toBeLessThan(TUNING.noticeBelow);
    const cash = state.cash;
    expect(advertise(state, home.id).ok).toBe(false);
    expect(state.cash).toBe(cash);
  });
});

describe('a shop with too few customers', () => {
  it('warns for three nights, then shuts, and does nothing for or against anyone', () => {
    const state = late(['closing']);
    add(state, 'elevator', 2, SHAFT_COL);
    const home = add(state, 'apartment', 2, 0, { tenant: 'The Test family' });
    const gym = add(state, 'gym', 2, 6);
    expect(moodReport(unitsOf(state), gym)!.total).toBeLessThan(TUNING.noticeBelow);
    expect(factorValue(moodReport(unitsOf(state), home), 'quiet')).toBeLessThan(0);
    const load = elevatorLoad(unitsOf(state));
    const warned = run(state, 2);
    expect(tell(warned, 'slow')).toHaveLength(1);
    expect(gym.closed).toBeUndefined();
    expect(roomsInTrouble(state)).toContain(gym);
    const shut = run(state, 3);
    expect(tell(shut, 'shut')).toHaveLength(1);
    expect(gym.closed).toBe(true);
    expect(dailyIncome(gym)).toBe(0);
    expect(runningCost(gym, true)).toBe(0);
    expect(factorValue(moodReport(unitsOf(state), home), 'quiet')).toBeGreaterThan(0);
    expect(factorValue(moodReport(unitsOf(state), home), 'nearby')).toBe(0);
    expect(elevatorLoad(unitsOf(state))).toBe(load - 1);
  });

  it('stays shut until the spot is good enough, then someone takes it over', () => {
    const state = late(['closing']);
    const gym = add(state, 'gym', 2, 6);
    run(state, 5);
    expect(gym.closed).toBe(true);
    run(state, 5);
    expect(gym.closed).toBe(true);
    expect(advertise(state, gym.id).ok).toBe(false);
    for (const [f, c] of [[2, 0], [2, 2], [3, 0], [3, 2], [3, 6]]) add(state, 'apartment', f, c, { tenant: 'The Test family' });
    const open = run(state, 1);
    expect(tell(open, 'open')).toHaveLength(1);
    expect(gym.closed).toBeUndefined();
    expect(dailyIncome(gym)).toBeGreaterThan(0);
  });

  it('leaves one of two rivals standing when one alone would do', () => {
    const state = late(['closing']);
    const a = add(state, 'cafe', 2, 0);
    for (const f of [2, 3]) add(state, 'office', f, 6, { tenant: 'Kettle & Co' });
    const alone = moodReport(unitsOf(state), a)!.total;
    const b = add(state, 'cafe', 3, 0);
    const together = moodReport(unitsOf(state), a)!.total;
    // The case this is about: fine alone, failing side by side.
    expect(alone).toBeGreaterThanOrEqual(TUNING.noticeBelow);
    expect(together).toBeLessThan(TUNING.noticeBelow);
    const events = run(state, 30);
    expect([a, b].filter((u) => u.closed)).toHaveLength(1);
    expect(tell(events, 'shut')).toHaveLength(1);
    expect(tell(events, 'open')).toHaveLength(0);
  });

  it('opens only one of two shut rivals', () => {
    const state = late(['closing']);
    const shops = [add(state, 'cafe', 2, 0), add(state, 'cafe', 3, 0)];
    for (const f of [2, 3]) add(state, 'office', f, 6, { tenant: 'Kettle & Co' });
    for (const u of shops) Object.assign(u, { closed: true, vacantUntil: state.minute });
    expect(moodReport(unitsOf(state), shops[0])!.total).toBeGreaterThanOrEqual(TUNING.reopenAt);
    const events = run(state, 20);
    expect(tell(events, 'open')).toHaveLength(1);
    expect(tell(events, 'shut')).toHaveLength(0);
  });

  it('is judged afresh the moment it is moved', () => {
    const state = late(['closing']);
    const gym = add(state, 'gym', 3, 6);
    Object.assign(gym, { closed: true, mood: 5, vacantUntil: state.minute + 3 * MIN_PER_DAY });
    expect(advertise(state, gym.id).ok).toBe(false);
    for (const [f, c] of [[2, 0], [2, 2], [3, 0], [3, 2], [4, 0]]) add(state, 'apartment', f, c, { tenant: 'The Test family' });
    expect(move(state, gym.id, 2, 6).ok).toBe(true);
    expect(gym.mood).toBe(moodReport(unitsOf(state), gym)!.total);
    expect(advertise(state, gym.id).ok).toBe(true);
  });

  it('never shuts in a small tower', () => {
    const state = late([]);
    delete state.unlocked.upkeep;
    const gym = add(state, 'gym', 2, 6);
    run(state, 8);
    expect(gym.closed).toBeUndefined();
  });
});

describe('a tenant who cannot pay', () => {
  const strike = (rent: RentLevel, seed = 1) => {
    const state = bigTower(['closing', 'daycare', 'lateRent'], seed);
    for (const u of unitsOf(state)) u.rent = rent;
    const events = run(state, 1);
    return { state, events, unit: unitsOf(state).find((u) => u.trouble) };
  };

  it('is always someone paying high rent, or not quite happy', () => {
    expect(strike('high').unit).toBeDefined();
    expect(strike('normal').unit).toBeUndefined();
    expect(strike('low').unit).toBeUndefined();
  });

  it('pays again the moment the rent comes down, but not more for a while', () => {
    const { state, unit } = strike('high');
    expect(dailyIncome(unit!)).toBe(0);
    expect(setRent(state, unit!.id, 'normal')).toBe(true);
    expect(unit!.trouble).toBeUndefined();
    expect(dailyIncome(unit!)).toBeGreaterThan(0);
    expect(setRent(state, unit!.id, 'high')).toBe(false);
    state.minute += TUNING.rentCapDays * MIN_PER_DAY;
    expect(canSetRent(state, unit!, 'high')).toBe(true);
  });

  it('left alone, either catches up on what is owed or leaves', () => {
    let paid = 0;
    let broke = 0;
    for (let seed = 1; seed <= 24; seed++) {
      const { state, unit } = strike('high', seed);
      const events = run(state, 3);
      const good = events.find((e) => e.type === 'trouble' && e.what === 'paid');
      if (good && good.type === 'trouble') {
        paid += 1;
        expect(good.amount).toBeGreaterThan(0);
        expect(unit!.tenant).not.toBeNull();
      }
      if (tell(events, 'broke').length) {
        broke += 1;
        expect(unit!.tenant).toBeNull();
        expect(unit!.vacantUntil).toBeGreaterThan(state.minute);
      }
    }
    expect(paid + broke).toBe(24);
    expect(Math.min(paid, broke)).toBeGreaterThan(4);
  });

  it('can be let go early', () => {
    const { state, unit } = strike('high');
    expect(letGo(state, unit!.id)).toBe(true);
    expect(unit!.tenant).toBeNull();
    const other = unitsOf(state).find((u) => u.tenant)!;
    expect(letGo(state, other.id)).toBe(false);
  });

  it('is one at a time, days apart, never the same one twice running, and never in a small tower', () => {
    const { state } = strike('high');
    const first = { at: state.minute, id: state.lastTrouble!.id };
    let last = first;
    let count = 0;
    for (let h = 0; h < 24 * 30; h++) {
      state.events = [];
      advance(state, 60);
      expect(unitsOf(state).filter((u) => u.trouble).length).toBeLessThanOrEqual(1);
      for (const e of state.events) {
        if (e.type !== 'trouble' || e.what !== 'late') continue;
        expect(e.unitId).not.toBe(last.id);
        expect(state.minute - last.at).toBeGreaterThanOrEqual(2 * MIN_PER_DAY);
        last = { at: state.minute, id: e.unitId };
        count += 1;
      }
    }
    expect(count).toBeGreaterThan(5);

    const small = late(['closing', 'daycare', 'lateRent']);
    for (let c = 0; c < 2; c++) add(small, 'apartment', 2, c * 2, { tenant: 'The Test family', rent: 'high' });
    expect(tell(run(small, 10), 'late')).toHaveLength(0);
  });
});

describe('a firm that outgrows its office', () => {
  const strike = () => {
    const state = bigTower(['closing', 'daycare', 'lateRent', 'flowers', 'hotel', 'outgrown', 'office']);
    const office = add(state, 'office', 2, 6, { tenant: 'Kettle & Co', mood: 75 });
    run(state, 1);
    return { state, office };
  };

  it('takes an empty office as well, and stays', () => {
    const { state, office } = strike();
    expect(office.trouble?.kind).toBe('grow');
    expect(dailyIncome(office)).toBeGreaterThan(0);
    const second = add(state, 'office', 3, 6);
    const events = run(state, 0.1);
    expect(tell(events, 'grew')).toHaveLength(1);
    expect(second.tenant?.name).toBe('Kettle & Co');
    expect(office.tenant?.grown).toBe(true);
    expect(office.trouble).toBeUndefined();
  });

  it('otherwise moves on after three nights, and says thank you', () => {
    const { state, office } = strike();
    const events = run(state, 3);
    const gone = events.find((e) => e.type === 'trouble' && e.what === 'outgrew');
    expect(gone?.type === 'trouble' && gone.amount).toBe(DEFS.office.cost * TUNING.outgrewShare);
    expect(office.tenant).toBeNull();
  });
});

describe('the late rooms', () => {
  it('a daycare pleases homes, a family most of all, and bothers offices', () => {
    const state = late([]);
    const home = add(state, 'apartment', 3, 0);
    const family = add(state, 'family', 4, 0);
    const office = add(state, 'office', 3, 2);
    add(state, 'daycare', 3, 6);
    const units = unitsOf(state);
    expect(factorValue(moodReport(units, home), 'nearby')).toBe(TUNING.homeDaycare);
    expect(factorValue(moodReport(units, family), 'nearby')).toBe(TUNING.familyDaycare);
    expect(factorValue(moodReport(units, home), 'quiet')).toBeGreaterThan(0);
    expect(factorValue(moodReport(units, office), 'quiet')).toBeLessThan(0);
  });

  it('a family hears noise twice as loud', () => {
    const state = late([]);
    const home = add(state, 'apartment', 3, 3);
    const family = add(state, 'family', 5, 2);
    add(state, 'restaurant', 4, 1);
    const units = unitsOf(state);
    expect(factorValue(moodReport(units, family), 'quiet')).toBe(2 * factorValue(moodReport(units, home), 'quiet'));
  });

  it('a flower shop wants a garden, a bookshop a café, and karaoke and restaurants each other', () => {
    for (const [kind, friend, gain] of [['flowers', 'garden', TUNING.flowersGarden], ['bookshop', 'cafe', TUNING.bookshopCafe], ['karaoke', 'restaurant', TUNING.karaokeRestaurant], ['restaurant', 'karaoke', TUNING.restaurantKaraoke]] as [UnitKind, UnitKind, number][]) {
      const state = late([]);
      const shop = add(state, kind, 3, 0);
      expect(factorValue(moodReport(unitsOf(state), shop), 'nearby')).toBe(0);
      add(state, friend, 6, 6);
      expect(factorValue(moodReport(unitsOf(state), shop), 'nearby')).toBe(gain);
    }
  });

  it('there is one grocery, best near the street, and it feeds homes five floors away', () => {
    const state = late([]);
    const home = add(state, 'apartment', 7, 0);
    for (let f = 2; f <= 7; f++) add(state, 'elevator', f, SHAFT_COL);
    add(state, 'grocery', 2, 6);
    expect(factorValue(moodReport(unitsOf(state), home), 'nearby')).toBe(TUNING.homeFood);
    expect(canPlace(unitsOf(state), 'grocery', 4, 6).reason).toBe('One grocery per tower.');
  });

  it('a penthouse goes on the top floor only, and minds being built over', () => {
    const state = late([]);
    for (let f = 2; f <= 5; f++) add(state, 'elevator', f, SHAFT_COL);
    expect(canPlace(unitsOf(state), 'penthouse', 4, 0).ok).toBe(false);
    expect(canPlace(unitsOf(state), 'penthouse', 5, 0).ok).toBe(true);
    const flat = add(state, 'penthouse', 5, 0);
    expect(factorValue(moodReport(unitsOf(state), flat), 'top')).toBe(0);
    add(state, 'elevator', 6, SHAFT_COL);
    expect(factorValue(moodReport(unitsOf(state), flat), 'top')).toBe(-TUNING.notOnTop);
  });

  it('a hotel fills differently from night to night, better with a better score', () => {
    const state = late([]);
    for (let f = 2; f <= 9; f++) add(state, 'elevator', f, SHAFT_COL);
    const high = add(state, 'hotel', 9, 0);
    const low = add(state, 'hotel', 2, 0);
    const nights: number[][] = [];
    for (let d = 0; d < 20; d++) {
      run(state, 1);
      nights.push([high.guests!, low.guests!]);
    }
    const sum = (i: number) => nights.reduce((a, n) => a + n[i], 0);
    expect(new Set(nights.map((n) => n[0])).size).toBeGreaterThan(1);
    expect(sum(0)).toBeGreaterThan(sum(1));
    expect(Math.max(...nights.flat())).toBeLessThanOrEqual(TUNING.hotelRooms);
  });
});

describe('over a whole game', () => {
  const games = [1, 7, 99].map((seed) => {
    const state = createGame(seed);
    const built = new Set<UnitKind>();
    let refused = 0;
    for (let h = 0; h < 32 * 24; h++) {
      const action = chooseAction(state);
      if (action && action.type !== 'wait') {
        if (!applyAction(state, action)) refused += 1;
        if (action.type === 'place') built.add(action.kind);
      }
      state.events = [];
      advance(state, 60);
    }
    return { state, when: state.unlocked, built, refused };
  });

  it('every late room arrives by itself, at least a day after anything else', () => {
    for (const g of games) {
      for (const kind of LATE_ROOMS) {
        expect(kindUnlocked(g.state, kind), kind).toBe(true);
        const before = Math.max(...Object.values(g.when).filter((m) => m < g.when[kind]));
        expect(g.when[kind] - before, kind).toBeGreaterThanOrEqual(MIN_PER_DAY);
        expect(g.when[kind]).toBeGreaterThan(g.when.toppedOut);
      }
    }
  });

  it('the bot tries every one of them, and keeps its tower out of trouble', () => {
    for (const g of games) {
      expect(g.refused).toBe(0);
      for (const kind of LATE_ROOMS) expect([...g.built], kind).toContain(kind);
      expect(unitsOf(g.state).filter((u) => u.closed || u.noticeDays > 0)).toHaveLength(0);
    }
  });
});

describe('saving', () => {
  it('keeps troubles and empty rooms, and gives whoever comes back a quiet day', () => {
    const mem = new Map<string, string>();
    const store: KeyValueStore = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) };
    const state = bigTower(['closing', 'daycare', 'lateRent']);
    for (const u of unitsOf(state)) u.rent = 'high';
    run(state, 1);
    state.events = [];
    state.nextTrouble = state.minute;
    saveGame(state, store);
    const loaded = loadGame(store)!;
    expect(unitsOf(loaded)).toEqual(unitsOf(state));
    expect(loaded.nextTrouble).toBe(state.minute + MIN_PER_DAY);
  });
});
