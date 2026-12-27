// @vitest-environment jsdom
// RFC 0013 items 9 and 10: the editors offer `{ "startOf" }` and `emptyText`, and keep what they are given.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { validateDocument } from "@yadad/core";
import type { EntityDocument, TableView } from "@yadad/core";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { buildGroup, describeComparisonValue, parseGroup, roundTrips, valueFits } from "./conditions.js";
import { TableViewEditor } from "./table-view-editor.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity", specVersion: 10, id: "task", revision: 1,
  fields: [{ id: "title", type: "text", label: "Title" }, { id: "day", type: "date", label: "Day" }, { id: "done_at", type: "datetime", label: "Done at" }],
};
const since = { op: "gte" as const, field: "done_at", value: { startOf: "week" as const } };
const table: TableView = {
  kind: "table", specVersion: 10, id: "tasks", title: "Tasks", entity: "task", revision: 1, dataSource: "default", columns: [{ field: "title" }],
  emptyText: "Nothing finished since Monday.", filter: since,
  filters: [{ id: "month", name: "Month", condition: { op: "gte", field: "day", value: { startOf: "month", offset: -1 } } }],
};

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
const open = (view: TableView) => {
  const saved: TableView[] = [];
  render(<TableViewEditor entity={entity} registry={mockRegistry} view={view} onSave={(v) => saved.push(v)} onCancel={() => {}} />);
  return saved;
};

describe("open and save", () => {
  test("keeps both keys", () => {
    expect(validateDocument(table).ok).toBe(true);
    const saved = open(table);
    type("Title", "Renamed");
    press("Apply settings");
    press("Save table");
    expect(saved).toEqual([{ ...table, title: "Renamed", revision: 2 }]);
  });

  test("edits and removes the empty text", () => {
    const saved = open(table);
    type("Text when there are no records", "All clear");
    press("Apply settings");
    press("Save table");
    type("Text when there are no records", "");
    press("Apply settings");
    press("Save table");
    expect(saved.map((v) => v.emptyText)).toEqual(["All clear", undefined]);
    expect(saved[1]).not.toHaveProperty("emptyText");
  });
});

describe("the condition builder", () => {
  test("round-trips a period with and without an offset", () => {
    for (const condition of [since, table.filters![0]!.condition, { ...since, value: { startOf: "day" as const, offset: 0 } }]) {
      expect(roundTrips(condition)).toBe(true);
      expect(buildGroup(parseGroup(condition)!)).toEqual(condition);
    }
  });

  test("says it in words and knows where it fits", () => {
    expect(describeComparisonValue({ startOf: "week" })).toBe("the start of this week");
    expect(describeComparisonValue({ startOf: "month", offset: -1 })).toBe("the start of last month");
    expect(describeComparisonValue({ startOf: "day", offset: -3 })).toBe("the start of the day 3 days ago");
    expect(valueFits("datetime", { startOf: "year" })).toBe(true);
    expect(valueFits("number", { startOf: "year" })).toBe(false);
  });

  test("offers it for a date field and builds one", () => {
    const saved = open({ ...table, filter: { op: "gte", field: "day", value: "2026-01-01" }, filters: [] });
    press("Edit rows always match");
    const byId = (part: string) => document.querySelector<HTMLSelectElement>(`[id$="-${part}-0"]`)!;
    fireEvent.change(byId("mode"), { target: { value: "The start of a day, week, month or year" } });
    fireEvent.change(byId("unit"), { target: { value: "Month" } });
    fireEvent.change(byId("offset"), { target: { value: "-2" } });
    press("Apply rows always match");
    press("Save table");
    expect(saved[0]?.filter).toEqual({ op: "gte", field: "day", value: { startOf: "month", offset: -2 } });
  });
});
