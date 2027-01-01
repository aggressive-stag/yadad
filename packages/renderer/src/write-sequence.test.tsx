// @vitest-environment jsdom
import type { BoardView, CalendarView, DataAdapter, DataRecord, EntityDocument, FormView, TableView } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { BoardRenderer } from "./board-renderer.js";
import { CalendarRenderer } from "./calendar-renderer.js";
import { FormRenderer } from "./form-renderer.js";
import { recordWritesOf } from "./record-writes.js";
import { SubRecordChecklist } from "./sub-records.js";
import { TableRenderer } from "./table-renderer.js";

// Two writes in a row on one record, with a read that has not come back (card 110o).
afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 4,
  id: "task",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "stage", type: "select", label: "Stage", options: { source: "static", values: ["open", "closed"] } },
    { id: "done", type: "boolean", label: "Done" },
    { id: "day", type: "date", label: "Day" },
    { id: "note", type: "text", label: "Note" },
  ],
  actions: [
    { id: "star", label: "Star" },
    { id: "annotate", label: "Annotate", input: [{ id: "note", type: "text", label: "Note", required: true }] },
  ],
};

const base = { specVersion: 4, entity: "task", revision: 1, dataSource: "default" } as const;
const table: TableView = { ...base, kind: "table", id: "rows", columns: [{ field: "title", editable: true }, { field: "stage" }, { field: "note" }], recordActions: ["star", "annotate"] };
const calendar: CalendarView = { ...base, kind: "calendar", id: "days", title: "Days", dateField: "day", titleField: "title", doneField: "done", editable: true, recordActions: ["star", "annotate"] };
const board: BoardView = { ...base, kind: "board", id: "stages", title: "Stages", titleField: "title", cardFields: ["note"], groupBy: [{ field: "stage" }], doneField: "done", editable: true, recordActions: ["star", "annotate"] };

type Kind = "table" | "calendar" | "board";

async function setup(kind: Kind) {
  const db = createMemoryAdapter({
    actions: {
      "task.star": () => ({ values: { stage: "closed" } }),
      "task.annotate": (_record, input) => ({ values: { note: input["note"] as string } }),
    },
  });
  const record = await db.create("task", { title: "Water plants", stage: "open", done: false, day: "2026-12-10" }, { entityRevision: 1 });
  const calls: string[] = [];
  /** Reads started while this is set do not come back until `release`. */
  let held: (() => void)[] | undefined;
  const adapter: DataAdapter = {
    ...db,
    find: async (...args) => {
      calls.push("find");
      const result = await db.find(...args); // what the server had when the read arrived
      const queue = held;
      if (queue !== undefined) await new Promise<void>((resolve) => queue.push(resolve));
      return result;
    },
    update: (...args) => {
      calls.push("update");
      return db.update(...args);
    },
    act: (...args) => {
      calls.push("act");
      return db.act!(...args);
    },
  };
  /** Write answers made while this is set are committed on the server but do not arrive until `answer`. */
  let answers: (() => void)[] | undefined;
  /** Run between the server applying a write and it reading back what it answers with. */
  let beforeAnswer: (() => Promise<void>) | undefined;
  let failReads = false;
  const gated = async <T,>(result: T): Promise<T> => {
    const queue = answers;
    if (queue !== undefined) await new Promise<void>((resolve) => queue.push(resolve));
    return result;
  };
  const answered = async <T extends DataRecord | null>(result: T): Promise<T> => {
    const extra = beforeAnswer;
    beforeAnswer = undefined;
    if (extra === undefined || result === null) return gated(result);
    await extra();
    return gated((await db.findOne("task", result.id)) as T);
  };
  const served: DataAdapter = {
    ...adapter,
    find: (...args) => (failReads ? Promise.reject(new Error("offline")) : adapter.find(...args)),
    update: async (...args) => answered(await adapter.update(...args)),
    act: async (...args) => answered(await adapter.act!(...args)),
  };
  const sources = new Map([["default", served]]);
  const element = (reloadKey: number) =>
    kind === "table" ? (
      <TableRenderer entity={entity} view={table} registry={mockRegistry} dataSources={sources} reloadKey={reloadKey} />
    ) : kind === "calendar" ? (
      <CalendarRenderer entity={entity} view={calendar} registry={mockRegistry} dataSources={sources} initialAnchor="2026-12-10" reloadKey={reloadKey} />
    ) : (
      <BoardRenderer entity={entity} view={board} registry={mockRegistry} dataSources={sources} reloadKey={reloadKey} />
    );
  let reloadKey = 0;
  const view = render(element(reloadKey));
  await waitFor(() => expect(one("[data-testid='action-star']")).not.toBeNull());
  return {
    db,
    id: record.id,
    calls,
    view,
    served,
    /** The host asks the view to read again, as after a save elsewhere on the page. */
    reread: async () => {
      reloadKey += 1;
      view.rerender(element(reloadKey));
      await settled();
    },
    holdAnswers: () => {
      answers = [];
    },
    answer: async (index?: number) => {
      const queue = answers ?? [];
      const out = index === undefined ? queue.splice(0) : queue.splice(index, 1);
      if (index === undefined) answers = undefined;
      await act(async () => out.forEach((resolve) => resolve()));
      await settled();
    },
    onAnswer: (extra: () => Promise<void>) => {
      beforeAnswer = extra;
    },
    failReads: () => {
      failReads = true;
    },
    hold: () => {
      held = [];
    },
    release: async () => {
      const queue = held ?? [];
      held = undefined;
      await act(async () => queue.forEach((resolve) => resolve()));
    },
    server: async () => (await db.findOne("task", record.id))!,
    /** Another person writes to the record, under its current version. */
    someoneElse: async (values: Record<string, string>) => {
      const now = (await db.findOne("task", record.id))!;
      await db.update("task", record.id, values, { entityRevision: 1, baseVersion: now.version });
    },
  };
}

