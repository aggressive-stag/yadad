// @vitest-environment jsdom
// RFC 0013 item 4: a form for the record a param names.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdapterError, ForbiddenError } from "@yadad/core";
import type { DashboardView, DataAdapter, DataRecord, EntityDocument, FormView, ParamValues, RecordPermissions, TableView } from "@yadad/core";
import { createDraftStore, createMemoryAdapter } from "@yadad/runtime";
import type { DraftStorage } from "@yadad/runtime";
import { mockRegistry, waitForSettled } from "@yadad/testing";
import { StrictMode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { DashboardRenderer } from "./dashboard-renderer.js";
import type { DocumentSet } from "./document-set.js";
import { FormRenderer } from "./form-renderer.js";
import type { FormRendererProps } from "./form-renderer.js";
import { TableRenderer } from "./table-renderer.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const exercise: EntityDocument = {
  kind: "entity", specVersion: 10, id: "exercise", revision: 1,
  fields: [
    { id: "name", type: "text", label: "Name", required: true },
    { id: "notes", type: "text", label: "Notes" },
    { id: "rest", type: "number", label: "Rest" },
  ],
};
const step: EntityDocument = {
  kind: "entity", specVersion: 10, id: "step", revision: 1,
  fields: [
    { id: "text", type: "text", label: "Step" },
    { id: "done", type: "boolean", label: "Done" },
    { id: "of", type: "reference", label: "Of", entity: "exercise" },
  ],
};
const params = [{ id: "exercise", label: "Exercise", type: "reference" as const, entity: "exercise" }];
const details: FormView = {
  kind: "form", specVersion: 10, id: "details", entity: "exercise", revision: 1, dataSource: "default",
  params, record: { param: "exercise" },
  sections: [{ id: "main", items: [{ field: "name" }, { field: "notes" }] }],
};
const either: FormView = { ...details, id: "either", params: [{ ...params[0]!, optional: true }], initial: [{ field: "rest", value: 90 }] };
const withSteps: FormView = { ...details, id: "steps", sections: [...details.sections, { id: "steps", subRecords: { entity: "step", via: "of", titleField: "text", doneField: "done" } }] };
const table: TableView = { kind: "table", specVersion: 10, id: "exercises", entity: "exercise", revision: 1, dataSource: "default", params: either.params!, columns: [{ field: "name", editable: true }], addForm: "either", editForm: "details" };
const docs = (...views: (FormView | TableView | DashboardView)[]): DocumentSet => ({
  entities: new Map([[exercise.id, exercise], [step.id, step]]),
  views: new Map(views.map((v) => [v.id, v] as const)),
});

/** A memory adapter that counts its calls, can hold or fail reads, and states `can` per record. */
function server() {
  const can = new Map<string, RecordPermissions>();
  const db = createMemoryAdapter();
  const calls: string[] = [];
  const state: { held: boolean; failing: Error | undefined } = { held: false, failing: undefined };
  const waiting: (() => Promise<void>)[] = [];
  const stamp = (r: DataRecord): DataRecord => (can.has(r.id) ? { ...r, can: can.get(r.id)! } : r);
  const adapter: DataAdapter = {
    ...db,
    find: (e, q) => {
      calls.push(`find ${e}`);
      return db.find(e, q);
    },
    findOne: (e, id) => {
      calls.push(`findOne ${e} ${id}`);
      if (state.failing) return Promise.reject(state.failing);
      const answer = db.findOne(e, id).then((r) => (r === null ? null : stamp(r)));
      if (!state.held) return answer;
      return new Promise((resolve) => waiting.push(() => act(async () => resolve(await answer))));
    },
    create: (e, v, m) => {
      calls.push(`create ${e}`);
      return db.create(e, v, m);
    },
    update: async (e, id, patch, m) => {
      calls.push(`update ${e} ${id} ${JSON.stringify(patch)}`);
      return stamp(await db.update(e, id, patch, m));
    },
  };
  return { db, adapter, calls, state, waiting, can };
}
const meta = { entityRevision: 1 };
async function seeded() {
  const s = server();
  const squat = await s.db.create("exercise", { name: "Squat", notes: "low bar", rest: 120 }, meta);
  const bench = await s.db.create("exercise", { name: "Bench", notes: "paused", rest: 180 }, meta);
  return { ...s, squat: squat.id, bench: bench.id };
}
/** Another person's write, behind the page's back. */
const change = async (db: DataAdapter, id: string, patch: Record<string, string>) => {
  const now = (await db.findOne("exercise", id))!;
  await db.update("exercise", id, patch, { entityRevision: 1, baseVersion: now.version });
};
const stored = async (db: DataAdapter, id: string) => (await db.findOne("exercise", id))!.values;
const memoryStorage = (): DraftStorage & { readonly data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};
const draftsOn = (storage = memoryStorage()) => ({ storage, drafts: { store: createDraftStore(storage, { scope: "u" }), debounceMs: 0 } });
// Card 127: a record read may still be in flight — a real backend answers slower than a microtask,
// and a fixed tick asserts before the form is drawn. Wait for the view to settle (the form's loading
// marker cleared, a table's rows drawn) instead of a fixed delay. The wait is bounded so a read the
// test deliberately holds (`state.held`) or a gated save does not hang it: those tests assert the
// loading state themselves and then release the read.
const tick = async (): Promise<void> => {
  await waitForSettled(document.body, { timeout: 200 }).catch(() => undefined);
};

