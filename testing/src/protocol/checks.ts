// The catalogue of checks. `buildChecks` lists every check by name, with the reason it is skipped when the
// entity or the options say it cannot run; the run itself only needs the names and the `run` functions.
import type { Condition, FieldValue, SortSpec } from "@yadad/core";
import type { ReferenceSortResolver } from "@yadad/runtime";
import { assert, describe, fail, isEmptyValue, isObject, sameValue, skip, type Rec, type Ctx, type ResolvedConfig } from "./context.js";
import { PLAIN_TEXT, ROLE_NEEDS, analyze, expectedIds, orderProblem, tieGroups, type Analysis, type Role, type RoleInfo, type Values, type Seeded } from "./seed.js";

export interface Check {
  readonly name: string;
  /** Why the check cannot run for this backend, known before any request is sent. */
  readonly skip?: string;
  /** What an option did to this check; it is part of the result's detail. */
  readonly note?: string;
  /** A string returned by a passing run is added to the detail. */
  readonly run: (c: Ctx) => Promise<string | undefined | void>;
}

const never = async (): Promise<void> => undefined;

/** A valid value for each required input of an action, with dates near today when the backend needs that, and over them what the caller gave. */
export const actionInput = (cfg: ResolvedConfig, action: NonNullable<ResolvedConfig["entity"]["actions"]>[number]): { values: Values; problem?: string; given?: string } => {
  const opt = cfg.actions[action.id];
  const supplied = opt?.input ?? {};
  // A function not called yet may give any input, so it is not a reason to skip.
  const open = (action.input ?? []).filter((f) => !(f.id in supplied));
  const r = analyze({ entity: { ...cfg.entity, fields: open }, ...(cfg.todayIso === undefined ? {} : { todayIso: cfg.todayIso }) });
  const given = Object.keys(supplied).length === 0 ? undefined : `input ${Object.keys(supplied).join(", ")} from actions.${action.id}.input`;
  if (r.problem !== undefined && opt?.lateInput !== true) return { values: supplied, problem: r.problem };
  return { values: { ...r.base, ...supplied }, ...(given === undefined ? {} : { given }) };
};
export const brief = (ids: Iterable<string>): string => [...ids].slice(0, 6).join(", ");

function needRole(an: Analysis, role: Role): string | undefined {
  const info = an.roles[role];
  if (info === undefined) return `the entity has no ${role} field the suite can write`;
  if (info.values.length < ROLE_NEEDS[role]) return `the ${role} field "${info.field.id}" accepts only ${info.values.length} of the ${ROLE_NEEDS[role]} distinct values these checks need`;
  return undefined;
}
const needOptional = (an: Analysis, role: Role): string | undefined =>
  needRole(an, role) ?? (an.roles[role]!.required ? `the ${role} field "${an.roles[role]!.field.id}" is required, so it is never empty` : undefined);

const sorted = (info: RoleInfo): FieldValue[] => [...info.values].sort((a, b) => (typeof a === "number" && typeof b === "number" ? a - b : String(a) < String(b) ? -1 : 1));
/** The value the ordering checks cut at: 9 when 10 is also there (they differ as text), else the middle one. */
function boundary(info: RoleInfo): FieldValue {
  if (info.role === "number" && info.values.includes(9) && info.values.includes(10)) return 9;
  return sorted(info)[Math.floor(info.values.length / 2)]!;
}
const absent = (role: Role): FieldValue => (role === "number" ? 123456 : role === "date" ? "2099-01-01" : role === "datetime" ? "2099-01-01T00:00:00.000Z" : "no such value");

// ---- Filters

/** Asks the server for `cond` and compares with what the runtime's evaluateCondition says about the suite's own records. */
export async function matches(c: Ctx, cond: Condition): Promise<void> {
  const got = await c.listAll({ filter: cond });
  const want = expectedIds(c.seeded, cond);
  const have = new Set(c.own(got).map((r) => r.id));
  const extra = [...have].filter((i) => !want.has(i));
  const missing = [...want].filter((i) => !have.has(i));
  assert(extra.length === 0 && missing.length === 0, `the server matched ${have.size} records, the runtime matches ${want.size}; it returned ${extra.length} too many (${brief(extra)}) and left out ${missing.length} (${brief(missing)})`);
  if (c.cfg.fresh) assert(got.length === have.size, `the server returned ${got.length} records, ${got.length - have.size} of them not the suite's`);
}

const filterCheck = (name: string, cond: Condition | undefined, why?: string): Check => ({
  name,
  ...(why === undefined && cond !== undefined ? {} : { skip: why ?? "no value to filter on" }),
  run: cond === undefined ? never : (c) => matches(c, cond),
});

