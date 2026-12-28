// @vitest-environment jsdom
// RFC 0013 item 5: the table editor offers `groupBy`, and never drops what it was not asked to change.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { validateDocument } from "@yadad/core";
import type { EntityDocument, TableView } from "@yadad/core";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { fieldReferences } from "./fields.js";
import { TableViewEditor } from "./table-view-editor.js";
import { setTableSortable } from "./views.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity", specVersion: 10, id: "entry", revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" }, { id: "day", type: "date", label: "Day" }, { id: "topic", type: "reference", label: "Topic", entity: "topic", display: "name" },
    { id: "topic_order", type: "number", label: "Topic order" }, { id: "at", type: "datetime", label: "At" }, { id: "labels", type: "tags", label: "Labels" },
  ],
};
const table = (groupBy?: TableView["groupBy"]): TableView => ({ kind: "table", specVersion: 10, id: "entries", title: "Entries", entity: "entry", revision: 1, dataSource: "default", columns: [{ field: "title" }], ...(groupBy ? { groupBy } : {}) });

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const field = (label: string) => screen.getByLabelText(label, { exact: true }) as HTMLSelectElement;
const choose = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const offered = (label: string) => [...field(label).options].map((o) => o.textContent).filter((t) => t !== "" && t !== "Choose…");
const open = (view: TableView) => {
  const saved: TableView[] = [];
  render(<TableViewEditor entity={entity} registry={mockRegistry} view={view} onSave={(v) => saved.push(v)} onCancel={() => {}} />);
  return saved;
};
const apply = () => {
  press("Apply settings");
  press("Save table");
};

describe("open and save", () => {
  test.each([
    { field: "topic", orderBy: "topic_order", dir: "desc" as const },
    { field: "day" },
    { field: "day", orderBy: "day", dir: "asc" as const },
  ])("keeps groupBy %o as it was", (groupBy) => {
    expect(validateDocument(table(groupBy)).ok).toBe(true);
    const saved = open(table(groupBy));
    fireEvent.change(screen.getByLabelText("Title", { exact: true }), { target: { value: "Renamed" } });
    apply();
    expect(saved).toEqual([{ ...table(groupBy), title: "Renamed", revision: 2 }]);
  });
});

describe("settings", () => {
  test("offers the fields a table can group and order by", () => {
    open(table());
    expect(offered("Group rows by")).toEqual(["(no groups)", "Title", "Day", "Topic", "Topic order"]);
    choose("Group rows by", "Day");
    expect(offered("Order groups by")).toEqual(["(the grouped field)", "Title", "Topic order", "At"]);
  });

  test("adds, turns round and removes a grouping, one undoable edit each", () => {
    const saved = open(table());
    choose("Group rows by", "Day");
    apply();
    choose("Group direction", "Descending");
    apply();
    choose("Group rows by", "(no groups)");
    apply();
    expect(saved.map((v) => v.groupBy)).toEqual([{ field: "day" }, { field: "day", dir: "desc" }, undefined]);
    expect(saved[2]).not.toHaveProperty("groupBy");
  });

  test("a reference without an order is refused with the reason, and saved with one", () => {
    const saved = open(table());
    choose("Group rows by", "Topic");
    press("Apply settings");
    expect(screen.getByRole("alert").textContent).toContain('needs an "orderBy"');
    choose("Order groups by", "Topic order");
    apply();
    expect(saved.map((v) => v.groupBy)).toEqual([{ field: "topic", orderBy: "topic_order" }]);
  });

  test("grouping and not sortable refuse each other", () => {
    const result = setTableSortable(table({ field: "day" }), false);
    expect(Array.isArray(result) || result.ok).toBe(false);
  });

  test("a grouped field counts as used", () => {
    expect(fieldReferences([table({ field: "topic", orderBy: "topic_order" })], "entry", "topic_order")).toEqual(["entries/groupBy/orderBy"]);
    expect(fieldReferences([table({ field: "topic", orderBy: "topic_order" })], "entry", "topic")).toEqual(["entries/groupBy/field"]);
  });
});
