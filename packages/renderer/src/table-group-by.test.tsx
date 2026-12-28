// @vitest-environment jsdom
// RFC 0013 item 5: rows under headings. The groups come first in the sort that is sent, so a page break or a
// column sort never splits one; the headings are read off the rows as they arrive.
import type { DataAdapter, EntityDocument, FormView, Query, RecordValues, TableView } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import type { DocumentSet } from "./document-set.js";
import { TableRenderer } from "./table-renderer.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "entry",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "kind", type: "select", label: "Kind", options: { source: "static", values: ["a", "b", "c"] } },
    { id: "day", type: "date", label: "Day" },
    { id: "topic", type: "reference", label: "Topic", entity: "topic", display: "name" },
    { id: "topic_order", type: "number", label: "Topic order" },
    { id: "done", type: "boolean", label: "Done" },
  ],
  actions: [{ id: "bump", label: "Bump" }],
};
const topic: EntityDocument = { kind: "entity", specVersion: 10, id: "topic", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }] };

const table = (extra: Partial<TableView> = {}): TableView => ({
  kind: "table",
  specVersion: 10,
  id: "entries",
  entity: "entry",
  revision: 1,
  dataSource: "default",
  columns: [{ field: "title" }, { field: "kind" }],
  groupBy: { field: "kind" },
  ...extra,
});

interface Read {
  readonly entity: string;
  readonly query: Query;
}

/** The memory adapter with every list read noted. */
function counted(db: DataAdapter): { adapter: DataAdapter; reads: Read[] } {
  const reads: Read[] = [];
  return { reads, adapter: { ...db, find: (e, q) => (reads.push({ entity: e, query: q }), db.find(e, q)) } };
}

async function seeded(rows: readonly RecordValues[], paging?: "cursor"): Promise<DataAdapter> {
  const db = createMemoryAdapter(paging === undefined ? {} : { paging });
  for (const values of rows) await db.create("entry", values, { entityRevision: 1 });
  return db;
}

const kinds = (...list: readonly string[]) => list.map((kind, i) => ({ title: `t${i + 1}`, kind }));

function show(db: DataAdapter, view: TableView = table(), extra: Record<string, unknown> = {}) {
  return render(<TableRenderer entity={entity} view={view} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={new Map([["topic", topic]])} {...extra} />);
}

const titleOf = (row: Element) => row.querySelector("[data-testid='display-title']")?.textContent ?? row.querySelector("input")?.value;
/** What is on screen: each group as its heading and its rows' titles. */
const groups = (): [string, ...(string | undefined)[]][] =>
  [...document.querySelectorAll("tbody")].flatMap((body) => {
    const header = body.querySelector("th[scope='rowgroup']");
    return header ? [[header.textContent ?? "", ...[...body.querySelectorAll("tr")].slice(1).map(titleOf)] as [string, ...(string | undefined)[]]] : [];
  });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const entryReads = (reads: Read[]) => reads.filter((r) => r.entity === "entry");

