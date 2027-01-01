// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DashboardView, DataAdapter, EntityDocument, FormView, ParamValues, Query, TableView } from "@yadad/core";
import { createDraftStore, createMemoryAdapter } from "@yadad/runtime";
import type { DraftStorage } from "@yadad/runtime";
import { mockRegistry, waitForRows } from "@yadad/testing";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DashboardRenderer } from "./dashboard-renderer.js";
import type { DocumentSet } from "./document-set.js";
import { FormRenderer } from "./form-renderer.js";
import type { FormRendererProps } from "./form-renderer.js";

let clock = 0;
beforeEach(() => {
  clock = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const exercise: EntityDocument = { kind: "entity", specVersion: 10, id: "exercise", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }] };
const set: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "set",
  revision: 1,
  fields: [
    { id: "exercise", type: "text", label: "Exercise" },
    { id: "weight", type: "number", label: "Weight", min: 0, max: 500 },
    { id: "reps", type: "number", label: "Reps", step: 1 },
    { id: "grip", type: "select", label: "Grip", options: { source: "static", values: ["wide", "narrow"] } },
    { id: "seq", type: "number", label: "Seq" },
    { id: "best", type: "number", label: "Best", readOnly: true },
    { id: "with", type: "reference", label: "With", entity: "exercise" },
  ],
};
const lastSets: TableView = {
  kind: "table",
  specVersion: 10,
  id: "last_sets",
  entity: "set",
  revision: 1,
  dataSource: "default",
  params: [{ id: "exercise", label: "Exercise", type: "text" }],
  filter: { op: "eq", field: "exercise", value: { param: "exercise" } },
  sort: [{ field: "seq", dir: "desc" }],
  columns: [{ field: "weight" }],
};
/** The exercise comes from a param and is not on the form. */
const log: FormView = {
  kind: "form",
  specVersion: 10,
  id: "log_set",
  entity: "set",
  revision: 1,
  dataSource: "default",
  params: [{ id: "exercise", label: "Exercise", type: "text" }],
  initial: [{ field: "exercise", value: { param: "exercise" } }],
  startFrom: { view: "last_sets", fields: ["weight", "reps"] },
  sections: [{ id: "main", items: [{ field: "weight" }, { field: "reps" }] }],
};
const docs = (...views: (FormView | TableView | DashboardView)[]): DocumentSet => ({
  entities: new Map([[set.id, set], [exercise.id, exercise]]),
  views: new Map([lastSets, ...views].map((v) => [v.id, v] as const)),
});

/** A memory adapter whose reads of `set` wait until the test answers them, when `held`. */
function slowDb() {
  const db = createMemoryAdapter();
  const waiting: { readonly query: Query; readonly answer: () => Promise<void>; readonly fail: () => Promise<void> }[] = [];
  const reads: Query[] = [];
  const state = { held: false };
  const adapter: DataAdapter = {
    ...db,
    find: (entity, query) => {
      if (entity !== "set") return db.find(entity, query);
      reads.push(query);
      if (!state.held) return db.find(entity, query);
      // What the server held when it was asked.
      const then = db.find(entity, query);
      return new Promise((resolve, reject) => {
        waiting.push({ query, answer: () => act(async () => resolve(await then)), fail: () => act(async () => reject(new Error("offline"))) });
      });
    },
  };
  return { db, adapter, reads, waiting, state };
}
const meta = { entityRevision: 1 };
const seeded = async () => {
  const s = slowDb();
  await s.db.create("set", { exercise: "squat", weight: 60, reps: 5, seq: 1 }, meta);
  await s.db.create("set", { exercise: "bench", weight: 40, reps: 8, seq: 2 }, meta);
  return s;
};
const all = async (db: DataAdapter) => (await db.find("set", { page: { offset: 0, limit: 50 } })).items.map((r) => r.values);

const memoryStorage = (): DraftStorage & { readonly data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};
const draftsOn = (storage = memoryStorage()) => ({ storage, drafts: { store: createDraftStore(storage, { scope: "u" }), debounceMs: 0 } });

