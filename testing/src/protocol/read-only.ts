// The checks of a run with `offers.create: false`. Nothing is seeded, so each filter and sort is built from
// the records that are there, and only one the records can tell right from wrong is sent: a check that the
// data cannot decide is skipped with that reason. A sort over values none of which is empty still runs, and its
// result says that the place of empty values was not seen.
import type { Condition, EntityDocument, Field, FieldValue, SortSpec } from "@yadad/core";
import { actionInput, brief, dirs, matches, ordered, walk, walkProblem, type Check } from "./checks.js";
import { assert, describe, fail, isEmptyValue, sameValue, skip, type Ctx, type ResolvedConfig } from "./context.js";
import { compareBytes, expectedIds, orderProblem, tieGroups, ROLES, type Role, type Seeded } from "./seed.js";

const WRITES = "offers.create is false: the suite writes nothing, and this check would send a write";

/** A field that plays a role, with the values the records hold. */
interface Held {
  readonly field: Field;
  readonly id: string;
  /** The distinct non-empty values, in the order the records give them. */
  readonly values: readonly FieldValue[];
  readonly empties: number;
}
type Data = Partial<Record<Role, Held>>;

const isText = (v: unknown): v is string => typeof v === "string";
const asList = (v: unknown): readonly string[] => (Array.isArray(v) ? v : []);
const strip = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "");
const loose = (s: string): string => strip(s).toLowerCase();
const asciiLower = (s: string): string => s.replace(/[A-Z]/g, (m) => m.toLowerCase());
const unique = <T>(items: readonly T[]): T[] => [...new Map(items.map((x) => [JSON.stringify(x), x])).values()];

/** For each role, the field of that type whose records differ the most; `fields` names one instead. */
function dataOf(entity: EntityDocument, fields: Partial<Record<Role, string>>, records: readonly Seeded[]): Data {
  const out: Data = {};
  for (const role of ROLES) {
    const named = fields[role];
    for (const field of entity.fields.filter((f) => (named === undefined ? f.type === role : f.id === named))) {
      const held = records.map((r) => r.values[field.id]);
      const values = unique(held.filter((v) => !isEmptyValue(v)) as FieldValue[]);
      if (out[role] === undefined || values.length > out[role].values.length) out[role] = { field, id: field.id, values, empties: held.filter((v) => isEmptyValue(v)).length };
    }
  }
  return out;
}

const need = (d: Data, role: Role, distinct = 1): Held => {
  const h = d[role];
  if (h === undefined) return skip(`the entity has no ${role} field`);
  if (h.values.length < distinct) return skip(`the records hold ${h.values.length} distinct value(s) of "${h.id}", and this check needs ${distinct}`);
  return h;
};
const needEmpty = (h: Held): Held => (h.empties > 0 ? h : skip(`no record has an empty "${h.id}"`));

type Naive = (values: Seeded["values"]) => boolean;

/**
 * The first candidate the records can decide: with `naive`, one that a server reading it that way would answer
 * differently; without, one that matches some records and not all.
 */
function deciding(records: readonly Seeded[], candidates: Iterable<{ cond: Condition; naive?: Naive }>, why: string): Condition {
  for (const { cond, naive } of candidates) {
    const want = expectedIds(records, cond);
    if (naive === undefined ? want.size > 0 && want.size < records.length : records.some((r) => naive(r.values) !== want.has(r.id))) return cond;
  }
  return skip(why);
}

const leafOps = (id: string, op: string, values: readonly FieldValue[]): { cond: Condition }[] => values.map((value) => ({ cond: { op, field: id, value } as Condition }));
/** The middle value of an ordered field; 9 when 10 is there too, since they differ as text. */
function cuts(h: Held): FieldValue[] {
  const sorted = [...h.values].sort((a, b) => (typeof a === "number" && typeof b === "number" ? a - b : String(a) < String(b) ? -1 : 1));
  const middle = sorted[Math.floor(sorted.length / 2)]!;
  return h.values.includes(9) && h.values.includes(10) ? [9, ...sorted] : [middle, ...sorted];
}

