import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { conformanceChecks, failedChecks, formatConformance, runConformance, type ConformanceOptions, type ConformanceResult } from "./protocol.js";
import { Http } from "./protocol/http.js";
import { startFake, type Fake, type FakeOptions } from "./protocol/fake-server.fixture.js";
import { item, owner } from "./protocol/fixture-entities.fixture.js";

const credential = { header: "x-test-auth", value: "session=abc123def456; csrf=zzzzzz999999" };
const parent = { entity: "owner", field: "owner", values: { name: "Pat" } } as const;

async function against(faults: readonly string[], more: Partial<ConformanceOptions> = {}, fake: Partial<FakeOptions> = {}): Promise<{ results: ConformanceResult[]; fake: Fake }> {
  const f = await startFake({ entities: [item, owner], faults, credential, preload: [{ entity: "owner", values: { name: "Zed" } }], ...fake });
  try {
    return { results: await runConformance({ baseUrl: f.baseUrl, entity: item, credential, parent, ...more }), fake: f };
  } finally {
    await f.close();
  }
}
const by = (results: readonly ConformanceResult[], name: string): ConformanceResult => results.find((r) => r.name === name)!;
const preItem = { entity: "item", values: { title: "mine", kind: "open", owner: "r1" } } as const;

describe("starting", () => {
  it("refuses an account that already holds records, and writes nothing", async () => {
    const f = await startFake({ entities: [item, owner], credential, preload: [{ entity: "owner", values: { name: "Zed" } }, preItem] });
    try {
      await expect(runConformance({ baseUrl: f.baseUrl, entity: item, credential, parent })).rejects.toThrow(/already holds 1 item record/);
      expect(f.requests.filter((r) => !r.startsWith("GET"))).toEqual([]);
      expect(f.rows("item")).toHaveLength(1);
    } finally {
      await f.close();
    }
  });

  it("runs on request in an account that holds records, and leaves them alone", async () => {
    const { results, fake } = await against([], { allowExistingRecords: true }, { preload: [{ entity: "owner", values: { name: "Zed" } }, preItem] });
    expect(failedChecks(results)).toEqual([]);
    expect(fake.rows("item").map((r) => r.values["title"])).toEqual(["mine"]);
  });

  it("names a wrong credential without printing it", async () => {
    const f = await startFake({ entities: [item, owner], credential });
    try {
      const err = await runConformance({ baseUrl: f.baseUrl, entity: item, parent, credential: { header: credential.header, value: "wrong-secret-value-1" } }).catch((e: Error) => e);
      expect((err as Error).message).toMatch(/refused the credential \(401\)/);
      expect(String((err as Error).message)).not.toContain("wrong-secret-value-1");
    } finally {
      await f.close();
    }
  });

  it("does not leak the credential from an unreachable server or a server that echoes it", async () => {
    const err = await runConformance({ baseUrl: "http://127.0.0.1:1/api/records", entity: item, credential }).catch((e: Error) => e);
    expect((err as Error).message).not.toContain("abc123def456");
    const { results, fake } = await against(["echo-credential"]);
    expect(fake.sent.some((s) => s.includes("abc123def456"))).toBe(true); // the server did put it in a body
    expect(JSON.stringify(results)).not.toMatch(/abc123def456|zzzzzz999999/);
  });

  it("scrubs every part of a cookie-shaped credential", () => {
    const http = new Http("http://x", credential, 1000);
    expect(http.scrub("a session=abc123def456; csrf=zzzzzz999999 b abc123def456")).toBe("a [credential] b [credential]");
  });
});

