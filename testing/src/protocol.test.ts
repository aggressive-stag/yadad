import { describe, expect, it } from "vitest";
import { conformanceChecks, failedChecks, formatConformance, runConformance, type ConformanceOptions, type ConformanceResult } from "./protocol.js";
import { startFake, type Fake, type FakeOptions } from "./protocol/fake-server.fixture.js";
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

const ordering = (type: string): [string, string[]][] => ["gt", "gte", "lt", "lte"].map((op) => [`filter: ${op} on ${type}`, [`${op}-off-by-one:${type}`]]);
const perType = (type: string, emptyFault: string): [string, string[]][] => [
  ...ordering(type),
  [`filter: eq on ${type}`, [`eq-never:${type}`]],
  [`filter: neq on ${type} matches an empty value`, [`neq-skips-empty:${type}`]],
  [`filter: in on ${type}`, [`in-first-only:${type}`]],
  [`filter: empty and notEmpty on ${type}`, [emptyFault]],
];
const sortOf = (role: string): [string, string[]] => [`sort: ${role}, both directions, empty values last`, [role === "select" ? "sort-reversed:select" : `sort-empty-first:${role}`]];

const FAULTS: Record<string, string[]> = Object.fromEntries([
  ["create: 201 with a well-formed record", ["create-no-version"]],
  ["create: an entityRevision other than the server's is accepted", ["revision-strict"]],
  ["create: a required field left out is filled in or refused at /values/<field>", ["required-stored-empty"]],
  ["create: an unknown field is a 400 at /values/<field>", ["unknown-field-dropped"]],
  ["create: a wrong-typed value is a 400 at /values/<field>", ["no-type-check"]],
  ["create: a can in the request body is ignored", ["body-can-honoured"]],
  ["get: 200 with the same id, version and values", ["get-wrong-version"]],
  ["get: an unknown id is a 404 not-found", ["get-unknown-bare-404"]],
  ["get: an unknown entity is a 404 not-found", ["get-unknown-entity-405"]],
  ["auth: a request without the credential is a 401", ["auth-open-reads"]],
  ["errors: a method the route does not allow answers in the protocol body", ["put-bare-405"]],
  ["errors: a body that is not JSON is a 400", ["bad-json-500"]],
  ["paging: pages without a sort cover every record once", ["page-overlap"]],
  ["paging: equal sort keys neither repeat nor skip a record", ["ties-unstable"]],
  ["paging: limit=0 returns no items and the total", ["limit0-no-total"]],
  ["paging: total ignores offset and limit", ["total-is-page-size"]],
  ["paging: an offset past the end gives an empty page", ["offset-past-end-400"]],
  ["paging: a server without cursors answers 400 to a cursor", ["cursor-ignored"]],
  ["paging: the default order is stable", ["order-unstable"]],
  ["paging: limit=500 is allowed", ["limit-500-refused"]],
  ["paging: a limit above 500 is a 400, never reduced", ["limit-clamped"]],
  ["paging: a negative or non-integer limit or offset is a 400", ["bad-paging-ignored"]],
  ["filter: eq on text is exact, case and accents included", ["eq-ci:text"]],
  ["filter: neq on text matches an empty value", ["neq-skips-empty:text"]],
  ["filter: in on text", ["in-first-only:text"]],
  ["filter: contains on text ignores case", ["contains-case:text"]],
  ["filter: contains on text counts accents", ["contains-accent-blind"]],
  ["filter: contains on text lower-cases accented letters", ["contains-ascii-lower"]],
  ...perType("number", "empty-is-falsy:number"),
  ...perType("date", "empty-never:date"),
  ...perType("datetime", "empty-never:datetime"),
  ["filter: eq 0 on number matches zero and not an empty value", ["zero-is-empty"]],
  ["filter: eq false on boolean", ["eq-false-matches-empty"]],
  ["filter: eq true on boolean", ["eq-true-never"]],
  ["filter: neq true on boolean matches false and empty", ["neq-true-skips-false"]],
  ["filter: empty and notEmpty on boolean, false is not empty", ["empty-is-falsy:boolean"]],
  ["filter: eq on select", ["eq-never:select"]],
  ["filter: in on select", ["in-first-only:select"]],
  ["filter: empty and notEmpty on text", ["empty-never:text"]],
  ["filter: contains on tags matches a whole element, case included", ["tags-contains-ci"]],
  ["filter: contains on tags does not match part of an element", ["tags-contains-substring"]],
  ["filter: in on tags matches any element", ["in-first-element:tags"]],
  ["filter: empty and notEmpty on tags", ["empty-never:tags"]],
  ["filter: and", ["and-as-or"]],
  ["filter: or", ["or-as-and"]],
  ["filter: not", ["not-ignored"]],
  ["filter: not of an ordering matches an empty value", ["not-skips-empty"]],
  ["filter: nested and, or, not", ["nested-not-dropped"]],
  ["filter: total counts only the matching records", ["total-ignores-filter"]],
  ["filter: an unknown operator is a 400 at /filter", ["unknown-op-200"]],
  ["filter: an unknown field is a 400 at /filter", ["unknown-field-filter-ignored"]],
  ["filter: viewerIn is a 400 at /filter", ["viewerin-accepted"]],
  ["filter: malformed JSON is a 400 at /filter", ["filter-json-500"]],
  ...["number", "date", "datetime", "boolean", "select"].map(sortOf),
  ["sort: plain text, both directions, empty values last", ["sort-empty-first:text"]],
  ["sort: text order ignores case and accents", ["sort-code-unit"]],
  ["sort: text order reads digits as numbers", ["sort-no-numeric"]],
  ["sort: two keys, the second orders the first's ties", ["sort-first-key-only"]],
  ["sort: a direction that is not asc or desc is a 400", ["sort-dir-ignored"]],
  ["sort: an unknown field is a 400", ["sort-unknown-ignored"]],
  ["sort: malformed JSON is a 400", ["sort-json-500"]],
  ["update: a current baseVersion gives 200 and a new version", ["update-version-same"]],
  ["update: different contents never share a version", ["version-by-length"]],
  ["update: an empty values object is a 200 and keeps the version", ["empty-patch-bumps"]],
  ["update: a stale baseVersion is a 409 at /baseVersion with the current record", ["stale-no-current"]],
  ["update: a stale baseVersion wins over an unknown field", ["validate-before-version"]],
  ["update: a stale baseVersion wins over a wrong-typed value", ["typecheck-before-version"]],
  ["update: a stale baseVersion wins over an empty values object", ["empty-before-version"]],
  ["update: no baseVersion is a 400 at /baseVersion", ["patch-no-basever-ok"]],
  ["update: an unknown field is a 400 at /values/<field>", ["patch-unknown-dropped"]],
  ["update: a wrong-typed value is a 400 at /values/<field>", ["patch-type-unchecked"]],
  ["update: a field left out keeps its value", ["patch-clobbers"]],
  ["update: null clears an optional field", ["null-ignored"]],
  ["update: an unknown record is a 404", ["update-unknown-bare-404"]],
  ["update: a record deleted since is a 404 or a 409 with current null", ["deleted-409-with-record"]],
  ["delete: a stale baseVersion is a 409 and keeps the record", ["delete-stale-ignored"]],
  ["delete: the current baseVersion gives 204 and the record is gone", ["delete-body-200"]],
  ["delete: without a baseVersion gives 204", ["delete-requires-base"]],
  ["delete: an unknown record is a 404", ["delete-unknown-204"]],
  ["batch: create answers 200 with created records and an empty deleted list", ["batch-answer-shape"]],
  ["batch: a delete and a create in one request", ["batch-skips-delete"]],
  ["batch: a delete without a baseVersion works", ["batch-delete-needs-base"]],
  ["batch: an invalid item is a 400 at /create/<index>/values/<field>", ["batch-path-no-index"]],
  ["batch: a 400 writes nothing", ["batch-partial-write"]],
  ["batch: a stale delete is a 409 at /delete/<index>/baseVersion", ["batch-stale-path-old"]],
  ["batch: a 409 writes nothing", ["batch-409-partial"]],
  ["batch: an unknown entity is a 404", ["batch-unknown-entity-400"]],
  ["actions: an unknown action is a 404 not-found", ["action-unknown-405"]],
  ["actions: an unknown record is a 404 not-found", ["action-unknown-record-200"]],
  ...["archive", "annotate", "copy"].flatMap((id): [string, string[]][] => [
    [`action ${id}: no baseVersion is a 400 at /baseVersion`, [`action-no-base-ok:${id}`]],
    [`action ${id}: an unknown input id is a 400 at /input/<id> and the record is untouched`, [`action-unknown-input-runs:${id}`]],
    [`action ${id}: a stale baseVersion is a 409 even when the input is invalid`, [`action-input-before-version:${id}`]],
    ...(id === "annotate" ? ([[`action ${id}: a required input left out is a 400 at /input/<field>`, [`action-input-required-skipped:${id}`]]] as [string, string[]][]) : []),
    [`action ${id}: runs with valid input and answers the record or 204`, [id === "archive" ? "action-archive-keeps-record:archive" : id === "copy" ? "action-answers-copy:copy" : `action-runs-500:${id}`]],
    [`can: a refused action ${id} is a 403 and changes nothing`, [`refused-action-200:${id}`]],
  ]),
  ["can: a can that a response carries is well formed", ["can-malformed"]],
  ["can: a refused update is a 403 and changes nothing", ["refused-update-200"]],
  ["can: a refused delete is a 403 and keeps the record", ["refused-delete-204"]],
  ["cleanup: everything the suite made is removed", ["delete-is-noop"]],
]) as Record<string, string[]>;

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
