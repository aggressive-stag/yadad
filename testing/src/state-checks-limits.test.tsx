// @vitest-environment jsdom
import type { DataRecord, Document, EntityDocument, FormView, TableView } from "@yadad/core";
import { validateRecord } from "@yadad/runtime";
import type { ReactNode } from "react";
import { describe, expect, test } from "vitest";
import type { SourceViewState } from "./source-states.js";
import { checkViewStates, problems } from "./state-checks.js";

const NOW = new Date(2026, 9, 17, 12, 0, 0);
const entity: EntityDocument = {
  kind: "entity",
  specVersion: 4,
  id: "list",
  revision: 1,
  fields: [
    { id: "name", type: "text", label: "Name", required: true, maxLength: 100 },
    { id: "emoji", type: "text", label: "Emoji", maxLength: 8 },
  ],
};
const base = { specVersion: 4 as const, revision: 1, entity: "list" };
const table: TableView = { ...base, kind: "table", id: "list_table", dataSource: "lists", columns: [{ field: "name" }, { field: "emoji" }] };
const form: FormView = { ...base, kind: "form", id: "add_list", dataSource: "lists", sections: [{ id: "main", items: [{ field: "name" }, { field: "emoji" }] }] };
const documents: Document[] = [entity, table, form];

const records = (state: SourceViewState): readonly DataRecord[] => (state.render.kind === "table" ? state.render.records : []);
const values = (state: SourceViewState): Record<string, unknown>[] => (state.render.kind === "form" ? [state.render.values] : records(state).map((r) => r.values));
/** Draws nothing but the failing source's message, and throws on the first value `breaks` matches. */
const fake =
  (breaks: (emoji: string) => boolean = () => false) =>
  (state: SourceViewState): ReactNode => {
    for (const v of values(state)) if (typeof v["emoji"] === "string" && breaks(v["emoji"])) throw new Error("broke on the emoji");
    if (state.values["params"] === "missing") return <p>Tag: nothing chosen yet.</p>;
    return <p>{state.source === "error" ? "The data source did not answer. Try again in a moment." : "rows"}</p>;
  };
const skip = ["field-missing", "required-marker", "sort-missing", "notice-missing"] as const;

describe("maxLength", () => {
  test.each([table, form])("$kind view: every generated value is inside the limits and the run passes", async (view) => {
    const invalid: string[] = [];
    const results = await checkViewStates({
      view,
      documents,
      now: NOW,
      skip: [...skip],
      render: (state) => {
        for (const v of values(state)) invalid.push(...validateRecord(entity, v as never, { mode: "stored" }).filter((e) => e.message.includes("characters")).map((e) => e.message));
        return fake()(state);
      },
    });
    expect(problems(results)).toEqual([]);
    expect(invalid).toEqual([]);
  });

  test("a renderer that breaks at 8 characters is caught", async () => {
    const results = await checkViewStates({ view: table, documents, now: NOW, skip: [...skip], render: fake((emoji) => emoji.length >= 8) });
    expect(problems(results).join("\n")).toContain("broke on the emoji");
  });
});

describe("dataSources", () => {
  const run = (dataSources?: readonly string[], view: TableView | FormView = table, docs: Document[] = documents) =>
    checkViewStates({ view, documents: docs, now: NOW, skip: [...skip], render: fake(), ...(dataSources ? { dataSources } : {}) });

  test("without the option every named key is served", async () => {
    expect(problems(await run())).toEqual([]);
  });

  test("a key the host provides passes", async () => {
    expect(problems(await run(["lists", "other"]))).toEqual([]);
  });

  test("a view naming a key the host forgot fails, once per view", async () => {
    const lines = problems(await run(["tasks", "members"]));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('data-source-missing: table view "list_table" uses data source "lists", which the host does not provide. It provides: "tasks", "members".');
    expect(lines[1]).toContain('form view "add_list"');
  });

  test("an edit form's key is checked beside the view that opens it", async () => {
    const edit: FormView = { ...form, id: "edit_list", dataSource: "drafts" };
    const opener: TableView = { ...table, editForm: "edit_list" };
    const lines = problems(await run(["lists"], opener, [entity, opener, edit]));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('form view "edit_list" uses data source "drafts"');
  });

  test("an empty list means the host provides none", async () => {
    expect(problems(await run([])).join("\n")).toContain('uses data source "lists", which the host does not provide. It provides: none.');
  });

  test("can be skipped like any check", async () => {
    const results = await checkViewStates({ view: table, documents, now: NOW, skip: [...skip, "data-source-missing"], render: fake(), dataSources: [] });
    expect(problems(results)).toEqual([]);
  });
});

