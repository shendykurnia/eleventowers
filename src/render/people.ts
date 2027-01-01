// The people of the tower. They walk the hallways, climb stairs where the elevator does not
// reach, and wait for the car where it does. They are decoration with a purpose: they show
// who lives and works where and how far everyone has to go. They never change the simulation.

import type { Graphics } from 'pixi.js';
import { hourOf } from '../sim/clock';
import { DEFS } from '../sim/defs';
import { elevatorTop, topFloor } from '../sim/grid';
import { isOpen } from '../sim/queries';
import type { Unit } from '../sim/types';
import { CELL_W, CORE_X, feetY, TOWER_W, unitX } from './metrics';

/** Somewhere a person is heading. */
interface Goal {
  floor: number;
  x: number;
  /** The unit being visited; if it is demolished on the way, the trip is dropped. */
  unitId?: number;
  /** Game minutes to spend inside before moving on. Without it, the person is done on arrival. */
  stay?: number;
}

type Mode = 'think' | 'walk' | 'stairs' | 'wait' | 'ride' | 'inside';

interface Person {
  x: number;
  /** Floor number; fractional while on the stairs. */
  y: number;
  mode: Mode;
  goals: Goal[];
  walkTo: number;
  climbTo: number;
  rideTo: number;
  /** Game minutes left inside a room. */
  stay: number;
  /** Seconds spent waiting for the elevator. */
  waited: number;
  /** Which side of the shaft they queue on. */
  side: -1 | 1;
  /** The car they are riding in, or -1. */
  car: number;
  pace: number;
  phase: number;
  shirt: number;
  skin: number;
  leaving: boolean;
}

const MAX_PEOPLE = 48;
const WALK = 26; // world pixels a second at 1x
const CLIMB = 0.75; // floors a second on the stairs
const LIFT = 2.6; // floors a second in the elevator
const LIFT_SEATS = 6;
/** People will walk this far to a staircase rather than wait for the elevator. */
const STAIRS_WALK = 4 * CELL_W;
/** How close to the shaft counts as "at the elevator door". */
const DOOR = 11;
const STREET_LEFT = -150;
const STREET_RIGHT = TOWER_W + 150;

const SHIRTS = [0xf6b94b, 0x4fd1b5, 0xff7a6b, 0x8fb8ff, 0xe8edfb, 0xc49bff, 0x9ad17a, 0xf29ec4];
const SKINS = [0xf3d2b3, 0xe0b08a, 0xc68b62, 0x9a6a47, 0x6f4a32];
const TROUSERS = 0x16203f;

function pickFrom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function between(lo: number, hi: number): number {
  return lo + Math.random() * (hi - lo);
}

function inHours(hour: number, from: number, to: number): boolean {
  return hour >= from && hour < to;
}

/** One elevator car. Several can share the shaft. */
interface Car {
  /** Where it is, as a floor number. */
  y: number;
  target: number | null;
  dwell: number;
}

export class Crowd {
  private cars: Car[] = [{ y: 1, target: null, dwell: 0 }];
  /** Better elevators run faster. */
  private liftSpeed = 1;
  private people: Person[] = [];
  private lastMinute = -1;
  private spawnClock = 0;
  private units: readonly Unit[] = [];
  private liftTop = 1;

  get count(): number {
    return this.people.length;
  }

  /**
   * Moves everyone along. `seconds` is real time already scaled by the game speed,
   * so people freeze when the game is paused.
   */
  update(seconds: number, units: readonly Unit[], minute: number, carCount = 1, liftSpeed = 1): void {
    this.units = units;
    this.liftSpeed = liftSpeed;
    this.liftTop = elevatorTop(units);
    this.fitCars(Math.max(1, carCount));

    let minutes = this.lastMinute < 0 ? 0 : minute - this.lastMinute;
    this.lastMinute = minute;
    if (minutes < 0) {
      // The clock went backwards: a new game.
      this.people = [];
      this.cars = this.cars.map(() => ({ y: 1, target: null, dwell: 0 }));
      minutes = 0;
    }
    // A big jump means time was skipped; do not flood the tower to catch up.
    if (minutes > 90) minutes = 0;

    this.spawnClock += minutes;
    while (this.spawnClock >= 10) {
      this.spawnClock -= 10;
      this.spawn(hourOf(minute), 10 / 60);
    }

    for (const p of this.people) this.step(p, seconds, minutes);
    this.people = this.people.filter((p) => p.goals.length > 0);
    this.cars.forEach((car, i) => this.moveCar(car, i, seconds));
  }