async function mount(adapter: DataAdapter, view: FormView, values: ParamValues | undefined, extra: Partial<FormRendererProps> = {}) {
  const documents = docs(view);
  const sources = new Map([["default", adapter]]);
  const element = (p: ParamValues | undefined, more: Partial<FormRendererProps>) => (
    <FormRenderer entity={exercise} view={view} registry={mockRegistry} documents={documents} entities={documents.entities} dataSources={sources} {...(p ? { params: p } : {})} {...extra} {...more} />
  );
  const out = await act(async () => render(element(values, {})));
  await tick();
  return {
    ...out,
    to: async (p: ParamValues | undefined, more: Partial<FormRendererProps> = {}) => {
      await act(async () => out.rerender(element(p, more)));
      await tick();
    },
  };
}

/** The form on screen: others are kept hidden. */
const form = (): HTMLElement => {
  const shown = [...document.querySelectorAll<HTMLElement>("[data-yadad-form]")].filter((f) => f.closest('[style*="display: none"]') === null && f.style.display !== "none");
  expect(shown).toHaveLength(1);
  return shown[0]!;
};
const input = (label: string, root: HTMLElement = form()): HTMLInputElement => within(root).getByLabelText(new RegExp(`^${label}`)) as HTMLInputElement;
const type = (label: string, value: string, root?: HTMLElement): void => void fireEvent.change(input(label, root), { target: { value } });
const press = async (name: RegExp | string, root: HTMLElement = document.body): Promise<void> => {
  await act(async () => void fireEvent.click(within(root).getByRole("button", { name })));
  await tick();
};
const save = () => press(/^Save$/);
const text = () => document.body.textContent ?? "";
const noForm = () => expect(document.querySelector("[data-yadad-form]")).toBeNull();

