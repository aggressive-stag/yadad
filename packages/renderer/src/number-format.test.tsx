// @vitest-environment jsdom
// RFC 0013 item 7: how a number is written, on screen and in entry.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { BoardView, CalendarView, DashboardView, DataAdapter, EntityDocument, Field, FormView, Registry, RecordValues, SeriesWidgetProps, TableView } from "@yadad/core";
import { createDraftStore, createMemoryAdapter } from "@yadad/runtime";
import type { DraftStorage } from "@yadad/runtime";
import { mockRegistry, waitForRows } from "@yadad/testing";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { BoardRenderer } from "./board-renderer.js";
import { CalendarRenderer } from "./calendar-renderer.js";
import { DashboardRenderer } from "./dashboard-renderer.js";
import { FormRenderer } from "./form-renderer.js";
import { TableRenderer } from "./table-renderer.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "set",
  revision: 1,
  fields: [
    { id: "name", type: "text", label: "Name" },
    { id: "time", type: "number", label: "Time", min: 0, step: 1, format: { duration: "seconds" } },
    { id: "weight", type: "number", label: "Weight", format: { decimals: 1 } },
    { id: "day", type: "date", label: "Day" },
    { id: "kind", type: "select", label: "Kind", options: { source: "static", values: ["a", "b"] } },
  ],
  actions: [{ id: "log", label: "Log", input: [{ id: "extra", type: "number", label: "Extra", min: 0, step: 1, format: { duration: "seconds" } }] }],
};
const form: FormView = {
  kind: "form",
  specVersion: 10,
  id: "set_form",
  entity: "set",
  revision: 1,
  dataSource: "default",
  sections: [{ id: "main", items: [{ field: "name" }, { field: "time" }, { field: "weight" }] }],
};
const table: TableView = {
  kind: "table",
  specVersion: 10,
  id: "sets",
  entity: "set",
  revision: 1,
  dataSource: "default",
  columns: [{ field: "name" }, { field: "time", editable: true }, { field: "weight", editable: true }],
  quickFilters: [{ field: "time" }],
};

const memoryStorage = (): DraftStorage & { readonly data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};

async function seeded(values: RecordValues = { name: "squat", time: 3725, weight: 150, day: "2026-10-19", kind: "a" }) {
  const adapter = createMemoryAdapter();
  await adapter.create("set", values, { entityRevision: 1 });
  const create = vi.spyOn(adapter, "create");
  const update = vi.spyOn(adapter, "update");
  const dataSources = new Map<string, DataAdapter>([["default", adapter]]);
  return { adapter, dataSources, create, update };
}
const stored = async (adapter: DataAdapter) => (await adapter.find("set", { sort: [], page: { offset: 0, limit: 10 } })).items[0]!;

const input = (label: string): HTMLInputElement => screen.getByLabelText(label, { exact: false, selector: "input" });
const type = (label: string, text: string) => fireEvent.change(input(label), { target: { value: text } });
const leave = (label: string) => fireEvent.blur(input(label));
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
const TIME_ERROR = '"Time": Write minutes and seconds, like 1:30.';

