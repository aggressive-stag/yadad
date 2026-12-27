import { NetworkError } from "@yadad/core";
import type { Condition, EntityDocument } from "@yadad/core";
import { afterEach, describe, expect, test, vi } from "vitest";
import { periodStart, nextDayStart } from "./periods.js";
import { evaluateCondition, resolveRelativeDates, MATCHES_NOTHING } from "./condition.js";
import { resolveFilter } from "./params.js";
import { availableActions } from "./actions.js";
import { aggregate } from "./aggregate.js";
import { boardQuery } from "./board.js";
import { calendarQuery } from "./calendar.js";
import { UNANSWERED_WRITE_HINT, submitForm } from "./form.js";
import { createMemoryAdapter } from "./memory-adapter.js";

// RFC 0013 item 9: `{ "startOf": "day" | "week" | "month" | "year", "offset"?: n }`. Every expectation is a
// fixed clock in a named zone; the instants were checked against the zone's own transitions.

const at = (iso: string): Date => new Date(iso);
const host = globalThis as unknown as { console: { warn: (message: string) => void } };

describe("periodStart", () => {
  test.each([
    // zone, now, value, date, instant
    ["UTC", "2026-12-27T12:00:00Z", { startOf: "day" }, "2026-12-27", "2026-12-27T00:00:00.000Z"],
    ["UTC", "2026-12-27T12:00:00Z", { startOf: "week" }, "2026-12-21", "2026-12-21T00:00:00.000Z"], // a Sunday belongs to the week before
    ["UTC", "2026-12-28T00:00:00Z", { startOf: "week" }, "2026-12-28", "2026-12-28T00:00:00.000Z"], // Monday midnight starts the next
    // a week and a month over the spring change
    ["Europe/Berlin", "2026-03-29T12:00:00Z", { startOf: "week" }, "2026-03-23", "2026-03-22T23:00:00.000Z"],
    ["Europe/Berlin", "2026-03-30T12:00:00Z", { startOf: "week" }, "2026-03-30", "2026-03-29T22:00:00.000Z"],
    ["Europe/Berlin", "2026-03-30T12:00:00Z", { startOf: "week", offset: -1 }, "2026-03-23", "2026-03-22T23:00:00.000Z"],
    ["Europe/Berlin", "2026-04-10T12:00:00Z", { startOf: "month" }, "2026-04-01", "2026-03-31T22:00:00.000Z"],
    ["Europe/Berlin", "2026-04-10T12:00:00Z", { startOf: "month", offset: -1 }, "2026-03-01", "2026-02-28T23:00:00.000Z"],
    // the autumn change
    ["Europe/Berlin", "2026-10-26T12:00:00Z", { startOf: "week", offset: -1 }, "2026-10-19", "2026-10-18T22:00:00.000Z"],
    // the clocks jump over midnight: the day starts at 01:00
    ["America/Havana", "2026-03-08T12:00:00Z", { startOf: "day" }, "2026-03-08", "2026-03-08T05:00:00.000Z"],
    ["America/Santiago", "2026-09-06T12:00:00Z", { startOf: "day" }, "2026-09-06", "2026-09-06T04:00:00.000Z"],
    ["Asia/Beirut", "2026-03-29T12:00:00Z", { startOf: "day" }, "2026-03-29", "2026-03-28T22:00:00.000Z"],
    // 00:00 happens twice: the first one
    ["America/Havana", "2026-11-01T12:00:00Z", { startOf: "day" }, "2026-11-01", "2026-11-01T04:00:00.000Z"],
    ["America/Santiago", "2026-04-05T12:00:00Z", { startOf: "day" }, "2026-04-05", "2026-04-05T04:00:00.000Z"],
    // year ends, far from UTC: the same instant is 1 January in one zone and 30 December in another
    ["Pacific/Kiritimati", "2026-12-31T11:00:00Z", { startOf: "year" }, "2027-01-01", "2026-12-31T10:00:00.000Z"],
    ["Pacific/Pago_Pago", "2027-01-01T10:00:00Z", { startOf: "year" }, "2026-01-01", "2026-01-01T11:00:00.000Z"],
    ["Pacific/Kiritimati", "2026-12-31T11:00:00Z", { startOf: "year", offset: -1 }, "2026-01-01", "2025-12-31T10:00:00.000Z"],
    ["Asia/Kolkata", "2026-12-31T20:00:00Z", { startOf: "month" }, "2027-01-01", "2026-12-31T18:30:00.000Z"],
    ["Asia/Kolkata", "2026-12-31T20:00:00Z", { startOf: "month", offset: -13 }, "2025-12-01", "2025-11-30T18:30:00.000Z"],
    // a half-hour daylight saving
    ["Australia/Lord_Howe", "2026-10-05T12:00:00Z", { startOf: "week" }, "2026-10-05", "2026-10-04T13:00:00.000Z"],
    // Samoa had no 30 December 2011: the day starts where the next one does
    ["Pacific/Apia", "2011-12-30T12:00:00Z", { startOf: "day", offset: -1 }, "2011-12-31", "2011-12-30T10:00:00.000Z"],
    // month offsets never overflow into the month after
    ["UTC", "2026-03-31T12:00:00Z", { startOf: "month", offset: -1 }, "2026-02-01", "2026-02-01T00:00:00.000Z"],
  ] as const)("%s at %s, %o", (zone, now, value, date, instant) => {
    expect(periodStart(value, "datetime", at(now), zone)).toBe(instant);
    // Samoa's missing day has no date of its own; a date value names the calendar day.
    expect(periodStart(value, "date", at(now), zone)).toBe(zone === "Pacific/Apia" ? "2011-12-30" : date);
  });

  test("with no zone given it uses the environment's", () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const now = at("2026-07-15T12:00:00Z");
    expect(periodStart({ startOf: "week" }, "datetime", now)).toBe(periodStart({ startOf: "week" }, "datetime", now, zone));
  });
});

