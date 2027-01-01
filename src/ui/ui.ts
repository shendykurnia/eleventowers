// The DOM layer over the tower: top bar, build tray, inspector, hints.
// It shows only what has been unlocked so far, so the first screen stays almost empty.

import { clockText, dayOf } from '../sim/clock';
import { BUILD_ORDER, DEFS, ELEVATORS, RENT, TRAY_TABS, TUNING, type TrayTab } from '../sim/defs';
import { canSetRent, carRefund, moveCost, refundFor } from '../sim/game';
import { canRemove, unitLabel } from '../sim/grid';
import { elevatorLoad, faceOf, type Face } from '../sim/mood';
import { hasFeature, kindUnlocked } from '../sim/onboarding';
import {
  adCost, builtCount, canAdvertise, dailyIncome, fullIncome, isGrand, liftCapacity, liftOf, needsTenant, roomsInTrouble, runningCost, shopHopeless, towerOf, unitsOf, unwanted, upkeepOn, usualGuests, waitLeft, waitsFor,
} from '../sim/queries';
import type { GameState, MoodReport, PlaceCheck, RentLevel, Unit, UnitKind } from '../sim/types';
import { UNIT_COLOR, type Insets, type Overlay } from '../render/towerView';
import { esc, hex, money, short, signed } from './format';
import type { HintDef } from './hints';
import { lobbySheet, type LobbySheet } from './photos';

export interface UiModel {
  state: GameState;
  speed: number;
  overlay: Overlay;
  mode: 'idle' | 'build' | 'move';
  /** The kind being placed or moved. */
  kind: UnitKind | null;
  check: PlaceCheck | null;
  /** How the unit being placed would feel where the ghost is. */
  preview: MoodReport | null;
  selected: Unit | null;
  selectedReport: MoodReport | null;
  undo: boolean;
  confirmDemolish: boolean;
  /** An elevator upgrade was just bought and can still be taken back. */
  undoLift: boolean;
  menuOpen: boolean;
  confirmReset: boolean;
  musicOn: boolean;
  sfxOn: boolean;
  /** The camera has been zoomed or moved, so offer the way back. */
  zoomed: boolean;
  /** Which group of cards the tray shows, once there are enough to need groups. */
  tab: TrayTab;
  /** Whether the speed buttons show. Always while watching; otherwise from the first home on. */
  speedShown: boolean;
  /** What the menu calls the lobby sheet: whatever there is to see in it. Empty while there is nothing. */
  lobbyName: string;
  /** The lobby sheet, while it is on screen. */
  wall: LobbySheet | null;
  /** Set while a bot is playing a game of its own for the player to watch. */
  watch: { say: string; done: boolean } | null;
}

/** More cards than this and the tray sorts them into groups. */
const TRAY_FULL = 11;

export type Act = (name: string, arg: string) => void;

const PAUSE = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="1.5" width="3" height="9" rx="1" fill="currentColor"/><rect x="7" y="1.5" width="3" height="9" rx="1" fill="currentColor"/></svg>';
const DOTS = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3" cy="8" r="1.6" fill="currentColor"/><circle cx="8" cy="8" r="1.6" fill="currentColor"/><circle cx="13" cy="8" r="1.6" fill="currentColor"/></svg>';
const FIT = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CLOSE = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

function faceSvg(face: Face, size = 26): string {
  const fill = face === 'happy' ? '#4FD1B5' : face === 'okay' ? '#F6B94B' : '#FF7A6B';
  const mouth = face === 'happy' ? 'M8 14 Q12 18.5 16 14' : face === 'okay' ? 'M8.5 15.5 H15.5' : 'M8 17 Q12 13 16 17';
  return `<svg class="face" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="${fill}"/><circle cx="8.5" cy="9.5" r="1.4" fill="#1B2745"/><circle cx="15.5" cy="9.5" r="1.4" fill="#1B2745"/><path d="${mouth}" stroke="#1B2745" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>`;
}

function feeling(kind: UnitKind, face: Face): string {
  if (DEFS[kind].role === 'business') return face === 'happy' ? 'busy' : face === 'okay' ? 'steady' : 'slow';
  return face;
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function make(tag: string, className: string, parent: HTMLElement): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  parent.appendChild(el);
  return el;
}

