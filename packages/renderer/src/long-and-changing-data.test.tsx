// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DataAdapter, EntityDocument, FormView, TableView } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import type { Draft, DraftStore } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test, vi } from "vitest";
import { FormRenderer } from "./form-renderer.js";
import { SubRecordChecklist } from "./sub-records.js";
import { TableRenderer } from "./table-renderer.js";

afterEach(cleanup);

// What happens next: the data changes under an open view, or is longer than one page.

const meta = { entityRevision: 1 };
const task: EntityDocument = { kind: "entity", specVersion: 8, id: "task", revision: 1, fields: [{ id: "title", type: "text", label: "Title" }] };
const table = (over: Partial<TableView> = {}): TableView => ({ kind: "table", specVersion: 8, id: "tasks", revision: 1, entity: "task", dataSource: "db", title: "Tasks", columns: [{ field: "title", editable: true }], ...over });
const sources = (db: DataAdapter) => new Map([["db", db]]);

describe("a table whose data changes", () => {
  test("leaves a page that no longer exists for the last one that does", async () => {
    const db = createMemoryAdapter();
    for (const title of ["one", "two", "three"]) await db.create("task", { title }, meta);
    const props = { entity: task, view: table({ pageSize: 2 }), registry: mockRegistry, dataSources: sources(db) };
    const { rerender } = render(<TableRenderer {...props} reloadKey={0} />);
    await screen.findByText("one");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("three");
    const last = (await db.find("task", {})).items.find((r) => r.values["title"] === "three")!;
    await db.delete("task", last.id, meta);
    rerender(<TableRenderer {...props} reloadKey={1} />);
    expect(await screen.findByText("one")).toBeTruthy();
    expect(screen.queryByText("No records yet.")).toBeNull();
  });

  test("after a conflict, editing again starts from the new version and saves", async () => {
    const db = createMemoryAdapter();
    const made = await db.create("task", { title: "mine" }, meta);
    render(<TableRenderer entity={task} view={table()} registry={mockRegistry} dataSources={sources(db)} />);
    await screen.findByText("mine");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await db.update("task", made.id, { title: "theirs" }, { ...meta, baseVersion: made.version });
    const type = (value: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value } });
    type("again");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/changed elsewhere/);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByText("theirs");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    type("again");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("again");
    expect((await db.findOne("task", made.id))?.values["title"]).toBe("again");
  });

  test("a changed sort in the document applies to a table already on screen", async () => {
    const db = createMemoryAdapter();
    for (const title of ["b", "a", "c"]) await db.create("task", { title }, meta);
    const props = { entity: task, registry: mockRegistry, dataSources: sources(db) };
    const shown = () => screen.getAllByRole("row").slice(1).map((r) => within(r).getByText(/^[abc]$/).textContent);
    const { rerender } = render(<TableRenderer {...props} view={table({ sort: [{ field: "title", dir: "asc" }] })} />);
    await waitFor(() => expect(shown()).toEqual(["a", "b", "c"]));
    rerender(<TableRenderer {...props} view={table({ sort: [{ field: "title", dir: "desc" }] })} />);
    await waitFor(() => expect(shown()).toEqual(["c", "b", "a"]));
  });
});

test("reference colours are loaded for every page, not only the first", async () => {
  const person: EntityDocument = { kind: "entity", specVersion: 8, id: "person", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }, { id: "tint", type: "text", label: "Tint" }] };
  const job: EntityDocument = { kind: "entity", specVersion: 8, id: "job", revision: 1, fields: [{ id: "who", type: "reference", label: "Who", entity: "person", colorFrom: "tint" }] };
  const db = createMemoryAdapter();
  for (const [name, tint] of [["Ada", "#110000"], ["Bo", "#220000"]] as const) {
    const p = await db.create("person", { name, tint }, meta);
    await db.create("job", { who: p.id }, meta);
  }
  const Display = mockRegistry.fields.reference.Display;
  const seen = vi.fn();
  const registry = { ...mockRegistry, fields: { ...mockRegistry.fields, reference: { ...mockRegistry.fields.reference, Display: (props: Parameters<typeof Display>[0]) => { seen(props.label, props.color); return Display(props); } } } };
  render(<TableRenderer entity={job} view={{ ...table(), entity: "job", columns: [{ field: "who" }], pageSize: 1 }} registry={registry} dataSources={sources(db)} entities={new Map([["person", person]])} />);
  await waitFor(() => expect(seen).toHaveBeenCalledWith("Ada", "#110000"));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(() => expect(seen).toHaveBeenCalledWith("Bo", "#220000"));
});

