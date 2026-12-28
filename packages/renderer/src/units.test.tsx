// @vitest-environment jsdom
// RFC 0013 item 8: a unit that depends on the viewer or the record.
// Axes: source (plain, record field, viewer fact); what is known (one unit, empty field, mixed, fact not
// given, partial); where (cell, row edit, form, batch row, action input, filter, stat, series, card, entry);
// what changes it (the unit select, the fact, a reread, a draft).
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { BoardView, CalendarView, DashboardView, DataAdapter, EntityDocument, FormView, Measure, RecordValues, ResolvedViewer, TableView, ViewerDocument } from "@yadad/core";
import { createDraftStore, createMemoryAdapter, resolveViewer } from "@yadad/runtime";
import type { DraftStorage } from "@yadad/runtime";
import { mockRegistry, waitForRows } from "@yadad/testing";
import { afterEach, describe, expect, test, vi } from "vitest";
import { BoardRenderer } from "./board-renderer.js";
import { CalendarRenderer } from "./calendar-renderer.js";
import { DashboardRenderer } from "./dashboard-renderer.js";
import { FormRenderer } from "./form-renderer.js";
import { TableRenderer } from "./table-renderer.js";

afterEach(cleanup);

const viewerDocument: ViewerDocument = { kind: "viewer", specVersion: 10, id: "viewer", revision: 1, facts: [{ id: "volume_unit", label: "Volume unit", type: "select", default: "l", options: { source: "static", values: ["l", { value: "gal", label: "gallons" }] } }] };
const litres: ResolvedViewer = resolveViewer(viewerDocument, [{ fact: "volume_unit", value: "l" }]).viewer;
const gallons = resolveViewer(viewerDocument, [{ fact: "volume_unit", value: "gal" }]).viewer;
const assumed = resolveViewer(viewerDocument).viewer;

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "lift",
  revision: 1,
  fields: [
    { id: "name", type: "text", label: "Name" },
    { id: "unit", type: "select", label: "Unit", options: { source: "static", values: ["kg", "lb"] } },
    { id: "weight", type: "number", label: "Weight", unitFrom: { field: "unit" } },
    { id: "volume", type: "number", label: "Volume", unitFrom: { fact: "volume_unit" } },
    { id: "day", type: "date", label: "Day" },
    { id: "kind", type: "select", label: "Kind", options: { source: "static", values: ["a", "b"] } },
  ],
};
const base = { specVersion: 10, entity: "lift", revision: 1, dataSource: "default" } as const;
const form: FormView = { ...base, kind: "form", id: "lift_form", sections: [{ id: "main", items: [{ field: "name" }, { field: "unit" }, { field: "weight" }, { field: "volume" }] }] };
const noUnitForm: FormView = { ...form, id: "bare_form", sections: [{ id: "main", items: [{ field: "name" }, { field: "weight" }] }] };
const table: TableView = { ...base, kind: "table", id: "lifts", columns: [{ field: "name" }, { field: "weight", editable: true }, { field: "volume" }], sort: [{ field: "name", dir: "asc" }], quickFilters: [{ field: "weight" }, { field: "volume" }] };

const memoryStorage = (): DraftStorage => {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};

async function seeded(...rows: RecordValues[]) {
  const adapter = createMemoryAdapter();
  for (const values of rows) await adapter.create("lift", values, { entityRevision: 1 });
  const create = vi.spyOn(adapter, "create");
  const update = vi.spyOn(adapter, "update");
  return { adapter, create, update, dataSources: new Map<string, DataAdapter>([["default", adapter]]) };
}
const records = async (adapter: DataAdapter) => (await adapter.find("lift", { sort: [{ field: "name", dir: "asc" }], page: { offset: 0, limit: 10 } })).items;

const input = (label: string): HTMLInputElement => screen.getByLabelText(label, { exact: false, selector: "input" });
const unitOf = (label: string) => input(label).getAttribute("data-unit");
const type = (label: string, text: string) => fireEvent.change(input(label), { target: { value: text } });
const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label, { selector: "select" }), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
const cellUnits = (id: string) => screen.getAllByTestId(`display-${id}`).map((e) => e.getAttribute("data-unit"));

const row = (name: string, weight: number, unit: string | null, volume = 1): RecordValues => ({ name, weight, unit, volume, day: "2026-10-19", kind: "a" });

