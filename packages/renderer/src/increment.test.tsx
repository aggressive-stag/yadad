// @vitest-environment jsdom
// RFC 0013 item 17: how far a stepper button moves. The mock number input shows the prop as data-increment.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EntityDocument, FormItem, FormView, ParamValues, RecordValues, TableView, ViewDocument } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry, waitForRows } from "@yadad/testing";
import { afterEach, describe, expect, test, vi } from "vitest";
import { FormRenderer } from "./form-renderer.js";
import type { FormRendererProps } from "./form-renderer.js";
import { TableRenderer } from "./table-renderer.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "set",
  revision: 1,
  fields: [
    { id: "weight", type: "number", label: "Weight", min: 0, max: 500, step: 0.5 },
    { id: "distance", type: "number", label: "Distance", step: 0.1, format: { decimals: 2 } },
    { id: "rest", type: "number", label: "Rest", min: 0, step: 5, format: { duration: "seconds" } },
    { id: "reps", type: "number", label: "Reps" },
  ],
};

const formOf = (items: readonly FormItem[], extra: Partial<FormView> = {}): FormView => ({
  kind: "form",
  specVersion: 10,
  id: "log",
  entity: "set",
  revision: 1,
  dataSource: "default",
  sections: [{ id: "main", items }],
  ...extra,
});
const byParam = (extra: Partial<FormView> = {}, param: object = { optional: true }): FormView =>
  formOf([{ field: "weight", increment: { param: "by" } }], { params: [{ id: "by", label: "Increment", type: "number", ...param }], ...extra });

const source = () => new Map([["default", createMemoryAdapter()]]);
async function seeded(values: RecordValues) {
  const dataSources = source();
  const record = await dataSources.get("default")!.create("set", values, { entityRevision: 1 });
  return { dataSources, record };
}

function draw(view: FormView, props: Partial<FormRendererProps> = {}, dataSources = source()) {
  const element = (more: Partial<FormRendererProps>) => <FormRenderer entity={entity} view={view} registry={mockRegistry} dataSources={dataSources} {...props} {...more} />;
  const out = render(element({}));
  return { ...out, dataSources, again: (more: Partial<FormRendererProps>) => out.rerender(element(more)) };
}
const box = (label: string): HTMLInputElement => screen.getByLabelText(label, { exact: false }) as HTMLInputElement;
const increment = (label = "Weight"): string | null => box(label).getAttribute("data-increment");
const type = (label: string, value: string): void => void fireEvent.change(box(label), { target: { value } });
const save = (): void => void fireEvent.click(screen.getByRole("button", { name: "Save" }));
const stored = async (dataSources: ReturnType<typeof source>) => (await dataSources.get("default")!.find("set", {})).items.map((r) => r.values);

describe("a fixed increment", () => {
  test("reaches the input of each kind of number, and only where the item has one", () => {
    draw(formOf([{ field: "weight", increment: 5 }, { field: "distance", increment: 0.3 }, { field: "rest", increment: 15 }, { field: "reps" }]));
    expect(increment("Weight")).toBe("5");
    expect(increment("Distance")).toBe("0.3");
    expect(increment("Rest")).toBe("15");
    expect(increment("Reps")).toBeNull();
    expect(box("Weight").getAttribute("step")).toBe("0.5");
  });

  test("a field with no step takes any", () => {
    draw(formOf([{ field: "reps", increment: 2.5 }]));
    expect(increment("Reps")).toBe("2.5");
  });

  test("what may be typed and saved is unchanged", async () => {
    const { dataSources } = draw(formOf([{ field: "weight", increment: 5 }]));
    type("Weight", "101");
    save();
    await waitFor(async () => expect(await stored(dataSources)).toEqual([{ weight: 101 }]));
  });

  test("a value off the step is still refused", async () => {
    const { dataSources } = draw(formOf([{ field: "weight", increment: 5 }]));
    type("Weight", "102.3");
    save();
    await screen.findByText(/multiple of 0.5/);
    expect(await stored(dataSources)).toEqual([]);
  });
});