async function mount(adapter: DataAdapter, view: FormView = log, params: ParamValues = { exercise: "squat" }, extra: Partial<FormRendererProps> = {}) {
  const documents = docs(view);
  const sources = new Map([["default", adapter]]);
  const element = (p: ParamValues, more: Partial<FormRendererProps>) => <FormRenderer entity={set} view={view} registry={mockRegistry} documents={documents} entities={documents.entities} dataSources={sources} params={p} {...extra} {...more} />;
  const out = await act(async () => render(element(params, {})));
  return { ...out, to: (p: ParamValues, more: Partial<FormRendererProps> = {}) => act(async () => out.rerender(element(p, more))) };
}

const input = (label: string, root: HTMLElement = document.body): HTMLInputElement => within(root).getByLabelText(label) as HTMLInputElement;
const shows = () => [input("Weight").value, input("Reps").value];
const type = (label: string, value: string): void => void fireEvent.change(input(label), { target: { value } });
const press = async (name: RegExp = /^(Save|Add)$/, root: HTMLElement = document.body): Promise<void> => {
  await act(async () => void fireEvent.click(within(root).getByRole("button", { name })));
};
/** A second, separate press: later than a double press. */
const save = async (): Promise<void> => {
  clock += 1000;
  await press();
};
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 5))));
// Card 127: a `startFrom` read is a real read; a fixed tick asserts before it lands. Tests wait for the
// copied values (or the outcome they need) with `waitFor` instead of a tick.