describe("a table", () => {
  test("shows each row's unit, and none where it is not known", async () => {
    const { dataSources } = await seeded(row("a", 100, "kg"), row("b", 220, "lb"), row("c", 5, null));
    render(<TableRenderer entity={entity} view={table} registry={mockRegistry} dataSources={dataSources} viewer={gallons} />);
    await waitForRows(document.body, { count: 3 });
    expect(cellUnits("weight")).toEqual(["kg", "lb", null]);
    expect(cellUnits("volume")).toEqual(["gallons", "gallons", "gallons"]);
    // A filter compares rows of every unit: it names none. A fact's holds for all.
    expect(document.querySelector('[data-yadad-filter-field="weight"] input')!.getAttribute("data-unit")).toBeNull();
    expect(document.querySelector('[data-yadad-filter-field="volume"] input')!.getAttribute("data-unit")).toBe("gallons");
  });

  test("reads again when the fact changes, and never names a unit for rows read under another", async () => {
    const { adapter, dataSources } = await seeded(row("a", 100, "kg", 10));
    const find = vi.spyOn(adapter, "find");
    const view = (viewer: ResolvedViewer) => <TableRenderer entity={entity} view={table} registry={mockRegistry} dataSources={dataSources} viewer={viewer} />;
    const { rerender } = render(view(litres));
    await waitForRows(document.body, { count: 1 });
    expect(cellUnits("volume")).toEqual(["l"]);
    const reads = find.mock.calls.length;
    find.mockImplementation(() => new Promise(() => undefined));
    rerender(view(gallons));
    expect(find.mock.calls.length).toBeGreaterThan(reads);
    expect(screen.queryAllByTestId("display-volume").map((e) => e.getAttribute("data-unit"))).not.toContain("gallons");
  });

  test("names no unit for a fact the host did not give", async () => {
    const { dataSources } = await seeded(row("a", 100, "kg"));
    render(<TableRenderer entity={entity} view={table} registry={mockRegistry} dataSources={dataSources} viewer={assumed} />);
    await waitForRows(document.body, { count: 1 });
    expect(cellUnits("volume")).toEqual([null]);
  });
});

describe("a form", () => {
  test("follows the unit select without touching what was typed", async () => {
    const { dataSources, create } = await seeded();
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} viewer={litres} />);
    expect(unitOf("Weight")).toBeNull();
    expect(unitOf("Volume")).toBe("l");
    type("Weight", "100");
    pick("Unit", "kg");
    expect(unitOf("Weight")).toBe("kg");
    pick("Unit", "lb");
    expect(unitOf("Weight")).toBe("lb");
    expect(input("Weight").value).toBe("100");
    save();
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![1]).toMatchObject({ weight: 100, unit: "lb" });
  });

  test("names no unit for a new record whose unit field is not on the form", async () => {
    const fallback: EntityDocument = { ...entity, fields: entity.fields.map((f) => (f.id === "weight" && f.type === "number" ? { ...f, unit: "kg" } : f)) };
    const { dataSources } = await seeded();
    render(<FormRenderer entity={fallback} view={noUnitForm} registry={mockRegistry} dataSources={dataSources} />);
    expect(unitOf("Weight")).toBeNull();
    cleanup();
    render(<FormRenderer entity={fallback} view={form} registry={mockRegistry} dataSources={dataSources} viewer={litres} />);
    expect(unitOf("Weight")).toBe("kg");
  });

  test("says that an untouched number changes its unit with the select", async () => {
    const { dataSources, adapter } = await seeded(row("a", 100, "kg"));
    render(<FormRenderer entity={entity} view={form} record={(await records(adapter))[0]!} registry={mockRegistry} dataSources={dataSources} viewer={litres} />);
    expect(unitOf("Weight")).toBe("kg");
    pick("Unit", "lb");
    expect(screen.getByText('"Weight" still reads 100. It was in kg, and is now in lb.')).toBeTruthy();
  });

  test("does not save a number typed under another unit of the viewer until it is confirmed", async () => {
    const { dataSources, create } = await seeded();
    const view = (viewer: ResolvedViewer) => <FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} viewer={viewer} />;
    const { rerender } = render(view(litres));
    type("Volume", "10");
    rerender(view(gallons));
    expect(input("Volume").value).toBe("10");
    expect(unitOf("Volume")).toBe("gallons");
    expect(screen.getByText('"Volume" was typed in l, and it is now in gallons. Check the number.')).toBeTruthy();
    save();
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep 10 gallons" }));
    save();
    await waitFor(() => expect(create).toHaveBeenCalled());
  });

  test("is released by switching back, or by typing the number again", async () => {
    const { dataSources } = await seeded();
    const view = (viewer: ResolvedViewer) => <FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} viewer={viewer} />;
    const { rerender } = render(view(litres));
    type("Volume", "10");
    rerender(view(assumed));
    expect(screen.getByText('"Volume" was typed in l, and its unit is not known now. Check the number.')).toBeTruthy();
    rerender(view(litres));
    expect(screen.queryByRole("button", { name: /^Keep/ })).toBeNull();
    rerender(view(gallons));
    type("Volume", "3");
    expect(screen.queryByRole("button", { name: /^Keep/ })).toBeNull();
  });

  test("keeps the unit a drafted number was typed in", async () => {
    const { dataSources, create } = await seeded();
    const drafts = { store: createDraftStore(memoryStorage(), { scope: "u" }), debounceMs: 0 };
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} viewer={litres} drafts={drafts} />);
    type("Volume", "10");
    await waitFor(() => expect(drafts.store.load("lift_form")?.units).toEqual({ volume: "l" }));
    cleanup();
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={dataSources} viewer={gallons} drafts={drafts} />);
    expect(input("Volume").value).toBe("10");
    save();
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Keep 10 gallons" })).toBeTruthy();
  });

  test("holds a typed number when a newer record brings another unit", async () => {
    const { dataSources, adapter, update } = await seeded(row("a", 100, "kg"));
    const first = (await records(adapter))[0]!;
    render(<FormRenderer entity={entity} view={form} record={first} registry={mockRegistry} dataSources={dataSources} viewer={litres} />);
    type("Weight", "105");
    await adapter.update("lift", first.id, { unit: "lb" }, { entityRevision: 1, baseVersion: first.version });
    update.mockClear();
    save();
    fireEvent.click(await screen.findByRole("button", { name: "Load the latest version" }));
    await screen.findByRole("button", { name: "Keep 105 lb" });
    expect(unitOf("Weight")).toBe("lb");
    update.mockClear();
    save();
    expect(update).not.toHaveBeenCalled();
  });

  test("copies a number only into the unit it was in", async () => {
    const starting: FormView = { ...form, id: "next_form", startFrom: { view: "lifts", fields: ["unit", "weight"] } };
    const bare: FormView = { ...noUnitForm, id: "next_bare", startFrom: { view: "lifts", fields: ["weight"] } };
    const documents = { entities: new Map([["lift", entity]]), views: new Map<string, TableView | FormView>([["lifts", table], ["next_form", starting], ["next_bare", bare]]) };
    const { dataSources } = await seeded(row("a", 100, "kg"));
    render(<FormRenderer entity={entity} view={starting} documents={documents} registry={mockRegistry} dataSources={dataSources} viewer={litres} />);
    await waitFor(() => expect(input("Weight").value).toBe("100"));
    expect(unitOf("Weight")).toBe("kg");
    pick("Unit", "lb");
    expect(input("Weight").value).toBe("");
    pick("Unit", "kg");
    expect(input("Weight").value).toBe("100");
    cleanup();
    render(<FormRenderer entity={entity} view={bare} documents={documents} registry={mockRegistry} dataSources={dataSources} viewer={litres} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(input("Weight").value).toBe("");
  });
});

