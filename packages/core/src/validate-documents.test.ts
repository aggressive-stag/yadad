import { describe, expect, test } from "vitest";
import { validateDocument, validateDocuments } from "./validate.js";

type ExpectedError = { path: string; code: string; document?: string | undefined; allowed?: readonly string[] | undefined };

function entity(id: string, fields: { id: string; type: string; options?: unknown }[]): unknown {
  return {
    kind: "entity",
    specVersion: 0,
    id,
    revision: 1,
    fields: fields.map((f) => ({ id: f.id, type: f.type, label: f.id, ...(f.options !== undefined ? { options: f.options } : {}) })),
  };
}

function form(id: string, ent: string, items: { field: string; visibleWhen?: unknown }[]): unknown {
  return {
    kind: "form",
    specVersion: 0,
    id,
    entity: ent,
    revision: 1,
    dataSource: "default",
    sections: [{ id: "main", items }],
  };
}

function table(id: string, ent: string, extra: Record<string, unknown> = {}): unknown {
  return {
    kind: "table",
    specVersion: 0,
    id,
    entity: ent,
    revision: 1,
    dataSource: "default",
    columns: [{ field: "name" }],
    ...extra,
  };
}

function dashboard(id: string, items: unknown[]): unknown {
  return { kind: "dashboard", specVersion: 0, id, revision: 1, tabs: [{ id: "t", title: "T", items }] };
}

/** Normalizes a set's errors to the fields we assert on. Throws if the set is valid. */
function problems(set: readonly unknown[]): ExpectedError[] {
  const result = validateDocuments(set);
  if (result.ok) throw new Error("expected the set to be invalid");
  return result.errors.map((e) => ({ path: e.path, code: e.code, document: e.document, allowed: e.allowed }));
}

