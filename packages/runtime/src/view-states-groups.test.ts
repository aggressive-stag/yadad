// RFC 0013 item 5: the state grid's `groups` axis.
import type { Document, EntityDocument, TableView } from "@yadad/core";
import { describe, expect, test } from "vitest";

import { rowGroups } from "./group.js";
import { viewStates } from "./view-states.js";
import type { TableStateRender, ViewState } from "./view-states.js";

const NOW = new Date("2026-03-15T12:00:00Z");
const topic: EntityDocument = { kind: "entity", specVersion: 10, id: "topic", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }] };
const entity: EntityDocument = {
  kind: "entity", specVersion: 10, id: "entry", revision: 1,
  fields: [{ id: "title", type: "text", label: "Title" }, { id: "day", type: "date", label: "Day" }, { id: "topic", type: "reference", label: "Topic", entity: "topic", display: "name" }, { id: "pos", type: "number", label: "Pos" }],
};
const table = (groupBy: TableView["groupBy"]): TableView => ({ kind: "table", specVersion: 10, id: "entries", entity: "entry", revision: 1, dataSource: "default", columns: [{ field: "title" }], pageSize: 4, ...(groupBy ? { groupBy } : {}) });

const states = (view: TableView): readonly ViewState[] => viewStates(view, [entity, topic, view] as readonly Document[], { now: NOW, limit: 500 }).states;
const at = (all: readonly ViewState[], groups: string, records = "many") => all.find((s) => s.values["groups"] === groups && s.values["records"] === records)!.render as TableStateRender;
const rowsOf = (render: TableStateRender) => render.matching.map((id) => render.records.find((r) => r.id === id)!);
const spans = (render: TableStateRender, field: string) => rowGroups(rowsOf(render), entity.fields.find((f) => f.id === field)!);

describe.each([
  ["day", { field: "day", dir: "desc" as const }],
  ["topic", { field: "topic", orderBy: "pos" }],
])("groups axis on %s", (field, groupBy) => {
  const all = states(table(groupBy));

  test("one group, several together, and a second page that starts inside one", () => {
    expect(spans(at(all, "one"), field)).toHaveLength(1);
    expect(spans(at(all, "several"), field)).toHaveLength(3);
    expect(at(all, "several").initialPage).toBeUndefined();
    const continued = at(all, "continued");
    expect(continued.initialPage).toBe(2);
    const rows = rowsOf(continued);
    expect(rows[4]!.values[field]).toEqual(rows[3]!.values[field]);
    expect(at(all, "continued", "one").initialPage).toBeUndefined();
  });

  test("a grouped reference has the records its headings name", () => {
    const render = at(all, "several");
    if (field === "topic") expect(render.records.filter((r) => r.entityId === "topic")).toHaveLength(2);
  });
});

test("a table without groupBy has no groups axis", () => {
  expect(viewStates(table(undefined), [entity, topic], { now: NOW }).axes.map((a) => a.id)).not.toContain("groups");
});
