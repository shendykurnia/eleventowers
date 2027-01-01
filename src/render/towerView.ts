// Draws the tower with PixiJS and turns pointer input into grid cells.
// It reads simulation state but never changes it.

import { Application, Container, Graphics, Text } from 'pixi.js';
import { hourFloat, inWindow } from '../sim/clock';
import { DEFS, TUNING } from '../sim/defs';
import { KEEPSAKES, PER_CARD } from '../sim/weekly';
import { COLS, hasElevator, hasRooms, MAX_FLOORS, SHAFT_COL, topFloor, unitAt } from '../sim/grid';
import { loudestAt } from '../sim/mood';
import { needsTenant } from '../sim/queries';
import type { HourWindow, MoodReport, Unit, UnitKind } from '../sim/types';

import { CELL_W, feetY, floorAt, floorH, FLOOR_H, floorY, getLobbyRise, setLobbyRise, TOWER_W, unitX } from './metrics';
import { drawKeepsake } from './keepsakes';
import { Crowd } from './people';

export { CELL_W, FLOOR_H };
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** The noticeboard hangs by the elevator, on the left. Photos leave that cell to it. */
const BOARD_COL = SHAFT_COL - 1;
/** Things on the lobby wall hang just above head height, however high the ceiling is. */
const HANG_Y = -FLOOR_H + 5;

/** Where the nth keepsake stands: out from the elevator, one side and then the other. */
export function keepsakeCol(n: number): number {
  return [6, 3, 7, 2, 8, 1, 9, 0][n % 8];
}

export type Overlay = 'none' | 'noise' | 'mood';

export interface GhostView {
  kind: UnitKind;
  floor: number;
  col: number;
  ok: boolean;
}

/** A small label pinned to a spot on the tower, e.g. "-12 café noise". */
export interface TagView {
  floor: number;
  col: number;
  width: number;
  text: string;
  tone: 'good' | 'bad' | 'note';
  /** Badges sit on the top edge of a unit; tags sit in the middle of it. */
  badge?: boolean;
}

export interface Slot {
  floor: number;
  col: number;
  width: number;
}

export interface Scene {
  units: readonly Unit[];
  minute: number;
  /** Target mood per unit id. */
  reports: Map<number, MoodReport>;
  overlay: Overlay;
  selectedId: number | null;
  /** A unit being moved is drawn faded in its old place. */
  liftedId: number | null;
  ghost: GhostView | null;
  tags: TagView[];
  /** Spots that get a soft pulsing ring to draw the eye. */
  pulses: Slot[];
  /** Game speed multiplier, 0 when paused. Only used for cosmetic motion. */
  speed: number;
  /** Elevator cars in the shaft. */
  cars: number;
  /** Which kind of elevator: 0 standard, 1 express, 2 sky. */
  lift: number;
  /** The lobby has a high ceiling. */
  grand: boolean;
  flag: boolean;
  /** Photos hanging in the lobby, and whether one of them is new. */
  photos: number;
  photoNew: boolean;
  /** The noticeboard with this week's check-offs, and whether today's mission is still open. */
  board: { stamps: number; waiting: boolean } | null;
  /** Things from filled weekly cards, standing in the lobby. */
  keepsakes: number;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Cell {
  floor: number;
  col: number;
}

export type PointPhase = 'hover' | 'drag' | 'tap' | 'leave';

const COLOR = {
  ink: 0x0b1124,
  shaft: 0x141c38,
  amber: 0xf6b94b,
  teal: 0x4fd1b5,
  coral: 0xff7a6b,
  navy: 0x1b2745,
  white: 0xffffff,
  label: 0xa9b6d9,
  glassDay: 0xb9d2ea,
  glassDark: 0x1a2748,
};

const BODY: Record<UnitKind, number> = {
  floor: 0x4a5782,
  lobby: 0x55638f,
  elevator: COLOR.shaft,
  apartment: 0x35548a,
  office: 0x3b6e8f,
  cafe: 0xb8693a,
  restaurant: 0xa2414f,
  gym: 0xc85a44,
  garden: 0x24513a,
  stairs: 0x56638f,
  kiosk: 0x7a5aa6,
  daycare: 0x2f8a7d,
  flowers: 0xa8527f,
  hotel: 0x6a4a86,
  grocery: 0x4f7f3a,
  bookshop: 0x6b4a32,
  karaoke: 0x54307e,
  penthouse: 0x8a6a2c,
  family: 0x2b6a94,
};

/** Elevator cars: amber for standard, teal for express, white for sky. */
const CAR_COLOR = [COLOR.amber, COLOR.teal, 0xf2f5ff];

/** The wall colour of each unit, for swatches in the UI. */
export const UNIT_COLOR: Readonly<Record<UnitKind, number>> = BODY;

const LIT: Record<UnitKind, number> = {
  floor: 0x6a78a6,
  lobby: 0xffe3a6,
  elevator: COLOR.shaft,
  apartment: 0xf7c873,
  office: 0xd6eef8,
  cafe: 0xffe2b0,
  restaurant: 0xffd2b0,
  gym: 0xffd9cf,
  garden: 0x6fcf86,
  stairs: 0xc3cdea,
  kiosk: 0xffd98a,
  daycare: 0xfff0b8,
  flowers: 0xffe0ee,
  hotel: 0xffdf9e,
  grocery: 0xf2ffd9,
  bookshop: 0xffe3b0,
  karaoke: 0xff8be0,
  penthouse: 0xffe9b0,
  family: 0xf7c873,
};

/** Hours when a unit's windows glow. */
const LIGHTS: Partial<Record<UnitKind, HourWindow[]>> = {
  lobby: [{ from: 0, to: 24 }],
  apartment: [
    { from: 18, to: 23 },
    { from: 6, to: 8 },
  ],
  office: [{ from: 8, to: 18 }],
  cafe: [{ from: 7, to: 18 }],
  restaurant: [{ from: 11, to: 23 }],
  gym: [{ from: 6, to: 22 }],
  daycare: [{ from: 7, to: 18 }],
  flowers: [{ from: 8, to: 19 }],
  hotel: [
    { from: 17, to: 24 },
    { from: 6, to: 8 },
  ],
  grocery: [{ from: 8, to: 22 }],
  bookshop: [{ from: 9, to: 20 }],
  karaoke: [{ from: 18, to: 24 }],
  penthouse: [
    { from: 17, to: 24 },
    { from: 6, to: 9 },
  ],
  family: [
    { from: 17, to: 22 },
    { from: 6, to: 8 },
  ],
};

const SKY: [number, number][] = [
  [0, 0x141c36],
  [5, 0x1b2745],
  [7, 0x6c86c2],
  [9, 0x8fc1e8],
  [16, 0x8fc1e8],
  [18, 0xe8a27a],
  [19.5, 0x3a3f78],
  [21, 0x1b2745],
  [24, 0x141c36],
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mix(a: number, b: number, t: number): number {
  const r = Math.round(lerp((a >> 16) & 255, (b >> 16) & 255, t));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, t));
  const bl = Math.round(lerp(a & 255, b & 255, t));
  return (r << 16) | (g << 8) | bl;
}