const dashboard = (measure: "sum" | "max", groupBy = "kind"): DashboardView => ({
  kind: "dashboard",
  specVersion: 10,
  id: "d",
  title: "D",
  revision: 1,
  tabs: [{ id: "t", title: "T", items: [
    { id: "s", x: 0, y: 0, w: 4, h: 1, widget: "stat", label: "Total", view: "lifts", measure: { op: measure, field: "weight" } as Measure },
    { id: "g", x: 0, y: 1, w: 8, h: 2, widget: "series", label: "By kind", view: "lifts", groupBy: { field: groupBy }, measure: { op: measure, field: "weight" } as Measure, display: "bar" },
  ] }],
});
const figures = (dataSources: ReadonlyMap<string, DataAdapter>, view: DashboardView, viewer = litres) => (
  <DashboardRenderer dashboard={view} documents={{ entities: new Map([["lift", entity]]), views: new Map([["lifts", table]]), viewer: viewerDocument }} registry={mockRegistry} dataSources={dataSources} viewer={viewer} formatting={{ locale: "en-US" }} />
);

describe("figures", () => {
  test("name the unit all records agree on", async () => {
    const { dataSources } = await seeded(row("a", 1000, "kg"), row("b", 200, "kg"));
    render(figures(dataSources, dashboard("sum")));
    expect(await screen.findAllByText("1,200 kg")).toHaveLength(2);
    expect(await screen.findByText("Sum of Weight (kg)")).toBeTruthy();
  });
  test("show no number for mixed units", async () => {
    const { dataSources } = await seeded(row("a", 100, "kg"), row("b", 200, "lb"));
    render(figures(dataSources, dashboard("max")));
    expect(await screen.findByText("Mixed units (kg, lb): no figure.")).toBeTruthy();
    expect(screen.getByTestId("series-table").textContent).toContain("Mixed units");
    expect(screen.queryByText("200")).toBeNull();
    expect(screen.queryByText("200 kg")).toBeNull();
  });
  test("draw a series whose groups differ as a table, each with its unit", async () => {
    const { dataSources } = await seeded({ ...row("a", 100, "kg"), kind: "a" }, { ...row("b", 200, "lb"), kind: "b" });
    render(figures(dataSources, dashboard("sum")));
    const chart = await screen.findByTestId("series-table");
    await waitFor(() => expect(chart.textContent).toContain("100 kg"));
    expect(chart.textContent).toContain("200 lb");
    expect(chart.textContent).not.toContain("Sum of Weight (");
    expect(chart.closest("[data-display]")?.getAttribute("data-display")).toBe("table");
  });
});