function filterChecks(an: Analysis, total: boolean): Check[] {
  const out: Check[] = [];
  const f = (role: Role): string => an.roles[role]?.field.id ?? "";
  const val = (role: Role, i = 0): FieldValue => an.roles[role]?.values[i] ?? null;
  const cond = (role: Role, op: string, extra: Record<string, unknown>): Condition => ({ op, field: f(role), ...extra }) as Condition;

  // text
  const t = needRole(an, "text");
  const textVal = (w: string): string => (an.roles.text?.values.includes(w) ? w : String(val("text")));
  out.push(
    filterCheck("filter: eq on text is exact, case and accents included", t === undefined ? cond("text", "eq", { value: textVal("alpha") }) : undefined, t),
    filterCheck("filter: neq on text matches an empty value", t === undefined ? cond("text", "neq", { value: textVal("alpha") }) : undefined, t),
    filterCheck("filter: in on text", t === undefined ? cond("text", "in", { values: [textVal("alpha"), textVal("beta"), "no such value"] }) : undefined, t),
    filterCheck("filter: contains on text ignores case", t === undefined ? cond("text", "contains", { value: "ALPHA" }) : undefined, t),
    filterCheck("filter: contains on text counts accents", t === undefined ? cond("text", "contains", { value: "alp" }) : undefined, t),
    filterCheck("filter: contains on text lower-cases accented letters", t === undefined ? cond("text", "contains", { value: "ÁLP" }) : undefined, t),
  );
  // the ordered types
  for (const role of ["number", "date", "datetime"] as const) {
    const why = needRole(an, role);
    const info = an.roles[role];
    const b = info === undefined ? null : boundary(info);
    const s = info === undefined ? [] : sorted(info);
    const k = (op: string): Condition | undefined => (why === undefined ? cond(role, op, { value: b }) : undefined);
    for (const op of ["gt", "gte", "lt", "lte"]) out.push(filterCheck(`filter: ${op} on ${role}`, k(op), why));
    out.push(
      filterCheck(`filter: eq on ${role}`, k("eq"), why),
      filterCheck(`filter: neq on ${role} matches an empty value`, k("neq"), why),
      filterCheck(`filter: in on ${role}`, why === undefined ? cond(role, "in", { values: [s[0], s[2], absent(role)] }) : undefined, why),
    );
    const w2 = needOptional(an, role);
    out.push({
      name: `filter: empty and notEmpty on ${role}`,
      ...(w2 === undefined ? {} : { skip: w2 }),
      run: async (c) => {
        await matches(c, cond(role, "empty", {}));
        await matches(c, cond(role, "notEmpty", {}));
      },
    });
  }
  // zero and false are values, not empty
  const nz = needRole(an, "number") ?? (an.roles.number!.values.includes(0) ? undefined : `the number field "${f("number")}" does not accept 0`);
  out.push(filterCheck("filter: eq 0 on number matches zero and not an empty value", nz === undefined ? cond("number", "eq", { value: 0 }) : undefined, nz));
  const b2 = needRole(an, "boolean");
  out.push(
    filterCheck("filter: eq false on boolean", b2 === undefined ? cond("boolean", "eq", { value: false }) : undefined, b2),
    filterCheck("filter: eq true on boolean", b2 === undefined ? cond("boolean", "eq", { value: true }) : undefined, b2),
    filterCheck("filter: neq true on boolean matches false and empty", b2 === undefined ? cond("boolean", "neq", { value: true }) : undefined, b2),
  );
  const b3 = needOptional(an, "boolean");
  out.push({
    name: "filter: empty and notEmpty on boolean, false is not empty",
    ...(b3 === undefined ? {} : { skip: b3 }),
    run: async (c) => {
      await matches(c, cond("boolean", "empty", {}));
      await matches(c, cond("boolean", "notEmpty", {}));
    },
  });
  const s2 = needRole(an, "select");
  out.push(
    filterCheck("filter: eq on select", s2 === undefined ? cond("select", "eq", { value: val("select", 1) }) : undefined, s2),
    filterCheck("filter: in on select", s2 === undefined ? cond("select", "in", { values: [val("select", 0), val("select", 1)] }) : undefined, s2),
  );
  const text2 = needOptional(an, "text");
  out.push({
    name: "filter: empty and notEmpty on text",
    ...(text2 === undefined ? {} : { skip: text2 }),
    run: async (c) => {
      await matches(c, cond("text", "empty", {}));
      await matches(c, cond("text", "notEmpty", {}));
    },
  });
  // tags
  const g = needRole(an, "tags");
  out.push(
    filterCheck("filter: contains on tags matches a whole element, case included", g === undefined ? cond("tags", "contains", { value: "red" }) : undefined, g),
    filterCheck("filter: contains on tags does not match part of an element", g === undefined ? cond("tags", "contains", { value: "re" }) : undefined, g),
    filterCheck("filter: in on tags matches any element", g === undefined ? cond("tags", "in", { values: ["blue", "rose"] }) : undefined, g),
  );
  const g2 = needOptional(an, "tags");
  out.push({
    name: "filter: empty and notEmpty on tags",
    ...(g2 === undefined ? {} : { skip: g2 }),
    run: async (c) => {
      await matches(c, cond("tags", "empty", {}));
      await matches(c, cond("tags", "notEmpty", {}));
    },
  });
  // combinators over whatever roles exist
  const ordered = (["number", "date", "datetime"] as const).find((r) => needRole(an, r) === undefined);
  const present = (["text", "number", "boolean", "select", "date", "datetime", "tags"] as const).filter((r) => needRole(an, r) === undefined);
  const a = present[0];
  const b = present[1];
  const leaf = (r: Role | undefined, n: number): Condition | undefined => (r === undefined ? undefined : r === "boolean" ? cond(r, "eq", { value: an.roles[r]!.values[n] }) : cond(r, r === "tags" ? "contains" : "eq", { value: r === "tags" ? "red" : an.roles[r]!.values[n] }));
  const l1 = leaf(a, 0);
  const l2 = leaf(b, 1);
  const noTwo = present.length < 2 ? "the entity has fewer than two fields the suite can filter on" : undefined;
  out.push(
    filterCheck("filter: and", l1 !== undefined && l2 !== undefined ? { op: "and", conditions: [l1, cond(a!, "notEmpty", {}), l2] } : undefined, noTwo),
    filterCheck("filter: or", l1 !== undefined && l2 !== undefined ? { op: "or", conditions: [l1, l2] } : undefined, noTwo),
    filterCheck("filter: not", l1 !== undefined ? { op: "not", condition: l1 } : undefined, l1 === undefined ? "the entity has no field the suite can filter on" : undefined),
    filterCheck("filter: not of an ordering matches an empty value", ordered !== undefined && needOptional(an, ordered) === undefined ? { op: "not", condition: cond(ordered, "gt", { value: boundary(an.roles[ordered]!) }) } : undefined, ordered === undefined ? "the entity has no number, date or datetime field" : needOptional(an, ordered)),
    filterCheck("filter: nested and, or, not", l1 !== undefined && l2 !== undefined ? { op: "and", conditions: [{ op: "or", conditions: [l1, { op: "not", condition: l2 }] }, { op: "not", condition: { op: "and", conditions: [l2, l1] } }] } : undefined, noTwo),
  );
  // total
  out.push({
    name: "filter: total counts only the matching records",
    ...(total ? (l1 === undefined ? { skip: "the entity has no field the suite can filter on" } : {}) : { skip: "the backend does not count (offers.total is false)" }),
    run: async (c) => {
      const cnd = l1!;
      const want = expectedIds(c.seeded, cnd).size;
      assert(want > 0 && want < c.seed.length, "the seed does not separate this filter: every record or none matches");
      const p = c.page(await c.list({ filter: cnd, limit: 0 }));
      assert(p.total !== undefined, "limit=0 answered without a total");
      if (c.cfg.fresh) assert(p.total === want, `total is ${p.total}, ${want} records match`);
      else assert(p.total >= want, `total is ${p.total}, at least ${want} records match`);
    },
  });
  // refusals
  const bad = (name: string, filter: unknown, raw?: string): Check => ({
    name,
    run: async (c) => {
      const reply = await c.api("GET", "", { query: { filter: raw ?? JSON.stringify(filter) } });
      c.expectError(reply, 400, { pathStarts: "/filter" });
    },
  });
  const anyField = an.roles.text?.field.id ?? Object.values(an.roles)[0]?.field.id ?? "x";
  out.push(
    bad("filter: an unknown operator is a 400 at /filter", { op: "zz", field: anyField, value: "a" }),
    bad("filter: an unknown field is a 400 at /filter", { op: "eq", field: "zz_no", value: "a" }),
    bad("filter: viewerIn is a 400 at /filter", { op: "viewerIn", fact: "x", values: ["a"] }),
    bad("filter: malformed JSON is a 400 at /filter", undefined, "{not json"),
  );
  return out;
}

// ---- Sorting

export const dirs = ["asc", "desc"] as const;

/** The server's order for `sort`, compared with the runtime's, as groups of equal keys. */
export async function ordered(c: Ctx, sort: readonly SortSpec[], filter?: Condition): Promise<void> {
  const got = await c.listAll({ sort, ...(filter === undefined ? {} : { filter }) });
  const records: Seeded[] = filter === undefined ? c.seeded : c.seeded.filter((r) => expectedIds([r], filter).size > 0);
  // A via sort key (card 116) reads the referenced record. The suite seeds one parent and every row points
  // at it, so the oracle reads the parent's value for every row; a row that points elsewhere reads empty.
  const resolve: ReferenceSortResolver | undefined = sort.some((s) => s.via !== undefined) && c.cfg.parent !== undefined
    ? (key, record) => (key.via === undefined ? record.values[key.field] : record.values[key.via] === c.parentId ? c.cfg.parent!.values[key.field] : undefined)
    : undefined;
  const groups = tieGroups(records, sort, c.cfg.textOrder, resolve);
  const ids = c.own(got).map((r) => r.id);
  const why = orderProblem(ids, groups);
  assert(why === undefined, `${sort.map((s) => `${s.field} ${s.dir}`).join(", ")}: ${why}`);
  if (c.cfg.fresh) assert(got.length === ids.length, "the server returned records that are not the suite's");
}

function sortChecks(an: Analysis, cfg: ResolvedConfig): Check[] {
  const bytes = cfg.textOrder === "bytes" ? 'textOrder is "bytes": the server is held to the byte order of its texts, not the runtime\'s' : undefined;
  const out: Check[] = [];
  for (const role of ["number", "date", "datetime", "boolean", "select"] as const) {
    const why = needRole(an, role);
    const field = an.roles[role]?.field.id ?? "";
    out.push({
      name: `sort: ${role}, both directions, empty values last`,
      ...(why === undefined ? {} : { skip: why }),
      run: async (c) => {
        for (const dir of dirs) await ordered(c, [{ field, dir }]);
      },
    });
  }
  const t = needRole(an, "text");
  const tf = an.roles.text?.field.id ?? "";
  const plain = (words: readonly string[]): Condition => ({ op: "in", field: tf, values: [...words] });
  const textCheck = (name: string, words: readonly string[], withEmpty: boolean, tellsOrders = false): Check => ({
    name,
    ...(bytes === undefined ? {} : { note: bytes }),
    ...(t === undefined ? {} : { skip: t }),
    run: async (c) => {
      const filter: Condition = withEmpty && !an.roles.text!.required ? { op: "or", conditions: [plain(words), { op: "empty", field: tf }] } : plain(words);
      if (tellsOrders && c.cfg.textOrder === "bytes") {
        const held = c.seeded.filter((r) => expectedIds([r], filter).size > 0);
        const sort: SortSpec[] = [{ field: tf, dir: "asc" }];
        if (JSON.stringify(tieGroups(held, sort)) === JSON.stringify(tieGroups(held, sort, "bytes"))) skip("these texts order the same by bytes and as the runtime orders them");
      }
      for (const dir of dirs) await ordered(c, [{ field: tf, dir }], filter);
    },
  });
  out.push(
    textCheck("sort: plain text, both directions, empty values last", PLAIN_TEXT, true),
    // These two follow the runtime's collation (numeric, accents and case ignored when ordering). A backend whose
    // database orders text differently lists them as known deviations.
    textCheck("sort: text order ignores case and accents", ["alpha", "Alpha", "álpha", "ALPHA two", "beta"], false, true),
    textCheck("sort: text order reads digits as numbers", ["item 10", "item 2", "item 9", "alpha"], false, true),
  );
  const keys = (["boolean", "select", "text"] as const).find((r) => needRole(an, r) === undefined);
  const second = (["number", "date", "datetime"] as const).find((r) => needRole(an, r) === undefined);
  out.push({
    name: "sort: two keys, the second orders the first's ties",
    ...(bytes === undefined || keys !== "text" ? {} : { note: bytes }),
    ...(keys === undefined || second === undefined ? { skip: "the entity needs a boolean, select or text field and a number, date or datetime field" } : {}),
    run: async (c) => {
      await ordered(c, [{ field: an.roles[keys!]!.field.id, dir: "asc" }, { field: an.roles[second!]!.field.id, dir: "desc" }]);
    },
  });
  const field = Object.values(an.roles)[0]?.field.id ?? "x";
  const badSort = (name: string, sort: string): Check => ({
    name,
    run: async (c) => {
      c.expectError(await c.api("GET", "", { query: { sort } }), 400);
    },
  });
  out.push(
    badSort("sort: a direction that is not asc or desc is a 400", JSON.stringify([{ field, dir: "up" }])),
    badSort("sort: an unknown field is a 400", JSON.stringify([{ field: "zz_no", dir: "asc" }])),
    badSort("sort: malformed JSON is a 400", "[bad"),
  );
  // A sort that goes through a reference (card 116). The suite seeds one parent and every row points at it,
  // so every row's key reads the parent's value: the order check is the tie check. The 400s pin the wire rules.
  const via = cfg.viaSort;
  if (via !== undefined) {
    out.push({
      name: `sort: through a reference (${via.via}.${via.field}), both directions`,
      ...(cfg.readOnly ? { skip: "a read-only run lists records that may point at records the suite does not hold, so the expected order is unknown" } : {}),
      run: async (c) => {
        for (const dir of dirs) await ordered(c, [{ field: via.field, via: via.via, dir }]);
      },
    });
    const notAField = cfg.entity.fields.find((f) => f.type !== "reference")?.id ?? "zz_no";
    out.push(
      badSort("sort: a via that is not a field is a 400", JSON.stringify([{ field: via.field, via: "zz_no", dir: "asc" }])),
      badSort(`sort: a via that is not a reference field is a 400`, JSON.stringify([{ field: via.field, via: notAField, dir: "asc" }])),
      badSort("sort: a field the referenced record does not have is a 400", JSON.stringify([{ field: "zz_no", via: via.via, dir: "asc" }])),
    );
  }
  return out;
}

