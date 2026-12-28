import type { EntityDocument, Measure, NumberField, TableView, ViewerDocument } from "@yadad/core";
import { describe, expect, it } from "vitest";
import { createMemoryAdapter } from "./memory-adapter.js";
import { aggregate, aggregateSeries } from "./aggregate.js";
import { createDraftStore, restoreDraft } from "./drafts.js";
import { setTypedValue } from "./starting.js";
import { fieldWithUnit, numberUnit, unitText, viewerUnitKey } from "./units.js";
import { resolveViewer } from "./viewer.js";
import { VIEWER_NOT_PROVIDED_STATE, viewStates } from "./view-states.js";

const weight: NumberField = { id: "weight", type: "number", label: "Weight", unitFrom: { field: "unit" } };
const reps: NumberField = { id: "reps", type: "number", label: "Reps" };
const volume: NumberField = { id: "volume", type: "number", label: "Volume", unitFrom: { fact: "u" } };
const length: NumberField = { id: "len", type: "number", label: "Length", unit: "cm" };
const entity: EntityDocument = {
  kind: "entity", specVersion: 10, id: "lift", revision: 1,
  fields: [{ id: "kind", type: "text", label: "Kind" }, { id: "day", type: "date", label: "Day" }, { id: "unit", type: "select", label: "Unit", options: { source: "static", values: ["kg", { value: "lb", label: "lbs" }] } }, weight, reps, volume, length],
};
const document: ViewerDocument = { kind: "viewer", specVersion: 10, id: "viewer", revision: 1, facts: [{ id: "u", label: "Unit", type: "select", default: "kg", options: { source: "static", values: ["kg", { value: "lb", label: "lbs" }] } }] };
const given = resolveViewer(document, [{ fact: "u", value: "lb" }]).viewer;
const assumed = resolveViewer(document).viewer;

describe("unitText", () => {
  it("keeps plain short text on one line", () => {
    expect(unitText(" per\n\tside ")).toBe("per side");
    expect(unitText("k\u202eg\u0000")).toBe("kg");
    expect(unitText("<b>kg</b>")).toBe("<b>kg</b>");
  });
  it("leaves out what is empty, too long or not text", () => {
    for (const raw of ["", "  ", "\u200b", "a".repeat(17), 5, true, null, undefined, ["kg"]]) expect(unitText(raw)).toBeUndefined();
    expect(unitText("a".repeat(16))).toBe("a".repeat(16));
  });
});

describe("numberUnit", () => {
  it("reads a record's unit field, by the choice's label or the value", () => {
    expect(numberUnit(entity, weight, { unit: "kg" })).toBe("kg");
    expect(numberUnit(entity, weight, { unit: "lb" })).toBe("lbs");
    expect(numberUnit(entity, weight, { unit: "stone" })).toBe("stone");
  });
  it("falls back to unit only for an empty unit field", () => {
    const fallback: NumberField = { ...weight, unit: "kg" };
    for (const stored of [undefined, null, "", "  "]) expect(numberUnit(entity, fallback, { unit: stored as string })).toBe("kg");
    expect(numberUnit(entity, weight, {})).toBeUndefined();
    expect(numberUnit(entity, fallback, { unit: "a".repeat(17) })).toBeUndefined();
    // No record at all is not an empty unit: a column holds many.
    expect(numberUnit(entity, fallback, undefined)).toBeUndefined();
  });
  it("reads a fact only when the host gave it", () => {
    expect(numberUnit(entity, volume, undefined, given)).toBe("lbs");
    expect(numberUnit(entity, volume, {}, assumed)).toBeUndefined();
    expect(numberUnit(entity, volume, {}, undefined)).toBeUndefined();
    expect(numberUnit(entity, volume, {}, resolveViewer(document, [{ fact: "u", value: "nope" }]).viewer)).toBeUndefined();
    expect(numberUnit(entity, volume, {}, resolveViewer(document, [{ fact: "u", value: "kg" }]).viewer)).toBe("kg");
  });
  it("leaves a plain unit as written", () => {
    expect(numberUnit(entity, length, undefined)).toBe("cm");
    expect(numberUnit(entity, reps, {})).toBeUndefined();
  });
  it("gives a component the unit to show and no other", () => {
    expect(fieldWithUnit({ ...weight, unit: "kg" }, undefined)).not.toHaveProperty("unit");
    expect(fieldWithUnit(weight, "lbs")).toMatchObject({ unit: "lbs" });
  });
  it("keys the facts an entity's units read", () => {
    expect(viewerUnitKey(entity, given)).toBe('["lbs"]');
    expect(viewerUnitKey(entity, assumed)).toBe("[null]");
    expect(viewerUnitKey({ ...entity, fields: [length] }, given)).toBe("");
  });
});

