// @vitest-environment jsdom
// RFC 0013 item 1: params in the renderers.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { BoardView, CalendarView, DashboardView, DataAdapter, EntityDocument, FormView, Query, ParamValues, TableView } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry, waitForSettled } from "@yadad/testing";
import { afterEach, describe, expect, test, vi } from "vitest";
import { BoardRenderer } from "./board-renderer.js";
import { CalendarRenderer } from "./calendar-renderer.js";
import { DashboardRenderer } from "./dashboard-renderer.js";
import type { DocumentSet } from "./document-set.js";
import { FormRenderer } from "./form-renderer.js";
import { TableRenderer } from "./table-renderer.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "set",
  revision: 1,
  fields: [
    { id: "name", type: "text", label: "Name" },
    { id: "day", type: "date", label: "Day" },
    { id: "kind", type: "select", label: "Kind", options: { source: "static", values: ["work", "warmup"] } },
    { id: "reps", type: "number", label: "Reps" },
  ],
};

const params = [{ id: "day", label: "Day", type: "date" as const }];
const onDay = { op: "eq" as const, field: "day", value: { param: "day" } };

const table: TableView = {
  kind: "table", specVersion: 10, id: "sets", entity: "set", revision: 1, dataSource: "default",
  params, filter: onDay, columns: [{ field: "name" }, { field: "reps", editable: true }], sort: [{ field: "name", dir: "asc" }], pageSize: 2,
};
const calendar: CalendarView = { kind: "calendar", specVersion: 10, id: "month", entity: "set", revision: 1, dataSource: "default", dateField: "day", titleField: "name", params, anchor: { param: "day" }, filter: onDay };
const board: BoardView = { kind: "board", specVersion: 10, id: "columns", entity: "set", revision: 1, dataSource: "default", groupBy: [{ field: "kind" }], titleField: "name", params, filter: onDay };
const form: FormView = { kind: "form", specVersion: 10, id: "log", entity: "set", revision: 1, dataSource: "default", params, sections: [{ id: "main", items: [{ field: "name" }] }] };
const dashboard: DashboardView = {
  kind: "dashboard", specVersion: 10, id: "page", revision: 1, params,
  tabs: [{ id: "main", title: "Main", items: [
    { id: "t", x: 0, y: 0, w: 6, h: 4, widget: "view", view: "sets" },
    { id: "n", x: 6, y: 0, w: 3, h: 1, widget: "count", label: "Count", view: "sets" },
    { id: "s", x: 6, y: 1, w: 3, h: 1, widget: "stat", label: "Total reps", view: "sets", measure: { op: "sum", field: "reps" } },
    { id: "c", x: 0, y: 4, w: 6, h: 3, widget: "series", label: "By kind", view: "sets", measure: { op: "count" }, groupBy: { field: "kind" }, display: "table" },
    { id: "f", x: 6, y: 4, w: 6, h: 3, widget: "view", view: "log" },
  ] }],
};

const D1 = "2026-03-01";
const D2 = "2026-03-02";

async function store() {
  const db = createMemoryAdapter();
  for (const [name, day, reps] of [["a1", D1, 1], ["a2", D1, 2], ["a3", D1, 3], ["b1", D2, 10], ["b2", D2, 20], ["b3", D2, 30]] as const) {
    await db.create("set", { name, day, reps, kind: "work" }, { entityRevision: 1 });
  }
  const reads: Query[] = [];
  let ones = 0;
  const adapter: DataAdapter = {
    ...db,
    find: (id, options) => {
      reads.push(options ?? {});
      return db.find(id, options);
    },
    findOne: (id, recordId) => {
      ones += 1;
      return db.findOne(id, recordId);
    },
  };
  return { db, adapter, reads, count: () => reads.length + ones, sources: new Map([["default", adapter]]) };
}

const common = { entity, registry: mockRegistry };
const documents: DocumentSet = { views: new Map<string, TableView | FormView>([["sets", table], ["log", form]]), entities: new Map([["set", entity]]) };
const rowNames = () => screen.queryAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0]?.textContent);
const nothingChosen = () => screen.queryAllByText("Day: nothing chosen yet.");