describe("record: loading and what is read", () => {
  test("shows loading, then the record, with one read and none for keys", async () => {
    const s = await seeded();
    s.state.held = true;
    await mount(s.adapter, details, { exercise: s.squat });
    expect(text()).toContain("Loading…");
    noForm();
    await s.waiting[0]!();
    expect(input("Name").value).toBe("Squat");
    type("Name", "Squa");
    type("Name", "Squat!");
    expect(s.calls).toEqual([`findOne exercise ${s.squat}`]);
  });

  test("StrictMode reads and draws the same", async () => {
    const s = await seeded();
    await act(async () =>
      render(
        <StrictMode>
          <FormRenderer entity={exercise} view={details} registry={mockRegistry} dataSources={new Map([["default", s.adapter]])} params={{ exercise: s.squat }} />
        </StrictMode>,
      ),
    );
    await tick();
    expect(input("Name").value).toBe("Squat");
    expect(s.calls.length).toBeLessThanOrEqual(2);
  });

  test("a required param with no value says so and reads nothing", async () => {
    const s = await seeded();
    await mount(s.adapter, details, undefined);
    expect(text()).toContain("Exercise: nothing chosen yet.");
    noForm();
    expect(s.calls).toEqual([]);
  });

  test("a record that is not there has no form and no way to create", async () => {
    const s = await seeded();
    await mount(s.adapter, details, { exercise: "nope" });
    expect(text()).toContain("This record no longer exists.");
    noForm();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  test("a refused read says so", async () => {
    const s = await seeded();
    s.state.failing = new ForbiddenError("Not yours.");
    await mount(s.adapter, details, { exercise: s.squat });
    expect(text()).toContain("You are not allowed to see this record. Not yours.");
    noForm();
  });

  test("a lost connection offers Retry", async () => {
    const s = await seeded();
    s.state.failing = new AdapterError("network", "The server could not be reached.");
    await mount(s.adapter, details, { exercise: s.squat });
    expect(text()).toContain("The server could not be reached.");
    noForm();
    s.state.failing = undefined;
    await press("Retry");
    expect(input("Name").value).toBe("Squat");
  });

  test("a param default names the record", async () => {
    const s = await seeded();
    await mount(s.adapter, { ...details, params: [{ ...params[0]!, default: s.bench }] }, undefined);
    expect(input("Name").value).toBe("Bench");
  });

  test("a record the host gives wins", async () => {
    const s = await seeded();
    const record = (await s.db.findOne("exercise", s.bench))!;
    await mount(s.adapter, details, { exercise: s.squat }, { record });
    expect(input("Name").value).toBe("Bench");
    expect(s.calls).toEqual([]);
  });
});

describe("record: saving", () => {
  test("sends the changed field and stays on the server's answer", async () => {
    const s = await seeded();
    const saved = vi.fn();
    await mount(s.adapter, details, { exercise: s.squat }, { onSaved: saved });
    type("Notes", "high bar");
    await save();
    expect(s.calls.slice(1)).toEqual([`update exercise ${s.squat} {"notes":"high bar"}`]);
    expect(input("Notes").value).toBe("high bar");
    expect(input("Name").value).toBe("Squat");
    expect(saved).toHaveBeenCalledOnce();
  });

  test("a conflict keeps the text and offers the latest version", async () => {
    const s = await seeded();
    await mount(s.adapter, details, { exercise: s.squat });
    type("Notes", "mine");
    await change(s.db, s.squat, { notes: "theirs" });
    await save();
    expect(input("Notes").value).toBe("mine");
    await press("Load the latest version");
    // Card 127: loading the latest version re-reads the record; the form keeps the old record
    // while that read is out, so wait for the clash note instead of a fixed tick.
    await waitFor(() => expect(text()).toContain("Also changed by someone else: Notes (now theirs)"));
    expect(input("Notes").value).toBe("mine");
    await save();
    expect((await stored(s.db, s.squat)).notes).toBe("mine");
  });
});

describe("record: the param changes", () => {
  test("typed input stays with its record, and returns with it", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, details, { exercise: s.squat });
    type("Notes", "squat only");
    await view.to({ exercise: s.bench });
    expect(input("Notes").value).toBe("paused");
    expect(text()).toContain("What you typed before is kept, and comes back with the Exercise it was typed for.");
    type("Name", "Bench press");
    await save();
    expect(await stored(s.db, s.bench)).toMatchObject({ name: "Bench press", notes: "paused" });
    await view.to({ exercise: s.squat });
    expect(input("Notes").value).toBe("squat only");
    await save();
    expect(await stored(s.db, s.squat)).toMatchObject({ name: "Squat", notes: "squat only" });
  });

  test("and while the param is missing in between", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, details, { exercise: s.squat });
    type("Notes", "squat only");
    await view.to(undefined);
    expect(text()).toContain("Exercise: nothing chosen yet.");
    await view.to({ exercise: s.bench });
    expect(input("Notes").value).toBe("paused");
    await view.to({ exercise: s.squat });
    expect(input("Notes").value).toBe("squat only");
  });

  test("a read still out for the old record never fills the new one", async () => {
    const s = await seeded();
    s.state.held = true;
    const view = await mount(s.adapter, details, { exercise: s.squat });
    s.state.held = false;
    await view.to({ exercise: s.bench });
    await s.waiting[0]!();
    expect(input("Name").value).toBe("Bench");
  });

  test("a save answered after the change updates only its own record", async () => {
    const s = await seeded();
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const slow: DataAdapter = { ...s.adapter, update: async (...args) => (await gate, s.adapter.update(...args)) };
    const view = await mount(slow, details, { exercise: s.squat });
    type("Notes", "slow");
    await save();
    await view.to({ exercise: s.bench });
    await act(async () => release());
    await tick();
    expect(input("Notes").value).toBe("paused");
    expect(text()).not.toContain("What you typed before is kept");
    await view.to({ exercise: s.squat });
    expect(input("Notes").value).toBe("slow");
  });

  test("a save refused after the change is said", async () => {
    const s = await seeded();
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const slow: DataAdapter = { ...s.adapter, update: async () => (await gate, Promise.reject(new ForbiddenError("Not today."))) };
    const view = await mount(slow, details, { exercise: s.squat });
    type("Notes", "slow");
    await save();
    await view.to({ exercise: s.bench });
    await act(async () => release());
    await tick();
    expect(text()).toContain("It was not saved: Not today.");
    await view.to({ exercise: s.squat });
    expect(input("Notes").value).toBe("slow");
  });
});

