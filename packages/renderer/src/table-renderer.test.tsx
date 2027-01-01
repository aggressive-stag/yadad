// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DataAdapter, EntityDocument, FormView, TableView } from "@yadad/core";
import type { DocumentSet } from "./document-set.js";
import { createDraftStore, createMemoryAdapter } from "@yadad/runtime";
import type { DraftStorage, DraftStore } from "@yadad/runtime";
import { mockRegistry, waitForRows, waitForSettled } from "@yadad/testing";
import { afterEach, describe, expect, test, vi } from "vitest";
import { TableRenderer } from "./table-renderer.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 0,
  id: "workout_set",
  revision: 3,
  fields: [
    { id: "day", type: "date", label: "Day", required: true },
    { id: "exercise", type: "select", label: "Exercise", options: { source: "static", values: ["Squat", "Bench"] } },
    { id: "weight", type: "number", label: "Weight", min: 0, step: 2.5 },
    { id: "done", type: "boolean", label: "Done" },
  ],
};

const view: TableView = {
  kind: "table",
  specVersion: 0,
  id: "sets",
  title: "Sets",
  entity: "workout_set",
  revision: 1,
  dataSource: "default",
  columns: [{ field: "day" }, { field: "exercise" }, { field: "weight", editable: true }, { field: "done", editable: true }],
  sort: [{ field: "day", dir: "desc" }],
  pageSize: 2,
};

async function setup(props: { view?: TableView; drafts?: { readonly store: DraftStore; readonly debounceMs?: number }; savedFilter?: string; onSavedFilterChange?: (id: string | undefined) => void; dataSources?: ReadonlyMap<string, DataAdapter> } = {}): Promise<{ db: DataAdapter; rerender: (key: number) => void; remount: () => Promise<void> }> {
  const db = createMemoryAdapter();
  for (const values of [
    { day: "2026-10-01", exercise: "Squat", weight: 100, done: true },
    { day: "2026-10-03", exercise: "Bench", weight: 80, done: false },
    { day: "2026-10-02", exercise: "Squat", weight: 105, done: true },
  ]) {
    await db.create("workout_set", values, { entityRevision: 1 });
  }
  const dataSources = props.dataSources ?? new Map([["default", db]]);
  const ui = (key: number) => (
    <TableRenderer
      entity={entity}
      view={props.view ?? view}
      registry={mockRegistry}
      dataSources={dataSources}
      reloadKey={key}
      {...(props.drafts !== undefined ? { drafts: props.drafts } : {})}
      {...(props.savedFilter !== undefined ? { savedFilter: props.savedFilter } : {})}
      {...(props.onSavedFilterChange !== undefined ? { onSavedFilterChange: props.onSavedFilterChange } : {})}
    />
  );
  const { rerender, unmount } = render(ui(0));
  await screen.findAllByRole("row");
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
  return {
    db,
    rerender: (key) => rerender(ui(key)),
    remount: async () => {
      unmount();
      render(ui(0));
      await screen.findAllByRole("row");
      await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
    },
  };
}

function memoryStorage(): DraftStorage & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

/** Day of each body row, top to bottom. */
const days = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0]?.textContent);

const header = (label: string) => screen.getByRole("columnheader", { name: new RegExp(`^${label}`) });

