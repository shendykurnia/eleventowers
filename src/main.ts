// Wires the simulation, the tower view and the UI together.

import './styles.css';
import { applyAction, chooseAction, type BotAction } from './sim/bot';
import { award, loadAlbum, openWall, photoDef, saveAlbum, type Moment } from './sim/album';
import { hourOf } from './sim/clock';
import { DEFS, TUNING } from './sim/defs';
import { addCar, advance, canMove, createGame, demolish, move, moveCost, place, removeCar, setRent, undoLift, upgradeLift } from './sim/game';
import { canPlace, COLS, elevatorTop, MAX_FLOORS, SHAFT_COL, suggestSpot, unitAt } from './sim/grid';
import { allReports, factorValue, moodReport } from './sim/mood';
import { hasFeature, isUnlocked } from './sim/onboarding';
import { builtCount, findUnit, rideFor, unitsOf, upkeepOn } from './sim/queries';
import { clearSave, loadGame, saveGame, type KeyValueStore } from './sim/save';
import type { GameState, MoodReport, PlaceCheck, RentLevel, Unit, UnitKind } from './sim/types';
import { TowerView, type Cell, type Overlay, type PointPhase, type Slot, type TagView } from './render/towerView';
import { Sound } from './ui/audio';
import { short, signed } from './ui/format';
import { HintQueue, STEP_HINTS, type HintContext, type HintDef } from './ui/hints';
import { Ui } from './ui/ui';

function openStore(): KeyValueStore {
  try {
    const s = window.localStorage;
    s.getItem('eleventowers.probe');
    return s;
  } catch {
    const mem = new Map<string, string>();
    return { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) };
  }
}

const POOR = 'Not enough cash yet.';

/** What the watch line says when the bot's game unlocks something. */
const NEW_IN_DEMO: Record<string, string> = {
  office: 'New: Office',
  cafe: 'New: Café',
  elevator: 'New: Elevator',
  restaurant: 'New: Restaurant',
  noise: 'New: Noise view',
  garden: 'New: Sky garden',
  kiosk: 'New: Kiosk',
  cars: 'New: Extra elevator cars',
  upkeep: 'Big towers cost money to run',
  express: 'New: Express elevator',
  stairs: 'New: Stairs',
  gym: 'New: Gym',
  moodView: 'New: Mood view',
  rentDial: 'New: Rent dial',
};

/** Watch-mode pacing, in real seconds. The bot plays like someone thinking, not like a script. */
const BOT = { firstMove: 2.5, show: 1.2, rest: 3, afterUnlock: 4, recheck: 1.5, lookAtNoise: 7 };

function newSeed(): number {
  return (Date.now() % 2147483646) + 1;
}

function slotOf(u: Unit): Slot {
  return { floor: u.floor, col: u.col, width: DEFS[u.kind].width };
}