describe("record: drafts", () => {
  test("a draft comes back after a reload, on its own record only", async () => {
    const s = await seeded();
    const { drafts } = draftsOn();
    await mount(s.adapter, details, { exercise: s.squat }, { drafts });
    type("Notes", "unsaved");
    await tick();
    cleanup();
    const view = await mount(s.adapter, details, { exercise: s.bench }, { drafts });
    expect(input("Notes").value).toBe("paused");
    await view.to({ exercise: s.squat });
    expect(input("Notes").value).toBe("unsaved");
    expect(text()).toContain("Restored unsaved changes");
  });

  test("a draft of a record that is gone is listed, not shown as a form", async () => {
    const s = await seeded();
    const { drafts, storage } = draftsOn();
    await mount(s.adapter, details, { exercise: s.squat }, { drafts });
    type("Notes", "unsaved");
    await tick();
    cleanup();
    await s.db.delete("exercise", s.squat);
    await mount(s.adapter, details, { exercise: s.squat }, { drafts });
    noForm();
    expect(text()).toContain("This record no longer exists.");
    expect(text()).toContain("Notes: unsaved");
    await press("Discard");
    expect(storage.data.size).toBe(0);
    expect(text()).not.toContain("Notes: unsaved");
  });
});

describe("record: read again while open", () => {
  // Card 127: a reload does not clear the record the form holds and draws no loading marker
  // while the re-read is out, so waitForSettled cannot see it. Each test waits for its own
  // outcome — the reloaded values, the clash note, or the gone message — instead of a tick.
  test("with nothing typed it shows the new values", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, details, { exercise: s.squat });
    await change(s.db, s.squat, { notes: "theirs" });
    await view.to({ exercise: s.squat }, { reloadKey: 1 });
    await waitFor(() => expect(input("Notes").value).toBe("theirs"));
  });

  test("a change elsewhere in the record keeps the text and saves over the new version", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, details, { exercise: s.squat });
    type("Notes", "mine");
    await change(s.db, s.squat, { name: "Back squat" });
    await view.to({ exercise: s.squat }, { reloadKey: 1 });
    await waitFor(() => expect([input("Name").value, input("Notes").value]).toEqual(["Back squat", "mine"]));
    await save();
    expect(await stored(s.db, s.squat)).toMatchObject({ name: "Back squat", notes: "mine" });
  });

  test("a change to what was typed is never overwritten unseen", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, details, { exercise: s.squat });
    type("Notes", "mine");
    await change(s.db, s.squat, { notes: "theirs" });
    await view.to({ exercise: s.squat }, { reloadKey: 1 });
    await waitFor(() => expect(text()).toContain("Someone else changed this while you were typing."));
    expect(input("Notes").value).toBe("mine");
    await save();
    expect((await stored(s.db, s.squat)).notes).toBe("theirs");
    await press("Load the latest version");
    await waitFor(() => expect(text()).toContain("Notes (now theirs)"));
    await save();
    expect((await stored(s.db, s.squat)).notes).toBe("mine");
  });

  test("deleted: with nothing typed the form goes", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, details, { exercise: s.squat });
    await s.db.delete("exercise", s.squat);
    await view.to({ exercise: s.squat }, { reloadKey: 1 });
    await waitFor(() => expect(text()).toContain("This record no longer exists."));
    noForm();
  });

  test("deleted: typed text stays and no save is offered", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, details, { exercise: s.squat });
    type("Notes", "mine");
    await s.db.delete("exercise", s.squat);
    await view.to({ exercise: s.squat }, { reloadKey: 1 });
    await waitFor(() => expect(text()).toContain("This record no longer exists. What you typed is still here, but it cannot be saved."));
    expect(input("Notes").value).toBe("mine");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.submit(form());
    await tick();
    expect(s.calls.filter((c) => !c.startsWith("findOne"))).toEqual([]);
    await press("Discard changes");
    noForm();
  });

  test("no longer visible: the same, in its own words", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, details, { exercise: s.squat });
    type("Notes", "mine");
    s.state.failing = new ForbiddenError("Not yours.");
    await view.to({ exercise: s.squat }, { reloadKey: 1 });
    expect(input("Notes").value).toBe("mine");
    expect(text()).toContain("You are not allowed to see this record.");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  test("a failed re-read keeps the form and offers Retry", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, details, { exercise: s.squat });
    type("Notes", "mine");
    s.state.failing = new AdapterError("network", "The server could not be reached.");
    await view.to({ exercise: s.squat }, { reloadKey: 1 });
    expect(input("Notes").value).toBe("mine");
    s.state.failing = undefined;
    await press("Retry");
    expect(input("Notes").value).toBe("mine");
    expect(text()).not.toContain("could not be reached");
  });

  test("a save that finds the record gone says so", async () => {
    const s = await seeded();
    await mount(s.adapter, details, { exercise: s.squat });
    type("Notes", "mine");
    await s.db.delete("exercise", s.squat);
    await save();
    // Card 127: the save's not-found error says so at once, but the form only stops offering Save
    // once its re-read of the gone record lands — a real read. Wait for the gone banner.
    await waitFor(() => expect(text()).toContain("This record no longer exists. What you typed is still here, but it cannot be saved."));
    expect(input("Notes").value).toBe("mine");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});

