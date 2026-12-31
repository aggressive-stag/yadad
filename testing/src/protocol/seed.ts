// What the suite writes, and what it expects back. The values are chosen to pull apart behaviours that a
// careless server confuses: empty and zero and false, upper and lower case, accents, numbers that sort
// differently as text, dates on both sides of a boundary, and equal sort keys. The expected answer to a
// filter or a sort is never written here: it comes from the runtime's own evaluateCondition and sortRecords.
import type { Condition, DataRecord, EntityDocument, Field, FieldValue, SortSpec } from "@yadad/core";
import { compareFieldValues, evaluateCondition, sortRecords, validateRecord, type ReferenceSortResolver } from "@yadad/runtime";

export type Role = "text" | "number" | "boolean" | "select" | "date" | "datetime" | "tags";
export const ROLES: readonly Role[] = ["text", "number", "boolean", "select", "date", "datetime", "tags"];

/** How many distinct valid values a role needs before its checks can tell right from wrong. */
export const ROLE_NEEDS: Record<Role, number> = { text: 4, number: 3, boolean: 2, select: 2, date: 3, datetime: 3, tags: 3 };

export type Values = Record<string, FieldValue>;

export interface RoleInfo {
  readonly role: Role;
  readonly field: Field;
  /** Values the entity accepts for this field, in the order the seed uses them. */
  readonly values: readonly FieldValue[];
  readonly required: boolean;
}

export interface Analysis {
  readonly roles: Partial<Record<Role, RoleInfo>>;
  /** A valid value for every required field that is not a role field, and for the parent reference. */
  readonly base: Values;
  /** For each `unique` and `noEmptyState` field: the values the suite takes from, in order. */
  readonly pools: Readonly<Record<string, readonly FieldValue[]>>;
  /** A further value for a `unique` field, the `n`th, or undefined when its type has no endless supply. */
  readonly generate: (id: string, n: number) => FieldValue | undefined;
  /** Why the suite cannot write records for this entity, if it cannot. */
  readonly problem?: string;
}

export interface SeedOptions {
  readonly entity: EntityDocument;
  /** Which field plays each role; the first writable field of that type by default. */
  readonly fields?: Partial<Record<Role, string>>;
  /** Replaces the candidate values of a field. */
  readonly values?: Readonly<Record<string, readonly FieldValue[]>>;
  /** The reference field that points at the parent record, if the entity needs one. */
  readonly parentField?: string;
  /** Dates near this day, for a server that only accepts those. */
  readonly todayIso?: string;
  /** Fields no two records may share a value of. */
  readonly unique?: readonly string[];
  /** Fields whose values the suite needs beyond the one in `base`. */
  readonly pooled?: readonly string[];
}

const PLACEHOLDER_PARENT = "parent";

export const TEXT_VALUES: readonly string[] = ["alpha", "beta", "gamma", "delta", "Alpha", "ALPHA two", "álpha", "item 10", "item 2", "item 9"];
/** Lower-case ASCII words with one spelling each: every collation orders them the same way. */
export const PLAIN_TEXT: readonly string[] = ["alpha", "beta", "gamma", "delta"];
const NUMBER_VALUES: readonly number[] = [0, 2, 10, 9, 1, 100, 5];
const DATE_VALUES: readonly string[] = ["2031-03-01", "2031-03-02", "2031-02-28", "2031-12-31", "2032-01-01", "2031-03-03"];
const DATETIME_VALUES: readonly string[] = [
  "2031-03-01T23:59:59.999Z", "2031-03-02T00:00:00.000Z", "2031-03-02T00:00:00.001Z",
  "2031-02-28T12:00:00.000Z", "2031-03-01T23:59:59.000Z", "2030-12-31T23:59:59.999Z",
];
const TAGS_VALUES: readonly (readonly string[])[] = [["red"], ["Red", "blue"], ["red", "green"], ["blue"], ["rose", "RED"], ["green", "blue", "red"]];

/** `iso` moved by whole days, on the calendar and not the clock. */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function stringOptions(field: Field): string[] {
  return field.type === "select" ? field.options.values.map((o) => (typeof o === "string" ? o : o.value)) : [];
}

