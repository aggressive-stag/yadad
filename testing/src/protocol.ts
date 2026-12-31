// @yadad/testing/protocol: checks that a backend speaks docs/records-protocol.md, over HTTP.
// It imports the runtime (for the expected answers) and Vitest (for `describeConformance`), and nothing
// that needs React or a DOM, so a backend's CI can run it on plain Node.
import type { EntityDocument, FieldValue } from "@yadad/core";
import { beforeAll, describe, it } from "vitest";
import { buildChecks, type Check } from "./protocol/checks.js";
import { Ctx, Fail, READ_CAP, Skip, type Refusals, type ResolvedAction, type ResolvedConfig } from "./protocol/context.js";
import { readOnlyChecks } from "./protocol/read-only.js";
import { Http, type ConformanceCredential } from "./protocol/http.js";
import { analyze, SEED_COUNT, seedValues, type Analysis, type Values } from "./protocol/seed.js";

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

/** What the suite needs to run an action that a made-up record or input cannot. */
export interface ConformanceAction {
  /** Input values by input id, over the ones the suite makes up: a real username, a date that fits. */
  readonly input?: Later<Readonly<Record<string, FieldValue>>>;
  /** Makes (or names) a record the action applies to, and returns its id. The action runs on it once. */
  readonly record?: () => Promise<string>;
  /** Called with that id afterwards, so the backend can remove it. */
  readonly release?: (id: string) => Promise<void>;
}

/** What `null` does to a field that cannot be empty: refused with a 400, or the default is put back. */
export type ConformanceNoEmptyState = "refused" | { readonly default: FieldValue };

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
   * A sort that goes through a reference (card 116): the suite checks the server accepts a sort by a field
   * of the record the reference points to, and refuses the malformed ones. `via` names the reference field
   * the suite fills — the one `parent` points at — and `field` a field of the record it points to. Needs
   * `parent`: the suite seeds one parent record and every row points at it, so every row's sort key reads
   * the parent's value and the order check is the tie check. The server holds `field` to the target
   * entity's own document, which the suite does not have.
   */
  readonly viaSort?: { readonly via: string; readonly field: string };
  /**
   * For a backend that accepts only dates near its own today: the zone its today is in (an IANA name, "UTC" for
   * most). The seed then uses the days around that today, and the run waits out a midnight in that zone if one is
   * close (within 90 seconds, either side), so it cannot fail because the day changed halfway. Without it the
   * seed uses fixed dates in 2031, and no check depends on a time zone.
   */
  readonly today?: { readonly zone: string };
  /**
   * What the backend offers. `cursor`: pages by `cursor` and `next` (default false: it pages by offset).
   * `batch` (default true): `_batch` creates, deletes and updates. `false`: there is none. An object says which of the
   * three it takes (each default true), e.g. `{ create: false, delete: false }` for updates only: a create or a delete
   * in a batch is then checked to be refused. `total` (default true unless `cursor`).
   * `delete: false` (default true): records are never deleted; a delete is checked to be a 403, and what the suite makes stays.
   * `create: false` (default true): the entity takes no create (computed, or a single record). Nothing is written: the
   * reads are checked over the records that are there.
   */
  readonly offers?: { readonly cursor?: boolean; readonly batch?: boolean | { readonly create?: boolean; readonly delete?: boolean; readonly update?: boolean }; readonly total?: boolean; readonly create?: boolean; readonly delete?: boolean };
  /** Fields no two records may share a value of. Every record the suite writes gets its own, and a duplicate is checked to be refused. */
  readonly unique?: readonly string[];
  /** By action id: input values and a record to run it on. */
  readonly actions?: Readonly<Record<string, ConformanceAction>>;
  /** By field id: a field that cannot hold empty, and what the server does with `null`. */
  readonly noEmptyState?: Readonly<Record<string, ConformanceNoEmptyState>>;
  /** How the server orders texts: as the runtime does (default), or by the bytes of their UTF-8. */
  readonly textOrder?: "runtime" | "bytes";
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