describe("record: can", () => {
  test("a record that may not be updated is shown, with no Save", async () => {
    const s = await seeded();
    s.can.set(s.squat, { update: false });
    await mount(s.adapter, details, { exercise: s.squat });
    expect(within(form()).queryByRole("textbox")).toBeNull();
    expect(form().textContent).toContain("low bar");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  test("a withheld field is shown and not editable", async () => {
    const s = await seeded();
    s.can.set(s.squat, { fields: { name: false } });
    await mount(s.adapter, details, { exercise: s.squat });
    expect(within(form()).getAllByRole("textbox")).toHaveLength(1);
    expect(form().textContent).toContain("Squat");
    type("Notes", "x");
    await save();
    expect(s.calls.at(-1)).toBe(`update exercise ${s.squat} {"notes":"x"}`);
  });

  test("a field closed after it was typed in is said, not sent", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, details, { exercise: s.squat });
    type("Name", "Mine");
    type("Notes", "x");
    s.can.set(s.squat, { fields: { name: false } });
    await view.to({ exercise: s.squat }, { reloadKey: 1 });
    // Card 127: the re-read that brings the new `can` is a real read; wait for its outcome.
    await waitFor(() => expect(text()).toContain("You may not change this now, so it will not be saved: Name (Mine)"));
    await save();
    expect(s.calls.at(-1)).toBe(`update exercise ${s.squat} {"notes":"x"}`);
    expect(text()).toContain("Name (Mine)");
  });
});

describe("record: an optional param", () => {
  test("unset creates with the starting values; set edits", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, either, undefined);
    expect(s.calls).toEqual([]);
    type("Name", "Deadlift");
    await view.to({ exercise: s.squat });
    expect(input("Name").value).toBe("Squat");
    await view.to(undefined);
    expect(input("Name").value).toBe("Deadlift");
    await save();
    expect(s.calls.at(-1)).toBe("create exercise");
    expect((await s.db.find("exercise", { page: { offset: 0, limit: 9 } })).items.at(-1)!.values).toEqual({ name: "Deadlift", rest: 90 });
    expect(input("Name").value).toBe("");
  });

  test("Edit on a table opens the row, with no param for the record", async () => {
    const s = await seeded();
    const rows: TableView = { kind: "table", specVersion: 10, id: "rows", entity: "exercise", revision: 1, dataSource: "default", columns: [{ field: "name" }], editForm: "details" };
    const documents = docs(details, rows);
    await act(async () => render(<TableRenderer entity={exercise} view={rows} registry={mockRegistry} documents={documents} entities={documents.entities} dataSources={new Map([["default", s.adapter]])} />));
    await tick();
    await press(/^Edit/, screen.getByTestId(`row-${s.bench}`));
    expect(input("Name").value).toBe("Bench");
  });

  test("Add on a table creates, whatever record the page has chosen", async () => {
    const s = await seeded();
    const documents = docs(either, details, table);
    await act(async () => render(<TableRenderer entity={exercise} view={table} registry={mockRegistry} documents={documents} entities={documents.entities} dataSources={new Map([["default", s.adapter]])} params={{ exercise: s.squat }} />));
    await tick();
    await press("Add exercise");
    expect(input("Name").value).toBe("");
  });
});

