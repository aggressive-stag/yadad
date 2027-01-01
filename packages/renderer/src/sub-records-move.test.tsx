// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { BatchOperations, DataAdapter, DataRecord, EntityDocument, RecordPermissions, SubRecordSection } from "@yadad/core";
import { NetworkError } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { recordWritesOf } from "./record-writes.js";
import { SubRecordChecklist } from "./sub-records.js";

afterEach(cleanup);

// RFC 0013 item 6: Move up and Move down on a checklist row, saved as one batch of updates.
const task: EntityDocument = { kind: "entity", specVersion: 9, id: "task", revision: 1, fields: [{ id: "title", type: "text", label: "Title" }] };
const step: EntityDocument = {
  kind: "entity", specVersion: 9, id: "step", revision: 1,
  fields: [
    { id: "task", type: "reference", label: "Task", entity: "task" },
    { id: "title", type: "text", label: "Step" },
    { id: "done", type: "boolean", label: "Done" },
    { id: "ord", type: "number", label: "Order" },
  ],
};
const sub: SubRecordSection = { entity: "step", via: "task", titleField: "title", doneField: "done", orderField: "ord", movable: true };
const parent = { id: "t1", entityId: "task", entityRevision: 1, version: "v1", values: { title: "Ship it" } };
const entities = new Map([[step.id, step]]);
const meta = { entityRevision: 1 };

async function seeded(orders: readonly (number | null)[] = [1, 2, 3], options?: Parameters<typeof createMemoryAdapter>[0]) {
  const db = createMemoryAdapter(options);
  const rows: DataRecord[] = [];
  for (const [i, ord] of orders.entries()) {
    rows.push(await db.create("step", { task: "t1", title: "ABCDE"[i]!, done: false, ord }, meta));
  }
  return { db, rows };
}

/** The adapter with its batches held until `release`, and every batch it was sent. */
function held(db: DataAdapter) {
  const sent: BatchOperations[] = [];
  const waiting: (() => void)[] = [];
  const adapter: DataAdapter = {
    ...db,
    batch: (entity, ops, m) => {
      sent.push(ops);
      return new Promise((resolve, reject) => waiting.push(() => void db.batch(entity, ops, m).then(resolve, reject)));
    },
  };
  return { adapter, sent, release: () => waiting.splice(0).forEach((go) => go()) };
}

const show = (adapter: DataAdapter, section: SubRecordSection = sub, child: EntityDocument = step) =>
  render(<SubRecordChecklist entity={task} sub={section} registry={mockRegistry} adapter={adapter} entities={child === step ? entities : new Map([[child.id, child]])} parent={parent} />);

const titles = () => screen.getAllByRole("row").slice(1).map((r) => within(r).getByText(/^[A-E]$|^New$/).textContent);
const shows = (...expected: string[]) => waitFor(() => expect(titles()).toEqual(expected));
const button = (title: string, name: "Move up" | "Move down") => within(screen.getByRole("group", { name: `Move ${title}` })).getByRole<HTMLButtonElement>("button", { name });
const press = (title: string, name: "Move up" | "Move down") => {
  const b = button(title, name);
  b.focus();
  fireEvent.click(b);
  return b;
};
const said = () => screen.getByRole("status").textContent;
const stored = async (db: DataAdapter) => Object.fromEntries((await db.find("step", {})).items.map((r) => [r.values["title"], r.values["ord"]]));

