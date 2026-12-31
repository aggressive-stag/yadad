import { describe, expect, test } from "vitest";
import type { DataRecord, EntityDocument, FieldValue, SortSpec } from "@yadad/core";
import { compareFieldValues, createMemoryAdapter, sortRecords } from "./memory-adapter.js";

describe("memory adapter", () => {
  test("create stores the record with its entity revision", async () => {
    const db = createMemoryAdapter();
    const record = await db.create("hello", { name: "Ada" }, { entityRevision: 3 });
    expect(record.version).not.toBe("");
    expect(record).toMatchObject({ id: "1", entityId: "hello", entityRevision: 3, values: { name: "Ada" } });
    expect(await db.findOne("hello", "1")).toEqual(record);
  });

  test("find pages and counts per entity", async () => {
    const db = createMemoryAdapter();
    for (const name of ["a", "b", "c"]) await db.create("hello", { name }, { entityRevision: 1 });
    await db.create("other", { name: "x" }, { entityRevision: 1 });
    const page = await db.find("hello", { page: { offset: 1, limit: 1 } });
    expect(page.total).toBe(3);
    expect(page.items.map((r) => r.values["name"])).toEqual(["b"]);
    expect((await db.find("hello", {})).items).toHaveLength(3);
  });

  test("update merges values and records the new revision", async () => {
    const db = createMemoryAdapter();
    const { id } = await db.create("hello", { name: "Ada", note: "x" }, { entityRevision: 1 });
    const updated = await db.update("hello", id, { name: "Grace" }, { entityRevision: 2 });
    expect(updated.values).toEqual({ name: "Grace", note: "x" });
    expect(updated.entityRevision).toBe(2);
    await expect(db.update("hello", "nope", {}, { entityRevision: 2 })).rejects.toThrow('No "hello" record');
  });

  test("delete removes the record", async () => {
    const db = createMemoryAdapter();
    const { id } = await db.create("hello", { name: "Ada" }, { entityRevision: 1 });
    await db.delete("hello", id);
    expect(await db.findOne("hello", id)).toBeNull();
  });
});

describe("sorting", () => {
  test("sorts by several keys, empty values last in both directions", async () => {
    const db = createMemoryAdapter();
    const rows: [string | null, number | null][] = [["b", 2], ["a", 10], [null, 1], ["a", 2], ["c", null]];
    for (const [name, n] of rows) await db.create("t", { name, n }, { entityRevision: 1 });
    const order = async (sort: { field: string; dir: "asc" | "desc" }[]) =>
      (await db.find("t", { sort })).items.map((r) => [r.values["name"], r.values["n"]]);
    expect(await order([{ field: "name", dir: "asc" }, { field: "n", dir: "asc" }])).toEqual([["a", 2], ["a", 10], ["b", 2], ["c", null], [null, 1]]);
    expect(await order([{ field: "n", dir: "desc" }])).toEqual([["a", 10], ["b", 2], ["a", 2], [null, 1], ["c", null]]);
  });

  test("text sorts naturally and case-insensitively; booleans false first", () => {
    expect(["item 10", "Item 9", "item 1"].sort((a, b) => compareFieldValues(a, b, "asc"))).toEqual(["item 1", "Item 9", "item 10"]);
    expect(compareFieldValues(false, true, "asc")).toBeLessThan(0);
  });
});

