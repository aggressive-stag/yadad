// The options for what the first real backends could not tell the suite. Each fixture copies a case one of
// them hit, and each new or changed check is shown to fail against a server with the fault it exists to catch.
import type { EntityDocument } from "@yadad/core";
import { describe, expect, it } from "vitest";
import { conformanceChecks, failedChecks, runConformance, type ConformanceOptions, type ConformanceResult } from "./protocol.js";
import { startFake, type Fake, type FakeOptions } from "./protocol/fake-server.fixture.js";
import { FAULTS } from "./protocol/faults.fixture.js";
import { chore, folder, item, owner, summary } from "./protocol/fixture-entities.fixture.js";
import { analyze, seedValues, SEED_COUNT } from "./protocol/seed.js";

const credential = { header: "x-test-auth", value: "secret-token-8f3a1c" };
type Options = Omit<ConformanceOptions, "baseUrl" | "credential">;

async function against(entities: readonly EntityDocument[], fake: Partial<FakeOptions>, options: Options | ((f: Fake) => Options)): Promise<{ results: ConformanceResult[]; fake: Fake }> {
  const f = await startFake({ entities, credential, ...fake });
  try {
    return { results: await runConformance({ baseUrl: f.baseUrl, credential, ...(typeof options === "function" ? options(f) : options) }), fake: f };
  } finally {
    await f.close();
  }
}
const by = (results: readonly ConformanceResult[], name: string): ConformanceResult => results.find((r) => r.name === name)!;
const failed = (results: readonly ConformanceResult[]): string[] => failedChecks(results).map((r) => `${r.name}: ${r.detail}`);
const methods = (f: Fake): Record<string, number> => f.requests.reduce<Record<string, number>>((n, r) => ({ ...n, [r.split(" ")[0]!]: (n[r.split(" ")[0]!] ?? 0) + 1 }), {});

/** Asserts that `check` passes on the correct server and fails on each faulty one. */
async function caught(check: string, faults: readonly string[], run: (faults: readonly string[]) => Promise<{ results: ConformanceResult[] }>): Promise<void> {
  for (const fault of faults) {
    const { results } = await run([fault]);
    expect(by(results, check)?.status, `${check} against ${fault}: ${by(results, check)?.detail}`).toBe("failed");
  }
}

// ---- Never deleted, unique names, a derived value: a catalogue of categories.

const DEFAULTS = [{ entity: "folder", values: { name: "Inbox" } }, { entity: "folder", values: { name: "Archive" } }];
const catalogue: Options = { entity: folder, offers: { delete: false }, unique: ["name"], allowExistingRecords: true };
const kept = (faults: readonly string[] = [], more: Partial<Options> = {}, fake: Partial<FakeOptions> = {}) =>
  against([folder], { faults, neverDeleted: ["folder"], unique: ["name"], derived: { swatch: "colour" }, preload: DEFAULTS, ...fake }, { ...catalogue, ...more });