// ---- Paging

/** Every id the server lists, page by page, and how many pages it took. */
export async function walk(c: Ctx, o: { cursor: boolean; limit: number; sort?: readonly SortSpec[]; filter?: Condition }): Promise<{ ids: string[]; pages: number; last: { next: string | null } }> {
  const ids: string[] = [];
  let cursor: string | undefined;
  let offset = 0;
  for (let pages = 1; pages <= 400; pages += 1) {
    const q = { limit: o.limit, ...(o.sort === undefined ? {} : { sort: o.sort }), ...(o.filter === undefined ? {} : { filter: o.filter }), ...(o.cursor ? (cursor === undefined ? {} : { cursor }) : { offset }) };
    const p = c.page(await c.list(q));
    assert(p.items.length <= o.limit, `a page of limit ${o.limit} held ${p.items.length} records`);
    ids.push(...p.items.map((r) => r.id));
    if (o.cursor) {
      if (p.next === null) return { ids, pages, last: p };
      cursor = p.next;
    } else {
      offset += o.limit;
      if (p.items.length < o.limit) return { ids, pages, last: p };
    }
  }
  return fail("the walk did not end after 400 pages");
}

export function walkProblem(c: Ctx, ids: readonly string[]): string | undefined {
  if (new Set(ids).size !== ids.length) return `a record came back twice (${brief(ids.filter((id, i) => ids.indexOf(id) !== i))})`;
  const missing = [...c.known()].filter((id) => !ids.includes(id));
  return missing.length > 0 ? `${missing.length} record(s) were never returned (${brief(missing)})` : undefined;
}

function pagingChecks(an: Analysis, cfg: ResolvedConfig): Check[] {
  const out: Check[] = [];
  const tieRole = (["boolean", "select", "text", "number", "date", "datetime"] as const).find((r) => needRole(an, r) === undefined);
  const tieSort: SortSpec[] = tieRole === undefined ? [] : [{ field: an.roles[tieRole]!.field.id, dir: "asc" }];
  const cursor = cfg.offers.cursor;
  const limit = cfg.fresh ? 3 : 100;
  if (!cursor) {
    out.push(
      {
        name: "paging: pages without a sort cover every record once",
        run: async (c) => {
          const w = await walk(c, { cursor: false, limit });
          const why = walkProblem(c, w.ids);
          assert(why === undefined, why!);
        },
      },
      {
        name: "paging: equal sort keys neither repeat nor skip a record",
        ...(tieRole === undefined ? { skip: "the entity has no field the suite can sort by" } : {}),
        run: async (c) => {
          const w = await walk(c, { cursor: false, limit, sort: tieSort });
          const why = walkProblem(c, w.ids);
          assert(why === undefined, why!);
          const order = orderProblem(w.ids.filter((id) => c.seedIds.has(id)), tieGroups(c.seeded, tieSort, c.cfg.textOrder));
          assert(order === undefined, `the pages are not in the sorted order: ${order}`);
        },
      },
      {
        name: "paging: limit=0 returns no items and the total",
        ...(cfg.offers.total ? {} : { skip: "the backend does not count (offers.total is false)" }),
        run: async (c) => {
          const p = c.page(await c.list({ limit: 0 }));
          assert(p.items.length === 0, `limit=0 returned ${p.items.length} items`);
          assert(p.total !== undefined, "limit=0 answered without a total");
          const known = c.known().size;
          if (c.cfg.fresh) assert(p.total === known, `total is ${p.total}, the account holds ${known} records`);
          else assert(p.total >= known, `total is ${p.total}, the suite alone made ${known}`);
        },
      },
      {
        name: "paging: total ignores offset and limit",
        ...(cfg.offers.total ? {} : { skip: "the backend does not count (offers.total is false)" }),
        run: async (c) => {
          const a = c.page(await c.list({ limit: 0 })).total;
          const b = c.page(await c.list({ offset: 2, limit: 3 })).total;
          assert(a !== undefined && b !== undefined && a === b, `total was ${a} for limit=0 and ${b} for offset=2&limit=3`);
        },
      },
      {
        name: "paging: an offset past the end gives an empty page",
        run: async (c) => {
          const p = c.page(await c.list({ offset: 100000, limit: 3 }));
          assert(p.items.length === 0, `an offset past the end returned ${p.items.length} items`);
        },
      },
      {
        name: "paging: a server without cursors answers 400 to a cursor",
        run: async (c) => {
          c.expectError(await c.list({ cursor: "zz" }), 400);
        },
      },
    );
  } else {
    out.push(
      {
        name: "cursor: pages follow next and cover every record once",
        run: async (c) => {
          const w = await walk(c, { cursor: true, limit });
          const why = walkProblem(c, w.ids);
          assert(why === undefined, why!);
          assert(w.pages > 1 || c.known().size <= limit, "the first page had no next although more records exist");
        },
      },
      {
        name: "cursor: equal sort keys neither repeat nor skip a record",
        ...(tieRole === undefined ? { skip: "the entity has no field the suite can sort by" } : {}),
        run: async (c) => {
          const w = await walk(c, { cursor: true, limit, sort: tieSort });
          const why = walkProblem(c, w.ids);
          assert(why === undefined, why!);
          const order = orderProblem(w.ids.filter((id) => c.seedIds.has(id)), tieGroups(c.seeded, tieSort, c.cfg.textOrder));
          assert(order === undefined, `the pages are not in the sorted order: ${order}`);
        },
      },
      {
        name: "cursor: a filtered, sorted walk follows the filter and the sort",
        ...(tieRole === undefined ? { skip: "the entity has no field the suite can sort by" } : {}),
        run: async (c) => {
          const role = Object.values(an.roles).find((r) => r.values.length >= 2 && r.role !== "tags")!;
          const filter: Condition = { op: "notEmpty", field: role.field.id };
          const sort: SortSpec[] = [{ field: role.field.id, dir: "desc" }];
          const w = await walk(c, { cursor: true, limit, sort, filter });
          const want = c.seeded.filter((r) => expectedIds([r], filter).size > 0);
          const own = w.ids.filter((id) => c.seedIds.has(id));
          assert(new Set(w.ids).size === w.ids.length, "a record came back twice");
          const why = orderProblem(own, tieGroups(want, sort, c.cfg.textOrder));
          assert(why === undefined, `${why}`);
        },
      },
      {
        name: "cursor: a page that holds everything has no next",
        run: async (c) => {
          const p = c.page(await c.list({ limit: 500 }));
          assert(p.next === null, `the last page carried next=${JSON.stringify(p.next)}`);
        },
      },
      {
        name: "cursor: a cursor with an offset is a 400",
        run: async (c) => {
          const p = c.page(await c.list({ limit: 1 }));
          c.expectError(await c.list({ cursor: p.next ?? "zz", offset: 0 }), 400);
        },
      },
    );
  }
  out.push(
    {
      name: "paging: the default order is stable",
      run: async (c) => {
        const a = (await c.listAll()).map((r) => r.id);
        const b = (await c.listAll()).map((r) => r.id);
        assert(a.length === b.length && a.every((id, i) => id === b[i]), "two identical requests returned a different order");
      },
    },
    {
      name: "paging: limit=500 is allowed",
      run: async (c) => {
        c.page(await c.list({ limit: 500 }));
      },
    },
    {
      name: "paging: a limit above 500 is a 400, never reduced",
      run: async (c) => {
        c.expectError(await c.list({ limit: 501 }), 400);
      },
    },
    {
      name: "paging: a negative or non-integer limit or offset is a 400",
      run: async (c) => {
        for (const q of [{ limit: -1 }, { limit: "abc" }, { offset: -1 }, { offset: "1.5" }]) c.expectError(await c.list(q), 400);
      },
    },
  );
  return out;
}