const one = <T extends Element = HTMLElement>(selector: string): T | null => document.querySelector<T>(selector);
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
const press = (id: string) => fireEvent.click(one(`[data-testid='action-${id}']`)!);
const dialog = () => one("[data-testid='dialog']");
const inDialog = (name: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === name) as HTMLButtonElement | undefined;
const starButton = () => one<HTMLButtonElement>("[data-testid='action-star']")!;
const tickBox = () => one<HTMLInputElement>("input[type='checkbox'][aria-label^='Done']")!;
const reason = () => one<HTMLInputElement>("[data-testid='input-note']")!;
const click = async (element: Element) => {
  fireEvent.click(element);
  await settled();
};
const openAnnotate = async (text: string) => {
  await click(one("[data-testid='action-annotate']")!);
  fireEvent.change(reason(), { target: { value: text } });
};
async function move(kind: Kind): Promise<void> {
  await click(one("button[aria-label^='Move to']")!);
  const form = one(`[data-testid='${kind === "board" ? "card" : "entry"}-1'] form`)!;
  const to = form.querySelector<HTMLSelectElement | HTMLInputElement>(kind === "board" ? "select" : "input[type='date']")!;
  fireEvent.change(to, { target: { value: to instanceof HTMLSelectElement ? [...to.options].find((o) => o.textContent === "closed")!.value : "2026-12-11" } });
  fireEvent.submit(form);
  await settled();
}
// Card 127 (Category B): settled() is a 0ms flush on purpose. This suite builds its races with the
// held/answers queues above — they, not a timer, decide when each read and write lands — and several
// tests assert state while a read is still held. A settle that waited for rows would block on those
// held reads and deadlock, so it stays a flush. Under a uniform per-read delay (the slow-adapter
// harness) the delay lands inside the read wrapper and skews this constructed timing; those failures
// are an artifact of the harness, not a wait-for-data bug — the committed suite runs clean without it.
const settled = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