describe("validateDocuments", () => {
  test("a structurally and referentially valid set is ok", () => {
    const set = [
      entity("thing", [{ id: "name", type: "text" }]),
      form("thing_form", "thing", [{ field: "name" }]),
      table("thing_table", "thing"),
      dashboard("board", [
        { id: "a", x: 0, y: 0, w: 6, h: 2, widget: "view", view: "thing_form" },
        { id: "c", x: 0, y: 2, w: 6, h: 2, widget: "count", label: "C", view: "thing_table", filter: { op: "eq", field: "name", value: 1 } },
      ]),
    ];
    const result = validateDocuments(set);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.length).toBe(4);
  });

  test("a form that names a missing entity", () => {
    const set = [entity("thing", [{ id: "name", type: "text" }]), form("thing_form", "ghost", [{ field: "name" }])];
    expect(problems(set)).toEqual([{ path: "/entity", code: "unknown-reference", document: "thing_form", allowed: ["thing"] }]);
  });

  test("a form item that names a missing field", () => {
    const set = [entity("thing", [{ id: "name", type: "text" }]), form("thing_form", "thing", [{ field: "name" }, { field: "nope" }])];
    expect(problems(set)).toEqual([{ path: "/sections/0/items/1/field", code: "unknown-reference", document: "thing_form", allowed: ["name"] }]);
  });

  test("a form condition that names a missing field", () => {
    const set = [
      entity("thing", [
        { id: "name", type: "text" },
        { id: "mood", type: "text" },
      ]),
      form("thing_form", "thing", [{ field: "mood", visibleWhen: { op: "eq", field: "ghost", value: "sad" } }]),
    ];
    expect(problems(set)).toEqual([
      { path: "/sections/0/items/0/visibleWhen/field", code: "unknown-reference", document: "thing_form", allowed: ["name", "mood"] },
    ]);
  });

  test("a table whose columns, sort, filters and filter name missing fields", () => {
    const set = [
      entity("thing", [{ id: "name", type: "text" }]),
      table("thing_table", "thing", {
        columns: [{ field: "name" }, { field: "ghost" }],
        sort: [{ field: "no_sort", dir: "asc" }],
        quickFilters: [{ field: "no_filter" }],
        filter: { op: "eq", field: "no_filter", value: 1 },
      }),
    ];
    expect(problems(set)).toEqual([
      { path: "/columns/1/field", code: "unknown-reference", document: "thing_table", allowed: ["name"] },
      { path: "/sort/0/field", code: "unknown-reference", document: "thing_table", allowed: ["name"] },
      { path: "/quickFilters/0/field", code: "unknown-reference", document: "thing_table", allowed: ["name"] },
      { path: "/filter/field", code: "unknown-reference", document: "thing_table", allowed: ["name"] },
    ]);
  });

  test("a dashboard view widget that names a missing view", () => {
    const set = [
      entity("e", [{ id: "name", type: "text" }]),
      form("the_form", "e", [{ field: "name" }]),
      dashboard("board", [{ id: "a", x: 0, y: 0, w: 6, h: 2, widget: "view", view: "ghost" }]),
    ];
    expect(problems(set)).toEqual([{ path: "/tabs/0/items/0/view", code: "unknown-reference", document: "board", allowed: ["the_form"] }]);
  });

  test("a dashboard count widget that points at a form instead of a table", () => {
    const set = [
      entity("e", [{ id: "name", type: "text" }]),
      form("the_form", "e", [{ field: "name" }]),
      table("the_table", "e"),
      dashboard("board", [{ id: "c", x: 0, y: 0, w: 6, h: 2, widget: "count", label: "C", view: "the_form" }]),
    ];
    expect(problems(set)).toEqual([{ path: "/tabs/0/items/0/view", code: "unknown-reference", document: "board", allowed: ["the_table"] }]);
  });

  test("a dashboard count widget whose filter names a missing field", () => {
    const set = [
      entity("e", [{ id: "name", type: "text" }]),
      table("the_table", "e"),
      dashboard("board", [{ id: "c", x: 0, y: 0, w: 6, h: 2, widget: "count", label: "C", view: "the_table", filter: { op: "eq", field: "ghost", value: 1 } }]),
    ];
    expect(problems(set)).toEqual([{ path: "/tabs/0/items/0/filter/field", code: "unknown-reference", document: "board", allowed: ["name"] }]);
  });

  // ---- series widgets (RFC 0001 slice 2) -------------------------------------

  const richEntity = (): unknown =>
    entity("e", [
      { id: "name", type: "text" },
      { id: "status", type: "select", options: { source: "static", values: ["open", "done"] } },
      { id: "done", type: "boolean" },
      { id: "day", type: "date" },
      { id: "weight", type: "number" },
    ]);

  const seriesItem = (over: Record<string, unknown> = {}): unknown => ({
    id: "s",
    x: 0,
    y: 0,
    w: 6,
    h: 4,
    widget: "series",
    label: "S",
    view: "the_table",
    display: "table",
    groupBy: { field: "status" },
    measure: { op: "count" },
    ...over,
  });

  test("a valid series widget over a select group with a sum measure is ok", () => {
    const set = [richEntity(), table("the_table", "e"), dashboard("board", [seriesItem({ measure: { op: "sum", field: "weight" } })])];
    expect(validateDocuments(set).ok).toBe(true);
  });

  test("a series widget that points at a calendar view instead of a table", () => {
    const set = [
      entity("e", [{ id: "day", type: "date" }, { id: "name", type: "text" }]),
      { kind: "calendar", specVersion: 0, id: "cal", entity: "e", revision: 1, dataSource: "default", dateField: "day", titleField: "name" },
      dashboard("board", [seriesItem({ view: "cal" })]),
    ];
    expect(problems(set)).toEqual([{ path: "/tabs/0/items/0/view", code: "unknown-reference", document: "board", allowed: [] }]);
  });

  test("a series groupBy whose field is not on the entity", () => {
    const set = [richEntity(), table("the_table", "e"), dashboard("board", [seriesItem({ groupBy: { field: "ghost" } })])];
    expect(problems(set)).toEqual([{ path: "/tabs/0/items/0/groupBy/field", code: "unknown-reference", document: "board", allowed: ["name", "status", "done", "day", "weight"] }]);
  });

  test("a series cannot group by a number field, and the error lists the groupable ones", () => {
    const set = [richEntity(), table("the_table", "e"), dashboard("board", [seriesItem({ groupBy: { field: "weight" } })])];
    expect(problems(set)).toEqual([{ path: "/tabs/0/items/0/groupBy/field", code: "invalid-value", document: "board", allowed: ["name", "status", "done", "day"] }]);
  });

  test("bucket is refused on a non-date group field", () => {
    const set = [richEntity(), table("the_table", "e"), dashboard("board", [seriesItem({ groupBy: { field: "status", bucket: "week" } })])];
    expect(problems(set)).toEqual([{ path: "/tabs/0/items/0/groupBy/bucket", code: "invalid-value", document: "board", allowed: undefined }]);
  });

  test("bucket is accepted on a date group field", () => {
    const set = [richEntity(), table("the_table", "e"), dashboard("board", [seriesItem({ groupBy: { field: "day", bucket: "month" } })])];
    expect(validateDocuments(set).ok).toBe(true);
  });

  test("a series measure whose field is not on the entity reuses stat's error", () => {
    const set = [richEntity(), table("the_table", "e"), dashboard("board", [seriesItem({ measure: { op: "sum", field: "ghost" } })])];
    expect(problems(set)).toEqual([{ path: "/tabs/0/items/0/measure/field", code: "unknown-reference", document: "board", allowed: ["name", "status", "done", "day", "weight"] }]);
  });

  test("a series measure whose field is the wrong type reuses stat's error", () => {
    const set = [richEntity(), table("the_table", "e"), dashboard("board", [seriesItem({ measure: { op: "sum", field: "name" } })])];
    expect(problems(set)).toEqual([{ path: "/tabs/0/items/0/measure/field", code: "invalid-value", document: "board", allowed: ["weight"] }]);
  });

  test("a series filter whose field is not on the entity", () => {
    const set = [richEntity(), table("the_table", "e"), dashboard("board", [seriesItem({ filter: { op: "eq", field: "ghost", value: 1 } })])];
    expect(problems(set)).toEqual([{ path: "/tabs/0/items/0/filter/field", code: "unknown-reference", document: "board", allowed: ["name", "status", "done", "day", "weight"] }]);
  });

  test("two documents of the same kind with the same id", () => {
    const set = [
      entity("thing", [{ id: "name", type: "text" }]),
      { kind: "entity", specVersion: 0, id: "thing", revision: 2, fields: [{ id: "name", type: "text", label: "name" }] },
    ];
    expect(problems(set)).toEqual([{ path: "/id", code: "duplicate-id", document: "thing" }]);
  });

  test("a structural error is tagged with the document's id and keeps its allowed list", () => {
    const set = [entity("e", [{ id: "name", type: "text" }]), { kind: "widget", specVersion: 0, id: "w", revision: 1 }];
    expect(problems(set)).toEqual([{ path: "/kind", code: "unknown-kind", document: "w", allowed: ["entity", "form", "table", "calendar", "board", "dashboard", "viewer"] }]);
  });
});

