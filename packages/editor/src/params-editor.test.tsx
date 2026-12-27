// @vitest-environment jsdom
// RFC 0013 item 1: the editors keep every param they are given and offer them where a filter may read one.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { validateDocument } from "@yadad/core";
import type { BoardView, CalendarView, DashboardView, EntityDocument, FormView, TableView } from "@yadad/core";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { BoardViewEditor } from "./board-view-editor.js";
import { CalendarViewEditor } from "./calendar-view-editor.js";
import { DashboardLayoutEditor } from "./dashboard-layout-editor.js";
import { FormViewEditor } from "./form-view-editor.js";
import { TableViewEditor } from "./table-view-editor.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity", specVersion: 10, id: "set", revision: 1,
  fields: [
    { id: "name", type: "text", label: "Name" },
    { id: "day", type: "date", label: "Day" },
    { id: "kind", type: "select", label: "Kind", options: { source: "static", values: ["work", "warmup"] } },
    { id: "reps", type: "number", label: "Reps" },
  ],
};
const params = [
  { id: "day", label: "Day", type: "date" as const, default: { daysFromToday: 0 } },
  { id: "from", label: "From day", type: "date" as const, optional: true as const },
  { id: "word", label: "Word", type: "text" as const, optional: true as const },
  { id: "least", label: "Least", type: "number" as const },
];
const onDay = { op: "eq" as const, field: "day", value: { param: "day" } };

const table: TableView = {
  kind: "table", specVersion: 10, id: "sets", title: "Sets", entity: "set", revision: 1, dataSource: "default", params,
  columns: [{ field: "name" }, { field: "reps" }],
  filter: { op: "and", conditions: [onDay, { op: "contains", field: "name", value: { param: "word" } }] },
  filters: [{ id: "big", name: "Big", condition: { op: "gte", field: "reps", value: { param: "least" } } }],
  quickFilters: [
    { field: "name", default: { param: "word" } },
    { field: "day", default: { from: { param: "from" }, to: { param: "day" } } },
    { field: "reps", default: { from: { param: "least" }, to: 50 } },
  ],
};
const calendar: CalendarView = { kind: "calendar", specVersion: 10, id: "month", title: "Month", entity: "set", revision: 1, dataSource: "default", dateField: "day", params, anchor: { param: "day" }, filter: onDay };
const board: BoardView = { kind: "board", specVersion: 10, id: "columns", title: "Columns", entity: "set", revision: 1, dataSource: "default", groupBy: [{ field: "kind" }], params, filter: onDay };
const form: FormView = { kind: "form", specVersion: 10, id: "log", entity: "set", revision: 1, dataSource: "default", params, sections: [{ id: "main", title: "Main", items: [{ field: "name" }] }] };
const dashboard: DashboardView = {
  kind: "dashboard", specVersion: 10, id: "page", title: "Page", revision: 1, params,
  tabs: [{ id: "main", title: "Main", items: [{ id: "n", x: 0, y: 0, w: 3, h: 1, widget: "count", label: "Count", view: "sets", filter: onDay }] }],
};

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
const common = { entity, registry: mockRegistry, onCancel: () => {} };
const entities = new Map([["set", entity]]);

const editors = {
  table: (view: TableView, onSave: (v: TableView) => void) => <TableViewEditor {...common} view={view} onSave={onSave} />,
  calendar: (view: CalendarView, onSave: (v: CalendarView) => void) => <CalendarViewEditor {...common} view={view} onSave={onSave} />,
  board: (view: BoardView, onSave: (v: BoardView) => void) => <BoardViewEditor {...common} view={view} onSave={onSave} />,
};

