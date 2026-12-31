// @vitest-environment jsdom
// RFC 0013 item 19 (card 110t), from the first app's feedback: a list `notice` on a range load
// must be drawn by the calendar, as a table draws one. Must fail on the code before the change.
import { cleanup, render, screen } from "@testing-library/react";
import type { CalendarView, DataAdapter, EntityDocument } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry, waitForRows } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { CalendarRenderer } from "./calendar-renderer.js";

afterEach(cleanup);

const NOW = new Date(2026, 9, 15, 10, 0, 0); // Thursday 15 October 2026, local

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 3,
  id: "task",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "due", type: "date", label: "Due" },
  ],
};

const calendar: CalendarView = { kind: "calendar", specVersion: 3, id: "tasks_calendar", title: "Tasks", entity: "task", revision: 1, dataSource: "default", dateField: "due" };

async function seed() {
  const db = createMemoryAdapter();
  for (const values of [
    { title: "Pay rent", due: "2026-10-15" },
    { title: "Call Ada", due: "2026-10-15" },
  ]) {
    await db.create("task", values, { entityRevision: 1 });
  }
  return db;
}

async function open(adapter: DataAdapter) {
  render(<CalendarRenderer entity={entity} view={calendar} registry={mockRegistry} dataSources={new Map([["default", adapter]])} now={NOW} />);
  await waitForRows(document.body);
}

describe("a list notice on a calendar range load", () => {
  test("the notice of the first page is drawn with its tone", async () => {
    const db = await seed();
    const adapter: DataAdapter = {
      ...db,
      find: (name, query) => db.find(name, query).then((page) => ({ ...page, notice: { tone: "warning", text: "Served from a replica." } })),
    };
    await open(adapter);
    const notice = document.querySelector("[data-yadad-page-notice]");
    expect(notice?.textContent).toBe("Served from a replica.");
    expect(notice?.getAttribute("data-tone")).toBe("warning");
    expect(notice?.getAttribute("role")).toBe("status");
  });

  test("a load without a notice draws none, as before", async () => {
    await open(await seed());
    expect(document.querySelector("[data-yadad-page-notice]")).toBeNull();
  });

  test("a notice and the over-cap message are both drawn", async () => {
    const db = await seed();
    // Answer as if the range holds more than it gave: truncated, with a notice on the first page.
    const adapter: DataAdapter = {
      ...db,
      find: (name, query) =>
        db.find(name, query).then((page) => ({
          ...page,
          items: page.items.slice(0, 1),
          total: 10,
          notice: { tone: "info", text: "Some entries are hidden." },
        })),
    };
    await open(adapter);
    expect(document.querySelector("[data-yadad-page-notice]")?.textContent).toBe("Some entries are hidden.");
    expect(document.querySelector("[data-yadad-calendar-notice]")?.textContent).toContain("Showing the first");
  });
});