function candidates(field: Field, role: Role | "base", o: SeedOptions): FieldValue[] {
  const given = o.values?.[field.id];
  if (given !== undefined) return [...given];
  const min = "min" in field && field.min !== undefined ? [field.min] : [];
  const max = "max" in field && field.max !== undefined ? [field.max] : [];
  switch (field.type) {
    case "text": return role === "base" ? ["cf", "c", "x"] : [...TEXT_VALUES];
    case "number": return role === "base" ? [1, 0, 5, 10, 100, 0.5, ...(min as number[]), ...(max as number[])] : [...NUMBER_VALUES];
    case "boolean": return role === "base" ? [true] : [false, true];
    case "select": return stringOptions(field);
    case "date":
      if (o.todayIso !== undefined) return [o.todayIso, addDays(o.todayIso, -1), addDays(o.todayIso, 1)];
      return role === "base" ? ["2031-03-01", ...(min as string[]), ...(max as string[])] : [...DATE_VALUES];
    case "datetime": return role === "base" ? ["2031-03-01T12:00:00.000Z", ...(min as string[]), ...(max as string[])] : [...DATETIME_VALUES];
    case "time": return ["09:00", "12:00", "00:00", ...(min as string[]), ...(max as string[])];
    case "tags": return role === "base" ? [["cf"]] : TAGS_VALUES.map((t) => [...t]);
    case "reference": return [PLACEHOLDER_PARENT];
  }
}

const writable = (entity: EntityDocument): Field[] => entity.fields.filter((f) => f.readOnly !== true);

/** The candidate values of `field` that the entity accepts beside `base`. */
export function validValues(o: SeedOptions, field: Field, role: Role | "base", base: Values): FieldValue[] {
  const others = Object.fromEntries(Object.entries(base).filter(([k]) => k !== field.id));
  return candidates(field, role, o).filter((c) => validateRecord(o.entity, { ...others, [field.id]: c }, { mode: "write" }).every((e) => !e.path.startsWith(`/${field.id}`)));
}

/** The role fields, their valid values and a valid value for every other required field. */
export function analyze(o: SeedOptions): Analysis {
  const fields = writable(o.entity);
  const roleField = (role: Role): Field | undefined => {
    const id = o.fields?.[role];
    if (id !== undefined) return fields.find((f) => f.id === id);
    // A field that may repeat its values says more in a filter or a sort, so it goes first.
    const unique = o.unique ?? [];
    return fields.find((f) => f.type === role && !unique.includes(f.id)) ?? fields.find((f) => f.type === role);
  };
  const roleFields = new Map<string, Role>();
  for (const role of ROLES) {
    const f = roleField(role);
    if (f !== undefined) roleFields.set(f.id, role);
  }
  const base: Values = {};
  const pools: Record<string, readonly FieldValue[]> = {};
  const generate = (id: string, n: number): FieldValue | undefined => {
    const f = fields.find((x) => x.id === id);
    if (f === undefined || o.values?.[id] !== undefined) return undefined;
    const v = f.type === "text" ? `u${n}` : f.type === "number" ? 1000 + n : f.type === "date" ? addDays("2041-01-01", n) : f.type === "datetime" ? `${addDays("2041-01-01", n)}T00:00:00.000Z` : undefined;
    return v !== undefined && validateRecord(o.entity, { [id]: v }, { mode: "write" }).every((e) => !e.path.startsWith(`/${id}`)) ? v : undefined;
  };
  for (const f of fields) {
    if (f.id === o.parentField) {
      base[f.id] = PLACEHOLDER_PARENT;
      continue;
    }
    if (f.required !== true) continue;
    const ok = candidates(f, "base", o).find((c) => validateRecord(o.entity, { ...base, [f.id]: c }, { mode: "write" }).every((e) => !e.path.startsWith(`/${f.id}`)));
    if (ok === undefined) return { roles: {}, base, problem: `The suite cannot find a valid value for the required field "${f.id}". Pass values: { ${f.id}: [...] }.`, pools, generate };
    base[f.id] = ok;
  }
  for (const f of fields) {
    if (f.required === true && f.type === "reference" && f.id !== o.parentField) {
      return { roles: {}, base, pools, generate, problem: `"${f.id}" is a required reference to another entity. Pass parent: { entity, field: "${f.id}", values } so the suite can make one.` };
    }
  }
  const roles: Partial<Record<Role, RoleInfo>> = {};
  for (const [id, role] of roleFields) {
    const f = fields.find((x) => x.id === id)!;
    const others = Object.fromEntries(Object.entries(base).filter(([k]) => k !== id));
    const valid = candidates(f, role, o).filter((c) => validateRecord(o.entity, { ...others, [id]: c }, { mode: "write" }).length === 0);
    roles[role] = { role, field: f, values: valid, required: f.required === true };
  }
  for (const id of [...(o.unique ?? []), ...(o.pooled ?? [])]) {
    const f = fields.find((x) => x.id === id);
    if (f !== undefined) pools[id] = validValues(o, f, f.type === "select" || f.type === "time" || f.type === "reference" ? "base" : f.type, base);
  }
  return { roles, base, pools, generate };
}