async function annotate(text: string): Promise<void> {
  press("annotate");
  fireEvent.change(one("[data-testid='input-note']")!, { target: { value: text } });
  fireEvent.click([...dialog()!.querySelectorAll("button")].find((b) => b.textContent === "Annotate")!);
  await settled();
}

describe.each(["table", "calendar"] as const)("two actions in a row on a %s, re-read held back", (kind) => {
  test("the second action is sent under the version the first answered", async () => {
    const t = await setup(kind);
    t.hold();
    press("star");
    await settled();
    await annotate("twice a week");
    expect(dialog()).toBeNull();
    expect(await t.server()).toMatchObject({ values: { stage: "closed", note: "twice a week" } });
    await t.release();
  });
});

describe.each(["calendar", "board"] as const)("a done tick and then an action on a %s", (kind) => {
  test("the action is not refused", async () => {
    const t = await setup(kind);
    t.hold();
    fireEvent.click(one("input[type='checkbox'][aria-label^='Done']")!);
    await settled();
    await annotate("after the tick");
    expect(await t.server()).toMatchObject({ values: { done: true, note: "after the tick" } });
    await t.release();
  });
});

describe("an inline save and then an action on a table, re-read held back", () => {
  test("the action is not refused", async () => {
    const t = await setup("table");
    t.hold();
    fireEvent.click(button("Edit"));
    fireEvent.change(one("[data-testid='input-title']")!, { target: { value: "Water the plants" } });
    fireEvent.click(button("Save"));
    await settled();
    await annotate("after the save");
    expect(await t.server()).toMatchObject({ values: { title: "Water the plants", note: "after the save" } });
    await t.release();
  });
});

const KINDS = ["table", "calendar", "board"] as const;

describe.each(KINDS)("writes in a row on a %s", (kind) => {
  test("no second write starts before the first is answered, and none waits for the re-read", async () => {
    const t = await setup(kind);
    t.holdAnswers();
    await click(starButton());
    expect(starButton().disabled).toBe(true);
    t.hold();
    await t.answer();
    // The board clears its cards while it reads again, so there is nothing to press until the read is back.
    if (kind === "board") await t.release();
    expect(starButton().disabled).toBe(false);
    await openAnnotate("next");
    await click(inDialog("Annotate")!);
    expect(await t.server()).toMatchObject({ values: { stage: "closed", note: "next" } });
    await t.release();
  });

  test("one read and one write for each press", async () => {
    const t = await setup(kind);
    const before = t.calls.length;
    await click(starButton());
    await openAnnotate("counted");
    await click(inDialog("Annotate")!);
    expect(t.calls.slice(before)).toEqual(["act", "find", "act", "find"]);
  });

  test("another person's change while the dialog is open is refused, keeps the text, and can be loaded", async () => {
    const t = await setup(kind);
    await openAnnotate("mine");
    await t.someoneElse({ title: "Water the roses" });
    await t.reread(); // the view may already show the change: the dialog still has not
    await click(inDialog("Annotate")!);
    expect(dialog()?.textContent).toContain("Nothing was changed.");
    expect(dialog()?.textContent).not.toMatch(/reload/i);
    expect(reason().value).toBe("mine");
    expect((await t.server()).values["note"]).toBeUndefined();
    expect(document.activeElement).toBe(inDialog("Load the latest version"));
    const reads = t.calls.filter((c) => c === "find").length;
    await click(inDialog("Load the latest version")!);
    expect(t.calls.filter((c) => c === "find").length).toBe(reads); // the 409 already held the record
    expect(dialog()?.textContent).toContain("Water the roses");
    expect(reason().value).toBe("mine");
    await click(inDialog("Annotate")!);
    expect(dialog()).toBeNull();
    expect(await t.server()).toMatchObject({ values: { title: "Water the roses", note: "mine" } });
  });

  test("another person's change between two presses is refused", async () => {
    const t = await setup(kind);
    if (kind !== "board") t.hold();
    await click(starButton());
    await t.someoneElse({ title: "Changed by them" });
    await openAnnotate("mine");
    await click(inDialog("Annotate")!);
    expect(dialog()?.textContent).toContain("Nothing was changed.");
    expect(reason().value).toBe("mine");
    expect((await t.server()).values["note"]).toBeUndefined();
    await t.release();
  });

  test("another person's change before the first press refuses it", async () => {
    const t = await setup(kind);
    await t.someoneElse({ title: "Changed first" });
    await click(starButton());
    expect((await t.server()).values["stage"]).toBe("open");
    expect(document.body.textContent).toContain("Check the record, then try again.");
    expect(document.body.textContent).not.toMatch(/reload/i);
  });
});