describe("what a run reports", () => {
  it("lists a known deviation as such, and does not fail the run", async () => {
    const name = "sort: text order reads digits as numbers";
    const { results } = await against(["sort-no-numeric"], { knownDeviations: [{ check: name, reason: "the database orders text by code unit" }] });
    expect(by(results, name)).toMatchObject({ status: "deviation", ok: false });
    expect(by(results, name).detail).toContain("the database orders text by code unit");
    expect(failedChecks(results)).toEqual([]);
  });

  it("fails the run when a listed deviation starts to pass", async () => {
    const name = "sort: text order reads digits as numbers";
    const { results } = await against([], { knownDeviations: [{ check: name, reason: "the database orders text by code unit" }] });
    expect(by(results, name)).toMatchObject({ status: "failed", ok: false });
    expect(by(results, name).detail).toMatch(/now passes; remove it/);
    expect(failedChecks(results)).toHaveLength(1);
  });

  it("rejects a listed deviation that names no check", async () => {
    const f = await startFake({ entities: [item, owner], credential });
    try {
      await expect(runConformance({ baseUrl: f.baseUrl, entity: item, credential, parent, knownDeviations: [{ check: "no such check", reason: "typo" }] })).rejects.toThrow(/not a check of this run/);
    } finally {
      await f.close();
    }
  });

  it("reports what the backend does not offer as skipped, with the reason, and never as passed", async () => {
    const { results } = await against([], { offers: { batch: false }, refusals: undefined as never }, { batch: false });
    const batch = results.filter((r) => r.name.startsWith("batch:"));
    expect(batch.length).toBeGreaterThan(5);
    for (const r of batch) expect(r).toMatchObject({ status: "skipped", ok: false, detail: expect.stringContaining("_batch") as string });
    expect(by(results, "can: a refused update is a 403 and changes nothing")).toMatchObject({ status: "skipped", ok: false });
    expect(failedChecks(results)).toEqual([]);
  });

  it("skips the sign-in check when no credential is given", async () => {
    const f = await startFake({ entities: [item, owner], preload: [{ entity: "owner", values: { name: "Zed" } }] });
    try {
      const results = await runConformance({ baseUrl: f.baseUrl, entity: item, parent });
      expect(by(results, "auth: a request without the credential is a 401")).toMatchObject({ status: "skipped", ok: false });
      expect(failedChecks(results)).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it("formats one line per check and a count", () => {
    const text = formatConformance([{ name: "a", ok: true, status: "passed", detail: "" }, { name: "b", ok: false, status: "failed", detail: "why" }]);
    expect(text).toBe("PASS a\nFAIL b  <- why\n\n1 passed, 1 failed, 0 skipped, 0 known deviations");
  });
});

describe("cleanup", () => {
  it("removes what it made when a check throws", async () => {
    const { results, fake } = await against(["socket-hangup"]);
    expect(by(results, "get: an unknown entity is a 404 not-found")).toMatchObject({ status: "failed" });
    expect(by(results, "get: an unknown entity is a 404 not-found").detail).toMatch(/^threw: /);
    expect(by(results, "cleanup: everything the suite made is removed").status).toBe("passed");
    expect(fake.rows("item")).toEqual([]);
  });

  it("removes the records an action made, and nothing else", async () => {
    const { results, fake } = await against([]);
    expect(by(results, "action copy: runs with valid input and answers the record or 204").status).toBe("passed");
    expect(fake.rows("item")).toEqual([]);
    expect(fake.rows("owner").map((r) => r.values["name"])).toEqual(["Zed"]);
  });

  it("fails when a record could not be removed", async () => {
    const { results } = await against(["delete-is-noop"]);
    expect(by(results, "cleanup: everything the suite made is removed").detail).toMatch(/still listed/);
  });
});

describe("cursor paging", () => {
  const cursor = { offers: { cursor: true } };
  it("passes on a server that pages by cursor and does not count", async () => {
    const { results } = await against([], cursor, { cursor: true });
    expect(failedChecks(results)).toEqual([]);
    expect(by(results, "cursor: pages follow next and cover every record once").status).toBe("passed");
    expect(by(results, "paging: limit=0 returns no items and the total")).toBeUndefined();
    expect(by(results, "filter: total counts only the matching records")).toMatchObject({ status: "skipped" });
  }, 60_000);

  it.each([
    ["cursor: pages follow next and cover every record once", "cursor-skips"],
    ["cursor: equal sort keys neither repeat nor skip a record", "ties-unstable"],
    ["cursor: a filtered, sorted walk follows the filter and the sort", "cursor-ignores-filter"],
    ["cursor: a page that holds everything has no next", "cursor-last-next"],
    ["cursor: a cursor with an offset is a 400", "cursor-offset-ok"],
  ])("%s fails against %s", async (check, fault) => {
    const { results } = await against([fault], cursor, { cursor: true });
    expect(by(results, check).status, by(results, check).detail).toBe("failed");
  }, 60_000);
});

describe("dates near today", () => {
  const at = (iso: string) => {
    let t = new Date(iso).getTime();
    return { now: () => new Date(t), sleep: async (ms: number) => void (t += ms), slept: () => t };
  };

  it("seeds the days around the server's today", async () => {
    const clock = at("2031-05-10T12:00:00Z");
    const { results, fake } = await against([], { today: { zone: "UTC" }, clock });
    expect(failedChecks(results)).toEqual([]);
    const sent = fake.sent.join("");
    for (const d of ["2031-05-09", "2031-05-10", "2031-05-11"]) expect(sent).toContain(d);
    expect(sent).not.toContain('"due":"2031-03-01"');
  });

  it("waits out a midnight in the zone before it writes a date", async () => {
    const clock = at("2031-05-10T23:59:30Z");
    const { fake } = await against([], { today: { zone: "UTC" }, clock });
    expect(clock.slept()).toBeGreaterThan(new Date("2031-05-11T00:01:00Z").getTime());
    expect(fake.sent.join("")).toContain("2031-05-11");
    expect(fake.sent.join("")).not.toContain("2031-05-09");
  });

  it("gives an action's required date input a day near today", async () => {
    const dated = { ...item, actions: [{ id: "annotate", label: "Annotate", input: [{ id: "on", type: "date" as const, label: "On", required: true }] }] };
    const f = await startFake({ entities: [dated, owner], credential, preload: [{ entity: "owner", values: { name: "Zed" } }] });
    try {
      await runConformance({ baseUrl: f.baseUrl, entity: dated, credential, parent, today: { zone: "UTC" }, clock: at("2031-05-10T12:00:00Z") });
      expect(f.received.filter((b) => b.includes('"on":"2031-05-10"')).length).toBeGreaterThan(0);
      expect(f.received.join("")).not.toContain('"on":"2031-03-01"');
    } finally {
      await f.close();
    }
  });

  it("uses the zone's day, not the machine's", async () => {
    const clock = at("2031-05-10T22:30:00Z"); // already the 11th in Auckland
    const { fake } = await against([], { today: { zone: "Pacific/Auckland" }, clock });
    expect(fake.sent.join("")).toContain("2031-05-11");
  });
});

describe("the subpath", () => {
  const src = resolve(import.meta.dirname);
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : [join(dir, d.name)]));

  it("imports nothing that needs React or a DOM, however deep", () => {
    const seen = new Set<string>();
    const bare = new Set<string>();
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)) {
        const spec = m[1]!;
        if (spec.startsWith(".")) walk(resolve(dirname(file), spec.replace(/\.js$/, ".ts")));
        else bare.add(spec);
      }
    };
    walk(join(src, "protocol.ts"));
    expect([...bare].sort()).toEqual(["@yadad/core", "@yadad/runtime", "vitest"]);
    expect([...seen].filter((f) => f.endsWith(".fixture.ts"))).toEqual([]);
    expect(files(join(src, "protocol")).length).toBeGreaterThan(3);
  });

  it("adds no dependency and publishes no fixture", () => {
    const pkg = JSON.parse(readFileSync(join(src, "..", "package.json"), "utf8")) as { dependencies: Record<string, string>; exports: Record<string, unknown>; files: string[] };
    expect(Object.keys(pkg.dependencies).sort()).toEqual(["@testing-library/dom", "@testing-library/react", "@yadad/core", "@yadad/runtime", "axe-core"]);
    expect(Object.keys(pkg.exports)).toContain("./protocol");
    expect(pkg.files).toContain("!**/*.fixture.*");
  });

  it("lists the checks without a server", () => {
    const list = conformanceChecks({ baseUrl: "http://x", entity: item, parent });
    expect(list.length).toBeGreaterThan(120);
    expect(list.find((c) => c.name.startsWith("auth:"))?.skip).toMatch(/no credential/);
  });
});

