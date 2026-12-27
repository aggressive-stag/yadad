// @vitest-environment jsdom
// RFC 0013 item 2: a `{ field, param }` row action hands the host a view and its params through `onOpen`.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { BoardView, CalendarView, DashboardView, DataAdapter, EntityDocument, FormView, ParamValues, TableView } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry, waitForRows, waitForSettled } from "@yadad/testing";
import { afterEach, describe, expect, test, vi } from "vitest";
import { BoardRenderer } from "./board-renderer.js";
import { CalendarRenderer } from "./calendar-renderer.js";
import { DashboardRenderer } from "./dashboard-renderer.js";
import type { DocumentSet } from "./document-set.js";
import type { OpenTarget } from "./row-open.js";
import { TableRenderer } from "./table-renderer.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const NOW = new Date("2026-10-15T12:00:00.000Z");
const base = { specVersion: 10, revision: 1, dataSource: "default" } as const;
const exercise: EntityDocument = { kind: "entity", specVersion: 10, id: "exercise", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }] };
const set: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "set",
  revision: 1,
  fields: [
    { id: "exercise", type: "reference", label: "Exercise", entity: "exercise", display: "name" },
    { id: "date", type: "date", label: "Date" },
    { id: "state", type: "select", label: "State", options: { source: "static", values: ["Todo", "Done"] } },
    { id: "done", type: "boolean", label: "Done" },
    { id: "note", type: "text", label: "Note" },
  ],
};

const exerciseParam = { id: "exercise", label: "Exercise", type: "reference", entity: "exercise" } as const;
const dayParam = { id: "day", label: "Day", type: "date", default: { daysFromToday: 0 } } as const;
const searchParam = { id: "search", label: "Search", type: "text", optional: true } as const;
const track: FormView = { ...base, kind: "form", id: "track", entity: "set", params: [exerciseParam, dayParam, searchParam], sections: [{ id: "main", items: [{ field: "note" }] }] };

const exercises: TableView = {
  ...base,
  kind: "table",
  id: "exercises",
  entity: "exercise",
  columns: [{ field: "name" }],
  sort: [{ field: "name", dir: "asc" }],
  params: [dayParam, { id: "unrelated", label: "Unrelated", type: "number", default: 7 }],
  rowAction: { open: "track", label: "Log sets", bind: [{ field: "id", param: "exercise" }] },
};
const dayPage: DashboardView = { kind: "dashboard", specVersion: 10, id: "day_page", revision: 1, params: [{ id: "day", label: "Day", type: "date" }], tabs: [{ id: "main", title: "Main", items: [{ id: "a", widget: "view", view: "log", x: 0, y: 0, w: 12, h: 1 }] }] };
const log: TableView = { ...base, kind: "table", id: "log", entity: "set", columns: [{ field: "note" }], params: [{ id: "day", label: "Day", type: "date" }] };
const calendar: CalendarView = { ...base, kind: "calendar", id: "calendar", entity: "set", dateField: "date", titleField: "note", editable: true, doneField: "done", rowAction: { open: "day_page", label: "Open day", bind: [{ field: "date", param: "day" }] } };
const board: BoardView = { ...base, kind: "board", id: "board", entity: "set", groupBy: [{ field: "state" }], titleField: "note", editable: true, doneField: "done", rowAction: { open: "track", bind: [{ field: "exercise", param: "exercise" }] } };

const views = new Map(([track, exercises, dayPage, log, calendar, board] as const).map((v) => [v.id, v] as const));
const documents: DocumentSet = { entities: new Map([[exercise.id, exercise], [set.id, set]]), views };

async function seed() {
  const db = createMemoryAdapter();
  const squat = await db.create("exercise", { name: "Squat" }, { entityRevision: 1 });
  const bench = await db.create("exercise", { name: "Bench" }, { entityRevision: 1 });
  await db.create("set", { exercise: squat.id, date: "2026-10-14", state: "Todo", note: "first" }, { entityRevision: 1 });
  await db.create("set", { date: "2026-10-15", state: "Todo", note: "orphan" }, { entityRevision: 1 });
  let reads = 0;
  const adapter: DataAdapter = { ...db, find: (...a) => (reads++, db.find(...a)), findOne: (...a) => (reads++, db.findOne(...a)) };
  return { db, squat, bench, reads: () => reads, sources: new Map([["default", adapter]]) };
}

