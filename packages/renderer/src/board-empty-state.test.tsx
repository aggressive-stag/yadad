// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { BoardView, DataAdapter, EntityDocument } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { BoardRenderer } from "./board-renderer.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 4,
  id: "task",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "list", type: "select", label: "List", options: { source: "static", values: ["Home", "Work"] } },
    { id: "notes", type: "text", label: "Notes" },
  ],
};

const base: BoardView = {
  kind: "board",
  specVersion: 4,
  id: "tasks_board",
  title: "Tasks",
  entity: "task",
  revision: 1,
  dataSource: "default",
  groupBy: [{ field: "list" }],
  titleField: "title",
};

async function seed(): Promise<DataAdapter> {
  const db = createMemoryAdapter();
  await db.create("task", { title: "Pay rent", list: "Home", notes: "Due soon" }, { entityRevision: 1 });
  return db;
}

function open(view: BoardView, db: DataAdapter, params?: Readonly<Record<string, string>>): void {
  render(
    <BoardRenderer
      entity={entity}
      view={view}
      registry={mockRegistry}
      dataSources={new Map([["default", db]])}
      {...(params === undefined ? {} : { params })}
    />,
  );
}

describe("board empty state", () => {
  test("an empty board with no emptyText says No cards yet.", async () => {
    open(base, createMemoryAdapter());
    await waitFor(() => expect(screen.getByText("No cards yet.")).toBeTruthy());
    expect(screen.queryByText("No cards match the filters.")).toBeNull();
  });

  test("an empty board shows its emptyText instead of No cards yet.", async () => {
    open({ ...base, emptyText: "Nothing to do today." }, createMemoryAdapter());
    await waitFor(() => expect(screen.getByText("Nothing to do today.")).toBeTruthy());
    expect(screen.queryByText("No cards yet.")).toBeNull();
  });

  // Card 113, as card 112 is for tables: the view's own fixed filter is not the viewer's
  // doing. A board has no quick filters and no saved filters, so the one thing that makes
  // "match the filters" true is an optional param with a value the view's filter reads —
  // a search box outside the view.

  test("a board whose filter leaves no cards says the filters matched nothing", async () => {
    const view: BoardView = {
      ...base,
      params: [{ id: "search", label: "Search", type: "text", optional: true }],
      filter: { op: "contains", field: "notes", value: { param: "search" } },
    };
    open(view, await seed(), { search: "nothing like this" });
    await waitFor(() => expect(screen.getByText("No cards match the filters.")).toBeTruthy());
    expect(screen.queryByText("No cards yet.")).toBeNull();
  });

  test("an unset search param leaves the board's own wording", async () => {
    const view: BoardView = {
      ...base,
      params: [{ id: "search", label: "Search", type: "text", optional: true }],
      filter: { op: "contains", field: "notes", value: { param: "search" } },
      emptyText: "Nothing to do today.",
    };
    // The param is declared but unset: the filter's comparison is dropped, the board
    // answers for its own question, and the empty wording is the view's own.
    open(view, createMemoryAdapter());
    await waitFor(() => expect(screen.getByText("Nothing to do today.")).toBeTruthy());
    expect(screen.queryByText("No cards match the filters.")).toBeNull();
  });

  test("a fixed filter that matches nothing is the view's own question, not the viewer's", async () => {
    const view: BoardView = { ...base, filter: { op: "eq", field: "notes", value: "never" }, emptyText: "Nothing to do today." };
    open(view, await seed());
    await waitFor(() => expect(screen.getByText("Nothing to do today.")).toBeTruthy());
    expect(screen.queryByText("No cards match the filters.")).toBeNull();
  });

  test("a board with cards shows no empty message", async () => {
    open(base, await seed());
    await waitFor(() => expect(screen.getByText("Pay rent")).toBeTruthy());
    expect(screen.queryByText("No cards yet.")).toBeNull();
    expect(screen.queryByText("No cards match the filters.")).toBeNull();
  });
});