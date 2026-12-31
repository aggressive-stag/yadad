// @vitest-environment jsdom
// RFC 0013 item 18 (card 110t): a calendar's chosen day and the phone month grid.
// The must-fail proof for the card runs these files on the code before the change.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CalendarProps, CalendarView, DataAdapter, EntityDocument, ParamValues, Query, Registry, TableView } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry, waitForRows } from "@yadad/testing";
import type { ReactNode } from "react";
import { useState } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { CalendarRenderer } from "./calendar-renderer.js";
import type { DocumentSet } from "./document-set.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const NOW = new Date(2026, 9, 15, 10, 0, 0); // Thursday 15 October 2026, local

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 3,
  id: "task",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "due", type: "date", label: "Due" },
    { id: "list", type: "select", label: "List", options: { source: "static", values: ["Home", "Work"] } },
    { id: "assignee", type: "text", label: "Assignee" },
  ],
};

const base = { kind: "calendar", specVersion: 3, entity: "task", revision: 1, dataSource: "default", dateField: "due" } as const;
const calendar: CalendarView = { ...base, id: "tasks_calendar", title: "Tasks" };
const dayParam = { id: "day", label: "Day", type: "date" as const, optional: true };
const chosenCalendar: CalendarView = { ...calendar, params: [dayParam], chosen: { param: "day" } };

const history: TableView = { kind: "table", specVersion: 3, id: "task_history", title: "Task history", entity: "task", revision: 1, dataSource: "default", columns: [{ field: "title" }, { field: "due" }], quickFilters: [{ field: "list" }, { field: "assignee" }] };
const documents: DocumentSet = { entities: new Map([[entity.id, entity]]), views: new Map<string, CalendarView | TableView>([[calendar.id, calendar], [history.id, history]]) };

async function seed(extra: readonly Record<string, string>[] = []) {
  const db = createMemoryAdapter();
  for (const values of [
    { title: "Pay rent", due: "2026-10-15", list: "Home", assignee: "Ada" },
    { title: "Call Ada", due: "2026-10-15", list: "Work" },
    { title: "Book flights", due: "2026-10-20", list: "Home" },
    { title: "Prepare slides", due: "2026-09-30", list: "Work" },
    ...extra,
  ]) {
    await db.create("task", values, { entityRevision: 1 });
  }
  return db;
}

interface Options {
  readonly view?: CalendarView;
  readonly adapter?: DataAdapter;
  readonly registry?: Registry<ReactNode>;
  readonly params?: ParamValues;
  readonly onChosen?: (day: string) => void;
  readonly now?: Date | undefined;
}

async function open(options: Options = {}) {
  const adapter = options.adapter ?? (await seed());
  render(
    <CalendarRenderer
      entity={entity}
      view={options.view ?? calendar}
      registry={options.registry ?? mockRegistry}
      dataSources={new Map([["default", adapter]])}
      documents={documents}
      {...(options.params ? { params: options.params } : {})}
      {...(options.onChosen ? { onChosen: options.onChosen } : {})}
      {...("now" in options ? (options.now === undefined ? {} : { now: options.now }) : { now: NOW })}
    />,
  );
  await waitForRows(document.body);
  return adapter;
}

const cell = (date: string): HTMLElement => document.querySelector<HTMLElement>(`[data-date="${date}"]`)!;

