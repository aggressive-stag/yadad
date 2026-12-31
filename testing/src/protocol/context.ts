// The state one conformance run carries, and the small helpers the checks share.
import type { Condition, EntityDocument, FieldValue, SortSpec } from "@yadad/core";
import type { Http, Reply } from "./http.js";
import type { Analysis, Seeded, Values } from "./seed.js";

/** A check that failed: the message is the detail. */
export class Fail extends Error {}
/** A check that could not run here: the message is the reason. */
export class Skip extends Error {}

export const fail = (message: string): never => {
  throw new Fail(message);
};
export const skip = (reason: string): never => {
  throw new Skip(reason);
};
export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Fail(message);
}

export interface Rec {
  id: string;
  entityId: string;
  entityRevision: number;
  version: string;
  values: Values;
  can?: unknown;
}

export interface ResolvedConfig {
  readonly entity: EntityDocument;
  readonly offers: {
    readonly cursor: boolean;
    /** What `_batch` takes; false when the backend has none. */
    readonly batch: false | { readonly create: boolean; readonly delete: boolean; readonly update: boolean };
    readonly total: boolean;
  };
  /** True when the account was empty at the start, so every record the server lists is the suite's own. */
  readonly fresh: boolean;
  readonly hasCredential: boolean;
  /** The day the seed is built around, when the backend only accepts dates near its own today. */
  readonly todayIso?: string;
  readonly refusals: Refusals | undefined;
  /** `offers.create: false`: nothing is seeded or written, and the reads are checked over what exists. */
  readonly readOnly: boolean;
  /** `offers.delete: false`: a delete is refused, so what the suite makes stays. */
  readonly keeps: boolean;
  readonly textOrder: "runtime" | "bytes";
  readonly unique: readonly string[];
  readonly noEmptyState: Readonly<Record<string, NoEmptyState>>;
  /** Per action id: the input given for it (resolved) and how to make a record it applies to. */
  readonly actions: Readonly<Record<string, ResolvedAction>>;
  readonly parent: { readonly entity: string; readonly field: string; readonly values: Values; readonly entityRevision?: number } | undefined;
  /** A sort that goes through the parent's reference field (card 116); `field` is on the record it points to. */
  readonly viaSort: { readonly via: string; readonly field: string } | undefined;
}

export type NoEmptyState = "refused" | { readonly default: FieldValue };

export interface ResolvedAction {
  /** Undefined when none was given, or when it is a function and no run has called it yet. */
  readonly input?: Values;
  readonly lateInput?: boolean;
  readonly record?: () => Promise<string>;
  readonly release?: (id: string) => Promise<void>;
}

/** A record a caller's function made, and how to give it back. */
export interface Fixture {
  readonly id: string;
  readonly release: ((id: string) => Promise<void>) | undefined;
  /** True when leaving it behind (no release) is expected. */
  readonly mayStay: boolean;
}

/** The most records a read-only run reads: the same cap the client's aggregates have. */
export const READ_CAP = 5000;

export interface Refusals {
  readonly update?: () => Promise<string>;
  readonly delete?: () => Promise<string>;
  readonly actions?: Readonly<Record<string, () => Promise<string>>>;
  readonly release?: (id: string) => Promise<void>;
}

const CODES = ["type", "required", "unknown-property", "invalid-value", "not-found", "conflict", "unauthorized", "forbidden"];

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const isEmptyValue = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