const settled = () => waitForSettled(document.body);
// A table reports nothing busy while it reads, so `settled` alone does not wait for its rows: wait for them.
const drawn = () => waitForRows(document.body);
const press = async (element: HTMLElement) => {
  await act(async () => void fireEvent.click(element));
};
const common = { registry: mockRegistry, documents, now: NOW };

describe("onOpen from a table", () => {
  test("hands over the bound value, shared resolved values and nothing the target does not declare", async () => {
    const s = await seed();
    const onOpen = vi.fn<(t: OpenTarget) => void>();
    render(<TableRenderer {...common} entity={exercise} view={exercises} dataSources={s.sources} params={{ search: "x", other: "y" }} onOpen={onOpen} />);
    await drawn();
    const button = screen.getByRole("button", { name: "Log sets — Squat" });
    expect(button.textContent).toBe("Log sets");
    await press(button);
    // "search" is shared by no param of the source view, so the host's own value for it is not passed on.
    expect(onOpen.mock.calls).toEqual([[{ view: "track", params: { exercise: s.squat.id, day: "2026-10-15" } }]]);
  });

  test("an unlabelled action keeps the generated text", async () => {
    const s = await seed();
    const { label: _label, ...action } = exercises.rowAction!;
    render(<TableRenderer {...common} entity={exercise} view={{ ...exercises, rowAction: action }} dataSources={s.sources} onOpen={() => undefined} />);
    await drawn();
    expect(screen.getByRole("button", { name: `Open track — ${s.squat.id} (Squat)` })).toBeTruthy();
  });

  test("a new onOpen on every render reads nothing again", async () => {
    const s = await seed();
    const element = () => <TableRenderer {...common} entity={exercise} view={exercises} dataSources={s.sources} onOpen={() => undefined} />;
    const { rerender } = render(element());
    await drawn();
    const before = s.reads();
    for (let i = 0; i < 5; i++) rerender(element());
    await drawn();
    expect(s.reads()).toBe(before);
  });

  test("the latest onOpen is the one called", async () => {
    const s = await seed();
    const [first, second] = [vi.fn(), vi.fn()];
    const element = (onOpen: () => void) => <TableRenderer {...common} entity={exercise} view={exercises} dataSources={s.sources} onOpen={onOpen} />;
    const { rerender } = render(element(first));
    await drawn();
    rerender(element(second));
    await press(screen.getByRole("button", { name: "Log sets — Bench" }));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  test("without onOpen the rows are plain and the console says so once", async () => {
    const s = await seed();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const element = () => <TableRenderer {...common} entity={exercise} view={exercises} dataSources={s.sources} />;
    const { rerender } = render(element());
    await drawn();
    rerender(element());
    rerender(element());
    expect(screen.queryByRole("button", { name: /Log sets/ })).toBeNull();
    expect(warn.mock.calls).toHaveLength(1);
    expect(String(warn.mock.calls[0]![0])).toContain("no onOpen");
  });

  test("a row whose bound field is empty has no button when the param is required", async () => {
    const s = await seed();
    const view: TableView = { ...base, kind: "table", id: "t", entity: "set", columns: [{ field: "note" }], rowAction: { open: "track", label: "Log", bind: [{ field: "exercise", param: "exercise" }] } };
    render(<TableRenderer {...common} entity={set} view={view} dataSources={s.sources} onOpen={() => undefined} />);
    await drawn();
    expect(screen.getByRole("button", { name: "Log — first" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Log — orphan" })).toBeNull();
  });

  test("a value of the wrong type never leaves the renderer", async () => {
    const s = await seed();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const dayOnly: TableView = { ...base, kind: "table", id: "t", entity: "set", columns: [{ field: "note" }], rowAction: { open: "day_page", bind: [{ field: "date", param: "day" }] } };
    await s.db.create("set", { date: "next week", note: "bad" }, { entityRevision: 1 });
    const onOpen = vi.fn<(t: OpenTarget) => void>();
    render(<TableRenderer {...common} entity={set} view={dayOnly} dataSources={s.sources} onOpen={onOpen} />);
    await drawn();
    const names = screen.getAllByRole("button", { name: /^Open / }).map((b) => b.textContent);
    expect(names).toHaveLength(2);
    expect(names.join()).not.toContain("next week");
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('param "day"'))).toHaveLength(1);
  });

  test("a table opened in place with `to` can hand its own rows to the host", async () => {
    const s = await seed();
    const onOpen = vi.fn<(t: OpenTarget) => void>();
    const onDrillChange = vi.fn();
    const outer: TableView = { ...exercises, id: "outer", params: [], rowAction: { open: "inner", bind: [{ field: "id", to: "exercise" }] } };
    const inner: TableView = { ...base, kind: "table", id: "inner", entity: "set", columns: [{ field: "note" }], rowAction: { open: "track", bind: [{ field: "exercise", param: "exercise" }] } };
    const docs: DocumentSet = { ...documents, views: new Map([...views, ["outer", outer], ["inner", inner]]) };
    render(<TableRenderer {...common} documents={docs} entity={exercise} view={outer} dataSources={s.sources} onOpen={onOpen} onDrillChange={onDrillChange} />);
    await drawn();
    await press(screen.getByRole("button", { name: /^Open inner — .*Squat/ }));
    await press(await screen.findByRole("button", { name: /^Open track/ }));
    expect(onOpen.mock.calls).toEqual([[{ view: "track", params: { exercise: s.squat.id } }]]);
    expect(onDrillChange).toHaveBeenCalledTimes(1);
  });
});

describe("onOpen from a calendar, a board and a dashboard", () => {
  test("a calendar entry opens its day; its checkbox does not open anything", async () => {
    const s = await seed();
    const onOpen = vi.fn<(t: OpenTarget) => void>();
    render(<CalendarRenderer {...common} entity={set} view={calendar} dataSources={s.sources} onOpen={onOpen} />);
    await settled();
    await press(screen.getByRole("checkbox", { name: /first/ }));
    await settled();
    expect(onOpen).not.toHaveBeenCalled();
    await press(screen.getByRole("button", { name: "Open day — first" }));
    expect(onOpen.mock.calls).toEqual([[{ view: "day_page", params: { day: "2026-10-14" } }]]);
  });

  test("a board card opens its target, and a card with nothing to pass has no open control", async () => {
    const s = await seed();
    const onOpen = vi.fn<(t: OpenTarget) => void>();
    render(<BoardRenderer {...common} entity={set} view={board} dataSources={s.sources} onOpen={onOpen} />);
    await settled();
    expect(screen.queryByRole("button", { name: /^orphan/ })).toBeNull();
    await press(screen.getByRole("checkbox", { name: /first/ }));
    await settled();
    expect(onOpen).not.toHaveBeenCalled();
    await press(screen.getByRole("button", { name: /^first/ }));
    expect(onOpen.mock.calls).toEqual([[{ view: "track", params: { exercise: s.squat.id } }]]);
  });

  test("without onOpen a calendar entry is not a button, and the console says so once", async () => {
    const s = await seed();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    render(<CalendarRenderer {...common} entity={set} view={calendar} dataSources={s.sources} />);
    await settled();
    expect(screen.queryByRole("button", { name: /Open day|^first/ })).toBeNull();
    expect(warn.mock.calls).toHaveLength(1);
  });

  test("a dashboard passes onOpen on, and its own values carry over", async () => {
    const s = await seed();
    const onOpen = vi.fn<(t: OpenTarget) => void>();
    const home: DashboardView = { kind: "dashboard", specVersion: 10, id: "home", revision: 1, params: [dayParam], tabs: [{ id: "main", title: "Main", items: [{ id: "a", widget: "view", view: "exercises", x: 0, y: 0, w: 12, h: 1 }] }] };
    const params: ParamValues = {};
    render(<DashboardRenderer {...common} dashboard={home} dataSources={s.sources} params={params} onOpen={onOpen} />);
    await drawn();
    await press(within(document.body).getByRole("button", { name: "Log sets — Squat" }));
    expect(onOpen.mock.calls).toEqual([[{ view: "track", params: { exercise: s.squat.id, day: "2026-10-15" } }]]);
  });
});
