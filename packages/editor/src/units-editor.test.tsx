// @vitest-environment jsdom
// RFC 0013 item 8: the editor keeps a number's `unitFrom` and offers it.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { validateDocument } from "@yadad/core";
import type { EntityDocument, ViewerDocument } from "@yadad/core";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { EntityFieldsEditor } from "./entity-fields-editor.js";
import { fieldFromProperties, propertiesFromField } from "./field-options.js";

afterEach(cleanup);

const viewer: ViewerDocument = { kind: "viewer", specVersion: 10, id: "viewer", revision: 1, facts: [{ id: "weight_unit", label: "Unit", type: "select", default: "kg", options: { source: "static", values: ["kg", "lb"] } }] };
const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "set",
  revision: 1,
  fields: [
    { id: "unit", type: "text", label: "Unit" },
    { id: "weight", type: "number", label: "Weight", unit: "kg", unitFrom: { field: "unit" } },
    { id: "volume", type: "number", label: "Volume", unitFrom: { fact: "weight_unit" } },
    { id: "reps", type: "number", label: "Reps" },
  ],
  actions: [{ id: "log", label: "Log", input: [{ id: "extra", type: "number", label: "Extra", unitFrom: { field: "unit" } }] }],
};
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const set = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label, { exact: false }), { target: { value } });
const open = () => {
  const saved: EntityDocument[] = [];
  render(<EntityFieldsEditor entity={entity} viewer={viewer} views={[]} registry={mockRegistry} onSave={(e) => saved.push(e)} onCancel={() => {}} />);
  return saved;
};

describe("unitFrom in the entity editor", () => {
  test("properties round-trip every shape", () => {
    for (const field of [...entity.fields, ...entity.actions![0]!.input!]) expect(fieldFromProperties(field.type, propertiesFromField(field))).toEqual(field);
  });

  test("applying a field unchanged keeps it", () => {
    const saved = open();
    for (const label of ["Weight", "Volume", "Reps"]) {
      press(`Edit ${label}`);
      press("Apply changes");
    }
    press("Edit Reps");
    set("Label", "Repetitions");
    press("Apply changes");
    press("Save fields");
    expect(saved[0]!.fields.slice(0, 3)).toEqual(entity.fields.slice(0, 3));
    expect(saved[0]!.actions).toEqual(entity.actions);
  });

  test("offers a field and a viewer fact", () => {
    const saved = open();
    press("Edit Reps");
    set("Unit comes from", "A field of the record");
    set("Field that holds the unit", "unit");
    press("Apply changes");
    press("Edit Weight");
    set("Unit comes from", "The text above");
    press("Apply changes");
    press("Edit Volume");
    set("Viewer fact that names the unit", "weight_unit");
    press("Apply changes");
    press("Save fields");
    expect(saved[0]!.fields[3]).toEqual({ id: "reps", type: "number", label: "Reps", unitFrom: { field: "unit" } });
    expect(saved[0]!.fields[1]).toEqual({ id: "weight", type: "number", label: "Weight", unit: "kg" });
    expect(validateDocument(saved[0]!).ok).toBe(true);
  });
});
