import { describe, expect, it } from 'vitest';
import { award, loadAlbum, moments, newAlbum, openWall, PHOTOS, saveAlbum, type Moment } from '../src/sim/album';
import { applyAction, chooseAction } from '../src/sim/bot';
import { MIN_PER_DAY } from '../src/sim/clock';
import { TUNING } from '../src/sim/defs';
import { advance, createGame } from '../src/sim/game';
import { moodReport } from '../src/sim/mood';
import { clearSave, saveGame, type KeyValueStore } from '../src/sim/save';
import type { GameEvent, GameState, PhotoId, Unit, UnitKind } from '../src/sim/types';

function memory(): KeyValueStore {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

function add(state: GameState, kind: UnitKind, floor: number, col: number, name?: string, sinceDay = 1): Unit {
  const tower = state.towers[0];
  const unit: Unit = { id: tower.nextId++, kind, floor, col, mood: 50, tenant: name ? { name, sinceDay } : null, noticeDays: 0, depositPaid: !!name, rent: 'normal' };
  tower.units.push(unit);
  return unit;
}

/** A game with the clock standing at an exact hour. */
function at(day: number, hour: number): GameState {
  const state = createGame(1);
  state.minute = (day - 1) * MIN_PER_DAY + hour * 60;
  return state;
}

const ids = (list: readonly Moment[]) => list.map((m) => m.photo);
const movein = (u: Unit, deposit = 0): GameEvent => ({ type: 'movein', unitId: u.id, name: 'The Ito family', deposit });
const openAlbum = () => {
  const album = newAlbum();
  openWall(album, at(10, 0));
  return album;
};

describe('what earns a photo', () => {
  it('families that share a name: two are cousins, three are a reunion', () => {
    const state = at(3, 0);
    add(state, 'apartment', 2, 0, 'The Ito family', 2);
    add(state, 'apartment', 2, 2, 'The Kim family', 2);
    expect(ids(moments(state, []))).toEqual([]);
    add(state, 'apartment', 3, 0, 'The Ito family', 2);
    expect(ids(moments(state, []))).toEqual(['cousins']);
    add(state, 'apartment', 3, 2, 'The Ito family', 2);
    const found = moments(state, []);
    expect(ids(found).sort()).toEqual(['cousins', 'reunion']);
    expect(found[0].who).toBe('The Ito family');
  });

  it('two offices with the same name are not cousins', () => {
    const state = at(3, 0);
    add(state, 'office', 2, 0, 'Lumen Labs', 2);
    add(state, 'office', 3, 0, 'Lumen Labs', 2);
    expect(moments(state, [])).toEqual([]);
  });

  it('a family that stays ten days', () => {
    const state = at(11, 0);
    add(state, 'apartment', 2, 0, 'The Ito family', 2);
    expect(ids(moments(state, []))).toEqual([]);
    state.minute += MIN_PER_DAY;
    expect(ids(moments(state, []))).toEqual(['oldFriends']);
  });

  it('a restaurant with a perfect score, and only that', () => {
    const state = at(9, 0);
    const table = add(state, 'restaurant', 10, 0);
    table.mood = 99;
    expect(moments(state, [])).toEqual([]);
    table.mood = 100;
    expect(moments(state, [])[0]).toMatchObject({ photo: 'bestTable', who: 'Restaurant 10A', unitId: table.id, lasting: true });
  });

  it('a perfect restaurant can really be built', () => {
    const state = at(9, 0);
    for (let floor = 2; floor <= 11; floor++) add(state, 'elevator', floor, 5);
    for (let floor = 2; floor <= 8; floor++) for (const col of [0, 2, 6, 8]) add(state, 'apartment', floor, col, `Family ${floor}-${col}`);
    add(state, 'garden', 9, 0);
    const table = add(state, 'restaurant', 10, 0);
    expect(moodReport(state.towers[0].units, table)?.total).toBe(100);
  });

  it('moving in at midnight, or on floor 11 at 11', () => {
    const night = at(9, 0);
    expect(ids(moments(night, [movein(add(night, 'apartment', 2, 0))]))).toEqual(['nightOwls']);
    const late = at(9, 11);
    expect(ids(moments(late, [movein(add(late, 'apartment', 11, 0))]))).toEqual(['elevenEleven']);
    expect(ids(moments(late, [movein(add(late, 'apartment', 10, 0))]))).toEqual([]);
    const later = at(9, 12);
    expect(ids(moments(later, [movein(add(later, 'apartment', 11, 0))]))).toEqual([]);
  });

  it('a tenant who had given notice and cheers up', () => {
    const state = at(5, 23);
    const home = add(state, 'apartment', 2, 0, 'The Ito family', 2);
    home.noticeDays = 2;
    home.mood = 70;
    state.events = [];
    advance(state, 60);
    expect(home.noticeDays).toBe(0);
    expect(state.events.filter((e) => e.type === 'moment')).toMatchObject([{ photo: 'changedMind', who: 'The Ito family', unitId: home.id }]);
  });

  it('money earned in an hour, a day and a week', () => {
    const noon = at(9, 13);
    const home = add(noon, 'apartment', 2, 0);
    expect(ids(moments(noon, [], TUNING.busyHour - 1))).toEqual([]);
    expect(ids(moments(noon, [], TUNING.busyHour))).toEqual(['busyHour']);
    // A deposit in the same hour counts too.
    expect(ids(moments(noon, [movein(home, 5_000)], TUNING.busyHour - 5_000))).toEqual(['busyHour']);

    const night = at(9, 0);
    night.lastDay = { day: 8, income: TUNING.bigDay - 1, upkeep: 0 };
    expect(ids(moments(night, []))).toEqual([]);
    night.lastDay.income = TUNING.bigDay;
    expect(moments(night, [])[0]).toMatchObject({ photo: 'bigDay', day: 8 });

    night.lastDay = null;
    night.week = Array(6).fill(TUNING.goldenWeek);
    expect(ids(moments(night, []))).toEqual([]);
    night.week = Array(7).fill(TUNING.goldenWeek / 7);
    expect(ids(moments(night, []))).toEqual(['goldenWeek']);
  });

  it('the game keeps the last seven days of income, and no more', () => {
    const state = createGame(1);
    advance(state, 10 * MIN_PER_DAY);
    expect(state.week).toHaveLength(7);
  });
});

describe('the lobby wall', () => {
  const lasting = (photo: PhotoId): Moment => ({ type: 'moment', photo, who: '', unitId: null, day: 11, lasting: true });
  const once = (photo: PhotoId): Moment => ({ ...lasting(photo), lasting: false });

  it('earns nothing until it opens, then starts with one photo', () => {
    const album = newAlbum();
    expect(award(album, [once('nightOwls')])).toEqual([]);
    const state = at(9, 5);
    state.unlocked.toppedOut = 6 * MIN_PER_DAY + 100;
    expect(openWall(album, state)).toBe(true);
    expect(album.photos).toEqual([{ id: 'toppingOut', day: 7, who: '' }]);
    expect(openWall(album, state)).toBe(false);
    expect(album.photos).toHaveLength(1);
  });

  it('puts up one lasting photo a night, and every sudden one', () => {
    const album = openAlbum();
    const night = [lasting('oldFriends'), once('nightOwls'), lasting('cousins'), lasting('bigDay')];
    expect(ids(award(album, night)).sort()).toEqual(['bigDay', 'nightOwls']);
    expect(ids(award(album, night))).toEqual(['cousins']);
    expect(ids(award(album, night))).toEqual(['oldFriends']);
    expect(award(album, night)).toEqual([]);
  });

  it('outlives the tower, and shrugs off a damaged save', () => {
    const store = memory();
    const album = openAlbum();
    award(album, [once('elevenEleven')]);
    saveAlbum(album, store);
    saveGame(createGame(1), store);
    clearSave(store);
    expect(loadAlbum(store)).toEqual(album);
    store.setItem('eleventowers.album.v1', '{oops');
    expect(loadAlbum(store)).toEqual(newAlbum());
    store.setItem('eleventowers.album.v1', JSON.stringify({ ...album, photos: [...album.photos, album.photos[0], { id: 'unknown', day: 1, who: '' }] }));
    expect(loadAlbum(store).photos).toEqual(album.photos);
  });

  it('gives every photo a short name', () => {
    for (const p of PHOTOS) expect(p.name.split(' ').length).toBeLessThanOrEqual(3);
  });
});

describe('photos over whole games', () => {
  const games = [1, 7, 99, 2024, 12345, 5, 31, 808].map((seed) => {
    const state = createGame(seed);
    const album = newAlbum();
    const when: Partial<Record<PhotoId, number>> = {};
    let opened = 0;
    let most = 0;
    let topped = 0;
    for (let hour = 0; hour < 30 * 24; hour++) {
      const action = chooseAction(state);
      if (action && action.type !== 'wait') applyAction(state, action);
      state.events = [];
      advance(state, 60);
      const day = Math.floor(state.minute / MIN_PER_DAY) + 1;
      if (!topped && state.towers[0].toppedOut) topped = day;
      if (state.events.some((e) => e.type === 'unlock' && e.step === 'album')) {
        openWall(album, state);
        opened = day;
      }
      const got = award(album, state.events.filter((e) => e.type === 'moment'));
      most = Math.max(most, got.length);
      for (const m of got) when[m.photo] = day;
    }
    return { seed, album, when, opened, topped, most };
  });

  it('the wall opens two or three days after topping out', () => {
    for (const g of games) {
      expect(g.opened - g.topped).toBeGreaterThanOrEqual(2);
      expect(g.opened - g.topped).toBeLessThanOrEqual(4);
    }
  });

  it('an ordinary tower earns some photos but never all, and not in one burst', () => {
    for (const g of games) {
      expect(g.album.photos.length).toBeGreaterThanOrEqual(4);
      expect(g.album.photos.length).toBeLessThan(PHOTOS.length);
      expect(g.most).toBeLessThanOrEqual(2);
      // Eleven floors are not enough for the big money. That takes the rooms that come after topping out.
      if (g.when.goldenWeek) expect(g.when.goldenWeek - g.topped).toBeGreaterThan(10);
    }
  });
});