async function start(): Promise<void> {
  const app = document.getElementById('app')!;
  const stage = document.createElement('div');
  stage.id = 'stage';
  app.appendChild(stage);

  const store = openStore();
  const sound = new Sound(store);
  // Browsers hold audio back until the player taps or presses a key.
  window.addEventListener('pointerdown', () => sound.wake(), true);
  window.addEventListener('keydown', () => sound.wake(), true);
  let state: GameState = loadGame(store) ?? createGame(newSeed());
  /** Photos on the lobby wall. They belong to the player, not to one tower. */
  const album = loadAlbum(store);

  // What the player is doing right now. None of this is saved.
  let speed = 1;
  let overlay: Overlay = 'none';
  let mode: 'idle' | 'build' | 'move' = 'idle';
  let kind: UnitKind | null = null;
  let ghost: Cell | null = null;
  let selectedId: number | null = null;
  let undo: { id: number; until: number } | null = null;
  /** When the chance to take back an elevator upgrade runs out. */
  let liftUndoUntil = 0;
  let speedTouched = false;
  let confirmDemolishUntil = 0;
  let confirmResetUntil = 0;
  let menuOpen = false;
  let wallOpen = false;
  /** How many of the photos on screen are being seen for the first time. */
  let wallNew = 0;
  /** New photos waiting to be pointed out, one at a time. */
  let toShow: Moment[] = [];
  let nextShowAt = 0;
  let flash: { slot: Slot; until: number } | null = null;
  let hints = new HintQueue();
  let hint: HintDef | null = null;
  let dirty = true;
  let wasZoomed = false;
  let lastHour = -1;
  let lastSave = 0;
  let now = 0;

  // Watch mode: a bot plays a game of its own. The player's game waits here, untouched and unsaved-over.
  let own: { state: GameState; speed: number } | null = null;
  const bot = { clock: 0, nextAt: 0, pending: null as BotAction | null, commitAt: 0, say: '', done: false, noiseOffAt: 0 };

  const view = new TowerView();
  await view.init(stage);
  const ui = new Ui(app, act);

  const units = () => unitsOf(state);
  const selected = () => findUnit(state, selectedId) ?? null;

  // ---------- placing and moving ----------

  /** The nearest spot to a tapped cell where this kind fits its wing. */
  function snap(k: UnitKind, cell: Cell, ignoreId = -1): Cell {
    const floor = Math.max(2, Math.min(MAX_FLOORS, cell.floor));
    if (k === 'elevator') return { floor, col: SHAFT_COL };
    const w = DEFS[k].width;
    const rightWing = cell.col === SHAFT_COL ? (ghost?.col ?? 0) > SHAFT_COL : cell.col > SHAFT_COL;
    const lo = rightWing ? SHAFT_COL + 1 : 0;
    const hi = rightWing ? COLS - w : SHAFT_COL - w;
    const want = Math.max(lo, Math.min(hi, cell.col - Math.floor((w - 1) / 2)));
    const options: number[] = [];
    for (let c = lo; c <= hi; c++) options.push(c);
    options.sort((a, b) => Math.abs(a - want) - Math.abs(b - want));
    const fit = options.find((c) => canPlace(units(), k, floor, c, ignoreId).ok);
    return { floor, col: fit ?? want };
  }

  function ghostCheck(): PlaceCheck | null {
    if (!ghost || !kind) return null;
    if (mode === 'build') {
      const check = canPlace(units(), kind, ghost.floor, ghost.col);
      if (!check.ok) return check;
      return state.cash < DEFS[kind].cost ? { ok: false, reason: POOR } : check;
    }
    const unit = selected();
    if (!unit) return null;
    if (unit.floor === ghost.floor && unit.col === ghost.col) return { ok: false, reason: 'Tap where it should go.' };
    const check = canMove(units(), unit, ghost.floor, ghost.col);
    if (!check.ok) return check;
    return state.cash < moveCost(unit) ? { ok: false, reason: POOR } : check;
  }

  /** The tower as it would be with the ghost in place. */
  function imagined(): { units: Unit[]; unit: Unit } | null {
    if (!ghost || !kind) return null;
    if (mode === 'build') {
      const unit: Unit = { id: -999, kind, floor: ghost.floor, col: ghost.col, mood: 50, tenant: null, noticeDays: 0, depositPaid: false, rent: 'normal' };
      return { units: [...units(), unit], unit };
    }
    const orig = selected();
    if (!orig) return null;
    const unit = { ...orig, floor: ghost.floor, col: ghost.col };
    return { units: units().map((u) => (u.id === orig.id ? unit : u)), unit };
  }

  function leaveMode(): void {
    mode = 'idle';
    kind = null;
    ghost = null;
    dirty = true;
  }

  function pick(k: UnitKind): void {
    if (mode === 'build' && kind === k) return leaveMode();
    mode = 'build';
    kind = k;
    selectedId = null;
    wallOpen = false;
    ghost = suggestSpot(units(), k) ?? { floor: 2, col: k === 'elevator' ? SHAFT_COL : 0 };
    dirty = true;
  }

  function commit(): void {
    if (!ghost || !kind) return;
    if (!ghostCheck()?.ok) return sound.play('deny');
    if (mode === 'build') {
      const k = kind;
      const result = place(state, k, ghost.floor, ghost.col);
      if (!result.ok || !result.unit) return;
      undo = { id: result.unit.id, until: now + 5 };
      sound.play('place');
      const near = snap(k, ghost);
      const next = canPlace(units(), k, near.floor, near.col).ok ? near : suggestSpot(units(), k);
      if (next && state.cash >= DEFS[k].cost) ghost = next;
      else leaveMode();
    } else {
      const unit = selected();
      if (unit && move(state, unit.id, ghost.floor, ghost.col).ok) {
        sound.play('place');
        leaveMode();
      }
    }
    dirty = true;
  }

  view.onPoint = (cell: Cell | null, phase: PointPhase, pointerType: string) => {
    if (menuOpen && phase === 'tap') {
      menuOpen = false;
      dirty = true;
    }
    // While watching, taps on the tower do nothing; dragging and zooming still work.
    if (own) return;
    if (mode !== 'idle' && kind) {
      if (!cell || phase === 'leave') return;
      const ignore = mode === 'move' ? (selectedId ?? -1) : -1;
      const spot = snap(kind, cell, ignore);
      const same = !!ghost && ghost.floor === spot.floor && ghost.col === spot.col;
      if (!same) {
        ghost = spot;
        dirty = true;
      }
      if (phase === 'tap' && (pointerType === 'mouse' || same)) commit();
      return;
    }
    if (phase !== 'tap' || !cell) return;
    const hit = unitAt(units(), cell.floor, cell.col);
    if (hit?.kind === 'lobby' && album.open) {
      sound.play('tap');
      return toggleWall(!wallOpen);
    }
    if (wallOpen) toggleWall(false);
    const next = hit && hit.kind !== 'lobby' && hasFeature(state, 'inspector') && hit.id !== selectedId ? hit.id : null;
    if (next !== selectedId) {
      selectedId = next;
      if (next !== null) sound.play('tap');
      confirmDemolishUntil = 0;
      dirty = true;
    }
  };

  // ---------- the lobby wall ----------

  function toggleWall(open: boolean): void {
    wallOpen = open;
    wallNew = open ? album.fresh : 0;
    if (open) {
      selectedId = null;
      if (album.fresh > 0) {
        album.fresh = 0;
        saveAlbum(album, store);
      }
    }
    dirty = true;
  }

  /** Points out one new photo: its room glows, its name floats up, and a line says so. */
  function showPhoto(m: Moment): void {
    const name = photoDef(m.photo).name;
    const unit = findUnit(state, m.unitId);
    if (unit) {
      flash = { slot: slotOf(unit), until: now + 4 };
      view.floatText(slotOf(unit), name);
    }
    ui.ribbon(`New photo: ${name}`);
    sound.play('photo');
    dirty = true;
  }

  // ---------- watch mode ----------

  /** Clears everything that belongs to whoever was playing a moment ago. */
  function clearTable(): void {
    overlay = 'none';
    selectedId = null;
    undo = null;
    liftUndoUntil = 0;
    menuOpen = false;
    wallOpen = false;
    toShow = [];
    flash = null;
    confirmDemolishUntil = 0;
    confirmResetUntil = 0;
    hint = null;
    lastHour = -1;
    leaveMode();
    view.clearPeople();
  }

  function startWatch(): void {
    if (!own) {
      saveGame(state, store);
      own = { state, speed };
    }
    state = createGame(newSeed());
    speed = 2;
    Object.assign(bot, { clock: 0, nextAt: BOT.firstMove, pending: null, commitAt: 0, say: '', done: false, noiseOffAt: 0 });
    clearTable();
  }

  function stopWatch(): void {
    if (!own) return;
    state = own.state;
    speed = own.speed;
    own = null;
    clearTable();
  }

  /** Shows what the bot is about to do, the same way a player's choice shows. */
  function botShow(action: BotAction): void {
    bot.say = action.why;
    if (action.type === 'wait') {
      bot.nextAt = bot.clock + BOT.recheck;
      return;
    }
    bot.pending = action;
    bot.commitAt = bot.clock + BOT.show;
    if (action.type === 'place') {
      mode = 'build';
      kind = action.kind;
      selectedId = null;
      ghost = { floor: action.floor, col: action.col };
    } else if (action.type === 'move') {
      mode = 'move';
      kind = action.kind;
      selectedId = action.id;
      ghost = { floor: action.floor, col: action.col };
    } else if (action.type === 'car' || action.type === 'lift') {
      selectedId = unitAt(units(), 1, SHAFT_COL)?.id ?? null;
    } else {
      selectedId = action.id;
    }
  }

  function botCommit(action: BotAction): void {
    const done = applyAction(state, action);
    if (done && (action.type === 'car' || action.type === 'lift')) {
      view.floatText({ floor: 1, col: SHAFT_COL, width: 1 }, action.type === 'car' ? 'New car' : 'Upgraded');
      sound.play('place');
    } else if (done && action.type === 'rent') {
      const unit = findUnit(state, action.id);
      if (unit) view.floatText(slotOf(unit), action.level === 'high' ? 'Rent up' : action.level === 'low' ? 'Rent down' : 'Rent normal');
      sound.play('tap');
    } else if (done) {
      sound.play('place');
    }
    bot.pending = null;
    bot.nextAt = bot.clock + BOT.rest;
    selectedId = null;
    leaveMode();
  }

  /** One step of the bot, every frame. It stops with the clock, so pausing pauses it too. */
  function botTick(dt: number): void {
    if (speed === 0) return;
    bot.clock += dt;
    if (bot.noiseOffAt && bot.clock >= bot.noiseOffAt) {
      bot.noiseOffAt = 0;
      if (overlay === 'noise') overlay = 'none';
      dirty = true;
    }
    if (bot.pending) {
      if (bot.clock >= bot.commitAt) botCommit(bot.pending);
      return;
    }
    if (bot.clock < bot.nextAt) return;
    const action = chooseAction(state);
    const was = bot.say + bot.done;
    if (action) {
      bot.done = false;
      botShow(action);
    } else {
      // Nothing it wants to do. Once the tower has topped out, that is the end of the show.
      bot.done = state.towers[0].toppedOut;
      bot.say = '';
      bot.nextAt = bot.clock + BOT.recheck;
    }
    if (bot.pending || was !== bot.say + bot.done) dirty = true;
  }

  // ---------- buttons ----------

  function act(name: string, arg: string): void {
    dirty = true;
    // While watching, the tower belongs to the bot: only the viewer's own controls work.
    if (own && !['menu', 'music', 'sfx', 'speed', 'view', 'fit', 'watch', 'unwatch'].includes(name)) return;
    if (!['menu', 'reset', 'music', 'sfx'].includes(name)) menuOpen = false;
    // Placing, undoing and demolishing have their own sounds; everything else gets a soft tick.
    if (!['place', 'undo', 'demolish', 'sfx', 'addCar', 'removeCar', 'upgradeLift', 'undoLift'].includes(name)) sound.play('tap');
    switch (name) {
      case 'pick':
        pick(arg as UnitKind);
        break;
      case 'place':
        commit();
        break;
      case 'done':
        leaveMode();
        break;
      case 'undo':
        if (undo && demolish(state, undo.id, true).ok) {
          sound.play('undo');
          if (selectedId === undo.id) selectedId = null;
          if (mode === 'build' && kind) ghost = suggestSpot(units(), kind) ?? ghost;
        }
        undo = null;
        break;
      case 'speed':
        speed = Number(arg);
        if (!own) speedTouched = true;
        break;
      case 'view':
        overlay = overlay === arg ? 'none' : (arg as Overlay);
        bot.noiseOffAt = 0;
        break;
      case 'close':
        selectedId = null;
        if (wallOpen) toggleWall(false);
        break;
      case 'wall':
        if (mode !== 'idle') leaveMode();
        toggleWall(true);
        break;
      case 'move': {
        const unit = selected();
        if (!unit) break;
        mode = 'move';
        kind = unit.kind;
        ghost = { floor: unit.floor, col: unit.col };
        break;
      }
      case 'demolish': {
        const unit = selected();
        if (!unit) break;
        if (now < confirmDemolishUntil) {
          const slot = slotOf(unit);
          const result = demolish(state, unit.id);
          if (result.ok) {
            sound.play('demolish');
            view.floatText(slot, `+${short(result.refund ?? 0)}`);
            selectedId = null;
            if (undo?.id === unit.id) undo = null;
          }
          confirmDemolishUntil = 0;
        } else {
          confirmDemolishUntil = now + 4;
          sound.play('tap');
        }
        break;
      }
      case 'music':
        sound.setMusic(!sound.musicOn);
        break;
      case 'sfx':
        sound.setSfx(!sound.sfxOn);
        sound.play('tap');
        break;
      case 'rent':
        if (selectedId !== null) setRent(state, selectedId, arg as RentLevel);
        break;
      case 'addCar':
        sound.play(addCar(state).ok ? 'place' : 'deny');
        break;
      case 'upgradeLift':
        if (upgradeLift(state).ok) {
          liftUndoUntil = now + 5;
          sound.play('place');
        } else sound.play('deny');
        break;
      case 'undoLift':
        if (now < liftUndoUntil && undoLift(state).ok) sound.play('undo');
        liftUndoUntil = 0;
        break;
      case 'removeCar': {
        const result = removeCar(state);
        if (result.ok) {
          sound.play('demolish');
          const unit = selected();
          if (unit) view.floatText(slotOf(unit), `+${short(result.refund ?? 0)}`);
        }
        break;
      }
      case 'menu':
        menuOpen = !menuOpen;
        confirmResetUntil = 0;
        break;
      case 'fit':
        view.resetView();
        break;
      case 'watch':
        startWatch();
        break;
      case 'unwatch':
        stopWatch();
        break;
      case 'reset':
        if (now < confirmResetUntil) {
          clearSave(store);
          state = createGame(newSeed());
          speed = 1;
          overlay = 'none';
          selectedId = null;
          undo = null;
          speedTouched = false;
          menuOpen = false;
          wallOpen = false;
          toShow = [];
          flash = null;
          hints = new HintQueue();
          lastHour = -1;
          leaveMode();
        } else {
          confirmResetUntil = now + 4;
        }
        break;
    }
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (menuOpen) menuOpen = false;
      else if (own) return;
      else if (mode !== 'idle') leaveMode();
      else if (wallOpen) toggleWall(false);
      else selectedId = null;
      dirty = true;
    } else if (e.key === 'Enter' && mode !== 'idle' && !own) {
      commit();
    } else if (speedShown() && (e.key === ' ' || ['1', '2', '3'].includes(e.key))) {
      if (e.target instanceof HTMLButtonElement && e.key === ' ') return;
      e.preventDefault();
      speed = e.key === ' ' ? (speed === 0 ? 1 : 0) : Number(e.key);
      if (!own) speedTouched = true;
      dirty = true;
    }
  });
  window.addEventListener('resize', () => (dirty = true));
  // The bot's game is never saved. The player's was saved when watching began, and has not moved since.
  const save = () => {
    if (!own) saveGame(state, store);
  };
  /** A new player who has not met the speed buttons yet does not get them from the bot's game. */
  const speedShown = () => hasFeature(own?.state ?? state, 'speed');
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) save();
    sound.setHidden(document.hidden);
  });

  // ---------- events from the simulation ----------

  function drainEvents(): void {
    if (state.events.length === 0) return;
    const seen: Moment[] = [];
    for (const e of state.events) {
      if (e.type === 'movein') {
        const unit = findUnit(state, e.unitId);
        // Spelled out for the first few, then just the money.
        const words = state.moveIns <= 3 || e.deposit === 0 ? 'Moved in' : '';
        const cashPart = e.deposit > 0 ? `+${short(e.deposit)}` : '';
        if (unit) {
          view.floatText(slotOf(unit), [words, cashPart].filter(Boolean).join(' '));
          view.tenants(unit, true);
        }
        sound.play('movein');
      } else if (e.type === 'moveout' || e.type === 'notice') {
        const unit = findUnit(state, e.unitId);
        if (unit) {
          view.floatText(slotOf(unit), e.type === 'notice' ? 'Thinking of leaving' : 'Moved out', false);
          if (e.type === 'moveout') view.tenants(unit, false);
        }
        sound.play(e.type);
      } else if (e.type === 'unlock' && own) {
        // In the bot's game an unlock is one quiet line, and the bot takes a moment before using it.
        const line = NEW_IN_DEMO[e.step];
        if (line) {
          if (!bot.pending) bot.say = line;
          bot.nextAt = Math.max(bot.nextAt, bot.clock + BOT.afterUnlock);
        }
        if (e.step === 'noise' && overlay === 'none') {
          overlay = 'noise';
          bot.noiseOffAt = bot.clock + BOT.lookAtNoise;
        }
      } else if (e.type === 'moment') {
        seen.push(e);
      } else if (e.type === 'unlock' && e.step === 'album' && !openWall(album, state)) {
        // The wall is still there from an earlier tower, so there is nothing to announce.
      } else if (e.type === 'unlock') {
        if (e.step === 'album') saveAlbum(album, store);
        sound.play(e.step === 'album' ? 'photo' : 'unlock');
        if (e.grant > 0) {
          ui.cashNote(`City grant +${short(e.grant)}`);
          sound.play('grant', 0.5);
        }
        for (const id of STEP_HINTS[e.step] ?? []) hints.enqueue(id, state);
      } else if (e.type === 'dayEnd') {
        const net = e.income - e.upkeep;
        // Once rooms cost money to run, the day's total says where it came from.
        const split = upkeepOn(state) ? ` (earned ${short(e.income)}, costs ${short(e.upkeep)})` : '';
        ui.ribbon(`Day ${e.day} done: ${net >= 0 ? '+' : '-'}${short(Math.abs(net))}${split}`);
        sound.play('day');
      } else if (e.type === 'loss') {
        if (!own) ui.ribbon('Costs beat earnings today. Fill empty rooms to catch up');
      } else if (e.type === 'toppedOut') {
        ui.ribbon(own ? 'The bot topped out at floor 11' : 'Topped out at floor 11');
        sound.play('topped', 0.3);
      }
    }
    state.events = [];
    dirty = true;
    // Only the player's own game earns photos.
    const fresh = own ? [] : award(album, seen);
    if (fresh.length) {
      if (wallOpen) {
        // Already looking at the wall: they appear in place.
        wallNew += fresh.length;
        album.fresh = 0;
      }
      saveAlbum(album, store);
      if (toShow.length === 0) nextShowAt = Math.max(nextShowAt, now + 1.5);
      toShow.push(...fresh);
    }
  }

  // ---------- drawing ----------

  function refresh(): void {
    const all = units();
    const ride = rideFor(state);
    const waits = ride.waits;
    const reports = allReports(all, ride);
    const tags: TagView[] = [];
    const noiseKnown = isUnlocked(state, 'noise');

    for (const u of all) {
      if (u.tenant && u.noticeDays > 0) {
        tags.push({ ...slotOf(u), text: `Leaving ${u.noticeDays}d`, tone: 'bad', badge: true });
      } else if (noiseKnown && u.kind === 'apartment' && u.tenant && factorValue(reports.get(u.id) ?? null, 'quiet') <= -TUNING.noisyAt) {
        tags.push({ ...slotOf(u), text: 'zz', tone: 'note', badge: true });
      }
    }

    const sel = selected();
    const check = ghostCheck();
    // Only imagine the result where the unit could really go; being short of cash still counts.
    const fits = !!check && (check.ok || check.reason === POOR);
    const dream = mode !== 'idle' && fits ? imagined() : null;
    let preview: MoodReport | null = null;

    if (dream) {
      const rideAfter = rideFor(state, dream.units);
      const waitsAfter = rideAfter.waits;
      preview = moodReport(dream.units, dream.unit, rideAfter);
      if (hasFeature(state, 'previewTags')) {
        // How each neighbour's mood would shift if this went here.
        for (const u of all) {
          if (u.id === dream.unit.id) continue;
          const before = reports.get(u.id);
          // Queues are held still here, so each tag shows only what the new room itself does to that neighbour.
          const after = moodReport(dream.units, u, ride);
          if (!before || !after) continue;
          const delta = after.total - before.total;
          if (delta !== 0) tags.push({ ...slotOf(u), text: `${dream.unit.kind === 'stairs' ? 'Stairs ' : ''}${signed(delta)}`, tone: delta > 0 ? 'good' : 'bad' });
        }
        // One tag on the elevator says what it does to everybody's wait.
        if (waitsAfter !== waits) {
          const worse = waitsAfter > waits;
          tags.push({ floor: elevatorTop(all), col: SHAFT_COL, width: 1, text: `Long waits ${signed(waits - waitsAfter)}`, tone: worse ? 'bad' : 'good' });
        }
      }
    } else if (check?.blockers) {
      // It cannot leave its spot: point at the rooms that would lose their floor.
      for (const u of all) if (check.blockers.includes(u.id)) tags.push({ ...slotOf(u), text: 'Hangs', tone: 'bad' });
    } else if (sel) {
      // Point at what is helping or hurting the selected unit.
      const best = new Map<number, { value: number; label: string }>();
      for (const f of reports.get(sel.id)?.factors ?? []) {
        for (const src of f.sources) {
          const had = best.get(src.id);
          if (!had || Math.abs(src.value) > Math.abs(had.value)) best.set(src.id, src);
        }
      }
      for (const [id, src] of best) {
        const u = findUnit(state, id);
        if (u) tags.push({ ...slotOf(u), text: `${signed(src.value)} ${src.label}`, tone: src.value > 0 ? 'good' : 'bad' });
      }
    }

    const pulse = hint?.pulse?.(hintContext()) ?? null;
    view.dragMovesGhost = mode !== 'idle';
    view.setScene({
      units: all,
      minute: state.minute,
      reports,
      overlay,
      selectedId: mode === 'idle' ? selectedId : null,
      liftedId: mode === 'move' ? selectedId : null,
      ghost: ghost && kind ? { kind, floor: ghost.floor, col: ghost.col, ok: !!check?.ok } : null,
      tags,
      pulses: mode === 'idle' ? [pulse, flash?.slot ?? null].filter((p) => p !== null) : [],
      speed,
      cars: state.towers[0].cars,
      lift: state.towers[0].lift,
      flag: state.towers[0].toppedOut,
      photos: own ? 0 : album.photos.length,
      photoNew: !own && album.fresh > 0,
    });
    ui.render({
      state,
      speed,
      overlay,
      mode,
      kind,
      check,
      preview,
      selected: sel,
      selectedReport: sel ? (reports.get(sel.id) ?? null) : null,
      undo: !!undo,
      confirmDemolish: now < confirmDemolishUntil,
      undoLift: now < liftUndoUntil,
      menuOpen,
      confirmReset: now < confirmResetUntil,
      musicOn: sound.musicOn,
      sfxOn: sound.sfxOn,
      zoomed: view.zoomed,
      hasWall: album.open,
      wall: wallOpen ? { album, isNew: wallNew } : null,
      speedShown: speedShown(),
      watch: own ? { say: bot.say, done: bot.done } : null,
    });
    ui.setHint(own ? null : hint);
    view.setInsets(ui.insets());
  }

  function hintContext(): HintContext {
    return { state, buildKind: mode === 'build' ? kind : null, selectedId, overlay, speedTouched, wallOpen };
  }

  /** Everything that happens in one slice of real time. */
  function frame(dt: number): void {
    now += dt;

    if (speed > 0) advance(state, dt * TUNING.minutesPerSecond * speed);
    drainEvents();
    if (own) botTick(dt);

    if (selectedId !== null && !findUnit(state, selectedId)) {
      selectedId = null;
      if (mode === 'move') leaveMode();
      dirty = true;
    }
    if (liftUndoUntil && now >= liftUndoUntil) {
      liftUndoUntil = 0;
      dirty = true;
    }
    if (toShow.length && now >= nextShowAt) {
      showPhoto(toShow.shift()!);
      nextShowAt = now + 7;
    }
    if (flash && now >= flash.until) {
      flash = null;
      dirty = true;
    }
    if (undo && (now >= undo.until || !findUnit(state, undo.id))) {
      undo = null;
      dirty = true;
    }
    if ((confirmDemolishUntil && now >= confirmDemolishUntil) || (confirmResetUntil && now >= confirmResetUntil)) {
      confirmDemolishUntil = 0;
      confirmResetUntil = 0;
      dirty = true;
    }

    // Hints speak to the player, so they stay quiet while the bot plays.
    if (!own) {
      // Until the first home exists, keep one quiet pointer on screen.
      if (hints.idle && builtCount(state, 'apartment') === 0) {
        hints.enqueue(mode === 'build' ? 'placeHere' : 'buildFirst', state, true);
      }
      const nextHint = hints.update(now, hintContext());
      if (nextHint !== hint) {
        hint = nextHint;
        dirty = true;
      }
    }

    if (view.zoomed !== wasZoomed) {
      wasZoomed = view.zoomed;
      dirty = true;
    }

    const hour = hourOf(state.minute);
    if (hour !== lastHour) {
      lastHour = hour;
      sound.setDaylight(hour >= 7 && hour < 18 ? 1 : hour >= 5 && hour < 21 ? 0.5 : 0);
      dirty = true;
    }

    if (dirty) {
      dirty = false;
      refresh();
    } else {
      view.setMinute(state.minute, speed);
      ui.tick(state);
    }

    if (now - lastSave > 5) {
      lastSave = now;
      save();
    }
  }

  let last = performance.now();
  view.app.ticker.add(() => {
    const t = performance.now();
    const dt = Math.min(0.25, (t - last) / 1000);
    last = t;
    frame(dt);
  });

  if (import.meta.env.DEV) {
    // A handle for poking at the game from the browser console while developing.
    (window as unknown as Record<string, unknown>).__11t = {
      get state() {
        return state;
      },
      skip(minutes: number) {
        advance(state, minutes);
        dirty = true;
      },
      sound,
      album,
      people: () => view.crowdSummary(),
      get watch() {
        return own ? { ...bot, own: own.state } : null;
      },
      /** Runs the game forward as if this many real seconds had passed. */
      step(seconds: number) {
        for (let t = 0; t < seconds; t += 0.1) frame(0.1);
      },
      cash(amount: number) {
        state.cash += amount;
        dirty = true;
      },
    };
  }
}

void start();
