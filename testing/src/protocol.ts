// @yadad/testing/protocol: checks that a backend speaks docs/records-protocol.md, over HTTP.
// It imports the runtime (for the expected answers) and Vitest (for `describeConformance`), and nothing
// that needs React or a DOM, so a backend's CI can run it on plain Node.
import type { EntityDocument, FieldValue } from "@yadad/core";
import { beforeAll, describe, it } from "vitest";
import { buildChecks, type Check } from "./protocol/checks.js";
import { Ctx, Fail, Skip, type Refusals, type ResolvedConfig } from "./protocol/context.js";
import { Http, type ConformanceCredential } from "./protocol/http.js";
import { analyze, SEED_COUNT, seedValues } from "./protocol/seed.js";

/** The kinds of field the suite gives a part to in its seed. */
export type ConformanceRole = "text" | "number" | "boolean" | "select" | "date" | "datetime" | "tags";

export type { ConformanceCredential } from "./protocol/http.js";


/** A record of another entity that the entity under test must point at. The suite makes it first and removes it last. */
export interface ConformanceParent {
  /** The entity that holds the parent record. */
  readonly entity: string;
  /** The reference field of the entity under test that points at it. */
  readonly field: string;
  /** The values of the parent record. */
  readonly values: Readonly<Record<string, FieldValue>>;
  /** The parent entity's revision, if it is not 1. */
  readonly entityRevision?: number;
}

/**
 * How the suite gets a record that the credential may read but not change, for the `can` and 403 checks.
 * Each function makes one such record (in the backend's own way, since the protocol has no way to ask for one)
 * and returns its id. `release` is called with every id afterwards, so the backend can remove what it made.
 */
export interface ConformanceRefusals {
  /** A record whose update the credential is refused. */
  readonly update?: () => Promise<string>;
  /** A record whose delete the credential is refused. */
  readonly delete?: () => Promise<string>;
  /** By action id: a record on which the credential may not run that action. */
  readonly actions?: Readonly<Record<string, () => Promise<string>>>;
  readonly release?: (id: string) => Promise<void>;
}

/** A check that fails today and why. The run fails when it starts to pass. */
export interface ConformanceDeviation {
  /** The name of a check, exactly as `conformanceChecks` lists it. */
  readonly check: string;
  readonly reason: string;
}

/** A value, or a function that makes it when the run starts (a server's port or a fresh account's cookie is known only then). */
export type Later<T> = T | (() => T | Promise<T>);

export interface ConformanceOptions {
  /** The records endpoint, for example `http://127.0.0.1:8000/api/records`. The entity id is added to it. */
  readonly baseUrl: Later<string>;
  /** The entity under test. The suite writes only the fields this document declares. */
  readonly entity: EntityDocument;
  /**
   * One request header that signs in a fresh account, sent to `baseUrl` only and never printed or put in a result.
   * Leave it out for a backend with no sign-in; the check that a request without it is a 401 is then skipped.
   */
  readonly credential?: Later<ConformanceCredential>;
  /** A record the entity needs another record for. */
  readonly parent?: ConformanceParent;
  /**
   * For a backend that accepts only dates near its own today: the zone its today is in (an IANA name, "UTC" for
   * most). The seed then uses the days around that today, and the run waits out a midnight in that zone if one is
   * close (within 90 seconds, either side), so it cannot fail because the day changed halfway. Without it the
   * seed uses fixed dates in 2031, and no check depends on a time zone.
   */
  readonly today?: { readonly zone: string };
  /** What the backend offers. `cursor`: pages by `cursor` and `next` (default false: it pages by offset). `batch` (default true). `total` (default true unless `cursor`). */
  readonly offers?: { readonly cursor?: boolean; readonly batch?: boolean; readonly total?: boolean };
  /** Records that refuse a write, so `can` and 403 can be checked. Without it those checks are skipped. */
  readonly refusals?: ConformanceRefusals;
  /** Checks that fail today. A listed check that passes fails the run. */
  readonly knownDeviations?: readonly ConformanceDeviation[];
  /** Which field plays each role in the seed, when the first writable field of that type is the wrong one. */
  readonly fields?: Partial<Record<ConformanceRole, string>>;
  /** Replaces the values the suite tries for a field, for a field with rules the entity document cannot state. */
  readonly values?: Readonly<Record<string, readonly FieldValue[]>>;
  /**
   * The suite refuses to start when the account already holds records of this entity, because it writes and deletes.
   * Set this to run anyway: it still deletes only what it made, but it needs the account to be otherwise idle and to hold under 400 of these records.
   */
  readonly allowExistingRecords?: boolean;
  /** Per request, in milliseconds. Default 30000. */
  readonly timeoutMs?: number;
  /** A clock for the tests of this suite. */
  readonly clock?: { readonly now: () => Date; readonly sleep: (ms: number) => Promise<void> };
}