// ---- Reading, creating, errors

function baseChecks(an: Analysis, cfg: ResolvedConfig): Check[] {
  const e = cfg.entity;
  const required = e.fields.find((f) => f.required === true && f.readOnly !== true && f.id !== cfg.parent?.field);
  const hasChange = Object.values(an.roles).some((r) => r.values.length >= 2);
  return [
    {
      name: "create: 201 with a well-formed record",
      ...(cfg.unique.length === 0 ? {} : { note: `unique: ${cfg.unique.join(", ")}: no two records the suite writes share a value` }),
      run: async (c) => {
        assert(c.seedReplies.length > 0, "no seed record was attempted");
        for (const [i, reply] of c.seedReplies.entries()) {
          assert(reply.status === 201, `seed record ${i + 1} was refused: ${describe(reply)}`);
          const r = c.record(reply.json);
          const sent = c.seedSent[i]!;
          for (const [k, v] of Object.entries(sent)) {
            assert(sameValue(r.values[k], v) || (Array.isArray(v) && Array.isArray(r.values[k])), `the record does not echo ${k}: sent ${JSON.stringify(v)}, got ${JSON.stringify(r.values[k])}`);
          }
        }
        assert(new Set(c.seed.map((r) => r.id)).size === c.seed.length, "two records got the same id");
      },
    },
    ...cfg.unique.map((id): Check => ({
      name: `unique: a second record with the same ${id} is refused at /values/${id}`,
      run: async (c) => {
        // An optional field may be left out of a seed-shaped record, so it is given a value here.
        const base = c.values(160);
        const first = await c.made(isEmptyValue(base[id]) ? c.claim({ ...base, [id]: c.an.pools[id]?.[0] ?? null }) : base);
        assert(!isEmptyValue(first.values[id]), `the record does not hold ${id}`);
        const reply = await c.create({ ...c.values(161), [id]: first.values[id]! });
        assert(reply.status === 400 || reply.status === 409, `${id} is listed in unique, but a second record with the same value was answered ${describe(reply)}`);
        c.expectError(reply, reply.status, { code: reply.status === 400 ? "invalid-value" : "conflict", path: `/values/${id}` });
      },
    })),
    {
      name: "create: an entityRevision other than the server's is accepted",
      run: async (c) => {
        for (const entityRevision of [c.rev + 5, 0]) {
          const reply = await c.create(c.values(101), { entityRevision });
          assert(reply.status === 201, `entityRevision ${entityRevision} was refused: ${describe(reply)}`);
          const r = c.record(reply.json);
          await c.remove(r.id);
        }
      },
    },
    {
      name: "create: a required field left out is filled in or refused at /values/<field>",
      ...(required === undefined ? { skip: "the entity has no required field to leave out" } : {}),
      run: async (c) => {
        const values = { ...c.values(102) };
        delete values[required!.id];
        const reply = await c.create(values);
        if (reply.status === 201) {
          const r = c.record(reply.json);
          assert(!isEmptyValue(r.values[required!.id]), `the record was stored with ${required!.id} empty; a server may fill the value in, never store it empty`);
          await c.remove(r.id);
        } else {
          c.expectError(reply, 400, { path: `/values/${required!.id}` });
        }
      },
    },
    {
      name: "create: an unknown field is a 400 at /values/<field>",
      run: async (c) => {
        c.expectError(await c.create({ ...c.values(103), zz_unknown: 1 }), 400, { path: "/values/zz_unknown" });
      },
    },
    {
      name: "create: a wrong-typed value is a 400 at /values/<field>",
      run: async (c) => {
        const { field, value } = c.invalidValue();
        c.expectError(await c.create({ ...c.values(104), [field]: value as FieldValue }), 400, { path: `/values/${field}` });
      },
    },
    {
      name: "create: a can in the request body is ignored",
      ...(hasChange ? {} : { skip: "the suite found no field it can change" }),
      run: async (c) => {
        const reply = await c.create(c.values(105), { can: { update: false, delete: false } });
        assert(reply.status === 201, `a body with a can was refused: ${describe(reply)}`);
        const r = c.record(reply.json);
        const patched = await c.api("PATCH", `/${c.enc(r.id)}`, { body: { values: c.patchFor(r), entityRevision: c.rev, baseVersion: r.version } });
        assert(patched.status === 200, `the record could not be changed after a create that sent can: ${describe(patched)}`);
        await c.remove(r.id);
      },
    },
    {
      name: "get: 200 with the same id, version and values",
      run: async (c) => {
        const r0 = c.seed[0]!;
        const reply = await c.api("GET", `/${c.enc(r0.id)}`);
        assert(reply.status === 200, `expected 200, got ${describe(reply)}`);
        c.note(reply.json);
        const r = c.record(reply.json);
        assert(r.id === r0.id && r.version === r0.version, "the id or version differs from the create answer");
        assert(Object.entries(r0.values).every(([k, v]) => sameValue(r.values[k], v)), "the values differ from the create answer");
      },
    },
    {
      name: "get: an unknown id is a 404 not-found",
      run: async (c) => {
        c.expectError(await c.api("GET", "/zz-no-such-record"), 404, { code: "not-found" });
      },
    },
    {
      name: "get: an unknown entity is a 404 not-found",
      run: async (c) => {
        c.expectError(await c.http.send("GET", "/zz_no_such_entity"), 404, { code: "not-found" });
      },
    },
    {
      name: "auth: a request without the credential is a 401",
      ...(cfg.hasCredential ? {} : { skip: "no credential was given, so the backend is taken to have no sign-in" }),
      run: async (c) => {
        c.expectError(await c.api("GET", "", { anonymous: true }), 401, { code: "unauthorized" });
        const reply = await c.api("POST", "", { anonymous: true, body: { values: c.values(106), entityRevision: c.rev } });
        if (reply.status === 201 && isObject(reply.json) && typeof reply.json["id"] === "string") {
          c.mine.add(reply.json["id"]);
          fail("a create without the credential was accepted");
        }
        c.expectError(reply, 401, { code: "unauthorized" });
      },
    },
    {
      name: "errors: a method the route does not allow answers in the protocol body",
      run: async (c) => {
        const reply = await c.api("PUT", `/${c.enc(c.seed[0]!.id)}`, { body: { values: {} } });
        assert(reply.status === 404 || reply.status === 405, `expected 404 or 405, got ${describe(reply)}`);
        c.expectError(reply, reply.status);
      },
    },
    {
      name: "errors: a body that is not JSON is a 400",
      run: async (c) => {
        c.expectError(await c.api("POST", "", { rawBody: "{not json" }), 400);
      },
    },
  ];
}

// ---- Writes

const patch = (c: Ctx, id: string, values: unknown, baseVersion?: string) =>
  c.api("PATCH", `/${c.enc(id)}`, { body: { values, entityRevision: c.rev, ...(baseVersion === undefined ? {} : { baseVersion }) } });