/** Equal as JSON values; numbers compare as numbers, so 16 and 16.0 agree. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  return a === b;
}

export class Ctx {
  /** Every record the suite made and has not yet removed. */
  readonly mine = new Set<string>();
  seed: Rec[] = [];
  seedReplies: Reply[] = [];
  /** The values sent for each seed record, in order. */
  seedSent: Values[] = [];
  readonly seedIds = new Set<string>();
  setupError: string | undefined;
  parentId: string | undefined;
  /** Every `can` a response carried, for the shape check. */
  readonly cans: unknown[] = [];
  readonly fixtures: Fixture[] = [];
  /** Every value written so far to each `unique` field, as JSON. */
  readonly used = new Map<string, Set<string>>();
  #generated = 0;

  constructor(
    readonly cfg: ResolvedConfig,
    readonly http: Http,
    readonly an: Analysis,
  ) {}

  get E(): string {
    return this.cfg.entity.id;
  }
  get rev(): number {
    return this.cfg.entity.revision;
  }
  get parentRef(): { field: string; id: string } | undefined {
    return this.cfg.parent !== undefined && this.parentId !== undefined ? { field: this.cfg.parent.field, id: this.parentId } : undefined;
  }
  /** Every record a complete walk must return: what the suite made, or what was there for a read-only run. */
  known(): ReadonlySet<string> {
    return this.cfg.readOnly ? this.seedIds : this.mine;
  }

  /**
   * `values` with every `unique` field given a value no record has had: the one asked for if it is free,
   * else the next free one of the field's values.
   */
  claim(values: Values): Values {
    if (this.cfg.unique.length === 0) return values;
    const out: Values = { ...values };
    for (const id of this.cfg.unique) {
      const wanted = out[id];
      if (isEmptyValue(wanted)) continue;
      let used = this.used.get(id);
      if (used === undefined) this.used.set(id, (used = new Set()));
      const free = (v: FieldValue | undefined): boolean => v !== undefined && !used.has(JSON.stringify(v));
      let v: FieldValue | undefined = free(wanted) ? wanted : (this.an.pools[id] ?? []).find(free);
      for (let tries = 0; v === undefined && tries < 1000; tries += 1) {
        this.#generated += 1;
        const next = this.an.generate(id, this.#generated);
        if (next === undefined) break;
        if (free(next)) v = next;
      }
      if (v === undefined) fail(`the suite ran out of distinct values for the unique field "${id}". Pass values: { ${id}: [...] } with at least 100.`);
      used.add(JSON.stringify(v));
      out[id] = v!;
    }
    return out;
  }

  get seeded(): Seeded[] {
    return this.seed.map((r) => ({ id: r.id, values: r.values }));
  }

  enc = (s: string): string => encodeURIComponent(s);
  pathOf = (id?: string): string => `/${this.enc(this.E)}${id === undefined ? "" : `/${this.enc(id)}`}`;

  api(method: string, suffix: string, o: { body?: unknown; rawBody?: string; query?: Record<string, string>; anonymous?: boolean } = {}): Promise<Reply> {
    return this.http.send(method, this.pathOf() + suffix, o);
  }

  /** Notes any `can` in a record or list the server sent. */
  note(json: unknown): void {
    const records = isObject(json) && Array.isArray(json["items"]) ? json["items"] : isObject(json) && Array.isArray(json["created"]) ? json["created"] : [json];
    for (const r of records) if (isObject(r) && "can" in r) this.cans.push(r["can"]);
  }

  /** POST a record. A 201 is remembered, so cleanup removes it even if the check throws. */
  async create(values: Values, extra: Record<string, unknown> = {}): Promise<Reply> {
    const reply = await this.api("POST", "", { body: { values, entityRevision: this.rev, ...extra } });
    if (reply.status === 201 && isObject(reply.json) && typeof reply.json["id"] === "string") this.mine.add(reply.json["id"]);
    this.note(reply.json);
    return reply;
  }

  /** A new record of the suite's own, made with the given values over a valid base. */
  async made(values: Values): Promise<Rec> {
    const reply = await this.create(values);
    assert(reply.status === 201, `could not create a record to work on: ${describe(reply)}`);
    return this.record(reply.json);
  }

  /** A seed-shaped record numbered `n` (use n of 100 or more so it cannot collide with the seed). */
  values(n: number): Values {
    return this.claim(this.seedValuesFor(n));
  }
  seedValuesFor!: (n: number) => Values;

  async remove(id: string): Promise<Reply> {
    const reply = await this.api("DELETE", `/${this.enc(id)}`);
    if (reply.status === 204 || reply.status === 404) this.mine.delete(id);
    return reply;
  }

  /** The items that are seed records: the ones whose place in a filter or a sort the runtime can predict. */
  own<T extends { id: string }>(items: readonly T[]): T[] {
    return items.filter((i) => this.seedIds.has(i.id));
  }

  async list(q: { filter?: Condition; sort?: readonly SortSpec[]; offset?: number | string; limit?: number | string; cursor?: string } = {}): Promise<Reply> {
    const query: Record<string, string> = {};
    if (q.filter !== undefined) query["filter"] = JSON.stringify(q.filter);
    if (q.sort !== undefined) query["sort"] = JSON.stringify(q.sort);
    if (q.offset !== undefined) query["offset"] = String(q.offset);
    if (q.limit !== undefined) query["limit"] = String(q.limit);
    if (q.cursor !== undefined) query["cursor"] = q.cursor;
    const reply = await this.api("GET", "", { query });
    this.note(reply.json);
    return reply;
  }

  /** A 200 list as `{ items, total, next }`, or a failure that says what came back. */
  page(reply: Reply): { items: Rec[]; total: number | undefined; next: string | null } {
    assert(reply.status === 200, `expected 200, got ${describe(reply)}`);
    const j = reply.json;
    assert(isObject(j) && Array.isArray(j["items"]), `the list body has no items array: ${describe(reply)}`);
    const items = (j["items"] as unknown[]).map((r) => this.record(r));
    const total = j["total"];
    assert(total === undefined || (typeof total === "number" && Number.isInteger(total) && total >= 0), `total is not a whole number: ${JSON.stringify(total)}`);
    const next = j["next"];
    assert(next === undefined || next === null || typeof next === "string", `next is neither a string nor null: ${JSON.stringify(next)}`);
    return { items, total: total as number | undefined, next: (next ?? null) as string | null };
  }

  /** Every record the server lists for the query (one request of 500), each shape-checked. */
  async listAll(q: { filter?: Condition; sort?: readonly SortSpec[] } = {}): Promise<Rec[]> {
    if (!this.cfg.readOnly) return this.page(await this.list({ ...q, limit: 500 })).items;
    // A read-only run looks at an account it did not fill, so one page may not hold it all.
    const all: Rec[] = [];
    let cursor: string | undefined;
    for (;;) {
      const at = this.cfg.offers.cursor ? (cursor === undefined ? {} : { cursor }) : { offset: all.length };
      const p = this.page(await this.list({ ...q, ...at, limit: 500 }));
      all.push(...p.items);
      if (all.length > READ_CAP) fail(`more than ${READ_CAP} records: point the read-only run at a smaller account`);
      if (this.cfg.offers.cursor ? p.next === null : p.items.length < 500) return all;
      cursor = p.next ?? undefined;
    }
  }

  /** The shape of one Record, shared by every response that carries one. */
  record(json: unknown, what = "record"): Rec {
    assert(isObject(json), `the ${what} is not a JSON object`);
    const bad = (k: string): never => fail(`the ${what} has a missing or wrong "${k}": ${JSON.stringify(json[k])?.slice(0, 80)}`);
    if (typeof json["id"] !== "string" || json["id"] === "") bad("id");
    if (json["entityId"] !== this.E) bad("entityId");
    if (!Number.isInteger(json["entityRevision"])) bad("entityRevision");
    if (typeof json["version"] !== "string") bad("version");
    if (!isObject(json["values"])) bad("values");
    return json as unknown as Rec;
  }

  /** `reply` must be this status with the protocol's error body. `path` is exact; `pathStarts` is a prefix. */
  expectError(reply: Reply, status: number, o: { code?: string; path?: string; pathStarts?: string } = {}): Record<string, unknown> {
    assert(reply.status === status, `expected ${status}, got ${describe(reply)}`);
    const j = reply.json;
    const errors = isObject(j) ? j["errors"] : undefined;
    assert(Array.isArray(errors) && errors.length > 0, `the ${status} body has no errors list: ${describe(reply)}`);
    for (const e of errors as unknown[]) {
      assert(isObject(e) && typeof e["path"] === "string" && typeof e["code"] === "string" && typeof e["message"] === "string" && typeof e["hint"] === "string", `an error lacks path, code, message or hint: ${JSON.stringify(e)?.slice(0, 160)}`);
      assert(CODES.includes((e as { code: string }).code), `unknown error code "${(e as { code: string }).code}"`);
    }
    const first = (errors as { path: string; code: string }[])[0]!;
    if (o.code !== undefined) assert(first.code === o.code, `expected code ${o.code}, got ${first.code}`);
    if (o.path !== undefined) assert(first.path === o.path, `expected path ${JSON.stringify(o.path)}, got ${JSON.stringify(first.path)}`);
    if (o.pathStarts !== undefined) assert(first.path.startsWith(o.pathStarts), `expected a path starting ${JSON.stringify(o.pathStarts)}, got ${JSON.stringify(first.path)}`);
    return j as Record<string, unknown>;
  }

  /** A change to one field that the entity accepts and the record does not hold yet. `n` picks which change. */
  patchFor(rec: Pick<Rec, "values">, n = 0): Values {
    if (this.cfg.readOnly) {
      // Only ever sent to a record that must refuse it: another record's value, or no change at all.
      for (const f of this.cfg.entity.fields) {
        if (f.readOnly === true) continue;
        const other = this.seed.find((r) => !isEmptyValue(r.values[f.id]) && !sameValue(r.values[f.id], rec.values[f.id]));
        if (other !== undefined) return { [f.id]: other.values[f.id]! };
      }
      return {};
    }
    for (const info of Object.values(this.an.roles)) {
      const options = info.values.filter((v) => !sameValue(v, rec.values[info.field.id]));
      if (options.length > n) return this.claim({ [info.field.id]: options[n]! });
    }
    return fail("the suite found no field it can change to a second valid value");
  }

  /** A field and a value the entity refuses, for the 400 checks. */
  invalidValue(): { field: string; value: FieldValue | Record<string, unknown> } {
    const wrong: Record<string, FieldValue> = { text: 12345, number: "not a number", boolean: "yes", select: "zz-not-an-option", date: "not-a-date", datetime: "2031-03-01 12:00", tags: "red", time: "25:99" };
    for (const f of this.cfg.entity.fields) {
      if (f.readOnly === true || f.type === "reference") continue;
      return { field: f.id, value: wrong[f.type]! };
    }
    return fail("the entity has no field the suite can send a wrong value to");
  }

  async untouched(rec: Rec, why: string): Promise<void> {
    const reply = await this.api("GET", `/${this.enc(rec.id)}`);
    assert(reply.status === 200, `${why}: the record was gone afterwards (${describe(reply)})`);
    const now = this.record(reply.json);
    assert(now.version === rec.version && Object.entries(rec.values).every(([k, v]) => sameValue(now.values[k], v)), `${why}: the record changed`);
  }
}

/** A short, credential-free description of a reply for a failure message. */
export function describe(reply: Reply): string {
  return `${reply.status} ${reply.text.slice(0, 200)}`;
}
