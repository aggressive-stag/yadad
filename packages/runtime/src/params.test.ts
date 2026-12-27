import { describe, expect, test } from "vitest";
import type { Condition, DataRecord, ParamDeclaration, QuickFilter } from "@yadad/core";
import { aggregate, aggregateSeries } from "./aggregate.js";
import { boardQuery } from "./board.js";
import { calendarAnchor, applyParams, applyParamsToQuickFilters, NO_PARAMS, resolveFilter, resolveParams } from "./params.js";
import type { ReadyParams } from "./params.js";
import { evaluateCondition, MATCHES_NOTHING, resolveRelativeDates } from "./condition.js";
import { createHttpAdapter } from "./http-adapter.js";
import { runQuery } from "./memory-adapter.js";
import { initialQuickFilters } from "./quick-filters.js";
import { formatParams, parseParams } from "./parse-params.js";

// RFC 0013 item 1 (card 110a). The point of most tests: an unresolved { param } never reaches a query as a
// value, and nothing that cannot be resolved ever widens one.

declare const URLSearchParams: new (init: string | Record<string, string>) => Iterable<readonly [string, string]>;

const NOW = new Date(2026, 11, 27, 10, 0, 0);
const exercise: ParamDeclaration = { id: "exercise", label: "Exercise", type: "reference", entity: "exercise" };
const day: ParamDeclaration = { id: "day", label: "Day", type: "date", default: { daysFromToday: 0 } };
const search: ParamDeclaration = { id: "search", label: "Search", type: "text", optional: true };
const minWeight: ParamDeclaration = { id: "min", label: "Minimum", type: "number", optional: true };
const view = { params: [exercise, day, search, minWeight] };

const eqExercise: Condition = { op: "eq", field: "exercise", value: { param: "exercise" } };
const eqDay: Condition = { op: "eq", field: "date", value: { param: "day" } };
const containsSearch: Condition = { op: "contains", field: "notes", value: { param: "search" } };
const gteMin: Condition = { op: "gte", field: "weight", value: { param: "min" } };
const tableFilter: Condition = { op: "and", conditions: [eqExercise, eqDay, containsSearch, gteMin] };

const ready = (given: Parameters<typeof resolveParams>[1]): ReadyParams => {
  const r = resolveParams(view, given, NOW);
  if (r.status !== "ready") throw new Error(`expected ready, got ${r.message}`);
  return r;
};

/** True when a JSON dump of the condition still holds a param reference. */
const holdsParam = (c: unknown): boolean => JSON.stringify(c).includes('"param"');

describe("resolveParams", () => {
  test("a view without params resolves to the shared empty result, whatever the host passes", () => {
    expect(resolveParams({}, { a: 1 })).toBe(NO_PARAMS);
    expect(resolveParams({ params: [] }, undefined)).toBe(NO_PARAMS);
  });
  test("given values, defaults (relative ones worked out from now) and unset optionals", () => {
    const r = ready({ exercise: "squat" });
    expect([...r.values]).toEqual([["exercise", "squat"], ["day", "2026-12-27"]]);
    expect([...r.unset]).toEqual(["search", "min"]);
  });
  test("a required param nobody gave is missing, and the message names it", () => {
    const r = resolveParams(view, {}, NOW);
    expect(r).toMatchObject({ status: "missing", rejected: [], message: "Exercise: nothing chosen yet." });
    expect(r.status === "missing" && r.missing.map((p) => p.id)).toEqual(["exercise"]);
  });
  test("undefined, a missing key and an empty text all count as not given", () => {
    for (const given of [undefined, {}, { exercise: undefined }, { exercise: "" }]) expect(resolveParams(view, given, NOW).status).toBe("missing");
    expect([...ready({ exercise: "x", search: "" }).unset]).toContain("search");
  });
  test("a wrong-typed value is missing and listed, even for a param with a default or optional", () => {
    for (const bad of [{ day: 5 }, { day: "2026-02-30" }, { day: "tomorrow" }, { day: true }]) {
      const r = resolveParams(view, { exercise: "x", ...bad }, NOW);
      expect(r).toMatchObject({ status: "missing", rejected: ["day"] });
    }
    for (const bad of [NaN, Infinity, -Infinity, "5"]) {
      const r = resolveParams(view, { exercise: "x", min: bad as number }, NOW);
      expect(r).toMatchObject({ status: "missing", rejected: ["min"] });
    }
    expect(resolveParams(view, { exercise: "x".repeat(201) }, NOW)).toMatchObject({ status: "missing", rejected: ["exercise"] });
    expect(resolveParams(view, { exercise: "x", search: "y".repeat(501) }, NOW)).toMatchObject({ status: "missing", rejected: ["search"] });
  });
  test("ids the view does not declare are ignored, and prototype keys never stand in for a value", () => {
    const given = JSON.parse('{"__proto__": "x", "constructor": "y", "toString": "z", "exercise": "squat"}');
    const r = ready(given);
    expect([...r.values.keys()]).toEqual(["exercise", "day"]);
    const inherited = Object.create({ exercise: "inherited" }) as Record<string, string>;
    expect(resolveParams(view, inherited, NOW).status).toBe("missing");
    const odd: ParamDeclaration = { id: "constructor", label: "C", type: "text" };
    expect(resolveParams({ params: [odd] }, {}, NOW).status).toBe("missing");
    expect(resolveParams({ params: [odd] }, { constructor: "v" }, NOW).status).toBe("ready");
  });
  test("a datetime default is worked out from now", () => {
    const at: ParamDeclaration = { id: "at", label: "At", type: "datetime", default: { hoursFromNow: -24 } };
    const r = resolveParams({ params: [at] }, undefined, NOW);
    expect(r.status === "ready" && r.values.get("at")).toBe(new Date(NOW.getTime() - 24 * 3600e3).toISOString());
  });
});