/** One condition per field and value the records hold, for the combinators. */
function leaves(d: Data): Condition[][] {
  return ROLES.flatMap((role) => {
    const h = d[role];
    if (h === undefined || h.values.length === 0) return [];
    const values = role === "tags" ? unique(h.values.flatMap(asList)) : h.values;
    return [values.slice(0, 6).map((value) => ({ op: role === "tags" ? "contains" : "eq", field: h.id, value }) as Condition)];
  });
}
function* pairs(d: Data): Generator<[Condition, Condition, string]> {
  const all = leaves(d);
  for (const a of all) for (const b of all) if (a !== b) for (const x of a) for (const y of b) yield [x, y, (x as { field: string }).field];
}
const holds = (cond: Condition): Naive => (v) => expectedIds([{ id: "x", values: v }], cond).size > 0;

type Build = (c: Ctx, d: Data) => Condition | readonly Condition[];

function filterBuilds(): Map<string, Build> {
  const out = new Map<string, Build>();
  const add = (name: string, build: Build): void => void out.set(`filter: ${name}`, build);
  const text = (c: Ctx, d: Data, why: string, make: (id: string, values: readonly string[]) => Iterable<{ cond: Condition; naive?: Naive }>): Condition => {
    const h = need(d, "text");
    return deciding(c.seeded, make(h.id, h.values.filter(isText)), why);
  };
  const stringAt = (id: string, test: (s: string) => boolean): Naive => (v) => isText(v[id]) && v[id].trim() !== "" && test(v[id]);
  const contains = (id: string, x: string, read: (s: string) => string) => ({ cond: { op: "contains", field: id, value: x } as Condition, naive: stringAt(id, (s) => read(s).includes(read(x))) });

  add("eq on text is exact, case and accents included", (c, d) =>
    text(c, d, "no two texts differ only in case or accents", (id, values) => values.map((x) => ({ cond: { op: "eq", field: id, value: x }, naive: stringAt(id, (s) => loose(s) === loose(x)) }))),
  );
  add("neq on text matches an empty value", (_c, d) => {
    const h = needEmpty(need(d, "text"));
    return { op: "neq", field: h.id, value: h.values[0]! as string };
  });
  add("in on text", (c, d) => {
    const h = need(d, "text", 2);
    return deciding(c.seeded, [{ cond: { op: "in", field: h.id, values: [h.values[0]!, h.values[1]!, "no such value"] as string[] } }], "every record matches");
  });
  add("contains on text ignores case", (c, d) =>
    text(c, d, "no text shows whether case is ignored", (id, values) => values.flatMap((v) => [v.toUpperCase(), v.toLowerCase()].map((x) => contains(id, x, (s) => s)))),
  );
  add("contains on text counts accents", (c, d) =>
    text(c, d, "no text has an accent", (id, values) => values.flatMap((v) => [v, strip(v)].map((x) => contains(id, x, loose)))),
  );
  add("contains on text lower-cases accented letters", (c, d) =>
    text(c, d, "no text has an accented letter", (id, values) => values.map((v) => contains(id, v.toUpperCase(), asciiLower))),
  );

  for (const role of ["number", "date", "datetime"] as const) {
    for (const op of ["gt", "gte", "lt", "lte"]) {
      add(`${op} on ${role}`, (_c, d) => ({ op, field: need(d, role).id, value: cuts(need(d, role))[0]! }) as Condition);
    }
    add(`eq on ${role}`, (c, d) => deciding(c.seeded, leafOps(need(d, role).id, "eq", cuts(need(d, role))), "every record holds the same value"));
    add(`neq on ${role} matches an empty value`, (_c, d) => {
      const h = needEmpty(need(d, role));
      return { op: "neq", field: h.id, value: h.values[0]! as string };
    });
    add(`in on ${role}`, (c, d) => {
      const h = need(d, role, 2);
      return deciding(c.seeded, [{ cond: { op: "in", field: h.id, values: [h.values[0]!, h.values.at(-1)!] as string[] } }, { cond: { op: "in", field: h.id, values: [h.values[0]!] as string[] } }], "every record matches");
    });
    add(`empty and notEmpty on ${role}`, (_c, d) => {
      const h = needEmpty(need(d, role));
      return [{ op: "empty", field: h.id }, { op: "notEmpty", field: h.id }];
    });
  }
  add("eq 0 on number matches zero and not an empty value", (_c, d) => {
    const h = needEmpty(need(d, "number"));
    return h.values.includes(0) ? { op: "eq", field: h.id, value: 0 } : skip(`no record holds 0 in "${h.id}"`);
  });
  const bool = (d: Data, value: boolean): Held => {
    const h = need(d, "boolean");
    return h.values.includes(value) ? h : skip(`no record holds ${value} in "${h.id}"`);
  };
  const eqBool = (value: boolean) => (c: Ctx, d: Data): Condition => deciding(c.seeded, leafOps(bool(d, value).id, "eq", [value]), `every record holds ${value}`);
  add("eq false on boolean", eqBool(false));
  add("eq true on boolean", eqBool(true));
  add("neq true on boolean matches false and empty", (c, d) => deciding(c.seeded, leafOps(bool(d, true).id, "neq", [true]), "every record holds true"));
  add("empty and notEmpty on boolean, false is not empty", (_c, d) => {
    const h = needEmpty(bool(d, false));
    return [{ op: "empty", field: h.id }, { op: "notEmpty", field: h.id }];
  });
  add("eq on select", (c, d) => deciding(c.seeded, leafOps(need(d, "select").id, "eq", need(d, "select").values), "every record holds the same value"));
  add("in on select", (c, d) => {
    const h = need(d, "select", 2);
    return deciding(c.seeded, h.values.slice(1).map((v) => ({ cond: { op: "in", field: h.id, values: [h.values[0]!, v] as string[] } })), "no two values leave a record out");
  });
  add("empty and notEmpty on text", (_c, d) => {
    const h = needEmpty(need(d, "text"));
    return [{ op: "empty", field: h.id }, { op: "notEmpty", field: h.id }];
  });

  const tags = (c: Ctx, d: Data, why: string, make: (id: string, all: readonly string[]) => Iterable<{ cond: Condition; naive: Naive }>): Condition => {
    const h = need(d, "tags");
    return deciding(c.seeded, make(h.id, unique(h.values.flatMap(asList))), why);
  };
  const tagAt = (id: string, x: string, naive: (tag: string) => boolean) => ({ cond: { op: "contains", field: id, value: x } as Condition, naive: (v: Seeded["values"]) => asList(v[id]).some(naive) });
  add("contains on tags matches a whole element, case included", (c, d) =>
    tags(c, d, "no two tags differ only in case", (id, all) => all.map((x) => tagAt(id, x, (t) => t.toLowerCase() === x.toLowerCase()))),
  );
  add("contains on tags does not match part of an element", (c, d) =>
    tags(c, d, "no tag is long enough to take a part of", (id, all) => all.flatMap((t) => [t.slice(0, -1), t.slice(0, 2)].filter((x) => x !== "").map((x) => tagAt(id, x, (tag) => tag.includes(x))))),
  );
  add("in on tags matches any element", (c, d) =>
    tags(c, d, "no record has a tag that only a later element shows", (id, all) =>
      all.flatMap((a) => all.map((b) => ({ cond: { op: "in", field: id, values: [a, b] } as Condition, naive: (v: Seeded["values"]) => [a, b].includes(asList(v[id])[0] ?? "") }))),
    ),
  );
  add("empty and notEmpty on tags", (_c, d) => {
    const h = needEmpty(need(d, "tags"));
    return [{ op: "empty", field: h.id }, { op: "notEmpty", field: h.id }];
  });

  const combine = (c: Ctx, d: Data, make: (a: Condition, b: Condition, field: string) => { cond: Condition; naive?: Naive }): Condition => {
    function* candidates(): Generator<{ cond: Condition; naive?: Naive }> {
      for (const [a, b, field] of pairs(d)) yield make(a, b, field);
    }
    return deciding(c.seeded, candidates(), "the records cannot tell this combination from a wrong one");
  };
  add("and", (c, d) => combine(c, d, (a, b, field) => ({ cond: { op: "and", conditions: [a, { op: "notEmpty", field }, b] }, naive: holds({ op: "or", conditions: [a, b] }) })));
  add("or", (c, d) => combine(c, d, (a, b) => ({ cond: { op: "or", conditions: [a, b] }, naive: holds({ op: "and", conditions: [a, b] }) })));
  add("not", (c, d) => deciding(c.seeded, leaves(d).flat().map((condition) => ({ cond: { op: "not", condition } as Condition })), "no condition matches some records and not all"));
  add("not of an ordering matches an empty value", (_c, d) => {
    const role = (["number", "date", "datetime"] as const).find((r) => (d[r]?.values.length ?? 0) > 0 && d[r]!.empties > 0);
    if (role === undefined) return skip("no record has an empty number, date or datetime");
    return { op: "not", condition: { op: "gt", field: d[role]!.id, value: cuts(d[role]!)[0]! as number } };
  });
  add("nested and, or, not", (c, d) =>
    combine(c, d, (a, b) => {
      const either: Condition = { op: "or", conditions: [a, { op: "not", condition: b }] };
      const both: Condition = { op: "and", conditions: [b, a] };
      return { cond: { op: "and", conditions: [either, { op: "not", condition: both }] }, naive: holds({ op: "and", conditions: [either, both] }) };
    }),
  );
  return out;
}

