// @vitest-environment jsdom
// RFC 0013 items 9, 10 and 13 in the renderers: values tied to the calendar roll over, an empty table says
// what the document says, and a server that cannot be reached loses nothing.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NetworkError } from "@yadad/core";
import type { BoardView, CalendarView, DashboardView, DataAdapter, EntityDocument, FormView, Query, TableView } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BoardRenderer } from "./board-renderer.js";
import { CalendarRenderer } from "./calendar-renderer.js";
import { DashboardRenderer } from "./dashboard-renderer.js";
import type { DocumentSet } from "./document-set.js";
import { FormRenderer } from "./form-renderer.js";
import { TableRenderer } from "./table-renderer.js";

const entity: EntityDocument = {
  kind: "entity", specVersion: 10, id: "task", revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "day", type: "date", label: "Day" },
    { id: "done_at", type: "datetime", label: "Done at" },
    { id: "state", type: "select", label: "State", options: { source: "static", values: ["open", "done"] } },
  ],
};
const table = (extra: Partial<TableView> = {}): TableView => ({
  kind: "table", specVersion: 10, id: "tasks", entity: "task", revision: 1, dataSource: "default",
  columns: [{ field: "title", editable: true }], sort: [{ field: "title", dir: "asc" }], ...extra,
});
const form: FormView = { kind: "form", specVersion: 10, id: "new", entity: "task", revision: 1, dataSource: "default", sections: [{ id: "main", items: [{ field: "title" }] }] };

async function store(records: readonly Record<string, string>[] = []) {
  const db = createMemoryAdapter();
  for (const values of records) await db.create("task", values, { entityRevision: 1 });
  const reads: Query[] = [];
  let down = false;
  const failing = <T,>(run: () => Promise<T>): Promise<T> => (down ? Promise.reject(new NetworkError()) : run());
  const adapter: DataAdapter = {
    find: (id, query) => {
      reads.push(query);
      return failing(() => db.find(id, query));
    },
    findOne: (id, record) => failing(() => db.findOne(id, record)),
    create: (id, values, meta) => failing(() => db.create(id, values, meta)),
    update: (id, record, patch, meta) => failing(() => db.update(id, record, patch, meta)),
    delete: (id, record, meta) => failing(() => db.delete(id, record, meta)),
    batch: (id, ops, meta) => failing(() => db.batch(id, ops, meta)),
  };
  return { db, adapter, reads, sources: new Map([["default", adapter]]), offline: (value: boolean) => (down = value) };
}

const common = { entity, registry: mockRegistry };
const rowNames = () => screen.queryAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0]?.textContent);
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
const after = async (ms: number) => {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  await settle();
};
const show = async () => {
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await settle();
};
const clockAt = (iso: string) => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(iso));
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const lastBound = (reads: readonly Query[]) => {
  const filter = reads.at(-1)?.filter;
  return filter !== undefined && "value" in filter ? filter.value : undefined;
};