describe("headings and the sort that is sent", () => {
  test("one tbody per value under a rowgroup header, sorted by the group first, in one read", async () => {
    const { adapter, reads } = counted(await seeded(kinds("b", "a", "b", "a")));
    show(adapter, table({ sort: [{ field: "title", dir: "desc" }] }));
    await waitFor(() => expect(groups()).toEqual([["a", "t4", "t2"], ["b", "t3", "t1"]]));
    expect(reads).toHaveLength(1);
    expect(reads[0]!.query.sort).toEqual([{ field: "kind", dir: "asc" }, { field: "title", dir: "desc" }]);
    expect(reads[0]!.query.page).toEqual({ offset: 0, limit: 25 });
  });

  test("a column sort sorts inside the groups; the grouped column offers none", async () => {
    show(await seeded(kinds("b", "a", "b", "a")));
    await waitFor(() => expect(groups()).toEqual([["a", "t2", "t4"], ["b", "t1", "t3"]]));
    expect(screen.queryByRole("button", { name: "Kind" })).toBeNull();
    press("Title");
    press("Title");
    await waitFor(() => expect(groups()).toEqual([["a", "t4", "t2"], ["b", "t3", "t1"]]));
  });

  test("dir turns the groups round, and no value stays last under None", async () => {
    show(await seeded([{ title: "t1", kind: "a" }, { title: "t2" }, { title: "t3", kind: "b" }, { title: "t4", kind: null }]), table({ groupBy: { field: "kind", dir: "desc" } }));
    await waitFor(() => expect(groups()).toEqual([["b", "t3"], ["a", "t1"], ["None", "t2", "t4"]]));
  });

  test("references: sorted by orderBy then the id, so one order value and one label never mix two records' rows", async () => {
    const db = createMemoryAdapter();
    const one = await db.create("topic", { name: "Same" }, { entityRevision: 1 });
    const two = await db.create("topic", { name: "Same" }, { entityRevision: 1 });
    for (const [title, id] of [["t1", two.id], ["t2", one.id], ["t3", two.id], ["t4", one.id]] as const)
      await db.create("entry", { title, topic: id }, { entityRevision: 1 });
    const { adapter, reads } = counted(db);
    show(adapter, table({ columns: [{ field: "title" }], groupBy: { field: "topic", orderBy: "topic_order" }, sort: [{ field: "title", dir: "asc" }] }));
    // The label is read for the headings although no column shows the reference.
    await waitFor(() => expect(groups().map(([heading]) => heading)).toEqual(["Same", "Same"]));
    expect(groups().map(([, ...rows]) => rows).sort()).toEqual([["t1", "t3"], ["t2", "t4"]]);
    expect(entryReads(reads)).toHaveLength(1);
    expect(entryReads(reads)[0]!.query.sort).toEqual([{ field: "topic_order", dir: "asc" }, { field: "topic", dir: "asc" }, { field: "title", dir: "asc" }]);
    // Nothing is read for the labels beyond what a reference column reads.
    const labelReads = reads.length;
    cleanup();
    const plain = counted(db);
    show(plain.adapter, { ...table({ columns: [{ field: "title" }, { field: "topic" }] }), groupBy: undefined } as unknown as TableView);
    await waitFor(() => expect(screen.getAllByText("Same")).toHaveLength(4));
    expect(plain.reads).toHaveLength(labelReads);
  });

  test("a heading is drawn by the field's display, as a cell is", async () => {
    show(await seeded([{ title: "t1", day: "2026-03-01", done: true }]), table({ columns: [{ field: "title" }, { field: "day" }], groupBy: { field: "day" } }));
    await waitFor(() => expect(groups()).toHaveLength(1));
    const header = document.querySelector("th[scope='rowgroup']")!;
    expect(header.querySelector("[data-testid='display-day']")).not.toBeNull();
    expect(header.innerHTML).toBe(document.querySelector("td [data-testid='display-day']")!.outerHTML);
  });

  test("a table without groupBy sends the sort it did and draws no headings", async () => {
    const { adapter, reads } = counted(await seeded(kinds("b", "a")));
    const { groupBy: _none, ...plain } = table();
    show(adapter, plain);
    await waitFor(() => expect(screen.getAllByTestId("display-title")).toHaveLength(2));
    expect(reads[0]!.query.sort).toEqual([]);
    expect(document.querySelectorAll("tbody")).toHaveLength(1);
    expect(document.querySelector("th[scope='rowgroup']")).toBeNull();
  });

  test("a server that splits a group gets the heading twice, and nothing is re-sorted", async () => {
    const db = await seeded(kinds("a", "b", "a"));
    show({ ...db, find: (e, q) => db.find(e, { ...q, sort: [] }) });
    await waitFor(() => expect(groups()).toEqual([["a", "t1"], ["b", "t2"], ["a", "t3"]]));
  });

  test("a server with another text order: the headings follow its rows", async () => {
    const db = await seeded([{ title: "beta" }, { title: "Zulu" }, { title: "alpha" }]);
    const byBytes: DataAdapter = { ...db, find: async (e, q) => { const page = await db.find(e, q); return { ...page, items: [...page.items].sort((a, b) => ((a.values["title"] as string) < (b.values["title"] as string) ? -1 : 1)) }; } };
    show(byBytes, table({ columns: [{ field: "title" }], groupBy: { field: "title" } }));
    await waitFor(() => expect(groups().map(([h]) => h)).toEqual(["Zulu", "alpha", "beta"]));
  });

  test("an empty table has no groups", async () => {
    show(await seeded([]));
    await waitFor(() => expect(screen.getByText("No records yet.")).toBeTruthy());
    expect(document.querySelector("th[scope='rowgroup']")).toBeNull();
  });
});