describe("sorting through a reference field (card 116)", () => {
  const entities: ReadonlyMap<string, EntityDocument> = new Map([
    ["routine", { kind: "entity", specVersion: 10, id: "routine", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }, { id: "order", type: "number", label: "Order" }] }],
    ["session", { kind: "entity", specVersion: 10, id: "session", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }, { id: "routine", type: "reference", label: "Routine", entity: "routine" }] }],
  ]);

  test("a via sort key orders rows by the referenced record's field", async () => {
    const db = createMemoryAdapter({ entities });
    const alpha = await db.create("routine", { name: "Alpha", order: 2 }, { entityRevision: 1 });
    const beta = await db.create("routine", { name: "Beta", order: 1 }, { entityRevision: 1 });
    await db.create("session", { name: "s1", routine: beta.id }, { entityRevision: 1 });
    await db.create("session", { name: "s2", routine: alpha.id }, { entityRevision: 1 });
    const names = (await db.find("session", { sort: [{ field: "name", via: "routine", dir: "asc" }] })).items.map((r) => r.values["name"]);
    // s1 points at Beta, s2 at Alpha: Alpha sorts first.
    expect(names).toEqual(["s2", "s1"]);
  });

  test("a row whose reference is empty or dangling sorts last in both directions", async () => {
    const db = createMemoryAdapter({ entities });
    const alpha = await db.create("routine", { name: "Alpha" }, { entityRevision: 1 });
    await db.create("session", { name: "s1", routine: alpha.id }, { entityRevision: 1 });
    await db.create("session", { name: "s2" }, { entityRevision: 1 });
    await db.create("session", { name: "s3", routine: "999" }, { entityRevision: 1 });
    const names = async (dir: "asc" | "desc") =>
      (await db.find("session", { sort: [{ field: "name", via: "routine", dir }] })).items.map((r) => r.values["name"]);
    expect(await names("asc")).toEqual(["s1", "s2", "s3"]);
    expect(await names("desc")).toEqual(["s1", "s2", "s3"]);
  });

  test("a via key beside a plain key sorts by the plain key first", async () => {
    const db = createMemoryAdapter({ entities });
    const alpha = await db.create("routine", { name: "Alpha" }, { entityRevision: 1 });
    const beta = await db.create("routine", { name: "Beta" }, { entityRevision: 1 });
    await db.create("session", { name: "b", routine: alpha.id }, { entityRevision: 1 });
    await db.create("session", { name: "a", routine: beta.id }, { entityRevision: 1 });
    await db.create("session", { name: "a", routine: alpha.id }, { entityRevision: 1 });
    const names = (await db.find("session", { sort: [{ field: "name", dir: "asc" }, { field: "name", via: "routine", dir: "asc" }] })).items.map((r) => [r.values["name"], r.values["routine"]]);
    expect(names).toEqual([
      ["a", alpha.id],
      ["a", beta.id],
      ["b", alpha.id],
    ]);
  });

  test("without the entity documents a via key reads empty and keeps creation order", async () => {
    const db = createMemoryAdapter();
    await db.create("session", { name: "s1", routine: "2" }, { entityRevision: 1 });
    await db.create("session", { name: "s2", routine: "1" }, { entityRevision: 1 });
    const names = (await db.find("session", { sort: [{ field: "name", via: "routine", dir: "asc" }] })).items.map((r) => r.values["name"]);
    expect(names).toEqual(["s1", "s2"]);
  });

  test("sortRecords resolves each via key once per record, not once per comparison", () => {
    const records: DataRecord[] = [
      { id: "1", entityId: "session", entityRevision: 1, version: "1", values: { name: "s1", routine: "b" } },
      { id: "2", entityId: "session", entityRevision: 1, version: "2", values: { name: "s2", routine: "a" } },
      { id: "3", entityId: "session", entityRevision: 1, version: "3", values: { name: "s3", routine: "c" } },
    ];
    const target: Record<string, Record<string, FieldValue>> = {
      a: { name: "Alpha" },
      b: { name: "Beta" },
      c: { name: "Gamma" },
    };
    let calls = 0;
    const resolve = (key: SortSpec, record: DataRecord): FieldValue | undefined => {
      calls += 1;
      return target[String(record.values["routine"])]?.[key.field];
    };
    const sorted = sortRecords(records, [{ field: "name", via: "routine", dir: "asc" }], resolve);
    expect(sorted.map((r) => r.id)).toEqual(["2", "1", "3"]);
    expect(calls).toBe(records.length);
  });
});

describe("filters that read the viewer", () => {
  test.each([
    ["viewerIn", { op: "viewerIn", fact: "role", values: ["editor"] }],
    ["fieldEqFact", { op: "fieldEqFact", field: "owner", fact: "me" }],
    ["fieldEqFact under and", { op: "and", conditions: [{ op: "empty", field: "owner" }, { op: "fieldEqFact", field: "owner", fact: "me" }] }],
  ] as const)("a query whose filter is a %s leaf is refused, as the server scopes records itself", async (_name, filter) => {
    const db = createMemoryAdapter();
    await expect(db.find("hello", { filter })).rejects.toThrow("A filter cannot depend on the viewer.");
  });
});

describe("a filter on the record's own id", () => {
  test("eq on the reserved id selects that one record, and an id matching none leaves the page empty", async () => {
    const db = createMemoryAdapter();
    const ada = await db.create("hello", { name: "Ada" }, { entityRevision: 1 });
    await db.create("hello", { name: "Grace" }, { entityRevision: 1 });
    const one = await db.find("hello", { filter: { op: "eq", field: "id", value: ada.id } });
    expect(one.items.map((r) => r.id)).toEqual([ada.id]);
    const none = await db.find("hello", { filter: { op: "eq", field: "id", value: "no-such-record" } });
    expect(none.items).toEqual([]);
    expect(none.total).toBe(0);
  });

  test("neq and in read the record's id too, and a real id field wins over the reserved one", async () => {
    const db = createMemoryAdapter({ fields: { hello: ["id", "name"] } });
    const a = await db.create("hello", { id: "real-a", name: "Ada" }, { entityRevision: 1 });
    await db.create("hello", { id: "real-b", name: "Grace" }, { entityRevision: 1 });
    // The entity declares an "id" field, so the filter compares that field, not the record's own id.
    const byField = await db.find("hello", { filter: { op: "eq", field: "id", value: "real-a" } });
    expect(byField.items.map((r) => r.id)).toEqual([a.id]);
    const notField = await db.find("hello", { filter: { op: "neq", field: "id", value: "real-a" } });
    expect(notField.items).toHaveLength(1);
    const inField = await db.find("hello", { filter: { op: "in", field: "id", values: ["real-b", "ghost"] } });
    expect(inField.items).toHaveLength(1);
  });
});
