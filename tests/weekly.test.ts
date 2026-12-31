import { describe, expect, it } from 'vitest';
import { applyAction, chooseAction } from '../src/sim/bot';
import { MIN_PER_DAY } from '../src/sim/clock';
import { TUNING } from '../src/sim/defs';
import { advance, createGame, setRent, weeklyGift } from '../src/sim/game';
import { moodReport } from '../src/sim/mood';
import { rideFor, unitsOf } from '../src/sim/queries';
import type { KeyValueStore } from '../src/sim/save';
import type { GameState, Unit } from '../src/sim/types';
import {
  addDays, boardDue, dayKey, doneToday, isFull, keepsakeLine, loadCard, MISSION_IDS, newCard, newTower, note, openBoard, possible, saveCard, stamps, swap,
  turnPage, weekOf, type Mission, type MissionId, type WeekCard,
} from '../src/sim/weekly';

const MONDAY = '2027-01-04';

/** A bot's game after some days, kept so each age is only played once. */
const ages = new Map<string, string>();
function grown(days: number, seed = 5): GameState {
  const key = `${days}/${seed}`;
  if (!ages.has(key)) {
    const state = createGame(seed);
    while (state.minute < days * MIN_PER_DAY) {
      const a = chooseAction(state);
      if (a) applyAction(state, a);
      advance(state, 30);
      state.events = [];
    }
    ages.set(key, JSON.stringify(state));
  }
  return JSON.parse(ages.get(key)!) as GameState;
}

function opened(state: GameState, today = MONDAY): WeekCard {
  const card = newCard();
  turnPage(card, state, today);
  openBoard(card, state, today);
  return card;
}

/** Says hello to everyone until the opening mission is done. */
function hello(card: WeekCard, state: GameState, today: string) {
  let last = note(card, state, { type: 'hour' }, today);
  for (const unit of unitsOf(state)) if (unit.tenant && card.mission) last = note(card, state, { type: 'tap', unit }, today);
  return last;
}

/** Puts one particular mission on the board. */
function give(card: WeekCard, mission: Partial<Mission> & { id: MissionId }): void {
  card.mission = { text: 'x', goal: 1, seen: [], ...mission };
}

const finish = (card: WeekCard, state: GameState, today: string) => {
  give(card, { id: 'evening' });
  state.minute = Math.floor(state.minute / MIN_PER_DAY) * MIN_PER_DAY + 19 * 60;
  return note(card, state, { type: 'hour' }, today);
};

describe('days and weeks', () => {
  it('the day turns at four in the morning', () => {
    expect(dayKey(new Date(2027, 0, 5, 3, 59))).toBe('2027-01-04');
    expect(dayKey(new Date(2027, 0, 5, 4, 0))).toBe('2027-01-05');
    expect(dayKey(new Date(2027, 0, 1, 1, 0))).toBe('2026-12-31');
  });
  it('the week starts on Monday, across a new year too', () => {
    expect(weekOf('2027-01-04')).toBe('2027-01-04');
    expect(weekOf('2027-01-10')).toBe('2027-01-04');
    expect(weekOf('2027-01-01')).toBe('2026-12-28');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
  });
});