describe("boards and calendars", () => {
  test("write the unit in a card's and an entry's name", async () => {
    const board: BoardView = { ...base, kind: "board", id: "b", groupBy: [{ field: "kind" }], titleField: "name", cardFields: ["weight", "volume"] };
    const calendar: CalendarView = { ...base, kind: "calendar", id: "c", dateField: "day", titleField: "name", detailFields: ["weight"] };
    const { dataSources } = await seeded(row("a", 100, "kg"));
    render(<BoardRenderer entity={entity} view={board} registry={mockRegistry} dataSources={dataSources} viewer={litres} />);
    await waitFor(() => expect(cellUnits("volume")).toEqual(["l"]));
    expect(cellUnits("weight")).toEqual(["kg"]);
    expect(document.body.innerHTML).toContain("Weight: 100 kg, Volume: 1 l");
    cleanup();
    render(<CalendarRenderer entity={entity} view={calendar} registry={mockRegistry} dataSources={dataSources} viewer={litres} now={new Date("2026-10-19T12:00:00Z")} />);
    await waitFor(() => expect(document.body.innerHTML).toContain("Weight: 100 kg"));
  });
});

describe("an action's input", () => {
  test("follows the record, and is not sent after the viewer's unit changed under it", async () => {
    const acting: EntityDocument = { ...entity, actions: [{ id: "add", label: "Add", input: [{ id: "more", type: "number", label: "More", unitFrom: { field: "unit" } }, { id: "water", type: "number", label: "Water", unitFrom: { fact: "volume_unit" } }] }] };
    const view: TableView = { ...table, recordActions: ["add"] };
    const adapter = createMemoryAdapter({ actions: { "lift.add": () => ({}) } });
    await adapter.create("lift", row("a", 100, "lb"), { entityRevision: 1 });
    const act = vi.spyOn(adapter, "act" as never);
    const sources = new Map<string, DataAdapter>([["default", adapter]]);
    const element = (viewer: ResolvedViewer) => <TableRenderer entity={acting} view={view} registry={mockRegistry} dataSources={sources} viewer={viewer} />;
    const { rerender } = render(element(litres));
    await waitForRows(document.body, { count: 1 });
    fireEvent.click(screen.getByRole("button", { name: /^Add/ }));
    expect(unitOf("More")).toBe("lb");
    expect(unitOf("Water")).toBe("l");
    type("Water", "2");
    rerender(element(gallons));
    expect(screen.getByRole("button", { name: "Keep 2 gallons" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Add" }).at(-1)!);
    expect(act).not.toHaveBeenCalled();
  });
});

describe("a row edit", () => {
  test("holds a typed number when the viewer's unit changes, and keeps it in the draft", async () => {
    const editable: TableView = { ...table, columns: [{ field: "name" }, { field: "volume", editable: true }] };
    const drafts = { store: createDraftStore(memoryStorage(), { scope: "u" }), debounceMs: 0 };
    const { dataSources, update } = await seeded(row("a", 100, "kg", 5));
    const element = (viewer: ResolvedViewer) => <TableRenderer entity={entity} view={editable} registry={mockRegistry} dataSources={dataSources} viewer={viewer} drafts={drafts} />;
    const { rerender } = render(element(litres));
    await waitForRows(document.body, { count: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const box = () => document.querySelector<HTMLInputElement>("tbody input")!;
    expect(box().getAttribute("data-unit")).toBe("l");
    fireEvent.change(box(), { target: { value: "7" } });
    const id = (await (dataSources.get("default")!).find("lift", { page: { offset: 0, limit: 1 } })).items[0]!.id;
    await waitFor(() => expect(drafts.store.load("lifts", id)?.units).toEqual({ volume: "l" }));
    rerender(element(gallons));
    await waitForRows(document.body, { count: 1 });
    expect(box().value).toBe("7");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep 7 gallons" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalled());
  });
});

describe("rows under headings", () => {
  test("write a fact's unit in a number's heading", async () => {
    const grouped: TableView = { ...table, id: "grouped", columns: [{ field: "name" }], groupBy: { field: "volume" }, sort: [{ field: "name", dir: "asc" }], quickFilters: [] };
    const { dataSources } = await seeded(row("a", 100, "kg", 5));
    render(<TableRenderer entity={entity} view={grouped} registry={mockRegistry} dataSources={dataSources} viewer={gallons} />);
    await waitForRows(document.body, { count: 1 });
    expect(cellUnits("volume")).toEqual(["gallons"]);
  });
});