/** A page size that walks `n` records in about four pages, and more than one when there are two. */
const pageSize = (n: number): number => Math.max(1, Math.min(500, Math.ceil(n / 4)));
const twoPages = (c: Ctx): number => (c.seed.length > 1 ? pageSize(c.seed.length) : skip("there is one record, so there is one page"));

/** The sort field whose records tie the most. */
function tieField(d: Data, records: readonly Seeded[]): Held {
  const tied = (["boolean", "select", "text", "number", "date", "datetime"] as const)
    .map((r) => d[r])
    .filter((h): h is Held => h !== undefined && h.values.length > 0 && h.values.length < records.length - h.empties)
    .sort((a, b) => a.values.length - b.values.length)[0];
  return tied ?? skip("no two records share a value the suite can sort by");
}

async function walked(c: Ctx, o: { limit: number; sort?: readonly SortSpec[]; filter?: Condition }): Promise<{ ids: string[]; pages: number }> {
  return walk(c, { cursor: c.cfg.offers.cursor, ...o });
}

async function tiedWalk(c: Ctx, field: string): Promise<void> {
  const sort: SortSpec[] = [{ field, dir: "asc" }];
  const w = await walked(c, { limit: twoPages(c), sort });
  const why = walkProblem(c, w.ids);
  assert(why === undefined, why!);
  const order = orderProblem(w.ids, tieGroups(c.seeded, sort, c.cfg.textOrder));
  assert(order === undefined, `the pages are not in the sorted order: ${order}`);
}