function skyAt(hour: number): number {
  for (let i = 1; i < SKY.length; i++) {
    if (hour <= SKY[i][0]) {
      const [h0, c0] = SKY[i - 1];
      const [h1, c1] = SKY[i];
      return mix(c0, c1, (hour - h0) / (h1 - h0));
    }
  }
  return SKY[0][1];
}

/** 0 at night, 1 in full daylight. */
function daylight(hour: number): number {
  if (hour < 5 || hour >= 21) return 0;
  if (hour < 8) return (hour - 5) / 3;
  if (hour < 17) return 1;
  return 1 - (hour - 17) / 4;
}

export function moodColor(mood: number): number {
  return mood >= TUNING.happyAt ? COLOR.teal : mood >= TUNING.noticeBelow ? COLOR.amber : COLOR.coral;
}

interface Floater {
  text: Text;
  age: number;
  x: number;
  y: number;
}

export class TowerView {
  readonly app = new Application();
  onPoint: (cell: Cell | null, phase: PointPhase, pointerType: string) => void = () => {};
  /** When true, a one-finger drag moves the build ghost instead of the camera. */
  dragMovesGhost = false;

  private sky = new Graphics();
  private world = new Container();
  private backdrop = new Graphics();
  private tower = new Graphics();
  private shade = new Graphics();
  private marks = new Graphics();
  private cars = new Graphics();
  private peopleLayer = new Graphics();
  private crowd = new Crowd();
  private pulse = new Graphics();
  private labels = new Container();
  private tagLayer = new Container();
  private floatLayer = new Container();
  private textPool: Text[] = [];
  private textUsed = 0;
  private tagPool: { box: Container; bg: Graphics; text: Text }[] = [];
  private floaters: Floater[] = [];

  private scene: Scene | null = null;
  private dirty = true;
  private lastLightKey = -1;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private cam = { x: 0, y: 0, s: 1, ready: false };
  private time = 0;
  private reducedMotion = false;
  private pointers = new Map<number, { x: number; y: number; sx: number; sy: number; moved: boolean }>();
  private pinch: { dist: number; zoom: number; mx: number; my: number } | null = null;
  /** True while the camera is gliding back to the whole-tower view. */
  private homing = false;
  /** A room the camera stays close to until the player moves it or goes back. */
  private closeUp: Slot | null = null;
  /** How far the lobby's ceiling has been raised, 0 to 1. Below 0: take whatever the scene says, without the show. */
  private raised = -1;

  async init(parent: HTMLElement): Promise<void> {
    await this.app.init({
      resizeTo: parent,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 3),
      background: 0x1b2745,
    });
    parent.appendChild(this.app.canvas);
    this.app.canvas.style.touchAction = 'none';
    this.app.canvas.style.display = 'block';

    this.app.stage.addChild(this.sky, this.world);
    this.world.addChild(
      this.backdrop,
      this.tower,
      this.cars,
      this.peopleLayer,
      this.shade,
      this.marks,
      this.pulse,
      this.labels,
      this.tagLayer,
      this.floatLayer,
    );

    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.reducedMotion = mq.matches;
    mq.addEventListener('change', (e) => (this.reducedMotion = e.matches));