function writeChecks(an: Analysis, cfg: ResolvedConfig): Check[] {
  const noEmpty = Object.entries(cfg.noEmptyState);
  const change = Object.values(an.roles).some((r) => r.values.length >= 2) ? undefined : "the suite found no field it can change";
  const three = Object.values(an.roles).some((r) => r.values.length >= 3) ? undefined : "no field accepts three distinct values";
  const clearable = (id: string, required: boolean, values: number): boolean => !required && values >= 2 && !(id in cfg.noEmptyState);
  const role = Object.values(an.roles).find((r) => clearable(r.field.id, r.required, r.values.length));
  // With every role field unable to be empty, another optional field still shows that null clears.
  const other = noEmpty.length === 0 ? undefined : cfg.entity.fields.find((f) => clearable(f.id, f.required === true, an.pools[f.id]?.length ?? 0));
  const optional = role !== undefined ? { field: role.field.id, value: role.values[0]! } : other === undefined ? undefined : { field: other.id, value: an.pools[other.id]![0]! };
  const kept = cfg.keeps ? "records are never deleted (offers.delete is false)" : undefined;
  const leftOut = noEmpty.length === 0 ? undefined : `noEmptyState: not tried on ${noEmpty.map(([id]) => id).join(", ")}`;
  const out: Check[] = [];
  const w = (name: string, run: Check["run"], why?: string, note?: string): void => {
    out.push({ name, ...(why === undefined ? {} : { skip: why }), ...(note === undefined ? {} : { note }), run });
  };
  const stale = async (c: Ctx): Promise<{ r: Rec; old: string; cur: Rec }> => {
    const r = await c.made(c.values(110));
    const upd = await patch(c, r.id, c.patchFor(r), r.version);
    assert(upd.status === 200, `a first update was refused: ${describe(upd)}`);
    return { r, old: r.version, cur: c.record(upd.json) };
  };
  w("update: a current baseVersion gives 200 and a new version", async (c) => {
    const r = await c.made(c.values(111));
    const change = c.patchFor(r);
    const reply = await patch(c, r.id, change, r.version);
    assert(reply.status === 200, `expected 200, got ${describe(reply)}`);
    const u = c.record(reply.json);
    assert(u.id === r.id && u.version !== r.version, "the version did not change");
    assert(Object.entries(change).every(([k, v]) => sameValue(u.values[k], v)), "the answer does not show the change");
  }, change);
  w("update: different contents never share a version", async (c) => {
    const r = await c.made(c.values(112));
    const versions = [r.version];
    let cur = r;
    for (const n of [0, 1]) {
      const reply = await patch(c, r.id, c.patchFor(cur, n), cur.version);
      assert(reply.status === 200, `an update was refused: ${describe(reply)}`);
      cur = c.record(reply.json);
      versions.push(cur.version);
    }
    assert(new Set(versions).size === 3, `three different contents had versions ${versions.join(", ")}`);
  }, three);
  w("update: an empty values object is a 200 and keeps the version", async (c) => {
    const r = await c.made(c.values(113));
    const reply = await patch(c, r.id, {}, r.version);
    assert(reply.status === 200, `expected 200, got ${describe(reply)}`);
    assert(c.record(reply.json).version === r.version, "the version changed although nothing did");
  });
  w("update: a stale baseVersion is a 409 at /baseVersion with the current record", async (c) => {
    const { r, old, cur } = await stale(c);
    const body = c.expectError(await patch(c, r.id, c.patchFor(cur, 0), old), 409, { code: "conflict", path: "/baseVersion" });
    assert(isObject(body["current"]) && c.record(body["current"], "current record").version === cur.version, "the 409 has no `current` at the new version");
  }, change);
  w("update: a stale baseVersion wins over an unknown field", async (c) => {
    const { r, old } = await stale(c);
    c.expectError(await patch(c, r.id, { zz_unknown: 1 }, old), 409, { code: "conflict" });
  }, change);
  w("update: a stale baseVersion wins over a wrong-typed value", async (c) => {
    const { r, old } = await stale(c);
    const { field, value } = c.invalidValue();
    c.expectError(await patch(c, r.id, { [field]: value }, old), 409, { code: "conflict" });
  }, change);
  w("update: a stale baseVersion wins over an empty values object", async (c) => {
    const { r, old } = await stale(c);
    c.expectError(await patch(c, r.id, {}, old), 409, { code: "conflict" });
  }, change);
  w("update: no baseVersion is a 400 at /baseVersion", async (c) => {
    const r = await c.made(c.values(114));
    c.expectError(await patch(c, r.id, c.patchFor(r)), 400, { path: "/baseVersion" });
  }, change);
  w("update: an unknown field is a 400 at /values/<field>", async (c) => {
    const r = await c.made(c.values(115));
    c.expectError(await patch(c, r.id, { zz_unknown: 1 }, r.version), 400, { path: "/values/zz_unknown" });
  });
  w("update: a wrong-typed value is a 400 at /values/<field>", async (c) => {
    const r = await c.made(c.values(116));
    const { field, value } = c.invalidValue();
    c.expectError(await patch(c, r.id, { [field]: value }, r.version), 400, { path: `/values/${field}` });
  });
  w("update: a field left out keeps its value", async (c) => {
    const r = await c.made(c.values(117));
    const upd = c.record((await patch(c, r.id, c.patchFor(r), r.version)).json);
    const changed = Object.keys(c.patchFor(r));
    // A read-only value is the server's: it may be derived from the field just changed.
    const derived = new Set(c.cfg.entity.fields.filter((f) => f.readOnly === true).map((f) => f.id));
    for (const [k, v] of Object.entries(r.values)) if (!changed.includes(k) && !derived.has(k)) assert(sameValue(upd.values[k], v), `${k} changed although the update did not name it`);
  }, change);
  w("update: null clears an optional field", async (c) => {
    const f = optional!.field;
    const r = await c.made(c.claim({ ...c.values(118), [f]: optional!.value }));
    const reply = await patch(c, r.id, { [f]: null }, r.version);
    assert(reply.status === 200, `expected 200, got ${describe(reply)}`);
    assert(isEmptyValue(c.record(reply.json).values[f]), `${f} still holds ${JSON.stringify(c.record(reply.json).values[f])}`);
  }, optional !== undefined ? undefined : ["the entity has no optional field the suite can write", leftOut].filter(Boolean).join("; "), leftOut);
  for (const [f, state] of noEmpty) {
    const name = state === "refused" ? `update: null on ${f}, which has no empty state, is a 400 at /values/${f}` : `update: null on ${f}, which has no empty state, puts back its default`;
    w(name, async (c) => {
      const other = (c.an.pools[f] ?? []).find((v) => !isEmptyValue(v) && (state === "refused" || !sameValue(v, state.default)));
      assert(other !== undefined, `the suite found no value of ${f} to set before clearing it. Pass values: { ${f}: [...] }.`);
      const r = await c.made(c.claim({ ...c.values(122), [f]: other }));
      const reply = await patch(c, r.id, { [f]: null }, r.version);
      if (state === "refused") {
        c.expectError(reply, 400, { path: `/values/${f}` });
        await c.untouched(r, "a refused null");
      } else {
        assert(reply.status === 200, `expected 200, got ${describe(reply)}`);
        const now = c.record(reply.json).values[f];
        assert(sameValue(now, state.default), `noEmptyState says null puts back ${JSON.stringify(state.default)}, got ${JSON.stringify(now)}`);
      }
    }, undefined, `noEmptyState: ${f}`);
  }
  w("update: an unknown record is a 404", async (c) => {
    c.expectError(await patch(c, "zz-no-such-record", { zz: 1 }, "1"), 404, { code: "not-found" });
  });
  w("update: a record deleted since is a 404 or a 409 with current null", async (c) => {
    const r = await c.made(c.values(119));
    await c.remove(r.id);
    const reply = await patch(c, r.id, c.patchFor(r), r.version);
    if (reply.status === 404) c.expectError(reply, 404, { code: "not-found" });
    else assert(c.expectError(reply, 409, { code: "conflict" })["current"] === null, "a 409 for a deleted record must carry current: null");
  }, kept ?? change);
  w("delete: a stale baseVersion is a 409 and keeps the record", async (c) => {
    const { r, old } = await stale(c);
    c.expectError(await c.api("DELETE", `/${c.enc(r.id)}`, { query: { baseVersion: old } }), 409, { code: "conflict", path: "/baseVersion" });
    assert((await c.api("GET", `/${c.enc(r.id)}`)).status === 200, "the stale delete removed the record");
  }, change);
  w("delete: the current baseVersion gives 204 and the record is gone", async (c) => {
    const r = await c.made(c.values(120));
    const reply = await c.api("DELETE", `/${c.enc(r.id)}`, { query: { baseVersion: r.version } });
    assert(reply.status === 204 && reply.text === "", `expected an empty 204, got ${describe(reply)}`);
    c.mine.delete(r.id);
    c.expectError(await c.api("GET", `/${c.enc(r.id)}`), 404, { code: "not-found" });
  }, kept);
  w("delete: without a baseVersion gives 204", async (c) => {
    const r = await c.made(c.values(121));
    const reply = await c.api("DELETE", `/${c.enc(r.id)}`);
    assert(reply.status === 204, `expected 204, got ${describe(reply)}`);
    c.mine.delete(r.id);
  }, kept);
  w("delete: an unknown record is a 404", async (c) => {
    c.expectError(await c.api("DELETE", "/zz-no-such-record"), 404, { code: "not-found" });
  });
  if (cfg.keeps) {
    const why = "offers.delete is false";
    const refusedDelete = (name: string, base: boolean): void =>
      w(name, async (c) => {
        const r = await c.made(c.values(123));
        c.expectError(await c.api("DELETE", `/${c.enc(r.id)}`, base ? { query: { baseVersion: r.version } } : {}), 403, { code: "forbidden" });
        await c.untouched(r, "a refused delete");
      }, undefined, why);
    refusedDelete("delete: never deleted: with the current baseVersion it is a 403 and the record stays", true);
    refusedDelete("delete: never deleted: without a baseVersion it is a 403 and the record stays", false);
    out.push(neverDeletedCan());
  }
  return out;
}