describe("rollover", () => {
  const since = (unit: "day" | "week", field = "done_at") => table({ filter: { op: "gte", field, value: { startOf: unit } } });

  test("at midnight in a zone whose clocks jump over it that night", async () => {
    clockAt("2026-03-07T23:58:00-05:00");
    const { reads, sources } = await store([{ title: "a", done_at: "2026-03-07T12:00:00.000Z" }]);
    render(<TableRenderer {...common} view={since("day")} dataSources={sources} formatting={{ timeZone: "America/Havana" }} />);
    await settle();
    expect(lastBound(reads)).toBe("2026-03-07T05:00:00.000Z");
    expect(rowNames()).toEqual(["a"]);
    await after(3 * 60_000);
    expect(lastBound(reads)).toBe("2026-03-08T05:00:00.000Z"); // the day starts at 01:00 that night
    expect(rowNames()).toEqual(["No records yet."]);
  });

  test("reads again only when a value changed: a week does not at a Tuesday's midnight", async () => {
    clockAt("2026-03-31T23:59:00+02:00");
    const { reads, sources } = await store();
    render(<TableRenderer {...common} view={since("week")} dataSources={sources} formatting={{ timeZone: "Europe/Berlin" }} />);
    await settle();
    const before = reads.length;
    await after(3 * 60_000);
    await show();
    expect(reads.length).toBe(before);
    vi.setSystemTime(new Date("2026-04-05T23:59:00+02:00"));
    await after(61 * 60_000); // the clock was moved by hand: the next look is at most an hour away
    expect(reads.length).toBe(before + 1);
    expect(lastBound(reads)).toBe("2026-04-05T22:00:00.000Z");
  });

  test("a page shown again after sleeping through days resolves anew, and relative dates follow the same rule", async () => {
    clockAt("2026-05-04T12:00:00Z");
    const { reads, sources } = await store();
    render(<TableRenderer {...common} view={table({ filter: { op: "eq", field: "day", value: { daysFromToday: 0 } } })} dataSources={sources} />);
    await settle();
    const first = lastBound(reads);
    const before = reads.length;
    await show();
    expect(reads.length).toBe(before);
    vi.setSystemTime(new Date("2026-05-09T12:00:00Z"));
    await show();
    expect(reads.length).toBe(before + 1);
    expect(lastBound(reads)).not.toBe(first);
  });

  test("an open edit whose row leaves at midnight keeps what was typed", async () => {
    clockAt("2026-05-04T23:59:00Z");
    const { sources } = await store([{ title: "a", done_at: "2026-05-04T12:00:00.000Z" }]);
    render(<TableRenderer {...common} view={since("day")} dataSources={sources} formatting={{ timeZone: "UTC" }} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "typed" } });
    await after(2 * 60_000);
    expect(screen.getByText(/Unsaved changes to a are kept/)).toBeTruthy();
  });

  test("a date param's default of today moves on", async () => {
    clockAt("2026-05-04T12:00:00Z");
    const { reads, sources } = await store();
    const view = table({ params: [{ id: "day", label: "Day", type: "date", default: { daysFromToday: 0 } }], filter: { op: "eq", field: "day", value: { param: "day" } } });
    render(<TableRenderer {...common} view={view} dataSources={sources} />);
    await settle();
    const first = lastBound(reads);
    vi.setSystemTime(new Date("2026-05-06T12:00:00Z"));
    await show();
    expect(lastBound(reads)).not.toBe(first);
  });

  test("calendar, board and dashboard figures read again, and send fixed values", async () => {
    clockAt("2026-05-31T23:59:00Z");
    const filter = { op: "gte" as const, field: "day", value: { startOf: "month" as const } };
    const calendar: CalendarView = { kind: "calendar", specVersion: 10, id: "c", entity: "task", revision: 1, dataSource: "default", dateField: "day", filter };
    const board: BoardView = { kind: "board", specVersion: 10, id: "b", entity: "task", revision: 1, dataSource: "default", groupBy: [{ field: "state" }], filter };
    const dashboard: DashboardView = { kind: "dashboard", specVersion: 10, id: "d", revision: 1, tabs: [{ id: "main", title: "Main", items: [{ id: "n", x: 0, y: 0, w: 3, h: 1, widget: "count", label: "Count", view: "tasks" }] }] };
    const documents: DocumentSet = { views: new Map([["tasks", table({ filter })]]), entities: new Map([["task", entity]]) };
    const zone = { timeZone: "UTC" };
    const { reads, sources } = await store();
    render(
      <>
        <CalendarRenderer {...common} view={calendar} dataSources={sources} formatting={zone} />
        <BoardRenderer {...common} view={board} dataSources={sources} formatting={zone} />
        <DashboardRenderer dashboard={dashboard} documents={documents} registry={mockRegistry} dataSources={sources} formatting={zone} />
      </>,
    );
    await settle();
    expect(JSON.stringify(reads)).toContain("2026-05-01");
    reads.length = 0;
    await after(2 * 60_000);
    expect(reads.length).toBe(3);
    expect(JSON.stringify(reads)).toContain("2026-06-01");
    expect(JSON.stringify(reads)).not.toContain("startOf");
  });

  test("a form's rules follow the day in the viewer's zone", async () => {
    clockAt("2026-05-04T23:59:00Z");
    const dated: FormView = { ...form, sections: [{ id: "main", items: [{ field: "day" }, { field: "title", visibleWhen: { op: "gte", field: "day", value: { startOf: "day" } } }] }] };
    const { sources } = await store();
    render(<FormRenderer {...common} view={dated} dataSources={sources} formatting={{ timeZone: "UTC" }} />);
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-05-04" } });
    expect(screen.queryByLabelText("Title")).not.toBeNull();
    await after(2 * 60_000);
    expect(screen.queryByLabelText("Title")).toBeNull();
  });
});

describe("emptyText", () => {
  const words = "Nothing logged on this day.";
  const view = table({ emptyText: words, quickFilters: [{ field: "state" }], filter: { op: "eq", field: "title", value: "x" } });

  test("is what an empty table says for its own filter, not for the viewer's", async () => {
    const { sources } = await store([{ title: "a" }]);
    render(<TableRenderer {...common} view={view} dataSources={sources} />);
    expect(screen.queryByText(words)).toBeNull(); // still loading
    await settle();
    expect(screen.getByText(words)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "done" } });
    expect(screen.queryByText(words)).toBeNull();
    await settle();
    expect(screen.getByText("No records match the filters.")).toBeTruthy();
    // Cleared: until the answer is back it must not claim the table is empty.
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "" } });
    expect(screen.queryByText(words)).toBeNull();
    expect(screen.getByText("Loading…")).toBeTruthy();
    await settle();
    expect(screen.getByText(words)).toBeTruthy();
  });

  test("not for a failed read or a missing param", async () => {
    const down = await store();
    down.offline(true);
    render(<TableRenderer {...common} view={view} dataSources={down.sources} />);
    await settle();
    expect(screen.queryByText(words)).toBeNull();
    expect(screen.getByText("No records to show.")).toBeTruthy();
    cleanup();
    const needs = table({ emptyText: words, params: [{ id: "day", label: "Day", type: "date" }], filter: { op: "eq", field: "day", value: { param: "day" } } });
    render(<TableRenderer {...common} view={needs} dataSources={down.sources} />);
    expect(screen.queryByText(words)).toBeNull();
    expect(screen.getByText("Day: nothing chosen yet.")).toBeTruthy();
  });

  test("a table without it says what it always did", async () => {
    const { sources } = await store();
    render(<TableRenderer {...common} view={table()} dataSources={sources} />);
    await settle();
    expect(screen.getByText("No records yet.")).toBeTruthy();
  });
});