describe("TableRenderer", () => {
  test("loads one page of rows in the view's default sort", async () => {
    await setup();
    expect(screen.getByRole("table", { name: "Sets" })).toBeTruthy();
    expect(days()).toEqual(["2026-10-03", "2026-10-02"]);
    expect(header("Day").getAttribute("aria-sort")).toBe("descending");
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();
  });

  test("clicking a header sorts by it; clicking again flips it", async () => {
    await setup();
    fireEvent.click(within(header("Weight")).getByRole("button"));
    await waitFor(() => expect(days()).toEqual(["2026-10-03", "2026-10-01"]));
    expect(header("Weight").getAttribute("aria-sort")).toBe("ascending");
    fireEvent.click(within(header("Weight")).getByRole("button"));
    await waitFor(() => expect(days()).toEqual(["2026-10-02", "2026-10-01"]));
  });

  test("pages through records", async () => {
    await setup();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(days()).toEqual(["2026-10-01"]));
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
  });

  test("can.fields locks an inline-editable cell while its row stays editable (RFC 0008 item 9)", async () => {
    const db = createMemoryAdapter();
    await db.create("workout_set", { day: "2026-10-01", exercise: "Squat", weight: 100, done: true }, { entityRevision: 1 });
    const locked: DataAdapter = {
      ...db,
      async find(entity, query) {
        const page = await db.find(entity, query);
        return { ...page, items: page.items.map((r) => ({ ...r, can: { ...r.can, fields: { weight: false } } })) };
      },
    };
    render(<TableRenderer entity={entity} view={view} registry={mockRegistry} dataSources={new Map([["default", locked]])} />);
    // Card 127: wait for the drawn rows; the "Loading…" cell is a row too, with no Edit button.
    await waitForRows(document.body);
    const firstRow = screen.getAllByRole("row")[1]!;
    fireEvent.click(within(firstRow).getByRole("button", { name: "Edit" })); // the row has an editable field left: done
    const row = screen.getAllByRole("row")[1]!;
    expect(within(row).queryByRole("spinbutton", { name: "Weight" })).toBeNull(); // locked: renders as display
    expect(within(row).getByText("100")).toBeTruthy();
    expect(within(row).getByRole("checkbox", { name: "Done" })).toBeTruthy(); // can.fields narrows, it does not forbid
  });

  test("a tags quick filter matches any typed tag and chips combine with or", async () => {
    const tagEntity: EntityDocument = {
      kind: "entity", specVersion: 8, id: "note", revision: 1,
      fields: [{ id: "body", type: "text", label: "Body" }, { id: "tags", type: "tags", label: "Tags" }],
    };
    const tagView: TableView = { kind: "table", specVersion: 8, id: "notes", title: "Notes", entity: "note", revision: 1, dataSource: "default", columns: [{ field: "body" }], quickFilters: [{ field: "tags" }] };
    const db = createMemoryAdapter();
    await db.create("note", { body: "urgent one", tags: ["urgent", "home"] }, { entityRevision: 1 });
    await db.create("note", { body: "home only", tags: ["home"] }, { entityRevision: 1 });
    await db.create("note", { body: "no tags" }, { entityRevision: 1 });
    render(<TableRenderer entity={tagEntity} view={tagView} registry={mockRegistry} dataSources={new Map([["default", db]])} />);
    // Card 127: wait for the drawn rows before reading their cells.
    await waitForRows(document.body);
    const bodies = () => screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[0]?.textContent);
    expect(bodies().sort()).toEqual(["home only", "no tags", "urgent one"]);
    const chipInput = () => screen.getByTestId("input-tags") as HTMLInputElement;
    fireEvent.change(chipInput(), { target: { value: "urgent" } });
    await waitFor(() => expect(bodies()).toEqual(["urgent one"]));
    fireEvent.change(chipInput(), { target: { value: "urgent, home" } });
    await waitFor(() => expect(bodies().sort()).toEqual(["home only", "urgent one"])); // ANY tag matches
    fireEvent.change(chipInput(), { target: { value: "" } });
    await waitFor(() => expect(bodies().sort()).toEqual(["home only", "no tags", "urgent one"])); // no chips, no filter
  });

  test("a text quick filter waits 300 ms after the last keystroke, and clearing commits at once", async () => {
    const noteEntity: EntityDocument = { kind: "entity", specVersion: 8, id: "note", revision: 1, fields: [{ id: "body", type: "text", label: "Body" }] };
    const noteView: TableView = { kind: "table", specVersion: 8, id: "notes", title: "Notes", entity: "note", revision: 1, dataSource: "default", columns: [{ field: "body" }], quickFilters: [{ field: "body" }] };
    const db = createMemoryAdapter();
    await db.create("note", { body: "alpha" }, { entityRevision: 1 });
    await db.create("note", { body: "beta" }, { entityRevision: 1 });
    const list = vi.spyOn(db, "find");
    render(<TableRenderer entity={noteEntity} view={noteView} registry={mockRegistry} dataSources={new Map([["default", db]])} />);
    await screen.findAllByRole("row");
    await waitFor(() => expect(list).toHaveBeenCalled());
    const bodies = () => screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[0]?.textContent);
    const input = () => screen.getByRole("textbox", { name: "Body" }) as HTMLInputElement;
    vi.useFakeTimers();
    try {
      const before = list.mock.calls.length;
      for (const v of ["a", "al", "alp"]) { fireEvent.change(input(), { target: { value: v } }); await act(async () => { await vi.advanceTimersByTimeAsync(100); }); }
      expect(input().value).toBe("alp"); // the box shows what was typed straight away
      expect(list.mock.calls.length).toBe(before); // no request yet
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      expect(list.mock.calls.length).toBe(before + 1); // one request for the whole burst
      fireEvent.change(input(), { target: { value: "" } });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(list.mock.calls.length).toBe(before + 2); // clearing does not wait
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => expect(bodies().sort()).toEqual(["alpha", "beta"]));
  });

  test("entering edit mode focuses the row's first editable input", async () => {
    await setup();
    const firstRow = screen.getAllByRole("row")[1]!;
    fireEvent.click(within(firstRow).getByRole("button", { name: "Edit" }));
    const weight = within(screen.getAllByRole("row")[1]!).getByRole("spinbutton", { name: "Weight" });
    await waitFor(() => expect(document.activeElement).toBe(weight));
  });

  test("edits a row in place: validates first, then saves under the current revision", async () => {
    const { db } = await setup();
    const firstRow = () => screen.getAllByRole("row")[1]!;
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));

    const weight = within(firstRow()).getByRole("spinbutton", { name: "Weight" });
    fireEvent.change(weight, { target: { value: "81" } });
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("multiple of 2.5");
    expect(weight.getAttribute("aria-invalid")).toBe("true");
    expect(weight.getAttribute("aria-describedby")).toBe(alert.id);

    fireEvent.change(weight, { target: { value: "82.5" } });
    fireEvent.click(within(firstRow()).getByRole("checkbox", { name: "Done" }));
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(within(firstRow()).queryByRole("spinbutton")).toBeNull());
    expect(firstRow().textContent).toContain("82.5");
    const saved = (await db.find("workout_set", {})).items.find((r) => r.values["day"] === "2026-10-03");
    expect(saved).toMatchObject({ entityRevision: 3, values: { weight: 82.5, done: true, exercise: "Bench" } });
  });

  test("surfaces a conflict when the record changed elsewhere and does not overwrite", async () => {
    const { db } = await setup();
    const firstRow = () => screen.getAllByRole("row")[1]!;
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));

    // While it is open for editing, another writer changes the same record.
    const target = (await db.find("workout_set", { filter: { op: "eq", field: "day", value: "2026-10-03" } })).items[0]!;
    await db.update("workout_set", target.id, { weight: 999 }, { entityRevision: 3, baseVersion: target.version });

    // The row still holds the stale version; saving must show a conflict, not overwrite.
    fireEvent.change(within(firstRow()).getByRole("spinbutton", { name: "Weight" }), { target: { value: "82.5" } });
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("changed elsewhere");
    expect(within(firstRow()).queryByRole("spinbutton", { name: "Weight" })).toBeTruthy();
  });

  test("Cancel discards an edit", async () => {
    await setup();
    const firstRow = () => screen.getAllByRole("row")[1]!;
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(firstRow()).getByRole("spinbutton", { name: "Weight" }), { target: { value: "50" } });
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Cancel" }));
    expect(firstRow().textContent).toContain("80");
    expect(firstRow().textContent).not.toContain("50");
  });

  test("reloads when reloadKey changes", async () => {
    const { db, rerender } = await setup();
    await db.create("workout_set", { day: "2026-10-04", exercise: "Squat" }, { entityRevision: 3 });
    rerender(1);
    await waitFor(() => expect(days()[0]).toBe("2026-10-04"));
  });

  test("a view without editable columns has no actions column", async () => {
    await setup({ view: { ...view, columns: [{ field: "day" }, { field: "weight" }] } });
    expect(screen.queryByRole("columnheader", { name: "Actions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });
});

describe("table drafts", () => {
  /** The stored draft of the Bench row (2026-10-03) — its id comes from the seeded adapter. */
  async function benchId(db: DataAdapter): Promise<string> {
    const page = await db.find("workout_set", { filter: { op: "eq", field: "day", value: "2026-10-03" } });
    return page.items[0]!.id;
  }

  test("typed input in an open edit survives a reload and comes back with a notice", async () => {
    const storage = memoryStorage();
    const { db, remount } = await setup({ drafts: { store: createDraftStore(storage), debounceMs: 0 } });
    const firstRow = () => screen.getAllByRole("row")[1]!;
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(firstRow()).getByRole("spinbutton", { name: "Weight" }), { target: { value: "95" } });
    const id = await benchId(db);
    await waitFor(() => expect(storage.data.get(`yadad:draft:sets:${id}`)).toBeTruthy());

    await remount();
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));
    const weight = within(firstRow()).getByRole("spinbutton", { name: "Weight" });
    expect((weight as HTMLInputElement).value).toBe("95");
    expect(screen.getByRole("status").textContent).toContain("Restored unsaved changes");
  });

  test("a draft whose typed value no longer fits the schema is restored AND flagged, never dropped", async () => {
    // Card 44c: a stale draft must not be dropped or restored silently. The
    // value (the user's work) comes back, the field is marked invalid, the
    // ErrorSummary names it, and Save is refused until it is fixed.
    const storage = memoryStorage();
    const { db, remount } = await setup({ drafts: { store: createDraftStore(storage), debounceMs: 0 } });
    const id = await benchId(db);
    // A string in a number field: what a storage/schema drift produces, and
    // exactly what restoreDraft now flags instead of dropping.
    storage.data.set(`yadad:draft:sets:${id}`, JSON.stringify({ values: { weight: "eighty-ish" }, entityRevision: 1, savedAt: Date.now(), recordVersion: (await db.findOne("workout_set", id))!.version }));

    await remount();
    fireEvent.click(within(screen.getAllByRole("row")[1]!).getByRole("button", { name: "Edit" }));
    const weight = within(screen.getAllByRole("row")[1]!).getByRole("spinbutton", { name: "Weight" });
    // The mock number Input is <input type=number>, which cannot render the
    // malformed string — the browser filters it. What the engine guarantees:
    // the field is marked invalid (the value itself stays in form state).
    expect(weight.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("status").textContent).toContain("Restored unsaved changes");
    expect(document.getElementById(`${screen.getByRole("table").id}-edit-errors`)?.textContent ?? document.body.textContent).toContain("must be");

    fireEvent.click(within(screen.getAllByRole("row")[1]!).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Save" }).length).toBe(1)); // still editing — refused
    const page = await db.find("workout_set", { filter: { op: "eq", field: "day", value: "2026-10-03" } });
    expect(page.items[0]!.values.weight).toBe(80); // the stored record untouched
  });

  test("saving clears the draft; reopening starts from the saved value", async () => {
    const storage = memoryStorage();
    const { db, remount } = await setup({ drafts: { store: createDraftStore(storage), debounceMs: 0 } });
    const firstRow = () => screen.getAllByRole("row")[1]!;
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(firstRow()).getByRole("spinbutton", { name: "Weight" }), { target: { value: "85" } });
    const id = await benchId(db);
    await waitFor(() => expect(storage.data.get(`yadad:draft:sets:${id}`)).toBeTruthy());
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(storage.data.get(`yadad:draft:sets:${id}`)).toBeUndefined());
    await waitForSettled(); // the Save fires a reload; let it land before remounting or its commit races the Edit click

    await remount();
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));
    expect((within(firstRow()).getByRole("spinbutton", { name: "Weight" }) as HTMLInputElement).value).toBe("85");
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("Cancel clears the draft", async () => {
    const storage = memoryStorage();
    const { db, remount } = await setup({ drafts: { store: createDraftStore(storage), debounceMs: 0 } });
    const firstRow = () => screen.getAllByRole("row")[1]!;
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(firstRow()).getByRole("spinbutton", { name: "Weight" }), { target: { value: "95" } });
    const id = await benchId(db);
    await waitFor(() => expect(storage.data.get(`yadad:draft:sets:${id}`)).toBeTruthy());
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Cancel" }));
    expect(storage.data.get(`yadad:draft:sets:${id}`)).toBeUndefined();

    await remount();
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));
    expect((within(firstRow()).getByRole("spinbutton", { name: "Weight" }) as HTMLInputElement).value).toBe("80");
  });

  test("a refused save keeps the draft", async () => {
    const storage = memoryStorage();
    const { db, remount } = await setup({ drafts: { store: createDraftStore(storage), debounceMs: 0 } });
    const firstRow = () => screen.getAllByRole("row")[1]!;
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));
    // 81 is not a multiple of the field's step (2.5): the save is refused.
    fireEvent.change(within(firstRow()).getByRole("spinbutton", { name: "Weight" }), { target: { value: "81" } });
    const id = await benchId(db);
    await waitFor(() => expect(storage.data.get(`yadad:draft:sets:${id}`)).toBeTruthy());
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Save" }));
    await screen.findByRole("alert");
    expect(storage.data.get(`yadad:draft:sets:${id}`)).toBeTruthy();

    await remount();
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));
    expect((within(firstRow()).getByRole("spinbutton", { name: "Weight" }) as HTMLInputElement).value).toBe("81");
  });

  test("Discard empties the restored values and clears the draft", async () => {
    const storage = memoryStorage();
    const { db, remount } = await setup({ drafts: { store: createDraftStore(storage), debounceMs: 0 } });
    const firstRow = () => screen.getAllByRole("row")[1]!;
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(firstRow()).getByRole("spinbutton", { name: "Weight" }), { target: { value: "95" } });
    const id = await benchId(db);
    await waitFor(() => expect(storage.data.get(`yadad:draft:sets:${id}`)).toBeTruthy());

    await remount();
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("status")).toBeNull();
    // Empty state means "start from the record again": the cell shows the saved value, not the draft.
    expect((within(firstRow()).getByRole("spinbutton", { name: "Weight" }) as HTMLInputElement).value).toBe("80");
    expect(storage.data.get(`yadad:draft:sets:${id}`)).toBeUndefined();
  });

  test("a draft belongs to its own row: editing another row does not restore it", async () => {
    const storage = memoryStorage();
    const { remount } = await setup({ drafts: { store: createDraftStore(storage), debounceMs: 0 } });
    const firstRow = () => screen.getAllByRole("row")[1]!;
    const secondRow = () => screen.getAllByRole("row")[2]!;
    fireEvent.click(within(firstRow()).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(firstRow()).getByRole("spinbutton", { name: "Weight" }), { target: { value: "95" } });
    await waitFor(() => expect([...storage.data.keys()].length).toBe(1));

    await remount();
    fireEvent.click(within(secondRow()).getByRole("button", { name: "Edit" }));
    // The second row's own weight, not the first row's typed draft, and no notice.
    expect((within(secondRow()).getByRole("spinbutton", { name: "Weight" }) as HTMLInputElement).value).toBe("105");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("RFC 0008 surfaces (card 47e)", () => {
  const formView: FormView = {
    kind: "form",
    specVersion: 8,
    id: "set-new",
    entity: "workout_set",
    revision: 1,
    dataSource: "default",
    sections: [{ id: "main", title: "New set", items: [{ field: "day" }] }],
  };

  async function seedSets(): Promise<DataAdapter> {
    const db = createMemoryAdapter();
    for (const values of [
      { day: "2026-10-01", exercise: "Squat", weight: 100, done: true },
      { day: "2026-10-03", exercise: "Bench", weight: 80, done: false },
      { day: "2026-10-02", exercise: "Squat", weight: 105, done: true },
    ]) {
      await db.create("workout_set", values, { entityRevision: 1 });
    }
    return db;
  }

  test("view.addForm puts an Add control under the table that opens the form and creates on save (item 10)", async () => {
    const db = await seedSets();
    const create = vi.fn(db.create);
    const docs: DocumentSet = { entities: new Map([[entity.id, entity]]), views: new Map([[formView.id, formView]]) };
    render(
      <TableRenderer entity={entity} view={{ ...view, addForm: formView.id }} registry={mockRegistry} dataSources={new Map([["default", { ...db, create }]])} documents={docs} />,
    );
    await waitForRows(document.body);
    fireEvent.click(screen.getByRole("button", { name: "Add workout_set" }));
    const panel = (await screen.findByText("New set")).closest("form")!;
    fireEvent.input(within(panel).getByTestId("input-day"), { target: { value: "2026-10-05" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect((create.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]).toEqual({ day: "2026-10-05" });
    // The panel closes and the rows reload without the host touching reloadKey.
    await screen.findByText("2026-10-05");
    expect(screen.queryByText("New set")).toBeNull(); // the panel closes on save
  });

  test("the add form hands the record it made to the host's onAdded (card 114)", async () => {
    const db = await seedSets();
    const onAdded = vi.fn();
    const docs: DocumentSet = { entities: new Map([[entity.id, entity]]), views: new Map([[formView.id, formView]]) };
    render(
      <TableRenderer entity={entity} view={{ ...view, addForm: formView.id }} registry={mockRegistry} dataSources={new Map([["default", db]])} documents={docs} onAdded={onAdded} />,
    );
    await waitForRows(document.body);
    fireEvent.click(screen.getByRole("button", { name: "Add workout_set" }));
    const panel = (await screen.findByText("New set")).closest("form")!;
    fireEvent.input(within(panel).getByTestId("input-day"), { target: { value: "2026-10-05" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    const record = onAdded.mock.calls[0]![0] as { id: string; entityId: string; values: Record<string, unknown> };
    expect(record.entityId).toBe("workout_set");
    expect(record.values.day).toBe("2026-10-05");
    expect(typeof record.id).toBe("string");
    expect(record.id.length).toBeGreaterThan(0);
    // The panel still closes and the rows still reload: onAdded is beside those, not instead of them.
    await screen.findByText("2026-10-05");
    expect(screen.queryByText("New set")).toBeNull();
  });

  test("a table without onAdded behaves as before when its add form saves (card 114)", async () => {
    const db = await seedSets();
    const docs: DocumentSet = { entities: new Map([[entity.id, entity]]), views: new Map([[formView.id, formView]]) };
    render(
      <TableRenderer entity={entity} view={{ ...view, addForm: formView.id }} registry={mockRegistry} dataSources={new Map([["default", db]])} documents={docs} />,
    );
    await waitForRows(document.body);
    fireEvent.click(screen.getByRole("button", { name: "Add workout_set" }));
    const panel = (await screen.findByText("New set")).closest("form")!;
    fireEvent.input(within(panel).getByTestId("input-day"), { target: { value: "2026-10-06" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Save" }));
    await screen.findByText("2026-10-06");
    expect(screen.queryByText("New set")).toBeNull();
  });

  test("a missing add form names the broken reference instead of dropping the control silently (item 10)", async () => {
    const db = await seedSets();
    const docs: DocumentSet = { entities: new Map([[entity.id, entity]]), views: new Map() };
    render(
      <TableRenderer entity={entity} view={{ ...view, addForm: "ghost" }} registry={mockRegistry} dataSources={new Map([["default", db]])} documents={docs} />,
    );
    await waitForRows(document.body);
    expect((await screen.findByRole("alert")).textContent).toContain('not a form view');
  });

  test("the registry's Pager slot drives paging (item 6)", async () => {
    const db = await seedSets();
    render(<TableRenderer entity={entity} view={{ ...view, pageSize: 1 }} registry={mockRegistry} dataSources={new Map([["default", db]])} documents={{ entities: new Map([[entity.id, entity]]), views: new Map() }} />);
    await waitForRows(document.body);
    const pager = await screen.findByTestId("mock-pager");
    expect(pager.getAttribute("aria-label")).toBe("Sets pages");
    expect(pager.querySelector("span")?.textContent).toBe("Page 1 of 3");
    fireEvent.click(within(pager).getByRole("button", { name: "Next" }));
    await waitFor(() => expect(pager.querySelector("span")?.textContent).toBe("Page 2 of 3"));
    // Card 127: the pager label moves with the click; the page's rows land with its read.
    await waitFor(() => expect(days()).toEqual(["2026-10-02"]));
  });

  // RFC 0009 item 5: named saved filters as chips. The renderer draws them and
  // joins the lit one's condition into the query; which chip is lit is host state.
  const filteredView: TableView = {
    ...view,
    pageSize: 10,
    filters: [
      { id: "heavy", name: "Heavy", condition: { op: "gte", field: "weight", value: 100 } },
      { id: "bench", name: "Bench day", condition: { op: "eq", field: "exercise", value: "Bench" } },
    ],
  };

  test("a view's named filters render as a chip row", async () => {
    await setup({ view: filteredView });
    const nav = screen.getByRole("navigation", { name: "Saved filters" });
    const chips = within(nav).getAllByRole("button");
    expect(chips.map((c) => c.textContent)).toEqual(["Heavy", "Bench day"]);
    expect(chips.every((c) => c.getAttribute("aria-pressed") === "false")).toBe(true);
  });

  test("pressing a chip reports its id; the host lights it, pressing the lit chip clears it", async () => {
    const onSavedFilterChange = vi.fn();
    await setup({ view: filteredView, onSavedFilterChange });
    const nav = () => screen.getByRole("navigation", { name: "Saved filters" });
    fireEvent.click(within(nav()).getByRole("button", { name: "Heavy" }));
    expect(onSavedFilterChange).toHaveBeenLastCalledWith("heavy");
    // The renderer keeps no chip state: until the host re-renders with savedFilter,
    // the chip stays unlit and pressing it reports the id again.
    fireEvent.click(within(nav()).getByRole("button", { name: "Heavy" }));
    expect(onSavedFilterChange).toHaveBeenLastCalledWith("heavy");
    // Host accepts the choice: now it is lit, and a press means "clear".
    cleanup();
    await setup({ view: filteredView, savedFilter: "heavy", onSavedFilterChange });
    expect(within(nav()).getByRole("button", { name: "Heavy" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(nav()).getByRole("button", { name: "Heavy" }));
    expect(onSavedFilterChange).toHaveBeenLastCalledWith(undefined);
  });

  test("the lit chip's condition narrows the rows and its filter rides the adapter query", async () => {
    // seeded days: 10-01 (100), 10-03 (80), 10-02 (105); Heavy = weight >= 100.
    let seen: unknown = "never";
    const inner = createMemoryAdapter();
    for (const values of [
      { day: "2026-10-01", exercise: "Squat", weight: 100, done: true },
      { day: "2026-10-03", exercise: "Bench", weight: 80, done: false },
      { day: "2026-10-02", exercise: "Squat", weight: 105, done: true },
    ]) {
      await inner.create("workout_set", values, { entityRevision: 1 });
    }
    const spy: DataAdapter = {
      ...inner,
      async find(e, q) {
        seen = q.filter;
        return inner.find(e, q);
      },
    };
    await setup({ view: filteredView, savedFilter: "heavy", dataSources: new Map([["default", spy]]) });
    await waitFor(() => expect(days()).toEqual(["2026-10-02", "2026-10-01"])); // 80 is out
    expect(seen).toMatchObject({ op: "gte", field: "weight", value: 100 }); // the saved condition, not post-filtering
    const nav = screen.getByRole("navigation", { name: "Saved filters" });
    expect(within(nav).getByRole("button", { name: "Heavy" }).getAttribute("aria-pressed")).toBe("true");
  });

  test("an unknown savedFilter id filters nothing and lights no chip", async () => {
    await setup({ view: filteredView, savedFilter: "ghost" });
    expect(days()).toEqual(["2026-10-03", "2026-10-02", "2026-10-01"]);
    const nav = screen.getByRole("navigation", { name: "Saved filters" });
    expect(within(nav).getAllByRole("button").every((c) => c.getAttribute("aria-pressed") === "false")).toBe(true);
  });

  // A view with its own filter AND a lit saved filter used to build a new `and` on every render, so every
  // load asked for another one, for ever. The spy stops answering after 20 reads, so a loop fails here
  // instead of running the test worker out of memory.
  test("a lit saved filter on a view with its own filter is read once", async () => {
    const inner = createMemoryAdapter();
    await inner.create("workout_set", { day: "2026-10-01", exercise: "Squat", weight: 100, done: true }, { entityRevision: 1 });
    let reads = 0;
    const spy: DataAdapter = { ...inner, find: (e, q) => (++reads > 20 ? new Promise(() => undefined) : inner.find(e, q)) };
    await setup({ view: { ...filteredView, filter: { op: "gte", field: "weight", value: 0 } }, savedFilter: "heavy", dataSources: new Map([["default", spy]]) });
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(reads).toBe(1);
  });

});

describe("RFC 0010 items 4, 5, 6, 8 (card 48j)", () => {
  const noteEntity: EntityDocument = {
    kind: "entity", specVersion: 9, id: "note", revision: 1,
    fields: [
      { id: "sid", type: "text", label: "Session id", readOnly: true, required: true },
      { id: "body", type: "text", label: "Body" },
      { id: "state", type: "select", label: "State", options: { source: "static", values: ["pending", "done"] } },
      { id: "flag", type: "boolean", label: "Flag" },
    ],
  };
  const baseView: TableView = { kind: "table", specVersion: 9, id: "notes", title: "Notes", entity: "note", revision: 1, dataSource: "default", columns: [{ field: "sid" }, { field: "body" }, { field: "state" }] };
  async function open(v: TableView, registry: typeof mockRegistry = mockRegistry): Promise<DataAdapter> {
    const db = createMemoryAdapter();
    await db.create("note", { sid: "s1", body: "alpha", state: "pending", flag: true }, { entityRevision: 1 });
    await db.create("note", { sid: "s2", body: "beta", state: "done", flag: false }, { entityRevision: 1 });
    render(<TableRenderer entity={noteEntity} view={v} registry={registry} dataSources={new Map([["default", db]])} />);
    // Card 127: a table reports nothing as busy while it reads; the header plus the "Loading…" cell
    // are already two rows, so wait for the drawn rows themselves, not a row count.
    await waitForRows(document.body);
    return db;
  }

  test("a quick filter shows its own label and a text filter its placeholder", async () => {
    await open({ ...baseView, quickFilters: [{ field: "body", label: "Search", placeholder: "Contains..." }, { field: "state", label: "Status" }] });
    expect(screen.getByRole("textbox", { name: "Search" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Search" }).getAttribute("placeholder")).toBe("Contains...");
    expect(screen.getByLabelText("Status")).toBeTruthy();
    expect(screen.queryByLabelText("Body")).toBeNull();
  });

  test("a quick filter opens on its default, and the viewer can clear it", async () => {
    await open({ ...baseView, quickFilters: [{ field: "state", default: "pending" }, { field: "flag", default: true }] });
    const bodies = () => screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[1]?.textContent);
    expect((screen.getByLabelText("State") as HTMLSelectElement).value).toBe("pending");
    expect((screen.getByLabelText("Flag") as HTMLSelectElement).value).toBe("Yes");
    await waitFor(() => expect(bodies()).toEqual(["alpha"]));
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Flag"), { target: { value: "" } });
    await waitFor(() => expect(bodies().sort()).toEqual(["alpha", "beta"]));
  });

  test("an unsortable view or column offers no sort button and clicking does nothing", async () => {
    await open({ ...baseView, sortable: false });
    for (const name of ["Session id", "Body", "State"]) expect(within(screen.getByRole("columnheader", { name })).queryByRole("button")).toBeNull();
    cleanup();
    await open({ ...baseView, columns: [{ field: "sid" }, { field: "body", sortable: false }, { field: "state" }] });
    expect(within(screen.getByRole("columnheader", { name: "Body" })).queryByRole("button")).toBeNull();
    expect(within(screen.getByRole("columnheader", { name: "State" })).getByRole("button")).toBeTruthy();
  });

  test("a readOnly field is never an inline input, even on an editable column", async () => {
    await open({ ...baseView, columns: [{ field: "sid", editable: true }, { field: "body", editable: true }] });
    fireEvent.click(within(screen.getAllByRole("row")[1]!).getAllByRole("button", { name: "Edit" })[0]!);
    const row = screen.getAllByRole("row")[1]!;
    await waitFor(() => expect(within(row).getByRole("textbox", { name: "Body" })).toBeTruthy());
    expect(within(row).queryByRole("textbox", { name: "Session id" })).toBeNull();
    expect(within(row).getByText("s1") ?? within(row).getByText("s2")).toBeTruthy();
  });

  test("saving an edit of a record that carries a served readOnly id succeeds", async () => {
    const db = await open({ ...baseView, columns: [{ field: "sid" }, { field: "body", editable: true }] });
    fireEvent.click(within(screen.getAllByRole("row")[1]!).getByRole("button", { name: "Edit" }));
    const input = await within(screen.getAllByRole("row")[1]!).findByRole("textbox", { name: "Body" });
    fireEvent.change(input, { target: { value: "changed" } });
    fireEvent.click(within(screen.getAllByRole("row")[1]!).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Body" })).toBeNull());
    const page = await db.find("note", {});
    expect(page.items.map((r) => r.values["body"])).toContain("changed");
  });
});

describe("page notice (RFC 0010 item 7)", () => {
  const ent: EntityDocument = { kind: "entity", specVersion: 1, id: "n", revision: 1, fields: [{ id: "t", type: "text", label: "T" }] };
  const view: TableView = { kind: "table", specVersion: 1, id: "ns", entity: "n", revision: 1, dataSource: "default", columns: [{ field: "t" }], pageSize: 1 };

  test("shows the server's notice in a polite status region, replaces it per page and drops it when absent", async () => {
    const db = createMemoryAdapter();
    await db.create("n", { t: "a" }, { entityRevision: 1 });
    await db.create("n", { t: "b" }, { entityRevision: 1 });
    const notices = [{ tone: "warning" as const, text: "Served without vector search." }, undefined];
    let call = 0;
    const adapter = { ...db, find: async (...args: Parameters<typeof db.find>) => {
      const page = await db.find(...args);
      const notice = notices[call++];
      return notice === undefined ? page : { ...page, notice };
    } };
    render(<TableRenderer entity={ent} view={view} registry={mockRegistry} dataSources={new Map([["default", adapter]])} />);
    const el = await screen.findByText("Served without vector search.");
    expect(el.getAttribute("role")).toBe("status");
    expect(el.getAttribute("data-tone")).toBe("warning");
    expect(el.closest("[data-testid$='-notice']")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() => expect(screen.queryByText("Served without vector search.")).toBeNull());
    expect(document.querySelector("[data-yadad-page-notice]")).toBeNull();
  });

});

describe("a sort key that goes through a reference field (card 116)", () => {
  const routine: EntityDocument = { kind: "entity", specVersion: 0, id: "routine", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }] };
  const session: EntityDocument = {
    kind: "entity",
    specVersion: 0,
    id: "session",
    revision: 1,
    fields: [
      { id: "name", type: "text", label: "Name" },
      { id: "routine", type: "reference", label: "Routine", entity: "routine" },
    ],
  };
  const view: TableView = {
    kind: "table",
    specVersion: 0,
    id: "sessions",
    entity: "session",
    revision: 1,
    dataSource: "default",
    columns: [{ field: "name" }, { field: "routine" }],
    sort: [{ field: "name", via: "routine", dir: "asc" }],
  };

  async function setupVia(): Promise<void> {
    const db = createMemoryAdapter({ entities: new Map([["routine", routine], ["session", session]]) });
    const alpha = await db.create("routine", { name: "Alpha" }, { entityRevision: 1 });
    const beta = await db.create("routine", { name: "Beta" }, { entityRevision: 1 });
    await db.create("session", { name: "s1", routine: beta.id }, { entityRevision: 1 });
    await db.create("session", { name: "s2", routine: alpha.id }, { entityRevision: 1 });
    render(<TableRenderer entity={session} view={view} registry={mockRegistry} dataSources={new Map([["default", db]])} />);
    await screen.findAllByRole("row");
    await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
  }

  /** Name of each body row, top to bottom. */
  const names = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0]?.textContent);

  const header = (label: string) => screen.getByRole("columnheader", { name: new RegExp(`^${label}`) });

  test("renders rows in the order the referenced record's field gives", async () => {
    await setupVia();
    // s2 points at Alpha, s1 at Beta: Alpha sorts first.
    expect(names()).toEqual(["s2", "s1"]);
  });

  test("the via key does not mark the same-named column header active", async () => {
    await setupVia();
    // The Name column sorts the session's own name; the via key sorts the routine's name.
    expect(header("Name").getAttribute("aria-sort")).toBeNull();
  });

  test("clicking the Name header after a via sort starts ascending", async () => {
    await setupVia();
    fireEvent.click(within(header("Name")).getByRole("button"));
    await waitFor(() => expect(header("Name").getAttribute("aria-sort")).toBe("ascending"));
    // Card 127: the header marks itself at once; the rows re-sort when the new read lands.
    await waitFor(() => expect(names()).toEqual(["s1", "s2"]));
  });
});