const adapterOf = async (rows: readonly Record<string, string | number | null>[]) => {
  const db = createMemoryAdapter();
  for (const values of rows) await db.create("lift", values, { entityRevision: 1 });
  return db;
};

describe("aggregate over units", () => {
  const same = [{ kind: "a", weight: 10, unit: "kg" }, { kind: "b", weight: 20, unit: "kg" }];
  const mixed = [{ kind: "a", weight: 10, unit: "kg" }, { kind: "b", weight: 20, unit: "lb" }];
  const holes = [{ kind: "a", weight: 10, unit: "kg" }, { kind: "b", weight: 20, unit: null }];

  for (const op of ["sum", "avg", "min", "max"] as const) {
    it(`${op}: names the unit every record agrees on, and no number for mixed units`, async () => {
      const measure = { op, field: "weight" } as Measure;
      expect((await aggregate(await adapterOf(same), "lift", measure, { entity })).unit).toBe("kg");
      const two = await aggregate(await adapterOf(mixed), "lift", measure, { entity });
      expect(two).toMatchObject({ value: undefined, mixedUnits: ["kg", "lbs"] });
      expect(two).not.toHaveProperty("unit");
      const unknown = await aggregate(await adapterOf(holes), "lift", measure, { entity });
      expect(unknown.value).toBeDefined();
      expect(unknown).not.toHaveProperty("unit");
      expect(unknown).not.toHaveProperty("mixedUnits");
    });
  }
  it("ignores a record with no number", async () => {
    const result = await aggregate(await adapterOf([...same, { kind: "c", weight: null, unit: "lb" }]), "lift", { op: "sum", field: "weight" }, { entity });
    expect(result).toMatchObject({ value: 30, unit: "kg" });
  });
  it("knows no unit for a partial read or for no records, from records", async () => {
    const partial = await aggregate(await adapterOf(same), "lift", { op: "sum", field: "weight" }, { entity, maxRecords: 1 });
    expect(partial).toMatchObject({ value: 10, partial: true });
    expect(partial).not.toHaveProperty("unit");
    expect(await aggregate(await adapterOf([]), "lift", { op: "sum", field: "weight" }, { entity })).not.toHaveProperty("unit");
  });
  it("takes a fact's unit, partial or empty alike, and none for an assumed fact", async () => {
    const rows = [{ volume: 5 }, { volume: 6 }];
    const measure = { op: "sum", field: "volume" } as const;
    expect((await aggregate(await adapterOf(rows), "lift", measure, { entity, viewer: given, maxRecords: 1 })).unit).toBe("lbs");
    expect((await aggregate(await adapterOf([]), "lift", measure, { entity, viewer: given })).unit).toBe("lbs");
    expect(await aggregate(await adapterOf(rows), "lift", measure, { entity, viewer: assumed })).not.toHaveProperty("unit");
  });
  it("shows a plain unit, and none for counts and products", async () => {
    const rows = [{ len: 2, reps: 3, weight: 10, unit: "kg" }];
    expect((await aggregate(await adapterOf(rows), "lift", { op: "sum", field: "len" }, { entity })).unit).toBe("cm");
    for (const measure of [{ op: "countDistinct", field: "len" }, { op: "count" }, { op: "sum", product: ["reps", "weight"] }, { op: "sum", product: ["reps", "len"] }] as const) {
      expect(await aggregate(await adapterOf(rows), "lift", measure, { entity })).not.toHaveProperty("unit");
    }
  });
  it("gives no number for a product over mixed units", async () => {
    const rows = [{ reps: 1, weight: 10, unit: "kg" }, { reps: 2, weight: 5, unit: "lb" }];
    expect(await aggregate(await adapterOf(rows), "lift", { op: "sum", product: ["reps", "weight"] }, { entity })).toMatchObject({ value: undefined, mixedUnits: ["kg", "lbs"] });
  });
});

