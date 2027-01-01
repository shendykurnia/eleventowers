// The weekly card: one small mission a day, five check-offs fill the card, and a blank card
// starts every Monday. Two days a week are free, nothing is ever marked as missed, and an
// unfinished card costs nothing. Like the photo wall it belongs to the player, not to a
// tower, so it is saved apart from the game.
//
// Dates here are strings such as "2026-12-31", in the player's own time, and always passed
// in, so the rules can be tested without waiting a week.

import { hourOf } from './clock';
import { DEFS, TUNING as T } from './defs';
import { canAddFloor, canMove, canSetRent, moveCost } from './game';
import { builtFloors, canPlace, COLS, elevatorTop, isRoom, LOBBY_FLOOR, MAX_FLOORS, SHAFT_COL, spareCells, topRoom } from './grid';
import { allReports, factorValue, moodReport } from './mood';
import { hasFeature, isUnlocked, kindUnlocked } from './onboarding';
import { needsTenant, rideFor, unitsOf } from './queries';
import type { KeyValueStore } from './save';
import type { GameState, RentLevel, Unit, UnitKind } from './types';

export const PER_CARD = 5;

// ---------- days and weeks ----------

/** The day turns at four in the morning, so one late evening is not two visits. */
const DAY_TURNS_AT = 4;
const DAY_MS = 86_400_000;

function toKey(utc: number): string {
  return new Date(utc).toISOString().slice(0, 10);
}

function toUtc(key: string): number {
  return Date.parse(`${key}T00:00:00Z`);
}