describe('the weekly card', () => {
  it('gives one check-off a day, and five fill it', () => {
    const state = grown(6);
    const card = opened(state);
    expect(card.mission!.id).toBe('hello');
    expect(hello(card, state, MONDAY)).toBe('done');
    expect(stamps(card, MONDAY)).toBe(1);
    // Nothing more today, however often they come back.
    expect(turnPage(card, state, MONDAY)).toBe(false);
    expect(card.mission).toBeNull();
    const results = [1, 3, 4, 6].map((d) => {
      const day = addDays(MONDAY, d);
      expect(turnPage(card, state, day)).toBe(true);
      return finish(card, state, day);
    });
    expect(results).toEqual(['done', 'done', 'done', 'full']);
    expect(card.filled).toBe(1);
  });

  it('asks nothing more once full, then starts blank on Monday', () => {
    const state = grown(6);
    const card = opened(state);
    for (let d = 0; d < 5; d++) {
      turnPage(card, state, addDays(MONDAY, d));
      finish(card, state, addDays(MONDAY, d));
    }
    const saturday = addDays(MONDAY, 5);
    expect(isFull(card, saturday)).toBe(true);
    expect(turnPage(card, state, saturday)).toBe(false);
    expect(card.mission).toBeNull();
    const next = addDays(MONDAY, 7);
    expect(turnPage(card, state, next)).toBe(true);
    expect(stamps(card, next)).toBe(0);
    expect(card.filled).toBe(1);
  });

  it('an unfinished card costs nothing: the next one is simply blank', () => {
    const state = grown(6);
    const card = opened(state);
    finish(card, state, MONDAY);
    const next = addDays(MONDAY, 9);
    expect(turnPage(card, state, next)).toBe(true);
    expect(stamps(card, next)).toBe(0);
    expect(card.filled).toBe(0);
  });

  it('a clock put back earns nothing extra, and one that ran ahead locks nobody out', () => {
    const state = grown(6);
    const card = opened(state, '2027-01-06');
    finish(card, state, '2027-01-06');
    expect(turnPage(card, state, '2027-01-05')).toBe(false);
    expect(doneToday(card, '2027-01-05')).toBe(true);

    const ahead = opened(state, '2027-03-01');
    finish(ahead, state, '2027-03-01');
    turnPage(ahead, state, MONDAY);
    expect(turnPage(ahead, state, addDays(MONDAY, 1))).toBe(true);
    expect(finish(ahead, state, addDays(MONDAY, 1))).toBe('done');
  });

  it('can be swapped once a day', () => {
    const state = grown(6);
    const card = opened(state);
    expect(swap(card, state, MONDAY)).toBe(true);
    expect(card.mission!.id).not.toBe('hello');
    expect(swap(card, state, MONDAY)).toBe(false);
  });

  it('the board waits for a second visit, or for a quiet spell on day 5', () => {
    const state = grown(3);
    const card = newCard();
    turnPage(card, state, MONDAY);
    expect(boardDue(card, state, MONDAY)).toBe(false);
    expect(boardDue(card, state, addDays(MONDAY, 1))).toBe(true);
    expect(boardDue(card, createGame(1), addDays(MONDAY, 1))).toBe(false);
    const later = grown(6);
    later.minute += 240;
    expect(boardDue(card, later, MONDAY)).toBe(true);
  });

  it('the gift is cash, not income', () => {
    const state = createGame(1);
    const before = state.cash;
    expect(weeklyGift(state)).toBe(TUNING.weeklyGift);
    expect(state.cash).toBe(before + TUNING.weeklyGift);
    expect(state.today.income).toBe(0);
  });

  it('is kept between visits, and a damaged save starts a new one', () => {
    const map = new Map<string, string>();
    const store: KeyValueStore = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
    const card = opened(grown(6));
    saveCard(card, store);
    expect(loadCard(store)).toEqual(card);
    const [key] = [...map.keys()];
    for (const bad of ['nonsense', '{"version":1,"marks":"x","mission":{"id":"gone"},"recent":[null]}', '{"version":9}']) {
      map.set(key, bad);
      const got = loadCard(store);
      expect(got.mission).toBeNull();
      expect(got.marks).toEqual([]);
    }
  });

  it('names every keepsake once plain and once in gold', () => {
    expect(keepsakeLine(1)).toBe('a fish tank');
    expect(keepsakeLine(9)).toBe('a golden fish tank');
    expect(keepsakeLine(17)).toBe('');
  });
});