describe("nextDayStart", () => {
  test.each([
    ["America/Havana", "2026-03-07T23:00:00-05:00", "2026-03-08T05:00:00.000Z"],
    ["America/Havana", "2026-11-01T04:30:00Z", "2026-11-02T05:00:00.000Z"],
    ["Europe/Berlin", "2026-03-28T23:59:59+01:00", "2026-03-28T23:00:00.000Z"],
    ["Europe/Berlin", "2026-03-29T00:00:00+01:00", "2026-03-29T22:00:00.000Z"],
  ])("%s after %s", (zone, now, next) => {
    expect(nextDayStart(at(now), zone).toISOString()).toBe(next);
  });
});

const entity: EntityDocument = {
  kind: "entity", specVersion: 10, id: "task", revision: 1,
  fields: [{ id: "day", type: "date", label: "Day" }, { id: "done_at", type: "datetime", label: "Done at" }, { id: "title", type: "text", label: "Title" }],
};
const week: Condition = { op: "and", conditions: [{ op: "gte", field: "day", value: { startOf: "week" } }, { op: "gte", field: "done_at", value: { startOf: "week" } }] };

describe("resolving", () => {
  afterEach(() => vi.restoreAllMocks());
  const now = at("2026-03-30T12:00:00Z");

  test("a date field gets a day, a datetime field the first instant of it", () => {
    expect(resolveRelativeDates(week, now, { entity, timeZone: "Europe/Berlin" })).toEqual({
      op: "and",
      conditions: [{ op: "gte", field: "day", value: "2026-03-30" }, { op: "gte", field: "done_at", value: "2026-03-29T22:00:00.000Z" }],
    });
    expect(resolveFilter({ op: "not", condition: week }, undefined, now, { entity, timeZone: "UTC" })).toMatchObject({ op: "not", condition: { conditions: [{ value: "2026-03-30" }, { value: "2026-03-30T00:00:00.000Z" }] } });
  });

  test("without the entity, or on another field, it matches nothing rather than guessing", () => {
    vi.spyOn(host.console, "warn").mockImplementation(() => undefined);
    expect(resolveRelativeDates(week, now)).toBe(MATCHES_NOTHING);
    expect(resolveRelativeDates({ op: "eq", field: "title", value: { startOf: "day" } }, now, { entity })).toBe(MATCHES_NOTHING);
    expect(resolveRelativeDates({ op: "not", condition: week }, now)).toBe(MATCHES_NOTHING);
  });

  test("evaluateCondition reads the kind from the record's own value", () => {
    const zone = "America/Havana";
    const noon = at("2026-03-08T12:00:00Z");
    const since = (field: string): Condition => ({ op: "gte", field, value: { startOf: "day" } });
    expect(evaluateCondition(since("done_at"), { done_at: "2026-03-08T05:00:00.000Z" }, noon, undefined, zone)).toBe(true);
    expect(evaluateCondition(since("done_at"), { done_at: "2026-03-08T04:59:59.999Z" }, noon, undefined, zone)).toBe(false);
    expect(evaluateCondition(since("day"), { day: "2026-03-08" }, noon, undefined, zone)).toBe(true);
    expect(evaluateCondition(since("day"), { day: "2026-03-07" }, noon, undefined, zone)).toBe(false);
    expect(evaluateCondition(since("day"), { day: null }, noon, undefined, zone)).toBe(false);
  });
});

