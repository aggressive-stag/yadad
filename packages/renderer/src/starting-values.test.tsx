// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { RecordValidationError } from "@yadad/core";
import type { DashboardView, DataAdapter, EntityDocument, FormView, ParamValues, TableView, ViewDocument } from "@yadad/core";
import { createDraftStore, createMemoryAdapter } from "@yadad/runtime";
import type { DraftStorage } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test, vi } from "vitest";
import { DashboardRenderer } from "./dashboard-renderer.js";
import type { DocumentSet } from "./document-set.js";
import { FormRenderer } from "./form-renderer.js";
import type { FormRendererProps } from "./form-renderer.js";
import { TableRenderer } from "./table-renderer.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "task",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "list", type: "text", label: "List", maxLength: 5 },
    { id: "status", type: "select", label: "Status", options: { source: "static", values: ["open", "done"] } },
    { id: "due", type: "date", label: "Due" },
    { id: "owner", type: "text", label: "Owner" },
  ],
};

/** "list" comes from a param and is not on the form; "status" is, with a constant. */
const hidden: FormView = {
  kind: "form",
  specVersion: 10,
  id: "add",
  entity: "task",
  revision: 1,
  dataSource: "default",
  params: [{ id: "list", label: "List", type: "text" }],
  initial: [{ field: "list", value: { param: "list" } }, { field: "status", value: "open" }],
  sections: [{ id: "main", items: [{ field: "title" }, { field: "status" }] }],
};
/** The same value on a field the person sees. */
const shown: FormView = { ...hidden, sections: [{ id: "main", items: [{ field: "title" }, { field: "list" }, { field: "status" }] }] };

const memoryStorage = (): DraftStorage & { readonly data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};
const draftsOn = (storage = memoryStorage(), debounceMs = 0) => ({ storage, drafts: { store: createDraftStore(storage, { scope: "u" }), debounceMs } });

function mount(view: FormView, params: ParamValues | undefined, extra: Partial<FormRendererProps> = {}, db: DataAdapter = createMemoryAdapter()) {
  const element = (p: ParamValues | undefined, more: Partial<FormRendererProps> = {}) => (
    <FormRenderer entity={entity} view={view} registry={mockRegistry} dataSources={new Map([["default", db]])} {...(p ? { params: p } : {})} {...extra} {...more} />
  );
  const out = render(element(params));
  return { db, ...out, to: (p: ParamValues | undefined, more: Partial<FormRendererProps> = {}) => out.rerender(element(p, more)) };
}

const input = (label: string, root: HTMLElement = document.body): HTMLInputElement => within(root).getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string, root?: HTMLElement): void => void fireEvent.change(input(label, root), { target: { value } });
const save = async (root: HTMLElement = document.body): Promise<void> => {
  await act(async () => void fireEvent.click(within(root).getByRole("button", { name: /^(Save|Add)$/ })));
};
const all = async (db: DataAdapter) => (await db.find("task", { page: { offset: 0, limit: 50 } })).items.map((r) => r.values);
const note = (): string | null => document.querySelector("[data-yadad-form-set-aside]")?.textContent ?? null;