describe("open and save keeps every param", () => {
  test("the fixtures here are documents the validator accepts", () => {
    for (const doc of [table, calendar, board, form, dashboard]) expect(validateDocument(doc).ok).toBe(true);
  });

  test.each([
    ["table", table, "Save table"],
    ["calendar", calendar, "Save calendar"],
    ["board", board, "Save board"],
  ] as const)("%s", (kind, doc, save) => {
    const saved: unknown[] = [];
    render(editors[kind](doc as never, (v: unknown) => saved.push(v)));
    type("Title", "Renamed");
    press("Apply settings");
    press(save);
    expect(saved).toEqual([{ ...doc, title: "Renamed", revision: 2 }]);
  });

  test("form", () => {
    const saved: FormView[] = [];
    render(<FormViewEditor {...common} view={form} onSave={(v) => saved.push(v)} />);
    type("Section title", "Renamed");
    press("Rename section");
    press("Save form");
    expect(saved).toEqual([{ ...form, revision: 2, sections: [{ ...form.sections[0]!, title: "Renamed" }] }]);
  });

  test("dashboard, with a widget filter opened and left alone", () => {
    const saved: DashboardView[] = [];
    render(<DashboardLayoutEditor dashboard={dashboard} registry={mockRegistry} views={[table]} entities={entities} onSave={(v) => saved.push(v)} onCancel={() => {}} />);
    type("Tab title", "Renamed");
    press("Rename tab");
    press("Save layout");
    expect(saved).toEqual([{ ...dashboard, revision: 2, tabs: [{ ...dashboard.tabs[0]!, title: "Renamed" }] }]);
  });

  test("a view filter that reads params is shown as such, and opening it changes nothing", () => {
    render(editors.table(table, () => {}));
    press("Edit rows always match");
    expect((screen.getByRole("button", { name: "Apply rows always match" }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).toContain("the chosen Day");
    expect(document.body.textContent).not.toContain("[object Object]");
  });

  test("changing one quick filter's label or one end of a range keeps the params beside it", () => {
    const saved: TableView[] = [];
    render(editors.table(table, (v) => saved.push(v)));
    type("Reps default to", "60");
    press("Apply Reps filter details");
    press("Save table");
    expect(saved[0]?.quickFilters).toEqual([table.quickFilters![0], table.quickFilters![1], { field: "reps", default: { from: { param: "least" }, to: 60 } }]);
  });
});

describe("the params panel", () => {
  test("adds, changes and removes a param, and refuses to remove one that is read", () => {
    const saved: TableView[] = [];
    render(editors.table({ ...table, filter: onDay, quickFilters: [], filters: [] }, (v) => saved.push(v)));
    press("Add param");
    type("New param label", "Coach note");
    press("Save new param");
    type("Coach note label", "Note");
    press("Apply Coach note param");
    press("Remove Word param");
    press("Remove Day param");
    expect(screen.getByRole("alert").textContent).toContain("day");
    press("Save table");
    expect(saved[0]?.params?.map((p) => [p.id, p.label])).toEqual([["day", "Day"], ["from", "From day"], ["least", "Least"], ["coach_note", "Note"]]);
  });

  test("a calendar chooses the param it opens on", () => {
    const saved: CalendarView[] = [];
    render(editors.calendar(calendar, (v) => saved.push(v)));
    type("Opens on", "Today");
    press("Save calendar");
    expect(saved[0] && "anchor" in saved[0]).toBe(false);
  });

  test("a dashboard keeps a param one of its views requires", () => {
    const needs: TableView = { ...table, params: [{ id: "least", label: "Least", type: "number" }], filter: { op: "gte", field: "reps", value: { param: "least" } }, filters: [], quickFilters: [] };
    const page: DashboardView = { ...dashboard, tabs: [{ id: "main", title: "Main", items: [{ id: "t", x: 0, y: 0, w: 6, h: 4, widget: "view", view: "sets" }] }] };
    render(<DashboardLayoutEditor dashboard={page} registry={mockRegistry} views={[needs]} entities={entities} onSave={() => {}} onCancel={() => {}} />);
    expect((screen.getByRole("button", { name: "Remove Least param" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Remove Word param" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