describe("a form", () => {
  test("types a duration and a weight and stores numbers", async () => {
    const { dataSources, create, adapter } = await seeded();
    void adapter;
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} formatting={{ locale: "en-US" }} />);
    expect(input("Time").type).toBe("text");
    type("Time", "1");
    expect(screen.queryByText(TIME_ERROR)).toBeNull();
    type("Time", "1:3");
    expect(screen.queryByText(TIME_ERROR)).toBeNull();
    type("Time", "1:30");
    type("Weight", "1");
    expect(input("Weight").value).toBe("1"); // not rewritten while typing
    type("Weight", "102.5");
    leave("Weight");
    expect(input("Weight").value).toBe("102.5");
    save();
    await waitFor(() => expect(create).toHaveBeenCalledWith("set", { time: 90, weight: 102.5 }, expect.anything()));
  });

  test("pads to the format's decimals on leaving, in the locale", async () => {
    const { dataSources, create } = await seeded();
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} formatting={{ locale: "de-DE" }} />);
    type("Weight", "1.500");
    leave("Weight");
    expect(input("Weight").value).toBe("1500,0"); // no grouping in the box
    type("Weight", "102,5");
    save();
    await waitFor(() => expect(create).toHaveBeenCalledWith("set", { weight: 102.5 }, expect.anything()));
  });

  test("keeps refused text with its error, never saves it, and never saves it as empty", async () => {
    const { dataSources, create } = await seeded();
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} formatting={{ locale: "en-US" }} />);
    type("Name", "row");
    type("Time", "1:99");
    expect(screen.getByText(TIME_ERROR)).toBeTruthy(); // wrong, not half-typed: said at once
    expect(input("Time").getAttribute("aria-invalid")).toBe("true");
    type("Time", "90");
    expect(screen.queryByText(TIME_ERROR)).toBeNull();
    leave("Time");
    expect(screen.getByText(TIME_ERROR)).toBeTruthy();
    expect(input("Time").value).toBe("90");
    save();
    await waitFor(() => expect(screen.getAllByText(TIME_ERROR)).toHaveLength(1));
    expect(create).not.toHaveBeenCalled();
    type("Time", "1:30");
    expect(screen.queryByText(TIME_ERROR)).toBeNull();
  });

  test("says nothing while focus moves to a button, which a new message would move", async () => {
    const { dataSources } = await seeded();
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} />);
    type("Time", "90");
    fireEvent.blur(input("Time"), { relatedTarget: screen.getByRole("button", { name: "Save" }) });
    expect(screen.queryByText(TIME_ERROR)).toBeNull();
    save();
    await waitFor(() => expect(screen.getByText(TIME_ERROR)).toBeTruthy());
  });

  test("says so on Save when the box still holds half-typed text", async () => {
    const { dataSources, create } = await seeded();
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} />);
    type("Time", "1:");
    save();
    await waitFor(() => expect(screen.getByText(TIME_ERROR)).toBeTruthy());
    expect(input("Time").value).toBe("1:");
    expect(create).not.toHaveBeenCalled();
  });

  test("edits a record: the stored value in full, nothing sent when typed back, text never clears it", async () => {
    const { dataSources, update, adapter } = await seeded({ name: "squat", time: 3725, weight: 1.005 });
    const record = await stored(adapter);
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} record={record} formatting={{ locale: "en-US" }} />);
    expect(input("Time").value).toBe("1:02:05");
    expect(input("Weight").value).toBe("1.005");
    type("Time", "1:0");
    leave("Time");
    save();
    await waitFor(() => expect(screen.getByText(TIME_ERROR)).toBeTruthy());
    expect(update).not.toHaveBeenCalled();
    type("Time", "62:05"); // the same number, written another way
    type("Weight", "1.0050");
    save();
    await waitFor(() => expect(screen.queryByText(TIME_ERROR)).toBeNull());
    expect(update).not.toHaveBeenCalled();
    await waitFor(() => expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false));
    leave("Time");
    expect(input("Time").value).toBe("1:02:05");
    type("Time", "");
    save();
    await waitFor(() => expect(update).toHaveBeenCalledWith("set", record.id, { time: null }, expect.anything()));
  });

  test("keeps refused text in the draft", async () => {
    const { dataSources, create } = await seeded();
    const storage = memoryStorage();
    const drafts = { store: createDraftStore(storage, { scope: "u" }), debounceMs: 0 };
    const first = render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} drafts={drafts} />);
    type("Time", "1:5");
    await waitFor(() => expect([...storage.data.values()].join()).toContain('"time":"1:5"'));
    first.unmount();
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} drafts={drafts} />);
    expect(input("Time").value).toBe("1:5");
    expect(screen.getByText(TIME_ERROR)).toBeTruthy();
    save();
    await waitFor(() => expect(create).not.toHaveBeenCalled());
    // Erased, it is nothing typed: the draft goes.
    type("Time", "");
    await waitFor(() => expect(storage.data.size).toBe(0));
  });

  test("refuses in the rows of a batch", async () => {
    const { dataSources } = await seeded();
    render(<FormRenderer entity={entity} view={{ ...form, repeat: "batch" }} registry={mockRegistry} dataSources={dataSources} />);
    type("Time", "90");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(screen.getByText(TIME_ERROR)).toBeTruthy());
    expect(input("Time").value).toBe("90");
  });

  test("a component that ignores text keeps a number input", async () => {
    const { dataSources, create } = await seeded();
    const plain: Registry<ReactNode> = {
      ...mockRegistry,
      fields: {
        ...mockRegistry.fields,
        number: {
          type: "number",
          Input: ({ inputId, value, onChange }) => <input id={inputId} type="number" value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))} />,
          Display: ({ value }) => <span>{value}</span>,
        },
      },
    };
    render(<FormRenderer entity={entity} view={form} registry={plain} dataSources={dataSources} />);
    type("Time", "90");
    leave("Time");
    save();
    await waitFor(() => expect(create).toHaveBeenCalledWith("set", { time: 90 }, expect.anything()));
  });
});

