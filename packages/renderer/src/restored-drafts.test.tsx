// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import type { DataAdapter, DataRecord, EntityDocument, FormView, RecordValues, TableView, ViewDocument } from "@yadad/core";
import { createDraftStore, createMemoryAdapter } from "@yadad/runtime";
import type { Draft, DraftStorage, DraftStore } from "@yadad/runtime";
import { mockRegistry, waitForRows } from "@yadad/testing";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { DocumentSet } from "./document-set.js";
import { FormRenderer } from "./form-renderer.js";
import { SubRecordChecklist } from "./sub-records.js";
import { TableRenderer } from "./table-renderer.js";

// A draft restored over a record that someone else changed since (card 110u): their value is not
// replaced before the person has seen it.
afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "task",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "note", type: "text", label: "Note" },
    { id: "rank", type: "text", label: "Rank" },
  ],
};

const base = { specVersion: 10, entity: "task", revision: 1, dataSource: "default" } as const;
const sections = [{ id: "main", items: [{ field: "title" }, { field: "note" }, { field: "rank" }] }];
const form: FormView = { ...base, kind: "form", id: "task_edit", sections };
const recordForm: FormView = { ...base, kind: "form", id: "task_one", params: [{ id: "task", type: "reference", entity: "task", label: "Task", optional: true }], record: { param: "task" }, sections };
const rows: TableView = { ...base, kind: "table", id: "rows", columns: [{ field: "title", editable: true }, { field: "note", editable: true }] };
const dialog: TableView = { ...base, kind: "table", id: "tasks", columns: [{ field: "title" }], editForm: "task_edit" };
const documents: DocumentSet = { entities: new Map([[entity.id, entity]]), views: new Map<string, ViewDocument>([[form.id, form]]) };

type Kind = "form" | "dialog" | "record" | "row";
const viewIds: Record<Kind, string> = { form: "task_edit", dialog: "task_edit", record: "task_one", row: "rows" };