describe("a movable checklist", () => {
  test("has no move controls without movable", async () => {
    const { db } = await seeded();
    show(db, { ...sub, movable: false });
    await shows("A", "B", "C");
    expect(screen.queryByRole("button", { name: "Move up" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Move" })).toBeNull();
  });

  test("moves a row in one batch, keeps focus on the pressed button and announces the place", async () => {
    const { db } = await seeded();
    const h = held(db);
    show(h.adapter);
    await shows("A", "B", "C");
    press("C", "Move up");
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.update?.map((u) => u.values)).toEqual([{ ord: 2 }, { ord: 3 }]);
    h.release();
    await shows("A", "C", "B");
    await waitFor(() => expect(document.activeElement).toBe(button("C", "Move up")));
    expect(said()).toBe("Moved C to position 2 of 3.");
    expect(await stored(db)).toEqual({ A: 1, B: 3, C: 2 });
  });

  test("at either end the button is disabled and focus goes to the other one", async () => {
    const { db } = await seeded();
    show(db);
    await shows("A", "B", "C");
    expect(button("A", "Move up").disabled).toBe(true);
    expect(button("C", "Move down").disabled).toBe(true);
    press("B", "Move up");
    await shows("B", "A", "C");
    await waitFor(() => expect(document.activeElement).toBe(button("B", "Move down")));
  });

  test("a second press while a move is out sends nothing", async () => {
    const { db } = await seeded();
    const h = held(db);
    show(h.adapter);
    await shows("A", "B", "C");
    const down = press("A", "Move down");
    fireEvent.click(down);
    fireEvent.click(button("C", "Move up"));
    expect(h.sent).toHaveLength(1);
    expect(button("C", "Move up").disabled).toBe(true);
    h.release();
    await shows("B", "A", "C");
    await waitFor(() => expect(button("A", "Move down").disabled).toBe(false));
    press("A", "Move down");
    h.release();
    await shows("B", "C", "A");
    expect(await stored(db)).toEqual({ A: 3, B: 1, C: 2 });
  });

  test("empty and equal positions are numbered from 1", async () => {
    const { db } = await seeded([null, null, null]);
    show(db);
    await shows("A", "B", "C");
    press("C", "Move up");
    await shows("A", "C", "B");
    expect(await stored(db)).toEqual({ A: 1, C: 2, B: 3 });
  });

  test("a row changed elsewhere: nothing is written, the list is read again and says so", async () => {
    const { db, rows } = await seeded();
    show(db);
    await shows("A", "B", "C");
    await db.update("step", rows[1]!.id, { title: "B", ord: 9 }, { ...meta, baseVersion: rows[1]!.version });
    press("A", "Move down");
    await shows("A", "C", "B");
    expect(said()).toBe("This list was changed elsewhere, so nothing was moved.");
    expect(await stored(db)).toEqual({ A: 1, B: 9, C: 3 });
  });

  test("a row deleted elsewhere: the same", async () => {
    const { db, rows } = await seeded();
    show(db);
    await shows("A", "B", "C");
    await db.delete("step", rows[1]!.id);
    press("A", "Move down");
    await shows("A", "C");
    expect(said()).toBe("This list was changed elsewhere, so nothing was moved.");
    expect(await stored(db)).toEqual({ A: 1, C: 3 });
  });

  test("a row added or another one moved elsewhere does not stop the move, and the list is read again", async () => {
    const { db } = await seeded();
    show(db);
    await shows("A", "B", "C");
    await db.create("step", { task: "t1", title: "New", done: false, ord: 4 }, meta);
    press("A", "Move down");
    await shows("B", "A", "C", "New");
    expect(await stored(db)).toEqual({ A: 2, B: 1, C: 3, New: 4 });
  });

  test.each([
    ["ignores update", () => Promise.resolve({ created: [], deleted: [] }), "This server cannot reorder the list, so the move was not saved."],
    ["refuses the key", () => Promise.reject(new Error('Unknown key "update".')), 'Unknown key "update". The move was not saved.'],
    ["does not answer", () => Promise.reject(new NetworkError()), "The move may not have been saved."],
  ])("a server that %s is not taken as success", async (_what, batch, message) => {
    const { db } = await seeded();
    show({ ...db, batch });
    await shows("A", "B", "C");
    press("A", "Move down");
    await waitFor(() => expect(said()).toContain(message));
    await shows("A", "B", "C");
    await waitFor(() => expect(document.activeElement).toBe(button("A", "Move down")));
  });

  test("rows that share a version move, and can be moved again after the reload", async () => {
    const { db } = await seeded();
    let version = 1;
    const shared = (r: DataRecord): DataRecord => ({ ...r, version: `list-${version}` });
    const adapter: DataAdapter = {
      ...db,
      find: async (e, q) => {
        const page = await db.find(e, q);
        return { ...page, items: page.items.map(shared) };
      },
      batch: async (e, ops, m) => {
        expect(ops.update?.map((u) => u.baseVersion)).toEqual([`list-${version}`, `list-${version}`]);
        const updated: DataRecord[] = [];
        for (const u of ops.update!) {
          const now = (await db.findOne(e, u.id))!;
          updated.push(await db.update(e, u.id, u.values, { ...m, baseVersion: now.version }));
        }
        version += 1;
        return { created: [], deleted: [], updated: updated.map(shared) };
      },
    };
    show(adapter);
    await shows("A", "B", "C");
    press("A", "Move down");
    await waitFor(() => expect(button("A", "Move down").disabled).toBe(false));
    press("A", "Move down");
    await shows("B", "C", "A");
  });

  test("a row another view is writing cannot be moved yet", async () => {
    const { db, rows } = await seeded();
    const h = held(db);
    show(h.adapter);
    await shows("A", "B", "C");
    recordWritesOf(h.adapter).start("step", rows[1]!);
    press("A", "Move down");
    expect(h.sent).toHaveLength(0);
    await waitFor(() => expect(said()).toBe("Could not move A: a row is still being saved. Try again."));
  });

  test("no move while a tick of this list is out", async () => {
    const { db } = await seeded();
    const h = held(db);
    let finish = () => {};
    show({ ...h.adapter, update: (e, id, patch, m) => new Promise((resolve) => (finish = () => void db.update(e, id, patch, m).then(resolve))) });
    await shows("A", "B", "C");
    fireEvent.click(within(screen.getAllByRole("row")[1]!).getByRole("checkbox"));
    expect(button("B", "Move up").disabled).toBe(true);
    fireEvent.click(button("B", "Move up"));
    expect(h.sent).toHaveLength(0);
    finish();
    await waitFor(() => expect(button("B", "Move up").disabled).toBe(false));
  });

  test("a row edit open during a move still saves, and does not overwrite a title changed elsewhere", async () => {
    const { db, rows } = await seeded();
    show(db);
    await shows("A", "B", "C");
    fireEvent.click(screen.getByRole("button", { name: "A" }));
    fireEvent.change(screen.getByDisplayValue("A"), { target: { value: "Mine" } });
    press("A", "Move down");
    await waitFor(() => expect(said()).toBe("Moved A to position 2 of 3."));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await db.findOne("step", rows[0]!.id))?.values).toMatchObject({ title: "Mine", ord: 2 }));
    expect(screen.queryByDisplayValue(/^Mine/)).toBeNull();
  });

  test("a title changed elsewhere while the row was open: the move conflicts and so does the save", async () => {
    const { db, rows } = await seeded();
    show(db);
    await shows("A", "B", "C");
    fireEvent.click(screen.getByRole("button", { name: "A" }));
    fireEvent.change(screen.getByDisplayValue("A"), { target: { value: "Mine" } });
    await db.update("step", rows[0]!.id, { title: "Theirs" }, { ...meta, baseVersion: rows[0]!.version });
    press("A", "Move down");
    await waitFor(() => expect(said()).toBe("This list was changed elsewhere, so nothing was moved."));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false));
    // Moving now, with the newer title read, goes through; the open edit still holds the older one.
    // Card 127: the conflict's reload brings the newer title, and the move control names the row by it;
    // wait for the control instead of pressing into the race.
    await waitFor(() => expect(screen.getByRole("group", { name: "Move Theirs" })).toBeTruthy());
    press("Theirs", "Move down");
    await waitFor(() => expect(said()).toBe("Moved Theirs to position 2 of 3."));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(said()).toContain("changed elsewhere"));
    expect((await db.findOne("step", rows[0]!.id))?.values["title"]).toBe("Theirs");
  });

  describe("permissions", () => {
    const locked = (title: string, can: RecordPermissions) => ({ recordPermissions: (r: DataRecord) => (r.values["title"] === title ? can : undefined) });

    test.each([["can.update is false", { update: false }], ["can.fields refuses the order field", { fields: { ord: false } }]])(
      "a row whose %s has no buttons, and rows that would change it cannot move past it",
      async (_what, can) => {
        const { db } = await seeded([1, 2, 3, 4], locked("B", can));
        show(db);
        await shows("A", "B", "C", "D");
        expect(screen.queryByRole("group", { name: "Move B" })).toBeNull();
        expect(button("A", "Move down").disabled).toBe(true);
        expect(button("C", "Move up").disabled).toBe(true);
        expect(button("C", "Move down").disabled).toBe(false);
      },
    );

    test("numbering the list is refused where it would change a locked row", async () => {
      const { db } = await seeded([null, null, null], locked("C", { update: false }));
      show(db);
      await shows("A", "B", "C");
      expect(button("A", "Move down").disabled).toBe(true);
    });
  });

  test("a list cut off at 500 rows cannot be moved", async () => {
    const { db } = await seeded();
    show({ ...db, find: async (e, q) => ({ ...(await db.find(e, q)), total: 501 }) });
    await shows("A", "B", "C");
    expect(screen.queryByRole("button", { name: "Move up" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Move" })).toBeNull();
  });

  describe("a new row", () => {
    const add = async (title: string) => {
      const box = screen.getByRole<HTMLInputElement>("textbox", { name: "Step" });
      await waitFor(() => expect(box.disabled).toBe(false));
      fireEvent.change(box, { target: { value: title } });
      fireEvent.keyDown(box, { key: "Enter" });
    };

    test("takes the highest position plus one", async () => {
      const { db } = await seeded([2, 7]);
      show(db);
      await shows("A", "B");
      await add("New");
      await shows("A", "B", "New");
      expect((await stored(db))["New"]).toBe(8);
    });

    test("takes 1 on an empty list", async () => {
      const { db } = await seeded([]);
      // Card 127: the empty cell says "No rows yet." while the list is still reading, and a new row
      // takes no position until the read says the list is empty. Nothing on screen tells the two
      // apart, so count the read and wait for it to have answered.
      let reads = 0;
      const counted: DataAdapter = { ...db, find: async (e, q) => { const r = await db.find(e, q); reads += 1; return r; } };
      show(counted);
      await waitFor(() => expect(reads).toBeGreaterThan(0));
      await screen.findByText("No rows yet.");
      await add("New");
      await shows("New");
      expect((await stored(db))["New"]).toBe(1);
    });

    test("takes no position while some rows have none, so it stays last", async () => {
      const { db } = await seeded([1, null]);
      show(db);
      await shows("A", "B");
      await add("New");
      await shows("A", "B", "New");
      expect((await stored(db))["New"]).toBeUndefined();
    });

    test("takes no position without movable, as before", async () => {
      const { db } = await seeded([1, 2]);
      show(db, { ...sub, movable: false });
      await shows("A", "B");
      await add("New");
      await shows("A", "B", "New");
      expect((await stored(db))["New"]).toBeUndefined();
    });
  });
});