describe("startFrom: opening", () => {
  test("one read of one record fills the fields, and typing reads nothing more", async () => {
    const s = await seeded();
    await mount(s.adapter);
    await waitFor(() => expect(shows()).toEqual(["60", "5"]));
    type("Weight", "62");
    type("Weight", "625");
    type("Reps", "3");
    expect(s.reads).toHaveLength(1);
    expect(s.reads[0]).toEqual({ page: { offset: 0, limit: 1 }, sort: lastSets.sort, filter: { op: "eq", field: "exercise", value: "squat" } });
  });

  test("copied values are not input: no draft; saved as they are when left alone", async () => {
    const s = await seeded();
    const { storage, drafts } = draftsOn();
    await mount(s.adapter, log, { exercise: "squat" }, { drafts });
    await waitFor(() => expect(shows()).toEqual(["60", "5"]));
    expect(storage.data.size).toBe(0);
    await save();
    expect((await all(s.db)).at(-1)).toEqual({ exercise: "squat", weight: 60, reps: 5 });
    await tick();
    expect(storage.data.size).toBe(0);
  });

  test("a slow answer fills only the fields nobody typed in", async () => {
    const s = await seeded();
    s.state.held = true;
    await mount(s.adapter);
    expect(shows()).toEqual(["", ""]);
    type("Weight", "80");
    await s.waiting[0]!.answer();
    expect(shows()).toEqual(["80", "5"]);
  });

  test("a field typed in and emptied again before the answer stays empty", async () => {
    const s = await seeded();
    s.state.held = true;
    await mount(s.adapter);
    type("Weight", "8");
    type("Weight", "");
    await s.waiting[0]!.answer();
    expect(shows()).toEqual(["", "5"]);
  });

  test("the field the person is in is not filled, also after they leave it", async () => {
    const s = await seeded();
    s.state.held = true;
    await mount(s.adapter);
    act(() => input("Weight").focus());
    await s.waiting[0]!.answer();
    expect(shows()).toEqual(["", "5"]);
    act(() => input("Weight").blur());
    expect(shows()).toEqual(["", "5"]);
  });

  test("a restored draft wins over the answer", async () => {
    const s = await seeded();
    const { storage, drafts } = draftsOn();
    await mount(s.adapter, log, { exercise: "squat" }, { drafts });
    type("Weight", "90");
    await tick();
    expect(storage.data.size).toBe(1);
    cleanup();
    s.state.held = true;
    await mount(s.adapter, log, { exercise: "squat" }, { drafts: draftsOn(storage).drafts });
    expect(shows()).toEqual(["90", ""]);
    await s.waiting[0]!.answer();
    expect(shows()).toEqual(["90", "5"]);
  });

  test("no record, and a failed read, leave a usable empty form and no message", async () => {
    const s = await seeded();
    await mount(s.adapter, log, { exercise: "curl" });
    expect(shows()).toEqual(["", ""]);
    expect(screen.queryByRole("alert")).toBeNull();
    cleanup();
    s.state.held = true;
    await mount(s.adapter);
    await s.waiting[0]!.fail();
    expect(shows()).toEqual(["", ""]);
    expect(screen.queryByRole("alert")).toBeNull();
    type("Weight", "20");
    s.state.held = false;
    await save();
    expect((await all(s.db)).at(-1)).toEqual({ exercise: "squat", weight: 20 });
    expect(shows()).toEqual(["20", ""]);
  });

  test("only values the field would take today are copied", async () => {
    const db = createMemoryAdapter();
    const found: DataAdapter = { ...createMemoryAdapter(), find: async (e, q) => (e === "set" ? { items: [{ id: "a", entityId: "set", entityRevision: 1, version: "1", values: { weight: 900, reps: 2.5, grip: "mixed", with: "nobody" } }], total: 1 } : db.find(e, q)) };
    const view: FormView = { ...log, startFrom: { view: "last_sets", fields: ["weight", "reps", "grip", "with"] }, sections: [{ id: "main", items: [{ field: "weight" }, { field: "reps" }, { field: "grip" }, { field: "with" }] }] };
    const s = slowDb();
    // Card 127: the copied reference is kept until its resolution — a real read of the target — says
    // the record is gone, and only then is it forgotten. A fast adapter resolves it inside the mount's
    // act, a slow one 30 ms later; count those reads and wait for the forget instead of a fixed tick.
    let goneReads = 0;
    const counted: DataAdapter = {
      ...found,
      findOne: async (e, id) => {
        const r = await found.findOne(e, id);
        if (e === "exercise") goneReads += 1;
        return r;
      },
    };
    await mount({ ...counted, create: s.db.create.bind(s.db) }, view);
    await waitFor(() => {
      expect(goneReads).toBeGreaterThan(0);
      expect(input("With").value).toBe("");
    });
    expect(shows()).toEqual(["", ""]);
    expect(input("Grip").value).toBe("");
    await save();
    expect(await all(s.db)).toEqual([{ exercise: "squat" }]);
  });

  test("a field hidden from the viewer is not copied, and one the rules hide is not sent", async () => {
    const s = await seeded();
    await s.db.create("set", { exercise: "squat", weight: 70, reps: 4, grip: "wide", seq: 3 }, meta);
    const view: FormView = {
      ...log,
      startFrom: { view: "last_sets", fields: ["weight", "reps", "grip"] },
      sections: [{ id: "main", items: [{ field: "weight", visibleWhen: { op: "viewerIn", fact: "role", values: ["coach"] } }, { field: "reps" }, { field: "grip", visibleWhen: { op: "eq", field: "reps", value: 1 } }] }],
    };
    await mount(s.adapter, view, { exercise: "squat" }, { viewer: { facts: [{ fact: "role", value: "athlete" }] } as never });
    expect(screen.queryByLabelText("Weight")).toBeNull();
    await waitFor(() => expect(input("Reps").value).toBe("4"));
    await save();
    expect((await all(s.db)).at(-1)).toEqual({ exercise: "squat", reps: 4 });
  });

  test("initial wins where both give a value", async () => {
    const s = await seeded();
    await mount(s.adapter, { ...log, initial: [...log.initial!, { field: "reps", value: 12 }] });
    await waitFor(() => expect(shows()).toEqual(["60", "12"]));
  });

  test("editing a record reads nothing", async () => {
    const s = await seeded();
    const record = (await s.db.find("set", { page: { offset: 0, limit: 1 } })).items[0]!;
    await mount(s.adapter, log, { exercise: "squat" }, { record });
    expect(s.reads).toHaveLength(0);
  });

  test("a form without the documents it names says so", async () => {
    const s = await seeded();
    await act(async () => void render(<FormRenderer entity={set} view={log} registry={mockRegistry} dataSources={new Map([["default", s.adapter]])} params={{ exercise: "squat" }} />));
    expect(document.body.textContent).toContain('starts from "last_sets"');
  });
});