export class Ui {
  private root: HTMLElement;
  private top: HTMLElement;
  private bottom: HTMLElement;
  private sheet: HTMLElement;
  private hint: HTMLElement;
  private ribbonBox: HTMLElement;
  private cache = new Map<HTMLElement, string>();
  private hintDef: HintDef | null = null;
  private model: UiModel | null = null;
  private lastBottom = 110;
  private lastTab: TrayTab | null = null;

  constructor(parent: HTMLElement, act: Act) {
    this.root = make('div', 'ui', parent);
    this.top = make('div', 'top', this.root);
    this.ribbonBox = make('div', 'ribbons', this.root);
    this.bottom = make('div', 'bottom', this.root);
    this.sheet = make('div', 'sheet', this.root);
    this.hint = make('div', 'hint', this.root);
    this.hint.setAttribute('role', 'status');
    this.hint.setAttribute('aria-live', 'polite');
    this.sheet.hidden = true;

    this.root.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!target || (target as HTMLButtonElement).disabled) return;
      act(target.dataset.act!, target.dataset.arg ?? '');
    });
  }

  private set(el: HTMLElement, html: string): void {
    if (this.cache.get(el) === html) return;
    this.cache.set(el, html);
    el.innerHTML = html;
  }

  render(m: UiModel): void {
    this.model = m;
    this.set(this.top, this.topHtml(m));
    // Redrawing the tray must not send it back to its start.
    const was = this.bottom.querySelector('.tray')?.scrollLeft ?? 0;
    this.set(this.bottom, this.bottomHtml(m));
    const tray = this.bottom.querySelector('.tray');
    if (tray && this.lastTab === m.tab) tray.scrollLeft = was;
    this.lastTab = m.tab;
    const closeBtn = `<button class="chip icon" data-act="close" aria-label="Close">${CLOSE}</button>`;
    const sheet = m.mode !== 'idle' || m.watch ? '' : m.wall ? lobbySheet(m.wall, closeBtn, this.lobbyHtml(m.state)) : m.selected ? this.sheetHtml(m, m.selected) : '';
    this.set(this.sheet, sheet);
    this.sheet.hidden = sheet === '';
    this.sheet.classList.toggle('photos', !!m.wall);
    this.root.classList.toggle('inspecting', sheet !== '');
    this.root.classList.toggle('watching', !!m.watch);
    this.ribbonBox.style.top = `${Math.round(this.top.getBoundingClientRect().bottom + 48)}px`;
    this.tick(m.state);
  }

  /** Cheap per-frame updates: the numbers that never stop moving. */
  tick(state: GameState): void {
    const cash = document.getElementById('cashText');
    const day = document.getElementById('dayText');
    const clock = document.getElementById('clockText');
    if (cash) cash.textContent = money(state.cash);
    if (day) day.textContent = `Day ${dayOf(state.minute)}`;
    if (clock) clock.textContent = clockText(state.minute);
    this.placeHint();
  }

  // ---------- top bar ----------

  private topHtml(m: UiModel): string {
    const s = m.state;
    const parts: string[] = [];
    parts.push('<div class="chip cash" id="cash"><i class="coin"></i><b id="cashText"></b></div>');
    parts.push('<div class="chip" id="clock"><span id="dayText"></span><b id="clockText"></b></div>');
    if (m.speedShown) {
      const buttons = [0, 1, 2, 3]
        .map((n) => {
          const label = n === 0 ? 'Pause' : `Speed ${n}x`;
          return `<button data-act="speed" data-arg="${n}" class="${m.speed === n ? 'on' : ''}" aria-label="${label}" aria-pressed="${m.speed === n}">${n === 0 ? PAUSE : `${n}x`}</button>`;
        })
        .join('');
      parts.push(`<div class="seg" id="speed">${buttons}</div>`);
    }
    parts.push('<span class="grow"></span><span class="break"></span><span class="grow two"></span>');
    const alerts = m.watch ? 0 : roomsInTrouble(s).length;
    if (alerts > 0 && hasFeature(s, 'inspector')) {
      parts.push(`<button class="chip alert" id="alert" data-act="alert" aria-label="${alerts} ${alerts === 1 ? 'room needs' : 'rooms need'} you. Go there"><b>!</b><b>${alerts}</b></button>`);
    }
    if (hasFeature(s, 'counter')) parts.push('<div class="chip counter" title="Towers topped out"><b>1/11</b></div>');
    const views: string[] = [];
    for (const v of ['noise', 'mood'] as const) {
      if (!hasFeature(s, v === 'noise' ? 'noiseView' : 'moodView')) continue;
      views.push(`<button id="view-${v}" data-act="view" data-arg="${v}" class="${m.overlay === v ? 'on' : ''}" aria-pressed="${m.overlay === v}">${capital(v)}</button>`);
    }
    if (views.length) parts.push(`<div class="seg views">${views.join('')}</div>`);
    if (m.zoomed) parts.push(`<button class="chip icon fitBtn" data-act="fit" aria-label="Show the whole tower" title="Show the whole tower">${FIT}</button>`);
    parts.push(`<button class="chip icon menuBtn" data-act="menu" aria-label="Menu" aria-expanded="${m.menuOpen}">${DOTS}</button>`);
    if (m.menuOpen) {
      parts.push(
        `<div class="menu"><div class="menuTitle">Eleven Towers <span>prototype</span></div>` +
          `<button class="btn switch" data-act="music" role="switch" aria-checked="${m.musicOn}"><span>Music</span><b>${m.musicOn ? 'On' : 'Off'}</b></button>` +
          `<button class="btn switch" data-act="sfx" role="switch" aria-checked="${m.sfxOn}"><span>Sound effects</span><b>${m.sfxOn ? 'On' : 'Off'}</b></button>` +
          (m.watch
            ? `<button class="btn" data-act="unwatch">Back to my tower</button>`
            : (m.lobbyName ? `<button class="btn" data-act="wall">${m.lobbyName}</button>` : '') +
              `<button class="btn" data-act="watch">Watch a bot play</button>` +
              `<button class="btn" data-act="reset">${m.confirmReset ? 'Tap again to start over' : 'Start over'}</button>`) +
          `</div>`,
      );
    }
    return parts.join('');
  }

  // ---------- build tray ----------

  private predictHtml(m: UiModel): string {
    if (!m.preview || !m.kind || !hasFeature(m.state, 'previewFace')) return '';
    const face = faceOf(m.preview.total);
    const lines = m.preview.factors
      .filter((f) => f.value !== 0)
      .map((f) => `${f.label} ${signed(f.value)}`)
      .join(' · ');
    return `<span class="predict">${faceSvg(face, 18)}<span>Would be ${feeling(m.kind, face)} here${lines ? ` · ${esc(lines)}` : ''}</span></span>`;
  }

  private bottomHtml(m: UiModel): string {
    const s = m.state;
    const parts: string[] = [];
    if (m.watch) {
      // One quiet line says what the bot is doing; the tray below only shows what it has to work with.
      const face = m.preview ? faceSvg(faceOf(m.preview.total), 18) : '';
      const status = m.watch.done ? 'Topped out' : 'Watching a bot play';
      parts.push(
        `<div class="strip watchStrip"><div class="stripText" role="status" aria-live="polite"><b class="say">${face}<span>${esc(m.watch.say || status)}</span></b>` +
          `<span class="muted">${m.watch.say ? status : 'Your own tower is waiting, just as you left it'}</span></div>` +
          `<div class="stripBtns">${m.watch.done ? '<button class="btn" data-act="watch">Watch again</button>' : ''}` +
          `<button class="btn" data-act="unwatch">Back to my tower</button></div></div>`,
      );
    } else if (m.undo) parts.push('<button class="btn undo" data-act="undo">Undo</button>');
    if (!m.watch && m.mode !== 'idle' && m.kind) {
      const def = DEFS[m.kind];
      const moving = m.mode === 'move';
      const ok = !!m.check?.ok;
      const reason = !ok && m.check?.reason ? `<span class="reason">${esc(m.check.reason)}</span>` : '';
      const price = moving && m.selected ? moveCost(m.selected) : def.cost;
      parts.push(
        `<div class="strip"><div class="stripText"><b>${moving ? `Move ${esc(def.name)}` : esc(def.name)}</b><span class="muted">${esc(def.likes)}</span>${this.predictHtml(m)}${reason}</div>` +
          `<div class="stripBtns"><button class="btn primary" id="placeBtn" data-act="place" ${ok ? '' : 'disabled'}>${moving ? 'Move' : 'Place'} · ${short(price)}</button>` +
          `<button class="btn" data-act="done">${moving ? 'Cancel' : 'Done'}</button></div></div>`,
      );
    }
    if (m.mode !== 'move' || m.watch) {
      const all = (['floor', ...BUILD_ORDER] as UnitKind[]).filter((k) => kindUnlocked(s, k));
      // A handful of cards needs no sorting. Groups come with the rooms that would not fit any more.
      const grouped = all.length > TRAY_FULL;
      const fresh = (k: UnitKind) => k !== 'apartment' && builtCount(s, k) === 0;
      const tab = TRAY_TABS.find((t) => t.id === m.tab)!;
      if (grouped) {
        const tabs = TRAY_TABS.map((t) => {
          const isNew = t.id !== m.tab && t.kinds.some((k) => all.includes(k) && fresh(k));
          return `<button id="tab-${t.id}" data-act="tab" data-arg="${t.id}" class="${t.id === m.tab ? 'on' : ''}${isNew ? ' fresh' : ''}" aria-pressed="${t.id === m.tab}">${t.label}</button>`;
        }).join('');
        parts.push(`<div class="seg tabs">${tabs}</div>`);
      }
      const cards = all.filter((k) => !grouped || k === 'floor' || tab.kinds.includes(k))
        .map((k) => {
          const def = DEFS[k];
          const cls = ['card'];
          if (m.mode === 'build' && m.kind === k) cls.push('sel');
          if (s.cash < def.cost) cls.push('poor');
          if (fresh(k)) cls.push('fresh');
          return (
            `<button class="${cls.join(' ')}" id="card-${k}" data-act="pick" data-arg="${k}" aria-pressed="${m.kind === k && m.mode === 'build'}">` +
            `<span class="sw" style="width:${10 + Math.min(4, def.width) * 9}px;background:${hex(UNIT_COLOR[k])}"></span>` +
            `<span class="name">${esc(def.name)}</span><span class="cost">${short(def.cost)}</span></button>`
          );
        })
        .join('');
      parts.push(`<div class="tray" role="toolbar" aria-label="Build">${cards}</div>`);
    }
    return parts.join('');
  }

  /** Under the photos: the one thing the lobby itself can be given. */
  private lobbyHtml(s: GameState): string {
    if (!hasFeature(s, 'grandLobby')) return '';
    if (isGrand(unitsOf(s))) return '<div class="lobbyFoot muted small">Floors 2 to 4 love the grand lobby</div>';
    return (
      `<div class="lobbyFoot"><button class="btn" data-act="raiseLobby" ${s.cash < TUNING.grandLobbyCost ? 'disabled' : ''}>Raise the ceiling · ${short(TUNING.grandLobbyCost)}</button>` +
      '<span class="muted small">Homes and offices on floors 2 to 4 love it</span></div>'
    );
  }

  // ---------- inspector ----------

  private sheetHtml(m: UiModel, u: Unit): string {
    const s = m.state;
    const units = unitsOf(s);
    const def = DEFS[u.kind];
    const report = m.selectedReport;
    const showNumbers = hasFeature(s, 'moodView');
    const parts: string[] = [];

    const vacant = needsTenant(u.kind) && !u.tenant;
    const mood = report ? (vacant ? report.total : Math.round(u.mood)) : null;
    const face = mood === null ? null : faceOf(mood);
    const title =
      u.kind === 'elevator'
        ? `${hasFeature(s, 'express') ? `${liftOf(s).name} elevator` : 'Elevator'}, floor ${u.floor}`
        : u.kind === 'stairs'
          ? `Stairs, floor ${u.floor - 1} to ${u.floor}`
          : u.kind === 'floor'
            ? `Floor ${u.floor}`
          : `${def.name} ${unitLabel(units, u)}`;
    let sub = def.likes;
    if (needsTenant(u.kind)) {
      const wait = Math.ceil(waitLeft(s, u) / 1440);
      if (u.tenant) sub = `${u.tenant.name} · here since day ${u.tenant.sinceDay}`;
      else if (unwanted(u)) sub = 'Empty. Hardly anyone wants this spot.';
      else if (u.advert) sub = 'Empty. Someone saw the ad and is on the way.';
      else if (wait > 0) sub = `Empty. Nobody new for ${wait} ${wait === 1 ? 'day' : 'days'}.`;
      else if (mood! >= 60) sub = 'Empty. Someone will take it soon.';
      else if (mood! >= 40) sub = 'Empty. It may take a while to fill.';
      else sub = 'Empty. Hardly anyone wants this spot.';
    } else if (u.closed) {
      const wait = Math.ceil(waitLeft(s, u) / 1440);
      if (shopHopeless(u)) sub = 'Shut. Nobody would take it over like this.';
      else if (u.advert) sub = 'Shut. Someone saw the ad and is on the way.';
      else sub = wait > 0 ? `Shut. Someone new in ${wait} ${wait === 1 ? 'day' : 'days'}.` : 'Shut. Opening again soon.';
    }
    parts.push(
      `<div class="sheetHead">${face ? faceSvg(face, 34) : `<span class="sw big" style="background:${hex(UNIT_COLOR[u.kind])}"></span>`}` +
        `<div class="sheetTitle"><b>${esc(title)}</b><span class="muted">${esc(sub)}</span></div>` +
        `<button class="chip icon" data-act="close" aria-label="Close">${CLOSE}</button></div>`,
    );

    if (report && face && mood !== null) {
      const word = vacant || u.closed ? `Would be ${feeling(u.kind, face)}` : capital(feeling(u.kind, face));
      parts.push(`<div class="moodLine ${face}"><b>${word}</b>${showNumbers ? `<span>${mood} of 100</span>` : ''}</div>`);
      if (u.noticeDays > 0) {
        const verb = DEFS[u.kind].role === 'business' ? 'Closing' : 'Leaving';
        parts.push(`<div class="warn">${verb} in ${u.noticeDays} ${u.noticeDays === 1 ? 'day' : 'days'} unless things improve.</div>`);
      }
      parts.push(this.troubleHtml(s, u));
      const rows = report.factors
        .filter((f) => f.value !== 0)
        .map((f) => `<li><span class="fl">${esc(f.label)}</span><span class="fd">${esc(f.detail)}</span><b class="${f.value > 0 ? 'good' : 'bad'}">${signed(f.value)}</b></li>`)
        .join('');
      parts.push(rows ? `<ul class="factors">${rows}</ul>` : '<div class="muted small">Nothing here is helping or hurting yet.</div>');
    }

    if (u.kind === 'hotel' && !u.closed) parts.push(`<div class="earn"><b>${u.guests ?? usualGuests(u.mood)}</b> of ${TUNING.hotelRooms} rooms taken tonight</div>`);
    if (def.income > 0) {
      const earning = dailyIncome(u);
      parts.push(`<div class="earn">${earning > 0 ? `Earning <b>${money(earning)}</b> a day` : u.closed ? 'Earning nothing while shut' : u.trouble ? 'Earning nothing until they can pay' : 'Earning nothing while empty'}</div>`);
      const cost = runningCost(u, upkeepOn(s));
      if (cost > 0) parts.push(`<div class="earn">Costs <b>${money(cost)}</b> a day to run</div>`);
    } else if (runningCost(u, true) > 0) {
      parts.push(`<div class="earn">Costs <b>${money(def.upkeep)}</b> a day to run</div>`);
    }

    if (u.kind === 'elevator' && hasFeature(s, 'cars')) {
      // How busy the shaft is, and the one thing that fixes it.
      const cars = towerOf(s).cars;
      const waits = waitsFor(s);
      parts.push(`<div class="earn">Serving <b>${elevatorLoad(units)}</b> rooms · comfortable up to <b>${liftCapacity(s)}</b></div>`);
      if (waits > 0) parts.push(`<div class="warn">Long waits: ${signed(-waits)} Access on elevator floors</div>`);
      const full = cars >= liftOf(s).maxCars;
      const add = `<button class="btn" data-act="addCar" ${full || s.cash < TUNING.carCost ? 'disabled' : ''}>${full ? 'Shaft is full' : `Add a car · ${short(TUNING.carCost)}`}</button>`;
      const remove = cars > 1 ? `<button class="btn" data-act="removeCar">Remove a car · +${short(carRefund())}</button>` : '';
      parts.push(`<div class="rentRow"><span class="muted">${cars} ${cars === 1 ? 'car' : 'cars'}</span><div class="carBtns">${add}${remove}</div></div>`);
      if (cars > 1) parts.push(`<div class="muted small">Extra cars cost ${money(TUNING.carUpkeep)} a day each</div>`);
    }

    if (u.kind === 'elevator' && hasFeature(s, 'express')) {
      // The next kind of elevator up: something big to save for.
      const next = ELEVATORS[towerOf(s).lift + 1];
      if (m.undoLift) {
        parts.push(`<div class="sheetBtns"><button class="btn undo" data-act="undoLift">Undo · +${short(liftOf(s).price)}</button></div>`);
      } else if (next) {
        parts.push(`<div class="sheetBtns"><button class="btn" data-act="upgradeLift" ${s.cash < next.price ? 'disabled' : ''}>Upgrade to ${next.name} · ${short(next.price)}</button></div>`);
        parts.push(`<div class="muted small">${esc(next.pitch)}</div>`);
      } else {
        parts.push('<div class="muted small">The best elevator there is</div>');
      }
    }

    if (needsTenant(u.kind) && hasFeature(s, 'rentDial')) {
      const buttons = (Object.keys(RENT) as RentLevel[])
        .map((level) => {
          const can = u.rent === level || canSetRent(s, u, level);
          return `<button data-act="rent" data-arg="${level}" class="${u.rent === level ? 'on' : ''}" aria-pressed="${u.rent === level}" ${can ? '' : 'disabled'}>${RENT[level].label}</button>`;
        })
        .join('');
      parts.push(`<div class="rentRow"><span class="muted">Rent</span><div class="seg">${buttons}</div></div>`);
      if (u.tenant && !u.trouble && (u.rentCapUntil ?? 0) > s.minute) parts.push(`<div class="muted small">They cannot pay more before day ${dayOf(u.rentCapUntil!)}</div>`);
    }

    const removable = canRemove(units, u);
    const actions: string[] = [];
    if (u.kind !== 'elevator' && u.kind !== 'floor') actions.push(`<button class="btn" data-act="move">Move · ${short(moveCost(u))}</button>`);
    actions.push(
      `<button class="btn danger" data-act="demolish" ${removable.ok ? '' : 'disabled'}>${m.confirmDemolish ? 'Tap again to demolish' : `Demolish · +${short(refundFor(u, false, units))}`}</button>`,
    );
    parts.push(`<div class="sheetBtns">${actions.join('')}</div>`);
    if (!removable.ok && removable.reason) parts.push(`<div class="muted small">${esc(removable.reason)}</div>`);
    return parts.join('');
  }

  /** What has gone wrong in this room, if anything, and the ways out. */
  private troubleHtml(s: GameState, u: Unit): string {
    const nights = (n: number) => `${n} ${n === 1 ? 'night' : 'nights'}`;
    if (u.trouble?.kind === 'late') {
      const lower = u.rent === 'high' ? 'normal' : 'low';
      const ease =
        u.rent === 'low' ? '' : `<button class="btn primary" data-act="rent" data-arg="${lower}">Lower the rent</button>`;
      return (
        `<div class="warn">Cannot pay the rent. ${u.rent === 'high' ? 'It is high.' : u.mood < TUNING.happyAt ? 'They are not happy here.' : ''}</div>` +
        `<div class="muted small">Wait ${nights(u.trouble.days)} and they may pay it all later, or leave. Lower the rent and they stay, paying ${money(fullIncome({ ...u, rent: lower }))} a day.</div>` +
        `<div class="sheetBtns">${ease}<button class="btn" data-act="letGo">Let them go</button></div>`
      );
    }
    if (u.trouble?.kind === 'grow') {
      return (
        `<div class="warn">Needs a second office in ${nights(u.trouble.days)}.</div>` +
        `<div class="muted small">Business is booming. Build one more office and they take both. If not, they move out with a ${short(Math.round(DEFS[u.kind].cost * TUNING.outgrewShare))} thank-you.</div>` +
        `<div class="sheetBtns"><button class="btn primary" data-act="pick" data-arg="office">Build an office</button></div>`
      );
    }
    if (canAdvertise(s, u) && (u.closed || (needsTenant(u.kind) && !u.tenant))) {
      if (unwanted(u)) return '<div class="muted small">Move it, or bring what it needs closer. Then someone will take it on.</div>';
      const cost = adCost(u);
      return (
        `<div class="sheetBtns"><button class="btn primary" data-act="advertise" ${s.cash < cost ? 'disabled' : ''}>Put up an ad · ${short(cost)}</button></div>` +
        '<div class="muted small">Someone new within hours</div>'
      );
    }
    return '';
  }

  // ---------- hints, ribbons, floats ----------

  setHint(def: HintDef | null, words = def?.text ?? ''): void {
    if (def === this.hintDef) return;
    if (!def) this.bottom.classList.remove('hinted');
    this.hintDef = def;
    // The old words stay in place while the pill fades out.
    if (def) this.hint.textContent = words;
    this.hint.classList.toggle('show', !!def);
    // The card it points at may be off the edge of the tray.
    const card = def && this.anchorEl()?.closest('.card');
    if (card) card.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  private anchorEl(): HTMLElement | null {
    const a = this.hintDef?.anchor;
    if (!a || a === 'line') return null;
    if (a === 'alert') return document.getElementById('alert');
    if (a === 'place') return document.getElementById('placeBtn');
    if (a === 'clock') return document.getElementById('speed') ?? document.getElementById('clock');
    if (a.startsWith('view:')) return document.getElementById(`view-${a.slice(5)}`);
    const kind = a.slice(6) as UnitKind;
    // On another tab: point at the tab.
    const tab = TRAY_TABS.find((t) => t.kinds.includes(kind));
    return document.getElementById(`card-${kind}`) ?? (tab ? document.getElementById(`tab-${tab.id}`) : null);
  }

  private placeHint(): void {
    if (!this.hintDef) return;
    const W = window.innerWidth;
    const hw = this.hint.offsetWidth;
    const hh = this.hint.offsetHeight;
    const topBar = this.top.getBoundingClientRect();
    const el = this.anchorEl();
    let x = W / 2;
    let y = topBar.bottom + 10;
    let arrow: 'none' | 'up' | 'down' = 'none';
    if (el && el.offsetParent !== null) {
      const r = el.getBoundingClientRect();
      // Sit above the whole preview strip, so its words stay readable.
      const box = (el.closest('.strip') ?? el).getBoundingClientRect();
      x = r.left + r.width / 2;
      if (r.top > window.innerHeight / 2) {
        y = box.top - hh - 10;
        arrow = 'down';
      } else {
        y = r.bottom + 10;
        arrow = 'up';
      }
    }
    const left = Math.max(8, Math.min(W - hw - 8, x - hw / 2));
    this.hint.style.transform = `translate(${Math.round(left)}px, ${Math.round(y)}px)`;
    this.hint.style.setProperty('--ax', `${Math.round(Math.max(14, Math.min(hw - 14, x - left)))}px`);
    this.hint.dataset.arrow = arrow;
    // Undo makes way for a hint that points down at the tray.
    this.bottom.classList.toggle('hinted', arrow === 'down');
  }

  /** A line that slides in under the top bar and leaves by itself. */
  ribbon(text: string): void {
    const el = make('div', 'ribbon', this.ribbonBox);
    el.textContent = text;
    el.addEventListener('animationend', () => el.remove());
    window.setTimeout(() => el.remove(), 6000);
  }

  /** A small note that rises from the cash counter. */
  cashNote(text: string): void {
    const cash = document.getElementById('cash');
    if (!cash) return;
    const r = cash.getBoundingClientRect();
    const el = make('div', 'cashNote', this.root);
    el.textContent = text;
    el.style.left = `${Math.round(r.left)}px`;
    el.style.top = `${Math.round(r.bottom + 4)}px`;
    el.addEventListener('animationend', () => el.remove());
    window.setTimeout(() => el.remove(), 4000);
  }

  /** Room the tower should leave clear for the panels. */
  insets(): Insets {
    const H = window.innerHeight;
    const wide = window.innerWidth >= 900;
    const top = this.top.getBoundingClientRect().bottom + 44;
    let bottom = H - this.bottom.getBoundingClientRect().top + 10;
    let right = 0;
    if (!this.sheet.hidden) {
      const r = this.sheet.getBoundingClientRect();
      if (wide) right = window.innerWidth - r.left + 8;
      // The photo wall lies over the tower instead of squeezing it: nothing there needs building.
      else bottom = this.model?.wall ? this.lastBottom : H - r.top + 10;
    } else this.lastBottom = bottom;
    if (this.model === null) bottom = 110;
    return { top, right, bottom: Math.max(20, bottom), left: 0 };
  }
}
