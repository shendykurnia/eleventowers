// Game time. One game day is 1,440 game minutes.

import type { HourWindow, Period } from './types';

export const MIN_PER_HOUR = 60;
export const MIN_PER_DAY = 24 * MIN_PER_HOUR;

/** Day number, starting at 1. */
export function dayOf(minute: number): number {
  return Math.floor(minute / MIN_PER_DAY) + 1;
}

/** Whole hour of the day, 0..23. */
export function hourOf(minute: number): number {
  return Math.floor((minute % MIN_PER_DAY) / MIN_PER_HOUR);
}

/** Hour of the day with a fraction, 0..24, for smooth lighting. */
export function hourFloat(minute: number): number {
  return (minute % MIN_PER_DAY) / MIN_PER_HOUR;
}

export function inWindow(hour: number, w: HourWindow): boolean {
  return hour >= w.from && hour < w.to;
}

export function clockText(minute: number): string {
  const h = hourOf(minute);
  const m = Math.floor(minute % MIN_PER_HOUR);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function windowText(w: HourWindow): string {
  const f = (h: number) => `${String(h).padStart(2, '0')}:00`;
  return `${f(w.from)} to ${f(w.to)}`;
}

/** Sound carries by day (06 to 19) and in the evening (19 to 23). The night is silent. */
export const PERIOD_HOURS: Record<Period, HourWindow> = {
  day: { from: 6, to: 19 },
  evening: { from: 19, to: 23 },
};

export function periodOf(minute: number): Period | null {
  const h = hourOf(minute);
  if (inWindow(h, PERIOD_HOURS.day)) return 'day';
  if (inWindow(h, PERIOD_HOURS.evening)) return 'evening';
  return null;
}