describe("a chosen day (RFC 0013 item 18)", () => {
  test("the day the param holds is marked, and only that day", async () => {
    await open({ view: chosenCalendar, params: { day: "2026-10-15" }, onChosen: () => undefined });
    expect(cell("2026-10-15").getAttribute("data-chosen")).toBe("true");
    expect(cell("2026-10-15").getAttribute("aria-selected")).toBe("true");
    expect(cell("2026-10-20").hasAttribute("data-chosen")).toBe(false);
    expect(cell("2026-10-22").hasAttribute("data-chosen")).toBe(false);
  });

  test("an unset param marks no day", async () => {
    await open({ view: chosenCalendar, onChosen: () => undefined });
    expect(document.querySelector("[data-chosen='true']")).toBeNull();
  });

  test("a press on an empty day reports it to the host", async () => {
    const chosen: string[] = [];
    await open({ view: chosenCalendar, params: { day: "2026-10-15" }, onChosen: (day) => chosen.push(day) });
    fireEvent.click(cell("2026-10-22")); // a day with no entries
    expect(chosen).toEqual(["2026-10-22"]);
  });

  test("a press on a day with entries reports it too", async () => {
    const chosen: string[] = [];
    await open({ view: chosenCalendar, params: { day: "2026-10-15" }, onChosen: (day) => chosen.push(day) });
    fireEvent.click(cell("2026-10-20"));
    expect(chosen).toEqual(["2026-10-20"]);
  });

  test("a press on an entry is not a press on the day", async () => {
    const chosen: string[] = [];
    const withAction: CalendarView = { ...chosenCalendar, rowAction: { open: "task_history", bind: [{ field: "title", to: "title" }] } };
    await open({ view: withAction, params: { day: "2026-10-15" }, onChosen: (day) => chosen.push(day) });
    fireEvent.click(screen.getByRole("button", { name: /Pay rent/ }));
    expect(chosen).toEqual([]); // the entry's own control won; the day was not chosen
    await waitFor(() => expect(screen.getByRole("heading", { name: /Task history/ })).toBeTruthy());
  });

  test("keyboard only: moving between days and choosing one", async () => {
    const chosen: string[] = [];
    await open({ view: chosenCalendar, params: { day: "2026-10-15" }, onChosen: (day) => chosen.push(day) });
    const empty = cell("2026-10-22");
    empty.focus();
    expect(document.activeElement).toBe(empty);
    fireEvent.keyDown(empty, { key: "Enter" });
    fireEvent.keyDown(cell("2026-10-20"), { key: " " });
    expect(chosen).toEqual(["2026-10-22", "2026-10-20"]);
  });

  test("the host loop: a press moves the mark when the host writes the param", async () => {
    function Host() {
      const [day, setDay] = useState<string | undefined>("2026-10-15");
      return <CalendarRenderer entity={entity} view={chosenCalendar} registry={mockRegistry} dataSources={sources} documents={documents} params={{ day }} onChosen={setDay} now={NOW} />;
    }
    const adapter = await seed();
    const sources = new Map([["default", adapter]]);
    render(<Host />);
    await waitForRows(document.body);
    expect(cell("2026-10-15").getAttribute("data-chosen")).toBe("true");
    fireEvent.click(cell("2026-10-22"));
    await waitFor(() => expect(cell("2026-10-22").getAttribute("data-chosen")).toBe("true"));
    expect(cell("2026-10-15").hasAttribute("data-chosen")).toBe(false);
  });

  test("a calendar without chosen marks nothing and offers no press, even with onChosen", async () => {
    const chosen: string[] = [];
    await open({ view: calendar, params: { day: "2026-10-15" }, onChosen: (day) => chosen.push(day) });
    expect(document.querySelector("[data-chosen='true']")).toBeNull();
    fireEvent.click(cell("2026-10-22"));
    expect(chosen).toEqual([]);
  });

  test("a day chosen outside the visible grid marks no day and draws the same", async () => {
    // The October grid runs 27 Sep – 7 Nov, so a December day is in no cell.
    await open({ view: chosenCalendar, params: { day: "2026-12-05" }, onChosen: () => undefined });
    expect(screen.getByRole("heading", { name: "October 2026" })).toBeTruthy();
    expect(document.querySelector("[data-chosen='true']")).toBeNull(); // the mark is outside the grid
    expect(screen.getAllByRole("gridcell")).toHaveLength(42);
  });

  test("the day's name says whether it has entries, whether it is today and whether it is chosen", async () => {
    await open({ view: chosenCalendar, params: { day: "2026-10-15" }, onChosen: () => undefined });
    // Pasted from the test, as the card asks: today, chosen, and the entry count.
    expect(screen.getByRole("gridcell", { name: "Thursday 15 October 2026, 2 entries, today, chosen" })).toBeTruthy();
    expect(screen.getByRole("gridcell", { name: "Tuesday 20 October 2026, 1 entry" })).toBeTruthy();
    expect(screen.getByRole("gridcell", { name: "Thursday 22 October 2026, no entries" })).toBeTruthy();
  });

  test("a calendar without chosen names its days exactly as before", async () => {
    await open({ view: calendar });
    expect(screen.getByRole("gridcell", { name: "Thursday 15 October 2026" })).toBeTruthy();
    expect(screen.getByRole("gridcell", { name: "Thursday 22 October 2026" })).toBeTruthy();
  });
});

