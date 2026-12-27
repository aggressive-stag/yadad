// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Condition, DataRecord, EntityDocument, FormView } from "@yadad/core";
import { clearDrafts, createDraftStore, createMemoryAdapter } from "@yadad/runtime";
import type { DraftStorage } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test, vi } from "vitest";
import { FormRenderer } from "./form-renderer.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 0,
  id: "contact",
  revision: 1,
  fields: [
    { id: "name", type: "text", label: "Name", required: true },
    { id: "kind", type: "select", label: "Kind", options: { source: "static", values: ["Person", "Company"] } },
    { id: "company", type: "text", label: "Company name" },
  ],
};

const isCompany: Condition = { op: "eq", field: "kind", value: "Company" };
const view: FormView = {
  kind: "form",
  specVersion: 0,
  id: "contact_form",
  entity: "contact",
  revision: 1,
  dataSource: "default",
  sections: [{ id: "s", items: [{ field: "name" }, { field: "kind" }, { field: "company", visibleWhen: isCompany, clearWhenHidden: true }] }],
};

function memoryStorage(): DraftStorage & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

function mount(storage: DraftStorage, onSaved?: (r: DataRecord) => void, form: EntityDocument = entity) {
  const store = createDraftStore(storage);
  return render(
    <FormRenderer
      entity={form}
      view={view}
      registry={mockRegistry}
      dataSources={new Map([["default", createMemoryAdapter()]])}
      drafts={{ store, debounceMs: 0 }}
      {...(onSaved ? { onSaved } : {})}
    />,
  );
}

const draftKey = "yadad:draft:contact_form:new";