/** The number of records the suite seeds. */
export const SEED_COUNT = 12;

/**
 * The values of seed record `i`: role fields cycle through their values, and an optional one is left out now and then.
 * Each role is offset three apart so they do not move in lockstep. When a role offers more values than the suite
 * seeds (SEED_COUNT), the window cannot cover them all, so its offset starts it at index 0 and the first value is
 * always seeded (card 126); at or below SEED_COUNT the historic offset is kept, so the coverage the fault-detection
 * tests depend on does not change.
 */
export function seedValues(a: Analysis, i: number, parent: { field: string; id: string } | undefined): Values {
  const out: Values = { ...a.base };
  if (parent !== undefined) out[parent.field] = parent.id;
  let k = 0;
  for (const role of ROLES) {
    const info = a.roles[role];
    if (info === undefined) continue;
    k += 1;
    const empty = !info.required && (i + k) % 4 === 3;
    if (empty) {
      delete out[info.field.id];
      continue;
    }
    if (info.values.length > 0) {
      const n = info.values.length;
      // When a role offers more values than the suite seeds, the window cannot cover them all, so it starts at the
      // first value to guarantee values[0] is seeded (card 126). At or below SEED_COUNT the historic offset is kept,
      // so the coverage the fault-detection tests depend on does not change.
      const offset = n > SEED_COUNT ? (k - 1) * 3 : k * 3;
      out[info.field.id] = info.values[(i + offset) % n]!;
    }
  }
  return out;
}

// ---- The oracle: the runtime's own evaluation, over the records the suite made.

export interface Seeded { readonly id: string; readonly values: Values }

/** The ids that the runtime says match `condition`. */
export function expectedIds(records: readonly Seeded[], condition: Condition): Set<string> {
  return new Set(records.filter((r) => evaluateCondition(condition, r.values)).map((r) => r.id));
}

/** `compareFieldValues` with texts in the byte order of their UTF-8; empty values stay last. */
export function compareBytes(a: FieldValue | undefined, b: FieldValue | undefined, dir: "asc" | "desc"): number {
  if (typeof a !== "string" || typeof b !== "string" || a.trim() === "" || b.trim() === "") return compareFieldValues(a, b, dir);
  const r = Buffer.compare(Buffer.from(a), Buffer.from(b));
  return dir === "asc" ? r : -r;
}

const asRecord = (r: Seeded): DataRecord => ({ id: r.id, entityId: "", entityRevision: 0, version: "", values: r.values });

/**
 * The runtime's order, as groups of records that tie on every sort key. A server may order the members of a
 * group any way it likes (the protocol only asks for a stable order), but it must put the groups in this order.
 * `resolve` reads a sort key's `via` through the referenced record (card 116); without it a `via` key reads
 * empty, like a dangling reference.
 */
export function tieGroups(records: readonly Seeded[], sort: readonly SortSpec[], textOrder: "runtime" | "bytes" = "runtime", resolve?: ReferenceSortResolver): string[][] {
  const compare = textOrder === "bytes" ? compareBytes : compareFieldValues;
  const valueOf = (r: DataRecord, s: SortSpec): FieldValue | undefined => (s.via === undefined ? r.values[s.field] : resolve?.(s, r));
  const sorted =
    textOrder === "bytes"
      ? records.map(asRecord).sort((a, b) => sort.reduce((r, s) => r || compare(valueOf(a, s), valueOf(b, s), s.dir), 0))
      : sortRecords(records.map(asRecord), sort, resolve);
  const groups: string[][] = [];
  let last: DataRecord | undefined;
  for (const r of sorted) {
    const tie = last !== undefined && sort.every((s) => compare(valueOf(last!, s), valueOf(r, s), s.dir) === 0);
    if (tie) groups[groups.length - 1]!.push(r.id);
    else groups.push([r.id]);
    last = r;
  }
  return groups;
}

/** Whether `ids` (a server's order) puts the tie groups in order. Returns a reason when it does not. */
export function orderProblem(ids: readonly string[], groups: readonly (readonly string[])[]): string | undefined {
  let at = 0;
  for (const [g, group] of groups.entries()) {
    const slice = ids.slice(at, at + group.length);
    if (slice.length !== group.length || !group.every((id) => slice.includes(id))) {
      return `position ${at + 1} onwards: expected group ${g + 1} of ${groups.length} (${group.length} record${group.length === 1 ? "" : "s"} with equal keys), got ${slice.length} other record(s)`;
    }
    at += group.length;
  }
  return ids.length === at ? undefined : `${ids.length - at} extra record(s) at the end`;
}
