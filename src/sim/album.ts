// Photos on the lobby wall: small surprises that come from playing, never from a checklist.
// The rules here only notice things. The album itself outlives any one tower, so it is
// saved apart from the game and "Start over" leaves it alone.

import { dayOf, hourOf } from './clock';
import { DEFS, TUNING as T } from './defs';
import { unitLabel } from './grid';
import { isGrand, towerOf } from './queries';
import type { KeyValueStore } from './save';
import type { GameEvent, GameState, PhotoId, Unit } from './types';

export interface PhotoDef {
  id: PhotoId;
  name: string;
  line: string;
}

/** Also the order in which photos are handed out when several are due on the same night. */
export const PHOTOS: PhotoDef[] = [
  { id: 'toppingOut', name: 'Topping Out', line: 'Your tower reached floor 11.' },
  { id: 'grandOpening', name: 'Grand Opening', line: 'Your lobby got a high ceiling.' },
  { id: 'bigDay', name: 'Big Day', line: 'You earned $200k in one day.' },
  { id: 'bestTable', name: 'Best Table', line: 'Your restaurant scored 100.' },
  { id: 'cousins', name: 'Cousins', line: 'Two families with the same name.' },
  { id: 'oldFriends', name: 'Old Friends', line: 'A family has lived here 10 days.' },
  { id: 'goldenWeek', name: 'Golden Week', line: 'You earned $1.75 million in 7 days.' },
  { id: 'reunion', name: 'Family Reunion', line: 'Three families with the same name!' },
  { id: 'changedMind', name: 'Changed Their Mind', line: 'Someone was leaving, then stayed.' },
  { id: 'nightOwls', name: 'Night Owls', line: 'Someone moved in at midnight.' },
  { id: 'elevenEleven', name: 'Eleven Eleven', line: "Floor 11, at 11 o'clock." },
  { id: 'busyHour', name: 'Busy Hour', line: 'You earned $18k in one hour.' },
];

export interface Photo {
  id: PhotoId;
  /** The game day it happened. */
  day: number;
  /** Who or where, e.g. "The Rossi family". May be empty. */
  who: string;
}

export interface Album {
  version: 1;
  /** The wall shows once the first photo has gone up, and stays for every later tower. */
  open: boolean;
  /** In the order they were earned. */
  photos: Photo[];
  /** How many of the newest the player has not looked at yet. */
  fresh: number;
}

export type Moment = Extract<GameEvent, { type: 'moment' }>;

/** Families that share a name, largest group first. */
function namesakes(units: readonly Unit[]): Unit[][] {
  const byName = new Map<string, Unit[]>();
  for (const u of units) {
    if (DEFS[u.kind].role !== 'home' || !u.tenant) continue;
    const group = byName.get(u.tenant.name);
    if (group) group.push(u);
    else byName.set(u.tenant.name, [u]);
  }
  return [...byName.values()].sort((a, b) => b.length - a.length);
}

/**
 * Everything worth a photo as the clock strikes an hour. `happened` is what this hour did and
 * `rent` is what the hour that just ended brought in, before deposits.
 * Lasting things (a family that has stayed) are only looked at once a night.
 */
export function moments(state: GameState, happened: readonly GameEvent[], rent = 0): Moment[] {
  const units = towerOf(state).units;
  const hour = hourOf(state.minute);
  const day = dayOf(state.minute);
  const out: Moment[] = [];
  const add = (photo: PhotoId, who: string, unitId: number | null, lasting = false, on = day) =>
    void out.push({ type: 'moment', photo, who, unitId, day: on, lasting });

  let earned = rent;
  for (const e of happened) {
    if (e.type === 'movein') {
      earned += e.deposit;
      const unit = units.find((u) => u.id === e.unitId);
      if (hour === 0) add('nightOwls', e.name, e.unitId);
      if (hour === 11 && unit?.floor === 11) add('elevenEleven', e.name, e.unitId);
    } else if (e.type === 'stayed') {
      add('changedMind', e.name, e.unitId);
    }
  }
  if (earned >= T.busyHour) add('busyHour', '', null, false, hour === 0 ? day - 1 : day);
  if (hour !== 0) return out;

  // Midnight has just closed the books on the day before.
  const week = state.week ?? [];
  if (isGrand(units)) add('grandOpening', '', units.find((u) => u.kind === 'lobby')!.id, true, day - 1);
  if (state.lastDay && state.lastDay.income >= T.bigDay) add('bigDay', '', null, true, state.lastDay.day);
  if (week.length === 7 && week.reduce((a, b) => a + b, 0) >= T.goldenWeek) add('goldenWeek', '', null, true, day - 1);
  const table = units.find((u) => u.kind === 'restaurant' && u.mood >= 99.5);
  if (table) add('bestTable', `Restaurant ${unitLabel(units, table)}`, table.id, true);
  const [family] = namesakes(units);
  if (family?.length >= 2) add('cousins', family[0].tenant!.name, family[0].id, true);
  if (family?.length >= 3) add('reunion', family[0].tenant!.name, family[0].id, true);
  const old = units.find((u) => DEFS[u.kind].role === 'home' && u.tenant && day - u.tenant.sinceDay >= T.oldFriendDays);
  if (old) add('oldFriends', old.tenant!.name, old.id, true);
  return out;
}

export function newAlbum(): Album {
  return { version: 1, open: false, photos: [], fresh: 0 };
}

export function hasPhoto(album: Album, id: PhotoId): boolean {
  return album.photos.some((p) => p.id === id);
}

export function photoDef(id: PhotoId): PhotoDef {
  return PHOTOS.find((p) => p.id === id)!;
}

/** Puts up the first photo. Does nothing if the wall is already there from an earlier tower. */
export function openWall(album: Album, state: GameState): boolean {
  if (album.open) return false;
  album.open = true;
  album.photos.push({ id: 'toppingOut', day: dayOf(state.unlocked.toppedOut ?? state.minute), who: '' });
  album.fresh += 1;
  return true;
}

/**
 * Adds the photos these moments earned and returns the ones that are new. Each photo goes
 * up once, ever. A moment counts whenever it happens; of the lasting things only one goes
 * up a night, so a grown tower does not fill the wall in one go.
 */
export function award(album: Album, seen: readonly Moment[]): Moment[] {
  if (!album.open) return [];
  const rank = (m: Moment) => PHOTOS.findIndex((p) => p.id === m.photo);
  const fresh: Moment[] = [];
  let lasting = false;
  for (const m of [...seen].sort((a, b) => rank(a) - rank(b))) {
    if (hasPhoto(album, m.photo) || (m.lasting && lasting)) continue;
    if (m.lasting) lasting = true;
    album.photos.push({ id: m.photo, day: m.day, who: m.who });
    album.fresh += 1;
    fresh.push(m);
  }
  return fresh;
}

const KEY = 'eleventowers.album.v1';

export function saveAlbum(album: Album, store: KeyValueStore): void {
  store.setItem(KEY, JSON.stringify(album));
}

export function loadAlbum(store: KeyValueStore): Album {
  try {
    const data = JSON.parse(store.getItem(KEY) ?? 'null') as Album | null;
    if (!data || data.version !== 1 || !Array.isArray(data.photos)) return newAlbum();
    // A photo this version does not know (or a repeat) is left out rather than breaking the wall.
    const photos = data.photos.filter((p, i, all) => PHOTOS.some((d) => d.id === p.id) && all.findIndex((q) => q.id === p.id) === i);
    return { version: 1, open: !!data.open, photos, fresh: Math.max(0, Math.min(photos.length, Number(data.fresh) || 0)) };
  } catch {
    return newAlbum();
  }
}
