import { describe, expect, test } from "vitest";
import { conditionParams, describeContract, isParamRef, validateDocument, validateDocuments } from "./index.js";

// RFC 0013 item 1 (card 110a): params in the contract. Fixtures in fixtures/invalid/params-*.json cover each
// refusal; these tests cover the legal edges and the shapes the fixtures cannot show.

const exercise = { kind: "entity", specVersion: 10, id: "exercise", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }] };
const entry = {
  kind: "entity",
  specVersion: 10,
  id: "entry",
  revision: 1,
  fields: [
    { id: "exercise", type: "reference", label: "Exercise", entity: "exercise" },
    { id: "date", type: "date", label: "Date" },
    { id: "notes", type: "text", label: "Notes" },
  ],
};
const table = (extra: Record<string, unknown>) => ({ kind: "table", specVersion: 10, id: "entries", entity: "entry", revision: 1, dataSource: "default", columns: [{ field: "notes" }], ...extra });
const optionalSearch = { id: "search", label: "Search", type: "text", optional: true };
const eqExercise = { op: "eq", field: "exercise", value: { param: "exercise" } };
const exerciseParam = { id: "exercise", label: "Exercise", type: "reference", entity: "exercise" };
const containsSearch = { op: "contains", field: "notes", value: { param: "search" } };

const setOf = (...docs: unknown[]) => validateDocuments([exercise, entry, ...docs]);
const errors = (result: ReturnType<typeof validateDocuments>) => (result.ok ? [] : result.errors.map((e) => `${e.path} ${e.code}`));

describe("where an optional param may be read", () => {
  test("a bare comparison at the top of a filter", () => {
    expect(setOf(table({ params: [optionalSearch], filter: containsSearch })).ok).toBe(true);
  });
  test("directly inside and conditions from the top, nested ands included", () => {
    const filter = { op: "and", conditions: [eqExercise, { op: "and", conditions: [containsSearch] }] };
    expect(setOf(table({ params: [exerciseParam, optionalSearch], filter })).ok).toBe(true);
  });
  test("inside or, not, or an and that sits under one, it is refused", () => {
    for (const filter of [
      { op: "or", conditions: [containsSearch, { op: "notEmpty", field: "notes" }] },
      { op: "not", condition: containsSearch },
      { op: "not", condition: { op: "and", conditions: [containsSearch] } },
      { op: "or", conditions: [{ op: "and", conditions: [containsSearch] }] },
    ]) {
      expect(errors(setOf(table({ params: [optionalSearch], filter })))).toContainEqual(expect.stringContaining("invalid-value"));
    }
  });
  test("a required param or one with a default may sit anywhere in a filter", () => {
    const withDefault = { id: "search", label: "Search", type: "text", default: "x" };
    for (const p of [{ id: "search", label: "Search", type: "text" }, withDefault]) {
      expect(setOf(table({ params: [p], filter: { op: "not", condition: containsSearch } })).ok).toBe(true);
    }
  });
});

describe("documents that use no params", () => {
  test("validate exactly as before, with no params warning", () => {
    const result = setOf(table({ filter: { op: "notEmpty", field: "notes" } }));
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([]);
  });
});

describe("a param nothing reads", () => {
  test("is a warning, not an error", () => {
    const result = setOf(table({ params: [optionalSearch] }));
    expect(result.ok).toBe(true);
    expect(result.warnings.map((w) => w.path)).toEqual(["/params/0"]);
  });
  test("is read when it is passed by id to a view that reads it", () => {
    const dash = { kind: "dashboard", specVersion: 10, id: "page", revision: 1, params: [optionalSearch], tabs: [{ id: "t", title: "T", items: [{ id: "a", x: 0, y: 0, w: 4, h: 2, widget: "view", view: "entries" }] }] };
    const result = setOf(table({ params: [optionalSearch], filter: containsSearch }), dash);
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([]);
  });
});

describe("passing by id", () => {
  const dash = (params: unknown[]) => ({ kind: "dashboard", specVersion: 10, id: "page", revision: 1, params, tabs: [{ id: "t", title: "T", items: [{ id: "a", x: 0, y: 0, w: 4, h: 2, widget: "view", view: "entries" }] }] });
  const inner = table({ params: [exerciseParam], filter: eqExercise });
  test("the outer view declaring the param is enough", () => {
    expect(setOf(inner, dash([exerciseParam])).ok).toBe(true);
  });
  test("an inner param with a default or optional needs no declaration outside", () => {
    expect(setOf(table({ params: [optionalSearch], filter: containsSearch }), dash([{ id: "x", label: "X", type: "text", optional: true }])).ok).toBe(true);
  });
  test("a params-free outer view cannot open an inner view that requires one", () => {
    expect(errors(setOf(inner, dash([])))).toEqual(["/tabs/0/items/0/view invalid-value"]);
  });
});

describe("shapes", () => {
  test("a param reference is exactly { param }", () => {
    const bad = validateDocument(table({ params: [exerciseParam], filter: { op: "eq", field: "exercise", value: { param: "exercise", extra: 1 } } }));
    expect(bad.ok).toBe(false);
  });
  test("a param is refused in `in` values", () => {
    expect(validateDocument(table({ params: [exerciseParam], filter: { op: "in", field: "exercise", values: [{ param: "exercise" }] } })).ok).toBe(false);
  });
  test("isParamRef and conditionParams", () => {
    expect(isParamRef({ param: "a" })).toBe(true);
    expect(isParamRef("a")).toBe(false);
    expect(isParamRef(null)).toBe(false);
    expect(conditionParams({ op: "and", conditions: [eqExercise, { op: "not", condition: containsSearch }, { op: "notEmpty", field: "notes" }] } as never)).toEqual(["exercise", "search"]);
  });
  test("describeContract lists params on all five view kinds, anchor on calendar, and the limits", () => {
    const contract = describeContract();
    for (const kind of ["form", "table", "calendar", "board", "dashboard"]) {
      expect(contract.documentKinds.find((k) => k.kind === kind)?.properties.map((p) => p.key)).toContain("params");
    }
    expect(contract.documentKinds.find((k) => k.kind === "calendar")?.properties.map((p) => p.key)).toContain("anchor");
    expect(contract.params).toMatchObject({ types: ["text", "number", "boolean", "date", "datetime", "reference"], max: 12, labelMax: 80, textMax: 500, referenceMax: 200 });
    expect(contract.conditionPlaces.filter((p) => p.params).map((p) => p.path)).toEqual(["/filter", "/filters/*/condition", "/tabs/*/items/*/filter"]);
  });
});
