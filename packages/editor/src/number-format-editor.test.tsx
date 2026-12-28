// @vitest-environment jsdom
// RFC 0013 item 7: the editor keeps a number's `format` and offers it.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { validateDocument } from "@yadad/core";
import type { EntityDocument } from "@yadad/core";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { EntityFieldsEditor } from "./entity-fields-editor.js";
import { fieldFromProperties, propertiesFromField } from "./field-options.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "set",
  revision: 1,
  fields: [
    { id: "time", type: "number", label: "Time", min: 0, step: 1, format: { duration: "seconds" } },
    { id: "weight", type: "number", label: "Weight", unit: "kg", format: { decimals: 0 } },
    { id: "reps", type: "number", label: "Reps" },
  ],
  actions: [{ id: "log", label: "Log", input: [{ id: "rest", type: "number", label: "Rest", min: 0, step: 5, format: { duration: "seconds" } }] }],
};
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("format in the entity editor", () => {
  const open = () => {
    const saved: EntityDocument[] = [];
    render(<EntityFieldsEditor entity={entity} views={[]} registry={mockRegistry} onSave={(e) => saved.push(e)} onCancel={() => {}} />);
    return saved;
  };

  test("properties round-trip every shape", () => {
    for (const field of [...entity.fields, ...entity.actions![0]!.input!]) expect(fieldFromProperties(field.type, propertiesFromField(field))).toEqual(field);
  });

  test("applying a field unchanged keeps the format", () => {
    const saved = open();
    for (const label of ["Time", "Weight", "Reps"]) {
      press(`Edit ${label}`);
      press("Apply changes");
    }
    press("Edit Reps");
    fireEvent.change(screen.getByLabelText("Label", { exact: false }), { target: { value: "Repetitions" } });
    press("Apply changes");
    press("Save fields");
    expect(saved[0]!.fields.map((f) => (f.type === "number" ? f.format : undefined))).toEqual([{ duration: "seconds" }, { decimals: 0 }, undefined]);
    expect(saved[0]!.actions).toEqual(entity.actions);
  });

  test("offers decimals and time", () => {
    const saved = open();
    press("Edit Reps");
    fireEvent.change(screen.getByLabelText("Written as"), { target: { value: "A number of decimals" } });
    fireEvent.change(screen.getByLabelText("Decimals shown at least (0 to 6)"), { target: { value: "2" } });
    press("Apply changes");
    press("Edit Weight");
    fireEvent.change(screen.getByLabelText("Written as"), { target: { value: "Plain number" } });
    press("Apply changes");
    press("Save fields");
    expect(saved[0]!.fields.map((f) => (f.type === "number" ? f.format : undefined))).toEqual([{ duration: "seconds" }, undefined, { decimals: 2 }]);
    expect(validateDocument(saved[0]!).ok).toBe(true);
  });
});
