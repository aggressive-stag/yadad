// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DataAdapter, EntityDocument, Registry, TableView } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { TableRenderer } from "./table-renderer.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 0,
  id: "note",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title", required: true },
    { id: "done", type: "boolean", label: "Done" },
  ],
};

const view: TableView = {
  kind: "table",
  specVersion: 0,
  id: "notes",
  title: "Notes",
  entity: "note",
  revision: 1,
  dataSource: "default",
  columns: [{ field: "title" }, { field: "done" }],
  delete: { confirm: { message: "Delete this note?", subjectField: "title", tone: "danger" } },
};

async function seeded(options: Parameters<typeof createMemoryAdapter>[0] = {}): Promise<ReturnType<typeof createMemoryAdapter>> {
  const db = createMemoryAdapter(options);
  await db.create("note", { title: "First note" }, { entityRevision: 1 });
  await db.create("note", { title: "Second note" }, { entityRevision: 1 });
  return db;
}

const show = (db: DataAdapter, opts: { readonly view?: TableView; readonly onChanged?: () => void; readonly registry?: Registry<ReactNode> } = {}) =>
  render(<TableRenderer entity={entity} view={opts.view ?? view} registry={opts.registry ?? mockRegistry} dataSources={new Map([["default", db]])} {...(opts.onChanged !== undefined ? { onChanged: opts.onChanged } : {})} />);

const dialog = (): HTMLElement | null => document.querySelector("[data-testid='dialog']") as HTMLElement | null;
const summary = (): HTMLElement | null => [...document.querySelectorAll("[data-testid='error-summary']")].find((el) => el.closest("[data-testid='dialog']") === null) ?? null;
const button = (name: string): HTMLButtonElement | undefined => [...document.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement | undefined;
const press = (name: string): void => {
  const b = button(name);
  if (b === undefined) throw new Error(`no button named ${JSON.stringify(name)}`);
  fireEvent.click(b);
};

describe("card 119: a table row delete through the protocol's DELETE", () => {
  test("a table with delete offers a Delete button per row; confirming removes the record", async () => {
    const db = await seeded();
    const onChanged = vi.fn();
    show(db, { onChanged });
    await waitFor(() => expect(button("Delete First note")).toBeDefined());
    expect(button("Delete Second note")).toBeDefined();
    press("Delete First note");
    // The delete always asks first: the dialog carries the document's words and the subject line.
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(dialog()!.textContent).toContain("Delete this note?");
    expect(dialog()!.querySelector("[data-yadad-confirm-subject]")?.textContent).toBe("First note");
    press("Delete");
    await waitFor(() => expect(screen.queryByText("Deleted First note.")).not.toBeNull());
    await waitFor(() => expect(button("Delete First note")).toBeUndefined());
    expect(button("Delete Second note")).toBeDefined();
    expect(onChanged).toHaveBeenCalledTimes(1);
    const left = await db.find("note", {});
    expect(left.items.map((r) => r.values.title)).toEqual(["Second note"]);
  });

  test("Cancel closes the dialog and deletes nothing", async () => {
    const db = await seeded();
    show(db);
    await waitFor(() => expect(button("Delete First note")).toBeDefined());
    press("Delete First note");
    await waitFor(() => expect(dialog()).not.toBeNull());
    press("Cancel");
    await waitFor(() => expect(dialog()).toBeNull());
    expect(button("Delete First note")).toBeDefined();
    const all = await db.find("note", {});
    expect(all.items).toHaveLength(2);
  });

  test("a row whose can.delete is false gets no Delete button", async () => {
    const db = await seeded({ recordPermissions: (record) => (record.values.title === "Second note" ? { delete: false } : undefined) });
    show(db);
    await waitFor(() => expect(button("Delete First note")).toBeDefined());
    expect(button("Delete Second note")).toBeUndefined();
  });

  test("a table without delete offers no Delete button", async () => {
    const db = await seeded();
    const { delete: _drop, ...withoutDelete } = view;
    show(db, { view: withoutDelete as TableView });
    await waitFor(() => expect(screen.getAllByRole("row").length).toBeGreaterThan(1));
    expect(button("Delete First note")).toBeUndefined();
    expect(button("Delete Second note")).toBeUndefined();
  });

  test("a delete the server refuses with a conflict shows the refusal and reads again, not a silent success", async () => {
    const db = await seeded();
    const first = await db.create("note", { title: "Third note" }, { entityRevision: 1 });
    show(db);
    await waitFor(() => expect(button("Delete Third note")).toBeDefined());
    // The record changes elsewhere after the table loaded it: the row's version is now stale.
    await db.update("note", first.id, { title: "Third note (edited)" }, { entityRevision: 1, baseVersion: first.version });
    press("Delete Third note");
    await waitFor(() => expect(dialog()).not.toBeNull());
    press("Delete");
    await waitFor(() => expect(summary()?.textContent ?? "").toContain("changed elsewhere"));
    // Nothing was deleted: the record is still there, and the table read it again.
    await waitFor(() => expect(screen.queryByText("Third note (edited)")).not.toBeNull());
    const all = await db.find("note", {});
    expect(all.items.map((r) => r.values.title)).toContain("Third note (edited)");
  });

  test("a delete the server refuses for permission shows the refusal", async () => {
    let deny = false;
    const db = await seeded({ recordPermissions: (record) => (deny && record.values.title === "First note" ? { delete: false } : undefined) });
    show(db);
    await waitFor(() => expect(button("Delete First note")).toBeDefined());
    deny = true;
    press("Delete First note");
    await waitFor(() => expect(dialog()).not.toBeNull());
    press("Delete");
    await waitFor(() => expect(summary()?.textContent ?? "").toContain("You are not allowed to delete"));
    const all = await db.find("note", {});
    expect(all.items).toHaveLength(2);
  });
});