describe("a catalogue: unique names, never deleted, a derived value", () => {
  it("passes with no known deviation, and says what the options changed", async () => {
    const { results, fake } = await kept();
    expect(failed(results)).toEqual([]);
    expect(by(results, "update: a field left out keeps its value").status).toBe("passed");
    for (const name of ["delete: the current baseVersion gives 204 and the record is gone", "delete: without a baseVersion gives 204", "batch: a delete and a create in one request", "batch: a delete without a baseVersion works", "update: a record deleted since is a 404 or a 409 with current null"]) {
      expect(by(results, name), name).toMatchObject({ status: "skipped", detail: expect.stringContaining("offers.delete is false") as string });
    }
    expect(by(results, "batch: a 409 writes nothing")).toMatchObject({ status: "passed", detail: expect.stringContaining("offers.delete is false") as string });
    expect(by(results, "create: 201 with a well-formed record").detail).toMatch(/^unique: name/);
    expect(by(results, "cleanup: everything the suite made is removed")).toMatchObject({ status: "passed", detail: expect.stringMatching(/offers\.delete is false: \d+ record\(s\) the suite made stay/) as string });
    // Nothing it made is gone, and nothing it did not make was touched.
    expect(fake.rows("folder").length).toBeGreaterThan(14);
    expect(fake.rows("folder").slice(0, 2).map((r) => [r.values["name"], r.version])).toEqual([["Inbox", 1], ["Archive", 1]]);
    const names = fake.rows("folder").map((r) => r.values["name"]);
    expect(new Set(names).size).toBe(names.length);
  }, 60_000);

  it.each([
    ["delete: never deleted: with the current baseVersion it is a 403 and the record stays", "keep-deletes-with-base"],
    ["delete: never deleted: without a baseVersion it is a 403 and the record stays", "keep-deletes-without-base"],
    ["delete: never deleted: every record says can.delete false", "keep-can-true"],
    ["batch: never deleted: a delete is a 403 at /delete/0 and nothing is written", "keep-batch-deletes"],
    ["batch: a stale delete is a 409 at /delete/<index>/baseVersion", "batch-stale-path-old"],
    ["batch: a 409 writes nothing", "keep-409-creates"],
    ["cleanup: everything the suite made is removed", "keep-deletes-without-base"],
    ["delete: a stale baseVersion is a 409 and keeps the record", "delete-stale-ignored"],
    ["update: a field left out keeps its value", "patch-clobbers"],
    ["unique: a second record with the same name is refused at /values/name", "unique-ignored"],
    ["unique: a second record with the same name is refused at /values/name", "unique-wrong-path"],
  ])("%s  <-  %s", async (check, fault) => {
    expect(by((await kept()).results, check).status).toBe("passed");
    await caught(check, [fault], (f) => kept(f));
  }, 60_000);

  it("fails a server that does delete, however the option reads", async () => {
    const { results } = await kept([], {}, { neverDeleted: [] });
    expect(failedChecks(results).map((r) => r.name)).toEqual(expect.arrayContaining([
      "delete: never deleted: with the current baseVersion it is a 403 and the record stays",
      "delete: never deleted: without a baseVersion it is a 403 and the record stays",
      "delete: never deleted: every record says can.delete false",
      "batch: never deleted: a delete is a 403 at /delete/0 and nothing is written",
      "cleanup: everything the suite made is removed",
    ]));
  }, 60_000);

  it("fails an action that removes a record of an entity that is never deleted", async () => {
    const { results } = await against([item, owner], { neverDeleted: ["item"], preload: [{ entity: "owner", values: { name: "Zed" } }] }, { entity: item, offers: { delete: false }, parent: { entity: "owner", field: "owner", values: { name: "Pat" } } });
    expect(by(results, "action archive: runs with valid input and answers the record or 204")).toMatchObject({ status: "failed", detail: expect.stringContaining("never deleted") as string });
  }, 60_000);

  it("checks a unique field that is optional", async () => {
    const { results } = await against([folder], { unique: ["colour"] }, { entity: folder, unique: ["colour"] });
    expect(failed(results)).toEqual([]);
    expect(by(results, "unique: a second record with the same colour is refused at /values/colour").status).toBe("passed");
  }, 60_000);

  it("takes each unique value once, from values when a field has rules of its own", async () => {
    const names = Array.from({ length: 200 }, (_, i) => `name ${i}`);
    const { results, fake } = await kept([], { values: { name: names } });
    expect(failed(results)).toEqual([]);
    for (const r of fake.rows("folder").slice(2)) expect(names).toContain(r.values["name"]);
    const short = await kept([], { values: { name: names.slice(0, 5) } });
    expect(by(short.results, "create: 201 with a well-formed record")).toMatchObject({ status: "failed", detail: expect.stringContaining('ran out of distinct values for the unique field "name"') as string });
  }, 60_000);
});

// ---- An action that needs a real input, and one that applies only to some records.

