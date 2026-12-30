// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DataAdapter, EntityDocument, TableView } from "@yadad/core";
import { createDraftStore, createMemoryAdapter } from "@yadad/runtime";
import type { DraftStorage, DraftStore } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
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

// No small page: every record is on one page, so a refetch that brings a new one shows it.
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
  pageSize: 50,
};

function memoryStorage(): DraftStorage & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

interface SetupOptions {
  readonly refetchInterval?: number;
  readonly refetchOnFocus?: boolean;
  readonly drafts?: { readonly store: DraftStore; readonly debounceMs?: number };
}

async function setup(opts: SetupOptions = {}): Promise<{ db: DataAdapter }> {
  const db = createMemoryAdapter();
  for (const values of [
    { day: "2026-10-01", exercise: "Squat", weight: 100, done: true },
    { day: "2026-10-03", exercise: "Bench", weight: 80, done: false },
    { day: "2026-10-02", exercise: "Squat", weight: 105, done: true },
  ]) {
    await db.create("workout_set", values, { entityRevision: 1 });
  }
  const dataSources = new Map([["default", db]]);
  render(
    <TableRenderer
      entity={entity}
      view={view}
      registry={mockRegistry}
      dataSources={dataSources}
      {...(opts.refetchInterval !== undefined ? { refetchInterval: opts.refetchInterval } : {})}
      {...(opts.refetchOnFocus !== undefined ? { refetchOnFocus: opts.refetchOnFocus } : {})}
      {...(opts.drafts !== undefined ? { drafts: opts.drafts } : {})}
    />,
  );
  await screen.findAllByRole("row");
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
  return { db };
}

/** The data rows, without the header row. */
const dataRows = (): HTMLElement[] => screen.getAllByRole("row").slice(1);

describe("card 120: a view refetches on a timer or on focus", () => {
  test("refetchInterval re-reads the records: a record added elsewhere shows up without a reloadKey change", async () => {
    const { db } = await setup({ refetchInterval: 60 });
    expect(dataRows()).toHaveLength(3);
    await db.create("workout_set", { day: "2026-10-04", exercise: "Squat", weight: 110, done: false }, { entityRevision: 1 });
    // The host never bumped a reloadKey; the timer must notice the new record on its own.
    await waitFor(() => expect(dataRows()).toHaveLength(4), { timeout: 5000 });
  }, 15000);

  test("refetchOnFocus re-reads the records when the window regains focus", async () => {
    const { db } = await setup({ refetchOnFocus: true });
    expect(dataRows()).toHaveLength(3);
    await db.create("workout_set", { day: "2026-10-04", exercise: "Squat", weight: 110, done: false }, { entityRevision: 1 });
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(dataRows()).toHaveLength(4), { timeout: 5000 });
  });

  test("without the props nothing refetches: a record added elsewhere stays hidden", async () => {
    const { db } = await setup();
    expect(dataRows()).toHaveLength(3);
    await db.create("workout_set", { day: "2026-10-04", exercise: "Squat", weight: 110, done: false }, { entityRevision: 1 });
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(dataRows()).toHaveLength(3); // still the original three — refetch is opt-in
  });

  test("a refetch while an edit is open does not discard the draft", async () => {
    const storage = memoryStorage();
    const { db } = await setup({ refetchOnFocus: true, drafts: { store: createDraftStore(storage), debounceMs: 0 } });
    // The Bench row (2026-10-03) sorts first.
    const benchRow = () => dataRows()[0]!;
    fireEvent.click(within(benchRow()).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(benchRow()).getByRole("spinbutton", { name: "Weight" }), { target: { value: "95" } });
    const page = await db.find("workout_set", { filter: { op: "eq", field: "day", value: "2026-10-03" } });
    const benchId = page.items[0]!.id;
    await waitFor(() => expect(storage.data.get(`yadad:draft:sets:${benchId}`)).toBeTruthy());

    // A record added elsewhere, sorting last so the Bench row keeps its place.
    await db.create("workout_set", { day: "2026-09-01", exercise: "Squat", weight: 50, done: false }, { entityRevision: 1 });
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(dataRows()).toHaveLength(4), { timeout: 5000 }); // the refetch landed

    // The open edit survived it: still editing, and the typed draft is intact, not the stored value.
    expect(within(benchRow()).getByRole("button", { name: "Save" })).toBeTruthy();
    expect((within(benchRow()).getByRole("spinbutton", { name: "Weight" }) as HTMLInputElement).value).toBe("95");
  });
});