describe("applyParams", () => {
  test("replaces every param with its value and drops unset optional ones at the top and inside top-level and", () => {
    expect(applyParams(tableFilter, ready({ exercise: "squat" }))).toEqual({
      op: "and",
      conditions: [
        { op: "eq", field: "exercise", value: "squat" },
        { op: "eq", field: "date", value: "2026-12-27" },
      ],
    });
    expect(applyParams(tableFilter, ready({ exercise: "squat", search: "heavy", min: 40 }))).toEqual({
      op: "and",
      conditions: [
        { op: "eq", field: "exercise", value: "squat" },
        { op: "eq", field: "date", value: "2026-12-27" },
        { op: "contains", field: "notes", value: "heavy" },
        { op: "gte", field: "weight", value: 40 },
      ],
    });
  });
  test("a lone unset optional comparison leaves no filter; an and of only dropped ones too", () => {
    expect(applyParams(containsSearch, ready({ exercise: "x" }))).toBeUndefined();
    expect(applyParams({ op: "and", conditions: [containsSearch, gteMin] }, ready({ exercise: "x" }))).toBeUndefined();
    expect(applyParams({ op: "and", conditions: [] }, ready({ exercise: "x" }))).toEqual({ op: "and", conditions: [] });
    expect(applyParams({ op: "and", conditions: [{ op: "and", conditions: [containsSearch] }, eqExercise] }, ready({ exercise: "x" }))).toEqual({ op: "and", conditions: [{ op: "eq", field: "exercise", value: "x" }] });
  });
  test("an unset optional param where dropping is not legal makes the whole filter match nothing", () => {
    const params = ready({ exercise: "x" });
    for (const c of [
      { op: "or", conditions: [containsSearch, eqExercise] },
      { op: "not", condition: containsSearch },
      { op: "and", conditions: [eqExercise, { op: "or", conditions: [gteMin] }] },
    ] as Condition[]) expect(applyParams(c, params)).toBe(MATCHES_NOTHING);
  });
  test("a param the view never declared makes the whole filter match nothing, never a wider one", () => {
    const params = ready({ exercise: "x" });
    const stranger: Condition = { op: "eq", field: "a", value: { param: "stranger" } };
    expect(applyParams({ op: "and", conditions: [eqExercise, stranger] }, params)).toBe(MATCHES_NOTHING);
    expect(applyParams({ op: "not", condition: stranger }, params)).toBe(MATCHES_NOTHING);
  });
  test("a number given to contains cannot be a substring, so nothing matches", () => {
    const odd: Condition = { op: "contains", field: "notes", value: { param: "min" } };
    expect(applyParams(odd, ready({ exercise: "x", min: 3 }))).toBe(MATCHES_NOTHING);
  });
  test("a condition without a param comes back as the same object", () => {
    const plain: Condition = { op: "and", conditions: [{ op: "eq", field: "a", value: 1 }] };
    expect(applyParams(plain, ready({ exercise: "x" }))).toBe(plain);
  });
  test("the result holds no param, and relative dates still resolve after it", () => {
    const filter = resolveFilter({ op: "and", conditions: [eqExercise, { op: "gte", field: "date", value: { daysFromToday: -7 } }] }, ready({ exercise: "x" }), NOW);
    expect(holdsParam(filter)).toBe(false);
    expect(filter).toEqual({ op: "and", conditions: [{ op: "eq", field: "exercise", value: "x" }, { op: "gte", field: "date", value: "2026-12-20" }] });
  });
});