describe("relative dates across a set", () => {
  const ent = {
    kind: "entity",
    specVersion: 1,
    id: "thing",
    revision: 1,
    fields: [
      { id: "day", type: "date", label: "Day" },
      { id: "weight", type: "number", label: "Weight" },
    ],
  };
  const rel = { daysFromToday: -7 };

  test("is accepted on a date field in a form, a table and a count widget", () => {
    const set = [
      ent,
      form("f", "thing", [{ field: "day", visibleWhen: { op: "gte", field: "day", value: rel } }]),
      table("t", "thing", { columns: [{ field: "day" }], filter: { op: "lte", field: "day", value: rel } }),
      dashboard("b", [{ id: "c", x: 0, y: 0, w: 2, h: 2, widget: "count", label: "C", view: "t", filter: { op: "eq", field: "day", value: { daysFromToday: 0 } } }]),
    ];
    expect(validateDocuments(set).ok).toBe(true);
  });

  test("is rejected on a non-date field, naming the op in the hint", () => {
    const set = [ent, table("t", "thing", { columns: [{ field: "day" }], filter: { op: "not", condition: { op: "gte", field: "weight", value: rel } } })];
    const result = validateDocuments(set);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.map((e) => [e.path, e.code])).toEqual([["/filter/condition/value", "invalid-value"]]);
    expect(result.errors[0]?.hint).toContain('"op": "gte"');
  });

  test("is rejected on a non-date field in a count widget filter", () => {
    const set = [
      ent,
      table("t", "thing", { columns: [{ field: "day" }] }),
      dashboard("b", [{ id: "c", x: 0, y: 0, w: 2, h: 2, widget: "count", label: "C", view: "t", filter: { op: "eq", field: "weight", value: rel } }]),
    ];
    const result = validateDocuments(set);
    expect(result.ok ? [] : result.errors.map((e) => e.path)).toEqual(["/tabs/0/items/0/filter/value"]);
  });
});

describe("table rowAction", () => {
  const ent = entity("thing", [{ id: "name", type: "text" }, { id: "qty", type: "number" }]);
  const go = (open: string, extra: Record<string, unknown> = {}) => ({ open, bind: [{ field: "name", to: "name" }], ...extra });

  test("a chain of three hops is valid; the mode may be stated", () => {
    const set = [ent, table("a", "thing", { rowAction: go("b", { mode: "replace" }) }), table("b", "thing", { rowAction: go("c") }), table("c", "thing", { rowAction: go("d") }), table("d", "thing")];
    expect(validateDocuments(set).ok).toBe(true);
  });

  test("structural problems: dialog mode, no bindings, a repeated target field, unknown keys", () => {
    const set = [
      table("a", "thing", { rowAction: { open: "a", bind: [], mode: "dialog" } }),
      table("b", "thing", { rowAction: { open: "a", bind: [{ field: "name", to: "name" }, { field: "qty", to: "name" }], edit: true } }),
    ];
    const results = set.map((d) => validateDocument(d));
    expect(results[0]?.ok ? [] : results[0]?.errors.map((e) => [e.path, e.code])).toEqual([["/rowAction/mode", "invalid-value"], ["/rowAction/bind", "invalid-value"]]);
    expect(results[1]?.ok ? [] : results[1]?.errors.map((e) => [e.path, e.code])).toEqual([["/rowAction/edit", "unknown-property"], ["/rowAction/bind/1/to", "duplicate-id"]]);
    const dialog = results[0];
    expect(dialog?.ok ? "" : dialog?.errors[0]?.hint).toContain("replace");
  });

  test("a row action that opens its own table is a cycle", () => {
    expect(problems([ent, table("a", "thing", { rowAction: go("a") })])).toEqual([{ path: "/rowAction/open", code: "invalid-value", document: "a", allowed: undefined }]);
  });

  test("a table that leads into a cycle is not itself reported as one", () => {
    const set = [ent, table("c", "thing", { rowAction: go("a") }), table("a", "thing", { rowAction: go("b") }), table("b", "thing", { rowAction: go("a") })];
    expect(problems(set)).toEqual([{ path: "/rowAction/open", code: "invalid-value", document: "b", allowed: undefined }]);
  });

  test("a four-hop chain is reported once, with a readable hint", () => {
    const set = [ent, table("a", "thing", { rowAction: go("b") }), table("b", "thing", { rowAction: go("c") }), table("c", "thing", { rowAction: go("d") }), table("d", "thing", { rowAction: go("e") }), table("e", "thing")];
    expect(problems(set)).toEqual([{ path: "/rowAction/open", code: "invalid-value", document: "a", allowed: undefined }]);
  });

  test("reference fields bind only when they point at the same entity", () => {
    const withRef = (to: string): unknown => ({
      kind: "entity", specVersion: 2, id: "entry", revision: 1,
      fields: [{ id: "name", type: "text", label: "Name" }, { id: "who", type: "reference", label: "Who", entity: to }],
    });
    const bind = { open: "b", bind: [{ field: "who", to: "who" }] };
    const people = entity("person", [{ id: "name", type: "text" }]);
    const pets = entity("pet", [{ id: "name", type: "text" }]);
    expect(validateDocuments([people, pets, withRef("person"), table("a", "entry", { rowAction: bind }), table("b", "entry")]).ok).toBe(true);
    // A second entity whose "who" points at another entity.
    const other = { ...(withRef("pet") as object), id: "note" };
    const mismatch = [people, pets, withRef("person"), other, table("a", "entry", { rowAction: bind }), table("b", "note")];
    expect(problems(mismatch)).toEqual([{ path: "/rowAction/bind/0", code: "invalid-value", document: "a", allowed: undefined }]);
  });

  test("the target may be a different entity", () => {
    const other = entity("order", [{ id: "name", type: "text" }]);
    expect(validateDocuments([ent, other, table("a", "thing", { rowAction: go("b") }), table("b", "order")]).ok).toBe(true);
  });
});