describe.each(["calendar", "board"] as const)("a move and then an action on a %s", (kind) => {
  test("the action goes under the moved record's version", async () => {
    const t = await setup(kind);
    t.hold();
    const reads = t.calls.filter((c) => c === "find").length;
    await move(kind);
    expect(t.calls.filter((c) => c === "find").length).toBe(reads);
    await openAnnotate("moved");
    await click(inDialog("Annotate")!);
    expect(await t.server()).toMatchObject({ values: { note: "moved", ...(kind === "board" ? { stage: "closed" } : { day: "2026-12-11" }) } });
    await t.release();
  });

  test("the tick is disabled while an action is being written", async () => {
    const t = await setup(kind);
    t.holdAnswers();
    await click(starButton());
    expect(tickBox().disabled).toBe(true);
    await t.answer();
    expect(tickBox().disabled).toBe(false);
  });
});

describe("answers in any order", () => {
  const cells = () => [...document.querySelectorAll("[data-testid='display-stage']")].map((el) => el.textContent);
  const titles = () => [...document.querySelectorAll("[data-testid='display-title']")].map((el) => el.textContent);

  test("a read sent before the answer, arriving after it, does not bring the old record back", async () => {
    const t = await setup("table");
    t.hold();
    await t.reread(); // read 2 is out, holding the record as it was
    await click(starButton());
    expect(cells()).toEqual(["closed"]);
    await t.release();
    await waitFor(() => expect(cells()).toEqual(["closed"]));
    await openAnnotate("after");
    await click(inDialog("Annotate")!);
    expect((await t.server()).values["note"]).toBe("after");
  });

  test("an answer arriving after a newer read does not replace it", async () => {
    const t = await setup("table");
    t.holdAnswers();
    await click(starButton());
    await t.someoneElse({ title: "Newer" });
    await t.reread();
    expect(titles()).toEqual(["Newer"]);
    t.hold(); // the re-read after the answer does not come back
    await t.answer();
    expect(titles()).toEqual(["Newer"]);
  });

  test("two records answered in the other order each keep their own answer", async () => {
    const t = await setup("table");
    await t.db.create("task", { title: "Second", stage: "open" }, { entityRevision: 1 });
    await t.reread();
    t.holdAnswers();
    const stars = () => [...document.querySelectorAll<HTMLButtonElement>("[data-testid='action-star']")];
    await click(stars()[0]!);
    await click(stars()[1]!);
    t.hold();
    await t.answer(1);
    expect(cells()).toEqual(["open", "closed"]);
    await t.answer(0);
    expect(cells()).toEqual(["closed", "closed"]);
    await t.release();
    await waitFor(() => expect(cells()).toEqual(["closed", "closed"]));
  });

  test("a failed re-read shows the failure and reads once", async () => {
    const t = await setup("table");
    t.failReads();
    await click(starButton());
    await waitFor(() => expect(document.body.textContent).toContain("Could not load records: offline"));
    expect(t.calls.filter((c) => c === "find")).toHaveLength(1);
  });

  test("a view unmounted with a write out: the next one reads the answered record, also from a read sent before it", async () => {
    const t = await setup("table");
    t.holdAnswers();
    await click(starButton());
    t.view.unmount();
    await t.answer();
    expect((await t.server()).values["stage"]).toBe("closed");
  });

  test("a second view of the same data source takes the answer before it reads again", async () => {
    const t = await setup("table");
    render(<CalendarRenderer entity={entity} view={calendar} registry={mockRegistry} dataSources={new Map([["default", t.served]])} initialAnchor="2026-12-10" />);
    await waitFor(() => expect(document.querySelectorAll("[data-testid='action-star']")).toHaveLength(2));
    const stars = () => [...document.querySelectorAll<HTMLButtonElement>("[data-testid='action-star']")];
    t.holdAnswers();
    await click(stars()[0]!);
    expect(stars()[1]!.disabled).toBe(true);
    await t.answer();
    await click(stars()[1]!);
    expect(document.body.textContent).not.toContain("was changed since");
  });
});