describe("an unresolved param never reaches a query (fail closed)", () => {
  const records: DataRecord[] = ["squat", "bench"].map((exerciseId, i) => ({ id: String(i), entityId: "entry", entityRevision: 1, version: "1", values: { exercise: exerciseId, notes: "n", weight: 50 } }));
  const notEq: Condition = { op: "not", condition: eqExercise };

  test("resolveRelativeDates turns the WHOLE filter into one that matches nothing, under not and or too", () => {
    for (const c of [eqExercise, notEq, { op: "or", conditions: [{ op: "eq", field: "weight", value: 50 }, eqExercise] }, tableFilter] as Condition[]) {
      expect(resolveRelativeDates(c, NOW)).toBe(MATCHES_NOTHING);
    }
  });
  test("evaluateCondition never matches a param, under not either", () => {
    for (const c of [eqExercise, notEq, containsSearch, { op: "not", condition: containsSearch }, { op: "or", conditions: [{ op: "eq", field: "weight", value: 50 }, eqExercise] }] as Condition[]) {
      expect(evaluateCondition(c, records[0]!.values, NOW)).toBe(false);
    }
    expect(evaluateCondition({ op: "eq", field: "weight", value: 50 }, records[0]!.values, NOW)).toBe(true);
  });
  test("the memory adapter returns nothing for a filter that still holds a param", () => {
    for (const c of [eqExercise, notEq]) expect(runQuery(records, { filter: c }).items).toEqual([]);
  });
  test("the http adapter sends a filter that matches nothing, not the param", async () => {
    const urls: string[] = [];
    const adapter = createHttpAdapter({ baseUrl: "/api/records", fetch: async (input) => (urls.push(input), { ok: true, status: 200, json: async () => ({ items: [], total: 0 }), text: async () => "" }) });
    await adapter.find("e", { filter: notEq });
    expect(decodeURIComponent(urls[0] ?? "")).not.toContain("param");
    expect(JSON.parse(decodeURIComponent(/[?&]filter=([^&]*)/.exec(urls[0] ?? "")?.[1] ?? ""))).toEqual({ op: "or", conditions: [] });
  });
  test("table filters, named filters, widget filters: aggregate and series refuse, board queries match nothing without resolved params", async () => {
    const adapter = { find: async (_entity: string, query: Parameters<typeof runQuery>[1]) => runQuery(records, query) } as unknown as Parameters<typeof aggregate>[0];
    // a table's fixed filter and a widget's filter, joined as the dashboard joins them
    const joined: Condition = { op: "and", conditions: [eqExercise, { op: "gte", field: "weight", value: 0 }] };
    await expect(aggregate(adapter, "entry", { op: "count" }, { filter: joined, now: NOW })).rejects.toThrow("param");
    await expect(aggregate(adapter, "entry", { op: "sum", field: "weight" }, { filter: { op: "not", condition: eqExercise }, now: NOW })).rejects.toThrow("param");
    await expect(aggregateSeries(adapter, "entry", { groupBy: { field: "exercise" }, measure: { op: "count" } } as Parameters<typeof aggregateSeries>[2], { filter: joined })).rejects.toThrow("param");
    const board = boardQuery({ kind: "board", specVersion: 10, id: "b", entity: "entry", revision: 1, dataSource: "d", groupBy: [{ field: "exercise" }], filter: eqExercise }, { now: NOW });
    expect(board.filter).toBe(MATCHES_NOTHING);
  });
  test("with resolved params the same queries ask for the value", () => {
    const board = boardQuery({ kind: "board", specVersion: 10, id: "b", entity: "entry", revision: 1, dataSource: "d", groupBy: [{ field: "exercise" }], filter: eqExercise, params: [exercise] }, { now: NOW, params: ready({ exercise: "squat" }) });
    expect(board.filter).toEqual({ op: "eq", field: "exercise", value: "squat" });
  });
  test("a quick filter default that reads a param starts empty without resolution", () => {
    const entity = { kind: "entity", specVersion: 10, id: "entry", revision: 1, fields: [{ id: "notes", type: "text", label: "N" }, { id: "weight", type: "number", label: "W" }, { id: "done", type: "boolean", label: "D" }] } as never;
    const quickFilters: QuickFilter[] = [{ field: "notes", default: { param: "search" } }, { field: "weight", default: { from: { param: "min" } } }, { field: "done", default: { param: "x" } }];
    expect(initialQuickFilters({ quickFilters }, entity, "UTC")).toEqual({});
  });
});