describe("calendar views", () => {
  const ent = {
    kind: "entity",
    specVersion: 3,
    id: "task",
    revision: 1,
    fields: [
      { id: "title", type: "text", label: "Title" },
      { id: "due", type: "date", label: "Due" },
      { id: "list", type: "reference", label: "List", entity: "task" },
      { id: "status", type: "select", label: "Status", options: { source: "static", values: ["open", "done"] } },
    ],
  };
  const cal = (extra: Record<string, unknown> = {}, id = "cal"): unknown => ({
    kind: "calendar",
    specVersion: 3,
    id,
    entity: "task",
    revision: 1,
    dataSource: "default",
    dateField: "due",
    ...extra,
  });
  const go = (open: string) => ({ columns: [{ field: "title" }], rowAction: { open, bind: [{ field: "title", to: "title" }] } });
  const end = { columns: [{ field: "title" }] };

  test("a valid calendar with a reference colour field, embedded by a dashboard view widget", () => {
    const set = [
      ent,
      cal({ colorField: "list", titleField: "status", filter: { op: "gte", field: "due", value: { daysFromToday: -7 } } }),
      dashboard("board", [{ id: "w", x: 0, y: 0, w: 6, h: 8, widget: "view", view: "cal" }]),
    ];
    const result = validateDocuments(set);
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  test("a relative date on a non-date field is reported", () => {
    const set = [ent, cal({ filter: { op: "gte", field: "title", value: { daysFromToday: 1 } } })];
    expect(problems(set)).toEqual([{ path: "/filter/value", code: "invalid-value", document: "cal", allowed: undefined }]);
  });

  test("a calendar may start a row action chain of three hops, not four", () => {
    const ok = [ent, cal({ rowAction: go("a").rowAction }), table("a", "task", go("b")), table("b", "task", go("c")), table("c", "task", end)];
    expect(validateDocuments(ok).ok).toBe(true);
    const tooLong = [ent, cal({ rowAction: go("a").rowAction }), table("a", "task", go("b")), table("b", "task", go("c")), table("c", "task", go("d")), table("d", "task", end)];
    expect(problems(tooLong)).toEqual([{ path: "/rowAction/open", code: "invalid-value", document: "cal", allowed: undefined }]);
  });

  test("a missing text field needs a titleField, and a select titleField satisfies it", () => {
    const noText = { ...ent, fields: ent.fields.filter((f) => f.type !== "text") };
    expect(problems([noText, cal()])).toEqual([{ path: "/titleField", code: "required", document: "cal", allowed: ["status"] }]);
    expect(validateDocuments([noText, cal({ titleField: "status" })]).ok).toBe(true);
  });
});

describe("RFC 0008 item 4 — table addForm", () => {
  const ent = entity("thing", [{ id: "name", type: "text" }]);

  test("a form over the same entity is accepted", () => {
    expect(validateDocuments([ent, table("t", "thing", { addForm: "t_form" }), form("t_form", "thing", [{ field: "name" }])]).ok).toBe(true);
  });

  test("unknown, non-form, and wrong-entity targets are reported on the table", () => {
    expect(problems([ent, table("t", "thing", { addForm: "nope" })])).toEqual([
      { path: "/addForm", code: "unknown-reference", document: "t", allowed: [] },
    ]);
    const wrongKind = [ent, table("t", "thing", { addForm: "other" }), table("other", "thing")];
    expect(problems(wrongKind)).toEqual([{ path: "/addForm", code: "invalid-value", document: "t", allowed: [] }]);
    const otherEnt = entity("other_thing", [{ id: "name", type: "text" }]);
    const wrongEnt = [ent, otherEnt, table("t", "thing", { addForm: "o_form" }), form("o_form", "other_thing", [{ field: "name" }])];
    const errs = problems(wrongEnt);
    expect(errs).toEqual([{ path: "/addForm", code: "invalid-value", document: "t", allowed: undefined }]);
  });
});

describe("card 99 — table editForm", () => {
  const ent = entity("thing", [{ id: "name", type: "text" }]);
  const otherEnt = entity("other_thing", [{ id: "name", type: "text" }]);
  const messages = (docs: Parameters<typeof validateDocuments>[0]): string[] => {
    const result = validateDocuments(docs);
    return result.ok ? [] : result.errors.map((e) => `${e.message} ${e.hint}`);
  };

  test("a form over the same entity is accepted, beside addForm and a rowAction", () => {
    const docs = [ent, table("t", "thing", { editForm: "t_form", addForm: "t_form", rowAction: { open: "t2", bind: [{ field: "name", to: "name" }] } }), table("t2", "thing"), form("t_form", "thing", [{ field: "name" }])];
    expect(validateDocuments(docs).ok).toBe(true);
  });

  test("unknown, non-form, wrong-entity and batch targets are reported on the table with the forms that would do", () => {
    expect(problems([ent, table("t", "thing", { editForm: "nope" }), form("f", "thing", [{ field: "name" }])])).toEqual([
      { path: "/editForm", code: "unknown-reference", document: "t", allowed: ["f"] },
    ]);
    expect(problems([ent, table("t", "thing", { editForm: "other" }), table("other", "thing"), form("f", "thing", [{ field: "name" }])])).toEqual([
      { path: "/editForm", code: "invalid-value", document: "t", allowed: ["f"] },
    ]);
    const wrongEnt = [ent, otherEnt, table("t", "thing", { editForm: "o_form" }), form("o_form", "other_thing", [{ field: "name" }]), form("f", "thing", [{ field: "name" }])];
    expect(problems(wrongEnt)).toEqual([{ path: "/editForm", code: "invalid-value", document: "t", allowed: ["f"] }]);
    expect(messages(wrongEnt)[0]).toContain('"o_form" is a form over "other_thing", not over "thing"');
    expect(messages(wrongEnt)[0]).toContain('use a form over "thing" (f)');
    const batch = [ent, table("t", "thing", { editForm: "b" }), Object.assign(form("b", "thing", [{ field: "name" }]) as object, { repeat: "batch" }), form("f", "thing", [{ field: "name" }])];
    expect(problems(batch)).toEqual([{ path: "/editForm", code: "invalid-value", document: "t", allowed: ["f"] }]);
    expect(messages(batch)[0]).toContain("batch composer");
  });

  test("card 106: editVisibleWhen takes record and viewer leaves, needs editForm and reads fields of the entity", () => {
    const f = form("t_form", "thing", [{ field: "name" }]);
    const ok = table("t", "thing", { editForm: "t_form", editVisibleWhen: { op: "notEmpty", field: "name" } });
    expect(validateDocuments([ent, ok, f]).ok).toBe(true);
    expect(problems([ent, table("t", "thing", { editVisibleWhen: { op: "notEmpty", field: "name" } }), f])).toEqual([{ path: "/editVisibleWhen", code: "invalid-value", document: "t" }]);
    expect(problems([ent, table("t", "thing", { editForm: "t_form", editVisibleWhen: { op: "notEmpty", field: "nope" } }), f])).toEqual([{ path: "/editVisibleWhen/field", code: "unknown-reference", document: "t", allowed: ["name"] }]);
    expect(validateDocument(table("t", "thing", { editForm: "t_form", editVisibleWhen: "closed" })).ok).toBe(false);
  });

  test("card 107: calendars and boards take editForm and editVisibleWhen, checked like a table's", () => {
    const e = entity("thing", [{ id: "name", type: "text" }, { id: "day", type: "date" }, { id: "kind", type: "select", options: { source: "static", values: ["a", "b"] } }]);
    const f = form("t_form", "thing", [{ field: "name" }]);
    const cal = (extra: Record<string, unknown> = {}): unknown => ({ kind: "calendar", specVersion: 10, id: "c", entity: "thing", revision: 1, dataSource: "default", dateField: "day", ...extra });
    const brd = (extra: Record<string, unknown> = {}): unknown => ({ kind: "board", specVersion: 10, id: "b", entity: "thing", revision: 1, dataSource: "default", groupBy: [{ field: "kind" }], ...extra });
    const when = { op: "notEmpty", field: "name" };
    expect(validateDocuments([e, f, cal({ editForm: "t_form", editVisibleWhen: when }), brd({ editForm: "t_form", editVisibleWhen: when })]).ok).toBe(true);
    expect(problems([e, f, cal({ editForm: "nope" })])).toEqual([{ path: "/editForm", code: "unknown-reference", document: "c", allowed: ["t_form"] }]);
    expect(problems([e, f, brd({ editForm: "c" }), cal()])).toEqual([{ path: "/editForm", code: "invalid-value", document: "b", allowed: ["t_form"] }]);
    expect(problems([e, f, brd({ editVisibleWhen: when })])).toEqual([{ path: "/editVisibleWhen", code: "invalid-value", document: "b" }]);
    expect(problems([e, f, cal({ editForm: "t_form", editVisibleWhen: { op: "notEmpty", field: "zzz" } })])).toEqual([{ path: "/editVisibleWhen/field", code: "unknown-reference", document: "c", allowed: ["name", "day", "kind"] }]);
  });

  test("a batch composer is still fine as an addForm", () => {
    const docs = [ent, table("t", "thing", { addForm: "b" }), Object.assign(form("b", "thing", [{ field: "name" }]) as object, { repeat: "batch" })];
    expect(validateDocuments(docs).ok).toBe(true);
  });

  test("editForm must be an id, and a rowAction names editForm as the way to edit", () => {
    expect(validateDocument(table("t", "thing", { editForm: 7 })).ok).toBe(false);
    const result = validateDocument(table("t", "thing", { rowAction: { open: "t", bind: [{ field: "name", to: "name" }], edit: true } }));
    const edit = result.ok ? undefined : result.errors.find((e) => e.path === "/rowAction/edit");
    expect(edit?.code).toBe("unknown-property");
    expect(edit?.hint).toContain("editForm");
  });
});

describe("RFC 0008 item 10 — board columnsFrom", () => {
  const board = (extra: Record<string, unknown>): unknown => ({
    kind: "board", specVersion: 0, id: "b", entity: "task", revision: 1, dataSource: "default",
    groupBy: [{ field: "who" }], ...extra,
  });
  const tasks = {
    kind: "entity", specVersion: 0, id: "task", revision: 1,
    fields: [
      { id: "title", type: "text", label: "Title" },
      { id: "who", type: "reference", label: "Who", entity: "person" },
      { id: "status", type: "select", label: "Status", options: { source: "static", values: ["todo", "done"] } },
    ],
  };
  const people = entity("person", [{ id: "name", type: "text" }]);

  test("options is legal with a reference groupBy; the default needs nothing", () => {
    expect(validateDocuments([people, tasks, board({})]).ok).toBe(true);
    expect(validateDocuments([people, tasks, board({ columnsFrom: "options" })]).ok).toBe(true);
    expect(validateDocuments([people, tasks, board({ columnsFrom: "records" })]).ok).toBe(true);
  });

  test("options on a non-reference grouping is refused with a hint", () => {
    const bySelect = { ...tasks, fields: tasks.fields.filter((f) => f.id !== "who").map((f) => (f.id === "status" ? { ...f, required: true } : f)) };
    const b = { ...(board({ columnsFrom: "options" }) as Record<string, unknown>), groupBy: [{ field: "status" }] };
    const result = validateDocuments([people, bySelect, b]);
    expect(result.ok).toBe(false);
    const err = (result as { errors: readonly { path: string; hint: string }[] }).errors.find((e) => e.path === "/columnsFrom");
    expect(err).toBeDefined();
    expect(err?.hint).toContain("reference");
  });
});

describe("RFC 0008 item 3 — doneField on calendars and boards", () => {
  const sched = {
    kind: "entity", specVersion: 0, id: "sched", revision: 1,
    fields: [
      { id: "day", type: "date", label: "Day" },
      { id: "title", type: "text", label: "Title" },
      { id: "done", type: "boolean", label: "Done" },
      { id: "who", type: "select", label: "Who", options: { source: "static", values: ["a", "b"] } },
    ],
  };
  const cal = (extra: Record<string, unknown>): unknown => ({
    kind: "calendar", specVersion: 0, id: "cal", entity: "sched", revision: 1, dataSource: "default",
    dateField: "day", titleField: "title", ...extra,
  });
  const board = (extra: Record<string, unknown>): unknown => ({
    kind: "board", specVersion: 0, id: "b", entity: "sched", revision: 1, dataSource: "default",
    groupBy: [{ field: "who" }], titleField: "title", ...extra,
  });

  test("a boolean doneField passes on both kinds; absent passes", () => {
    expect(validateDocuments([sched, cal({ doneField: "done" })]).ok).toBe(true);
    expect(validateDocuments([sched, board({ doneField: "done" })]).ok).toBe(true);
    expect(validateDocuments([sched, cal({})]).ok).toBe(true);
    expect(validateDocuments([sched, board({})]).ok).toBe(true);
  });

  test("unknown and non-boolean doneFields are reported", () => {
    expect(problems([sched, cal({ doneField: "nope" })])).toEqual([{ path: "/doneField", code: "unknown-reference", document: "cal", allowed: ["day", "title", "done", "who"] }]);
    expect(problems([sched, cal({ doneField: "title" })])).toEqual([{ path: "/doneField", code: "invalid-value", document: "cal", allowed: ["done"] }]);
    expect(problems([sched, board({ doneField: "nope" })])).toEqual([{ path: "/doneField", code: "unknown-reference", document: "b", allowed: ["day", "title", "done", "who"] }]);
    expect(problems([sched, board({ doneField: "day" })])).toEqual([{ path: "/doneField", code: "invalid-value", document: "b", allowed: ["done"] }]);
  });

  test("the calendar's doneField cannot be its dateField; the board's cannot group the board", () => {
    // A field is either date or boolean, so naming the dateField as the calendar's
    // doneField is already refused by the boolean rule (same error shape as any
    // non-boolean); the board case is the reachable one, since a boolean CAN group.
    expect(problems([sched, cal({ doneField: "day" })])).toEqual([{ path: "/doneField", code: "invalid-value", document: "cal", allowed: ["done"] }]);
    expect(problems([sched, board({ doneField: "done", groupBy: [{ field: "done" }] })])).toEqual([{ path: "/doneField", code: "invalid-value", document: "b", allowed: [] }]);
  });
});

describe("RFC 0008 items 14-15 — time and tags", () => {
  const thing = {
    kind: "entity", specVersion: 0, id: "thing", revision: 1,
    fields: [
      { id: "name", type: "text", label: "Name" },
      { id: "start", type: "time", label: "Start" },
      { id: "labels", type: "tags", label: "Labels" },
    ],
  };

  test("a time compares like a date: gt/lt/in pass, contains is refused with a time hint", () => {
    expect(validateDocuments([thing, table("t", "thing", { filter: { op: "gt", field: "start", value: "09:00" } })]).ok).toBe(true);
    expect(validateDocuments([thing, table("t", "thing", { filter: { op: "in", field: "start", values: ["09:00", "17:00"] } })]).ok).toBe(true);
    const bad = problems([thing, table("t", "thing", { filter: { op: "contains", field: "start", value: "morning" } })]);
    expect(bad).toEqual([{ path: "/filter/op", code: "invalid-value", document: "t" }]);
    const shape = problems([thing, table("t", "thing", { filter: { op: "eq", field: "start", value: "9am" } })]);
    expect(shape).toEqual([{ path: "/filter/value", code: "invalid-value", document: "t" }]);
  });

  test("a tags leaf matches any element: contains/in pass, gt is refused with the list hint", () => {
    expect(validateDocuments([thing, table("t", "thing", { filter: { op: "contains", field: "labels", value: "urgent" } })]).ok).toBe(true);
    expect(validateDocuments([thing, table("t", "thing", { filter: { op: "in", field: "labels", values: ["a", "b"] } })]).ok).toBe(true);
    expect(validateDocuments([thing, table("t", "thing", { filter: { op: "not", condition: { op: "contains", field: "labels", value: "urgent" } } })]).ok).toBe(true);
    const bad = problems([thing, table("t", "thing", { filter: { op: "gt", field: "labels", value: "a" } })]);
    expect(bad).toEqual([{ path: "/filter/op", code: "invalid-value", document: "t" }]);
    const shape = problems([thing, table("t", "thing", { filter: { op: "in", field: "labels", values: ["a", ""] } })]);
    expect(shape).toEqual([{ path: "/filter/values/1", code: "invalid-value", document: "t" }]);
  });

  test("a tags field cannot group a board, with the many-values reason", () => {
    const board = {
      kind: "board", specVersion: 0, id: "b", entity: "thing", revision: 1, dataSource: "default",
      groupBy: [{ field: "labels" }], title: "Thing",
    };
    const result = validateDocuments([thing, board]);
    if (result.ok) throw new Error("expected the set to be invalid");
    const e = result.errors.find((x) => x.document === "b");
    expect(e?.path).toBe("/groupBy/0/field");
    expect(e?.message).toContain("a card carries many tags");
  });

  test("a required time or tags field may still be a form item; empty/notEmpty pass", () => {
    expect(validateDocuments([thing, {
      kind: "form", specVersion: 0, id: "f", entity: "thing", revision: 1, dataSource: "default",
      sections: [{ id: "main", items: [{ field: "start" }, { field: "labels" }] }],
    }]).ok).toBe(true);
    expect(validateDocuments([thing, table("t", "thing", { filter: { op: "notEmpty", field: "labels" } })]).ok).toBe(true);
  });
});

describe("RFC 0009 — set-level refs (fieldEqFact, subRecords)", () => {
  const tasks = {
    kind: "entity", specVersion: 0, id: "task", revision: 1,
    fields: [
      { id: "title", type: "text", label: "Title" },
      { id: "done", type: "boolean", label: "Done" },
      { id: "pos", type: "number", label: "Pos" },
      { id: "list", type: "reference", label: "List", entity: "list" },
    ],
  };
  const step = {
    kind: "entity", specVersion: 0, id: "step", revision: 1,
    fields: [
      { id: "title", type: "text", label: "Title" },
      { id: "done", type: "boolean", label: "Done" },
      { id: "pos", type: "number", label: "Pos" },
      { id: "task", type: "reference", label: "Task", entity: "task" },
    ],
  };
  const lists = entity("list", [{ id: "name", type: "text" }]);
  const factViewer = {
    kind: "viewer", specVersion: 5, id: "viewer", revision: 1,
    facts: [{ id: "mylist", label: "My list", type: "select", options: { source: "static", values: ["home", "work"] }, default: "home" }],
  };
  const formOf = (sections: unknown[], extra: Record<string, unknown> = {}): unknown => ({
    kind: "form", specVersion: 0, id: "task_form", entity: "task", revision: 1, dataSource: "default", sections, ...extra,
  });
  const checklistSection = (sub: Record<string, unknown> = {}): unknown => ({
    id: "steps", subRecords: { entity: "step", via: "task", titleField: "title", doneField: "done", ...sub },
  });

  test("a checklist section, a reference-to-fact leaf and batch repeat all pass the set pass", () => {
    const set = [
      tasks, step, lists, factViewer,
      formOf([{ id: "main", items: [{ field: "title" }, { field: "list", visibleWhen: { op: "fieldEqFact", field: "list", fact: "mylist" } }] }], { repeat: "batch" }),
    ];
    expect(validateDocuments(set).ok).toBe(true);
  });

  test("the checklist section is the same shape with items: [] absent", () => {
    expect(validateDocuments([tasks, step, lists, formOf([checklistSection()])]).ok).toBe(true);
  });

  test("movable needs an order field that takes every whole number from 1 (RFC 0013 item 6)", () => {
    const withPos = (pos: Record<string, unknown>) => ({ ...step, fields: step.fields.map((f) => (f.id === "pos" ? { ...f, ...pos } : f)) });
    const errorsFor = (pos: Record<string, unknown>, sub: Record<string, unknown> = { orderField: "pos", movable: true }) => {
      const result = validateDocuments([tasks, withPos(pos), lists, formOf([checklistSection(sub)])]);
      return result.ok ? [] : result.errors.map((e) => e.path);
    };
    for (const fine of [{}, { min: 0 }, { min: 1, step: 1 }, { min: 0, step: 0.5 }, { step: 1 }, { required: true }]) expect(errorsFor(fine)).toEqual([]);
    for (const bad of [{ readOnly: true }, { max: 100 }, { min: 2 }, { step: 2 }, { min: 0.5, step: 1 }, { step: 0.3 }]) {
      expect(errorsFor(bad), JSON.stringify(bad)).toEqual(["/sections/0/subRecords/orderField"]);
    }
    expect(errorsFor({}, { movable: true })).toEqual(["/sections/0/subRecords/movable"]);
    expect(errorsFor({}, { orderField: "pos", movable: "yes" })).toEqual(["/sections/0/subRecords/movable"]);
    // Without movable the order field is only sorted by, as before.
    for (const movable of [{ orderField: "pos" }, { orderField: "pos", movable: false }]) expect(errorsFor({ max: 100, readOnly: true }, movable)).toEqual([]);
  });

  test("an unknown fact, an unknown field, a bad via, a bad titleField/doneField and an unknown sub-entity are all reported on the form", () => {
    expect(problems([tasks, step, lists, formOf([{ id: "main", items: [{ field: "title", visibleWhen: { op: "fieldEqFact", field: "title", fact: "ghost" } }] }])])).toEqual([
      { path: "/sections/0/items/0/visibleWhen/fact", code: "unknown-reference", document: "task_form", allowed: [] },
    ]);
    expect(problems([tasks, step, lists, formOf([checklistSection({ entity: "ghost" })])])).toEqual([
      { path: "/sections/0/subRecords/entity", code: "unknown-reference", document: "task_form", allowed: ["task", "step", "list"] },
    ]);
    expect(problems([tasks, step, lists, formOf([checklistSection({ via: "title" })])])).toEqual([
      { path: "/sections/0/subRecords/via", code: "unknown-reference", document: "task_form", allowed: ["task"] },
    ]);
    expect(problems([tasks, step, lists, formOf([checklistSection({ via: "pos" })])])).toEqual([
      { path: "/sections/0/subRecords/via", code: "unknown-reference", document: "task_form", allowed: ["task"] },
    ]);
    expect(problems([tasks, step, lists, formOf([checklistSection({ doneField: "pos" })])])).toEqual([
      { path: "/sections/0/subRecords/doneField", code: "unknown-reference", document: "task_form", allowed: ["done"] },
    ]);
  });

  test("a via that points at the wrong entity is reported with the wrong-target wording", () => {
    const wrongVia = { ...step, fields: step.fields.map((f) => (f.id === "task" ? { ...f, entity: "list" } : f)) };
    const errs = problems([tasks, wrongVia, lists, formOf([checklistSection()])]);
    expect(errs).toEqual([{ path: "/sections/0/subRecords/via", code: "invalid-value", document: "task_form", allowed: undefined }]);
  });

  test("an unread fact still warns even when a fieldEqFact reads a different fact", () => {
    const two = { ...factViewer, facts: [...factViewer.facts, { id: "unused", label: "U", type: "select", options: { source: "static", values: ["x", "y"] }, default: "x" }] };
    const result = validateDocuments([tasks, step, lists, two, formOf([{ id: "main", items: [{ field: "list", visibleWhen: { op: "fieldEqFact", field: "list", fact: "mylist" } }] }])]);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.warnings.map((w) => [w.path, w.code])).toEqual([["/facts/1", "empty"]]);
  });
});

test("a wrong datetime value under `not` is reported once", () => {
  const entity = { kind: "entity", specVersion: 8, id: "visit", revision: 1, fields: [{ id: "at", type: "datetime", label: "At" }] };
  const table = { kind: "table", specVersion: 8, id: "visits", revision: 1, entity: "visit", dataSource: "db", columns: [{ field: "at" }], filter: { op: "not", condition: { op: "eq", field: "at", value: "yesterday" } } };
  const result = validateDocuments([entity, table]);
  expect(result.ok ? [] : result.errors.map((e) => e.path)).toEqual(["/filter/condition/value"]);
});

describe("a sort key that goes through a reference field (card 116)", () => {
  const exercise = {
    kind: "entity",
    specVersion: 0,
    id: "exercise",
    revision: 1,
    fields: [
      { id: "name", type: "text", label: "Name" },
      { id: "order", type: "number", label: "Order" },
      { id: "labels", type: "tags", label: "Labels" },
      { id: "parent", type: "reference", label: "Parent", entity: "exercise" },
    ],
  };
  const entry = {
    kind: "entity",
    specVersion: 0,
    id: "entry",
    revision: 1,
    fields: [
      { id: "name", type: "text", label: "Name" },
      { id: "day", type: "date", label: "Day" },
      { id: "exercise", type: "reference", label: "Exercise", entity: "exercise" },
    ],
  };
  const t = (sort: readonly unknown[]): unknown => ({ kind: "table", specVersion: 0, id: "entries", entity: "entry", revision: 1, dataSource: "default", columns: [{ field: "name" }], sort });

  test("a sort key names a field of the record the reference points to", () => {
    expect(validateDocuments([exercise, entry, t([{ field: "name", via: "exercise", dir: "asc" }])]).ok).toBe(true);
    expect(validateDocuments([exercise, entry, t([{ field: "order", via: "exercise", dir: "desc" }])]).ok).toBe(true);
    // beside a plain key on the row's own field, and the other way round
    expect(validateDocuments([exercise, entry, t([{ field: "name", dir: "asc" }, { field: "name", via: "exercise", dir: "asc" }])]).ok).toBe(true);
  });

  test("via must name a reference field on the row's entity", () => {
    expect(problems([exercise, entry, t([{ field: "name", via: "ghost", dir: "asc" }])])).toEqual([
      { path: "/sort/0/via", code: "unknown-reference", document: "entries", allowed: ["name", "day", "exercise"] },
    ]);
    expect(problems([exercise, entry, t([{ field: "name", via: "name", dir: "asc" }])])).toEqual([
      { path: "/sort/0/via", code: "invalid-value", document: "entries", allowed: undefined },
    ]);
  });

  test("the sorted field must be a plain field of the referenced record", () => {
    expect(problems([exercise, entry, t([{ field: "ghost", via: "exercise", dir: "asc" }])])).toEqual([
      { path: "/sort/0/field", code: "unknown-reference", document: "entries", allowed: ["name", "order", "labels", "parent"] },
    ]);
    // no chaining: the target's own reference field is not a sort key
    expect(problems([exercise, entry, t([{ field: "parent", via: "exercise", dir: "asc" }])])).toEqual([
      { path: "/sort/0/field", code: "invalid-value", document: "entries", allowed: undefined },
    ]);
    expect(problems([exercise, entry, t([{ field: "labels", via: "exercise", dir: "asc" }])])).toEqual([
      { path: "/sort/0/field", code: "invalid-value", document: "entries", allowed: undefined },
    ]);
  });

  test("a calendar and a board sort through a reference the same way", () => {
    const calendar = { kind: "calendar", specVersion: 0, id: "cal", entity: "entry", revision: 1, dataSource: "default", dateField: "day", sort: [{ field: "name", via: "exercise", dir: "asc" }] };
    const board = { kind: "board", specVersion: 0, id: "board", entity: "entry", revision: 1, dataSource: "default", groupBy: [{ field: "exercise" }], sort: [{ field: "name", via: "exercise", dir: "asc" }] };
    expect(validateDocuments([exercise, entry, calendar]).ok).toBe(true);
    expect(validateDocuments([exercise, entry, board]).ok).toBe(true);
    expect(problems([exercise, entry, { ...calendar, sort: [{ field: "name", via: "day", dir: "asc" }] }])).toEqual([
      { path: "/sort/0/via", code: "invalid-value", document: "cal", allowed: undefined },
    ]);
  });
});