describe('missions', () => {
  const unit = (state: GameState, test: (u: Unit) => boolean) => unitsOf(state).find(test)!;

  it('every tower always has something it can do', () => {
    const counts = [0, 1, 2, 4, 6, 9, 14].map((d) => [d, possible(grown(d)).length]);
    expect(possible(createGame(1)).length).toBeGreaterThanOrEqual(3);
    for (const [d, n] of counts) expect(n, `day ${d}`).toBeGreaterThanOrEqual(d >= 4 ? 9 : 3);
  });

  it('over eight weeks: possible when given, never the same sort twice running, no repeat within five days', () => {
    for (const age of [6, 14]) {
      const state = grown(age);
      const card = opened(state);
      card.marks = [];
      const got: MissionId[] = [];
      for (let d = 1; d <= 56; d++) {
        const day = addDays(MONDAY, d);
        turnPage(card, state, day);
        expect(possible(state)).toContain(card.mission!.id);
        got.push(card.mission!.id);
      }
      for (let i = 1; i < got.length; i++) expect(got[i], `day ${i}`).not.toBe(got[i - 1]);
      expect(new Set(got).size).toBeGreaterThanOrEqual(6);
      // The same day always asks the same thing.
      const again = { ...card, day: '', mission: null, recent: card.recent.slice(0, -1) };
      turnPage(again, state, addDays(MONDAY, 56));
      expect(again.mission).toEqual(card.mission);
    }
  });

  it('build two rooms: an undone one does not count', () => {
    const state = grown(6);
    const card = opened(state);
    give(card, { id: 'build', goal: 2 });
    const [a, b, c] = [901, 902, 903].map((id) => ({ ...unit(state, (u) => u.kind === 'apartment'), id }));
    expect(note(card, state, { type: 'place', unit: a }, MONDAY)).toBe('step');
    note(card, state, { type: 'undo', id: a.id }, MONDAY);
    expect(note(card, state, { type: 'place', unit: b }, MONDAY)).toBe('step');
    expect(note(card, state, { type: 'place', unit: { ...c, kind: 'elevator' } }, MONDAY)).toBe('none');
    expect(note(card, state, { type: 'place', unit: c }, MONDAY)).toBe('done');
  });

  it('cheer someone up: lower rent does it, raising it and putting it back does not', () => {
    const state = grown(9);
    const feels = (x: Unit) => moodReport(unitsOf(state), x, rideFor(state))!.total;
    const u = unit(state, (x) => x.kind === 'apartment' && !!x.tenant && x.rent === 'normal' && feels(x) <= 92);
    const card = newCard();
    turnPage(card, state, MONDAY);
    openBoard(card, state, MONDAY);
    const rent = (to: 'low' | 'normal' | 'high') => {
      const from = u.rent;
      setRent(state, u.id, to);
      return note(card, state, { type: 'rent', id: u.id, from, to }, MONDAY);
    };
    // Begin the mission the way the game does, so it remembers how everyone felt.
    for (let d = 1; card.mission?.id !== 'cheer' && d < 60; d++) turnPage(card, state, addDays(MONDAY, d));
    expect(card.mission!.id).toBe('cheer');
    expect(card.mission!.moods![u.id]).toBe(feels(u));
    expect(rent('high')).toBe('none');
    expect(rent('normal')).toBe('none');
    expect(rent('low')).toBe('done');
  });

  it('raise a rent: judged at midnight, and only if they are still happy', () => {
    const state = grown(9);
    const feels = (x: Unit) => moodReport(unitsOf(state), x, rideFor(state))!.total;
    const u = unit(state, (x) => x.kind === 'apartment' && !!x.tenant && x.rent === 'normal' && feels(x) >= 70);
    const at = (hour: number) => (state.minute = 20 * MIN_PER_DAY + hour * 60);
    const card = opened(state);
    give(card, { id: 'raise' });
    u.rent = 'high';
    note(card, state, { type: 'rent', id: u.id, from: 'normal', to: 'high' }, MONDAY);
    at(22);
    expect(note(card, state, { type: 'hour' }, MONDAY)).toBe('none');
    at(24);
    u.mood = 50;
    expect(note(card, state, { type: 'hour' }, MONDAY)).toBe('none');
    u.mood = 70;
    expect(note(card, state, { type: 'hour' }, MONDAY)).toBe('done');
  });

  it('the finds and visits look at the right room', () => {
    const state = grown(9);
    const card = opened(state);
    const tap = (u: Unit) => note(card, state, { type: 'tap', unit: u }, MONDAY);
    const homes = unitsOf(state).filter((u) => u.kind === 'apartment' && u.tenant);
    homes.forEach((u, i) => (u.mood = 60 + i));
    homes.forEach((u, i) => (u.tenant!.sinceDay = 3 + i));
    give(card, { id: 'happiest' });
    expect(tap(homes[0])).toBe('none');
    expect(tap(homes[homes.length - 1])).toBe('done');
    card.marks = [];
    give(card, { id: 'longest' });
    expect(tap(homes[1])).toBe('none');
    expect(tap(homes[0])).toBe('done');
    card.marks = [];
    give(card, { id: 'dinner' });
    const table = unit(state, (u) => u.kind === 'restaurant');
    state.minute = 20 * MIN_PER_DAY + 12 * 60;
    expect(tap(table)).toBe('none');
    state.minute += 7 * 60;
    expect(tap(table)).toBe('done');
  });

  it('a mission that stops being possible is traded for another, and the swap is kept', () => {
    const state = grown(9);
    const card = opened(state);
    give(card, { id: 'firm', names: ['Nobody & Sons'] });
    note(card, state, { type: 'hour' }, MONDAY);
    expect(card.mission!.id).not.toBe('firm');
    expect(card.swapped).toBe(false);
    newTower(card, createGame(2), MONDAY);
    expect(possible(createGame(2))).toContain(card.mission!.id);
  });

  it('checking what is possible is quick enough to do every hour', () => {
    const state = grown(14);
    const start = performance.now();
    for (let i = 0; i < 5; i++) possible(state);
    const each = (performance.now() - start) / 5;
    expect(each).toBeLessThan(250);
  });

  it('knows sixteen missions', () => expect(MISSION_IDS).toHaveLength(16));
});