  /** Where each car is, as floor numbers. */
  get carFloors(): number[] {
    return this.cars.map((c) => c.y);
  }

  /** Adds or takes away cars. Anyone in a car that goes steps out where it was. */
  private fitCars(count: number): void {
    while (this.cars.length < count) this.cars.push({ y: 1, target: null, dwell: 0 });
    while (this.cars.length > count) {
      const gone = this.cars.length - 1;
      const at = Math.round(this.cars[gone].y);
      for (const p of this.people) {
        if (p.mode === 'ride' && p.car === gone) {
          p.y = at;
          p.car = -1;
          p.mode = 'think';
        }
      }
      this.cars.pop();
    }
  }

  /** New tenants walk in from the street. */
  arrive(unit: Unit): void {
    const n = unit.kind === 'apartment' || unit.kind === 'penthouse' ? 2 : 3;
    const from = this.street();
    for (let i = 0; i < n; i++) {
      this.add(1, from.x + Math.sign(from.x - CORE_X) * i * 14, [this.door(unit)]);
    }
  }

  /** Tenants who are moving out walk away. */
  depart(unit: Unit): void {
    const n = unit.kind === 'apartment' || unit.kind === 'penthouse' ? 2 : 3;
    for (let i = 0; i < n; i++) {
      const door = this.door(unit);
      this.add(unit.floor, door.x + (i - 1) * 6, [this.street()]);
    }
  }

  // ---------- who goes where ----------

  private spawn(hour: number, share: number): void {
    const chance = (perHour: number) => Math.random() < perHour * share;
    for (const u of this.units) {
      if (this.people.length >= MAX_PEOPLE) return;
      const def = DEFS[u.kind];
      if (u.closed) continue;
      if (def.role === 'home' && u.tenant) {
        if (inHours(hour, 6, 10) && chance(0.4)) this.leave(u);
        else if (inHours(hour, 16, 22) && chance(0.4)) this.comeHome(u);
        else if (inHours(hour, 10, 22) && chance(0.12)) this.errand(u, ['cafe', 'restaurant', 'gym', 'garden', 'kiosk', 'grocery', 'flowers', 'bookshop', 'karaoke', ...(u.kind === 'family' ? ['daycare'] : [])], hour);
      } else if (u.kind === 'office' && u.tenant) {
        if (inHours(hour, 7, 10) && chance(0.8)) this.comeHome(u);
        else if (inHours(hour, 12, 14) && chance(0.7)) this.errand(u, ['cafe', 'restaurant'], hour);
        else if (inHours(hour, 17, 20) && chance(0.8)) this.leave(u);
        else if (inHours(hour, 10, 17) && chance(0.1)) this.visit(u, between(20, 50));
      } else if (def.role === 'business' && isOpen(def, hour)) {
        // Busier places draw more customers from the street.
        if (chance(0.15 + u.mood / 200)) this.visit(u, between(25, 60));
      }
    }
  }

  private door(u: Unit, stay?: number): Goal {
    const w = DEFS[u.kind].width * CELL_W;
    return { floor: u.floor, x: unitX(u.col) + w / 2 - 1 + between(-w / 5, w / 5), unitId: u.id, stay };
  }

  private street(): Goal {
    return { floor: 1, x: Math.random() < 0.5 ? STREET_LEFT : STREET_RIGHT };
  }

  private leave(u: Unit): void {
    const door = this.door(u);
    this.add(u.floor, door.x, [this.street()]);
  }

  private comeHome(u: Unit): void {
    this.add(1, this.street().x, [this.door(u)]);
  }

  /** In from the street, stay a while, and out again. */
  private visit(u: Unit, stay: number): void {
    this.add(1, this.street().x, [this.door(u, stay), this.street()]);
  }

  /** From home or work to somewhere in the tower and back. */
  private errand(u: Unit, kinds: string[], hour: number): void {
    const places = this.units.filter((v) => kinds.includes(v.kind) && !v.closed && isOpen(DEFS[v.kind], hour));
    if (places.length === 0) return;
    const start = this.door(u);
    this.add(u.floor, start.x, [this.door(pickFrom(places), between(25, 55)), this.door(u)]);
  }