async function setup() {
  const db = createMemoryAdapter();
  const record = await db.create("task", { title: "Alpha", note: "first", rank: "1" }, { entityRevision: 1 });
  const data = new Map<string, string>();
  const storage: DraftStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
  const store = createDraftStore(storage, { scope: "t" });
  const update = vi.fn(db.update);
  const adapter: DataAdapter = { ...db, update };
  const now = async (): Promise<DataRecord> => (await db.findOne("task", record.id))!;
  /** Someone else writes. */
  const theirs = async (values: RecordValues): Promise<DataRecord> => db.update("task", record.id, values, { entityRevision: 1, baseVersion: (await now()).version });
  return { db, adapter, update, record, store, now, theirs };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** One visit to the place that edits the record: open it, and it restores what is stored. */
async function open(kind: Kind, s: Setup, store: DraftStore = s.store, adapter: DataAdapter = s.adapter) {
  const drafts = { store, debounceMs: 0 };
  const common = { entity, registry: mockRegistry, dataSources: new Map([["default", adapter]]), drafts };
  const record = await s.now();
  const view = render(
    kind === "form" ? <FormRenderer {...common} view={form} record={record} />
      : kind === "record" ? <FormRenderer {...common} view={recordForm} params={{ task: record.id }} />
        : <TableRenderer {...common} view={kind === "row" ? rows : dialog} documents={documents} />,
  );
  const q = within(view.container);
  if (kind === "dialog" || kind === "row") {
    await waitForRows(view.container);
    fireEvent.click(q.getByRole("button", { name: kind === "row" ? "Edit" : /^Edit / }));
  }
  if (kind === "record") await q.findByTestId("input-title");
  const input = (field: string): HTMLInputElement =>
    (kind === "row" ? view.container.querySelector(`input[id$="-${record.id}-${field}"]`) : q.getByTestId(`input-${field}`)) as HTMLInputElement;
  return {
    ...view,
    q,
    input,
    type: (field: string, value: string) => fireEvent.change(input(field), { target: { value } }),
    text: () => view.container.textContent ?? "",
    save: async () => {
      await act(async () => {
        fireEvent.click(q.getByRole("button", { name: "Save" }));
      });
    },
    load: async () => {
      await act(async () => {
        fireEvent.click(q.getByRole("button", { name: "Load the latest version" }));
      });
    },
    hasLoad: () => q.queryByRole("button", { name: "Load the latest version" }) !== null,
  };
}

/** Types into a place, waits for the draft, and leaves. */
async function leaveDraft(kind: Kind, s: Setup, typed: Record<string, string>, store: DraftStore = s.store) {
  const first = await open(kind, s, store);
  for (const [field, value] of Object.entries(typed)) first.type(field, value);
  await waitFor(() => expect(Object.keys(store.load(viewIds[kind], s.record.id)?.values ?? {})).toEqual(Object.keys(typed)));
  first.unmount();
}

/** A draft as released versions wrote it: no word on what the fields held. */
const released = (values: RecordValues, recordVersion?: string): Draft => ({ values, entityRevision: 1, savedAt: Date.now(), ...(recordVersion !== undefined ? { recordVersion } : {}) });

describe.each<Kind>(["form", "dialog", "record", "row"])("a restored draft: %s", (kind) => {
  test("does not replace a change to the same field before the person has seen it", async () => {
    const s = await setup();
    await leaveDraft(kind, s, { title: "Mine" });
    await s.theirs({ title: "Theirs" });
    const again = await open(kind, s);
    expect(again.input("title").value).toBe("Mine");
    expect(again.text()).toContain("Someone else changed this since you typed");
    expect(again.text()).toContain("Theirs");
    await again.save();
    expect(s.update).not.toHaveBeenCalled();
    expect((await s.now()).values["title"]).toBe("Theirs");
    await again.load();
    // Card 127: loading the latest version re-reads the record; the clash note and the new base land
    // only when that read does, so wait for it instead of saving into the race.
    await waitFor(() => expect(again.text()).toContain("Loaded the latest version"));
    expect(again.text()).toContain("Theirs");
    await again.save();
    await waitFor(async () => expect((await s.now()).values["title"]).toBe("Mine"));
  });

  test("takes over a change to another field quietly", async () => {
    const s = await setup();
    await leaveDraft(kind, s, { title: "Mine" });
    await s.theirs({ note: "their note" });
    const again = await open(kind, s);
    expect(again.text()).not.toMatch(/changed (this|elsewhere|since)/);
    expect(again.hasLoad()).toBe(false);
    await again.save();
    await waitFor(async () => expect((await s.now()).values).toMatchObject({ title: "Mine", note: "their note" }));
  });

  test("is no conflict where someone else set exactly what was typed", async () => {
    const s = await setup();
    await leaveDraft(kind, s, { title: "Mine" });
    await s.theirs({ title: "Mine" });
    const again = await open(kind, s);
    expect(again.input("title").value).toBe("Mine");
    expect(again.text()).not.toContain("Restored unsaved changes");
    expect(again.hasLoad()).toBe(false);
    expect(s.store.load(viewIds[kind], s.record.id)).toBeNull();
  });

  test("from a released version, over a changed record, asks about every field that differs", async () => {
    const s = await setup();
    s.store.save(viewIds[kind], s.record.id, released({ title: "Mine" }, s.record.version));
    await s.theirs({ note: "their note" });
    const again = await open(kind, s);
    expect(again.text()).toContain("cannot be told");
    expect(again.text()).toContain("Alpha");
    await again.save();
    expect(s.update).not.toHaveBeenCalled();
    await again.load();
    // Card 127: the re-read behind "Load the latest version" is a real read; wait for it before saving.
    await waitFor(() => expect(again.text()).toContain("Loaded the latest version"));
    await again.save();
    await waitFor(async () => expect((await s.now()).values).toMatchObject({ title: "Mine", note: "their note" }));
  });

  test("from a released version, over the record it was typed on, saves as before", async () => {
    const s = await setup();
    s.store.save(viewIds[kind], s.record.id, released({ title: "Mine" }, s.record.version));
    const again = await open(kind, s);
    expect(again.hasLoad()).toBe(false);
    await again.save();
    await waitFor(async () => expect((await s.now()).values["title"]).toBe("Mine"));
  });

  test("still asks after more typing and another visit, and twice over", async () => {
    const s = await setup();
    await leaveDraft(kind, s, { title: "Mine" });
    await s.theirs({ title: "Theirs" });
    const second = await open(kind, s);
    second.type("note", "my note");
    await waitFor(() => expect(s.store.load(viewIds[kind], s.record.id)?.values).toHaveProperty("note"));
    second.type("title", "Mine, more");
    await waitFor(() => expect(s.store.load(viewIds[kind], s.record.id)?.values["title"]).toBe("Mine, more"));
    second.unmount();
    (await open(kind, s)).unmount();
    const fourth = await open(kind, s);
    expect(fourth.text()).toContain("Theirs");
    await fourth.save();
    expect(s.update).not.toHaveBeenCalled();
  });

  test("has nothing to ask once the field is put back to what the record holds", async () => {
    const s = await setup();
    await leaveDraft(kind, s, { title: "Mine" });
    await s.theirs({ title: "Theirs" });
    const again = await open(kind, s);
    again.type("note", "my note");
    again.type("title", "Theirs");
    expect(again.hasLoad()).toBe(false);
    await again.save();
    await waitFor(async () => expect((await s.now()).values).toMatchObject({ title: "Theirs", note: "my note" }));
  });

  test("a custom store that keeps no earlier values is asked about rather than trusted", async () => {
    const s = await setup();
    const bare: DraftStore = {
      load: (f, r) => s.store.load(f, r),
      save: (f, r, { values, entityRevision, savedAt, recordVersion }) => s.store.save(f, r, { values, entityRevision, savedAt, ...(recordVersion !== undefined ? { recordVersion } : {}) }),
      clear: (f, r) => s.store.clear(f, r),
    };
    await leaveDraft(kind, s, { title: "Mine" }, bare);
    await s.theirs({ title: "Theirs" });
    const second = await open(kind, s, bare);
    second.type("note", "my note");
    await waitFor(() => expect(s.store.load(viewIds[kind], s.record.id)?.values).toHaveProperty("note"));
    second.unmount();
    const third = await open(kind, s, bare);
    await third.save();
    expect(s.update).not.toHaveBeenCalled();
    expect(third.text()).toContain("Theirs");
  });

  test("says so when the record is deleted before the latest version is loaded", async () => {
    const s = await setup();
    await leaveDraft(kind, s, { title: "Mine" });
    await s.theirs({ title: "Theirs" });
    const again = await open(kind, s);
    await s.db.delete("task", s.record.id, { entityRevision: 1, baseVersion: (await s.now()).version });
    await again.load();
    // Card 127: the re-read behind "Load the latest version" is a real read; the gone message lands with it.
    await waitFor(() => expect(again.text()).toContain("no longer exists"));
    expect(again.input("title").value).toBe("Mine");
  });
});

describe("a restored draft, further", () => {
  test("two tabs on one draft: what either leaves is compared again", async () => {
    const s = await setup();
    const a = await open("form", s);
    const b = await open("form", s);
    a.type("title", "from A");
    await waitFor(() => expect(s.store.load("task_edit", s.record.id)?.values).toEqual({ title: "from A" }));
    await s.theirs({ title: "Theirs" });
    b.type("note", "from B");
    await waitFor(() => expect(s.store.load("task_edit", s.record.id)?.values).toEqual({ note: "from B" }));
    a.type("title", "from A again");
    await waitFor(() => expect(s.store.load("task_edit", s.record.id)?.values).toEqual({ title: "from A again" }));
    a.unmount();
    b.unmount();
    const again = await open("form", s);
    expect(again.text()).toContain("Theirs");
    await again.save();
    expect(s.update).not.toHaveBeenCalled();
  });

  test("a field that may no longer be written is not asked about, and not sent", async () => {
    const s = await setup();
    await leaveDraft("form", s, { title: "Mine" });
    const changed = await s.theirs({ title: "Theirs" });
    s.db.findOne = async () => ({ ...changed, can: { update: true, fields: { title: false } } });
    const again = await open("form", s);
    expect(again.text()).toContain("You may not change this now");
    expect(again.text()).not.toContain("Someone else changed this since you typed");
    await again.save();
    expect(s.update).not.toHaveBeenCalled();
  });

  test("the record read again after the restore: a second change is what the note names", async () => {
    const s = await setup();
    await leaveDraft("record", s, { title: "Mine" });
    await s.theirs({ title: "Theirs" });
    const view = <FormRenderer entity={entity} view={recordForm} registry={mockRegistry} dataSources={new Map([["default", s.adapter]])} drafts={{ store: s.store, debounceMs: 0 }} params={{ task: s.record.id }} reloadKey={0} />;
    const shown = render(view);
    await within(shown.container).findByTestId("input-title");
    await s.theirs({ title: "Theirs, later" });
    shown.rerender(<FormRenderer {...view.props} reloadKey={1} />);
    await waitFor(() => expect(shown.container.textContent).toContain("Theirs, later"));
    await act(async () => {
      fireEvent.click(within(shown.container).getByRole("button", { name: "Save" }));
    });
    expect(s.update).not.toHaveBeenCalled();
  });
});

describe("kept in memory only", () => {
  const item: EntityDocument = { kind: "entity", specVersion: 10, id: "item", revision: 1, fields: [{ id: "owner", type: "reference", label: "Task", entity: "task" }, { id: "title", type: "text", label: "Item" }, { id: "done", type: "boolean", label: "Done" }] };

  test("a checklist row's edit, with the list read again, does not replace a newer title", async () => {
    const s = await setup();
    const row = await s.db.create("item", { owner: s.record.id, title: "Seeds", done: false }, { entityRevision: 1 });
    const sub = { entity: "item", via: "owner", titleField: "title", doneField: "done" };
    const checklist = (reloadKey: number) => <SubRecordChecklist entity={entity} sub={sub} registry={mockRegistry} adapter={s.adapter} entities={new Map([["task", entity], ["item", item]])} parent={s.record} reloadKey={reloadKey} />;
    const shown = render(checklist(0));
    const q = within(shown.container);
    await waitFor(() => expect(shown.container.textContent).toContain("Seeds"));
    fireEvent.click(await q.findByRole("button", { name: "Seeds" }));
    fireEvent.change(q.getByDisplayValue("Seeds"), { target: { value: "Mine" } });
    await s.db.update("item", row.id, { title: "Theirs" }, { entityRevision: 1, baseVersion: row.version });
    shown.rerender(checklist(1));
    await act(async () => {
      fireEvent.click(q.getByRole("button", { name: /Save/ }));
    });
    expect((await s.db.findOne("item", row.id))?.values["title"]).toBe("Theirs");
    expect(q.getByRole("button", { name: "Load the latest version" })).toBeTruthy();
  });

  test("a row edit set aside under another param value does not replace a newer title", async () => {
    const s = await setup();
    const filtered: TableView = { ...rows, params: [{ id: "rank", type: "text", label: "Rank", default: "1" }], filter: { op: "eq", field: "rank", value: { param: "rank" } } };
    const table = (rank: string) => <TableRenderer entity={entity} view={filtered} registry={mockRegistry} dataSources={new Map([["default", s.adapter]])} params={{ rank }} />;
    const shown = render(table("1"));
    const q = within(shown.container);
    await waitForRows(shown.container);
    fireEvent.click(q.getByRole("button", { name: "Edit" }));
    fireEvent.change(shown.container.querySelector(`input[id$="-${s.record.id}-title"]`)!, { target: { value: "Mine" } });
    shown.rerender(table("2"));
    await waitFor(() => expect(shown.container.querySelector("input")).toBeNull());
    await s.theirs({ title: "Theirs" });
    shown.rerender(table("1"));
    await waitFor(() => expect(shown.container.querySelector(`input[id$="-${s.record.id}-title"]`)).not.toBeNull());
    await act(async () => {
      fireEvent.click(q.getByRole("button", { name: "Save" }));
    });
    expect((await s.now()).values["title"]).toBe("Theirs");
  });
});