const sign = (n: number): number => (n < 0 ? -1 : n > 0 ? 1 : 0);
const numeric = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const letters = new Intl.Collator(undefined, { numeric: false, sensitivity: "base" });
const byBytes = (a: string, b: string): number => sign(compareBytes(a, b, "asc"));

/** Two texts that the two orders put differently, sorted both ways. */
async function textPair(c: Ctx, d: Data, digits: boolean): Promise<string | undefined> {
  const h = need(d, "text", 2);
  const values = h.values.filter(isText).filter((v) => /\d/.test(v) === digits);
  const other = digits && c.cfg.textOrder === "runtime" ? (a: string, b: string): number => sign(letters.compare(a, b)) : byBytes;
  for (const [i, a] of values.entries()) {
    for (const b of values.slice(i + 1)) {
      const runtime = sign(numeric.compare(a, b));
      if (runtime === 0 || runtime === other(a, b)) continue;
      for (const dir of dirs) await ordered(c, [{ field: h.id, dir }], { op: "in", field: h.id, values: [a, b] });
      return undefined;
    }
  }
  return skip(digits ? "no two texts with digits order differently as numbers and as characters" : "no two texts order differently by case or accents and by bytes");
}

/** Texts that every order puts the same way: increasing both as the runtime compares and by bytes. */
function plainWords(values: readonly string[]): string[] {
  const out: string[] = [];
  for (const v of [...values].sort((a, b) => numeric.compare(a, b))) {
    const last = out.at(-1);
    if (last === undefined || (numeric.compare(last, v) < 0 && byBytes(last, v) < 0)) out.push(v);
  }
  return out.slice(0, 10);
}

