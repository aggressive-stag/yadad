// RFC 0013 item 9: the start of a calendar period in the viewer's zone. Days are counted on the calendar
// (year, month, day), never in 24-hour steps; an instant is found from the zone's own clock, so a day that
// begins at 01:00, or whose midnight happens twice, is right.

import type { PeriodStart } from "@yadad/core";

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone);
  if (found === undefined) {
    found = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", era: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(timeZone, found);
  }
  return found;
}

const environmentZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The zone's wall clock at instant `t`, as if it were UTC (whole seconds). */
function wallClock(t: number, timeZone: string): number {
  const parts = new Map(formatter(timeZone).formatToParts(new Date(t)).map((p) => [p.type, p.value]));
  const year = Number(parts.get("year"));
  return utc(parts.get("era") === "BC" ? 1 - year : year, Number(parts.get("month")) - 1, Number(parts.get("day"))) +
    Number(parts.get("hour")) * 3_600_000 + Number(parts.get("minute")) * 60_000 + Number(parts.get("second")) * 1000;
}

/** UTC midnight of a calendar date; month and day may overflow, and years below 100 stay themselves. */
function utc(year: number, month: number, day: number): number {
  return new Date(0).setUTCFullYear(year, month, day);
}

const isoDay = (midnight: number): string => new Date(midnight).toISOString().slice(0, 10);

const DAY_MS = 86_400_000;

/** The calendar date `now` falls on in the zone, as UTC midnight of that date. */
function dateIn(now: number, timeZone: string): number {
  const wall = wallClock(now, timeZone);
  return wall - (((wall % DAY_MS) + DAY_MS) % DAY_MS);
}

/**
 * The first instant of the calendar date `midnight` (UTC midnight standing for the date) in the zone: 00:00,
 * the earlier one where the clocks show it twice, or the moment the clocks jumped to where they skip it.
 */
function firstInstant(midnight: number, timeZone: string): number {
  let first: number | undefined;
  // The offsets in force around that midnight: a change lies within a day of it.
  for (const probe of [-36, -12, 12, 36]) {
    const t = midnight + probe * 3_600_000;
    const candidate = midnight - (wallClock(t, timeZone) - t);
    if (wallClock(candidate, timeZone) === midnight && (first === undefined || candidate < first)) first = candidate;
  }
  if (first !== undefined) return first;
  // No 00:00 that day: the first instant whose date has reached it.
  let before = midnight - 2 * DAY_MS;
  let after = midnight + 2 * DAY_MS;
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (dateIn(middle, timeZone) >= midnight) after = middle;
    else before = middle;
  }
  return after;
}

/** The date `value` names, as UTC midnight, counted from the date `now` falls on in the zone. */
function periodDate(value: PeriodStart, now: number, timeZone: string): number {
  const today = new Date(dateIn(now, timeZone));
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  const day = today.getUTCDate();
  const offset = value.offset ?? 0;
  switch (value.startOf) {
    case "day":
      return utc(year, month, day + offset);
    case "week":
      return utc(year, month, day - ((today.getUTCDay() + 6) % 7) + 7 * offset); // Monday, as series buckets
    case "month":
      return utc(year, month + offset, 1);
    case "year":
      return utc(year + offset, 0, 1);
  }
}

/**
 * What `{ startOf, offset }` means at `now` (default the current time) in `timeZone` (default the
 * environment's): for a `date` field the day as "YYYY-MM-DD", for a `datetime` field the stored instant at
 * which that day starts in the zone.
 */
export function periodStart(value: PeriodStart, type: "date" | "datetime", now: Date = new Date(), timeZone: string = environmentZone()): string {
  const date = periodDate(value, now.getTime(), timeZone);
  return type === "date" ? isoDay(date) : new Date(firstInstant(date, timeZone)).toISOString();
}

/** The first instant of the day after the one `now` falls on in `timeZone`: when "today" next changes. */
export function nextDayStart(now: Date, timeZone: string = environmentZone()): Date {
  return new Date(firstInstant(dateIn(now.getTime(), timeZone) + DAY_MS, timeZone));
}

/** The day `now` falls on in `timeZone`, as "YYYY-MM-DD". */
export function dayIn(now: Date, timeZone: string = environmentZone()): string {
  return isoDay(dateIn(now.getTime(), timeZone));
}
