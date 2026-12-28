// The people of the tower. They walk the hallways, climb stairs where the elevator does not
// reach, and wait for the car where it does. They are decoration with a purpose: they show
// who lives and works where and how far everyone has to go. They never change the simulation.

import type { Graphics } from 'pixi.js';
import { hourOf } from '../sim/clock';
import { DEFS } from '../sim/defs';
import { elevatorTop, floorSpan } from '../sim/grid';
import { isOpen } from '../sim/queries';
import type { Unit } from '../sim/types';
import { CELL_W, CORE_X, FLOOR_H, TOWER_W, unitX } from './metrics';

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
const LIFT_SEATS = 8;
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

export class Crowd {
  /** Where the elevator car is, as a floor number. */
  carY = 1;

  private people: Person[] = [];
  private carTarget: number | null = null;
  private carDwell = 0;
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
  update(seconds: number, units: readonly Unit[], minute: number): void {
    this.units = units;
    this.liftTop = elevatorTop(units);

    let minutes = this.lastMinute < 0 ? 0 : minute - this.lastMinute;
    this.lastMinute = minute;
    if (minutes < 0) {
      // The clock went backwards: a new game.
      this.people = [];
      this.carY = 1;
      this.carTarget = null;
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
    this.moveCar(seconds);
  }

  /** New tenants walk in from the street. */
  arrive(unit: Unit): void {
    const n = unit.kind === 'apartment' ? 2 : 3;
    const from = this.street();
    for (let i = 0; i < n; i++) {
      this.add(1, from.x + Math.sign(from.x - CORE_X) * i * 14, [this.door(unit)]);
    }
  }

  /** Tenants who are moving out walk away. */
  depart(unit: Unit): void {
    const n = unit.kind === 'apartment' ? 2 : 3;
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
      if (u.kind === 'apartment' && u.tenant) {
        if (inHours(hour, 6, 10) && chance(0.4)) this.leave(u);
        else if (inHours(hour, 16, 22) && chance(0.4)) this.comeHome(u);
        else if (inHours(hour, 10, 22) && chance(0.12)) this.errand(u, ['cafe', 'restaurant', 'gym', 'garden'], hour);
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
    const places = this.units.filter((v) => kinds.includes(v.kind) && isOpen(DEFS[v.kind], hour));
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
    const span = floorSpan(this.units, floor);
    return !!span && x >= unitX(span.left) - 2 && x <= unitX(span.right) + 2;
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

  private moveCar(seconds: number): void {
    const top = this.liftTop;
    if (this.carY > top) this.carY = top;
    const riders = this.people.filter((p) => p.mode === 'ride');
    for (const r of riders) if (r.rideTo > top) r.rideTo = top;

    if (this.carDwell > 0) {
      this.carDwell -= seconds;
      return;
    }
    if (this.carTarget === null || this.carTarget > top) {
      this.carTarget = null;
      if (riders.length) {
        // Drop off whoever is closest.
        let best = riders[0].rideTo;
        for (const r of riders) if (Math.abs(r.rideTo - this.carY) < Math.abs(best - this.carY)) best = r.rideTo;
        this.carTarget = best;
      } else {
        // Otherwise answer whoever has waited longest.
        let longest: Person | null = null;
        for (const p of this.people) if (p.mode === 'wait' && (!longest || p.waited > longest.waited)) longest = p;
        if (longest) this.carTarget = Math.round(longest.y);
      }
      if (this.carTarget === null) return;
    }
    const dist = LIFT * seconds;
    if (Math.abs(this.carTarget - this.carY) > dist) {
      this.carY += Math.sign(this.carTarget - this.carY) * dist;
      return;
    }
    // Doors open: let people off, then on.
    const here = this.carTarget;
    this.carY = here;
    this.carTarget = null;
    this.carDwell = 0.45;
    let aboard = 0;
    for (const r of riders) {
      if (r.rideTo === here) {
        r.y = here;
        r.x = CORE_X;
        r.mode = 'think';
      } else {
        aboard += 1;
      }
    }
    const queue = this.people.filter((p) => p.mode === 'wait' && Math.round(p.y) === here).sort((a, b) => b.waited - a.waited);
    for (const p of queue) {
      if (aboard >= LIFT_SEATS) break;
      p.mode = 'ride';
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
      const feet = -(p.y - 1) * FLOOR_H - 2;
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