describe("update in _batch (RFC 0013 item 6)", () => {
  const updatesOnly = { offers: { batch: { create: false, delete: false } } };
  const refuses = { batchRefuses: ["create", "delete"] as const };
  const createRefused = "batch: a create the backend does not take there is a 403 at /create/0 and writes nothing";
  const deleteRefused = "batch: a delete the backend does not take there is a 403 at /delete/0 and writes nothing";
  const updates = "batch: update answers 200 with exactly the updated records, changed and under new versions";

  it("passes a backend that only updates in a batch, and checks that it refuses the rest", async () => {
    const { results } = await against([], updatesOnly, refuses);
    expect(failedChecks(results)).toEqual([]);
    for (const name of [createRefused, deleteRefused, updates, "batch: a 400 on an update writes nothing"]) expect(by(results, name), name).toMatchObject({ status: "passed" });
    expect(by(results, "batch: create answers 200 with created records and an empty deleted list")).toMatchObject({ status: "skipped", detail: expect.stringContaining("offers.batch.create is false") as string });
    expect(by(results, "batch: a failing create leaves the updates unwritten")).toMatchObject({ status: "skipped" });
  }, 60_000);

  it.each([
    [createRefused, "batch-refused-create-ok"],
    [deleteRefused, "batch-refused-delete-ok"],
  ])("%s fails against %s", async (check, fault) => {
    const { results } = await against([fault], updatesOnly, refuses);
    expect(by(results, check).status, by(results, check).detail).toBe("failed");
  }, 60_000);

  it("skips the update checks of a backend that does not offer update", async () => {
    const { results } = await against([], { offers: { batch: { update: false } } }, { batchRefuses: ["update"] });
    expect(failedChecks(results)).toEqual([]);
    expect(by(results, updates)).toMatchObject({ status: "skipped", detail: expect.stringContaining("offers.batch.update is false") as string });
  }, 60_000);

  it("compares every baseVersion with the records as they were before the batch", async () => {
    // A list stored together has one version, so a server that judges the second item after writing the first refuses it.
    const only = (results: readonly ConformanceResult[]) => by(results, updates);
    expect(only((await against([], {}, { listVersion: true })).results)).toMatchObject({ status: "passed" });
    expect(only((await against(["batch-update-after-each"], {}, { listVersion: true })).results)).toMatchObject({ status: "failed" });
  }, 60_000);
});