describe("startFrom: after a save", () => {
  test("the next form shows what was saved at once, with no second read, whatever others save", async () => {
    const s = await seeded();
    await mount(s.adapter);
    await waitFor(() => expect(shows()).toEqual(["60", "5"]));
    s.state.held = true;
    type("Weight", "65");
    await s.db.create("set", { exercise: "squat", weight: 200, reps: 1, seq: 99 }, meta);
    await save();
    expect(shows()).toEqual(["65", "5"]);
    expect(s.reads).toHaveLength(1);
    await save();
    await save();
    expect((await all(s.db)).slice(-3)).toEqual([65, 65, 65].map((weight) => ({ exercise: "squat", weight, reps: 5 })));
    expect(shows()).toEqual(["65", "5"]);
    expect(s.reads).toHaveLength(1);
  });

  test("the first record of a day stays in the form", async () => {
    const s = await seeded();
    await mount(s.adapter, log, { exercise: "curl" });
    type("Weight", "10");
    type("Reps", "12");
    await save();
    expect(shows()).toEqual(["10", "12"]);
  });

  test("focus goes back to the pressed button when the write took it away", async () => {
    const s = await seeded();
    let release!: () => void;
    const create = s.db.create.bind(s.db);
    await mount({ ...s.adapter, create: (...a) => new Promise((resolve) => (release = () => resolve(create(...a)))) });
    const button = screen.getByRole("button", { name: "Save" });
    act(() => button.focus());
    await save();
    act(() => (document.activeElement as HTMLElement).blur()); // what a browser does to a disabled button; jsdom does not
    await act(async () => release());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save" }));
  });

  test("under StrictMode the values are the same", async () => {
    const s = await seeded();
    const documents = docs(log);
    await act(async () => void render(<StrictMode><FormRenderer entity={set} view={log} registry={mockRegistry} documents={documents} dataSources={new Map([["default", s.adapter]])} params={{ exercise: "squat" }} /></StrictMode>));
    await waitFor(() => expect(shows()).toEqual(["60", "5"]));
  });

  test("an answer from before the save is ignored", async () => {
    const s = await seeded();
    s.state.held = true;
    await mount(s.adapter);
    type("Weight", "65");
    await save();
    await s.waiting[0]!.answer();
    expect(shows()).toEqual(["65", ""]);
  });

  test("an emptied field stays empty", async () => {
    const s = await seeded();
    await mount(s.adapter);
    await waitFor(() => expect(shows()).toEqual(["60", "5"]));
    type("Reps", "");
    await save();
    expect(shows()).toEqual(["60", ""]);
  });

  test("what is typed while the save is out stays", async () => {
    const s = await seeded();
    let release!: () => void;
    const create = s.db.create.bind(s.db);
    const adapter: DataAdapter = { ...s.adapter, create: (...a) => new Promise((resolve) => (release = () => resolve(create(...a)))) };
    await mount(adapter);
    await waitFor(() => expect(shows()).toEqual(["60", "5"]));
    type("Weight", "65");
    await save();
    type("Weight", "60");
    await act(async () => release());
    expect(shows()).toEqual(["60", "5"]);
  });

  test("a double press saves one record; a press after a change saves another", async () => {
    const s = await seeded();
    await mount(s.adapter);
    await save();
    clock += 100;
    await press();
    expect(await all(s.db)).toHaveLength(3);
    type("Reps", "6");
    clock += 100;
    await press();
    expect(await all(s.db)).toHaveLength(4);
  });

  test("saved under another choice than the view is filtered to, the form asks again and keeps showing meanwhile", async () => {
    const s = await seeded();
    const view: FormView = { ...log, sections: [{ id: "main", items: [{ field: "exercise" }, { field: "weight" }, { field: "reps" }] }] };
    await mount(s.adapter, view);
    await waitFor(() => expect(shows()).toEqual(["60", "5"]));
    type("Exercise", "bench");
    type("Weight", "45");
    s.state.held = true;
    await save();
    expect(s.reads).toHaveLength(2);
    expect(shows()).toEqual(["60", "5"]);
    await s.waiting[0]!.answer();
    expect(shows()).toEqual(["60", "5"]);
  });

  test("reloadKey reads again: untouched fields follow, typed ones stay, a failure keeps what is shown", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, log, { exercise: "squat" }, { reloadKey: 0 });
    await waitFor(() => expect(shows()).toEqual(["60", "5"]));
    type("Weight", "77");
    await s.db.create("set", { exercise: "squat", weight: 100, reps: 2, seq: 9 }, meta);
    s.state.held = true;
    await view.to({ exercise: "squat" }, { reloadKey: 1 });
    expect(shows()).toEqual(["77", "5"]);
    await s.waiting[0]!.fail();
    expect(shows()).toEqual(["77", "5"]);
    await view.to({ exercise: "squat" }, { reloadKey: 2 });
    await s.waiting[1]!.answer();
    expect(shows()).toEqual(["77", "2"]);
  });
});