describe("a required param with no value", () => {
  test.each([
    ["table", (sources: ReadonlyMap<string, DataAdapter>) => <TableRenderer {...common} view={table} dataSources={sources} />],
    ["calendar", (sources: ReadonlyMap<string, DataAdapter>) => <CalendarRenderer {...common} view={calendar} dataSources={sources} />],
    ["board", (sources: ReadonlyMap<string, DataAdapter>) => <BoardRenderer {...common} view={board} dataSources={sources} />],
    ["form", (sources: ReadonlyMap<string, DataAdapter>) => <FormRenderer {...common} view={form} dataSources={sources} />],
    ["dashboard with table, count, stat, series and form", (sources: ReadonlyMap<string, DataAdapter>) => <DashboardRenderer dashboard={dashboard} documents={documents} registry={mockRegistry} dataSources={sources} />],
  ])("%s sends no query and says so once", async (_kind, ui) => {
    const s = await store();
    render(ui(s.sources));
    await waitForSettled();
    expect(nothingChosen()).toHaveLength(1);
    expect(s.count()).toBe(0);
  });

  test("a rejected value is warned about once and sends nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await store();
    const ui = () => <TableRenderer {...common} view={table} dataSources={s.sources} params={{ day: "soon" }} />;
    const { rerender } = render(ui());
    rerender(ui());
    await waitForSettled();
    expect(s.count()).toBe(0);
    expect(warn.mock.calls.filter((c) => String(c[0]).startsWith("yadad:"))).toHaveLength(1);
  });
});

describe("when a param changes", () => {
  test("a table goes back to page 1 and reads once, keeping the viewer's sort", async () => {
    const s = await store();
    const ui = (day: string) => <TableRenderer {...common} view={table} dataSources={s.sources} params={{ day }} />;
    const { rerender } = render(ui(D1));
    await waitFor(() => expect(rowNames()).toEqual(["a1", "a2"]));
    fireEvent.click(within(screen.getByRole("columnheader", { name: /^Name/ })).getByRole("button"));
    await waitFor(() => expect(rowNames()).toEqual(["a3", "a2"]));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(rowNames()).toEqual(["a1"]));
    const before = s.reads.length;
    rerender(ui(D2));
    await waitFor(() => expect(rowNames()).toEqual(["b3", "b2"]));
    await waitForSettled();
    expect(s.reads.length).toBe(before + 1);
    expect(s.reads.at(-1)?.page).toEqual({ offset: 0, limit: 2 });
  });

  test("the same values in a new object read nothing again", async () => {
    const s = await store();
    const ui = () => <DashboardRenderer dashboard={dashboard} documents={documents} registry={mockRegistry} dataSources={s.sources} params={{ day: D1 }} />;
    const { rerender } = render(ui());
    await waitForSettled();
    const before = s.count();
    rerender(ui());
    rerender(ui());
    await waitForSettled();
    expect(s.count()).toBe(before);
  });

  test("a late answer for the old value is ignored", async () => {
    const s = await store();
    const held: (() => void)[] = [];
    const slow: DataAdapter = {
      ...s.adapter,
      find: async (id, options) => {
        const page = await s.adapter.find(id, options);
        if (JSON.stringify(options?.filter).includes(D1)) await new Promise<void>((done) => held.push(done));
        return page;
      },
    };
    const sources = new Map([["default", slow]]);
    for (const ui of [
      (day: string) => <TableRenderer {...common} view={table} dataSources={sources} params={{ day }} />,
      (day: string) => <BoardRenderer {...common} view={board} dataSources={sources} params={{ day }} />,
      (day: string) => <CalendarRenderer {...common} view={calendar} dataSources={sources} params={{ day }} />,
      (day: string) => <DashboardRenderer dashboard={dashboard} documents={documents} registry={mockRegistry} dataSources={sources} params={{ day }} />,
    ]) {
      held.length = 0;
      const { rerender, unmount, container } = render(ui(D1));
      await waitFor(() => expect(held.length).toBeGreaterThan(0));
      rerender(ui(D2));
      await waitFor(() => expect(container.textContent).toContain("b"));
      await waitForSettled();
      const shown = container.textContent;
      await act(async () => held.splice(0).forEach((done) => done()));
      await waitForSettled();
      expect(container.textContent).toBe(shown);
      expect(shown).not.toMatch(/a[123]/);
      unmount();
    }
  });

  test("a value that goes away and comes back shows the view again without the old rows", async () => {
    const s = await store();
    const ui = (values: ParamValues) => <TableRenderer {...common} view={table} dataSources={s.sources} params={values} />;
    const { rerender } = render(ui({ day: D1 }));
    await waitFor(() => expect(rowNames()).toEqual(["a1", "a2"]));
    const before = s.count();
    rerender(ui({}));
    await waitForSettled();
    expect(nothingChosen()).toHaveLength(1);
    expect(screen.queryByRole("table")).toBeNull();
    expect(s.count()).toBe(before);
    rerender(ui({ day: D2 }));
    await waitFor(() => expect(rowNames()).toEqual(["b1", "b2"]));
    expect(nothingChosen()).toHaveLength(0);
  });
});

