import type { BatchOperations, DataRecord, EntityDocument, FieldValue } from "@yadad/core";
import { RecordConflictError } from "@yadad/core";
import { describe, expect, test } from "vitest";
import { createHttpAdapter } from "./http-adapter.js";
import type { FetchLike } from "./http-adapter.js";
import { createMemoryAdapter } from "./memory-adapter.js";
import { planRowMove, submitMove } from "./reorder.js";

const step: EntityDocument = {
  kind: "entity", specVersion: 9, id: "step", revision: 2,
  fields: [{ id: "title", type: "text", label: "Step" }, { id: "ord", type: "number", label: "Order" }],
};

const row = (id: string, ord: FieldValue | undefined, can?: DataRecord["can"]): DataRecord => ({
  id, entityId: "step", entityRevision: 2, version: `v-${id}`, values: { title: id, ...(ord === undefined ? {} : { ord }) }, ...(can === undefined ? {} : { can }),
});

const plan = (rows: readonly DataRecord[], id: string, direction: "up" | "down") => {
  const move = planRowMove(rows, "ord", id, direction);
  return move === undefined ? undefined : { position: move.position, updates: move.updates.map((u) => [u.record.id, u.values["ord"] ?? "as is"]) };
};

describe("planRowMove (RFC 0013 item 6)", () => {
  test("distinct positions are exchanged, gaps and all", () => {
    const rows = [row("a", 2), row("b", 5), row("c", 9)];
    expect(plan(rows, "b", "up")).toEqual({ position: 1, updates: [["b", 2], ["a", 5]] });
    expect(plan(rows, "b", "down")).toEqual({ position: 3, updates: [["b", 9], ["c", 5]] });
  });

  test("the first cannot move up, the last cannot move down, and an unknown row not at all", () => {
    const rows = [row("a", 1), row("b", 2)];
    expect(plan(rows, "a", "up")).toBeUndefined();
    expect(plan(rows, "b", "down")).toBeUndefined();
    expect(plan(rows, "x", "up")).toBeUndefined();
  });

  test("missing positions number the whole list from 1, sending only what changes", () => {
    const rows = [row("a", undefined), row("b", null), row("c", undefined)];
    expect(plan(rows, "c", "up")).toEqual({ position: 2, updates: [["c", 2], ["b", 3], ["a", 1]] });
  });

  test("equal positions number the list from 1; the two rows of the move are always checked", () => {
    const rows = [row("a", 1), row("b", 1), row("c", 3)];
    // b already holds 1, its new position: it is sent with nothing to change, so its version is still judged.
    expect(plan(rows, "b", "up")).toEqual({ position: 1, updates: [["b", "as is"], ["a", 2]] });
    expect(plan(rows, "a", "down")).toEqual({ position: 2, updates: [["a", 2], ["b", "as is"]] });
  });

  test("a passed row that may not be written and keeps its value is left out", () => {
    const rows = [row("a", 1), row("b", 1, { update: false })];
    expect(plan(rows, "a", "down")).toEqual({ position: 2, updates: [["a", 2]] }); // b keeps 1
  });
});

describe("submitMove", () => {
  const seeded = async () => {
    const db = createMemoryAdapter();
    const a = await db.create("step", { title: "a", ord: 1 }, { entityRevision: 2 });
    const b = await db.create("step", { title: "b", ord: 2 }, { entityRevision: 2 });
    return { db, a, b, move: planRowMove([a, b], "ord", b.id, "up")! };
  };

  test("writes both rows in one batch and answers them", async () => {
    const { db, a, b, move } = await seeded();
    const result = await submitMove(step, move, db);
    expect(result.ok && result.records.map((r) => [r.id, r.values["ord"]])).toEqual([[b.id, 1], [a.id, 2]]);
  });

  test("a conflict writes nothing and says which kind of failure it was", async () => {
    const { db, a, b, move } = await seeded();
    await db.update("step", a.id, { title: "other" }, { entityRevision: 2, baseVersion: a.version });
    const result = await submitMove(step, move, db);
    expect(result.ok || result.errors[0]?.code).toBe("conflict");
    expect((await db.findOne("step", b.id))?.values["ord"]).toBe(2);
  });

  test.each([
    ["leaves updated out", { created: [], deleted: [] }],
    ["answers an empty updated", { created: [], deleted: [], updated: [] }],
    ["answers one of the two", { created: [], deleted: [], updated: [row("1", 1)] }],
    ["answers one twice", { created: [], deleted: [], updated: [row("2", 1), row("2", 1)] }],
    ["answers no body", undefined],
  ])("a backend that %s is not taken as success", async (_what, answer) => {
    const { db, move } = await seeded();
    const result = await submitMove(step, move, { ...db, batch: () => Promise.resolve(answer as never) });
    expect(result).toMatchObject({ ok: false, unsupported: true });
  });

  test("a thrown conflict is a failure, not unsupported", async () => {
    const { db, move } = await seeded();
    const result = await submitMove(step, move, { ...db, batch: () => Promise.reject(new RecordConflictError("changed", null)) });
    expect(result).not.toHaveProperty("unsupported");
  });
});

describe("http adapter: a server that cannot update in a batch", () => {
  const errors = (path: string, code: string) => ({ errors: [{ path, code, message: "No.", hint: "No." }] });
  const send = async (status: number, body: unknown, ops: BatchOperations) => {
    const fetch: FetchLike = async () => ({ status, json: async () => body });
    return createHttpAdapter({ baseUrl: "/api", fetch }).batch("step", ops, { entityRevision: 2 }).catch((e: unknown) => e as Error);
  };
  const update: BatchOperations = { update: [{ id: "1", values: { ord: 2 }, baseVersion: "v" }] };

  test("a 404 with no item path, a 405 and a 501 say the server cannot, not that a record is gone", async () => {
    for (const status of [404, 405, 501]) {
      const error = (await send(status, errors("", "not-found"), update)) as Error;
      expect(error.name).toBe("Error");
      expect(error.message).toContain(`cannot update several records in one step (it answered ${status})`);
    }
  });

  test("a 404 for one item stays a not-found, and a batch without updates is read as before", async () => {
    expect(((await send(404, errors("/update/0/id", "not-found"), update)) as Error).name).toBe("RecordNotFoundError");
    expect(((await send(404, errors("", "not-found"), { create: [{}] })) as Error).name).toBe("RecordNotFoundError");
  });
});
