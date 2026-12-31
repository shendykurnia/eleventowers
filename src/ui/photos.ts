// The lobby wall: a grid of framed photos, newest first, with little drawn pictures.

import { hasPhoto, photoDef, PHOTOS, type Album } from '../sim/album';
import type { PhotoId } from '../sim/types';
import { TUNING } from '../sim/defs';
import { PER_CARD } from '../sim/weekly';
import { esc, short } from './format';

const NIGHT = '#1b2745';
const DAY = '#8fc7ee';
const DUSK = '#f2a273';
const WARM = '#ffe3a6';
const AMBER = '#f6b94b';
const TEAL = '#4fd1b5';
const CORAL = '#ff7a6b';
const WALL = '#55638f';
const PAPER = '#f6efe0';

/** A head and shoulders. */
const person = (x: number, y: number, color: string, r = 4.5) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="#f1c9a5"/><path d="M${x - r * 1.7} ${y + r * 3.4} Q${x - r * 1.7} ${y + r * 1.3} ${x} ${y + r * 1.3} Q${x + r * 1.7} ${y + r * 1.3} ${x + r * 1.7} ${y + r * 3.4} Z" fill="${color}"/>`;
const sky = (fill: string) => `<rect width="72" height="48" fill="${fill}"/>`;
const floor = (fill: string) => `<rect y="40" width="72" height="8" fill="${fill}"/>`;
const heart = (x: number, y: number) =>
  `<path d="M${x} ${y + 5} C${x - 8} ${y - 1} ${x - 4} ${y - 6} ${x} ${y - 2} C${x + 4} ${y - 6} ${x + 8} ${y - 1} ${x} ${y + 5} Z" fill="${CORAL}"/>`;
const windows = (x: number, y: number, cols: number, rows: number, fill: string) =>
  Array.from({ length: cols * rows }, (_, i) => `<rect x="${x + (i % cols) * 7}" y="${y + Math.floor(i / cols) * 7}" width="4" height="4.5" fill="${fill}"/>`).join('');

const PICTURES: Record<PhotoId, string> = {
  toppingOut:
    sky(DAY) + `<rect x="24" y="14" width="24" height="34" fill="${WALL}"/>` + windows(27.5, 18, 3, 4, WARM) +
    `<path d="M36 14 V3" stroke="${PAPER}" stroke-width="1.6"/><path d="M36.6 3 L47 6 L36.6 9.5 Z" fill="${AMBER}"/>`,
  grandOpening:
    sky('#3b4778') + floor('#8a6a4a') + `<path d="M8 40 V20 a7 7 0 0 1 14 0 V40 Z M50 40 V20 a7 7 0 0 1 14 0 V40 Z" fill="${WARM}"/><path d="M36 0 V11" stroke="${AMBER}" stroke-width="1.6"/><path d="M27 13 Q36 25 45 13 Z" fill="${AMBER}"/>` +
    [29, 36, 43].map((x) => `<circle cx="${x}" cy="12" r="2" fill="${PAPER}"/>`).join('') + person(36, 27, TEAL, 3.4),
  oldFriends: sky(DUSK) + floor(WALL) + person(27, 20, TEAL) + person(45, 20, AMBER) + person(36, 27, CORAL, 3.4) + heart(36, 9),
  changedMind:
    sky(WARM) + floor(WALL) + `<rect x="42" y="8" width="18" height="32" fill="#7a5a3c"/><circle cx="46" cy="25" r="1.3" fill="${AMBER}"/>` +
    person(27, 18, TEAL) + `<rect x="10" y="29" width="12" height="11" rx="2" fill="${CORAL}"/><path d="M13.5 29 v-3 h5 v3" stroke="${CORAL}" stroke-width="1.6" fill="none"/>`,
  cousins: sky(TEAL) + floor(WALL) + person(25, 20, AMBER) + person(47, 20, AMBER) + `<path d="M31 9 H41" stroke="${NIGHT}" stroke-width="2" stroke-linecap="round"/><path d="M31 13 H41" stroke="${NIGHT}" stroke-width="2" stroke-linecap="round"/>`,
  reunion: sky(AMBER) + floor(WALL) + person(16, 22, CORAL) + person(36, 18, CORAL) + person(56, 22, CORAL) + `<path d="M0 3 Q36 14 72 3" stroke="${PAPER}" stroke-width="1.2" fill="none"/>` +
    [10, 23, 36, 49, 62].map((x, i) => `<path d="M${x - 3} ${i === 2 ? 8 : i % 2 ? 7.5 : 5.5} h6 l-3 5 Z" fill="${i % 2 ? TEAL : NIGHT}"/>`).join(''),
  nightOwls:
    sky(NIGHT) + `<path d="M59 6 a7 7 0 1 0 5 11 a6 6 0 0 1 -5 -11 Z" fill="${WARM}"/><circle cx="12" cy="9" r="1" fill="${PAPER}"/><circle cx="24" cy="15" r="1" fill="${PAPER}"/>` +
    `<ellipse cx="36" cy="29" rx="11" ry="13" fill="#8a6a4a"/><path d="M27 19 l2 -6 l5 4 Z M45 19 l-2 -6 l-5 4 Z" fill="#8a6a4a"/><circle cx="31.5" cy="24" r="4.4" fill="${PAPER}"/><circle cx="40.5" cy="24" r="4.4" fill="${PAPER}"/><circle cx="31.5" cy="24" r="2" fill="${NIGHT}"/><circle cx="40.5" cy="24" r="2" fill="${NIGHT}"/><path d="M34.5 28 h3 l-1.5 3 Z" fill="${AMBER}"/>`,
  bestTable:
    sky(DUSK) + `<rect y="33" width="72" height="15" fill="${PAPER}"/><circle cx="36" cy="33" r="11" fill="#fff"/><circle cx="36" cy="33" r="7" fill="${TEAL}"/><path d="M18 25 v16 M54 25 v16" stroke="${WALL}" stroke-width="2.4" stroke-linecap="round"/>` +
    `<path d="M36 4 l2.4 5 5.4 .7 -4 3.7 1 5.4 -4.8 -2.7 -4.8 2.7 1 -5.4 -4 -3.7 5.4 -.7 Z" fill="${AMBER}"/>`,
  bigDay:
    sky(DAY) + `<circle cx="56" cy="11" r="6" fill="${AMBER}"/>` + floor(WALL) +
    [[20, 4], [36, 6], [52, 3]].map(([x, n]) => Array.from({ length: n }, (_, i) => `<ellipse cx="${x}" cy="${38 - i * 4.5}" rx="7" ry="3" fill="${AMBER}" stroke="#a8741a" stroke-width="1"/>`).join('')).join(''),
  busyHour:
    sky(WARM) + floor(WALL) + `<rect x="17" y="21" width="38" height="19" rx="2" fill="${CORAL}"/><rect x="23" y="11" width="26" height="10" rx="2" fill="${NIGHT}"/><rect x="26" y="13.5" width="20" height="5" fill="${TEAL}"/>` +
    [0, 1, 2, 3, 4, 5].map((i) => `<circle cx="${28 + (i % 3) * 8}" cy="${26 + Math.floor(i / 3) * 6}" r="2" fill="${PAPER}"/>`).join('') + `<path d="M8 10 l4 4 M64 10 l-4 4 M6 20 h5 M66 20 h-5" stroke="${AMBER}" stroke-width="2" stroke-linecap="round"/>`,
  goldenWeek:
    sky(AMBER) + `<rect x="10" y="9" width="52" height="32" rx="3" fill="${PAPER}"/><rect x="10" y="9" width="52" height="7" rx="3" fill="${CORAL}"/>` +
    [0, 1, 2, 3, 4, 5, 6].map((i) => `<circle cx="${i < 4 ? 18 + i * 12 : 24 + (i - 4) * 12}" cy="${i < 4 ? 23 : 34}" r="4" fill="${AMBER}" stroke="#a8741a" stroke-width="1"/>`).join(''),
  elevenEleven:
    sky(DAY) + `<circle cx="36" cy="24" r="17" fill="${PAPER}" stroke="${NIGHT}" stroke-width="2.4"/><path d="M36 24 L36 11 M36 24 L30.5 14.5" stroke="${CORAL}" stroke-width="2.6" stroke-linecap="round"/><circle cx="36" cy="24" r="1.8" fill="${NIGHT}"/>` +
    [0, 90, 180, 270].map((a) => `<path d="M36 9.5 v2.4" stroke="${NIGHT}" stroke-width="1.6" transform="rotate(${a} 36 24)"/>`).join(''),
};

const PER_ROW = 3;

export interface LobbySheet {
  /** Null until the photo wall has opened. */
  album: Album | null;
  /** How many of the newest photos are being seen for the first time. */
  isNew: number;
  /** Null until the noticeboard is up. */
  week: { stamps: number; mission: { text: string; count: number; goal: number; canSwap: boolean } | null } | null;
}

/** The noticeboard: five pips and today's small mission. A day not used looks blank, never missed. */
function weekHtml(week: NonNullable<LobbySheet['week']>): string {
  const pips = Array.from({ length: PER_CARD }, (_, i) => `<i class="${i < week.stamps ? 'on' : ''}"></i>`).join('');
  const m = week.mission;
  const full = week.stamps >= PER_CARD;
  const today = m
    ? `<div class="weekToday"><b>${esc(m.text)}</b>${m.goal > 1 ? `<span class="muted">${m.count} of ${m.goal}</span>` : ''}</div>` +
      `<div class="weekFoot"><span class="muted small">${short(TUNING.weeklyGift)} when it is done</span>${m.canSwap ? '<button class="btn" data-act="swapMission">Something else</button>' : ''}</div>`
    : `<div class="weekToday"><b>${full ? 'This card is full' : 'Done for today'}</b></div><div class="muted small">${full ? 'A new one goes up on Monday' : 'Something new goes up tomorrow'}</div>`;
  return (
    `<div class="week"><div class="weekHead"><span>This week</span><span class="pips" role="img" aria-label="${week.stamps} of ${PER_CARD} done">${pips}</span></div>${today}` +
    `${full ? '' : `<div class="muted small">${PER_CARD} days, any days, open the crate in the lobby</div>`}</div>`
  );
}

/** The lobby sheet: the week and the photos scroll, and `footer` stays put below them. */
export function lobbySheet({ album, isNew, week }: LobbySheet, close: string, footer = ''): string {
  const sub = album ? 'Photos go up when something special happens' : 'Where everyone comes in';
  return (
    `<div class="sheetHead"><div class="sheetTitle"><b>Lobby</b><span class="muted">${sub}</span></div>${close}</div>` +
    `<div class="lobbyBody">${week ? weekHtml(week) : ''}${album ? wallHtml(album, isNew) : ''}</div>${footer}`
  );
}

function wallHtml(album: Album, isNew: number): string {
  const frames = album.photos
    .map((p, i) => {
      const def = photoDef(p.id);
      const when = `Day ${p.day}${p.who ? ` · ${p.who}` : ''}`;
      return (
        `<li class="frame${i >= album.photos.length - isNew ? ' new' : ''}"><svg viewBox="0 0 72 48" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${PICTURES[p.id]}</svg>` +
        `<b>${esc(def.name)}</b><span>${esc(def.line)}</span><span class="when">${esc(when)}</span></li>`
      );
    })
    .reverse();
  // Empty frames say there is more to find, without saying how much.
  if (!PHOTOS.every((d) => hasPhoto(album, d.id))) {
    const blanks = PER_ROW - (frames.length % PER_ROW);
    for (let i = 0; i < blanks; i++) frames.push('<li class="frame blank" aria-hidden="true"><i></i></li>');
  }
  return `<ul class="wall">${frames.join('')}</ul>`;
}
