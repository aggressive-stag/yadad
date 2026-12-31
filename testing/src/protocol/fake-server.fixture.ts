// An in-process records server for the suite's own tests. It follows docs/records-protocol.md, and each named
// FAULT makes it wrong in exactly one way, so a test can show that the check meant to catch that fault does.
// It is a test fixture: it is not exported and not published.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Condition, EntityDocument, FieldValue, SortSpec } from "@yadad/core";
import { compareFieldValues, evaluateCondition, validateRecord } from "@yadad/runtime";

type Values = Record<string, FieldValue>;
interface Row { id: string; entity: string; seq: number; version: number; revision: number; values: Values; refuse: Set<string> }
interface Err { path: string; code: string; message: string; hint: string }

class Problem extends Error {
  constructor(readonly status: number, readonly errors: Err[], readonly extra: object = {}) {
    super(errors[0]?.message ?? "error");
  }
}
const problem = (status: number, path: string, code: string, message = "Something is wrong.", extra: object = {}): never => {
  throw new Problem(status, [{ path, code, message, hint: "Fix the request." }], extra);
};

export interface FakeOptions {
  readonly entities: readonly EntityDocument[];
  /** Fault ids; `name:arg` for a fault that applies to one field type or action. */
  readonly faults?: readonly string[];
  readonly credential?: { header: string; value: string };
  readonly cursor?: boolean;
  readonly batch?: boolean;
  /** What `_batch` refuses with a 403, e.g. a server that only updates there. */
  readonly batchRefuses?: readonly ("create" | "delete" | "update")[];
  /** Every record has one version, that of the last write: a list stored together. */
  readonly listVersion?: boolean;
  /** Names the entity ids whose records exist before the run (rows made by hand). */
  readonly preload?: { entity: string; values: Values }[];
  /** Entity ids whose records are never deleted: a delete is a 403 and every record says `can.delete: false`. */
  readonly neverDeleted?: readonly string[];
  /** Entity ids that take no create: every POST is a 403. */
  readonly noCreate?: readonly string[];
  /** Fields no two records may share a value of (compared as stored). */
  readonly unique?: readonly string[];
  /** Read-only field id to the field its value is derived from. */
  readonly derived?: Readonly<Record<string, string>>;
  /** Fields that cannot hold empty: `null` is refused, or puts the default back. */
  readonly nulls?: Readonly<Record<string, "refused" | { readonly default: FieldValue }>>;
  /** By action id: the input it insists on, and the records it applies to. */
  readonly needs?: Readonly<Record<string, { readonly input?: Values; readonly record?: (values: Values) => boolean }>>;
  /** Send `can` only on a record that refuses something. */
  readonly quietCan?: boolean;
}

export interface Fake {
  readonly baseUrl: string;
  readonly close: () => Promise<void>;
  /** Records of an entity, as stored. */
  readonly rows: (entity: string) => Row[];
  /** Makes a record the credential may not change, in the way a backend would on its own. */
  readonly refused: (entity: string, values: Values, refuses: string[]) => string;
  /** Every request body the server received. */
  readonly received: string[];
  /** Every body the server answered, for scanning. */
  readonly sent: string[];
  /** The number of requests, by "METHOD path". */
  readonly requests: string[];
}

