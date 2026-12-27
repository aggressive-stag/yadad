import { AdapterError, NetworkError, RecordConflictError } from "@yadad/core";
import { describe, expect, test } from "vitest";
import { createHttpAdapter } from "./http-adapter.js";
import type { FetchLike } from "./http-adapter.js";

// RFC 0013 item 13: a request that got no answer is a `network` error; a server's answer never is.

const MESSAGE = "Can't reach the server. Check your connection and try again.";
const meta = { entityRevision: 1, baseVersion: "1" };
const adapter = (fetch: FetchLike) => createHttpAdapter({ baseUrl: "/api", fetch });
const rejects = (error: unknown): FetchLike => () => Promise.reject(error);
const named = (name: string): Error => Object.assign(new Error(name), { name });

const calls = (a: ReturnType<typeof createHttpAdapter>): Record<string, () => Promise<unknown>> => ({
  find: () => a.find("t", {}),
  findOne: () => a.findOne("t", "1"),
  create: () => a.create("t", {}, meta),
  update: () => a.update("t", "1", {}, meta),
  delete: () => a.delete("t", "1", meta),
  batch: () => a.batch("t", { create: [{}] }, meta),
  act: () => a.act!("t", "1", "go", { meta }),
});

describe("no answer", () => {
  test.each([
    ["offline or a name that does not resolve", new TypeError("Failed to fetch")],
    ["a timeout", named("TimeoutError")],
    ["a lost connection", named("NetworkError")],
  ])("%s is a NetworkError from every verb", async (_what, cause) => {
    for (const [verb, call] of Object.entries(calls(adapter(rejects(cause))))) {
      const error = await call().then(() => undefined, (e: unknown) => e);
      expect(error, verb).toBeInstanceOf(NetworkError);
      expect(error, verb).toBeInstanceOf(AdapterError);
      expect(error, verb).toMatchObject({ code: "network", message: MESSAGE, cause });
    }
  });

  test("an aborted request is left as it is", async () => {
    const cause = named("AbortError");
    await expect(adapter(rejects(cause)).find("t", {})).rejects.toBe(cause);
  });

  test("an error a host's fetch wrapper throws itself is left as it is", async () => {
    for (const cause of [new Error("session refresh failed"), new RecordConflictError("no", null)]) {
      await expect(adapter(rejects(cause)).find("t", {})).rejects.toBe(cause);
    }
  });

  test("a connection lost while the body is read is a NetworkError, not a strange answer", async () => {
    const cut: FetchLike = async () => ({ status: 200, json: () => Promise.reject(new TypeError("network error")) });
    for (const call of Object.values(calls(adapter(cut)))) await expect(call()).rejects.toBeInstanceOf(NetworkError);
  });
});

describe("an answer is not a network error", () => {
  test("a status stays what it was, readable body or not", async () => {
    const answered = (status: number): FetchLike => async () => ({ status, json: () => Promise.reject(new TypeError("cut")) });
    await expect(adapter(answered(503)).find("t", {})).rejects.toThrow("The server responded with status 503.");
    await expect(adapter(answered(403)).find("t", {})).rejects.toMatchObject({ code: "forbidden" });
  });
  test("a page of HTML is still reported as not the expected answer", async () => {
    const html: FetchLike = async () => ({ status: 200, json: () => Promise.reject(new SyntaxError("<")) });
    await expect(adapter(html).find("t", {})).rejects.toThrow("not a list of records");
  });
});
