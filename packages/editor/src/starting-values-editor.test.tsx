// @vitest-environment jsdom
// RFC 0013 item 3: the form editor keeps every starting value it is given and offers setting them.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { validateDocument } from "@yadad/core";
import type { EntityDocument, FormView } from "@yadad/core";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { FormViewEditor } from "./form-view-editor.js";
import { setStartingValue } from "./views.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity", specVersion: 10, id: "task", revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "list", type: "reference", label: "List", entity: "list" },
    { id: "points", type: "number", label: "Points", max: 5 },
    { id: "due", type: "date", label: "Due" },
    { id: "labels", type: "tags", label: "Labels" },
    { id: "created", type: "datetime", label: "Created", readOnly: true },
  ],
};
const form: FormView = {
  kind: "form", specVersion: 10, id: "add", entity: "task", revision: 1, dataSource: "default",
  params: [{ id: "list", label: "Which list", type: "reference", entity: "list" }],
  initial: [{ field: "list", value: { param: "list" } }, { field: "due", value: { startOf: "month", offset: -1 } }, { field: "labels", value: ["a", "b"] }],
  sections: [{ id: "main", items: [{ field: "title" }] }],
};

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
const open = () => {
  const saved: FormView[] = [];
  render(<FormViewEditor entity={entity} view={form} registry={mockRegistry} onCancel={() => {}} onSave={(v) => saved.push(v)} />);
  return saved;
};

describe("starting values in the form editor", () => {
  test("opening and saving keeps them as they were", () => {
    const saved = open();
    expect(screen.getByText("List: the chosen Which list")).toBeTruthy();
    expect(screen.getByText("Due: the start of last month")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Section title", { exact: true }), { target: { value: "Renamed" } });
    press("Rename section");
    press("Save form");
    expect(saved).toEqual([{ ...form, revision: 2, sections: [{ ...form.sections[0]!, title: "Renamed" }] }]);
  });

  test("one can be set, replaced and removed", () => {
    const saved = open();
    pick("Starting value for", "Points");
    pick("Points starting value", "3");
    press("Set starting value");
    pick("Starting value for", "Due");
    pick("Starts with", "Days from today");
    press("Set starting value");
    press("Remove starting value for Labels");
    press("Save form");
    expect(saved[0]!.initial).toEqual([{ field: "list", value: { param: "list" } }, { field: "due", value: { daysFromToday: 0 } }, { field: "points", value: 3 }]);
    expect(validateDocument(saved[0]).ok).toBe(true);
  });

  test("a read-only field is not offered, and a value the field refuses is not set", () => {
    open();
    expect([...screen.getByLabelText<HTMLSelectElement>("Starting value for", { exact: true }).options].map((o) => o.textContent)).not.toContain("Created");
    pick("Starting value for", "Points");
    pick("Points starting value", "9");
    press("Set starting value");
    expect(screen.getByRole("alert").textContent).toContain("can never start with this value");
  });

  test("removing the last one removes the key", () => {
    const only: FormView = { ...form, initial: [{ field: "labels", value: ["a"] }] };
    const result = setStartingValue(only, entity, "labels", undefined);
    expect(result.ok && result.patch.at(-1)).toEqual({ op: "remove", path: "/initial" });
  });
});
