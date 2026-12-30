import type { DataRecord, EntityDocument } from "@yadad/core";
import { RecordConflictError, RecordValidationError } from "@yadad/core";
import { describe, expect, test } from "vitest";
import { createHttpAdapter } from "./http-adapter.js";
import type { FetchLike } from "./http-adapter.js";
import { submitForm } from "./form.js";

// Card 110s, gap 1: a 409 for a value that must be unique has no `current` and answers at
// /values/<field> (docs/records-protocol.md, "Values that must be unique"). The client shows
// the server's message on the field, as a 400 is shown. A real version conflict — a 409 that
// carries the `current` record — stays a conflict, even when a taken name is also reported.

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 0,
  id: "exercise",
  revision: 1,
  fields: [{ id: "name", type: "text", label: "Name", required: true }],
};

const TAKEN = "An exercise named Bench already exists.";

const serving = (status: number, body: unknown): ReturnType<typeof createHttpAdapter> =>
  createHttpAdapter({ baseUrl: "/api", fetch: (async () => ({ status, json: async () => body })) as FetchLike });

describe("a 409 for a value that must be unique", () => {
  test("with no current is a validation error at the value, not a conflict", async () => {
    const body = { errors: [{ path: "/values/name", code: "conflict", message: TAKEN, hint: "Pick another name." }] };
    const error = await serving(409, body)
      .create("exercise", { name: "Bench" }, { entityRevision: 1 })
      .then(() => undefined, (e: unknown) => e);
    expect(error).toBeInstanceOf(RecordValidationError);
    expect((error as RecordValidationError).issues).toMatchObject([
      { path: "/values/name", message: TAKEN, hint: "Pick another name." },
    ]);
  });

  test("the form shows the server's message on the field, as a 400 is shown", async () => {
    const body = { errors: [{ path: "/values/name", code: "conflict", message: TAKEN, hint: "Pick another name." }] };
    const result = await submitForm(entity, { name: "Bench" }, serving(409, body));
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.errors).toEqual([{ path: "/name", code: "conflict", message: TAKEN, hint: "Pick another name." }]);
  });

  test("a 409 that carries a changed record is still a conflict, even with a taken name", async () => {
    const current: DataRecord = { id: "r1", entityId: "exercise", entityRevision: 1, version: "v2", values: { name: "Bench" } };
    const body = {
      errors: [{ path: "/values/name", code: "conflict", message: TAKEN, hint: "Pick another name." }],
      current,
    };
    const error = await serving(409, body)
      .update("exercise", "r1", { name: "Bench" }, { entityRevision: 1, baseVersion: "v1" })
      .then(() => undefined, (e: unknown) => e);
    expect(error).toBeInstanceOf(RecordConflictError);
    expect((error as RecordConflictError).current).toMatchObject({ id: "r1" });
  });
});