describe("typed text when a param changes", () => {
  const edit = async () => {
    const s = await store();
    const update = vi.spyOn(s.adapter, "update");
    const ui = (values: ParamValues) => <TableRenderer {...common} view={table} dataSources={s.sources} params={values} />;
    const view = render(ui({ day: D1 }));
    await waitFor(() => expect(rowNames()).toEqual(["a1", "a2"]));
    fireEvent.click(within(screen.getAllByRole("row")[1]!).getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "99" } });
    return { s, update, show: (values: ParamValues) => view.rerender(ui(values)) };
  };

  test("an open row edit whose record is no longer listed is set aside, said so, and comes back", async () => {
    const { update, show } = await edit();
    show({ day: D2 });
    await waitFor(() => expect(rowNames()).toEqual(["b1", "b2"]));
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect((await screen.findByRole("status")).textContent).toContain("Unsaved changes to a1 are kept.");
    expect(update).not.toHaveBeenCalled();
    show({ day: D1 });
    await waitFor(() => expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("99"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]?.[2]).toEqual({ reps: 99 });
    const saved = await update.mock.results[0]?.value;
    expect(saved.values.name).toBe("a1");
  });

  test("it survives a param going missing, and can be discarded", async () => {
    const { show } = await edit();
    show({});
    await waitForSettled();
    show({ day: D2 });
    await waitFor(() => expect(rowNames()).toEqual(["b1", "b2"]));
    fireEvent.click(await screen.findByRole("button", { name: "Discard changes to a1" }));
    expect(screen.queryByRole("status")).toBeNull();
    show({ day: D1 });
    await waitFor(() => expect(rowNames()).toEqual(["a1", "a2"]));
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });

  test("a form keeps what was typed while the param is missing and after it changes", async () => {
    const s = await store();
    const ui = (values: ParamValues) => <FormRenderer {...common} view={form} dataSources={s.sources} params={values} />;
    const { rerender } = render(ui({ day: D1 }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "half typed" } });
    rerender(ui({}));
    expect(screen.queryByRole("textbox")).toBeNull();
    rerender(ui({ day: D2 }));
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("half typed");
  });
});

describe("a view without params", () => {
  test("renders the same and reads the same with or without a params prop", async () => {
    const { params: _params, filter: _filter, ...plain } = table;
    const runs: { html: string; reads: Query[] }[] = [];
    for (const values of [undefined, { day: D1 }]) {
      const s = await store();
      const { container, unmount } = render(<TableRenderer {...common} view={plain} dataSources={s.sources} {...(values ? { params: values } : {})} />);
      await waitForSettled();
      runs.push({ html: container.innerHTML.replace(/id="[^"]*"|(for|aria-[a-z]+)="[^"]*"/g, ""), reads: s.reads });
      unmount();
    }
    expect(runs[1]).toEqual(runs[0]);
    expect(runs[0]?.reads).toHaveLength(1);
  });
});