describe("record: two forms on one record", () => {
  const both = async (s: Awaited<ReturnType<typeof seeded>>, extra: Partial<FormRendererProps> = {}) => {
    const sources = new Map([["default", s.adapter]]);
    await act(async () =>
      render(
        <>
          {["a", "b"].map((key) => (
            <div key={key} data-testid={key}>
              <FormRenderer entity={exercise} view={details} registry={mockRegistry} dataSources={sources} params={{ exercise: s.squat }} {...extra} />
            </div>
          ))}
        </>,
      ),
    );
    await tick();
    return [screen.getByTestId("a"), screen.getByTestId("b")] as const;
  };

  test("a save in one moves the other on, and keeps what it holds", async () => {
    const s = await seeded();
    const [a, b] = await both(s);
    type("Notes", "from b", b);
    type("Name", "From a", a);
    await press("Save", a);
    expect([input("Name", b).value, input("Notes", b).value]).toEqual(["From a", "from b"]);
    await press("Save", b);
    expect(await stored(s.db, s.squat)).toMatchObject({ name: "From a", notes: "from b" });
  });

  test("the same field typed in both: the second save is a conflict", async () => {
    const s = await seeded();
    const [a, b] = await both(s);
    type("Notes", "from b", b);
    type("Notes", "from a", a);
    await press("Save", a);
    await press("Save", b);
    expect((await stored(s.db, s.squat)).notes).toBe("from a");
    expect(input("Notes", b).value).toBe("from b");
    expect(within(b).getByRole("button", { name: "Load the latest version" })).toBeTruthy();
  });

  test("the draft holds what both typed, and a save takes out only its own", async () => {
    const s = await seeded();
    const { drafts, storage } = draftsOn();
    const [a, b] = await both(s, { drafts });
    type("Name", "From a", a);
    await tick();
    type("Notes", "from b", b);
    await tick();
    const kept = () => JSON.parse([...storage.data.values()][0]!).values as unknown;
    expect(kept()).toEqual({ name: "From a", notes: "from b" });
    await press("Save", a);
    await tick();
    expect(kept()).toEqual({ notes: "from b" });
  });
});

describe("record: checklists and dashboards", () => {
  test("a step typed for one record is not added to another", async () => {
    const s = await seeded();
    const view = await mount(s.adapter, withSteps, { exercise: s.squat });
    fireEvent.change(within(form()).getByTestId("sub-record-input-step"), { target: { value: "warm up" } });
    await view.to({ exercise: s.bench });
    expect((within(form()).getByTestId("sub-record-input-step") as HTMLInputElement).value).toBe("");
    await view.to({ exercise: s.squat });
    expect((within(form()).getByTestId("sub-record-input-step") as HTMLInputElement).value).toBe("warm up");
  });

  test("a dashboard shows the form, saves, and reports a missing record", async () => {
    const s = await seeded();
    const dashboard: DashboardView = { kind: "dashboard", specVersion: 10, id: "page", revision: 1, params, tabs: [{ id: "main", title: "Main", items: [{ id: "f", x: 0, y: 0, w: 12, h: 4, widget: "view", view: "details" }] }] };
    const documents = docs(details, dashboard);
    const sources = new Map([["default", s.adapter]]);
    const element = (id: string) => <DashboardRenderer dashboard={dashboard} registry={mockRegistry} documents={documents} dataSources={sources} params={{ exercise: id }} />;
    const out = await act(async () => render(element(s.squat)));
    await tick();
    type("Notes", "from the page");
    await save();
    expect((await stored(s.db, s.squat)).notes).toBe("from the page");
    expect(s.calls.filter((c) => c.startsWith("findOne"))).toHaveLength(1);
    await act(async () => out.rerender(element("nope")));
    await tick();
    expect(text()).toContain("This record no longer exists.");
  });
});
