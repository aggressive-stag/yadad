// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DataAdapter, DataRecord, EntityDocument, FieldValue, FormView, TableView } from "@yadad/core";
import { createDraftStore, createMemoryAdapter } from "@yadad/runtime";
import type { DraftStorage } from "@yadad/runtime";
import { mockRegistry, waitForRows } from "@yadad/testing";
import { afterEach, describe, expect, test, vi } from "vitest";
import { FormRenderer } from "./form-renderer.js";
import { TableRenderer } from "./table-renderer.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "task",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "points", type: "number", label: "Points" },
    { id: "labels", type: "tags", label: "Labels" },
    { id: "due", type: "date", label: "Due" },
    { id: "at", type: "datetime", label: "At" },
    { id: "done", type: "boolean", label: "Done" },
  ],
};
const form: FormView = {
  kind: "form",
  specVersion: 10,
  id: "task_form",
  entity: "task",
  revision: 1,
  dataSource: "default",
  sections: [{ id: "main", items: entity.fields.map((f) => ({ field: f.id })) }],
};
const table: TableView = { kind: "table", specVersion: 10, id: "tasks", entity: "task", revision: 1, dataSource: "default", columns: [{ field: "title", editable: true }, { field: "points", editable: true }] };

const memoryStorage = (): DraftStorage & { readonly data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};

const seed = async (values: Record<string, FieldValue> = {}): Promise<{ db: DataAdapter; record: DataRecord }> => {
  const db = createMemoryAdapter();
  const record = await db.create("task", values, { entityRevision: 1 });
  return { db, record };
};

const type = (label: string, value: string): void => void fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string): void => void fireEvent.click(screen.getByRole("button", { name }));
const stored = async (db: DataAdapter, id: string) => (await db.findOne("task", id))!.values;

/** Each case: what the record holds, what is typed, what is typed to put it back, and what someone else writes meanwhile. */
const cases: readonly { readonly name: string; readonly label: string; readonly field: string; readonly was: FieldValue | undefined; readonly typed: string; readonly back: string; readonly theirs: FieldValue }[] = [
  { name: "text", label: "Title", field: "title", was: "Alpha", typed: "Alphax", back: "Alpha", theirs: "Theirs" },
  { name: "empty text where the record holds null", label: "Title", field: "title", was: null, typed: "x", back: "", theirs: "Theirs" },
  { name: "empty text where the record has no value", label: "Title", field: "title", was: undefined, typed: "x", back: "", theirs: "Theirs" },
  { name: "number", label: "Points", field: "points", was: 3, typed: "5", back: "3", theirs: 8 },
  { name: "empty number", label: "Points", field: "points", was: null, typed: "5", back: "", theirs: 8 },
  { name: "tags", label: "Labels", field: "labels", was: ["a", "b"], typed: "a", back: "a, b", theirs: ["c"] },
  { name: "empty tags", label: "Labels", field: "labels", was: [], typed: "a", back: "", theirs: ["c"] },
  { name: "date", label: "Due", field: "due", was: "2026-11-02", typed: "2026-11-03", back: "2026-11-02", theirs: "2026-12-01" },
  { name: "datetime with seconds", label: "At", field: "at", was: "2026-11-02T10:15:30.500Z", typed: "2026-11-02T11:00", back: "2026-11-02T10:15", theirs: "2026-12-01T00:00:00.000Z" },
  { name: "unset checkbox", label: "Done", field: "done", was: undefined, typed: "toggle", back: "toggle", theirs: true },
];

describe("a field put back to the value it was loaded with is not typed input", () => {
  test.each(cases)("$name: someone else's change survives load-latest and save", async (c) => {
    const { db, record } = await seed(c.was === undefined ? {} : { [c.field]: c.was });
    const storage = memoryStorage();
    const drafts = { store: createDraftStore(storage, { scope: "u" }), debounceMs: 0 };
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={new Map([["default", db]])} record={record} drafts={drafts} formatting={{ timeZone: "UTC" }} />);
    const enter = (value: string): void => (value === "toggle" ? void fireEvent.click(screen.getByLabelText(c.label)) : type(c.label, value));
    enter(c.typed);
    await waitFor(() => expect(storage.data.size).toBe(1));
    enter(c.back);
    await waitFor(() => expect(storage.data.size).toBe(0));
    // Another field is really typed, so the save has something to send and can conflict.
    const other = c.field === "title" ? { label: "Points", value: "1", field: "points", sent: 1 as FieldValue } : { label: "Title", value: "mine", field: "title", sent: "mine" as FieldValue };
    type(other.label, other.value);
    await db.update("task", record.id, { [c.field]: c.theirs }, { entityRevision: 1, baseVersion: record.version });
    press("Save");
    await screen.findByRole("button", { name: "Load the latest version" });
    press("Load the latest version");
    await screen.findByText(/Loaded the latest version/);
    expect(screen.queryByText(/Also changed by someone else/)).toBeNull();
    press("Save");
    await waitFor(async () => expect((await stored(db, record.id))[other.field]).toEqual(other.sent));
    expect((await stored(db, record.id))[c.field]).toEqual(c.theirs);
  });

  test("a row edit: put back, then the other change is kept", async () => {
    const { db, record } = await seed({ title: "Alpha", points: 3 });
    const storage = memoryStorage();
    const drafts = { store: createDraftStore(storage, { scope: "u" }), debounceMs: 0 };
    render(<TableRenderer entity={entity} view={table} registry={mockRegistry} dataSources={new Map([["default", db]])} drafts={drafts} />);
    await waitForRows();
    press("Edit");
    type("Title", "Alphax");
    await waitFor(() => expect(storage.data.size).toBe(1));
    type("Title", "Alpha");
    await waitFor(() => expect(storage.data.size).toBe(0));
    type("Points", "4");
    await db.update("task", record.id, { title: "Theirs" }, { entityRevision: 1, baseVersion: record.version });
    press("Save");
    await screen.findByRole("button", { name: "Load the latest version" });
    press("Load the latest version");
    await screen.findByText(/Loaded the latest version/);
    press("Save");
    await waitFor(async () => expect((await stored(db, record.id))["points"]).toBe(4));
    expect((await stored(db, record.id))["title"]).toBe("Theirs");
  });

  test("a draft from an older version holding a put-back value is not restored as typed input", async () => {
    const { db, record } = await seed({ title: "Alpha" });
    const storage = memoryStorage();
    const store = createDraftStore(storage, { scope: "u" });
    store.save("task_form", record.id, { values: { title: "Alpha" }, entityRevision: 1, savedAt: 1, recordVersion: record.version });
    const update = vi.fn(db.update);
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={new Map([["default", { ...db, update }]])} record={record} drafts={{ store }} />);
    expect(screen.queryByText(/Restored unsaved changes/)).toBeNull();
    expect(storage.data.size).toBe(0);
  });
});