describe("aggregateSeries over units", () => {
  const spec = (by: "group" | "value" = "group") => ({ groupBy: { field: "kind", type: "text" }, measure: { op: "sum", field: "weight" }, sort: { by, dir: "desc" } }) as const;
  it("names one unit when all groups agree", async () => {
    const result = await aggregateSeries(await adapterOf([{ kind: "a", weight: 1, unit: "kg" }, { kind: "b", weight: 2, unit: "kg" }]), "lift", spec(), { entity });
    expect(result.unit).toBe("kg");
    expect(result.groups.map((g) => g.unit)).toEqual(["kg", "kg"]);
  });
  it("names each group's unit when groups differ, and does not rank them", async () => {
    const rows = [{ kind: "a", weight: 1, unit: "kg" }, { kind: "b", weight: 200, unit: "lb" }];
    const result = await aggregateSeries(await adapterOf(rows), "lift", spec("value"), { entity });
    expect(result.mixedUnits).toEqual(["kg", "lbs"]);
    expect(result).not.toHaveProperty("unit");
    expect(result.groups.map((g) => [g.key, g.value, g.unit])).toEqual([["a", 1, "kg"], ["b", 200, "lbs"]]);
  });
  it("gives a mixed group no number", async () => {
    const rows = [{ kind: "a", weight: 1, unit: "kg" }, { kind: "a", weight: 2, unit: "lb" }, { kind: "b", weight: 3, unit: "kg" }];
    const result = await aggregateSeries(await adapterOf(rows), "lift", spec(), { entity });
    expect(result.groups.find((g) => g.key === "a")).toEqual({ key: "a", value: undefined, mixedUnits: ["kg", "lbs"] });
    expect(result.groups.find((g) => g.key === "b")).toMatchObject({ value: 3, unit: "kg" });
  });
  it("names no unit for the series when a group's is unknown or the read is partial", async () => {
    const rows = [{ kind: "a", weight: 1, unit: "kg" }, { kind: "b", weight: 2, unit: null }];
    const unknown = await aggregateSeries(await adapterOf(rows), "lift", spec(), { entity });
    expect(unknown).not.toHaveProperty("unit");
    expect(unknown.groups.map((g) => g.unit)).toEqual([undefined, "kg"]);
    const partial = await aggregateSeries(await adapterOf(rows), "lift", spec(), { entity, maxRecords: 1 });
    expect(partial).not.toHaveProperty("unit");
    expect(partial.groups.every((g) => g.unit === undefined)).toBe(true);
  });
});

describe("the unit a number was typed in", () => {
  it("travels with the typed state and the stored draft", () => {
    const typed = setTypedValue({ values: { weight: 1 }, errors: [], units: { weight: "kg" } }, weight, 2, undefined, undefined);
    expect(typed.units).toEqual({ weight: "kg" });
    const map = new Map<string, string>();
    const store = createDraftStore({ getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) }, { scope: "a" });
    store.save("f", undefined, { values: { weight: 2 }, units: { weight: "kg", gone: "lb" }, entityRevision: 1, savedAt: 1 });
    expect(restoreDraft(entity, store.load("f")!)?.units).toEqual({ weight: "kg" });
  });
});

describe("the state grid", () => {
  it("draws a view under each unit of a fact, and with no viewer", () => {
    const table: TableView = { kind: "table", specVersion: 10, id: "t", entity: "lift", revision: 1, dataSource: "default", columns: [{ field: "volume" }] };
    const result = viewStates(table, [document, entity, table], { now: new Date("2026-10-19T12:00:00Z") });
    expect(result.axes.find((a) => a.id === "viewer:u")?.values.map((v) => v.id)).toEqual(["kg", "lb"]);
    expect(result.states.some((s) => s.id === VIEWER_NOT_PROVIDED_STATE)).toBe(true);
    const plain = viewStates({ ...table, id: "p" }, [document, { ...entity, fields: [length] }, { ...table, id: "p", columns: [{ field: "len" }] }], { now: new Date("2026-10-19T12:00:00Z") });
    expect(plain.axes.some((a) => a.id === "viewer:u")).toBe(false);
  });
});
