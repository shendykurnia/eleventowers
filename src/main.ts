// Wires the simulation, the tower view and the UI together.

import './styles.css';
import { hourOf } from './sim/clock';
import { DEFS, TUNING } from './sim/defs';
import { advance, canMove, createGame, demolish, move, moveCost, place, setRent } from './sim/game';
import { canPlace, COLS, MAX_FLOORS, SHAFT_COL, suggestSpot, unitAt } from './sim/grid';
import { allReports, factorValue, moodReport } from './sim/mood';
import { hasFeature, isUnlocked } from './sim/onboarding';
import { builtCount, findUnit, unitsOf } from './sim/queries';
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

  // What the player is doing right now. None of this is saved.
  let speed = 1;
  let overlay: Overlay = 'none';
  let mode: 'idle' | 'build' | 'move' = 'idle';
  let kind: UnitKind | null = null;
  let ghost: Cell | null = null;
  let selectedId: number | null = null;
  let undo: { id: number; until: number } | null = null;
  let speedTouched = false;
  let confirmDemolishUntil = 0;
  let confirmResetUntil = 0;
  let menuOpen = false;
  let hints = new HintQueue();
  let hint: HintDef | null = null;
  let dirty = true;
  let lastHour = -1;
  let lastSave = 0;
  let now = 0;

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
    const next = hit && hit.kind !== 'lobby' && hasFeature(state, 'inspector') && hit.id !== selectedId ? hit.id : null;
    if (next !== selectedId) {
      selectedId = next;
      if (next !== null) sound.play('tap');
      confirmDemolishUntil = 0;
      dirty = true;
    }
  };

  // ---------- buttons ----------

  function act(name: string, arg: string): void {
    dirty = true;
    if (!['menu', 'reset', 'music', 'sfx'].includes(name)) menuOpen = false;
    // Placing, undoing and demolishing have their own sounds; everything else gets a soft tick.
    if (!['place', 'undo', 'demolish', 'sfx'].includes(name)) sound.play('tap');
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
        speedTouched = true;
        break;
      case 'view':
        overlay = overlay === arg ? 'none' : (arg as Overlay);
        break;
      case 'close':
        selectedId = null;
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
      case 'menu':
        menuOpen = !menuOpen;
        confirmResetUntil = 0;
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
      else if (mode !== 'idle') leaveMode();
      else selectedId = null;
      dirty = true;
    } else if (e.key === 'Enter' && mode !== 'idle') {
      commit();
    } else if (hasFeature(state, 'speed') && (e.key === ' ' || ['1', '2', '3'].includes(e.key))) {
      if (e.target instanceof HTMLButtonElement && e.key === ' ') return;
      e.preventDefault();
      speed = e.key === ' ' ? (speed === 0 ? 1 : 0) : Number(e.key);
      speedTouched = true;
      dirty = true;
    }
  });
  window.addEventListener('resize', () => (dirty = true));
  const save = () => saveGame(state, store);
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) save();
    sound.setHidden(document.hidden);
  });

  // ---------- events from the simulation ----------

  function drainEvents(): void {
    if (state.events.length === 0) return;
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
      } else if (e.type === 'unlock') {
        sound.play('unlock');
        if (e.grant > 0) {
          ui.cashNote(`City grant +${short(e.grant)}`);
          sound.play('grant', 0.5);
        }
        for (const id of STEP_HINTS[e.step] ?? []) hints.enqueue(id, state);
      } else if (e.type === 'dayEnd') {
        const net = e.income - e.upkeep;
        ui.ribbon(`Day ${e.day} done: ${net >= 0 ? '+' : '-'}${short(Math.abs(net))}`);
        sound.play('day');
      } else if (e.type === 'toppedOut') {
        ui.ribbon('Topped out at floor 11');
        sound.play('topped', 0.3);
      }
    }
    state.events = [];
    dirty = true;
  }

  // ---------- drawing ----------

  function refresh(): void {
    const all = units();
    const reports = allReports(all);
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
      preview = moodReport(dream.units, dream.unit);
      if (hasFeature(state, 'previewTags')) {
        // How each neighbour's mood would shift if this went here.
        for (const u of all) {
          if (u.id === dream.unit.id) continue;
          const before = reports.get(u.id);
          const after = moodReport(dream.units, u);
          if (!before || !after) continue;
          const delta = after.total - before.total;
          if (delta !== 0) tags.push({ ...slotOf(u), text: signed(delta), tone: delta > 0 ? 'good' : 'bad' });
        }
      }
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
      pulses: pulse && mode === 'idle' ? [pulse] : [],
      speed,
      flag: state.towers[0].toppedOut,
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
      menuOpen,
      confirmReset: now < confirmResetUntil,
      musicOn: sound.musicOn,
      sfxOn: sound.sfxOn,
    });
    ui.setHint(hint);
    view.setInsets(ui.insets());
  }

  function hintContext(): HintContext {
    return { state, buildKind: mode === 'build' ? kind : null, selectedId, overlay, speedTouched };
  }

  let last = performance.now();
  view.app.ticker.add(() => {
    const t = performance.now();
    const dt = Math.min(0.25, (t - last) / 1000);
    last = t;
    now += dt;

    if (speed > 0) advance(state, dt * TUNING.minutesPerSecond * speed);
    drainEvents();

    if (selectedId !== null && !findUnit(state, selectedId)) {
      selectedId = null;
      if (mode === 'move') leaveMode();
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

    // Until the first home exists, keep one quiet pointer on screen.
    if (hints.idle && builtCount(state, 'apartment') === 0) {
      hints.enqueue(mode === 'build' ? 'placeHere' : 'buildFirst', state, true);
    }
    const nextHint = hints.update(now, hintContext());
    if (nextHint !== hint) {
      hint = nextHint;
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
      people: () => view.crowdSummary(),
      cash(amount: number) {
        state.cash += amount;
        dirty = true;
      },
    };
  }
}

void start();