describe("the server cannot be reached", () => {
  const message = "Can't reach the server. Check your connection and try again.";
  const unsure = "It may have been saved all the same, so check before you try again.";

  test("a table read says so and reads again when asked", async () => {
    const net = await store([{ title: "a" }]);
    net.offline(true);
    render(<TableRenderer {...common} view={table()} dataSources={net.sources} />);
    await settle();
    expect(screen.getByText(new RegExp(message.replace(".", "\\.")))).toBeTruthy();
    net.offline(false);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await settle();
    expect(rowNames()).toEqual(["a"]);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  test("a dashboard figure does too", async () => {
    const dashboard: DashboardView = { kind: "dashboard", specVersion: 10, id: "d", revision: 1, tabs: [{ id: "main", title: "Main", items: [{ id: "n", x: 0, y: 0, w: 3, h: 1, widget: "count", label: "Count", view: "tasks" }] }] };
    const documents: DocumentSet = { views: new Map([["tasks", table()]]), entities: new Map([["task", entity]]) };
    const net = await store([{ title: "a" }]);
    net.offline(true);
    render(<DashboardRenderer dashboard={dashboard} documents={documents} registry={mockRegistry} dataSources={net.sources} />);
    await settle();
    net.offline(false);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await settle();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.queryByText(/reach the server/)).toBeNull();
  });

  test("a new record keeps what was typed, does not claim to have failed, and saves on the next try", async () => {
    const net = await store();
    render(<FormRenderer {...common} view={form} dataSources={net.sources} />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "typed" } });
    net.offline(true);
    fireEvent.click(screen.getByRole("button", { name: /Save/ }));
    await settle();
    expect(document.body.textContent).toContain(message);
    expect(document.body.textContent).toContain(unsure);
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("typed");
    net.offline(false);
    fireEvent.click(screen.getByRole("button", { name: /Save/ }));
    await settle();
    expect((await net.db.find("task", { sort: [], page: { offset: 0, limit: 5 } })).items.map((r) => r.values["title"])).toEqual(["typed"]);
  });

  test("an inline edit stays open with what was typed", async () => {
    const net = await store([{ title: "a" }]);
    render(<TableRenderer {...common} view={table()} dataSources={net.sources} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "typed" } });
    net.offline(true);
    fireEvent.click(screen.getByRole("button", { name: /Save/ }));
    await settle();
    expect(document.body.textContent).toContain(unsure);
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("typed");
  });

  test("a read the view has moved on from shows nothing when it fails", async () => {
    const net = await store([{ title: "a", day: "2026-05-04" }]);
    let fail: (error: Error) => void = () => undefined;
    let held = true;
    const adapter: DataAdapter = { ...net.adapter, find: (id, query) => (held ? new Promise((_resolve, reject) => (fail = reject)) : net.db.find(id, query)) };
    const view = table({ params: [{ id: "day", label: "Day", type: "date" }], filter: { op: "eq", field: "day", value: { param: "day" } } });
    const at = (day: string) => <TableRenderer {...common} view={view} dataSources={new Map([["default", adapter]])} params={{ day }} />;
    const shown = render(at("2026-05-03"));
    held = false;
    shown.rerender(at("2026-05-04"));
    await settle();
    await act(async () => fail(Object.assign(new Error("aborted"), { name: "AbortError" })));
    expect(rowNames()).toEqual(["a"]);
    expect(screen.queryByText(/aborted/)).toBeNull();
  });
});

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("writes from a board and a checklist with no answer", () => {
  const unsureToo = "It may have been saved all the same, so check before you try again.";

  test("a record action says it may have been done, and keeps what was typed", async () => {
    const acting: EntityDocument = { ...entity, actions: [{ id: "move", label: "Move to…", input: [{ id: "until", type: "text", label: "Until", required: true }] }] };
    const net = await store([{ title: "a" }]);
    const adapter: DataAdapter = { ...net.adapter, act: () => Promise.reject(new NetworkError()) };
    render(<TableRenderer {...common} entity={acting} view={table({ recordActions: ["move"] })} dataSources={new Map([["default", adapter]])} />);
    await settle();
    fireEvent.click(document.querySelector("[data-testid='action-move']")!);
    const input = () => document.querySelector<HTMLInputElement>("[data-testid='input-until']")!;
    fireEvent.change(input(), { target: { value: "typed" } });
    fireEvent.click([...document.querySelectorAll("[data-testid='dialog'] button")].at(-1)!);
    await settle();
    expect(document.body.textContent).toContain(unsureToo);
    expect(input().value).toBe("typed");
  });
});