describe("quick filter defaults and the calendar anchor", () => {
  const quickFilters: QuickFilter[] = [
    { field: "notes", default: { param: "search" } },
    { field: "weight", default: { from: { param: "min" }, to: 100 } },
    { field: "date", default: { from: { param: "day" } } },
    { field: "kind", default: "work" },
  ];
  test("a set param becomes the default; an unset one leaves it out; the rest is untouched", () => {
    const set = applyParamsToQuickFilters(quickFilters, ready({ exercise: "x", search: "heavy", min: 40 }));
    expect(set).toEqual([
      { field: "notes", default: "heavy" },
      { field: "weight", default: { from: 40, to: 100 } },
      { field: "date", default: { from: "2026-12-27" } },
      { field: "kind", default: "work" },
    ]);
    const unset = applyParamsToQuickFilters(quickFilters, ready({ exercise: "x" }));
    expect(unset?.[0]).toEqual({ field: "notes" });
    expect(unset?.[1]).toEqual({ field: "weight", default: { to: 100 } });
    expect(unset?.[3]).toBe(quickFilters[3]);
    expect(applyParamsToQuickFilters(quickFilters, NO_PARAMS)).toBe(quickFilters);
  });
  test("a calendar anchor reads a date param, or nothing", () => {
    expect(calendarAnchor({ anchor: { param: "day" } }, ready({ exercise: "x", day: "2026-03-01" }))).toBe("2026-03-01");
    expect(calendarAnchor({ anchor: { param: "search" } }, ready({ exercise: "x" }))).toBeUndefined();
    expect(calendarAnchor({}, ready({ exercise: "x" }))).toBeUndefined();
  });
});