const isEmpty = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
const plain = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export async function startFake(o: FakeOptions): Promise<Fake> {
  const F = new Set(o.faults ?? []);
  const entities = new Map(o.entities.map((e) => [e.id, e]));
  const rows = new Map<string, Row[]>();
  let seq = 0;
  let calls = 0;
  const sent: string[] = [];
  const requests: string[] = [];
  const received: string[] = [];
  const list = (entity: string): Row[] => {
    if (!rows.has(entity)) rows.set(entity, []);
    return rows.get(entity)!;
  };
  const add = (entity: string, values: Values, revision = 1, refuse: string[] = []): Row => {
    seq += 1;
    const r: Row = { id: `r${seq}`, entity, seq, version: 1, revision, values: { ...values }, refuse: new Set(refuse) };
    list(entity).push(r);
    return r;
  };
  for (const p of o.preload ?? []) add(p.entity, p.values);
  const fieldType = (e: EntityDocument, id: string | undefined): string => e.fields.find((f) => f.id === id)?.type ?? "text";
  /** The entity a sort key reads: the row's own, or the one its `via` reference points to (card 116). */
  const sortEntity = (e: EntityDocument, s: SortSpec): EntityDocument | undefined => {
    if (s.via === undefined) return e;
    const viaField = e.fields.find((f) => f.id === s.via);
    return viaField?.type === "reference" ? entities.get(viaField.entity) : undefined;
  };
  /** The value a sort key compares: the row's own field, or `field` on the record its `via` points to (card 116). An empty or missing reference reads empty. */
  const sortValue = (e: EntityDocument, row: Row, s: SortSpec): FieldValue | undefined => {
    if (s.via === undefined) return row.values[s.field];
    const viaField = e.fields.find((f) => f.id === s.via);
    if (viaField?.type !== "reference") return undefined;
    const id = row.values[s.via];
    if (typeof id !== "string" || id === "") return undefined;
    return list(viaField.entity).find((r) => r.id === id)?.values[s.field];
  };
  const has = (name: string, arg?: string): boolean => F.has(arg === undefined ? name : `${name}:${arg}`);

  let writes = 0;
  const versionOf = (r: Row): string => (o.listVersion === true ? String(writes) : has("version-by-length") ? String(JSON.stringify(r.values).length) : String(r.version));
  const canOf = (r: Row): object => (has("can-malformed") ? { update: "no" } : { update: !r.refuse.has("update"), delete: !r.refuse.has("delete"), actions: Object.fromEntries([...r.refuse].filter((x) => x.startsWith("action:")).map((x) => [x.slice(7), false])) });
  const keeps = (entity: string): boolean => o.neverDeleted?.includes(entity) === true;
  const derived = (values: Values): Values => {
    const out2: Values = { ...values };
    for (const [to, from] of Object.entries(o.derived ?? {})) if (!isEmpty(values[from])) out2[to] = `#${String(values[from])}`;
    return out2;
  };
  /** A create leaves no field that cannot be empty without its default. */
  const defaulted = (e: EntityDocument, values: Values): Values => {
    const out2: Values = { ...values };
    for (const f of e.fields) {
      const state = o.nulls?.[f.id];
      if (typeof state === "object" && out2[f.id] === undefined) out2[f.id] = state.default;
      if (state === "refused" && out2[f.id] === undefined) out2[f.id] = false;
    }
    return out2;
  };
  const checkUnique = (e: EntityDocument, values: Values, prefix: string, self?: Row): void => {
    if (has("unique-ignored")) return;
    for (const f of o.unique ?? []) {
      if (!isEmpty(values[f]) && list(e.id).some((r) => r !== self && r.values[f] === values[f])) problem(409, has("unique-wrong-path") ? "" : `${prefix}/${f}`, "conflict", "That name is taken.");
    }
  };
  const out = (r: Row): object => {
    const rec: Record<string, unknown> = { id: r.id, entityId: r.entity, entityRevision: r.revision, version: versionOf(r), values: derived(r.values), can: canOf(r) };
    if (keeps(r.entity) && !has("keep-can-true") && !has("can-malformed")) rec["can"] = { ...(rec["can"] as object), delete: false };
    if (o.quietCan === true && r.refuse.size === 0) delete rec["can"];
    if (has("create-no-version")) delete rec["version"];
    return rec;
  };

  const validate = (e: EntityDocument, values: Values, prefix: string, o2: { skipRequired?: boolean } = {}): void => {
    if (has("no-type-check")) return;
    const errors = validateRecord(e, values, { mode: "write" })
      .filter((x) => !(o2.skipRequired === true && x.code === "required"))
      .map((x) => ({ path: prefix + x.path, code: x.code, message: x.message, hint: x.hint ?? "Fix it." }));
    for (const f of e.fields) {
      const v = values[f.id];
      if (f.type === "reference" && typeof v === "string" && !list(f.entity).some((r) => r.id === v)) errors.push({ path: `${prefix}/${f.id}`, code: "invalid-value", message: "No such record.", hint: "Pick one." });
    }
    if (errors.length > 0) throw new Problem(400, errors);
  };

  // ---- filters
  const checkCond = (e: EntityDocument, c: Condition, path: string): void => {
    const op = (c as { op: string }).op;
    if (["and", "or"].includes(op)) (c as unknown as { conditions: Condition[] }).conditions.forEach((x, i) => checkCond(e, x, `${path}/conditions/${i}`));
    else if (op === "not") checkCond(e, (c as unknown as { condition: Condition }).condition, `${path}/condition`);
    else {
      if (!["eq", "neq", "gt", "gte", "lt", "lte", "in", "contains", "empty", "notEmpty"].includes(op) && !(has("viewerin-accepted") && op === "viewerIn") && !has("unknown-op-200")) problem(400, `${path}/op`, "invalid-value", `No operator ${op}.`);
      const field = (c as { field?: string }).field;
      if (field !== undefined && !e.fields.some((f) => f.id === field) && !has("unknown-field-filter-ignored")) problem(400, `${path}/field`, "invalid-value", `No field ${field}.`);
    }
  };
  const test = (e: EntityDocument, c: Condition, v: Values): boolean => {
    const op = (c as { op: string }).op;
    if (op === "and") return has("and-as-or") ? (c as unknown as { conditions: Condition[] }).conditions.some((x) => test(e, x, v)) : (c as unknown as { conditions: Condition[] }).conditions.every((x) => test(e, x, v));
    if (op === "or") return has("or-as-and") ? (c as unknown as { conditions: Condition[] }).conditions.every((x) => test(e, x, v)) : (c as unknown as { conditions: Condition[] }).conditions.some((x) => test(e, x, v));
    if (op === "not") {
      const inner = (c as unknown as { condition: Condition }).condition;
      if (has("not-ignored")) return test(e, inner, v);
      if (has("nested-not-dropped") && ((inner as { op: string }).op === "and" || (inner as { op: string }).op === "or")) return test(e, inner, v);
      if (has("not-skips-empty")) {
        const f = (inner as { field?: string }).field;
        if (f !== undefined && isEmpty(v[f])) return false;
      }
      return !test(e, inner, v);
    }
    const field = (c as { field: string }).field;
    const type = fieldType(e, field);
    const val = v[field];
    const x = c as unknown as { value: FieldValue & unknown; values: unknown[] };
    const f = (name: string): boolean => has(name, type);
    switch (op) {
      case "eq":
        if (f("eq-never")) return false;
        if (f("eq-ci") && typeof val === "string" && typeof x.value === "string") return plain(val) === plain(x.value);
        if (has("eq-false-matches-empty") && x.value === false && isEmpty(val)) return true;
        if (has("zero-is-empty") && x.value === 0 && isEmpty(val)) return true;
        if (has("eq-true-never") && x.value === true) return false;
        break;
      case "neq":
        if (f("neq-skips-empty") && isEmpty(val)) return false;
        if (has("neq-true-skips-false") && x.value === true && val === false) return false;
        break;
      case "in":
        if (f("in-first-only")) return Array.isArray(val) ? val[0] === x.values[0] : val === x.values[0];
        if (has("in-first-element", type) && Array.isArray(val)) return x.values.includes(val[0]);
        break;
      case "contains":
        if (f("contains-case") && typeof val === "string") return val.includes(String(x.value));
        if (has("contains-accent-blind") && typeof val === "string") return plain(val).includes(plain(String(x.value)));
        if (has("contains-ascii-lower") && typeof val === "string") return val.replace(/[A-Z]/g, (m) => m.toLowerCase()).includes(String(x.value).replace(/[A-Z]/g, (m) => m.toLowerCase()));
        if (has("tags-contains-ci") && Array.isArray(val)) return val.some((t) => t.toLowerCase() === String(x.value).toLowerCase());
        if (has("tags-contains-substring") && Array.isArray(val)) return val.some((t) => t.includes(String(x.value)));
        break;
      case "empty":
        if (f("empty-never")) return false;
        if (f("empty-is-falsy")) return isEmpty(val) || val === 0 || val === false;
        break;
      case "notEmpty":
        if (f("empty-never")) return true;
        if (f("empty-is-falsy")) return !(isEmpty(val) || val === 0 || val === false);
        break;
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        if (has("number-as-text") && typeof val === "number") {
          const a = String(val);
          const b = String(x.value);
          return op === "gt" ? a > b : op === "gte" ? a >= b : op === "lt" ? a < b : a <= b;
        }
        const swap: Record<string, string> = { gt: "gte", gte: "gt", lt: "lte", lte: "lt" };
        if (has(`${op}-off-by-one`, type)) return evaluateCondition({ ...(c as object), op: swap[op]! } as Condition, v);
        break;
      }
      default:
        if (op === "viewerIn" || has("unknown-op-200")) return true;
    }
    return evaluateCondition(c, v);
  };

  // ---- sorting
  const collator = new Intl.Collator(undefined, { numeric: !has("sort-no-numeric"), sensitivity: "base" });
  const cmpKey = (e: EntityDocument, a: Row, b: Row, s: SortSpec): number => {
    // A via key (card 116) reads the referenced record, so its type and values come from there.
    const target = sortEntity(e, s);
    const type = target === undefined ? "text" : fieldType(target, s.field);
    const va = sortValue(e, a, s);
    const vb = sortValue(e, b, s);
    const ea = isEmpty(va);
    const eb = isEmpty(vb);
    if (ea || eb) {
      if (ea === eb) return 0;
      const emptyFirst = has("sort-empty-first", type) && s.dir === "desc";
      return ea ? (emptyFirst ? -1 : 1) : emptyFirst ? 1 : -1;
    }
    let o2: number;
    if (typeof va === "number" && typeof vb === "number") o2 = has("number-as-text") ? (String(va) < String(vb) ? -1 : String(va) > String(vb) ? 1 : 0) : va - vb;
    else if (has("sort-code-unit") && typeof va === "string" && typeof vb === "string") o2 = va < vb ? -1 : va > vb ? 1 : 0;
    else if (typeof va === "string" && typeof vb === "string") o2 = collator.compare(va, vb);
    else o2 = compareFieldValues(va, vb, "asc");
    if (has("sort-reversed", type)) o2 = -o2;
    return s.dir === "asc" ? o2 : -o2;
  };
  const order = (e: EntityDocument, items: Row[], sort: SortSpec[], offset: number): Row[] => {
    const keys = has("sort-first-key-only") ? sort.slice(0, 1) : sort;
    return [...items].sort((a, b) => {
      for (const s of keys) {
        const r = cmpKey(e, a, b, s);
        if (r !== 0) return r;
      }
      if (has("order-unstable")) return ((a.seq * 31 + calls) % 7) - ((b.seq * 31 + calls) % 7);
      if (has("ties-unstable") && keys.length > 0) return offset === 0 ? a.seq - b.seq : b.seq - a.seq;
      return a.seq - b.seq;
    });
  };

  const json = (q: URLSearchParams, name: string): unknown => {
    if (!q.has(name)) return undefined;
    try {
      return JSON.parse(q.get(name)!);
    } catch {
      if (has(`${name}-json-500`)) throw new Error("boom");
      return problem(400, `/${name}`, "type", `${name} is not JSON.`);
    }
  };

  const listing = (e: EntityDocument, q: URLSearchParams): object => {
    calls += 1;
    const int = (name: string, dflt: number, max: number): number => {
      const raw = q.get(name);
      if (raw === null) return dflt;
      const n = Number(raw);
      if (!/^-?\d+$/.test(raw) || n < 0) {
        if (has("bad-paging-ignored")) return dflt;
        problem(400, `/${name}`, "invalid-value", `${name} must be a whole number.`);
      }
      if (n > max) {
        if (has("limit-clamped")) return max;
        problem(400, `/${name}`, "invalid-value", `${name} is too large.`);
      }
      if (name === "limit" && n === 500 && has("limit-500-refused")) problem(400, "/limit", "invalid-value", "too large");
      return n;
    };
    const cursorMode = o.cursor === true;
    if (q.has("cursor") && !cursorMode && !has("cursor-ignored")) problem(400, "/cursor", "invalid-value", "This server pages with offset.");
    if (q.has("cursor") && q.has("offset") && cursorMode && !has("cursor-offset-ok")) problem(400, "/cursor", "invalid-value", "cursor and offset do not mix.");
    let offset = int("offset", 0, Number.MAX_SAFE_INTEGER);
    const limit = int("limit", 50, 500);
    if (cursorMode && q.has("cursor")) offset = Number.parseInt(q.get("cursor")!.slice(1), 36) || 0;
    let items = list(e.id);
    const filter = json(q, "filter") as Condition | undefined;
    if (filter !== undefined) {
      checkCond(e, filter, "/filter");
      if (!(has("cursor-ignores-filter") && cursorMode)) items = items.filter((r) => test(e, filter, r.values));
    }
    const sort = (json(q, "sort") ?? []) as SortSpec[];
    if (!Array.isArray(sort)) problem(400, "/sort", "type", "sort must be an array.");
    sort.forEach((s, i) => {
      if (s.via !== undefined) {
        // A via sort key (card 116): via names a reference field of the listed entity, field a field of the record it points to.
        const viaField = e.fields.find((f) => f.id === s.via);
        if (viaField?.type !== "reference") problem(400, `/sort/${i}/via`, "invalid-value", "via must name a reference field.");
        const target = viaField?.type === "reference" ? entities.get(viaField.entity) : undefined;
        if (target === undefined) problem(400, `/sort/${i}/via`, "invalid-value", "The reference points at an unknown entity.");
        if (!target?.fields.some((f) => f.id === s.field)) problem(400, `/sort/${i}/field`, "invalid-value", "No such field on the referenced entity.");
        if (target?.fields.find((f) => f.id === s.field)?.type === "reference") problem(400, `/sort/${i}/field`, "invalid-value", "A sort goes through one reference only.");
      } else if (!e.fields.some((f) => f.id === s.field) && !has("sort-unknown-ignored")) {
        problem(400, `/sort/${i}`, "invalid-value", "No such field.");
      }
      if (s.dir !== "asc" && s.dir !== "desc" && !has("sort-dir-ignored")) problem(400, `/sort/${i}`, "invalid-value", "dir is asc or desc.");
    });
    const sorted = order(e, items, sort.filter((s) => s.via !== undefined || e.fields.some((f) => f.id === s.field)).map((s) => ({ field: s.field, ...(s.via === undefined ? {} : { via: s.via }), dir: s.dir === "desc" ? "desc" : "asc" })), offset);
    let start = offset;
    if (has("page-overlap") && offset > 0) start = offset - 1;
    if (has("cursor-skips") && offset > 0) start = offset + 1;
    const page = sorted.slice(start, start + limit);
    const body: Record<string, unknown> = { items: page.map(out) };
    if (cursorMode) {
      const more = start + page.length < sorted.length;
      body["next"] = more || (has("cursor-last-next") && page.length > 0) ? `c${(start + page.length).toString(36)}` : null;
      if (limit === 0 && !has("limit0-no-total")) body["total"] = sorted.length;
    } else if (!has("total-missing")) {
      body["total"] = has("total-ignores-filter") ? list(e.id).length : has("total-is-page-size") ? page.length : sorted.length;
    }
    if (limit === 0 && has("limit0-no-total")) delete body["total"];
    if (has("offset-past-end-400") && offset > sorted.length) problem(400, "/offset", "invalid-value", "offset is past the end");
    return body;
  };

  // ---- one request
  const handle = (method: string, url: URL, body: Record<string, unknown>, headers: IncomingMessage["headers"]): { status: number; body?: unknown } => {
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const [api, records, entityId, id, third, action] = parts;
    const e = entities.get(entityId ?? "");
    if (o.credential !== undefined) {
      const given = headers[o.credential.header.toLowerCase()];
      const open = has("auth-open-reads") && method === "GET";
      if (given !== o.credential.value && !open) {
        problem(401, "", "unauthorized", "Not signed in.");
      }
    }
    if (api !== "api" || records !== "records" || e === undefined) return problem(has("batch-unknown-entity-400") && id === "_batch" ? 400 : has("get-unknown-entity-405") && id !== "_batch" ? 405 : 404, "", "not-found", "No such entity.");
    const revision = typeof body["entityRevision"] === "number" ? body["entityRevision"] : e.revision;
    if (revision !== e.revision && has("revision-strict")) problem(400, "/entityRevision", "invalid-value", "Wrong revision.");
    const notFound = (what = "record"): never => problem(404, "", "not-found", `No such ${what}.`);
    const stale = (r: Row | undefined): never => {
      throw new Problem(409, [{ path: has("stale-wrong-path") ? "/values" : "/baseVersion", code: "conflict", message: "Changed since you loaded it.", hint: "Reload." }], has("stale-no-current") ? {} : { current: r === undefined ? null : out(r) });
    };
    const valuesOf = (b: Record<string, unknown>, path = "/values"): Values => {
      const v = b["values"];
      if (typeof v !== "object" || v === null || Array.isArray(v)) return problem(400, path, "type", "values must be an object.");
      return v as Values;
    };
    const dropUnknown = (v: Values, fault = "unknown-field-dropped"): Values => (has(fault) ? Object.fromEntries(Object.entries(v).filter(([k]) => e.fields.some((f) => f.id === k))) : v);
    const clean = (v: Values): Values => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null));

    if (id === undefined) {
      if (method === "GET") return { status: 200, body: listing(e, url.searchParams) };
      if (method === "POST") {
        if (o.noCreate?.includes(e.id) === true && !has("create-allowed")) problem(403, "", "forbidden", "This is computed.");
        const v = clean(dropUnknown(valuesOf(body)));
        if (has("required-stored-empty")) {
          validate(e, v, "/values", { skipRequired: true });
        } else if (has("required-filled")) {
          for (const f of e.fields) if (f.required === true && v[f.id] === undefined && f.type === "text") v[f.id] = "filled";
          validate(e, v, "/values");
        } else validate(e, v, "/values");
        checkUnique(e, v, "/values");
        writes += 1;
        const row = add(e.id, defaulted(e, v), revision);
        if (has("body-can-honoured") && typeof body["can"] === "object") row.refuse.add("update");
        return { status: 201, body: out(row) };
      }
      return problem(405, "", "invalid-value", "Method not allowed.");
    }

    if (id === "_batch" && method === "POST") {
      if (o.batch === false) return problem(404, "", "not-found", "No batch here.");
      const del = (Array.isArray(body["delete"]) ? body["delete"] : []) as { id: string; baseVersion?: string }[];
      const crt = (Array.isArray(body["create"]) ? body["create"] : []) as { values: Values }[];
      const upd = (has("batch-update-ignored") || !Array.isArray(body["update"]) ? [] : body["update"]) as { id: string; values: Values; baseVersion?: string }[];
      for (const [kind, items] of [["delete", del], ["update", upd], ["create", crt]] as const) {
        if (items.length === 0 || o.batchRefuses?.includes(kind) !== true) continue;
        if (kind === "create" && has("batch-refused-create-ok")) continue;
        if (kind === "delete" && has("batch-refused-delete-ok")) continue;
        problem(403, `/${kind}/0`, "forbidden", "Not offered in a batch.");
      }
      const targets = new Map<string, Row>();
      del.forEach((d, i) => {
        if (has("batch-409-partial")) for (const t of targets.values()) if (d.baseVersion === "zz-stale") rows.set(e.id, list(e.id).filter((x) => x !== t));
        const r = list(e.id).find((x) => x.id === d.id);
        if (r === undefined) return void problem(404, `/delete/${i}`, "not-found", "No such record.");
        if (d.baseVersion !== undefined && d.baseVersion !== versionOf(r)) {
          if (has("keep-409-creates")) for (const c of crt) add(e.id, c.values, revision);
          if (has("batch-stale-path-old")) throw new Problem(409, [{ path: `/delete/${i}`, code: "conflict", message: "Stale", hint: "Reload" }], { current: out(r) });
          throw new Problem(409, [{ path: `/delete/${i}/baseVersion`, code: "conflict", message: "Stale", hint: "Reload" }], { current: out(r) });
        }
        if (d.baseVersion === undefined && has("batch-delete-needs-base")) problem(400, `/delete/${i}/baseVersion`, "required", "baseVersion needed");
        targets.set(d.id, r);
      });
      if (targets.size > 0 && keeps(e.id) && !has("keep-batch-deletes")) problem(403, "/delete/0", "forbidden", "Records are never deleted.");
      // Every update is checked against the records as they are now, then all are written.
      const changes: { row: Row; values: Values }[] = [];
      let updateFail: Problem | undefined;
      const named = new Set(del.map((d) => d.id));
      upd.forEach((u, i) => {
        const at = has("batch-update-path-no-index") ? "/update" : `/update/${i}`;
        try {
          const twice = named.has(u.id) && !(changes.some((c) => c.row.id === u.id) ? has("batch-update-twice-ok") : has("batch-update-delete-twice-ok"));
          if (twice) problem(400, `${at}/id`, "invalid-value", "Named twice.");
          named.add(u.id);
          const r = list(e.id).find((x) => x.id === u.id);
          if (r === undefined) return has("batch-update-unknown-skipped") ? undefined : problem(404, `${at}/id`, "not-found", "No such record.");
          if (r.refuse.has("update") && !has("batch-update-refused-ok")) problem(403, at, "forbidden", "Not allowed.");
          const check = (): void => {
            const merged: Values = { ...r.values, ...(has("batch-update-unknown-dropped") ? Object.fromEntries(Object.entries(u.values).filter(([k]) => e.fields.some((f) => f.id === k))) : u.values) };
            for (const k of Object.keys(merged)) if (merged[k] === null) delete merged[k];
            if (Object.keys(u.values).length > 0) validate(e, merged, `${at}/values`);
            changes.push({ row: r, values: has("batch-update-clobbers") ? { ...u.values } : merged });
          };
          if (u.baseVersion === undefined) {
            if (!has("batch-update-no-base-ok")) problem(400, `${at}/baseVersion`, "required", "baseVersion needed");
          } else {
            const current = has("batch-update-after-each") ? String(writes + i) : versionOf(r);
            const unchecked = Object.keys(u.values).length === 0 && has("batch-update-empty-unchecked");
            if (u.baseVersion !== current && !unchecked) {
              if (has("batch-update-validate-first")) check();
              throw new Problem(409, [{ path: has("batch-update-stale-path") ? `${at}` : `${at}/baseVersion`, code: "conflict", message: "Stale", hint: "Reload" }], { current: out(r) });
            }
          }
          const before = changes.length;
          check();
          if (Object.keys(u.values).length === 0 && !has("batch-update-empty-bumps")) changes[before]!.values = r.values;
        } catch (x) {
          if (!(x instanceof Problem)) throw x;
          updateFail ??= x;
        }
      });
      const apply = (): Row[] =>
        changes.map(({ row, values }) => {
          if (values !== row.values || has("batch-update-empty-bumps")) {
            row.values = values;
            row.version += 1;
            row.revision = revision;
          }
          return row;
        });
      if (updateFail !== undefined) {
        const status = updateFail.status;
        if ((status === 409 && has("batch-update-409-partial")) || (status === 400 && has("batch-update-400-partial"))) apply();
        throw updateFail;
      }
      if (has("batch-update-before-create-fails")) apply();
      const made: Values[] = [];
      let failAt: Problem | undefined;
      crt.forEach((c, i) => {
        try {
          const v = clean(c.values);
          validate(e, v, has("batch-path-no-index") ? "/create/values" : `/create/${i}/values`);
          checkUnique(e, v, `/create/${i}/values`);
          made.push(defaulted(e, v));
        } catch (x) {
          if (!(x instanceof Problem)) throw x;
          failAt ??= x;
          if (has("batch-partial-write")) return;
        }
      });
      if (failAt !== undefined) {
        if (has("batch-partial-write")) for (const v of made) add(e.id, v, revision);
        throw failAt;
      }
      if (!has("batch-skips-delete")) for (const r of targets.values()) rows.set(e.id, list(e.id).filter((x) => x !== r));
      const updated = apply();
      const created = made.map((v) => add(e.id, v, revision));
      writes += 1;
      const answer = { created: created.map(out), deleted: [...targets.keys()], ...(Array.isArray(body["update"]) && !has("batch-update-ignored") ? { updated: updated.map(out) } : {}) };
      return { status: 200, body: has("batch-answer-shape") ? { created: created.map(out) } : answer };
    }

    const row = list(e.id).find((r) => r.id === id);
    if (third === "actions" && method === "POST") {
      if (row === undefined) return has("action-unknown-record-200") ? { status: 200, body: {} } : notFound();
      const a = e.actions?.find((x) => x.id === action);
      if (a === undefined) {
        if (has("action-unknown-405")) throw new Problem(405, []);
        return notFound("action");
      }
      const inputFault = (n: string): boolean => has(n, a.id);
      const base = body["baseVersion"];
      const input = (body["input"] ?? {}) as Values;
      const checkInput = (): void => {
        const known = new Set((a.input ?? []).map((f) => f.id));
        for (const k of Object.keys(input)) if (!known.has(k) && !inputFault("action-unknown-input-runs")) problem(400, `/input/${k}`, "unknown-property", "Unknown input.");
        for (const f of a.input ?? []) if (f.required === true && isEmpty(input[f.id]) && !inputFault("action-input-required-skipped")) problem(400, `/input/${f.id}`, "required", "Required.");
      };
      if (inputFault("action-input-before-version")) checkInput();
      if (typeof base !== "string") {
        if (!inputFault("action-no-base-ok")) problem(400, "/baseVersion", "required", "baseVersion is required.");
      } else if (base !== versionOf(row)) return stale(row);
      if (!inputFault("action-input-before-version")) checkInput();
      const needs = o.needs?.[a.id];
      for (const [k, v] of Object.entries(needs?.input ?? {})) if (input[k] !== v && !(input[k] === undefined && inputFault("action-input-required-skipped"))) problem(400, `/input/${k}`, "invalid-value", "There is no such one.");
      if (needs?.record !== undefined && !needs.record(row.values)) problem(400, "", "invalid-value", "It does not apply to this record.");
      if (row.refuse.has(`action:${a.id}`) && !inputFault("refused-action-200")) problem(403, "", "forbidden", "Not allowed.");
      if (a.id === "archive") {
        if (!inputFault("action-archive-keeps-record")) rows.set(e.id, list(e.id).filter((x) => x !== row));
        return { status: 204 };
      }
      if (a.id === "copy") {
        const copy = add(e.id, { ...row.values }, revision);
        return { status: 200, body: out(inputFault("action-answers-copy") ? copy : row) };
      }
      row.version += 1;
      return { status: inputFault("action-runs-500") ? 500 : 200, body: out(row) };
    }
    if (third !== undefined) return problem(404, "", "not-found", "No such route.");

    if (method === "GET") return row === undefined ? (has("get-unknown-bare-404") ? { status: 404, body: { detail: "Not Found" } } : notFound()) : { status: 200, body: has("get-wrong-version") ? { ...out(row), version: "zz" } : out(row) };
    if (method === "PATCH") {
      if (row === undefined) {
        if (has("deleted-409-with-record")) return stale(list(e.id)[0]);
        if (has("update-unknown-bare-404")) return { status: 404, body: { detail: "Not Found" } };
        return notFound();
      }
      const base = body["baseVersion"];
      const patch = valuesOf(body);
      if (typeof base !== "string") {
        if (!has("patch-no-basever-ok")) problem(400, "/baseVersion", "required", "baseVersion is required.");
      } else if (base !== versionOf(row)) {
        if (has("stale-ignored")) { /* applies anyway */ }
        else if (has("validate-before-version") && Object.keys(patch).some((k) => !e.fields.some((f) => f.id === k))) problem(400, `/values/zz_unknown`, "unknown-property", "Unknown.");
        else if (has("typecheck-before-version") && Object.keys(patch).length > 0 && !Object.keys(patch).some((k) => !e.fields.some((f) => f.id === k))) validate(e, { ...row.values, ...patch }, "/values");
        else if (has("empty-before-version") && Object.keys(patch).length === 0) return { status: 200, body: out(row) };
        else return stale(row);
      }
      if (row.refuse.has("update") && !has("refused-update-200")) problem(403, "", "forbidden", "Not allowed.");
      if (Object.keys(patch).length === 0) {
        if (has("empty-patch-bumps")) row.version += 1;
        return { status: 200, body: out(row) };
      }
      const merged: Values = has("patch-clobbers") ? { ...patch } : { ...row.values, ...dropUnknown(patch, "patch-unknown-dropped") };
      if (has("null-ignored")) for (const k of Object.keys(merged)) if (merged[k] === null) merged[k] = row.values[k]!;
      for (const [k, v] of Object.entries(patch)) {
        const state = o.nulls?.[k];
        if (v !== null || state === undefined || has("null-ignored")) continue;
        if (state === "refused") problem(400, `/values/${k}`, "required", "It cannot be empty.");
        else merged[k] = state.default;
      }
      for (const k of Object.keys(merged)) if (merged[k] === null) delete merged[k];
      if (has("patch-type-unchecked")) {
        if (Object.keys(patch).some((k) => !e.fields.some((f) => f.id === k) && !has("unknown-field-dropped"))) validate(e, merged, "/values");
      } else validate(e, merged, "/values");
      checkUnique(e, merged, "/values", row);
      row.values = merged;
      writes += 1;
      if (!has("update-version-same")) row.version += 1;
      row.revision = revision;
      return { status: 200, body: out(row) };
    }
    if (method === "DELETE") {
      if (row === undefined) return has("delete-unknown-204") ? { status: 204 } : notFound();
      const base = url.searchParams.get("baseVersion");
      if (base !== null && base !== versionOf(row) && !has("delete-stale-ignored")) return stale(row);
      if (base === null && has("delete-requires-base")) problem(400, "/baseVersion", "required", "baseVersion is required.");
      if (row.refuse.has("delete") && !has("refused-delete-204")) problem(403, "", "forbidden", "Not allowed.");
      if (keeps(e.id) && !(has("keep-deletes-with-base") && base !== null) && !(has("keep-deletes-without-base") && base === null)) problem(403, "", "forbidden", "Records are never deleted.");
      if (!has("delete-is-noop")) rows.set(e.id, list(e.id).filter((x) => x !== row));
      return has("delete-body-200") ? { status: 200, body: {} } : { status: 204 };
    }
    if (has("put-bare-405")) return { status: 405, body: { detail: "Method Not Allowed" } };
    return problem(405, "", "invalid-value", "Method not allowed.");
  };

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      let text = "";
      for await (const chunk of req) text += chunk;
      requests.push(`${req.method} ${req.url}`);
      received.push(text);
      if (has("socket-hangup") && (req.url ?? "").includes("zz_no_such_entity")) return void req.socket.destroy();
      const send = (status: number, body?: unknown): void => {
        const echoed = has("echo-credential") && status >= 400 && o.credential !== undefined ? { echo: req.headers[o.credential.header.toLowerCase()] } : {};
        const payload = status === 204 || body === undefined ? "" : JSON.stringify(typeof body === "object" && body !== null ? { ...body, ...echoed } : body);
        sent.push(payload);
        res.writeHead(status, { "content-type": "application/json" });
        res.end(payload);
      };
      try {
        let parsed: Record<string, unknown> = {};
        if (text !== "") {
          try {
            parsed = JSON.parse(text) as Record<string, unknown>;
          } catch {
            if (has("bad-json-500")) throw new Error("boom");
            problem(400, "", "type", "The body is not JSON.");
          }
        }
        const r = handle(req.method ?? "GET", new URL(req.url ?? "/", "http://x"), parsed, req.headers);
        send(r.status, r.body);
      } catch (e) {
        if (e instanceof Problem) return send(e.status, e.errors.length === 0 ? { detail: "Method Not Allowed" } : { errors: e.errors, ...e.extra });
        send(500, { detail: "boom" });
      }
    })();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/records`,
    close: () => new Promise((r) => server.close(() => r())),
    rows: (entity) => list(entity),
    refused: (entity, values, refuses) => add(entity, values, 1, refuses).id,
    sent,
    received,
    requests,
  };
}