/** Every record of an entity that is never deleted must say so, or a client offers the delete. */
export function neverDeletedCan(): Check {
  return {
    name: "delete: never deleted: every record says can.delete false",
    note: "offers.delete is false",
    run: async (c) => {
      const records = await c.listAll();
      assert(records.length > 0, "there is no record to look at");
      const silent = records.filter((r) => !(isObject(r.can) && r.can["delete"] === false));
      assert(silent.length === 0, `${silent.length} of ${records.length} records do not carry can.delete: false (${brief(silent.map((r) => r.id))})`);
    },
  };
}

// ---- _batch

function batchChecks(an: Analysis, cfg: ResolvedConfig): Check[] {
  const offered = cfg.offers.batch;
  const off = offered === false ? "the backend does not offer _batch (offers.batch is false)" : undefined;
  const { create, delete: remove, update } = offered === false ? { create: true, delete: true, update: true } : offered;
  const noCreate = create ? undefined : "the backend takes no create in _batch (offers.batch.create is false)";
  const noDelete = remove ? undefined : "the backend takes no delete in _batch (offers.batch.delete is false)";
  const noUpdate = update ? undefined : "the backend takes no update in _batch (offers.batch.update is false)";
  const send = (c: Ctx, body: Record<string, unknown>) => c.api("POST", "/_batch", { body: { entityRevision: c.rev, ...body } });
  const out: Check[] = [];
  const kept = cfg.keeps ? "records are never deleted (offers.delete is false)" : undefined;
  const b = (name: string, run: Check["run"], why?: string, note?: string): void => {
    const skipped = off ?? why;
    out.push({ name, ...(skipped === undefined ? {} : { skip: skipped }), ...(note === undefined ? {} : { note }), run });
  };
  const track = (c: Ctx, json: unknown): Rec[] => {
    assert(isObject(json) && Array.isArray(json["created"]) && Array.isArray(json["deleted"]), `the batch answer has no created and deleted lists: ${JSON.stringify(json)?.slice(0, 120)}`);
    const created = (json["created"] as unknown[]).map((r) => c.record(r));
    for (const r of created) c.mine.add(r.id);
    return created;
  };
  /** The creates that go with a delete or an update under test, when the backend takes any. */
  const also = (c: Ctx, n: number) => (create ? { create: [{ values: c.values(n) }] } : {});
  b("batch: create answers 200 with created records and an empty deleted list", async (c) => {
    const reply = await send(c, { create: [{ values: c.values(130) }, { values: c.values(131) }] });
    assert(reply.status === 200, `expected 200, got ${describe(reply)}`);
    const created = track(c, reply.json);
    assert(created.length === 2 && (reply.json as { deleted: unknown[] }).deleted.length === 0, "expected two created records and none deleted");
    c.note(reply.json);
  }, noCreate);
  b("batch: a delete and a create in one request", async (c) => {
    const r = await c.made(c.values(132));
    const reply = await send(c, { delete: [{ id: r.id, baseVersion: r.version }], create: [{ values: c.values(133) }] });
    assert(reply.status === 200, `expected 200, got ${describe(reply)}`);
    const created = track(c, reply.json);
    c.mine.delete(r.id);
    assert(created.length === 1 && sameValue((reply.json as { deleted: unknown }).deleted, [r.id]), `expected one created and deleted [${r.id}], got ${describe(reply)}`);
    c.expectError(await c.api("GET", `/${c.enc(r.id)}`), 404, { code: "not-found" });
  }, kept ?? noCreate ?? noDelete);
  b("batch: a delete without a baseVersion works", async (c) => {
    const r = await c.made(c.values(134));
    const reply = await send(c, { delete: [{ id: r.id }] });
    assert(reply.status === 200 && sameValue((reply.json as { deleted?: unknown })?.deleted, [r.id]), `expected 200 with deleted [${r.id}], got ${describe(reply)}`);
    c.mine.delete(r.id);
  }, kept ?? noDelete);
  b("batch: an invalid item is a 400 at /create/<index>/values/<field>", async (c) => {
    const { field, value } = c.invalidValue();
    c.expectError(await send(c, { create: [{ values: c.values(135) }, { values: { ...c.values(136), [field]: value } }] }), 400, { path: `/create/1/values/${field}` });
  }, noCreate);
  b("batch: a 400 writes nothing", async (c) => {
    const before = (await c.listAll()).length;
    const { field, value } = c.invalidValue();
    const reply = await send(c, { create: [{ values: c.values(137) }, { values: { ...c.values(138), [field]: value } }] });
    c.expectError(reply, 400);
    assert((await c.listAll()).length === before, "the first item was written although the second failed");
  }, noCreate);
  b("batch: a stale delete is a 409 at /delete/<index>/baseVersion", async (c) => {
    const a = await c.made(c.values(139));
    const s = await c.made(c.values(140));
    const first = c.cfg.keeps ? [] : [{ id: a.id, baseVersion: a.version }];
    const reply = await send(c, { delete: [...first, { id: s.id, baseVersion: "zz-stale" }] });
    c.expectError(reply, 409, { code: "conflict", path: `/delete/${first.length}/baseVersion` });
  }, noDelete, kept === undefined ? undefined : "offers.delete is false: the stale delete is the only one, since a current one is a 403");
  b("batch: a 409 writes nothing", async (c) => {
    const a = await c.made(c.values(141));
    const s = await c.made(c.values(142));
    const before = (await c.listAll()).length;
    const first = c.cfg.keeps ? [] : [{ id: a.id, baseVersion: a.version }];
    const reply = await send(c, { delete: [...first, { id: s.id, baseVersion: "zz-stale" }], ...also(c, 143) });
    c.expectError(reply, 409, { code: "conflict" });
    assert((await c.listAll()).length === before, "the batch changed the account although it failed");
    assert((await c.api("GET", `/${c.enc(a.id)}`)).status === 200, "the first delete was applied although the second failed");
  }, noDelete, kept === undefined ? undefined : "offers.delete is false: the stale delete is the only one, since a current one is a 403");
  b("batch: an unknown entity is a 404", async (c) => {
    const body = create ? { create: [] } : { update: [] };
    c.expectError(await c.http.send("POST", "/zz_no_such_entity/_batch", { body: { entityRevision: 1, ...body } }), 404, { code: "not-found" });
  });
  if (cfg.keeps) {
    b("batch: never deleted: a delete is a 403 at /delete/0 and nothing is written", async (c) => {
      const r = await c.made(c.values(144));
      const before = (await c.listAll()).length;
      const reply = await send(c, { delete: [{ id: r.id, baseVersion: r.version }], ...also(c, 145) });
      if (reply.status === 200) track(c, reply.json);
      c.expectError(reply, 403, { code: "forbidden", path: "/delete/0" });
      assert((await c.listAll()).length === before, "the batch changed the account although it was refused");
      await c.untouched(r, "a refused batch delete");
    }, undefined, "offers.delete is false");
  }
  if (!create) {
    b("batch: a create the backend does not take there is a 403 at /create/0 and writes nothing", async (c) => {
      const before = (await c.listAll()).length;
      const reply = await send(c, { create: [{ values: c.values(146) }] });
      if (reply.status === 200) track(c, reply.json);
      c.expectError(reply, 403, { code: "forbidden", path: "/create/0" });
      assert((await c.listAll()).length === before, "the record was created although the answer refused it");
    });
  }
  if (!remove && !cfg.keeps) {
    b("batch: a delete the backend does not take there is a 403 at /delete/0 and writes nothing", async (c) => {
      const r = await c.made(c.values(147));
      const reply = await send(c, { delete: [{ id: r.id, baseVersion: r.version }] });
      if (reply.status === 200) c.mine.delete(r.id);
      c.expectError(reply, 403, { code: "forbidden", path: "/delete/0" });
      await c.untouched(r, "a refused batch delete");
    });
  }
  out.push(...batchUpdateChecks(cfg, { send, off: off ?? noUpdate, noCreate, noDelete: kept ?? noDelete, track }));
  void an;
  return out;
}