describe("parseParams", () => {
  const v = { params: [exercise, day, search, minWeight, { id: "done", label: "Done", type: "boolean" as const }, { id: "at", label: "At", type: "datetime" as const, optional: true }] };
  test("typed values from a plain object, URLSearchParams and a Map", () => {
    const text = { exercise: "squat", day: "2026-03-01", min: "42.5", done: "true", at: "2026-03-01T10:00:00.000Z", search: "" };
    const want = { exercise: "squat", day: "2026-03-01", min: 42.5, done: true, at: "2026-03-01T10:00:00.000Z" };
    expect(parseParams(v, text)).toEqual({ values: want, refused: [] });
    expect(parseParams(v, new URLSearchParams(text)).values).toEqual(want);
    expect(parseParams(v, new Map(Object.entries(text))).values).toEqual(want);
  });
  test("reads only declared ids: undeclared and prototype keys are ignored, never copied", () => {
    const text = JSON.parse('{"__proto__": "x", "constructor": "y", "tab": "details", "exercise": "squat"}');
    const parsed = parseParams(v, text);
    expect(parsed).toEqual({ values: { exercise: "squat" }, refused: [] });
    expect(Object.getPrototypeOf(parsed.values)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>)["exercise"]).toBeUndefined();
    const viaPairs = parseParams(v, new URLSearchParams("__proto__=x&constructor=y&exercise=squat"));
    expect(viaPairs.values).toEqual({ exercise: "squat" });
  });
  test("a declared id named like a prototype member is a plain own value", () => {
    const odd = { params: [{ id: "constructor", label: "C", type: "text" as const }] };
    const parsed = parseParams(odd, new URLSearchParams("constructor=v"));
    expect(Object.keys(parsed.values)).toEqual(["constructor"]);
    expect(parsed.values["constructor"]).toBe("v");
    expect(parseParams(odd, {}).values).toEqual({});
  });
  test("repeated ids are refused, as pairs and as arrays, even with the same value", () => {
    expect(parseParams(v, new URLSearchParams("exercise=a&exercise=b")).refused).toEqual([{ id: "exercise", reason: "repeated" }]);
    expect(parseParams(v, new URLSearchParams("exercise=a&exercise=a")).values).toEqual({});
    expect(parseParams(v, { exercise: ["a", "b"] })).toEqual({ values: {}, refused: [{ id: "exercise", reason: "repeated" }] });
    expect(parseParams(v, { exercise: ["a"] }).values).toEqual({ exercise: "a" });
  });
  test("numbers: NaN, Infinity, hex, spaces, signs, overflow and long text are refused", () => {
    for (const bad of ["NaN", "Infinity", "-Infinity", "0x10", " 5", "5 ", "+5", "1e999", "1,5", ".5", "5.", "--5", "1_000", "٣", "0b1", "e5"]) {
      expect(parseParams(v, { min: bad })).toEqual({ values: {}, refused: [{ id: "min", reason: "invalid" }] });
    }
    expect(parseParams(v, { min: "1".repeat(401) }).refused).toEqual([{ id: "min", reason: "too-long" }]);
    expect(parseParams(v, { min: "-0" }).values).toEqual({ min: 0 });
    expect(Object.is(parseParams(v, { min: "-0" }).values["min"], 0)).toBe(true);
    expect(parseParams(v, { min: "1e3" }).values).toEqual({ min: 1000 });
  });
  test("dates and instants: impossible days, other shapes, and non-canonical instants are refused", () => {
    for (const bad of ["2026-02-30", "2026-13-01", "2026-1-1", "20260301", "2026-03-01T00:00:00Z", "today", "2026-03-01 "]) {
      expect(parseParams(v, { day: bad }).refused).toEqual([{ id: "day", reason: "invalid" }]);
    }
    for (const bad of ["2026-03-01", "2026-03-01T10:00:00Z", "2026-03-01T10:00:00.000+01:00", "2026-02-30T10:00:00.000Z"]) {
      expect(parseParams(v, { at: bad }).refused).toEqual([{ id: "at", reason: "invalid" }]);
    }
  });
  test("booleans accept only true and false", () => {
    for (const bad of ["TRUE", "1", "yes", "on", " true"]) expect(parseParams(v, { done: bad }).refused).toEqual([{ id: "done", reason: "invalid" }]);
    expect(parseParams(v, { done: "false" }).values).toEqual({ done: false });
  });
  test("very long text and ids are refused, never cut", () => {
    expect(parseParams(v, { search: "a".repeat(500) }).values).toEqual({ search: "a".repeat(500) });
    expect(parseParams(v, { search: "a".repeat(501) })).toEqual({ values: {}, refused: [{ id: "search", reason: "too-long" }] });
    expect(parseParams(v, { exercise: "a".repeat(201) }).refused).toEqual([{ id: "exercise", reason: "too-long" }]);
    expect(parseParams(v, { exercise: "a".repeat(10_000_000) }).refused).toEqual([{ id: "exercise", reason: "too-long" }]);
  });
  test("an input that is not text is refused", () => {
    expect(parseParams(v, { min: 5 as unknown as string }).refused).toEqual([{ id: "min", reason: "invalid" }]);
  });
  test("a view with no params parses to nothing", () => {
    expect(parseParams({}, { a: "1" })).toEqual({ values: {}, refused: [] });
  });
  test("what parseParams refuses never ends up in resolveParams as a value", () => {
    const parsed = parseParams(v, { exercise: "squat", min: "NaN", day: "2026-02-30" });
    const r = resolveParams(view, parsed.values, NOW);
    expect(r.status === "ready" && r.values.get("day")).toBe("2026-12-27"); // refused, so not given: the default applies
    expect(r.status === "ready" && r.unset.has("min")).toBe(true);
    expect(parsed.refused.map((x) => x.id)).toEqual(["day", "min"]);
  });
});

describe("formatParams", () => {
  test("is the way back, and reads again to the same values", () => {
    const values = { exercise: "squat", day: "2026-03-01", min: 42.5, done: false, big: 1e21, search: "a b&c=d/é" };
    const text = formatParams(values);
    expect(text).toEqual({ exercise: "squat", day: "2026-03-01", min: "42.5", done: "false", big: "1e+21", search: "a b&c=d/é" });
    const v = { params: [exercise, day, minWeight, { id: "done", label: "D", type: "boolean" as const }, { id: "big", label: "B", type: "number" as const }, search] };
    expect(parseParams(v, new URLSearchParams(text)).values).toEqual(values);
  });
  test("leaves out undefined, empty text, non-finite numbers and keys that are not ids", () => {
    const hostile = JSON.parse('{"__proto__": "x", "Bad Key": "y", "a": "1"}');
    expect(formatParams({ a: undefined, b: "", c: NaN, d: Infinity, ...hostile })).toEqual({ a: "1" });
    expect(formatParams({ z: -0 })).toEqual({ z: "0" });
    expect(Object.getPrototypeOf(formatParams({ a: "x" }))).toBe(Object.prototype);
  });
});