const parent = { entity: "owner", field: "owner", values: { name: "Pat" } } as const;
const NEEDS: NonNullable<FakeOptions["needs"]> = { annotate: { input: { reason: "a-real-name" } }, copy: { record: (v) => v["title"] === "repeats" } };
const RUNS = (id: string): string => `action ${id}: runs with valid input and answers the record or 204`;

function actions(faults: readonly string[] = [], extra: Partial<Options> = {}, given = true) {
  return against([item, owner], { faults, needs: NEEDS, preload: [{ entity: "owner", values: { name: "Zed" } }] }, (f) => ({
    entity: item,
    parent,
    ...(given
      ? {
          actions: {
            annotate: { input: async () => ({ reason: "a-real-name" }) },
            copy: {
              record: async () => f.refused("item", { title: "repeats", kind: "open", owner: f.rows("owner")[0]!.id }, []),
              release: async (id: string) => void f.rows("item").splice(f.rows("item").findIndex((r) => r.id === id), 1),
            },
          },
        }
      : {}),
    ...extra,
  }));
}

describe("action inputs and prepared records", () => {
  it("cannot run these actions without them", async () => {
    const { results } = await actions([], {}, false);
    expect(failedChecks(results).map((r) => r.name)).toEqual([RUNS("annotate"), RUNS("copy")]);
  }, 60_000);

  it("runs them with them, says so, and removes what the functions made", async () => {
    const { results, fake } = await actions();
    expect(failed(results)).toEqual([]);
    expect(by(results, RUNS("annotate"))).toMatchObject({ status: "passed", detail: "input reason from actions.annotate.input" });
    expect(by(results, RUNS("copy"))).toMatchObject({ status: "passed", detail: "ran on the record actions.copy.record named" });
    expect(fake.rows("item")).toEqual([]);
  }, 60_000);

  it("tolerates a prepared record that has no release, and says it was left", async () => {
    const { results } = await against([item, owner], { needs: NEEDS, preload: [{ entity: "owner", values: { name: "Zed" } }] }, (f) => ({
      entity: item,
      parent,
      actions: { annotate: { input: { reason: "a-real-name" } }, copy: { record: async () => f.refused("item", { title: "repeats", kind: "open", owner: f.rows("owner")[0]!.id }, []) } },
    }));
    expect(failed(results)).toEqual([]);
    expect(by(results, "cleanup: everything the suite made is removed").detail).toMatch(/it has no release/);
  }, 60_000);

  it.each([
    [RUNS("annotate"), "action-runs-500:annotate"],
    [RUNS("copy"), "action-answers-copy:copy"],
    ["action annotate: a required input left out is a 400 at /input/<field>", "action-input-required-skipped:annotate"],
  ])("%s  <-  %s", async (check, fault) => {
    await caught(check, [fault], (f) => actions(f));
  }, 60_000);

  it("fails a given input or record the action refuses", async () => {
    const { results } = await actions([], { actions: { annotate: { input: { reason: "nobody" } }, copy: { record: async () => "zz-no-such-record" } } });
    expect(failedChecks(results).map((r) => r.name)).toEqual([RUNS("annotate"), RUNS("copy")]);
  }, 60_000);

  it("refuses an action or input the entity does not declare", async () => {
    await expect(actions([], { actions: { nope: {} } })).rejects.toThrow(/not an action of item/);
    await expect(actions([], { actions: { annotate: { input: { nope: 1 } } } })).rejects.toThrow(/does not declare/);
    await expect(actions([], { actions: { annotate: { input: () => ({ nope: 1 }) } } })).rejects.toThrow(/does not declare/);
  });
});

// ---- A can that only refused records carry.

