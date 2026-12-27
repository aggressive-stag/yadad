// @vitest-environment jsdom
// "Load the latest version" names a field both sides changed with the other value as the person sees it
// elsewhere (RFC 0013 fix 2): the field's own Display, a reference's label, never a raw id.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DataRecord, EntityDocument, FormView } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { FormRenderer } from "./form-renderer.js";

afterEach(cleanup);

const person: EntityDocument = { kind: "entity", specVersion: 0, id: "person", revision: 1, fields: [{ id: "name", type: "text", label: "Name" }] };
const entity: EntityDocument = {
  kind: "entity",
  specVersion: 0,
  id: "job",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "owner", type: "reference", label: "Owner", entity: "person" },
    { id: "kind", type: "select", label: "Kind", options: { source: "static", values: ["a", "b", "c"] } },
    { id: "done", type: "boolean", label: "Done" },
    { id: "due", type: "date", label: "Due" },
    { id: "labels", type: "tags", label: "Labels" },
  ],
};
const form: FormView = {
  kind: "form",
  specVersion: 0,
  id: "job_form",
  entity: "job",
  revision: 1,
  dataSource: "default",
  sections: [{ id: "s", items: ["title", "owner", "kind", "done", "due", "labels"].map((field) => ({ field })) }],
};

/** Both sides change `field`: the person types `mine`, someone else saved `theirs`. Returns the clash note's text. */
async function clash(field: string, mine: (ids: Record<string, string>) => string | boolean, theirs: (ids: Record<string, string>) => unknown): Promise<string> {
  const db = createMemoryAdapter();
  const ids: Record<string, string> = {};
  for (const name of ["Ann", "Bo", "Cy"]) ids[name] = (await db.create("person", { name: `${name} Example` }, { entityRevision: 1 })).id;
  const a: DataRecord = await db.create("job", { title: "T", owner: ids["Ann"]!, kind: "a", due: "2026-01-01", labels: ["x"] }, { entityRevision: 1 });
  await db.update("job", a.id, { [field]: theirs(ids) } as never, { entityRevision: 1, baseVersion: a.version });
  render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={new Map([["person", person]])} record={a} />);
  const input = screen.getByTestId(`input-${field}`);
  const value = mine(ids);
  if (field === "owner") await within(input).findByRole("option", { name: "Cy Example" });
  if (typeof value === "boolean") for (let n = 0; n < (value ? 1 : 2); n++) fireEvent.click(input); // false is on, then off again
  else fireEvent.change(input, { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Load the latest version" }));
  await screen.findByText(/Also changed by someone else/);
  expect(screen.getByTestId(`input-${field}`)).toBeTruthy(); // the typed value is still on the form
  await waitFor(() => expect(screen.getByText(/Also changed by someone else/).textContent).toMatch(/\(now /)); // a reference's label arrives a moment later
  return screen.getByText(/Also changed by someone else/).textContent ?? "";
}

describe("the other side's value in the clash note", () => {
  test("a reference whose label is not known yet names only the field", async () => {
    // Before the label loads (or when it cannot), no raw id is shown.
    const db = createMemoryAdapter();
    const ann = await db.create("person", { name: "Ann Example" }, { entityRevision: 1 });
    const bo = await db.create("person", { name: "Bo Example" }, { entityRevision: 1 });
    const a = await db.create("job", { title: "T", owner: ann.id }, { entityRevision: 1 });
    const gone = await db.update("job", a.id, { owner: "999" } as never, { entityRevision: 1, baseVersion: a.version });
    expect(gone.values["owner"]).toBe("999");
    render(<FormRenderer entity={entity} view={form} registry={mockRegistry} dataSources={new Map([["default", db]])} entities={new Map([["person", person]])} record={a} />);
    await within(screen.getByTestId("input-owner")).findByRole("option", { name: "Bo Example" });
    fireEvent.change(screen.getByTestId("input-owner"), { target: { value: bo.id } });
    fireEvent.change(screen.getByTestId("input-title"), { target: { value: "T2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Load the latest version" }));
    expect((await screen.findByText(/Also changed by someone else/)).textContent).not.toContain("999");
  });
  test("a reference shows the person's name, not the record id", async () => {
    const note = await clash("owner", (ids) => ids["Cy"]!, (ids) => ids["Bo"]);
    expect(note).toContain("Owner (now Bo Example)");
    expect(note).not.toMatch(/\bid_|\b\d+\b/);
  });
  test("a select shows what its Display shows", async () => {
    expect(await clash("kind", () => "c", () => "b")).toContain("Kind (now b)");
  });
  test("a boolean reads No, not false", async () => {
    // Ticked over an unset box while someone else set it to false.
    const note = await clash("done", () => true, () => false);
    expect(note).toContain("Done (now No)");
    expect(note).not.toContain("false");
  });
  test("a date shows the date", async () => {
    expect(await clash("due", () => "2026-03-03", () => "2026-02-02")).toContain("Due (now 2026-02-02)");
  });
  test("tags show the tag list", async () => {
    expect(await clash("labels", () => "m1, m2", () => ["t1", "t2"])).toContain("Labels (now t1, t2)");
  });
  test("a field emptied by the other side says so", async () => {
    expect(await clash("kind", () => "c", () => "")).toContain("Kind (now empty)");
  });
});
