// @vitest-environment jsdom
// RFC 0013 item 19 (card 110t): the chosen day picker in the calendar view editor.
// Must fail on the code before the change (no "Chosen day" control exists yet).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { CalendarView, EntityDocument } from "@yadad/core";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { CalendarViewEditor } from "./calendar-view-editor.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 0,
  id: "booking",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title", required: true },
    { id: "when", type: "date", label: "When" },
  ],
};

const dayParam = { id: "day", label: "Day", type: "date" as const, optional: true };
const view: CalendarView = { kind: "calendar", specVersion: 0, id: "bookings", title: "Bookings", entity: "booking", revision: 3, dataSource: "default", dateField: "when", params: [dayParam] };

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("the chosen day picker", () => {
  function setup(v: CalendarView) {
    const saved: CalendarView[] = [];
    render(<CalendarViewEditor view={v} entity={entity} registry={mockRegistry} onSave={(x) => saved.push(x)} onCancel={() => {}} />);
    return saved;
  }

  test("a calendar with a date param offers the picker; choosing a param sets chosen", () => {
    const saved = setup(view);
    const select = screen.getByLabelText("Chosen day") as HTMLSelectElement;
    expect(select.value).toBe("No chosen day"); // absent key == the default
    fireEvent.change(select, { target: { value: "Held by the Day param" } });
    press("Save calendar");
    expect(saved[0]).toMatchObject({ revision: 4, chosen: { param: "day" } });
  });

  test("choosing no chosen day removes the key", () => {
    const saved = setup({ ...view, chosen: { param: "day" } });
    const select = screen.getByLabelText("Chosen day") as HTMLSelectElement;
    expect(select.value).toBe("Held by the Day param");
    fireEvent.change(select, { target: { value: "No chosen day" } });
    press("Save calendar");
    expect(saved[0] && "chosen" in saved[0]).toBe(false);
  });

  test("a calendar with no date param and no chosen shows no picker", () => {
    const { params: _params, ...withoutParams } = view;
    setup(withoutParams);
    expect(screen.queryByLabelText("Chosen day")).toBeNull();
  });

  test("the picker offers one option per date param, named by its label", () => {
    setup({ ...view, params: [dayParam, { id: "end", label: "End", type: "date", optional: true }] });
    const select = screen.getByLabelText("Chosen day") as HTMLSelectElement;
    // The mock select leads with a "Choose…" placeholder; the picker's own options follow.
    const values = [...select.options].map((o) => o.value).filter((v) => v !== "");
    expect(values).toEqual(["No chosen day", "Held by the Day param", "Held by the End param"]);
  });
});