describe("pages", () => {
  const rows = kinds("a", "a", "a", "b", "b", "c");

  test("offset: a group that runs over is continued, one that starts the page is not, and no read is added", async () => {
    const { adapter, reads } = counted(await seeded(rows));
    show(adapter, table({ pageSize: 2 }));
    await waitFor(() => expect(groups()).toEqual([["a", "t1", "t2"]]));
    press("Next");
    await waitFor(() => expect(groups()).toEqual([["a (continued)", "t3"], ["b", "t4"]]));
    expect(screen.getByText("Page 2 of 3")).toBeTruthy();
    press("Next");
    await waitFor(() => expect(groups()).toEqual([["b (continued)", "t5"], ["c", "t6"]]));
    press("Previous");
    press("Previous");
    await waitFor(() => expect(groups()).toEqual([["a", "t1", "t2"]]));
    expect(reads.map((r) => r.query.page)).toEqual([{ offset: 0, limit: 2 }, { offset: 1, limit: 3 }, { offset: 3, limit: 3 }, { offset: 1, limit: 3 }, { offset: 0, limit: 2 }]);
  });

  test("offset: a group that ends on the page break is not continued", async () => {
    show(await seeded(kinds("a", "a", "b", "b")), table({ pageSize: 2 }));
    await waitFor(() => expect(groups()).toEqual([["a", "t1", "t2"]]));
    press("Next");
    await waitFor(() => expect(groups()).toEqual([["b", "t3", "t4"]]));
  });

  test("offset: a previousRow compare column shares its read of the row before", async () => {
    const { adapter, reads } = counted(await seeded(rows));
    show(adapter, table({ pageSize: 2, columns: [{ field: "title", compare: { to: "previousRow" } }] }));
    await waitFor(() => expect(groups()).toHaveLength(1));
    press("Next");
    await waitFor(() => expect(groups().map(([h]) => h)).toEqual(["a (continued)", "b"]));
    expect(reads.map((r) => r.query.page)).toEqual([{ offset: 0, limit: 2 }, { offset: 1, limit: 2 }, { offset: 2, limit: 2 }]);
  });

  test("offset: at the protocol's largest page the row before is a read of its own, never a limit above 500", async () => {
    const { adapter, reads } = counted(await seeded(Array.from({ length: 502 }, (_, i) => ({ title: `t${i + 1}`, kind: "a" }))));
    show(adapter, table({ pageSize: 500, columns: [{ field: "title" }] }));
    await waitFor(() => expect(groups()).toHaveLength(1));
    press("Next");
    await waitFor(() => expect(groups()).toEqual([["a (continued)", "t501", "t502"]]));
    expect(reads.map((r) => r.query.page)).toEqual([{ offset: 0, limit: 500 }, { offset: 499, limit: 1 }, { offset: 500, limit: 500 }]);
  });

  test("offset: a page whose rows are gone goes back to the one that is left", async () => {
    const db = await seeded(kinds("a", "a", "a"));
    const view = table({ pageSize: 2 });
    const shown = show(db, view, { reloadKey: 1 });
    await waitFor(() => expect(groups()).toHaveLength(1));
    press("Next");
    await waitFor(() => expect(groups()).toEqual([["a (continued)", "t3"]]));
    const last = (await db.find("entry", {})).items.at(-1)!;
    await db.delete("entry", last.id);
    shown.rerender(<TableRenderer entity={entity} view={view} registry={mockRegistry} dataSources={new Map([["default", db]])} reloadKey={2} />);
    await waitFor(() => expect(groups()).toEqual([["a", "t1", "t2"]]));
  });

  test("cursor: each page remembers the last row of the one it came from, forwards and back", async () => {
    const { adapter, reads } = counted(await seeded(rows, "cursor"));
    show(adapter, table({ pageSize: 2 }));
    await waitFor(() => expect(groups()).toEqual([["a", "t1", "t2"]]));
    press("Next");
    await waitFor(() => expect(groups()).toEqual([["a (continued)", "t3"], ["b", "t4"]]));
    press("Next");
    await waitFor(() => expect(groups()).toEqual([["b (continued)", "t5"], ["c", "t6"]]));
    press("Previous");
    await waitFor(() => expect(groups()).toEqual([["a (continued)", "t3"], ["b", "t4"]]));
    press("Previous");
    await waitFor(() => expect(groups()).toEqual([["a", "t1", "t2"]]));
    expect(reads).toHaveLength(5);
  });

  test("a quick filter starts again at page 1 with nothing continued, and a sort keeps the groups", async () => {
    show(await seeded(rows), table({ pageSize: 2, quickFilters: [{ field: "title" }] }));
    await waitFor(() => expect(groups()).toHaveLength(1));
    press("Next");
    await waitFor(() => expect(groups()[0]![0]).toBe("a (continued)"));
    press("Title");
    await waitFor(() => expect(groups()).toEqual([["a", "t1", "t2"]]));
  });
});