/** Throws for options that name nothing or could have no effect, before any request. */
function validateOptions(o: ConformanceOptions): void {
  const fields = new Map(o.entity.fields.map((f) => [f.id, f]));
  const writable = (option: string, id: string): void => {
    const f = fields.get(id);
    if (f === undefined || f.readOnly === true) throw new Error(`${option} names "${id}", which is not a writable field of ${o.entity.id}`);
  };
  if (o.offers?.create === false) {
    const idle = [
      o.parent !== undefined && "parent", o.unique !== undefined && "unique", o.noEmptyState !== undefined && "noEmptyState", o.today !== undefined && "today",
      o.values !== undefined && "values",
      Object.values(o.actions ?? {}).some((a) => a.record !== undefined) && "actions.record",
    ].filter((s) => s !== false);
    if (idle.length > 0) throw new Error(`With offers.create false nothing is written, so these options would do nothing: ${idle.join(", ")}`);
  }
  for (const id of o.unique ?? []) writable("unique", id);
  for (const id of Object.keys(o.noEmptyState ?? {})) {
    writable("noEmptyState", id);
    if (fields.get(id)!.required === true) throw new Error(`noEmptyState names "${id}", which is required: the suite never sends null to a required field`);
  }
  for (const [id, opt] of Object.entries(o.actions ?? {})) {
    const action = o.entity.actions?.find((a) => a.id === id);
    if (action === undefined) throw new Error(`actions names "${id}", which is not an action of ${o.entity.id}`);
    if (typeof opt.input === "object") knownInputs(id, action.input ?? [], opt.input);
  }
  if (o.viaSort !== undefined) {
    if (o.parent === undefined) throw new Error("viaSort needs parent: the suite seeds the record the rows point at, and every row's sort key reads it");
    if (o.viaSort.via !== o.parent.field) throw new Error(`viaSort.via must be "${o.parent.field}", the reference field the suite fills; it names "${o.viaSort.via}"`);
    if (fields.get(o.viaSort.via)?.type !== "reference") throw new Error(`viaSort.via names "${o.viaSort.via}", which is not a reference field of ${o.entity.id}`);
  }
}

function knownInputs(action: string, declared: readonly { readonly id: string }[], given: Readonly<Record<string, FieldValue>>): void {
  for (const id of Object.keys(given)) if (!declared.some((f) => f.id === id)) throw new Error(`actions.${action}.input names "${id}", which the action does not declare`);
}

/** The action options with their input as it is known now: a function's only once it was called. */
function actionsOf(o: ConformanceOptions, resolved: Readonly<Record<string, Values>>): Record<string, ResolvedAction> {
  return Object.fromEntries(
    Object.entries(o.actions ?? {}).map(([id, a]): [string, ResolvedAction] => {
      const input = resolved[id] ?? (typeof a.input === "object" ? { ...a.input } : undefined);
      return [id, {
        ...(input === undefined ? (a.input === undefined ? {} : { lateInput: true }) : { input }),
        ...(a.record === undefined ? {} : { record: a.record }),
        ...(a.release === undefined ? {} : { release: a.release }),
      }];
    }),
  );
}

/** Which of the three `_batch` takes, or false for none. */
function batchOf(offered: NonNullable<ConformanceOptions["offers"]>["batch"]): ResolvedConfig["offers"]["batch"] {
  if (offered === false) return false;
  const of = typeof offered === "object" ? offered : {};
  return { create: of.create !== false, delete: of.delete !== false, update: of.update !== false };
}

function resolve(o: ConformanceOptions, fresh: boolean, inputs: Readonly<Record<string, Values>> = {}): ResolvedConfig {
  const cursor = o.offers?.cursor === true;
  return {
    entity: o.entity,
    offers: { cursor, batch: batchOf(o.offers?.batch), total: o.offers?.total ?? !cursor },
    fresh,
    readOnly: o.offers?.create === false,
    keeps: o.offers?.delete === false,
    textOrder: o.textOrder ?? "runtime",
    unique: o.unique ?? [],
    noEmptyState: o.noEmptyState ?? {},
    actions: actionsOf(o, inputs),
    hasCredential: o.credential !== undefined,
    refusals: o.refusals as Refusals | undefined,
    parent: o.parent === undefined ? undefined : { entity: o.parent.entity, field: o.parent.field, values: { ...o.parent.values }, ...(o.parent.entityRevision === undefined ? {} : { entityRevision: o.parent.entityRevision }) },
    viaSort: o.viaSort === undefined ? undefined : { via: o.viaSort.via, field: o.viaSort.field },
  };
}