    this.bindPointer(this.app.canvas);
    this.app.ticker.add((t) => this.frame(t.deltaMS / 1000));
  }

  setScene(scene: Scene): void {
    this.scene = scene;
    this.dirty = true;
  }

  /** Keeps the clock flowing between full scene updates, for the sky and lights. */
  setMinute(minute: number, speed: number): void {
    if (!this.scene) return;
    this.scene.minute = minute;
    this.scene.speed = speed;
  }

  /** New tenants walk in from the street; tenants who leave walk out. */
  tenants(unit: Unit, coming: boolean): void {
    if (coming) this.crowd.arrive(unit);
    else this.crowd.depart(unit);
  }

  /** Empties the tower of people, for when a different game takes the stage. */
  clearPeople(): void {
    this.crowd = new Crowd();
    this.raised = -1;
  }

  /** For checks while developing: how many people are doing what. */
  crowdSummary(): Record<string, number> {
    return this.crowd.summary();
  }

  /** Has the player zoomed in or moved the camera away from the whole-tower view? */
  get zoomed(): boolean {
    return this.zoom > 1.001 && !this.homing;
  }

  /** Glides back to the view that fits the whole tower. */
  resetView(): void {
    this.closeUp = null;
    if (this.reducedMotion) {
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
    } else {
      this.homing = this.zoom > 1.001;
    }
  }

  /** Glides in on one room, wherever it is. */
  focus(slot: Slot): void {
    this.homing = false;
    this.closeUp = slot;
  }

  setInsets(insets: Insets): void {
    this.insets = insets;
  }

  /** A short message that rises from a unit and fades, e.g. "+$5,000 deposit". */
  floatText(slot: Slot, message: string, good = true): void {
    const text = new Text({
      text: message,
      style: { fontFamily: FONT, fontSize: 9.5, fontWeight: '700', fill: good ? COLOR.amber : COLOR.coral, stroke: { color: COLOR.ink, width: 2.5, join: 'round' } },
    });
    text.resolution = 3;
    text.anchor.set(0.5, 1);
    const x = unitX(slot.col) + (slot.width * CELL_W) / 2;
    const y = floorY(slot.floor) + floorH(slot.floor) / 2 + 6;
    text.position.set(x, y);
    this.floatLayer.addChild(text);
    this.floaters.push({ text, age: 0, x, y });
  }

  // ---------- camera ----------

  private layout(): { x: number; y: number; s: number } {
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    const availW = Math.max(120, W - this.insets.left - this.insets.right);
    const availH = Math.max(160, H - this.insets.top - this.insets.bottom);
    const top = this.scene ? topFloor(this.scene.units) : 1;
    const floors = Math.min(MAX_FLOORS + 1, Math.max(6, top + 3));
    const worldW = TOWER_W + 84;
    const worldH = floors * FLOOR_H + getLobbyRise() + 30;
    const fit = Math.min(availW / worldW, availH / worldH, 2.2);
    if (this.closeUp) {
      // Close enough to read its badge, with the room in the middle of what the panels leave free.
      const c = this.closeUp;
      this.zoom = Math.max(1, Math.min(3, 1.15 / fit));
      const z = fit * this.zoom;
      this.panX = (TOWER_W / 2 - unitX(c.col) - (c.width * CELL_W) / 2) * z;
      this.panY = 30 * z - availH / 2 - (floorY(c.floor) + floorH(c.floor) / 2) * z;
    }
    const s = fit * this.zoom;

    if (this.zoom <= 1.001) {
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
    } else {
      const maxPanX = Math.max(0, (worldW * s - availW) / 2);
      const maxPanY = Math.max(0, ((MAX_FLOORS + 1) * FLOOR_H + getLobbyRise() + 30) * s - availH);
      this.panX = Math.max(-maxPanX, Math.min(maxPanX, this.panX));
      this.panY = Math.max(0, Math.min(maxPanY, this.panY));
    }
    const x = this.insets.left + availW / 2 - (TOWER_W / 2) * s + this.panX;
    const y = this.insets.top + availH - 30 * s + this.panY;
    return { x, y, s };
  }

  private toCell(sx: number, sy: number): Cell {
    const wx = (sx - this.world.x) / this.world.scale.x;
    const wy = (sy - this.world.y) / this.world.scale.y;
    return { col: Math.floor(wx / CELL_W), floor: floorAt(wy) };
  }

  private bindPointer(el: HTMLCanvasElement): void {
    const local = (e: PointerEvent | WheelEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    el.addEventListener('pointerdown', (e) => {
      this.homing = false;
      this.closeUp = null;
      const p = local(e);
      this.pointers.set(e.pointerId, { x: p.x, y: p.y, sx: p.x, sy: p.y, moved: false });
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Capture is a nicety; a pointer the browser no longer tracks is fine to skip.
      }
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      }
    });
    el.addEventListener('pointermove', (e) => {
      const p = local(e);
      const held = this.pointers.get(e.pointerId);
      if (!held) {
        if (e.pointerType === 'mouse') this.onPoint(this.toCell(p.x, p.y), 'hover', e.pointerType);
        return;
      }
      const dx = p.x - held.x;
      const dy = p.y - held.y;
      held.x = p.x;
      held.y = p.y;
      if (Math.hypot(p.x - held.sx, p.y - held.sy) > 8) held.moved = true;
      if (this.pointers.size === 2 && this.pinch) {
        const [a, b] = [...this.pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        this.zoom = Math.max(1, Math.min(3, this.pinch.zoom * (dist / Math.max(1, this.pinch.dist))));
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        this.panX += mx - this.pinch.mx;
        this.panY += my - this.pinch.my;
        this.pinch.mx = mx;
        this.pinch.my = my;
        for (const q of this.pointers.values()) q.moved = true;
        return;
      }
      if (!held.moved) return;
      if (this.dragMovesGhost) {
        this.onPoint(this.toCell(p.x, p.y), 'drag', e.pointerType);
      } else {
        this.panX += dx;
        this.panY += dy;
      }
    });
    const end = (e: PointerEvent, cancelled: boolean) => {
      const held = this.pointers.get(e.pointerId);
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      if (!held || cancelled) return;
      if (!held.moved) this.onPoint(this.toCell(held.x, held.y), 'tap', e.pointerType);
    };
    el.addEventListener('pointerup', (e) => end(e, false));
    el.addEventListener('pointercancel', (e) => end(e, true));
    el.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && !this.pointers.has(e.pointerId)) this.onPoint(null, 'leave', e.pointerType);
    });
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.homing = false;
        this.closeUp = null;
        this.zoom = Math.max(1, Math.min(3, this.zoom * Math.exp(-e.deltaY * 0.0015)));
      },
      { passive: false },
    );
  }

  // ---------- per frame ----------

  private frame(dt: number): void {
    if (this.homing) {
      const k = Math.min(1, dt * 9);
      this.zoom += (1 - this.zoom) * k;
      this.panX -= this.panX * k;
      this.panY -= this.panY * k;
      if (this.zoom < 1.01) {
        this.zoom = 1;
        this.homing = false;
      }
    }
    const scene = this.scene;
    if (!scene) return;
    this.time += dt;

    this.stepLobby(scene.grand ? 1 : 0, dt);
    const target = this.layout();
    if (!this.cam.ready || this.reducedMotion) {
      this.cam = { ...target, ready: true };
    } else {
      const k = Math.min(1, dt * 10);
      this.cam.x = lerp(this.cam.x, target.x, k);
      this.cam.y = lerp(this.cam.y, target.y, k);
      this.cam.s = lerp(this.cam.s, target.s, k);
    }
    this.world.position.set(this.cam.x, this.cam.y);
    this.world.scale.set(this.cam.s);

    const hour = hourFloat(scene.minute);
    const lightKey = Math.floor(hour * 4);
    if (lightKey !== this.lastLightKey) {
      this.lastLightKey = lightKey;
      this.dirty = true;
    }
    this.sky.clear().rect(0, 0, this.app.screen.width, this.app.screen.height).fill(skyAt(hour));

    if (this.dirty) {
      this.dirty = false;
      this.redraw(scene, hour);
    }
    this.crowd.update(dt * scene.speed, scene.units, scene.minute, scene.cars, 1 + scene.lift * 0.6);
    this.liftTier = scene.lift;
    this.crowd.draw(this.peopleLayer, this.reducedMotion);
    this.drawCar();
    this.drawPulse(scene);
    this.stepFloaters(dt);
  }

  /** Glides the tower up (or back down) over about two seconds when the lobby changes height. */
  private stepLobby(want: number, dt: number): void {
    if (this.raised === want) return;
    const step = dt / 2;
    const from = this.raised;
    this.raised = from < 0 || this.reducedMotion || Math.abs(want - from) <= step ? want : from + Math.sign(want - from) * step;
    const t = this.raised;
    setLobbyRise(FLOOR_H * t * t * (3 - 2 * t));
    this.dirty = true;
  }

  // ---------- drawing ----------

  private text(str: string, size: number, color: number, bold = false): Text {
    let t = this.textPool[this.textUsed];
    if (!t) {
      t = new Text({ text: '', style: { fontFamily: FONT, fontSize: 12, fill: 0xffffff } });
      t.resolution = 3;
      this.textPool.push(t);
      this.labels.addChild(t);
    }
    this.textUsed++;
    t.visible = true;
    t.text = str;
    t.style.fontSize = size;
    t.style.fill = color;
    t.style.fontWeight = bold ? '700' : '500';
    t.anchor.set(0, 0);
    t.alpha = 1;
    return t;
  }

  private redraw(scene: Scene, hour: number): void {
    const units = scene.units;
    const day = daylight(hour);
    const sky = skyAt(hour);
    const hourInt = Math.floor(hour);
    // Floor numbers switch between dark and light ink so they never wash out at dawn or dusk.
    const brightSky = ((sky >> 16) & 255) * 0.3 + ((sky >> 8) & 255) * 0.59 + (sky & 255) * 0.11 > 120;
    this.textUsed = 0;

    // Far skyline, ground and the dark wall behind the rooms.
    const far = mix(sky, 0x0b1124, 0.28);
    const b = this.backdrop.clear();
    const blocks: [number, number, number][] = [
      [-190, 70, 150],
      [-110, 56, 230],
      [-52, 36, 120],
      [TOWER_W + 18, 46, 190],
      [TOWER_W + 70, 62, 110],
      [TOWER_W + 138, 54, 260],
    ];
    for (const [x, w, h] of blocks) b.rect(x, -h, w, h).fill(far);
    b.rect(-3000, 0, 6000 + TOWER_W, 800).fill(mix(0x111830, 0x39445f, day));

    const g = this.tower.clear();
    // Every storey is as wide as the tower: empty cells are hallway, and a floor with nothing on it yet is bare.
    const top = topFloor(units);
    for (let f = 1; f <= top; f++) {
      const bare = f > 1 && !hasRooms(units, f);
      g.rect(-3, floorY(f) - 1, TOWER_W + 4, floorH(f) + 1).fill(COLOR.ink);
      for (let c = 0; c < COLS; c++) {
        if (!unitAt(units, f, c)) this.drawHall(g, c, f, day, c === SHAFT_COL && !hasElevator(units, f), bare);
      }
    }
    for (const u of units) {
      if (u.kind === 'floor') continue;
      const alpha = u.id === scene.liftedId ? 0.3 : 1;
      this.drawUnit(g, u.kind, unitX(u.col), floorY(u.floor), this.windowColor(u, hourInt, day), alpha, floorH(u.floor), u);
      if (u.closed) this.drawShutters(g, u);
    }

    if (getLobbyRise() > 0) this.drawGrandLobby(g, units);
    this.drawKeepsakes(g, scene);
    if (scene.board) this.drawBoard(g, scene.board);
    if (scene.photos > 0) this.drawPhotos(g, scene);

    if (scene.flag) {
      const fx = unitX(SHAFT_COL) + CELL_W / 2;
      const fy = floorY(top);
      g.rect(fx - 1, fy - 30, 2, 30).fill(COLOR.label);
      g.poly([fx + 1, fy - 30, fx + 19, fy - 24, fx + 1, fy - 18]).fill(COLOR.amber);
    }

    // Floor numbers down the left side.
    for (let f = 1; f <= Math.min(MAX_FLOORS, top + 1); f++) {
      const t = this.text(String(f), 11, brightSky ? 0x24345f : COLOR.label, true);
      t.alpha = f > top ? 0.55 : 1;
      t.anchor.set(1, 0.5);
      t.position.set(-8, floorY(f) + floorH(f) / 2);
    }

    // Map views.
    const s = this.shade.clear();
    if (scene.overlay !== 'none') {
      for (const u of units) {
        if (u.kind === 'floor') continue;
        s.rect(unitX(u.col) - 3, floorY(u.floor) - 1, DEFS[u.kind].width * CELL_W + 4, floorH(u.floor) + 1).fill({ color: COLOR.ink, alpha: 0.5 });
      }
    }
    if (scene.overlay === 'noise') this.drawNoise(s, units, top);
    if (scene.overlay === 'mood') this.drawMood(s, scene);

    // Selection and the build ghost.
    const m = this.marks.clear();
    const sel = units.find((u) => u.id === scene.selectedId);
    if (sel) {
      m.roundRect(unitX(sel.col) - 2, floorY(sel.floor) - 1, DEFS[sel.kind].width * CELL_W + 2, floorH(sel.floor), 4).stroke({
        width: 2.5,
        color: COLOR.white,
      });
    }
    if (scene.ghost) {
      const gh = scene.ghost;
      const x = unitX(gh.col);
      const y = floorY(gh.floor);
      const w = DEFS[gh.kind].width * CELL_W - 2;
      this.drawUnit(m, gh.kind, x, y, LIT[gh.kind], gh.ok ? 0.92 : 0.4);
      m.roundRect(x - 2, y - 1, w + 4, FLOOR_H, 4).stroke({ width: 2, color: gh.ok ? COLOR.amber : COLOR.coral });
    }

    for (let i = this.textUsed; i < this.textPool.length; i++) this.textPool[i].visible = false;
    this.drawTags(scene.tags);
  }

  /** What the high ceiling makes room for: a carpet, pillars, and a chandelier in each wing. */
  private drawGrandLobby(g: Graphics, units: readonly Unit[]): void {
    const show = Math.max(0, this.raised * 4 - 3);
    const top = floorY(1) + 1;
    for (const u of units) {
      if (u.kind !== 'lobby') continue;
      const x = unitX(u.col);
      const w = DEFS.lobby.width * CELL_W - 2;
      g.rect(x + 2, -4, w - 4, 2.5).fill({ color: 0xa2414f, alpha: show });
      for (let c = 1; c < DEFS.lobby.width; c++) g.rect(x + c * CELL_W - 2.5, top + 3, 3, floorH(1) - 6).fill({ color: 0xcfd8f0, alpha: 0.75 * this.raised });
      if (show <= 0) continue;
      const cx = x + w / 2;
      g.circle(cx, top + 17, 26).fill({ color: 0xffe3a6, alpha: 0.22 * show });
      g.rect(cx - 0.8, top, 1.6, 12).fill({ color: 0x8a5a1a, alpha: show });
      g.poly([cx - 14, top + 13, cx + 14, top + 13, cx + 7, top + 21, cx - 7, top + 21]).fill({ color: 0xd08a2a, alpha: show });
      for (let i = -2; i <= 2; i++) g.circle(cx + i * 6, top + 11.5, 2.4).fill({ color: 0xfffbe8, alpha: show });
    }
  }

  /** A corkboard by the elevator with five pips, one for each day checked off this week. */
  private drawBoard(g: Graphics, board: NonNullable<Scene['board']>): void {
    const x = unitX(BOARD_COL) + 5;
    const y = HANG_Y - 1;
    g.rect(x, y, 19, 13).fill(0x4a3626);
    g.rect(x + 1.2, y + 1.2, 16.6, 10.6).fill(0xc9935a);
    if (board.waiting) {
      g.rect(x + 6, y + 2.2, 7, 5).fill(0xf6efe0);
      g.circle(x + 9.5, y + 2.6, 0.9).fill(COLOR.coral);
    }
    for (let i = 0; i < PER_CARD; i++) g.circle(x + 3.4 + i * 3.05, y + 9.4, 1.15).fill(i < board.stamps ? 0xffe98a : 0x7a5230);
  }

  /** What filled cards have brought, along the lobby floor, and the crate the next one is in. */
  private drawKeepsakes(g: Graphics, scene: Scene): void {
    const kinds = KEEPSAKES.length;
    for (let i = 0; i < Math.min(kinds, scene.keepsakes); i++) {
      drawKeepsake(g, KEEPSAKES[i].id, unitX(keepsakeCol(i)) + CELL_W / 2 - 1, scene.keepsakes >= kinds + i + 1);
    }
    const stamps = scene.board?.stamps ?? 0;
    if (stamps < 1 || stamps >= PER_CARD || scene.keepsakes >= kinds * 2) return;
    // The lid lifts a little with every check-off.
    const x = unitX(keepsakeCol(scene.keepsakes % kinds)) + CELL_W / 2 - 1;
    const lift = (stamps - 1) * 1.6;
    if (stamps > 1) g.rect(x - 6, -12 - lift, 12, lift + 1).fill(0xfff2b8);
    g.rect(x - 8, -12, 16, 9.5).fill(0x9a6a3a);
    g.rect(x - 8, -8.4, 16, 1.2).fill(0x6f4a26);
    g.rect(x - 9, -14 - lift, 18, 2.6).fill(0xb98248);
  }

  /** Little frames on the lobby wall, one to a cell, from the left. */
  private drawPhotos(g: Graphics, scene: Scene): void {
    const cells: number[] = [];
    for (let c = 0; c < COLS; c++) if (c !== SHAFT_COL && c !== BOARD_COL) cells.push(c);
    const tints = [COLOR.amber, 0x4fd1b5, 0xff7a6b, 0x8fc7ee];
    const y = HANG_Y;
    const n = Math.min(cells.length, scene.photos);
    for (let i = 0; i < n; i++) {
      const x = unitX(cells[i]) + 8;
      g.rect(x, y, 13, 10).fill(0x4a3626);
      g.rect(x + 1.5, y + 1.5, 10, 7).fill(tints[i % tints.length]);
    }
    if (scene.photoNew) {
      const x = unitX(cells[n - 1]) + 21.5;
      g.circle(x, y, 4).fill(COLOR.ink);
      g.circle(x, y, 2.8).fill(COLOR.coral);
    }
  }

  private windowColor(u: Unit, hour: number, day: number): number {
    if (u.kind === 'garden') return mix(0x3f8f58, LIT.garden, day);
    if (u.kind === 'stairs') return mix(0x8e9bc4, LIT.stairs, day);
    if (u.kind === 'kiosk') return LIT.kiosk;
    if (u.closed || (needsTenant(u.kind) && !u.tenant)) return COLOR.glassDark;
    const lights = LIGHTS[u.kind] ?? [];
    if (lights.some((w) => inWindow(hour, w))) return LIT[u.kind];
    return mix(COLOR.glassDark, COLOR.glassDay, day);
  }

  /** An empty stretch of a storey: plain wall, a floor to walk on, a ceiling lamp. */
  private drawHall(g: Graphics, col: number, floor: number, day: number, stairs: boolean, bare: boolean): void {
    const x = unitX(col);
    const y = floorY(floor);
    g.rect(x - 1, y + 1, CELL_W + 1, FLOOR_H - 2).fill(mix(0x27315a, 0x4a5782, day));
    g.rect(x - 1, y + FLOOR_H - 4, CELL_W + 1, 3).fill(mix(0x3a4674, 0x6a78a6, day));
    if (stairs) {
      // Where the elevator does not reach yet, the core is a stairwell.
      const step = mix(0x56638f, 0x8e9bc4, day);
      for (let i = 0; i < 5; i++) g.rect(x + 3 + i * 4.6, y + FLOOR_H - 9 - i * 5.6, 6.4, 1.8).fill(step);
    } else if (bare) {
      // Nobody has moved anything in: an open window frame and no lamp.
      g.rect(x + 8, y + 9, 12, 13).fill({ color: COLOR.ink, alpha: 0.22 }).stroke({ width: 1.4, color: mix(0x56638f, 0x8e9bc4, day), alignment: 1 });
    } else {
      g.circle(x + CELL_W / 2 - 1, y + 5, 1.7).fill({ color: 0xffe3a6, alpha: 0.95 - day * 0.6 });
    }
  }

  private drawUnit(g: Graphics, kind: UnitKind, x: number, y: number, glass: number, alpha: number, h = FLOOR_H, unit?: Unit): void {
    const cells = DEFS[kind].width;
    const w = cells * CELL_W - 2;
    g.roundRect(x, y + 1, w, h - 2, 2).fill({ color: BODY[kind], alpha });
    for (let c = 0; c < cells; c++) {
      const cx = x + c * CELL_W;
      const top = y + 1;
      switch (kind) {
        case 'apartment':
          g.rect(cx + 9, top + 9, 12, 14).fill({ color: glass, alpha });
          break;
        case 'office':
          g.rect(cx + 4, top + 9, 21, 13).fill({ color: glass, alpha });
          break;
        case 'cafe':
          g.rect(cx + 5, top + 10, 19, 18).fill({ color: glass, alpha });
          break;
        case 'restaurant':
          g.rect(cx + 4, top + 6, 21, 22).fill({ color: glass, alpha });
          break;
        case 'lobby':
          g.rect(cx + 3, top + 6, 23, h - 10).fill({ color: glass, alpha });
          break;
        case 'gym':
          g.rect(cx + 5, top + 13, 6, 7).fill({ color: glass, alpha });
          g.rect(cx + 19, top + 13, 6, 7).fill({ color: glass, alpha });
          break;
        case 'garden':
          g.rect(cx + 13, top + 20, 2, 12).fill({ color: 0x1a3a29, alpha });
          g.circle(cx + 14, top + 15, 7.5).fill({ color: glass, alpha });
          break;
        case 'daycare': {
          // Round windows, and blocks along the sill.
          g.circle(cx + 14, top + 14, 7).fill({ color: glass, alpha });
          const blocks = [0xff7a6b, 0xf6b94b, 0x8fb8ff];
          for (let i = 0; i < 3; i++) g.rect(cx + 4 + i * 7, top + 25, 6, 6).fill({ color: blocks[(i + c) % 3], alpha });
          break;
        }
        case 'flowers':
          g.rect(cx + 4, top + 7, 21, 13).fill({ color: glass, alpha });
          g.rect(cx + 3, top + 27, 23, 5).fill({ color: 0x5d3a24, alpha });
          for (let i = 0; i < 4; i++) g.circle(cx + 6 + i * 5.6, top + 24, 3).fill({ color: [0xff8fb8, 0xfff0b8, 0xff7a6b, 0xc49bff][(i + c) % 4], alpha });
          break;
        case 'hotel': {
          // One window to a room. Only the rooms taken tonight are lit.
          const dark = unit?.guests !== undefined && c >= unit.guests;
          g.rect(cx + 7, top + 8, 15, 15).fill({ color: dark ? COLOR.glassDark : glass, alpha });
          g.rect(cx + 7, top + 24.5, 15, 2).fill({ color: 0xf6b94b, alpha });
          break;
        }
        case 'grocery':
          for (let i = 0; i < 4; i++) g.rect(cx + 1 + i * 6.8, top + 4, 6.8, 5).fill({ color: i % 2 ? 0xf6efe0 : 0x7fc25a, alpha });
          g.rect(cx + 4, top + 11, 21, 12).fill({ color: glass, alpha });
          for (let i = 0; i < 3; i++) g.circle(cx + 7.5 + i * 7, top + 28, 3).fill({ color: [0xe2574c, 0xf6b94b, 0x8fd06a][(i + c) % 3], alpha });
          break;
        case 'bookshop':
          g.rect(cx + 4, top + 7, 21, 23).fill({ color: glass, alpha });
          for (let row = 0; row < 2; row++) {
            for (let i = 0; i < 5; i++) g.rect(cx + 5.5 + i * 3.8, top + 9 + row * 11, 2.8, 8).fill({ color: [0x8a3b3b, 0x2f5d7c, 0x3f7a4f, 0xb98248, 0x5d3a7a][(i + row + c) % 5], alpha });
          }
          break;
        case 'karaoke':
          g.rect(cx + 4, top + 8, 21, 14).fill({ color: glass, alpha });
          g.circle(cx + 11, top + 29, 2.4).fill({ color: 0xffe98a, alpha });
          g.rect(cx + 12.4, top + 20, 1.5, 9).fill({ color: 0xffe98a, alpha });
          g.rect(cx + 12.4, top + 20, 6, 2.2).fill({ color: 0xffe98a, alpha });
          break;
        case 'penthouse':
          // Glass from floor to ceiling, and a railing.
          g.rect(cx + 2, top + 4, 25, 25).fill({ color: glass, alpha });
          g.rect(cx + 14, top + 4, 1, 25).fill({ color: BODY.penthouse, alpha });
          g.rect(cx + 1, top + 25, 27, 1.6).fill({ color: 0xf2f5ff, alpha });
          break;
        case 'family':
          g.rect(cx + 7, top + 9, 15, 13).fill({ color: glass, alpha });
          g.rect(cx + 14, top + 9, 1.2, 13).fill({ color: BODY.family, alpha });
          g.rect(cx + 7, top + 23, 15, 3).fill({ color: 0x6fcf86, alpha });
          break;
        case 'kiosk':
          // A striped awning over a lit counter.
          g.rect(cx + 4, top + 15, 20, 12).fill({ color: glass, alpha });
          g.rect(cx + 4, top + 27, 20, 5).fill({ color: 0x3f2d5e, alpha });
          for (let i = 0; i < 4; i++) g.rect(cx + 3 + i * 5.5, top + 9, 5.5, 6).fill({ color: i % 2 ? 0xf6efe0 : 0xe2574c, alpha });
          break;
        case 'stairs':
          // A flight going down to the floor below, with a handrail.
          g.rect(cx + 2, top + FLOOR_H - 9, 24, 6).fill({ color: 0x232d52, alpha });
          for (let i = 0; i < 5; i++) g.rect(cx + 3 + i * 4.6, top + FLOOR_H - 10 - i * 5, 6.2, 2).fill({ color: glass, alpha });
          g.moveTo(cx + 4, top + FLOOR_H - 17).lineTo(cx + 25, top + 6).stroke({ width: 1.2, color: glass, alpha: alpha * 0.7 });
          break;
        case 'elevator':
          g.rect(cx + 2, top, 1.5, h - 2).fill({ color: 0x2a3866, alpha });
          g.rect(cx + CELL_W - 5.5, top, 1.5, h - 2).fill({ color: 0x2a3866, alpha });
          break;
      }
    }
  }

  /** Shutters over a shop that went out of business. */
  private drawShutters(g: Graphics, u: Unit): void {
    const x = unitX(u.col);
    const y = floorY(u.floor) + 4;
    const w = DEFS[u.kind].width * CELL_W - 2;
    g.rect(x + 2, y, w - 4, FLOOR_H - 7).fill(0x59627d);
    for (let i = 1; i < 6; i++) g.rect(x + 2, y + i * 4.6, w - 4, 1).fill(0x3d4560);
  }

  /** Tints each cell by how loud it gets, and names the sources. */
  private drawNoise(s: Graphics, units: readonly Unit[], top: number): void {
    for (let floor = 2; floor <= Math.min(MAX_FLOORS, top + 1); floor++) {
      for (let col = 0; col < COLS; col++) {
        if (col === SHAFT_COL) continue;
        const loud = loudestAt(units, floor, col);
        if (loud <= 0) continue;
        s.rect(unitX(col), floorY(floor), CELL_W, FLOOR_H).fill({ color: COLOR.coral, alpha: Math.min(0.75, 0.12 + loud / 36) });
      }
    }
    for (const u of units) {
      const n = DEFS[u.kind].noise;
      if (!n || u.closed || u.kind === 'elevator') continue;
      const when = n.day && n.evening ? 'day and evening' : n.day ? 'day' : 'evening';
      const t = this.text(`${DEFS[u.kind].name} · ${when}`, 10, COLOR.navy, true);
      const tx = unitX(u.col) + 4;
      const ty = floorY(u.floor) + 10;
      s.roundRect(tx - 3, ty - 2, t.width + 8, 16, 6).fill(COLOR.coral);
      t.position.set(tx + 1, ty);
    }
  }

  private drawMood(s: Graphics, scene: Scene): void {
    for (const u of scene.units) {
      const report = scene.reports.get(u.id);
      if (!report) continue;
      const vacant = needsTenant(u.kind) && !u.tenant;
      const value = Math.round(vacant ? report.total : u.mood);
      const w = DEFS[u.kind].width * CELL_W - 2;
      const x = unitX(u.col);
      const y = floorY(u.floor) + 1;
      s.roundRect(x, y, w, FLOOR_H - 2, 2).fill({ color: moodColor(value), alpha: vacant ? 0.4 : 0.85 });
      const t = this.text(vacant ? `(${value})` : String(value), 13, COLOR.navy, true);
      t.anchor.set(0.5, 0.5);
      t.position.set(x + w / 2, y + (FLOOR_H - 2) / 2);
    }
  }

  private drawTags(tags: readonly TagView[]): void {
    tags.forEach((tag, i) => {
      let item = this.tagPool[i];
      if (!item) {
        const box = new Container();
        const bg = new Graphics();
        const text = new Text({ text: '', style: { fontFamily: FONT, fontSize: 11, fontWeight: '700', fill: COLOR.navy } });
        text.resolution = 3;
        box.addChild(bg, text);
        this.tagLayer.addChild(box);
        item = { box, bg, text };
        this.tagPool.push(item);
      }
      item.box.visible = true;
      item.text.text = tag.text;
      const w = item.text.width + 12;
      const fill = tag.tone === 'good' ? COLOR.teal : tag.tone === 'bad' ? COLOR.coral : COLOR.amber;
      item.bg.clear().roundRect(0, 0, w, 18, 7).fill(fill);
      if (tag.badge) item.bg.roundRect(0, 0, w, 18, 7).stroke({ width: 1.5, color: COLOR.ink });
      item.text.position.set(6, 2);
      const cx = unitX(tag.col) + (tag.width * CELL_W) / 2;
      const x = tag.badge ? unitX(tag.col) + tag.width * CELL_W - w + 2 : Math.max(-36, Math.min(TOWER_W + 36 - w, cx - w / 2));
      item.box.position.set(x, floorY(tag.floor) + (tag.badge ? -7 : 9));
    });
    for (let i = tags.length; i < this.tagPool.length; i++) this.tagPool[i].box.visible = false;
  }

  /** The elevator car is decoration: it travels more during rush hours. */
  private liftTier = 0;

  /** The cars go where the people waiting for them need them to go. Several share the shaft side by side. */
  private drawCar(): void {
    const floors = this.crowd.carFloors;
    const n = floors.length;
    const room = n === 1 ? CELL_W - 14 : CELL_W - 9;
    const gapX = 2;
    const w = (room - gapX * (n - 1)) / n;
    const left = unitX(SHAFT_COL) + (CELL_W - 2 - room) / 2;
    this.cars.clear();
    floors.forEach((y, i) => {
      this.cars.roundRect(left + i * (w + gapX), feetY(y) - FLOOR_H + 5, w, FLOOR_H - 8, Math.min(3, w / 3)).fill(CAR_COLOR[this.liftTier] ?? COLOR.amber);
    });
  }

  private drawPulse(scene: Scene): void {
    const g = this.pulse.clear();
    if (scene.pulses.length === 0) return;
    const wave = this.reducedMotion ? 0.5 : (Math.sin(this.time * 3.2) + 1) / 2;
    for (const p of scene.pulses) {
      const w = p.width * CELL_W;
      g.roundRect(unitX(p.col) - 2 - wave * 2, floorY(p.floor) - 1 - wave * 2, w + 2 + wave * 4, floorH(p.floor) + wave * 4, 6).stroke({
        width: 2,
        color: COLOR.amber,
        alpha: 0.4 + wave * 0.6,
      });
    }
  }

  private stepFloaters(dt: number): void {
    for (const f of this.floaters) {
      f.age += dt;
      const t = Math.min(1, f.age / 1.8);
      f.text.position.set(f.x, f.y - (this.reducedMotion ? 8 : t * 16));
      f.text.alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
    }
    const done = this.floaters.filter((f) => f.age >= 1.8);
    for (const f of done) f.text.destroy();
    if (done.length) this.floaters = this.floaters.filter((f) => f.age < 1.8);
  }
}