describe("a sort through a reference (card 116)", () => {
  const viaSort = { via: "owner", field: "name" } as const;
  const viaCheck = `sort: through a reference (owner.name), both directions`;

  it("checks the sort when the options name one, and passes against a correct server", async () => {
    const { results } = await against([], { viaSort });
    expect(failedChecks(results)).toEqual([]);
    expect(by(results, viaCheck)).toMatchObject({ status: "passed" });
    for (const name of ["sort: a via that is not a field is a 400", "sort: a via that is not a reference field is a 400", "sort: a field the referenced record does not have is a 400"]) {
      expect(by(results, name), name).toMatchObject({ status: "passed" });
    }
  }, 60_000);

  it("lists the check only when the options name one", () => {
    expect(conformanceChecks({ baseUrl: "http://x", entity: item, parent }).map((c) => c.name)).not.toContain(viaCheck);
    expect(conformanceChecks({ baseUrl: "http://x", entity: item, parent, viaSort }).map((c) => c.name)).toContain(viaCheck);
  });

  it("refuses a viaSort without a parent, or one that is not the field the suite fills", () => {
    expect(() => conformanceChecks({ baseUrl: "http://x", entity: item, viaSort })).toThrow(/viaSort needs parent/);
    expect(() => conformanceChecks({ baseUrl: "http://x", entity: item, parent, viaSort: { via: "title", field: "name" } })).toThrow(/viaSort.via must be "owner"/);
    expect(() => conformanceChecks({ baseUrl: "http://x", entity: item, parent, viaSort: { via: "owner", field: "name" } })).not.toThrow();
  });

  it("orders rows by the referenced record's field, in both directions", async () => {
    const f = await startFake({ entities: [item, owner], credential });
    try {
      const http = new Http(f.baseUrl, credential, 1000);
      const mk = async (entity: string, values: Record<string, unknown>): Promise<string> => {
        const r = await http.send("POST", `/${entity}`, { body: { values, entityRevision: 1 } });
        expect(r.status).toBe(201);
        return (r.json as { id: string }).id;
      };
      const zed = await mk("owner", { name: "Zed" });
      const alex = await mk("owner", { name: "Alex" });
      const toZed = await mk("item", { title: "one", kind: "open", owner: zed });
      const toAlex = await mk("item", { title: "two", kind: "open", owner: alex });
      const list = async (sort: string): Promise<string[]> => {
        const r = await http.send("GET", `/item?sort=${encodeURIComponent(sort)}`);
        expect(r.status).toBe(200);
        return (r.json as { items: { id: string }[] }).items.map((x) => x.id);
      };
      // Alex sorts before Zed, so the item pointing at Alex comes first; desc flips it.
      expect(await list(JSON.stringify([{ field: "name", via: "owner", dir: "asc" }]))).toEqual([toAlex, toZed]);
      expect(await list(JSON.stringify([{ field: "name", via: "owner", dir: "desc" }]))).toEqual([toZed, toAlex]);
      // A plain sort by the row's own field is unaffected by the via key: "one" before "two".
      expect(await list(JSON.stringify([{ field: "title", dir: "asc" }]))).toEqual([toZed, toAlex]);
    } finally {
      await f.close();
    }
  });

  it("refuses a via that is not a reference field, an unknown via, and a field the target does not have", async () => {
    const f = await startFake({ entities: [item, owner], credential });
    try {
      const http = new Http(f.baseUrl, credential, 1000);
      const status = async (sort: string): Promise<number> => (await http.send("GET", `/item?sort=${encodeURIComponent(sort)}`)).status;
      expect(await status(JSON.stringify([{ field: "name", via: "title", dir: "asc" }]))).toBe(400);
      expect(await status(JSON.stringify([{ field: "name", via: "zz_no", dir: "asc" }]))).toBe(400);
      expect(await status(JSON.stringify([{ field: "zz_no", via: "owner", dir: "asc" }]))).toBe(400);
      // owner has no "owner" field, so a key naming it on the target is refused too.
      expect(await status(JSON.stringify([{ field: "owner", via: "owner", dir: "asc" }]))).toBe(400);
    } finally {
      await f.close();
    }
  });
});