/** The day `now` falls on in `zone`, and how many seconds of that day have passed. */
function dayIn(now: Date, zone: string): { iso: string; seconds: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string): string => parts.find((p) => p.type === t)!.value;
  return { iso: `${get("year")}-${get("month")}-${get("day")}`, seconds: Number(get("hour")) * 3600 + Number(get("minute")) * 60 + Number(get("second")) };
}

function analysisOf(o: ConformanceOptions, todayIso: string | undefined): Analysis {
  // A read-only run writes no values, and takes what it compares from the records that are there.
  if (o.offers?.create === false) return { roles: {}, base: {}, pools: {}, generate: () => undefined };
  const an = analyze({
    entity: o.entity,
    ...(o.fields === undefined ? {} : { fields: o.fields }),
    ...(o.values === undefined ? {} : { values: o.values }),
    ...(o.parent === undefined ? {} : { parentField: o.parent.field }),
    ...(o.unique === undefined ? {} : { unique: o.unique }),
    ...(o.noEmptyState === undefined ? {} : { pooled: o.entity.fields.filter((f) => f.id in o.noEmptyState! || (f.required !== true && f.readOnly !== true && f.type !== "reference")).map((f) => f.id) }),
    ...(todayIso === undefined ? {} : { todayIso }),
  });
  if (an.problem !== undefined) throw new Error(an.problem);
  return an;
}

function checksFor(o: ConformanceOptions, cfg: ResolvedConfig, an: Analysis): Check[] {
  const checks = buildChecks(cfg, an);
  return cfg.readOnly ? readOnlyChecks(checks, cfg, o.fields ?? {}) : checks;
}

