import type { DataAdapter, EntityDocument, RecordValues, ReferenceField } from "@yadad/core";
import { afterEach, describe, expect, test, vi } from "vitest";
import { aggregate, aggregateSeries } from "./aggregate.js";
import { submitEdit } from "./form.js";
import { createHttpAdapter } from "./http-adapter.js";
import type { FetchLike } from "./http-adapter.js";
import { createMemoryAdapter } from "./memory-adapter.js";
import { REFERENCE_RESOLVE_LIMIT, resolveReferences } from "./reference.js";

// What a screen shows when there is more than one page of data, a server that does not count, or an
// answer that is not the protocol's. Each case here once showed wrong data without saying so.

const meta = { entityRevision: 1 };
async function filled(rows: readonly RecordValues[], paging?: "cursor"): Promise<DataAdapter> {
  const db = createMemoryAdapter(paging ? { paging } : {});
  for (const values of rows) await db.create("set", values, meta);
  return db;
}
const day = (n: number): string => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);

describe("measures over a server that does not count", () => {
  const ones = Array.from({ length: 1200 }, () => ({ n: 1, g: "a" }));

  test("follow every page", async () => {
    const db = await filled(ones, "cursor");
    expect(await aggregate(db, "set", { op: "sum", field: "n" })).toEqual({ value: 1200, partial: false, read: 1200, total: 1200 });
    const series = await aggregateSeries(db, "set", { groupBy: { field: "g", type: "text" }, measure: { op: "sum", field: "n" } });
    expect(series.groups).toEqual([{ key: "a", value: 1200 }]);
  });

  test("say so when the ceiling cuts them", async () => {
    const db = await filled(ones, "cursor");
    expect(await aggregate(db, "set", { op: "sum", field: "n" }, { maxRecords: 1000 })).toEqual({ value: 1000, partial: true, read: 1000, total: 1000 });
  });
});

describe("a date series longer than its cap", () => {
  test("ends at the newest bucket", async () => {
    const db = await filled(Array.from({ length: 300 }, (_, i) => ({ day: day(i) })));
    const daily = await aggregateSeries(db, "set", { groupBy: { field: "day", type: "date" }, measure: { op: "count" }, limit: 200 });
    expect(daily.groups).toHaveLength(200);
    expect(daily.groups.at(-1)?.key).toBe(day(299));
  });

  test("keeps the newest N when it is shown newest first, too", async () => {
    const db = await filled(Array.from({ length: 10 }, (_, i) => ({ day: day(i) })));
    const newestFirst = await aggregateSeries(db, "set", { groupBy: { field: "day", type: "date" }, measure: { op: "count" }, sort: { by: "group", dir: "desc" }, limit: 3 });
    expect(newestFirst.groups.map((g) => g.key)).toEqual([day(9), day(8), day(7)]);
  });
});

describe("reference lookups", () => {
  const person: EntityDocument = { kind: "entity", specVersion: 8, id: "person", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }, { id: "tint", type: "text", label: "Tint" }] };
  const field: ReferenceField = { id: "who", type: "reference", label: "Who", entity: "person", colorFrom: "tint" };

  test("read each record once for its label and colour, and tell gone from not looked up", async () => {
    const findOne = vi.fn(async (_entity: string, id: string) => (id === "gone" ? null : { id, entityId: "person", entityRevision: 1, version: "1", values: { name: `P${id}`, tint: "#112233" } }));
    const db = { ...createMemoryAdapter(), findOne } as DataAdapter;
    const ids = ["gone", ...Array.from({ length: REFERENCE_RESOLVE_LIMIT }, (_, i) => String(i))];
    const found = await resolveReferences(db, person, field, ids);
    expect(findOne).toHaveBeenCalledTimes(REFERENCE_RESOLVE_LIMIT);
    expect(found.get("0")).toEqual({ label: "P0", color: "#112233" });
    expect(found.get("gone")).toBeNull();
    expect(found.has(String(REFERENCE_RESOLVE_LIMIT - 1))).toBe(false); // past the limit: absent, not null
  });
});

describe("answers the protocol does not promise", () => {
  const answering = (status: number, body: () => unknown) => {
    const fetch: FetchLike = async () => ({ status, json: async () => body() });
    return createHttpAdapter({ baseUrl: "/api/records", fetch });
  };
  const html = (): never => { throw new SyntaxError("Unexpected token <"); };
  afterEach(() => vi.restoreAllMocks());

  test("a web page instead of JSON is an error, not a crash", async () => {
    const db = answering(200, html);
    await expect(db.find("task", {})).rejects.toThrow("not a list of records");
    await expect(db.findOne("task", "1")).rejects.toThrow("not a record");
    await expect(db.create("task", {}, meta)).rejects.toThrow("not a record");
    await expect(db.update("task", "1", { a: 1 }, { ...meta, baseVersion: "1" })).rejects.toThrow("not a record");
  });

  test("the server's own words are shown for any status", async () => {
    const said = { errors: [{ path: "/values/name", code: "invalid-value", message: "Database is down", hint: "Wait." }] };
    await expect(answering(500, () => said).find("task", {})).rejects.toThrow("Database is down");
    await expect(answering(503, html).find("task", {})).rejects.toThrow("status 503");
    await expect(answering(422, () => said).create("task", {}, meta)).rejects.toMatchObject({ issues: [{ message: "Database is down" }] });
  });

  test("a 404 list is empty, with one warning about the address", async () => {
    const warn = vi.spyOn((globalThis as unknown as { console: { warn(...args: unknown[]): void } }).console, "warn").mockImplementation(() => undefined);
    const db = answering(404, html);
    expect(await db.find("task", {})).toEqual({ items: [], total: 0 });
    await db.find("task", {});
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("/api/records/task");
  });
});

test("an untouched tags value is not a change", async () => {
  const note: EntityDocument = { kind: "entity", specVersion: 8, id: "note", revision: 1, fields: [{ id: "tags", type: "tags", label: "Tags" }] };
  const update = vi.fn();
  const db = { ...createMemoryAdapter(), update } as unknown as DataAdapter;
  const record = { id: "1", entityId: "note", entityRevision: 1, version: "1", values: { tags: ["a", "b"] } };
  expect(await submitEdit(note, record, { tags: ["a", "b"] }, db)).toEqual({ ok: true, record });
  expect(update).not.toHaveBeenCalled();
});