describe("each place a sample is made: the valid document passes, and a renderer that breaks on the sample is caught", () => {
  const limited: EntityDocument = {
    kind: "entity",
    specVersion: 4,
    id: "shift",
    revision: 1,
    fields: [
      { id: "count", label: "Count", type: "number", required: true, max: -5, step: 2 },
      { id: "until", label: "Until", type: "time", required: true, max: "08:50", step: 45 },
      { id: "day", label: "Day", type: "date", required: true, min: "2031-03-01", max: "2031-03-20" },
      { id: "owner", label: "Owner", type: "reference", entity: "person", display: "nick" },
    ],
  };
  const person: EntityDocument = { kind: "entity", specVersion: 4, id: "person", revision: 1, fields: [{ id: "nick", label: "Nick", type: "text", maxLength: 8 }] };
  const shared = { ...base, entity: "shift", dataSource: "lists" };
  const picker: TableView = { ...shared, kind: "table", id: "shift_table", columns: [{ field: "count" }], quickFilters: [{ field: "owner" }] };
  const calendar: Document = { ...shared, kind: "calendar", id: "shift_calendar", dateField: "day" };
  const board: Document = { ...shared, kind: "board", id: "shift_board", groupBy: [{ field: "owner" }], columnsFrom: "options" };

  const nick = (record: DataRecord): boolean => record.entityId === "person" && String(record.values["nick"]).length === 8;
  const tags: EntityDocument = { kind: "entity", specVersion: 4, id: "shift", revision: 1, fields: [{ id: "tag", label: "Tag", type: "text", maxLength: 8 }] };
  const scoped: Document = { ...shared, kind: "table", id: "shift_scoped", columns: [{ field: "tag" }], params: [{ id: "tag", type: "text", label: "Tag" }], filter: { op: "eq", field: "tag", value: { param: "tag" } } };
  const plain: Document = { ...shared, kind: "table", id: "shift_plain", columns: [{ field: "tag" }] };
  const chart: Document = { specVersion: 4, revision: 1, kind: "dashboard", id: "shift_chart", tabs: [{ id: "t", title: "T", items: [{ id: "w", widget: "series", view: "shift_plain", groupBy: { field: "tag" }, measure: { op: "count" }, at: { column: 1, row: 1, width: 1, height: 1 } } as never] }] };

  const cases: readonly (readonly [string, Document, (record: DataRecord) => boolean, readonly Document[]])[] = [
    ["a number whose max is off its step", picker, (r) => r.values["count"] === -6, [limited, person]],
    ["a time whose step misses 09:30", picker, (r) => r.values["until"] === "08:15" || r.values["until"] === "00:00", [limited, person]],
    ["a reference picker's option", picker, nick, [limited, person]],
    ["a calendar date inside its bounds", calendar, (r) => r.values["day"] === "2031-03-01", [limited, person]],
    ["a board column", board, nick, [limited, person]],
    ["a text param", scoped, (r) => r.values["tag"] === "Sample t", [tags]],
    ["a series' text groups", chart, (r) => r.values["tag"] === "Sample 3", [tags, plain]],
  ];

  test.each(cases)("%s", async (_name, view, breaks, others) => {
    const run = (planted: boolean) =>
      checkViewStates({
        view: view as TableView,
        documents: [...others, view],
        now: NOW,
        // The fake draws no controls, so the checks that look for them are left out.
        skip: [...skip, "action-missing", "editable-missing", "can-fields-missing", "done-missing", "group-by-ignored", "mode-ignored", "anchor-ignored", "saved-filter", "quick-default", "viewer-visibility"],
        render: (state) => {
          const shown = "records" in state.render ? state.render.records : state.render.kind === "dashboard" ? (state.render.series ?? []).flatMap((w) => w.records) : [];
          if (planted && shown.some(breaks)) throw new Error("broke on the sample");
          return fake()(state);
        },
      });
    expect(problems(await run(false))).toEqual([]);
    expect(problems(await run(true)).join("\n")).toContain("broke on the sample");
  });
});