function plan(o: ConformanceOptions): Check[] {
  validateOptions(o);
  const cfg = resolve(o, true);
  const an = analysisOf(o, o.today === undefined ? undefined : dayIn(new Date(), o.today.zone).iso);
  const checks = checksFor(o, cfg, an);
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
 * It WRITES AND DELETES records on the server it is pointed at (unless `offers.create` is false, which only reads): it makes a seed of records of the entity (and a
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
  const an = analysisOf(options, todayIso);
  const readOnly = options.offers?.create === false;

  // Refuse to write into an account that holds records already.
  const probe = new Ctx(resolve(options, true), http, an);
  const first = await probe.list({ limit: 1 });
  if (first.status === 401 || first.status === 403) throw new Error(`The backend refused the credential (${first.status}) on a read of ${options.entity.id}. Pass the header of a signed-in test account.`);
  if (first.status !== 200) throw new Error(`The backend answered ${first.status} to a list of ${options.entity.id}: ${http.scrub(first.text.slice(0, 160))}`);
  const body = first.json as { items?: unknown[]; total?: unknown } | undefined;
  const held = typeof body?.total === "number" ? body.total : (body?.items?.length ?? 0);
  if (readOnly) {
    if (held === 0) throw new Error(`There is no ${options.entity.id} record. A run with offers.create false reads what is there, so point it at an account that holds some.`);
    if (held > READ_CAP) throw new Error(`The account holds ${held} ${options.entity.id} records; a read-only run reads at most ${READ_CAP}.`);
  } else if (held > 0 && options.allowExistingRecords !== true) {
    throw new Error(`The account already holds ${held} ${options.entity.id} record(s). The suite writes and deletes records, so it refuses to start here. Use a fresh test account, or set allowExistingRecords: true if every record there may stay as it is.`);
  }
  if (!readOnly && held > 400) throw new Error(`The account holds ${held} ${options.entity.id} records; with allowExistingRecords the suite needs fewer than 400.`);
  const inputs: Record<string, Values> = {};
  for (const [id, a] of Object.entries(options.actions ?? {})) {
    if (a.input === undefined) continue;
    inputs[id] = { ...(await later(a.input)) };
    knownInputs(id, options.entity.actions!.find((x) => x.id === id)!.input ?? [], inputs[id]);
  }
  // A read-only run takes what is there as its seed, so every listed record is one it knows.
  const cfg: ResolvedConfig = { ...resolve(options, readOnly || held === 0, inputs), ...(todayIso === undefined ? {} : { todayIso }) };
  const live = checksFor(options, cfg, an);

  const c = new Ctx(cfg, http, an);
  c.seedValuesFor = (n) => seedValues(an, n, c.parentRef);
  const results: ConformanceResult[] = [];
  const push = (name: string, status: ConformanceStatus, detail: string): void => {
    results.push({ name, ok: status === "passed", status, detail: http.scrub(detail) });
  };
  const everMade = new Set<string>();
  /** Records a never-deleted entity keeps, and what else the cleanup has to say. */
  const kept: string[] = [];
  const remarks: string[] = [];
  const cleanup = async (): Promise<string[]> => {
    const problems: string[] = [];
    for (const id of [...c.mine]) {
      try {
        const r = await c.remove(id);
        if (cfg.keeps) {
          // Refused is what the option promises; a delete that works says the option is wrong.
          if (r.status === 403) kept.push(id);
          else if (r.status === 204) problems.push(`${id}: the record was deleted, but offers.delete is false`);
          else if (r.status !== 404) problems.push(`${id}: delete answered ${r.status}, not 403`);
        } else if (r.status !== 204 && r.status !== 404) problems.push(`${id}: delete answered ${r.status}`);
      } catch (e) {
        problems.push(`${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (c.parentId !== undefined && options.parent !== undefined) {
      try {
        const r = await http.send("DELETE", `/${encodeURIComponent(options.parent.entity)}/${encodeURIComponent(c.parentId)}`);
        if (r.status === 204 || r.status === 404) c.parentId = undefined;
        else if (cfg.keeps) remarks.push(`the parent ${options.parent.entity} record stays too (delete answered ${r.status})`);
        else problems.push(`parent ${options.parent.entity}: delete answered ${r.status}`);
      } catch (e) {
        problems.push(`parent: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    for (const { id, release } of c.fixtures) {
      try {
        await release?.(id);
      } catch (e) {
        problems.push(`release ${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return problems;
  };

  try {
    // setup: the parent, then the seed (a read-only run takes the records that are there)
    let cut = false;
    try {
      if (readOnly) {
        c.seed = await c.listAll();
        for (const r of c.seed) c.seedIds.add(r.id);
        if (c.seedIds.size !== c.seed.length) c.setupError = "the list returned a record twice";
      }
      if (options.parent !== undefined) {
        const r = await http.send("POST", `/${encodeURIComponent(options.parent.entity)}`, { body: { values: options.parent.values, entityRevision: options.parent.entityRevision ?? 1 } });
        const id = (r.json as { id?: unknown } | undefined)?.id;
        if (r.status !== 201 || typeof id !== "string") throw new Error(`the parent record was refused: ${r.status} ${r.text.slice(0, 160)}`);
        c.parentId = id;
      }
      for (let i = 0; !readOnly && i < SEED_COUNT; i += 1) {
        const values = c.claim(seedValues(an, i, c.parentRef));
        c.seedSent.push(values);
        const reply = await c.create(values);
        c.seedReplies.push(reply);
        if (reply.status === 201) {
          const rec = c.record(reply.json);
          c.seed.push(rec);
          c.seedIds.add(rec.id);
        }
      }
      if (!readOnly && c.seed.length < SEED_COUNT) c.setupError = `only ${c.seed.length} of ${SEED_COUNT} seed records could be created, so the other checks cannot run (see the create check)`;
    } catch (e) {
      cut = true;
      c.setupError = `setup failed: ${e instanceof Error ? e.message : String(e)}`;
    }
    for (const id of c.mine) everMade.add(id);

    // The can shape is judged last, when every record that carries one has been seen. An entity whose records stay
    // is read before anything else is added to it, so the reads see the seed alone.
    const rank = (check: Check): number => (check.name.startsWith("can: a can") ? 2 : cfg.keeps && /^(paging|cursor|filter|sort):/.test(check.name) ? 0 : 1);
    const reported = new Map<string, () => void>();
    for (const check of [...live].sort((a, b) => rank(a) - rank(b))) {
      const name = check.name;
      const say = (status: ConformanceStatus, detail: string): void => void reported.set(name, () => push(name, status, detail));
      const note = known.get(name);
      if (check.skip !== undefined) {
        say(note === undefined ? "skipped" : "failed", note === undefined ? check.skip : `listed as a known deviation (${note}) but it was skipped (${check.skip}); remove it from knownDeviations`);
        continue;
      }
      let outcome: { status: ConformanceStatus; detail: string };
      try {
        if (c.setupError !== undefined && !(name.startsWith("create:") && !cut && c.seedReplies.length > 0)) throw new Fail(c.setupError);
        const seen = await check.run(c);
        outcome = { status: "passed", detail: [check.note, seen].filter(Boolean).join("; ") };
      } catch (e) {
        if (e instanceof Skip) outcome = { status: "skipped", detail: e.message };
        else outcome = { status: "failed", detail: e instanceof Error ? (e instanceof Fail ? e.message : `threw: ${e.message}`) : String(e) };
        if (check.note !== undefined) outcome = { status: outcome.status, detail: `${outcome.detail} (${check.note})` };
      }
      // Whatever a check made and did not remove goes now, so the next check starts from the seed.
      for (const id of [...c.mine]) {
        if (!cfg.keeps && !c.seedIds.has(id)) await c.remove(id).catch(() => undefined);
      }
      if (note !== undefined) {
        if (outcome.status === "passed") outcome = { status: "failed", detail: `listed as a known deviation (${note}) but it now passes; remove it from knownDeviations` };
        else if (outcome.status === "failed") outcome = { status: "deviation", detail: `known deviation: ${note}. ${outcome.detail}` };
        else outcome = { status: "failed", detail: `listed as a known deviation (${note}) but it was skipped (${outcome.detail}); remove it from knownDeviations` };
      }
      say(outcome.status, outcome.detail);
    }
    for (const check of live) reported.get(check.name)!();
  } finally {
    const problems = await cleanup();
    let left = "";
    try {
      const after = await c.list({ limit: 500 });
      const ids = after.status === 200 ? ((after.json as { items?: { id?: unknown }[] }).items ?? []).map((i) => i.id) : [];
      const mayStay = new Set<unknown>(c.fixtures.filter((f) => f.mayStay && f.release === undefined).map((f) => f.id));
      const stray = ids.filter((id) => typeof id === "string" && (c.seedIds.has(id) || everMade.has(id)));
      const others = ids.filter((id) => !mayStay.has(id));
      if (cfg.readOnly) remarks.push("offers.create is false: the suite made nothing");
      else if (cfg.keeps) remarks.push(`offers.delete is false: ${kept.length} record(s) the suite made stay in the account`);
      else {
        if (stray.length > 0) problems.push(`${stray.length} record(s) the suite made are still listed`);
        if (cfg.fresh && others.length > 0 && stray.length === 0) problems.push(`${others.length} record(s) the suite did not make are listed (an action may have made them)`);
        if (others.length < ids.length) remarks.push("a record an actions.record made was left: it has no release");
      }
    } catch (e) {
      left = e instanceof Error ? e.message : String(e);
    }
    if (left !== "") problems.push(left);
    const known2 = known.get(CLEANUP_CHECK);
    push(CLEANUP_CHECK, problems.length === 0 ? (known2 === undefined ? "passed" : "failed") : known2 === undefined ? "failed" : "deviation", problems.length === 0 ? (known2 === undefined ? remarks.join("; ") : `listed as a known deviation (${known2}) but it now passes`) : [...problems, ...remarks].join("; "));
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
