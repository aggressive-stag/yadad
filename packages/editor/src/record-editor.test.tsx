// @vitest-environment jsdom
// RFC 0013 item 4: the form editor keeps `record` and offers it.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { validateDocument } from "@yadad/core";
import type { EntityDocument, FormView } from "@yadad/core";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { FormViewEditor } from "./form-view-editor.js";
import { setFormRecord, setFormRepeat } from "./views.js";

afterEach(cleanup);

const entity: EntityDocument = { kind: "entity", specVersion: 10, id: "exercise", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }, { id: "rest", type: "number", label: "Rest" }] };
const plain: FormView = {
  kind: "form", specVersion: 10, id: "details", entity: "exercise", revision: 1, dataSource: "default",
  params: [{ id: "exercise", label: "Exercise", type: "reference", entity: "exercise" }],
  sections: [{ id: "main", items: [{ field: "name" }, { field: "rest" }] }],
};
const form: FormView = { ...plain, record: { param: "exercise" } };
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const open = (view: FormView) => {
  const saved: FormView[] = [];
  render(<FormViewEditor entity={entity} view={view} registry={mockRegistry} onCancel={() => {}} onSave={(v) => saved.push(v)} />);
  return saved;
};

describe("record in the form editor", () => {
  test("opening and saving keeps it as it was", () => {
    const saved = open(form);
    fireEvent.change(screen.getByLabelText("Section title", { exact: true }), { target: { value: "Renamed" } });
    press("Rename section");
    press("Save form");
    expect(saved[0]!.record).toEqual(form.record);
  });

  test("it can be chosen and cleared", () => {
    const saved = open(plain);
    fireEvent.change(screen.getByLabelText("Record to edit"), { target: { value: "Exercise (exercise)" } });
    press("Save form");
    expect(saved[0]!.record).toEqual({ param: "exercise" });
    expect(validateDocument(saved[0]).ok).toBe(true);
    cleanup();
    const again = open(form);
    fireEvent.change(screen.getByLabelText("Record to edit"), { target: { value: "None: the form creates records" } });
    press("Save form");
    expect(again[0]!.record).toBeUndefined();
  });

  test("the param it names cannot be removed", () => {
    open(form);
    expect((screen.getByRole("button", { name: "Remove Exercise param" }) as HTMLButtonElement).disabled).toBe(true);
  });

  test("what the validator refuses is refused", () => {
    expect(setFormRecord({ ...plain, repeat: "batch" }, "exercise").ok).toBe(false);
    expect(setFormRecord({ ...plain, initial: [{ field: "rest", value: 90 }] }, "exercise").ok).toBe(false);
    expect(setFormRecord(plain, "other").ok).toBe(false);
    expect(setFormRepeat(form, true).ok).toBe(false);
  });
});