describe("startFrom: a param changes", () => {
  test("another exercise shows its own values at once or nothing; typed input is set aside and returns", async () => {
    const s = await seeded();
    const view = await mount(s.adapter);
    type("Weight", "80");
    s.state.held = true;
    await view.to({ exercise: "bench" });
    expect(shows()).toEqual(["", ""]);
    await s.waiting[0]!.answer();
    expect(shows()).toEqual(["40", "8"]);
    await view.to({ exercise: "squat" });
    expect(shows()).toEqual(["80", ""]);
    await s.waiting[1]!.answer();
    expect(shows()).toEqual(["80", "5"]);
  });

  test("a late answer for the old value is dropped", async () => {
    const s = await seeded();
    s.state.held = true;
    const view = await mount(s.adapter);
    await view.to({ exercise: "bench" });
    await s.waiting[1]!.answer();
    await s.waiting[0]!.answer();
    expect(shows()).toEqual(["40", "8"]);
  });

  test("on a field the person sees, typed input stays and the rest follows", async () => {
    const s = await seeded();
    const view: FormView = { ...log, sections: [{ id: "main", items: [{ field: "exercise" }, { field: "weight" }, { field: "reps" }] }] };
    const shown = await mount(s.adapter, view);
    await waitFor(() => expect(shows()).toEqual(["60", "5"]));
    type("Weight", "80");
    await shown.to({ exercise: "bench" });
    await waitFor(() => expect(shows()).toEqual(["80", "8"]));
    expect(input("Exercise").value).toBe("bench");
  });
});

describe("startFrom: batch and dashboard", () => {
  const batch: FormView = { ...log, id: "batch", repeat: "batch" };

  test("every row starts from the last record, a typed one keeps its value, and after the save the last row's", async () => {
    const s = await seeded();
    s.state.held = true;
    await mount(s.adapter, batch);
    await press(/another/);
    const rows = () => screen.getAllByLabelText("Weight") as HTMLInputElement[];
    fireEvent.change(rows()[1]!, { target: { value: "70" } });
    await s.waiting[0]!.answer();
    expect(rows().map((r) => r.value)).toEqual(["60", "70"]);
    await save();
    expect((await all(s.db)).slice(-2).map((v) => v["weight"])).toEqual([60, 70]);
    expect(rows().map((r) => r.value)).toEqual(["70"]);
  });

  test("a dashboard reads once after its form's own save, and again for another widget's write", async () => {
    const s = await seeded();
    const table: TableView = { ...lastSets, id: "today", columns: [{ field: "reps", editable: true }] };
    const page: DashboardView = { kind: "dashboard", specVersion: 10, id: "page", revision: 1, params: [{ id: "exercise", label: "Exercise", type: "text" }], tabs: [{ id: "main", title: "Main", items: [{ id: "f", widget: "view", view: "log_set", x: 0, y: 0, w: 12, h: 1 }, { id: "t", widget: "view", view: "today", x: 0, y: 1, w: 12, h: 1 }] }] };
    await act(async () => void render(<DashboardRenderer dashboard={page} documents={docs(log, table, page)} registry={mockRegistry} dataSources={new Map([["default", s.adapter]])} params={{ exercise: "squat" }} />));
    const form = document.querySelector<HTMLElement>("[data-yadad-form]")!;
    const oneRead = () => s.reads.filter((q) => q.page !== undefined && "limit" in q.page && q.page.limit === 1).length;
    // Card 127: the form's `startFrom` read and the table's rows are real reads; wait for them.
    await waitFor(() => expect(input("Weight", form).value).toBe("60"));
    expect(oneRead()).toBe(1);
    clock += 1000;
    await press(/^Save$/, form);
    await tick();
    expect(oneRead()).toBe(1);
    expect(input("Weight", form).value).toBe("60");
    await waitForRows(document.body, { view: "today" });
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: /^Edit/ })[0]!));
    const row = document.querySelector<HTMLElement>("[data-testid^='row-']:not([data-testid^='row-actions']) input")!;
    fireEvent.change(row, { target: { value: "9" } });
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Save" })[1]!));
    await waitFor(() => expect(oneRead()).toBe(2));
  });
});