describe("starting values", () => {
  test("a hidden one is saved with the record, and the next record starts from them again", async () => {
    const { db } = mount(hidden, { list: "l1" });
    expect(input("Status").value).toBe("open");
    expect(screen.queryByLabelText("List")).toBeNull();
    type("Title", "Milk");
    type("Status", "done");
    await save();
    expect(input("Title").value).toBe("");
    expect(input("Status").value).toBe("open");
    type("Title", "Eggs");
    await save();
    expect(await all(db)).toEqual([{ title: "Milk", list: "l1", status: "done" }, { title: "Eggs", list: "l1", status: "open" }]);
  });

  test("alone they are not unsaved input, and neither is one changed and put back", async () => {
    const { storage, drafts } = draftsOn();
    const view = mount(shown, { list: "l1" }, { drafts });
    type("Status", "done");
    await waitFor(() => expect(storage.data.size).toBe(1));
    type("Status", "open");
    type("List", "x");
    type("List", "l1");
    await waitFor(() => expect(storage.data.size).toBe(0));
    view.to({ list: "l2" });
    expect(input("List").value).toBe("l2"); // untouched again, so it follows the param
    expect(note()).toBeNull();
  });

  test("on the form, one follows the param until the person changes the field", () => {
    const view = mount(shown, { list: "l1" });
    type("Title", "Milk");
    view.to({ list: "l2" });
    expect(input("List").value).toBe("l2");
    expect(input("Title").value).toBe("Milk");
    type("List", "mine");
    view.to({ list: "l3" });
    expect(input("List").value).toBe("mine");
  });

  test("an emptied one stays empty, and is not sent", async () => {
    const { db } = mount(shown, { list: "l1" });
    type("Title", "Milk");
    type("Status", "");
    expect(input("Status").value).toBe("");
    await save();
    expect(await all(db)).toEqual([{ title: "Milk", list: "l1" }]);
  });

  test.each([["with a draft store", true], ["without one", false]])("%s, a hidden value that changes sets typed input aside until it returns", async (_name, stored) => {
    const extra = stored ? { drafts: draftsOn().drafts } : {};
    const view = mount(hidden, { list: "l1" }, extra);
    type("Title", "for one");
    view.to({ list: "l2" });
    expect(input("Title").value).toBe("");
    expect(note()).toContain("List");
    type("Title", "for two");
    view.to({ list: "l1" });
    expect(input("Title").value).toBe("for one");
    await save();
    expect(input("Title").value).toBe("");
    view.to({ list: "l2" });
    expect(input("Title").value).toBe("for two");
    await save();
    view.to({ list: "l1" });
    expect(input("Title").value).toBe("");
    expect(await all(view.db)).toEqual([{ title: "for one", list: "l1", status: "open" }, { title: "for two", list: "l2", status: "open" }]);
  });

  test("input typed within the debounce is kept under the value it was typed for", () => {
    const { storage, drafts } = draftsOn(memoryStorage(), 10_000);
    const view = mount(hidden, { list: "l1" }, { drafts });
    type("Title", "quick");
    view.to({ list: "l2" });
    expect([...storage.data.keys()]).toEqual(['yadad:draft:u:add:new:[["list","l1"]]']);
    expect(input("Title").value).toBe("");
  });

  test("a missing required param hides the form, and another value does not receive what was typed", () => {
    const view = mount(hidden, { list: "l1" });
    type("Title", "Milk");
    view.to({});
    view.to({ list: "l2" });
    expect(input("Title").value).toBe("");
    view.to({ list: "l1" });
    expect(input("Title").value).toBe("Milk");
  });

  test("a draft comes back after a reload under its own value only", () => {
    const { drafts } = draftsOn();
    const first = mount(hidden, { list: "l1" }, { drafts });
    type("Title", "Milk");
    first.unmount();
    const other = mount(hidden, { list: "l2" }, { drafts });
    expect(input("Title").value).toBe("");
    other.unmount();
    mount(hidden, { list: "l1" }, { drafts });
    expect(input("Title").value).toBe("Milk");
    expect(screen.getByText(/Restored unsaved changes/)).toBeTruthy();
  });

  test("a draft from a version without starting values: kept under 'new', never given to another list", () => {
    const { drafts, storage } = draftsOn();
    drafts.store.save("add", undefined, { values: { title: "old", list: "typed" }, entityRevision: 1, savedAt: 1 });
    const before = storage.data.size;
    const view = mount(hidden, { list: "l1" }, { drafts });
    expect(input("Title").value).toBe("");
    expect(storage.data.size).toBe(before);
    view.unmount();
    // A form whose value is on screen keeps the usual key: the old draft loads, what was typed wins.
    mount(shown, { list: "l1" }, { drafts });
    expect(input("Title").value).toBe("old");
    expect(input("List").value).toBe("typed");
    expect(input("Status").value).toBe("open");
  });

  test("an old draft's value for a field that left the form does not replace the hidden starting value", async () => {
    const { drafts } = draftsOn();
    drafts.store.save("add", undefined, { values: { title: "old", status: "done" }, entityRevision: 1, savedAt: 1 });
    const view: FormView = { ...hidden, params: [{ id: "list", label: "List", type: "text", optional: true }], sections: [{ id: "main", items: [{ field: "title" }] }] };
    const { db } = mount(view, {}, { drafts });
    await save();
    expect(await all(db)).toEqual([{ title: "old", status: "open" }]);
  });

  test("a draft whose starting value has changed since: untouched fields take the new one", () => {
    const { drafts } = draftsOn();
    const first = mount(shown, { list: "l1" }, { drafts });
    type("Title", "Milk");
    first.unmount();
    mount({ ...shown, initial: [{ field: "list", value: { param: "list" } }, { field: "status", value: "done" }] }, { list: "l2" }, { drafts });
    expect(input("Title").value).toBe("Milk");
    expect(input("List").value).toBe("l2");
    expect(input("Status").value).toBe("done");
  });

  test("two forms of one view on a page: each keeps to its own list, and neither clears the other's draft", async () => {
    const { drafts, storage } = draftsOn();
    const db = createMemoryAdapter();
    const element = (view: FormView) => (
      <>
        {["l1", "l2"].map((list) => (
          <div key={list} data-testid={list}>
            <FormRenderer entity={entity} view={view} registry={mockRegistry} dataSources={new Map([["default", db]])} params={{ list }} drafts={drafts} />
          </div>
        ))}
      </>
    );
    const page = render(element(hidden));
    const [one, two] = [screen.getByTestId("l1"), screen.getByTestId("l2")];
    type("Title", "one", one);
    type("Title", "two", two);
    await waitFor(() => expect(storage.data.size).toBe(2));
    await save(one);
    expect(input("Title", two).value).toBe("two");
    expect(storage.data.size).toBe(1);
    expect(await all(db)).toEqual([{ title: "one", list: "l1", status: "open" }]);
    page.unmount();
    storage.data.clear();

    // One shared key (the value is on screen): typing and deleting in one form leaves the other's draft.
    render(element(shown));
    type("Title", "kept", screen.getByTestId("l1"));
    await waitFor(() => expect(storage.data.size).toBe(1));
    type("Title", "kept too", screen.getByTestId("l2"));
    await waitFor(() => expect([...storage.data.values()][0]).toContain("kept too"));
    type("Title", "x", screen.getByTestId("l1"));
    type("Title", "", screen.getByTestId("l1"));
    await new Promise((r) => setTimeout(r, 20));
    expect([...storage.data.values()][0]).toContain("kept too");
  });

  test.each(["answers", "is refused"])("a save still out when the value changes, that %s", async (outcome) => {
    const db = createMemoryAdapter();
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    const create: DataAdapter["create"] = async (...args) => {
      await gate;
      if (outcome === "is refused") throw new RecordValidationError("No.", [{ path: "", code: "invalid-value", message: "No.", hint: "" }]);
      return db.create(...args);
    };
    const onSaved = vi.fn();
    const { drafts, storage } = draftsOn();
    const view = mount(hidden, { list: "l1" }, { drafts, onSaved }, { ...db, create });
    type("Title", "for one");
    await save();
    view.to({ list: "l2" });
    type("Title", "for two");
    await act(async () => finish());
    expect(input("Title").value).toBe("for two");
    if (outcome === "answers") {
      expect(onSaved).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(storage.data.size).toBe(1));
      view.to({ list: "l1" });
      expect(input("Title").value).toBe("");
    } else {
      await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("was not saved"));
      view.to({ list: "l1" });
      expect(input("Title").value).toBe("for one");
    }
  });

  test("what is typed while a save is out stays", async () => {
    const db = createMemoryAdapter();
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    mount(hidden, { list: "l1" }, {}, { ...db, create: async (...args) => (await gate, db.create(...args)) });
    type("Title", "first");
    await save();
    type("Title", "second");
    await act(async () => finish());
    expect(input("Title").value).toBe("second");
  });

  test("relative values are counted when the form opens and after a save, not at midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 27, 23, 59));
    const view: FormView = { ...hidden, params: [{ id: "day", label: "Day", type: "date", default: { daysFromToday: 0 } }], initial: [{ field: "due", value: { param: "day" } }, { field: "owner", value: { daysFromToday: 1 } as never }], sections: [{ id: "main", items: [{ field: "title" }, { field: "due" }] }] };
    const entityWithDate: EntityDocument = { ...entity, fields: entity.fields.map((f) => (f.id === "owner" ? { id: "owner", type: "date", label: "Owner" } : f)) };
    const db = createMemoryAdapter();
    render(<FormRenderer entity={entityWithDate} view={view} registry={mockRegistry} dataSources={new Map([["default", db]])} />);
    type("Title", "late");
    vi.setSystemTime(new Date(2026, 11, 28, 0, 1));
    fireEvent(document, new Event("visibilitychange"));
    expect(input("Due").value).toBe("2026-12-27");
    await save();
    expect(input("Due").value).toBe("2026-12-28");
    expect(await all(db)).toEqual([{ title: "late", due: "2026-12-27", owner: "2026-12-28" }]);
  });

  test("a relative default passed down by a dashboard does not set typed input aside at midnight", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 27, 23, 59));
    const day = [{ id: "day", label: "Day", type: "date", default: { daysFromToday: 0 } }] as const;
    const form: FormView = { ...hidden, params: day, initial: [{ field: "due", value: { param: "day" } }], sections: [{ id: "main", items: [{ field: "title" }] }] };
    const dashboard: DashboardView = { kind: "dashboard", specVersion: 10, id: "home", revision: 1, params: day, tabs: [{ id: "t", title: "T", items: [{ id: "a", x: 0, y: 0, w: 12, h: 1, widget: "view", view: "add" }] }] };
    const documents: DocumentSet = { entities: new Map([["task", entity]]), views: new Map<string, ViewDocument>([["add", form], ["home", dashboard]]) };
    render(<DashboardRenderer dashboard={dashboard} documents={documents} registry={mockRegistry} dataSources={new Map([["default", createMemoryAdapter()]])} />);
    type("Title", "late");
    vi.setSystemTime(new Date(2026, 11, 28, 0, 1));
    act(() => void fireEvent(document, new Event("visibilitychange")));
    expect(input("Title").value).toBe("late");
  });

  test("a hidden value that breaks the field's rules refuses the save and says whose it is", async () => {
    const { db } = mount(hidden, { list: "far too long" });
    type("Title", "Milk");
    await save();
    expect(screen.getByRole("alert").textContent).toContain('"List" was set when this form opened and is not on it: must be at most 5 characters');
    expect(input("Title").value).toBe("Milk");
    expect(await all(db)).toEqual([]);
  });

  test("one the viewer can never see is not sent", async () => {
    const view: FormView = { ...hidden, sections: [{ id: "main", items: [{ field: "title" }, { field: "status", visibleWhen: { op: "viewerIn", fact: "role", values: ["lead"] } }] }] };
    const { db } = mount(view, { list: "l1" }, { viewer: { facts: [{ fact: "role", value: "guest" }] } });
    type("Title", "Milk");
    await save();
    expect(await all(db)).toEqual([{ title: "Milk", list: "l1" }]);
  });

  test("a batch composer starts every row from them and keeps rows per hidden value", async () => {
    const view = mount({ ...hidden, repeat: "batch" }, { list: "l1" });
    const titles = () => screen.getAllByLabelText("Title") as HTMLInputElement[];
    fireEvent.change(titles()[0]!, { target: { value: "a" } });
    fireEvent.click(screen.getByRole("button", { name: "+ another" }));
    fireEvent.change(titles()[1]!, { target: { value: "b" } });
    view.to({ list: "l2" });
    expect(titles().map((t) => t.value)).toEqual([""]);
    view.to({ list: "l1" });
    expect(titles().map((t) => t.value)).toEqual(["a", "b"]);
    await save();
    expect(await all(view.db)).toEqual([{ title: "a", list: "l1", status: "open" }, { title: "b", list: "l1", status: "open" }]);
    expect((screen.getAllByLabelText("Status") as HTMLSelectElement[]).map((s) => s.value)).toEqual(["open"]);
  });

  test("editing a record ignores them and waits for no param only they read", async () => {
    const db = createMemoryAdapter();
    const record = await db.create("task", { title: "Alpha" }, { entityRevision: 1 });
    mount(hidden, undefined, { record }, db);
    expect(input("Title").value).toBe("Alpha");
    expect(input("Status").value).toBe("");
    type("Title", "Beta");
    await save();
    expect(await all(db)).toEqual([{ title: "Beta" }]);
  });

  test("a table's add form starts from the table's param", async () => {
    const table: TableView = { kind: "table", specVersion: 10, id: "tasks", entity: "task", revision: 1, dataSource: "default", params: [{ id: "list", label: "List", type: "text" }], columns: [{ field: "title" }], filter: { op: "eq", field: "list", value: { param: "list" } }, addForm: "add" };
    const documents: DocumentSet = { entities: new Map([["task", entity]]), views: new Map<string, ViewDocument>([["add", hidden], ["tasks", table]]) };
    const db = createMemoryAdapter();
    render(<TableRenderer entity={entity} view={table} documents={documents} registry={mockRegistry} dataSources={new Map([["default", db]])} params={{ list: "l1" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add task" }));
    type("Title", "Milk");
    await save(document.querySelector<HTMLElement>("[data-yadad-add-form]")!);
    expect(await all(db)).toEqual([{ title: "Milk", list: "l1", status: "open" }]);
  });
});