describe("a can only refused records carry", () => {
  const CAN = "can: a can that a response carries is well formed";
  const run = (faults: readonly string[] = []) =>
    against([item, owner], { faults, quietCan: true, preload: [{ entity: "owner", values: { name: "Zed" } }] }, (f) => ({
      entity: item,
      parent,
      refusals: {
        update: async () => f.refused("item", { title: "kept", kind: "open", owner: f.rows("owner")[0]!.id }, ["update"]),
        release: async (id) => void f.rows("item").splice(f.rows("item").findIndex((r) => r.id === id), 1),
      },
    }));
  it("is judged, not skipped", async () => {
    const { results } = await run();
    expect(by(results, CAN).status).toBe("passed");
    expect(results.at(-2)!.name).not.toBe(CAN); // reported in its place, though judged last
  }, 60_000);
  it("fails when it is malformed", async () => caught(CAN, ["can-malformed"], run), 60_000);
});

// ---- Fields that cannot hold empty.

const NULLS = { done: "refused", flag: { default: "none" } } as const;
const CLEARS = "update: null clears an optional field";
const REFUSED = "update: null on done, which has no empty state, is a 400 at /values/done";
const DEFAULT = "update: null on flag, which has no empty state, puts back its default";
const nulls = (faults: readonly string[] = [], fake: Partial<FakeOptions> = { nulls: NULLS }, options: Partial<Options> = { noEmptyState: NULLS }) =>
  against([chore], { faults, ...fake }, { entity: chore, ...options });

describe("fields with no empty state", () => {
  it("passes what is declared, and still clears another field", async () => {
    const { results } = await nulls();
    expect(failed(results)).toEqual([]);
    expect(by(results, CLEARS)).toMatchObject({ status: "passed", detail: "noEmptyState: not tried on done, flag" });
    expect(by(results, REFUSED)).toMatchObject({ status: "passed", detail: "noEmptyState: done" });
    expect(by(results, DEFAULT)).toMatchObject({ status: "passed", detail: "noEmptyState: flag" });
  }, 60_000);

  it.each([[REFUSED, "null-ignored"], [DEFAULT, "null-ignored"], [CLEARS, "null-ignored"]])("%s  <-  %s", async (check, fault) => {
    await caught(check, [fault], (f) => nulls(f));
  }, 60_000);

  it("fails a server that does clear them", async () => {
    const { results } = await nulls([], {});
    expect([by(results, REFUSED).status, by(results, DEFAULT).status]).toEqual(["failed", "failed"]);
  }, 60_000);

  it("says so when it leaves no field to clear", async () => {
    const flags: EntityDocument = { ...chore, fields: chore.fields.filter((f) => f.id !== "note") };
    const { results } = await against([flags], { nulls: NULLS }, { entity: flags, noEmptyState: NULLS });
    expect(failed(results)).toEqual([]);
    expect(by(results, CLEARS)).toMatchObject({ status: "skipped", detail: expect.stringContaining("noEmptyState: not tried on done, flag") as string });
  }, 60_000);

  it("refuses a field that is required or unknown", async () => {
    await expect(nulls([], {}, { noEmptyState: { title: "refused" } })).rejects.toThrow(/which is required/);
    await expect(nulls([], {}, { noEmptyState: { nope: "refused" } })).rejects.toThrow(/not a writable field/);
  });
});

// ---- Text order by bytes.

describe('textOrder: "bytes"', () => {
  const CASE = "sort: text order ignores case and accents";
  const DIGITS = "sort: text order reads digits as numbers";
  const run = (faults: readonly string[]) => against([chore], { faults }, { entity: chore, textOrder: "bytes" });
  it("holds a server that orders by bytes to that order", async () => {
    const { results } = await run(["sort-code-unit"]);
    expect(failed(results)).toEqual([]);
    for (const name of [CASE, DIGITS]) expect(by(results, name)).toMatchObject({ status: "passed", detail: expect.stringContaining('textOrder is "bytes"') as string });
  }, 60_000);
  it("fails a server that orders as the runtime does", async () => {
    const { results } = await run([]);
    expect([by(results, CASE).status, by(results, DIGITS).status]).toEqual(["failed", "failed"]);
  }, 60_000);
});

// ---- No create: a computed entity, over records that are already there.