/** Which day a moment belongs to, in the player's own time. */
export function dayKey(now: Date): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() - DAY_TURNS_AT, now.getMinutes());
  return toKey(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

export function addDays(key: string, days: number): string {
  return toKey(toUtc(key) + days * DAY_MS);
}

/** The Monday of the week a day is in. */
export function weekOf(key: string): string {
  return addDays(key, -((new Date(toUtc(key)).getUTCDay() + 6) % 7));
}

// ---------- missions ----------

export type MissionId =
  | 'build'
  | 'newFloor'
  | 'welcome'
  | 'spare'
  | 'better'
  | 'cheer'
  | 'raise'
  | 'hello'
  | 'families'
  | 'firm'
  | 'longest'
  | 'happiest'
  | 'noisy'
  | 'dinner'
  | 'early'
  | 'evening';

type MissionType = 'build' | 'care' | 'find' | 'time';

export interface Mission {
  id: MissionId;
  text: string;
  /** How many it takes, and what has counted so far (unit ids, or names). */
  goal: number;
  seen: (number | string)[];
  /** Who to look for. */
  names?: string[];
  /** The highest floor with a room when the mission began. */
  top?: number;
  /** How each tenant was going to feel when the mission began. */
  moods?: Record<number, number>;
}

/** Things the player does, and the clock, as far as missions care. */
export type Signal =
  | { type: 'tap'; unit: Unit }
  | { type: 'place'; unit: Unit }
  | { type: 'undo'; id: number }
  /** `gain` is how much better the room will feel in its new place. */
  | { type: 'move'; gain: number }
  | { type: 'rent'; id: number; from: RentLevel; to: RentLevel }
  | { type: 'movein'; id: number }
  /** The clock struck an hour. */
  | { type: 'hour' };

interface MissionDef {
  type: MissionType;
  text: string;
  goal?: number;
  /** Can it be done in this tower? `m` is set when it is already under way; then being short of cash is no reason to drop it. */
  can: (s: GameState, m?: Mission) => boolean;
  begin?: (s: GameState, rand: () => number) => Partial<Mission>;
  /** What this adds to `seen`, or true when that settles the whole mission. */
  on: (s: GameState, m: Mission, e: Signal) => number | string | boolean | void;
}

const RENTS: RentLevel[] = ['low', 'normal', 'high'];

const isHome = (u: Unit) => DEFS[u.kind].role === 'home';
const homes = (s: GameState) => unitsOf(s).filter((u) => isHome(u) && u.tenant);
const tenants = (s: GameState) => unitsOf(s).filter((u) => u.tenant);
const names = (list: readonly Unit[]) => [...new Set(list.map((u) => u.tenant!.name))];
const hears = (s: GameState, u: Unit) => isHome(u) && factorValue(moodReport(unitsOf(s), u), 'quiet') < 0;

/** Cash in hand now or by this time tomorrow. */
function purse(s: GameState): number {
  return s.cash + Math.max(0, s.lastDay ? s.lastDay.income - s.lastDay.upkeep : 0);
}

function ghost(id: number, kind: UnitKind, floor: number, col: number): Unit {
  return { id, kind, floor, col, mood: 50, tenant: null, noticeDays: 0, depositPaid: false, rent: 'normal' };
}

/** What it would take to have rooms on this floor: any floors and elevator still missing. Null if it cannot be had yet. */
function reachFloor(s: GameState, floor: number): { units: Unit[]; cost: number } | null {
  const units = [...unitsOf(s)];
  let cost = 0;
  if (floor > MAX_FLOORS) return null;
  if (floor > builtFloors(units) && !canAddFloor(s).ok) return null;
  for (let f = builtFloors(units) + 1; f <= floor; f++) {
    units.push(ghost(-100 - f, 'floor', f, 0));
    cost += DEFS.floor.cost;
  }
  if (floor >= T.elevatorNeededFrom) {
    if (!kindUnlocked(s, 'elevator')) return null;
    for (let f = elevatorTop(units) + 1; f <= floor; f++) {
      units.push(ghost(-200 - f, 'elevator', f, SHAFT_COL));
      cost += DEFS.elevator.cost;
    }
  }
  return { units, cost };
}

/** How many more homes would fit, up to `want`, counting only spots where they would feel at least this good. */
function countSpots(s: GameState, from: readonly Unit[], want: number, least: number): number {
  const units = [...from];
  const ride = rideFor(s);
  let found = 0;
  for (let floor = LOBBY_FLOOR + 1; floor <= MAX_FLOORS && found < want; floor++) {
    for (let col = 0; col < COLS && found < want; col++) {
      if (!canPlace(units, 'apartment', floor, col).ok) continue;
      const unit = ghost(-1 - found, 'apartment', floor, col);
      if (least > 0 && moodReport([...units, unit], unit, ride)!.total < least) continue;
      units.push(unit);
      found += 1;
    }
  }
  return found;
}

/** Is there room for this many more homes, on the floors there are or on one more, and the cash for them? */
function roomFor(s: GameState, want: number, short: boolean, least = 0): boolean {
  const homes = want * DEFS.apartment.cost;
  const paid = (extra: number) => short || purse(s) >= homes + extra;
  if (countSpots(s, unitsOf(s), want, least) >= want) return paid(0);
  const up = reachFloor(s, builtFloors(unitsOf(s)) + 1);
  return !!up && countSpots(s, up.units, want, least) >= want && paid(up.cost);
}

function canGoUp(s: GameState, short: boolean): boolean {
  const top = topRoom(unitsOf(s));
  const up = top < 2 ? null : reachFloor(s, top + 1);
  return !!up && (short || purse(s) >= up.cost + DEFS.apartment.cost);
}

function betterSpot(s: GameState, short: boolean): boolean {
  const units = unitsOf(s);
  const ride = rideFor(s);
  const reports = allReports(units, ride);
  // The least happy have the most to gain, so a spot is usually found on the first try.
  const list = units.filter((u) => reports.has(u.id)).sort((a, b) => reports.get(a.id)!.total - reports.get(b.id)!.total);
  for (const u of list) {
    if (!short && purse(s) < moveCost(u)) continue;
    for (let floor = LOBBY_FLOOR + 1; floor <= builtFloors(units); floor++) {
      for (let col = 0; col < COLS; col++) {
        if (!canMove(units, u, floor, col).ok) continue;
        const moved = { ...u, floor, col };
        const after = units.map((x) => (x.id === u.id ? moved : x));
        if (moodReport(after, moved, ride)!.total >= reports.get(u.id)!.total + 5) return true;
      }
    }
  }
  return false;
}

/** How everyone with a home or office here is heading to feel. */
function targets(s: GameState): Record<number, number> {
  const out: Record<number, number> = {};
  const reports = allReports(unitsOf(s), rideFor(s));
  for (const u of tenants(s)) out[u.id] = reports.get(u.id)!.total;
  return out;
}

const MISSIONS: Record<MissionId, MissionDef> = {
  build: {
    type: 'build',
    text: 'Build two rooms',
    goal: 2,
    can: (s, m) => roomFor(s, 2 - (m?.seen.length ?? 0), !!m),
    on: (_s, _m, e) => (e.type === 'place' && isRoom(e.unit) ? e.unit.id : undefined),
  },
  newFloor: {
    type: 'build',
    text: 'Put a room on a new floor',
    can: (s, m) => canGoUp(s, !!m),
    begin: (s) => ({ top: topRoom(unitsOf(s)) }),
    on: (_s, m, e) => e.type === 'place' && isRoom(e.unit) && e.unit.floor > (m.top ?? MAX_FLOORS),
  },
  welcome: {
    type: 'build',
    text: 'Welcome two new tenants',
    goal: 2,
    can: (s, m) => {
      const want = 2 - (m?.seen.length ?? 0);
      const reports = allReports(unitsOf(s), rideFor(s));
      const waiting = unitsOf(s).filter((u) => needsTenant(u.kind) && !u.tenant && !u.vacantUntil && reports.get(u.id)!.total >= T.happyAt).length;
      const more = Math.max(0, want - waiting);
      return more === 0 || roomFor(s, more, !!m, T.happyAt);
    },
    // The day is part of the mark, so a room that fills twice counts twice.
    on: (s, _m, e) => (e.type === 'movein' ? `${e.id}@${Math.floor(s.minute)}` : undefined),
  },
  spare: {
    type: 'build',
    text: 'Fill a spare cell',
    can: (s, m) =>
      kindUnlocked(s, 'kiosk') &&
      (!!m || purse(s) >= DEFS.kiosk.cost) &&
      spareCells(unitsOf(s)).some((c) => canPlace(unitsOf(s), 'kiosk', c.floor, c.col).ok),
    on: (_s, _m, e) => e.type === 'place' && (e.unit.kind === 'kiosk' || e.unit.kind === 'stairs'),
  },
  better: {
    type: 'care',
    text: 'Move a room somewhere better',
    can: (s, m) => betterSpot(s, !!m),
    on: (_s, _m, e) => e.type === 'move' && e.gain >= 5,
  },
  cheer: {
    type: 'care',
    text: 'Cheer someone up',
    can: (s, m) => {
      if (!hasFeature(s, 'rentDial')) return false;
      const now = targets(s);
      // Lower rent always works on someone who does not have the lowest yet.
      return tenants(s).some((u) => u.rent !== 'low' && now[u.id] + 8 >= (m?.moods?.[u.id] ?? now[u.id]) + 5 && (m?.moods?.[u.id] ?? now[u.id]) <= 92);
    },
    begin: (s) => ({ moods: targets(s) }),
    on: (s, m, e) => {
      if (e.type === 'tap' || e.type === 'movein') return;
      const now = targets(s);
      return tenants(s).some((u) => m.moods?.[u.id] !== undefined && now[u.id] >= m.moods[u.id] + 5);
    },
  },
  raise: {
    type: 'care',
    text: 'Raise a rent, keep them happy tonight',
    can: (s, m) => {
      if (!hasFeature(s, 'rentDial')) return false;
      const now = targets(s);
      if (m?.seen.length) return true;
      return tenants(s).some((u) => u.rent !== 'high' && canSetRent(s, u, 'high') && now[u.id] - 10 >= T.happyAt);
    },
    on: (s, m, e) => {
      if (e.type === 'rent') {
        m.seen = m.seen.filter((id) => id !== e.id);
        if (RENTS.indexOf(e.to) > RENTS.indexOf(e.from)) m.seen.push(e.id);
      }
      if (e.type !== 'hour' || hourOf(s.minute) !== 0) return;
      const now = targets(s);
      return tenants(s).some((u) => m.seen.includes(u.id) && now[u.id] >= T.happyAt && u.mood >= T.happyAt);
    },
  },
  hello: {
    type: 'find',
    text: 'Say hello to five tenants',
    goal: 5,
    can: (s) => tenants(s).length >= 5,
    on: (_s, _m, e) => (e.type === 'tap' && e.unit.tenant ? e.unit.id : undefined),
  },
  families: {
    type: 'find',
    text: '',
    goal: 3,
    can: (s, m) => {
      const here = names(homes(s));
      return m ? m.names!.every((n) => m.seen.includes(n) || here.includes(n)) : here.length >= 4;
    },
    begin: (s, rand) => {
      const pool = names(homes(s));
      const three = Array.from({ length: 3 }, () => pool.splice(Math.floor(rand() * pool.length), 1)[0]);
      const short = three.map((n) => n.replace(/^The | family$/g, ''));
      return { names: three, text: `Find the ${short[0]}, ${short[1]} and ${short[2]} families` };
    },
    on: (_s, m, e) => (e.type === 'tap' && isHome(e.unit) && e.unit.tenant && m.names!.includes(e.unit.tenant.name) ? e.unit.tenant.name : undefined),
  },
  firm: {
    type: 'find',
    text: '',
    can: (s, m) => {
      const here = names(unitsOf(s).filter((u) => u.kind === 'office' && u.tenant));
      return m ? here.includes(m.names![0]) : here.length >= 3;
    },
    begin: (s, rand) => {
      const pool = names(unitsOf(s).filter((u) => u.kind === 'office' && u.tenant));
      const name = pool[Math.floor(rand() * pool.length)];
      return { names: [name], text: `Find the office of ${name}` };
    },
    on: (_s, m, e) => e.type === 'tap' && e.unit.tenant?.name === m.names![0],
  },
  longest: {
    type: 'find',
    text: 'Find who has lived here longest',
    can: (s) => homes(s).length >= 4 && new Set(homes(s).map((u) => u.tenant!.sinceDay)).size > 1,
    on: (s, _m, e) =>
      e.type === 'tap' && isHome(e.unit) && !!e.unit.tenant && homes(s).every((u) => u.tenant!.sinceDay >= e.unit.tenant!.sinceDay),
  },
  happiest: {
    type: 'find',
    text: 'Find the happiest home',
    can: (s) => hasFeature(s, 'moodView') && homes(s).length >= 4 && new Set(homes(s).map((u) => Math.round(u.mood))).size > 1,
    on: (s, _m, e) => e.type === 'tap' && isHome(e.unit) && !!e.unit.tenant && homes(s).every((u) => Math.round(u.mood) <= Math.round(e.unit.mood)),
  },
  noisy: {
    type: 'find',
    text: 'Find a home that hears noise',
    can: (s) => isUnlocked(s, 'noise') && homes(s).some((u) => hears(s, u)),
    on: (s, _m, e) => e.type === 'tap' && hears(s, e.unit),
  },
  dinner: {
    type: 'time',
    text: 'Visit a restaurant after 18:00',
    can: (s) => unitsOf(s).some((u) => u.kind === 'restaurant' && !u.closed),
    on: (s, _m, e) => e.type === 'tap' && e.unit.kind === 'restaurant' && hourOf(s.minute) >= 18,
  },
  early: {
    type: 'time',
    text: 'Visit a gym between 06:00 and 08:00',
    can: (s) => unitsOf(s).some((u) => u.kind === 'gym' && !u.closed),
    on: (s, _m, e) => e.type === 'tap' && e.unit.kind === 'gym' && hourOf(s.minute) >= 6 && hourOf(s.minute) < 8,
  },
  evening: {
    type: 'time',
    text: 'Watch the evening lights come on',
    can: () => true,
    on: (s, _m, e) => e.type === 'hour' && hourOf(s.minute) === 19,
  },
};

export const MISSION_IDS = Object.keys(MISSIONS) as MissionId[];

/** Which missions this tower could be given today. */
export function possible(state: GameState): MissionId[] {
  return MISSION_IDS.filter((id) => MISSIONS[id].can(state));
}

// ---------- the card ----------

export interface WeekCard {
  version: 1;
  /** The noticeboard is up in the lobby. */
  open: boolean;
  /** The first day this player was seen, so the board can wait for a second visit. */
  since: string;
  /** Days checked off lately. The ones in this week make up the card. */
  marks: string[];
  /** The mission on the board, the day it was put there, and whether it has been swapped. */
  mission: Mission | null;
  day: string;
  swapped: boolean;
  /** What was asked on the last few days, newest last. */
  recent: { day: string; id: MissionId }[];
  /** Cards filled so far. Each one put a keepsake in the lobby. */
  filled: number;
}

export function newCard(): WeekCard {
  return { version: 1, open: false, since: '', marks: [], mission: null, day: '', swapped: false, recent: [], filled: 0 };
}

/** Check-offs on this week's card. */
export function stamps(card: WeekCard, today: string): number {
  return Math.min(PER_CARD, card.marks.filter((d) => weekOf(d) === weekOf(today)).length);
}

export function isFull(card: WeekCard, today: string): boolean {
  return stamps(card, today) >= PER_CARD;
}

/** Has today been checked off? Also true if the clock was put back past the last check-off. */
export function doneToday(card: WeekCard, today: string): boolean {
  return card.marks.some((d) => d >= today);
}

/** Numbers that depend only on the day, so a reload never changes the mission. */
function dice(seed: string): () => number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

function start(state: GameState, id: MissionId, rand: () => number): Mission {
  const def = MISSIONS[id];
  return { id, text: def.text, goal: def.goal ?? 1, seen: [], ...def.begin?.(state, rand) };
}

/** Picks today's mission: possible right now, a different sort from yesterday's, and not seen for five days. */
function choose(card: WeekCard, state: GameState, today: string, avoid: MissionId | null): Mission {
  const rand = dice(`${today}/${avoid ?? ''}`);
  const all = possible(state).filter((id) => id !== avoid);
  const before = card.recent.filter((r) => r.day < today);
  const last = before.length ? MISSIONS[before[before.length - 1].id].type : null;
  const asked = before.filter((r) => r.day >= addDays(today, -5)).map((r) => r.id);
  const other = all.filter((id) => MISSIONS[id].type !== last);
  const fresh = other.filter((id) => !asked.includes(id));
  let pool = fresh.length ? fresh : other.length ? other : all;
  // While there is room to build, every other day is about building.
  const build = pool.filter((id) => MISSIONS[id].type === 'build');
  if (build.length) pool = build;
  return start(state, pool[Math.floor(rand() * pool.length)] ?? 'evening', rand);
}

function post(card: WeekCard, today: string, mission: Mission): void {
  card.mission = mission;
  card.day = today;
  card.recent = [...card.recent.filter((r) => r.day !== today), { day: today, id: mission.id }].slice(-6);
}

/** Should the noticeboard go up now? On a second day of playing, or in a quiet spell on game day 5. */
export function boardDue(card: WeekCard, state: GameState, today: string): boolean {
  if (card.open || tenants(state).length < 5) return false;
  if (card.since !== '' && today > card.since) return true;
  const latest = Math.max(...Object.values(state.unlocked));
  return state.minute >= 4 * 1440 + 120 && state.minute - latest >= 240;
}

/** Puts up the noticeboard. The first mission is always a gentle one. */
export function openBoard(card: WeekCard, state: GameState, today: string): void {
  card.open = true;
  post(card, today, start(state, 'hello', dice(today)));
}

/**
 * Called when the player arrives or comes back. Puts up a new mission if a new day has
 * begun, and says whether it did.
 */
export function turnPage(card: WeekCard, state: GameState, today: string): boolean {
  if (card.since === '' || card.since > today) card.since = today;
  // A clock that ran ahead and was put right must not lock anyone out: at worst they wait until tomorrow.
  if (card.marks.some((d) => d > addDays(today, 1))) card.marks = [...new Set(card.marks.map((d) => (d > today ? today : d)))];
  card.marks = card.marks.slice(-14);
  if (!card.open) return false;
  if (doneToday(card, today) || isFull(card, today)) {
    card.mission = null;
    return false;
  }
  if (card.mission && card.day === today) {
    recheck(card, state, today);
    return false;
  }
  card.swapped = false;
  post(card, today, choose(card, state, today, null));
  return true;
}

/** Trades a mission that can no longer be done for one that can. The player's own swap is not used up. */
function recheck(card: WeekCard, state: GameState, today: string): void {
  if (card.mission && !MISSIONS[card.mission.id].can(state, card.mission)) post(card, today, choose(card, state, today, card.mission.id));
}

/** The tower under the mission was replaced by a new one, so what it asked for may be gone. */
export function newTower(card: WeekCard, state: GameState, today: string): void {
  if (card.mission) post(card, today, choose(card, state, today, null));
}

/** "Something else": one swap a day. */
export function swap(card: WeekCard, state: GameState, today: string): boolean {
  if (!card.mission || card.swapped) return false;
  post(card, today, choose(card, state, today, card.mission.id));
  card.swapped = true;
  return true;
}

export type Progress = 'none' | 'step' | 'done' | 'full';

/** Tells the card what just happened. Changes the card, never the game: the caller hands over the gift. */
export function note(card: WeekCard, state: GameState, e: Signal, today: string): Progress {
  const m = card.mission;
  if (!card.open || !m) return 'none';
  if (e.type === 'undo') {
    m.seen = m.seen.filter((id) => id !== e.id);
    return 'none';
  }
  const got = MISSIONS[m.id].on(state, m, e);
  if (typeof got === 'number' || typeof got === 'string') {
    if (m.seen.includes(got)) return 'none';
    m.seen.push(got);
    if (m.seen.length < m.goal) return 'step';
  } else if (got !== true) {
    if (e.type === 'hour') recheck(card, state, today);
    return 'none';
  }
  card.mission = null;
  if (doneToday(card, today) || isFull(card, today)) return 'none';
  card.marks.push(today);
  if (!isFull(card, today)) return 'done';
  card.filled += 1;
  return 'full';
}

// ---------- keepsakes ----------

export type KeepsakeId = 'fishTank' | 'cat' | 'piano' | 'clock' | 'gumball' | 'globe' | 'palm' | 'train';

/** In the order they come. After one of each, they come round again in gold. */
export const KEEPSAKES: { id: KeepsakeId; name: string }[] = [
  { id: 'fishTank', name: 'fish tank' },
  { id: 'cat', name: 'sleeping cat' },
  { id: 'piano', name: 'piano' },
  { id: 'clock', name: 'grandfather clock' },
  { id: 'gumball', name: 'gumball machine' },
  { id: 'globe', name: 'globe' },
  { id: 'palm', name: 'palm tree' },
  { id: 'train', name: 'toy train' },
];

/** What the nth full card brought, for the line that announces it. Empty once everything has come twice. */
export function keepsakeLine(filled: number): string {
  const n = KEEPSAKES.length;
  if (filled < 1 || filled > 2 * n) return '';
  const { name } = KEEPSAKES[(filled - 1) % n];
  return filled > n ? `a golden ${name}` : `a ${name}`;
}

// ---------- saving ----------

const KEY = 'eleventowers.week.v1';

export function saveCard(card: WeekCard, store: KeyValueStore): void {
  store.setItem(KEY, JSON.stringify(card));
}

export function loadCard(store: KeyValueStore): WeekCard {
  try {
    const data = JSON.parse(store.getItem(KEY) ?? 'null') as WeekCard | null;
    if (!data || data.version !== 1) return newCard();
    const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d);
    const m = data.mission;
    const known = !!m && MISSION_IDS.includes(m.id) && Array.isArray(m.seen) && typeof m.text === 'string' && Number(m.goal) > 0;
    return {
      version: 1,
      open: !!data.open,
      since: isDay(data.since) ? data.since : '',
      marks: Array.isArray(data.marks) ? data.marks.filter(isDay) : [],
      mission: known ? m : null,
      day: isDay(data.day) ? data.day : '',
      swapped: !!data.swapped,
      recent: Array.isArray(data.recent) ? data.recent.filter((r) => r && isDay(r.day) && MISSION_IDS.includes(r.id)) : [],
      filled: Math.max(0, Math.floor(Number(data.filled) || 0)),
    };
  } catch {
    return newCard();
  }
}