describe("an open inline edit on a table", () => {
  const save = () => click(button("Save"));
  const type = async (title: string) => {
    await click(button("Edit"));
    fireEvent.change(one("[data-testid='input-title']")!, { target: { value: title } });
  };

  test("moves on with the person's own action on another field", async () => {
    const t = await setup("table");
    await type("Typed");
    t.hold();
    await click(starButton());
    await save();
    expect(await t.server()).toMatchObject({ values: { title: "Typed", stage: "closed" } });
    await t.release();
  });

  test("does not move past a typed field the answer changed: the save is refused until it is loaded", async () => {
    const t = await setup("table");
    await type("Typed");
    t.onAnswer(() => t.someoneElse({ title: "Theirs" })); // the server answers with their later change in it
    await click(starButton());
    await save();
    expect((await t.server()).values["title"]).toBe("Theirs");
    expect(one<HTMLInputElement>("[data-testid='input-title']")!.value).toBe("Typed");
    expect(document.activeElement).toBe(button("Load the latest version"));
    expect(document.body.textContent).not.toMatch(/reload/i);
    await click(button("Load the latest version"));
    expect(one("[data-yadad-table-loaded-latest]")?.textContent).toContain("Title is now: Theirs. Saving replaces it");
    expect(document.activeElement).toBe(one("[data-testid='input-title']"));
    await save();
    expect((await t.server()).values["title"]).toBe("Typed");
  });

  test("another person's change between an action and the save is refused", async () => {
    const t = await setup("table");
    await type("Typed");
    await click(starButton());
    await t.someoneElse({ title: "Theirs" });
    await t.reread();
    await save();
    expect((await t.server()).values["title"]).toBe("Theirs");
    expect(one<HTMLInputElement>("[data-testid='input-title']")!.value).toBe("Typed");
  });
});

describe("a record removed by an action", () => {
  test("leaves the view with the answer, before the re-read", async () => {
    const t = await setup("table");
    const served = t.served as { act: DataAdapter["act"] };
    served.act = async () => null;
    t.hold();
    await click(starButton());
    expect(one("[data-testid='action-star']")).toBeNull();
    await t.release();
  });
});

describe("an open dialog and a write made elsewhere on the same data source", () => {
  /** What a neighbouring view does: write under the current version and publish the answer. */
  async function neighbourWrites(t: Awaited<ReturnType<typeof setup>>, values: Record<string, string>): Promise<void> {
    const before = await t.server();
    const flight = recordWritesOf(t.served).start(entity.id, before);
    const saved = await t.db.update("task", t.id, values, { entityRevision: 1, baseVersion: before.version });
    await act(async () => flight.answered(saved));
  }

  test("takes the answered record", async () => {
    const t = await setup("table");
    await openAnnotate("mine");
    await neighbourWrites(t, { stage: "closed" });
    await click(inDialog("Annotate")!);
    expect(await t.server()).toMatchObject({ values: { stage: "closed", note: "mine" } });
  });

  test("does not take it past a field the action writes that came back different", async () => {
    const t = await setup("table");
    await openAnnotate("mine");
    await neighbourWrites(t, { note: "not seen yet" });
    await click(inDialog("Annotate")!);
    expect((await t.server()).values["note"]).toBe("not seen yet");
    await click(inDialog("Load the latest version")!);
    expect(one("[data-yadad-dialog-changed='note']")?.textContent).toBe("Note is now: not seen yet");
    expect(reason().value).toBe("mine");
  });

  test("does not take a version from a write sent under another one", async () => {
    const t = await setup("table");
    await openAnnotate("mine");
    await t.someoneElse({ title: "Theirs" });
    await neighbourWrites(t, { stage: "closed" });
    await click(inDialog("Annotate")!);
    expect((await t.server()).values["note"]).toBeUndefined();
    expect(reason().value).toBe("mine");
  });
});

