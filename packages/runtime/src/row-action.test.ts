import type { Condition, DataRecord, EntityDocument, RowBinding } from "@yadad/core";
import type { ReadyParams } from "./params.js";
import { describe, expect, test } from "vitest";
import { bindFilter, bindingValues, rowOpenParams } from "./row-action.js";

const bind: readonly RowBinding[] = [{ field: "exercise", to: "exercise" }];

describe("bindFilter", () => {
  test("adds an eq per binding", () => {
    expect(bindFilter({ exercise: "Squat" }, bind)).toEqual({ op: "eq", field: "exercise", value: "Squat" });
  });

  test("ANDs onto the target's own filter, own filter first", () => {
    const own: Condition = { op: "eq", field: "warmup", value: false };
    expect(bindFilter({ exercise: "Squat" }, bind, own)).toEqual({
      op: "and",
      conditions: [own, { op: "eq", field: "exercise", value: "Squat" }],
    });
  });

  test("several bindings, with the target field named by `to`", () => {
    const row = { name: "Squat", n: 5 };
    expect(bindFilter(row, [{ field: "name", to: "exercise" }, { field: "n", to: "reps" }])).toEqual({
      op: "and",
      conditions: [{ op: "eq", field: "exercise", value: "Squat" }, { op: "eq", field: "reps", value: 5 }],
    });
  });

  test("an empty or missing row value becomes empty(to); false and 0 are real values", () => {
    expect(bindFilter({ exercise: null }, bind)).toEqual({ op: "empty", field: "exercise" });
    expect(bindFilter({ exercise: "  " }, bind)).toEqual({ op: "empty", field: "exercise" });
    expect(bindFilter({}, bind)).toEqual({ op: "empty", field: "exercise" });
    expect(bindFilter({ w: false }, [{ field: "w", to: "warmup" }])).toEqual({ op: "eq", field: "warmup", value: false });
    expect(bindFilter({ w: 0 }, [{ field: "w", to: "weight" }])).toEqual({ op: "eq", field: "weight", value: 0 });
  });

  test("no bindings returns the target's filter; nothing at all returns undefined", () => {
    const own: Condition = { op: "notEmpty", field: "notes" };
    expect(bindFilter({}, [], own)).toBe(own);
    expect(bindFilter({}, [])).toBeUndefined();
  });

  test("does not mutate its inputs", () => {
    const own: Condition = { op: "eq", field: "warmup", value: false };
    const row = Object.freeze({ exercise: "Squat" });
    const bindings = Object.freeze([Object.freeze({ field: "exercise", to: "exercise" })]);
    const snapshot = JSON.stringify(own);
    bindFilter(row, bindings, own);
    expect(JSON.stringify(own)).toBe(snapshot);
  });
});

describe("bindingValues", () => {
  const record = { id: "r1", values: { name: "x" } } as unknown as DataRecord;
  const entity = (ids: string[]) => ({ kind: "entity", specVersion: 9, id: "e", revision: 1, fields: ids.map((id) => ({ id, type: "text", label: id })) }) as EntityDocument;

  test("adds the record id as `id` when the entity declares no such field", () => {
    expect(bindFilter(bindingValues(record, entity(["name"])), [{ field: "id", to: "parent" }])).toEqual({ op: "eq", field: "parent", value: "r1" });
  });

  test("a declared `id` field wins over the record id", () => {
    expect(bindingValues(record, entity(["id", "name"]))).toBe(record.values);
  });
});

describe("rowOpenParams", () => {
  const target = {
    params: [
      { id: "exercise", label: "Exercise", type: "reference", entity: "exercise" },
      { id: "day", label: "Day", type: "date", default: { daysFromToday: 0 } },
      { id: "count", label: "Count", type: "number", optional: true },
    ],
  } as const;
  const source = (values: Record<string, string | number> = {}): ReadyParams => ({ status: "ready", values: new Map(Object.entries(values)), unset: new Set() });
  const bindOne = [{ field: "id", param: "exercise" }] as const;

  test("bound values and shared values, nothing the target does not declare", () => {
    expect(rowOpenParams(bindOne, { id: "e1" }, target, source({ day: "2026-01-02", other: "x" }))).toEqual({ status: "open", params: { exercise: "e1", day: "2026-01-02" } });
  });

  test("an empty value stops the open only for a required param", () => {
    for (const empty of [null, "", "  "]) expect(rowOpenParams(bindOne, { id: empty }, target, source())).toEqual({ status: "empty", param: "exercise" });
    expect(rowOpenParams([...bindOne, { field: "n", param: "count" }], { id: "e1", n: null }, target, source())).toEqual({ status: "open", params: { exercise: "e1" } });
    expect(rowOpenParams(bindOne, {}, target, source())).toEqual({ status: "empty", param: "exercise" });
  });

  test("a value of the wrong type is never passed, optional or not", () => {
    expect(rowOpenParams([...bindOne, { field: "n", param: "count" }], { id: "e1", n: "7" }, target, source())).toEqual({ status: "rejected", param: "count" });
    expect(rowOpenParams([...bindOne, { field: "d", param: "day" }], { id: "e1", d: "soon" }, target, source())).toEqual({ status: "rejected", param: "day" });
  });

  test("0 and false are values; a required param nobody supplies stops the open", () => {
    expect(rowOpenParams([...bindOne, { field: "n", param: "count" }], { id: "e1", n: 0 }, target, source())).toEqual({ status: "open", params: { exercise: "e1", count: 0 } });
    expect(rowOpenParams([], {}, target, source())).toEqual({ status: "empty", param: "exercise" });
  });
});