/** `update` in `_batch` (RFC 0013 item 6). */
function batchUpdateChecks(
  cfg: ResolvedConfig,
  h: {
    readonly send: (c: Ctx, body: Record<string, unknown>) => ReturnType<Ctx["api"]>;
    readonly off: string | undefined;
    readonly noCreate: string | undefined;
    readonly noDelete: string | undefined;
    readonly track: (c: Ctx, json: unknown) => Rec[];
  },
): Check[] {
  const { send, off } = h;
  const out: Check[] = [];
  const u = (name: string, run: Check["run"], why?: string): void => {
    const skipped = off ?? why;
    out.push({ name, ...(skipped === undefined ? {} : { skip: skipped }), run });
  };
  const read = async (c: Ctx, id: string): Promise<Rec> => {
    const reply = await c.api("GET", `/${c.enc(id)}`);
    assert(reply.status === 200, `the record could not be read: ${describe(reply)}`);
    return c.record(reply.json);
  };
  /** Two records, read after both exist: a backend may give all records stored together one version. */
  const two = async (c: Ctx, n: number): Promise<[Rec, Rec]> => {
    const a = await c.made(c.values(n));
    const b = await c.made(c.values(n + 1));
    return [await read(c, a.id), await read(c, b.id)];
  };
  const change = (c: Ctx, r: Rec, n = 0) => ({ id: r.id, values: c.patchFor(r, n), baseVersion: r.version });
  const nothing = async (c: Ctx, why: string, ...records: Rec[]): Promise<void> => {
    for (const r of records) await c.untouched(r, why);
  };
  const updatedOf = (c: Ctx, reply: Awaited<ReturnType<Ctx["api"]>>, ids: readonly string[]): Rec[] => {
    assert(reply.status === 200, `expected 200, got ${describe(reply)}`);
    const json = reply.json;
    assert(isObject(json) && Array.isArray(json["updated"]), `the batch answer has no updated list: ${describe(reply)}`);
    const updated = (json["updated"] as unknown[]).map((r) => c.record(r));
    assert(updated.length === ids.length && ids.every((id) => updated.some((r) => r.id === id)), `updated must list exactly [${ids.join(", ")}], got [${updated.map((r) => r.id).join(", ")}]`);
    return ids.map((id) => updated.find((r) => r.id === id)!);
  };

  u("batch: update answers 200 with exactly the updated records, changed and under new versions", async (c) => {
    const [a, b] = await two(c, 148);
    const items = [change(c, a), change(c, b)];
    const reply = await send(c, { update: items });
    const updated = updatedOf(c, reply, [a.id, b.id]);
    const json = reply.json as { created?: unknown; deleted?: unknown };
    assert(sameValue(json.created, []) && sameValue(json.deleted, []), `expected empty created and deleted, got ${describe(reply)}`);
    for (const [i, before] of [a, b].entries()) {
      const stored = await read(c, before.id);
      for (const [k, v] of Object.entries(items[i]!.values)) assert(sameValue(stored.values[k], v) && sameValue(updated[i]!.values[k], v), `"${k}" of ${before.id} was not changed`);
      assert(updated[i]!.version !== before.version && updated[i]!.version === stored.version, `${before.id} has no new version, or not the one the answer says`);
    }
  });
  u("batch: update leaves the fields it does not name", async (c) => {
    const [a] = await two(c, 150);
    const item = change(c, a);
    const [now] = updatedOf(c, await send(c, { update: [item] }), [a.id]);
    for (const [k, v] of Object.entries(a.values)) {
      if (k in item.values || c.cfg.entity.fields.find((f) => f.id === k)?.readOnly === true) continue;
      assert(sameValue(now!.values[k], v), `"${k}" was not in the update and changed`);
    }
  });
  u("batch: an update with empty values changes nothing and keeps the version", async (c) => {
    const [a] = await two(c, 152);
    const [now] = updatedOf(c, await send(c, { update: [{ id: a.id, values: {}, baseVersion: a.version }] }), [a.id]);
    assert(now!.version === a.version, "the version changed although nothing did");
    await nothing(c, "an empty update", a);
  });
  u("batch: a stale update is a 409 at /update/<index>/baseVersion with the current record", async (c) => {
    const [a, b] = await two(c, 154);
    const body = c.expectError(await send(c, { update: [change(c, a), { ...change(c, b), baseVersion: "zz-stale" }] }), 409, { code: "conflict", path: "/update/1/baseVersion" });
    assert(isObject(body["current"]) && c.record(body["current"]).id === b.id, `the 409 has no current record of ${b.id}`);
  });
  u("batch: a stale update writes nothing", async (c) => {
    const [a, b] = await two(c, 156);
    c.expectError(await send(c, { update: [change(c, a), { ...change(c, b), baseVersion: "zz-stale" }] }), 409);
    await nothing(c, "a refused batch of updates", a, b);
  });
  u("batch: a stale update with empty values is still a 409", async (c) => {
    const [a, b] = await two(c, 158);
    c.expectError(await send(c, { update: [change(c, a), { id: b.id, values: {}, baseVersion: "zz-stale" }] }), 409, { code: "conflict", path: "/update/1/baseVersion" });
    await nothing(c, "a refused batch of updates", a);
  });
  u("batch: an update without a baseVersion is a 400 at /update/<index>/baseVersion", async (c) => {
    const [a, b] = await two(c, 162);
    c.expectError(await send(c, { update: [change(c, a), { id: b.id, values: c.patchFor(b) }] }), 400, { path: "/update/1/baseVersion" });
    await nothing(c, "a refused batch of updates", a, b);
  });
  u("batch: an invalid update is a 400 at /update/<index>/values/<field>", async (c) => {
    const [a, b] = await two(c, 164);
    const { field, value } = c.invalidValue();
    c.expectError(await send(c, { update: [change(c, a), { id: b.id, values: { [field]: value }, baseVersion: b.version }] }), 400, { path: `/update/1/values/${field}` });
  });
  u("batch: an unknown field in an update is a 400 at /update/<index>/values/<field>", async (c) => {
    const [a] = await two(c, 166);
    c.expectError(await send(c, { update: [{ id: a.id, values: { zz_no_such_field: "x" }, baseVersion: a.version }] }), 400, { path: "/update/0/values/zz_no_such_field" });
    await nothing(c, "a refused update", a);
  });
  u("batch: a 400 on an update writes nothing", async (c) => {
    const [a, b] = await two(c, 168);
    const { field, value } = c.invalidValue();
    c.expectError(await send(c, { update: [change(c, a), { id: b.id, values: { [field]: value }, baseVersion: b.version }] }), 400);
    await nothing(c, "a refused batch of updates", a, b);
  });
  u("batch: a stale update wins over an invalid value", async (c) => {
    const [a] = await two(c, 170);
    const { field, value } = c.invalidValue();
    c.expectError(await send(c, { update: [{ id: a.id, values: { [field]: value }, baseVersion: "zz-stale" }] }), 409, { code: "conflict" });
  });
  u("batch: an update of an unknown record is a 404 at /update/<index> and writes nothing", async (c) => {
    const [a] = await two(c, 172);
    c.expectError(await send(c, { update: [change(c, a), { id: "zz-no-such-record", values: {}, baseVersion: a.version }] }), 404, { code: "not-found", pathStarts: "/update/1" });
    await nothing(c, "a refused batch of updates", a);
  });
  u("batch: an id twice in update is a 400 and writes nothing", async (c) => {
    const [a] = await two(c, 174);
    c.expectError(await send(c, { update: [change(c, a), change(c, a, 0)] }), 400, { pathStarts: "/update/1" });
    await nothing(c, "a batch naming a record twice", a);
  });
  u("batch: an id in both delete and update is a 400 and writes nothing", async (c) => {
    const [a] = await two(c, 176);
    c.expectError(await send(c, { delete: [{ id: a.id, baseVersion: a.version }], update: [change(c, a)] }), 400, { pathStarts: "/update/0" });
    await nothing(c, "a batch naming a record twice", a);
  }, h.noDelete);
  u("batch: a delete, an update and a create in one request", async (c) => {
    const [a, b] = await two(c, 178);
    const item = change(c, b);
    const reply = await send(c, { delete: [{ id: a.id, baseVersion: a.version }], update: [item], create: [{ values: c.values(180) }] });
    const [now] = updatedOf(c, reply, [b.id]);
    const created = h.track(c, reply.json);
    c.mine.delete(a.id);
    assert(created.length === 1 && sameValue((reply.json as { deleted: unknown }).deleted, [a.id]), `expected one created and deleted [${a.id}], got ${describe(reply)}`);
    for (const [k, v] of Object.entries(item.values)) assert(sameValue(now!.values[k], v), `"${k}" was not changed`);
    c.expectError(await c.api("GET", `/${c.enc(a.id)}`), 404, { code: "not-found" });
  }, h.noDelete ?? h.noCreate);
  u("batch: a failing create leaves the updates unwritten", async (c) => {
    const [a] = await two(c, 181);
    const { field, value } = c.invalidValue();
    c.expectError(await send(c, { update: [change(c, a)], create: [{ values: { ...c.values(183), [field]: value } }] }), 400, { path: `/create/0/values/${field}` });
    await nothing(c, "a refused batch", a);
  }, h.noCreate);
  const rf = cfg.refusals;
  u("batch: a refused update is a 403 at /update/<index> and writes nothing", async (c) => {
    const [a] = await two(c, 184);
    const id = await rf!.update!();
    c.fixtures.push({ id, release: rf!.release, mayStay: false });
    const locked = await read(c, id);
    const open = await read(c, a.id);
    c.expectError(await send(c, { update: [change(c, open), change(c, locked)] }), 403, { code: "forbidden", pathStarts: "/update/1" });
    await nothing(c, "a refused batch of updates", open, locked);
  }, rf?.update === undefined ? "no refusal fixture was given, so there is no record the credential may read but not change" : undefined);
  return out;
}