describe("the phone month grid (RFC 0013 item 18)", () => {
  test("phoneLayout reaches the component; absent means the key is not forwarded", async () => {
    const captured: { props?: CalendarProps<ReactNode> } = {};
    const RecordingCalendar = (props: CalendarProps<ReactNode>): ReactNode => {
      captured.props = props;
      const Calendar = mockRegistry.layout.Calendar!;
      return <Calendar {...props} />;
    };
    const registry = { ...mockRegistry, layout: { ...mockRegistry.layout, Calendar: RecordingCalendar } };
    await open({ view: { ...chosenCalendar, phoneLayout: "grid" }, registry });
    expect(captured.props?.phoneLayout).toBe("grid");
    expect(screen.getByTestId("calendar").getAttribute("data-phone-layout")).toBe("grid");
    cleanup();
    await open({ view: chosenCalendar, registry });
    expect("phoneLayout" in (captured.props ?? {})).toBe(false);
    expect(screen.getByTestId("calendar").hasAttribute("data-phone-layout")).toBe(false);
  });

  test("a calendar without the key draws the phone list as before", async () => {
    await open({ view: calendar });
    expect(screen.getByTestId("calendar").hasAttribute("data-phone-layout")).toBe(false);
  });
});

describe("midnight (RFC 0013 item 18, from the first app's feedback)", () => {
  const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
  const after = async (ms: number) => {
    await act(() => vi.advanceTimersByTimeAsync(ms));
    await settle();
  };
  const clockAt = (when: Date) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(when);
  };

  test("today moves at midnight in a calendar with no relative date, and reads nothing again", async () => {
    clockAt(new Date(2026, 9, 15, 23, 59, 0)); // local 23:59, one minute before midnight
    const reads: Query[] = [];
    const db = await seed();
    const adapter: DataAdapter = { ...db, find: (name, query) => (reads.push(query), db.find(name, query)) };
    render(<CalendarRenderer entity={entity} view={calendar} registry={mockRegistry} dataSources={new Map([["default", adapter]])} documents={documents} />);
    await settle();
    expect(cell("2026-10-15").getAttribute("aria-current")).toBe("date");
    const before = reads.length;
    await after(2 * 60_000); // past local midnight
    expect(cell("2026-10-16").getAttribute("aria-current")).toBe("date");
    expect(cell("2026-10-15").hasAttribute("aria-current")).toBe(false);
    expect(reads.length).toBe(before); // no relative date: nothing to read again
  });

  test("a day chosen just before midnight keeps its mark on the day it was chosen", async () => {
    clockAt(new Date(2026, 9, 15, 23, 59, 0));
    render(<CalendarRenderer entity={entity} view={chosenCalendar} registry={mockRegistry} dataSources={new Map([["default", await seed()]])} documents={documents} params={{ day: "2026-10-15" }} onChosen={() => undefined} />);
    await settle();
    expect(cell("2026-10-15").getAttribute("data-chosen")).toBe("true");
    expect(cell("2026-10-15").getAttribute("aria-current")).toBe("date");
    await after(2 * 60_000); // past local midnight
    expect(cell("2026-10-15").getAttribute("data-chosen")).toBe("true"); // the param holds an absolute day
    expect(cell("2026-10-15").hasAttribute("aria-current")).toBe(false);
    expect(cell("2026-10-16").getAttribute("aria-current")).toBe("date"); // today moved on
  });
});