describe("a table", () => {
  const show = async (locale = "en-US") => {
    const seed = await seeded();
    render(<TableRenderer entity={entity} view={table} registry={mockRegistry} dataSources={seed.dataSources} formatting={{ locale }} />);
    await waitForRows();
    return seed;
  };

  test("writes its cells and edits them", async () => {
    const { update } = await show("de-DE");
    expect(screen.getByText("1:02:05")).toBeTruthy();
    expect(screen.getByText("150,0")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const cell = () => screen.getByRole("textbox", { name: "Time" }) as HTMLInputElement;
    expect(cell().value).toBe("1:02:05");
    fireEvent.change(cell(), { target: { value: "1:99" } });
    expect(screen.getByText(TIME_ERROR)).toBeTruthy();
    save();
    await waitFor(() => expect(cell().getAttribute("aria-invalid")).toBe("true"));
    expect(cell().value).toBe("1:99");
    expect(update).not.toHaveBeenCalled();
    fireEvent.change(cell(), { target: { value: "2:00" } });
    save();
    await waitFor(() => expect(update).toHaveBeenCalledWith("set", expect.anything(), { time: 120 }, expect.anything()));
  });

  test("filters by a typed range", async () => {
    await show();
    type("Time from", "1:00:00");
    await waitFor(() => expect(screen.getByText("squat")).toBeTruthy());
    type("Time from", "2:00:00");
    await waitFor(() => expect(screen.queryByText("squat")).toBeNull());
    type("Time from", "2");
    leave("Time from");
    expect(screen.getByText('"Time from": Write minutes and seconds, like 1:30.')).toBeTruthy();
    expect(input("Time from").value).toBe("2");
  });

  test("reads an action's input, and refuses it in the dialog", async () => {
    const { dataSources, adapter } = await seeded();
    const act = vi.fn(async () => stored(adapter));
    dataSources.set("default", Object.assign(Object.create(adapter) as DataAdapter, { act }));
    render(<TableRenderer entity={entity} view={{ ...table, recordActions: ["log"] }} registry={mockRegistry} dataSources={dataSources} />);
    await waitForRows();
    fireEvent.click(screen.getByRole("button", { name: "Log" }));
    const confirm = () => fireEvent.click(screen.getAllByRole("button", { name: "Log" }).at(-1)!);
    type("Extra", "30");
    confirm();
    expect(screen.getByText('"Extra": Write minutes and seconds, like 1:30.')).toBeTruthy();
    expect(act).not.toHaveBeenCalled();
    type("Extra", "0:30");
    confirm();
    await waitFor(() => expect(act).toHaveBeenCalledWith("set", expect.anything(), "log", expect.objectContaining({ input: { extra: 30 } })));
  });
});

describe("other views", () => {
  const calendar: CalendarView = { kind: "calendar", specVersion: 10, id: "cal", entity: "set", revision: 1, dataSource: "default", dateField: "day", titleField: "name", detailFields: ["time", "weight"], modes: ["month"] };
  const board: BoardView = { kind: "board", specVersion: 10, id: "board", entity: "set", revision: 1, dataSource: "default", titleField: "name", cardFields: ["time", "weight"], groupBy: [{ field: "kind" }] };

  test("names calendar entries and board cards with written numbers", async () => {
    const { dataSources } = await seeded();
    const now = new Date("2026-10-19T12:00:00Z");
    const first = render(<CalendarRenderer entity={entity} view={calendar} registry={mockRegistry} dataSources={dataSources} now={now} formatting={{ locale: "de-DE" }} />);
    await waitFor(() => expect(first.container.innerHTML).toContain("Time: 1:02:05"));
    expect(first.container.innerHTML).toContain("Weight: 150,0");
    first.unmount();
    const second = render(<BoardRenderer entity={entity} view={board} registry={mockRegistry} dataSources={dataSources} formatting={{ locale: "de-DE" }} />);
    await waitFor(() => expect(second.container.innerHTML).toContain("Weight: 150,0"));
  });

  test("writes figures and series of min, max, sum and avg, and gives the chart a tick writer", async () => {
    const { dataSources, adapter } = await seeded();
    await adapter.create("set", { time: 90, weight: 2 }, { entityRevision: 1 });
    const series: SeriesWidgetProps[] = [];
    const registry: Registry<ReactNode> = { ...mockRegistry, widgets: { ...mockRegistry.widgets, series: (props) => (series.push(props), <div />) } };
    const dashboard: DashboardView = {
      kind: "dashboard",
      specVersion: 10,
      id: "dash",
      revision: 1,
      tabs: [{
        id: "t",
        title: "T",
        items: [
          { id: "n", widget: "count", view: "sets", label: "Sets", x: 0, y: 0, w: 1, h: 1 },
          { id: "avg", widget: "stat", view: "sets", label: "Average", measure: { op: "avg", field: "time" }, x: 1, y: 0, w: 1, h: 1 },
          { id: "best", widget: "stat", view: "sets", label: "Best", measure: { op: "max", field: "weight" }, x: 2, y: 0, w: 1, h: 1 },
          { id: "s", widget: "series", view: "sets", label: "By time", measure: { op: "sum", field: "weight" }, groupBy: { field: "time" }, display: "bar", x: 0, y: 1, w: 3, h: 1 },
        ],
      }],
    };
    const documents = { entities: new Map([["set", entity]]), views: new Map([["sets", table]]) };
    render(<DashboardRenderer dashboard={dashboard} documents={documents} registry={registry} dataSources={dataSources} formatting={{ locale: "de-DE" }} />);
    await screen.findByText("31:48"); // (3725 + 90) / 2 to the nearest second
    expect(screen.getByText("150,0")).toBeTruthy();
    await waitFor(() => expect(series.at(-1)?.groups.length).toBe(2));
    const last = series.at(-1)!;
    expect(last.groups.map((g) => [g.label, g.text])).toEqual([["1:02:05", "150,0"], ["01:30", "2,0"]]);
    expect(last.formatValue?.(1500)).toBe("1.500,0");
  });
});