describe("a checklist row", () => {
  const step: EntityDocument = {
    kind: "entity",
    specVersion: 4,
    id: "step",
    revision: 1,
    fields: [
      { id: "task", type: "reference", label: "Task", entity: "task", display: "title" },
      { id: "title", type: "text", label: "Step" },
      { id: "done", type: "boolean", label: "Done" },
    ],
  };
  async function show() {
    const db = createMemoryAdapter();
    const made = await db.create("step", { task: "t1", title: "Write", done: false }, { entityRevision: 1 });
    const parent = { id: "t1", entityId: "task", entityRevision: 1, version: "1", values: {} };
    const element = (reloadKey: number) => <SubRecordChecklist entity={entity} sub={{ entity: "step", via: "task", titleField: "title", doneField: "done" }} registry={mockRegistry} adapter={db} entities={new Map([["step", step]])} parent={parent} reloadKey={reloadKey} />;
    const view = render(element(0));
    await waitFor(() => expect(one("[data-yadad-sub-record-edit]")).not.toBeNull());
    await click(one("[data-yadad-sub-record-edit]")!);
    fireEvent.change(one("[data-testid='input-title']")!, { target: { value: "Typed" } });
    return { db, made, reread: async () => (view.rerender(element(1)), await settled()), server: async () => (await db.findOne("step", made.id))!.values };
  }

  test("saves after the person's own tick", async () => {
    const t = await show();
    await click(one("[data-testid='input-done']")!);
    await click(button("Save"));
    expect(await t.server()).toMatchObject({ title: "Typed", done: true });
  });

  test("does not save over a title read since the edit started", async () => {
    const t = await show();
    await t.db.update("step", t.made.id, { title: "Theirs" }, { entityRevision: 1, baseVersion: t.made.version });
    await t.reread();
    await click(button("Save"));
    expect(await t.server()).toMatchObject({ title: "Theirs" });
    expect(one<HTMLInputElement>("[data-testid='input-title']")!.value).toBe("Typed");
    await click(button("Load the latest version"));
    expect(document.body.textContent).toContain("Step is now: Theirs. Saving replaces it");
    await click(button("Save"));
    expect(await t.server()).toMatchObject({ title: "Typed" });
  });
});

describe("an open edit form", () => {
  const form: FormView = { ...base, kind: "form", id: "edit", sections: [{ id: "main", items: [{ field: "title" }] }] };

  test("moves on with a write to another field made elsewhere on the same data source", async () => {
    const db = createMemoryAdapter();
    const made = await db.create("task", { title: "Water", stage: "open" }, { entityRevision: 1 });
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={new Map([["default", db]])} record={made} />);
    fireEvent.change(one("[data-testid='input-title']")!, { target: { value: "Typed" } });
    const flight = recordWritesOf(db).start(entity.id, made);
    const saved = await db.update("task", made.id, { stage: "closed" }, { entityRevision: 1, baseVersion: made.version });
    await act(async () => flight.answered(saved));
    await click(button("Save"));
    expect((await db.findOne("task", made.id))?.values).toMatchObject({ title: "Typed", stage: "closed" });
  });
});