  private add(floor: number, x: number, goals: Goal[]): void {
    if (this.people.length >= MAX_PEOPLE) return;
    this.people.push({
      x,
      y: floor,
      mode: 'think',
      goals,
      walkTo: x,
      climbTo: floor,
      rideTo: floor,
      stay: 0,
      waited: 0,
      side: x < CORE_X ? -1 : 1,
      car: -1,
      pace: between(0.85, 1.2),
      phase: Math.random() * 6,
      shirt: pickFrom(SHIRTS),
      skin: pickFrom(SKINS),
      leaving: false,
    });
  }

  // ---------- moving ----------

  private unitExists(id: number): boolean {
    return this.units.some((u) => u.id === id);
  }

  /** Is there floor under this spot? The street and lobby always count. */
  private standsOn(floor: number, x: number): boolean {
    if (floor <= 1) return true;
    return floor <= topFloor(this.units) && x >= -2 && x <= TOWER_W + 2;
  }

  /** Where the nearest built staircase between two neighbouring floors is, if one is within a short walk. */
  private shortcut(from: number, to: number, x: number): number | null {
    let best: number | null = null;
    for (const u of this.units) {
      // A staircase links its own floor with the one below.
      if (u.kind !== 'stairs' || u.floor !== Math.max(from, to)) continue;
      const at = unitX(u.col) + CELL_W / 2 - 1;
      if (Math.abs(at - x) > STAIRS_WALK) continue;
      if (best === null || Math.abs(at - x) < Math.abs(best - x)) best = at;
    }
    return best;
  }

  private step(p: Person, seconds: number, minutes: number): void {
    switch (p.mode) {
      case 'inside':
        p.stay -= minutes;
        if (p.stay <= 0) {
          p.goals.shift();
          p.mode = 'think';
        }
        return;
      case 'walk': {
        const dist = WALK * p.pace * seconds;
        p.phase += seconds * 9 * p.pace;
        if (Math.abs(p.walkTo - p.x) <= dist) {
          p.x = p.walkTo;
          p.mode = 'think';
        } else {
          p.x += Math.sign(p.walkTo - p.x) * dist;
        }
        return;
      }
      case 'stairs': {
        const dist = CLIMB * p.pace * seconds;
        p.phase += seconds * 9 * p.pace;
        if (Math.abs(p.climbTo - p.y) <= dist) {
          p.y = p.climbTo;
          p.mode = 'think';
        } else {
          p.y += Math.sign(p.climbTo - p.y) * dist;
        }
        return;
      }
      case 'wait':
        p.waited += seconds;
        // The elevator was taken away from this floor: think again.
        if (p.y > this.liftTop) p.mode = 'think';
        return;
      case 'ride':
        return;
      case 'think':
        this.decide(p);
        return;
    }
  }

  /** Picks the next thing to do on the way to the current goal. */
  private decide(p: Person): void {
    const floor = Math.round(p.y);
    if (!this.standsOn(floor, p.x)) {
      p.goals = [];
      return;
    }
    while (p.goals.length && p.goals[0].unitId !== undefined && !this.unitExists(p.goals[0].unitId)) p.goals.shift();
    if (p.goals.length === 0) {
      // Their destination is gone. Head for the street rather than vanish in a hallway.
      if (p.leaving || floor === 1) return;
      p.leaving = true;
      p.goals = [this.street()];
    }
    const goal = p.goals[0];

    if (floor === goal.floor) {
      if (Math.abs(p.x - goal.x) > 0.5) {
        p.walkTo = goal.x;
        p.mode = 'walk';
      } else if (goal.stay) {
        p.stay = goal.stay;
        p.mode = 'inside';
      } else {
        p.goals.shift();
        if (p.goals.length) this.decide(p);
      }
      return;
    }

    // One floor away, with stairs of the player's own close by: take the short cut.
    if (Math.abs(goal.floor - floor) === 1) {
      const flight = this.shortcut(floor, goal.floor, p.x);
      if (flight !== null) {
        if (Math.abs(p.x - flight) > 0.5) {
          p.walkTo = flight;
          p.mode = 'walk';
        } else {
          p.climbTo = goal.floor;
          p.mode = 'stairs';
        }
        return;
      }
    }

    // Another floor: get to the core first.
    if (Math.abs(p.x - CORE_X) > DOOR + 0.5) {
      p.side = p.x < CORE_X ? -1 : 1;
      p.walkTo = CORE_X + p.side * DOOR;
      p.mode = 'walk';
      return;
    }
    const top = this.liftTop;
    const liftTo = Math.min(goal.floor, top);
    if (floor <= top && liftTo !== floor) {
      p.rideTo = liftTo;
      p.waited = 0;
      p.mode = 'wait';
      return;
    }
    // Stairs, for whatever part of the trip the elevator does not cover.
    if (Math.abs(p.x - CORE_X) > 0.5) {
      p.walkTo = CORE_X;
      p.mode = 'walk';
      return;
    }
    p.climbTo = goal.floor > floor ? goal.floor : Math.max(goal.floor, top);
    p.mode = 'stairs';
  }