export type ConformanceStatus = "passed" | "failed" | "skipped" | "deviation";

export interface ConformanceResult {
  readonly name: string;
  /** True only when the check passed. A skipped check and a known deviation are not ok, and do not fail the run. */
  readonly ok: boolean;
  readonly status: ConformanceStatus;
  /** What went wrong, the reason it was skipped, or the deviation's reason. Never holds the credential. */
  readonly detail: string;
}

/** The final check: whatever the suite made is gone. */
export const CLEANUP_CHECK = "cleanup: everything the suite made is removed";

const realClock = { now: () => new Date(), sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };

function resolve(o: ConformanceOptions, fresh: boolean): ResolvedConfig {
  const cursor = o.offers?.cursor === true;
  return {
    entity: o.entity,
    offers: { cursor, batch: o.offers?.batch !== false, total: o.offers?.total ?? !cursor },
    fresh,
    hasCredential: o.credential !== undefined,
    refusals: o.refusals as Refusals | undefined,
    parent: o.parent === undefined ? undefined : { entity: o.parent.entity, field: o.parent.field, values: { ...o.parent.values }, ...(o.parent.entityRevision === undefined ? {} : { entityRevision: o.parent.entityRevision }) },
  };
}

/** The day `now` falls on in `zone`, and how many seconds of that day have passed. */
function dayIn(now: Date, zone: string): { iso: string; seconds: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string): string => parts.find((p) => p.type === t)!.value;
  return { iso: `${get("year")}-${get("month")}-${get("day")}`, seconds: Number(get("hour")) * 3600 + Number(get("minute")) * 60 + Number(get("second")) };
}

function plan(o: ConformanceOptions): Check[] {
  const cfg = resolve(o, true);
  const seedOptions = { entity: o.entity, ...(o.fields === undefined ? {} : { fields: o.fields }), ...(o.values === undefined ? {} : { values: o.values }), ...(o.parent === undefined ? {} : { parentField: o.parent.field }), ...(o.today === undefined ? {} : { todayIso: dayIn(new Date(), o.today.zone).iso }) };
  const an = analyze(seedOptions);
  if (an.problem !== undefined) throw new Error(an.problem);
  const checks = buildChecks(cfg, an);
  const names = new Set<string>();
  for (const c of checks) {
    if (names.has(c.name)) throw new Error(`the suite lists the check "${c.name}" twice`);
    names.add(c.name);
  }
  return [...checks, { name: CLEANUP_CHECK, run: async () => undefined }];
}

/** The name of every check the run will report, and the reason it is already known to be skipped. */
export function conformanceChecks(options: ConformanceOptions): { readonly name: string; readonly skip?: string }[] {
  return plan(options).map((c) => ({ name: c.name, ...(c.skip === undefined ? {} : { skip: c.skip }) }));
}

/**
 * Runs every check against the backend and returns one result per check, in a fixed order.
 *
 * It WRITES AND DELETES records on the server it is pointed at: it makes a seed of records of the entity (and a
 * parent record if you give one), writes and deletes more while it checks, and removes all of them at the end,
 * also when a check throws. It deletes only records it made, or that its own actions made (found by comparing the
 * record ids around each action). It refuses to start (the promise rejects) when the account already holds
 * records of the entity, unless `allowExistingRecords` is set. Point it at a test account, never at production data.
 */