const writable: EntityDocument = { ...summary, fields: summary.fields.map(({ readOnly: _readOnly, ...f }) => f) as EntityDocument["fields"] };
/** `n` records shaped like the suite's own seed. */
const records = (n: number) => {
  const an = analyze({ entity: writable });
  return Array.from({ length: n }, (_, i) => ({ entity: "summary", values: seedValues(an, i, undefined) }));
};
const full = records(40);
const reading = (faults: readonly string[] = [], fake: Partial<FakeOptions> = {}, options: Partial<Options> = {}) =>
  against([summary], { faults, noCreate: ["summary"], preload: full, ...fake }, { entity: summary, offers: { create: false }, ...options });
const PROBE = "create: an entity without create refuses a POST";

describe("an entity without create", () => {
  it("checks the reads over an account full of records, and writes nothing", async () => {
    const { results, fake } = await reading([], { preload: records(1200) });
    expect(failed(results)).toEqual([]);
    expect(methods(fake)).toEqual({ GET: expect.any(Number) as number, POST: 1 });
    expect(fake.rows("summary")).toHaveLength(1200);
    expect(fake.rows("summary").every((r) => r.version === 1)).toBe(true);
    expect(results.filter((r) => r.status === "passed").length).toBeGreaterThan(75);
    for (const r of results.filter((x) => x.status === "skipped")) expect(r.detail, r.name).not.toBe("");
    expect(by(results, "update: a current baseVersion gives 200 and a new version")).toMatchObject({ status: "skipped", detail: expect.stringContaining("offers.create is false") as string });
    expect(by(results, "cleanup: everything the suite made is removed")).toMatchObject({ status: "passed", detail: "offers.create is false: the suite made nothing" });
  }, 120_000);

  it("lists the same names a writing run lists, and the probe", () => {
    const names = (o: Options): string[] => conformanceChecks({ baseUrl: "http://x", ...o }).map((c) => c.name);
    expect(names({ entity: summary, offers: { create: false } }).filter((n) => n !== PROBE)).toEqual(names({ entity: writable }));
  });

  const passing = reading().then((r) => r.results.filter((x) => x.status === "passed").map((x) => x.name));

  it("catches every fault a writing run catches, in each check it runs", async () => {
    const survived: string[] = [];
    for (const name of await passing) {
      if (name === PROBE || name.startsWith("cleanup:")) continue;
      expect(FAULTS[name], name).toBeDefined();
      for (const fault of FAULTS[name]!) {
        const { results } = await reading([fault]);
        if (by(results, name).status !== "failed") survived.push(`${name} <- ${fault}: ${by(results, name).status} ${by(results, name).detail}`);
      }
    }
    expect(survived).toEqual([]);
  }, 300_000);

  it("fails a server that takes a create after all, and stores nothing to find out", async () => {
    const { results, fake } = await reading(["create-allowed"]);
    expect(by(results, PROBE)).toMatchObject({ status: "failed" });
    expect(fake.rows("summary")).toHaveLength(40);
  });

  it("skips, with the reason, what the records cannot decide", async () => {
    const { results } = await reading([], { preload: records(1) });
    expect(failed(results)).toEqual([]);
    for (const name of ["paging: pages without a sort cover every record once", "filter: contains on text counts accents", "sort: number, both directions, empty values last"]) {
      expect(by(results, name).status, name).toBe("skipped");
    }
  });

  it("does not start on an empty account, or with an option that would do nothing", async () => {
    await expect(reading([], { preload: [] })).rejects.toThrow(/There is no summary record/);
    await expect(reading([], {}, { unique: ["title"], values: { title: ["a"] } })).rejects.toThrow(/would do nothing: unique, values/);
  });

  it("runs the cursor checks over records that are there", async () => {
    const cursor = { offers: { create: false, cursor: true } };
    const run = (faults: readonly string[] = []) => reading(faults, { cursor: true }, cursor);
    const { results, fake } = await run();
    expect(failed(results)).toEqual([]);
    expect(methods(fake)).toEqual({ GET: expect.any(Number) as number, POST: 1 });
    await caught("cursor: pages follow next and cover every record once", ["cursor-skips"], run);
    await caught("cursor: equal sort keys neither repeat nor skip a record", ["ties-unstable"], run);
    await caught("cursor: a filtered, sorted walk follows the filter and the sort", ["cursor-ignores-filter"], run);
    await caught("cursor: a page that holds everything has no next", ["cursor-last-next"], run);
    await caught("cursor: a cursor with an offset is a 400", ["cursor-offset-ok"], run);
  }, 60_000);

  it("checks refusals on records it is given, and leaves them as they were", async () => {
    const run = (faults: readonly string[] = []) =>
      against([summary], { faults, noCreate: ["summary"], preload: full }, (f) => ({
        entity: summary,
        offers: { create: false },
        refusals: { update: async () => f.refused("summary", { title: "kept" }, ["update"]), delete: async () => f.refused("summary", { title: "kept" }, ["delete"]) },
      }));
    const { results, fake } = await run();
    expect(failed(results)).toEqual([]);
    expect(by(results, "can: a refused update is a 403 and changes nothing")).toMatchObject({ status: "passed", detail: "sends a write that the server must refuse" });
    expect(methods(fake)).toEqual({ GET: expect.any(Number) as number, POST: 1, PATCH: 1, DELETE: 1 });
    expect(fake.rows("summary")).toHaveLength(42);
    await caught("can: a refused update is a 403 and changes nothing", ["refused-update-200"], run);
    await caught("can: a refused delete is a 403 and keeps the record", ["refused-delete-204"], run);
  }, 60_000);

  it("checks can.delete on every record when they are never deleted", async () => {
    const NAME = "delete: never deleted: every record says can.delete false";
    const run = (faults: readonly string[] = []) => reading(faults, { neverDeleted: ["summary"] }, { offers: { create: false, delete: false } });
    const { results, fake } = await run();
    expect(failed(results)).toEqual([]);
    expect(by(results, NAME).status).toBe("passed");
    expect(methods(fake)).toEqual({ GET: expect.any(Number) as number, POST: 1 });
    await caught(NAME, ["keep-can-true"], run);
  }, 60_000);
});

