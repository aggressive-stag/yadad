// @vitest-environment jsdom
// RFC 0013 item 3: the editors keep `startFrom` and action input defaults, and offer both.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { validateDocument } from "@yadad/core";
import type { EntityDocument, FormView, TableView } from "@yadad/core";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { removeActionInput, updateActionInput } from "./actions.js";
import { EntityFieldsEditor } from "./entity-fields-editor.js";
import { removeField } from "./fields.js";
import { FormViewEditor } from "./form-view-editor.js";
import { removeFormItem, removeSection, setStartFrom } from "./views.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "set",
  revision: 1,
  fields: [{ id: "weight", type: "number", label: "Weight", max: 500 }, { id: "reps", type: "number", label: "Reps" }, { id: "note", type: "text", label: "Note" }],
  actions: [{ id: "log", label: "Log", input: [{ id: "day", type: "date", label: "Day", default: { daysFromToday: 0 } }, { id: "count", type: "number", label: "Count", max: 5, default: 3 }] }],
};
const table: TableView = { kind: "table", specVersion: 10, id: "last_sets", entity: "set", revision: 1, dataSource: "default", columns: [{ field: "weight" }] };
const form: FormView = { kind: "form", specVersion: 10, id: "log", entity: "set", revision: 1, dataSource: "default", startFrom: { view: "last_sets", fields: ["weight", "reps"] }, sections: [{ id: "main", items: [{ field: "weight" }, { field: "reps" }, { field: "note" }] }] };
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("startFrom in the form editor", () => {
  const open = (view: FormView = form) => {
    const saved: FormView[] = [];
    render(<FormViewEditor entity={entity} view={view} tables={[table]} registry={mockRegistry} onCancel={() => {}} onSave={(v) => saved.push(v)} />);
    return saved;
  };

  test("opening and saving keeps it as it was", () => {
    const saved = open();
    fireEvent.change(screen.getByLabelText("Section title", { exact: true }), { target: { value: "Renamed" } });
    press("Rename section");
    press("Save form");
    expect(saved[0]!.startFrom).toEqual(form.startFrom);
  });

  test("fields can be added and it can be turned off and on", () => {
    const saved = open();
    fireEvent.click(screen.getByLabelText("Copy Note"));
    fireEvent.click(screen.getByLabelText("Copy Reps"));
    press("Save form");
    expect(saved[0]!.startFrom).toEqual({ view: "last_sets", fields: ["weight", "note"] });
    cleanup();
    const again = open();
    press("Stop copying");
    press("Save form");
    expect(again[0]!.startFrom).toBeUndefined();
    cleanup();
    const { startFrom: _, ...off } = form;
    const added = open(off);
    fireEvent.change(screen.getByLabelText("Table view"), { target: { value: "last_sets" } });
    fireEvent.click(screen.getByLabelText("Copy Weight"));
    press("Save form");
    expect(added[0]!.startFrom).toEqual({ view: "last_sets", fields: ["weight"] });
    expect(validateDocument(added[0]).ok).toBe(true);
  });

  test("taking a copied field off the form stops copying it; an entity field in use stays", () => {
    const one = removeFormItem(form, "reps");
    expect(one.ok && one.patch.at(-1)).toEqual({ op: "replace", path: "/startFrom/fields", value: ["weight"] });
    const all = removeSection(form, "main");
    expect(all.ok && all.patch.at(-1)).toEqual({ op: "remove", path: "/startFrom" });
    const gone = removeField(entity, "reps", [{ ...form, sections: [{ id: "main", items: [{ field: "weight" }] }] }, table]);
    expect(!gone.ok && gone.error.message).toContain("log/startFrom/fields/1");
  });

  test("a view over another entity is refused", () => {
    const result = setStartFrom(form, entity, { view: "other", fields: ["weight"] }, [{ ...table, id: "other", entity: "x" }]);
    expect(result.ok).toBe(false);
  });
});

describe("action input defaults in the entity editor", () => {
  const panel = () => screen.getByRole("group", { name: /Ask for a field|Edit "/ });
  const open = () => {
    const saved: EntityDocument[] = [];
    render(<EntityFieldsEditor entity={entity} views={[]} registry={mockRegistry} onCancel={() => {}} onSave={(v) => saved.push(v)} />);
    press("Edit Log");
    return saved;
  };

  test("editing an input keeps its default, and one can be changed or removed", () => {
    const saved = open();
    press("Edit Day");
    fireEvent.change(within(panel()).getByLabelText(/^Label/), { target: { value: "When" } });
    fireEvent.click(within(panel()).getByRole("button", { name: "Apply changes" }));
    press("Edit Count");
    fireEvent.change(within(panel()).getByLabelText(/^Default/), { target: { value: "4" } });
    fireEvent.click(within(panel()).getByRole("button", { name: "Apply changes" }));
    press("Save fields");
    expect(saved[0]!.actions![0]!.input).toEqual([{ id: "day", type: "date", label: "When", default: { daysFromToday: 0 } }, { id: "count", type: "number", label: "Count", max: 5, default: 4 }]);
  });

  test("a default the field refuses is refused, and removing another input keeps the rest", () => {
    const bad = updateActionInput(entity, "log", "count", { id: "count", type: "number", label: "Count", max: 5, default: 9 });
    expect(!bad.ok && bad.error.message).toContain("can never start with this value");
    const less = removeActionInput(entity, "log", "day");
    expect(less.ok && JSON.stringify(less.patch.at(-1))).toContain('"default":3');
  });
});