describe("an increment from a param", () => {
  test.each<[string, ParamValues | undefined, string | null]>([
    ["5", { by: 5 }, "5"],
    ["a multiple of 0.5", { by: 2.5 }, "2.5"],
    ["larger than the range, which the component holds inside min and max", { by: 1000 }, "1000"],
    ["not passed", undefined, null],
    ["undefined", { by: undefined }, null],
    ["an empty text", { by: "" }, null],
  ])("%s", (_name, params, out) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    draw(byParam(), params === undefined ? {} : { params });
    expect(increment()).toBe(out);
    expect(warn).not.toHaveBeenCalled();
  });

  test("null, as a record without one gives it, is unset", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    draw(byParam(), { params: { by: null } as unknown as ParamValues });
    expect(increment()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  test.each<[string, ParamValues[string]]>([
    ["text", "5"],
    ["true", true],
    ["not a number", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["zero", 0],
    ["negative", -5],
    ["not a multiple of the step", 1.25],
    ["below the step", 0.2],
  ])("%s is ignored with one warning, and the form is still there", (_name, by) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { again } = draw(byParam(), { params: { by } });
    again({ params: { by } });
    expect(increment()).toBeNull();
    expect(screen.queryByText(/nothing chosen yet/)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('"weight"');
  });

  test("a default is used while unset, and a value that does not fit goes to the step, not the default", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { again } = draw(byParam({}, { default: 10 }));
    expect(increment()).toBe("10");
    again({ params: { by: 2.5 } });
    expect(increment()).toBe("2.5");
    again({ params: { by: 1.25 } });
    expect(increment()).toBeNull();
  });

  test("it follows the param while the form is open, and keeps what was typed", () => {
    const { again } = draw(byParam(), { params: { by: 5 } });
    type("Weight", "102.5");
    again({ params: { by: 10 } });
    expect(increment()).toBe("10");
    expect(box("Weight").value).toBe("102.5");
    again({ params: {} });
    expect(increment()).toBeNull();
    expect(box("Weight").value).toBe("102.5");
    again({ params: { by: 2.5 } });
    expect(increment()).toBe("2.5");
    expect(box("Weight").value).toBe("102.5");
  });

  test("each field checks the same param against its own step", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    draw(formOf([{ field: "weight", increment: { param: "by" } }, { field: "distance", increment: { param: "by" } }, { field: "rest", increment: { param: "by" } }], { params: [{ id: "by", label: "Increment", type: "number", optional: true }] }), { params: { by: 2.5 } });
    expect(increment("Weight")).toBe("2.5");
    expect(increment("Distance")).toBe("2.5");
    expect(increment("Rest")).toBeNull(); // whole steps of 5 seconds
  });

  test("a computed decimal is handed on exact", () => {
    draw(formOf([{ field: "distance", increment: { param: "by" } }], { params: [{ id: "by", label: "Increment", type: "number", optional: true }] }), { params: { by: 0.1 + 0.2 } });
    expect(increment("Distance")).toBe("0.3");
  });
});

describe("every place a form item is drawn", () => {
  test("editing a record", async () => {
    const { dataSources, record } = await seeded({ weight: 100 });
    draw(byParam(), { record, params: { by: 5 } }, dataSources);
    expect(increment()).toBe("5");
  });

  test("each row of a batch", () => {
    draw(byParam({ repeat: "batch" }), { params: { by: 5 }, initialRows: 2 });
    expect(screen.getAllByLabelText("Weight", { exact: false }).map((e) => e.getAttribute("data-increment"))).toEqual(["5", "5"]);
  });

  test("a form for one record", async () => {
    const view = formOf([{ field: "weight", increment: { param: "by" } }], {
      params: [{ id: "one", label: "Set", type: "reference", entity: "set" }, { id: "by", label: "Increment", type: "number", optional: true }],
      record: { param: "one" },
    });
    const { dataSources, record } = await seeded({ weight: 100 });
    draw(view, { params: { one: record.id, by: 5 } }, dataSources);
    await waitFor(() => expect(increment()).toBe("5"));
    expect(box("Weight").value).toBe("100");
  });

  test("the edit dialog of a table, with the table's params object", async () => {
    const table: TableView = { kind: "table", specVersion: 10, id: "sets", entity: "set", revision: 1, dataSource: "default", columns: [{ field: "weight", editable: true }], editForm: "log" };
    const { dataSources } = await seeded({ weight: 100 });
    render(<TableRenderer entity={entity} view={table} registry={mockRegistry} dataSources={dataSources} documents={{ entities: new Map([["set", entity]]), views: new Map<string, ViewDocument>([["log", byParam()], ["sets", table]]) }} params={{ by: 5 }} />);
    await waitForRows();
    fireEvent.click(screen.getByRole("button", { name: /^Edit set/ }));
    await waitFor(() => expect(screen.getAllByLabelText("Weight", { exact: false }).some((e) => e.getAttribute("data-increment") === "5")).toBe(true));
  });
});
