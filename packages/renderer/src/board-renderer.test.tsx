// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ForbiddenError, RecordValidationError } from "@yadad/core";
import type { BoardView, DashboardView, DataAdapter, EntityDocument, Field, Registry, TableView } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry, waitForRows, waitForSettled } from "@yadad/testing";
import { useState } from "react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { BoardRenderer } from "./board-renderer.js";
import { DashboardRenderer } from "./dashboard-renderer.js";
import type { DocumentSet } from "./document-set.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 4,
  id: "task",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "list", type: "select", label: "List", options: { source: "static", values: ["Home", "Work"] } },
    { id: "done", type: "boolean", label: "Done" },
    { id: "assignee", type: "reference", label: "Assignee", entity: "person", display: "name" },
    { id: "notes", type: "text", label: "Notes" },
  ],
};
const person: EntityDocument = {
  kind: "entity",
  specVersion: 4,
  id: "person",
  revision: 1,
  fields: [{ id: "name", type: "text", label: "Name" }],
};

const board: BoardView = {
  kind: "board",
  specVersion: 4,
  id: "tasks_board",
  title: "Tasks",
  entity: "task",
  revision: 1,
  dataSource: "default",
  groupBy: [{ field: "list" }, { field: "done" }, { field: "assignee" }],
  titleField: "title",
  cardFields: ["notes"],
  editable: true,
};
const history: TableView = { kind: "table", specVersion: 4, id: "task_history", title: "Task history", entity: "task", revision: 1, dataSource: "default", columns: [{ field: "title" }, { field: "list" }] };
const documents: DocumentSet = {
  entities: new Map([
    [entity.id, entity],
    [person.id, person],
  ]),
  views: new Map<string, BoardView | TableView>([
    [board.id, board],
    [history.id, history],
  ]),
};

async function seed(extraPeople: readonly string[] = []) {
  const db = createMemoryAdapter();
  const ada = await db.create("person", { name: "Ada" }, { entityRevision: 1 });
  const bo = await db.create("person", { name: "Bo" }, { entityRevision: 1 });
  for (const name of extraPeople) await db.create("person", { name }, { entityRevision: 1 });
  const ids: Record<string, string> = { Ada: ada.id, Bo: bo.id };
  for (const values of [
    { title: "Pay rent", list: "Home", done: false, assignee: ada.id, notes: "Due soon" },
    { title: "Call Ada", list: "Work", done: true },
    { title: "Book flights", list: "Home", done: false, assignee: bo.id },
    { title: "Unsorted" },
  ]) {
    const record = await db.create("task", values, { entityRevision: 1 });
    ids[values.title] = record.id;
  }
  return { db, ids };
}

interface Options {
  readonly view?: BoardView;
  readonly entity?: EntityDocument;
  readonly adapter?: DataAdapter;
  readonly registry?: Registry<ReactNode>;
  readonly groupBy?: string;
  readonly initialGroupBy?: string;
  readonly onGroupByChange?: (field: string) => void;
  readonly docs?: DocumentSet;
  readonly reloadKey?: unknown;
  readonly extraPeople?: readonly string[];
}

async function open(options: Options = {}) {
  const seeded = await seed(options.extraPeople ?? []);
  const adapter = options.adapter ?? seeded.db;
  const props = {
    entity: options.entity ?? entity,
    view: options.view ?? board,
    registry: options.registry ?? mockRegistry,
    dataSources: new Map([["default", adapter]]),
    entities: documents.entities,
    documents: options.docs ?? documents,
    ...(options.groupBy !== undefined ? { groupBy: options.groupBy } : {}),
    ...(options.initialGroupBy !== undefined ? { initialGroupBy: options.initialGroupBy } : {}),
    ...(options.onGroupByChange ? { onGroupByChange: options.onGroupByChange } : {}),
    ...(options.reloadKey !== undefined ? { reloadKey: options.reloadKey } : {}),
  };
  const ui = render(<BoardRenderer {...props} />);
  await waitForRows(document.body);
  return { ...seeded, rerender: (next: Partial<Options>) => ui.rerender(<BoardRenderer {...props} {...next} />) };
}

const column = (id: string): HTMLElement => screen.getByTestId(`column-${id}`);
const titles = (id: string): string[] => [...column(id).querySelectorAll("[data-yadad-board-title]")].map((n) => n.textContent ?? "");
const status = (): string => screen.getByTestId("board-status").textContent ?? "";
const groupBy = (field: string): void => {
  fireEvent.change(screen.getByRole("combobox", { name: "Group by" }), { target: { value: field } });
};