/** A POST no server can store: one that takes creates answers 400, one that does not answers 403 or 405. */
const createProbe: Check = {
  name: "create: an entity without create refuses a POST",
  note: "offers.create is false: the one write request of the run, with a value no server can store",
  run: async (c) => {
    const field = c.cfg.entity.fields[0]!;
    const value = field.type === "text" || field.type === "reference" ? 12345 : "not a value of this field";
    const reply = await c.create({ [field.id]: value });
    assert(reply.status === 403 || reply.status === 405, `offers.create is false, but a POST was answered as by an entity that takes creates: ${describe(reply)}`);
    c.expectError(reply, reply.status, reply.status === 403 ? { code: "forbidden" } : {});
  },
};

/**
 * Turns the checks of a writing run into those of a read-only one: the same names, so a list of known deviations
 * reads the same, with every check that would write skipped and every filter and sort built from the data.
 */
export function readOnlyChecks(checks: readonly Check[], cfg: ResolvedConfig, fields: Partial<Record<Role, string>>): Check[] {
  const builds = filterBuilds();
  const firstField = cfg.entity.fields[0]!.id;
  const data = (c: Ctx): Data => dataOf(cfg.entity, fields, c.seeded);
  const runs = new Map<string, Check["run"]>();

  runs.set("auth: a request without the credential is a 401", async (c) => {
    c.expectError(await c.api("GET", "", { anonymous: true }), 401, { code: "unauthorized" });
  });
  runs.set("paging: pages without a sort cover every record once", async (c) => {
    const w = await walked(c, { limit: twoPages(c) });
    const why = walkProblem(c, w.ids);
    assert(why === undefined, why!);
  });
  for (const kind of ["paging", "cursor"]) {
    runs.set(`${kind}: equal sort keys neither repeat nor skip a record`, async (c) => tiedWalk(c, tieField(data(c), c.seeded).id));
  }
  runs.set("cursor: pages follow next and cover every record once", async (c) => {
    const w = await walked(c, { limit: twoPages(c) });
    const why = walkProblem(c, w.ids);
    assert(why === undefined, why!);
    assert(w.pages > 1, "the first page had no next although more records exist");
  });
  runs.set("cursor: a filtered, sorted walk follows the filter and the sort", async (c) => {
    const d = data(c);
    const h = ROLES.map((r) => d[r]).find((x) => x !== undefined && x.field.type !== "tags" && x.values.length >= 2) ?? skip("no field has two distinct values to sort");
    const filter: Condition = h.empties > 0 ? { op: "notEmpty", field: h.id } : { op: "neq", field: h.id, value: h.values[0]! as string };
    const sort: SortSpec[] = [{ field: h.id, dir: "desc" }];
    const w = await walked(c, { limit: 1 + Math.floor(c.seed.length / 8), sort, filter });
    assert(new Set(w.ids).size === w.ids.length, `a record came back twice (${brief(w.ids)})`);
    const why = orderProblem(w.ids, tieGroups(c.seeded.filter((r) => holds(filter)(r.values)), sort, c.cfg.textOrder));
    assert(why === undefined, `${why}`);
  });
  runs.set("cursor: a page that holds everything has no next", async (c) => {
    if (c.seed.length > 500) skip("the records do not fit one page");
    const p = c.page(await c.list({ limit: 500 }));
    assert(p.next === null, `the last page carried next=${JSON.stringify(p.next)}`);
  });

  for (const [name, build] of builds) {
    runs.set(name, async (c) => {
      for (const cond of [build(c, data(c))].flat() as Condition[]) await matches(c, cond);
    });
  }
  runs.set("filter: total counts only the matching records", async (c) => {
    const cond = deciding(c.seeded, leaves(data(c)).flat().map((x) => ({ cond: x })), "no condition matches some records and not all");
    const p = c.page(await c.list({ filter: cond, limit: 0 }));
    const want = expectedIds(c.seeded, cond).size;
    assert(p.total === want, `total is ${p.total}, ${want} records match`);
  });
  runs.set("filter: an unknown operator is a 400 at /filter", async (c) => {
    c.expectError(await c.api("GET", "", { query: { filter: JSON.stringify({ op: "zz", field: firstField, value: "a" }) } }), 400, { pathStarts: "/filter" });
  });
  runs.set("sort: a direction that is not asc or desc is a 400", async (c) => {
    c.expectError(await c.api("GET", "", { query: { sort: JSON.stringify([{ field: firstField, dir: "up" }]) } }), 400);
  });

  for (const role of ["number", "date", "datetime", "boolean", "select"] as const) {
    runs.set(`sort: ${role}, both directions, empty values last`, async (c) => {
      const h = need(data(c), role, 2);
      for (const dir of dirs) await ordered(c, [{ field: h.id, dir }]);
      return h.empties > 0 ? undefined : `no record has an empty "${h.id}", so where empty values go was not seen`;
    });
  }
  runs.set("sort: plain text, both directions, empty values last", async (c) => {
    const h = need(data(c), "text", 2);
    const words = plainWords(h.values.filter(isText));
    if (words.length < 2) skip("no two texts order the same way in every collation");
    const some: Condition = { op: "in", field: h.id, values: words };
    const filter: Condition = h.empties > 0 ? { op: "or", conditions: [some, { op: "empty", field: h.id }] } : some;
    for (const dir of dirs) await ordered(c, [{ field: h.id, dir }], filter);
    return h.empties > 0 ? undefined : `no record has an empty "${h.id}", so where empty values go was not seen`;
  });
  runs.set("sort: text order ignores case and accents", async (c) => textPair(c, data(c), false));
  runs.set("sort: text order reads digits as numbers", async (c) => textPair(c, data(c), true));
  runs.set("sort: two keys, the second orders the first's ties", async (c) => {
    const d = data(c);
    for (const first of [d.boolean, d.select, d.text]) {
      for (const second of [d.number, d.date, d.datetime]) {
        if (first === undefined || second === undefined) continue;
        const apart = first.values.some((v) => unique(c.seeded.filter((r) => sameValue(r.values[first.id], v)).map((r) => r.values[second.id] ?? null)).length > 1);
        if (!apart) continue;
        await ordered(c, [{ field: first.id, dir: "asc" }, { field: second.id, dir: "desc" }]);
        return undefined;
      }
    }
    return skip("no records tie on a boolean, select or text field and differ in a number, date or datetime");
  });

  const asWritten = /^(get:|paging: |filter: (an unknown field|viewerIn|malformed)|sort: (an unknown field|malformed)|cursor: a cursor with an offset|can: a can|delete: never deleted: every record)/;
  const refusals = /^can: a refused (update|delete|action)/;
  const out: Check[] = checks.map((check): Check => {
    const run = runs.get(check.name);
    const bare = { name: check.name, ...(check.note === undefined ? {} : { note: check.note }) };
    if (run !== undefined) {
      // A skip the options or the entity already give stands; one the writing run takes from its seed does not.
      const stands = check.skip !== undefined && /offers\.(total|cursor)|no credential/.test(check.skip);
      return stands ? check : { ...bare, run };
    }
    if (asWritten.test(check.name)) return check;
    if (refusals.test(check.name)) {
      if (check.skip !== undefined) return check;
      const action = cfg.entity.actions?.find((a) => check.name === `can: a refused action ${a.id} is a 403 and changes nothing`);
      const given = action === undefined ? undefined : actionInput(cfg, action).given;
      return { ...check, note: [given, "sends a write that the server must refuse"].filter(Boolean).join("; ") };
    }
    return { ...bare, skip: WRITES, run: async () => fail(WRITES) };
  });
  const at = out.findIndex((c) => c.name.startsWith("create:"));
  return [...out.slice(0, at), createProbe, ...out.slice(at)];
}
