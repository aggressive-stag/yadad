import { describe, expect, it } from "vitest";
import { runConformance, type ConformanceOptions, type ConformanceResult } from "./protocol.js";
import { startFake, type Fake, type FakeOptions } from "./protocol/fake-server.fixture.js";
import { FAULTS } from "./protocol/faults.fixture.js";
import { item, owner } from "./protocol/fixture-entities.fixture.js";

const credential = { header: "x-test-auth", value: "secret-token-8f3a1c" };

/** Starts the fake with `faults`, runs the suite against it, and stops the fake. */
async function against(faults: readonly string[], more: Partial<ConformanceOptions> = {}, fake: Partial<FakeOptions> = {}): Promise<{ results: ConformanceResult[]; fake: Fake }> {
  const f = await startFake({ entities: [item, owner], faults, credential, ...fake });
  try {
    const refusalRecord = (refuses: string[]) => async (): Promise<string> => f.refused("item", { title: "kept", kind: "open", owner: f.rows("owner")[0]!.id }, refuses);
    const results = await runConformance({
      baseUrl: f.baseUrl, entity: item, credential, parent: { entity: "owner", field: "owner", values: { name: "Pat" } },
      refusals: {
        update: refusalRecord(["update"]), delete: refusalRecord(["delete"]),
        actions: { archive: refusalRecord(["action:archive"]), annotate: refusalRecord(["action:annotate"]), copy: refusalRecord(["action:copy"]) },
        release: async (id) => void f.rows("item").splice(f.rows("item").findIndex((r) => r.id === id), 1),
      },
      ...more,
    });
    return { results, fake: f };
  } finally {
    await f.close();
  }
}

/** The two checks that cannot run on this entity: no action of it has a required input except `annotate`. */
const SKIPPED_ON_FIXTURE = ["action archive: a required input left out is a 400 at /input/<field>", "action copy: a required input left out is a 400 at /input/<field>"];

describe("runConformance on a correct server", () => {
  it("passes every check, and skips only what the entity cannot offer", async () => {
    const { results, fake } = await against([]);
    expect(results.filter((r) => r.status !== "passed").map((r) => r.name)).toEqual(SKIPPED_ON_FIXTURE);
    expect(results.length).toBeGreaterThan(100);
    expect(fake.rows("item")).toEqual([]);
    expect(fake.rows("owner")).toEqual([]);
  }, 60_000);
});

// ---- Every check fails against a server with a fault that it exists to catch.

// A second fault for checks where the first is one of several ways to be wrong.
const ALSO: [string, string][] = [["sort: number, both directions, empty values last", "number-as-text"], ["filter: gt on number", "number-as-text"]];

describe("every check fails against the fault it exists to catch", () => {
  it("has a fault for every check the correct run reports", async () => {
    const { results } = await against([]);
    const missing = results.filter((r) => r.status === "passed" && FAULTS[r.name] === undefined).map((r) => r.name);
    expect(missing).toEqual([]);
    expect(Object.keys(FAULTS).filter((n) => !results.some((r) => r.name === n))).toEqual([]);
  }, 60_000);

  const rows = [...Object.entries(FAULTS).flatMap(([check, faults]) => faults.map((f) => [check, f] as const)), ...ALSO];
  it.each(rows)("%s  <-  %s", async (check, fault) => {
    const { results } = await against([fault]);
    const r = results.find((x) => x.name === check);
    expect(r?.status, r?.detail).toBe("failed");
  }, 60_000);
});