/** Moves a card through the component's "Move to…" path. */
function moveTo(title: string, columnId: string): void {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Move to… ${title}`) }));
  fireEvent.change(screen.getByRole("combobox", { name: new RegExp(`^Move ${title}`) }), { target: { value: columnId } });
  fireEvent.click(screen.getByRole("button", { name: "Move" }));
}

describe("groupings", () => {
  test("a select field gives one column per option, plus an empty column for cards without a value", async () => {
    await open();
    expect(screen.getByRole("group", { name: "Tasks" })).toBeTruthy();
    expect(titles("v:Home").sort()).toEqual(["Book flights", "Pay rent"]);
    expect(titles("v:Work")).toEqual(["Call Ada"]);
    expect(titles("empty")).toEqual(["Unsorted"]);
    expect(column("empty").getAttribute("aria-label")).toBe("No List, 1 cards");
  });

  test("card fields use the field's Display and the card's accessible name lists them", async () => {
    await open();
    expect(screen.getByRole("group", { name: "Pay rent, Notes: Due soon" })).toBeTruthy();
    expect(within(column("v:Home")).getByTestId("display-notes").textContent).toBe("Due soon");
  });

  test("a boolean field gives Yes and No columns", async () => {
    await open();
    groupBy("done");
    await waitFor(() => expect(titles("v:true")).toEqual(["Call Ada"]));
    expect(titles("v:false").sort()).toEqual(["Book flights", "Pay rent", "Unsorted"]);
    expect(status()).toBe("Grouped by Done, 2 columns");
  });

  test("a reference field gives one column per target record, in the order of their names", async () => {
    // columnsFrom: "options" (RFC 0008 item 10, opt-in): columns come from the
    // target records, so a person with no cards is still a column and drop target.
    const { ids } = await open({ view: { ...board, columnsFrom: "options" }, extraPeople: ["Cy"] });
    groupBy("assignee");
    await waitFor(() => expect(titles(`v:${ids["Ada"]}`)).toEqual(["Pay rent"]));
    expect(titles(`v:${ids["Bo"]}`)).toEqual(["Book flights"]);
    expect(titles("empty").sort()).toEqual(["Call Ada", "Unsorted"]);
    const headings = screen.getAllByRole("heading", { level: 4 }).map((h) => h.textContent);
    expect(headings).toEqual(["Ada (1)", "Bo (1)", "Cy (0)", "No Assignee (2)"]);
  });

  test("the default records grouping has no column for a person with no cards, and pays no target fetch", async () => {
    const db = createMemoryAdapter();
    const ada = await db.create("person", { name: "Ada" }, { entityRevision: 1 });
    await db.create("person", { name: "Cy" }, { entityRevision: 1 }); // no cards point at Cy
    await db.create("task", { title: "Pay rent", assignee: ada.id }, { entityRevision: 1 });
    const find = vi.spyOn(db, "find");
    render(<BoardRenderer entity={entity} view={{ ...board, groupBy: [{ field: "assignee" }] }} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={documents.entities} />);
    await waitForSettled(document.body);
    // Card 127: the column's label is the target record's resolved name — a real read; wait for it.
    await waitFor(() => expect(screen.getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toEqual(["Ada (1)"]));
    // only the card find ran — no query against the target entity (the cap and the latency both stand down)
    expect(find.mock.calls.filter(([e]) => e === "person")).toHaveLength(0);
  });

  test("a reference grouping settles: not aria-busy with the default grouping, an unwired target or a loaded target", async () => {
    const db = createMemoryAdapter();
    const ada = await db.create("person", { name: "Ada" }, { entityRevision: 1 });
    await db.create("task", { title: "Pay rent", assignee: ada.id }, { entityRevision: 1 });
    const grouped = { ...board, groupBy: [{ field: "assignee" }] };
    // wired target, options mode: busy until the target fetch lands, then settled
    const wired = render(<BoardRenderer entity={entity} view={{ ...grouped, columnsFrom: "options" }} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={documents.entities} />);
    await waitForSettled(document.body);
    expect(screen.getByText("Pay rent")).toBeTruthy();
    expect(wired.container.querySelector("[aria-busy='true']")).toBeNull();
    wired.unmount();
    // unwired target: warns as before, but is not busy forever
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const unwired = render(<BoardRenderer entity={entity} view={{ ...grouped, columnsFrom: "options" }} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={new Map()} />);
    await waitForSettled(document.body);
    expect(unwired.container.querySelector("[aria-busy='true']")).toBeNull();
    warn.mockRestore();
  });

  test("a value that matches no column goes to a non-droppable Other column", async () => {
    const { db } = await seed();
    await db.create("task", { title: "Odd", list: "Gone" }, { entityRevision: 1 });
    render(<BoardRenderer entity={entity} view={board} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={documents.entities} />);
    await waitForRows(document.body);
    expect(titles("other")).toEqual(["Odd"]);
    expect(column("other").getAttribute("data-droppable")).toBe("false");
  });
});

describe("the hidden empty column stays a move target (56b)", () => {
  const optionLabels = (): string[] => [...screen.getByRole("combobox", { name: /^Move / }).querySelectorAll("option")].map((o) => o.textContent ?? "");
  const openMenu = (title: string): void => void fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Move to… ${title}`) }));

  // A board that draws hiddenColumns only while a card is being dragged, as the component set is meant to.
  function dragRegistry(): Registry<ReactNode> {
    return {
      ...mockRegistry,
      layout: {
        ...mockRegistry.layout,
        Board: (props) => {
          const [dragging, setDragging] = useState(false);
          const shown = dragging ? [...props.columns, ...(props.hiddenColumns ?? [])] : props.columns;
          return (
            <section data-testid="board">
              <div role="status" data-testid="board-status">{props.announcement?.text}</div>
              {shown.map((col) => (
                <div key={col.id} data-testid={`column-${col.id}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const id = e.dataTransfer.getData("text/plain"); setDragging(false); if (col.droppable && id) props.onMove?.(id, col.id); }}>
                  {col.cards.map((card) => (
                    <div key={card.id} data-testid={`card-${card.id}`} draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", card.id); setDragging(true); }} onDragEnd={() => setDragging(false)}>
                      {card.content}
                    </div>
                  ))}
                </div>
              ))}
            </section>
          );
        },
      },
    };
  }
  const transfer = (id: string): DataTransfer => ({ types: ["text/plain"], getData: () => id, setData: () => undefined }) as unknown as DataTransfer;

  test("Move to… offers No List while its column is hidden, and the column shows once it has a card", async () => {
    const { ids } = await open();
    moveTo("Unsorted", "v:Home");
    await waitFor(() => expect(status()).toBe("Moved Unsorted to Home"));
    expect(screen.queryByTestId("column-empty")).toBeNull();
    openMenu("Call Ada");
    expect(optionLabels()).toContain("No List");
    fireEvent.change(screen.getByRole("combobox", { name: /^Move Call Ada/ }), { target: { value: "empty" } });
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() => expect(status()).toBe("Moved Call Ada to No List"));
    expect(titles("empty")).toEqual(["Call Ada"]);
    expect(ids["Call Ada"]).toBeDefined();
  });

  test("a required grouping field has no no-value target", async () => {
    const requiredEntity: EntityDocument = { ...entity, fields: entity.fields.map((f) => (f.id === "list" ? { ...f, required: true } : f)) as EntityDocument["fields"] };
    await open({ entity: requiredEntity });
    expect(screen.queryByTestId("column-empty")).toBeNull();
    openMenu("Call Ada");
    expect(optionLabels()).not.toContain("No List");
  });

  test("dragging shows the hidden column as a drop target; the card dropped there fills it", async () => {
    const { db, ids } = await open({ registry: dragRegistry() });
    fireEvent.drop(screen.getByTestId("column-v:Home"), { dataTransfer: transfer(ids["Unsorted"]!) });
    await waitFor(() => expect(titles("v:Home")).toContain("Unsorted"));
    expect(screen.queryByTestId("column-empty")).toBeNull();
    fireEvent.dragStart(screen.getByTestId(`card-${ids["Call Ada"]}`), { dataTransfer: transfer(ids["Call Ada"]!) });
    const target = await screen.findByTestId("column-empty");
    fireEvent.drop(target, { dataTransfer: transfer(ids["Call Ada"]!) });
    await waitFor(() => expect(titles("empty")).toEqual(["Call Ada"]));
    expect((await db.findOne("task", ids["Call Ada"]!))?.values["list"] ?? null).toBeNull();
  });
});

describe("switching the grouping", () => {
  test("uncontrolled: the choice sticks, is reported, and never reloads the cards", async () => {
    const { db } = await seed();
    const find = vi.fn(db.find);
    const changes: string[] = [];
    render(<BoardRenderer entity={entity} view={board} registry={mockRegistry} dataSources={new Map([["default", { ...db, find }]])} entities={documents.entities} onGroupByChange={(f) => changes.push(f)} />);
    await waitForRows(document.body);
    const taskCalls = () => find.mock.calls.filter(([name]) => name === "task").length;
    const before = taskCalls();
    groupBy("done");
    await screen.findByTestId("column-v:true");
    expect(changes).toEqual(["done"]);
    expect((screen.getByRole("combobox", { name: "Group by" }) as HTMLSelectElement).value).toBe("done");
    expect(taskCalls()).toBe(before);
  });

  test("controlled: the prop wins until the host changes it; the choice is still reported", async () => {
    const changes: string[] = [];
    const { rerender } = await open({ groupBy: "done", onGroupByChange: (f) => changes.push(f) });
    await screen.findByTestId("column-v:true");
    groupBy("list");
    expect(changes).toEqual(["list"]);
    expect(screen.queryByTestId("column-v:Home")).toBeNull();
    rerender({ groupBy: "list" });
    expect(await screen.findByTestId("column-v:Home")).toBeTruthy();
  });

  test("an unknown controlled id falls back to the first grouping", async () => {
    await open({ groupBy: "nope" });
    expect(screen.getByTestId("column-v:Home")).toBeTruthy();
  });

  test("initialGroupBy opens the board on another grouping, and the viewer can still switch", async () => {
    // A state grid opens a board in a grouping without taking control of it
    // (the controlled `groupBy` was the only way, and it froze the switcher).
    const changes: string[] = [];
    await open({ initialGroupBy: "done", onGroupByChange: (f) => changes.push(f) });
    expect(screen.getByTestId("column-v:true")).toBeTruthy();
    expect(screen.queryByTestId("column-v:Home")).toBeNull();
    groupBy("list"); // uncontrolled: the switcher still works
    expect(changes).toEqual(["list"]); // the seed is not a viewer choice
    expect(await screen.findByTestId("column-v:Home")).toBeTruthy();
  });

  test("an unknown initialGroupBy falls back to the default grouping", async () => {
    await open({ initialGroupBy: "nope" });
    expect(screen.getByTestId("column-v:Home")).toBeTruthy();
  });

  test("groupBy wins over initialGroupBy", async () => {
    await open({ groupBy: "list", initialGroupBy: "done" });
    expect(screen.getByTestId("column-v:Home")).toBeTruthy();
    expect(screen.queryByTestId("column-v:true")).toBeNull();
  });

  test("a single grouping has no switcher", async () => {
    await open({ view: { ...board, groupBy: [{ field: "list" }] } });
    expect(screen.queryByRole("combobox", { name: "Group by" })).toBeNull();
  });
});

describe("moving a card", () => {
  test("sends only the grouping field with the record's version, then shows the card in the new column", async () => {
    const { db, ids } = await seed();
    const calls: unknown[][] = [];
    const spy: DataAdapter = { ...db, update: (...args) => (calls.push(args), db.update(...args)) };
    await open({ adapter: spy });
    const before = (await db.findOne("task", ids["Pay rent"]!))!;
    moveTo("Pay rent", "v:Work");
    expect(titles("v:Work")).toContain("Pay rent"); // optimistic
    await waitFor(() => expect(status()).toBe("Moved Pay rent to Work"));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.slice(1)).toEqual([before.id, { list: "Work" }, { entityRevision: 1, baseVersion: before.version }]);
    expect(titles("v:Home")).not.toContain("Pay rent");
    expect((await db.findOne("task", before.id))?.values["list"]).toBe("Work");
    expect(screen.queryByRole("alert")).toBeNull();
    moveTo("Pay rent", "v:Home"); // uses the new version: no conflict
    await waitFor(() => expect(status()).toBe("Moved Pay rent to Home"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("moving to the empty column clears the field", async () => {
    const { db, ids } = await open();
    moveTo("Call Ada", "empty");
    await waitFor(() => expect(status()).toBe("Moved Call Ada to No List"));
    expect((await db.findOne("task", ids["Call Ada"]!))?.values["list"] ?? null).toBeNull();
  });

  test("a reference grouping moves to a target record's id", async () => {
    const { db, ids } = await open();
    groupBy("assignee");
    await screen.findByTestId(`column-v:${ids["Bo"]}`);
    // Card 127: the move announces the column by its resolved label — a real read; wait for it.
    await waitFor(() => expect(column(`v:${ids["Bo"]}`).getAttribute("aria-label")).toContain("Bo"));
    moveTo("Pay rent", `v:${ids["Bo"]}`);
    await waitFor(() => expect(status()).toBe("Moved Pay rent to Bo"));
    expect((await db.findOne("task", ids["Pay rent"]!))?.values["assignee"]).toBe(ids["Bo"]);
  });

  test("a move whose saved record has a new id shows exactly one card in the new column", async () => {
    // A records host whose ids encode the moved value answers the update with
    // a NEW id: the old copy must go and the new one must appear, no reload.
    const { db } = await seed();
    const renaming: DataAdapter = {
      ...db,
      async update(entity, id, patch, meta) {
        const saved = await db.update(entity, id, patch, meta);
        return { ...saved, id: `${id}:${patch["list"] ?? "?"}` };
      },
    };
    await open({ adapter: renaming });
    moveTo("Pay rent", "v:Work");
    await waitFor(() => expect(status()).toBe("Moved Pay rent to Work"));
    expect(titles("v:Work").filter((t) => t === "Pay rent")).toHaveLength(1);
    expect(titles("v:Home")).not.toContain("Pay rent");
  });

  // A consumer saw a card in both its old and new column after a move out of
  // the empty column (reference group-by) until reload. These pin the engine
  // side: whatever the adapter returned (same id, or a new one), the card the
  // renderer moved must live in exactly one column, and stay there across a
  // reloadKey change. `moveTo` is the Move to… path; the drop path needs a
  // Board with drop handlers (the mock set has none and the real component
  // set lives in another repo), so the drop test wires the same call the
  // component set's drop makes: onMove(cardId, columnId) on drop.
  const DRAG_TYPE = "application/x-yadad-board-card";

  function fakeDataTransfer(pairs: readonly (readonly [string, string])[]): DataTransfer {
    const store = new Map<string, string>(pairs);
    return {
      types: [...store.keys()],
      getData: (t: string) => store.get(t) ?? "",
      setData: (t: string, v: string) => void store.set(t, v),
    } as unknown as DataTransfer;
  }

  async function openWithDrop(options: Options = {}) {
    const dropRegistry: Registry<ReactNode> = {
      ...mockRegistry,
      layout: {
        ...mockRegistry.layout,
        Board: (props) => (
          <section data-testid="board">
            <div role="status" aria-live="polite" data-testid="board-status">
              {props.announcement?.text}
            </div>
            {props.columns.map((col) => (
              <div
                key={col.id}
                data-testid={`column-${col.id}`}
                aria-label={`${col.label}, ${col.cards.length} cards`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
                  const id = e.dataTransfer.getData(DRAG_TYPE);
                  if (col.droppable && id) props.onMove?.(id, col.id);
                }}
              >
                {col.cards.map((card) => (
                  <div key={card.id} data-testid={`card-${card.id}`} data-pending={card.pending} draggable onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, card.id)} aria-label={card.label}>
                    {card.content}
                  </div>
                ))}
              </div>
            ))}
          </section>
        ),
      },
    };
    return open({ ...options, registry: dropRegistry });
  }

  const cardNodes = (cardId: string): HTMLElement[] => Array.from(document.querySelectorAll(`[data-testid="card-${cardId}"]`));

  test("a card moved out of the empty column by the Move to… control ends up in exactly one column and stays after a reload", async () => {
    const { db, ids, rerender } = await open({ groupBy: "assignee" });
    await screen.findByTestId(`column-v:${ids["Ada"]}`);
    // Card 127: the move announces the column by its resolved label — a real read; wait for it.
    await waitFor(() => expect(column(`v:${ids["Ada"]}`).getAttribute("aria-label")).toContain("Ada"));
    expect(titles("empty")).toContain("Unsorted");
    moveTo("Unsorted", `v:${ids["Ada"]}`);
    await waitFor(() => expect(status()).toBe("Moved Unsorted to Ada"));
    expect(cardNodes(ids["Unsorted"]!)).toHaveLength(1);
    expect(titles(`v:${ids["Ada"]}`)).toContain("Unsorted");
    expect(titles("empty")).not.toContain("Unsorted");
    expect((await db.findOne("task", ids["Unsorted"]!))?.values["assignee"]).toBe(ids["Ada"]);
    // A host reload (changed reloadKey) must not resurrect the old copy.
    rerender({ reloadKey: "after-move" });
    await waitFor(() => expect(cardNodes(ids["Unsorted"]!)).toHaveLength(1));
    expect(titles(`v:${ids["Ada"]}`)).toContain("Unsorted");
    expect(titles("empty")).not.toContain("Unsorted");
  });

  test("a card dropped from the empty column onto a person column ends up in exactly one column and stays after a reload", async () => {
    const { db, ids, rerender } = await openWithDrop({ groupBy: "assignee" });
    await screen.findByTestId(`column-v:${ids["Ada"]}`);
    // Card 127: the move announces the column by its resolved label — a real read; wait for it.
    await waitFor(() => expect(column(`v:${ids["Ada"]}`).getAttribute("aria-label")).toContain("Ada"));
    fireEvent.drop(screen.getByTestId(`column-v:${ids["Ada"]}`), {
      dataTransfer: fakeDataTransfer([
        [DRAG_TYPE, ids["Unsorted"]!],
        ["text/plain", ids["Unsorted"]!],
      ]),
    });
    await waitFor(() => expect(status()).toBe("Moved Unsorted to Ada"));
    expect(cardNodes(ids["Unsorted"]!)).toHaveLength(1);
    expect((await db.findOne("task", ids["Unsorted"]!))?.values["assignee"]).toBe(ids["Ada"]);
    rerender({ reloadKey: "after-move" });
    await waitFor(() => expect(cardNodes(ids["Unsorted"]!)).toHaveLength(1));
  });

  test("a refused move (403) puts the card back, shows the message and announces it", async () => {
    const { db } = await seed();
    await open({ adapter: { ...db, update: () => Promise.reject(new ForbiddenError("You may not change this task.")) } });
    moveTo("Pay rent", "v:Work");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("You may not change this task.");
    expect(alert.querySelector("[data-code='forbidden']")).toBeTruthy();
    await waitFor(() => expect(status()).toBe("Could not move Pay rent: You may not change this task."));
    await waitFor(() => expect(titles("v:Home")).toContain("Pay rent"));
    expect(titles("v:Work")).not.toContain("Pay rent");
  });

  test("focus is not lost when the moved card is rebuilt in its new column, or put back by a refusal", async () => {
    const { db } = await seed();
    let refuse = false;
    await open({ adapter: { ...db, update: (...args) => (refuse ? Promise.reject(new ForbiddenError("No.")) : db.update(...args)) } });
    moveTo("Pay rent", "v:Work");
    await waitFor(() => expect(status()).toBe("Moved Pay rent to Work"));
    // The mock board puts focus back on the rebuilt card's button from an
    // effect, which can settle after the status text: wait for it, as the
    // calendar focus test does. Asserting synchronously raced the rebuild.
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Move to… Pay rent/));
    expect(column("v:Work").contains(document.activeElement)).toBe(true);
    refuse = true;
    moveTo("Pay rent", "v:Home");
    await screen.findByRole("alert");
    await waitFor(() => expect(titles("v:Work")).toContain("Pay rent"));
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Move to… Pay rent/));
  });

  test("a validation error (400) shows the adapter's issues and reverts", async () => {
    const { db } = await seed();
    const rejecting: DataAdapter = {
      ...db,
      update: () => Promise.reject(new RecordValidationError("Invalid.", [{ path: "/list", code: "invalid-value", message: "Work is full.", hint: "Pick another list." }])),
    };
    await open({ adapter: rejecting });
    moveTo("Pay rent", "v:Work");
    expect((await screen.findByRole("alert")).textContent).toContain("Work is full.");
    await waitFor(() => expect(titles("v:Home")).toContain("Pay rent"));
  });

  test("a version conflict (409) reverts, shows the message and reloads the server's state", async () => {
    const { db, ids } = await open();
    // Someone else moves the card to the empty column while this viewer has the old version.
    await db.update("task", ids["Pay rent"]!, { list: null }, { entityRevision: 1 });
    moveTo("Pay rent", "v:Work");
    const alert = await screen.findByRole("alert");
    expect(alert.querySelector("[data-code='conflict']")).toBeTruthy();
    await waitFor(() => expect(status()).toMatch(/^Could not move Pay rent: /));
    await waitFor(() => expect(titles("empty")).toContain("Pay rent"));
    expect(titles("v:Home")).not.toContain("Pay rent");
    expect(titles("v:Work")).not.toContain("Pay rent");
  });

  test("a pending card is not movable until the update settles", async () => {
    const { db } = await seed();
    let release: () => void = () => {};
    const slow: DataAdapter = { ...db, update: (...args) => new Promise((resolve) => (release = () => void db.update(...args).then(resolve))) };
    await open({ adapter: slow });
    moveTo("Call Ada", "v:Home");
    const card = [...document.querySelectorAll("[data-pending='true']")][0] as HTMLElement;
    expect(card.textContent).toContain("Call Ada");
    expect(within(card).queryByRole("button", { name: /^Move to…/ })).toBeNull();
    release();
    await waitFor(() => expect(status()).toBe("Moved Call Ada to Home"));
    expect(document.querySelector("[data-pending='true']")).toBeNull();
  });

  test("a card whose grouping field is locked by can.fields is not movable, its neighbours are (RFC 0008 item 9)", async () => {
    const { db, ids } = await seed();
    const update = vi.fn(db.update);
    const withCan: DataAdapter = {
      ...db,
      update,
      async find(entity, query) {
        const page = await db.find(entity, query);
        return { ...page, items: page.items.map((r) => (r.id === ids["Pay rent"] ? { ...r, can: { ...r.can, fields: { list: false } } } : r)) };
      },
    };
    await open({ adapter: withCan });
    expect(within(screen.getByTestId(`card-${ids["Pay rent"]}`)).queryByRole("button", { name: /^Move to…/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Move to… Call Ada/ })).toBeTruthy(); // can.fields narrows per record, not per board
    moveTo("Call Ada", "v:Home");
    await waitFor(() => expect(status()).toBe("Moved Call Ada to Home"));
    expect(update).toHaveBeenCalledTimes(1);
  });

  test("when the view is not editable nothing is movable", async () => {
    const { db } = await seed();
    const update = vi.fn(db.update);
    await open({ view: { ...board, editable: false }, adapter: { ...db, update } });
    expect(screen.queryByRole("button", { name: /^Move to…/ })).toBeNull();
    cleanup();
    const { editable: _editable, ...readOnly } = board;
    await open({ view: readOnly, adapter: { ...db, update } });
    expect(screen.queryByRole("button", { name: /^Move to…/ })).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });
});

describe("states", () => {
  test("a registry with no board component gets an error summary naming the view", async () => {
    const { Board: _none, ...layout } = mockRegistry.layout;
    const { db } = await seed();
    render(<BoardRenderer entity={entity} view={board} registry={{ ...mockRegistry, layout }} dataSources={new Map([["default", db]])} entities={documents.entities} />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This registry has no layout.Board component, so the board view tasks_board cannot be shown.");
    expect(alert.querySelector("[data-path='/layout/Board'][data-code='required']")).toBeTruthy();
  });

  test("a missing data source or field is reported in the core error format", async () => {
    render(<BoardRenderer entity={entity} view={{ ...board, cardFields: ["nope"] }} registry={mockRegistry} dataSources={new Map()} />);
    const paths = [...(await screen.findByRole("alert")).querySelectorAll("li")].map((li) => li.getAttribute("data-path"));
    expect(paths).toEqual(["/dataSource", "/cardFields/0"]);
  });

  test("a failed load shows the message and a Retry that loads again", async () => {
    const { db } = await seed();
    let fail = true;
    const flaky: DataAdapter = { ...db, find: (name, query) => (fail ? Promise.reject(new Error("The server responded with status 503.")) : db.find(name, query)) };
    render(<BoardRenderer entity={entity} view={board} registry={mockRegistry} dataSources={new Map([["default", flaky]])} entities={documents.entities} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load records: The server responded with status 503.");
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitForRows(document.body);
    expect(screen.getByText("Pay rent")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("past the cap a notice says how many cards are shown", async () => {
    const { db } = await seed();
    const item = (await db.find("task", {})).items[0]!;
    const many: DataAdapter = {
      ...db,
      find: (name, query) =>
        name === "task" ? Promise.resolve({ items: Array.from({ length: query.page?.limit ?? 500 }, (_, i) => ({ ...item, id: `${query.page && "offset" in query.page ? query.page.offset : 0}-${i}` })), total: 1412 }) : db.find(name, query),
    };
    render(<BoardRenderer entity={entity} view={board} registry={mockRegistry} dataSources={new Map([["default", many]])} entities={documents.entities} />);
    const notice = await screen.findByTestId("board-notice");
    expect(notice.textContent).toMatch(/Showing the first 1,000 of 1,412 cards\. Narrow the filter\./);
  });
});

describe("row action", () => {
  const withAction: BoardView = { ...board, rowAction: { open: "task_history", bind: [{ field: "list", to: "list" }] } };

  test("activating a card opens the target table for it, and Back returns to the same grouping", async () => {
    await open({ view: withAction });
    groupBy("done");
    await screen.findByTestId("column-v:true");
    fireEvent.click(screen.getByRole("button", { name: "Pay rent, Notes: Due soon" }));
    const heading = await screen.findByRole("heading", { name: "Task history: List = Home" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const table = await screen.findByRole("table", { name: "Task history" });
    await waitFor(() => expect(within(table).getAllByRole("row").length).toBe(3)); // header + the two "Home" tasks
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("table", { name: "Task history" })).toBeNull();
    expect((screen.getByRole("combobox", { name: "Group by" }) as HTMLSelectElement).value).toBe("done");
  });

  test("cards are not buttons without a rowAction", async () => {
    await open();
    expect(screen.queryByRole("button", { name: "Pay rent, Notes: Due soon" })).toBeNull();
  });

  test("a row action whose target cannot be found is reported", async () => {
    const { db } = await seed();
    render(<BoardRenderer entity={entity} view={withAction} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={documents.entities} documents={{ entities: documents.entities, views: new Map([[board.id, board]]) }} />);
    expect((await screen.findByRole("alert")).textContent).toContain('Row action opens "task_history", which is not a table view in the document set.');
  });
});

describe("record actions on cards (RFC 0007)", () => {
  const withActions: BoardView = {
    ...board,
    recordActions: ["publish", "archive"],
  };
  const actionsEntity: EntityDocument = {
    ...entity,
    actions: [{ id: "publish", label: "Publish" }, { id: "archive", label: "Archive", confirm: { message: "Archive it?", tone: "danger" }, input: [{ id: "reason", type: "text", label: "Reason" }] }],
  };

  /** Buttons inside one card (several cards offer the same actions). */
  const cardButton = (id: string, action: string): HTMLButtonElement =>
    within(screen.getByTestId(`card-${id}`)).getByTestId(`action-${action}`) as HTMLButtonElement;
  const confirmButton = (): HTMLButtonElement =>
    [...(document.querySelector("[data-testid='dialog']")?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Archive") as HTMLButtonElement;

  /** Seed the four tasks into an adapter built with these options; returns it with the record ids by title. */
  async function seeded(options: Parameters<typeof createMemoryAdapter>[0]): Promise<{ db: ReturnType<typeof createMemoryAdapter>; ids: Record<string, string> }> {
    const db = createMemoryAdapter(options);
    const ids: Record<string, string> = {};
    for (const values of [
      { title: "Pay rent", list: "Home", done: false, notes: "Due soon" },
      { title: "Call Ada", list: "Work", done: true },
      { title: "Book flights", list: "Home", done: false },
      { title: "Unsorted" },
    ]) {
      const record = await db.create("task", values, { entityRevision: 1 });
      ids[values.title] = record.id;
    }
    return { db, ids };
  }

  test("a card offers its available actions, an action runs and reloads, and a withheld action is hidden", async () => {
    let acts = 0;
    const { db, ids } = await seeded({
      actions: {
        "task.publish": (record) => {
          acts++;
          return { values: { notes: `published:${String(record.values.title)}` } };
        },
        "task.archive": () => ({ remove: true }),
      },
      recordPermissions: (record) => (record.values.title === "Call Ada" ? { actions: { publish: false } } : undefined),
    });
    render(
      <BoardRenderer entity={actionsEntity} view={withActions} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={documents.entities} documents={documents} />,
    );
    await waitForRows(document.body);
    expect(cardButton(ids["Pay rent"]!, "publish")).toBeTruthy();
    expect(cardButton(ids["Pay rent"]!, "archive")).toBeTruthy();
    expect(within(screen.getByTestId(`card-${ids["Call Ada"]}`)).queryByTestId("action-publish")).toBeNull(); // withheld by can.actions
    fireEvent.click(cardButton(ids["Pay rent"]!, "publish"));
    await waitFor(() => expect(acts).toBe(1));
    // waitFor(acts) proves the handler ran; the live region lands a tick later.
    await waitFor(() => expect(status()).toBe("Publish done")); // the view's live region carries it
    await waitFor(() => expect(screen.getByText("published:Pay rent")).toBeTruthy()); // reloaded with the new notes
    expect(titles("v:Home").sort()).toEqual(["Book flights", "Pay rent"]);
  });

  test("a press with no act: the data source replaced the board with an ErrorSummary", async () => {
    const { db } = await seed(); // no action handlers: the adapter does not advertise act
    render(<BoardRenderer entity={actionsEntity} view={withActions} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={documents.entities} documents={documents} />);
    await waitFor(() => expect(document.querySelector("[data-testid='error-summary']")?.textContent).toContain("The data source of view tasks_board cannot run actions."));
    expect(screen.queryByTestId("board-columns")).toBeNull();
  });

  test("an action refused shows the view's ErrorSummary and reloads the cards", async () => {
    const { db, ids } = await seeded({
      actions: { "task.publish": () => { throw new ForbiddenError("Only editors may publish."); } },
      recordPermissions: () => ({ actions: { archive: false } }),
    });
    render(
      <BoardRenderer entity={actionsEntity} view={withActions} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={documents.entities} documents={documents} />,
    );
    await waitForRows(document.body);
    fireEvent.click(cardButton(ids["Pay rent"]!, "publish"));
    await waitFor(() => expect(document.querySelector("[data-testid='error-summary']")?.textContent).toContain("Only editors may publish."));
    await waitFor(() => expect(screen.getByText("Due soon")).toBeTruthy()); // reloaded; the card is as it was
  });

  test("an action with confirm and input opens the dialog built for layout.Dialog", async () => {
    const { db, ids } = await seeded({
      actions: { "task.publish": () => ({ values: {} }), "task.archive": (record, input) => ({ values: { notes: `archived:${String(input?.reason)}` } }) },
      recordPermissions: () => ({ actions: { publish: false } }),
    });
    render(
      <BoardRenderer entity={actionsEntity} view={withActions} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={documents.entities} documents={documents} />,
    );
    await waitForRows(document.body);
    fireEvent.click(cardButton(ids["Pay rent"]!, "archive"));
    expect(document.querySelector("[data-testid='dialog']")?.getAttribute("aria-label")).toBe("Archive");
    expect(document.querySelector("[data-testid='dialog']")?.textContent).toContain("Archive it?");
    fireEvent.change(document.querySelector("[data-testid='input-reason']")!, { target: { value: "done" } });
    fireEvent.click(confirmButton());
    await waitFor(() => expect(screen.getByText("archived:done")).toBeTruthy());
  });

  // The board clears its cards while it reloads, so the pressed button is replaced by a new node. The
  // test holds the reload open until the board reports busy, so both the loading render and the rebuilt
  // card always happen (a fast reload used to keep the old node and pass by timing alone).
  test("a card press returns focus to the card's button after the reload (todo-app F9)", async () => {
    const base = await seeded({ actions: { "task.publish": () => ({ values: { notes: "published" } }) } });
    const inner = base.db.act!.bind(base.db);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reloadGated = false;
    let finishReload: () => void = () => undefined;
    const reloadGate = new Promise<void>((resolve) => {
      finishReload = resolve;
    });
    const db = {
      ...base.db,
      act: async (e: string, id: string, a: string, request: Parameters<NonNullable<typeof inner>>[3]) => {
        await gate;
        const done = await inner(e, id, a, request);
        reloadGated = true; // the reload that follows waits for the test
        return done;
      },
      find: async (...args: Parameters<typeof base.db.find>) => {
        if (reloadGated) await reloadGate;
        return base.db.find(...args);
      },
    };
    render(
      <BoardRenderer entity={actionsEntity} view={withActions} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={documents.entities} documents={documents} />,
    );
    await waitForRows(document.body);
    const btn = cardButton(base.ids["Pay rent"]!, "publish");
    btn.focus();
    fireEvent.click(btn);
    await waitFor(() => expect(btn.disabled).toBe(true));
    btn.disabled = false; // jsdom keeps focus on a disabled button; the browser drops it to BODY
    btn.blur();
    btn.disabled = true;
    expect(document.activeElement).toBe(document.body);
    release();
    await waitFor(() => expect(status()).toBe("Publish done"));
    await waitFor(() => expect(screen.getByRole("group", { name: "Tasks" }).getAttribute("aria-busy")).toBe("true")); // reloading: the cards are gone
    expect(btn.isConnected).toBe(false);
    finishReload();
    await waitFor(() => expect(screen.getByText("published")).toBeTruthy()); // reloaded with the new notes
    // The card was rebuilt, so focus belongs on the new node: wait for that real condition.
    await waitFor(() => expect(document.activeElement).toBe(cardButton(base.ids["Pay rent"]!, "publish")));
  });

  // 51g: a board action that moves its card leaves a neighbour at the card's old path, with a button of the
  // same text. Focus must not land on it.
  test("focus follows the moved card and never lands on a neighbour that took its place", async () => {
    const base = await seeded({ actions: { "task.publish": () => ({ values: { list: "Work" } }) } });
    const inner = base.db.act!.bind(base.db);
    let reloadGated = false;
    let finishReload: () => void = () => undefined;
    const reloadGate = new Promise<void>((resolve) => {
      finishReload = resolve;
    });
    const db = {
      ...base.db,
      act: async (e: string, id: string, a: string, request: Parameters<NonNullable<typeof inner>>[3]) => {
        const done = await inner(e, id, a, request);
        reloadGated = true; // the reload that follows waits for the test
        return done;
      },
      find: async (...args: Parameters<typeof base.db.find>) => {
        if (reloadGated) await reloadGate;
        return base.db.find(...args);
      },
    };
    render(
      <BoardRenderer entity={actionsEntity} view={withActions} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={documents.entities} documents={documents} />,
    );
    await waitForRows(document.body);
    const btn = cardButton(base.ids["Book flights"]!, "publish"); // first card of Home
    btn.focus();
    fireEvent.click(btn);
    await waitFor(() => expect(btn.disabled).toBe(true));
    btn.disabled = false; // jsdom keeps focus on a disabled button; the browser drops it to body
    btn.blur();
    btn.disabled = true;
    await waitFor(() => expect(screen.getByRole("group", { name: "Tasks" }).getAttribute("aria-busy")).toBe("true")); // reloading: the cards are gone
    expect(btn.isConnected).toBe(false);
    expect(document.activeElement).toBe(document.body);
    finishReload();
    await waitFor(() => expect(titles("v:Work")).toContain("Book flights")); // the card moved
    await waitFor(() => expect(screen.getByRole("group", { name: "Tasks" }).getAttribute("aria-busy")).not.toBe("true"));
    await new Promise((resolve) => setTimeout(resolve, 50)); // let the focus-return effect run its retries
    const neighbour = cardButton(base.ids["Pay rent"]!, "publish");
    expect(document.activeElement).not.toBe(neighbour);
    // 57f: the same record, found by its id in its new column, gets focus (the same action's button).
    expect(document.activeElement).toBe(cardButton(base.ids["Book flights"]!, "publish"));
  });
});

describe("in a dashboard", () => {
  const dashboard: DashboardView = {
    kind: "dashboard",
    specVersion: 4,
    id: "overview",
    title: "Overview",
    revision: 1,
    tabs: [{ id: "plan", title: "Plan", items: [{ id: "b", x: 0, y: 0, w: 12, h: 8, widget: "view", view: "tasks_board" }] }],
  };

  test("the view widget embeds a board", async () => {
    const { db } = await seed();
    render(<DashboardRenderer dashboard={dashboard} documents={documents} registry={mockRegistry} dataSources={new Map([["default", db]])} />);
    expect(await screen.findByRole("group", { name: "Tasks" })).toBeTruthy();
    await waitForSettled(document.body);
    expect(screen.getByText("Pay rent")).toBeTruthy();
  });

  test("moving a card refreshes the count widget beside it", async () => {
    // A move is a write: without the bump, the count next to the board keeps
    // the old total until the page reloads.
    const { db } = await seed();
    const count: DashboardView = {
      kind: "dashboard",
      specVersion: 4,
      id: "overview",
      title: "Overview",
      revision: 1,
      tabs: [
        {
          id: "plan",
          title: "Plan",
          items: [
            { id: "b", x: 0, y: 0, w: 8, h: 8, widget: "view", view: "tasks_board" },
            { id: "n", x: 8, y: 0, w: 4, h: 1, widget: "count", label: "Work", view: "task_history", filter: { op: "eq", field: "list", value: "Work" } },
          ],
        },
      ],
    };
    render(<DashboardRenderer dashboard={count} documents={documents} registry={mockRegistry} dataSources={new Map([["default", db]])} />);
    await waitForRows(document.body);
    await waitFor(() => expect(screen.getByTestId("count").textContent).toContain("1"));
    moveTo("Pay rent", "v:Work");
    await waitFor(() => expect(screen.getByTestId("count").textContent).toContain("2"));
  });

  test("a count widget pointing at a board is reported", async () => {
    const { db } = await seed();
    const bad: DashboardView = { ...dashboard, tabs: [{ id: "plan", title: "Plan", items: [{ id: "n", x: 0, y: 0, w: 4, h: 1, widget: "count", label: "Tasks", view: "tasks_board" }] }] };
    render(<DashboardRenderer dashboard={bad} documents={documents} registry={mockRegistry} dataSources={new Map([["default", db]])} />);
    expect((await screen.findByRole("alert")).textContent).toContain("needs a table view");
  });
});

describe("RFC 0008 surfaces (card 47e)", () => {
  test("a doneField view gives every card a checkbox that writes the boolean (item 3)", async () => {
    const { db, ids } = await seed();
    const update = vi.fn(db.update);
    await open({ view: { ...board, doneField: "done" }, adapter: { ...db, update } });
    const box = within(screen.getByTestId(`card-${ids["Book flights"]}`)).getByRole("checkbox", { name: "Done: Book flights" });
    fireEvent.click(box);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const [entityName, id, patchValues, meta] = update.mock.calls[0] as [string, string, Record<string, unknown>, { baseVersion?: string }];
    expect([entityName, id, patchValues, typeof meta.baseVersion]).toEqual(["task", ids["Book flights"], { done: true }, "string"]);
    await waitFor(() => expect((within(screen.getByTestId(`card-${ids["Book flights"]}`)).getByRole("checkbox", { name: "Done: Book flights" }) as HTMLInputElement).checked).toBe(true));
    expect(status()).toBe("Book flights marked done");
  });

  // Focus after the done toggle (card 57a): the browser drops focus to body when the checkbox is disabled
  // for the save (jsdom keeps it), so the wrapped update does the same, and a find that hides done records
  // stands for a view filter.
  describe("focus after the done toggle (card 57a)", () => {
    const browserLike = (db: DataAdapter, options: { hideDone?: boolean; fail?: boolean } = {}): DataAdapter => ({
      ...db,
      async update(...args) {
        (document.activeElement as HTMLElement | null)?.blur();
        if (options.fail) throw new ForbiddenError("Refused");
        const saved = await db.update(...args);
        // A hiding filter only bites on a reload, and only a refused save reloads: the answer is lost after the write.
        if (options.hideDone) throw new ForbiddenError("Answer lost");
        return saved;
      },
      async find(findEntity, query) {
        const page = await db.find(findEntity, query);
        return options.hideDone ? { ...page, items: page.items.filter((r) => r.values.done !== true) } : page;
      },
    });
    const boxOf = (id: string, name: string): HTMLInputElement => within(screen.getByTestId(`card-${id}`)).getByRole("checkbox", { name }) as HTMLInputElement;

    test("a keyboard toggle leaves focus on the same card's checkbox after the reload rebuilt it", async () => {
      const { db, ids } = await seed();
      await open({ view: { ...board, doneField: "done" }, adapter: browserLike(db) });
      const box = boxOf(ids["Book flights"]!, "Done: Book flights");
      box.focus();
      fireEvent.click(box);
      await waitFor(() => expect(status()).toBe("Book flights marked done"));
      await waitFor(() => expect(document.activeElement).toBe(boxOf(ids["Book flights"]!, "Done: Book flights")));
    });

    test("a record that is no longer shown leaves focus alone, not on its neighbour", async () => {
      const { db, ids } = await seed();
      await open({ view: { ...board, doneField: "done" }, adapter: browserLike(db, { hideDone: true }) });
      const box = boxOf(ids["Book flights"]!, "Done: Book flights");
      box.focus();
      fireEvent.click(box);
      await waitFor(() => expect(status()).toMatch(/^Could not update Book flights/));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(document.activeElement === document.body || document.activeElement === null).toBe(true);
    });

    test("a failed save puts focus back on the checkbox", async () => {
      const { db, ids } = await seed();
      await open({ view: { ...board, doneField: "done" }, adapter: browserLike(db, { fail: true }) });
      const box = boxOf(ids["Book flights"]!, "Done: Book flights");
      box.focus();
      fireEvent.click(box);
      await waitFor(() => expect(status()).toMatch(/^Could not update Book flights/));
      await waitFor(() => expect(document.activeElement).toBe(boxOf(ids["Book flights"]!, "Done: Book flights")));
      expect((document.activeElement as HTMLInputElement).checked).toBe(false);
    });
  });

  test("a card whose done field is locked by can.fields has a disabled checkbox (item 9)", async () => {
    const { db, ids } = await seed();
    const withCan: DataAdapter = {
      ...db,
      async find(findEntity, query) {
        const page = await db.find(findEntity, query);
        return { ...page, items: page.items.map((r) => (r.id === ids["Pay rent"] ? { ...r, can: { ...r.can, fields: { done: false } } } : r)) };
      },
    };
    await open({ view: { ...board, doneField: "done" }, adapter: withCan });
    expect((within(screen.getByTestId(`card-${ids["Pay rent"]}`)).getByRole("checkbox", { name: "Done: Pay rent, Notes: Due soon" }) as HTMLInputElement).disabled).toBe(true);
    expect((within(screen.getByTestId(`card-${ids["Book flights"]}`)).getByRole("checkbox", { name: "Done: Book flights" }) as HTMLInputElement).disabled).toBe(false);
  });

  test("a select option's label and colour reach the column header (item 5)", async () => {
    const lists: EntityDocument = {
      ...entity,
      fields: entity.fields.map((field): Field =>
        field.id === "list" && field.type === "select"
          ? { ...field, options: { source: "static", values: [{ value: "Home", label: "Household", color: "#D13438" }, { value: "Work" }] } }
          : field,
      ),
    };
    const listsBoard: BoardView = { ...board };
    const docs: DocumentSet = { entities: new Map([[lists.id, lists], [person.id, person]]), views: documents.views };
    const { db } = await seed();
    render(<BoardRenderer entity={lists} view={listsBoard} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={docs.entities} documents={docs} />);
    await waitForRows(document.body);
    expect(screen.getByTestId("column-v:Home").getAttribute("data-color")).toBe("#D13438");
    expect(screen.getByTestId("column-v:Home").getAttribute("aria-label")).toContain("Household");
    expect(screen.getByTestId("column-v:Work").hasAttribute("data-color")).toBe(false);
  });
});