// ---- The seeder must reach the first value even with `unique` and many values (card 126).

const manyNames: EntityDocument = {
  kind: "entity", specVersion: 10, id: "manyNames", revision: 1,
  fields: [{ id: "name", type: "text", label: "Name", required: true }],
};
const MANY = Array.from({ length: 20 }, (_, i) => `name ${i}`);
const seededNames = (unique: boolean, values: readonly string[]): Set<string> => {
  const an = analyze({ entity: manyNames, ...(unique ? { unique: ["name"] } : {}), values: { name: values } });
  const out = new Set<string>();
  for (let i = 0; i < SEED_COUNT; i += 1) out.add(String(seedValues(an, i, undefined).name));
  return out;
};

describe("the seeder reaches the first value", () => {
  it("seeds the first value with unique on a text field and more than 14 values", () => {
    expect(seededNames(true, MANY).has("name 0")).toBe(true);
  });
  it("seeds the first value without unique and more than 14 values", () => {
    expect(seededNames(false, MANY).has("name 0")).toBe(true);
  });
  it("still seeds the first value with 14 or fewer values, with and without unique", () => {
    const few = Array.from({ length: 14 }, (_, i) => `name ${i}`);
    for (const unique of [true, false]) expect(seededNames(unique, few).has("name 0"), `unique=${unique}`).toBe(true);
  });
  it("passes the total counts check on a correct server with unique and more than 14 values", async () => {
    const { results } = await against([manyNames], { unique: ["name"] }, { entity: manyNames, unique: ["name"], values: { name: MANY } });
    expect(by(results, "filter: total counts only the matching records").status).toBe("passed");
  }, 60_000);
});