export async function runConformance(options: ConformanceOptions): Promise<ConformanceResult[]> {
  const checks = plan(options);
  const clock = options.clock ?? realClock;
  const later = async <T>(v: Later<T>): Promise<T> => (typeof v === "function" ? await (v as () => T | Promise<T>)() : v);
  const credential = options.credential === undefined ? undefined : await later(options.credential);
  const http = new Http(await later(options.baseUrl), credential, options.timeoutMs ?? 30_000);
  const known = new Map((options.knownDeviations ?? []).map((d) => [d.check, d.reason]));
  for (const name of known.keys()) {
    if (!checks.some((c) => c.name === name)) throw new Error(`knownDeviations lists "${name}", which is not a check of this run. conformanceChecks(options) lists the names.`);
  }

  if (options.today !== undefined) {
    // Do not start a run that a change of day could split in two.
    const { seconds } = dayIn(clock.now(), options.today.zone);
    if (seconds < 90) await clock.sleep((90 - seconds) * 1000);
    else if (seconds > 86400 - 90) await clock.sleep((86400 - seconds + 90) * 1000);
  }
  const todayIso = options.today === undefined ? undefined : dayIn(clock.now(), options.today.zone).iso;
  const an = analyze({ entity: options.entity, ...(options.fields === undefined ? {} : { fields: options.fields }), ...(options.values === undefined ? {} : { values: options.values }), ...(options.parent === undefined ? {} : { parentField: options.parent.field }), ...(todayIso === undefined ? {} : { todayIso }) });
  if (an.problem !== undefined) throw new Error(an.problem);

  // Refuse to write into an account that holds records already.
  const probe = new Ctx(resolve(options, true), http, an);
  const first = await probe.list({ limit: 1 });
  if (first.status === 401 || first.status === 403) throw new Error(`The backend refused the credential (${first.status}) on a read of ${options.entity.id}. Pass the header of a signed-in test account.`);
  if (first.status !== 200) throw new Error(`The backend answered ${first.status} to a list of ${options.entity.id}: ${http.scrub(first.text.slice(0, 160))}`);
  const body = first.json as { items?: unknown[]; total?: unknown } | undefined;
  const held = typeof body?.total === "number" ? body.total : (body?.items?.length ?? 0);
  if (held > 0 && options.allowExistingRecords !== true) {
    throw new Error(`The account already holds ${held} ${options.entity.id} record(s). The suite writes and deletes records, so it refuses to start here. Use a fresh test account, or set allowExistingRecords: true if every record there may stay as it is.`);
  }
  if (held > 400) throw new Error(`The account holds ${held} ${options.entity.id} records; with allowExistingRecords the suite needs fewer than 400.`);
  const cfg: ResolvedConfig = { ...resolve(options, held === 0), ...(todayIso === undefined ? {} : { todayIso }) };
  const live = buildChecks(cfg, an);

  const c = new Ctx(cfg, http, an);
  c.seedValuesFor = (n) => seedValues(an, n, c.parentRef);
  const results: ConformanceResult[] = [];
  const push = (name: string, status: ConformanceStatus, detail: string): void => {
    results.push({ name, ok: status === "passed", status, detail: http.scrub(detail) });
  };
  const everMade = new Set<string>();
  const cleanup = async (): Promise<string[]> => {
    const problems: string[] = [];
    for (const id of [...c.mine]) {
      try {
        const r = await c.remove(id);
        if (r.status !== 204 && r.status !== 404) problems.push(`${id}: delete answered ${r.status}`);
      } catch (e) {
        problems.push(`${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (c.parentId !== undefined && options.parent !== undefined) {
      try {
        const r = await http.send("DELETE", `/${encodeURIComponent(options.parent.entity)}/${encodeURIComponent(c.parentId)}`);
        if (r.status !== 204 && r.status !== 404) problems.push(`parent ${options.parent.entity}: delete answered ${r.status}`);
        else c.parentId = undefined;
      } catch (e) {
        problems.push(`parent: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    for (const id of c.released.splice(0)) {
      try {
        await options.refusals?.release?.(id);
      } catch (e) {
        problems.push(`release ${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return problems;
  };

  try {
    // setup: the parent, then the seed
    try {
      if (options.parent !== undefined) {
        const r = await http.send("POST", `/${encodeURIComponent(options.parent.entity)}`, { body: { values: options.parent.values, entityRevision: options.parent.entityRevision ?? 1 } });
        const id = (r.json as { id?: unknown } | undefined)?.id;
        if (r.status !== 201 || typeof id !== "string") throw new Error(`the parent record was refused: ${r.status} ${r.text.slice(0, 160)}`);
        c.parentId = id;
      }
      for (let i = 0; i < SEED_COUNT; i += 1) {
        const values = seedValues(an, i, c.parentRef);
        c.seedSent.push(values);
        const reply = await c.create(values);
        c.seedReplies.push(reply);
        if (reply.status === 201) {
          const rec = c.record(reply.json);
          c.seed.push(rec);
          c.seedIds.add(rec.id);
        }
      }
      if (c.seed.length < SEED_COUNT) c.setupError = `only ${c.seed.length} of ${SEED_COUNT} seed records could be created, so the other checks cannot run (see the create check)`;
    } catch (e) {
      c.setupError = `setup failed: ${e instanceof Error ? e.message : String(e)}`;
    }
    for (const id of c.mine) everMade.add(id);

    for (const check of live) {
      const name = check.name;
      const note = known.get(name);
      if (check.skip !== undefined) {
        push(name, note === undefined ? "skipped" : "failed", note === undefined ? check.skip : `listed as a known deviation (${note}) but it was skipped (${check.skip}); remove it from knownDeviations`);
        continue;
      }
      let outcome: { status: ConformanceStatus; detail: string };
      try {
        if (c.setupError !== undefined && !(name.startsWith("create:") && c.seedReplies.length > 0)) throw new Fail(c.setupError);
        await check.run(c);
        outcome = { status: "passed", detail: "" };
      } catch (e) {
        if (e instanceof Skip) outcome = { status: "skipped", detail: e.message };
        else outcome = { status: "failed", detail: e instanceof Error ? (e instanceof Fail ? e.message : `threw: ${e.message}`) : String(e) };
      }
      // Whatever a check made and did not remove goes now, so the next check starts from the seed.
      for (const id of [...c.mine]) {
        if (!c.seedIds.has(id)) await c.remove(id).catch(() => undefined);
      }
      if (note !== undefined) {
        if (outcome.status === "passed") outcome = { status: "failed", detail: `listed as a known deviation (${note}) but it now passes; remove it from knownDeviations` };
        else if (outcome.status === "failed") outcome = { status: "deviation", detail: `known deviation: ${note}. ${outcome.detail}` };
        else outcome = { status: "failed", detail: `listed as a known deviation (${note}) but it was skipped (${outcome.detail}); remove it from knownDeviations` };
      }
      push(name, outcome.status, outcome.detail);
    }
  } finally {
    const problems = await cleanup();
    let left = "";
    try {
      const after = await c.list({ limit: 500 });
      const ids = after.status === 200 ? ((after.json as { items?: { id?: unknown }[] }).items ?? []).map((i) => i.id) : [];
      const stray = ids.filter((id) => typeof id === "string" && (c.seedIds.has(id) || everMade.has(id)));
      if (stray.length > 0) problems.push(`${stray.length} record(s) the suite made are still listed`);
      if (cfg.fresh && ids.length > 0 && stray.length === 0) problems.push(`${ids.length} record(s) the suite did not make are listed (an action may have made them)`);
    } catch (e) {
      left = e instanceof Error ? e.message : String(e);
    }
    if (left !== "") problems.push(left);
    const known2 = known.get(CLEANUP_CHECK);
    push(CLEANUP_CHECK, problems.length === 0 ? (known2 === undefined ? "passed" : "failed") : known2 === undefined ? "failed" : "deviation", problems.length === 0 ? (known2 === undefined ? "" : `listed as a known deviation (${known2}) but it now passes`) : problems.join("; "));
  }
  return results;
}

/** The results that fail the run: a check that failed, or a listed deviation that now passes. */
export function failedChecks(results: readonly ConformanceResult[]): ConformanceResult[] {
  return results.filter((r) => r.status === "failed");
}

/** One line per check and a count, for a CI log. */
export function formatConformance(results: readonly ConformanceResult[]): string {
  const tag: Record<ConformanceStatus, string> = { passed: "PASS", failed: "FAIL", skipped: "SKIP", deviation: "KNOWN" };
  const lines = results.map((r) => `${tag[r.status]} ${r.name}${r.detail === "" ? "" : `  <- ${r.detail}`}`);
  const count = (s: ConformanceStatus): number => results.filter((r) => r.status === s).length;
  lines.push("", `${count("passed")} passed, ${count("failed")} failed, ${count("skipped")} skipped, ${count("deviation")} known deviations`);
  return lines.join("\n");
}

/**
 * `runConformance` as a Vitest suite: one `it` per check, named as `conformanceChecks` lists them. The run happens
 * once, before the first test. A skipped check and a known deviation show as skipped, with the reason; a failed
 * check, or a listed deviation that now passes, fails its test.
 */
export function describeConformance(options: ConformanceOptions & { readonly title?: string }): void {
  const checks = plan(options);
  describe(options.title ?? `records protocol: ${options.entity.id}`, () => {
    let results: Map<string, ConformanceResult> | undefined;
    beforeAll(async () => {
      results = new Map((await runConformance(options)).map((r) => [r.name, r]));
    }, 15 * 60_000);
    for (const check of checks) {
      it(check.name, (ctx) => {
        if (check.skip !== undefined && !(options.knownDeviations ?? []).some((d) => d.check === check.name)) return ctx.skip(check.skip);
        const r = results?.get(check.name);
        if (r === undefined) throw new Error("the conformance run did not report this check");
        if (r.status === "skipped") return ctx.skip(r.detail);
        if (r.status === "deviation") return ctx.skip(r.detail);
        if (r.status === "failed") throw new Error(r.detail);
        return undefined;
      });
    }
  });
}
