// @vitest-environment jsdom
// RFC 0013 item 2: the editors open and save `param` row actions without dropping what they do not show.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { BoardView, CalendarView, DashboardView, EntityDocument, FormView, TableView } from "@yadad/core";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { BoardViewEditor } from "./board-view-editor.js";
import { CalendarViewEditor } from "./calendar-view-editor.js";
import { TableViewEditor } from "./table-view-editor.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "task",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "due", type: "date", label: "Due" },
    { id: "state", type: "select", label: "State", options: { source: "static", values: ["Todo"] } },
  ],
};
const base = { specVersion: 10, revision: 1, dataSource: "default" } as const;
const form: FormView = {
  ...base,
  kind: "form",
  id: "track",
  entity: "task",
  params: [
    { id: "task", label: "Task", type: "reference", entity: "task" },
    { id: "day", label: "Day", type: "date", optional: true },
  ],
  sections: [{ id: "main", items: [{ field: "title" }] }],
};
const page: DashboardView = { kind: "dashboard", specVersion: 10, id: "page", title: "Page", revision: 1, params: [{ id: "day", label: "Day", type: "date" }], tabs: [{ id: "main", title: "Main", items: [{ id: "a", widget: "view", view: "plain", x: 0, y: 0, w: 12, h: 1 }] }] };
const plain: TableView = { ...base, kind: "table", id: "plain", entity: "task", columns: [{ field: "title" }] };
const context = { tables: [plain], entities: [entity], forms: [form], views: [form, page] };
const action = {
  open: "track",
  label: "Log it",
  bind: [
    { field: "id", param: "task" },
    { field: "due", param: "day" },
  ],
} as const;
const table: TableView = { ...base, kind: "table", id: "tasks", entity: "task", columns: [{ field: "title" }], rowAction: action };

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

function editTable(view: TableView = table) {
  const saved: TableView[] = [];
  render(<TableViewEditor view={view} entity={entity} registry={mockRegistry} context={context} onSave={(v) => saved.push(v)} onCancel={() => {}} />);
  return saved;
}

describe("param row actions in the editor", () => {
  test("an open, unrelated edit and save keeps the action exactly", () => {
    const saved = editTable();
    expect(screen.getByText("Clicking a row asks the app to open track, passing Record id as Task, Due as Day.")).toBeTruthy();
    choose("Title", "Renamed");
    press("Apply settings");
    press("Save table");
    expect(saved[0]?.rowAction).toEqual(action);
  });

  test("the button text is edited alone, and removed when emptied", () => {
    const saved = editTable();
    choose("Button text (optional)", "Track");
    press("Save table");
    expect(saved[0]?.rowAction).toEqual({ ...action, label: "Track" });
    choose("Button text (optional)", "");
    press("Save table");
    expect(saved[1]?.rowAction).toEqual({ open: "track", bind: action.bind });
  });

  test("adding a binding keeps the others and the button text", () => {
    const saved = editTable({ ...table, rowAction: { ...action, bind: [action.bind[0]] } });
    choose("Match this field", "Due");
    press("Add to row action");
    press("Save table");
    expect(saved[0]?.rowAction).toEqual(action);
  });

  test("sets a new action on another view, keeping the button text", () => {
    const saved = editTable({ ...table, params: [{ id: "day", label: "Day", type: "date" }] });
    choose("Open view", "Page (page)");
    choose("Match this field", "Due");
    press("Set row action");
    press("Save table");
    expect(saved[0]?.rowAction).toEqual({ open: "page", label: "Log it", bind: [{ field: "due", param: "day" }] });
  });

  test("switches to opening a table in place", () => {
    const saved = editTable();
    choose("How it opens", "In place, filtered (a table)");
    press("Set row action");
    press("Save table");
    expect(saved[0]?.rowAction).toEqual({ open: "plain", label: "Log it", bind: [{ field: "title", to: "title" }], mode: "replace" });
  });

  test("offers only the params a field can fill", () => {
    editTable();
    choose("Match this field", "State");
    expect(screen.getByText("track has no param this field can fill.")).toBeTruthy();
  });

  test("a binding the validator refuses changes nothing and says how to fix it", () => {
    const needsBoth: FormView = { ...form, id: "both", params: [...form.params!.slice(0, 1), { id: "day", label: "Day", type: "date" }] };
    const saved: TableView[] = [];
    render(<TableViewEditor view={table} entity={entity} registry={mockRegistry} context={{ ...context, forms: [form, needsBoth], views: [] }} onSave={(v) => saved.push(v)} onCancel={() => {}} />);
    choose("Open view", "both");
    press("Set row action");
    expect(document.body.textContent).toContain('needs param "task"');
    expect(screen.getByText(/asks the app to open track/)).toBeTruthy();
  });

  test.each([
    ["calendar", (view: Record<string, unknown>, onSave: (v: unknown) => void) => <CalendarViewEditor view={view as unknown as CalendarView} entity={entity} registry={mockRegistry} context={context} onSave={onSave} onCancel={() => {}} />, { kind: "calendar", dateField: "due" }, "Save calendar"],
    ["board", (view: Record<string, unknown>, onSave: (v: unknown) => void) => <BoardViewEditor view={view as unknown as BoardView} entity={entity} registry={mockRegistry} context={context} onSave={onSave} onCancel={() => {}} />, { kind: "board", groupBy: [{ field: "state" }] }, "Save board"],
  ])("the %s editor does the same", (_name, element, extra, save) => {
    const saved: unknown[] = [];
    render(element({ ...base, id: "v", entity: "task", ...extra, rowAction: action }, (v) => saved.push(v)));
    choose("Button text (optional)", "Track");
    press(save);
    expect((saved[0] as TableView).rowAction).toEqual({ ...action, label: "Track" });
  });
});