describe("form drafts", () => {
  test("typed input survives a reload and comes back with a notice", async () => {
    const storage = memoryStorage();
    mount(storage);
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Ada" } });
    await waitFor(() => expect(storage.data.has(draftKey)).toBe(true));

    cleanup();
    mount(storage);
    expect((screen.getByLabelText(/Name/) as HTMLInputElement).value).toBe("Ada");
    expect(screen.getByRole("status").textContent).toContain("Restored unsaved changes from");
  });

  test("Discard clears the form and the stored draft", async () => {
    const storage = memoryStorage();
    storage.data.set(draftKey, JSON.stringify({ values: { name: "Ada" }, entityRevision: 1, savedAt: Date.now() }));
    mount(storage);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect((screen.getByLabelText(/Name/) as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("status")).toBeNull();
    expect(storage.data.has(draftKey)).toBe(false);
  });

  test("a successful save clears the draft", async () => {
    const storage = memoryStorage();
    const saved: DataRecord[] = [];
    storage.data.set(draftKey, JSON.stringify({ values: { name: "Ada" }, entityRevision: 1, savedAt: Date.now() }));
    mount(storage, (r) => saved.push(r));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(storage.data.has(draftKey)).toBe(false);
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("a hidden clearWhenHidden value is not kept in the draft", async () => {
    const storage = memoryStorage();
    mount(storage);
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Ada" } });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "Company" } });
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Acme" } });
    await waitFor(() => expect(JSON.parse(storage.data.get(draftKey) ?? "{}").values?.company).toBe("Acme"));
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "Person" } });
    await waitFor(() => expect(JSON.parse(storage.data.get(draftKey) ?? "{}").values).toEqual({ name: "Ada", kind: "Person" }));

    cleanup();
    mount(storage);
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "Company" } });
    expect((screen.getByLabelText("Company name") as HTMLInputElement).value).toBe("");
  });

  test("a draft from an older entity revision is restored with a warning", () => {
    const storage = memoryStorage();
    storage.data.set(draftKey, JSON.stringify({ values: { name: "Ada", phone: "123" }, entityRevision: 0, savedAt: Date.now() }));
    mount(storage);
    const notice = screen.getByRole("status").textContent ?? "";
    expect(notice).toContain("This form has changed since then");
    expect(notice).toContain("left out");
    expect((screen.getByLabelText(/Name/) as HTMLInputElement).value).toBe("Ada");
  });

  describe("the pending write is flushed, not dropped (RFC 0013 fix 3)", () => {
    const rec = (id: string, name: string): DataRecord => ({ id, entityId: "contact", entityRevision: 1, version: "v1", values: { name } });
    const editing = (storage: DraftStorage, record: DataRecord, scope?: string) => (
      <FormRenderer
        entity={entity}
        view={view}
        registry={mockRegistry}
        dataSources={new Map([["default", createMemoryAdapter()]])}
        record={record}
        drafts={{ store: createDraftStore(storage, scope ? { scope } : undefined), debounceMs: 400 }}
      />
    );
    const keyFor = (id: string, scope?: string) => `yadad:draft:${scope ? `${scope}:` : ""}contact_form:${id}`;

    test("input typed just before another record is handed over is stored under the old record's key", () => {
      const storage = memoryStorage();
      const { rerender } = render(editing(storage, rec("a", "Ann")));
      fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Ann typed" } });
      expect(storage.data.size).toBe(0); // still inside the 400 ms wait
      rerender(editing(storage, rec("b", "Bob")));
      expect(JSON.parse(storage.data.get(keyFor("a"))!).values.name).toBe("Ann typed");
      expect(storage.data.has(keyFor("b"))).toBe(false); // nothing leaks into the new record
      expect((screen.getByLabelText(/Name/) as HTMLInputElement).value).toBe("Bob");
      // and it comes back when the person returns to the first record
      rerender(editing(storage, rec("a", "Ann")));
      expect((screen.getByLabelText(/Name/) as HTMLInputElement).value).toBe("Ann typed");
    });

    test("unmounting inside the wait flushes it", () => {
      const storage = memoryStorage();
      const { unmount } = render(editing(storage, rec("a", "Ann")));
      fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Late" } });
      unmount();
      expect(JSON.parse(storage.data.get(keyFor("a"))!).values.name).toBe("Late");
    });

    test("a page hide flushes it, once", () => {
      const storage = memoryStorage();
      render(editing(storage, rec("a", "Ann")));
      fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Hidden" } });
      window.dispatchEvent(new Event("pagehide"));
      expect(JSON.parse(storage.data.get(keyFor("a"))!).values.name).toBe("Hidden");
    });

    test("a saved form does not write its draft afterwards", async () => {
      const storage = memoryStorage();
      const { unmount } = render(
        <FormRenderer entity={entity} view={view} registry={mockRegistry} dataSources={new Map([["default", createMemoryAdapter()]])} drafts={{ store: createDraftStore(storage), debounceMs: 400 }} />,
      );
      fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Saved" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect((screen.getByLabelText(/Name/) as HTMLInputElement).value).toBe(""));
      unmount();
      expect(storage.data.size).toBe(0);
    });

    test("a render after the clear (new store identity) does not give the typed input a later time", async () => {
      const storage = memoryStorage();
      const { rerender, unmount } = render(editing(storage, rec("a", "Ann"), "u1"));
      fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Secret" } });
      await new Promise((r) => setTimeout(r, 5));
      clearDrafts(storage, { scope: "u1" });
      await new Promise((r) => setTimeout(r, 5));
      rerender(editing(storage, rec("a", "Ann"), "u1")); // the host renders once more before unmounting
      unmount();
      expect(storage.data.size).toBe(0);
    });

    test("typing again after the clear is saved", async () => {
      const storage = memoryStorage();
      const { unmount } = render(editing(storage, rec("a", "Ann"), "u1"));
      fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Before" } });
      await new Promise((r) => setTimeout(r, 5));
      clearDrafts(storage, { scope: "u1" });
      await new Promise((r) => setTimeout(r, 5));
      fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "After" } });
      unmount();
      expect(JSON.parse(storage.data.get(keyFor("a", "u1"))!).values.name).toBe("After");
    });

    test("typing and clearing in the same millisecond drops the draft", () => {
      const storage = memoryStorage();
      const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
      const { unmount } = render(editing(storage, rec("a", "Ann"), "u1"));
      fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Same ms" } });
      clearDrafts(storage, { scope: "u1" });
      unmount();
      now.mockRestore();
      expect(storage.data.size).toBe(0);
    });

    test("a sign-out that clears drafts is not undone by a late flush", async () => {
      const storage = memoryStorage();
      const { unmount } = render(editing(storage, rec("a", "Ann"), "u1"));
      fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Secret" } });
      await new Promise((r) => setTimeout(r, 5));
      clearDrafts(storage, { scope: "u1" });
      unmount(); // the host tears the page down after clearing
      window.dispatchEvent(new Event("pagehide"));
      expect(storage.data.size).toBe(0);
    });
  });
});