describe("what a row does, under headings", () => {
  const rows = kinds("a", "b", "c");

  test("an inline edit that changes the group moves the row under the new heading", async () => {
    show(await seeded(rows), table({ columns: [{ field: "title" }, { field: "kind", editable: true }] }));
    await waitFor(() => expect(groups()).toHaveLength(3));
    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]!);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "c" } });
    // The open edit stays where the row is until it is saved.
    expect(groups().map(([h]) => h)).toEqual(["a", "b", "c"]);
    press("Save");
    await waitFor(() => expect(groups()).toEqual([["b", "t2"], ["c", "t1", "t3"]]));
  });

  test("focus on a row's control stays on it when the row moves to another group", async () => {
    const db = await seeded(rows);
    const view = table();
    const form: FormView = { kind: "form", specVersion: 10, id: "entry_form", entity: "entry", revision: 1, dataSource: "default", sections: [{ id: "s", items: [{ field: "kind" }] }] };
    const documents: DocumentSet = { entities: new Map([["entry", entity]]), views: new Map([["entry_form", form]]) } as unknown as DocumentSet;
    show(db, { ...view, editForm: "entry_form" }, { documents });
    await waitFor(() => expect(groups()).toHaveLength(3));
    press("Edit t1");
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "c" } });
    press("Save");
    await waitFor(() => expect(groups()).toEqual([["b", "t2"], ["c", "t1", "t3"]]));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit t1" })));
  });

  test("a record action that moves its row keeps focus on the pressed button", async () => {
    const memory = createMemoryAdapter({ actions: { "entry.bump": () => ({ values: { kind: "c" } }) } });
    for (const values of rows) await memory.create("entry", values, { entityRevision: 1 });
    show(memory, table({ recordActions: ["bump"] }));
    await waitFor(() => expect(groups()).toHaveLength(3));
    const button = screen.getAllByRole("button", { name: "Bump" })[0]!;
    button.focus();
    await act(async () => fireEvent.click(button));
    await waitFor(() => expect(groups()).toEqual([["b", "t2"], ["c", "t1", "t3"]]));
    const moved = within(screen.getByText("t1").closest("tr")!).getByRole("button", { name: "Bump" });
    await waitFor(() => expect(document.activeElement).toBe(moved));
  });

  test.each(["Edit", "the open edit's input"])("a re-read that moves a row elsewhere keeps the focus on its %s", async (where) => {
    const db = await seeded(rows);
    const view = table({ columns: [{ field: "title", editable: true }] });
    const node = (reloadKey: number) => <TableRenderer entity={entity} view={view} registry={mockRegistry} dataSources={new Map([["default", db]])} reloadKey={reloadKey} />;
    const shown = render(node(1));
    await waitFor(() => expect(groups()).toHaveLength(3));
    const first = screen.getAllByRole("button", { name: "Edit" })[0]!;
    let focused: HTMLElement = first;
    if (where !== "Edit") {
      fireEvent.click(first);
      focused = screen.getByRole("textbox");
    }
    act(() => focused.focus());
    const record = (await db.find("entry", {})).items[0]!;
    await db.update("entry", record.id, { kind: "c" }, { entityRevision: 1 });
    shown.rerender(node(2));
    await waitFor(() => expect(groups().map(([h]) => h)).toEqual(["b", "c"]));
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    const row = document.activeElement!.closest("tr")!;
    expect(row.querySelector("[data-yadad-group-row]")?.getAttribute("data-yadad-group-row")).toBe(record.id);
    expect(document.activeElement!.tagName).toBe(where === "Edit" ? "BUTTON" : "INPUT");
  });

  test("focus the person took elsewhere is not pulled back into a row", async () => {
    const db = await seeded(rows);
    const view = table({ columns: [{ field: "title", editable: true }] });
    const node = (reloadKey: number) => <TableRenderer entity={entity} view={view} registry={mockRegistry} dataSources={new Map([["default", db]])} reloadKey={reloadKey} />;
    const shown = render(node(1));
    await waitFor(() => expect(groups()).toHaveLength(3));
    const button = screen.getAllByRole("button", { name: "Edit" })[0]!;
    act(() => button.focus());
    act(() => button.blur());
    const record = (await db.find("entry", {})).items[0]!;
    await db.update("entry", record.id, { kind: "c" }, { entityRevision: 1 });
    shown.rerender(node(2));
    await waitFor(() => expect(groups().map(([h]) => h)).toEqual(["b", "c"]));
    expect(document.activeElement).toBe(document.body);
  });
});

describe("initialPage", () => {
  test("opens on that page, where the heading says it continues", async () => {
    show(await seeded(kinds("a", "a", "a")), table({ pageSize: 2 }), { initialPage: 2 });
    await waitFor(() => expect(groups()).toEqual([["a (continued)", "t3"]]));
    press("Previous");
    await waitFor(() => expect(groups()).toEqual([["a", "t1", "t2"]]));
  });
});