  private moveCar(car: Car, index: number, seconds: number): void {
    const top = this.liftTop;
    if (car.y > top) car.y = top;
    const riders = this.people.filter((p) => p.mode === 'ride' && p.car === index);
    for (const r of riders) if (r.rideTo > top) r.rideTo = top;

    if (car.dwell > 0) {
      car.dwell -= seconds;
      return;
    }
    if (car.target === null || car.target > top) {
      car.target = null;
      if (riders.length) {
        // Drop off whoever is closest.
        let best = riders[0].rideTo;
        for (const r of riders) if (Math.abs(r.rideTo - car.y) < Math.abs(best - car.y)) best = r.rideTo;
        car.target = best;
      } else {
        // Otherwise answer whoever has waited longest, unless another car is already on its way there.
        const taken = new Set(this.cars.filter((c) => c !== car && c.target !== null).map((c) => c.target));
        let longest: Person | null = null;
        for (const p of this.people) {
          if (p.mode !== 'wait' || taken.has(Math.round(p.y))) continue;
          if (!longest || p.waited > longest.waited) longest = p;
        }
        if (longest) car.target = Math.round(longest.y);
      }
      if (car.target === null) return;
    }
    const dist = LIFT * this.liftSpeed * seconds;
    if (Math.abs(car.target - car.y) > dist) {
      car.y += Math.sign(car.target - car.y) * dist;
      return;
    }
    // Doors open: let people off, then on.
    const here = car.target;
    car.y = here;
    car.target = null;
    car.dwell = 0.45;
    let aboard = 0;
    for (const r of riders) {
      if (r.rideTo === here) {
        r.y = here;
        r.x = CORE_X;
        r.car = -1;
        r.mode = 'think';
      } else {
        aboard += 1;
      }
    }
    const queue = this.people.filter((p) => p.mode === 'wait' && Math.round(p.y) === here).sort((a, b) => b.waited - a.waited);
    for (const p of queue) {
      if (aboard >= LIFT_SEATS) break;
      p.mode = 'ride';
      p.car = index;
      aboard += 1;
    }
  }

  // ---------- drawing ----------

  draw(g: Graphics, still: boolean): void {
    g.clear();
    // People waiting for the elevator line up away from the door, longest wait first.
    const lines = new Map<string, number>();
    const waiting = this.people.filter((p) => p.mode === 'wait').sort((a, b) => b.waited - a.waited);
    const place = new Map<Person, number>();
    for (const p of waiting) {
      const key = `${Math.round(p.y)}:${p.side}`;
      const n = lines.get(key) ?? 0;
      lines.set(key, n + 1);
      place.set(p, n);
    }

    for (const p of this.people) {
      if (p.mode === 'inside' || p.mode === 'ride') continue;
      const moving = !still && (p.mode === 'walk' || p.mode === 'stairs');
      const x = p.mode === 'wait' ? CORE_X + p.side * (DOOR + (place.get(p) ?? 0) * 5.5) : p.x;
      const feet = feetY(p.y) - 2;
      // Fade in and out at the ends of the street.
      const alpha = Math.max(0, Math.min(1, (x - STREET_LEFT) / 40, (STREET_RIGHT - x) / 40));
      if (alpha <= 0) continue;
      const swing = moving ? Math.sin(p.phase) * 1.3 : 0;
      const bob = moving ? Math.abs(Math.cos(p.phase)) * 0.6 : 0;
      g.rect(x - 1.7 + swing, feet - 4, 1.4, 4).fill({ color: TROUSERS, alpha });
      g.rect(x + 0.3 - swing, feet - 4, 1.4, 4).fill({ color: TROUSERS, alpha });
      g.roundRect(x - 2.5, feet - 9.6 - bob, 5, 6.2, 1.6).fill({ color: p.shirt, alpha });
      g.circle(x, feet - 11.7 - bob, 2.15).fill({ color: p.skin, alpha });
    }
  }

  /** For checks: how many people are doing what. */
  summary(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const p of this.people) out[p.mode] = (out[p.mode] ?? 0) + 1;
    return out;
  }
}
