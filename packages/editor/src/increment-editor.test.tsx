// @vitest-environment jsdom
// RFC 0013 item 17: the form editor offers `increment` and keeps it.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { validateDocument } from "@yadad/core";
import type { EntityDocument, FormView } from "@yadad/core";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { FormViewEditor } from "./form-view-editor.js";
import { setFormItemIncrement, setViewParams } from "./views.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity", specVersion: 10, id: "set", revision: 1,
  fields: [{ id: "name", type: "text", label: "Name" }, { id: "weight", type: "number", label: "Weight", step: 0.5 }, { id: "reps", type: "number", label: "Reps" }],
};
const form: FormView = {
  kind: "form", specVersion: 10, id: "log", entity: "set", revision: 1, dataSource: "default",
  params: [{ id: "by", label: "Weight step", type: "number", optional: true }, { id: "must", label: "Required", type: "number" }, { id: "word", label: "Word", type: "text", optional: true }],
  initial: [{ field: "reps", value: { param: "must" } }],
  sections: [{ id: "main", items: [{ field: "name" }, { field: "weight", increment: { param: "by" } }, { field: "reps", increment: 2 }] }],
};

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const set = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
const open = (view: FormView) => {
  const saved: FormView[] = [];
  render(<FormViewEditor entity={entity} view={view} registry={mockRegistry} onCancel={() => {}} onSave={(v) => saved.push(v)} />);
  return saved;
};
const items = (view: FormView) => view.sections[0]!.items!;

describe("increment in the form editor", () => {
  test("opening and saving keeps it as it was, and moving a field takes it along", () => {
    const saved = open(form);
    press("Move Weight up");
    press("Save form");
    expect(items(saved[0]!)).toEqual([{ field: "weight", increment: { param: "by" } }, { field: "name" }, { field: "reps", increment: 2 }]);
    expect(validateDocument(saved[0]).ok).toBe(true);
  });

  test("it is offered on number fields only, with the params it can read", () => {
    open(form);
    expect(screen.queryByLabelText("Button increment for Name")).toBeNull();
    const choices = [...screen.getByLabelText<HTMLSelectElement>("Increment param for Weight", { exact: true }).options].map((o) => o.textContent);
    expect(choices).toContain("Weight step (by)");
    expect(choices).not.toContain("Required (must)");
    expect(choices).not.toContain("Word (word)");
  });

  test("a fixed one can be set and removed, and a param chosen", () => {
    const saved = open(form);
    set("Button increment for Reps", "5");
    press("Set increment for Reps");
    set("Increment param for Weight", "None");
    set("Button increment for Weight", "2.5");
    press("Set increment for Weight");
    set("Button increment for Reps", "");
    press("Set increment for Reps");
    press("Save form");
    expect(items(saved[0]!)).toEqual([{ field: "name" }, { field: "weight", increment: 2.5 }, { field: "reps" }]);
    cleanup();
    const again = open(saved[0]!);
    set("Increment param for Weight", "Weight step (by)");
    press("Save form");
    expect(items(again[0]!)[1]).toEqual({ field: "weight", increment: { param: "by" } });
  });

  test("what the validator refuses is refused, with its reason", () => {
    const saved = open(form);
    set("Increment param for Weight", "None");
    set("Button increment for Weight", "1.25");
    press("Set increment for Weight");
    expect(screen.getByRole("alert").textContent).toContain("steps of 0.5");
    press("Save form");
    expect(items(saved[0]!)[1]).toEqual({ field: "weight" });
    expect(setFormItemIncrement(form, entity, "weight", 0).ok).toBe(false);
    expect(setFormItemIncrement(form, entity, "name", 1).ok).toBe(false);
    expect(setFormItemIncrement(form, entity, "weight", { param: "must" }).ok).toBe(false);
  });

  test("a param an increment reads is not removed, and is not made required", () => {
    open(form);
    expect((screen.getByRole("button", { name: "Remove Weight step param" }) as HTMLButtonElement).disabled).toBe(true);
    const required = setViewParams(form, form.params!.map((p) => (p.id === "by" ? { id: "by", label: p.label, type: "number" as const } : p)));
    expect(required.ok && validateDocument({ ...form, params: [{ id: "by", label: "Weight step", type: "number" }] }).ok).toBe(false);
  });
});