describe("a checklist", () => {
  const step: EntityDocument = {
    kind: "entity", specVersion: 8, id: "step", revision: 1,
    fields: [{ id: "task", type: "reference", label: "Task", entity: "task" }, { id: "title", type: "text", label: "Step" }, { id: "done", type: "boolean", label: "Done" }, { id: "ord", type: "number", label: "Order" }],
  };
  const parent = { id: "t1", entityId: "task", entityRevision: 1, version: "1", values: {} };
  const show = (db: DataAdapter) => render(
    <SubRecordChecklist entity={task} sub={{ entity: "step", via: "task", titleField: "title", doneField: "done", orderField: "ord" }} registry={mockRegistry} adapter={db} entities={new Map([["step", step]])} parent={parent} />,
  );

  test("shows more than the protocol's default page, in order", async () => {
    const db = createMemoryAdapter();
    for (let i = 60; i > 0; i--) await db.create("step", { task: "t1", title: `Step ${i}`, done: false, ord: i }, meta);
    show(db);
    await screen.findByText("Step 60");
    expect(screen.getAllByRole("row")).toHaveLength(61);
    expect(within(screen.getAllByRole("row")[1]!).getByText("Step 1")).toBeTruthy();
    expect(screen.queryByText(/Showing the first/)).toBeNull();
  });

  test("says when it was cut", async () => {
    const db = createMemoryAdapter();
    await db.create("step", { task: "t1", title: "Only", done: false, ord: 1 }, meta);
    show({ ...db, find: async (e, q) => ({ ...(await db.find(e, q)), total: 900 }) });
    expect(await screen.findByText("Showing the first 1 rows.")).toBeTruthy();
  });

  test("opens a row for editing with its title in the box, and recovers from a conflict", async () => {
    const db = createMemoryAdapter();
    const made = await db.create("step", { task: "t1", title: "Write", done: false, ord: 1 }, meta);
    show(db);
    fireEvent.click(await screen.findByRole("button", { name: "Write" }));
    const box = () => within(screen.getAllByRole("row")[1]!).getByRole("textbox") as HTMLInputElement;
    expect(box().value).toBe("Write");
    await db.update("step", made.id, { done: true }, { ...meta, baseVersion: made.version });
    const find = vi.spyOn(db, "find");
    fireEvent.change(box(), { target: { value: "Rewrite" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/changed elsewhere/);
    await waitFor(() => expect(find).toHaveBeenCalled());
    expect(box().value).toBe("Rewrite"); // what was typed is still there
    await find.mock.results[0]!.value;
    // The save goes under the version the edit holds until the person asks for the newer one (card 110o).
    fireEvent.click(await screen.findByRole("button", { name: "Load the latest version" }));
    await screen.findByText(/Loaded the latest version/);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved Rewrite.");
  });
});

test("a form handed another record keeps both records' drafts", async () => {
  const drafts = new Map<string, Draft>();
  const key = (view: string, id?: string) => `${view}/${id ?? ""}`;
  const store: DraftStore = { load: (v: string, id?: string) => drafts.get(key(v, id)), save: (v: string, id: string | undefined, d: Draft) => void drafts.set(key(v, id), d), clear: (v: string, id?: string) => void drafts.delete(key(v, id)) } as unknown as DraftStore;
  const form: FormView = { kind: "form", specVersion: 8, id: "edit", revision: 1, entity: "task", dataSource: "db", sections: [{ id: "main", items: [{ field: "title" }] }] };
  const record = (id: string) => ({ id, entityId: "task", entityRevision: 1, version: "1", values: { title: id } });
  store.save("edit", "B", { values: { title: "B, unsaved" }, entityRevision: 1, savedAt: 1, recordVersion: "1" });
  const props = { entity: task, view: form, registry: mockRegistry, dataSources: sources(createMemoryAdapter()), drafts: { store, debounceMs: 1 } };
  const { rerender } = render(<FormRenderer {...props} record={record("A")} />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "A, unsaved" } });
  await waitFor(() => expect(drafts.get("edit/A")?.values).toEqual({ title: "A, unsaved" }));
  rerender(<FormRenderer {...props} record={record("B")} />);
  expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("B, unsaved");
  await new Promise((r) => setTimeout(r, 30));
  expect(drafts.get("edit/B")?.values).toEqual({ title: "B, unsaved" });
  expect(drafts.get("edit/A")?.values).toEqual({ title: "A, unsaved" });
});