describe("every query path", () => {
  const now = at("2026-03-30T12:00:00Z");
  const since: Condition = { op: "gte", field: "done_at", value: { startOf: "week" } };
  const options = { entity, now, timeZone: "Europe/Berlin" };
  const fixed = "2026-03-29T22:00:00.000Z";

  test("calendar and board queries send the fixed value", () => {
    const calendar = { kind: "calendar", specVersion: 10, id: "c", entity: "task", revision: 1, dataSource: "default", dateField: "day", filter: since } as const;
    const board = { kind: "board", specVersion: 10, id: "b", entity: "task", revision: 1, dataSource: "default", groupBy: [{ field: "title" }], filter: since } as const;
    expect(JSON.stringify(calendarQuery(calendar, { first: "2026-03-01", last: "2026-03-31" }, options).filter)).toContain(fixed);
    expect(boardQuery(board, options).filter).toEqual({ op: "gte", field: "done_at", value: fixed });
  });

  test("a figure sends the fixed value, and is refused rather than counted as 0 without the entity", async () => {
    const adapter = createMemoryAdapter();
    const find = vi.spyOn(adapter, "find");
    await aggregate(adapter, "task", { op: "count" }, { filter: since, ...options });
    expect(find.mock.calls[0]![1].filter).toEqual({ op: "gte", field: "done_at", value: fixed });
    vi.spyOn(host.console, "warn").mockImplementation(() => undefined);
    await expect(aggregate(adapter, "task", { op: "count" }, { filter: since, now })).rejects.toThrow("startOf");
  });

  test("an action is offered by the viewer's week", () => {
    const acting: EntityDocument = { ...entity, actions: [{ id: "undo", label: "Undo", visibleWhen: since }] };
    const record = { id: "1", entityId: "task", entityRevision: 1, version: "1", values: { done_at: "2026-03-29T22:30:00.000Z" } };
    const view = { recordActions: ["undo"] };
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(availableActions(acting, view, record, undefined, "Europe/Berlin")).toHaveLength(1);
    expect(availableActions(acting, view, record, undefined, "UTC")).toHaveLength(0);
    vi.useRealTimers();
  });
});

describe("a write with no answer", () => {
  test("is not reported as failed", async () => {
    const adapter = createMemoryAdapter();
    adapter.create = () => Promise.reject(new NetworkError());
    const result = await submitForm(entity, { title: "x" }, adapter);
    expect(result).toEqual({ ok: false, errors: [{ path: "", code: "network", message: "Can't reach the server. Check your connection and try again.", hint: UNANSWERED_WRITE_HINT }] });
  });
});