// ---- Actions

function actionChecks(an: Analysis, cfg: ResolvedConfig): Check[] {
  const e = cfg.entity;
  const actions = e.actions ?? [];
  const out: Check[] = [];
  const act = (c: Ctx, id: string, rec: Rec, body: Record<string, unknown> = {}) => c.api("POST", `/${c.enc(rec.id)}/actions/${c.enc(id)}`, { body: { entityRevision: c.rev, ...body } });
  out.push(
    {
      name: "actions: an unknown action is a 404 not-found",
      run: async (c) => {
        const r = await c.made(c.values(150));
        c.expectError(await act(c, "zz_no_such_action", r, { baseVersion: r.version }), 404, { code: "not-found" });
      },
    },
    {
      name: "actions: an unknown record is a 404 not-found",
      run: async (c) => {
        c.expectError(await c.api("POST", `/zz-no-such-record/actions/${c.enc(actions[0]?.id ?? "zz_no_such_action")}`, { body: { entityRevision: c.rev, baseVersion: "1" } }), 404, { code: "not-found" });
      },
    },
  );
  if (actions.length === 0) {
    out.push({ name: "actions: each declared action", skip: "the entity declares no actions", run: never });
  }
  for (const a of actions) {
    const n = `action ${a.id}`;
    const inp = actionInput(cfg, a);
    const opt = cfg.actions[a.id];
    const ran = [
      inp.given,
      opt?.record === undefined ? undefined : `ran on the record actions.${a.id}.record named`,
      cfg.keeps ? "offers.delete is false: a 204 fails" : undefined,
    ].filter((s) => s !== undefined).join("; ");
    const required = (a.input ?? []).filter((f) => f.required === true);
    out.push(
      {
        name: `${n}: no baseVersion is a 400 at /baseVersion`,
        run: async (c) => {
          const r = await c.made(c.values(151));
          c.expectError(await act(c, a.id, r, { input: inp.values }), 400, { path: "/baseVersion" });
          await c.untouched(r, "a rejected action");
        },
      },
      {
        name: `${n}: an unknown input id is a 400 at /input/<id> and the record is untouched`,
        run: async (c) => {
          const r = await c.made(c.values(152));
          c.expectError(await act(c, a.id, r, { input: { ...inp.values, zz_unknown: 1 }, baseVersion: r.version }), 400, { path: "/input/zz_unknown" });
          await c.untouched(r, "an action with an unknown input");
        },
      },
      {
        name: `${n}: a stale baseVersion is a 409 even when the input is invalid`,
        run: async (c) => {
          const r = await c.made(c.values(153));
          const upd = await patch(c, r.id, c.patchFor(r), r.version);
          assert(upd.status === 200, `could not make the version stale: ${describe(upd)}`);
          c.expectError(await act(c, a.id, r, { input: { zz_unknown: 1 }, baseVersion: r.version }), 409, { code: "conflict" });
        },
      },
      {
        name: `${n}: a required input left out is a 400 at /input/<field>`,
        ...(required.length === 0 ? { skip: "the action has no required input" } : {}),
        run: async (c) => {
          const r = await c.made(c.values(154));
          const without = { ...inp.values };
          delete without[required[0]!.id];
          c.expectError(await act(c, a.id, r, { input: without, baseVersion: r.version }), 400, { path: `/input/${required[0]!.id}` });
          await c.untouched(r, "an action with a missing input");
        },
      },
      {
        name: `${n}: runs with valid input and answers the record or 204`,
        ...(inp.problem === undefined ? {} : { skip: inp.problem }),
        ...(ran === "" ? {} : { note: ran }),
        run: async (c) => {
          let r: Rec;
          if (opt?.record === undefined) r = await c.made(c.values(155));
          else {
            const id = await opt.record();
            c.fixtures.push({ id, release: opt.release, mayStay: true });
            const got = await c.api("GET", `/${c.enc(id)}`);
            assert(got.status === 200, `the record actions.${a.id}.record named is not readable: ${describe(got)}`);
            r = c.record(got.json);
          }
          const before = new Set((await c.listAll()).map((x) => x.id));
          const reply = await act(c, a.id, r, { input: inp.values, baseVersion: r.version });
          // Remove whatever the action made (a copy, say), found by comparing the ids around this one request.
          for (const x of await c.listAll()) if (!before.has(x.id)) await c.api("DELETE", `/${c.enc(x.id)}`);
          assert(reply.status === 200 || reply.status === 204, `expected 200 or 204, got ${describe(reply)}`);
          if (reply.status === 200) {
            assert(c.record(reply.json).id === r.id, "the answer is another record");
            c.note(reply.json);
          } else {
            assert(!c.cfg.keeps, "the action removed the record, but offers.delete is false: records are never deleted");
            assert(reply.text === "", "a 204 must have no body");
            c.mine.delete(r.id);
            c.expectError(await c.api("GET", `/${c.enc(r.id)}`), 404, { code: "not-found" });
          }
        },
      },
    );
  }
  void an;
  return out;
}

// ---- can and 403

function canChecks(cfg: ResolvedConfig, an: Analysis): Check[] {
  const rf = cfg.refusals;
  const none = "no refusal fixture was given, so there is no record the credential may read but not change";
  const out: Check[] = [
    {
      name: "can: a can that a response carries is well formed",
      run: async (c) => {
        if (c.cans.length === 0) skip("no record the suite saw carried a can");
        for (const can of c.cans) {
          assert(isObject(can), `can is not an object: ${JSON.stringify(can)}`);
          for (const [k, v] of Object.entries(can)) {
            if (k === "update" || k === "delete") assert(typeof v === "boolean", `can.${k} is not a boolean`);
            else if (k === "actions" || k === "fields") assert(isObject(v) && Object.values(v).every((x) => typeof x === "boolean"), `can.${k} is not an object of booleans`);
            else fail(`can has an unknown key "${k}"`);
          }
        }
      },
    },
  ];
  const refused = async (c: Ctx, make: () => Promise<string>, key: "update" | "delete"): Promise<Rec> => {
    const id = await make();
    c.fixtures.push({ id, release: rf!.release, mayStay: false });
    const reply = await c.api("GET", `/${c.enc(id)}`);
    assert(reply.status === 200, `the refusal fixture's record is not readable: ${describe(reply)}`);
    c.note(reply.json);
    const r = c.record(reply.json);
    const can = isObject(r.can) ? r.can : undefined;
    assert(can === undefined || can[key] !== true, `the record carries can.${key}: true although the fixture says it refuses`);
    return r;
  };
  const e403 = (c: Ctx, reply: Awaited<ReturnType<Ctx["api"]>>): void => void c.expectError(reply, 403, { code: "forbidden" });
  out.push(
    {
      name: "can: a refused update is a 403 and changes nothing",
      ...(rf?.update === undefined ? { skip: none } : {}),
      run: async (c) => {
        const r = await refused(c, rf!.update!, "update");
        e403(c, await patch(c, r.id, c.patchFor(r), r.version));
        await c.untouched(r, "a refused update");
      },
    },
    {
      name: "can: a refused delete is a 403 and keeps the record",
      ...(rf?.delete === undefined ? { skip: none } : {}),
      run: async (c) => {
        const r = await refused(c, rf!.delete!, "delete");
        e403(c, await c.api("DELETE", `/${c.enc(r.id)}`, { query: { baseVersion: r.version } }));
        await c.untouched(r, "a refused delete");
      },
    },
  );
  for (const a of cfg.entity.actions ?? []) {
    const make = rf?.actions?.[a.id];
    out.push({
      name: `can: a refused action ${a.id} is a 403 and changes nothing`,
      ...(make === undefined ? { skip: none } : {}),
      ...(actionInput(cfg, a).given === undefined ? {} : { note: actionInput(cfg, a).given! }),
      run: async (c) => {
        const id = await make!();
        c.fixtures.push({ id, release: rf!.release, mayStay: false });
        const reply = await c.api("GET", `/${c.enc(id)}`);
        assert(reply.status === 200, `the refusal fixture's record is not readable: ${describe(reply)}`);
        c.note(reply.json);
        const r = c.record(reply.json);
        const inp = actionInput(cfg, a);
        e403(c, await c.api("POST", `/${c.enc(r.id)}/actions/${c.enc(a.id)}`, { body: { input: inp.values, entityRevision: c.rev, baseVersion: r.version } }));
        await c.untouched(r, "a refused action");
      },
    });
  }
  void an;
  return out;
}

export function buildChecks(cfg: ResolvedConfig, an: Analysis): Check[] {
  return [
    ...baseChecks(an, cfg),
    ...pagingChecks(an, cfg),
    ...filterChecks(an, cfg.offers.total),
    ...sortChecks(an, cfg),
    ...writeChecks(an, cfg),
    ...batchChecks(an, cfg),
    ...actionChecks(an, cfg),
    ...canChecks(cfg, an),
  ];
}
