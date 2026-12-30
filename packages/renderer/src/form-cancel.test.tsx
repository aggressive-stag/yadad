// @vitest-environment jsdom
// Card 121: a FormRenderer with an `onCancel` offers a Cancel button of its own.
// The host no longer draws one and clears the draft by hand: Cancel clears the
// draft the form is about (only the values this form owns), empties the form,
// and tells the host. A form with no changes still reports and saves nothing.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { DataAdapter, EntityDocument, FormView } from "@yadad/core";
import { createDraftStore, createMemoryAdapter } from "@yadad/runtime";
import type { DraftStorage } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test, vi } from "vitest";
import { FormRenderer } from "./form-renderer.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 8,
  id: "list",
  revision: 1,
  fields: [{ id: "title", type: "text", label: "Title", required: true }],
};

const view: FormView = {
  kind: "form",
  specVersion: 8,
  id: "add_list",
  entity: "list",
  revision: 1,
  dataSource: "default",
  sections: [{ id: "s", items: [{ field: "title" }] }],
};

const batchView: FormView = { ...view, id: "add_list", repeat: "batch" };

function memoryStorage(): DraftStorage & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

const draftKey = "yadad:draft:add_list:new";

describe("FormRenderer Cancel (card 121)", () => {
  test("Cancel clears the stored draft, empties the form, and tells the host", () => {
    const storage = memoryStorage();
    storage.data.set(draftKey, JSON.stringify({ values: { title: "Groceries" }, entityRevision: 1, savedAt: Date.now() }));
    const store = createDraftStore(storage);
    const onCancel = vi.fn();
    render(
      <FormRenderer
        entity={entity}
        view={view}
        registry={mockRegistry}
        dataSources={new Map([["default", createMemoryAdapter()]])}
        drafts={{ store, debounceMs: 0 }}
        onCancel={onCancel}
      />,
    );
    // The stored draft came back: the form shows it, with its notice.
    expect((screen.getByLabelText(/Title/) as HTMLInputElement).value).toBe("Groceries");
    expect(screen.getByRole("status").textContent).toContain("Restored unsaved changes");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(storage.data.has(draftKey)).toBe(false);
    expect((screen.getByLabelText(/Title/) as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("Cancel on a form with no changes still reports and saves nothing", async () => {
    const db: DataAdapter = createMemoryAdapter();
    const onCancel = vi.fn();
    render(<FormRenderer entity={entity} view={view} registry={mockRegistry} dataSources={new Map([["default", db]])} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect((await db.find("list", {})).items).toHaveLength(0);
  });

  test("a form without onCancel offers no Cancel button", () => {
    render(<FormRenderer entity={entity} view={view} registry={mockRegistry} dataSources={new Map([["default", createMemoryAdapter()]])} />);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  test("Cancel on a batch composer empties the rows and tells the host", () => {
    const onCancel = vi.fn();
    render(<FormRenderer entity={entity} view={batchView} registry={mockRegistry} dataSources={new Map([["default", createMemoryAdapter()]])} onCancel={onCancel} />);
    fireEvent.change(screen.getAllByTestId("input-title")[0]!, { target: { value: "One" } });
    fireEvent.click(screen.getByRole("button", { name: "+ another" }));
    fireEvent.change(screen.getAllByTestId("input-title")[1]!, { target: { value: "Two" } });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId("input-title")).toHaveLength(1);
    expect((screen.getAllByTestId("input-title")[0] as HTMLInputElement).value).toBe("");
  });
});