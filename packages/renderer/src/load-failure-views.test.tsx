// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { AdapterError } from "@yadad/core";
import type { BoardView, CalendarView, DataAdapter, EntityDocument } from "@yadad/core";
import { createMemoryAdapter } from "@yadad/runtime";
import { mockRegistry } from "@yadad/testing";
import { afterEach, describe, expect, test } from "vitest";
import { BoardRenderer } from "./board-renderer.js";
import { CalendarRenderer } from "./calendar-renderer.js";

afterEach(cleanup);

const entity: EntityDocument = {
  kind: "entity",
  specVersion: 10,
  id: "task",
  revision: 1,
  fields: [
    { id: "title", type: "text", label: "Title" },
    { id: "status", type: "select", label: "Status", options: { source: "static", values: ["open", "done"] } },
    { id: "due", type: "date", label: "Due" },
  ],
};
const board: BoardView = { kind: "board", specVersion: 10, id: "b", entity: "task", revision: 1, dataSource: "default", titleField: "title", groupBy: [{ field: "status" }] };
const calendar: CalendarView = { kind: "calendar", specVersion: 10, id: "c", entity: "task", revision: 1, dataSource: "default", dateField: "due" };
const offline: DataAdapter = { ...createMemoryAdapter(), find: () => Promise.reject(new AdapterError("network", "No answer.")) };
const shared = { entity, registry: mockRegistry, dataSources: new Map([["default", offline]]) };

describe("a view that could not reach the server", () => {
  test.each([
    ["a board", <BoardRenderer key="b" {...shared} view={board} />],
    ["a calendar", <CalendarRenderer key="c" {...shared} view={calendar} />],
  ])("%s does not suggest a reload, which can lose typed text", async (_name, element) => {
    render(element);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Retry when you are back online.");
    expect(alert.textContent).not.toContain("reload");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});
